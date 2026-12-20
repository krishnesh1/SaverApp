import { validateUrl } from '../downloads/urlValidator';
import { type ExtractResult, serverDownloadUrl, serverHeaders } from './api';

export type Option = {
  key: string;
  kind: 'video' | 'audio' | 'image';
  label: string;
  sub?: string;
  ext: string;
  fromUrl: string;
  headers: Record<string, string>;
  /** Set when downloading via the on-device yt-dlp + FFmpeg engine. */
  onDevice?: {
    pageUrl: string;
    formatSelector: string;
    isAudioOnly?: boolean;
    audioFormat?: 'mp3' | 'm4a' | 'webm' | 'opus' | 'original';
  };
};

const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp', 'heic', 'gif']);

function isImageFormat(f: ExtractResult['formats'][number]): boolean {
  if (f.is_image) return true;
  if (!f.has_video && !f.has_audio) {
    const ext = (f.ext ?? '').toLowerCase();
    return IMAGE_EXTS.has(ext);
  }
  return false;
}

export function fmtSize(bytes: number): string {
  return bytes > 1048576
    ? `${(bytes / 1048576).toFixed(1)} MB`
    : `${Math.round(bytes / 1024)} KB`;
}

function qualityBadge(height: number, fps?: number | null): string {
  const fpsSuffix = fps && fps >= 50 ? `${Math.round(fps)}` : '';
  if (height >= 2160) return `${height}p${fpsSuffix} 4K`;
  if (height >= 1440) return `${height}p${fpsSuffix} 2K`;
  if (height >= 720) return `${height}p${fpsSuffix} HD`;
  return `${height}p${fpsSuffix}`;
}

function shortCodec(codec?: string | null): string | null {
  if (!codec || codec === 'none') return null;
  const c = codec.toLowerCase();
  if (c.startsWith('avc1') || c.includes('h264')) return 'H.264';
  if (c.startsWith('av01')) return 'AV1';
  if (c.startsWith('vp9') || c.startsWith('vp09')) return 'VP9';
  if (c.startsWith('hev1') || c.startsWith('hvc1')) return 'HEVC';
  if (c.startsWith('mp4a')) return 'AAC';
  if (c.includes('opus')) return 'OPUS';
  if (c.includes('vorbis')) return 'Vorbis';
  return codec.split('.')[0].toUpperCase();
}

function isYouTubeUrl(rawUrl: string): boolean {
  try {
    const h = new URL(rawUrl).hostname.toLowerCase();
    return h.includes('youtube.com') || h === 'youtu.be' || h.endsWith('.youtu.be');
  } catch {
    return false;
  }
}

/** Instant zero-wait preset buttons shown immediately so users never wait on extraction. */
export function buildQuickOptions(link: string, useOnDevice = false): Option[] {
  if (useOnDevice) {
    return [
      {
        key: 'quick-1080',
        kind: 'video',
        label: '1080p HD',
        sub: 'MP4 · Video + Audio',
        ext: 'mp4',
        fromUrl: link,
        headers: {},
        onDevice: {
          pageUrl: link,
          formatSelector: 'bv*[height<=1080][ext=mp4]+ba[ext=m4a]/bv*[height<=1080]+ba/b[height<=1080]/b',
        },
      },
      {
        key: 'quick-720',
        kind: 'video',
        label: '720p HD',
        sub: 'MP4 · Fast & crisp',
        ext: 'mp4',
        fromUrl: link,
        headers: {},
        onDevice: {
          pageUrl: link,
          formatSelector: 'bv*[height<=720][ext=mp4]+ba[ext=m4a]/bv*[height<=720]+ba/b[height<=720]/b',
        },
      },
      {
        key: 'quick-480',
        kind: 'video',
        label: '480p SD',
        sub: 'MP4 · Smaller size',
        ext: 'mp4',
        fromUrl: link,
        headers: {},
        onDevice: {
          pageUrl: link,
          formatSelector: 'bv*[height<=480][ext=mp4]+ba[ext=m4a]/bv*[height<=480]+ba/b[height<=480]/b',
        },
      },
      {
        key: 'quick-360',
        kind: 'video',
        label: '360p',
        sub: 'MP4 · Data saver',
        ext: 'mp4',
        fromUrl: link,
        headers: {},
        onDevice: {
          pageUrl: link,
          formatSelector: 'bv*[height<=360][ext=mp4]+ba[ext=m4a]/bv*[height<=360]+ba/b[height<=360]/b',
        },
      },
      {
        key: 'quick-mp3',
        kind: 'audio',
        label: 'MP3 Audio',
        sub: '192 kbps · Universal',
        ext: 'mp3',
        fromUrl: link,
        headers: {},
        onDevice: {
          pageUrl: link,
          formatSelector: 'bestaudio/best',
          isAudioOnly: true,
          audioFormat: 'mp3',
        },
      },
      {
        key: 'quick-m4a',
        kind: 'audio',
        label: 'M4A Audio',
        sub: 'Original · Fastest',
        ext: 'm4a',
        fromUrl: link,
        headers: {},
        onDevice: {
          pageUrl: link,
          formatSelector: 'bestaudio[ext=m4a]/bestaudio/best',
          isAudioOnly: true,
          audioFormat: 'original',
        },
      },
    ];
  }
  return [
    {
      key: 'quick-best',
      kind: 'video',
      label: 'Best MP4',
      sub: 'Up to 1080p',
      ext: 'mp4',
      fromUrl: serverDownloadUrl(link, 'best'),
      headers: serverHeaders,
    },
    {
      key: 'quick-mp3',
      kind: 'audio',
      label: 'MP3 Audio',
      sub: 'Server audio',
      ext: 'mp3',
      fromUrl: serverDownloadUrl(link, 'mp3'),
      headers: serverHeaders,
    },
  ];
}

