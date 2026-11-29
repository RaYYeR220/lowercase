package app.lowercase.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.PrimaryTabRow
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import app.lowercase.AppGraph
import app.lowercase.ai.DeviceStatus
import app.lowercase.ai.WarmState
import app.lowercase.data.BOT_UID
import app.lowercase.data.FamilyState
import app.lowercase.shared.Seat
import app.lowercase.ui.theme.LowercaseTheme
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.launch

enum class Tab(val label: String) {
    MESSAGES("Messages"),
    CALENDAR("Calendar"),
    EXPENSES("Expenses"),
    RECORD("Record"),
}

class ShellViewModel(val graph: AppGraph) : ViewModel() {
    val session: StateFlow<FamilyState> = graph.session.flow
    val status: StateFlow<DeviceStatus?> = graph.device.status
    val warm: StateFlow<WarmState> = graph.device.warm
    val online: StateFlow<Boolean> = graph.device.online

    private val releasingState = MutableStateFlow(false)

    /** "Give the seat back" is on its way to the server. */
    val releasing: StateFlow<Boolean> = releasingState.asStateFlow()

    init {
        graph.device.start()
    }

    private val noticeState = MutableStateFlow<String?>(null)
    val notice: StateFlow<String?> = noticeState.asStateFlow()

    fun releaseSeat() {
        if (releasingState.value) return
        releasingState.value = true
        noticeState.value = null
        viewModelScope.launch {
            try {
                graph.session.releaseSeat()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                noticeState.value = "Could not give the seat back: ${e.message ?: e.javaClass.simpleName}"
            } finally {
                releasingState.value = false
            }
        }
    }

    fun clearNotice() {
        noticeState.value = null
    }
}

/** The seated app: header with status, the four tabs, and the safety and cool-down sheets. */
@Composable
fun AppShell(graph: AppGraph, onUnderTheHood: () -> Unit, onLeft: () -> Unit) {
    val shell: ShellViewModel = viewModel(factory = graphFactory(graph) { ShellViewModel(it) })
    val thread: ThreadViewModel = viewModel(factory = graphFactory(graph) { ThreadViewModel(it) })
    val s by shell.session.collectAsStateWithLifecycle()
    val status by shell.status.collectAsStateWithLifecycle()
    val warm by shell.warm.collectAsStateWithLifecycle()
    val online by shell.online.collectAsStateWithLifecycle()
    val releasing by shell.releasing.collectAsStateWithLifecycle()
    val notice by shell.notice.collectAsStateWithLifecycle()
    var tab by rememberSaveable { mutableStateOf(Tab.MESSAGES) }
    var safety by rememberSaveable { mutableStateOf(false) }
    var cooldown by rememberSaveable { mutableStateOf<String?>(null) }

    // A family that disappears (deleted, expired, seat taken back) sends this device back to the seat screen.
    LaunchedEffect(s.fid, s.loaded, s.family, s.mySeat) {
        when {
            s.fid == null -> onLeft()
            s.loaded && (s.family == null || s.mySeat == null) -> {
                graph.session.close()
                onLeft()
            }
        }
    }

    val family = s.family
    val me = s.mySeat
    if (family == null || me == null) {
        Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) { Hint("Opening your family…") }
        return
    }

    Column(Modifier.fillMaxSize()) {
        Header(
            mine = family.names[me],
            theirs = family.names[me.other],
            demoTag = if (family.demo) "demo · " + if (family.seats.b == BOT_UID) "Dan is played by the cloud model" else "Dan is a person now" else null,
            chip = deviceChip(status, warm),
            online = online,
            cloudPaused = graph.router.cloudBlocked() == "cloud features paused",
            emulators = graph.emulators,
            canGiveBack = family.demo && me == Seat.B,
            releasing = releasing,
            onGiveBack = shell::releaseSeat,
            onUnderTheHood = onUnderTheHood,
        )
        notice?.let { Box(Modifier.padding(horizontal = 12.dp)) { Notice(it, onDismiss = shell::clearNotice) } }
        PrimaryTabRow(
            selectedTabIndex = tab.ordinal,
            containerColor = LowercaseTheme.colors.bg,
            contentColor = LowercaseTheme.colors.ink,
            divider = { androidx.compose.material3.HorizontalDivider(color = LowercaseTheme.colors.line) },
        ) {
            Tab.entries.forEach { t ->
                Tab(
                    selected = tab == t,
                    onClick = { tab = t },
                    text = { Text(t.label, style = MaterialTheme.typography.labelLarge) },
                    selectedContentColor = LowercaseTheme.colors.ink,
                    unselectedContentColor = LowercaseTheme.colors.ink3,
                )
            }
        }
        Box(Modifier.weight(1f).fillMaxWidth()) {
            when (tab) {
                Tab.MESSAGES -> ThreadScreen(
                    vm = thread,
                    onSafety = { safety = true },
                    onCooldown = { ctx ->
                        thread.openChat(ChatKind.COOLDOWN, ctx)
                        cooldown = ctx
                    },
                )
                Tab.CALENDAR -> CalendarScreen(viewModel(factory = graphFactory(graph) { CalendarViewModel(it) }))
                Tab.EXPENSES -> ExpensesScreen(viewModel(factory = graphFactory(graph) { ExpensesViewModel(it) }))
                Tab.RECORD -> RecordScreen(viewModel(factory = graphFactory(graph) { RecordViewModel(it) }), onDeleted = onLeft)
            }
        }
    }

    if (safety) SafetySheet(onClose = { safety = false })
    cooldown?.let { ctx ->
        CooldownSheet(thread, ctx, onClose = {
            thread.closeChat(ChatKind.COOLDOWN)
            cooldown = null
        })
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Header(
    mine: String,
    theirs: String,
    demoTag: String?,
    chip: ChipSpec,
    online: Boolean,
    cloudPaused: Boolean,
    emulators: Boolean,
    canGiveBack: Boolean,
    releasing: Boolean,
    onGiveBack: () -> Unit,
    onUnderTheHood: () -> Unit,
) {
    val c = LowercaseTheme.colors
    Column(Modifier.fillMaxWidth().background(c.bg).padding(start = 16.dp, end = 8.dp, bottom = 8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("lowercase", Modifier.weight(1f).semantics { heading() }, style = LowercaseTheme.type.wordmark, color = c.ink)
            if (canGiveBack) {
                GhostButton(if (releasing) "Giving it back…" else "Give the seat back", onClick = onGiveBack, enabled = !releasing, color = c.ink2)
            }
            SecondaryButton("Under the hood", onClick = onUnderTheHood)
        }
        FlowRow(
            Modifier.padding(end = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
            itemVerticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                buildAnnotatedString {
                    append(mine)
                    withStyle(SpanStyle(color = c.ink3)) { append(" with ") }
                    append(theirs)
                },
                style = MaterialTheme.typography.titleSmall,
                color = c.ink,
            )
            demoTag?.let { Tag(it) }
            if (emulators) Tag("emulators")
        }
        FlowRow(
            Modifier.padding(top = 8.dp, end = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            StatusChip(chip.text, chip.tone)
            if (!online) StatusChip("offline", ChipTone.RULES)
            if (online && cloudPaused) StatusChip("cloud features paused", ChipTone.RULES)
        }
    }
}
