package de.lostandfound.widget

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import org.json.JSONArray
import java.net.HttpURLConnection
import java.net.URL

/** Ein einzelnes Foto aus einem Galerie-Album der Portfolio-Seite. */
data class Photo(
    val imageUrl: String,
    val albumId: String,
    val albumTitle: String,
    val category: String,
    val date: String,
)

/**
 * Liest die Galerie direkt aus der veröffentlichten index.html.
 * Die Seite enthält die Daten als `const albums = [...]` im Script-Block,
 * daher braucht die Website selbst keine Änderung.
 */
class PortfolioRepository(private val context: Context) {

    private val siteUrl = BuildConfig.SITE_URL
    private val prefs = context.getSharedPreferences("portfolio_cache", Context.MODE_PRIVATE)

    /** Lädt alle Fotos; fällt bei Netzwerkfehlern auf den letzten Stand zurück. */
    fun loadPhotos(): List<Photo> {
        val albumsJson = try {
            extractAlbumsJson(httpGetText(siteUrl))?.also {
                prefs.edit().putString(KEY_ALBUMS, it).apply()
            }
        } catch (e: Exception) {
            null
        } ?: prefs.getString(KEY_ALBUMS, null) ?: return emptyList()

        return parseAlbums(albumsJson)
    }

    /** Lädt ein Bild verkleinert, damit es die Speichergrenze von RemoteViews einhält. */
    fun loadBitmap(url: String, maxSize: Int = 720): Bitmap? = try {
        val bytes = httpGetBytes(url)
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        var sample = 1
        while (bounds.outWidth / (sample * 2) >= maxSize || bounds.outHeight / (sample * 2) >= maxSize) {
            sample *= 2
        }
        val decoded = BitmapFactory.decodeByteArray(
            bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample }
        ) ?: return null
        val scale = maxSize.toFloat() / maxOf(decoded.width, decoded.height)
        if (scale < 1f) {
            Bitmap.createScaledBitmap(
                decoded, (decoded.width * scale).toInt(), (decoded.height * scale).toInt(), true
            ).also { if (it !== decoded) decoded.recycle() }
        } else decoded
    } catch (e: Exception) {
        null
    }

    fun albumLink(albumId: String): String = "${siteUrl}#galerie/$albumId"

    private fun extractAlbumsJson(html: String): String? {
        val line = html.lineSequence()
            .map { it.trim() }
            .firstOrNull { it.startsWith("const albums = ") }
            ?: return null
        return line.removePrefix("const albums = ").trimEnd().removeSuffix(";")
    }

    private fun parseAlbums(json: String): List<Photo> {
        val photos = mutableListOf<Photo>()
        val albums = try { JSONArray(json) } catch (e: Exception) { return emptyList() }
        for (i in 0 until albums.length()) {
            val album = albums.getJSONObject(i)
            val images = album.optJSONArray("images") ?: continue
            for (j in 0 until images.length()) {
                val url = images.getJSONObject(j).optString("url").takeIf { it.isNotBlank() } ?: continue
                photos += Photo(
                    imageUrl = resolve(url),
                    albumId = album.optString("id"),
                    albumTitle = album.optString("title").ifBlank { "Ohne Titel" },
                    category = album.optString("category"),
                    date = album.optString("date"),
                )
            }
        }
        return photos
    }

    /** Macht aus "/images/x.jpg" eine absolute URL relativ zur Seite (wie fixImagePath im Web). */
    private fun resolve(url: String): String = when {
        url.startsWith("http://") || url.startsWith("https://") -> url
        else -> siteUrl + url.trimStart('/')
    }

    private fun open(url: String): HttpURLConnection =
        (URL(url).openConnection() as HttpURLConnection).apply {
            connectTimeout = 8_000
            readTimeout = 10_000
            setRequestProperty("User-Agent", "LostFoundWidget/1.0")
        }

    private fun httpGetText(url: String): String {
        val conn = open(url)
        try {
            check(conn.responseCode == 200) { "HTTP ${conn.responseCode}" }
            return conn.inputStream.bufferedReader().use { it.readText() }
        } finally {
            conn.disconnect()
        }
    }

    private fun httpGetBytes(url: String): ByteArray {
        val conn = open(url)
        try {
            check(conn.responseCode == 200) { "HTTP ${conn.responseCode}" }
            return conn.inputStream.use { it.readBytes() }
        } finally {
            conn.disconnect()
        }
    }

    private companion object {
        const val KEY_ALBUMS = "albums_json"
    }
}
