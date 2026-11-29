package app.lowercase.shared

import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.junit.runners.Parameterized
import org.junit.runners.Parameterized.Parameter
import org.junit.runners.Parameterized.Parameters

// One parameterised class per shared module, each iterating the same JSON file the web tests use.

@RunWith(Parameterized::class)
class FactsFixtureTest {
    companion object {
        @JvmStatic
        @Parameters(name = "{0}")
        fun cases() = Fixtures.params("facts.json")
    }

    @Parameter
    lateinit var case: FixtureCase

    @Test
    fun extractFacts() {
        val expected = case.expected.objects().map { listOf(it.str("kind"), it.str("raw"), it.str("norm")) }
        val actual = extractFacts(case.input.str("text"), case.input.strings("kidNames"))
            .map { listOf(it.kind.id, it.raw, it.norm) }
        assertEquals(expected, actual)
    }
}

@RunWith(Parameterized::class)
class GateFixtureTest {
    companion object {
        @JvmStatic
        @Parameters(name = "{0}")
        fun cases() = Fixtures.params("gate.json")
    }

    @Parameter
    lateinit var case: FixtureCase

    @Test
    fun gateSuggestion() {
        val e = case.expected.jsonObject
        val expected = e.getValue("ok").jsonPrimitive.boolean to
            e.getValue("missing").objects().map { it.str("kind") to it.str("norm") }
        val r = gateSuggestion(case.input.str("draft"), case.input.str("suggestion"), case.input.strings("kidNames"))
        assertEquals(expected, r.ok to r.missing.map { it.kind.id to it.norm })
    }
}

@RunWith(Parameterized::class)
class ThreatsFixtureTest {
    companion object {
        @JvmStatic
        @Parameters(name = "{0}")
        fun cases() = Fixtures.params("threats.json")
    }

    @Parameter
    lateinit var case: FixtureCase

    @Test
    fun detectThreat() {
        val e = case.expected.jsonObject
        val r = detectThreat(case.input.str("text"))
        assertEquals(e.getValue("threat").jsonPrimitive.boolean to e.strings("matches"), r.threat to r.matches)
    }
}

@RunWith(Parameterized::class)
class ToneRulesFixtureTest {
    companion object {
        @JvmStatic
        @Parameters(name = "{0}")
        fun cases() = Fixtures.params("tone-rules.json")
    }

    @Parameter
    lateinit var case: FixtureCase

    @Test
    fun ruleTone() {
        val e = case.expected.jsonObject
        val expected = e.str("level") to e.getValue("spans").objects().map {
            listOf(it.str("text"), it.str("kind"), it.getValue("start").jsonPrimitive.int, it.getValue("end").jsonPrimitive.int)
        }
        val r = ruleTone(case.input.str("text"))
        assertEquals(expected, r.level.id to r.spans.map { listOf(it.text, it.kind.id, it.start, it.end) })
    }
}

@RunWith(Parameterized::class)
class SpansFixtureTest {
    companion object {
        @JvmStatic
        @Parameters(name = "{0}")
        fun cases() = Fixtures.params("spans.json")
    }

    @Parameter
    lateinit var case: FixtureCase

    @Test
    fun locateSpans() {
        val spans = case.input.getValue("spans").objects().map {
            ToneSpan(it.str("text"), SpanKind.of(it.str("kind"))!!, it.str("why"))
        }
        val expected = case.expected.objects().map {
            listOf(it.str("text"), it.str("kind"), it.str("why"), it.getValue("start").jsonPrimitive.int, it.getValue("end").jsonPrimitive.int)
        }
        val actual = locateSpans(case.input.str("text"), spans).map { listOf(it.text, it.kind.id, it.why, it.start, it.end) }
        assertEquals(expected, actual)
    }
}

@RunWith(Parameterized::class)
class ScheduleFixtureTest {
    companion object {
        @JvmStatic
        @Parameters(name = "{0}")
        fun cases() = Fixtures.params("schedule.json")
    }

    @Parameter
    lateinit var case: FixtureCase

    private fun run(): Any {
        val i = case.input
        return when (i.str("fn")) {
            "ownerOn" -> mapOf("owner" to ownerOn(i.str("date"), i.custody(), i.overrides()).id)
            "monthGrid" -> {
                val grid = monthGrid(i.getValue("year").jsonPrimitive.int, i.getValue("month").jsonPrimitive.int, i.custody(), i.overrides())
                mapOf(
                    "owners" to grid.joinToString("") { it.owner.id },
                    "handoffs" to grid.filter { it.handoff }.map { it.date },
                )
            }
            else -> error("unknown fn")
        }
    }

