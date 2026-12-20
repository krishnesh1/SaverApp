/** Pure semver and release-payload helpers (safe to import in Node unit tests). */
export type UpdateReleaseAsset = {
  name?: string;
  browser_download_url?: string;
};

export type UpdateReleasePayload = {
  tag_name?: string;
  body?: string;
  prerelease?: boolean;
  draft?: boolean;
  assets?: UpdateReleaseAsset[];
};

export type ResolvedUpdate = {
  latestVersion: string;
  currentVersion: string;
  downloadUrl: string;
  notes?: string;
};

export function parseVersion(raw: string | null | undefined): number[] {
  if (!raw) return [0, 0, 0];
  const cleaned = raw.trim().replace(/^v/i, '').split('-')[0];
  return cleaned
    .split('.')
    .slice(0, 3)
    .map((part) => {
      const n = Number.parseInt(part.replace(/[^\d]/g, ''), 10);
      return Number.isFinite(n) && n >= 0 ? n : 0;
    });
}

/** Returns true when `remote` is strictly newer than `current`. */
export function isNewerVersion(remote: string, current: string): boolean {
  const r = parseVersion(remote);
  const c = parseVersion(current);
  const len = Math.max(r.length, c.length, 3);
  for (let i = 0; i < len; i += 1) {
    const rv = r[i] ?? 0;
    const cv = c[i] ?? 0;
    if (rv > cv) return true;
    if (rv < cv) return false;
  }
  return false;
}

function isHttpsApkAsset(asset: UpdateReleaseAsset | null | undefined): asset is {
  name: string;
  browser_download_url: string;
} {
  return (
    typeof asset?.name === 'string' &&
    asset.name.trim().toLowerCase().endsWith('.apk') &&
    typeof asset.browser_download_url === 'string' &&
    /^https:\/\//i.test(asset.browser_download_url.trim())
  );
}

/** Picks an attached HTTPS `.apk` asset URL (preferring `SaverApp.apk`), or null if none exist. */
export function extractApkDownloadUrl(assets?: UpdateReleaseAsset[]): string | null {
  if (!Array.isArray(assets)) return null;
  const apkAssets = assets.filter(isHttpsApkAsset);
  if (apkAssets.length === 0) return null;
  const preferred = apkAssets.find((a) => a.name.trim().toLowerCase() === 'saverapp.apk');
  return (preferred ?? apkAssets[0]).browser_download_url.trim();
}

/**
 * Resolves a GitHub Releases API payload into a mandatory update only when
 * the release is published, strictly newer, AND has an attached HTTPS `.apk` asset.
 * Returning null when no APK is attached prevents locking users out on a 404 link.
 */
export function resolveUpdateFromRelease(
  data: UpdateReleasePayload | null | undefined,
  currentVersion: string,
): ResolvedUpdate | null {
  if (!data?.tag_name || data.draft || data.prerelease) return null;

  const latestVersion = data.tag_name.trim().replace(/^v/i, '');
  if (!isNewerVersion(latestVersion, currentVersion)) return null;

  const downloadUrl = extractApkDownloadUrl(data.assets);
  if (!downloadUrl) return null;

  const notes =
    typeof data.body === 'string' && data.body.trim()
      ? data.body.trim().slice(0, 320)
      : undefined;

  return { latestVersion, currentVersion, downloadUrl, notes };
}
