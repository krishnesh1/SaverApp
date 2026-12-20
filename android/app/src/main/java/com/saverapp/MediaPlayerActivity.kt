package com.saverapp

import android.app.Activity
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Typeface
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Bundle
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.MediaController
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.VideoView
import java.io.File

class MediaPlayerActivity : Activity() {

  private var videoView: VideoView? = null
  private var mediaController: MediaController? = null
  private var lastPosition = 0

  companion object {
    const val EXTRA_FILE_PATH = "filePath"
    const val EXTRA_TITLE = "title"
    const val EXTRA_MIME_TYPE = "mimeType"
    const val EXTRA_THUMB_PATH = "thumbnailPath"
    const val EXTRA_IS_DARK = "isDark"
    private const val STATE_POS = "state_pos"
  }

  private fun dp(value: Int): Int =
    TypedValue.applyDimension(
      TypedValue.COMPLEX_UNIT_DIP,
      value.toFloat(),
      resources.displayMetrics,
    ).toInt()

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)

    val filePath = intent.getStringExtra(EXTRA_FILE_PATH)?.removePrefix("file://").orEmpty()
    val title = intent.getStringExtra(EXTRA_TITLE).orEmpty().ifBlank { File(filePath).name }
    val mimeType = intent.getStringExtra(EXTRA_MIME_TYPE).orEmpty().lowercase()
    val thumbPath = intent.getStringExtra(EXTRA_THUMB_PATH)?.removePrefix("file://")
    val isDark = intent.getBooleanExtra(EXTRA_IS_DARK, true)
    val isAudio = mimeType.startsWith("audio/") ||
      listOf(".mp3", ".m4a", ".wav", ".ogg", ".opus", ".flac", ".aac")
        .any { filePath.lowercase().endsWith(it) }

    lastPosition = savedInstanceState?.getInt(STATE_POS, 0) ?: 0

    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

    val bgColor = if (isDark) Color.parseColor("#0b0f14") else Color.parseColor("#f4f6f9")
    val headerBg = if (isDark) Color.parseColor("#121821") else Color.parseColor("#ffffff")
    val textColor = if (isDark) Color.parseColor("#f8fafc") else Color.parseColor("#0f172a")
    val subColor = if (isDark) Color.parseColor("#94a3b8") else Color.parseColor("#64748b")
    val btnBg = if (isDark) Color.parseColor("#1e293b") else Color.parseColor("#e2e8f0")

    val root = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setBackgroundColor(if (isAudio) bgColor else Color.BLACK)
      layoutParams = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT,
        LinearLayout.LayoutParams.MATCH_PARENT,
      )
    }

    // Header bar
    val header = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setBackgroundColor(headerBg)
      setPadding(dp(12), dp(10), dp(12), dp(10))
      layoutParams = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT,
        LinearLayout.LayoutParams.WRAP_CONTENT,
      )
    }

    val backBtn = TextView(this).apply {
      text = "←"
      setTextColor(textColor)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 20f)
      typeface = Typeface.DEFAULT_BOLD
      gravity = Gravity.CENTER
      setBackgroundColor(btnBg)
      setPadding(dp(12), dp(4), dp(12), dp(6))
      setOnClickListener { finish() }
    }
    header.addView(backBtn)

    val titleCol = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
        leftMargin = dp(12)
      }
    }
    val titleView = TextView(this).apply {
      text = title
      setTextColor(textColor)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
      typeface = Typeface.DEFAULT_BOLD
      maxLines = 1
      ellipsize = TextUtils.TruncateAt.END
    }
    val subtitleView = TextView(this).apply {
      text = if (isAudio) "Audio Player · SaverApp" else "Video Player · SaverApp"
      setTextColor(subColor)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
    }
    titleCol.addView(titleView)
    titleCol.addView(subtitleView)
    header.addView(titleCol)
    root.addView(header)

    // Media stage
    val stage = FrameLayout(this).apply {
      layoutParams = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT,
        0,
        1f,
      )
      setBackgroundColor(if (isAudio) bgColor else Color.BLACK)
    }

    val spinner = ProgressBar(this).apply {
      layoutParams = FrameLayout.LayoutParams(dp(42), dp(42), Gravity.CENTER)
    }

    val errorView = TextView(this).apply {
      visibility = View.GONE
      setTextColor(Color.parseColor("#ef4444"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
      gravity = Gravity.CENTER
      setPadding(dp(24), dp(24), dp(24), dp(24))
      layoutParams = FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.MATCH_PARENT,
        FrameLayout.LayoutParams.WRAP_CONTENT,
        Gravity.CENTER,
      )
    }

    val targetFile = File(filePath)
    if (!targetFile.exists()) {
      errorView.text = "File not found on device.\n$filePath"
      errorView.visibility = View.VISIBLE
      stage.addView(errorView)
      root.addView(stage)
      setContentView(root)
      return
    }

    val vv = VideoView(this).apply {
      layoutParams = FrameLayout.LayoutParams(
        if (isAudio) 1 else FrameLayout.LayoutParams.MATCH_PARENT,
        if (isAudio) 1 else FrameLayout.LayoutParams.MATCH_PARENT,
        Gravity.CENTER,
      )
    }
    videoView = vv
    stage.addView(vv)

    if (isAudio) {
      val audioCard = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER
        setPadding(dp(24), dp(24), dp(24), dp(96))
        layoutParams = FrameLayout.LayoutParams(
          FrameLayout.LayoutParams.MATCH_PARENT,
          FrameLayout.LayoutParams.MATCH_PARENT,
          Gravity.CENTER,
        )
      }
      val art = ImageView(this).apply {
        scaleType = ImageView.ScaleType.CENTER_CROP
        layoutParams = LinearLayout.LayoutParams(dp(200), dp(200)).apply {
          bottomMargin = dp(20)
        }
        setBackgroundColor(if (isDark) Color.parseColor("#1e1b4b") else Color.parseColor("#e0e7ff"))
      }
      if (!thumbPath.isNullOrBlank() && File(thumbPath).exists()) {
        val bmp = BitmapFactory.decodeFile(thumbPath)
        if (bmp != null) art.setImageBitmap(bmp)
      } else {
        try {
          val mmr = MediaMetadataRetriever()
          mmr.setDataSource(filePath)
          val bytes = mmr.embeddedPicture
          mmr.release()
          if (bytes != null) {
            art.setImageBitmap(BitmapFactory.decodeByteArray(bytes, 0, bytes.size))
          }
        } catch (_: Exception) {
        }
      }
      val audioTitle = TextView(this).apply {
        text = title
        setTextColor(textColor)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
        typeface = Typeface.DEFAULT_BOLD
        gravity = Gravity.CENTER
        maxLines = 2
        ellipsize = TextUtils.TruncateAt.END
      }
      audioCard.addView(art)
      audioCard.addView(audioTitle)
      stage.addView(audioCard)
    }

    stage.addView(spinner)
    stage.addView(errorView)

    val mc = object : MediaController(this) {
      override fun hide() {
        if (isAudio) return
        super.hide()
      }
    }
    mc.setAnchorView(stage)
    mediaController = mc
    vv.setMediaController(mc)

    vv.setOnPreparedListener { mp ->
      spinner.visibility = View.GONE
      mp.isLooping = false
      if (lastPosition > 0) {
        vv.seekTo(lastPosition)
      }
      vv.start()
      mc.show(if (isAudio) 0 else 3500)
    }

    vv.setOnErrorListener { _, what, extra ->
      spinner.visibility = View.GONE
      errorView.text = "Unable to play this media file (code $what/$extra)."
      errorView.visibility = View.VISIBLE
      true
    }

    vv.setOnCompletionListener {
      mc.show(0)
    }

    stage.setOnClickListener {
      if (mc.isShowing && !isAudio) {
        mc.hide()
      } else {
        mc.show(if (isAudio) 0 else 3500)
      }
    }

    vv.setVideoURI(Uri.fromFile(targetFile))
    root.addView(stage)
    setContentView(root)
  }

  override fun onPause() {
    videoView?.let {
      lastPosition = it.currentPosition
      if (it.isPlaying) it.pause()
    }
    super.onPause()
  }

  override fun onSaveInstanceState(outState: Bundle) {
    outState.putInt(STATE_POS, videoView?.currentPosition ?: lastPosition)
    super.onSaveInstanceState(outState)
  }

  override fun onDestroy() {
    try {
      mediaController?.hide()
      videoView?.stopPlayback()
    } catch (_: Exception) {
    }
    super.onDestroy()
  }
}
