package app.lowercase.ai

import app.lowercase.config.ConfigKey
import app.lowercase.shared.FactsView
import app.lowercase.shared.Hostility
import app.lowercase.shared.detectThreat

// Port of web/src/ai/features/factsView.ts.

/**
 * The practical content of an incoming message. A threat found by the rules always wins over the model, so a
 * threat can never be summarised away.
 */
suspend fun Router.readFactsView(message: String): AIResult<FactsView> {
    val ruleThreat = detectThreat(message, threatLexicon(config)).threat
    val r = runJson(
        CallSpec(
            feature = FeatureId.FACTS,
            modeKey = ConfigKey.MODE_FACTS,
            modelKey = ConfigKey.MODEL_MAIN,
            system = config.cfg(ConfigKey.PROMPT_FACTS),
            output = StructuredOutput.FACTS,
            maxOutputTokens = 400,
            uploadDescription = "the received message (${message.length} characters)",
        ),
        "Message received:\n$message",
    )
    val d = r.data
        ?: return if (ruleThreat) r.withData(FactsView(emptyList(), emptyList(), emptyList(), Hostility.HIGH, true)) else r.withData(null)
    val hostility = Hostility.of(d["hostility"].stringOrNull()) ?: Hostility.SOME
    return r.withData(
        FactsView(
            asks = d["asks"].nonBlankStrings(),
            deadlines = d["deadlines"].nonBlankStrings(),
            amounts = d["amounts"].nonBlankStrings(),
            hostility = if (ruleThreat) Hostility.HIGH else hostility,
            threat = ruleThreat || d["threat"].isTrue(),
        ),
    )
}
