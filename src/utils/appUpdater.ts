import Constants from 'expo-constants';
import { APP_CONFIG } from '../config/appConfig';
import { appStorage } from '../storage';
import { isExpoGo } from './runtime';
import {
  isNewerVersion,
  resolveUpdateFromRelease,
  type ResolvedUpdate,
  type UpdateReleasePayload,
} from './version';

const PENDING_UPDATE_KEY = 'updater.requiredUpdate';
const LAST_CHECK_KEY = 'updater.lastCheckedAt';
const CHECK_COOLDOWN_MS = 10 * 60 * 1000;

export type UpdateInfo = ResolvedUpdate;

export function getInstalledAppVersion(): string {
  // Prefer native binary version in standalone APKs; fall back to APP_CONFIG.
  const nativeVersion = Constants.nativeAppVersion;
  if (!isExpoGo && nativeVersion && nativeVersion.trim().length > 0) {
    return nativeVersion.trim();
  }
  return APP_CONFIG.appVersion;
}

async function readSavedRequiredUpdate(currentVersion: string): Promise<UpdateInfo | null> {
  try {
    const raw = await appStorage.getStringAsync(PENDING_UPDATE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as UpdateInfo;
    if (
      parsed?.latestVersion &&
      typeof parsed.downloadUrl === 'string' &&
      /^https:\/\//i.test(parsed.downloadUrl.trim()) &&
      isNewerVersion(parsed.latestVersion, currentVersion)
    ) {
      return { ...parsed, currentVersion, downloadUrl: parsed.downloadUrl.trim() };
    }
    // Installed version is now up to date or saved entry is malformed — clear blocker.
    appStorage.delete(PENDING_UPDATE_KEY);
  } catch {
    appStorage.delete(PENDING_UPDATE_KEY);
  }
  return null;
}

/**
 * Returns true only when the server explicitly responds 404 or 410 for the APK URL.
 * Any network error, timeout, or HEAD rejection (e.g. 403/405) returns false so valid links still open.
 */
export async function isUpdateAssetMissing(url: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(url, { method: 'HEAD', signal: controller.signal });
    return res.status === 404 || res.status === 410;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Checks GitHub Releases for a newer full release that actually includes an `.apk` asset.
 * - Never blocks Expo Go dev previews.
 * - Never blocks on a release missing an APK asset (prevents 404 lockouts).
 * - Keeps blocking offline once a valid newer version has been discovered.
 * - Refreshes cached update info when forced or past cooldown so fixed/updated links take effect.
 */
export async function checkForRequiredUpdate(force = false): Promise<UpdateInfo | null> {
  if (isExpoGo) return null;

  const currentVersion = getInstalledAppVersion();
  const saved = await readSavedRequiredUpdate(currentVersion);

  const lastChecked = (await appStorage.getNumberAsync(LAST_CHECK_KEY)) ?? 0;
  if (!force && Date.now() - lastChecked < CHECK_COOLDOWN_MS) {
    return saved;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(APP_CONFIG.githubReleasesApiUrl, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: controller.signal,
    });
    if (!res.ok) return saved;

    appStorage.setNumber(LAST_CHECK_KEY, Date.now());
    const data = (await res.json()) as UpdateReleasePayload;
    const info = resolveUpdateFromRelease(data, currentVersion);
    if (!info) {
      // Latest release was rolled back or is missing its APK asset — do not trap user on a 404 link.
      appStorage.delete(PENDING_UPDATE_KEY);
      return null;
    }

    appStorage.setString(PENDING_UPDATE_KEY, JSON.stringify(info));
    return info;
  } catch {
    return saved;
  } finally {
    clearTimeout(timer);
  }
}
