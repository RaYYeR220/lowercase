package app.lowercase.shared

// Port of shared/src/spans.ts.

/** Case- and quote-insensitive form of a string, one UTF-16 unit per input unit so offsets carry over. */
private fun fold(text: String): String {
    val folded = foldQuotes(text)
    val out = StringBuilder(folded.length)
    for (unit in folded) {
        val lower = unit.toString().lowercase()
        out.append(if (lower.length == 1) lower[0] else unit)
    }
    return out.toString()
}

private class Located(val span: LocatedSpan) : Range {
    override val start get() = span.start
    override val end get() = span.end
}

/**
 * Maps model-reported spans back to offsets in the text. Matching is case-insensitive on the trimmed span text;
 * the k-th repeat of a span text maps to its k-th occurrence. Unmatched spans are dropped and overlaps keep the
 * earliest, then the longest.
 */
fun locateSpans(text: String, spans: List<ToneSpan>): List<LocatedSpan> {
    val haystack = fold(text)
    val nextFrom = mutableMapOf<String, Int>()
    val located = mutableListOf<Located>()
    for (span in spans) {
        val needle = fold(jsTrim(span.text))
        if (needle.isEmpty()) continue
        val start = haystack.indexOf(needle, nextFrom[needle] ?: 0)
        if (start < 0) continue
        val end = start + needle.length
        nextFrom[needle] = end
        located += Located(LocatedSpan(text.substring(start, end), span.kind, span.why, start, end))
    }
    return pickEarliestLongest(located).map { it.span }
}
