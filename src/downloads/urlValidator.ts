// Security layer: every URL is validated before anything is fetched or saved.

const HTML_MIME_TYPES = new Set(['text/html', 'application/xhtml+xml']);
const EXACT_MIME_ALIASES: Record<string, string> = {
  'application/mp4': 'video/mp4',
  'application/ogg': 'audio/ogg',
  'application/x-zip-compressed': 'application/zip',
  'application/x-rar-compressed': 'application/vnd.rar',
  'application/x-gzip': 'application/gzip',
};
const GENERIC_BINARY_MIMES = new Set([
  '',
  'application/octet-stream',
  'binary/octet-stream',
  'application/download',
  'application/force-download',
]);
const MAX_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB hard cap
const PROBE_TIMEOUT_MS = 8_000;

const MIME_TO_EXT: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'video/x-matroska': 'mkv',
  'video/x-msvideo': 'avi',
  'video/3gpp': '3gp',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  'audio/flac': 'flac',
  'audio/opus': 'opus',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/heic': 'heic',
  'image/svg+xml': 'svg',
  'application/pdf': 'pdf',
  'application/zip': 'zip',
  'application/vnd.rar': 'rar',
  'application/x-7z-compressed': '7z',
  'application/x-tar': 'tar',
  'application/gzip': 'gz',
  'application/json': 'json',
  'application/epub+zip': 'epub',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/vnd.android.package-archive': 'apk',
  'text/plain': 'txt',
  'text/csv': 'csv',
};

const EXT_TO_MIME: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  '3gp': 'video/3gpp',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  flac: 'audio/flac',
  opus: 'audio/opus',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  heic: 'image/heic',
  svg: 'image/svg+xml',
  pdf: 'application/pdf',
  zip: 'application/zip',
  rar: 'application/vnd.rar',
  '7z': 'application/x-7z-compressed',
  tar: 'application/x-tar',
  gz: 'application/gzip',
  json: 'application/json',
  epub: 'application/epub+zip',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  apk: 'application/vnd.android.package-archive',
  txt: 'text/plain',
  csv: 'text/csv',
};

function isPrivateIpv4Octets(a: number, b: number): boolean {
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return true; // Link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

function isPrivateHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h.endsWith('.internal')
  ) {
    return true;
  }

  // IPv6 checks only apply to addresses containing ':' so normal domains like fcdownload.com pass.
  if (h.includes(':')) {
    // IPv6 loopback, unspecified, link-local (fe80::/10), and ULA (fc00::/7)
    if (
      h === '::' ||
      h === '::1' ||
      /^fe[89ab][0-9a-f]:/.test(h) ||
      /^f[cd][0-9a-f]{0,2}:/.test(h)
    ) {
      return true;
    }

    // IPv4-mapped IPv6 (dotted or hex form)
    const v4MappedDotted = h.match(/^::ffff:(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (v4MappedDotted) {
      return isPrivateIpv4Octets(Number(v4MappedDotted[1]), Number(v4MappedDotted[2]));
    }
    const v4MappedHex = h.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (v4MappedHex) {
      const hi = parseInt(v4MappedHex[1], 16);
      return isPrivateIpv4Octets((hi >> 8) & 0xff, hi & 0xff);
    }
  }

  // Reject single-integer, hex, or octal IPv4 forms
  if (/^(0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(h)) return true;

  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const octets = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
    if (octets.some((o) => o > 255)) return true;
    return isPrivateIpv4Octets(octets[0], octets[1]);
  }
  return false;
}

export function validateUrl(raw: string): URL {
  const trimmed = raw.trim();
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error('That does not look like a valid link.');
  }
  if (url.protocol !== 'https:') throw new Error('Only secure (https) links are supported.');
  if (url.username || url.password) throw new Error('Links with embedded credentials are not allowed.');
  if (isPrivateHost(url.hostname)) throw new Error('Local or private network addresses are not allowed.');
  return url;
}

export interface MediaProbe {
  finalUrl: URL;
  mimeType: string;
  contentLength: number;
  suggestedFileName?: string;
}

