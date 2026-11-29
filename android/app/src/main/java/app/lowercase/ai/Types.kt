package app.lowercase.ai

import app.lowercase.shared.Fact
import app.lowercase.shared.GateResult
import app.lowercase.shared.LocatedSpan
import app.lowercase.shared.Seat
import app.lowercase.shared.ToneLevel
import app.lowercase.shared.ToneSpan

// Kotlin mirror of web/src/ai/types.ts.

enum class FeatureId(val id: String) {
    TONE("tone"),
    FACTS("facts"),
    RECEIPT("receipt"),
    REPLY("reply"),
    CALENDAR("calendar"),
    BOT("bot"),
}

/** Where an answer actually came from. RULES = deterministic code, no model involved. */
enum class Source { ON_DEVICE, IN_CLOUD, RULES }

/** The "under the hood" switch. */
enum class RouteOverride(val id: String, val label: String) {
    AUTO("auto", "Auto"),
    FORCE_DEVICE("force-device", "Force on-device"),
    FORCE_CLOUD("force-cloud", "Force cloud"),
    OFFLINE("offline", "Simulate offline"),
}

/** The inference modes Remote Config names per feature (`mode_*` keys). */
enum class RequestedMode(val id: String) {
    ONLY_ON_DEVICE("only_on_device"),
    PREFER_ON_DEVICE("prefer_on_device"),
    PREFER_IN_CLOUD("prefer_in_cloud"),
    ONLY_IN_CLOUD("only_in_cloud");

    companion object {
        /** Unknown values from Remote Config fall back to the given default. */
        fun of(id: String, fallback: RequestedMode): RequestedMode = entries.firstOrNull { it.id == id.trim() } ?: fallback
    }
}

enum class DeviceStatus(val id: String) {
    AVAILABLE("available"),
    DOWNLOADABLE("downloadable"),
    DOWNLOADING("downloading"),
    UNAVAILABLE("unavailable"),
    UNSUPPORTED("unsupported"),
}

data class AIResult<out T>(
    val data: T?,
    val source: Source,
    val latencyMs: Long,
    val model: String,
    /** What left this device for the cloud, in plain words; null when nothing did. */
    val leftDevice: String?,
    val note: String? = null,
)

/** Same result, other payload (the TypeScript `{ ...r, data }` spread). */
fun <T, R> AIResult<T>.withData(data: R?, note: String? = this.note): AIResult<R> =
    AIResult(data, source, latencyMs, model, leftDevice, note)

/** Billed tokens reported by the model; output includes thinking tokens. */
data class TokenUsage(val inputTokens: Int, val outputTokens: Int)

data class AIReceipt(
    val id: String,
    val feature: FeatureId,
    val requestedMode: RequestedMode,
    val source: Source,
    val latencyMs: Long,
    val model: String,
    val leftDevice: String?,
    val note: String?,
    val usage: TokenUsage?,
    val at: Long,
)

data class ToneCheck(
    val level: ToneLevel,
    val spans: List<ToneSpan>,
    val suggestion: String,
    val located: List<LocatedSpan>,
    val gate: GateResult,
)

enum class ProposalType(val id: String) { SWAP("swap"), EVENT("event") }

data class ProposalDraft(val type: ProposalType, val payload: Map<String, String>)

data class ThreadLine(val seat: Seat, val text: String)

/** `{ ok, missing }` shorthand used by the tone check. */
internal fun gateOf(ok: Boolean, missing: List<Fact> = emptyList()) = GateResult(ok, missing)
