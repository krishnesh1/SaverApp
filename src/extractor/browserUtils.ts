export function normalizeBrowserInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (!/\s/.test(trimmed) && trimmed.includes('.')) {
    return `https://${trimmed}`;
  }
  return `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`;
}

const VIDEO_URL_PATTERNS: RegExp[] = [
  /youtube\.com\/(?:watch|shorts\/|live\/)/i,
  /youtu\.be\/[A-Za-z0-9_-]+/i,
  /instagram\.com\/(?:reel|reels|p|tv|stories|share)\//i,
  /(?:tiktok\.com\/.*\/video\/\d+|(?:vm|vt)\.tiktok\.com\/|tiktok\.com\/t\/)/i,
  /(?:facebook\.com|m\.facebook\.com|web\.facebook\.com)\/(?:watch|reel|videos|share\/[vrp]|photo|story\.php)/i,
  /fb\.watch\//i,
  /(?:x\.com|twitter\.com)\/[^/]+\/status\/\d+/i,
  /vimeo\.com\/\d+/i,
  /dailymotion\.com\/video\//i,
  /reddit\.com\/r\/[^/]+\/comments\//i,
  /\.(?:mp4|mov|webm|m4v)(?:[?#]|$)/i,
];

export function isLikelyVideoPage(rawUrl: string): boolean {
  if (!rawUrl) return false;
  return VIDEO_URL_PATTERNS.some((re) => re.test(rawUrl));
}

const STRIP_QUERY_PARAMS = new Set([
  'igsh',
  'igshid',
  'fbclid',
  'si',
  'feature',
  '_r',
  '_t',
  'is_from_webapp',
  'sender_device',
  'web_id',
  'referer_url',
  'pp',
  'ab_channel',
  'list',
  'index',
  'start_radio',
]);

/**
 * Normalizes social video URLs before extraction and cache lookup:
 * - Converts Instagram `/reels/<code>` to `/reel/<code>/`
 * - Strips noisy tracking query parameters (keeps video identifiers like YouTube `v`)
 */
export function normalizeVideoPageUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();

    // Normalize Instagram /reels/<code>/ -> /reel/<code>/ (supported reliably by yt-dlp)
    if (host.endsWith('instagram.com') || host.endsWith('instagr.am')) {
      const reelMatch = parsed.pathname.match(/^\/(?:reel|reels)\/([A-Za-z0-9_-]+)/i);
      if (reelMatch) {
        return `https://www.instagram.com/reel/${reelMatch[1]}/`;
      }
      const postMatch = parsed.pathname.match(/^\/(?:p|tv)\/([A-Za-z0-9_-]+)/i);
      if (postMatch) {
        const seg = parsed.pathname.toLowerCase().startsWith('/tv/') ? 'tv' : 'p';
        return `https://www.instagram.com/${seg}/${postMatch[1]}/`;
      }
    }

    // Normalize TikTok video URLs without tracking query params
    if (host.endsWith('tiktok.com')) {
      const ttMatch = parsed.pathname.match(/^\/(@[^/]+)\/video\/(\d+)/i);
      if (ttMatch) {
        return `https://www.tiktok.com/${ttMatch[1]}/video/${ttMatch[2]}`;
      }
    }

    // Remove tracking params across platforms
    for (const key of [...parsed.searchParams.keys()]) {
      if (key.startsWith('utm_') || STRIP_QUERY_PARAMS.has(key)) {
        parsed.searchParams.delete(key);
      }
    }

    // On YouTube watch URLs, drop extra params so cache keys stay stable
    if ((host.endsWith('youtube.com') || host === 'youtu.be') && parsed.pathname === '/watch') {
      const v = parsed.searchParams.get('v');
      if (v) {
        return `https://www.youtube.com/watch?v=${encodeURIComponent(v)}`;
      }
    }

    return parsed.toString();
  } catch {
    return trimmed;
  }
}

