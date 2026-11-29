package app.lowercase.config

import java.util.concurrent.CopyOnWriteArraySet
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** Every Remote Config parameter, by the name used in shared/config/defaults.json and the RC template. */
enum class ConfigKey(val id: String) {
    CLOUD_ENABLED("cloud_enabled"),
    MODEL_MAIN("model_main"),
    MODEL_LITE("model_lite"),
    MODEL_LIVE("model_live"),
    MODE_TONE_LIVE("mode_tone_live"),
    MODE_TONE_SEND("mode_tone_send"),
    MODE_TONE_CONFIRM("mode_tone_confirm"),
    SECOND_OPINION("second_opinion"),
    MODE_FACTS("mode_facts"),
    MODE_RECEIPT("mode_receipt"),
    MODE_REPLY("mode_reply"),
    MODE_CALENDAR("mode_calendar"),
    MODE_BOT("mode_bot"),
    TONE_DEBOUNCE_MS("tone_debounce_ms"),
    SEND_HOLD_MS("send_hold_ms"),
    THINKING_CHECK("thinking_check"),
    THINKING_ASSIST("thinking_assist"),
    CLOUD_TIMEOUT_MS("cloud_timeout_ms"),
    PRICE_IN_PER_MTOK("price_in_per_mtok"),
    PRICE_OUT_PER_MTOK("price_out_per_mtok"),
    THREAT_LEXICON("threat_lexicon"),
    FEATURE_COOLDOWN_CALL("feature_cooldown_call"),
    PROMPT_TONE("prompt_tone"),
    PROMPT_TONE_QUICK("prompt_tone_quick"),
    PROMPT_FACTS("prompt_facts"),
    PROMPT_RECEIPT("prompt_receipt"),
    PROMPT_REPLY("prompt_reply"),
    PROMPT_CALENDAR("prompt_calendar"),
    PROMPT_BOT("prompt_bot"),
    PROMPT_COOLDOWN("prompt_cooldown"),
}

/**
 * Mirror of web/src/config/rc.ts: Remote Config (or a test) plugs a reader in; the bundled defaults answer
 * until it does, and whenever it returns nothing or an empty string.
 */
class Config(val defaults: Map<String, String>) {
    @Volatile
    private var reader: (String) -> String? = { null }
    private val listeners = CopyOnWriteArraySet<() -> Unit>()

    fun setReader(next: (String) -> String?) {
        reader = next
        listeners.forEach { it() }
    }

    fun onChange(cb: () -> Unit): () -> Unit {
        listeners += cb
        return { listeners -= cb }
    }

    fun cfg(key: ConfigKey): String {
        val v = reader(key.id)
        return if (v.isNullOrEmpty()) defaults[key.id].orEmpty() else v
    }

    fun cfgNum(key: ConfigKey): Double =
        cfg(key).trim().toDoubleOrNull()?.takeIf { it.isFinite() } ?: defaults[key.id]?.trim()?.toDoubleOrNull() ?: Double.NaN

    fun cfgBool(key: ConfigKey): Boolean = cfg(key).trim().lowercase() == "true"

    companion object {
        /** Parses shared/config/defaults.json (a flat object of strings). */
        fun parseDefaults(json: String): Map<String, String> {
            val root = Json.parseToJsonElement(json) as JsonObject
            return root.mapValues { (_, v) -> (v as JsonPrimitive).content }
        }
    }
}

private val PLACEHOLDER = Regex("\\{(\\w+)\\}")

/** Fills `{name}` placeholders in a prompt; unknown names stay as written. */
fun fill(template: String, vars: Map<String, String>): String =
    PLACEHOLDER.replace(template) { m -> vars[m.groupValues[1]] ?: m.value }
