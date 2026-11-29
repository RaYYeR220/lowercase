package app.lowercase.ui

import app.lowercase.ai.AIResult
import app.lowercase.ai.FakeGateway
import app.lowercase.ai.Source
import app.lowercase.ai.TestEnv
import app.lowercase.ai.ToneCheck
import app.lowercase.ai.ToneTrigger
import app.lowercase.ai.DeviceStatus
import app.lowercase.ai.checkTone
import app.lowercase.data.Assist
import app.lowercase.data.CheckedBy
import app.lowercase.shared.DEFAULT_THREAT_LEXICON
import app.lowercase.shared.GateResult
import app.lowercase.shared.LocatedSpan
import app.lowercase.shared.SpanKind
import app.lowercase.shared.ToneLevel
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/** The composer state machine (web/src/app/useComposer.ts) as pure transitions. */
class ComposerLogicTest {
    private val hostile = "You ALWAYS forget. Pick up Ava Friday at 5pm."
    private val calmer = "Please pick up Ava Friday at 5pm."

    private fun typed(text: String, from: ComposerState = ComposerState()) = ComposerLogic.edit(from, text)

    private fun suggestionCheck(text: String = calmer) =
        ToneCheck(ToneLevel.HOSTILE, emptyList(), text, emptyList(), GateResult(true, emptyList()))

    private fun threatCheck() = ToneCheck(ToneLevel.THREAT, emptyList(), "", emptyList(), GateResult(false, emptyList()))

    private fun calmCheck() = ToneCheck(ToneLevel.CALM, emptyList(), "", emptyList(), GateResult(true, emptyList()))

    private fun cloud(check: ToneCheck?, note: String? = null) = AIResult(check, Source.IN_CLOUD, 900, "gemini-test", "the draft", note)

    // ---------- typing ----------

    @Test
    fun rulesHighlightAtOnceWhileTyping() {
        val s = typed(hostile)
        assertEquals(Source.RULES, s.liveSource)
        assertNotNull(s.live)
        assertTrue(s.live!!.located.isNotEmpty())
        assertTrue(s.live!!.level != ToneLevel.CALM)
        assertEquals(1, s.version)
        assertEquals(ComposerStage.IDLE, s.stage)
    }

    @Test
    fun blankDraftHasNoHighlights() {
        val s = typed("   ", typed(hostile))
        assertNull(s.live)
        assertNull(s.liveSource)
        assertEquals(2, s.version)
    }

    @Test
    fun editingClearsTheSuggestionNoteAndError() {
        val held = ComposerLogic.checkFinished(ComposerLogic.checkStarted(typed(hostile)), 2, cloud(suggestionCheck())).first
        assertNotNull(held.suggestion)
        val s = typed("$hostile!", held.copy(note = "old", error = "old"))
        assertNull(s.suggestion)
        assertNull(s.note)
        assertNull(s.error)
    }

    @Test
    fun liveCheckOnlyWithAnOnDeviceModelAndNeverForThreats() {
        assertFalse(ComposerLogic.wantsLiveCheck(hostile, deviceReady = false, DEFAULT_THREAT_LEXICON))
        assertTrue(ComposerLogic.wantsLiveCheck(hostile, deviceReady = true, DEFAULT_THREAT_LEXICON))
        assertFalse(ComposerLogic.wantsLiveCheck("You'll regret this.", deviceReady = true, DEFAULT_THREAT_LEXICON))
        assertFalse(ComposerLogic.wantsLiveCheck("  ", deviceReady = true, DEFAULT_THREAT_LEXICON))
    }

    @Test
    fun liveAnswerForAnOlderDraftIsDropped() {
        val s = typed("more", typed(hostile))
        assertSame(s, ComposerLogic.liveFinished(s, 1, AIResult(suggestionCheck(), Source.ON_DEVICE, 120, "gemini-nano", null)))
        assertSame(s, ComposerLogic.liveStarted(s, 1))
    }

    @Test
    fun liveAnswerBringsModelHighlightsAndTheCalmerVersion() {
        val s0 = typed(hostile)
        val s1 = ComposerLogic.liveStarted(s0, s0.version)
        assertEquals(ComposerStage.SUGGESTING, s1.stage)
        val s2 = ComposerLogic.liveFinished(s1, s0.version, AIResult(suggestionCheck(), Source.ON_DEVICE, 120, "gemini-nano", null))
        assertEquals(ComposerStage.IDLE, s2.stage)
        assertEquals(Source.ON_DEVICE, s2.liveSource)
        assertEquals(120L, s2.liveLatencyMs)
        assertEquals(calmer, s2.suggestion?.suggestion)
        assertEquals(Source.ON_DEVICE, s2.suggestionSource)
    }

