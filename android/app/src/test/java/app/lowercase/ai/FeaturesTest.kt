package app.lowercase.ai

import app.lowercase.shared.Custody
import app.lowercase.shared.CustodyPattern
import app.lowercase.shared.ExpenseCategory
import app.lowercase.shared.Hostility
import app.lowercase.shared.ReceiptResult
import app.lowercase.shared.Seat
import app.lowercase.shared.SpanKind
import app.lowercase.shared.ToneLevel
import app.lowercase.shared.ToneSpan
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** web/src/ai/features/features.test.ts, ported: the model is scripted, everything else is real. */
class FeaturesTest {
    private val gateway = FakeGateway()
    private lateinit var router: Router
    private val kids = listOf("Ava", "Leo")

    private fun tone(level: String, suggestion: String, spans: List<Triple<String, String, String>> = emptyList()) =
        jsonReply(
            buildJsonObject {
                put("level", level)
                put("spans", buildJsonArray { spans.forEach { (t, k, w) -> add(buildJsonObject { put("text", t); put("kind", k); put("why", w) }) } })
                put("suggestion", suggestion)
            }.toString(),
        )

    @Before
    fun setUp() {
        router = TestEnv.router(gateway)
    }

    private fun killSwitch() = router.config.setReader { if (it == "cloud_enabled") "false" else null }

    // ---------- checkTone ----------

    @Test
    fun threatDraftGetsNoSuggestionAndNeverReachesAModel() = runTest {
        val r = router.checkTone("Pick Leo up Fri 6pm or you'll regret it", kids, ToneTrigger.SEND)
        assertTrue(gateway.calls.isEmpty())
        assertEquals(ToneLevel.THREAT, r.data!!.level)
        assertEquals("", r.data!!.suggestion)
        assertEquals(Source.RULES, r.source)
    }

    @Test
    fun aModelDetectedThreatAlsoClearsTheSuggestion() = runTest {
        gateway.queue(tone("threat", "Please pick him up."))
        val r = router.checkTone("You will see what happens Friday.", kids, ToneTrigger.SEND)
        assertEquals(ToneLevel.THREAT, r.data!!.level)
        assertEquals("", r.data!!.suggestion)
    }

    @Test
    fun suggestionThatKeepsEveryFactPassesTheLock() = runTest {
        gateway.queue(
            tone(
                "hostile",
                "Can you pick up Leo on Friday at 6 pm? The inhaler was \$43.20.",
                listOf(Triple("you ALWAYS", "absolute", "absolute")),
            ),
        )
        val r = router.checkTone("you ALWAYS forget. Pick up Leo Fri 6pm. Inhaler was \$43.20!!", kids, ToneTrigger.PAUSE)
        assertTrue(r.data!!.gate.ok)
        assertTrue(r.data!!.suggestion.contains("\$43.20"))
        assertEquals(0 to 10, r.data!!.located[0].start to r.data!!.located[0].end)
        assertEquals(1, gateway.calls.size)
    }

    @Test
    fun suggestionMissingAnAmountIsRetriedOnceThenDropped() = runTest {
        val draft = "Typical. Ava’s inhaler was \$43.20 and you still haven’t paid."
        gateway.queue(
            tone("hostile", "Could you pay me back for Ava’s inhaler?"),
            tone("hostile", "Please pay me back for Ava’s inhaler this week."),
        )
        val r = router.checkTone(draft, kids, ToneTrigger.SEND)
        assertEquals(2, gateway.calls.size)
        assertTrue(gateway.calls[1].prompt.contains("\$43.20"))
        assertEquals("", r.data!!.suggestion)
        assertTrue(r.note!!.contains("facts lock"))
    }

    @Test
    fun aRetryThatRestoresTheFactIsAccepted() = runTest {
        gateway.queue(
            tone("tense", "Please pay me back for the inhaler."),
            tone("tense", "Please pay me back \$43.20 for Ava’s inhaler."),
        )
        val r = router.checkTone("Ava’s inhaler was \$43.20, thanks a lot.", kids, ToneTrigger.SEND)
        assertTrue(r.data!!.gate.ok)
        assertTrue(r.data!!.suggestion.contains("43.20"))
    }

