package app.lowercase.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.lowercase.AppGraph
import app.lowercase.ai.CalendarContext
import app.lowercase.ai.ProposalDraft
import app.lowercase.ai.ProposalType
import app.lowercase.ai.SeatNames
import app.lowercase.ai.Source
import app.lowercase.ai.askCalendar
import app.lowercase.data.FamilyState
import app.lowercase.data.Proposal
import app.lowercase.data.overridesFrom
import app.lowercase.shared.GridDay
import app.lowercase.shared.Seat
import app.lowercase.shared.jsTrim
import app.lowercase.shared.monthGrid
import app.lowercase.ui.theme.LowercaseTheme
import java.time.Instant
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle
import java.util.Locale
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class AskAnswer(val text: String, val source: Source, val latencyMs: Long, val model: String, val proposals: Int)

data class CalendarUi(
    val month: YearMonth,
    val days: List<GridDay>,
    val lead: Int,
    val names: SeatNames,
    val mySeat: Seat?,
    val handoffTime: String,
    val pending: Set<String>,
    val events: Map<String, List<Proposal>>,
    val today: String,
    /** Why "Ask the calendar" can't run right now (offline, paused), or null. */
    val blocked: String?,
)

class CalendarViewModel(private val graph: AppGraph) : ViewModel() {
    private val month = MutableStateFlow(YearMonth.now())
    private val askingState = MutableStateFlow(false)
    private val answerState = MutableStateFlow<AskAnswer?>(null)
    private val noticeState = MutableStateFlow<String?>(null)

    val asking: StateFlow<Boolean> = askingState.asStateFlow()
    val answer: StateFlow<AskAnswer?> = answerState.asStateFlow()
    val notice: StateFlow<String?> = noticeState.asStateFlow()

    val ui: StateFlow<CalendarUi?> = combine(graph.session.flow, month, graph.router.override, graph.device.online) { s, m, _, _ -> toUi(s, m) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), toUi(graph.session.flow.value, month.value))

    private fun toUi(s: FamilyState, m: YearMonth): CalendarUi? {
        val family = s.family ?: return null
        val custody = family.custody ?: return null
        val days = runCatching { monthGrid(m.year, m.monthValue, custody, overridesFrom(s.proposals)) }.getOrNull() ?: return null
        return CalendarUi(
            month = m,
            days = days,
            lead = leadingBlanks(days.first().date),
            names = family.names,
            mySeat = s.mySeat,
            handoffTime = custody.handoffTime,
            pending = pendingSwapDays(s.proposals),
            events = acceptedEvents(s.proposals),
            today = LocalDate.now().toString(),
            blocked = graph.router.cloudBlocked(),
        )
    }

    fun shiftMonth(by: Long) = month.update { it.plusMonths(by) }

    /** A natural-language request, answered in the cloud with function calling; its proposals go to the thread. */
    fun ask(question: String) {
        val q = jsTrim(question)
        val s = graph.session.flow.value
        val family = s.family ?: return
        val custody = family.custody ?: return
        val me = s.mySeat ?: return
        if (q.isEmpty() || askingState.value) return
        askingState.value = true
        viewModelScope.launch {
            try {
                val ctx = CalendarContext(custody, overridesFrom(s.proposals), LocalDate.now().toString(), me, family.names, family.kidNames)
                val r = graph.router.askCalendar(q, ctx)
                val drafts = r.data?.proposals.orEmpty()
                drafts.forEach { graph.session.propose(it) }
                val text = r.data?.answer?.takeIf { it.isNotEmpty() } ?: r.note ?: "No answer."
                answerState.value = AskAnswer(text, r.source, r.latencyMs, r.model, drafts.size)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                noticeState.value = "Could not send the proposal: ${e.message ?: e.javaClass.simpleName}"
            } finally {
                askingState.value = false
            }
        }
    }

    /** "Swap without AI". */
    fun proposeSwap(give: String, take: String, done: () -> Unit) {
        viewModelScope.launch {
            try {
                graph.session.propose(ProposalDraft(ProposalType.SWAP, linkedMapOf("give" to give, "take" to take)))
                done()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                noticeState.value = "Could not send the proposal: ${e.message ?: e.javaClass.simpleName}"
            }
        }
    }

    fun clearNotice() {
        noticeState.value = null
    }
}

