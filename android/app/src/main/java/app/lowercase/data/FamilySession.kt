package app.lowercase.data

import android.content.Context
import app.lowercase.shared.Seat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/** What the screens show about the family this device is seated in. */
data class FamilyState(
    val fid: String? = null,
    val uid: String? = null,
    val family: Family? = null,
    val messages: List<Message> = emptyList(),
    val proposals: List<Proposal> = emptyList(),
    val expenses: List<Expense> = emptyList(),
) {
    val mySeat: Seat? get() = uid?.let { family?.seatOf(it) }
}

/**
 * The family this device is seated in (remembered across launches) and its live Firestore data. One instance per
 * process, shared by every ViewModel.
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

    /** Hands the seat back to the bot and forgets the family on this device. */
    suspend fun releaseSeat() {
        val fid = state.value.fid ?: return
        runCatching { repo?.releaseSeat(fid) }
        close()
    }

    fun open(fid: String, uid: String) {
        val repo = repo ?: return
        close()
        prefs.edit().putString(KEY_FID, fid).apply()
        state.value = FamilyState(fid = fid, uid = uid)
        watchers = listOf(
            scope.launch { repo.watchFamily(fid).collect { f -> state.value = state.value.copy(family = f) } },
            scope.launch { repo.watchMessages(fid).collect { m -> state.value = state.value.copy(messages = m) } },
            scope.launch { repo.watchProposals(fid).collect { p -> state.value = state.value.copy(proposals = p) } },
            scope.launch { repo.watchExpenses(fid).collect { e -> state.value = state.value.copy(expenses = e) } },
        )
    }

    fun close() {
        watchers.forEach { it.cancel() }
        watchers = emptyList()
        prefs.edit().remove(KEY_FID).apply()
        state.value = FamilyState()
    }

    private companion object {
        const val KEY_FID = "fid"
    }
}
