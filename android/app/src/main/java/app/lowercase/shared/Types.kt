package app.lowercase.shared

// Kotlin mirror of shared/src/types.ts. Every enum keeps the wire string (`id`) the web, the rules and
// Firestore use, so values round-trip unchanged.

enum class Seat(val id: String) {
    A("a"),
    B("b");

    val other: Seat get() = if (this == A) B else A

    companion object {
        fun of(id: String?): Seat? = entries.firstOrNull { it.id == id }
    }
}

enum class ToneLevel(val id: String) {
    CALM("calm"),
    TENSE("tense"),
    HOSTILE("hostile"),
    THREAT("threat");

    companion object {
        fun of(id: String?): ToneLevel? = entries.firstOrNull { it.id == id }
    }
}

enum class SpanKind(val id: String) {
    BLAME("blame"),
    ABSOLUTE("absolute"),
    SARCASM("sarcasm"),
    INSULT("insult"),
    OLD_GRIEVANCE("old_grievance"),
    THREAT("threat"),
    SHOUTING("shouting");

    companion object {
        fun of(id: String?): SpanKind? = entries.firstOrNull { it.id == id }
    }
}

data class ToneSpan(val text: String, val kind: SpanKind, val why: String)

data class ToneResult(val level: ToneLevel, val spans: List<ToneSpan>, val suggestion: String)

data class LocatedSpan(val text: String, val kind: SpanKind, val why: String, val start: Int, val end: Int)

enum class Hostility(val id: String) {
    NONE("none"),
    SOME("some"),
    HIGH("high");

    companion object {
        fun of(id: String?): Hostility? = entries.firstOrNull { it.id == id }
    }
}

data class FactsView(
    val asks: List<String>,
    val deadlines: List<String>,
    val amounts: List<String>,
    val hostility: Hostility,
    val threat: Boolean,
)

enum class ExpenseCategory(val id: String) {
    MEDICAL("medical"),
    SCHOOL("school"),
    ACTIVITIES("activities"),
    CLOTHING("clothing"),
    FOOD("food"),
    CHILDCARE("childcare"),
    OTHER("other");

    companion object {
        fun of(id: String?): ExpenseCategory? = entries.firstOrNull { it.id == id }
    }
}

data class ReceiptResult(
    val amount: Double?,
    val currency: String,
    val merchant: String?,
    val date: String?,
    val category: ExpenseCategory,
)

enum class FactKind(val id: String) {
    WEEKDAY("weekday"),
    DATE("date"),
    TIME("time"),
    MONEY("money"),
    NAME("name"),
    PLACE("place"),
}

data class Fact(val kind: FactKind, val raw: String, val norm: String)

enum class CustodyPattern(val id: String) {
    TWO_TWO_THREE("2-2-3"),
    ALT_WEEK("alt-week"),
    EOW("eow");

    companion object {
        fun of(id: String?): CustodyPattern? = entries.firstOrNull { it.id == id }
    }
}

data class Custody(val pattern: CustodyPattern, val anchor: String, val first: Seat, val handoffTime: String)

/** A day whose owner was changed by an accepted swap. */
data class Override(val date: String, val owner: Seat)

enum class ExpenseStatus(val id: String) {
    REQUESTED("requested"),
    PAID("paid");

    companion object {
        fun of(id: String?): ExpenseStatus? = entries.firstOrNull { it.id == id }
    }
}

/** Expense split in whole percents, `a + b == 100`. */
data class SplitPct(val a: Int, val b: Int) {
    operator fun get(seat: Seat): Int = if (seat == Seat.A) a else b
}
