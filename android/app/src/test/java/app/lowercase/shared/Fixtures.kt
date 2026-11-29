package app.lowercase.shared

import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** One case of a shared/fixtures JSON file: `{ name, input, expected }`. */
data class FixtureCase(val name: String, val input: JsonObject, val expected: JsonElement) {
    override fun toString(): String = name

    val expectsThrow: Boolean
        get() = expected is JsonObject && expected["throws"]?.jsonPrimitive?.booleanOrNull == true
}

/**
 * Reads the cross-platform fixtures from the monorepo's `shared/` directory. The Gradle test task sets
 * `lowercase.shared` to its absolute path, so web and Android run the very same files.
 */
object Fixtures {
    val sharedDir: File by lazy {
        val path = System.getProperty("lowercase.shared")
            ?: error("system property lowercase.shared is not set (run the tests through Gradle)")
        File(path).also { require(it.isDirectory) { "shared dir not found: $it" } }
    }

    fun load(file: String): List<FixtureCase> {
        val root = Json.parseToJsonElement(File(sharedDir, "fixtures/$file").readText(Charsets.UTF_8)).jsonArray
        return root.map { item ->
            val o = item.jsonObject
            FixtureCase(o.str("name"), o.getValue("input").jsonObject, o.getValue("expected"))
        }
    }

    /** JUnit `Parameterized` wants one array per case. */
    fun params(file: String): List<Array<Any>> = load(file).map { arrayOf<Any>(it) }
}

fun JsonObject.str(key: String): String = getValue(key).jsonPrimitive.content

fun JsonObject.strOrNull(key: String): String? =
    this[key]?.takeIf { it !is JsonNull }?.jsonPrimitive?.content

fun JsonObject.strings(key: String): List<String> =
    (this[key] as? JsonArray)?.map { it.jsonPrimitive.content } ?: emptyList()

fun JsonElement.objects(): List<JsonObject> = jsonArray.map { it.jsonObject }

fun JsonObject.custody(): Custody {
    val c = getValue("custody").jsonObject
    return Custody(
        pattern = CustodyPattern.of(c.str("pattern")) ?: throw IllegalArgumentException("unknown custody pattern"),
        anchor = c.str("anchor"),
        first = Seat.of(c.str("first")) ?: throw IllegalArgumentException("unknown seat"),
        handoffTime = c.str("handoffTime"),
    )
}

fun JsonObject.overrides(): List<Override> =
    (this["overrides"] as? JsonArray)?.map {
        val o = it.jsonObject
        Override(o.str("date"), Seat.of(o.str("owner"))!!)
    } ?: emptyList()

fun JsonPrimitive.isWholeNumber(): Boolean = !isString && content.toLongOrNull() != null
