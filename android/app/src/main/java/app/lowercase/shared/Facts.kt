package app.lowercase.shared

import java.math.BigInteger
import java.time.YearMonth
import java.util.regex.Matcher
import java.util.regex.Pattern

// Port of shared/src/facts.ts. Patterns are the TypeScript sources, compiled with JavaScript meaning.

private class Found(override val start: Int, override val end: Int, val fact: Fact) : Range

private fun pad2(n: Int): String = n.toString().padStart(2, '0')

private fun hhmm(hour: Int, minute: Int = 0): String = "${pad2(hour)}:${pad2(minute)}"

private val FULL_WEEKDAYS = listOf("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
private val SHORT_WEEKDAYS = listOf("mon", "tue", "tues", "wed", "weds", "thu", "thur", "thurs", "fri", "sat", "sun")

/** Abbreviations that are also ordinary words ("c'mon", "we sat", "the sun"): only facts when capitalised. */
private val CAPITALISED_ONLY = setOf("mon", "wed", "weds", "sat", "sun")
private val MONTHS = listOf(
    "january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december",
)
private val SHORT_MONTHS = listOf("jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec")

private val MONTH = "(" + (MONTHS + SHORT_MONTHS).sortedByDescending { it.length }.joinToString("|") + ")"
private const val ORDINAL = "(?:st|nd|rd|th)"
private const val UNITS =
    "(?:min|mins|minutes?|hrs?|hours?|days?|weeks?|months?|years?|dollars?|bucks?|cents?|kids?|times?|percent|people)"

/** What may not follow a bare hour: more digits, a percent sign or a unit word. */
private const val NOT_AN_HOUR = "(?![:.,/]\\d|\\s*%|\\s+$UNITS\\b)"

private val WEEKDAY_RE = jsRegex("\\b(?:(${FULL_WEEKDAYS.joinToString("|")})s?|(${SHORT_WEEKDAYS.joinToString("|")}))\\b", ignoreCase = true)
private val MONTH_FIRST_RE = jsRegex("\\b$MONTH\\.?\\s+(?:the\\s+)?(\\d{1,2})$ORDINAL?\\b(?:,?\\s+(\\d{4})\\b)?", ignoreCase = true)
private val DAY_FIRST_RE = jsRegex("\\b(?:the\\s+)?(\\d{1,2})$ORDINAL?\\s+(?:of\\s+)?$MONTH\\b", ignoreCase = true)
private val NUMERIC_DATE_RE = jsRegex("\\b(\\d{1,2})/(\\d{1,2})(?:/(\\d{4}|\\d{2}))?\\b")
private val DAY_ONLY_RE = jsRegex("\\bthe\\s+(\\d{1,2})$ORDINAL\\b", ignoreCase = true)
private val MERIDIEM_RE = jsRegex("\\b(\\d{1,2})(?::([0-5]\\d))?\\s*([ap])(?:m\\b|\\.m\\b\\.?)", ignoreCase = true)
private val CLOCK_RE = jsRegex("\\b([01]?\\d|2[0-3]):([0-5]\\d)\\b")
private val NOON_RE = jsRegex("\\b(?:12\\s*)?(noon|midday|midnight)\\b", ignoreCase = true)
private val OCLOCK_RE = jsRegex("\\b(\\d{1,2})\\s*o'?clock\\b", ignoreCase = true)
private val BARE_HOUR_RE = jsRegex("\\b(?:at|by|until|before|after)\\s+(\\d{1,2})\\b$NOT_AN_HOUR", ignoreCase = true)
private val PAIRED_HOUR_RE = jsRegex("\\s*,?\\s*not\\s+(\\d{1,2})\\b$NOT_AN_HOUR", ignoreCase = true)
private val DOLLAR_SIGN_RE = jsRegex("\\$\\s?(\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.(\\d{1,2}))?(?!\\d)")
private val DOLLAR_WORD_RE = jsRegex("\\b(\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.(\\d{1,2}))?\\s*(?:dollars?|bucks?|usd)\\b", ignoreCase = true)
private val CENTS_RE = jsRegex("\\b(\\d+)\\s*cents?\\b", ignoreCase = true)
private const val PLACE_WORD = "(?:(?:Dr|St|Mt|Mr|Mrs|Ms)\\.|\\p{Lu}[\\p{L}\\p{N}'-]*)"
private val PLACE_RE = jsRegex(
    "(?<![\\p{L}\\p{N}_])(?:[Aa]t|[Tt]o)\\s+($PLACE_WORD(?:(?:\\s+of\\s+|\\s+&\\s+|\\s+)$PLACE_WORD)*)",
    unicode = true,
)
private val PLACE_WORD_RE = jsRegex(PLACE_WORD, unicode = true)
private val TRAILING_POSSESSIVE = Regex("'s$")
private val TRAILING_S = Regex("s$")

private fun monthNumber(name: String): Int {
    val prefix = name.lowercase().take(3)
    return MONTHS.indexOfFirst { it.startsWith(prefix) } + 1
}

private fun isRealDate(month: Int, day: Int, year: Int? = null): Boolean {
    if (month < 1 || month > 12 || day < 1) return false
    // Date.UTC maps years 0..99 to 1900..1999.
    val y = (year ?: 2000).let { if (it in 0..99) it + 1900 else it }
    return day <= YearMonth.of(y, month).lengthOfMonth()
}

private fun fullYear(digits: String?): Int? = when {
    digits == null -> null
    digits.length == 2 -> 2000 + digits.toInt()
    else -> digits.toInt()
}

private fun cents(whole: String, fraction: String?): String =
    (BigInteger(whole.replace(",", "")) * BigInteger.valueOf(100) + BigInteger((fraction ?: "").padEnd(2, '0'))).toString()

private class Collector(val text: String) {
    val found = mutableListOf<Found>()

    /** Adds a fact unless it overlaps one found earlier (earlier calls have priority). */
    fun add(start: Int, end: Int, kind: FactKind, norm: String) {
        if (found.any { it.start < end && start < it.end }) return
        found += Found(start, end, Fact(kind, text.substring(start, end), norm))
    }

    /** Runs a regex over the folded text; `norm` returns null to skip a match. With `group`, only that group is the fact. */
    fun scan(pattern: Pattern, folded: String, kind: FactKind, group: Int = 0, norm: (Matcher) -> String?) {
        pattern.forEachMatch(folded) { m ->
            val value = norm(m) ?: return@forEachMatch
            add(m.start(group), m.end(group), kind, value)
        }
    }
}

private fun scanMoney(c: Collector, folded: String) {
    c.scan(DOLLAR_SIGN_RE, folded, FactKind.MONEY) { cents(it.group(1), it.group(2)) }
    c.scan(DOLLAR_WORD_RE, folded, FactKind.MONEY) { cents(it.group(1), it.group(2)) }
    c.scan(CENTS_RE, folded, FactKind.MONEY) { BigInteger(it.group(1)).toString() }
}

private fun scanDates(c: Collector, folded: String) {
    fun date(month: Int, day: Int, year: Int? = null): String? =
        if (isRealDate(month, day, year)) "${pad2(month)}-${pad2(day)}" else null
    c.scan(MONTH_FIRST_RE, folded, FactKind.DATE) { date(monthNumber(it.group(1)), it.group(2).toInt(), fullYear(it.group(3))) }
    c.scan(DAY_FIRST_RE, folded, FactKind.DATE) { date(monthNumber(it.group(2)), it.group(1).toInt()) }
    c.scan(NUMERIC_DATE_RE, folded, FactKind.DATE) { date(it.group(1).toInt(), it.group(2).toInt(), fullYear(it.group(3))) }
    c.scan(DAY_ONLY_RE, folded, FactKind.DATE) {
        val day = it.group(1).toInt()
        if (isRealDate(1, day)) pad2(day) else null
    }
}

private fun scanTimes(c: Collector, folded: String) {
    fun inHour(h: Int, from: Int, to: Int) = h in from..to
    c.scan(MERIDIEM_RE, folded, FactKind.TIME) {
        val hour = it.group(1).toInt()
        if (!inHour(hour, 1, 12)) return@scan null
        val pm = it.group(3).lowercase() == "p"
        hhmm(hour % 12 + if (pm) 12 else 0, it.group(2)?.toInt() ?: 0)
    }
    c.scan(CLOCK_RE, folded, FactKind.TIME) { hhmm(it.group(1).toInt(), it.group(2).toInt()) }
    c.scan(NOON_RE, folded, FactKind.TIME) { if (it.group(1).lowercase() == "midnight") "00:00" else "12:00" }
    c.scan(OCLOCK_RE, folded, FactKind.TIME) { if (inHour(it.group(1).toInt(), 1, 12)) hhmm(it.group(1).toInt()) else null }
    c.scan(BARE_HOUR_RE, folded, FactKind.TIME, group = 1) { if (inHour(it.group(1).toInt(), 1, 12)) hhmm(it.group(1).toInt()) else null }

    // "6pm not 5": the bare hour after "not" takes the preceding time's half of the day.
    val times = c.found.filter { it.fact.kind == FactKind.TIME }.sortedBy { it.start }
    for (time in times) {
        val m = PAIRED_HOUR_RE.matcher(folded)
        m.region(time.end, folded.length)
        m.useTransparentBounds(true)
        m.useAnchoringBounds(false)
        if (!m.lookingAt()) continue
        val hour = m.group(1).toInt()
        if (!inHour(hour, 1, 12)) continue
        val afternoon = time.fact.norm.substring(0, 2).toInt() >= 12
        val end = m.end()
        c.add(end - m.group(1).length, end, FactKind.TIME, hhmm(if (hour == 12) 12 else if (afternoon) hour + 12 else hour))
    }
}

private fun scanWeekdays(c: Collector, folded: String) {
    c.scan(WEEKDAY_RE, folded, FactKind.WEEKDAY) {
        val word = it.group(1) ?: it.group(2)
        val lower = word.lowercase()
        if (it.group(2) != null && lower in CAPITALISED_ONLY && word[0] == lower[0]) null else lower.take(3)
    }
}

private fun scanNames(c: Collector, folded: String, kidNames: List<String>) {
    val seen = mutableSetOf<String>()
    for (name in kidNames) {
        val norm = foldQuotes(jsTrim(name)).lowercase()
        if (norm.isEmpty() || !seen.add(norm)) continue
        val pattern = jsRegex("(?<![\\p{L}\\p{N}_])${escapeRegExp(norm)}(?![\\p{L}\\p{N}_])", ignoreCase = true, unicode = true)
        c.scan(pattern, folded, FactKind.NAME) { norm }
    }
}

/** Words that follow "at"/"to" capitalised (sentence case or shouting) without naming a place. */
private val COMMON_WORDS = setOf(
    "a", "an", "the", "this", "that", "these", "those", "every", "each", "all", "any", "some", "no", "none",
    "my", "your", "his", "her", "its", "our", "their", "me", "you", "him", "us", "them", "it", "least", "most",
    "everyone", "everybody", "anyone", "anybody", "nobody", "everything", "anything", "nothing", "something",
    "always", "never", "again", "last", "next", "first", "once", "home", "work", "school", "bed", "night",
)

private fun scanPlaces(c: Collector, folded: String, kidNames: List<String>) {
    val stopWords = (FULL_WEEKDAYS + SHORT_WEEKDAYS + MONTHS + SHORT_MONTHS + kidNames.map { foldQuotes(jsTrim(it)).lowercase() }).toSet()

    // A place never starts with (and stops before) a weekday, month, kid name, "I", a pronoun or determiner,
    // or a shouted common word; plurals and possessives count.
    fun isStopWord(word: String): Boolean {
        val lower = TRAILING_POSSESSIVE.replaceFirst(word.lowercase(), "")
        return word == "I" ||
            word.startsWith("I'") ||
            lower in COMMON_WORDS ||
            lower in stopWords ||
            TRAILING_S.replaceFirst(lower, "") in stopWords
    }
    PLACE_RE.forEachMatch(folded) { m ->
        val phrase = m.group(1)
        val phraseStart = m.end() - phrase.length
        var keptEnd = 0
        val words = PLACE_WORD_RE.matcher(phrase)
        while (words.find()) {
            if (isStopWord(words.group())) break
            keptEnd = words.end()
        }
        if (keptEnd == 0) return@forEachMatch
        val raw = phrase.substring(0, keptEnd)
        c.add(phraseStart, phraseStart + keptEnd, FactKind.PLACE, collapseWhitespace(raw.lowercase()))
    }
}

/**
 * Deterministic facts in a message: weekdays, dates, times, money, the family's kid names and capitalised places
 * after "at"/"to". Ordered by position, one fact per kind + norm. Rules: shared/fixtures/README.md.
 */
fun extractFacts(text: String, kidNames: List<String> = emptyList()): List<Fact> {
    val folded = foldQuotes(text)
    val c = Collector(text)
    scanMoney(c, folded)
    scanDates(c, folded)
    scanTimes(c, folded)
    scanWeekdays(c, folded)
    scanNames(c, folded, kidNames)
    scanPlaces(c, folded, kidNames)

    val seen = mutableSetOf<String>()
    return c.found.sortedBy { it.start }.map { it.fact }.filter { seen.add("${it.kind.id}:${it.norm}") }
}
