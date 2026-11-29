package app.lowercase.ai

import app.lowercase.config.Config
import app.lowercase.config.ConfigKey
import app.lowercase.shared.DEFAULT_THREAT_LEXICON
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray

/** Threat phrases: the bundled list plus any extra entries pushed through Remote Config. */
fun threatLexicon(config: Config): List<String> {
    val extra = config.cfg(ConfigKey.THREAT_LEXICON)
    if (extra.isEmpty()) return DEFAULT_THREAT_LEXICON
    return try {
        val parsed = Json.parseToJsonElement(extra)
        if (parsed is JsonArray) DEFAULT_THREAT_LEXICON + parsed.mapNotNull { it.stringOrNull() } else DEFAULT_THREAT_LEXICON
    } catch (_: SerializationException) {
        // A malformed Remote Config value must never weaken the bundled list.
        DEFAULT_THREAT_LEXICON
    } catch (_: IllegalArgumentException) {
        DEFAULT_THREAT_LEXICON
    }
}