    @Test
    fun malformedAnswerGivesDataNull() = runTest {
        gateway.queue(jsonReply("""{"level":"furious"}"""))
        val r = router.checkTone("whatever, fine", kids, ToneTrigger.SEND)
        assertNull(r.data)
    }

    @Test
    fun liveCheckWithoutNanoReturnsNothingAndCostsNothing() = runTest {
        gateway.status = DeviceStatus.UNSUPPORTED
        val r = router.checkTone("You never listen.", kids, ToneTrigger.PAUSE)
        assertTrue(gateway.calls.isEmpty())
        assertNull(r.data)
        assertEquals(Source.RULES, r.source)
    }

    @Test
    fun sendCheckWithoutNanoGoesToTheCloud() = runTest {
        gateway.status = DeviceStatus.UNSUPPORTED
        gateway.queue(tone("calm", ""))
        val r = router.checkTone("See you Friday.", kids, ToneTrigger.SEND)
        assertEquals(RequestedMode.PREFER_ON_DEVICE, gateway.calls[0].mode)
        assertEquals(Source.IN_CLOUD, r.source)
        assertEquals("", r.data!!.suggestion)
    }

    @Test
    fun aRuleFlaggedDraftIsNeverSentToTheModelAsAThreatRewrite() = runTest {
        val r = router.checkTone("Watch your back.", kids, ToneTrigger.PAUSE)
        assertEquals("threat: never rewritten", r.note)
        assertEquals(listOf(SpanKind.THREAT), r.data!!.located.map { it.kind })
    }

    // ---------- tone post-processing ----------

    @Test
    fun placeholderSuggestionsAreNeverOffered() {
        assertEquals("", cleanSuggestion("Hi [Co-parent's Name], could we confirm Thursday?"))
        assertEquals("Could we confirm Thursday?", cleanSuggestion("\"Could we confirm Thursday?\""))
        assertEquals("", cleanSuggestion(null))
        assertEquals("", cleanSuggestion("Please confirm Sunday at 5. I anticipate potential consequences."))
    }

    @Test
    fun factOnlySpansAreNotHeat() {
        val spans = heatSpans(
            listOf(
                ToneSpan("late AGAIN", SpanKind.SHOUTING, "caps"),
                ToneSpan("\$20 for the field trip by Thursday", SpanKind.BLAME, "x"),
                ToneSpan("Tue Dec 8", SpanKind.BLAME, "x"),
                ToneSpan("Ava", SpanKind.BLAME, "x"),
            ),
            kids,
        )
        assertEquals(listOf("late AGAIN"), spans.map { it.text })
    }

    @Test
    fun calmResultCarriesNoHighlights() = runTest {
        gateway.queue(tone("calm", "", listOf(Triple("dentist", "blame", "x"))))
        val r = router.checkTone("Can you take Ava to the dentist Tue Dec 8 at 3:30pm?", kids, ToneTrigger.SEND)
        assertEquals(ToneLevel.CALM, r.data!!.level)
        assertTrue(r.data!!.located.isEmpty())
        assertTrue(r.data!!.spans.isEmpty())
    }

    // ---------- quickTone (live stage 1) ----------

    @Test
    fun quickToneReturnsHighlightsOnlyFromTheDevice() = runTest {
        gateway.queue(jsonReply("""{"level":"hostile","spans":[{"text":"You never listen","kind":"absolute","why":"always/never"}]}""", Source.ON_DEVICE))
        val r = router.quickTone("You never listen. Soccer Sat at 9am.", kids)
        assertEquals(RequestedMode.ONLY_ON_DEVICE, gateway.calls[0].mode)
        assertEquals(StructuredOutput.QUICK_TONE, (gateway.calls[0].request as ModelRequest).output)
        assertEquals(Source.ON_DEVICE, r.source)
        assertEquals(ToneLevel.HOSTILE, r.data!!.level)
        assertEquals("", r.data!!.suggestion)
        assertEquals(0 to 16, r.data!!.located[0].start to r.data!!.located[0].end)
    }

