import { NativeModules, Platform } from 'react-native';
import * as ExpoFileSystem from 'expo-file-system/legacy';
import * as MediaLibrary from 'expo-media-library';
import * as Sharing from 'expo-sharing';
import type { DownloadTask as NativeDownloadTask } from '@kesha-antonov/react-native-background-downloader';
import { APP_CONFIG } from '../config/appConfig';
import { useSettingsStore } from '../config/settingsStore';
import {
  cancelActiveExtracts,
  cancelOnDeviceDownload,
  downloadOnDevice,
  getNativeMediaMetadata,
  isNativeExtractorAvailable,
  saveFileToDeviceNative,
} from '../extractor/nativeExtractor';
import { requestLegacyStorageWritePermission } from '../utils/permissions';
import { isExpoGo } from '../utils/runtime';
import { useDownloadStore, waitForDownloadStoreHydration } from './downloadStore';
import { buildFileName, probeMedia, validateUrl } from './urlValidator';
import type { DownloadItem } from './types';

type NativeDownloaderModule = typeof import('@kesha-antonov/react-native-background-downloader');
type NativeFsModule = typeof import('react-native-fs');

let cachedNative:
  | { downloader: NativeDownloaderModule; fs: NativeFsModule }
  | null
  | undefined;

function getNativeModules() {
  if (cachedNative !== undefined) return cachedNative;
  if (isExpoGo || !NativeModules.RNBackgroundDownloader || !NativeModules.RNFSManager) {
    cachedNative = null;
    return null;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const downloader = require('@kesha-antonov/react-native-background-downloader') as NativeDownloaderModule;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fs = require('react-native-fs') as NativeFsModule;
    if (!downloader?.default?.directories?.documents || !fs?.DocumentDirectoryPath) {
      cachedNative = null;
      return null;
    }
    cachedNative = { downloader, fs };
  } catch {
    cachedNative = null;
  }
  return cachedNative;
}

const nativeTasks = new Map<string, NativeDownloadTask>();
const expoTasks = new Map<string, ExpoFileSystem.DownloadResumable>();
const expoPausedStates = new Map<string, ExpoFileSystem.DownloadPauseState>();
const expoPausing = new Map<string, Promise<ExpoFileSystem.DownloadPauseState | null>>();
const expoRunTokens = new Map<string, number>();
const activeExpoIds = new Set<string>();
const activeYtdlpIds = new Set<string>();
const pausedIds = new Set<string>();
const cancelledIds = new Set<string>();
const lastTick = new Map<string, number>();
const lastSpeedSample = new Map<string, { bytes: number; time: number }>();
const probingIds = new Set<string>();
const autoSavingIds = new Set<string>();
const store = () => useDownloadStore.getState();

function formatSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '';
  if (bytesPerSec >= 1024 * 1024) return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
  if (bytesPerSec >= 1024) return `${Math.round(bytesPerSec / 1024)} KB/s`;
  return `${Math.round(bytesPerSec)} B/s`;
}

function sampleSpeed(id: string, bytesDownloaded: number): string | undefined {
  const now = Date.now();
  const prev = lastSpeedSample.get(id);
  lastSpeedSample.set(id, { bytes: bytesDownloaded, time: now });
  if (!prev) return undefined;
  const dt = (now - prev.time) / 1000;
  const db = bytesDownloaded - prev.bytes;
  if (dt <= 0.1 || db <= 0) return undefined;
  return formatSpeed(db / dt);
}

async function populateMediaMetadata(id: string): Promise<void> {
  const item = store().items.find((i) => i.id === id);
  if (!item || item.status !== 'completed') return;
  const isMedia =
    item.mimeType?.startsWith('video/') ||
    item.mimeType?.startsWith('audio/') ||
    /\.(mp4|m4v|mov|webm|mkv|3gp|mp3|m4a|aac|ogg|opus|wav|flac)$/i.test(item.fileName);
  if (!isMedia) return;

  const meta = await getNativeMediaMetadata(item.destination);
  if (!meta) return;

  const patch: Partial<DownloadItem> = {};
  if (meta.durationMs > 0) patch.durationMs = meta.durationMs;
  if (meta.thumbnailUri) patch.localThumbnail = meta.thumbnailUri;
  if (Object.keys(patch).length > 0) {
    store().update(id, patch);
  }
}

