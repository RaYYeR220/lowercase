package app.lowercase.ai

import app.lowercase.config.ConfigKey
import app.lowercase.shared.GateResult
import app.lowercase.shared.SpanKind
import app.lowercase.shared.ToneLevel
import app.lowercase.shared.ToneResult
import app.lowercase.shared.ToneSpan
import app.lowercase.shared.detectThreat
import app.lowercase.shared.extractFacts
import app.lowercase.shared.gateSuggestion
import app.lowercase.shared.jsRegex
import app.lowercase.shared.jsTrim
import app.lowercase.shared.locateSpans
import app.lowercase.shared.ruleTone
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

// Port of web/src/ai/features/tone.ts.

/** 'pause' = live check while typing (on-device only); 'send' = the one check before sending. */
/** PAUSE = live check while typing; SEND = the one check before sending; CONFIRM = the cloud's second opinion on a message Nano flagged. */
enum class ToneTrigger { PAUSE, SEND, CONFIRM }

private val PLACEHOLDER = jsRegex("\\[[^\\]]{1,40}\\]|\\{[^}]{1,40}\\}")

/** Words that carry menace. A "calmer" version containing them is not calmer, so it is never offered. */
private val MENACE = jsRegex("\\b(?:consequences?|regret|be sorry|warn(?:ed|ing)?|or else|what happens|i know where)\\b", ignoreCase = true)
private val WRAPPING_QUOTES = jsRegex("^\"|\"$")

/** A suggestion is only offered when it can be sent as is: no template placeholders. */
fun cleanSuggestion(s: String?): String {
    val t = if (s == null) "" else WRAPPING_QUOTES.matcher(jsTrim(s)).replaceAll("")
    return if (PLACEHOLDER.matcher(t).find() || MENACE.matcher(t).find()) "" else t
}

/**
 * Hot phrases only. A span that carries a fact (a day, a time, an amount, a child) stays only when the rules also
 * find heat in it, so logistics are never underlined as hostility.
 */
fun heatSpans(spans: List<ToneSpan>, kidNames: List<String>): List<ToneSpan> = spans.filter { s ->
    when {
        jsTrim(s.text).isEmpty() -> false
        s.kind == SpanKind.THREAT -> true
        extractFacts(s.text, kidNames).isEmpty() -> true
        else -> ruleTone(s.text).spans.isNotEmpty()
    }
}

/**
 * The model's tone answer, or null when it is not well formed (unknown level, spans not a list, suggestion not a
 * string). Spans without text or with a kind outside the schema are dropped.
 */
internal fun parseToneResult(o: JsonObject): ToneResult? {
    val level = ToneLevel.of(o["level"].stringOrNull()) ?: return null
    val spans = o["spans"] as? JsonArray ?: return null
    val suggestionEl = o["suggestion"]
    val suggestion = if (suggestionEl.isNullOrAbsent()) "" else suggestionEl.stringOrNull() ?: return null
    val parsed = spans.mapNotNull { el ->
        val s = el as? JsonObject ?: return@mapNotNull null
        val text = s["text"].stringOrNull() ?: return@mapNotNull null
        val kind = SpanKind.of(s["kind"].stringOrNull()) ?: return@mapNotNull null
        ToneSpan(text, kind, s["why"].stringOrNull().orEmpty())
    }
    return ToneResult(level, parsed, suggestion)
}

private fun threatResult(draft: String): ToneCheck {
    val rules = ruleTone(draft)
    return ToneCheck(
        level = ToneLevel.THREAT,
        spans = rules.spans.map { ToneSpan(it.text, it.kind, it.why) },
        suggestion = "",
        located = rules.spans,
        gate = GateResult(false, emptyList()),
    )
}

/**
 * First stage of the live check: level and hot phrases only, on the device, with a short answer so highlights
 * appear quickly. The suggestion comes from [checkTone] afterwards when needed.
 */
suspend fun Router.quickTone(draft: String, kidNames: List<String>): AIResult<ToneCheck> {
    val lexicon = threatLexicon(config)
    if (detectThreat(draft, lexicon).threat) {
        return AIResult(threatResult(draft), Source.RULES, 0, "none", null, "threat: never rewritten")
    }
    val r = runJson(
        CallSpec(
            feature = FeatureId.TONE,
            modeKey = ConfigKey.MODE_TONE_LIVE,
            modelKey = ConfigKey.MODEL_MAIN,
            system = config.cfg(ConfigKey.PROMPT_TONE_QUICK),
            output = StructuredOutput.QUICK_TONE,
            maxOutputTokens = 250,
            uploadDescription = "the draft (${draft.length} characters)",
        ),
        "Message:\n$draft",
    )
    val parsed = r.data?.let { parseToneResult(JsonObject(it + ("suggestion" to JsonPrimitive("")))) } ?: return r.withData(null)
    if (parsed.level == ToneLevel.THREAT) return r.withData(threatResult(draft))
    val spans = if (parsed.level == ToneLevel.CALM) emptyList() else heatSpans(parsed.spans, kidNames)
    return r.withData(ToneCheck(parsed.level, spans, "", locateSpans(draft, spans), GateResult(true, emptyList())))
}