    @Test
    fun failedLiveCheckKeepsRulesAndShowsWhy() {
        val s0 = typed(hostile)
        val s1 = ComposerLogic.liveFinished(s0, s0.version, AIResult<ToneCheck>(null, Source.ON_DEVICE, 0, "gemini-nano", null, "model busy"))
        assertEquals(Source.RULES, s1.liveSource)
        assertTrue(s1.live!!.located.isNotEmpty())
        assertEquals("model busy", s1.note)
        assertNull(s1.suggestion)
    }

    // ---------- sending ----------

    @Test
    fun nothingToSendWhenBlankOrBusy() {
        assertEquals(SendStep.Skip, ComposerLogic.planSend(ComposerState(draft = "  "), deviceReady = false))
        assertEquals(SendStep.Skip, ComposerLogic.planSend(ComposerLogic.checkStarted(typed(hostile)), deviceReady = false))
        assertEquals(SendStep.Skip, ComposerLogic.planSend(typed(hostile).copy(writing = true), deviceReady = true))
    }

    @Test
    fun withoutOnDeviceModelSendChecksFirst() {
        assertEquals(SendStep.CheckFirst, ComposerLogic.planSend(typed(hostile), deviceReady = false))
    }

    @Test
    fun withOnDeviceModelSendWritesAtOnceCheckedByWhatHighlighted() {
        assertEquals(SendStep.Write(hostile, Assist.NONE, CheckedBy.RULES), ComposerLogic.planSend(typed("  $hostile "), deviceReady = true))
    }

    @Test
    fun threatHoldsUntilForced() {
        val s = typed("Give me the kids or you'll regret this.")
        assertTrue(s.isThreat)
        assertEquals(SendStep.Held, ComposerLogic.planSend(s, deviceReady = true))
        assertEquals(SendStep.Write("Give me the kids or you'll regret this.", Assist.NONE, CheckedBy.RULES), ComposerLogic.planSend(s, deviceReady = false, force = true))
    }

    @Test
    fun holdRunningOutSendsRecordedAsRulesChecked() {
        val s = ComposerLogic.checkStarted(typed(hostile))
        assertEquals(ComposerStage.CHECKING_SEND, s.stage)
        assertFalse(s.canSend)
        val (next, step) = ComposerLogic.checkFinished(s, s.version, null)
        assertEquals(SendStep.Write(hostile, Assist.NONE, CheckedBy.RULES), step)
        assertEquals(ComposerStage.IDLE, next.stage)
        assertTrue(next.writing)
    }

    @Test
    fun failedCloudCheckSendsRecordedAsRulesChecked() {
        val s = ComposerLogic.checkStarted(typed(hostile))
        val (_, step) = ComposerLogic.checkFinished(s, s.version, cloud(null, note = "API key not valid"))
        assertEquals(SendStep.Write(hostile, Assist.NONE, CheckedBy.RULES), step)
    }

    @Test
    fun blankDraftWithoutHighlightsIsRecordedAsUnchecked() {
        val s = ComposerState(draft = "ok", version = 3)
        val (_, step) = ComposerLogic.checkFinished(s, 3, null)
        assertEquals(SendStep.Write("ok", Assist.NONE, CheckedBy.NONE), step)
    }

    @Test
    fun calmCloudAnswerSendsRecordedAsCloudChecked() {
        val s = ComposerLogic.checkStarted(typed("Pick up at 5pm please."))
        val (_, step) = ComposerLogic.checkFinished(s, s.version, cloud(calmCheck()))
        assertEquals(SendStep.Write("Pick up at 5pm please.", Assist.NONE, CheckedBy.IN_CLOUD), step)
    }

    @Test
    fun calmerVersionHoldsTheMessageForTheParent() {
        val s = ComposerLogic.checkStarted(typed(hostile))
        val (held, step) = ComposerLogic.checkFinished(s, s.version, cloud(suggestionCheck()))
        assertEquals(SendStep.Held, step)
        assertEquals(calmer, held.suggestion?.suggestion)
        assertEquals(Source.IN_CLOUD, held.suggestionSource)
        assertEquals("gemini-test", held.suggestionModel)
        assertFalse(held.writing)
        assertTrue(held.canSend)
    }

    @Test
    fun threatFromTheCheckHoldsAndShowsTheThreatCard() {
        val s = ComposerLogic.checkStarted(typed("Do it or else"))
        val (held, step) = ComposerLogic.checkFinished(s, s.version, AIResult(threatCheck(), Source.RULES, 0, "none", null))
        assertEquals(SendStep.Held, step)
        assertTrue(held.isThreat)
        assertNull(held.suggestion)
    }

