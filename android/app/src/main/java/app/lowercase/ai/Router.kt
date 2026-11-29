package app.lowercase.ai

import android.graphics.Bitmap
import app.lowercase.config.Config
import app.lowercase.config.ConfigKey
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.json.JsonObject

// Port of web/src/ai/router.ts: the routing decision (pure), the override switch, and one routed call.

data class RouteInput(
    val requested: RequestedMode,
    val override: RouteOverride,
    val device: DeviceStatus,
    val cloudBlocked: String?,
)

/** `mode == null` means no model may answer, so the caller falls back to rules. */
data class Route(val mode: RequestedMode?, val note: String? = null)

private const val NO_DEVICE = "on-device model not available here"

/**
 * Picks the SDK inference mode for one call. `ONLY_ON_DEVICE` is only ever returned when the on-device model
 * reports available, so a forced on-device call never quietly reaches the cloud.
 */
fun resolveRoute(input: RouteInput): Route {
    val deviceReady = input.device == DeviceStatus.AVAILABLE
    val blocked = input.cloudBlocked
    val cloudOk = blocked == null
    return when (input.override) {
        RouteOverride.FORCE_DEVICE -> if (deviceReady) Route(RequestedMode.ONLY_ON_DEVICE) else Route(null, NO_DEVICE)
        RouteOverride.FORCE_CLOUD -> if (cloudOk) Route(RequestedMode.ONLY_IN_CLOUD) else Route(null, blocked)
        RouteOverride.AUTO, RouteOverride.OFFLINE -> when (input.requested) {
            RequestedMode.ONLY_ON_DEVICE -> if (deviceReady) Route(RequestedMode.ONLY_ON_DEVICE) else Route(null, NO_DEVICE)
            RequestedMode.PREFER_ON_DEVICE -> when {
                cloudOk -> Route(RequestedMode.PREFER_ON_DEVICE)
                deviceReady -> Route(RequestedMode.ONLY_ON_DEVICE)
                else -> Route(null, "$blocked; $NO_DEVICE")
            }
            RequestedMode.PREFER_IN_CLOUD -> when {
                cloudOk -> Route(RequestedMode.PREFER_IN_CLOUD)
                deviceReady -> Route(RequestedMode.ONLY_ON_DEVICE)
                else -> Route(null, "$blocked; $NO_DEVICE")
            }
            RequestedMode.ONLY_IN_CLOUD -> if (cloudOk) Route(RequestedMode.ONLY_IN_CLOUD) else Route(null, blocked)
        }
    }
}

/** One routed call: which feature, which Remote Config keys pick its mode and model, and what it sends. */
data class CallSpec(
    val feature: FeatureId,
    val modeKey: ConfigKey,
    val modelKey: ConfigKey,
    val system: String,
    val output: StructuredOutput? = null,
    val image: Bitmap? = null,
    val maxOutputTokens: Int = if (output != null) 1024 else 512,
    /** Plain words for the receipt when the cloud answers, e.g. "the draft (212 characters)". */
    val uploadDescription: String,
    /** Shown on the receipt when nothing else is noted, e.g. "warm-up". */
    val label: String? = null,
)

const val ON_DEVICE_MODEL_LABEL = "gemini-nano"