async function handlePostComplete(id: string): Promise<void> {
  void populateMediaMetadata(id);
  if (!useSettingsStore.getState().autoSaveToDevice) return;
  if (autoSavingIds.has(id)) return;

  const item = store().items.find((i) => i.id === id);
  if (!item || item.status !== 'completed' || item.exportedPath) return;

  autoSavingIds.add(id);
  try {
    await exportToPublicDownloads(id, { silent: true });
    store().update(id, { autoSaveError: undefined });
  } catch (err: any) {
    store().update(id, {
      autoSaveError: err?.message ?? 'Could not auto-save to device.',
    });
  } finally {
    autoSavingIds.delete(id);
  }
}

let expoRunSeq = 0;

let initPromise: Promise<void> | null = null;

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

function getDocumentsDir(): string {
  const native = getNativeModules();
  if (native) {
    return native.downloader.default.directories.documents.replace(/\/$/, '');
  }
  const dir = ExpoFileSystem.documentDirectory ?? ExpoFileSystem.cacheDirectory;
  if (!dir) {
    throw new Error('Device storage directory is unavailable.');
  }
  return dir.replace(/\/$/, '');
}

async function fileExists(path: string): Promise<boolean> {
  const native = getNativeModules();
  if (native) {
    return native.fs.exists(path);
  }
  const info = await ExpoFileSystem.getInfoAsync(path).catch(() => ({ exists: false }));
  return Boolean(info.exists);
}

async function deleteFile(path: string): Promise<void> {
  const native = getNativeModules();
  if (native) {
    if (await native.fs.exists(path)) {
      await native.fs.unlink(path).catch(() => {});
    }
    return;
  }
  await ExpoFileSystem.deleteAsync(path, { idempotent: true }).catch(() => {});
}

function activeTaskCount(): number {
  let count = activeExpoIds.size + activeYtdlpIds.size;
  nativeTasks.forEach((task) => {
    if (task.state === 'DOWNLOADING' || task.state === 'PENDING') {
      count += 1;
    }
  });
  return count;
}

function pumpQueue() {
  const maxConcurrent =
    useSettingsStore.getState().maxConcurrentDownloads || APP_CONFIG.maxConcurrentDownloads;
  const availableSlots = maxConcurrent - activeTaskCount();
  if (availableSlots <= 0) return;

  // Start oldest queued items first (items array is newest-first).
  const queued = [...store().items]
    .filter(
      (i) =>
        i.status === 'queued' &&
        !nativeTasks.has(i.id) &&
        !activeExpoIds.has(i.id) &&
        !activeYtdlpIds.has(i.id) &&
        !probingIds.has(i.id),
    )
    .sort((a, b) => a.createdAt - b.createdAt);

  for (const item of queued.slice(0, availableSlots)) {
    start(item);
  }
}

export function pumpDownloadQueue(): void {
  pumpQueue();
}

function attachNative(id: string, task: NativeDownloadTask) {
  const native = getNativeModules();
  if (!native || nativeTasks.has(id)) return;
  nativeTasks.set(id, task);
  task
    .begin(({ expectedBytes }) => {
      store().update(id, {
        status: 'downloading',
        bytesTotal: expectedBytes || 0,
        phase: 'downloading',
        statusText: 'Downloading…',
      });
    })
    .progress(({ bytesDownloaded, bytesTotal }) => {
      const now = Date.now();
      if (now - (lastTick.get(id) ?? 0) < 250) return;
      lastTick.set(id, now);
      const speedText = sampleSpeed(id, bytesDownloaded);
      const pct = bytesTotal > 0 ? Math.min((bytesDownloaded / bytesTotal) * 100, 100) : undefined;
      store().update(id, {
        status: 'downloading',
        bytesDownloaded,
        bytesTotal,
        progressPct: pct,
        speedText,
        phase: 'downloading',
        statusText: speedText || 'Downloading…',
      });
    })
    .done(({ bytesDownloaded, bytesTotal }) => {
      const item = store().items.find((i) => i.id === id);
      const total = bytesTotal || item?.bytesTotal || 0;
      store().update(id, {
        status: 'completed',
        bytesTotal: total,
        bytesDownloaded: total > 0 ? total : bytesDownloaded || item?.bytesDownloaded || 0,
        progressPct: 100,
        speedText: undefined,
        statusText: undefined,
        phase: undefined,
      });
      native.downloader.default.completeHandler(id);
      nativeTasks.delete(id);
      lastTick.delete(id);
      lastSpeedSample.delete(id);
      void handlePostComplete(id);
      pumpQueue();
    })
    .error(({ error }) => {
      store().update(id, {
        status: 'failed',
        error: String(error),
        speedText: undefined,
        statusText: undefined,
        phase: undefined,
      });
      native.downloader.default.completeHandler(id);
      nativeTasks.delete(id);
      lastTick.delete(id);
      lastSpeedSample.delete(id);
      pumpQueue();
    });
}

