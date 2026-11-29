package app.lowercase.data

import android.content.Context
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.GoogleAuthProvider
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.tasks.await

/** Anonymous sign-in for the demo seat; Google sign-in (Credential Manager) for real families. */
class AuthRepo(private val auth: FirebaseAuth) {
    val uid: String? get() = auth.currentUser?.uid

    fun watchUid(): Flow<String?> = callbackFlow {
        val listener = FirebaseAuth.AuthStateListener { trySend(it.currentUser?.uid) }
        auth.addAuthStateListener(listener)
        awaitClose { auth.removeAuthStateListener(listener) }
    }

    suspend fun ensureSignedIn(): String = auth.currentUser?.uid ?: auth.signInAnonymously().await().user!!.uid

    /**
     * Google sign-in through Credential Manager. An anonymous session is upgraded in place (same uid, so a claimed
     * seat stays claimed); otherwise it signs in.
     */
    suspend fun signInWithGoogle(activityContext: Context, webClientId: String): String {
        require(webClientId.isNotBlank()) { "google.webClientId is not set in local.properties" }
        val option = GetGoogleIdOption.Builder()
            .setServerClientId(webClientId)
            .setFilterByAuthorizedAccounts(false)
            .build()
        val response = CredentialManager.create(activityContext)
            .getCredential(activityContext, GetCredentialRequest.Builder().addCredentialOption(option).build())
        val credential = response.credential
        check(credential is CustomCredential && credential.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
            "unexpected credential type"
        }
        val firebaseCredential = GoogleAuthProvider.getCredential(GoogleIdTokenCredential.createFrom(credential.data).idToken, null)
        val current = auth.currentUser
        val result = if (current != null && current.isAnonymous) {
            current.linkWithCredential(firebaseCredential).await()
        } else {
            auth.signInWithCredential(firebaseCredential).await()
        }
        return result.user!!.uid
    }

    fun signOut() = auth.signOut()
}