function parseContentLength(res: Response): number {
  if (res.status === 206) {
    const range = res.headers.get('content-range');
    const totalMatch = range?.match(/\/(\d+)$/);
    if (totalMatch) return Number(totalMatch[1]);
  }
  const raw = res.headers.get('content-length');
  if (!raw) return 0;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function parseContentDispositionFileName(header: string | null): string | undefined {
  if (!header) return undefined;
  const utf8Match = header.match(/filename\*\s*=\s*(?:UTF-8''|utf-8'')([^;\r\n]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim().replace(/^["']|["']$/g, ''));
    } catch {
      // fall through to standard filename=
    }
  }
  const plainMatch = header.match(/filename\s*=\s*"?([^";\r\n]+)"?/i);
  return plainMatch?.[1]?.trim() || undefined;
}

function safeDecodeUri(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function extractExtension(name?: string): string | undefined {
  if (!name) return undefined;
  const clean = name.split('?')[0].split('#')[0];
  const extMatch = clean.match(/\.([a-z0-9]{1,8})$/i);
  return extMatch?.[1]?.toLowerCase();
}

function inferMimeFromFileName(name?: string): string | undefined {
  const ext = extractExtension(name);
  if (!ext) return undefined;
  return EXT_TO_MIME[ext];
}

function resolveFileMime(
  res: Response,
  finalUrl: URL,
): { mimeType?: string; suggestedFileName?: string } {
  const rawMime = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  const suggestedFileName = parseContentDispositionFileName(res.headers.get('content-disposition'));

  if (HTML_MIME_TYPES.has(rawMime)) {
    return { mimeType: undefined, suggestedFileName };
  }
  if (EXACT_MIME_ALIASES[rawMime]) {
    return { mimeType: EXACT_MIME_ALIASES[rawMime], suggestedFileName };
  }

  // Some CDNs / object stores serve direct files with generic binary or empty Content-Type.
  if (GENERIC_BINARY_MIMES.has(rawMime)) {
    const inferred =
      inferMimeFromFileName(suggestedFileName) ??
      inferMimeFromFileName(safeDecodeUri(finalUrl.pathname));
    return { mimeType: inferred ?? (rawMime || 'application/octet-stream'), suggestedFileName };
  }

  return { mimeType: rawMime, suggestedFileName };
}

// Probe headers (HEAD, falling back to a 1-byte Range GET if HEAD is blocked)
// to verify the final URL, file type, and file size before downloading.
export async function probeMedia(url: URL): Promise<MediaProbe> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);

  try {
    let res = await fetch(url.toString(), {
      method: 'HEAD',
      headers: { Accept: '*/*' },
      redirect: 'follow',
      signal: controller.signal,
    });

    const headMime = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    const shouldFallbackToGet =
      res.status === 400 ||
      res.status === 403 ||
      res.status === 404 ||
      res.status === 405 ||
      res.status === 501 ||
      (res.ok && (!headMime || HTML_MIME_TYPES.has(headMime)));

    if (shouldFallbackToGet) {
      res = await fetch(url.toString(), {
        method: 'GET',
        headers: {
          Range: 'bytes=0-0',
          Accept: '*/*',
        },
        redirect: 'follow',
        signal: controller.signal,
      });
      res.body?.cancel?.().catch(() => {});
    }

    // Re-validate final URL after any redirects to block HTTPS->HTTP or private-IP redirects.
    const finalUrl = res.url ? validateUrl(res.url) : url;

    if (!res.ok) throw new Error(`The server answered with status ${res.status}.`);

    const { mimeType, suggestedFileName } = resolveFileMime(res, finalUrl);
    if (!mimeType) {
      throw new Error('This link points to a webpage, not a direct downloadable file.');
    }

    const contentLength = parseContentLength(res);
    if (contentLength > MAX_BYTES) throw new Error('That file is larger than the 2 GB limit.');

    return { finalUrl, mimeType, contentLength, suggestedFileName };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw new Error('Timed out while checking the link.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export function buildFileName(
  url: URL,
  id: string,
  mimeType: string,
  preferredFileName?: string,
): string {
  const urlBase = safeDecodeUri(url.pathname.split('/').pop() ?? '');
  const candidate = preferredFileName || urlBase || 'file';
  const base =
    candidate
      .replace(/\.[^.]+$/, '')
      .replace(/[^\w\-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 60) || 'file';
  const ext =
    MIME_TO_EXT[mimeType] ??
    extractExtension(preferredFileName) ??
    extractExtension(urlBase) ??
    'bin';
  return `${base}_${id.slice(0, 6)}.${ext}`;
}