function createExpoResumable(
  item: DownloadItem,
  resumeData?: string,
): ExpoFileSystem.DownloadResumable {
  return ExpoFileSystem.createDownloadResumable(
    item.url,
    item.destination,
    item.headers ? { headers: item.headers } : {},
    (progress) => {
      if (cancelledIds.has(item.id) || pausedIds.has(item.id)) return;
      const now = Date.now();
      if (now - (lastTick.get(item.id) ?? 0) < 250) return;
      lastTick.set(item.id, now);

      const current = store().items.find((i) => i.id === item.id);
      const bytesTotal =
        progress.totalBytesExpectedToWrite > 0
          ? progress.totalBytesExpectedToWrite
          : current?.bytesTotal ?? 0;
      const speedText = sampleSpeed(item.id, progress.totalBytesWritten);
      const pct = bytesTotal > 0 ? Math.min((progress.totalBytesWritten / bytesTotal) * 100, 100) : undefined;

      store().update(item.id, {
        status: 'downloading',
        bytesDownloaded: progress.totalBytesWritten,
        bytesTotal,
        progressPct: pct,
        speedText,
        phase: 'downloading',
        statusText: speedText || 'Downloading…',
      });
    },
    resumeData,
  );
}

async function runExpoDownload(
  id: string,
  resumable: ExpoFileSystem.DownloadResumable,
  isResume: boolean,
  token: number,
) {
  const isStale = () => expoRunTokens.get(id) !== token;

  try {
    const result = isResume
      ? await resumable.resumeAsync()
      : await resumable.downloadAsync();

    if (isStale()) return;

    activeExpoIds.delete(id);
    expoTasks.delete(id);
    lastTick.delete(id);

    if (cancelledIds.has(id)) {
      cancelledIds.delete(id);
      pumpQueue();
      return;
    }

    if (!result) {
      pumpQueue();
      return;
    }

    if (pausedIds.has(id) && (!result.status || result.status < 200 || result.status >= 300)) {
      pumpQueue();
      return;
    }

    if (result.status && (result.status < 200 || result.status >= 300)) {
      await ExpoFileSystem.deleteAsync(result.uri, { idempotent: true }).catch(() => {});
      throw new Error(`The server answered with status ${result.status}.`);
    }

    // Completed cleanly (even if a late pause failed right as download finished).
    pausedIds.delete(id);
    expoPausedStates.delete(id);
    expoPausing.delete(id);

    const info = await ExpoFileSystem.getInfoAsync(result.uri).catch(() => null);
    if (isStale()) return;
    const size = info && info.exists && 'size' in info ? info.size : 0;
    const item = store().items.find((i) => i.id === id);
    const total = item?.bytesTotal || size || 0;

    store().update(id, {
      status: 'completed',
      bytesTotal: total,
      bytesDownloaded: total > 0 ? total : size || item?.bytesDownloaded || 0,
      progressPct: 100,
      speedText: undefined,
      statusText: undefined,
      phase: undefined,
    });
    lastSpeedSample.delete(id);
    void handlePostComplete(id);
    pumpQueue();
  } catch (err: any) {
    if (isStale()) return;

    activeExpoIds.delete(id);
    expoTasks.delete(id);
    lastTick.delete(id);

    if (cancelledIds.has(id)) {
      cancelledIds.delete(id);
      pumpQueue();
      return;
    }

    if (pausedIds.has(id)) {
      pumpQueue();
      return;
    }

    const item = store().items.find((i) => i.id === id);
    if (item) {
      await ExpoFileSystem.deleteAsync(item.destination, { idempotent: true }).catch(() => {});
    }

    store().update(id, {
      status: 'failed',
      error: err?.message ?? 'Download failed.',
    });
    pumpQueue();
  }
}