export function buildOptions(
  link: string,
  data: ExtractResult,
  useOnDevice = false,
): Option[] {
  if (useOnDevice) {
    const opts: Option[] = [];
    const onYouTube = isYouTubeUrl(link);

    const imageFormats = data.formats.filter(isImageFormat);
    const hasVideoOrAudio = data.formats.some((f) => f.has_video || f.has_audio);

    // ---- IMAGE / PHOTO OPTIONS (Instagram photos & carousels) ----
    const seenImg = new Set<string>();
    imageFormats.forEach((f) => {
      if (!f.url || !f.url.startsWith('https://') || seenImg.has(f.url)) return;
      seenImg.add(f.url);
      const ext = (f.ext || 'jpg').toLowerCase();
      const idx = seenImg.size;
      opts.push({
        key: `img-${f.format_id}-${idx}`,
        kind: 'image',
        label: imageFormats.length > 1 ? `Photo ${idx} (${ext.toUpperCase()})` : `Original Photo (${ext.toUpperCase()})`,
        sub: f.filesize ? fmtSize(f.filesize) : 'Full resolution',
        ext,
        fromUrl: f.url,
        headers: f.headers ?? {},
      });
    });

    // For photo-only posts (e.g. Instagram photos), don't show bogus MP4/MP3 options.
    if (!hasVideoOrAudio && opts.length > 0) {
      return opts;
    }

    // Audio-only streams sorted best bitrate / size first.
    const audioStreams = data.formats
      .filter((f) => f.has_audio && !f.has_video)
      .sort((a, b) => (b.abr ?? b.tbr ?? 0) - (a.abr ?? a.tbr ?? 0) || (b.filesize ?? 0) - (a.filesize ?? 0));
    const bestAudio = audioStreams[0];
    const bestAudioSize = bestAudio?.filesize ?? 0;

    // ---- VIDEO OPTIONS (separate from Audio, original available qualities) ----
    opts.push({
      key: 'best',
      kind: 'video',
      label: 'Best Available MP4',
      sub: 'Auto highest quality + audio',
      ext: 'mp4',
      fromUrl: link,
      headers: {},
      onDevice: {
        pageUrl: link,
        formatSelector: 'bv*[ext=mp4]+ba[ext=m4a]/bv*+ba/b',
      },
    });

    // Deduplicate by (height, isHighFps) while preferring combined or larger/mp4 H.264 stream.
    const byVideoKey = new Map<
      string,
      {
        format: ExtractResult['formats'][number];
        size: number;
        isCombined: boolean;
        score: number;
      }
    >();

    for (const f of data.formats) {
      if (!f.has_video || !f.height || f.height <= 0) continue;
      const highFps = f.fps && f.fps >= 50 ? 1 : 0;
      const bucket = `${f.height}-${highFps}`;
      const isCombined = f.has_video && f.has_audio;
      const isMp4 = (f.ext ?? '').toLowerCase() === 'mp4';
      const isH264 = (f.vcodec ?? '').toLowerCase().startsWith('avc');
      const score = (isMp4 ? 20 : 0) + (isH264 ? 10 : 0) + (isCombined ? 5 : 0) + ((f.filesize ?? 0) > 0 ? 1 : 0);
      const existing = byVideoKey.get(bucket);
      if (!existing || score > existing.score || (score === existing.score && (f.filesize ?? 0) > existing.size)) {
        byVideoKey.set(bucket, {
          format: f,
          size: f.filesize ?? 0,
          isCombined,
          score,
        });
      }
    }

    const videoEntries = [...byVideoKey.values()].sort(
      (a, b) =>
        (b.format.height ?? 0) - (a.format.height ?? 0) ||
        (b.format.fps ?? 0) - (a.format.fps ?? 0),
    );

    for (const entry of videoEntries) {
      const f = entry.format;
      const h = f.height!;
      const estBytes = entry.size > 0 ? entry.size + (entry.isCombined ? 0 : bestAudioSize) : 0;
      const codec = shortCodec(f.vcodec);
      const parts: string[] = [];
      if (estBytes > 0) parts.push(`~${fmtSize(estBytes)}`);
      if (codec) parts.push(codec);
      parts.push(entry.isCombined ? 'Original' : 'Merged');

      const selector = entry.isCombined
        ? `${f.format_id}/bv*[height<=${h}]+ba/b[height<=${h}]/b`
        : `${f.format_id}+ba[ext=m4a]/${f.format_id}+ba/bv*[height<=${h}]+ba/b[height<=${h}]/b`;
      // For non-YouTube combined streams, download directly via native HTTP (no second Python launch!).
      const canDirectHttp =
        entry.isCombined && !onYouTube && typeof f.url === 'string' && f.url.startsWith('https://');

      opts.push({
        key: `v-${f.format_id}-${h}`,
        kind: 'video',
        label: `${qualityBadge(h, f.fps)} ${(f.ext && entry.isCombined ? f.ext : 'mp4').toUpperCase()}`,
        sub: parts.join(' · '),
        ext: entry.isCombined && f.ext ? f.ext.toLowerCase() : 'mp4',
        fromUrl: canDirectHttp ? f.url : link,
        headers: canDirectHttp ? f.headers ?? {} : {},
        onDevice: canDirectHttp
          ? undefined
          : {
              pageUrl: link,
              formatSelector: selector,
            },
      });
    }

    // ---- AUDIO OPTIONS (separate from Video, original streams + MP3 convert) ----
    const seenAudio = new Set<string>();
    for (const f of audioStreams) {
      const ext = (f.ext || 'm4a').toLowerCase();
      const abrRounded = f.abr ? Math.round(f.abr / 8) * 8 : f.tbr ? Math.round(f.tbr / 8) * 8 : 0;
      const bucket = `${ext}-${abrRounded}`;
      if (seenAudio.has(bucket)) continue;
      seenAudio.add(bucket);

      const bitrateText = f.abr
        ? `${Math.round(f.abr)} kbps`
        : f.tbr
          ? `${Math.round(f.tbr)} kbps`
          : null;
      const codec = shortCodec(f.acodec);
      const parts: string[] = [];
      if (f.filesize) parts.push(`~${fmtSize(f.filesize)}`);
      if (codec) parts.push(codec);
      parts.push('Original');

      const canDirectAudioHttp =
        !onYouTube && typeof f.url === 'string' && f.url.startsWith('https://');

      opts.push({
        key: `a-${f.format_id}`,
        kind: 'audio',
        label: `${ext.toUpperCase()}${bitrateText ? ` · ${bitrateText}` : ''}`,
        sub: parts.join(' · '),
        ext,
        fromUrl: canDirectAudioHttp ? f.url : link,
        headers: canDirectAudioHttp ? f.headers ?? {} : {},
        onDevice: canDirectAudioHttp
          ? undefined
          : {
              pageUrl: link,
              formatSelector: `${f.format_id}/bestaudio/best`,
              isAudioOnly: true,
              audioFormat: 'original',
            },
      });
    }

    // Always offer MP3 conversion option for universal playback.
    opts.push({
      key: 'mp3',
      kind: 'audio',
      label: 'MP3 · 192 kbps',
      sub: 'Converted on device (FFmpeg)',
      ext: 'mp3',
      fromUrl: link,
      headers: {},
      onDevice: {
        pageUrl: link,
        formatSelector: 'bestaudio/best',
        isAudioOnly: true,
        audioFormat: 'mp3',
      },
    });

    return opts;
  }

  const opts: Option[] = [
    {
      key: 'best',
      kind: 'video',
      label: 'Best quality (MP4)',
      sub: 'Merged on the server, up to 1080p',
      ext: 'mp4',
      fromUrl: serverDownloadUrl(link, 'best'),
      headers: serverHeaders,
    },
    {
      key: 'mp3',
      kind: 'audio',
      label: 'Audio only (MP3)',
      sub: 'Converted on the server',
      ext: 'mp3',
      fromUrl: serverDownloadUrl(link, 'mp3'),
      headers: serverHeaders,
    },
  ];

  const seen = new Set<number>();
  const combined = data.formats
    .filter((f) => f.has_video && f.has_audio)
    .sort((a, b) => (b.height ?? 0) - (a.height ?? 0));

  for (const f of combined) {
    const h = f.height ?? 0;
    if (seen.has(h)) continue;
    seen.add(h);
    const viaServer = data.ip_locked; // YouTube links only work from the server's IP
    const ext = f.ext ?? 'mp4';
    opts.push({
      key: `f-${f.format_id}`,
      kind: 'video',
      label: `${h ? `${h}p` : 'Video'} ${ext.toUpperCase()}`,
      sub: f.filesize ? fmtSize(f.filesize) : undefined,
      ext,
      fromUrl: viaServer ? serverDownloadUrl(link, 'file', f.format_id) : f.url,
      headers: viaServer ? serverHeaders : f.headers,
    });
  }
  return opts;
}

