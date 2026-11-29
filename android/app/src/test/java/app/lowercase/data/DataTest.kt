package app.lowercase.data

import app.lowercase.ai.ProposalDraft
import app.lowercase.ai.ProposalType
import app.lowercase.shared.ExpenseCategory
import app.lowercase.shared.Override
import app.lowercase.shared.Seat
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** Write payloads must match firebase/firestore.rules key for key (hasAll + hasOnly), with no nulls. */
class PayloadsTest {
    private val now = Any()

    private val messageRequired = setOf("authorSeat", "authorUid", "kind", "text", "createdAt", "assist", "checkedBy")

    @Test
    fun messageHasExactlyTheRuleKeysAndAServerTimestamp() {
        val m = Payloads.message("Fri 6pm works.", Assist.ACCEPTED, CheckedBy.IN_CLOUD, Seat.B, "uid-1", now)
        assertEquals(messageRequired, m.keys)
        assertTrue(m["createdAt"] === now)
        assertEquals("b", m["authorSeat"])
        assertEquals("uid-1", m["authorUid"])
        assertEquals("accepted", m["assist"])
        assertEquals("IN_CLOUD", m["checkedBy"])
        assertFalse("integrity" in m)
    }

    @Test
    fun refIdIsOmittedWhenAbsentAndKeptWhenPresent() {
        assertFalse("refId" in Payloads.message("x", Assist.NONE, CheckedBy.NONE, Seat.A, "u", now, refId = null))
        assertFalse("refId" in Payloads.message("x", Assist.NONE, CheckedBy.NONE, Seat.A, "u", now, refId = ""))
        val m = Payloads.message("x", Assist.NONE, CheckedBy.NONE, Seat.A, "u", now, kind = MessageKind.SWAP, refId = "p1")
        assertEquals(messageRequired + "refId", m.keys)
        assertEquals("swap", m["kind"])
    }

    @Test
    fun theBotWritesAsSeatBWithTheBotMarker() {
        val m = Payloads.message("Fine.", Assist.NONE, CheckedBy.NONE, Seat.B, "owner", now, asBot = true)
        assertEquals("bot", m["authorUid"])
        assertThrows(IllegalArgumentException::class.java) { Payloads.message("x", Assist.NONE, CheckedBy.NONE, Seat.A, "u", now, asBot = true) }
    }

    @Test
    fun clientsNeverWriteSystemMessagesOrOverlongText() {
        assertThrows(IllegalArgumentException::class.java) {
            Payloads.message("x", Assist.NONE, CheckedBy.NONE, Seat.A, "u", now, kind = MessageKind.SYSTEM)
        }
        assertThrows(IllegalArgumentException::class.java) { Payloads.message("x".repeat(4001), Assist.NONE, CheckedBy.NONE, Seat.A, "u", now) }
    }

    @Test
    fun proposalIsCreatedProposedWithOnlyAllowedPayloadKeys() {
        val p = Payloads.proposal(ProposalDraft(ProposalType.SWAP, mapOf("give" to "2026-12-12", "take" to "2026-12-19", "note" to "")), Seat.A, now)
        assertEquals(setOf("type", "proposedBy", "payload", "status", "createdAt"), p.keys)
        assertEquals("proposed", p["status"])
        assertEquals(mapOf("give" to "2026-12-12", "take" to "2026-12-19"), p["payload"])
        assertThrows(IllegalArgumentException::class.java) { Payloads.proposal(ProposalDraft(ProposalType.EVENT, mapOf("where" to "x")), Seat.A, now) }
        assertThrows(IllegalArgumentException::class.java) { Payloads.proposal(ProposalDraft(ProposalType.EVENT, mapOf("time" to "6pm")), Seat.A, now) }
    }

    @Test
    fun decisionTouchesOnlyStatusDecidedByAndDecidedAt() {
        val d = Payloads.decision(accept = false, asSeat = Seat.B, now = now)
        assertEquals(setOf("status", "decidedBy", "decidedAt"), d.keys)
        assertEquals("declined", d["status"])
        assertEquals(mapOf("status" to "paid"), Payloads.settle())
    }

