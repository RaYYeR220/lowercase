package app.lowercase.shared

import java.time.DateTimeException
import java.time.DayOfWeek
import java.time.LocalDate

// Port of shared/src/schedule.ts. All math in UTC days (epoch days).

data class GridDay(val date: String, val owner: Seat, val handoff: Boolean)

/** Owner per day of a 14-day cycle starting on the anchor Monday: F = `first`, O = the other seat. */
private val CYCLE = mapOf(
    CustodyPattern.TWO_TWO_THREE to "FFOOFFFOOFFOOO",
    CustodyPattern.ALT_WEEK to "FFFFFFFOOOOOOO",
    CustodyPattern.EOW to "FFFFFFFFFFFFOO",
)

private val ISO_DATE = Regex("([0-9]{4})-([0-9]{2})-([0-9]{2})")

/** Days since 1970-01-01 (UTC), or null when the parts are not a real calendar date. */
private fun utcDay(year: Int, month: Int, day: Int): Long? =
    try {
        LocalDate.of(year, month, day).toEpochDay()
    } catch (_: DateTimeException) {
        null
    }

private fun parseDate(date: String): Long {
    val m = ISO_DATE.matchEntire(date)
    val day = m?.let { utcDay(it.groupValues[1].toInt(), it.groupValues[2].toInt(), it.groupValues[3].toInt()) }
    return day ?: throw IllegalArgumentException("not a YYYY-MM-DD date: $date")
}

private fun formatDate(day: Long): String = LocalDate.ofEpochDay(day).toString()

/** Returns the owner of a day number under the pattern, ignoring overrides. */
private fun patternOwner(c: Custody): (Long) -> Seat {
    val cycle = CYCLE.getValue(c.pattern)
    val anchor = parseDate(c.anchor)
    require(LocalDate.ofEpochDay(anchor).dayOfWeek == DayOfWeek.MONDAY) { "custody anchor must be a Monday: ${c.anchor}" }
    return { day ->
        val i = (((day - anchor) % 14) + 14) % 14
        if (cycle[i.toInt()] == 'F') c.first else c.first.other
    }
}

/** Later overrides for the same date win. */
private fun overrideMap(overrides: List<Override>): Map<String, Seat> = overrides.associate { it.date to it.owner }

/** Whose day it is. Overrides (accepted swaps) win over the pattern. */
fun ownerOn(date: String, c: Custody, overrides: List<Override> = emptyList()): Seat {
    val day = parseDate(date)
    val owner = patternOwner(c)
    return overrideMap(overrides)[date] ?: owner(day)
}

/** One row per day of the month; `handoff` marks a change of owner from the previous day. */
fun monthGrid(year: Int, month1to12: Int, c: Custody, overrides: List<Override> = emptyList()): List<GridDay> {
    require(month1to12 in 1..12) { "month must be 1..12: $month1to12" }
    val first = utcDay(year, month1to12, 1) ?: throw IllegalArgumentException("not a valid year: $year")
    val owner = patternOwner(c)
    val swapped = overrideMap(overrides)
    val ownerOf = { day: Long -> swapped[formatDate(day)] ?: owner(day) }

    val next = if (month1to12 == 12) utcDay(year + 1, 1, 1)!! else utcDay(year, month1to12 + 1, 1)!!
    val rows = mutableListOf<GridDay>()
    var previous = ownerOf(first - 1)
    for (day in first until next) {
        val current = ownerOf(day)
        rows += GridDay(formatDate(day), current, current != previous)
        previous = current
    }
    return rows
}
