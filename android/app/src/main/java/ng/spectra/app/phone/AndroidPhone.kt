package ng.spectra.app.phone

import android.Manifest
import android.app.Activity
import android.app.Application
import android.content.ContentUris
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.provider.CalendarContract
import android.provider.ContactsContract
import android.provider.ContactsContract.CommonDataKinds.Email
import android.provider.ContactsContract.CommonDataKinds.Phone
import android.provider.Settings
import ng.spectra.app.data.Power
import ng.spectra.app.link.Notifier

/** Real Android permissions for each power. A power with nothing to grant (alarms, drafted texts) is always permitted. */
class AndroidPermissions(private val context: Context) : Permissions {
    override fun has(power: Power): Boolean = when (power) {
        Power.Calendar -> granted(Manifest.permission.READ_CALENDAR)
        Power.Contacts -> granted(Manifest.permission.READ_CONTACTS)
        Power.Notifications -> Settings.Secure.getString(context.contentResolver, "enabled_notification_listeners").orEmpty().split(':').any { it.startsWith("${context.packageName}/") }
        Power.Alarms, Power.Texts -> true
        Power.Control -> Settings.Secure.getString(context.contentResolver, "enabled_accessibility_services").orEmpty()
            .split(':').any { it.startsWith("${context.packageName}/") }
    }

    private fun granted(permission: String) = context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED
}

/** Counts the activities on screen, so the app can tell whether he is looking at it right now. */
class ForegroundTracker : Application.ActivityLifecycleCallbacks {
    @Volatile private var started = 0
    val isForeground: Boolean get() = started > 0

    override fun onActivityStarted(activity: Activity) {
        started += 1
    }

    override fun onActivityStopped(activity: Activity) {
        started = maxOf(0, started - 1)
    }

    override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) = Unit
    override fun onActivityResumed(activity: Activity) = Unit
    override fun onActivityPaused(activity: Activity) = Unit
    override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) = Unit
    override fun onActivityDestroyed(activity: Activity) = Unit
}

/**
 * Android will not let a background service open a screen. With the app on screen the screen opens
 * at once; otherwise a notification waits that opens it when tapped, so the owner is always the one
 * who opens it, and always sees what it is.
 */
class AndroidScreenOpener(
    private val context: Context,
    private val isForeground: () -> Boolean,
    private val notifier: Notifier,
) : ScreenOpener {
    override fun offer(intent: Intent, title: String, body: String) {
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (isForeground()) context.startActivity(intent) else notifier.offer(title, body, intent)
    }
}

class CalendarContentRows(private val context: Context) : CalendarRows {
    override fun between(start: Long, end: Long): List<CalRow> {
        if (context.checkSelfPermission(Manifest.permission.READ_CALENDAR) != PackageManager.PERMISSION_GRANTED) return emptyList()
        val uri = CalendarContract.Instances.CONTENT_URI.buildUpon().also {
            ContentUris.appendId(it, start)
            ContentUris.appendId(it, end)
        }.build()
        val projection = arrayOf(
            CalendarContract.Instances.TITLE,
            CalendarContract.Instances.BEGIN,
            CalendarContract.Instances.END,
            CalendarContract.Instances.EVENT_LOCATION,
            CalendarContract.Instances.ALL_DAY,
        )
        val rows = mutableListOf<CalRow>()
        context.contentResolver.query(uri, projection, null, null, "${CalendarContract.Instances.BEGIN} ASC")?.use { cursor ->
            while (cursor.moveToNext() && rows.size < 60) {
                rows += CalRow(cursor.getString(0), cursor.getLong(1), cursor.getLong(2).takeIf { it > 0 }, cursor.getString(3), cursor.getInt(4) == 1)
            }
        }
        return rows
    }
}

class ContactsContentRows(private val context: Context) : ContactRows {
    override fun search(query: String, limit: Int): List<ContactRow> {
        if (context.checkSelfPermission(Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) return emptyList()
        val resolver = context.contentResolver
        val found = mutableListOf<Pair<Long, String>>()
        val filter = ContactsContract.Contacts.CONTENT_FILTER_URI.buildUpon().appendPath(query).build()
        resolver.query(filter, arrayOf(ContactsContract.Contacts._ID, ContactsContract.Contacts.DISPLAY_NAME_PRIMARY), null, null, null)?.use { cursor ->
            while (cursor.moveToNext() && found.size < limit) found += cursor.getLong(0) to cursor.getString(1).orEmpty()
        }
        return found.map { (id, name) ->
            ContactRow(name, column(Phone.CONTENT_URI, Phone.CONTACT_ID, Phone.NUMBER, id), column(Email.CONTENT_URI, Email.CONTACT_ID, Email.ADDRESS, id))
        }
    }

    private fun column(uri: android.net.Uri, idColumn: String, valueColumn: String, id: Long): List<String> {
        val values = mutableListOf<String>()
        context.contentResolver.query(uri, arrayOf(valueColumn), "$idColumn = ?", arrayOf(id.toString()), null)?.use { cursor ->
            while (cursor.moveToNext() && values.size < 5) cursor.getString(0)?.let { values += it }
        }
        return values.distinct()
    }
}