function inferMimeFromExt(fileName: string): string {
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  switch (ext) {
    case 'mp4':
    case 'm4v':
      return 'video/mp4';
    case 'webm':
      return 'video/webm';
    case 'mkv':
      return 'video/x-matroska';
    case 'mov':
      return 'video/quicktime';
    case 'mp3':
      return 'audio/mpeg';
    case 'm4a':
      return 'audio/mp4';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'webp':
      return 'image/webp';
    default:
      return 'application/octet-stream';
  }
}

async function runYtdlpDownload(item: DownloadItem, token: number) {
  const isStale = () => expoRunTokens.get(item.id) !== token;
  const outputDir = getDocumentsDir();
  const baseFileName = item.fileName.replace(/\.[^.]+$/, '') || `video_${item.id.slice(0, 6)}`;

  try {
    // Give this download full CPU/network by cancelling any competing background extract.
    void cancelActiveExtracts();

    const result = await downloadOnDevice({
      url: item.url,
      formatSelector: item.formatSelector,
      outputDir,
      baseFileName,
      taskId: item.id,
      isAudioOnly: item.isAudioOnly,
      audioFormat: item.audioFormat,
      onProgress: (ev) => {
        if (isStale() || cancelledIds.has(item.id)) return;
        const isPhaseChange = ev.phase === 'merging' || ev.phase === 'converting' || ev.phase === 'preparing';
        const now = Date.now();
        if (!isPhaseChange && now - (lastTick.get(item.id) ?? 0) < 250) return;
        lastTick.set(item.id, now);

        const current = store().items.find((i) => i.id === item.id);
        const line = ev.line || '';
        const lower = line.toLowerCase();

        const phase =
          ev.phase ??
          (lower.includes('[merger]') || lower.includes('merging')
            ? 'merging'
            : lower.includes('[extractaudio]') || lower.includes('extracting audio')
              ? 'converting'
              : 'downloading');

        let pct =
          Number.isFinite(ev.progress) && ev.progress >= 0
            ? Math.min(ev.progress, 100)
            : undefined;
        if (pct === undefined) {
          const pctMatch = line.match(/\((\d{1,3})%\)/);
          if (pctMatch) pct = Math.min(Number(pctMatch[1]), 100);
        }

        let speedText = ev.speedText || undefined;
        if (!speedText) {
          const ariaSpeed = line.match(/DL:([0-9.]+(?:[KMG]i?B))/i);
          const ytdlpSpeed = line.match(/\bat\s+([0-9.]+(?:[KMG]i?B)\/s)/i);
          if (ariaSpeed) {
            speedText = `${ariaSpeed[1].replace(/i/gi, '')}/s`;
          } else if (ytdlpSpeed) {
            speedText = ytdlpSpeed[1].replace(/i/gi, '');
          }
        }

        let statusText: string | undefined;
        if (phase === 'merging') {
          statusText = 'Merging video & audio…';
        } else if (phase === 'converting') {
          statusText = 'Converting audio…';
        } else if (phase === 'preparing') {
          statusText = line && line.length < 48 ? line : 'Preparing download…';
        } else {
          const parts: string[] = [];
          if (speedText) parts.push(speedText);
          if (ev.etaInSeconds > 0) parts.push(`ETA ${Math.round(ev.etaInSeconds)}s`);
          if (parts.length > 0) statusText = parts.join(' · ');
        }

        const bytesDownloaded =
          typeof ev.bytesDownloaded === 'number' && ev.bytesDownloaded > 0
            ? ev.bytesDownloaded
            : current?.bytesDownloaded ?? 0;
        const bytesTotal =
          typeof ev.bytesTotal === 'number' && ev.bytesTotal > 0
            ? ev.bytesTotal
            : current?.bytesTotal ?? 0;

        store().update(item.id, {
          status: 'downloading',
          progressPct: pct ?? current?.progressPct,
          bytesDownloaded,
          bytesTotal,
          speedText,
          phase,
          statusText,
        });
      },
    });

    if (isStale()) return;

    activeYtdlpIds.delete(item.id);
    lastTick.delete(item.id);

    if (cancelledIds.has(item.id)) {
      cancelledIds.delete(item.id);
      await deleteFile(result.filePath);
      pumpQueue();
      return;
    }

    store().update(item.id, {
      status: 'completed',
      fileName: result.fileName,
      destination: result.filePath,
      bytesTotal: result.fileSize || 0,
      bytesDownloaded: result.fileSize || 0,
      progressPct: 100,
      speedText: undefined,
      statusText: undefined,
      phase: undefined,
      mimeType: inferMimeFromExt(result.fileName),
      error: undefined,
    });
    void handlePostComplete(item.id);
    pumpQueue();
  } catch (err: any) {
    if (isStale()) return;

    activeYtdlpIds.delete(item.id);
    lastTick.delete(item.id);

    if (cancelledIds.has(item.id)) {
      cancelledIds.delete(item.id);
      pumpQueue();
      return;
    }

    store().update(item.id, {
      status: 'failed',
      speedText: undefined,
      statusText: undefined,
      phase: undefined,
      error: err?.message ?? 'On-device download failed.',
    });
    pumpQueue();
  }
}