    @Test
    fun schedule() {
        if (case.expectsThrow) {
            assertThrows(IllegalArgumentException::class.java) { run() }
            return
        }
        val e = case.expected.jsonObject
        val expected: Any = if ("owner" in e) mapOf("owner" to e.str("owner"))
        else mapOf("owners" to e.str("owners"), "handoffs" to e.strings("handoffs"))
        assertEquals(expected, run())
    }
}

@RunWith(Parameterized::class)
class SplitFixtureTest {
    companion object {
        @JvmStatic
        @Parameters(name = "{0}")
        fun cases() = Fixtures.params("split.json")
    }

    @Parameter
    lateinit var case: FixtureCase

    private fun splitOf(): SplitPct {
        val s = case.input.getValue("split").jsonObject
        return SplitPct(s.getValue("a").jsonPrimitive.int, s.getValue("b").jsonPrimitive.int)
    }

    private fun run(): Map<String, Any?> {
        val i = case.input
        return when (i.str("fn")) {
            "splitExpense" -> {
                val amount = i.getValue("amountCents").jsonPrimitive
                val paidBy = Seat.of(i.str("paidBy"))!!
                val r = if (amount.isWholeNumber()) splitExpense(amount.long, paidBy, splitOf())
                else splitExpense(amount.double, paidBy, splitOf())
                mapOf("owedBy" to r.owedBy.id, "owedCents" to r.owedCents)
            }
            "balance" -> {
                val expenses = i.getValue("expenses").objects().map {
                    BalanceItem(
                        paidBy = Seat.of(it.str("paidBy"))!!,
                        amountCents = it.getValue("amountCents").jsonPrimitive.long,
                        status = ExpenseStatus.of(it.str("status"))!!,
                    )
                }
                val r = balance(expenses, splitOf())
                mapOf("owedBy" to r.owedBy?.id, "cents" to r.cents)
            }
            else -> error("unknown fn")
        }
    }

    @Test
    fun split() {
        if (case.expectsThrow) {
            assertThrows(IllegalArgumentException::class.java) { run() }
            return
        }
        val e = case.expected.jsonObject
        val expected: Map<String, Any?> = if ("owedCents" in e) {
            mapOf("owedBy" to e.str("owedBy"), "owedCents" to e.getValue("owedCents").jsonPrimitive.long)
        } else {
            mapOf("owedBy" to e.strOrNull("owedBy"), "cents" to e.getValue("cents").jsonPrimitive.long)
        }
        assertEquals(expected, run())
    }
}

@RunWith(Parameterized::class)
class ChainFixtureTest {
    companion object {
        @JvmStatic
        @Parameters(name = "{0}")
        fun cases() = Fixtures.params("chain.json")
    }

    @Parameter
    lateinit var case: FixtureCase

    @Test
    fun canonicalAndHash() {
        val m = case.input.getValue("message").jsonObject
        val canonical = canonicalMessage(
            authorSeat = Seat.of(m.str("authorSeat"))!!,
            kind = m.str("kind"),
            text = m.str("text"),
            refId = m.strOrNull("refId"),
            createdAtMillis = m.getValue("createdAtMillis").jsonPrimitive.long,
        )
        val e = case.expected.jsonObject
        assertEquals(e.str("canonical"), canonical)
        assertEquals(e.str("hash"), chainHash(case.input.str("prevHash"), canonical))
    }
}

/** Fixture sizes the plan requires, so a truncated file can't pass silently. */
class FixtureCoverageTest {
    @Test
    fun minimumCaseCounts() {
        assertTrue(Fixtures.load("facts.json").size >= 25)
        assertTrue(Fixtures.load("gate.json").size >= 15)
        assertTrue(Fixtures.load("tone-rules.json").size >= 15)
        assertTrue(Fixtures.load("schedule.json").size >= 12)
        assertTrue(Fixtures.load("split.json").size >= 8)
        val threats = Fixtures.load("threats.json")
        assertTrue(threats.count { it.expected.jsonObject.getValue("threat").jsonPrimitive.boolean } >= 10)
        assertTrue(threats.count { !it.expected.jsonObject.getValue("threat").jsonPrimitive.boolean } >= 10)
    }

    @Test
    fun chainVectorsAreLinkedFromGenesis() {
        val chain = Fixtures.load("chain.json")
        assertEquals(3, chain.size)
        assertEquals(GENESIS_HASH, chain[0].input.str("prevHash"))
        assertEquals(chain[0].expected.jsonObject.str("hash"), chain[1].input.str("prevHash"))
        assertEquals(chain[1].expected.jsonObject.str("hash"), chain[2].input.str("prevHash"))
    }
}
