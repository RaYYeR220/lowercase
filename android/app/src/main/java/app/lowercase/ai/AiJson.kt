package app.lowercase.ai

import app.lowercase.shared.jsRegex
import app.lowercase.shared.jsTrim
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull

// Tolerant readers for model JSON: the TypeScript `typeof x === 'string'` checks, in Kotlin.

private val FENCED = jsRegex("```(?:json)?\\s*([\\s\\S]*?)\\s*```")

/** Removes a Markdown code fence around the whole answer, if there is one. */
fun stripFences(text: String): String {
    val t = jsTrim(text)
    val m = FENCED.matcher(t)
    return if (m.matches()) m.group(1) else t
}

fun parseJsonObject(text: String): JsonObject? =
    try {
        Json.parseToJsonElement(text) as? JsonObject
    } catch (_: SerializationException) {
        null
    } catch (_: IllegalArgumentException) {
        null
    }

/** The value when it is a JSON string, else null. */
fun JsonElement?.stringOrNull(): String? = (this as? JsonPrimitive)?.takeIf { it.isString }?.content

/** The value when it is a JSON number, else null. */
fun JsonElement?.numberOrNull(): Double? = (this as? JsonPrimitive)?.takeIf { !it.isString }?.doubleOrNull

/** True only for the JSON literal `true`. */
fun JsonElement?.isTrue(): Boolean = (this as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull == true

fun JsonElement?.isNullOrAbsent(): Boolean = this == null || this is JsonNull

/** The non-blank strings of a JSON array (other entries dropped), else empty. */
fun JsonElement?.nonBlankStrings(): List<String> =
    (this as? JsonArray)?.mapNotNull { it.stringOrNull()?.takeIf { s -> jsTrim(s).isNotEmpty() } } ?: emptyList()
