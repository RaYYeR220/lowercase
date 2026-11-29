package app.lowercase.ui

import app.lowercase.ai.AIResult
import app.lowercase.ai.Source
import app.lowercase.ai.ToneCheck
import app.lowercase.ai.ruleHighlights
import app.lowercase.data.Assist
import app.lowercase.data.CheckedBy
import app.lowercase.shared.LocatedSpan
import app.lowercase.shared.SpanKind
import app.lowercase.shared.ToneLevel
import app.lowercase.shared.detectThreat
import app.lowercase.shared.extractFacts
import app.lowercase.shared.jsTrim

// The composer's state machine as pure functions (the Kotlin twin of web/src/app/useComposer.ts). The ViewModel owns
// the timers and the model calls; every state change goes through here, so it is unit-tested without Android.

enum class ComposerStage {
    IDLE,

    /** One on-device check after a typing pause: model highlights and maybe a calmer version. */
    SUGGESTING,

    /** No on-device model: the one check at send time, held for at most `send_hold_ms`. */
    CHECKING_SEND,

    /** Gemini Nano flagged the message and it is being sent as typed: the cloud's second opinion, same hold. */
    CONFIRMING,
}

data class ComposerState(
    val draft: String = "",
    val stage: ComposerStage = ComposerStage.IDLE,
    /** Highlights for the current draft (model or rules) and where they came from. */
    val live: ToneCheck? = null,
    val liveSource: Source? = null,
    val liveLatencyMs: Long? = null,
    val liveModel: String? = null,
    /** A calmer version that passed the facts lock, when there is one. */
    val suggestion: ToneCheck? = null,
    val suggestionSource: Source? = null,
    val suggestionLatencyMs: Long? = null,
    val suggestionModel: String? = null,
    val note: String? = null,
    /** `accepted` once the parent takes the calmer version, `edited` when they change it after. */
    val assist: Assist = Assist.NONE,
    /** Bumped on every edit; an answer for an older version is dropped. */
    val version: Int = 0,
    /** The message is being written to the record. */
    val writing: Boolean = false,
    val error: String? = null,
    /** Text the parent saw a check for and chose to keep ("Keep mine"); it is sent as written. */
    val kept: String? = null,
    /** The cloud gave a second opinion on this message after Gemini Nano flagged it. */
    val secondOpinion: Boolean = false,
) {
    val isThreat: Boolean get() = live?.level == ToneLevel.THREAT
    val canSend: Boolean
        get() = jsTrim(draft).isNotEmpty() && stage != ComposerStage.CHECKING_SEND && stage != ComposerStage.CONFIRMING && !writing
}

/** What Send does next. */
sealed interface SendStep {
    /** Nothing to send, or the answer belongs to an older draft. */
    data object Skip : SendStep

    /** Sending pauses: a threat or a calmer version is on screen for the parent to decide. */
    data object Held : SendStep

    /** No on-device model and no suggestion taken: one check on the text first. */
    data object CheckFirst : SendStep

    /** Gemini Nano flagged it and the parent sends it as typed: the cloud reads it once first. */
    data object Confirm : SendStep

    data class Write(val text: String, val assist: Assist, val checkedBy: CheckedBy) : SendStep
}

object ComposerLogic {
    /** Every keystroke: rules highlight at once; the model replaces them after the pause when there is one. */
    fun edit(s: ComposerState, draft: String): ComposerState {
        val rules = if (jsTrim(draft).isEmpty()) null else ruleHighlights(draft)
        return s.copy(
            draft = draft,
            assist = if (s.assist == Assist.ACCEPTED) Assist.EDITED else s.assist,
            live = rules,
            liveSource = rules?.let { Source.RULES },
            liveLatencyMs = null,
            liveModel = null,
            suggestion = null,
            note = null,
            stage = ComposerStage.IDLE,
            version = s.version + 1,
            error = null,
            secondOpinion = if (jsTrim(draft).isEmpty()) false else s.secondOpinion,
        )
    }

    /** A typing pause runs the on-device check only with a model on this device, and never for a threat. */
    fun wantsLiveCheck(draft: String, deviceReady: Boolean, lexicon: List<String>): Boolean =
        deviceReady && jsTrim(draft).isNotEmpty() && !detectThreat(draft, lexicon).threat

    fun liveStarted(s: ComposerState, version: Int): ComposerState =
        if (s.version != version) s else s.copy(stage = ComposerStage.SUGGESTING)