class Router(
    val config: Config,
    val gateway: ModelGateway,
    val receipts: Receipts,
    private val online: () -> Boolean,
    /** Extra reason the cloud is unusable (e.g. Firebase not configured on this build), or null. */
    private val unavailable: () -> String? = { null },
    private val clock: () -> Long = { System.nanoTime() / 1_000_000 },
) {
    private val overrideState = MutableStateFlow(RouteOverride.AUTO)

    val override: StateFlow<RouteOverride> = overrideState.asStateFlow()

    fun setOverride(o: RouteOverride) {
        overrideState.value = o
    }

    fun getOverride(): RouteOverride = overrideState.value

    /** Why the cloud can't be used right now, or null when it can. */
    fun cloudBlocked(): String? {
        unavailable()?.let { return it }
        if (!config.cfgBool(ConfigKey.CLOUD_ENABLED)) return "cloud features paused"
        if (overrideState.value == RouteOverride.OFFLINE || !online()) return "offline"
        return null
    }

    fun cloudAllowed(): Boolean = cloudBlocked() == null

    /** The mode Remote Config asks for; an unknown value falls back to the bundled default. */
    fun requestedMode(key: ConfigKey): RequestedMode {
        val fallback = RequestedMode.of(config.defaults[key.id].orEmpty(), RequestedMode.ONLY_IN_CLOUD)
        return RequestedMode.of(config.cfg(key), fallback)
    }

    fun now(): Long = clock()

    fun record(feature: FeatureId, requested: RequestedMode, result: AIResult<*>, usage: TokenUsage? = null) {
        receipts.add(feature, requested, result, usage)
    }

    /** A free-text answer, trimmed. */
    suspend fun runText(spec: CallSpec, prompt: String): AIResult<String> = runModel(spec, prompt) { it.trim() }

    /** A structured answer as a JSON object (code fences tolerated); anything else is "unreadable answer". */
    suspend fun runJson(spec: CallSpec, prompt: String): AIResult<JsonObject> =
        runModel(spec, prompt) { parseJsonObject(stripFences(it)) }

    /**
     * One routed model call. Every outcome, including "no model could answer", is written to the AI receipts.
     * After an on-device-only call the answer must have come from this device, otherwise it is discarded.
     */
    private suspend fun <T : Any> runModel(spec: CallSpec, prompt: String, parse: (String) -> T?): AIResult<T> {
        val requested = requestedMode(spec.modeKey)
        val device = gateway.deviceStatus(withImage = spec.image != null)
        val route = resolveRoute(RouteInput(requested, overrideState.value, device, cloudBlocked()))
        val t0 = clock()
        var usage: TokenUsage? = null

        fun finish(r: AIResult<T>): AIResult<T> {
            record(spec.feature, requested, if (r.note == null && spec.label != null) r.copy(note = spec.label) else r, usage)
            return r
        }

        val mode = route.mode ?: return finish(AIResult(null, Source.RULES, 0, "none", null, route.note))
        val name = config.cfg(spec.modelKey)
        try {
            val reply = gateway.generate(
                ModelRequest(
                    feature = spec.feature,
                    mode = mode,
                    modelName = name,
                    system = spec.system,
                    prompt = prompt,
                    output = spec.output,
                    image = spec.image,
                    maxOutputTokens = spec.maxOutputTokens,
                ),
            )
            val latencyMs = clock() - t0
            usage = reply.usage
            val source = reply.source
            val modelLabel = if (source == Source.ON_DEVICE) ON_DEVICE_MODEL_LABEL else name
            val leftDevice = if (source == Source.IN_CLOUD) spec.uploadDescription else null

            if (mode == RequestedMode.ONLY_ON_DEVICE && source != Source.ON_DEVICE) {
                return finish(AIResult(null, source, latencyMs, modelLabel, leftDevice, "answer did not come from this device, discarded"))
            }
            val data = parse(reply.text)
                ?: return finish(AIResult(null, source, latencyMs, modelLabel, leftDevice, "unreadable answer"))
            return finish(AIResult(data, source, latencyMs, modelLabel, leftDevice))
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            val source = if (mode == RequestedMode.ONLY_ON_DEVICE) Source.ON_DEVICE else Source.IN_CLOUD
            return finish(AIResult(null, source, clock() - t0, name, null, shortError(e)))
        }
    }
}

private val LEADING_TAG = Regex("^\\s*\\[[^\\]]*]\\s*")

/** A short, readable error for a receipt note. */
fun shortError(e: Throwable): String = LEADING_TAG.replace(e.message ?: e.toString(), "").take(140)
