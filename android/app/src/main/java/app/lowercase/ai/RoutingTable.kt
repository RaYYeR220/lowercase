package app.lowercase.ai

import app.lowercase.config.ConfigKey

/** One row of the published routing table (DESIGN 5.3), shown in "under the hood". */
data class RoutingRow(
    val feature: String,
    /** Remote Config keys that pick the mode at runtime; empty for deterministic features. */
    val modeKeys: List<ConfigKey>,
    val fixedMode: String?,
    val why: String,
    val withoutOnDevice: String,
)

val ROUTING_TABLE: List<RoutingRow> = listOf(
    RoutingRow(
        "Live tone check (per pause)",
        listOf(ConfigKey.MODE_TONE_LIVE),
        null,
        "Per-pause checks are only free on the device; unsent drafts never leave it.",
        "No live check. On Send, one check (prefer on-device, so the cloud) on text you are already sending.",
    ),
    RoutingRow(
        "Calmer wording at send",
        listOf(ConfigKey.MODE_TONE_SEND),
        null,
        "One check on text that is being sent anyway.",
        "Cloud, then the facts lock.",
    ),
    RoutingRow(
        "Second opinion at send",
        listOf(ConfigKey.MODE_TONE_CONFIRM),
        null,
        "Gemini Nano flagged a message you are sending as typed; the larger model confirms or clears it.",
        "Nano's reading stands.",
    ),
    RoutingRow("Facts lock", emptyList(), "code, no AI", "AI suggests, code enforces: a rewrite that drops a fact is rejected.", "Same."),
    RoutingRow("Threat stop", emptyList(), "code + model category", "Threats are never rewritten.", "Same."),
    RoutingRow(
        "Incoming facts view",
        listOf(ConfigKey.MODE_FACTS),
        null,
        "Free and offline on the device; the original is one tap away.",
        "Cloud.",
    ),
    RoutingRow(
        "Receipt to expense",
        listOf(ConfigKey.MODE_RECEIPT),
        null,
        "Receipts (pharmacy, therapy, school) stay on the device.",
        "Cloud (resized, no location data).",
    ),
    RoutingRow(
        "Help me reply",
        listOf(ConfigKey.MODE_REPLY),
        null,
        "Multi-turn and long context need the cloud.",
        "Offline: one on-device answer.",
    ),
    RoutingRow(
        "Calendar assistant",
        listOf(ConfigKey.MODE_CALENDAR),
        null,
        "Function calling is cloud-only (tools never fall back on Android).",
        "Offline: the manual swap form.",
    ),
    RoutingRow("Demo co-parent (Dan)", listOf(ConfigKey.MODE_BOT), null, "Role-play stays off the judge's device.", "Dan is away."),
)
