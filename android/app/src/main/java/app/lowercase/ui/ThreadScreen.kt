package app.lowercase.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.OffsetMapping
import androidx.compose.ui.text.input.TransformedText
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.lowercase.ai.SeatNames
import app.lowercase.data.Expense
import app.lowercase.data.Message
import app.lowercase.data.Proposal
import app.lowercase.data.ProposalStatus
import app.lowercase.data.dollars
import app.lowercase.data.proposalSummary
import app.lowercase.data.shareOf
import app.lowercase.data.Assist
import app.lowercase.data.CheckedBy
import app.lowercase.ai.ProposalType
import app.lowercase.shared.ExpenseStatus
import app.lowercase.shared.Seat
import app.lowercase.shared.SplitPct
import app.lowercase.shared.extractFacts
import app.lowercase.ui.theme.LowercaseColors
import app.lowercase.ui.theme.LowercaseTheme
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

private val MESSAGE_TIME: DateTimeFormatter = DateTimeFormatter.ofPattern("EEE, MMM d, h:mm a", Locale.getDefault())

fun messageTime(millis: Long?): String =
    millis?.let { MESSAGE_TIME.format(Instant.ofEpochMilli(it).atZone(ZoneId.systemDefault())) } ?: "sending…"

/** The Messages tab: the thread, private helpers, and the composer. */
@Composable
fun ThreadScreen(vm: ThreadViewModel, onSafety: () -> Unit, onCooldown: (String) -> Unit) {
    val data by vm.data.collectAsStateWithLifecycle()
    val composer by vm.composer.collectAsStateWithLifecycle()
    val facts by vm.facts.collectAsStateWithLifecycle()
    val chats by vm.chats.collectAsStateWithLifecycle()
    val ready by vm.deviceReady.collectAsStateWithLifecycle()
    val notice by vm.notice.collectAsStateWithLifecycle()
    val list = rememberLazyListState()
    val help = chats.getValue(ChatKind.HELP)

    // Newest at the bottom: a reversed list stays anchored there while facts views and cards grow.
    val newestFirst = remember(data.rows) { data.rows.asReversed() }
    LaunchedEffect(data.rows.size) {
        if (data.rows.isNotEmpty()) list.animateScrollToItem(0)
    }

    BoxWithConstraints(Modifier.fillMaxSize()) {
        val composerMax = maxHeight * 0.62f
        Column(Modifier.fillMaxSize()) {
            LazyColumn(
                Modifier.weight(1f).fillMaxWidth(),
                state = list,
                reverseLayout = true,
                contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                items(newestFirst, key = { it.message.id }) { row ->
                    MessageItem(
                        row = row,
                        facts = facts[row.message.id],
                        names = data.names,
                        mySeat = data.mySeat,
                        split = data.split,
                        onReadFacts = vm::readFacts,
                        onDecide = vm::decide,
                        onPaid = vm::markPaid,
                    )
                }
            }
            Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp).padding(bottom = 8.dp)) {
                notice?.let { Notice(it, onDismiss = vm::clearNotice) }
                Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    GhostButton(if (help.open) "Close help" else "Help me reply", onClick = {
                        if (help.open) vm.closeChat(ChatKind.HELP) else vm.openChat(ChatKind.HELP)
                    })
                    data.lastTheirs?.let { last -> GhostButton("Talk it through first", onClick = { onCooldown(last) }) }
                    GhostButton("If you feel unsafe", onClick = onSafety)
                }
                if (help.open) {
                    Panel(Modifier.fillMaxWidth().heightIn(max = 280.dp).padding(bottom = 8.dp)) {
                        ChatPanel(
                            state = help,
                            hint = "Private to you. Multi-turn help runs in the cloud; offline you get one on-device answer.",
                            placeholder = "What do I say about Friday?",
                            onAsk = { vm.ask(ChatKind.HELP, it) },
                        )
                    }
                }
                Composer(
                    state = composer,
                    deviceReady = ready,
                    kidNames = data.kidNames,
                    placeholder = "Message ${data.otherName}…",
                    seated = data.mySeat != null,
                    modifier = Modifier.heightIn(max = composerMax),
                    onDraft = vm::onDraftChange,
                    onSend = { vm.send() },
                    onSendAsWritten = { vm.send(force = true) },
                    onUse = vm::useSuggestion,
                    onKeep = vm::keepMine,
                    onCooldown = onCooldown,
                    onSafety = onSafety,
                )
            }
        }
    }
}

