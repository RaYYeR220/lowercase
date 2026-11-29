package app.lowercase

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import app.lowercase.ai.DeviceWatch
import app.lowercase.ai.CloudTuning
import app.lowercase.ai.Hybrid
import app.lowercase.ai.NoModelGateway
import app.lowercase.ai.Receipts
import app.lowercase.ai.Router
import app.lowercase.config.Config
import app.lowercase.config.ConfigKey
import app.lowercase.data.AuthRepo
import app.lowercase.data.FamilyRepo
import app.lowercase.data.FamilySession
import app.lowercase.firebase.FirebaseSettings
import app.lowercase.firebase.FirebaseSetup
import com.google.firebase.FirebaseApp
import com.google.firebase.ai.FirebaseAI
import com.google.firebase.ai.type.GenerativeBackend
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.functions.FirebaseFunctions
import com.google.firebase.messaging.FirebaseMessaging
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/** Hand-wired dependencies for the whole app. Firebase parts are null when this build is not configured. */
class AppGraph(context: Context) {
    private val appContext = context.applicationContext
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    val settings: FirebaseSettings = FirebaseSettings.fromBuildConfig()
    val config: Config = Config(loadDefaults(appContext))
    val firebaseApp: FirebaseApp? = FirebaseSetup.init(appContext, settings, REGION)

    /** Talking to the local Firebase emulators (a `-Plowercase.emulators=true` build). */
    val emulators: Boolean get() = settings.emulators
    val configured: Boolean get() = firebaseApp != null

    val receipts = Receipts()

    /** The hybrid gateway on the Gemini API in Vertex AI, with replay-protected (limited-use) App Check tokens. */
    val hybrid: Hybrid? = firebaseApp?.let { app ->
        Hybrid(
            FirebaseAI.getInstance(app, GenerativeBackend.agentPlatform(AI_LOCATION), true),
            statusModelName = { config.cfg(ConfigKey.MODEL_MAIN) },
            tuning = {
                CloudTuning(
                    checkThinking = config.cfg(ConfigKey.THINKING_CHECK),
                    assistThinking = config.cfg(ConfigKey.THINKING_ASSIST),
                    timeoutMs = config.cfg(ConfigKey.CLOUD_TIMEOUT_MS).toLongOrNull() ?: Hybrid.DEFAULT_TIMEOUT_MS,
                )
            },
        )
    }

    val router = Router(
        config = config,
        gateway = hybrid ?: NoModelGateway,
        receipts = receipts,
        online = ::isOnline,
        unavailable = { if (configured) null else "not configured" },
    )

    val auth: AuthRepo? = firebaseApp?.let { AuthRepo(FirebaseAuth.getInstance(it)) }
    val repo: FamilyRepo? = firebaseApp?.let { FamilyRepo(FirebaseFirestore.getInstance(it), FirebaseFunctions.getInstance(it, REGION)) }
    val session = FamilySession(appContext, repo, auth, scope)

    /** On-device model status, warm-up and network, for the header chip and the composer. */
    val device = DeviceWatch(router.gateway, hybrid, ::isOnline, scope)

    init {
        // Emulator builds have no Remote Config project: the bundled defaults answer.
        if (!settings.emulators) firebaseApp?.let { FirebaseSetup.bindRemoteConfig(it, config, BuildConfig.DEBUG) }
    }

    private fun isOnline(): Boolean {
        val cm = appContext.getSystemService(ConnectivityManager::class.java) ?: return true
        val caps = cm.getNetworkCapabilities(cm.activeNetwork) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }

    /** Saves the FCM token for the signed-in parent (called on sign-in and when FCM rotates it). */
    fun onPushToken(token: String) {
        val uid = auth?.uid ?: return
        val repo = repo ?: return
        scope.launch { runCatching { repo.saveFcmToken(uid, token) } }
    }

    /**
     * Registration tokens, not installation ids: the `notifyCoParent` function sends to `users/{uid}.fcmTokens`,
     * so the token API (deprecated in favour of FID-based `register()`) is the one that matches the server.
     */
    @Suppress("DEPRECATION")
    fun registerPushToken() {
        // The emulators have no FCM; a token request there only fails and retries.
        if (firebaseApp == null || settings.emulators) return
        FirebaseMessaging.getInstance().token.addOnSuccessListener(::onPushToken)
    }

    companion object {
        const val REGION = "us-central1"

        /** Gemini API in Vertex AI location; "global" serves the current Gemini models. */
        const val AI_LOCATION = "global"

        private fun loadDefaults(context: Context): Map<String, String> =
            runCatching { context.assets.open("defaults.json").bufferedReader().use { Config.parseDefaults(it.readText()) } }
                .getOrDefault(emptyMap())
    }
}
