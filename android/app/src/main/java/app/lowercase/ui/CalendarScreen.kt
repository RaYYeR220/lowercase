package app.lowercase.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.lowercase.AppGraph
import app.lowercase.ai.AIResult
import app.lowercase.ai.CalendarAnswer
import app.lowercase.ai.CalendarContext
import app.lowercase.ai.askCalendar
import app.lowercase.data.FamilyState
import app.lowercase.data.Proposal
import app.lowercase.data.ProposalStatus
import app.lowercase.data.overridesFrom
import app.lowercase.shared.GridDay
import app.lowercase.shared.Seat
import app.lowercase.shared.monthGrid
import java.time.LocalDate
import java.time.YearMonth
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class AskState(val busy: Boolean = false, val answer: AIResult<CalendarAnswer>? = null, val error: String? = null)

data class CalendarUi(
    val month: YearMonth,
    val days: List<GridDay>,
    val names: Pair<String, String>?,
    val mySeat: Seat?,
    /** Proposals waiting for this seat's answer. */
    val toDecide: List<Proposal>,
    val ask: AskState,
)

class CalendarViewModel(private val graph: AppGraph) : ViewModel() {
    private val month = MutableStateFlow(YearMonth.now())
    private val ask = MutableStateFlow(AskState())

    val ui: StateFlow<CalendarUi> = combine(graph.session.flow, month, ask) { s, m, a -> toUi(s, m, a) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), toUi(graph.session.flow.value, month.value, ask.value))

    private fun toUi(s: FamilyState, m: YearMonth, a: AskState): CalendarUi {
        val custody = s.family?.custody
        val days = custody?.let { runCatching { monthGrid(m.year, m.monthValue, it, overridesFrom(s.proposals)) }.getOrNull() }.orEmpty()
        return CalendarUi(
            month = m,
            days = days,
            names = s.family?.names?.let { it.a to it.b },
            mySeat = s.mySeat,
            toDecide = s.proposals.filter { it.status == ProposalStatus.PROPOSED && it.proposedBy != s.mySeat },
            ask = a,
        )
    }

    fun shiftMonth(by: Long) = month.update { it.plusMonths(by) }

    /** Natural-language request; the tools' proposals are written for the other parent to accept. */
    fun ask(question: String) {
        val s = graph.session.flow.value
        val family = s.family ?: return
        val custody = family.custody ?: return
        val me = s.mySeat ?: return
        ask.value = AskState(busy = true)
        viewModelScope.launch {
            try {
                val ctx = CalendarContext(custody, overridesFrom(s.proposals), LocalDate.now().toString(), me, family.names, family.kidNames)
                val r = graph.router.askCalendar(question, ctx)
                r.data?.proposals?.forEach { graph.repo?.proposeChange(family.id, it, me) }
                ask.value = AskState(answer = r)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                ask.value = AskState(error = e.message ?: "Could not ask.")
            }
        }
    }

    fun decide(p: Proposal, accept: Boolean) {
        val s = graph.session.flow.value
        val fid = s.fid ?: return
        val me = s.mySeat ?: return
        viewModelScope.launch { runCatching { graph.repo?.decideProposal(fid, p.id, accept, me) } }
    }
}

@Composable
fun CalendarScreen(vm: CalendarViewModel) {
    val ui by vm.ui.collectAsStateWithLifecycle()
    var question by remember { mutableStateOf("") }
    Column(Modifier.fillMaxSize().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            TextButton(onClick = { vm.shiftMonth(-1) }) { Text("<") }
            Text(ui.month.toString(), style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 12.dp))
            TextButton(onClick = { vm.shiftMonth(1) }) { Text(">") }
        }
        if (ui.days.isEmpty()) Text("No custody schedule yet.", style = MaterialTheme.typography.bodySmall)
        LazyVerticalGrid(GridCells.Fixed(7), Modifier.weight(1f)) {
            items(ui.days, key = { it.date }) { day ->
                val mine = day.owner == ui.mySeat
                Card(
                    Modifier.padding(2.dp),
                    colors = CardDefaults.cardColors(
                        containerColor = if (mine) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceVariant,
                    ),
                ) {
                    Column(Modifier.padding(4.dp)) {
                        Text(day.date.takeLast(2), style = MaterialTheme.typography.labelSmall)
                        Text(ui.names?.let { if (day.owner == Seat.A) it.first else it.second }?.take(1) ?: day.owner.id, style = MaterialTheme.typography.labelSmall)
                        if (day.handoff) Text("↔", style = MaterialTheme.typography.labelSmall)
                    }
                }
            }
        }
        ui.toDecide.forEach { p ->
            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(8.dp)) {
                    Text("${p.type.id}: ${p.payload.entries.joinToString { "${it.key} ${it.value}" }}", style = MaterialTheme.typography.bodySmall)
                    Row {
                        TextButton(onClick = { vm.decide(p, true) }) { Text("Accept") }
                        TextButton(onClick = { vm.decide(p, false) }) { Text("Decline") }
                    }
                }
            }
        }
        OutlinedTextField(question, { question = it }, Modifier.fillMaxWidth(), placeholder = { Text("Ask: swap Dec 12 for Dec 19") })
        Button(onClick = { vm.ask(question) }, enabled = question.isNotBlank() && !ui.ask.busy) { Text(if (ui.ask.busy) "Asking" else "Ask") }
        ui.ask.answer?.let { r ->
            Text(r.data?.answer ?: r.note.orEmpty(), style = MaterialTheme.typography.bodySmall)
            AiChip(r)
        }
        ui.ask.error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
    }
}
