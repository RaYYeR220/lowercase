package app.lowercase.data

import app.lowercase.ai.ProposalDraft
import app.lowercase.ai.ProposalType
import app.lowercase.ai.SeatNames
import app.lowercase.shared.DEFAULT_THREAT_LEXICON
import app.lowercase.shared.SplitPct
import app.lowercase.shared.ToneLevel
import app.lowercase.shared.detectThreat
import app.lowercase.shared.ruleTone
import app.lowercase.shared.splitExpense
import kotlin.math.abs

// The words the thread writes and shows for swaps and expenses, as the web app writes them (AppShell.tsx, Thread.tsx).

/** "$86.00" from whole cents. */
fun dollars(cents: Long): String {
    val sign = if (cents < 0) "-" else ""
    val a = abs(cents)
    return sign + "$" + (a / 100) + "." + (a % 100).toString().padStart(2, '0')
}

private fun String?.orBlank(): String = this ?: ""

/** The thread message that announces a proposal (kind `swap`, refId = the proposal). */
fun proposalMessageText(d: ProposalDraft): String {
    val p = d.payload
    return when (d.type) {
        ProposalType.SWAP -> {
            val note = p["note"].orBlank().let { if (it.isEmpty()) "" else " $it" }
            "Swap request: I give ${p["give"].orBlank()}, I take ${p["take"].orBlank()}.$note"
        }
        ProposalType.EVENT -> {
            val time = p["time"].orBlank().let { if (it.isEmpty()) "" else " at $it" }
            "Event: ${p["title"].orBlank()} on ${p["date"].orBlank()}$time."
        }
    }
}

/** The thread message that announces an expense (kind `expense`, refId = the expense). */
fun expenseMessageText(merchant: String, amountCents: Long, date: String): String = "Expense: $merchant, ${dollars(amountCents)} on $date."

/** What a proposal card says: "Dan gives 2026-12-04 and takes 2026-12-11". */
fun proposalSummary(p: Proposal, names: SeatNames): String {
    val x = p.payload
    return when (p.type) {
        ProposalType.SWAP -> "${names[p.proposedBy]} gives ${x["give"].orBlank()} and takes ${x["take"].orBlank()}"
        ProposalType.EVENT -> {
            val time = x["time"].orBlank().let { if (it.isEmpty()) "" else " at $it" }
            val child = x["child"].orBlank().let { if (it.isEmpty()) "" else " ($it)" }
            "${x["title"].orBlank()} on ${x["date"].orBlank()}$time$child"
        }
    }
}

/** The non-payer's share of an expense, as its card shows it. */
fun shareOf(e: Expense, split: SplitPct): Long = splitExpense(e.amountCents, e.paidBy, split).owedCents

/**
 * An incoming text that reads tense, hostile or threatening is shown as a facts view first (the original is one
 * tap away); threats are shown in full.
 */
fun needsShield(m: Message, lexicon: List<String> = DEFAULT_THREAT_LEXICON): Boolean {
    if (m.kind != MessageKind.TEXT) return false
    val level = ruleTone(m.text).level
    return level == ToneLevel.HOSTILE || level == ToneLevel.TENSE || detectThreat(m.text, lexicon).threat
}