@Composable
fun Notice(text: String, onDismiss: () -> Unit) {
    val c = LowercaseTheme.colors
    Panel(Modifier.fillMaxWidth().padding(bottom = 6.dp), border = c.threat, background = c.threatSoft, padding = PaddingValues(start = 12.dp, end = 4.dp, top = 4.dp, bottom = 4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(text, Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite }, style = MaterialTheme.typography.bodySmall, color = c.threat)
            GhostButton("Dismiss", onClick = onDismiss)
        }
    }
}

// ---------- messages ----------

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun MessageItem(
    row: MessageRow,
    facts: FactsEntry?,
    names: SeatNames,
    mySeat: Seat?,
    split: SplitPct,
    onReadFacts: (Message) -> Unit,
    onDecide: (Proposal, Boolean) -> Unit,
    onPaid: (Expense) -> Unit,
) {
    val m = row.message
    val c = LowercaseTheme.colors
    val align = if (row.mine) Alignment.End else Alignment.Start
    Column(Modifier.fillMaxWidth(), horizontalAlignment = align) {
        Column(Modifier.fillMaxWidth(0.88f), horizontalAlignment = align, verticalArrangement = Arrangement.spacedBy(5.dp)) {
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(6.dp, if (row.mine) Alignment.End else Alignment.Start),
                verticalArrangement = Arrangement.spacedBy(4.dp),
                itemVerticalAlignment = Alignment.CenterVertically,
            ) {
                Text(row.author, style = LowercaseTheme.type.meta, color = c.ink2)
                Text(messageTime(m.createdAtMillis), style = LowercaseTheme.type.meta, color = c.ink3)
                if (m.assist != Assist.NONE) Tag(if (m.assist == Assist.ACCEPTED) "suggested wording" else "suggested, edited")
                if (m.checkedBy != CheckedBy.NONE && row.mine) {
                    val by = when (m.checkedBy) {
                        CheckedBy.ON_DEVICE -> "on device"
                        CheckedBy.IN_CLOUD -> "cloud"
                        CheckedBy.DEVICE_THEN_CLOUD -> "on device → cloud"
                        else -> "rules"
                    }
                    Tag("checked · $by")
                }
                m.integrity?.let { Tag("#${it.seq}", mono = true, lock = true, spoken = "In the record, number ${it.seq}") }
            }
            when {
                row.shield -> IncomingFacts(row, facts, onReadFacts)
                else -> Bubble(m.text, row.mine)
            }
            row.proposal?.let { ProposalCard(it, mySeat, names, onDecide) }
            row.expense?.let { ExpenseCard(it, mySeat, names, split, onPaid) }
        }
    }
}

@Composable
private fun Bubble(text: String, mine: Boolean) {
    val c = LowercaseTheme.colors
    val shape = LowercaseTheme.shapes.lg
    Text(
        text,
        Modifier
            .border(1.dp, if (mine) c.mine else c.line, shape)
            .background(if (mine) c.mine else c.surface, shape)
            .padding(horizontal = 14.dp, vertical = 10.dp),
        style = MaterialTheme.typography.bodyMedium,
        color = if (mine) c.onMine else c.ink,
    )
}

