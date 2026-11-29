package app.lowercase.ai

import com.google.firebase.ai.DownloadStatus
import com.google.firebase.ai.FirebaseAI
import com.google.firebase.ai.GenerativeModel
import com.google.firebase.ai.InferenceMode
import com.google.firebase.ai.InferenceSource
import com.google.firebase.ai.OnDeviceConfig
import com.google.firebase.ai.OnDeviceModelOption
import com.google.firebase.ai.OnDeviceModelStatus
import com.google.firebase.ai.type.FunctionDeclaration
import com.google.firebase.ai.type.FunctionResponsePart
import com.google.firebase.ai.type.GenerateContentResponse
import com.google.firebase.ai.type.GenerateObjectResponse
import com.google.firebase.ai.type.RequestOptions
import com.google.firebase.ai.type.Schema
import com.google.firebase.ai.type.ThinkingLevel
import com.google.firebase.ai.type.Tool
import com.google.firebase.ai.type.UsageMetadata
import com.google.firebase.ai.type.content
import com.google.firebase.ai.type.generationConfig
import com.google.firebase.ai.type.thinkingConfig
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.Json

/**
 * How the cloud model is asked to work, from Remote Config: a check thinks at the lowest level the model accepts, a chat or
 * calendar turn may think a little more, and every cloud request gives up after [timeoutMs].
 */
data class CloudTuning(val checkThinking: String, val assistThinking: String, val timeoutMs: Long)

/** Maps a Remote Config thinking level ("MINIMAL", "LOW", …) to the SDK value; unknown values leave the model default. */
internal fun thinkingLevelOf(value: String): ThinkingLevel? = when (value.trim().uppercase()) {
    "MINIMAL" -> ThinkingLevel.MINIMAL
    "LOW" -> ThinkingLevel.LOW
    "MEDIUM" -> ThinkingLevel.MEDIUM
    "HIGH" -> ThinkingLevel.HIGH
    else -> null
}

/** Progress of the on-device model download, for the "download the model" chip. */
sealed interface ModelDownload {
    data class Started(val bytesToDownload: Long) : ModelDownload

    data class InProgress(val bytesDownloaded: Long) : ModelDownload

    data object Completed : ModelDownload

    data class Failed(val reason: String) : ModelDownload
}

/**
 * The Firebase AI Logic hybrid gateway. Every call builds its model with the routed [InferenceMode], so the SDK
 * itself picks Gemini Nano on the device or Gemini in the cloud, and the response's `inferenceSource` says which
 * one answered.
 */
