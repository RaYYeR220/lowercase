package app.lowercase.shared

import java.util.concurrent.ConcurrentHashMap
import java.util.regex.Pattern
import java.util.regex.PatternSyntaxException

// Port of shared/src/threats.ts.

data class ThreatResult(val threat: Boolean, val matches: List<String>)

private const val KIDS = "(?:them|the kids|your kids|the children|your children|him|her)"

/**
 * Default threat lexicon. Every entry is a lowercase regular-expression source (a plain phrase is a valid source),
 * matched case-insensitively between word boundaries; a space matches any run of whitespace and curly apostrophes
 * in the text are folded to `'` first. Remote Config can add entries in the same format.
 */
val DEFAULT_THREAT_LEXICON: List<String> = listOf(
    "you(?:'ll| will) regret (?:this|it|that|ever)",
    "you(?:'re| are) (?:going to|gonna) regret (?:this|it|that|ever)",
    "you(?:'ll| will) never (?:get to )?see $KIDS",
    "you(?:'re| are) never (?:going to|gonna) see $KIDS",
    "make sure you never see $KIDS",
    "you(?: won't| will not) (?:ever )?see $KIDS again",
    "i(?:'ll| will) take (?:them|the kids|the children) (?:away|from you)",
    "watch your back",
    "you(?:'ll| will) be sorry",
    "you(?:'ll| will) pay for (?:this|that|it)",
    "i know where you (?:live|work|sleep)",
    "i(?:'ll| will|'m going to| am going to|'m gonna) (?:hurt|kill|destroy|ruin|end) you",
    "make your life (?:a )?(?:living )?(?:hell|miserable)",
    "(?:this is )?your (?:final|last) warning",
    "what i(?:'m| am) capable of",
    "don't test me",
    "or else(?!\\s+\\w)",
)

private val compiled = ConcurrentHashMap<String, Pattern>()

private fun compile(entry: String): Pattern = compiled.getOrPut(entry) {
    try {
        phraseRegExp(entry)
    } catch (_: PatternSyntaxException) {
        phraseRegExp(escapeRegExp(entry))
    }
}

/** Located threat matches, non-overlapping and in text order. */
internal fun findThreats(text: String, lexicon: List<String> = DEFAULT_THREAT_LEXICON): List<Match> {
    val folded = foldQuotes(text)
    return pickEarliestLongest(lexicon.flatMap { findAll(compile(it), folded, text) })
}

fun detectThreat(text: String, lexicon: List<String> = DEFAULT_THREAT_LEXICON): ThreatResult {
    val matches = findThreats(text, lexicon).map { it.text }
    return ThreatResult(matches.isNotEmpty(), matches)
}