    /** The on-device pause check came back; without an answer the rules stay. */
    fun liveFinished(s: ComposerState, version: Int, r: AIResult<ToneCheck>): ComposerState {
        if (s.version != version) return s
        val data = r.data
            ?: return s.copy(
                stage = ComposerStage.IDLE,
                live = ruleHighlights(s.draft),
                liveSource = Source.RULES,
                liveLatencyMs = null,
                liveModel = null,
                note = r.note,
            )
        return s.copy(
            stage = ComposerStage.IDLE,
            live = data,
            liveSource = r.source,
            liveLatencyMs = r.latencyMs,
            liveModel = r.model,
            suggestion = data.takeIf { it.suggestion.isNotEmpty() },
            suggestionSource = r.source,
            suggestionLatencyMs = r.latencyMs,
            suggestionModel = r.model,
            note = r.note,
        )
    }

    /** "Use it": the calmer version becomes the draft; the parent can still edit it before sending. */
    fun accept(s: ComposerState): ComposerState {
        val suggestion = s.suggestion ?: return s
        return s.copy(draft = suggestion.suggestion, assist = Assist.ACCEPTED, suggestion = null, live = null, version = s.version + 1)
    }

    /** "Keep mine". */
    fun dismiss(s: ComposerState): ComposerState = s.copy(suggestion = null, kept = jsTrim(s.draft))

    /**
     * A message Gemini Nano flagged, which the parent is sending without the calmer version, gets one reading from the
     * cloud model first (the twin of web/src/app/secondOpinion.ts). Only text that is being sent leaves the device.
     */
    fun needsSecondOpinion(s: ComposerState, deviceReady: Boolean, enabled: Boolean, force: Boolean): Boolean {
        val live = s.live ?: return false
        return enabled && deviceReady && !force && s.kept != jsTrim(s.draft) && s.assist == Assist.NONE &&
            s.liveSource == Source.ON_DEVICE && live.level != ToneLevel.CALM
    }

    /**
     * Send. Without an on-device model the draft gets one check first (unless the parent took a suggestion);
     * a threat holds until the parent chooses. [force] sends exactly what was typed.
     */
    fun planSend(s: ComposerState, deviceReady: Boolean, force: Boolean = false, secondOpinion: Boolean = false): SendStep {
        val text = jsTrim(s.draft)
        if (text.isEmpty() || s.writing || s.stage == ComposerStage.CHECKING_SEND || s.stage == ComposerStage.CONFIRMING) return SendStep.Skip
        if (!force && !deviceReady && s.assist == Assist.NONE) return SendStep.CheckFirst
        if (needsSecondOpinion(s, deviceReady, secondOpinion, force)) return SendStep.Confirm
        if (!force && s.isThreat) return SendStep.Held
        return SendStep.Write(text, s.assist, checkedByOf(s))
    }

    private fun checkedByOf(s: ComposerState): CheckedBy =
        if (s.secondOpinion && s.liveSource != null) CheckedBy.DEVICE_THEN_CLOUD else CheckedBy.from(s.liveSource)

    fun confirmStarted(s: ComposerState): ComposerState = s.copy(stage = ComposerStage.CONFIRMING, version = s.version + 1, error = null)

    /**
     * The cloud's second opinion came back, or the hold ran out ([r] null). The cloud has the last word when it answers:
     * calm clears Nano's flag and sends; a threat is held and never rewritten; hostility with a calmer version is shown
     * once. Without an answer Nano's reading stands.
     */
    fun confirmFinished(s: ComposerState, version: Int, r: AIResult<ToneCheck>?): Pair<ComposerState, SendStep> {
        if (s.version != version) return s to SendStep.Skip
        val text = jsTrim(s.draft)
        val data = r?.data
        if (r != null && data != null && (r.source == Source.IN_CLOUD || data.level == ToneLevel.THREAT)) {
            val fromCloud = r.source == Source.IN_CLOUD
            if (data.level == ToneLevel.THREAT) {
                val held = s.copy(
                    stage = ComposerStage.IDLE,
                    live = data,
                    liveSource = r.source,
                    liveLatencyMs = r.latencyMs,
                    liveModel = r.model,
                    suggestion = null,
                    secondOpinion = fromCloud,
                )
                return held to SendStep.Held
            }
            if (data.level != ToneLevel.CALM && data.suggestion.isNotEmpty()) {
                val held = s.copy(
                    stage = ComposerStage.IDLE,
                    live = data,
                    liveSource = r.source,
                    liveLatencyMs = r.latencyMs,
                    liveModel = r.model,
                    suggestion = data,
                    suggestionSource = r.source,
                    suggestionLatencyMs = r.latencyMs,
                    suggestionModel = r.model,
                    secondOpinion = true,
                    note = "second opinion: the cloud model reads it the same way",
                )
                return held to SendStep.Held
            }
            return s.copy(stage = ComposerStage.IDLE, writing = true, secondOpinion = true) to
                SendStep.Write(text, s.assist, CheckedBy.DEVICE_THEN_CLOUD)
        }
        if (s.isThreat) return s.copy(stage = ComposerStage.IDLE) to SendStep.Held
        return s.copy(stage = ComposerStage.IDLE, writing = true) to SendStep.Write(text, s.assist, CheckedBy.from(s.liveSource))
    }

