package app.lowercase.shared

// Port of shared/src/split.ts. Integer cents only.

data class SplitResult(val owedBy: Seat, val owedCents: Long)

data class BalanceItem(val paidBy: Seat, val amountCents: Long, val status: ExpenseStatus)

data class Balance(val owedBy: Seat?, val cents: Long)

private const val MAX_SAFE_INTEGER = 9_007_199_254_740_991L

private fun assertSplit(split: SplitPct) {
    val valid = split.a in 0..100 && split.b in 0..100
    require(valid && split.a + split.b == 100) { "split must be whole percents summing to 100: ${split.a}/${split.b}" }
}

/** The non-payer owes their share, rounded to the nearest cent (half a cent rounds up). */
fun splitExpense(amountCents: Long, paidBy: Seat, split: SplitPct): SplitResult {
    require(amountCents in 0..MAX_SAFE_INTEGER) { "amount must be whole, non-negative cents: $amountCents" }
    assertSplit(split)
    val owedBy = paidBy.other
    return SplitResult(owedBy, (amountCents * split[owedBy] + 50) / 100)
}

/** Same as the Long overload for amounts read from JSON: a fractional amount is rejected, not rounded. */
fun splitExpense(amountCents: Double, paidBy: Seat, split: SplitPct): SplitResult {
    require(amountCents.isFinite() && amountCents == Math.floor(amountCents)) { "amount must be whole, non-negative cents: $amountCents" }
    return splitExpense(amountCents.toLong(), paidBy, split)
}

/** Nets the open (`requested`) reimbursements; each is rounded on its own, as its request card shows it. */
fun balance(expenses: List<BalanceItem>, split: SplitPct): Balance {
    assertSplit(split)
    var bOwesA = 0L
    for (expense in expenses) {
        if (expense.status != ExpenseStatus.REQUESTED) continue
        val (owedBy, owedCents) = splitExpense(expense.amountCents, expense.paidBy, split)
        bOwesA += if (owedBy == Seat.B) owedCents else -owedCents
    }
    if (bOwesA == 0L) return Balance(null, 0)
    return if (bOwesA > 0) Balance(Seat.B, bOwesA) else Balance(Seat.A, -bOwesA)
}
