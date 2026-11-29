package app.lowercase.ai

import android.graphics.Bitmap
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/**
 * Everything the AI features need from a model, behind one small interface: [Hybrid] implements it with
 * Firebase AI Logic, tests implement it with scripted answers.
 */
interface ModelGateway {
    /** Whether the on-device model can answer here (Gemini Nano through AICore). */
    suspend fun deviceStatus(withImage: Boolean = false): DeviceStatus

    /** One single-turn call routed by [ModelRequest.mode]. Throws when the model call fails. */
    suspend fun generate(request: ModelRequest): ModelReply

    /** A multi-turn chat in the cloud (multi-turn never falls back on Android). Throws on failure. */
    suspend fun chat(request: ChatRequest): ModelReply

    /** A cloud chat with function calling (tools never fall back on Android). */
    fun toolChat(request: ToolChatRequest): ToolChat
}

/** Structured answers the model can return; each maps to a `@Generable` class in [Hybrid]. */
enum class StructuredOutput { TONE, QUICK_TONE, FACTS, RECEIPT }

data class ModelRequest(
    val feature: FeatureId,
    val mode: RequestedMode,
    val modelName: String,
    val system: String,
    val prompt: String,
    val output: StructuredOutput?,
    val image: Bitmap? = null,
    val maxOutputTokens: Int,
)

/** The model's answer as text (structured answers re-encoded as JSON), where it ran, and billed tokens. */
data class ModelReply(val text: String, val source: Source, val usage: TokenUsage? = null)

data class ChatTurn(val fromUser: Boolean, val text: String)

data class ChatRequest(
    val modelName: String,
    val system: String,
    val history: List<ChatTurn>,
    val message: String,
    val maxOutputTokens: Int,
)

data class ToolDeclaration(
    val name: String,
    val description: String,
    val parameters: List<String>,
    val optional: List<String> = emptyList(),
)

data class ToolChatRequest(
    val modelName: String,
    val system: String,
    val tools: List<ToolDeclaration>,
    val maxOutputTokens: Int,
)

data class ToolCall(val name: String, val args: Map<String, JsonElement>, val id: String? = null)

data class ToolResult(val name: String, val response: JsonObject, val id: String? = null)

data class ToolReply(val text: String, val calls: List<ToolCall>)

interface ToolChat {
    suspend fun send(text: String): ToolReply

    suspend fun respond(results: List<ToolResult>): ToolReply
}
