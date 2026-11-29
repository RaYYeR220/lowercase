package app.lowercase.shared

// Port of shared/src/gate.ts.

data class GateResult(val ok: Boolean, val missing: List<Fact>)

private fun isDayOnly(fact: Fact) = fact.kind == FactKind.DATE && '-' !in fact.norm

private fun containsPhrase(text: String, phrase: String): Boolean =
    jsRegex("(?<![\\p{L}\\p{N}_])${escapeRegExp(phrase).replace(" ", "\\s+")}(?![\\p{L}\\p{N}_])", ignoreCase = true, unicode = true)
        .matcher(foldQuotes(text))
        .find()

private val EXPLICIT_HALF_OF_DAY = jsRegex("[ap]\\.?m\\b|noon|midnight", ignoreCase = true)
private val LEADING_ZERO = jsRegex("^0\\d")

/**
 * A clock time written without am/pm ("3:30", "at 9") is ambiguous; a suggestion that makes it explicit
 * ("3:30 pm") keeps it. The reverse (dropping a written am/pm) does not.
 */
private fun timeVariants(fact: Fact): List<String> {
    if (fact.kind != FactKind.TIME) return listOf(fact.norm)
    val hour = fact.norm.substring(0, 2).toInt()
    val explicit = EXPLICIT_HALF_OF_DAY.matcher(fact.raw).find() || LEADING_ZERO.matcher(jsTrim(fact.raw)).find()
    if (explicit || hour < 1 || hour > 11) return listOf(fact.norm)
    return listOf(fact.norm, (hour + 12).toString().padStart(2, '0') + fact.norm.substring(2))
}

private fun isKept(fact: Fact, offered: List<Fact>, suggestion: String): Boolean {
    if (fact.kind == FactKind.PLACE) return containsPhrase(suggestion, fact.norm)
    val accepted = timeVariants(fact)
    return offered.any { o -> o.kind == fact.kind && (o.norm in accepted || (isDayOnly(fact) && o.norm.endsWith("-${fact.norm}"))) }
}

/**
 * Facts lock: a suggestion is acceptable only if it keeps every fact of the draft (normalised, so "Fri 6pm" is kept
 * by "Friday at 6 pm"). A blank suggestion is never acceptable.
 */
fun gateSuggestion(draft: String, suggestion: String, kidNames: List<String> = emptyList()): GateResult {
    val required = extractFacts(draft, kidNames)
    if (jsTrim(suggestion).isEmpty()) return GateResult(false, required)
    val offered = extractFacts(suggestion, kidNames)
    val missing = required.filter { !isKept(it, offered, suggestion) }
    return GateResult(missing.isEmpty(), missing)
}