private val WEEKDAYS = listOf("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun CalendarScreen(vm: CalendarViewModel) {
    val ui by vm.ui.collectAsStateWithLifecycle()
    val asking by vm.asking.collectAsStateWithLifecycle()
    val answer by vm.answer.collectAsStateWithLifecycle()
    val notice by vm.notice.collectAsStateWithLifecycle()
    val c = LowercaseTheme.colors
    val u = ui
    if (u == null) {
        Box(Modifier.fillMaxSize().padding(24.dp)) { Hint("No custody schedule yet.") }
        return
    }
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = { vm.shiftMonth(-1) }) { Icon(LcIcons.ChevronLeft, contentDescription = "Previous month", tint = c.ink) }
            Text(
                u.month.format(DateTimeFormatter.ofPattern("MMMM yyyy", Locale.getDefault())),
                Modifier.weight(1f).semantics { heading() },
                style = MaterialTheme.typography.titleMedium,
                textAlign = TextAlign.Center,
            )
            IconButton(onClick = { vm.shiftMonth(1) }) { Icon(LcIcons.ChevronRight, contentDescription = "Next month", tint = c.ink) }
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), itemVerticalAlignment = Alignment.CenterVertically) {
            Swatch(c.seatA)
            Text(u.names.a, style = MaterialTheme.typography.bodySmall, color = c.ink2)
            Swatch(c.seatB)
            Text(u.names.b, style = MaterialTheme.typography.bodySmall, color = c.ink2)
            HandoffBar(Modifier.heightIn(min = 12.dp))
            Text("handoffs at ${u.handoffTime}", style = MaterialTheme.typography.bodySmall, color = c.ink2)
        }
        MonthGrid(u)

        AskTheCalendar(u.blocked, asking, answer, onAsk = vm::ask)
        notice?.let { Notice(it, onDismiss = vm::clearNotice) }
        SwapForm(onPropose = vm::proposeSwap)
    }
}

@Composable
private fun Swatch(color: androidx.compose.ui.graphics.Color) {
    Box(Modifier.size(12.dp).clip(LowercaseTheme.shapes.xs).background(color).border(1.dp, LowercaseTheme.colors.line, LowercaseTheme.shapes.xs))
}

@Composable
private fun HandoffBar(modifier: Modifier = Modifier) {
    Box(modifier.width(2.dp).heightIn(min = 14.dp).background(LowercaseTheme.colors.ink3, LowercaseTheme.shapes.xs))
}

@Composable
private fun MonthGrid(u: CalendarUi) {
    val c = LowercaseTheme.colors
    val cells: List<GridDay?> = List(u.lead) { null } + u.days
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(Modifier.clearAndSetSemantics { }) {
            WEEKDAYS.forEach { Text(it, Modifier.weight(1f), style = LowercaseTheme.type.meta, color = c.ink3, textAlign = TextAlign.Center) }
        }
        cells.chunked(7).forEach { week ->
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                for (i in 0 until 7) {
                    val day = week.getOrNull(i)
                    if (day == null) Box(Modifier.weight(1f)) else DayCell(day, u, Modifier.weight(1f))
                }
            }
        }
    }
}

