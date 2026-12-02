package ng.spectra.app.data

import android.content.Context
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKeys

/** Keeps the session in encrypted preferences, keyed by the Android keystore. Backups are off in the manifest. */
class EncryptedTokenStore(context: Context) : TokenStore {
    private val prefs = EncryptedSharedPreferences.create(
        "spectra_session",
        MasterKeys.getOrCreate(MasterKeys.AES256_GCM_SPEC),
        context,
        EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
        EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
    )

    override fun load(): Session? {
        val url = prefs.getString("baseUrl", null) ?: return null
        val token = prefs.getString("token", null) ?: return null
        return Session(url, token, prefs.getString("name", null) ?: "This phone")
    }

    override fun save(session: Session) {
        prefs.edit().putString("baseUrl", session.baseUrl).putString("token", session.token).putString("name", session.deviceName).apply()
    }

    override fun clear() {
        prefs.edit().clear().apply()
    }
}
