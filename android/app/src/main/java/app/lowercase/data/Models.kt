package app.lowercase.data

import app.lowercase.ai.ProposalType
import app.lowercase.ai.SeatNames
import app.lowercase.ai.Source
import app.lowercase.shared.Custody
import app.lowercase.shared.CustodyPattern
import app.lowercase.shared.ExpenseCategory
import app.lowercase.shared.ExpenseStatus
import app.lowercase.shared.Override
import app.lowercase.shared.Seat
import app.lowercase.shared.SplitPct
import com.google.firebase.Timestamp
import java.util.Date

// The binding data model (PLAN "Data model"), read from Firestore maps by hand: no reflection, and every field is
// checked, so a malformed document is skipped instead of crashing a listener.

/** `seats.b` is a uid, or this marker while the demo bot holds the seat. */
const val BOT_UID = "bot"

data class Seats(val a: String, val b: String)

data class Child(val name: String, val birthYear: Int)

data class ChainHead(val seq: Long, val hash: String)

data class Family(
    val id: String,
    val seats: Seats,
    val memberUids: List<String>,
    val names: SeatNames,
    val children: List<Child>,
    val split: SplitPct,
    val custody: Custody?,
    val demo: Boolean,
    val expiresAtMillis: Long?,
    val chainHead: ChainHead?,
) {
    /** The seat `uid` holds in this family, or null. */
    fun seatOf(uid: String): Seat? = when (uid) {
        seats.a -> Seat.A
        seats.b -> Seat.B
        else -> null
    }

    val kidNames: List<String> get() = children.map { it.name }

    /** Seat b is played by the demo bot (a human has not claimed it). */
    val botSeated: Boolean get() = demo && seats.b == BOT_UID
}

enum class CheckedBy(val id: String) {
    ON_DEVICE("ON_DEVICE"),
    IN_CLOUD("IN_CLOUD"),

    /** Gemini Nano flagged it and the cloud model's second opinion had the last word. */
    DEVICE_THEN_CLOUD("DEVICE_THEN_CLOUD"),
    RULES("RULES"),
    NONE("NONE");

    companion object {
        fun of(id: String?): CheckedBy? = entries.firstOrNull { it.id == id }

        fun from(source: Source?): CheckedBy = when (source) {
            Source.ON_DEVICE -> ON_DEVICE
            Source.IN_CLOUD -> IN_CLOUD
            Source.RULES -> RULES
            null -> NONE
        }
    }
}

enum class MessageKind(val id: String) {
    TEXT("text"),
    SWAP("swap"),
    EXPENSE("expense"),
    SYSTEM("system");

    companion object {
        fun of(id: String?): MessageKind? = entries.firstOrNull { it.id == id }
    }
}

enum class Assist(val id: String) {
    NONE("none"),
    ACCEPTED("accepted"),
    EDITED("edited");

    companion object {
        fun of(id: String?): Assist? = entries.firstOrNull { it.id == id }
    }
}

data class Integrity(val seq: Long, val hash: String, val prevHash: String)

data class Message(
    val id: String,
    val authorSeat: Seat,
    val authorUid: String,
    val kind: MessageKind,
    val text: String,
    val refId: String?,
    val createdAtMillis: Long?,
    val assist: Assist,
    val checkedBy: CheckedBy,
    val integrity: Integrity?,
)

enum class ProposalStatus(val id: String) {
    PROPOSED("proposed"),
    ACCEPTED("accepted"),
    DECLINED("declined");

    companion object {
        fun of(id: String?): ProposalStatus? = entries.firstOrNull { it.id == id }
    }
}

data class Proposal(
    val id: String,
    val type: ProposalType,
    val proposedBy: Seat,
    val payload: Map<String, String>,
    val status: ProposalStatus,
    val decidedBy: Seat?,
    val createdAtMillis: Long?,
    val decidedAtMillis: Long?,
)

enum class ExtractedBy(val id: String) {
    ON_DEVICE("ON_DEVICE"),
    IN_CLOUD("IN_CLOUD"),
    MANUAL("MANUAL");

    companion object {
        fun of(id: String?): ExtractedBy? = entries.firstOrNull { it.id == id }
    }
}

data class Expense(
    val id: String,
    val paidBy: Seat,
    val amountCents: Long,
    val currency: String,
    val merchant: String,
    val date: String,
    val category: ExpenseCategory,
    val status: ExpenseStatus,
    val extractedBy: ExtractedBy,
    val createdAtMillis: Long?,
)

// ---------- parsing ----------

private fun Map<String, Any?>.str(key: String): String? = this[key] as? String

private fun Map<String, Any?>.long(key: String): Long? = (this[key] as? Number)?.toLong()

@Suppress("UNCHECKED_CAST")
private fun Map<String, Any?>.map(key: String): Map<String, Any?>? = this[key] as? Map<String, Any?>