/** An incoming hard message, read as facts first. Threats are never summarised: they show in full. */
@Composable
private fun IncomingFacts(row: MessageRow, entry: FactsEntry?, onRead: (Message) -> Unit) {
    val m = row.message
    val c = LowercaseTheme.colors
    LaunchedEffect(m.id) { onRead(m) }
    val done = entry as? FactsEntry.Done
    val view = done?.result?.data
    var showOriginal by rememberSaveable(m.id) { mutableStateOf(false) }

    if (row.threat || view?.threat == true) {
        Panel(Modifier.fillMaxWidth(), border = c.threat, background = c.threatSoft, large = true) {
            Overline("threat · shown as written", color = c.threat)
            Text(m.text, style = MaterialTheme.typography.bodyMedium, color = c.ink)
            Hint("Saved in the record exactly as written. The Record tab verifies it on this device.", color = c.ink2)
        }
        return
    }
    Panel(Modifier.fillMaxWidth(), large = true) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Overline("Facts first", Modifier.weight(1f))
            if (done != null) AiChip(done.result) else StatusChip("reading…", ChipTone.PENDING)
        }
        if (done != null) {
            if (view != null) {
                FactLine("Asks", view.asks)
                FactLine("By", view.deadlines)
                FactLine("Amount", view.amounts)
                if (view.asks.isEmpty() && view.deadlines.isEmpty() && view.amounts.isEmpty()) {
                    Hint("No practical ask in this one.")
                }
            } else {
                val why = done.result.note?.trimEnd('.', ' ')?.let { ": $it" } ?: ""
                Hint("Couldn’t read this one right now$why.")
            }
        }
        LinkButton(if (showOriginal) "Hide original" else "Show original", onClick = { showOriginal = !showOriginal })
        if (showOriginal) Original(m.text)
    }
}

@Composable
private fun FactLine(label: String, values: List<String>) {
    if (values.isEmpty()) return
    val c = LowercaseTheme.colors
    Row(Modifier.fillMaxWidth()) {
        Text(label, Modifier.width(64.dp), style = MaterialTheme.typography.bodySmall, color = c.ink3)
        Text(values.joinToString(" · "), Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Medium), color = c.fact)
    }
}

@Composable
fun Original(text: String) {
    val c = LowercaseTheme.colors
    Text(
        text,
        Modifier
            .fillMaxWidth()
            .drawBehind { drawLine(c.lineStrong, Offset(0f, 0f), Offset(0f, size.height), strokeWidth = 2.dp.toPx()) }
            .padding(start = 10.dp),
        style = MaterialTheme.typography.bodyMedium,
        color = c.ink2,
    )
}

@Composable
private fun ProposalCard(p: Proposal, mySeat: Seat?, names: SeatNames, onDecide: (Proposal, Boolean) -> Unit) {
    val c = LowercaseTheme.colors
    val mine = p.proposedBy == mySeat
    Panel(Modifier.fillMaxWidth()) {
        Overline(if (p.type == ProposalType.SWAP) "Swap request" else "Event")
        Text(proposalSummary(p, names), style = MaterialTheme.typography.bodyMedium, color = c.ink)
        p.payload["note"]?.takeIf { it.isNotEmpty() }?.let { Text("“$it”", style = MaterialTheme.typography.bodySmall, color = c.ink3) }
        when {
            p.status == ProposalStatus.PROPOSED && !mine && mySeat != null -> ButtonRow {
                PrimaryButton("Accept", onClick = { onDecide(p, true) })
                GhostButton("Decline", onClick = { onDecide(p, false) })
            }
            p.status == ProposalStatus.PROPOSED -> Hint("waiting for ${names[p.proposedBy.other]}")
            else -> Text(
                p.status.id,
                style = MaterialTheme.typography.labelMedium,
                color = if (p.status == ProposalStatus.ACCEPTED) c.ok else c.threat,
            )
        }
    }
}

@Composable
private fun ExpenseCard(e: Expense, mySeat: Seat?, names: SeatNames, split: SplitPct, onPaid: (Expense) -> Unit) {
    val c = LowercaseTheme.colors
    val other = e.paidBy.other
    Panel(Modifier.fillMaxWidth()) {
        Overline("Expense")
        Text(
            buildAnnotatedString {
                append("${e.merchant} · ")
                withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append(dollars(e.amountCents)) }
                append(" paid by ${names[e.paidBy]} on ${e.date}")
            },
            style = MaterialTheme.typography.bodyMedium,
            color = c.ink,
        )
        Hint("${names[other]}’s share (${split[other]}%): ${dollars(shareOf(e, split))}")
        if (e.status == ExpenseStatus.REQUESTED && mySeat == other) PrimaryButton("Mark paid", onClick = { onPaid(e) })
        if (e.status == ExpenseStatus.PAID) Text("paid", style = MaterialTheme.typography.labelMedium, color = c.ok)
    }
}

// ---------- private chat ----------