/**
 * Fallback options for direct HTML5 <video> URLs detected in the in-app browser
 * when extraction is unavailable (e.g. private Instagram Reels playing while logged in).
 */
export function buildDirectVideoOptions(
  videoUrls: string[],
  pageUrl: string,
  extraHeaders?: Record<string, string>,
): Option[] {
  const opts: Option[] = [];
  const seen = new Set<string>();

  for (const raw of videoUrls) {
    try {
      const safe = validateUrl(raw);
      const href = safe.toString();
      if (seen.has(href)) continue;
      seen.add(href);

      const extMatch = safe.pathname.match(/\.(mp4|mov|webm|m4v)(?:$|\?)/i);
      const ext = extMatch ? extMatch[1].toLowerCase() : 'mp4';
      opts.push({
        key: `direct-${opts.length}`,
        kind: 'video',
        label: `Detected Video (${ext.toUpperCase()})`,
        sub: safe.hostname,
        ext,
        fromUrl: href,
        headers: { Referer: pageUrl, ...(extraHeaders ?? {}) },
      });
    } catch {
      // Ignore non-HTTPS or private/invalid URLs detected from DOM
    }
  }

  return opts;
}

/**
 * Direct high-resolution photo download options (Instagram photo posts & carousels).
 */
export function buildDirectImageOptions(
  imageUrls: string[],
  pageUrl: string,
  extraHeaders?: Record<string, string>,
): Option[] {
  const opts: Option[] = [];
  const seen = new Set<string>();

  for (const raw of imageUrls) {
    try {
      const safe = validateUrl(raw);
      const href = safe.toString();
      if (seen.has(href)) continue;
      seen.add(href);

      const extMatch = safe.pathname.match(/\.(jpg|jpeg|png|webp|heic|gif)(?:$|\?)/i);
      const ext = extMatch ? extMatch[1].toLowerCase() : 'jpg';
      const num = opts.length + 1;
      opts.push({
        key: `img-dom-${num}`,
        kind: 'image',
        label: `Photo ${num} (${ext.toUpperCase()})`,
        sub: 'Full resolution',
        ext: ext === 'jpeg' ? 'jpg' : ext,
        fromUrl: href,
        headers: { Referer: pageUrl, ...(extraHeaders ?? {}) },
      });
    } catch {
      // Ignore non-HTTPS or private/invalid URLs
    }
  }

  if (opts.length === 1) {
    opts[0].label = `Original Photo (${opts[0].ext.toUpperCase()})`;
  }
  return opts;
}