    @Test
    fun expenseMatchesTheRules() {
        val x = Payloads.expense(Seat.B, 8600, "Soccer cleats", "2026-11-28", ExpenseCategory.ACTIVITIES, ExtractedBy.IN_CLOUD, now)
        assertEquals(
            setOf("paidBy", "amountCents", "currency", "merchant", "date", "category", "status", "extractedBy", "createdAt"),
            x.keys,
        )
        assertEquals(8600L, x["amountCents"])
        assertEquals("USD", x["currency"])
        assertEquals("requested", x["status"])
        assertThrows(IllegalArgumentException::class.java) {
            Payloads.expense(Seat.B, 0, "x", "2026-11-28", ExpenseCategory.OTHER, ExtractedBy.MANUAL, now)
        }
        assertThrows(IllegalArgumentException::class.java) {
            Payloads.expense(Seat.B, 100, "x", "11/28", ExpenseCategory.OTHER, ExtractedBy.MANUAL, now)
        }
    }
}

class ParseTest {
    @Test
    fun familyDocument() {
        val f = Parse.family(
            "f1",
            mapOf(
                "seats" to mapOf("a" to "uidA", "b" to "bot"),
                "memberUids" to listOf("uidA"),
                "names" to mapOf("a" to "Maya", "b" to "Dan"),
                "children" to listOf(mapOf("name" to "Ava", "birthYear" to 2017L), mapOf("name" to "Leo", "birthYear" to 2020L)),
                "split" to mapOf("a" to 60L, "b" to 40L),
                "custody" to mapOf("pattern" to "2-2-3", "anchor" to "2026-11-30", "first" to "a", "handoffTime" to "18:00"),
                "demo" to true,
            ),
        )!!
        assertEquals(Seat.A, f.seatOf("uidA"))
        assertNull(f.seatOf("stranger"))
        assertTrue(f.botSeated)
        assertEquals(listOf("Ava", "Leo"), f.kidNames)
        assertEquals(60, f.split.a)
        assertEquals("2026-11-30", f.custody!!.anchor)
    }

    @Test
    fun messageWithPendingServerTimestamp() {
        val m = Parse.message(
            "m1",
            mapOf("authorSeat" to "b", "authorUid" to "u", "kind" to "text", "text" to "hi", "createdAt" to null, "assist" to "none", "checkedBy" to "IN_CLOUD"),
        )!!
        assertNull(m.createdAtMillis)
        assertEquals(CheckedBy.IN_CLOUD, m.checkedBy)
        assertNull(Parse.message("bad", mapOf("authorSeat" to "c", "kind" to "text")))
    }

    @Test
    fun acceptedSwapsBecomeOverridesInProposalOrder() {
        fun swap(id: String, by: Seat, status: ProposalStatus, give: String, take: String) =
            Proposal(id, ProposalType.SWAP, by, mapOf("give" to give, "take" to take), status, null, null, null)
        val proposals = listOf(
            swap("p1", Seat.A, ProposalStatus.ACCEPTED, "2026-12-12", "2026-12-19"),
            swap("p2", Seat.B, ProposalStatus.DECLINED, "2026-12-20", "2026-12-21"),
            swap("p3", Seat.B, ProposalStatus.ACCEPTED, "2026-12-19", "2026-12-12"),
        )
        assertEquals(
            listOf(
                Override("2026-12-12", Seat.B),
                Override("2026-12-19", Seat.A),
                Override("2026-12-19", Seat.A),
                Override("2026-12-12", Seat.B),
            ),
            overridesFrom(proposals),
        )
    }
}

class SeatCodeTest {
    @Test
    fun typingKeepsOnlyTheServerAlphabet() {
        assertEquals("ABC234", SeatCode.normalize("abc-2 34"))
        assertEquals("ABCDEF", SeatCode.normalize("abcdefgh"))
        assertEquals("", SeatCode.normalize("0O1I"))
        assertTrue(SeatCode.isValid("ABC234"))
        assertFalse(SeatCode.isValid("ABC23"))
        assertFalse(SeatCode.isValid("ABC230"))
    }

    @Test
    fun linksFromTheAppSchemeAndTheWebDemo() {
        assertEquals("ABC234", SeatCode.fromLink("lowercase://seat/abc234"))
        assertEquals("ABC234", SeatCode.fromLink("https://lowercase-wonm2n.web.app/seat/ABC234"))
        assertEquals("ABC234", SeatCode.fromLink("https://lowercase-wonm2n.web.app/seat/ABC234/?utm=x"))
        assertNull(SeatCode.fromLink("https://evil.example/seat/ABC234"))
        assertNull(SeatCode.fromLink("lowercase://seat/ABC23O"))
    }
}
