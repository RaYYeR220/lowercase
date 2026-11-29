package app.lowercase.ai

import android.graphics.Bitmap
import app.lowercase.config.ConfigKey
import app.lowercase.shared.ExpenseCategory
import app.lowercase.shared.ReceiptResult
import app.lowercase.shared.jsRegex
import app.lowercase.shared.jsTrim
import kotlin.math.max
import kotlin.math.roundToInt
import kotlinx.serialization.json.JsonObject

// Port of web/src/ai/features/receipt.ts.

private val ISO_DATE = jsRegex("\\d{4}-\\d{2}-\\d{2}")
private val CURRENCY = jsRegex("[A-Z]{3}")

/** Model output to a [ReceiptResult]: unknown categories become `other`, amounts are rounded to cents. */
fun normaliseReceipt(raw: JsonObject?): ReceiptResult? {
    if (raw == null) return null
    val amount = raw["amount"].numberOrNull()?.takeIf { it.isFinite() && it > 0 }?.let { Math.round(it * 100) / 100.0 }
    val date = raw["date"].stringOrNull()?.takeIf { ISO_DATE.matcher(it).matches() }
    val category = ExpenseCategory.of(raw["category"].stringOrNull()) ?: ExpenseCategory.OTHER
    val currency = raw["currency"].stringOrNull()?.takeIf { CURRENCY.matcher(it).matches() } ?: "USD"
    val merchant = raw["merchant"].stringOrNull()?.let(::jsTrim)?.takeIf { it.isNotEmpty() }?.take(200)
    return ReceiptResult(amount, currency, merchant, date, category)
}

/**
 * Downscales to at most 1024 px on the long side. The model gets pixels only: a decoded [Bitmap] carries no EXIF
 * (location, device), and the photo is never uploaded to storage.
 */
fun prepareReceiptImage(bitmap: Bitmap): Bitmap {
    val longSide = max(bitmap.width, bitmap.height)
    if (longSide <= 1024) return bitmap
    val scale = 1024f / longSide
    return Bitmap.createScaledBitmap(bitmap, (bitmap.width * scale).roundToInt(), (bitmap.height * scale).roundToInt(), true)
}

/** Receipt photo to expense fields. Prefers the on-device model, so the photo stays on the device. */
suspend fun Router.readReceipt(image: Bitmap): AIResult<ReceiptResult> {
    val r = runJson(
        CallSpec(
            feature = FeatureId.RECEIPT,
            modeKey = ConfigKey.MODE_RECEIPT,
            modelKey = ConfigKey.MODEL_MAIN,
            system = config.cfg(ConfigKey.PROMPT_RECEIPT),
            output = StructuredOutput.RECEIPT,
            image = prepareReceiptImage(image),
            maxOutputTokens = 300,
            uploadDescription = "the receipt photo (resized, location data removed)",
        ),
        "Read this receipt.",
    )
    return r.withData(normaliseReceipt(r.data))
}
