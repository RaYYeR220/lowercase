package app.lowercase.ai

import app.lowercase.config.ConfigKey
import app.lowercase.shared.Seat
import app.lowercase.shared.detectThreat
import app.lowercase.shared.jsRegex
import app.lowercase.shared.jsTrim
import kotlin.coroutines.cancellation.CancellationException

// Port of web/src/ai/features/bot.ts.

private const val FALLBACK = "Fine. Let me check and get back to you."
private val SPEAKER_PREFIX = jsRegex("^dan:\\s*", ignoreCase = true)
private val WRAPPING_QUOTES = jsRegex("^\"|\"$")

/** Dan, the demo co-parent. Cloud only, on the lite model; never allowed to send a threat. */
suspend fun Router.danReply(thread: List<ThreadLine>): AIResult<String> {
    val requested = requestedMode(ConfigKey.MODE_BOT)
    val blocked = cloudBlocked()
    if (blocked != null) {
        val r = AIResult<String>(null, Source.RULES, 0, "none", null, "$blocked: Dan is away")
        record(FeatureId.BOT, requested, r)
        return r
    }
    val name = config.cfg(ConfigKey.MODEL_LITE)
    val transcript = thread.takeLast(12).joinToString("\n") { "${if (it.seat == Seat.A) "Maya" else "Dan"}: ${it.text}" }
    val t0 = now()
    return try {
        val reply = gateway.generate(
            ModelRequest(
                feature = FeatureId.BOT,
                mode = RequestedMode.ONLY_IN_CLOUD,
                modelName = name,
                system = config.cfg(ConfigKey.PROMPT_BOT),
                prompt = "$transcript\n\nWrite Dan's next message.",
                output = null,
                maxOutputTokens = 160,
            ),
        )
        var text = WRAPPING_QUOTES.matcher(SPEAKER_PREFIX.matcher(jsTrim(reply.text)).replaceFirst("")).replaceAll("")
        if (text.isEmpty() || detectThreat(text, threatLexicon(config)).threat) text = FALLBACK
        val r = AIResult(text.take(600), Source.IN_CLOUD, now() - t0, name, "the demo thread (to write Dan’s reply)")
        record(FeatureId.BOT, requested, r, reply.usage)
        r
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        val r = AIResult<String>(null, Source.IN_CLOUD, now() - t0, name, null, shortError(e))
        record(FeatureId.BOT, requested, r)
        r
    }
}