    @Test
    fun quickToneWithoutNanoNeverCallsAModel() = runTest {
        gateway.status = DeviceStatus.DOWNLOADABLE
        val r = router.quickTone("You never listen.", kids)
        assertTrue(gateway.calls.isEmpty())
        assertNull(r.data)
    }

    // ---------- readFactsView ----------

    @Test
    fun rulesThreatWinsOverAModelThatMissedIt() = runTest {
        gateway.queue(jsonReply("""{"asks":["Pick up Leo"],"deadlines":[],"amounts":[],"hostility":"some","threat":false}"""))
        val r = router.readFactsView("Pick up Leo Friday. Watch your back.")
        assertTrue(r.data!!.threat)
        assertEquals(Hostility.HIGH, r.data!!.hostility)
        assertEquals(listOf("Pick up Leo"), r.data!!.asks)
    }

    @Test
    fun modelFailureOnAThreatStillReportsTheThreat() = runTest {
        gateway.status = DeviceStatus.UNSUPPORTED
        router.setOverride(RouteOverride.OFFLINE)
        val r = router.readFactsView("You'll regret this.")
        assertTrue(r.data!!.threat)
    }

    // ---------- normaliseReceipt ----------

    @Test
    fun receiptMapsUnknownCategoryToOtherAndRoundsTheAmount() {
        val raw = Json.parseToJsonElement("""{"amount":43.199,"currency":"usd","merchant":" CVS ","date":"2026-11-27","category":"pharmacy"}""").jsonObject
        assertEquals(ReceiptResult(43.2, "USD", "CVS", "2026-11-27", ExpenseCategory.OTHER), normaliseReceipt(raw))
    }

    @Test
    fun receiptRejectsGarbage() {
        assertNull(normaliseReceipt(null))
        val r = normaliseReceipt(Json.parseToJsonElement("""{"amount":-5,"date":"27/11","category":"medical"}""").jsonObject)!!
        assertNull(r.amount)
        assertNull(r.date)
        assertEquals(ExpenseCategory.MEDICAL, r.category)
    }

    // ---------- cloud kill switch ----------

    @Test
    fun botIsPaused() = runTest {
        killSwitch()
        val r = router.danReply(listOf(ThreadLine(Seat.A, "hi")))
        assertNull(r.data)
        assertEquals(Source.RULES, r.source)
        assertTrue(r.note!!.contains("paused"))
    }

    @Test
    fun calendarAssistantIsPaused() = runTest {
        killSwitch()
        val r = router.askCalendar("swap?", calendarCtx)
        assertTrue(r.note!!.contains("paused"))
        assertTrue(gateway.calls.isEmpty())
    }

    @Test
    fun replyFallsBackToOneOnDeviceAnswer() = runTest {
        killSwitch()
        gateway.queue(jsonReply("Keep it short: confirm Friday 6pm."))
        val chat = router.startReplyChat(listOf(ThreadLine(Seat.B, "Fri 6pm, not 5.")), Seat.A, SeatNames("Maya", "Dan"))
        val r = chat.send("what do I say?")
        assertEquals(RequestedMode.ONLY_ON_DEVICE, gateway.calls[0].mode)
        assertEquals(Source.ON_DEVICE, r.source)
    }

    @Test
    fun replyChatIsCloudMultiTurnWhenOnline() = runTest {
        gateway.queue(jsonReply("Say: Friday 6pm works."), jsonReply("Then send it."))
        val chat = router.startReplyChat(listOf(ThreadLine(Seat.B, "Fri 6pm, not 5.")), Seat.A, SeatNames("Maya", "Dan"))
        chat.send("what do I say?")
        chat.send("and then?")
        assertEquals(listOf("chat", "chat"), gateway.calls.map { it.kind })
        assertEquals(2, (gateway.calls[1].request as ChatRequest).history.size)
    }