function start(item: DownloadItem) {
  store().update(item.id, {
    status: 'downloading',
    error: undefined,
    speedText: undefined,
    phase: 'preparing',
    statusText: 'Starting…',
  });

  if (item.sourceType === 'ytdlp') {
    if (!isNativeExtractorAvailable()) {
      store().update(item.id, {
        status: 'failed',
        error: 'On-device extractor is only available in the Android APK.',
      });
      return;
    }
    cancelledIds.delete(item.id);
    pausedIds.delete(item.id);
    activeYtdlpIds.add(item.id);
    const token = ++expoRunSeq;
    expoRunTokens.set(item.id, token);
    void runYtdlpDownload(item, token);
    return;
  }

  const native = getNativeModules();
  if (native) {
    const task = native.downloader.default.download({
      id: item.id,
      url: item.url,
      destination: item.destination,
      headers: item.headers,
      isNotificationVisible: true,
      notificationTitle: item.title || item.fileName,
    });
    attachNative(item.id, task);
    return;
  }

  cancelledIds.delete(item.id);
  pausedIds.delete(item.id);
  expoPausing.delete(item.id);
  activeExpoIds.add(item.id);
  const token = ++expoRunSeq;
  expoRunTokens.set(item.id, token);
  const resumable = createExpoResumable(item);
  expoTasks.set(item.id, resumable);
  void runExpoDownload(item.id, resumable, false, token);
}

async function ensureDiskSpace(contentLength: number) {
  try {
    const native = getNativeModules();
    const freeSpace = native
      ? (await native.fs.getFSInfo()).freeSpace
      : await ExpoFileSystem.getFreeDiskStorageAsync();
    const required =
      (contentLength > 0 ? contentLength : 0) + APP_CONFIG.minFreeDiskBufferBytes;
    if (freeSpace < required) {
      throw new Error('Not enough free storage space on this device.');
    }
  } catch (err: any) {
    if (err?.message?.includes('Not enough free storage')) throw err;
    // If OS refuses FS stats on a particular build, do not block valid downloads.
  }
}

/** Call once at app start. Waits for storage hydration and recovers interrupted tasks. */
export function initDownloadManager(): Promise<void> {
  if (initPromise) return initPromise;

  initPromise = (async () => {
    await waitForDownloadStoreHydration();

    const native = getNativeModules();
    if (native) {
      const existing = await native.downloader.default.checkForExistingDownloads();
      existing.forEach((t) => {
        attachNative(t.id, t);
        if (t.state === 'PAUSED') {
          store().update(t.id, { status: 'paused' });
        }
      });
    }

    // Anything marked downloading in storage with no live task was interrupted.
    store().items.forEach((i) => {
      if (
        i.status === 'downloading' &&
        !nativeTasks.has(i.id) &&
        !activeExpoIds.has(i.id) &&
        !activeYtdlpIds.has(i.id)
      ) {
        store().update(i.id, { status: 'failed', error: 'Interrupted. Tap retry.' });
      }
      if (i.status === 'completed' && !i.localThumbnail) {
        void populateMediaMetadata(i.id);
      }
    });

    pumpQueue();
  })().catch((err) => {
    initPromise = null;
    throw err;
  });

  return initPromise;
}

