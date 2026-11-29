package app.lowercase.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.lowercase.AppGraph
import app.lowercase.ai.AIResult
import app.lowercase.ai.ReplyChat
import app.lowercase.ai.SeatNames
import app.lowercase.ai.Source
import app.lowercase.ai.ThreadLine
import app.lowercase.ai.ToneTrigger
import app.lowercase.ai.checkTone
import app.lowercase.ai.readFactsView
import app.lowercase.ai.startReplyChat
import app.lowercase.ai.threatLexicon
import app.lowercase.config.ConfigKey
import app.lowercase.data.Expense
import app.lowercase.data.FamilyState
import app.lowercase.data.Message
import app.lowercase.data.MessageKind
import app.lowercase.data.Proposal
import app.lowercase.data.needsShield
import app.lowercase.shared.FactsView
import app.lowercase.shared.Seat
import app.lowercase.shared.SplitPct
import app.lowercase.shared.detectThreat
import app.lowercase.shared.jsTrim
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

data class MessageRow(
    val message: Message,
    val mine: Boolean,
    val author: String,
    /** An incoming hard message: shown as a facts view (or in full when it is a threat). */
    val shield: Boolean,
    /** The rules find a threat in it: never summarised, always shown as written. */
    val threat: Boolean,
    val proposal: Proposal?,
    val expense: Expense?,
)

data class ThreadData(
    val names: SeatNames,
    val mySeat: Seat?,
    val rows: List<MessageRow>,
    val split: SplitPct,
    val kidNames: List<String>,
    /** The latest text from the other parent, for "Talk it through first". */
    val lastTheirs: String?,
) {
    val otherName: String get() = mySeat?.let { names[it.other] } ?: names.a
}

/** The facts view of one incoming message. */
sealed interface FactsEntry {
    data object Reading : FactsEntry

    data class Done(val result: AIResult<FactsView>) : FactsEntry
}

/** A private chat ("Help me reply", "Talk it through first"): never written to the record. */
enum class ChatKind { HELP, COOLDOWN }

data class ChatLine(val fromMe: Boolean, val text: String, val source: Source? = null, val latencyMs: Long? = null, val model: String? = null)

data class ChatState(val open: Boolean = false, val log: List<ChatLine> = emptyList(), val busy: Boolean = false, val context: String? = null)

class ThreadViewModel(private val graph: AppGraph) : ViewModel() {
    private val router = graph.router
    private val composerState = MutableStateFlow(ComposerState())
    private val factsState = MutableStateFlow<Map<String, FactsEntry>>(emptyMap())
    private val chatsState = MutableStateFlow(ChatKind.entries.associateWith { ChatState() })
    private val noticeState = MutableStateFlow<String?>(null)
    private val sessions = mutableMapOf<ChatKind, ReplyChat>()
    private var pauseTimer: Job? = null

    val composer: StateFlow<ComposerState> = composerState.asStateFlow()
    val facts: StateFlow<Map<String, FactsEntry>> = factsState.asStateFlow()
    val chats: StateFlow<Map<ChatKind, ChatState>> = chatsState.asStateFlow()
    val notice: StateFlow<String?> = noticeState.asStateFlow()

