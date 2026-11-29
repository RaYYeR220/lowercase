package app.lowercase.shared

import java.security.MessageDigest

// Port of shared/src/chain.ts: the record chain the server writes, recomputable on the device.

const val GENESIS_HASH: String = "0000000000000000000000000000000000000000000000000000000000000000"

private const val MAX_SAFE_INTEGER = 9_007_199_254_740_991L
private const val HEX = "0123456789abcdef"

/** `JSON.stringify` of a string: only `"`, `\` and U+0000..U+001F are escaped; lone surrogates become `\udxxx`. */
private fun jsonString(s: String): String {
    val out = StringBuilder(s.length + 2).append('"')
    var i = 0
    while (i < s.length) {
        val c = s[i]
        when {
            c == '"' -> out.append("\\\"")
            c == '\\' -> out.append("\\\\")
            c == '\b' -> out.append("\\b")
            c == '\u000C' -> out.append("\\f")
            c == '\n' -> out.append("\\n")
            c == '\r' -> out.append("\\r")
            c == '\t' -> out.append("\\t")
            c < ' ' -> out.append(unicodeEscape(c))
            c.isHighSurrogate() && i + 1 < s.length && s[i + 1].isLowSurrogate() -> {
                out.append(c).append(s[i + 1])
                i++
            }
            c.isSurrogate() -> out.append(unicodeEscape(c))
            else -> out.append(c)
        }
        i++
    }
    return out.append('"').toString()
}

private fun unicodeEscape(c: Char): String {
    val v = c.code
    return "\\u" + HEX[(v shr 12) and 0xF] + HEX[(v shr 8) and 0xF] + HEX[(v shr 4) and 0xF] + HEX[v and 0xF]
}

/** Stable JSON of the fields the record chain covers, in a fixed key order. */
fun canonicalMessage(authorSeat: Seat, kind: String, text: String, refId: String? = null, createdAtMillis: Long): String {
    require(createdAtMillis in -MAX_SAFE_INTEGER..MAX_SAFE_INTEGER) { "createdAtMillis must be a safe integer: $createdAtMillis" }
    return buildString {
        append("{\"authorSeat\":").append(jsonString(authorSeat.id))
        append(",\"kind\":").append(jsonString(kind))
        append(",\"text\":").append(jsonString(text))
        append(",\"refId\":").append(refId?.let(::jsonString) ?: "null")
        append(",\"createdAtMillis\":").append(createdAtMillis)
        append('}')
    }
}

/** Lowercase hex SHA-256 of `prevHash + "\n" + canonical` (UTF-8). */
fun chainHash(prevHash: String, canonical: String): String {
    val digest = MessageDigest.getInstance("SHA-256").digest("$prevHash\n$canonical".toByteArray(Charsets.UTF_8))
    return buildString(64) {
        for (b in digest) {
            val v = b.toInt() and 0xFF
            append(HEX[v shr 4]).append(HEX[v and 0xF])
        }
    }
}
