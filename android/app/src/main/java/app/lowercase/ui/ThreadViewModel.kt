package app.lowercase.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.lowercase.AppGraph
import app.lowercase.ai.AIResult
import app.lowercase.ai.DeviceStatus
import app.lowercase.ai.Source
import app.lowercase.ai.ToneCheck
import app.lowercase.ai.ToneTrigger
import app.lowercase.ai.checkTone
import app.lowercase.ai.quickTone
import app.lowercase.ai.readFactsView
import app.lowercase.ai.ruleHighlights
import app.lowercase.config.ConfigKey
import app.lowercase.data.Assist
import app.lowercase.data.CheckedBy
import app.lowercase.data.FamilyState
import app.lowercase.data.Message
import app.lowercase.shared.FactsView
import app.lowercase.shared.Seat
import app.lowercase.shared.ToneLevel
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/** What sits above the composer after Send: a calmer wording to accept, or the threat pause card. */
sealed interface SendPrompt {
    data class Suggestion(val original: String, val result: AIResult<ToneCheck>) : SendPrompt

    data class Threat(val original: String, val check: ToneCheck) : SendPrompt
}

data class ComposerState(
    val draft: String = "",
    /** Live highlights (on-device stage 1, or rules when there is no on-device model). */
    val highlights: AIResult<ToneCheck>? = null,
    val checking: Boolean = false,
    val sending: Boolean = false,
    val prompt: SendPrompt? = null,
    /** Set when the draft is a suggestion the parent then edited. */
    val assist: Assist = Assist.NONE,
    val error: String? = null,
)

data class MessageRow(val message: Message, val mine: Boolean, val author: String)

data class ThreadUi(
    val configured: Boolean,
    val familyName: String?,
    val mySeat: Seat?,
    val rows: List<MessageRow>,
    val composer: ComposerState,
    /** Live check while typing needs the on-device model; otherwise the check happens once, on Send. */
    val liveCheck: Boolean,
    val facts: Map<String, AIResult<FactsView>>,
)

class ThreadViewModel(private val graph: AppGraph) : ViewModel() {
    private val router = graph.router
    private val composer = MutableStateFlow(ComposerState())
    private val device = MutableStateFlow(DeviceStatus.UNSUPPORTED)
    private val facts = MutableStateFlow<Map<String, AIResult<FactsView>>>(emptyMap())
    private var liveJob: Job? = null

