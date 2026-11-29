package app.lowercase.ai

import com.google.firebase.ai.type.ThinkingLevel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class CloudTuningTest {
    @Test
    fun `remote config thinking levels map to the SDK, whatever the case`() {
        assertEquals(ThinkingLevel.MINIMAL, thinkingLevelOf("MINIMAL"))
        assertEquals(ThinkingLevel.LOW, thinkingLevelOf(" low "))
        assertEquals(ThinkingLevel.MEDIUM, thinkingLevelOf("Medium"))
        assertEquals(ThinkingLevel.HIGH, thinkingLevelOf("high"))
    }

    @Test
    fun `an unknown level leaves the model default instead of failing the request`() {
        assertNull(thinkingLevelOf(""))
        assertNull(thinkingLevelOf("turbo"))
    }
}