    @Test
    fun checkAnswerForAnOlderDraftIsDropped() {
        val started = ComposerLogic.checkStarted(typed(hostile))
        val edited = typed("$hostile Thanks.", started)
        val (next, step) = ComposerLogic.checkFinished(edited, started.version, cloud(suggestionCheck()))
        assertEquals(SendStep.Skip, step)
        assertSame(edited, next)
    }

    @Test
    fun usingTheCalmerVersionSendsWithoutAnotherCheck() {
        val s = ComposerLogic.checkStarted(typed(hostile))
        val held = ComposerLogic.checkFinished(s, s.version, cloud(suggestionCheck())).first
        val used = ComposerLogic.accept(held)
        assertEquals(calmer, used.draft)
        assertEquals(Assist.ACCEPTED, used.assist)
        assertNull(used.suggestion)
        assertEquals(SendStep.Write(calmer, Assist.ACCEPTED, CheckedBy.IN_CLOUD), ComposerLogic.planSend(used, deviceReady = false))
        assertEquals(Assist.EDITED, typed("$calmer Thanks.", used).assist)
    }

    @Test
    fun keepMineDropsTheSuggestionOnly() {
        val s = ComposerLogic.checkStarted(typed(hostile))
        val held = ComposerLogic.checkFinished(s, s.version, cloud(suggestionCheck())).first
        val kept = ComposerLogic.dismiss(held)
        assertNull(kept.suggestion)
        assertEquals(hostile, kept.draft)
        assertEquals(Assist.NONE, kept.assist)
    }

    @Test
    fun writtenStartsFreshButKeepsCountingVersions() {
        val s = typed(hostile).copy(writing = true)
        val done = ComposerLogic.written(s)
        assertEquals("", done.draft)
        assertFalse(done.writing)
        assertEquals(s.version + 1, done.version)
        val failed = ComposerLogic.writeFailed(s, "offline")
        assertEquals("offline", failed.error)
        assertFalse(failed.writing)
        assertEquals(hostile, failed.draft)
    }

    /** The emulator path end to end: no on-device model, the cloud call fails, the message still goes out. */
    @Test
    fun failingCloudCheckThroughTheRouterStillSends() = runTest {
        val gateway = FakeGateway().apply {
            status = DeviceStatus.UNSUPPORTED
            queue(FakeGateway.Reply("", throws = IllegalStateException("API key not valid")))
        }
        val router = TestEnv.router(gateway)
        val s = ComposerLogic.checkStarted(typed(hostile))
        val r = router.checkTone(hostile, listOf("Ava"), ToneTrigger.SEND)
        assertNull(r.data)
        assertEquals(Source.IN_CLOUD, r.source)
        val (_, step) = ComposerLogic.checkFinished(s, s.version, r)
        assertEquals(SendStep.Write(hostile, Assist.NONE, CheckedBy.RULES), step)
        assertEquals(1, router.receipts.list().size)
        assertEquals("API key not valid", router.receipts.list().first().note)
    }

    // ---------- highlights ----------

    @Test
    fun marksCoverHeatAndFactsWithoutOverlap() {
        val text = "You ALWAYS forget. Pick up Ava Friday at 5pm."
        val heat = LocatedSpan("ALWAYS", SpanKind.ABSOLUTE, "absolute", 4, 10)
        val marks = draftMarks(text, listOf(heat), listOf("Ava"))
        assertEquals(Mark(4, 10, MarkKind.HEAT), marks.first())
        val facts = marks.filter { it.kind == MarkKind.FACT }.map { text.substring(it.start, it.end) }
        assertTrue("Ava" in facts)
        assertTrue(facts.any { it.contains("5pm") })
        marks.zipWithNext().forEach { (a, b) -> assertTrue(a.end <= b.start) }
    }

    @Test
    fun threatSpansAreMarkedAsThreatsAndOutOfRangeSpansDropped() {
        val text = "or else"
        val marks = draftMarks(text, listOf(LocatedSpan("or else", SpanKind.THREAT, "threat", 0, 7), LocatedSpan("x", SpanKind.BLAME, "", 5, 40)), emptyList())
        assertEquals(listOf(Mark(0, 7, MarkKind.THREAT)), marks)
    }

    @Test
    fun repeatedFactsMapToEachPlace() {
        val text = "5pm, not 5pm"
        val marks = factMarks(text, emptyList())
        assertEquals(marks.distinct().size, marks.size)
    }

    @Test
    fun statusLineSaysWhatChecksTheDraft() {
        assertEquals("rules while you type · one check when you send", composerStatus(ComposerStage.IDLE, deviceReady = false))
        assertEquals("checks as you type · on this device", composerStatus(ComposerStage.IDLE, deviceReady = true))
        assertEquals("checking before sending · cloud", composerStatus(ComposerStage.CHECKING_SEND, deviceReady = false))
        assertEquals("writing a calmer version · on this device", composerStatus(ComposerStage.SUGGESTING, deviceReady = true))
        assertEquals("always / never", kindLabel(SpanKind.ABSOLUTE))
    }

