package app.lowercase.ai

import com.google.firebase.ai.annotations.Generable
import com.google.firebase.ai.annotations.Guide
import kotlinx.serialization.Serializable

// Structured output for the hybrid features. The firebase-ai KSP processor turns each @Generable class into a
// JsonSchema (`ToneOut.firebaseAISchema()`): the cloud model gets it as its response schema, and the on-device
// model decodes into the same class. The fields mirror shared/src/schemas.ts; validation stays in the features.

/**
 * Tone review of a message a separated parent is about to send.
 * @property level calm, tense, hostile or threat
 * @property spans phrases from the message that raise the heat
 * @property suggestion calmer rewrite keeping every date, time, amount, place and name; empty for calm and threats
 */
@Serializable
@Generable
data class ToneOut(
    @Guide(description = "calm, tense, hostile or threat", enumValues = ["calm", "tense", "hostile", "threat"])
    val level: String,
    val spans: List<SpanOut>,
    @Guide(description = "calmer rewrite keeping every date, time, amount, place and name; empty for threats")
    val suggestion: String,
) {
    companion object
}

/**
 * First stage of the live check: the level and hot phrases only, so highlights come back with a short answer.
 * @property level calm, tense, hostile or threat
 * @property spans phrases from the message that raise the heat; empty when calm
 */
@Serializable
@Generable
data class QuickToneOut(
    @Guide(description = "calm, tense, hostile or threat", enumValues = ["calm", "tense", "hostile", "threat"])
    val level: String,
    val spans: List<SpanOut>,
) {
    companion object
}

/**
 * One phrase that raises the heat.
 * @property text exact words from the message
 * @property kind what makes it hot
 * @property why one short reason
 */
@Serializable
@Generable
data class SpanOut(
    @Guide(description = "exact words from the message")
    val text: String,
    @Guide(enumValues = ["blame", "absolute", "sarcasm", "insult", "old_grievance", "threat", "shouting"])
    val kind: String,
    @Guide(description = "one short reason")
    val why: String,
) {
    companion object
}

/**
 * The practical content of a message a parent received.
 * @property asks each concrete request, keeping its day, time, amount and child
 * @property deadlines each date or time limit
 * @property amounts each money amount with what it is for
 * @property hostility none, some or high
 * @property threat true when the message threatens harm, taking the children or retaliation
 */
@Serializable
@Generable
data class FactsOut(
    val asks: List<String>,
    val deadlines: List<String>,
    val amounts: List<String>,
    @Guide(enumValues = ["none", "some", "high"])
    val hostility: String,
    val threat: Boolean,
) {
    companion object
}

/**
 * A child-related expense read from a receipt photo.
 * @property amount total paid in currency units, e.g. 43.2
 * @property currency ISO 4217 code, e.g. USD
 * @property merchant store or provider name
 * @property date YYYY-MM-DD
 * @property category expense category
 */
@Serializable
@Generable
data class ReceiptOut(
    @Guide(description = "total in currency units, e.g. 43.2")
    val amount: Double?,
    @Guide(description = "ISO 4217 code, e.g. USD")
    val currency: String,
    val merchant: String?,
    @Guide(description = "YYYY-MM-DD")
    val date: String?,
    @Guide(enumValues = ["medical", "school", "activities", "clothing", "food", "childcare", "other"])
    val category: String,
) {
    companion object
}
