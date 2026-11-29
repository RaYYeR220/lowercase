package app.lowercase.data

/** Seat and invite codes: 6 characters from the server's alphabet (no 0/O/1/I, see functions/src/common.ts). */
object SeatCode {
    const val ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    const val LENGTH = 6
    const val WEB_HOST = "lowercase-wonm2n.web.app"

    /** What the code field keeps while someone types: upper case, alphabet only, at most 6. */
    fun normalize(input: String): String = input.uppercase().filter { it in ALPHABET }.take(LENGTH)

    fun isValid(code: String): Boolean = code.length == LENGTH && code.all { it in ALPHABET }

    private val LINK = Regex("^(?:lowercase://seat/|https://${Regex.escape(WEB_HOST)}/seat/)([^/?#]+)/?(?:[?#].*)?$", RegexOption.IGNORE_CASE)

    /** The code in `lowercase://seat/ABC234` or `https://lowercase-wonm2n.web.app/seat/ABC234`, if valid. */
    fun fromLink(uri: String): String? {
        val raw = LINK.find(uri.trim())?.groupValues?.get(1) ?: return null
        return raw.uppercase().takeIf(::isValid)
    }
}
