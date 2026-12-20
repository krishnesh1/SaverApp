import { NativeModules, TurboModuleRegistry } from 'react-native';
import { APP_CONFIG, hasConfiguredProductionAdUnit } from '../config/appConfig';
import { appStorage } from '../storage';
import { isExpoGo } from '../utils/runtime';

const KEY = 'ads.lastInterstitialAt';
export const AD_INTERVAL_MS = APP_CONFIG.adIntervalMs;

type GoogleMobileAdsModule = typeof import('react-native-google-mobile-ads');

let cachedAdsModule: GoogleMobileAdsModule | null | undefined;
let preloadedAd: ReturnType<GoogleMobileAdsModule['InterstitialAd']['createForAdRequest']> | null = null;
let isAdLoaded = false;
let isAdShowing = false;
let isAdLoading = false;
let showWhenLoaded = false;
let cleanupPreload: (() => void) | null = null;
let initPromise: Promise<void> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

function getAdsModule(): GoogleMobileAdsModule | null {
  if (cachedAdsModule !== undefined) return cachedAdsModule;
  const hasNative =
    !isExpoGo &&
    Boolean(
      TurboModuleRegistry.get('RNGoogleMobileAdsModule') ??
        NativeModules.RNGoogleMobileAdsModule,
    );
  if (!hasNative) {
    cachedAdsModule = null;
    return null;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cachedAdsModule = require('react-native-google-mobile-ads') as GoogleMobileAdsModule;
  } catch {
    cachedAdsModule = null;
  }
  return cachedAdsModule;
}

function getUnitId(ads: GoogleMobileAdsModule): string {
  return __DEV__ ? ads.TestIds.INTERSTITIAL : APP_CONFIG.admobInterstitialUnitId;
}

function clearRetryTimer(): void {
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
}

function resetAdState(): void {
  cleanupPreload?.();
  cleanupPreload = null;
  preloadedAd = null;
  isAdLoaded = false;
  isAdLoading = false;
  isAdShowing = false;
}

async function tryShowNow(ads: GoogleMobileAdsModule): Promise<boolean> {
  if (isAdShowing || !preloadedAd || !isAdLoaded) return false;
  if (!(await isAdDue())) {
    showWhenLoaded = false;
    return false;
  }
  try {
    showWhenLoaded = false;
    isAdShowing = true;
    await preloadedAd.show();
    return true;
  } catch {
    resetAdState();
    loadInterstitial(ads, false);
    return false;
  }
}

function loadInterstitial(ads: GoogleMobileAdsModule, autoShowWhenReady: boolean): void {
  if (!__DEV__ && !hasConfiguredProductionAdUnit()) return;
  if (autoShowWhenReady) {
    showWhenLoaded = true;
  }

  if (isAdLoaded && showWhenLoaded) {
    void tryShowNow(ads);
    return;
  }
  if (isAdLoading || isAdShowing || preloadedAd) return;

  clearRetryTimer();
  isAdLoading = true;
  const ad = ads.InterstitialAd.createForAdRequest(getUnitId(ads));
  preloadedAd = ad;

  const offLoaded = ad.addAdEventListener(ads.AdEventType.LOADED, () => {
    isAdLoading = false;
    isAdLoaded = true;
    if (showWhenLoaded) {
      void tryShowNow(ads);
    }
  });
  const offOpened = ad.addAdEventListener(ads.AdEventType.OPENED, () => {
    isAdLoaded = false;
    isAdLoading = false;
    isAdShowing = true;
    showWhenLoaded = false;
    // Start the 5-hour countdown from when the ad is actually shown.
    appStorage.setNumber(KEY, Date.now());
  });
  const offClosed = ad.addAdEventListener(ads.AdEventType.CLOSED, () => {
    resetAdState();
    showWhenLoaded = false;
    // Preload next ad silently so it's ready once 5 hours have elapsed.
    loadInterstitial(ads, false);
  });
  const offError = ad.addAdEventListener(ads.AdEventType.ERROR, () => {
    const shouldRetryShow = showWhenLoaded;
    resetAdState();
    // Retry once after a short backoff if an ad was due (e.g. cold network at launch).
    if (shouldRetryShow) {
      retryTimer = setTimeout(() => {
        retryTimer = null;
        void isAdDue().then((due) => {
          if (due) loadInterstitial(ads, true);
        });
      }, 20_000);
    }
  });

  cleanupPreload = () => {
    offLoaded();
    offOpened();
    offClosed();
    offError();
  };

  try {
    ad.load();
  } catch {
    resetAdState();
  }
}

export async function isAdDue(now = Date.now()): Promise<boolean> {
  const last = (await appStorage.getNumberAsync(KEY)) ?? 0;
  return now - last >= AD_INTERVAL_MS;
}

/**
 * Gather GDPR/UMP consent where required, initialize Google Mobile Ads SDK,
 * and on first open (or whenever 5+ hours have elapsed) load and display the
 * interstitial ad as soon as it is ready.
 */
export function initAds(isPremium = false): Promise<void> {
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const ads = getAdsModule();
    if (!ads) return;

    try {
      await ads.AdsConsent.requestInfoUpdate();
      await ads.AdsConsent.loadAndShowConsentFormIfRequired();
    } catch {
      // Consent errors should not block app startup or downloads.
    }

    try {
      await ads.default().initialize();
      if (!isPremium && (__DEV__ || hasConfiguredProductionAdUnit())) {
        const due = await isAdDue();
        loadInterstitial(ads, due);
      }
    } catch {
      // Fail gracefully if Play Services / network is unavailable.
    }
  })();

  return initPromise;
}

/**
 * Show an interstitial if the user is not premium and 5+ hours have passed
 * since the last ad opened (or on first app open).
 */
export async function showInterstitialIfDue(isPremium: boolean): Promise<void> {
  if (isPremium || isAdShowing) return;
  const ads = getAdsModule();
  if (!ads) return;
  if (!__DEV__ && !hasConfiguredProductionAdUnit()) return;
  if (!(await isAdDue())) return;

  if (preloadedAd && isAdLoaded) {
    await tryShowNow(ads);
    return;
  }

  // Queue showing as soon as the ad finishes loading.
  loadInterstitial(ads, true);
}