/**
 * Tone check for an outgoing draft. Threats short-circuit before any model call and never get a suggestion.
 * Every suggestion must pass the facts lock; one retry names the missing facts.
 */
suspend fun Router.checkTone(draft: String, kidNames: List<String>, trigger: ToneTrigger): AIResult<ToneCheck> {
    val lexicon = threatLexicon(config)
    if (detectThreat(draft, lexicon).threat) {
        return AIResult(threatResult(draft), Source.RULES, 0, "none", null, "threat: never rewritten")
    }

    val spec = CallSpec(
        feature = FeatureId.TONE,
        modeKey = when (trigger) {
            ToneTrigger.PAUSE -> ConfigKey.MODE_TONE_LIVE
            ToneTrigger.SEND -> ConfigKey.MODE_TONE_SEND
            ToneTrigger.CONFIRM -> ConfigKey.MODE_TONE_CONFIRM
        },
        modelKey = ConfigKey.MODEL_MAIN,
        system = config.cfg(ConfigKey.PROMPT_TONE),
        output = StructuredOutput.TONE,
        maxOutputTokens = 600,
        uploadDescription = if (trigger == ToneTrigger.CONFIRM) "the message being sent (${draft.length} characters)" else "the draft (${draft.length} characters)",
    )

    val first = runJson(spec, "Message:\n$draft")
    val firstData = first.data ?: return first.withData(null)
    val parsed = parseToneResult(firstData) ?: return first.withData(null, note = "unreadable answer")

    val spans = heatSpans(parsed.spans, kidNames)
    val result = ToneResult(parsed.level, spans, cleanSuggestion(parsed.suggestion))
    if (result.level == ToneLevel.THREAT || detectThreat(result.suggestion, lexicon).threat) {
        return first.withData(threatResult(draft).copy(spans = spans, located = locateSpans(draft, spans)))
    }

    if (result.level == ToneLevel.CALM) {
        return first.withData(ToneCheck(result.level, emptyList(), "", emptyList(), GateResult(true, emptyList())))
    }
    val located = locateSpans(draft, spans)
    if (result.suggestion.isEmpty() || result.suggestion == jsTrim(draft)) {
        return first.withData(ToneCheck(result.level, spans, "", located, GateResult(true, emptyList())))
    }

    var gate = gateSuggestion(draft, result.suggestion, kidNames)
    if (gate.ok) return first.withData(ToneCheck(result.level, spans, result.suggestion, located, gate))

    // One retry that names every fact the rewrite must keep.
    val mustKeep = extractFacts(draft, kidNames).map { it.raw }
    val retry = runJson(spec, "Message:\n$draft\n\nThe rewrite must include each of these exactly: ${mustKeep.joinToString("; ")}.")
    val retrySuggestion = retry.data?.let(::parseToneResult)?.let { cleanSuggestion(it.suggestion) }.orEmpty()
    if (retrySuggestion.isNotEmpty() && !detectThreat(retrySuggestion, lexicon).threat) {
        gate = gateSuggestion(draft, retrySuggestion, kidNames)
        if (gate.ok) {
            return AIResult(
                data = ToneCheck(result.level, spans, retrySuggestion, located, gate),
                source = retry.source,
                latencyMs = first.latencyMs + retry.latencyMs,
                model = retry.model,
                leftDevice = retry.leftDevice,
                note = retry.note,
            )
        }
    }

    val missing = gate.missing.joinToString(", ") { it.raw }
    return first.withData(
        ToneCheck(result.level, spans, "", located, gate),
        note = "suggestion dropped by the facts lock (missing $missing)",
    )
}

/** Rules-only highlights, used while typing when no on-device model is available. */
fun ruleHighlights(draft: String): ToneCheck {
    val rules = ruleTone(draft)
    return ToneCheck(
        level = rules.level,
        spans = rules.spans.map { ToneSpan(it.text, it.kind, it.why) },
        suggestion = "",
        located = rules.spans,
        gate = GateResult(true, emptyList()),
    )
}
