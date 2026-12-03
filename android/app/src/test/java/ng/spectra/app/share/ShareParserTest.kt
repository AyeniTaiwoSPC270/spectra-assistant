package ng.spectra.app.share

import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.provider.OpenableColumns
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Answers the two questions a share asks of the provider that owns the file: its name and size, and its type. */
class FakeShareProvider : ContentProvider() {
    override fun onCreate() = true

    override fun query(uri: Uri, projection: Array<out String>?, selection: String?, selectionArgs: Array<out String>?, sortOrder: String?): Cursor =
        MatrixCursor(arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)).also {
            it.addRow(arrayOf<Any>("report ${uri.lastPathSegment}.pdf", 2048L))
        }

    override fun getType(uri: Uri) = if (uri.lastPathSegment == "pic") "image/png" else "application/pdf"
    override fun insert(uri: Uri, values: ContentValues?): Uri? = null
    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?) = 0
    override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?) = 0
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ShareParserTest {
    private val context: Context get() = ApplicationProvider.getApplicationContext()

    @Before
    fun provider() {
        Robolectric.buildContentProvider(FakeShareProvider::class.java).create("test.share")
    }

    private fun send(type: String, block: Intent.() -> Unit) = Intent(Intent.ACTION_SEND).setType(type).apply(block)

    private fun parse(intent: Intent) = ShareParser.parse(intent, context.contentResolver)

    @Test
    fun aSharedAddressIsALinkWithItsTitle() {
        val items = parse(send("text/plain") { putExtra(Intent.EXTRA_TEXT, "https://example.com/a"); putExtra(Intent.EXTRA_SUBJECT, "An article") })
        assertEquals(listOf<ShareItem>(ShareItem.Link("https://example.com/a", "An article")), items)
    }

    @Test
    fun wordsWithAnAddressInsideAreTextNotALink() {
        val items = parse(send("text/plain") { putExtra(Intent.EXTRA_TEXT, "Look at https://example.com/a it is good") })
        assertEquals(listOf<ShareItem>(ShareItem.Text("Look at https://example.com/a it is good")), items)
    }

    @Test
    fun plainWordsAreText() {
        assertEquals(listOf<ShareItem>(ShareItem.Text("Meet at 9")), parse(send("text/plain") { putExtra(Intent.EXTRA_TEXT, "  Meet at 9  ") }))
    }

    @Test
    fun aSharedFileCarriesItsNameSizeAndRealType() {
        val uri = Uri.parse("content://test.share/pic")
        val items = parse(send("image/*") { putExtra(Intent.EXTRA_STREAM, uri) })
        assertEquals(listOf<ShareItem>(ShareItem.File(uri, "report pic.pdf", "image/png", 2048)), items)
    }

    @Test
    fun severalFilesKeepAtMostFive() {
        val uris = ArrayList((1..7).map { Uri.parse("content://test.share/$it") })
        val items = parse(Intent(Intent.ACTION_SEND_MULTIPLE).setType("application/pdf").putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris))
        assertEquals(5, items.size)
        assertEquals(uris.take(5), items.map { (it as ShareItem.File).uri })
    }

    @Test
    fun aFilePathIsNeverAccepted() {
        val items = parse(send("application/pdf") { putExtra(Intent.EXTRA_STREAM, Uri.parse("file:///sdcard/secret.pdf")) })
        assertTrue(items.isEmpty())
    }

    @Test
    fun nothingToShareOrAnotherActionIsEmpty() {
        assertTrue(parse(Intent(Intent.ACTION_SEND).setType("text/plain")).isEmpty())
        assertTrue(parse(Intent(Intent.ACTION_VIEW)).isEmpty())
    }
}
