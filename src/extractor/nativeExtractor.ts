import { NativeEventEmitter, NativeModules, Platform } from 'react-native';
import { isExpoGo } from '../utils/runtime';
import type { ExtractResult } from './api';

type NativeYoutubeDlSpec = {
  init: () => Promise<boolean>;
  getVersion: () => Promise<string | null>;
  updateYoutubeDL: (channel?: string) => Promise<string>;
  clearExtractCache?: () => Promise<boolean>;
  clearBrowserCookies?: () => Promise<boolean>;
  getCookieHeaderForUrl?: (url: string) => Promise<string | null>;
  cancelExtracts?: () => Promise<boolean>;
  extract: (url: string) => Promise<ExtractResult>;
  download: (
    url: string,
    formatSelector: string | null,
    outputDir: string,
    baseFileName: string,
    taskId: string,
    isAudioOnly: boolean,
    audioFormat: string | null,
  ) => Promise<{ filePath: string; fileName: string; fileSize: number }>;
  saveToDeviceStorage?: (
    filePath: string,
    fileName: string,
    mimeType: string | null,
  ) => Promise<{ uri: string; displayPath: string }>;
  getMediaMetadata?: (
    filePath: string,
  ) => Promise<{
    thumbnailUri: string | null;
    durationMs: number;
    width: number;
    height: number;
  } | null>;
  openInAppPlayer?: (
    filePath: string,
    title: string | null,
    mimeType: string | null,
    thumbnailPath: string | null,
    isDark: boolean,
  ) => Promise<boolean>;
  cancel: (taskId: string) => Promise<boolean>;
};

export type NativeDownloadProgress = {
  taskId: string;
  progress: number;
  etaInSeconds: number;
  bytesDownloaded?: number;
  bytesTotal?: number;
  speedText?: string | null;
  phase?: 'preparing' | 'downloading' | 'merging' | 'converting';
  line: string;
};

function getNativeModule(): NativeYoutubeDlSpec | null {
  if (Platform.OS !== 'android' || isExpoGo) return null;
  const mod = NativeModules.SaverYoutubeDL as NativeYoutubeDlSpec | undefined;
  return mod && typeof mod.extract === 'function' && typeof mod.download === 'function'
    ? mod
    : null;
}

export function isNativeExtractorAvailable(): boolean {
  return getNativeModule() !== null;
}

export function hasNativePlayer(): boolean {
  const mod = getNativeModule();
  return Boolean(mod && typeof mod.openInAppPlayer === 'function');
}

let cachedEmitter: NativeEventEmitter | null = null;

function getEmitter(): NativeEventEmitter | null {
  const mod = getNativeModule();
  if (!mod) return null;
  if (!cachedEmitter) {
    cachedEmitter = new NativeEventEmitter(NativeModules.SaverYoutubeDL);
  }
  return cachedEmitter;
}

export async function getOnDeviceExtractorVersion(): Promise<string | null> {
  const mod = getNativeModule();
  if (!mod) return null;
  return mod.getVersion().catch(() => null);
}

export async function updateOnDeviceExtractor(
  channel: 'stable' | 'nightly' | 'master' = 'stable',
): Promise<string> {
  const mod = getNativeModule();
  if (!mod) {
    throw new Error('On-device extractor is only available in the standalone Android APK.');
  }
  return mod.updateYoutubeDL(channel);
}

export async function clearOnDeviceExtractCache(): Promise<void> {
  const mod = getNativeModule();
  if (!mod?.clearExtractCache) return;
  await mod.clearExtractCache().catch(() => {});
}

export async function clearNativeBrowserCookies(): Promise<void> {
  const mod = getNativeModule();
  if (!mod?.clearBrowserCookies) return;
  await mod.clearBrowserCookies().catch(() => {});
}

export async function getCookieHeaderForUrl(url: string): Promise<string | null> {
  const mod = getNativeModule();
  if (!mod?.getCookieHeaderForUrl) return null;
  return mod.getCookieHeaderForUrl(url).catch(() => null);
}

export async function cancelActiveExtracts(): Promise<void> {
  const mod = getNativeModule();
  if (!mod?.cancelExtracts) return;
  await mod.cancelExtracts().catch(() => {});
}

export async function extractOnDevice(url: string): Promise<ExtractResult> {
  const mod = getNativeModule();
  if (!mod) {
    throw new Error('On-device extractor is not available.');
  }
  return mod.extract(url);
}

export async function downloadOnDevice(args: {
  url: string;
  formatSelector?: string | null;
  outputDir: string;
  baseFileName: string;
  taskId: string;
  isAudioOnly?: boolean;
  audioFormat?: 'mp3' | 'm4a' | 'webm' | 'opus' | 'original';
  onProgress?: (event: NativeDownloadProgress) => void;
}): Promise<{ filePath: string; fileName: string; fileSize: number }> {
  const mod = getNativeModule();
  if (!mod) {
    throw new Error('On-device extractor is not available.');
  }

  const emitter = getEmitter();
  const sub =
    emitter && args.onProgress
      ? emitter.addListener('SaverYoutubeDLProgress', (rawEvent: unknown) => {
          const event = rawEvent as NativeDownloadProgress | undefined;
          if (event?.taskId === args.taskId) {
            args.onProgress?.(event);
          }
        })
      : null;

  try {
    return await mod.download(
      args.url,
      args.formatSelector ?? null,
      args.outputDir,
      args.baseFileName,
      args.taskId,
      Boolean(args.isAudioOnly),
      args.audioFormat ?? null,
    );
  } finally {
    sub?.remove();
  }
}

export async function saveFileToDeviceNative(
  filePath: string,
  fileName: string,
  mimeType?: string,
): Promise<{ uri: string; displayPath: string } | null> {
  const mod = getNativeModule();
  if (!mod?.saveToDeviceStorage) return null;
  return mod.saveToDeviceStorage(filePath, fileName, mimeType ?? null);
}

export async function getNativeMediaMetadata(filePath: string): Promise<{
  thumbnailUri: string | null;
  durationMs: number;
  width: number;
  height: number;
} | null> {
  const mod = getNativeModule();
  if (!mod?.getMediaMetadata) return null;
  return mod.getMediaMetadata(filePath).catch(() => null);
}

export async function openNativeInAppPlayer(args: {
  filePath: string;
  title?: string;
  mimeType?: string;
  thumbnailPath?: string;
  isDark: boolean;
}): Promise<boolean> {
  const mod = getNativeModule();
  if (!mod?.openInAppPlayer) return false;
  return mod.openInAppPlayer(
    args.filePath,
    args.title ?? null,
    args.mimeType ?? null,
    args.thumbnailPath ?? null,
    args.isDark,
  );
}

export async function cancelOnDeviceDownload(taskId: string): Promise<void> {
  const mod = getNativeModule();
  if (!mod) return;
  await mod.cancel(taskId).catch(() => {});
}