    @Test
    fun danNeverSendsAThreat() = runTest {
        gateway.queue(jsonReply("Dan: \"Fine, but you'll regret this.\""))
        val r = router.danReply(listOf(ThreadLine(Seat.A, "Pick up at 6?")))
        assertEquals("Fine. Let me check and get back to you.", r.data)
        assertEquals(Source.IN_CLOUD, r.source)
    }

    @Test
    fun danLosesTheSpeakerPrefixAndQuotes() = runTest {
        gateway.queue(jsonReply("Dan: \"6pm works. Bring Leo's cleats.\""))
        assertEquals("6pm works. Bring Leo's cleats.", router.danReply(listOf(ThreadLine(Seat.A, "6pm?"))).data)
    }

    // ---------- calendar tools ----------

    private val calendarCtx = CalendarContext(
        custody = Custody(CustodyPattern.TWO_TWO_THREE, "2026-11-30", Seat.A, "18:00"),
        overrides = emptyList(),
        today = "2026-11-30",
        me = Seat.A,
        names = SeatNames("Maya", "Dan"),
        kidNames = kids,
    )

    private fun call(name: String, vararg args: Pair<String, String>) =
        ToolCall(name, args.associate { (k, v) -> k to JsonPrimitive(v) })

    @Test
    fun proposeSwapOnlyAcceptsGivingYourOwnDayForTheirs() {
        val out = mutableListOf<ProposalDraft>()
        assertEquals(JsonPrimitive(true), runCalendarTool(call("proposeSwap", "give" to "2026-11-30", "take" to "2026-12-02"), calendarCtx, out)["proposed"])
        assertTrue("error" in runCalendarTool(call("proposeSwap", "give" to "2026-12-02", "take" to "2026-11-30"), calendarCtx, out))
        assertEquals(listOf(ProposalDraft(ProposalType.SWAP, mapOf("give" to "2026-11-30", "take" to "2026-12-02"))), out)
    }

    @Test
    fun getScheduleNamesWhoHasTheChildren() {
        val r = runCalendarTool(call("getSchedule", "from" to "2026-11-30", "to" to "2026-12-03"), calendarCtx, mutableListOf())
        val with = (r["days"] as JsonArray).map { (it as JsonObject)["with"].stringOrNull() }
        assertEquals(listOf("Maya", "Maya", "Dan", "Dan"), with)
    }

    @Test
    fun addEventKeepsOnlyValidOptionalFields() {
        val out = mutableListOf<ProposalDraft>()
        runCalendarTool(call("addEvent", "title" to "Dentist", "date" to "2026-12-08", "time" to "3:30pm", "child" to "Ava"), calendarCtx, out)
        assertEquals(mapOf("title" to "Dentist", "date" to "2026-12-08", "child" to "Ava"), out.single().payload)
    }

    @Test
    fun askCalendarRunsToolsLocallyAndReturnsProposals() = runTest {
        gateway.toolScript.addLast(ToolReply("", listOf(call("proposeSwap", "give" to "2026-11-30", "take" to "2026-12-02"))))
        gateway.toolScript.addLast(ToolReply("Proposed. Dan needs to accept.", emptyList()))
        val r = router.askCalendar("swap Monday for Wednesday", calendarCtx)
        assertEquals(1, r.data!!.proposals.size)
        assertEquals("Proposed. Dan needs to accept.", r.data!!.answer)
        assertEquals(Source.IN_CLOUD, r.source)
        assertFalse(gateway.toolResults.single().single().response.containsKey("error"))
    }

    @Test
    fun unknownToolIsAnError() {
        assertTrue("error" in runCalendarTool(call("deleteEverything"), calendarCtx, mutableListOf()))
    }

    @Test
    fun receiptsListEveryCall() = runTest {
        killSwitch()
        router.danReply(emptyList())
        router.askCalendar("x", calendarCtx)
        assertEquals(listOf(FeatureId.CALENDAR, FeatureId.BOT), router.receipts.list().map { it.feature })
    }
}