class Hybrid(
    private val ai: FirebaseAI,
    /** The cloud model name used for status checks and downloads (Remote Config `model_main`). */
    private val statusModelName: () -> String,
    private val tuning: () -> CloudTuning = { CloudTuning("LOW", "LOW", DEFAULT_TIMEOUT_MS) },
    private val clock: () -> Long = System::currentTimeMillis,
) : ModelGateway {
    private val json = Json { encodeDefaults = true }
    private val status = MutableStateFlow(DeviceStatus.UNSUPPORTED)
    private var checkedAt = 0L

    /** Last known on-device status, for UI chips. */
    val deviceStatusFlow: StateFlow<DeviceStatus> = status.asStateFlow()

    private fun model(
        name: String,
        mode: RequestedMode,
        system: String?,
        maxOutputTokens: Int,
        tools: List<Tool>? = null,
        assist: Boolean = false,
    ): GenerativeModel {
        val t = tuning()
        val level = thinkingLevelOf(if (assist) t.assistThinking else t.checkThinking)
        return ai.generativeModel(
        modelName = name,
        generationConfig = generationConfig {
            this.maxOutputTokens = maxOutputTokens
            if (level != null) thinkingConfig = thinkingConfig { thinkingLevel = level }
        },
        tools = tools,
        systemInstruction = system?.let { content { text(it) } },
        requestOptions = RequestOptions(timeoutInMillis = t.timeoutMs),
        onDeviceConfig = OnDeviceConfig(
            mode = sdkMode(mode),
            maxOutputTokens = maxOutputTokens,
            modelOption = ON_DEVICE_OPTION,
        ),
        )
    }

    /** A hybrid model handle whose on-device extension reports status and downloads Gemini Nano. */
    private fun onDeviceExtension() =
        model(statusModelName(), RequestedMode.PREFER_ON_DEVICE, system = null, maxOutputTokens = 64).onDeviceExtension

    override suspend fun deviceStatus(withImage: Boolean): DeviceStatus {
        if (checkedAt != 0L && clock() - checkedAt < STATUS_TTL_MS) return status.value
        val next = try {
            val ext = onDeviceExtension()
            if (ext == null) {
                DeviceStatus.UNSUPPORTED
            } else {
                when (ext.checkStatus()) {
                    OnDeviceModelStatus.AVAILABLE -> DeviceStatus.AVAILABLE
                    OnDeviceModelStatus.DOWNLOADABLE -> DeviceStatus.DOWNLOADABLE
                    OnDeviceModelStatus.DOWNLOADING -> DeviceStatus.DOWNLOADING
                    else -> DeviceStatus.UNAVAILABLE
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            DeviceStatus.UNAVAILABLE
        }
        status.value = next
        checkedAt = clock()
        return next
    }

    /** Loads Gemini Nano ahead of the first live check, so the first highlight is not the slowest one. */
    suspend fun warmUp(): Boolean {
        if (deviceStatus() != DeviceStatus.AVAILABLE) return false
        return try {
            onDeviceExtension()?.warmUp()
            true
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            false
        }
    }

    /** Starts the Gemini Nano download; collect the flow to drive it. */
    fun download(): Flow<ModelDownload> {
        val ext = try {
            onDeviceExtension()
        } catch (e: Exception) {
            null
        } ?: return flowOf(ModelDownload.Failed("on-device model not supported here"))
        checkedAt = 0L
        return ext.download().map {
            when (it) {
                is DownloadStatus.DownloadStarted -> ModelDownload.Started(it.bytesToDownload)
                is DownloadStatus.DownloadInProgress -> ModelDownload.InProgress(it.totalBytesDownloaded)
                is DownloadStatus.DownloadCompleted -> ModelDownload.Completed.also { checkedAt = 0L }
                is DownloadStatus.DownloadFailed -> ModelDownload.Failed(it.exception.message ?: "download failed")
                else -> ModelDownload.Failed("unknown download state")
            }
        }
    }

    override suspend fun generate(request: ModelRequest): ModelReply {
        val m = model(request.modelName, request.mode, request.system, request.maxOutputTokens)
        val prompt = content {
            request.image?.let { image(it) }
            text(request.prompt)
        }
        return when (request.output) {
            null -> m.generateContent(prompt).toReply()
            StructuredOutput.TONE -> objectReply(m.generateObject(ToneOut.firebaseAISchema(), prompt), ToneOut.serializer())
            StructuredOutput.QUICK_TONE ->
                objectReply(m.generateObject(QuickToneOut.firebaseAISchema(), prompt), QuickToneOut.serializer())
            StructuredOutput.FACTS -> objectReply(m.generateObject(FactsOut.firebaseAISchema(), prompt), FactsOut.serializer())
            StructuredOutput.RECEIPT -> objectReply(m.generateObject(ReceiptOut.firebaseAISchema(), prompt), ReceiptOut.serializer())
        }
    }

    override suspend fun chat(request: ChatRequest): ModelReply {
        val m = model(request.modelName, RequestedMode.ONLY_IN_CLOUD, request.system, request.maxOutputTokens, assist = true)
        val history = request.history.map { turn -> content(if (turn.fromUser) "user" else "model") { text(turn.text) } }
        return m.startChat(history).sendMessage(request.message).toReply()
    }

    override fun toolChat(request: ToolChatRequest): ToolChat {
        val declarations = request.tools.map { t ->
            FunctionDeclaration(t.name, t.description, t.parameters.associateWith { Schema.string() }, t.optional)
        }
        val m = model(
            request.modelName,
            RequestedMode.ONLY_IN_CLOUD,
            request.system,
            request.maxOutputTokens,
            tools = listOf(Tool.functionDeclarations(declarations)),
            assist = true,
        )
        val chat = m.startChat()
        return object : ToolChat {
            override suspend fun send(text: String): ToolReply = chat.sendMessage(text).toToolReply()

            override suspend fun respond(results: List<ToolResult>): ToolReply =
                chat.sendMessage(content("user") { results.forEach { part(FunctionResponsePart(it.name, it.response, it.id)) } })
                    .toToolReply()
        }
    }

    private fun <T : Any> objectReply(r: GenerateObjectResponse<T>, serializer: KSerializer<T>): ModelReply {
        val obj = r.getObject()
        val text = if (obj != null) json.encodeToString(serializer, obj) else r.response.text.orEmpty()
        return ModelReply(text, sourceOf(r.response.inferenceSource), usageOf(r.response.usageMetadata))
    }

    private fun GenerateContentResponse.toReply() = ModelReply(text.orEmpty(), sourceOf(inferenceSource), usageOf(usageMetadata))

    private fun GenerateContentResponse.toToolReply() =
        ToolReply(text.orEmpty(), functionCalls.map { ToolCall(it.name, it.args, it.id) })

    companion object {
        /** Gemini Nano 4 fast variant: per-pause checks need latency more than depth. */
        val ON_DEVICE_OPTION: OnDeviceModelOption = OnDeviceModelOption.PREVIEW_FAST
        private const val STATUS_TTL_MS = 5_000L
        const val DEFAULT_TIMEOUT_MS = 20_000L

        fun sdkMode(mode: RequestedMode): InferenceMode = when (mode) {
            RequestedMode.ONLY_ON_DEVICE -> InferenceMode.ONLY_ON_DEVICE
            RequestedMode.PREFER_ON_DEVICE -> InferenceMode.PREFER_ON_DEVICE
            RequestedMode.PREFER_IN_CLOUD -> InferenceMode.PREFER_IN_CLOUD
            RequestedMode.ONLY_IN_CLOUD -> InferenceMode.ONLY_IN_CLOUD
        }

        fun sourceOf(source: InferenceSource): Source = if (source == InferenceSource.ON_DEVICE) Source.ON_DEVICE else Source.IN_CLOUD

        fun usageOf(meta: UsageMetadata?): TokenUsage? =
            meta?.let { TokenUsage(it.promptTokenCount, (it.candidatesTokenCount ?: 0) + it.thoughtsTokenCount) }
    }
}

/** Gateway for builds without Firebase settings: no model is reachable, so every feature falls back to rules. */
object NoModelGateway : ModelGateway {
    override suspend fun deviceStatus(withImage: Boolean): DeviceStatus = DeviceStatus.UNSUPPORTED

    override suspend fun generate(request: ModelRequest): ModelReply = throw IllegalStateException("not configured")

    override suspend fun chat(request: ChatRequest): ModelReply = throw IllegalStateException("not configured")

    override fun toolChat(request: ToolChatRequest): ToolChat = object : ToolChat {
        override suspend fun send(text: String): ToolReply = throw IllegalStateException("not configured")

        override suspend fun respond(results: List<ToolResult>): ToolReply = throw IllegalStateException("not configured")
    }
}
