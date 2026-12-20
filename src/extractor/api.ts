import { normalizeVideoPageUrl } from './browserUtils';
import { EXTRACTOR_API_KEY, EXTRACTOR_BASE_URL } from './config';

export type ExtractFormat = {
  format_id: string;
  url: string;
  ext: string | null;
  height: number | null;
  filesize: number | null;
  has_video: boolean;
  has_audio: boolean;
  is_image?: boolean;
  abr?: number | null;
  tbr?: number | null;
  fps?: number | null;
  vcodec?: string | null;
  acodec?: string | null;
  note: string | null;
  headers: Record<string, string>;
};

export type ExtractResult = {
  title: string | null;
  thumbnail: string | null;
  duration: number | null;
  uploader: string | null;
  ip_locked: boolean;
  formats: ExtractFormat[];
};

export const serverHeaders: Record<string, string> = { 'x-api-key': EXTRACTOR_API_KEY };

const EXTRACT_CACHE_TTL_MS = 10 * 60 * 1000;
const EXTRACT_CACHE_MAX = 40;
const extractCache = new Map<string, { data: ExtractResult; expiresAt: number }>();
const inFlightExtracts = new Map<string, Promise<ExtractResult>>();

export function getCachedExtract(link: string): ExtractResult | null {
  const key = normalizeVideoPageUrl(link) || link.trim();
  const hit = extractCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    extractCache.delete(key);
    return null;
  }
  return hit.data;
}

export function clearExtractCache(): void {
  extractCache.clear();
  inFlightExtracts.clear();
}

function setCachedExtract(key: string, data: ExtractResult) {
  if (extractCache.size >= EXTRACT_CACHE_MAX) {
    const oldestKey = extractCache.keys().next().value;
    if (oldestKey) extractCache.delete(oldestKey);
  }
  extractCache.set(key, { data, expiresAt: Date.now() + EXTRACT_CACHE_TTL_MS });
}

export async function extractLink(
  link: string,
  options?: { forceRefresh?: boolean },
): Promise<ExtractResult> {
  const target = normalizeVideoPageUrl(link) || link.trim();

  if (!options?.forceRefresh) {
    const cached = getCachedExtract(target);
    if (cached) return cached;
    const pending = inFlightExtracts.get(target);
    if (pending) return pending;
  }

  const work = (async (): Promise<ExtractResult> => {
    // Prefer on-device yt-dlp on standalone Android builds (TubeMate/VidMate style).
    if (typeof navigator !== 'undefined' && navigator.product === 'ReactNative') {
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const native = require('./nativeExtractor') as typeof import('./nativeExtractor');
        if (native.isNativeExtractorAvailable()) {
          const result = await native.extractOnDevice(target);
          setCachedExtract(target, result);
          return result;
        }
      } catch (e: any) {
        // Surface real extraction errors from the native engine; only fall back if module isn't linked.
        if (e?.code === 'YTDLP_EXTRACT_ERROR' || e?.code === 'YTDLP_INIT_ERROR') {
          throw e;
        }
      }
    }

    const controller = new AbortController();
    // Free Render servers sleep when idle, so the first request can take ~50s.
    const timer = setTimeout(() => controller.abort(), 60000);
    try {
      const res = await fetch(
        `${EXTRACTOR_BASE_URL}/extract?url=${encodeURIComponent(target)}`,
        { headers: serverHeaders, signal: controller.signal },
      );
      if (!res.ok) {
        let detail = 'Extraction failed';
        try {
          detail = (await res.json()).detail ?? detail;
        } catch {}
        throw new Error(detail);
      }
      const data = (await res.json()) as ExtractResult;
      setCachedExtract(target, data);
      return data;
    } catch (e: any) {
      if (e?.name === 'AbortError') {
        throw new Error('The server took too long (it may be waking up). Try again.');
      }
      throw e;
    } finally {
      clearTimeout(timer);
    }
  })();

  inFlightExtracts.set(target, work);
  try {
    return await work;
  } finally {
    if (inFlightExtracts.get(target) === work) {
      inFlightExtracts.delete(target);
    }
  }
}

export function serverDownloadUrl(
  pageUrl: string,
  mode: 'file' | 'best' | 'mp3',
  formatId?: string | null,
): string {
  let u = `${EXTRACTOR_BASE_URL}/download?url=${encodeURIComponent(pageUrl)}&mode=${mode}`;
  if (formatId) u += `&format_id=${encodeURIComponent(formatId)}`;
  return u;
}
