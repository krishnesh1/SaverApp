package com.saverapp

import android.content.ContentValues
import android.content.Intent
import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.webkit.CookieManager
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableArray
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.yausername.aria2c.Aria2c
import com.yausername.ffmpeg.FFmpeg
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDL.UpdateChannel
import com.yausername.youtubedl_android.YoutubeDLRequest
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.regex.Pattern

class YoutubeDlModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  private val executor = Executors.newCachedThreadPool()
  private val initLock = Any()
  private val activeExtractIds = ConcurrentHashMap.newKeySet<String>()

  @Volatile
  private var initialized = false

  @Volatile
  private var aria2cAvailable = false

  companion object {
    private const val INFO_CACHE_TTL_MS = 8 * 60 * 1000L
    private const val PROG_PREFIX = "SAVER_PROG:"
    private const val DEFAULT_MOBILE_UA =
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
    private const val DEFAULT_DESKTOP_UA =
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    private val YTDLP_PROG_RE = Pattern.compile(
      "\\[download\\]\\s+([0-9]+(?:\\.[0-9]+)?)%\\s+of\\s+~?\\s*([0-9]+(?:\\.[0-9]+)?)\\s*([KMG]?i?B)(?:\\s+at\\s+([0-9]+(?:\\.[0-9]+)?\\s*[KMG]?i?B/s))?(?:\\s+ETA\\s+([0-9:]+))?",
      Pattern.CASE_INSENSITIVE,
    )
    private val ARIA_PROG_RE = Pattern.compile(
      "([0-9]+(?:\\.[0-9]+)?)\\s*([KMG]?i?B)/([0-9]+(?:\\.[0-9]+)?)\\s*([KMG]?i?B)\\s*\\(([0-9]{1,3})%\\)(?:.*?DL:([0-9]+(?:\\.[0-9]+)?\\s*[KMG]?i?B))?(?:.*?ETA:([0-9hms:]+))?",
      Pattern.CASE_INSENSITIVE,
    )
    private val IMAGE_EXTS = setOf("jpg", "jpeg", "png", "webp", "heic", "gif")
    private val OG_IMAGE_RE = Pattern.compile(
      "<meta[^>]+property=[\"']og:image[\"'][^>]+content=[\"']([^\"']+)[\"']",
      Pattern.CASE_INSENSITIVE,
    )
    private val OG_VIDEO_RE = Pattern.compile(
      "<meta[^>]+property=[\"']og:video(?::secure_url)?[\"'][^>]+content=[\"']([^\"']+)[\"']",
      Pattern.CASE_INSENSITIVE,
    )
    private val OG_TITLE_RE = Pattern.compile(
      "<meta[^>]+property=[\"']og:title[\"'][^>]+content=[\"']([^\"']+)[\"']",
      Pattern.CASE_INSENSITIVE,
    )
    private val DISPLAY_URL_RE = Pattern.compile("\"display_url\"\\s*:\\s*\"(https:[^\"]+)\"")
    private val VIDEO_URL_RE = Pattern.compile("\"video_url\"\\s*:\\s*\"(https:[^\"]+)\"")
    private val IG_SHORTCODE_RE = Pattern.compile(
      "instagram\\.com/(?:p|reel|reels|tv)/([A-Za-z0-9_-]+)",
      Pattern.CASE_INSENSITIVE,
    )
    private val EMBED_IMG_RE = Pattern.compile(
      "<img[^>]+class=[\"'][^\"']*EmbeddedMediaImage[^\"']*[\"'][^>]+src=[\"']([^\"']+)[\"']",
      Pattern.CASE_INSENSITIVE,
    )
    private val EMBED_VIDEO_RE = Pattern.compile(
      "<video[^>]+src=[\"'](https:[^\"']+)[\"']",
      Pattern.CASE_INSENSITIVE,
    )
    private const val PREFS_NAME = "saver_ytdl_prefs"
    private const val PREF_LAST_UPDATE_MS = "last_ytdlp_update_ms"
    private const val AUTO_UPDATE_INTERVAL_MS = 24L * 60L * 60L * 1000L
    private val HEIGHT_RE = Pattern.compile("height\\s*<=\\s*(\\d{3,4})")
    private val SCONTENT_IMG_RE = Pattern.compile(
      "https://(?:scontent|instagram)[^\"'\\s<>]*\\.cdninstagram\\.com/[^\"'\\s<>]+",
      Pattern.CASE_INSENSITIVE,
    )
    private val FB_VIDEO_URL_RE = Pattern.compile(
      "\"(?:browser_native_hd_url|browser_native_sd_url|playable_url_quality_hd|playable_url|hd_src_no_ratelimit|hd_src|sd_src)\"\\s*:\\s*\"(https:[^\"]+)\"",
    )
    private val FB_IMG_URL_RE = Pattern.compile(
      "\"image\"\\s*:\\s*\\{\\s*\"uri\"\\s*:\\s*\"(https:[^\"]+)\"",
    )
  }

  override fun getName(): String = "SaverYoutubeDL"

  private fun ensureInitialized() {
    if (initialized) return
    synchronized(initLock) {
      if (initialized) return
      val appCtx = reactContext.applicationContext
      YoutubeDL.getInstance().init(appCtx)
      FFmpeg.getInstance().init(appCtx)
      aria2cAvailable = try {
        Aria2c.getInstance().init(appCtx)
        true
      } catch (_: Exception) {
        false
      }
      initialized = true
    }
  }

  private fun validateHttpUrl(rawUrl: String): String {
    val trimmed = rawUrl.trim()
    val uri = Uri.parse(trimmed)
    val scheme = uri.scheme?.lowercase()
    val host = uri.host
    if ((scheme != "http" && scheme != "https") || host.isNullOrBlank()) {
      throw IllegalArgumentException("Only valid http/https links are supported.")
    }
    return trimmed
  }

  private fun isYouTubeUrl(url: String): Boolean {
    val host = Uri.parse(url).host?.lowercase().orEmpty()
    return host.contains("youtube.com") || host == "youtu.be" || host.endsWith(".youtu.be")
  }

  private fun isInstagramUrl(url: String): Boolean {
    val host = Uri.parse(url).host?.lowercase().orEmpty()
    return host.contains("instagram.com") || host.contains("instagr.am")
  }

  private fun isTikTokUrl(url: String): Boolean {
    val host = Uri.parse(url).host?.lowercase().orEmpty()
    return host.contains("tiktok.com")
  }

  private fun isFacebookUrl(url: String): Boolean {
    val host = Uri.parse(url).host?.lowercase().orEmpty()
    return host.contains("facebook.com") || host.contains("fb.watch") || host.contains("fb.com")
  }

  private fun extractCookieValue(cookieStr: String?, name: String): String? {
    if (cookieStr.isNullOrBlank()) return null
    for (pair in cookieStr.split(";")) {
      val eq = pair.indexOf('=')
      if (eq <= 0) continue
      if (pair.substring(0, eq).trim() == name) {
        val v = pair.substring(eq + 1).trim()
        return v.takeIf { it.isNotEmpty() && it != "\"\"" }
      }
    }
    return null
  }

  private fun hasAuthCookieForInstagram(cookieStr: String?): Boolean =
    extractCookieValue(cookieStr, "sessionid") != null

  private fun hasAuthCookieForUrl(url: String, cookieStr: String?): Boolean {
    if (cookieStr.isNullOrBlank()) return false
    // NEVER send WebView cookies to YouTube — triggers PO-token HTTP 403 Forbidden!
    if (isYouTubeUrl(url)) return false
    if (isInstagramUrl(url)) return hasAuthCookieForInstagram(cookieStr)
    if (isFacebookUrl(url)) return extractCookieValue(cookieStr, "c_user") != null
    if (isTikTokUrl(url)) {
      return extractCookieValue(cookieStr, "sessionid") != null ||
        extractCookieValue(cookieStr, "sid_tt") != null
    }
    return true
  }

  private fun rootCookieDomain(host: String): String {
    val clean = host.lowercase(Locale.US).removePrefix("www.").removePrefix("m.")
    val parts = clean.split(".")
    return if (parts.size >= 2) ".${parts.takeLast(2).joinToString(".")}" else ".$clean"
  }

  private fun getCookieStringForUrl(url: String): String? {
    return try {
      val cm = CookieManager.getInstance()
      val uri = Uri.parse(url)
      val host = uri.host?.lowercase(Locale.US).orEmpty()
      val merged = LinkedHashMap<String, String>()
      val candidates = mutableListOf(url)
      if (isInstagramUrl(url)) {
        candidates.add("https://www.instagram.com/")
        candidates.add("https://instagram.com/")
      } else if (isYouTubeUrl(url)) {
        candidates.add("https://www.youtube.com/")
        candidates.add("https://m.youtube.com/")
      } else if (isFacebookUrl(url)) {
        candidates.add("https://www.facebook.com/")
        candidates.add("https://m.facebook.com/")
      } else if (isTikTokUrl(url)) {
        candidates.add("https://www.tiktok.com/")
      } else if (host.isNotBlank()) {
        candidates.add("https://$host/")
      }
      for (c in candidates) {
        val raw = cm.getCookie(c) ?: continue
        for (pair in raw.split(";")) {
          val eq = pair.indexOf('=')
          if (eq <= 0) continue
          val name = pair.substring(0, eq).trim()
          val value = pair.substring(eq + 1).trim()
          if (name.isNotEmpty()) merged[name] = value
        }
      }
      if (merged.isEmpty()) null else merged.entries.joinToString("; ") { "${it.key}=${it.value}" }
    } catch (_: Exception) {
      null
    }
  }

  private fun hasAuthCookieForYouTube(cookieStr: String?): Boolean {
    return extractCookieValue(cookieStr, "SID") != null ||
      extractCookieValue(cookieStr, "__Secure-1PSID") != null
  }

  private fun writeRawNetscapeCookiesFile(url: String, cookieStr: String): File? {
    val host = Uri.parse(url).host ?: return null
    val domain = rootCookieDomain(host)
    val expiry = (System.currentTimeMillis() / 1000L) + 60L * 60L * 24L * 30L
    val lines = StringBuilder("# Netscape HTTP Cookie File\n")
    var count = 0
    for (pair in cookieStr.split(";")) {
      val eq = pair.indexOf('=')
      if (eq <= 0) continue
      val name = pair.substring(0, eq).trim()
      val value = pair.substring(eq + 1).trim()
      if (name.isEmpty() || name.contains('\t') || name.contains('\n')) continue
      if (value.contains('\t') || value.contains('\n')) continue
      lines.append("$domain\tTRUE\t/\tTRUE\t$expiry\t$name\t$value\n")
      count += 1
    }
    if (count == 0) return null
    return try {
      val dir = File(reactContext.cacheDir, "yt_cookies_tmp")
      if (!dir.exists()) dir.mkdirs()
      val file = File(dir, "ck_${sha256Hex(url).take(10)}_${System.nanoTime()}.txt")
      file.writeText(lines.toString(), Charsets.UTF_8)
      file
    } catch (_: Exception) {
      null
    }
  }

  private fun writeTempNetscapeCookiesFile(url: String): File? {
    val cookieStr = getCookieStringForUrl(url) ?: return null
    // Only write cookies when the user is ACTUALLY authenticated for this site.
    // Sending anonymous tracking cookies (e.g. csrftoken/mid) causes login walls on PUBLIC posts!
    if (!hasAuthCookieForUrl(url, cookieStr)) return null
    return writeRawNetscapeCookiesFile(url, cookieStr)
  }

  private fun unescapeHtmlAndJsonUrl(raw: String): String {
    return raw
      .replace("\\u0026", "&")
      .replace("\\u002F", "/")
      .replace("\\u002f", "/")
      .replace("\\\\/", "/")
      .replace("\\/", "/")
      .replace("&amp;", "&")
      .replace("&#x26;", "&")
      .replace("&#38;", "&")
      .trim()
  }

  private fun fetchText(targetUrl: String, referer: String, userAgent: String, cookieStr: String?): String? {
    var conn: HttpURLConnection? = null
    return try {
      conn = (URL(targetUrl).openConnection() as HttpURLConnection).apply {
        requestMethod = "GET"
        connectTimeout = 9_000
        readTimeout = 11_000
        instanceFollowRedirects = true
        setRequestProperty("User-Agent", userAgent)
        setRequestProperty("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
        setRequestProperty("Accept-Language", "en-US,en;q=0.9")
        setRequestProperty("Referer", referer)
        if (!cookieStr.isNullOrBlank()) {
          setRequestProperty("Cookie", cookieStr)
        }
      }
      val code = conn.responseCode
      if (code < 200 || code >= 300) return null
      conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
    } catch (_: Exception) {
      null
    } finally {
      try {
        conn?.disconnect()
      } catch (_: Exception) {
      }
    }
  }

  private fun makeMediaHeaders(referer: String, userAgent: String, cookieStr: String?): WritableMap {
    return Arguments.createMap().apply {
      putString("Referer", referer)
      putString("User-Agent", userAgent)
      if (!cookieStr.isNullOrBlank()) putString("Cookie", cookieStr)
    }
  }

  private fun bestImageFromNode(node: JSONObject): String? {
    val resources = node.optJSONArray("display_resources")
    if (resources != null && resources.length() > 0) {
      var bestUrl: String? = null
      var bestWidth = -1
      for (i in 0 until resources.length()) {
        val r = resources.optJSONObject(i) ?: continue
        val src = r.optString("src", "")
        val w = r.optInt("config_width", 0)
        if (src.startsWith("https://") && w >= bestWidth) {
          bestWidth = w
          bestUrl = src
        }
      }
      if (bestUrl != null) return bestUrl
    }
    return node.optString("display_url", "").takeIf { it.startsWith("https://") }
  }

  /** Safe O(n) JSON string scanner after a key — avoids regex catastrophic backtracking / StackOverflowError on Android. */
  private fun extractJsonStringAfterKey(text: String, key: String): String? {
    val keyIdx = text.indexOf(key)
    if (keyIdx < 0) return null
    var i = keyIdx + key.length
    val n = text.length
    while (i < n && (text[i] == ' ' || text[i] == ':' || text[i] == '\t' || text[i] == '\r' || text[i] == '\n')) {
      i += 1
    }
    if (i >= n || text[i] != '"') return null
    i += 1
    val sb = StringBuilder()
    while (i < n) {
      val ch = text[i]
      if (ch == '\\' && i + 1 < n) {
        sb.append(ch)
        sb.append(text[i + 1])
        i += 2
        continue
      }
      if (ch == '"') {
        return sb.toString()
      }
      sb.append(ch)
      i += 1
    }
    return null
  }

  private fun resolveRedirectUrl(targetUrl: String): String {
    var current = targetUrl
    for (hop in 0 until 4) {
      var conn: HttpURLConnection? = null
      try {
        conn = (URL(current).openConnection() as HttpURLConnection).apply {
          requestMethod = "HEAD"
          instanceFollowRedirects = false
          connectTimeout = 6_000
          readTimeout = 6_000
          setRequestProperty("User-Agent", DEFAULT_DESKTOP_UA)
        }
        val code = conn.responseCode
        if (code in listOf(301, 302, 303, 307, 308)) {
          val loc = conn.getHeaderField("Location") ?: break
          current = URL(URL(current), loc).toString()
        } else {
          break
        }
      } catch (_: Exception) {
        break
      } finally {
        try {
          conn?.disconnect()
        } catch (_: Exception) {
        }
      }
    }
    return current
  }

  private fun resolveInstagramMediaRedirect(shortcode: String, authCookie: String?): String? {
    var conn: HttpURLConnection? = null
    return try {
      val endpoint = "https://www.instagram.com/p/$shortcode/media/?size=l"
      conn = (URL(endpoint).openConnection() as HttpURLConnection).apply {
        requestMethod = "GET"
        instanceFollowRedirects = false
        connectTimeout = 7_000
        readTimeout = 7_000
        setRequestProperty("User-Agent", DEFAULT_DESKTOP_UA)
        setRequestProperty("Referer", "https://www.instagram.com/")
        if (!authCookie.isNullOrBlank()) setRequestProperty("Cookie", authCookie)
      }
      val code = conn.responseCode
      if (code in listOf(301, 302, 303, 307, 308)) {
        val loc = conn.getHeaderField("Location") ?: return null
        if (loc.startsWith("https://") && !loc.contains("/accounts/login") && !loc.contains("static.cdninstagram.com")) {
          loc
        } else null
      } else null
    } catch (_: Exception) {
      null
    } finally {
      try {
        conn?.disconnect()
      } catch (_: Exception) {
      }
    }
  }

  private fun extractHeightHint(selector: String?): Int? {
    if (selector.isNullOrBlank()) return null
    val m = HEIGHT_RE.matcher(selector)
    return if (m.find()) m.group(1)?.toIntOrNull() else null
  }

  /**
   * Public Instagram embed fallback (`/embed/captioned/` & `/embed/`) — works for PUBLIC photos,
   * multi-photo carousels (`edge_sidecar_to_children`), and Reels without requiring login!
   */
  private fun extractInstagramEmbed(url: String, authCookie: String?): WritableMap? {
    val scMatcher = IG_SHORTCODE_RE.matcher(url)
    if (!scMatcher.find()) return null
    val shortcode = scMatcher.group(1) ?: return null
    val isReel = url.lowercase(Locale.US).contains("/reel")
    val seg = if (isReel) "reel" else "p"
    val embedCandidates = listOf(
      "https://www.instagram.com/$seg/$shortcode/embed/captioned/",
      "https://www.instagram.com/p/$shortcode/embed/",
    )

    val formats = Arguments.createArray()
    val seenUrls = HashSet<String>()
    var idx = 0
    var title: String? = null
    var uploader: String? = null
    var thumb: String? = null

    val addVideo = { raw: String ->
      val clean = unescapeHtmlAndJsonUrl(raw)
      if (clean.startsWith("https://") && seenUrls.add(clean)) {
        val m = Arguments.createMap().apply {
          putString("format_id", "ig_emb_vid_${++idx}")
          putString("url", clean)
          putString("ext", "mp4")
          putNull("height")
          putNull("filesize")
          putBoolean("has_video", true)
          putBoolean("has_audio", true)
          putBoolean("is_image", false)
          putString("note", "Instagram Video")
          putMap("headers", makeMediaHeaders("https://www.instagram.com/", DEFAULT_DESKTOP_UA, authCookie))
        }
        formats.pushMap(m)
      }
    }

    val addImage = { raw: String ->
      val clean = unescapeHtmlAndJsonUrl(raw)
      val lower = clean.lowercase(Locale.US)
      val isJunk =
        lower.contains("static.cdninstagram.com") ||
        lower.contains("/rsrc.php/") ||
        lower.contains("s150x150") ||
        lower.contains("p150x150") ||
        lower.contains("s320x320")
      if (clean.startsWith("https://") && !isJunk && seenUrls.add(clean)) {
        if (thumb == null) thumb = clean
        val ext = when {
          lower.contains(".webp") -> "webp"
          lower.contains(".png") -> "png"
          else -> "jpg"
        }
        val m = Arguments.createMap().apply {
          putString("format_id", "ig_emb_img_${++idx}")
          putString("url", clean)
          putString("ext", ext)
          putNull("height")
          putNull("filesize")
          putBoolean("has_video", false)
          putBoolean("has_audio", false)
          putBoolean("is_image", true)
          putString("note", "Instagram Photo")
          putMap("headers", makeMediaHeaders("https://www.instagram.com/", DEFAULT_DESKTOP_UA, authCookie))
        }
        formats.pushMap(m)
      }
    }

    for (embedUrl in embedCandidates) {
      val html = fetchText(embedUrl, "https://www.instagram.com/", DEFAULT_DESKTOP_UA, authCookie) ?: continue

      // 1) Parse structured contextJSON safely with O(n) scanner (no regex backtracking!)
      val escapedCtx = extractJsonStringAfterKey(html, "\"contextJSON\"")
      if (escapedCtx != null) {
        try {
          val unescaped = JSONObject("{\"v\":\"$escapedCtx\"}").getString("v")
          val ctx = JSONObject(unescaped)
          val media = ctx.optJSONObject("gql_data")?.optJSONObject("shortcode_media")
          if (media != null) {
            if (uploader == null) {
              uploader = media.optJSONObject("owner")?.optString("username")?.takeIf { it.isNotBlank() }
            }
            if (title == null) {
              val capEdges = media.optJSONObject("edge_media_to_caption")?.optJSONArray("edges")
              if (capEdges != null && capEdges.length() > 0) {
                title = capEdges.optJSONObject(0)?.optJSONObject("node")?.optString("text")?.take(120)
              }
            }

            val sidecar = media.optJSONObject("edge_sidecar_to_children")?.optJSONArray("edges")
            if (sidecar != null && sidecar.length() > 0) {
              for (i in 0 until sidecar.length()) {
                val node = sidecar.optJSONObject(i)?.optJSONObject("node") ?: continue
                val vUrl = node.optString("video_url", "")
                if (node.optBoolean("is_video", false) && vUrl.startsWith("https://")) {
                  addVideo(vUrl)
                } else {
                  bestImageFromNode(node)?.let { addImage(it) }
                }
              }
            } else {
              val vUrl = media.optString("video_url", "")
              if (media.optBoolean("is_video", false) && vUrl.startsWith("https://")) {
                addVideo(vUrl)
                bestImageFromNode(media)?.let { thumb = unescapeHtmlAndJsonUrl(it) }
              } else {
                bestImageFromNode(media)?.let { addImage(it) }
              }
            }
          }
        } catch (_: Exception) {
        }
      }

      // 2) Fallback regexes on embed HTML
      if (formats.size() == 0) {
        val vMatch = EMBED_VIDEO_RE.matcher(html)
        while (vMatch.find()) addVideo(vMatch.group(1).orEmpty())
        val jvMatch = VIDEO_URL_RE.matcher(html)
        while (jvMatch.find()) addVideo(jvMatch.group(1).orEmpty())
      }
      if (formats.size() == 0) {
        val eImg = EMBED_IMG_RE.matcher(html)
        while (eImg.find()) addImage(eImg.group(1).orEmpty())
        val dImg = DISPLAY_URL_RE.matcher(html)
        while (dImg.find()) addImage(dImg.group(1).orEmpty())
      }
      if (formats.size() == 0) {
        val scImg = SCONTENT_IMG_RE.matcher(html)
        while (scImg.find() && idx < 15) addImage(scImg.group(0).orEmpty())
      }

      if (formats.size() > 0) break
    }

    // 3) Extra fast public single-photo fallback (`/p/<CODE>/media/?size=l`)
    if (formats.size() == 0 && !isReel) {
      resolveInstagramMediaRedirect(shortcode, authCookie)?.let { addImage(it) }
    }

    if (formats.size() == 0) return null

    return Arguments.createMap().apply {
      putString("title", title?.takeIf { it.isNotBlank() } ?: (uploader?.let { "@$it" } ?: "Instagram Post"))
      if (!thumb.isNullOrBlank()) putString("thumbnail", thumb) else putNull("thumbnail")
      putNull("duration")
      if (!uploader.isNullOrBlank()) putString("uploader", "@$uploader") else putNull("uploader")
      putBoolean("ip_locked", false)
      putArray("formats", formats)
    }
  }

  private fun extractInstagramFallbackFromHtml(url: String, authCookie: String?): WritableMap? {
    val html = fetchText(url, "https://www.instagram.com/", DEFAULT_DESKTOP_UA, authCookie) ?: return null

    val titleMatcher = OG_TITLE_RE.matcher(html)
    val title = if (titleMatcher.find()) unescapeHtmlAndJsonUrl(titleMatcher.group(1).orEmpty()) else null

    val formats = Arguments.createArray()
    val seenUrls = HashSet<String>()
    var idx = 0

    val addVideo = { raw: String ->
      val clean = unescapeHtmlAndJsonUrl(raw)
      if (clean.startsWith("https://") && seenUrls.add(clean)) {
        val m = Arguments.createMap().apply {
          putString("format_id", "ig_vid_${++idx}")
          putString("url", clean)
          putString("ext", "mp4")
          putNull("height")
          putNull("filesize")
          putBoolean("has_video", true)
          putBoolean("has_audio", true)
          putBoolean("is_image", false)
          putString("note", "Instagram Video")
          putMap("headers", makeMediaHeaders("https://www.instagram.com/", DEFAULT_DESKTOP_UA, authCookie))
        }
        formats.pushMap(m)
      }
    }

    val ogVid = OG_VIDEO_RE.matcher(html)
    while (ogVid.find()) addVideo(ogVid.group(1).orEmpty())
    val jsonVid = VIDEO_URL_RE.matcher(html)
    while (jsonVid.find()) addVideo(jsonVid.group(1).orEmpty())

    val addImage = { raw: String ->
      val clean = unescapeHtmlAndJsonUrl(raw)
      val isStaticAsset = clean.contains("static.cdninstagram.com") || clean.contains("/rsrc.php/")
      if (clean.startsWith("https://") && !isStaticAsset && seenUrls.add(clean)) {
        val ext = when {
          clean.lowercase(Locale.US).contains(".webp") -> "webp"
          clean.lowercase(Locale.US).contains(".png") -> "png"
          else -> "jpg"
        }
        val m = Arguments.createMap().apply {
          putString("format_id", "ig_img_${++idx}")
          putString("url", clean)
          putString("ext", ext)
          putNull("height")
          putNull("filesize")
          putBoolean("has_video", false)
          putBoolean("has_audio", false)
          putBoolean("is_image", true)
          putString("note", "Instagram Photo")
          putMap("headers", makeMediaHeaders("https://www.instagram.com/", DEFAULT_DESKTOP_UA, authCookie))
        }
        formats.pushMap(m)
      }
    }

    val jsonImg = DISPLAY_URL_RE.matcher(html)
    while (jsonImg.find()) addImage(jsonImg.group(1).orEmpty())
    if (formats.size() == 0) {
      val ogImg = OG_IMAGE_RE.matcher(html)
      while (ogImg.find()) addImage(ogImg.group(1).orEmpty())
    }

    if (formats.size() == 0) return null

    var thumb: String? = null
    val ogThumb = OG_IMAGE_RE.matcher(html)
    if (ogThumb.find()) thumb = unescapeHtmlAndJsonUrl(ogThumb.group(1).orEmpty())

    return Arguments.createMap().apply {
      if (!title.isNullOrBlank()) putString("title", title) else putNull("title")
      if (!thumb.isNullOrBlank()) putString("thumbnail", thumb) else putNull("thumbnail")
      putNull("duration")
      putNull("uploader")
      putBoolean("ip_locked", false)
      putArray("formats", formats)
    }
  }

  /** Fallback extractor for Facebook photos, Reels, and watch videos by link. */
  private fun extractFacebookFallbackFromHtml(url: String, authCookie: String?): WritableMap? {
    val html = fetchText(url, "https://www.facebook.com/", DEFAULT_DESKTOP_UA, authCookie) ?: return null

    val titleMatcher = OG_TITLE_RE.matcher(html)
    val title = if (titleMatcher.find()) unescapeHtmlAndJsonUrl(titleMatcher.group(1).orEmpty()) else null

    val formats = Arguments.createArray()
    val seenUrls = HashSet<String>()
    var idx = 0

    val addVideo = { raw: String ->
      val clean = unescapeHtmlAndJsonUrl(raw)
      if (clean.startsWith("https://") && seenUrls.add(clean)) {
        val m = Arguments.createMap().apply {
          putString("format_id", "fb_vid_${++idx}")
          putString("url", clean)
          putString("ext", "mp4")
          putNull("height")
          putNull("filesize")
          putBoolean("has_video", true)
          putBoolean("has_audio", true)
          putBoolean("is_image", false)
          putString("note", "Facebook Video")
          putMap("headers", makeMediaHeaders("https://www.facebook.com/", DEFAULT_DESKTOP_UA, authCookie))
        }
        formats.pushMap(m)
      }
    }

    val ogVid = OG_VIDEO_RE.matcher(html)
    while (ogVid.find()) addVideo(ogVid.group(1).orEmpty())
    val jsonVid = FB_VIDEO_URL_RE.matcher(html)
    while (jsonVid.find()) addVideo(jsonVid.group(1).orEmpty())

    val addImage = { raw: String ->
      val clean = unescapeHtmlAndJsonUrl(raw)
      val isBad = clean.contains("static.xx.fbcdn.net") || clean.contains("/rsrc.php/") || clean.contains("facebook.com/images/")
      if (clean.startsWith("https://") && !isBad && seenUrls.add(clean)) {
        val ext = when {
          clean.lowercase(Locale.US).contains(".webp") -> "webp"
          clean.lowercase(Locale.US).contains(".png") -> "png"
          else -> "jpg"
        }
        val m = Arguments.createMap().apply {
          putString("format_id", "fb_img_${++idx}")
          putString("url", clean)
          putString("ext", ext)
          putNull("height")
          putNull("filesize")
          putBoolean("has_video", false)
          putBoolean("has_audio", false)
          putBoolean("is_image", true)
          putString("note", "Facebook Photo")
          putMap("headers", makeMediaHeaders("https://www.facebook.com/", DEFAULT_DESKTOP_UA, authCookie))
        }
        formats.pushMap(m)
      }
    }

    if (formats.size() == 0) {
      val jsonImg = FB_IMG_URL_RE.matcher(html)
      while (jsonImg.find() && idx < 10) addImage(jsonImg.group(1).orEmpty())
      if (formats.size() == 0) {
        val ogImg = OG_IMAGE_RE.matcher(html)
        while (ogImg.find()) addImage(ogImg.group(1).orEmpty())
      }
    }

    if (formats.size() == 0) return null

    var thumb: String? = null
    val ogThumb = OG_IMAGE_RE.matcher(html)
    if (ogThumb.find()) thumb = unescapeHtmlAndJsonUrl(ogThumb.group(1).orEmpty())

    return Arguments.createMap().apply {
      putString("title", title?.takeIf { it.isNotBlank() } ?: "Facebook Post")
      if (!thumb.isNullOrBlank()) putString("thumbnail", thumb) else putNull("thumbnail")
      putNull("duration")
      putNull("uploader")
      putBoolean("ip_locked", false)
      putArray("formats", formats)
    }
  }

  private fun sha256Hex(input: String): String {
    val md = MessageDigest.getInstance("SHA-256")
    val bytes = md.digest(input.toByteArray(Charsets.UTF_8))
    return bytes.joinToString("") { "%02x".format(it) }
  }

  private fun getInfoCacheDir(): File {
    val dir = File(reactContext.cacheDir, "yt_info_cache")
    if (!dir.exists()) dir.mkdirs()
    return dir
  }

  private fun getInfoCacheFile(url: String, isAuthed: Boolean = false): File {
    val key = if (isAuthed) "$url|auth" else "$url|anon"
    return File(getInfoCacheDir(), "info_${sha256Hex(key).take(20)}.json")
  }

  private fun getFreshInfoCache(url: String, isAuthed: Boolean = false): File? {
    val f = getInfoCacheFile(url, isAuthed)
    if (!f.exists() || f.length() <= 10L) return null
    val age = System.currentTimeMillis() - f.lastModified()
    if (age > INFO_CACHE_TTL_MS) {
      f.delete()
      return null
    }
    return f
  }

  private fun saveInfoCache(url: String, json: String, isAuthed: Boolean = false) {
    try {
      val dir = getInfoCacheDir()
      // Keep cache tidy (max ~20 entries).
      val files = dir.listFiles()?.sortedByDescending { it.lastModified() }.orEmpty()
      if (files.size > 20) {
        files.drop(20).forEach { it.delete() }
      }
      getInfoCacheFile(url, isAuthed).writeText(json, Charsets.UTF_8)
    } catch (_: Exception) {
    }
  }

  private fun cancelActiveExtractsInternal() {
    val ids = activeExtractIds.toList()
    activeExtractIds.clear()
    for (extractId in ids) {
      try {
        YoutubeDL.getInstance().destroyProcessById(extractId)
      } catch (_: Exception) {
      }
    }
  }

  private fun parseSizeToBytes(numStr: String?, unitStr: String?): Long {
    if (numStr.isNullOrBlank() || unitStr.isNullOrBlank()) return 0L
    val num = numStr.toDoubleOrNull() ?: return 0L
    val u = unitStr.uppercase(Locale.US)
    val mult = when {
      u.startsWith("G") -> if (u.contains("I")) 1024.0 * 1024.0 * 1024.0 else 1_000_000_000.0
      u.startsWith("M") -> if (u.contains("I")) 1024.0 * 1024.0 else 1_000_000.0
      u.startsWith("K") -> if (u.contains("I")) 1024.0 else 1_000.0
      else -> 1.0
    }
    return (num * mult).toLong()
  }

  private fun formatBytesPerSec(bps: Double): String {
    if (bps <= 0.0 || !bps.isFinite()) return ""
    return when {
      bps >= 1024 * 1024 -> String.format(Locale.US, "%.1f MB/s", bps / (1024 * 1024))
      bps >= 1024 -> String.format(Locale.US, "%.0f KB/s", bps / 1024)
      else -> String.format(Locale.US, "%.0f B/s", bps)
    }
  }

  private fun emitProgressEvent(
    taskId: String,
    progress: Double,
    etaInSeconds: Double,
    bytesDownloaded: Long,
    bytesTotal: Long,
    speedText: String?,
    phase: String,
    line: String,
  ) {
    if (!reactContext.hasActiveReactInstance()) return
    val payload = Arguments.createMap().apply {
      putString("taskId", taskId)
      putDouble("progress", progress)
      putDouble("etaInSeconds", etaInSeconds)
      putDouble("bytesDownloaded", bytesDownloaded.toDouble())
      putDouble("bytesTotal", bytesTotal.toDouble())
      if (!speedText.isNullOrBlank()) putString("speedText", speedText) else putNull("speedText")
      putString("phase", phase)
      putString("line", line)
    }
    reactContext
      .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
      .emit("SaverYoutubeDLProgress", payload)
  }

  private fun parseAndEmitProgress(
    taskId: String,
    reportedProgress: Float,
    reportedEta: Long,
    rawLine: String,
  ) {
    val line = rawLine.trim()
    val lower = line.lowercase(Locale.US)

    if (line.startsWith(PROG_PREFIX)) {
      val parts = line.removePrefix(PROG_PREFIX).split("|")
      if (parts.size >= 6) {
        val pctRaw = parts[0].replace("%", "").trim().toDoubleOrNull()
        val dlBytes = parts[1].trim().toDoubleOrNull()?.toLong() ?: 0L
        val totalExact = parts[2].trim().toDoubleOrNull()?.toLong() ?: 0L
        val totalEst = parts[3].trim().toDoubleOrNull()?.toLong() ?: 0L
        val totalBytes = if (totalExact > 0) totalExact else totalEst
        val speedBps = parts[4].trim().toDoubleOrNull() ?: 0.0
        val etaSec = parts[5].trim().toDoubleOrNull() ?: reportedEta.toDouble()
        val pct = when {
          pctRaw != null && pctRaw.isFinite() -> pctRaw.coerceIn(0.0, 100.0)
          totalBytes > 0 -> ((dlBytes.toDouble() / totalBytes.toDouble()) * 100.0).coerceIn(0.0, 100.0)
          reportedProgress >= 0f -> reportedProgress.toDouble().coerceIn(0.0, 100.0)
          else -> -1.0
        }
        val speedText = if (speedBps > 0) formatBytesPerSec(speedBps) else null
        emitProgressEvent(
          taskId = taskId,
          progress = pct,
          etaInSeconds = if (etaSec > 0) etaSec else -1.0,
          bytesDownloaded = dlBytes,
          bytesTotal = totalBytes,
          speedText = speedText,
          phase = "downloading",
          line = line,
        )
        return
      }
    }

    if (lower.contains("[merger]") || lower.contains("merging formats")) {
      emitProgressEvent(taskId, 99.0, -1.0, 0L, 0L, null, "merging", line)
      return
    }
    if (lower.contains("[extractaudio]") || lower.contains("extracting audio")) {
      emitProgressEvent(taskId, 99.0, -1.0, 0L, 0L, null, "converting", line)
      return
    }

    val ariaMatcher = ARIA_PROG_RE.matcher(line)
    if (ariaMatcher.find()) {
      val dlBytes = parseSizeToBytes(ariaMatcher.group(1), ariaMatcher.group(2))
      val totalBytes = parseSizeToBytes(ariaMatcher.group(3), ariaMatcher.group(4))
      val pct = ariaMatcher.group(5)?.toDoubleOrNull()?.coerceIn(0.0, 100.0)
        ?: if (totalBytes > 0) (dlBytes.toDouble() / totalBytes) * 100.0 else -1.0
      val rawSpeed = ariaMatcher.group(6)?.replace("i", "", ignoreCase = true)
      val speedText = if (!rawSpeed.isNullOrBlank()) "$rawSpeed/s" else null
      emitProgressEvent(
        taskId = taskId,
        progress = pct,
        etaInSeconds = reportedEta.toDouble(),
        bytesDownloaded = dlBytes,
        bytesTotal = totalBytes,
        speedText = speedText,
        phase = "downloading",
        line = line,
      )
      return
    }

    val ytMatcher = YTDLP_PROG_RE.matcher(line)
    if (ytMatcher.find()) {
      val pct = ytMatcher.group(1)?.toDoubleOrNull()?.coerceIn(0.0, 100.0) ?: reportedProgress.toDouble()
      val totalBytes = parseSizeToBytes(ytMatcher.group(2), ytMatcher.group(3))
      val dlBytes = if (totalBytes > 0 && pct >= 0) (totalBytes * (pct / 100.0)).toLong() else 0L
      val speedText = ytMatcher.group(4)?.replace("i", "", ignoreCase = true)
      emitProgressEvent(
        taskId = taskId,
        progress = pct,
        etaInSeconds = reportedEta.toDouble(),
        bytesDownloaded = dlBytes,
        bytesTotal = totalBytes,
        speedText = speedText,
        phase = "downloading",
        line = line,
      )
      return
    }

    if (reportedProgress >= 0f || lower.contains("[download]")) {
      val phase = if (lower.contains("destination:") || reportedProgress >= 0f) "downloading" else "preparing"
      emitProgressEvent(
        taskId = taskId,
        progress = reportedProgress.toDouble(),
        etaInSeconds = reportedEta.toDouble(),
        bytesDownloaded = 0L,
        bytesTotal = 0L,
        speedText = null,
        phase = phase,
        line = line,
      )
    }
  }

  private fun jsonHeadersToMap(obj: JSONObject?): WritableMap {
    val map = Arguments.createMap()
    if (obj == null) return map
    val keys = obj.keys()
    while (keys.hasNext()) {
      val k = keys.next()
      val v = obj.optString(k, "")
      if (v.isNotEmpty()) {
        map.putString(k, v)
      }
    }
    return map
  }

  private fun pushFormatsFromObject(obj: JSONObject, result: WritableArray, prefix: String) {
    val arr: JSONArray? = obj.optJSONArray("formats")
    var addedForObj = 0

    if (arr != null && arr.length() > 0) {
      for (i in 0 until arr.length()) {
        val f = arr.optJSONObject(i) ?: continue
        val url = f.optString("url", "")
        val protocol = f.optString("protocol", "")
        if (url.isEmpty()) continue
        if (protocol.isNotEmpty() && protocol != "https" && protocol != "http" && !protocol.startsWith("m3u8")) {
          continue
        }

        val ext = f.optString("ext", "mp4").lowercase(Locale.US)
        val vcodec = f.optString("vcodec", "none")
        val acodec = f.optString("acodec", "none")
        val hasVideo = vcodec.isNotEmpty() && vcodec != "none"
        val hasAudio = acodec.isNotEmpty() && acodec != "none"
        val isImage = !hasVideo && !hasAudio && IMAGE_EXTS.contains(ext)
        if (!hasVideo && !hasAudio && !isImage) continue

        val fmtMap = Arguments.createMap().apply {
          putString("format_id", "$prefix${f.optString("format_id", "f$i")}")
          putString("url", url)
          putString("ext", ext)
          if (f.has("height") && !f.isNull("height")) putInt("height", f.optInt("height")) else putNull("height")
          val size = when {
            f.has("filesize") && !f.isNull("filesize") -> f.optLong("filesize")
            f.has("filesize_approx") && !f.isNull("filesize_approx") -> f.optLong("filesize_approx")
            else -> -1L
          }
          if (size > 0) putDouble("filesize", size.toDouble()) else putNull("filesize")
          putBoolean("has_video", hasVideo)
          putBoolean("has_audio", hasAudio)
          putBoolean("is_image", isImage)
          if (f.has("abr") && !f.isNull("abr")) putDouble("abr", f.optDouble("abr")) else putNull("abr")
          if (f.has("tbr") && !f.isNull("tbr")) putDouble("tbr", f.optDouble("tbr")) else putNull("tbr")
          if (f.has("fps") && !f.isNull("fps")) putDouble("fps", f.optDouble("fps")) else putNull("fps")
          if (f.has("vcodec") && !f.isNull("vcodec") && vcodec != "none") putString("vcodec", vcodec) else putNull("vcodec")
          if (f.has("acodec") && !f.isNull("acodec") && acodec != "none") putString("acodec", acodec) else putNull("acodec")
          if (f.has("format_note") && !f.isNull("format_note")) putString("note", f.optString("format_note")) else putNull("note")
          putMap("headers", jsonHeadersToMap(f.optJSONObject("http_headers")))
        }
        result.pushMap(fmtMap)
        addedForObj += 1
      }
    }

    if (addedForObj == 0 && obj.has("url") && !obj.isNull("url")) {
      val singleUrl = obj.optString("url", "")
      if (singleUrl.isNotEmpty()) {
        val ext = obj.optString("ext", "mp4").lowercase(Locale.US)
        val isImage = IMAGE_EXTS.contains(ext)
        val fmtMap = Arguments.createMap().apply {
          putString("format_id", if (prefix.isEmpty()) "single" else "${prefix}single")
          putString("url", singleUrl)
          putString("ext", ext)
          if (obj.has("height") && !obj.isNull("height")) putInt("height", obj.optInt("height")) else putNull("height")
          val size = when {
            obj.has("filesize") && !obj.isNull("filesize") -> obj.optLong("filesize")
            obj.has("filesize_approx") && !obj.isNull("filesize_approx") -> obj.optLong("filesize_approx")
            else -> -1L
          }
          if (size > 0) putDouble("filesize", size.toDouble()) else putNull("filesize")
          putBoolean("has_video", !isImage)
          putBoolean("has_audio", !isImage)
          putBoolean("is_image", isImage)
          putNull("note")
          putMap("headers", jsonHeadersToMap(obj.optJSONObject("http_headers")))
        }
        result.pushMap(fmtMap)
      }
    }
  }

  private fun parseFormats(info: JSONObject): WritableArray {
    val result = Arguments.createArray()
    pushFormatsFromObject(info, result, "")

    // Support carousel posts (e.g. Instagram multi-photo / multi-video posts) stored under `entries`.
    if (result.size() == 0) {
      val entries = info.optJSONArray("entries")
      if (entries != null && entries.length() > 0) {
        for (idx in 0 until entries.length()) {
          val entry = entries.optJSONObject(idx) ?: continue
          pushFormatsFromObject(entry, result, "e${idx + 1}_")
        }
      }
    }
    return result
  }

  private fun buildDownloadRequest(
    safeUrl: String,
    outputTemplate: String,
    formatSelector: String?,
    isAudioOnly: Boolean,
    audioFormat: String?,
    useAria2c: Boolean,
    cookiesFile: File?,
    overrideFormat: String? = null,
  ): YoutubeDLRequest {
    return YoutubeDLRequest(safeUrl).apply {
      addOption("-o", outputTemplate)
      addOption("--no-playlist")
      addOption("--no-warnings")
      addOption("--no-mtime")
      addOption("--newline")
      addOption("--socket-timeout", "20")
      addOption("--concurrent-fragments", "16")
      addOption("--http-chunk-size", "10M")
      addOption("--buffer-size", "128K")
      addOption("--no-check-formats")
      addOption("--fragment-retries", "2")
      if (cookiesFile != null && cookiesFile.exists()) {
        addOption("--cookies", cookiesFile.absolutePath)
      }

      if (useAria2c) {
        // Restore proven v1.0.3 turbo aria2c speed on http/https (leaves m3u8/HLS to native fragment engine).
        addOption("--downloader", "http:libaria2c.so")
        addOption("--downloader", "https:libaria2c.so")
        addOption(
          "--downloader-args",
          "aria2c:-x 16 -s 16 -j 16 -k 1M --file-allocation=none --max-connection-per-server=16 --min-split-size=1M --summary-interval=1 --console-log-level=notice --show-console-readout=true --enable-color=false",
        )
      }

      if (isAudioOnly) {
        val targetAudio = audioFormat?.lowercase(Locale.US) ?: "mp3"
        val audioSel = overrideFormat ?: formatSelector?.takeIf { it.isNotBlank() } ?: "bestaudio/best"
        addOption("-f", audioSel)
        when (targetAudio) {
          "mp3" -> {
            addOption("-x")
            addOption("--audio-format", "mp3")
            addOption("--audio-quality", "192K")
          }
          "original" -> {}
          else -> {
            addOption("-x")
            addOption("--audio-format", targetAudio)
          }
        }
      } else {
        val selector = overrideFormat ?: formatSelector?.takeIf { it.isNotBlank() } ?: "bv*[height<=1080]+ba/b[height<=1080]/b"
        addOption("-f", selector)
        addOption("--merge-output-format", "mp4")
      }
    }
  }

  @ReactMethod
  fun addListener(eventName: String) {
    // Required for RN NativeEventEmitter
  }

  @ReactMethod
  fun removeListeners(count: Int) {
    // Required for RN NativeEventEmitter
  }

  @ReactMethod
  fun init(promise: Promise) {
    executor.execute {
      try {
        ensureInitialized()
        promise.resolve(true)
      } catch (e: Exception) {
        promise.reject("YTDLP_INIT_ERROR", e.message ?: "Failed to initialize on-device extractor.", e)
      }
    }
  }

  @ReactMethod
  fun getVersion(promise: Promise) {
    executor.execute {
      try {
        ensureInitialized()
        promise.resolve(YoutubeDL.getInstance().version(reactContext.applicationContext))
      } catch (_: Exception) {
        promise.resolve(null)
      }
    }
  }

  @ReactMethod
  fun updateYoutubeDL(channel: String?, promise: Promise) {
    executor.execute {
      try {
        ensureInitialized()
        val updateChannel = when (channel?.lowercase(Locale.US)) {
          "nightly" -> UpdateChannel.NIGHTLY
          "master" -> UpdateChannel.MASTER
          else -> UpdateChannel.STABLE
        }
        val status = YoutubeDL.getInstance().updateYoutubeDL(reactContext.applicationContext, updateChannel)
        promise.resolve(status?.name ?: "DONE")
      } catch (e: Exception) {
        promise.reject("YTDLP_UPDATE_ERROR", e.message ?: "Could not update extractor.", e)
      }
    }
  }

  @ReactMethod
  fun getCookieHeaderForUrl(url: String, promise: Promise) {
    executor.execute {
      try {
        promise.resolve(getCookieStringForUrl(url))
      } catch (_: Exception) {
        promise.resolve(null)
      }
    }
  }

  @ReactMethod
  fun clearExtractCache(promise: Promise) {
    executor.execute {
      try {
        getInfoCacheDir().listFiles()?.forEach { it.delete() }
        promise.resolve(true)
      } catch (_: Exception) {
        promise.resolve(false)
      }
    }
  }

  @ReactMethod
  fun clearBrowserCookies(promise: Promise) {
    executor.execute {
      try {
        CookieManager.getInstance().removeAllCookies(null)
        CookieManager.getInstance().flush()
        promise.resolve(true)
      } catch (_: Exception) {
        promise.resolve(false)
      }
    }
  }

  @ReactMethod
  fun cancelExtracts(promise: Promise) {
    executor.execute {
      cancelActiveExtractsInternal()
      promise.resolve(true)
    }
  }

  @ReactMethod
  fun extract(url: String, promise: Promise) {
    executor.execute {
      val extractId = "extract_${sha256Hex(url).take(12)}_${System.currentTimeMillis()}"
      var cookiesFile: File? = null
      try {
        var safeUrl = validateHttpUrl(url)
        ensureInitialized()
        activeExtractIds.add(extractId)

        // Resolve mobile app `/share/` redirects (Instagram / Facebook / TikTok short links) so shortcode matching works!
        val lowerInit = safeUrl.lowercase(Locale.US)
        if (
          lowerInit.contains("/share/") ||
          lowerInit.contains("vm.tiktok.com") ||
          lowerInit.contains("vt.tiktok.com") ||
          lowerInit.contains("tiktok.com/t/") ||
          lowerInit.contains("fb.watch/")
        ) {
          safeUrl = resolveRedirectUrl(safeUrl)
        }

        val isInsta = isInstagramUrl(safeUrl)
        val isFb = isFacebookUrl(safeUrl)
        val isYt = isYouTubeUrl(safeUrl)
        val rawCookies = getCookieStringForUrl(safeUrl)
        val isAuthed = hasAuthCookieForUrl(safeUrl, rawCookies)
        val authCookie = if (isAuthed) rawCookies else null
        cookiesFile = writeTempNetscapeCookiesFile(safeUrl)

        val runInstagramFallbacks = {
          extractInstagramEmbed(safeUrl, authCookie)
            ?: extractInstagramFallbackFromHtml(safeUrl, authCookie)
        }

        // For Instagram photo/carousel posts (`/p/`, `/tv/`), try the fast public embed endpoint FIRST (< 1s, zero Python!).
        if (isInsta && (safeUrl.lowercase(Locale.US).contains("/p/") || safeUrl.lowercase(Locale.US).contains("/tv/"))) {
          val fastEmbed = extractInstagramEmbed(safeUrl, authCookie)
          if (fastEmbed != null) {
            promise.resolve(fastEmbed)
            return@execute
          }
        }

        val request = YoutubeDLRequest(safeUrl).apply {
          addOption("--dump-single-json")
          addOption("--skip-download")
          if (!isInsta) {
            addOption("--no-playlist")
          }
          addOption("--no-warnings")
          addOption("--no-progress")
          addOption("--no-check-formats")
          addOption("--no-write-subs")
          addOption("--no-write-auto-subs")
          addOption("--no-write-thumbnail")
          addOption("--no-write-info-json")
          addOption("--no-write-comments")
          addOption("--socket-timeout", "10")
          addOption("--extractor-retries", "1")
          if (isYt) {
            addOption("--extractor-args", "youtube:skip=translated_subs")
          }
          if (cookiesFile != null && cookiesFile!!.exists()) {
            addOption("--cookies", cookiesFile!!.absolutePath)
          }
        }

        val response = try {
          YoutubeDL.getInstance().execute(request, extractId)
        } catch (ytErr: Exception) {
          val msg = ytErr.message?.lowercase(Locale.US).orEmpty()
          // Only if YouTube explicitly asks "not a bot" AND user signed into YouTube in Browser, retry with their cookies.
          if (isYt && (msg.contains("not a bot") || msg.contains("sign in to confirm"))) {
            if (hasAuthCookieForYouTube(rawCookies) && rawCookies != null) {
              val ytCookieFile = writeRawNetscapeCookiesFile(safeUrl, rawCookies)
              if (ytCookieFile != null) {
                try {
                  cookiesFile?.delete()
                  cookiesFile = ytCookieFile
                  val authReq = YoutubeDLRequest(safeUrl).apply {
                    addOption("--dump-single-json")
                    addOption("--skip-download")
                    addOption("--no-playlist")
                    addOption("--no-warnings")
                    addOption("--no-progress")
                    addOption("--no-check-formats")
                    addOption("--cookies", ytCookieFile.absolutePath)
                  }
                  YoutubeDL.getInstance().execute(authReq, extractId)
                } catch (_: Exception) {
                  throw RuntimeException(
                    "YouTube asked to verify you're not a bot on this network. Open YouTube in the Browser tab and sign in, or switch Wi-Fi / mobile data.",
                    ytErr,
                  )
                }
              } else {
                throw ytErr
              }
            } else {
              throw RuntimeException(
                "YouTube asked to verify you're not a bot on this network. Open YouTube in the Browser tab and sign in, or switch Wi-Fi / mobile data.",
                ytErr,
              )
            }
          } else if (isInsta) {
            val fallback = runInstagramFallbacks()
            if (fallback != null) {
              promise.resolve(fallback)
              return@execute
            }
            val looksPrivate =
              msg.contains("private") ||
              msg.contains("this account is private") ||
              msg.contains("follow this account")
            val looksLoginGate =
              msg.contains("login required") ||
              msg.contains("requested content is not available") ||
              msg.contains("empty media")
            if (looksPrivate || (looksLoginGate && !isAuthed)) {
              val hint = if (isAuthed) {
                "Could not access this Instagram post. Make sure your logged-in account follows this private profile."
              } else {
                "This Instagram post is private or requires login. Open Instagram in the Browser tab to log in if it's private, then try again."
              }
              throw RuntimeException(hint, ytErr)
            }
            throw RuntimeException("Could not load this Instagram post. Open it in the Browser tab and tap Save.", ytErr)
          } else if (isFb) {
            val fbFallback = extractFacebookFallbackFromHtml(safeUrl, authCookie)
            if (fbFallback != null) {
              promise.resolve(fbFallback)
              return@execute
            }
            throw ytErr
          } else {
            throw ytErr
          }
        }

        val rawJson = response.out.trim()
        val jsonStart = rawJson.indexOf('{')
        if (jsonStart < 0) {
          if (isInsta) {
            val fallback = runInstagramFallbacks()
            if (fallback != null) {
              promise.resolve(fallback)
              return@execute
            }
          }
          if (isFb) {
            val fbFallback = extractFacebookFallbackFromHtml(safeUrl, authCookie)
            if (fbFallback != null) {
              promise.resolve(fbFallback)
              return@execute
            }
          }
          throw RuntimeException("No video metadata returned for this link.")
        }
        val cleanJson = rawJson.substring(jsonStart)
        val info = JSONObject(cleanJson)
        val parsedFormats = parseFormats(info)

        if (parsedFormats.size() == 0 && isInsta) {
          val fallback = runInstagramFallbacks()
          if (fallback != null) {
            promise.resolve(fallback)
            return@execute
          }
        }
        if (parsedFormats.size() == 0 && isFb) {
          val fbFallback = extractFacebookFallbackFromHtml(safeUrl, authCookie)
          if (fbFallback != null) {
            promise.resolve(fbFallback)
            return@execute
          }
        }

        val out = Arguments.createMap().apply {
          if (info.has("title") && !info.isNull("title")) putString("title", info.optString("title")) else putNull("title")
          if (info.has("thumbnail") && !info.isNull("thumbnail")) putString("thumbnail", info.optString("thumbnail")) else putNull("thumbnail")
          if (info.has("duration") && !info.isNull("duration")) putDouble("duration", info.optDouble("duration")) else putNull("duration")
          if (info.has("uploader") && !info.isNull("uploader")) putString("uploader", info.optString("uploader")) else putNull("uploader")
          putBoolean("ip_locked", false)
          putArray("formats", parsedFormats)
        }
        promise.resolve(out)
      } catch (e: Exception) {
        promise.reject("YTDLP_EXTRACT_ERROR", (e.message ?: "Could not extract video info.").take(300), e)
      } finally {
        activeExtractIds.remove(extractId)
        try {
          cookiesFile?.delete()
        } catch (_: Exception) {
        }
      }
    }
  }

  @ReactMethod
  fun download(
    url: String,
    formatSelector: String?,
    outputDir: String,
    baseFileName: String,
    taskId: String,
    isAudioOnly: Boolean,
    audioFormat: String?,
    promise: Promise,
  ) {
    executor.execute {
      var cookiesFile: File? = null
      try {
        val safeUrl = validateHttpUrl(url)
        ensureInitialized()
        // Kill any competing background extract so this download gets full CPU & network immediately.
        cancelActiveExtractsInternal()

        val isYt = isYouTubeUrl(safeUrl)
        val isTt = isTikTokUrl(safeUrl)
        cookiesFile = writeTempNetscapeCookiesFile(safeUrl)

        emitProgressEvent(
          taskId = taskId,
          progress = -1.0,
          etaInSeconds = -1.0,
          bytesDownloaded = 0L,
          bytesTotal = 0L,
          speedText = null,
          phase = "preparing",
          line = "Fetching stream…",
        )

        val cleanDir = outputDir.removePrefix("file://").trimEnd('/')
        val dirFile = File(cleanDir)
        if (!dirFile.exists()) {
          dirFile.mkdirs()
        }

        val safeBase = baseFileName.replace(Regex("[^\\w\\-]+"), "_").trim('_').take(60).ifEmpty { "video" }
        val outputTemplate = "$cleanDir/$safeBase.%(ext)s"

        // Proven v1.0.3 turbo mode: use aria2c on http/https (except TikTok where native yt-dlp avoids CDN 403).
        val preferAria2c = aria2cAvailable && !isTt
        val rawCookies = getCookieStringForUrl(safeUrl)

        val runOnce = { useAria: Boolean, ckFile: File?, overrideFmt: String? ->
          val req = buildDownloadRequest(
            safeUrl = safeUrl,
            outputTemplate = outputTemplate,
            formatSelector = formatSelector,
            isAudioOnly = isAudioOnly,
            audioFormat = audioFormat,
            useAria2c = useAria,
            cookiesFile = ckFile,
            overrideFormat = overrideFmt,
          )
          YoutubeDL.getInstance().execute(req, taskId) { progress, etaInSeconds, line ->
            parseAndEmitProgress(taskId, progress, etaInSeconds, line)
          }
        }

        val isCancelledErr = { err: Exception ->
          val m = err.message?.lowercase(Locale.US).orEmpty()
          m.contains("cancel") || m.contains("destroy") || m.contains("interrupted")
        }

        try {
          runOnce(preferAria2c, cookiesFile, null)
        } catch (firstErr: Exception) {
          if (isCancelledErr(firstErr)) throw firstErr
          val msg = firstErr.message?.lowercase(Locale.US).orEmpty()

          if (isYt && (msg.contains("not a bot") || msg.contains("sign in to confirm")) && hasAuthCookieForYouTube(rawCookies) && rawCookies != null) {
            val ytCookieFile = writeRawNetscapeCookiesFile(safeUrl, rawCookies)
            if (ytCookieFile != null) {
              cookiesFile?.delete()
              cookiesFile = ytCookieFile
              emitProgressEvent(taskId, -1.0, -1.0, 0L, 0L, null, "preparing", "Retrying with sign-in…")
              runOnce(false, ytCookieFile, null)
            } else {
              throw firstErr
            }
          } else if (preferAria2c) {
            val h = extractHeightHint(formatSelector)
            val fallbackFmt = if (isYt && (msg.contains("403") || msg.contains("forbidden"))) {
              if (isAudioOnly) "bestaudio/best"
              else if (h != null) "bv*[height<=$h]+ba/b[height<=$h]/b"
              else "bv*[height<=1080]+ba/b[height<=1080]/b"
            } else {
              null
            }
            emitProgressEvent(taskId, -1.0, -1.0, 0L, 0L, null, "preparing", "Retrying download…")
            runOnce(false, cookiesFile, fallbackFmt)
          } else if (isYt && (msg.contains("403") || msg.contains("forbidden"))) {
            val h = extractHeightHint(formatSelector)
            val fallbackFmt = if (isAudioOnly) "bestaudio/best"
            else if (h != null) "bv*[height<=$h]+ba/b[height<=$h]/b"
            else "bv*[height<=1080]+ba/b[height<=1080]/b"
            emitProgressEvent(taskId, -1.0, -1.0, 0L, 0L, null, "preparing", "Retrying stream…")
            runOnce(false, cookiesFile, fallbackFmt)
          } else {
            throw firstErr
          }
        }

        val preferredExt = if (isAudioOnly) {
          when (audioFormat?.lowercase(Locale.US)) {
            "mp3" -> ".mp3"
            "m4a" -> ".m4a"
            "webm" -> ".webm"
            "opus" -> ".opus"
            else -> ""
          }
        } else {
          ".mp4"
        }

        val candidates = dirFile.listFiles { file ->
          file.isFile &&
            file.name.startsWith("$safeBase.") &&
            !file.name.endsWith(".part") &&
            !file.name.endsWith(".ytdl") &&
            !file.name.endsWith(".temp")
        }?.sortedByDescending { it.lastModified() }.orEmpty()

        val outputFile = (if (preferredExt.isNotEmpty()) {
          candidates.firstOrNull { it.name.lowercase(Locale.US).endsWith(preferredExt) }
        } else null)
          ?: candidates.firstOrNull()
          ?: throw RuntimeException("Download finished, but no output file was created.")

        val result = Arguments.createMap().apply {
          putString("filePath", outputFile.absolutePath)
          putString("fileName", outputFile.name)
          putDouble("fileSize", outputFile.length().toDouble())
        }
        promise.resolve(result)
      } catch (e: Exception) {
        val rawMsg = e.message ?: "On-device download failed."
        val lower = rawMsg.lowercase(Locale.US)
        val friendly = if (
          isInstagramUrl(url) &&
          (lower.contains("private") || lower.contains("login required"))
        ) {
          "This Instagram post is private. Please log in to Instagram in the Browser tab with an account that follows this profile to continue."
        } else {
          rawMsg
        }
        promise.reject("YTDLP_DOWNLOAD_ERROR", friendly.take(300), e)
      } finally {
        try {
          cookiesFile?.delete()
        } catch (_: Exception) {
        }
      }
    }
  }

  @ReactMethod
  fun saveToDeviceStorage(filePath: String, fileName: String, mimeType: String?, promise: Promise) {
    executor.execute {
      try {
        val cleanPath = filePath.removePrefix("file://")
        val srcFile = File(cleanPath)
        if (!srcFile.exists()) {
          throw RuntimeException("Downloaded file does not exist.")
        }

        val safeMime = mimeType?.takeIf { it.isNotBlank() } ?: "application/octet-stream"
        val lowerMime = safeMime.lowercase(Locale.US)
        val safeName = fileName.ifBlank { srcFile.name }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          val resolver = reactContext.contentResolver
          val (collection, relativeDir, label) = when {
            lowerMime.startsWith("video/") -> Triple(
              MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY),
              "${Environment.DIRECTORY_MOVIES}/SaverApp",
              "Movies/SaverApp",
            )
            lowerMime.startsWith("audio/") -> Triple(
              MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY),
              "${Environment.DIRECTORY_MUSIC}/SaverApp",
              "Music/SaverApp",
            )
            lowerMime.startsWith("image/") -> Triple(
              MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY),
              "${Environment.DIRECTORY_PICTURES}/SaverApp",
              "Pictures/SaverApp",
            )
            else -> Triple(
              MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY),
              "${Environment.DIRECTORY_DOWNLOADS}/SaverApp",
              "Downloads/SaverApp",
            )
          }

          val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, safeName)
            put(MediaStore.MediaColumns.MIME_TYPE, safeMime)
            put(MediaStore.MediaColumns.RELATIVE_PATH, relativeDir)
            put(MediaStore.MediaColumns.IS_PENDING, 1)
          }

          val uri = resolver.insert(collection, values)
            ?: throw RuntimeException("Could not create MediaStore entry.")

          try {
            resolver.openOutputStream(uri)?.use { out ->
              FileInputStream(srcFile).use { input ->
                input.copyTo(out, bufferSize = 64 * 1024)
              }
            } ?: throw RuntimeException("Could not open MediaStore output stream.")

            val done = ContentValues().apply {
              put(MediaStore.MediaColumns.IS_PENDING, 0)
            }
            resolver.update(uri, done, null, null)
          } catch (copyErr: Exception) {
            resolver.delete(uri, null, null)
            throw copyErr
          }

          val res = Arguments.createMap().apply {
            putString("uri", uri.toString())
            putString("displayPath", "$label/$safeName")
          }
          promise.resolve(res)
        } else {
          val dir = when {
            lowerMime.startsWith("video/") -> Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MOVIES)
            lowerMime.startsWith("audio/") -> Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MUSIC)
            lowerMime.startsWith("image/") -> Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES)
            else -> Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
          }
          val appDir = File(dir, "SaverApp")
          if (!appDir.exists()) appDir.mkdirs()
          val dst = File(appDir, safeName)
          FileInputStream(srcFile).use { input ->
            FileOutputStream(dst).use { out ->
              input.copyTo(out, bufferSize = 64 * 1024)
            }
          }
          MediaScannerConnection.scanFile(
            reactContext.applicationContext,
            arrayOf(dst.absolutePath),
            arrayOf(safeMime),
            null,
          )
          val res = Arguments.createMap().apply {
            putString("uri", Uri.fromFile(dst).toString())
            putString("displayPath", dst.absolutePath)
          }
          promise.resolve(res)
        }
      } catch (e: Exception) {
        promise.reject("MEDIA_SAVE_ERROR", e.message ?: "Failed to save to device.", e)
      }
    }
  }

  @ReactMethod
  fun getMediaMetadata(filePath: String, promise: Promise) {
    executor.execute {
      val retriever = MediaMetadataRetriever()
      try {
        val cleanPath = filePath.removePrefix("file://")
        val file = File(cleanPath)
        if (!file.exists()) {
          promise.resolve(null)
          return@execute
        }
        retriever.setDataSource(cleanPath)
        val durationMs = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
        val width = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
        val height = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0

        var thumbUri: String? = null
        val frame = try {
          val atUs = if (durationMs > 2000L) 1_000_000L else 0L
          retriever.getFrameAtTime(atUs, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
        } catch (_: Exception) {
          null
        }
        if (frame != null) {
          val thumbsDir = File(reactContext.cacheDir, "media_thumbs")
          if (!thumbsDir.exists()) thumbsDir.mkdirs()
          val outFile = File(thumbsDir, "thumb_${sha256Hex(cleanPath).take(16)}.jpg")
          FileOutputStream(outFile).use { fos ->
            frame.compress(Bitmap.CompressFormat.JPEG, 78, fos)
          }
          frame.recycle()
          thumbUri = "file://${outFile.absolutePath}"
        }

        val out = Arguments.createMap().apply {
          if (thumbUri != null) putString("thumbnailUri", thumbUri) else putNull("thumbnailUri")
          putDouble("durationMs", durationMs.toDouble())
          putInt("width", width)
          putInt("height", height)
        }
        promise.resolve(out)
      } catch (_: Exception) {
        promise.resolve(null)
      } finally {
        try {
          retriever.release()
        } catch (_: Exception) {
        }
      }
    }
  }

  @ReactMethod
  fun openInAppPlayer(
    filePath: String,
    title: String?,
    mimeType: String?,
    thumbnailPath: String?,
    isDark: Boolean,
    promise: Promise,
  ) {
    val act = reactContext.currentActivity
    if (act == null) {
      promise.reject("NO_ACTIVITY", "Unable to open player right now.")
      return
    }
    act.runOnUiThread {
      try {
        val intent = Intent(act, MediaPlayerActivity::class.java).apply {
          putExtra(MediaPlayerActivity.EXTRA_FILE_PATH, filePath)
          putExtra(MediaPlayerActivity.EXTRA_TITLE, title ?: File(filePath).name)
          putExtra(MediaPlayerActivity.EXTRA_MIME_TYPE, mimeType ?: "")
          putExtra(MediaPlayerActivity.EXTRA_THUMB_PATH, thumbnailPath ?: "")
          putExtra(MediaPlayerActivity.EXTRA_IS_DARK, isDark)
        }
        act.startActivity(intent)
        promise.resolve(true)
      } catch (e: Exception) {
        promise.reject("PLAYER_ERROR", e.message ?: "Failed to open in-app player.", e)
      }
    }
  }

  @ReactMethod
  fun cancel(taskId: String, promise: Promise) {
    executor.execute {
      try {
        val destroyed = YoutubeDL.getInstance().destroyProcessById(taskId)
        promise.resolve(destroyed)
      } catch (_: Exception) {
        promise.resolve(false)
      }
    }
  }

  override fun invalidate() {
    cancelActiveExtractsInternal()
    executor.shutdownNow()
    super.invalidate()
  }
}