@Composable
fun ChatPanel(state: ChatState, hint: String, placeholder: String, onAsk: (String) -> Unit, initial: String = "") {
    val c = LowercaseTheme.colors
    var q by rememberSaveable { mutableStateOf(initial) }
    val scroll = rememberScrollState()
    LaunchedEffect(state.log.size) { scroll.animateScrollTo(scroll.maxValue) }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Hint(hint)
        Column(Modifier.weight(1f, fill = false).verticalScroll(scroll), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            state.log.forEach { line ->
                if (line.fromMe) {
                    Text(line.text, Modifier.fillMaxWidth(), style = MaterialTheme.typography.bodyMedium, color = c.ink2, textAlign = androidx.compose.ui.text.style.TextAlign.End)
                } else {
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(line.text, style = MaterialTheme.typography.bodyMedium, color = c.ink)
                        line.source?.let { AiChip(it, line.latencyMs, line.model) }
                    }
                }
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(
                value = q,
                onValueChange = { q = it },
                modifier = Modifier.weight(1f),
                placeholder = { Text(placeholder) },
                label = null,
                singleLine = true,
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Send),
                keyboardActions = KeyboardActions(onSend = { if (q.isNotBlank() && !state.busy) { onAsk(q); q = "" } }),
                colors = fieldColors(),
                shape = LowercaseTheme.shapes.md,
            )
            PrimaryButton(if (state.busy) "…" else "Ask", onClick = { onAsk(q); q = "" }, enabled = q.isNotBlank() && !state.busy)
        }
    }
}

@Composable
fun fieldColors() = OutlinedTextFieldDefaults.colors(
    focusedContainerColor = LowercaseTheme.colors.surface,
    unfocusedContainerColor = LowercaseTheme.colors.surface,
    disabledContainerColor = LowercaseTheme.colors.field,
    focusedBorderColor = LowercaseTheme.colors.ink2,
    unfocusedBorderColor = LowercaseTheme.colors.lineStrong,
    cursorColor = LowercaseTheme.colors.ink,
    focusedLabelColor = LowercaseTheme.colors.ink2,
    unfocusedLabelColor = LowercaseTheme.colors.ink3,
    focusedPlaceholderColor = LowercaseTheme.colors.ink3,
    unfocusedPlaceholderColor = LowercaseTheme.colors.ink3,
)

// ---------- composer ----------

/** Draws heat, threat and fact marks into the field's own text, so highlights sit exactly under the words. */
private class Highlights(private val marks: List<Mark>, private val colors: LowercaseColors) : VisualTransformation {
    override fun filter(text: AnnotatedString): TransformedText {
        val b = AnnotatedString.Builder(text)
        for (m in marks) {
            if (m.end > text.length) continue
            val style = when (m.kind) {
                MarkKind.HEAT -> SpanStyle(background = colors.heatSoft, textDecoration = TextDecoration.Underline)
                MarkKind.THREAT -> SpanStyle(background = colors.threatSoft, color = colors.threat, textDecoration = TextDecoration.Underline)
                MarkKind.FACT -> SpanStyle(color = colors.fact, textDecoration = TextDecoration.Underline)
            }
            b.addStyle(style, m.start, m.end)
        }
        return TransformedText(b.toAnnotatedString(), OffsetMapping.Identity)
    }

    override fun equals(other: Any?): Boolean = other is Highlights && other.marks == marks

    override fun hashCode(): Int = marks.hashCode()
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun Composer(
    state: ComposerState,
    deviceReady: Boolean,
    kidNames: List<String>,
    placeholder: String,
    seated: Boolean,
    modifier: Modifier = Modifier,
    onDraft: (String) -> Unit,
    onSend: () -> Unit,
    onSendAsWritten: () -> Unit,
    onUse: () -> Unit,
    onKeep: () -> Unit,
    onCooldown: (String) -> Unit,
    onSafety: () -> Unit,
) {
    val c = LowercaseTheme.colors
    val s = state
    val facts = remember(s.draft, kidNames) { extractFacts(s.draft, kidNames) }
    val marks = remember(s.draft, s.live, kidNames) { draftMarks(s.draft, s.live?.located.orEmpty(), kidNames) }
    val busy = s.stage != ComposerStage.IDLE

    val shape = LowercaseTheme.shapes.lg
    Column(
        modifier
            .fillMaxWidth()
            .border(1.dp, if (s.isThreat) c.threat else c.lineStrong, shape)
            .background(c.surface, shape)
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (busy) CircularProgressIndicator(Modifier.size(12.dp), color = c.pending, strokeWidth = 1.5.dp)
            Text(
                composerStatus(s.stage, deviceReady),
                Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite },
                style = LowercaseTheme.type.meta,
                color = c.ink3,
            )
            val src = s.liveSource
            if (src != null && s.live != null) AiChip(src, s.liveLatencyMs, s.liveModel)
        }