    // ---------- second opinion ----------

    /** A draft Gemini Nano flagged on a typing pause (a device with Nano). */
    private fun nanoFlagged(check: ToneCheck = suggestionCheck(), text: String = hostile): ComposerState {
        val s0 = typed(text)
        return ComposerLogic.liveFinished(ComposerLogic.liveStarted(s0, s0.version), s0.version, AIResult(check, Source.ON_DEVICE, 120, "gemini-nano", null))
    }

    @Test
    fun sendingANanoFlaggedDraftAsTypedAsksTheCloudFirst() {
        assertEquals(SendStep.Confirm, ComposerLogic.planSend(nanoFlagged(), deviceReady = true, secondOpinion = true))
    }

    @Test
    fun noSecondOpinionWhenOffKeptAcceptedForcedCalmOrRules() {
        val flagged = nanoFlagged()
        assertTrue(ComposerLogic.planSend(flagged, deviceReady = true, secondOpinion = false) is SendStep.Write)
        assertTrue(ComposerLogic.planSend(ComposerLogic.dismiss(flagged), deviceReady = true, secondOpinion = true) is SendStep.Write)
        assertTrue(ComposerLogic.planSend(ComposerLogic.accept(flagged), deviceReady = true, secondOpinion = true) is SendStep.Write)
        assertTrue(ComposerLogic.planSend(flagged, deviceReady = true, force = true, secondOpinion = true) is SendStep.Write)
        assertTrue(ComposerLogic.planSend(nanoFlagged(calmCheck(), "See you Friday."), deviceReady = true, secondOpinion = true) is SendStep.Write)
        assertTrue(ComposerLogic.planSend(typed(hostile), deviceReady = true, secondOpinion = true) is SendStep.Write)
    }

    @Test
    fun cloudReadsCalmSoNanosFlagIsClearedAndTheMessageGoesAsTyped() {
        val s = ComposerLogic.confirmStarted(nanoFlagged())
        assertEquals(ComposerStage.CONFIRMING, s.stage)
        assertFalse(s.canSend)
        val (next, step) = ComposerLogic.confirmFinished(s, s.version, cloud(calmCheck()))
        assertEquals(SendStep.Write(hostile, Assist.NONE, CheckedBy.DEVICE_THEN_CLOUD), step)
        assertTrue(next.writing)
    }

    @Test
    fun cloudAgreesSoItsCalmerVersionIsShownOnceThenKeepMineSendsMarkedCheckedTwice() {
        val cloudCalmer = suggestionCheck("Please pick up Ava on Friday at 5pm. Thank you.")
        val s = ComposerLogic.confirmStarted(nanoFlagged())
        val (held, step) = ComposerLogic.confirmFinished(s, s.version, cloud(cloudCalmer))
        assertEquals(SendStep.Held, step)
        assertEquals(Source.IN_CLOUD, held.suggestionSource)
        assertEquals(cloudCalmer.suggestion, held.suggestion?.suggestion)
        assertTrue(held.secondOpinion)
        val kept = ComposerLogic.dismiss(held)
        assertEquals(SendStep.Write(hostile, Assist.NONE, CheckedBy.DEVICE_THEN_CLOUD), ComposerLogic.planSend(kept, deviceReady = true, secondOpinion = true))
    }

    @Test
    fun cloudReadsAThreatSoItIsHeldAndNeverRewritten() {
        val s = ComposerLogic.confirmStarted(nanoFlagged())
        val (held, step) = ComposerLogic.confirmFinished(s, s.version, cloud(threatCheck()))
        assertEquals(SendStep.Held, step)
        assertTrue(held.isThreat)
        assertNull(held.suggestion)
    }

    @Test
    fun cloudClearsAThreatNanoSawSoTheParentIsNotBlockedByAFalseAlarm() {
        val s = ComposerLogic.confirmStarted(nanoFlagged(threatCheck()))
        val (_, step) = ComposerLogic.confirmFinished(s, s.version, cloud(calmCheck()))
        assertTrue(step is SendStep.Write)
    }

    @Test
    fun withoutACloudAnswerNanosReadingStands() {
        val s = ComposerLogic.confirmStarted(nanoFlagged())
        assertEquals(SendStep.Write(hostile, Assist.NONE, CheckedBy.ON_DEVICE), ComposerLogic.confirmFinished(s, s.version, null).second)
        val t = ComposerLogic.confirmStarted(nanoFlagged(threatCheck()))
        assertEquals(SendStep.Held, ComposerLogic.confirmFinished(t, t.version, null).second)
        assertEquals(SendStep.Skip, ComposerLogic.confirmFinished(s, s.version - 1, cloud(calmCheck())).second)
    }
}
