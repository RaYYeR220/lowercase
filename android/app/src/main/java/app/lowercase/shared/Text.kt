package app.lowercase.shared

import java.util.regex.Matcher
import java.util.regex.Pattern

// Text helpers shared by the ports (shared/src/text.ts) plus a small bridge from JavaScript regex
// sources to java.util.regex, so the patterns read the same as the TypeScript originals.

internal interface Range {
    val start: Int
    val end: Int
}

internal data class Match(val text: String, override val start: Int, override val end: Int) : Range

/** Curly quotes to straight ones. Length-preserving, so offsets in the result are offsets in the input. */
fun foldQuotes(text: String): String =
    text.replace('‘', '\'').replace('’', '\'').replace('“', '"').replace('”', '"')

private val REGEXP_SPECIALS = ".*+?^\${}()|[]\\".toSet()

/** Escapes the characters JavaScript's RegExp treats as syntax (same set as the web helper). */
fun escapeRegExp(text: String): String = buildString {
    for (c in text) {
        if (c in REGEXP_SPECIALS) append('\\')
        append(c)
    }
}

internal fun overlaps(x: Range, y: Range): Boolean = x.start < y.end && y.start < x.end

/** Keeps non-overlapping ranges, preferring the earliest start and then the longest; ordered by start. */
internal fun <T : Range> pickEarliestLongest(ranges: List<T>): List<T> {
    val sorted = ranges.sortedWith(compareBy<T> { it.start }.thenByDescending { it.end })
    val kept = mutableListOf<T>()
    for (range in sorted) {
        val last = kept.lastOrNull()
        if (last == null || !overlaps(last, range)) kept += range
    }
    return kept
}

/** JavaScript's `\s`: ECMAScript WhiteSpace and LineTerminator code points. */
internal const val JS_WHITESPACE = "\\t\\n\\u000B\\f\\r \\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF"
private const val JS_WORD = "A-Za-z0-9_"

private val JS_WS_RUN: Pattern = Pattern.compile("[$JS_WHITESPACE]+")

/** `String.prototype.trim` (Kotlin's trim uses a different whitespace set). */
fun jsTrim(text: String): String {
    var start = 0
    var end = text.length
    while (start < end && isJsWhitespace(text[start])) start++
    while (end > start && isJsWhitespace(text[end - 1])) end--
    return text.substring(start, end)
}

private fun isJsWhitespace(c: Char): Boolean =
    c == '\t' || c == '\n' || c == '\u000B' || c == '\u000C' || c == '\r' || c == ' ' || c == ' ' ||
        c == ' ' || c in ' '..' ' || c == ' ' || c == ' ' || c == ' ' ||
        c == ' ' || c == '　' || c == '﻿'

/** `text.split(/\s+/)`. */
internal fun splitWhitespace(text: String): List<String> = JS_WS_RUN.split(text, -1).toList()

/** `text.replace(/\s+/g, ' ')`. */
internal fun collapseWhitespace(text: String): String = JS_WS_RUN.matcher(text).replaceAll(" ")

/**
 * Rewrites a JavaScript regex source for java.util.regex with JavaScript meaning: `\s \d \w \b` become
 * explicit ASCII/ECMAScript classes (Android's ICU engine and the JVM disagree on their Unicode forms).
 */
internal fun jsToJavaSource(source: String): String {
    val out = StringBuilder(source.length + 16)
    var inClass = false
    var i = 0
    while (i < source.length) {
        val c = source[i]
        if (c == '\\' && i + 1 < source.length) {
            val n = source[i + 1]
            val replacement = if (inClass) {
                when (n) {
                    's' -> JS_WHITESPACE
                    'd' -> "0-9"
                    'w' -> JS_WORD
                    else -> null
                }
            } else {
                when (n) {
                    's' -> "[$JS_WHITESPACE]"
                    'S' -> "[^$JS_WHITESPACE]"
                    'd' -> "[0-9]"
                    'D' -> "[^0-9]"
                    'w' -> "[$JS_WORD]"
                    'W' -> "[^$JS_WORD]"
                    'b' -> "(?:(?<=[$JS_WORD])(?![$JS_WORD])|(?<![$JS_WORD])(?=[$JS_WORD]))"
                    'B' -> "(?:(?<=[$JS_WORD])(?=[$JS_WORD])|(?<![$JS_WORD])(?![$JS_WORD]))"
                    else -> null
                }
            }
            if (replacement != null) out.append(replacement) else out.append(c).append(n)
            i += 2
            continue
        }
        if (c == '[' && !inClass) inClass = true else if (c == ']' && inClass) inClass = false
        out.append(c)
        i++
    }
    return out.toString()
}

/**
 * Compiles a JavaScript regex source. `ignoreCase` = the `i` flag, `unicode` = the `u` flag (Unicode case
 * folding). Throws [java.util.regex.PatternSyntaxException] for an invalid source.
 */
fun jsRegex(source: String, ignoreCase: Boolean = false, unicode: Boolean = false): Pattern {
    var flags = 0
    if (ignoreCase) flags = flags or Pattern.CASE_INSENSITIVE
    if (ignoreCase && unicode) flags = flags or Pattern.UNICODE_CASE
    return Pattern.compile(jsToJavaSource(source), flags)
}

/**
 * Compiles a lowercase phrase or pattern source into a case-insensitive regex that only matches whole
 * words: a space in the source matches any run of whitespace.
 */
internal fun phraseRegExp(source: String): Pattern =
    jsRegex("(?<![\\p{L}\\p{N}_])(?:${source.replace(" ", "\\s+")})(?![\\p{L}\\p{N}_])", ignoreCase = true, unicode = true)

/** All non-empty matches of `pattern` in `searchIn`, reported with the text of `original` at the same offsets. */
internal fun findAll(pattern: Pattern, searchIn: String, original: String = searchIn): List<Match> {
    val found = mutableListOf<Match>()
    val m = pattern.matcher(searchIn)
    while (m.find()) {
        if (m.start() == m.end()) continue
        found += Match(original.substring(m.start(), m.end()), m.start(), m.end())
    }
    return found
}

/** Runs `block` for every match, like iterating `String.prototype.matchAll`. */
internal inline fun Pattern.forEachMatch(text: String, block: (Matcher) -> Unit) {
    val m = matcher(text)
    while (m.find()) block(m)
}
