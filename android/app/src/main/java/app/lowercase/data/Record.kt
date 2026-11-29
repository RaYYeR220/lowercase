package app.lowercase.data

import app.lowercase.shared.GENESIS_HASH
import app.lowercase.shared.canonicalMessage
import app.lowercase.shared.chainHash

// Port of web/src/app/record.ts (verifyChain only; the PDF export stays on the web).

data class ChainCheck(
    val ok: Boolean,
    /** Messages recomputed and matched before the first break (all stamped ones when [ok]). */
    val checked: Int,
    /** Sequence number of the first message whose stored hash does not match its content. */
    val brokenAt: Long?,
    /** Messages still waiting for their server-written integrity stamp. */
    val pending: Int,
    /** The last hash that matched (the record head when [ok]). */
    val head: String,
)

/**
 * Recomputes the record's hash chain from the messages themselves. Any edited, removed or reordered message breaks
 * every hash after it, so a matching head proves the thread is the one the server stamped.
 */
fun verifyChain(messages: List<Message>): ChainCheck {
    val stamped = messages.filter { it.integrity != null }.sortedBy { it.integrity!!.seq }
    val pending = messages.size - stamped.size
    var prev = GENESIS_HASH
    stamped.forEachIndexed { i, m ->
        val integrity = m.integrity!!
        val hash = m.createdAtMillis?.let { chainHash(prev, canonicalMessage(m.authorSeat, m.kind.id, m.text, m.refId, it)) }
        if (integrity.seq != (i + 1).toLong() || integrity.prevHash != prev || hash == null || integrity.hash != hash) {
            return ChainCheck(ok = false, checked = i, brokenAt = integrity.seq, pending = pending, head = prev)
        }
        prev = hash
    }
    return ChainCheck(ok = true, checked = stamped.size, brokenAt = null, pending = pending, head = prev)
}