        OutlinedTextField(
            value = s.draft,
            onValueChange = onDraft,
            modifier = Modifier.fillMaxWidth().semantics { contentDescription = "Message" },
            placeholder = { Text(placeholder) },
            minLines = 2,
            maxLines = 6,
            visualTransformation = Highlights(marks, c),
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            colors = fieldColors(),
            shape = LowercaseTheme.shapes.md,
            textStyle = MaterialTheme.typography.bodyLarge,
        )

        val located = s.live?.located.orEmpty()
        if (located.isNotEmpty() && !s.isThreat) {
            FlowRow(
                Modifier.semantics { contentDescription = "Why it reads hot" },
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                located.forEach { sp ->
                    Text(
                        buildAnnotatedString {
                            withStyle(SpanStyle(color = c.heat, fontWeight = FontWeight.Medium)) { append(kindLabel(sp.kind)) }
                            append(" “${sp.text}”")
                        },
                        style = MaterialTheme.typography.bodySmall,
                        color = c.ink2,
                    )
                }
            }
        }

        if (facts.isNotEmpty()) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                facts.forEach { f ->
                    Tag(f.raw, color = c.fact, lock = true, spoken = "Locked fact: ${f.raw}. A suggestion that drops it is rejected.")
                }
            }
        }

        if (s.isThreat) {
            Panel(
                Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Assertive },
                border = c.threat,
                background = c.threatSoft,
            ) {
                Text(
                    buildAnnotatedString {
                        withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append("This reads as a threat.") }
                        append(" lowercase never rewrites threats, and a judge may read this later.")
                    },
                    style = MaterialTheme.typography.bodyMedium,
                    color = c.ink,
                )
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    PrimaryButton("Talk it through first", onClick = { onCooldown(s.draft) })
                    SecondaryButton("If you feel unsafe", onClick = onSafety)
                    LinkButton("Send as written", onClick = onSendAsWritten, color = c.threat)
                }
            }
        }

        val suggestion = s.suggestion
        if (suggestion != null && !s.isThreat) {
            Panel(Modifier.fillMaxWidth(), border = c.accent.copy(alpha = 0.35f), background = c.surface) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Overline(if (s.secondOpinion) "Second opinion · calmer version" else "Calmer version", Modifier.weight(1f))
                    s.suggestionSource?.let { AiChip(it, s.suggestionLatencyMs, s.suggestionModel) }
                }
                Text(suggestion.suggestion, style = MaterialTheme.typography.bodyMedium, color = c.ink)
                Hint((if (facts.isNotEmpty()) "${facts.size} of ${facts.size} facts kept" else "no facts to keep") + " · you stay the author")
                ButtonRow {
                    PrimaryButton("Use it", onClick = onUse)
                    GhostButton("Keep mine", onClick = onKeep)
                }
            }
        }

        val note = s.note
        if (note != null && suggestion == null && !s.isThreat) Hint(note)
        s.error?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = c.threat, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }) }

        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                when (s.assist) {
                    Assist.ACCEPTED -> "wording: suggested, accepted"
                    Assist.EDITED -> "wording: suggested, edited"
                    Assist.NONE -> ""
                },
                Modifier.weight(1f),
                style = LowercaseTheme.type.meta,
                color = c.ink3,
            )
            PrimaryButton(
                text = when {
                    s.stage == ComposerStage.CHECKING_SEND || s.stage == ComposerStage.CONFIRMING -> "Checking…"
                    s.writing -> "Sending…"
                    else -> "Send"
                },
                onClick = onSend,
                enabled = s.canSend && seated,
                modifier = Modifier.widthIn(min = 96.dp),
            )
        }
    }
}
