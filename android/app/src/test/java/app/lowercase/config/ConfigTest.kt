package app.lowercase.config

import app.lowercase.ai.TestEnv
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ConfigTest {
    private val defaults = TestEnv.defaults

    @Test
    fun everyKeyInDefaultsJsonHasAConfigKeyAndBackAgain() {
        assertEquals(defaults.keys.sorted(), ConfigKey.entries.map { it.id }.sorted())
    }

    @Test
    fun bundledDefaultsAnswerUntilRemoteConfigDoes() {
        val config = Config(defaults)
        assertEquals("gemini-3.8-flash", config.cfg(ConfigKey.MODEL_MAIN))
        config.setReader { if (it == "model_main") "gemini-x" else null }
        assertEquals("gemini-x", config.cfg(ConfigKey.MODEL_MAIN))
    }

    @Test
    fun anEmptyRemoteValueFallsBackToTheDefault() {
        val config = Config(defaults)
        config.setReader { "" }
        assertEquals(defaults["prompt_tone"], config.cfg(ConfigKey.PROMPT_TONE))
    }

    @Test
    fun numbersAndBooleans() {
        val config = Config(defaults)
        assertEquals(700.0, config.cfgNum(ConfigKey.TONE_DEBOUNCE_MS), 0.0)
        assertTrue(config.cfgBool(ConfigKey.CLOUD_ENABLED))
        config.setReader { if (it == "cloud_enabled") " FALSE " else if (it == "tone_debounce_ms") "soon" else null }
        assertFalse(config.cfgBool(ConfigKey.CLOUD_ENABLED))
        assertEquals(700.0, config.cfgNum(ConfigKey.TONE_DEBOUNCE_MS), 0.0)
    }

    @Test
    fun listenersHearReaderChanges() {
        val config = Config(defaults)
        var heard = 0
        val off = config.onChange { heard++ }
        config.setReader { null }
        off()
        config.setReader { null }
        assertEquals(1, heard)
    }

    @Test
    fun fillReplacesKnownPlaceholdersOnly() {
        assertEquals("Today is 2026-11-30. You are helping Maya. {other}", fill("Today is {today}. You are helping {me}. {other}", mapOf("today" to "2026-11-30", "me" to "Maya")))
    }

    @Test
    fun calendarPromptUsesTheSamePlaceholdersAsTheWeb() {
        val prompt = Config(defaults).cfg(ConfigKey.PROMPT_CALENDAR)
        assertTrue(prompt.contains("{today}") && prompt.contains("{me}"))
    }
}