/** Validate, probe, check space/duplicates, and enqueue a download. */
export async function enqueueDownload(rawUrl: string): Promise<string> {
  await waitForDownloadStoreHydration();

  const url = validateUrl(rawUrl);
  const probe = await probeMedia(url);
  const finalUrlString = probe.finalUrl.toString();

  const duplicate = store().items.find(
    (i) =>
      i.url === finalUrlString &&
      (i.status === 'queued' || i.status === 'downloading' || i.status === 'paused'),
  );
  if (duplicate) {
    throw new Error('This file is already in your active download queue.');
  }

  await ensureDiskSpace(probe.contentLength);

  const id = newId();
  const fileName = buildFileName(
    probe.finalUrl,
    id,
    probe.mimeType,
    probe.suggestedFileName,
  );
  const item: DownloadItem = {
    id,
    url: finalUrlString,
    fileName,
    destination: `${getDocumentsDir()}/${fileName}`,
    status: 'queued',
    bytesDownloaded: 0,
    bytesTotal: probe.contentLength,
    mimeType: probe.mimeType,
    createdAt: Date.now(),
  };

  store().add(item);
  pumpQueue();
  return id;
}

/**
 * Enqueue a video/audio download chosen from the Browser or Video link extractor.
 * Uses on-device yt-dlp + FFmpeg on Android APK, or HTTP queue with custom headers otherwise.
 */
