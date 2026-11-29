package app.lowercase.shared

import java.util.regex.Pattern

// Port of shared/src/tone-rules.ts.

data class RuleTone(val level: ToneLevel, val spans: List<LocatedSpan>)

private class Rule(val kind: SpanKind, sources: List<String>) {
    val patterns: List<Pattern> = sources.map(::phraseRegExp)
}

private val RULES = listOf(
    Rule(SpanKind.ABSOLUTE, listOf("you(?:'re| are)? (?:always|never)", "every single time")),
    Rule(SpanKind.BLAME, listOf("(?:it's |it is )?(?:all )?your fault", "because of you", "you ruined", "you made me")),
    Rule(
        SpanKind.INSULT,
        listOf("(?:idiot|stupid|pathetic|useless|moron|loser|incompetent|selfish|lazy|liar|deadbeat|jerk|worthless|clueless)s?"),
    ),
    Rule(SpanKind.SARCASM, listOf("nice job", "nice going", "thanks a lot", "thanks for nothing", "great parenting", "way to go", "real mature")),
    Rule(
        SpanKind.OLD_GRIEVANCE,
        listOf(
            "(?:just )?like last (?:year|time|month|summer|weekend|christmas)",
            "remember when you",
            "you did the same thing",
            "same as last (?:year|time)",
        ),
    ),
)

private val WEIGHT = mapOf(
    SpanKind.INSULT to 4,
    SpanKind.ABSOLUTE to 2,
    SpanKind.BLAME to 2,
    SpanKind.SARCASM to 2,
    SpanKind.OLD_GRIEVANCE to 2,
    SpanKind.SHOUTING to 1,
    SpanKind.THREAT to 0,
)

/** One-line reason shown under a highlighted span (UI copy; the same strings as the web). */
val TONE_WHY: Map<SpanKind, String> = mapOf(
    SpanKind.ABSOLUTE to "'always' and 'never' invite a defence, not an answer",
    SpanKind.BLAME to "blame moves the topic from the plan to the person",
    SpanKind.INSULT to "name-calling ends the conversation",
    SpanKind.SARCASM to "sarcasm reads as contempt in text",
    SpanKind.OLD_GRIEVANCE to "old grievances pull in fights you can't settle now",
    SpanKind.SHOUTING to "all caps and !! read as shouting",
    SpanKind.THREAT to "this reads as a threat, so it won't be rewritten",
)

/** Runs of ALL-CAPS words (ASCII); a run shouts when it holds a word of 4+ letters that is not a common acronym. */
private val CAPS_RUN_RE = jsRegex("(?<![\\p{L}\\p{N}_'])[A-Z][A-Z']*(?:\\s+[A-Z][A-Z']*)*(?![\\p{L}\\p{N}_'])", unicode = true)
private val ACRONYMS = setOf("ASAP", "COVID", "ADHD", "IKEA", "NASA", "USPS")
private val PUNCT_RUN_RE = jsRegex("[!?]{2,}")

private fun isShoutedWord(word: String): Boolean {
    val letters = word.replace("'", "")
    return letters.length >= 4 && letters !in ACRONYMS
}

private fun findShouting(folded: String, text: String): List<Match> {
    val caps = findAll(CAPS_RUN_RE, folded, text).filter { m -> splitWhitespace(folded.substring(m.start, m.end)).any(::isShoutedWord) }
    val punct = findAll(PUNCT_RUN_RE, text).filter { '!' in it.text }
    return caps + punct
}

private class SpanAt(val span: LocatedSpan) : Range {
    override val start get() = span.start
    override val end get() = span.end
}

private fun toSpan(m: Match, kind: SpanKind) = LocatedSpan(m.text, kind, TONE_WHY.getValue(kind), m.start, m.end)

private fun levelOf(spans: List<LocatedSpan>): ToneLevel {
    if (spans.any { it.kind == SpanKind.THREAT }) return ToneLevel.THREAT
    val score = spans.sumOf { WEIGHT.getValue(it.kind) }
    return when {
        score == 0 -> ToneLevel.CALM
        score < 4 -> ToneLevel.TENSE
        else -> ToneLevel.HOSTILE
    }
}

/**
 * Rules-only tone check: the baseline the model is measured against and the fallback when no model is available.
 * Threat matches always win; other spans keep the earliest, then the longest. Weights: shared/fixtures/README.md.
 */
fun ruleTone(text: String): RuleTone {
    val folded = foldQuotes(text)
    val threats = findThreats(text).map { toSpan(it, SpanKind.THREAT) }
    val candidates = (
        RULES.flatMap { rule -> rule.patterns.flatMap { p -> findAll(p, folded, text).map { toSpan(it, rule.kind) } } } +
            findShouting(folded, text).map { toSpan(it, SpanKind.SHOUTING) }
        )
        .filter { span -> threats.none { t -> t.start < span.end && span.start < t.end } }
        .map(::SpanAt)
    val spans = (threats + pickEarliestLongest(candidates).map { it.span }).sortedBy { it.start }
    return RuleTone(levelOf(spans), spans)
}
