package app.lowercase.ai

import app.lowercase.config.ConfigKey
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.junit.runners.Parameterized
import org.junit.runners.Parameterized.Parameters

/** The `resolveRoute` table from web/src/ai/router.test.ts, case for case. */
@RunWith(Parameterized::class)
class ResolveRouteTableTest(
    private val requested: RequestedMode,
    private val device: DeviceStatus,
    private val blocked: String?,
    private val expected: RequestedMode?,
) {
    companion object {
        @JvmStatic
        @Parameters(name = "{0} with device {1}, blocked {2} -> {3}")
        fun cases(): List<Array<Any?>> = listOf(
            arrayOf(RequestedMode.ONLY_ON_DEVICE, DeviceStatus.AVAILABLE, null, RequestedMode.ONLY_ON_DEVICE),
            arrayOf(RequestedMode.ONLY_ON_DEVICE, DeviceStatus.DOWNLOADABLE, null, null),
            arrayOf(RequestedMode.PREFER_ON_DEVICE, DeviceStatus.UNSUPPORTED, null, RequestedMode.PREFER_ON_DEVICE),
            arrayOf(RequestedMode.PREFER_ON_DEVICE, DeviceStatus.AVAILABLE, "offline", RequestedMode.ONLY_ON_DEVICE),
            arrayOf(RequestedMode.PREFER_ON_DEVICE, DeviceStatus.UNAVAILABLE, "offline", null),
            arrayOf(RequestedMode.PREFER_IN_CLOUD, DeviceStatus.AVAILABLE, "cloud features paused", RequestedMode.ONLY_ON_DEVICE),
            arrayOf(RequestedMode.ONLY_IN_CLOUD, DeviceStatus.AVAILABLE, "offline", null),
            arrayOf(RequestedMode.ONLY_IN_CLOUD, DeviceStatus.UNSUPPORTED, null, RequestedMode.ONLY_IN_CLOUD),
        )
    }

    @Test
    fun resolves() {
        assertEquals(expected, resolveRoute(RouteInput(requested, RouteOverride.AUTO, device, blocked)).mode)
    }
}

class RouterTest {
    private val gateway = FakeGateway()
    private lateinit var router: Router
    private var online = true

    private val spec = CallSpec(
        feature = FeatureId.FACTS,
        modeKey = ConfigKey.MODE_FACTS,
        modelKey = ConfigKey.MODEL_MAIN,
        system = "sys",
        output = StructuredOutput.FACTS,
        uploadDescription = "the message",
    )

    @Before
    fun setUp() {
        router = TestEnv.router(gateway) { online }
    }

    private fun config(vararg pairs: Pair<String, String>) {
        val m = mapOf(*pairs)
        router.config.setReader { m[it] }
    }

    @Test
    fun forceCloudOverridesAnOnDeviceOnlyFeature() {
        val r = resolveRoute(RouteInput(RequestedMode.ONLY_ON_DEVICE, RouteOverride.FORCE_CLOUD, DeviceStatus.AVAILABLE, null))
        assertEquals(RequestedMode.ONLY_IN_CLOUD, r.mode)
    }

    @Test
    fun forceDeviceWithoutNanoNeverFallsBackToTheCloud() {
        val r = resolveRoute(RouteInput(RequestedMode.ONLY_IN_CLOUD, RouteOverride.FORCE_DEVICE, DeviceStatus.UNSUPPORTED, null))
        assertNull(r.mode)
        assertTrue(r.note!!.contains("not available"))
    }

    @Test
    fun routerForcesCloudUnderForceCloud() = runTest {
        router.setOverride(RouteOverride.FORCE_CLOUD)
        gateway.queue(jsonReply("""{"ok":true}"""))
        val r = router.runJson(spec, "hi")
        assertEquals(RequestedMode.ONLY_IN_CLOUD, gateway.calls[0].mode)
        assertEquals(Source.IN_CLOUD, r.source)
        assertEquals("the message", r.leftDevice)
    }

    @Test
    fun returnsRulesWhenOfflineAndNanoUnavailable() = runTest {
        router.setOverride(RouteOverride.OFFLINE)
        gateway.status = DeviceStatus.UNAVAILABLE
        val r = router.runJson(spec, "hi")
        assertTrue(gateway.calls.isEmpty())
        assertNull(r.data)
        assertEquals(Source.RULES, r.source)
        assertEquals(Source.RULES, router.receipts.list()[0].source)
    }