export async function enqueueExtractedDownload(args: {
  url: string;
  title?: string | null;
  thumbnail?: string | null;
  ext: string;
  headers?: Record<string, string>;
  onDevice?: {
    pageUrl: string;
    formatSelector: string;
    isAudioOnly?: boolean;
    audioFormat?: 'mp3' | 'm4a' | 'webm' | 'opus' | 'original';
  };
}): Promise<string> {
  await waitForDownloadStoreHydration();

  const id = newId();
  const safeBase =
    (args.title || 'video')
      .replace(/[^\w\-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 60) || 'video';
  const ext = (args.ext || 'mp4').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'mp4';
  const fileName = `${safeBase}_${id.slice(0, 6)}.${ext}`;
  const isYtdlp = Boolean(args.onDevice && isNativeExtractorAvailable());
  const targetUrl = isYtdlp ? args.onDevice!.pageUrl : args.url;

  const item: DownloadItem = {
    id,
    url: targetUrl,
    fileName,
    destination: `${getDocumentsDir()}/${fileName}`,
    status: 'queued',
    bytesDownloaded: 0,
    bytesTotal: 0,
    mimeType: inferMimeFromExt(fileName),
    createdAt: Date.now(),
    sourceType: isYtdlp ? 'ytdlp' : 'direct',
    headers: args.headers,
    formatSelector: args.onDevice?.formatSelector,
    isAudioOnly: args.onDevice?.isAudioOnly,
    audioFormat: args.onDevice?.audioFormat,
    title: args.title ?? undefined,
    thumbnail: args.thumbnail ?? undefined,
  };

  store().add(item);
  pumpQueue();
  return id;
}

export async function pauseDownload(id: string) {
  const item = store().items.find((i) => i.id === id);
  if (!item) return;

  if (item.status === 'queued') {
    store().update(id, { status: 'paused' });
    return;
  }

  const nativeTask = nativeTasks.get(id);
  if (nativeTask) {
    nativeTask.pause();
    store().update(id, { status: 'paused' });
    pumpQueue();
    return;
  }

  if (activeYtdlpIds.has(id)) {
    cancelledIds.add(id);
    activeYtdlpIds.delete(id);
    expoRunTokens.set(id, ++expoRunSeq);
    await cancelOnDeviceDownload(id);
    store().update(id, { status: 'failed', statusText: undefined, error: 'Cancelled. Tap retry.' });
    pumpQueue();
    return;
  }

  const expoTask = expoTasks.get(id);
  if (expoTask) {
    pausedIds.add(id);
    activeExpoIds.delete(id);
    store().update(id, { status: 'paused' });
    pumpQueue();
    const pausePromise = expoTask
      .pauseAsync()
      .then((savable) => {
        if (pausedIds.has(id)) {
          expoPausedStates.set(id, savable);
        }
        return savable;
      })
      .catch(() => {
        // If pausing fails (e.g. already completed), allow runner to finalize normally.
        pausedIds.delete(id);
        return null;
      })
      .finally(() => {
        if (expoPausing.get(id) === pausePromise) {
          expoPausing.delete(id);
        }
      });
    expoPausing.set(id, pausePromise);
    await pausePromise;
    return;
  }

  store().update(id, { status: 'failed', error: 'Download session expired. Tap retry.' });
}

export function resumeDownload(id: string) {
  const nativeTask = nativeTasks.get(id);
  if (nativeTask) {
    nativeTask.resume();
    store().update(id, { status: 'downloading' });
    return;
  }

  const startExpoResume = (saved: ExpoFileSystem.DownloadPauseState) => {
    const currentItem = store().items.find((i) => i.id === id);
    if (!currentItem || cancelledIds.has(id)) return;
    pausedIds.delete(id);
    cancelledIds.delete(id);
    activeExpoIds.add(id);
    store().update(id, { status: 'downloading', error: undefined });
    const token = ++expoRunSeq;
    expoRunTokens.set(id, token);
    const resumable = createExpoResumable(currentItem, saved.resumeData);
    expoTasks.set(id, resumable);
    void runExpoDownload(id, resumable, true, token);
  };

  const item = store().items.find((i) => i.id === id);
  if (!item) return;

  const saved = expoPausedStates.get(id);
  if (saved) {
    startExpoResume(saved);
    return;
  }

  const inFlightPause = expoPausing.get(id);
  if (inFlightPause) {
    store().update(id, { status: 'downloading', error: undefined });
    void inFlightPause.then((pausedState) => {
      if (pausedState) {
        startExpoResume(pausedState);
        return;
      }
      const latest = store().items.find((i) => i.id === id);
      if (latest && latest.status === 'downloading' && !activeExpoIds.has(id)) {
        store().update(id, { status: 'failed', error: 'Download session expired. Tap retry.' });
      }
    });
    return;
  }

  if (item.bytesDownloaded === 0) {
    store().update(id, { status: 'queued', error: undefined });
    pumpQueue();
    return;
  }

  store().update(id, { status: 'failed', error: 'Download session expired. Tap retry.' });
}

export async function retryDownload(id: string) {
  const item = store().items.find((i) => i.id === id);
  if (!item) return;

  cancelledIds.add(id);
  pausedIds.delete(id);
  expoPausedStates.delete(id);
  expoPausing.delete(id);
  expoRunTokens.set(id, ++expoRunSeq);
  activeExpoIds.delete(id);

  nativeTasks.get(id)?.stop();
  nativeTasks.delete(id);

  if (activeYtdlpIds.has(id)) {
    activeYtdlpIds.delete(id);
    await cancelOnDeviceDownload(id);
  }

  const expoTask = expoTasks.get(id);
  if (expoTask) {
    await expoTask.cancelAsync().catch(() => {});
    expoTasks.delete(id);
  }
  lastTick.delete(id);
  lastSpeedSample.delete(id);

  await deleteFile(item.destination);

  if (item.sourceType === 'ytdlp') {
    store().update(id, {
      status: 'queued',
      error: undefined,
      statusText: undefined,
      bytesDownloaded: 0,
      progressPct: 0,
    });
    pumpQueue();
    return;
  }

  probingIds.add(id);
  store().update(id, { status: 'queued', error: undefined, bytesDownloaded: 0 });
  try {
    const url = validateUrl(item.url);
    const probe = await probeMedia(url);
    await ensureDiskSpace(probe.contentLength);

    probingIds.delete(id);
    if (!store().items.some((i) => i.id === id)) return;

    store().update(id, {
      url: probe.finalUrl.toString(),
      destination: `${getDocumentsDir()}/${item.fileName}`,
      status: 'queued',
      error: undefined,
      bytesDownloaded: 0,
      bytesTotal: probe.contentLength,
      mimeType: probe.mimeType,
    });
    pumpQueue();
  } catch (e: any) {
    probingIds.delete(id);
    if (!store().items.some((i) => i.id === id)) return;
    store().update(id, { status: 'failed', error: e?.message ?? 'Retry failed.' });
    pumpQueue();
  }
}

export async function removeDownload(id: string) {
  const item = store().items.find((i) => i.id === id);
  cancelledIds.add(id);
  pausedIds.delete(id);
  probingIds.delete(id);
  expoPausedStates.delete(id);
  expoPausing.delete(id);
  expoRunTokens.set(id, ++expoRunSeq);
  activeExpoIds.delete(id);

  nativeTasks.get(id)?.stop();
  nativeTasks.delete(id);

  if (activeYtdlpIds.has(id)) {
    activeYtdlpIds.delete(id);
    await cancelOnDeviceDownload(id);
  }

  const expoTask = expoTasks.get(id);
  if (expoTask) {
    await expoTask.cancelAsync().catch(() => {});
    expoTasks.delete(id);
  }
  lastTick.delete(id);
  lastSpeedSample.delete(id);

  if (item) {
    await deleteFile(item.destination);
  }
  store().remove(id);
  pumpQueue();
}

export async function clearCompletedDownloads() {
  const completed = store().items.filter((i) => i.status === 'completed');
  if (completed.length === 0) return;

  await Promise.all(completed.map((item) => deleteFile(item.destination)));
  store().clearByIds(completed.map((i) => i.id));
}

/**
 * Exports a completed file so the user can access it outside the app:
 *  - Native Android APK: saves straight to Movies / Music / Pictures / Downloads via MediaStore
 *  - Expo Go / fallback: saves photos/videos to the device Media Library
 *  - When `silent` is false, falls back to the system Share sheet if direct export isn't available
 */
export async function exportToPublicDownloads(
  id: string,
  options?: { silent?: boolean },
): Promise<string> {
  const item = store().items.find((i) => i.id === id);
  if (!item || item.status !== 'completed') {
    throw new Error('Only completed downloads can be saved.');
  }

  if (!(await fileExists(item.destination))) {
    throw new Error('Downloaded file could not be found.');
  }

  // 1) Prefer native Android MediaStore / MediaScanner (works on ALL Android versions & ALL file types).
  if (Platform.OS === 'android' && !isExpoGo) {
    try {
      const saved = await saveFileToDeviceNative(
        item.destination,
        item.fileName,
        item.mimeType,
      );
      if (saved?.displayPath) {
        store().update(id, { exportedPath: saved.displayPath, autoSaveError: undefined });
        return saved.displayPath;
      }
    } catch {
      // Fall through to legacy RNFS / MediaLibrary fallback below.
    }
  }

  const native = getNativeModules();
  const isVisualMedia =
    item.mimeType?.startsWith('video/') || item.mimeType?.startsWith('image/');

  if (native) {
    if (Platform.OS !== 'android') {
      return item.destination;
    }

    const permitted = await requestLegacyStorageWritePermission();
    if (!permitted && !options?.silent) {
      throw new Error('Storage permission is required to save to Downloads.');
    }

    if (permitted) {
      const targetPath = `${native.fs.DownloadDirectoryPath}/${item.fileName}`;
      try {
        await native.fs.copyFile(item.destination, targetPath);
        await native.fs.scanFile(targetPath).catch(() => []);
        store().update(id, { exportedPath: targetPath, autoSaveError: undefined });
        return targetPath;
      } catch {
        // Android 10+ Scoped Storage fallback below.
      }
    }
  }

  const fileUri = item.destination.startsWith('file://')
    ? item.destination
    : `file://${item.destination}`;

  if (isVisualMedia) {
    const perm = item.mimeType?.startsWith('video/') ? 'video' : 'photo';
    const permission = await MediaLibrary.requestPermissionsAsync(true, [perm]).catch(() =>
      MediaLibrary.requestPermissionsAsync(true),
    );
    if (permission.granted) {
      await MediaLibrary.Asset.create(fileUri);
      const savedLabel = Platform.OS === 'ios' ? 'Photos' : 'Gallery / Movies';
      store().update(id, { exportedPath: savedLabel, autoSaveError: undefined });
      return `Saved to device ${savedLabel}`;
    }
  }

  if (options?.silent) {
    throw new Error('Auto-save skipped (storage permission unavailable).');
  }

  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(fileUri, {
      mimeType: item.mimeType,
      dialogTitle: `Save ${item.fileName}`,
    });
    store().update(id, { exportedPath: 'Exported via Share sheet', autoSaveError: undefined });
    return 'Saved via system Share sheet';
  }

  throw new Error('Sharing/exporting is not available on this device.');
}

export async function shareDownload(id: string): Promise<void> {
  const item = store().items.find((i) => i.id === id);
  if (!item || item.status !== 'completed') {
    throw new Error('Only completed downloads can be shared.');
  }
  if (!(await fileExists(item.destination))) {
    throw new Error('Downloaded file could not be found.');
  }
  const fileUri = item.destination.startsWith('file://')
    ? item.destination
    : `file://${item.destination}`;
  if (!(await Sharing.isAvailableAsync())) {
    throw new Error('Sharing is not available on this device.');
  }
  await Sharing.shareAsync(fileUri, {
    mimeType: item.mimeType,
    dialogTitle: item.title || item.fileName,
  });
}
