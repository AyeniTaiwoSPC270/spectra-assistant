package ng.spectra.app.ui.characters

import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.vector.PathParser

/** The outlines on a 100 by 100 grid. These are the shapes on the approved design board. */
internal object Silhouettes {
    private const val GHOST =
        "M50 6C74 6 88 24 88 50V84C88 90 83 92 79 89C74 85 70 85 66 89C62 93 57 93 54 89C51 85 49 85 46 89C43 93 38 93 34 89C30 85 26 85 21 89C17 92 12 90 12 84V50C12 24 26 6 50 6Z"

    private val BLOBS = listOf(
        "M52 7C74 6 93 24 92 48C91 72 78 93 52 93C27 93 7 76 8 51C9 27 29 8 52 7Z",
        "M50 4C72 4 84 22 84 46C84 62 90 74 82 85C72 98 28 98 18 85C10 74 16 62 16 46C16 22 28 4 50 4Z",
        "M20 30C30 14 70 12 82 28C96 34 98 62 88 76C76 94 28 96 14 78C2 64 6 40 20 30Z",
        "M50 4C60 22 90 40 90 64C90 84 72 96 50 96C28 96 10 84 10 64C10 40 40 22 50 4Z",
        "M14 44C14 22 34 12 50 12C66 12 86 22 86 44C96 52 94 84 74 90C60 94 40 94 26 90C6 84 4 52 14 44Z",
    )

    fun parse(d: String): Path = PathParser().parsePathString(d).toPath()

    val ghost: Path by lazy { parse(GHOST) }
    val blobs: List<Path> by lazy { BLOBS.map(::parse) }
}
