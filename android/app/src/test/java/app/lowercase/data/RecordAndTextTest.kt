package app.lowercase.data

import app.lowercase.ai.ProposalDraft
import app.lowercase.ai.ProposalType
import app.lowercase.ai.SeatNames
import app.lowercase.shared.ExpenseCategory
import app.lowercase.shared.ExpenseStatus
import app.lowercase.shared.Fixtures
import app.lowercase.shared.GENESIS_HASH
import app.lowercase.shared.Seat
import app.lowercase.shared.SplitPct
import app.lowercase.shared.str
import app.lowercase.shared.strOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** verifyChain over the shared chain vectors (the same ones the server and the web hash). */
class VerifyChainTest {
    private fun chain(): List<Message> = Fixtures.load("chain.json").mapIndexed { i, case ->
        val m = case.input.getValue("message").jsonObject
        Message(
            id = "m$i",
            authorSeat = Seat.of(m.str("authorSeat"))!!,
            authorUid = "u",
            kind = MessageKind.of(m.str("kind"))!!,
            text = m.str("text"),
            refId = m.strOrNull("refId"),
            createdAtMillis = m.getValue("createdAtMillis").jsonPrimitive.long,
            assist = Assist.NONE,
            checkedBy = CheckedBy.NONE,
            integrity = Integrity(i + 1L, case.expected.jsonObject.str("hash"), case.input.str("prevHash")),
        )
    }

    @Test
    fun theStampedChainRecomputes() {
        val messages = chain()
        val r = verifyChain(messages)
        assertTrue(r.ok)
        assertEquals(messages.size, r.checked)
        assertNull(r.brokenAt)
        assertEquals(0, r.pending)
        assertEquals(messages.last().integrity!!.hash, r.head)
    }

    @Test
    fun orderOfArrivalDoesNotMatterAndUnstampedMessagesArePending() {
        val unstamped = chain().first().copy(id = "new", integrity = null)
        val r = verifyChain(chain().reversed() + unstamped)
        assertTrue(r.ok)
        assertEquals(1, r.pending)
    }

    @Test
    fun anEditedMessageBreaksTheChainAtItsNumber() {
        val messages = chain().toMutableList()
        messages[1] = messages[1].copy(text = messages[1].text + " (edited)")
        val r = verifyChain(messages)
        assertFalse(r.ok)
        assertEquals(2L, r.brokenAt)
        assertEquals(1, r.checked)
    }

    @Test
    fun aRemovedMessageBreaksTheChain() {
        val r = verifyChain(chain().filterIndexed { i, _ -> i != 0 })
        assertFalse(r.ok)
        assertEquals(2L, r.brokenAt)
        assertEquals(GENESIS_HASH, r.head)
    }

    @Test
    fun aStampWithoutATimeCannotBeVerified() {
        val messages = chain().toMutableList()
        messages[0] = messages[0].copy(createdAtMillis = null)
        assertEquals(1L, verifyChain(messages).brokenAt)
    }
}

/** The words the thread writes for swaps and expenses (as web/src/app/AppShell.tsx and Thread.tsx). */
class ThreadTextTest {
    private val names = SeatNames("Maya", "Dan")

    @Test
    fun dollarsFromCents() {
        assertEquals("$86.00", dollars(8600))
        assertEquals("$0.05", dollars(5))
        assertEquals("$1204.50", dollars(120450))
        assertEquals("-$3.10", dollars(-310))
    }

    @Test
    fun proposalAndExpenseMessages() {
        assertEquals(
            "Swap request: I give 2026-12-11, I take 2026-12-18.",
            proposalMessageText(ProposalDraft(ProposalType.SWAP, mapOf("give" to "2026-12-11", "take" to "2026-12-18"))),
        )
        assertEquals(
            "Swap request: I give 2026-12-11, I take 2026-12-18. Work trip",
            proposalMessageText(ProposalDraft(ProposalType.SWAP, mapOf("give" to "2026-12-11", "take" to "2026-12-18", "note" to "Work trip"))),
        )
        assertEquals(
            "Event: Concert on 2026-12-03 at 18:30.",
            proposalMessageText(ProposalDraft(ProposalType.EVENT, mapOf("title" to "Concert", "date" to "2026-12-03", "time" to "18:30"))),
        )
        assertEquals("Event: Dentist on 2026-12-08.", proposalMessageText(ProposalDraft(ProposalType.EVENT, mapOf("title" to "Dentist", "date" to "2026-12-08"))))
        assertEquals("Expense: Dentist copay, $40.00 on 2026-11-27.", expenseMessageText("Dentist copay", 4000, "2026-11-27"))
    }

    @Test
    fun proposalCardsReadAsSentences() {
        val swap = Proposal("p", ProposalType.SWAP, Seat.B, mapOf("give" to "2026-12-05", "take" to "2026-12-12"), ProposalStatus.PROPOSED, null, 0, null)
        assertEquals("Dan gives 2026-12-05 and takes 2026-12-12", proposalSummary(swap, names))
        val event = swap.copy(type = ProposalType.EVENT, payload = mapOf("title" to "Concert", "date" to "2026-12-03", "time" to "18:30", "child" to "Ava"))
        assertEquals("Concert on 2026-12-03 at 18:30 (Ava)", proposalSummary(event, names))
    }

    @Test
    fun theNonPayerShareRoundsLikeTheCard() {
        val e = Expense("x", Seat.B, 8600, "USD", "Cleats", "2026-11-20", ExpenseCategory.ACTIVITIES, ExpenseStatus.REQUESTED, ExtractedBy.MANUAL, 0)
        assertEquals(5160L, shareOf(e, SplitPct(60, 40)))
        assertEquals(1600L, shareOf(e.copy(paidBy = Seat.A, amountCents = 4000), SplitPct(60, 40)))
    }

    private fun text(t: String, kind: MessageKind = MessageKind.TEXT) =
        Message("m", Seat.A, "u", kind, t, null, 0, Assist.NONE, CheckedBy.NONE, null)

    @Test
    fun hardIncomingTextsAreShielded() {
        assertFalse(needsShield(text("Running 10 minutes late for the 6pm pickup. Sorry.")))
        assertTrue(needsShield(text("You ALWAYS do this. The kids sat in the car for 20 minutes.")))
        assertTrue(needsShield(text("Sign it or you'll regret this.")))
        assertFalse(needsShield(text("You ALWAYS do this.", MessageKind.SWAP)))
    }
}
