package app.lowercase.ui

import app.lowercase.ai.DeviceStatus
import app.lowercase.ai.ProposalType
import app.lowercase.ai.Source
import app.lowercase.ai.WarmState
import app.lowercase.data.Proposal
import app.lowercase.data.ProposalStatus
import java.math.BigDecimal
import java.math.RoundingMode
import java.time.LocalDate
import java.util.Locale

// Pure helpers behind the screens (chips, calendar grid, expense form), kept out of the composables so they are
// unit-tested.

// ---------- chips ----------

/** Visual tone of a status chip: which dot it shows. */
enum class ChipTone { ON_DEVICE, IN_CLOUD, RULES, PENDING }

fun toneOf(source: Source): ChipTone = when (source) {
    Source.ON_DEVICE -> ChipTone.ON_DEVICE
    Source.IN_CLOUD -> ChipTone.IN_CLOUD
    Source.RULES -> ChipTone.RULES
}

/** "180 ms" / "1.2 s"; empty for unknown or zero latency. */
fun latencyText(ms: Long?): String = when {
    ms == null || ms <= 0 -> ""
    ms < 1000 -> "$ms ms"
    else -> String.format(Locale.US, "%.1f s", ms / 1000.0)
}

/** "on this device · 180 ms" / "cloud · gemini-3.8-flash · 1.1 s" / "rules only": shown on every AI output. */
fun aiChipLabel(source: Source, latencyMs: Long?, model: String?): String {
    val base = when (source) {
        Source.ON_DEVICE -> "on this device"
        Source.IN_CLOUD -> "cloud"
        Source.RULES -> "rules only"
    }
    val withModel = if (source == Source.IN_CLOUD && !model.isNullOrEmpty() && model != "none") "$base · $model" else base
    val t = latencyText(latencyMs)
    return if (t.isEmpty()) withModel else "$withModel · $t"
}

data class ChipSpec(val text: String, val tone: ChipTone?)

/** The header status: what the tone check on this device can do right now. */
fun deviceChip(status: DeviceStatus?, warm: WarmState): ChipSpec = when (status) {
    null -> ChipSpec("checking device…", null)
    DeviceStatus.AVAILABLE ->
        if (warm == WarmState.WARMING) ChipSpec("warming up Gemini Nano", ChipTone.PENDING) else ChipSpec("Gemini Nano on this device", ChipTone.ON_DEVICE)
    DeviceStatus.DOWNLOADING -> ChipSpec("downloading Gemini Nano", ChipTone.PENDING)
    DeviceStatus.DOWNLOADABLE -> ChipSpec("Gemini Nano can be downloaded", ChipTone.PENDING)
    DeviceStatus.UNAVAILABLE, DeviceStatus.UNSUPPORTED -> ChipSpec("no on-device model: checks run in the cloud on send", ChipTone.IN_CLOUD)
}

/** The composer checks while typing only when the on-device model is there and warmed up (or warming). */
fun deviceReady(status: DeviceStatus?, warm: WarmState): Boolean = status == DeviceStatus.AVAILABLE && warm != WarmState.UNAVAILABLE

// ---------- calendar ----------

/** Empty cells before the 1st in a Monday-first week grid. */
fun leadingBlanks(firstOfMonth: String): Int = LocalDate.parse(firstOfMonth).dayOfWeek.value - 1

/** Days named by swaps that still wait for an answer (outlined on the grid). */
fun pendingSwapDays(proposals: List<Proposal>): Set<String> =
    proposals.filter { it.type == ProposalType.SWAP && it.status == ProposalStatus.PROPOSED }
        .flatMap { listOfNotNull(it.payload["give"], it.payload["take"]) }
        .toSet()

/** Accepted events by date. */
fun acceptedEvents(proposals: List<Proposal>): Map<String, List<Proposal>> =
    proposals.filter { it.type == ProposalType.EVENT && it.status == ProposalStatus.ACCEPTED && !it.payload["date"].isNullOrEmpty() }
        .groupBy { it.payload.getValue("date") }

// ---------- expenses ----------

/** Whole cents from a typed dollar amount ("43.2", "$1,204.50"), rounded to the cent; null unless 1¢ to $99,999.99. */
fun parseAmountCents(input: String): Long? {
    val cleaned = input.trim().removePrefix("$").replace(",", "").trim()
    if (cleaned.isEmpty()) return null
    val value = cleaned.toBigDecimalOrNull() ?: return null
    val cents = value.setScale(2, RoundingMode.HALF_UP).movePointRight(2)
    if (cents < BigDecimal.ONE || cents >= BigDecimal(10_000_000)) return null
    return cents.toLong()
}
