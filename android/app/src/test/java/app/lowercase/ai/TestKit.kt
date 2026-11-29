package app.lowercase.ai

import app.lowercase.config.Config
import app.lowercase.shared.Fixtures
import java.io.File

/** A scripted stand-in for the model (the Kotlin twin of web/src/ai/testkit.ts). */
class FakeGateway : ModelGateway {
    data class Reply(val text: String, val source: Source? = null, val throws: Exception? = null, val usage: TokenUsage? = null)

    data class Call(val kind: String, val mode: RequestedMode, val prompt: String, val request: Any)

    var status: DeviceStatus = DeviceStatus.AVAILABLE
    val calls = mutableListOf<Call>()
    private val script = ArrayDeque<Reply>()

    fun queue(vararg replies: Reply) {
        script.addAll(replies)
    }

    private fun next(kind: String, mode: RequestedMode, prompt: String, request: Any): ModelReply {
        calls += Call(kind, mode, prompt, request)
        val r = script.removeFirstOrNull() ?: Reply("{}")
        r.throws?.let { throw it }
        val source = r.source ?: if (mode == RequestedMode.ONLY_ON_DEVICE) Source.ON_DEVICE else Source.IN_CLOUD
        return ModelReply(r.text, source, r.usage)
    }

    override suspend fun deviceStatus(withImage: Boolean): DeviceStatus = status

    override suspend fun generate(request: ModelRequest): ModelReply = next("generate", request.mode, request.prompt, request)

    override suspend fun chat(request: ChatRequest): ModelReply = next("chat", RequestedMode.ONLY_IN_CLOUD, request.message, request)

    /** Scripted tool turns: each reply in [toolScript] is one model turn. */
    val toolScript = ArrayDeque<ToolReply>()
    val toolResults = mutableListOf<List<ToolResult>>()

    override fun toolChat(request: ToolChatRequest): ToolChat = object : ToolChat {
        override suspend fun send(text: String): ToolReply {
            calls += Call("tool", RequestedMode.ONLY_IN_CLOUD, text, request)
            return toolScript.removeFirstOrNull() ?: ToolReply("", emptyList())
        }

        override suspend fun respond(results: List<ToolResult>): ToolReply {
            toolResults += results
            return toolScript.removeFirstOrNull() ?: ToolReply("", emptyList())
        }
    }
}

object TestEnv {
    val defaults: Map<String, String> by lazy {
        Config.parseDefaults(File(Fixtures.sharedDir, "config/defaults.json").readText(Charsets.UTF_8))
    }

    /** A router over the real bundled defaults, a fake model and a controllable network. */
    fun router(gateway: FakeGateway, online: () -> Boolean = { true }): Router {
        var t = 0L
        return Router(Config(defaults), gateway, Receipts { 0L }, online, clock = { t += 10; t })
    }
}

fun jsonReply(json: String, source: Source? = null) = FakeGateway.Reply(json, source)
