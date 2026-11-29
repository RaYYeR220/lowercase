package app.lowercase.ai

import app.lowercase.config.ConfigKey
import app.lowercase.shared.Seat
import kotlin.coroutines.cancellation.CancellationException

// Port of web/src/ai/features/reply.ts.

data class SeatNames(val a: String, val b: String) {
    operator fun get(seat: Seat): String = if (seat == Seat.A) a else b
}

private fun threadText(thread: List<ThreadLine>, names: SeatNames, limit: Int): String =
    thread.takeLast(limit).joinToString("\n") { "${names[it.seat]}: ${it.text}" }

/**
 * "Help me reply": a multi-turn chat in the cloud. Multi-turn never falls back on Android, so the chat itself is
 * cloud-only; offline (or with cloud features paused) it answers once on the device over the last few messages.
 */
class ReplyChat internal constructor(
    private val router: Router,
    private val thread: List<ThreadLine>,
    private val me: Seat,
    private val names: SeatNames,
) {
    private val history = mutableListOf<ChatTurn>()
    private val system =
        "${router.config.cfg(ConfigKey.PROMPT_REPLY)}\n\nYou are helping ${names[me]}. Recent thread:\n${threadText(thread, names, 20)}"

    suspend fun send(message: String): AIResult<String> {
        val requested = router.requestedMode(ConfigKey.MODE_REPLY)
        if (router.cloudBlocked() == null && router.getOverride() != RouteOverride.FORCE_DEVICE) {
            val name = router.config.cfg(ConfigKey.MODEL_MAIN)
            val t0 = router.now()
            try {
                val reply = router.gateway.chat(ChatRequest(name, system, history.toList(), message, maxOutputTokens = 600))
                val text = reply.text.trim()
                history += ChatTurn(fromUser = true, text = message)
                history += ChatTurn(fromUser = false, text = text)
                val r = AIResult(
                    data = text,
                    source = reply.source,
                    latencyMs = router.now() - t0,
                    model = if (reply.source == Source.ON_DEVICE) ON_DEVICE_MODEL_LABEL else name,
                    leftDevice = if (reply.source == Source.IN_CLOUD) "the last 20 messages of the thread and your question" else null,
                )
                router.record(FeatureId.REPLY, requested, r, reply.usage)
                return r
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                router.record(FeatureId.REPLY, requested, AIResult<String>(null, Source.IN_CLOUD, router.now() - t0, name, null, shortError(e)))
                // fall through to the single-turn on-device answer
            }
        }
        return router.runText(
            CallSpec(
                feature = FeatureId.REPLY,
                modeKey = ConfigKey.MODE_REPLY,
                modelKey = ConfigKey.MODEL_MAIN,
                system = router.config.cfg(ConfigKey.PROMPT_REPLY),
                maxOutputTokens = 300,
                uploadDescription = "the last 3 messages and your question",
            ),
            "You are helping ${names[me]}. Last messages:\n${threadText(thread, names, 3)}\n\nQuestion: $message",
        )
    }
}

fun Router.startReplyChat(thread: List<ThreadLine>, me: Seat, names: SeatNames): ReplyChat = ReplyChat(this, thread, me, names)