    @Test
    fun realNetworkLossIsOfflineToo() = runTest {
        online = false
        gateway.status = DeviceStatus.UNAVAILABLE
        val r = router.runJson(spec, "hi")
        assertEquals(Source.RULES, r.source)
        assertTrue(r.note!!.startsWith("offline"))
    }

    @Test
    fun onlyOnDeviceIsNeverInvokedWhenNotAvailable() = runTest {
        config("mode_facts" to "only_on_device")
        for (s in listOf(DeviceStatus.DOWNLOADABLE, DeviceStatus.DOWNLOADING, DeviceStatus.UNAVAILABLE, DeviceStatus.UNSUPPORTED)) {
            gateway.status = s
            router.runJson(spec, "hi")
        }
        assertTrue(gateway.calls.isEmpty())
    }

    @Test
    fun anOnDeviceOnlyAnswerThatCameFromTheCloudIsDiscarded() = runTest {
        config("mode_facts" to "only_on_device")
        gateway.queue(jsonReply("""{"asks":[]}""", Source.IN_CLOUD))
        val r = router.runJson(spec, "hi")
        assertNull(r.data)
        assertTrue(r.note!!.contains("discarded"))
    }

    @Test
    fun preferOnDevicePassesTheHybridModeAndRecordsTheRealSource() = runTest {
        gateway.queue(jsonReply("""{"a":1}""", Source.ON_DEVICE))
        val r = router.runJson(spec, "hi")
        assertEquals(RequestedMode.PREFER_ON_DEVICE, gateway.calls[0].mode)
        assertEquals(Source.ON_DEVICE, r.source)
        assertEquals(ON_DEVICE_MODEL_LABEL, r.model)
        assertNull(r.leftDevice)
        assertEquals("1", r.data!!["a"].toString())
    }

    @Test
    fun theReceiptRecordsBilledTokens() = runTest {
        router.setOverride(RouteOverride.FORCE_CLOUD)
        gateway.queue(FakeGateway.Reply("""{"a":1}""", usage = TokenUsage(120, 55)))
        router.runJson(spec, "hi")
        assertEquals(TokenUsage(120, 55), router.receipts.list()[0].usage)
    }

    @Test
    fun malformedJsonGivesNoDataAndANote() = runTest {
        gateway.queue(jsonReply("not json at all"))
        val r = router.runJson(spec, "hi")
        assertNull(r.data)
        assertEquals("unreadable answer", r.note)
    }

    @Test
    fun fencedJsonIsAccepted() = runTest {
        gateway.queue(jsonReply("```json\n{\"a\":2}\n```"))
        assertEquals("2", router.runJson(spec, "hi").data!!["a"].toString())
    }

    @Test
    fun cloudKillSwitchKeepsOnDeviceFeaturesWorking() = runTest {
        config("cloud_enabled" to "false")
        gateway.queue(jsonReply("""{"a":3}"""))
        val r = router.runJson(spec, "hi")
        assertEquals(RequestedMode.ONLY_ON_DEVICE, gateway.calls[0].mode)
        assertEquals(Source.ON_DEVICE, r.source)
    }

    @Test
    fun aFailedCallIsRecordedWithItsError() = runTest {
        router.setOverride(RouteOverride.FORCE_CLOUD)
        gateway.queue(FakeGateway.Reply("", throws = IllegalStateException("[403] App Check token is invalid")))
        val r = router.runJson(spec, "hi")
        assertNull(r.data)
        assertEquals(Source.IN_CLOUD, r.source)
        assertEquals("App Check token is invalid", r.note)
        assertEquals(1, router.receipts.list().size)
    }

    @Test
    fun aMissingFirebaseSetupBlocksTheCloud() = runTest {
        val r = Router(router.config, gateway, Receipts(), { true }, unavailable = { "not configured" })
        gateway.status = DeviceStatus.UNSUPPORTED
        assertEquals("not configured", r.cloudBlocked())
        assertEquals(Source.RULES, r.runJson(spec, "hi").source)
    }

    @Test
    fun unknownRemoteConfigModeFallsBackToTheBundledDefault() {
        config("mode_facts" to "sometimes")
        assertEquals(RequestedMode.PREFER_ON_DEVICE, router.requestedMode(ConfigKey.MODE_FACTS))
    }
}
