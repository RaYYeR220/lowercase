package app.lowercase.ui

import app.lowercase.ai.DeviceStatus
import app.lowercase.ai.ProposalType
import app.lowercase.ai.Source
import app.lowercase.ai.WarmState
import app.lowercase.data.Proposal
import app.lowercase.data.ProposalStatus
import app.lowercase.shared.Seat
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ScreenLogicTest {
    @Test
    fun aiChipNamesSourceModelAndLatency() {
        assertEquals("on this device · 180 ms", aiChipLabel(Source.ON_DEVICE, 180, "gemini-nano"))
        assertEquals("cloud · gemini-3.8-flash · 1.2 s", aiChipLabel(Source.IN_CLOUD, 1234, "gemini-3.8-flash"))
        assertEquals("cloud", aiChipLabel(Source.IN_CLOUD, 0, "none"))
        assertEquals("rules only", aiChipLabel(Source.RULES, 0, "none"))
        assertEquals("", latencyText(null))
        assertEquals("999 ms", latencyText(999))
    }

    @Test
    fun headerChipFollowsTheOnDeviceModel() {
        assertEquals(ChipSpec("checking device…", null), deviceChip(null, WarmState.IDLE))
        assertEquals(ChipTone.ON_DEVICE, deviceChip(DeviceStatus.AVAILABLE, WarmState.READY).tone)
        assertEquals("warming up Gemini Nano", deviceChip(DeviceStatus.AVAILABLE, WarmState.WARMING).text)
        assertEquals("Gemini Nano can be downloaded", deviceChip(DeviceStatus.DOWNLOADABLE, WarmState.IDLE).text)
        assertEquals("no on-device model: checks run in the cloud on send", deviceChip(DeviceStatus.UNSUPPORTED, WarmState.IDLE).text)
        assertEquals(ChipTone.IN_CLOUD, deviceChip(DeviceStatus.UNAVAILABLE, WarmState.IDLE).tone)
    }

    @Test
    fun composerChecksLiveOnlyWithAWarmOrWarmingModel() {
        assertTrue(deviceReady(DeviceStatus.AVAILABLE, WarmState.WARMING))
        assertTrue(deviceReady(DeviceStatus.AVAILABLE, WarmState.READY))
        assertFalse(deviceReady(DeviceStatus.AVAILABLE, WarmState.UNAVAILABLE))
        assertFalse(deviceReady(DeviceStatus.DOWNLOADABLE, WarmState.IDLE))
        assertFalse(deviceReady(null, WarmState.IDLE))
    }

    @Test
    fun monthGridStartsOnMonday() {
        assertEquals(1, leadingBlanks("2026-12-01"))
        assertEquals(6, leadingBlanks("2026-11-01"))
        assertEquals(0, leadingBlanks("2027-02-01"))
    }

    private fun proposal(id: String, type: ProposalType, status: ProposalStatus, payload: Map<String, String>) =
        Proposal(id, type, Seat.A, payload, status, null, 0, null)

    @Test
    fun pendingSwapsAndAcceptedEventsForTheGrid() {
        val ps = listOf(
            proposal("1", ProposalType.SWAP, ProposalStatus.PROPOSED, mapOf("give" to "2026-12-11", "take" to "2026-12-18")),
            proposal("2", ProposalType.SWAP, ProposalStatus.ACCEPTED, mapOf("give" to "2026-12-04", "take" to "2026-12-05")),
            proposal("3", ProposalType.EVENT, ProposalStatus.ACCEPTED, mapOf("title" to "Concert", "date" to "2026-12-03")),
            proposal("4", ProposalType.EVENT, ProposalStatus.PROPOSED, mapOf("title" to "Dentist", "date" to "2026-12-08")),
        )
        assertEquals(setOf("2026-12-11", "2026-12-18"), pendingSwapDays(ps))
        assertEquals(setOf("2026-12-03"), acceptedEvents(ps).keys)
        assertEquals("Concert", acceptedEvents(ps).getValue("2026-12-03").single().payload["title"])
    }

    @Test
    fun amountsParseToWholeCents() {
        assertEquals(4320L, parseAmountCents("43.2"))
        assertEquals(120450L, parseAmountCents("$1,204.50"))
        assertEquals(1L, parseAmountCents("0.005"))
        assertEquals(9_999_999L, parseAmountCents("99999.99"))
        assertNull(parseAmountCents("100000"))
        assertNull(parseAmountCents("0"))
        assertNull(parseAmountCents("-5"))
        assertNull(parseAmountCents("abc"))
        assertNull(parseAmountCents(" "))
    }
}
