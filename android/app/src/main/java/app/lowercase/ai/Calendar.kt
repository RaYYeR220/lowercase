package app.lowercase.ai

import app.lowercase.config.ConfigKey
import app.lowercase.config.fill
import app.lowercase.shared.Custody
import app.lowercase.shared.Override
import app.lowercase.shared.Seat
import app.lowercase.shared.jsRegex
import app.lowercase.shared.jsTrim
import app.lowercase.shared.monthGrid
import app.lowercase.shared.ownerOn
import java.time.LocalDate
import java.time.format.DateTimeParseException
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

// Port of web/src/ai/features/calendar.ts.

data class CalendarContext(
    val custody: Custody,
    val overrides: List<Override>,
    val today: String,
    val me: Seat,
    val names: SeatNames,
    val kidNames: List<String>,
)

data class CalendarAnswer(val proposals: List<ProposalDraft>, val answer: String)

private val DATE = jsRegex("\\d{4}-\\d{2}-\\d{2}")
private val TIME = jsRegex("\\d{2}:\\d{2}")
private const val MAX_RANGE_DAYS = 62

val CALENDAR_TOOLS: List<ToolDeclaration> = listOf(
    ToolDeclaration(
        name = "getSchedule",
        description = "Who has the children on each day of a date range (inclusive). Dates are YYYY-MM-DD.",
        parameters = listOf("from", "to"),
    ),
    ToolDeclaration(
        name = "proposeSwap",
        description = "Propose a custody trade: the user gives up `give` (a day they have the children) and takes `take` " +
            "(a day the other parent has them). Creates a proposal the other parent must accept.",
        parameters = listOf("give", "take", "note"),
        optional = listOf("note"),
    ),
    ToolDeclaration(
        name = "addEvent",
        description = "Propose a calendar event, e.g. a school concert or a dentist appointment. Creates a proposal the " +
            "other parent must accept.",
        parameters = listOf("title", "date", "time", "child"),
        optional = listOf("time", "child"),
    ),
)

private fun days(from: String, to: String): List<String> {
    val start = try { LocalDate.parse(from) } catch (_: DateTimeParseException) { return emptyList() }
    val end = try { LocalDate.parse(to) } catch (_: DateTimeParseException) { return emptyList() }
    val out = mutableListOf<String>()
    var d = start
    while (!d.isAfter(end) && out.size < MAX_RANGE_DAYS) {
        out += d.toString()
        d = d.plusDays(1)
    }
    return out
}

private fun obj(vararg pairs: Pair<String, Any>): JsonObject = JsonObject(
    pairs.associate { (k, v) ->
        k to when (v) {
            is String -> JsonPrimitive(v)
            is Boolean -> JsonPrimitive(v)
            is JsonArray -> v
            else -> JsonPrimitive(v.toString())
        }
    },
)

/** Runs one tool call locally. Tools never change the schedule; they only produce proposals. */
fun runCalendarTool(call: ToolCall, ctx: CalendarContext, proposals: MutableList<ProposalDraft>): JsonObject {
    fun str(k: String) = call.args[k].stringOrNull()?.let(::jsTrim).orEmpty()
    fun isDate(s: String) = DATE.matcher(s).matches()
    return when (call.name) {
        "getSchedule" -> {
            val from = str("from")
            val to = str("to")
            if (!isDate(from) || !isDate(to)) return obj("error" to "dates must be YYYY-MM-DD")
            val rows = days(from, to).map { d -> obj("date" to d, "with" to ctx.names[ownerOn(d, ctx.custody, ctx.overrides)]) }
            obj("days" to JsonArray(rows))
        }
        "proposeSwap" -> {
            val give = str("give")
            val take = str("take")
            if (!isDate(give) || !isDate(take)) return obj("error" to "dates must be YYYY-MM-DD")
            if (ownerOn(give, ctx.custody, ctx.overrides) != ctx.me) return obj("error" to "$give is not ${ctx.names[ctx.me]}'s day")
            if (ownerOn(take, ctx.custody, ctx.overrides) == ctx.me) return obj("error" to "$take is already ${ctx.names[ctx.me]}'s day")
            val payload = linkedMapOf("give" to give, "take" to take)
            if (str("note").isNotEmpty()) payload["note"] = str("note").take(300)
            proposals += ProposalDraft(ProposalType.SWAP, payload)
            obj("proposed" to true, "waitingFor" to ctx.names[ctx.me.other])
        }
        "addEvent" -> {
            val title = str("title")
            val date = str("date")
            if (title.isEmpty() || !isDate(date)) return obj("error" to "title and YYYY-MM-DD date are required")
            val payload = linkedMapOf("title" to title.take(200), "date" to date)
            if (TIME.matcher(str("time")).matches()) payload["time"] = str("time")
            if (str("child").isNotEmpty()) payload["child"] = str("child").take(100)
            proposals += ProposalDraft(ProposalType.EVENT, payload)
            obj("proposed" to true)
        }
        else -> obj("error" to "unknown tool ${call.name}")
    }
}

/** Natural-language calendar requests, answered in the cloud with function calling (tools never fall back). */
suspend fun Router.askCalendar(question: String, ctx: CalendarContext): AIResult<CalendarAnswer> {
    val requested = requestedMode(ConfigKey.MODE_CALENDAR)
    val blocked = cloudBlocked()
    if (blocked != null) {
        val r = AIResult<CalendarAnswer>(null, Source.RULES, 0, "none", null, "$blocked: use the swap form")
        record(FeatureId.CALENDAR, requested, r)
        return r
    }
    val month = monthGrid(ctx.today.substring(0, 4).toInt(), ctx.today.substring(5, 7).toInt(), ctx.custody, ctx.overrides)
    val system = fill(config.cfg(ConfigKey.PROMPT_CALENDAR), mapOf("today" to ctx.today, "me" to ctx.names[ctx.me])) +
        "\nChildren: ${ctx.kidNames.joinToString(", ")}. Handoffs at ${ctx.custody.handoffTime}. " +
        "This month starts with ${ctx.names[month.firstOrNull()?.owner ?: Seat.A]}."
    val name = config.cfg(ConfigKey.MODEL_MAIN)
    val proposals = mutableListOf<ProposalDraft>()
    val t0 = now()
    return try {
        val chat = gateway.toolChat(ToolChatRequest(name, system, CALENDAR_TOOLS, maxOutputTokens = 400))
        var res = chat.send(question)
        for (round in 0 until 4) {
            if (res.calls.isEmpty()) break
            res = chat.respond(res.calls.map { ToolResult(it.name, runCalendarTool(it, ctx, proposals), it.id) })
        }
        val r = AIResult(
            CalendarAnswer(proposals.toList(), jsTrim(res.text)),
            Source.IN_CLOUD,
            now() - t0,
            name,
            "your question and the custody days the model asked for",
        )
        record(FeatureId.CALENDAR, requested, r)
        r
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        val r = AIResult<CalendarAnswer>(null, Source.IN_CLOUD, now() - t0, name, null, shortError(e))
        record(FeatureId.CALENDAR, requested, r)
        r
    }
}
