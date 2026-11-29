package app.lowercase.firebase

import android.content.Context
import app.lowercase.BuildConfig
import app.lowercase.config.Config
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.appcheck.FirebaseAppCheck
import com.google.firebase.appcheck.debug.DebugAppCheckProviderFactory
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.functions.FirebaseFunctions
import com.google.firebase.remoteconfig.ConfigUpdate
import com.google.firebase.remoteconfig.ConfigUpdateListener
import com.google.firebase.remoteconfig.FirebaseRemoteConfig
import com.google.firebase.remoteconfig.FirebaseRemoteConfigException
import com.google.firebase.remoteconfig.remoteConfigSettings

/** The Firebase app settings this build was made with (from local.properties via BuildConfig). */
data class FirebaseSettings(
    val apiKey: String,
    val appId: String,
    val projectId: String,
    val gcmSenderId: String,
    val storageBucket: String,
    /** Host of the local Firebase emulators, or null for the real project. */
    val emulatorHost: String? = null,
) {
    val emulators: Boolean get() = emulatorHost != null

    /** What is missing, in plain words; empty when the build can talk to Firebase. */
    fun missing(): List<String> = buildList {
        if (apiKey.isBlank()) add("firebase.apiKey")
        if (!APP_ID.matches(appId)) add("firebase.appId")
        if (projectId.isBlank()) add("firebase.projectId")
        if (gcmSenderId.isBlank()) add("firebase.gcmSenderId")
    }

    val configured: Boolean get() = missing().isEmpty()

    companion object {
        /** Android app ids look like `1:1234567890:android:0a1b2c3d4e5f`. */
        private val APP_ID = Regex("1:[0-9]+:android:[0-9a-f]+")

        /** The emulator project: placeholder ids only. The emulators accept any key; the SDK only checks its shape. */
        const val EMULATOR_PROJECT_ID = "demo-lowercase"
        private const val EMULATOR_API_KEY = "AIzaSyDemoKeyForLocalEmulatorsOnly00000"

        fun emulator(host: String) = FirebaseSettings(
            apiKey = EMULATOR_API_KEY,
            appId = "1:0:android:0",
            projectId = EMULATOR_PROJECT_ID,
            gcmSenderId = "0",
            storageBucket = "",
            emulatorHost = host,
        )

        fun fromBuildConfig() = if (BuildConfig.USE_EMULATORS) emulator(BuildConfig.EMULATOR_HOST) else FirebaseSettings(
            apiKey = BuildConfig.FIREBASE_API_KEY,
            appId = BuildConfig.FIREBASE_APP_ID,
            projectId = BuildConfig.FIREBASE_PROJECT_ID,
            gcmSenderId = BuildConfig.FIREBASE_GCM_SENDER_ID,
            storageBucket = BuildConfig.FIREBASE_STORAGE_BUCKET,
        )
    }
}

/**
 * Manual Firebase start-up: no google-services.json and no Gradle plugin, so the options come from BuildConfig.
 * Returns null (and touches nothing) when the build has no Firebase settings; the app then runs rules-only.
 */
object FirebaseSetup {
    /** Emulator ports, as in firebase.json. */
    const val AUTH_PORT = 9099
    const val FIRESTORE_PORT = 8181
    const val FUNCTIONS_PORT = 5001

    fun init(context: Context, settings: FirebaseSettings, functionsRegion: String): FirebaseApp? {
        if (!settings.configured) return null
        val existing = FirebaseApp.getApps(context).firstOrNull { it.name == FirebaseApp.DEFAULT_APP_NAME }
        val app = existing ?: FirebaseApp.initializeApp(
            context,
            FirebaseOptions.Builder()
                .setApiKey(settings.apiKey)
                .setApplicationId(settings.appId)
                .setProjectId(settings.projectId)
                .setGcmSenderId(settings.gcmSenderId)
                .apply { if (settings.storageBucket.isNotBlank()) setStorageBucket(settings.storageBucket) }
                .build(),
        )
        val host = settings.emulatorHost
        if (host != null) {
            // Must run before the first call on each service. The emulators issue no App Check tokens.
            FirebaseAuth.getInstance(app).useEmulator(host, AUTH_PORT)
            FirebaseFirestore.getInstance(app).useEmulator(host, FIRESTORE_PORT)
            FirebaseFunctions.getInstance(app, functionsRegion).useEmulator(host, FUNCTIONS_PORT)
        } else {
            installAppCheck(app)
        }
        return app
    }

    /**
     * App Check before any other Firebase call. There is no Play listing, so Play Integrity can't attest the judge
     * APK: the debug provider is used, and in debuggable builds it presents the fixed token from
     * `R.string.firebase_app_check_debug_token` (generated from local.properties `appcheck.debugToken`), which is
     * registered in the console. Without that token it logs a random one to register.
     */
    private fun installAppCheck(app: FirebaseApp) {
        FirebaseAppCheck.getInstance(app).installAppCheckProviderFactory(DebugAppCheckProviderFactory.getInstance())
    }

    /** Remote Config with the bundled defaults, a fetch on start and real-time updates. */
    fun bindRemoteConfig(app: FirebaseApp, config: Config, debug: Boolean) {
        val rc = FirebaseRemoteConfig.getInstance(app)
        rc.setConfigSettingsAsync(remoteConfigSettings { minimumFetchIntervalInSeconds = if (debug) 30 else 600 })
        rc.setDefaultsAsync(config.defaults)
        // Until the first fetch lands, only server values count; bundled defaults answer the rest.
        config.setReader { key ->
            val v = rc.getValue(key)
            if (v.source == FirebaseRemoteConfig.VALUE_SOURCE_STATIC) null else v.asString()
        }
        val readAll: (String) -> String? = { key -> rc.getValue(key).asString() }
        rc.fetchAndActivate().addOnCompleteListener { config.setReader(readAll) }
        rc.addOnConfigUpdateListener(
            object : ConfigUpdateListener {
                override fun onUpdate(configUpdate: ConfigUpdate) {
                    rc.activate().addOnCompleteListener { config.setReader(readAll) }
                }

                override fun onError(error: FirebaseRemoteConfigException) = Unit
            },
        )
    }
}
