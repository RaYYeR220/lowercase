package app.lowercase.data

import android.content.Context
import app.lowercase.ai.ProposalDraft
import app.lowercase.shared.ExpenseCategory
import app.lowercase.shared.Seat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** What the screens show about the family this device is seated in. */
data class FamilyState(
    val fid: String? = null,
    val uid: String? = null,
    val family: Family? = null,
    /** The family document answered at least once; a null [family] after that means it is gone or no longer ours. */
    val loaded: Boolean = false,
    val messages: List<Message> = emptyList(),
    val proposals: List<Proposal> = emptyList(),
    val expenses: List<Expense> = emptyList(),
) {
    val mySeat: Seat? get() = uid?.let { family?.seatOf(it) }
}

/**
 * The family this device is seated in (remembered across launches), its live Firestore data, and the writes the
 * screens make as this seat. One instance per process, shared by every ViewModel.
 */
class FamilySession(
    context: Context,
    private val repo: FamilyRepo?,
    private val auth: AuthRepo?,
    private val scope: CoroutineScope,
) {
    private val prefs = context.getSharedPreferences("session", Context.MODE_PRIVATE)
    private val state = MutableStateFlow(FamilyState())
    private var watchers: List<Job> = emptyList()

    val flow: StateFlow<FamilyState> = state.asStateFlow()

    init {
        val saved = prefs.getString(KEY_FID, null)
        val uid = auth?.uid
        if (saved != null && uid != null) open(saved, uid)
    }

    val hasFamily: Boolean get() = state.value.fid != null

    /** Claims the demo co-parent seat with a 6-character code (anonymous sign-in first). */
    suspend fun claimSeat(code: String): ClaimedSeat {
        val repo = checkNotNull(repo) { "not configured" }
        val uid = checkNotNull(auth).ensureSignedIn()
        val claimed = repo.claimSeat(code)
        open(claimed.fid, uid)
        return claimed
    }

    /**
     * Hands the seat back to the bot, then forgets the family on this device. Throws when the server did not release
     * it, and the device keeps the seat (as the web does).
     */
    suspend fun releaseSeat() {
        val fid = state.value.fid ?: return
        repo?.releaseSeat(fid)
        close()
    }

    fun open(fid: String, uid: String) {
        val repo = repo ?: return
        close()
        prefs.edit().putString(KEY_FID, fid).apply()
        state.value = FamilyState(fid = fid, uid = uid)
        watchers = listOf(
            scope.launch { repo.watchFamily(fid).collect { f -> state.update { it.copy(family = f, loaded = true) } } },
            scope.launch { repo.watchMessages(fid).collect { m -> state.update { it.copy(messages = m) } } },
            scope.launch { repo.watchProposals(fid).collect { p -> state.update { it.copy(proposals = p) } } },
            scope.launch { repo.watchExpenses(fid).collect { e -> state.update { it.copy(expenses = e) } } },
        )
    }

    fun close() {
        watchers.forEach { it.cancel() }
        watchers = emptyList()
        prefs.edit().remove(KEY_FID).apply()
        state.value = FamilyState()
    }

    // ---------- writes as this seat ----------

    private class Seated(val repo: FamilyRepo, val fid: String, val uid: String, val seat: Seat)

    private fun seated(): Seated {
        val s = state.value
        val repo = repo ?: throw IllegalStateException("This build is not connected to Firebase.")
        val fid = s.fid
        val uid = s.uid
        val seat = s.mySeat
        if (fid == null || uid == null || seat == null) throw IllegalStateException("Not seated in a family on this device.")
        return Seated(repo, fid, uid, seat)
    }

    suspend fun send(text: String, assist: Assist, checkedBy: CheckedBy) {
        val x = seated()
        x.repo.sendMessage(x.fid, x.uid, text, assist, checkedBy, x.seat)
    }

    /** A swap or event proposal, announced in the thread (kind `swap`, refId = the proposal). */
    suspend fun propose(draft: ProposalDraft) {
        val x = seated()
        val pid = x.repo.proposeChange(x.fid, draft, x.seat)
        x.repo.sendMessage(x.fid, x.uid, proposalMessageText(draft), Assist.NONE, CheckedBy.NONE, x.seat, kind = MessageKind.SWAP, refId = pid)
    }

    suspend fun decide(p: Proposal, accept: Boolean) {
        val x = seated()
        x.repo.decideProposal(x.fid, p.id, accept, x.seat)
    }

    /** An expense this seat paid, announced in the thread (kind `expense`, refId = the expense). */
    suspend fun addExpense(amountCents: Long, merchant: String, date: String, category: ExpenseCategory, extractedBy: ExtractedBy) {
        val x = seated()
        val xid = x.repo.addExpense(x.fid, x.seat, amountCents, merchant, date, category, extractedBy)
        x.repo.sendMessage(
            x.fid,
            x.uid,
            expenseMessageText(merchant, amountCents, date),
            Assist.NONE,
            CheckedBy.NONE,
            x.seat,
            kind = MessageKind.EXPENSE,
            refId = xid,
        )
    }

    suspend fun markPaid(e: Expense) {
        val x = seated()
        x.repo.markPaid(x.fid, e.id)
    }

    /** Erases the whole family record for both parents, then forgets it here. */
    suspend fun deleteFamily() {
        val x = seated()
        x.repo.deleteFamily(x.fid)
        close()
    }

    private companion object {
        const val KEY_FID = "fid"
    }
}
