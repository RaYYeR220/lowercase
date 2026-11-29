import java.util.Properties
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.ksp)
}

// Firebase and App Check settings come from the untracked local.properties (see local.properties.example).
// Missing values become empty strings, which the app reports as "not configured".
val localProps = Properties().apply {
    val file = rootProject.file("local.properties")
    if (file.exists()) file.inputStream().use { load(it) }
}

fun local(key: String): String = localProps.getProperty(key, "").trim()

fun javaString(value: String): String = "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"") + "\""

val sharedDir: File = rootProject.file("../shared")

// Emulator mode (`-Plowercase.emulators=true`, or `lowercase.emulators=true` in local.properties): Auth, Firestore
// and Functions talk to the Firebase emulators on the host machine, project `demo-lowercase`, with no App Check and no
// Remote Config fetch. 10.0.2.2 is the host's loopback as seen from the Android emulator.
val useEmulators: Boolean =
    (providers.gradleProperty("lowercase.emulators").orNull ?: local("lowercase.emulators")).trim().equals("true", ignoreCase = true)
val emulatorHost: String = providers.gradleProperty("lowercase.emulatorHost").orNull?.trim()?.takeIf { it.isNotEmpty() } ?: "10.0.2.2"

android {
    namespace = "app.lowercase"
    compileSdk = 37

    defaultConfig {
        applicationId = "app.lowercase"
        minSdk = 26
        targetSdk = 37
        versionCode = 1
        versionName = "0.1.0"

        buildConfigField("String", "FIREBASE_API_KEY", javaString(local("firebase.apiKey")))
        buildConfigField("String", "FIREBASE_APP_ID", javaString(local("firebase.appId")))
        buildConfigField("String", "FIREBASE_PROJECT_ID", javaString(local("firebase.projectId")))
        buildConfigField("String", "FIREBASE_GCM_SENDER_ID", javaString(local("firebase.gcmSenderId")))
        buildConfigField("String", "FIREBASE_STORAGE_BUCKET", javaString(local("firebase.storageBucket")))
        buildConfigField("String", "GOOGLE_WEB_CLIENT_ID", javaString(local("google.webClientId")))
        buildConfigField("boolean", "APPCHECK_DEBUG_TOKEN_SET", local("appcheck.debugToken").isNotEmpty().toString())
        buildConfigField("boolean", "USE_EMULATORS", useEmulators.toString())
        buildConfigField("String", "EMULATOR_HOST", javaString(emulatorHost))
        // The emulators speak plain HTTP; only emulator builds may use cleartext.
        manifestPlaceholders["usesCleartextTraffic"] = useEmulators.toString()

        // The App Check debug provider reads this resource (debuggable builds only) instead of
        // generating a random secret, so every install presents the same registered token.
        val debugToken = local("appcheck.debugToken")
        if (debugToken.isNotEmpty()) {
            resValue("string", "firebase_app_check_debug_token", debugToken)
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }

    buildFeatures {
        compose = true
        buildConfig = true
        resValues = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    testOptions {
        unitTests.isReturnDefaultValues = true
    }

    packaging {
        resources {
            excludes += setOf(
                "/META-INF/{AL2.0,LGPL2.1}",
                "/META-INF/INDEX.LIST",
                "/META-INF/DEPENDENCIES",
                "/META-INF/io.netty.versions.properties",
            )
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_17)
        optIn.add("com.google.firebase.ai.type.PublicPreviewAPI")
    }
}

// Remote Config defaults live once, in shared/config/defaults.json; every build copies them into the
// generated assets so the app and the web read the same values and prompts.
abstract class CopySharedDefaults : DefaultTask() {
    @get:InputFile
    @get:PathSensitive(PathSensitivity.NONE)
    abstract val source: RegularFileProperty

    @get:OutputDirectory
    abstract val outputDir: DirectoryProperty

    @TaskAction
    fun copy() {
        val out = outputDir.get().asFile
        out.deleteRecursively()
        out.mkdirs()
        source.get().asFile.copyTo(File(out, "defaults.json"), overwrite = true)
    }
}

val copySharedDefaults = tasks.register<CopySharedDefaults>("copySharedDefaults") {
    source.set(File(sharedDir, "config/defaults.json"))
}

androidComponents {
    onVariants { variant ->
        variant.sources.assets?.addGeneratedSourceDirectory(copySharedDefaults, CopySharedDefaults::outputDir)
    }
}

// Unit tests read the cross-platform fixtures and config straight from shared/, never a copy.
tasks.withType<Test>().configureEach {
    systemProperty("lowercase.shared", sharedDir.absolutePath)
    inputs.dir(File(sharedDir, "fixtures")).withPropertyName("sharedFixtures").withPathSensitivity(PathSensitivity.RELATIVE)
    inputs.file(File(sharedDir, "config/defaults.json")).withPropertyName("sharedDefaults").withPathSensitivity(PathSensitivity.NONE)
    testLogging {
        events("failed")
        exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL
    }
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.navigation.compose)
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.ui.tooling.preview)
    implementation(libs.compose.material3)
    debugImplementation(libs.compose.ui.tooling)

    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.kotlinx.coroutines.play.services)
    implementation(libs.kotlinx.serialization.json)

    implementation(platform(libs.firebase.bom))
    implementation(libs.firebase.ai)
    implementation(libs.firebase.ai.ondevice)
    ksp(libs.firebase.ai.ksp.processor)
    implementation(libs.firebase.appcheck)
    implementation(libs.firebase.appcheck.debug)
    implementation(libs.firebase.auth)
    implementation(libs.firebase.firestore)
    implementation(libs.firebase.config)
    implementation(libs.firebase.functions)
    implementation(libs.firebase.messaging)

    implementation(libs.androidx.credentials)
    implementation(libs.androidx.credentials.play.services)
    implementation(libs.googleid)

    testImplementation(libs.junit)
    testImplementation(libs.kotlinx.coroutines.test)
}
