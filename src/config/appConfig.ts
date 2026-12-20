export const APP_CONFIG = {
  /** Fallback version string synced with android/app/build.gradle and app.json. */
  appVersion: '1.0.3',

  /** Public GitHub Releases API endpoint for mandatory in-app update checks. */
  githubReleasesApiUrl: 'https://api.github.com/repos/krishnesh1/SaverApp/releases/latest',

  /** Fallback direct APK download link. */
  latestApkFallbackUrl:
    'https://github.com/krishnesh1/SaverApp/releases/latest/download/SaverApp.apk',

  /** Maximum simultaneous active downloads to avoid exhausting network/battery. */
  maxConcurrentDownloads: 3,

  /** Minimum extra free disk space buffer (50 MB) required beyond file size. */
  minFreeDiskBufferBytes: 50 * 1024 * 1024,

  /** Minimum interval between interstitial ads (5 hours). */
  adIntervalMs: 5 * 60 * 60 * 1000,

  /**
   * Replace with your real AdMob Interstitial Ad Unit ID before building a release APK/AAB.
   * Example: 'ca-app-pub-3940256099942544/1033173712'
   */
  admobInterstitialUnitId: 'ca-app-pub-8864694210001530/2653939564',

  /** Link to your hosted privacy policy (required for Google Play Console). */
  privacyPolicyUrl: 'https://krishnesh1.github.io/SaverApp/privacy.html',
} as const;

export function hasConfiguredProductionAdUnit(): boolean {
  return !APP_CONFIG.admobInterstitialUnitId.includes('xxxx');
}
