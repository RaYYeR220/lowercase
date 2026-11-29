package app.lowercase.data

import app.lowercase.ai.ProposalDraft
import app.lowercase.shared.Custody
import app.lowercase.shared.ExpenseCategory
import app.lowercase.shared.Seat
import app.lowercase.shared.SplitPct
import com.google.firebase.firestore.DocumentSnapshot
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.Query
import com.google.firebase.firestore.SetOptions
import com.google.firebase.functions.FirebaseFunctions
import com.google.firebase.functions.HttpsCallableOptions
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.tasks.await

data class CreatedFamily(val fid: String, val inviteCode: String)

data class DemoFamily(val fid: String, val seatCode: String)

data class ClaimedSeat(val fid: String, val seat: Seat)

/** Firestore listeners and writes for one family, plus the server callables (all in us-central1). */
class FamilyRepo(private val db: FirebaseFirestore, private val functions: FirebaseFunctions) {
    private fun family(fid: String) = db.collection("families").document(fid)

    // ---------- live reads ----------

    fun watchFamily(fid: String): Flow<Family?> = callbackFlow {
        val reg = family(fid).addSnapshotListener { snap, error ->
            trySend(if (error != null || snap == null || !snap.exists()) null else snap.data?.let { Parse.family(snap.id, it) })
        }
        awaitClose { reg.remove() }
    }

    private fun <T> watchList(fid: String, sub: String, parse: (String, Map<String, Any?>) -> T?): Flow<List<T>> = callbackFlow {
        val reg = family(fid).collection(sub)
            .orderBy("createdAt", Query.Direction.ASCENDING)
            .addSnapshotListener { snap, error ->
                if (error != null || snap == null) return@addSnapshotListener
                trySend(
                    snap.documents.mapNotNull { doc ->
                        doc.getData(DocumentSnapshot.ServerTimestampBehavior.ESTIMATE)?.let { parse(doc.id, it) }
                    },
                )
            }
        awaitClose { reg.remove() }
    }

    fun watchMessages(fid: String): Flow<List<Message>> = watchList(fid, "messages", Parse::message)

    fun watchProposals(fid: String): Flow<List<Proposal>> = watchList(fid, "proposals", Parse::proposal)

    fun watchExpenses(fid: String): Flow<List<Expense>> = watchList(fid, "expenses", Parse::expense)

    // ---------- client writes (shape enforced by the security rules) ----------

    suspend fun sendMessage(
        fid: String,
        myUid: String,
        text: String,
        assist: Assist,
        checkedBy: CheckedBy,
        asSeat: Seat,
        asBot: Boolean = false,
        kind: MessageKind = MessageKind.TEXT,
        refId: String? = null,
    ): String {
        val data = Payloads.message(text, assist, checkedBy, asSeat, myUid, FieldValue.serverTimestamp(), asBot, kind, refId)
        return family(fid).collection("messages").add(data).await().id
    }

    suspend fun proposeChange(fid: String, draft: ProposalDraft, asSeat: Seat): String =
        family(fid).collection("proposals").add(Payloads.proposal(draft, asSeat, FieldValue.serverTimestamp())).await().id

    suspend fun decideProposal(fid: String, pid: String, accept: Boolean, asSeat: Seat) {
        family(fid).collection("proposals").document(pid).update(Payloads.decision(accept, asSeat, FieldValue.serverTimestamp())).await()
    }

    suspend fun addExpense(
        fid: String,
        paidBy: Seat,
        amountCents: Long,
        merchant: String,
        date: String,
        category: ExpenseCategory,
        extractedBy: ExtractedBy,
    ): String {
        val data = Payloads.expense(paidBy, amountCents, merchant, date, category, extractedBy, FieldValue.serverTimestamp())
        return family(fid).collection("expenses").add(data).await().id
    }

    suspend fun markPaid(fid: String, xid: String) {
        family(fid).collection("expenses").document(xid).update(Payloads.settle()).await()
    }

    /** Push token for the co-parent notifications; the rules let the owner write `fcmTokens` only. */
    suspend fun saveFcmToken(uid: String, token: String) {
        db.collection("users").document(uid).set(mapOf("fcmTokens" to FieldValue.arrayUnion(token)), SetOptions.merge()).await()
    }

    // ---------- callables (server-side writes) ----------

    private suspend fun call(name: String, data: Map<String, Any>): Map<*, *> {
        val options = HttpsCallableOptions.Builder().setLimitedUseAppCheckTokens(true).build()
        val result = functions.getHttpsCallable(name, options).call(data).await()
        return result.getData() as? Map<*, *> ?: emptyMap<String, Any>()
    }

    private fun Map<*, *>.string(key: String): String = this[key] as? String ?: throw IllegalStateException("missing $key in reply")

    suspend fun createFamily(nameA: String, children: List<Child>, split: SplitPct, custody: Custody): CreatedFamily {
        val r = call(
            "createFamily",
            mapOf(
                "names" to mapOf("a" to nameA),
                "children" to children.map { mapOf("name" to it.name, "birthYear" to it.birthYear) },
                "split" to mapOf("a" to split.a, "b" to split.b),
                "custody" to mapOf(
                    "pattern" to custody.pattern.id,
                    "anchor" to custody.anchor,
                    "first" to custody.first.id,
                    "handoffTime" to custody.handoffTime,
                ),
            ),
        )
        return CreatedFamily(r.string("fid"), r.string("inviteCode"))
    }

    suspend fun joinFamily(code: String, name: String): String = call("joinFamily", mapOf("code" to code, "name" to name)).string("fid")

    suspend fun createDemoFamily(): DemoFamily {
        val r = call("createDemoFamily", emptyMap())
        return DemoFamily(r.string("fid"), r.string("seatCode"))
    }

    suspend fun claimSeat(code: String): ClaimedSeat {
        val r = call("claimSeat", mapOf("code" to code))
        return ClaimedSeat(r.string("fid"), Seat.of(r["seat"] as? String) ?: Seat.B)
    }

    suspend fun releaseSeat(fid: String): Boolean = call("releaseSeat", mapOf("fid" to fid))["ok"] == true

    suspend fun deleteFamily(fid: String): Boolean = call("deleteFamily", mapOf("fid" to fid))["ok"] == true
}