/** Firestore Timestamp (or Date) to epoch millis; null while a server timestamp is pending. */
fun millisOf(value: Any?): Long? = when (value) {
    is Timestamp -> value.seconds * 1000 + value.nanoseconds / 1_000_000
    is Date -> value.time
    is Number -> value.toLong()
    else -> null
}

object Parse {
    fun family(id: String, d: Map<String, Any?>): Family? {
        val seats = d.map("seats") ?: return null
        val names = d.map("names")
        val split = d.map("split")
        val custody = d.map("custody")?.let { c ->
            val pattern = CustodyPattern.of(c.str("pattern"))
            val first = Seat.of(c.str("first"))
            val anchor = c.str("anchor")
            if (pattern == null || first == null || anchor == null) null else Custody(pattern, anchor, first, c.str("handoffTime") ?: "18:00")
        }
        val children = (d["children"] as? List<*>).orEmpty().mapNotNull { item ->
            @Suppress("UNCHECKED_CAST")
            val c = item as? Map<String, Any?> ?: return@mapNotNull null
            val name = c.str("name") ?: return@mapNotNull null
            Child(name, c.long("birthYear")?.toInt() ?: 0)
        }
        val chainHead = d.map("chainHead")?.let { h -> h.long("seq")?.let { seq -> ChainHead(seq, h.str("hash").orEmpty()) } }
        return Family(
            id = id,
            seats = Seats(seats.str("a").orEmpty(), seats.str("b").orEmpty()),
            memberUids = (d["memberUids"] as? List<*>).orEmpty().filterIsInstance<String>(),
            names = SeatNames(names?.str("a") ?: "Parent A", names?.str("b") ?: "Parent B"),
            children = children,
            split = SplitPct(split?.long("a")?.toInt() ?: 50, split?.long("b")?.toInt() ?: 50),
            custody = custody,
            demo = d["demo"] == true,
            expiresAtMillis = millisOf(d["expiresAt"]),
            chainHead = chainHead,
        )
    }

    fun message(id: String, d: Map<String, Any?>): Message? {
        val seat = Seat.of(d.str("authorSeat")) ?: return null
        val kind = MessageKind.of(d.str("kind")) ?: return null
        val integrity = d.map("integrity")?.let { i ->
            val seq = i.long("seq")
            val hash = i.str("hash")
            val prev = i.str("prevHash")
            if (seq == null || hash == null || prev == null) null else Integrity(seq, hash, prev)
        }
        return Message(
            id = id,
            authorSeat = seat,
            authorUid = d.str("authorUid").orEmpty(),
            kind = kind,
            text = d.str("text").orEmpty(),
            refId = d.str("refId"),
            createdAtMillis = millisOf(d["createdAt"]),
            assist = Assist.of(d.str("assist")) ?: Assist.NONE,
            checkedBy = CheckedBy.of(d.str("checkedBy")) ?: CheckedBy.NONE,
            integrity = integrity,
        )
    }

    fun proposal(id: String, d: Map<String, Any?>): Proposal? {
        val type = ProposalType.entries.firstOrNull { it.id == d.str("type") } ?: return null
        val proposedBy = Seat.of(d.str("proposedBy")) ?: return null
        val payload = d.map("payload").orEmpty().mapNotNull { (k, v) -> (v as? String)?.let { k to it } }.toMap()
        return Proposal(
            id = id,
            type = type,
            proposedBy = proposedBy,
            payload = payload,
            status = ProposalStatus.of(d.str("status")) ?: return null,
            decidedBy = Seat.of(d.str("decidedBy")),
            createdAtMillis = millisOf(d["createdAt"]),
            decidedAtMillis = millisOf(d["decidedAt"]),
        )
    }

    fun expense(id: String, d: Map<String, Any?>): Expense? {
        val paidBy = Seat.of(d.str("paidBy")) ?: return null
        val amount = d.long("amountCents") ?: return null
        return Expense(
            id = id,
            paidBy = paidBy,
            amountCents = amount,
            currency = d.str("currency") ?: "USD",
            merchant = d.str("merchant").orEmpty(),
            date = d.str("date").orEmpty(),
            category = ExpenseCategory.of(d.str("category")) ?: ExpenseCategory.OTHER,
            status = ExpenseStatus.of(d.str("status")) ?: return null,
            extractedBy = ExtractedBy.of(d.str("extractedBy")) ?: ExtractedBy.MANUAL,
            createdAtMillis = millisOf(d["createdAt"]),
        )
    }
}

/**
 * Accepted swaps as schedule overrides, in proposal order (as web/src/app/useFamilyData.ts): the proposer gives
 * `give` to the other seat and takes `take`.
 */
fun overridesFrom(proposals: List<Proposal>): List<Override> =
    proposals
        .filter { it.type == ProposalType.SWAP && it.status == ProposalStatus.ACCEPTED && !it.payload["give"].isNullOrEmpty() && !it.payload["take"].isNullOrEmpty() }
        .flatMap { p -> listOf(Override(p.payload.getValue("give"), p.proposedBy.other), Override(p.payload.getValue("take"), p.proposedBy)) }