export function isUnsupportedFeedUrl(rawUrl: string): boolean {
  if (!rawUrl) return true;
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.replace(/\/+$/, '') || '/';

    if (host.endsWith('instagram.com') && (path === '/' || path === '/explore' || path === '/reels')) {
      return true;
    }
    if (
      host.endsWith('tiktok.com') &&
      (path === '/' || path === '/foryou' || path === '/following' || path === '/explore')
    ) {
      return true;
    }
    if (
      (host.endsWith('youtube.com')) &&
      (path === '/' || path === '/feed' || path === '/shorts' || path === '/results')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function isInstagramPostUrl(rawUrl: string): boolean {
  if (!rawUrl) return false;
  return /instagram\.com\/(?:p|tv|stories|reel|reels|share)\//i.test(rawUrl);
}

export function isPhotoCapablePostUrl(rawUrl: string): boolean {
  if (!rawUrl) return false;
  return (
    isInstagramPostUrl(rawUrl) ||
    /(?:facebook\.com|m\.facebook\.com|web\.facebook\.com)\/(?:photo|share\/p\/|story\.php)/i.test(
      rawUrl,
    )
  );
}

export function isInstagramUrl(rawUrl: string): boolean {
  if (!rawUrl) return false;
  return /(?:^|\/\/|\.)(?:instagram\.com|instagr\.am)(?:\/|$|\?)/i.test(rawUrl.trim());
}

// Strict match so public photo/carousel or transient rate-limit errors never falsely claim a post is private.
const IG_LOGIN_ERROR_RE =
  /(?:this (?:instagram )?post is private|this account is private|private account|follow this account|follow this profile|log\s*in\s+to\s+instagram|login required)/i;

/** Returns true when an error on an Instagram link indicates a private/login-gated post. */
export function isInstagramLoginRequiredError(rawUrl: string, errorMessage?: string | null): boolean {
  if (!isInstagramUrl(rawUrl) || !errorMessage) return false;
  return IG_LOGIN_ERROR_RE.test(errorMessage);
}

export const INSTAGRAM_LOGIN_URL = 'https://www.instagram.com/accounts/login/';

export type BrowserPageReport = {
  type: 'PAGE_STATE';
  url: string;
  title: string;
  hasVideo: boolean;
  isPlaying: boolean;
  activeVideoPageUrl: string | null;
  videoUrls: string[];
  imageUrls?: string[];
};

export function parseBrowserPageReport(data: string): BrowserPageReport | null {
  try {
    const parsed = JSON.parse(data);
    if (
      parsed &&
      parsed.type === 'PAGE_STATE' &&
      typeof parsed.url === 'string' &&
      typeof parsed.title === 'string'
    ) {
      const report: BrowserPageReport = {
        type: 'PAGE_STATE',
        url: parsed.url,
        title: parsed.title,
        hasVideo: Boolean(parsed.hasVideo),
        isPlaying: Boolean(parsed.isPlaying),
        activeVideoPageUrl:
          typeof parsed.activeVideoPageUrl === 'string' && parsed.activeVideoPageUrl.length > 0
            ? parsed.activeVideoPageUrl
            : null,
        videoUrls: Array.isArray(parsed.videoUrls)
          ? parsed.videoUrls.filter((u: unknown): u is string => typeof u === 'string')
          : [],
      };
      if (Array.isArray(parsed.imageUrls)) {
        const imgs = parsed.imageUrls.filter(
          (u: unknown): u is string => typeof u === 'string' && u.length > 0,
        );
        if (imgs.length > 0) {
          report.imageUrls = imgs;
        }
      }
      return report;
    }
  } catch {
    // Ignore unrelated postMessage payloads from web pages
  }
  return null;
}

/**
 * Injected into WebView to keep track of SPA URL changes (YouTube, TikTok, Instagram),
 * detect whether a <video> is actively playing, and discover the permalink of the
 * playing video post even when browsing inside a feed.
 */
export const INJECTED_MEDIA_DETECTOR_JS = `
(function() {
  if (window.__saverAppDetectorInstalled) return true;
  window.__saverAppDetectorInstalled = true;

  var lastPayload = '';
  var VIDEO_HREF_RE = /(?:youtube\\.com\\/(?:watch\\?.*v=|shorts\\/|live\\/)|youtu\\.be\\/[A-Za-z0-9_-]+|instagram\\.com\\/(?:reel|reels|p|tv)\\/[A-Za-z0-9_-]+|instagram\\.com\\/stories\\/[^/]+\\/\\d+|tiktok\\.com\\/@[^/]+\\/video\\/\\d+|(?:vm|vt)\\.tiktok\\.com\\/|facebook\\.com\\/(?:watch|reel|videos|share\\/[vrp]|photo)|fb\\.watch\\/|x\\.com\\/[^/]+\\/status\\/\\d+|twitter\\.com\\/[^/]+\\/status\\/\\d+|vimeo\\.com\\/\\d+|dailymotion\\.com\\/video\\/|reddit\\.com\\/r\\/[^/]+\\/comments\\/)/i;
  var PHOTO_POST_RE = /(?:instagram\\.com\\/(?:p|tv|reel|reels|stories)\\/|facebook\\.com\\/(?:photo|share\\/p\\/|story\\.php))/i;

  function pickBestImgUrl(img) {
    try {
      var srcset = img.getAttribute('srcset') || '';
      if (srcset) {
        var bestUrl = '';
        var bestScore = -1;
        var parts = srcset.split(',');
        for (var i = 0; i < parts.length; i++) {
          var tokens = parts[i].trim().split(/\\s+/);
          if (!tokens[0]) continue;
          var score = 0;
          if (tokens[1]) {
            score = parseFloat(tokens[1]) || 0;
          }
          if (score >= bestScore && /^https:\\/\\//i.test(tokens[0])) {
            bestScore = score;
            bestUrl = tokens[0];
          }
        }
        if (bestUrl) return bestUrl;
      }
      var s = img.currentSrc || img.src || '';
      return /^https:\\/\\//i.test(s) ? s : '';
    } catch (e) {
      return '';
    }
  }

  function collectImages() {
    var urls = [];
    var seen = {};
    var href = window.location.href;
    if (!PHOTO_POST_RE.test(href)) return urls;

    var scope = document.querySelector('article') || document.querySelector('main') || document;
    var imgs = scope.querySelectorAll('img');
    for (var i = 0; i < imgs.length; i++) {
      var img = imgs[i];
      var rect = img.getBoundingClientRect ? img.getBoundingClientRect() : null;
      var nw = img.naturalWidth || 0;
      var nh = img.naturalHeight || 0;
      var rw = rect ? rect.width : 0;
      var rh = rect ? rect.height : 0;
      var isBig = (nw >= 280 && nh >= 280) || (rw >= 200 && rh >= 200);
      if (!isBig) continue;

      var u = pickBestImgUrl(img);
      if (!u) continue;
      if (
        u.indexOf('static.cdninstagram.com') >= 0 ||
        u.indexOf('static.xx.fbcdn.net') >= 0 ||
        u.indexOf('/rsrc.php/') >= 0
      ) continue;
      // Skip tiny square profile pics that sometimes live in article headers
      if (rw > 0 && rh > 0 && rw < 140 && rh < 140) continue;
      if (!seen[u]) {
        seen[u] = true;
        urls.push(u);
      }
    }

    if (urls.length === 0) {
      var og = document.querySelector('meta[property="og:image"]');
      if (og && og.content && /^https:\\/\\//i.test(og.content)) {
        if (
          og.content.indexOf('static.cdninstagram.com') < 0 &&
          og.content.indexOf('static.xx.fbcdn.net') < 0 &&
          og.content.indexOf('/rsrc.php/') < 0
        ) {
          urls.push(og.content);
        }
      }
    }
    return urls.slice(0, 20);
  }

  function toAbsUrl(href) {
    try { return new URL(href, window.location.href).href; } catch (e) { return ''; }
  }

  function findPermalinkForVideo(videoEl) {
    try {
      // 1) If current URL is already a specific video/post page, prefer it.
      if (VIDEO_HREF_RE.test(window.location.href)) {
        return window.location.href;
      }

      // 2) Walk up from the playing <video> element looking for an enclosing post/link.
      var node = videoEl;
      for (var depth = 0; node && depth < 12; depth++) {
        if (node.tagName === 'A' && node.getAttribute('href')) {
          var directHref = toAbsUrl(node.getAttribute('href'));
          if (VIDEO_HREF_RE.test(directHref)) return directHref;
        }
        if (node.querySelectorAll) {
          var links = node.querySelectorAll('a[href]');
          for (var i = 0; i < links.length && i < 30; i++) {
            var candidate = toAbsUrl(links[i].getAttribute('href'));
            if (VIDEO_HREF_RE.test(candidate)) return candidate;
          }
        }
        node = node.parentElement;
      }

      // 3) Check canonical / og:url metadata as fallback.
      var og = document.querySelector('meta[property="og:url"]');
      if (og && og.content && VIDEO_HREF_RE.test(og.content)) return og.content;
      var canon = document.querySelector('link[rel="canonical"]');
      if (canon && canon.href && VIDEO_HREF_RE.test(canon.href)) return canon.href;
    } catch (e) {}
    return '';
  }

  function collectVideos() {
    var urls = [];
    var seen = {};
    var isPlaying = false;
    var activeVideoPageUrl = '';
    var videos = document.querySelectorAll('video');

    for (var i = 0; i < videos.length; i++) {
      var v = videos[i];
      var rect = v.getBoundingClientRect ? v.getBoundingClientRect() : null;
      var visible = !rect || (rect.width >= 60 && rect.height >= 60 && rect.bottom > 0 && rect.top < (window.innerHeight || 1000) + 120);
      var playing = visible && !v.paused && !v.ended && v.readyState >= 2;
      if (playing && !isPlaying) {
        isPlaying = true;
        activeVideoPageUrl = findPermalinkForVideo(v);
      }

      var candidates = [v.currentSrc, v.src];
      var sources = v.querySelectorAll('source');
      for (var j = 0; j < sources.length; j++) {
        candidates.push(sources[j].src);
      }
      for (var k = 0; k < candidates.length; k++) {
        var u = candidates[k];
        if (u && /^https:\\/\\//i.test(u) && !seen[u]) {
          seen[u] = true;
          urls.push(u);
        }
      }
    }

    return {
      hasVideo: videos.length > 0,
      isPlaying: isPlaying,
      activeVideoPageUrl: activeVideoPageUrl || null,
      videoUrls: urls.slice(0, 8)
    };
  }

  function report() {
    try {
      var media = collectVideos();
      var imageUrls = collectImages();
      var payload = JSON.stringify({
        type: 'PAGE_STATE',
        url: window.location.href,
        title: document.title || '',
        hasVideo: media.hasVideo,
        isPlaying: media.isPlaying,
        activeVideoPageUrl: media.activeVideoPageUrl,
        videoUrls: media.videoUrls,
        imageUrls: imageUrls
      });
      if (payload !== lastPayload && window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
        lastPayload = payload;
        window.ReactNativeWebView.postMessage(payload);
      }
    } catch (e) {}
  }

  var origPush = history.pushState;
  history.pushState = function() {
    var r = origPush.apply(this, arguments);
    setTimeout(report, 100);
    return r;
  };
  var origReplace = history.replaceState;
  history.replaceState = function() {
    var r = origReplace.apply(this, arguments);
    setTimeout(report, 100);
    return r;
  };

  window.addEventListener('popstate', function() { setTimeout(report, 100); });
  window.addEventListener('hashchange', function() { setTimeout(report, 100); });
  ['play', 'playing', 'pause', 'ended', 'emptied', 'loadedmetadata'].forEach(function(evt) {
    document.addEventListener(evt, report, true);
  });

  report();
  setInterval(report, 650);
})();
true;
`;