    val data: StateFlow<ThreadData> = graph.session.flow.map(::toData)
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), toData(graph.session.flow.value))

    val deviceReady: StateFlow<Boolean> = combine(graph.device.status, graph.device.warm) { s, w -> deviceReady(s, w) }
        .stateIn(viewModelScope, SharingStarted.Eagerly, deviceReady(graph.device.status.value, graph.device.warm.value))

    private fun toData(s: FamilyState): ThreadData {
        val family = s.family
        val names = family?.names ?: SeatNames("Parent A", "Parent B")
        val me = s.mySeat
        val lexicon = threatLexicon(graph.config)
        val rows = s.messages.map { m ->
            val mine = m.authorSeat == me
            MessageRow(
                message = m,
                mine = mine,
                author = names[m.authorSeat],
                shield = !mine && needsShield(m, lexicon),
                threat = !mine && m.kind == MessageKind.TEXT && detectThreat(m.text, lexicon).threat,
                proposal = if (m.kind == MessageKind.SWAP) s.proposals.firstOrNull { it.id == m.refId } else null,
                expense = if (m.kind == MessageKind.EXPENSE) s.expenses.firstOrNull { it.id == m.refId } else null,
            )
        }
        val lastTheirs = me?.let { seat -> s.messages.lastOrNull { it.authorSeat == seat.other && it.kind == MessageKind.TEXT }?.text }
        return ThreadData(names, me, rows, family?.split ?: SplitPct(50, 50), family?.kidNames.orEmpty(), lastTheirs)
    }

    private val kidNames: List<String> get() = graph.session.flow.value.family?.kidNames.orEmpty()

    // ---------- composer ----------

    fun onDraftChange(text: String) {
        composerState.update { ComposerLogic.edit(it, text) }
        pauseTimer?.cancel()
        if (!ComposerLogic.wantsLiveCheck(text, deviceReady.value, threatLexicon(graph.config))) return
        val version = composerState.value.version
        val kids = kidNames
        pauseTimer = viewModelScope.launch {
            delay(graph.config.cfgNum(ConfigKey.TONE_DEBOUNCE_MS).toLong().coerceAtLeast(0))
            composerState.update { ComposerLogic.liveStarted(it, version) }
            // The check itself is not cancelled by more typing; a late answer is dropped by its version.
            viewModelScope.launch {
                val r = router.checkTone(text, kids, ToneTrigger.PAUSE)
                composerState.update { ComposerLogic.liveFinished(it, version, r) }
            }
        }
    }

    fun useSuggestion() {
        pauseTimer?.cancel()
        composerState.update(ComposerLogic::accept)
    }

    fun keepMine() = composerState.update(ComposerLogic::dismiss)

    /**
     * Send. Without an on-device model the draft gets one check first, held for at most `send_hold_ms`; the check
     * keeps running after the hold so its receipt is still recorded. [force] sends exactly what was typed.
     */
    fun send(force: Boolean = false) {
        val secondOpinion = graph.config.cfgBool(ConfigKey.SECOND_OPINION)
        when (val step = ComposerLogic.planSend(composerState.value, deviceReady.value, force, secondOpinion)) {
            SendStep.Skip, SendStep.Held -> Unit
            is SendStep.Write -> {
                pauseTimer?.cancel()
                composerState.update(ComposerLogic::writeStarted)
                viewModelScope.launch { write(step) }
            }
            SendStep.CheckFirst -> {
                pauseTimer?.cancel()
                val text = jsTrim(composerState.value.draft)
                composerState.update(ComposerLogic::checkStarted)
                val version = composerState.value.version
                val check = viewModelScope.async { router.checkTone(text, kidNames, ToneTrigger.SEND) }
                viewModelScope.launch {
                    val hold = graph.config.cfgNum(ConfigKey.SEND_HOLD_MS).toLong().coerceAtLeast(0)
                    val r = withTimeoutOrNull(hold) { check.await() }
                    val (next, then) = ComposerLogic.checkFinished(composerState.value, version, r)
                    composerState.value = next
                    if (then is SendStep.Write) write(then)
                }
            }
            SendStep.Confirm -> {
                // Gemini Nano flagged this and it is being sent as typed: the cloud model reads it once first.
                pauseTimer?.cancel()
                val text = jsTrim(composerState.value.draft)
                composerState.update(ComposerLogic::confirmStarted)
                val version = composerState.value.version
                val check = viewModelScope.async { router.checkTone(text, kidNames, ToneTrigger.CONFIRM) }
                viewModelScope.launch {
                    val hold = graph.config.cfgNum(ConfigKey.SEND_HOLD_MS).toLong().coerceAtLeast(0)
                    val r = withTimeoutOrNull(hold) { check.await() }
                    val (next, then) = ComposerLogic.confirmFinished(composerState.value, version, r)
                    composerState.value = next
                    if (then is SendStep.Write) write(then)
                }
            }
        }
    }

    private suspend fun write(step: SendStep.Write) {
        try {
            graph.session.send(step.text, step.assist, step.checkedBy)
            composerState.update(ComposerLogic::written)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            composerState.update { ComposerLogic.writeFailed(it, e.message ?: "Could not send.") }
        }
    }

    // ---------- incoming ----------

    /** The facts view of an incoming hard message (asks, deadlines, amounts); the original stays one tap away. */
    fun readFacts(m: Message) {
        if (factsState.value.containsKey(m.id)) return
        factsState.update { it + (m.id to FactsEntry.Reading) }
        viewModelScope.launch {
            val r = router.readFactsView(m.text)
            factsState.update { it + (m.id to FactsEntry.Done(r)) }
        }
    }

    fun decide(p: Proposal, accept: Boolean) = act("Could not answer the request") { graph.session.decide(p, accept) }

    fun markPaid(e: Expense) = act("Could not mark it paid") { graph.session.markPaid(e) }

    fun clearNotice() {
        noticeState.value = null
    }

    private fun act(failure: String, block: suspend () -> Unit) {
        viewModelScope.launch {
            try {
                block()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                noticeState.value = "$failure: ${e.message ?: e.javaClass.simpleName}"
            }
        }
    }

    // ---------- private chats ----------

    /** Opens a fresh private chat over the thread as it is now; [context] is the message to talk through. */
    fun openChat(kind: ChatKind, context: String? = null) {
        val d = data.value
        val me = d.mySeat ?: return
        val lines = graph.session.flow.value.messages.filter { it.kind == MessageKind.TEXT }.map { ThreadLine(it.authorSeat, it.text) }
        sessions[kind] = router.startReplyChat(lines, me, d.names)
        chatsState.update { it + (kind to ChatState(open = true, context = context)) }
    }

    fun closeChat(kind: ChatKind) {
        sessions.remove(kind)
        chatsState.update { it + (kind to ChatState()) }
    }

    fun ask(kind: ChatKind, question: String) {
        val q = jsTrim(question)
        val chat = sessions[kind] ?: return
        val state = chatsState.value.getValue(kind)
        if (q.isEmpty() || state.busy) return
        val message = if (state.log.isEmpty() && state.context != null) "About this message: \"${state.context}\"\n\n$q" else q
        chatsState.update { it + (kind to state.copy(log = state.log + ChatLine(fromMe = true, text = q), busy = true)) }
        viewModelScope.launch {
            val r = chat.send(message)
            val line = ChatLine(false, r.data ?: r.note ?: "No answer right now.", r.source, r.latencyMs, r.model)
            chatsState.update { all ->
                val now = all.getValue(kind)
                if (sessions[kind] !== chat) all else all + (kind to now.copy(log = now.log + line, busy = false))
            }
        }
    }
}