@Composable
private fun DayCell(d: GridDay, u: CalendarUi, modifier: Modifier) {
    val c = LowercaseTheme.colors
    val shape = LowercaseTheme.shapes.sm
    val today = d.date == u.today
    val pending = d.date in u.pending
    val events = u.events[d.date].orEmpty()
    val date = LocalDate.parse(d.date)
    val spoken = buildString {
        append(date.dayOfWeek.getDisplayName(TextStyle.FULL, Locale.getDefault())).append(' ')
        append(date.month.getDisplayName(TextStyle.FULL, Locale.getDefault())).append(' ').append(date.dayOfMonth)
        append(": with ").append(u.names[d.owner]).append('.')
        if (d.handoff) append(" Handoff at ${u.handoffTime}.")
        if (today) append(" Today.")
        if (pending) append(" A swap for this day is waiting for an answer.")
        events.forEach { append(" ").append(it.payload["title"].orEmpty()).append('.') }
    }
    val accent = c.accent
    Box(
        modifier
            .heightIn(min = 58.dp)
            .clip(shape)
            .background(if (d.owner == Seat.A) c.seatA else c.seatB)
            .then(if (today) Modifier.border(1.dp, c.ink, shape) else Modifier)
            .drawBehind {
                if (pending) {
                    drawRoundRect(
                        color = accent,
                        topLeft = Offset(1f, 1f),
                        size = Size(size.width - 2f, size.height - 2f),
                        cornerRadius = CornerRadius(8.dp.toPx()),
                        style = Stroke(width = 1.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(6f, 5f))),
                    )
                }
            }
            .clearAndSetSemantics { contentDescription = spoken },
    ) {
        if (d.handoff) HandoffBar(Modifier.align(Alignment.CenterStart).padding(vertical = 8.dp))
        Column(Modifier.padding(6.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                date.dayOfMonth.toString(),
                style = MaterialTheme.typography.bodySmall.copy(fontWeight = if (today) FontWeight.SemiBold else FontWeight.Normal),
                color = c.ink,
            )
            events.forEach { e ->
                Text(
                    e.payload["title"].orEmpty(),
                    Modifier.background(c.surface, LowercaseTheme.shapes.xs).padding(horizontal = 3.dp),
                    style = LowercaseTheme.type.meta,
                    color = c.ink,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

@Composable
private fun AskTheCalendar(blocked: String?, asking: Boolean, answer: AskAnswer?, onAsk: (String) -> Unit) {
    val c = LowercaseTheme.colors
    var q by rememberSaveable { mutableStateOf("") }
    val enabled = blocked == null && !asking
    val submit = {
        if (q.isNotBlank() && enabled) {
            onAsk(q)
            q = ""
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        SectionTitle("Ask the calendar")
        OutlinedTextField(
            value = q,
            onValueChange = { q = it },
            modifier = Modifier.fillMaxWidth(),
            enabled = enabled,
            singleLine = true,
            label = { Text("Your request") },
            placeholder = { Text(if (blocked != null) "Unavailable: $blocked. Use the form below." else "e.g. Can I swap my Dec 5 weekend for Dec 12?") },
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Send),
            keyboardActions = KeyboardActions(onSend = { submit() }),
            colors = fieldColors(),
            shape = LowercaseTheme.shapes.md,
        )
        PrimaryButton(if (asking) "Asking…" else "Ask", onClick = submit, enabled = enabled && q.isNotBlank(), busy = asking)
        answer?.let { a ->
            Panel(Modifier.fillMaxWidth()) {
                Text(a.text, style = MaterialTheme.typography.bodyMedium, color = c.ink)
                if (a.proposals > 0) {
                    Text(
                        if (a.proposals == 1) "Proposal sent for approval." else "${a.proposals} proposals sent for approval.",
                        style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold),
                        color = c.ink,
                    )
                }
                AiChip(a.source, a.latencyMs, a.model)
            }
        }
        Hint("Uses the cloud with function calling. The calendar only changes when the other parent accepts.")
    }
}

private val PICKER_DATE: DateTimeFormatter = DateTimeFormatter.ofPattern("EEE, MMM d", Locale.getDefault())

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
private fun SwapForm(onPropose: (String, String, () -> Unit) -> Unit) {
    var give by rememberSaveable { mutableStateOf("") }
    var take by rememberSaveable { mutableStateOf("") }
    var picking by rememberSaveable { mutableStateOf<String?>(null) }
    Panel(Modifier.fillMaxWidth()) {
        SectionTitle("Swap without AI")
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            SecondaryButton(if (give.isEmpty()) "I give: pick a day" else "I give ${LocalDate.parse(give).format(PICKER_DATE)}", onClick = { picking = "give" })
            SecondaryButton(if (take.isEmpty()) "I take: pick a day" else "I take ${LocalDate.parse(take).format(PICKER_DATE)}", onClick = { picking = "take" })
        }
        PrimaryButton("Propose", onClick = { onPropose(give, take) { give = ""; take = "" } }, enabled = give.isNotEmpty() && take.isNotEmpty())
    }
    val which = picking
    if (which != null) {
        val current = if (which == "give") give else take
        val state = rememberDatePickerState(
            initialSelectedDateMillis = (current.ifEmpty { LocalDate.now().toString() }).let { LocalDate.parse(it).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli() },
        )
        DatePickerDialog(
            onDismissRequest = { picking = null },
            confirmButton = {
                GhostButton("OK", onClick = {
                    state.selectedDateMillis?.let { ms ->
                        val d = Instant.ofEpochMilli(ms).atZone(ZoneOffset.UTC).toLocalDate().toString()
                        if (which == "give") give = d else take = d
                    }
                    picking = null
                })
            },
            dismissButton = { GhostButton("Cancel", onClick = { picking = null }) },
        ) {
            DatePicker(state = state, title = { Text(if (which == "give") "Day you give" else "Day you take", Modifier.padding(start = 24.dp, top = 16.dp)) })
        }
    }
}
