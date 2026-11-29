package app.lowercase.data

import app.lowercase.ai.ProposalDraft
import app.lowercase.shared.ExpenseCategory
import app.lowercase.shared.Seat

/**
 * Client write payloads, shaped to pass firebase/firestore.rules exactly: only the allowed keys, absent optional
 * keys omitted (never null), `integrity` never sent, and `now` is the server-timestamp sentinel
 * (`FieldValue.serverTimestamp()`), which the rules compare to `request.time`.
 */
object Payloads {
    private val DATE = Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}")
    private val TIME = Regex("[0-9]{2}:[0-9]{2}")

    /** Payload keys a proposal may carry, with their text limits (rules: `validPayload`). */
    private val PAYLOAD_LIMITS = mapOf("title" to 200, "child" to 100, "note" to 1000)
    private val PAYLOAD_DATES = setOf("give", "take", "date")
    private val PAYLOAD_KEYS = PAYLOAD_DATES + PAYLOAD_LIMITS.keys + "time"

    fun message(
        text: String,
        assist: Assist,
        checkedBy: CheckedBy,
        asSeat: Seat,
        myUid: String,
        now: Any,
        asBot: Boolean = false,
        kind: MessageKind = MessageKind.TEXT,
        refId: String? = null,
    ): Map<String, Any> {
        require(kind != MessageKind.SYSTEM) { "system messages are written by the server" }
        require(text.length <= 4000) { "message too long" }
        require(!asBot || asSeat == Seat.B) { "the bot only holds seat b" }
        val out = linkedMapOf<String, Any>(
            "authorSeat" to asSeat.id,
            "authorUid" to if (asBot) BOT_UID else myUid,
            "kind" to kind.id,
            "text" to text,
            "createdAt" to now,
            "assist" to assist.id,
            "checkedBy" to checkedBy.id,
        )
        if (!refId.isNullOrEmpty()) {
            require(refId.length <= 200) { "refId too long" }
            out["refId"] = refId
        }
        return out
    }

    fun proposal(draft: ProposalDraft, asSeat: Seat, now: Any): Map<String, Any> {
        val payload = linkedMapOf<String, String>()
        for ((key, value) in draft.payload) {
            require(key in PAYLOAD_KEYS) { "unknown proposal field: $key" }
            if (value.isEmpty()) continue
            when {
                key in PAYLOAD_DATES -> require(DATE.matches(value)) { "$key must be YYYY-MM-DD" }
                key == "time" -> require(TIME.matches(value)) { "time must be HH:MM" }
                else -> require(value.length <= PAYLOAD_LIMITS.getValue(key)) { "$key too long" }
            }
            payload[key] = value
        }
        return linkedMapOf(
            "type" to draft.type.id,
            "proposedBy" to asSeat.id,
            "payload" to payload,
            "status" to ProposalStatus.PROPOSED.id,
            "createdAt" to now,
        )
    }

    /** The only fields a decision may touch (rules: `validDecision`). */
    fun decision(accept: Boolean, asSeat: Seat, now: Any): Map<String, Any> = linkedMapOf(
        "status" to if (accept) ProposalStatus.ACCEPTED.id else ProposalStatus.DECLINED.id,
        "decidedBy" to asSeat.id,
        "decidedAt" to now,
    )

    fun expense(
        paidBy: Seat,
        amountCents: Long,
        merchant: String,
        date: String,
        category: ExpenseCategory,
        extractedBy: ExtractedBy,
        now: Any,
    ): Map<String, Any> {
        require(amountCents in 1 until 10_000_000) { "amount must be between 1 cent and \$99,999.99" }
        require(merchant.length <= 200) { "merchant too long" }
        require(DATE.matches(date)) { "date must be YYYY-MM-DD" }
        return linkedMapOf(
            "paidBy" to paidBy.id,
            "amountCents" to amountCents,
            "currency" to "USD",
            "merchant" to merchant,
            "date" to date,
            "category" to category.id,
            "status" to "requested",
            "extractedBy" to extractedBy.id,
            "createdAt" to now,
        )
    }

    /** Settling touches `status` only (rules: `validSettle`). */
    fun settle(): Map<String, Any> = mapOf("status" to "paid")
}
