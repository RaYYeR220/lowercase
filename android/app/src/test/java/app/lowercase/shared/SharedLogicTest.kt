package app.lowercase.shared

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** The hand-written checks next to the fixtures in the web shared tests, ported one to one. */
class SharedLogicTest {
    private val custody = Custody(CustodyPattern.TWO_TWO_THREE, "2026-11-30", Seat.A, "18:00")

    @Test
    fun factsWithoutContext() {
        assertEquals(
            listOf(Fact(FactKind.WEEKDAY, "Fri", "fri"), Fact(FactKind.TIME, "6pm", "18:00")),
            extractFacts("Fri at 6pm"),
        )
        assertEquals(emptyList<Fact>(), extractFacts(""))
    }

    @Test
    fun gateRejectsWhenSuggestionEmpty() {
        assertFalse(gateSuggestion("Pick up at 6pm", "").ok)
        assertFalse(gateSuggestion("ok", "").ok)
    }

    @Test
    fun missingFactsCarryTheRawDraftText() {
        val r = gateSuggestion("\$43.20 for the inhaler", "Please send your share.")
        assertEquals(listOf(Fact(FactKind.MONEY, "\$43.20", "4320")), r.missing)
    }

    @Test
    fun detectThreatNeverFiresOnIRegret() {
        for (text in listOf("I regret", "I regret the mix-up", "i really regret that", "I regret it, sorry")) {
            assertEquals(ThreatResult(false, emptyList()), detectThreat(text))
        }
    }

    @Test
    fun defaultLexiconIsLowercaseAndCompiles() {
        assertTrue(DEFAULT_THREAT_LEXICON.isNotEmpty())
        for (entry in DEFAULT_THREAT_LEXICON) {
            assertEquals(entry.lowercase(), entry)
            jsRegex(entry)
        }
    }

    @Test
    fun customLexiconReplacesTheDefault() {
        assertEquals(ThreatResult(false, emptyList()), detectThreat("You'll regret this", listOf("custody battle")))
        assertEquals(ThreatResult(true, listOf("CUSTODY  battle")), detectThreat("This means a CUSTODY  battle", listOf("custody battle")))
    }

    @Test
    fun invalidPatternInCustomLexiconIsMatchedLiterally() {
        assertEquals(ThreatResult(false, emptyList()), detectThreat("you will see", listOf("(will")))
        assertEquals(ThreatResult(true, listOf("((will")), detectThreat("a ((will b", listOf("((will")))
    }

    @Test
    fun ruleToneFlagsAllCapsWordsOfFourOrMoreLettersAsShouting() {
        assertEquals(emptyList<LocatedSpan>(), ruleTone("pick them up NOW please").spans)
        val spans = ruleTone("pick them up TODAY please").spans
        assertEquals(listOf(listOf<Any>("TODAY", SpanKind.SHOUTING, 13, 18)), spans.map { listOf(it.text, it.kind, it.start, it.end) })
        assertEquals(ToneLevel.TENSE, ruleTone("pick them up TODAY please").level)
    }

    @Test
    fun ruleToneOffsetsPointAtTheSpanTextAndHaveReasons() {
        for (case in Fixtures.load("tone-rules.json")) {
            val text = case.input.str("text")
            for (span in ruleTone(text).spans) {
                assertEquals(span.text, text.substring(span.start, span.end))
                assertTrue(span.why.isNotEmpty())
            }
        }
        assertEquals(RuleTone(ToneLevel.CALM, emptyList()), ruleTone(""))
    }

    @Test
    fun locateSpansDropsSpansAbsentFromText() {
        val located = locateSpans(
            "Can you pick up Leo at 6pm?",
            listOf(
                ToneSpan("you always", SpanKind.ABSOLUTE, "absolute"),
                ToneSpan("pick up Leo", SpanKind.BLAME, "present"),
                ToneSpan("Leo at 7pm", SpanKind.BLAME, "altered by the model"),
            ),
        )
        assertEquals(listOf(LocatedSpan("pick up Leo", SpanKind.BLAME, "present", 8, 19)), located)
    }

    @Test
    fun twoTwoThreeFirstTwoWeeks() {
        assertEquals(GridDay("2026-12-01", Seat.A, false), monthGrid(2026, 12, custody)[0])
        val days = listOf("2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07")
        assertEquals("aabbaaab", days.joinToString("") { ownerOn(it, custody).id })
    }

    @Test
    fun monthGridHasOneRowPerDayAndAgreesWithOwnerOn() {
        val feb = monthGrid(2027, 2, custody)
        assertEquals(28, feb.size)
        assertEquals("2027-02-01", feb.first().date)
        assertEquals("2027-02-28", feb.last().date)
        for (day in monthGrid(2027, 3, custody)) assertEquals(day.owner, ownerOn(day.date, custody))
    }

    @Test
    fun payerAndDebtorSharesAddUp() {
        for (amount in listOf(1L, 99L, 1001L, 4320L, 123457L)) {
            for (a in listOf(0, 33, 50, 60, 67, 100)) {
                val owed = splitExpense(amount, Seat.A, SplitPct(a, 100 - a)).owedCents
                assertTrue(owed in 0..amount)
            }
        }
    }

    @Test
    fun canonicalFormHasAFixedKeyOrder() {
        assertEquals(
            """{"authorSeat":"a","kind":"text","text":"hi","refId":"r1","createdAtMillis":1}""",
            canonicalMessage(Seat.A, "text", "hi", "r1", 1),
        )
        assertEquals(
            """{"authorSeat":"b","kind":"text","text":"x","refId":null,"createdAtMillis":2}""",
            canonicalMessage(Seat.B, "text", "x", null, 2),
        )
    }

    @Test
    fun canonicalEscapesLikeJsonStringify() {
        assertEquals(
            "{\"authorSeat\":\"a\",\"kind\":\"text\",\"text\":\"\\u0001\\b\\t\\ud800 \\\\ é\",\"refId\":null,\"createdAtMillis\":0}",
            canonicalMessage(Seat.A, "text", "\u0001\b\t\ud800 \\ é", null, 0),
        )
    }

    @Test
    fun createdAtMillisMustBeASafeInteger() {
        assertThrows(IllegalArgumentException::class.java) { canonicalMessage(Seat.A, "text", "x", null, 1L shl 54) }
    }

    @Test
    fun genesisIsSixtyFourZeros() {
        assertEquals("0".repeat(64), GENESIS_HASH)
    }
}