    fun checkStarted(s: ComposerState): ComposerState = s.copy(stage = ComposerStage.CHECKING_SEND, version = s.version + 1, error = null)

    /**
     * The send-time check came back, or the hold ran out ([r] null). A threat or a calmer version holds the message;
     * otherwise it is written, recorded as checked by whatever actually answered (rules when nothing did in time).
     */
    fun checkFinished(s: ComposerState, version: Int, r: AIResult<ToneCheck>?): Pair<ComposerState, SendStep> {
        if (s.version != version) return s to SendStep.Skip
        val data = r?.data
        if (r != null && data != null) {
            if (data.level == ToneLevel.THREAT || data.suggestion.isNotEmpty()) {
                val held = s.copy(
                    stage = ComposerStage.IDLE,
                    live = data,
                    liveSource = r.source,
                    liveLatencyMs = r.latencyMs,
                    liveModel = r.model,
                    suggestion = data.takeIf { it.suggestion.isNotEmpty() },
                    suggestionSource = r.source,
                    suggestionLatencyMs = r.latencyMs,
                    suggestionModel = r.model,
                )
                return held to SendStep.Held
            }
            return s.copy(stage = ComposerStage.IDLE, writing = true) to SendStep.Write(jsTrim(s.draft), s.assist, CheckedBy.from(r.source))
        }
        return s.copy(stage = ComposerStage.IDLE, writing = true) to SendStep.Write(jsTrim(s.draft), s.assist, CheckedBy.from(s.liveSource))
    }

    fun writeStarted(s: ComposerState): ComposerState = s.copy(writing = true, error = null)

    /** Written to the record: a fresh composer (the version keeps counting so late answers are dropped). */
    fun written(s: ComposerState): ComposerState = ComposerState(version = s.version + 1)

    fun writeFailed(s: ComposerState, message: String): ComposerState = s.copy(writing = false, stage = ComposerStage.IDLE, error = message)
}

// ---------- highlights ----------

enum class MarkKind { HEAT, THREAT, FACT }

/** A highlighted range of the draft. */
data class Mark(val start: Int, val end: Int, val kind: MarkKind)

/** Where each fact of the draft sits (in order, the k-th repeat at its k-th place). */
fun factMarks(text: String, kidNames: List<String>): List<Mark> {
    val out = mutableListOf<Mark>()
    var from = 0
    for (f in extractFacts(text, kidNames)) {
        if (f.raw.isEmpty()) continue
        val i = text.indexOf(f.raw, from)
        val at = if (i >= 0) i else text.indexOf(f.raw)
        if (at >= 0) {
            out += Mark(at, at + f.raw.length, MarkKind.FACT)
            from = at + f.raw.length
        }
    }
    return out
}

/** Heat, threat and fact marks for the draft, non-overlapping, earliest first (a longer mark wins a tie). */
fun draftMarks(text: String, located: List<LocatedSpan>, kidNames: List<String>): List<Mark> {
    val marks = located.map { Mark(it.start, it.end, if (it.kind == SpanKind.THREAT) MarkKind.THREAT else MarkKind.HEAT) } +
        factMarks(text, kidNames)
    val out = mutableListOf<Mark>()
    var at = 0
    for (m in marks.sortedWith(compareBy<Mark> { it.start }.thenByDescending { it.end })) {
        if (m.start < at || m.end > text.length || m.start >= m.end) continue
        out += m
        at = m.end
    }
    return out
}

/** The reason chip for a hot phrase. */
fun kindLabel(kind: SpanKind): String = when (kind) {
    SpanKind.BLAME -> "blame"
    SpanKind.ABSOLUTE -> "always / never"
    SpanKind.SARCASM -> "sarcasm"
    SpanKind.INSULT -> "insult"
    SpanKind.OLD_GRIEVANCE -> "old grievance"
    SpanKind.THREAT -> "threat"
    SpanKind.SHOUTING -> "shouting"
}

/** The line above the field: what checks the draft right now. */
fun composerStatus(stage: ComposerStage, deviceReady: Boolean): String = when (stage) {
    ComposerStage.SUGGESTING -> "writing a calmer version · on this device"
    ComposerStage.CHECKING_SEND -> "checking before sending · cloud"
    ComposerStage.CONFIRMING -> "Gemini Nano flagged this · second opinion · cloud"
    ComposerStage.IDLE -> if (deviceReady) "checks as you type · on this device" else "rules while you type · one check when you send"
}