    val ui: StateFlow<ThreadUi> = combine(graph.session.flow, composer, device, facts) { s, c, d, f -> toUi(s, c, d, f) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), toUi(graph.session.flow.value, ComposerState(), DeviceStatus.UNSUPPORTED, emptyMap()))

    init {
        viewModelScope.launch {
            device.value = router.gateway.deviceStatus()
            if (device.value == DeviceStatus.AVAILABLE) graph.hybrid?.warmUp()
        }
    }

    private fun toUi(s: FamilyState, c: ComposerState, d: DeviceStatus, f: Map<String, AIResult<FactsView>>): ThreadUi {
        val names = s.family?.names
        return ThreadUi(
            configured = graph.configured,
            familyName = names?.let { "${it.a} & ${it.b}" },
            mySeat = s.mySeat,
            rows = s.messages.map { m -> MessageRow(m, m.authorSeat == s.mySeat, names?.get(m.authorSeat) ?: m.authorSeat.id) },
            composer = c,
            liveCheck = d == DeviceStatus.AVAILABLE,
            facts = f,
        )
    }

    private val kidNames: List<String> get() = graph.session.flow.value.family?.kidNames.orEmpty()

    fun onDraftChange(text: String) {
        composer.update { it.copy(draft = text, prompt = null, error = null) }
        liveJob?.cancel()
        if (text.isBlank()) {
            composer.update { it.copy(highlights = null, checking = false, assist = Assist.NONE) }
            return
        }
        if (device.value != DeviceStatus.AVAILABLE) {
            // No on-device model: rules-only highlights now, the model check happens once on Send.
            composer.update { it.copy(highlights = AIResult(ruleHighlights(text), Source.RULES, 0, "none", null)) }
            return
        }
        liveJob = viewModelScope.launch {
            delay(graph.config.cfgNum(ConfigKey.TONE_DEBOUNCE_MS).toLong().coerceAtLeast(0))
            composer.update { it.copy(checking = true) }
            val r = router.quickTone(text, kidNames)
            composer.update { it.copy(checking = false, highlights = r.takeIf { r.data != null } ?: AIResult(ruleHighlights(text), Source.RULES, 0, "none", null, r.note)) }
        }
    }

    /** Send: one tone check, held for at most `send_hold_ms`; threats pause, a calmer wording is offered. */
    fun send() {
        val text = composer.value.draft.trim()
        if (text.isEmpty() || composer.value.sending) return
        liveJob?.cancel()
        composer.update { it.copy(sending = true, error = null) }
        viewModelScope.launch {
            val hold = graph.config.cfgNum(ConfigKey.SEND_HOLD_MS).toLong().coerceAtLeast(0)
            val r = withTimeoutOrNull(hold) { router.checkTone(text, kidNames, ToneTrigger.SEND) }
            val check = r?.data
            when {
                check?.level == ToneLevel.THREAT -> composer.update { it.copy(sending = false, prompt = SendPrompt.Threat(text, check)) }
                check != null && check.suggestion.isNotEmpty() -> composer.update { it.copy(sending = false, prompt = SendPrompt.Suggestion(text, r)) }
                else -> write(text, composer.value.assist, checkedBy(r))
            }
        }
    }

    fun useSuggestion() {
        val p = composer.value.prompt as? SendPrompt.Suggestion ?: return
        viewModelScope.launch { write(p.result.data!!.suggestion, Assist.ACCEPTED, CheckedBy.from(p.result.source)) }
    }

    fun editSuggestion() {
        val p = composer.value.prompt as? SendPrompt.Suggestion ?: return
        composer.update { it.copy(draft = p.result.data!!.suggestion, prompt = null, assist = Assist.EDITED) }
    }

    /** The parent is the author: they may send their own words after seeing the card. */
    fun sendAsWritten() {
        val p = composer.value.prompt ?: return
        val (text, by) = when (p) {
            is SendPrompt.Suggestion -> p.original to CheckedBy.from(p.result.source)
            is SendPrompt.Threat -> p.original to CheckedBy.RULES
        }
        viewModelScope.launch { write(text, composer.value.assist, by) }
    }

    fun dismissPrompt() = composer.update { it.copy(prompt = null) }

    private fun checkedBy(r: AIResult<ToneCheck>?): CheckedBy = when {
        r == null -> CheckedBy.NONE
        r.data != null || r.source == Source.RULES -> CheckedBy.from(r.source)
        else -> CheckedBy.NONE
    }

    private suspend fun write(text: String, assist: Assist, checkedBy: CheckedBy) {
        val s = graph.session.flow.value
        val repo = graph.repo
        val fid = s.fid
        val uid = s.uid
        val seat = s.mySeat
        if (repo == null || fid == null || uid == null || seat == null) {
            composer.update { it.copy(sending = false, error = "Not seated in a family on this device.") }
            return
        }
        composer.update { it.copy(sending = true) }
        try {
            repo.sendMessage(fid, uid, text, assist, checkedBy, seat)
            composer.value = ComposerState()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            composer.update { it.copy(sending = false, error = e.message ?: "Could not send.") }
        }
    }

    /** The facts view of an incoming message (asks, deadlines, amounts); the original stays one tap away. */
    fun readFacts(message: Message) {
        if (facts.value.containsKey(message.id)) return
        viewModelScope.launch {
            val r = router.readFactsView(message.text)
            facts.update { it + (message.id to r) }
        }
    }
}
