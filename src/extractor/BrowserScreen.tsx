import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  BackHandler,
  FlatList,
  Image,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  WebView,
  type WebViewMessageEvent,
  type WebViewNavigation,
  type WebViewProps,
} from 'react-native-webview';
import {
  AudioIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  DownloadIcon,
  RefreshIcon,
  VideoIcon,
} from '../components/Icons';
import { useSettingsStore } from '../config/settingsStore';
import { enqueueExtractedDownload } from '../downloads/downloadManager';
import { useAppTheme } from '../theme/theme';
import { type ExtractResult, extractLink, getCachedExtract } from './api';
import {
  INJECTED_MEDIA_DETECTOR_JS,
  INSTAGRAM_LOGIN_URL,
  isInstagramLoginRequiredError,
  isInstagramPostUrl,
  isUnsupportedFeedUrl,
  normalizeBrowserInput,
  normalizeVideoPageUrl,
  parseBrowserPageReport,
} from './browserUtils';
import {
  cancelActiveExtracts,
  getCookieHeaderForUrl,
  isNativeExtractorAvailable,
} from './nativeExtractor';
import {
  buildDirectImageOptions,
  buildDirectVideoOptions,
  buildOptions,
  buildQuickOptions,
  type Option,
} from './options';

type WebViewHandle = {
  goBack: () => void;
  goForward: () => void;
  reload: () => void;
  stopLoading: () => void;
  injectJavaScript: (script: string) => void;
};

const TypedWebView = WebView as unknown as React.ForwardRefExoticComponent<
  WebViewProps & React.RefAttributes<WebViewHandle>
>;

const SITES: [string, string, string][] = [
  ['YouTube', 'https://m.youtube.com', 'youtube.com'],
  ['Instagram', 'https://www.instagram.com', 'instagram.com'],
  ['TikTok', 'https://www.tiktok.com', 'tiktok.com'],
  ['Facebook', 'https://m.facebook.com', 'facebook.com'],
  ['X', 'https://x.com', 'x.com'],
  ['Vimeo', 'https://vimeo.com', 'vimeo.com'],
  ['Dailymotion', 'https://www.dailymotion.com', 'dailymotion.com'],
  ['Reddit', 'https://www.reddit.com', 'reddit.com'],
];

const HOME_URL = SITES[0][1];
const ANDROID_MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

type Props = {
  isActive?: boolean;
  navigateRequest?: { url: string; id: number };
  onBeforeDownload?: () => Promise<void>;
  onOpenDownloads?: () => void;
};

function isPreferredOption(opt: Option, defaultQuality: string): boolean {
  if (opt.kind !== 'video') return false;
  const label = opt.label.toLowerCase();
  if (defaultQuality === 'best') return opt.key === 'best' || opt.key === 'quick-best';
  return label.includes(`${defaultQuality}p`);
}

export default function BrowserScreen({
  isActive = true,
  navigateRequest,
  onBeforeDownload,
  onOpenDownloads,
}: Props) {
  const theme = useAppTheme();
  const defaultQuality = useSettingsStore((s) => s.defaultQuality);

  const webViewRef = useRef<WebViewHandle>(null);
  const currentUrl = useRef(HOME_URL);
  const activeVideoPageUrl = useRef<string | null>(null);
  const pageTitle = useRef('');
  const detectedVideoUrls = useRef<string[]>([]);
  const detectedImageUrls = useRef<string[]>([]);
  const isEditingAddress = useRef(false);
  const fetchTokenRef = useRef(0);
  const prefetchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPrefetchedUrlRef = useRef<string | null>(null);

  const [sourceUri, setSourceUri] = useState(HOME_URL);
  const [addressText, setAddressText] = useState(HOME_URL);
  const [activeUrl, setActiveUrl] = useState(HOME_URL);
  const [canGoBack, setCanGoBack] = useState(false);
  const [canGoForward, setCanGoForward] = useState(false);
  const [pageLoading, setPageLoading] = useState(false);
  const [loadProgress, setLoadProgress] = useState(0);
  const [isVideoPlaying, setIsVideoPlaying] = useState(false);
  const [hasDetectedPhoto, setHasDetectedPhoto] = useState(false);

  // Unified download sheet state
  const [sheetOpen, setSheetOpen] = useState(false);
  const [mediaTab, setMediaTab] = useState<'video' | 'audio' | 'image'>('video');
  const [extractError, setExtractError] = useState<string | null>(null);
  const [loginPrompt, setLoginPrompt] = useState<{ loggedIn: boolean; message: string } | null>(null);
  const [sheetUrl, setSheetUrl] = useState('');
  const [sheetTitle, setSheetTitle] = useState('');
  const [extractData, setExtractData] = useState<ExtractResult | null>(null);
  const [directFallbackOptions, setDirectFallbackOptions] = useState<Option[]>([]);
  const [domImageOptions, setDomImageOptions] = useState<Option[]>([]);

  const [queueingKey, setQueueingKey] = useState<string | null>(null);
  const useOnDevice = isNativeExtractorAvailable();

  const navigateTo = useCallback((rawTarget: string) => {
    const nextUrl = normalizeBrowserInput(rawTarget);
    if (!nextUrl) return;
    Keyboard.dismiss();
    isEditingAddress.current = false;
    currentUrl.current = nextUrl;
    activeVideoPageUrl.current = null;
    detectedVideoUrls.current = [];
    detectedImageUrls.current = [];
    setIsVideoPlaying(false);
    setHasDetectedPhoto(false);
    setActiveUrl(nextUrl);
    setAddressText(nextUrl);

    if (nextUrl === sourceUri) {
      webViewRef.current?.injectJavaScript(
        `window.location.href = ${JSON.stringify(nextUrl)}; true;`,
      );
    } else {
      setSourceUri(nextUrl);
    }
  }, [sourceUri]);

  useEffect(() => {
    if (navigateRequest?.url) {
      setSheetOpen(false);
      navigateTo(navigateRequest.url);
    }
  }, [navigateRequest?.id, navigateRequest?.url, navigateTo]);

  const syncPageUrl = useCallback((url: string, title?: string) => {
    if (!url || url === 'about:blank') return;
    if (url !== currentUrl.current) {
      detectedVideoUrls.current = [];
      detectedImageUrls.current = [];
      activeVideoPageUrl.current = null;
      pageTitle.current = title ?? '';
      setIsVideoPlaying(false);
      setHasDetectedPhoto(false);
    } else if (title) {
      pageTitle.current = title;
    }
    currentUrl.current = url;
    setActiveUrl(url);
    if (!isEditingAddress.current) {
      setAddressText(url);
    }
  }, []);

  const onNav = useCallback(
    (s: WebViewNavigation) => {
      setCanGoBack(s.canGoBack);
      setCanGoForward(s.canGoForward);
      setPageLoading(s.loading);
      syncPageUrl(s.url, s.title);
    },
    [syncPageUrl],
  );

  const onWebMessage = useCallback(
    (e: WebViewMessageEvent) => {
      const report = parseBrowserPageReport(e.nativeEvent.data);
      if (!report) return;
      syncPageUrl(report.url, report.title);
      setIsVideoPlaying(report.isPlaying);
      activeVideoPageUrl.current = report.activeVideoPageUrl;
      if (report.videoUrls.length > 0) {
        detectedVideoUrls.current = report.videoUrls;
      }
      if (report.imageUrls && report.imageUrls.length > 0) {
        detectedImageUrls.current = report.imageUrls;
        setHasDetectedPhoto(true);
      } else if (!isInstagramPostUrl(report.url)) {
        detectedImageUrls.current = [];
        setHasDetectedPhoto(false);
      }

      // Silent prefetch while video plays so Save sheet opens with cached info.json ready.
      if (prefetchTimerRef.current) {
        clearTimeout(prefetchTimerRef.current);
        prefetchTimerRef.current = null;
      }
      if (report.isPlaying) {
        const candidate = normalizeVideoPageUrl(report.activeVideoPageUrl || report.url);
        if (
          candidate &&
          !isUnsupportedFeedUrl(candidate) &&
          candidate !== lastPrefetchedUrlRef.current &&
          !getCachedExtract(candidate)
        ) {
          prefetchTimerRef.current = setTimeout(() => {
            lastPrefetchedUrlRef.current = candidate;
            void extractLink(candidate)
              .then((res) => {
                // If user currently has the sheet open for this exact URL, smoothly swap in exact metadata.
                setExtractData((prev) => (prev ? prev : res));
              })
              .catch(() => {
                if (lastPrefetchedUrlRef.current === candidate) {
                  lastPrefetchedUrlRef.current = null;
                }
              });
          }, 250);
        }
      }
    },
    [syncPageUrl],
  );

  useEffect(() => {
    return () => {
      if (prefetchTimerRef.current) {
        clearTimeout(prefetchTimerRef.current);
      }
    };
  }, []);

  const openSheetForPage = useCallback(
    async (
      rawTargetUrl: string,
      titleSnapshot: string,
      domVideos: string[],
      domImages: string[],
      videoPlayingSnapshot: boolean,
      forceRefresh = false,
    ) => {
      const targetUrl = normalizeVideoPageUrl(rawTargetUrl) || rawTargetUrl;
      const token = ++fetchTokenRef.current;
      setExtractError(null);
      setLoginPrompt(null);
      setDirectFallbackOptions([]);
      setDomImageOptions([]);
      setSheetUrl(targetUrl);
      setSheetTitle(titleSnapshot);

      // Attach logged-in WebView cookies (local on-device only!) for private Instagram posts/photos.
      const cookieHeader = await getCookieHeaderForUrl(targetUrl);
      if (fetchTokenRef.current !== token) return;
      const isIgLoggedIn = Boolean(cookieHeader && cookieHeader.includes('sessionid='));
      const authHeaders: Record<string, string> = {
        'User-Agent': ANDROID_MOBILE_UA,
        ...(cookieHeader ? { Cookie: cookieHeader } : {}),
      };

      const builtDomImages =
        domImages.length > 0 ? buildDirectImageOptions(domImages, targetUrl, authHeaders) : [];
      if (builtDomImages.length > 0) {
        setDomImageOptions(builtDomImages);
        if (!videoPlayingSnapshot && isInstagramPostUrl(targetUrl)) {
          setMediaTab('image');
        }
      }

      if (!forceRefresh) {
        const cached = getCachedExtract(targetUrl);
        if (cached) {
          setExtractData(cached);
          const hasOnlyImages =
            cached.formats.length > 0 && cached.formats.every((f) => f.is_image);
          if (hasOnlyImages) {
            setMediaTab('image');
          }
          if (cached.formats.length === 0 && domVideos.length > 0) {
            setDirectFallbackOptions(buildDirectVideoOptions(domVideos, targetUrl, authHeaders));
          }
          return;
        }
      }

      if (isUnsupportedFeedUrl(targetUrl)) {
        const direct = buildDirectVideoOptions(domVideos, targetUrl, authHeaders);
        setExtractData(null);
        if (direct.length > 0) {
          setDirectFallbackOptions(direct);
        } else if (builtDomImages.length === 0) {
          setExtractError(
            'Open the specific video or Reel post first, or tap Share → Copy Link and paste it in the Video link tab.',
          );
        }
        return;
      }

      // On Instagram photo-only posts with DOM images already captured, skip useless yt-dlp call!
      if (!videoPlayingSnapshot && isInstagramPostUrl(targetUrl) && builtDomImages.length > 0 && !/\/(?:reel|reels)\//i.test(targetUrl)) {
        setExtractData(null);
        setMediaTab('image');
        return;
      }

      // Immediately show the single clean quality list (no background loading spinner below it!).
      setExtractData(null);

      // Silently populate exact sizes/codecs if not already cached.
      void extractLink(targetUrl, { forceRefresh })
        .then((result) => {
          if (fetchTokenRef.current !== token) return;
          setExtractData(result);
          const hasOnlyImages =
            result.formats.length > 0 && result.formats.every((f) => f.is_image);
          if (hasOnlyImages) {
            setMediaTab('image');
          }
          if (result.formats.length === 0 && domVideos.length > 0) {
            setDirectFallbackOptions(buildDirectVideoOptions(domVideos, targetUrl, authHeaders));
          }
        })
        .catch((err: any) => {
          if (fetchTokenRef.current !== token) return;
          const direct = buildDirectVideoOptions(domVideos, targetUrl, authHeaders);
          if (direct.length > 0) {
            setDirectFallbackOptions(direct);
          } else if (builtDomImages.length > 0) {
            setMediaTab('image');
          } else if (isInstagramLoginRequiredError(targetUrl, err?.message)) {
            setLoginPrompt({
              loggedIn: isIgLoggedIn,
              message: isIgLoggedIn
                ? 'This is a private account post. Your logged-in Instagram account may not have access — make sure you follow this profile, then try again.'
                : 'This is a private account post. Log in to Instagram with an account that follows this profile to continue.',
            });
            setExtractError(err?.message ?? 'Login required to view this private post.');
          } else if (err?.message && targetUrl.toLowerCase().includes('instagram.com')) {
            setExtractError(err.message);
          }
        });
    },
    [],
  );

  const onPressDownloadButton = useCallback(() => {
    const preferredUrl = activeVideoPageUrl.current || currentUrl.current;
    const isPhotoLikely = !isVideoPlaying && detectedImageUrls.current.length > 0 && isInstagramPostUrl(preferredUrl);
    setMediaTab(isPhotoLikely ? 'image' : 'video');
    setSheetOpen(true);
    void openSheetForPage(
      preferredUrl,
      pageTitle.current,
      [...detectedVideoUrls.current],
      [...detectedImageUrls.current],
      isVideoPlaying,
      false,
    );
  }, [openSheetForPage, isVideoPlaying]);

  const closeSheet = useCallback(() => {
    setSheetOpen(false);
  }, []);

  useEffect(() => {
    if (!isActive || Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (sheetOpen) {
        setSheetOpen(false);
        return true;
      }
      if (canGoBack && webViewRef.current) {
        webViewRef.current.goBack();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [isActive, sheetOpen, canGoBack]);

  // ONE unified list of options: exact extracted formats if cached/ready, DOM images for Insta photos/carousels, or clean presets.
  const allOptions = useMemo(() => {
    const merged: Option[] = [];
    if (extractData) {
      const extractorOpts = buildOptions(sheetUrl, extractData, useOnDevice);
      merged.push(...extractorOpts);
      if (extractData.formats.length === 0 && directFallbackOptions.length > 0) {
        merged.push(...directFallbackOptions);
      }
      if (!extractorOpts.some((o) => o.kind === 'image') && domImageOptions.length > 0) {
        merged.push(...domImageOptions);
      }
      return merged;
    }
    if (directFallbackOptions.length > 0) {
      return [...directFallbackOptions, ...domImageOptions];
    }
    if (domImageOptions.length > 0 && isInstagramPostUrl(sheetUrl) && !isVideoPlaying && !/\/(?:reel|reels)\//i.test(sheetUrl)) {
      return domImageOptions;
    }
    if (sheetUrl && !isUnsupportedFeedUrl(sheetUrl) && !loginPrompt) {
      return [...buildQuickOptions(sheetUrl, useOnDevice), ...domImageOptions];
    }
    return domImageOptions;
  }, [extractData, sheetUrl, directFallbackOptions, domImageOptions, useOnDevice, isVideoPlaying, loginPrompt]);

  const videoOptions = useMemo(() => allOptions.filter((o) => o.kind === 'video'), [allOptions]);
  const audioOptions = useMemo(() => allOptions.filter((o) => o.kind === 'audio'), [allOptions]);
  const imageOptions = useMemo(() => allOptions.filter((o) => o.kind === 'image'), [allOptions]);

  const effectiveTab: 'video' | 'audio' | 'image' =
    mediaTab === 'image' && imageOptions.length > 0
      ? 'image'
      : mediaTab === 'audio' && audioOptions.length > 0
        ? 'audio'
        : videoOptions.length > 0
          ? 'video'
          : imageOptions.length > 0
            ? 'image'
            : 'audio';

  const visibleOptions =
    effectiveTab === 'image'
      ? imageOptions
      : effectiveTab === 'audio'
        ? audioOptions
        : videoOptions;

  const onDownloadAllPhotos = async () => {
    if (queueingKey || imageOptions.length === 0) return;
    setQueueingKey('__all_photos__');
    const titleForFile = extractData?.title || sheetTitle || 'instagram_photo';
    try {
      await onBeforeDownload?.();
      for (const opt of imageOptions) {
        await enqueueExtractedDownload({
          url: opt.fromUrl,
          title: titleForFile,
          thumbnail: opt.fromUrl,
          ext: opt.ext,
          headers: opt.headers,
        });
      }
      setSheetOpen(false);
      onOpenDownloads?.();
    } catch (e: any) {
      Alert.alert('Could not download photos', e?.message ?? 'Unknown error');
    } finally {
      setQueueingKey(null);
    }
  };

  const onPickOption = async (opt: Option) => {
    if (queueingKey) return;
    const titleForFile = extractData?.title || sheetTitle || 'video';
    setQueueingKey(opt.key);
    // Cancel any background prefetch so the download gets 100% CPU & bandwidth instantly.
    fetchTokenRef.current += 1;
    void cancelActiveExtracts();

    try {
      await onBeforeDownload?.();
      await enqueueExtractedDownload({
        url: opt.fromUrl,
        title: titleForFile,
        thumbnail: opt.kind === 'image' ? opt.fromUrl : extractData?.thumbnail,
        ext: opt.ext,
        headers: opt.headers,
        onDevice: opt.onDevice,
      });
      setSheetOpen(false);
      if (onOpenDownloads) {
        onOpenDownloads();
      }
    } catch (e: any) {
      Alert.alert('Could not start download', e?.message ?? 'Unknown error');
    } finally {
      setQueueingKey(null);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: theme.bg }]}>
      {/* Browser Top Toolbar */}
      <View style={[styles.toolbar, { backgroundColor: theme.surface }]}>
        <Pressable
          style={[styles.navBtn, { backgroundColor: theme.inputBg }, !canGoBack && styles.navBtnDisabled]}
          onPress={() => webViewRef.current?.goBack()}
          disabled={!canGoBack}
          accessibilityLabel="Back"
        >
          <ChevronLeftIcon size={18} color={canGoBack ? theme.text : theme.textMuted} />
        </Pressable>

        <Pressable
          style={[styles.navBtn, { backgroundColor: theme.inputBg }, !canGoForward && styles.navBtnDisabled]}
          onPress={() => webViewRef.current?.goForward()}
          disabled={!canGoForward}
          accessibilityLabel="Forward"
        >
          <ChevronRightIcon size={18} color={canGoForward ? theme.text : theme.textMuted} />
        </Pressable>

        <TextInput
          style={[styles.urlInput, { backgroundColor: theme.inputBg, color: theme.text }]}
          value={addressText}
          onChangeText={setAddressText}
          onFocus={() => {
            isEditingAddress.current = true;
          }}
          onBlur={() => {
            isEditingAddress.current = false;
            setAddressText(currentUrl.current);
          }}
          onSubmitEditing={() => navigateTo(addressText)}
          placeholder="Search or enter website URL"
          placeholderTextColor={theme.textMuted}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          returnKeyType="go"
          selectTextOnFocus
        />

        <Pressable
          style={[styles.navBtn, { backgroundColor: theme.inputBg }]}
          onPress={() =>
            pageLoading ? webViewRef.current?.stopLoading() : webViewRef.current?.reload()
          }
          accessibilityLabel={pageLoading ? 'Stop loading' : 'Reload'}
        >
          {pageLoading ? (
            <CloseIcon size={15} color={theme.text} />
          ) : (
            <RefreshIcon size={16} color={theme.text} />
          )}
        </Pressable>
      </View>

      {pageLoading && (
        <View style={[styles.loadBarBg, { backgroundColor: theme.inputBg }]}>
          <View
            style={[
              styles.loadBarFill,
              { width: `${Math.max(loadProgress, 0.08) * 100}%`, backgroundColor: theme.accent },
            ]}
          />
        </View>
      )}

      {/* Quick Site Shortcuts */}
      <ScrollView
        horizontal
        style={[
          styles.sites,
          { backgroundColor: theme.surface, borderBottomColor: theme.border },
        ]}
        showsHorizontalScrollIndicator={false}
      >
        {SITES.map(([name, url, host]) => {
          const isCurrentSite = activeUrl.toLowerCase().includes(host);
          return (
            <Pressable
              key={name}
              style={[
                styles.chip,
                { backgroundColor: isCurrentSite ? theme.chipActiveBg : theme.chipBg },
              ]}
              onPress={() => navigateTo(url)}
            >
              <Text
                style={[
                  styles.chipText,
                  { color: isCurrentSite ? '#fff' : theme.textSecondary },
                ]}
              >
                {name}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {/* In-App Browser View */}
      <View style={styles.webWrap}>
        <TypedWebView
          ref={webViewRef}
          source={{ uri: sourceUri }}
          onNavigationStateChange={onNav}
          onLoadStart={() => setPageLoading(true)}
          onLoadEnd={() => {
            setPageLoading(false);
            setLoadProgress(1);
          }}
          onLoadProgress={({ nativeEvent }) => setLoadProgress(nativeEvent.progress)}
          onMessage={onWebMessage}
          injectedJavaScript={INJECTED_MEDIA_DETECTOR_JS}
          userAgent={Platform.OS === 'android' ? ANDROID_MOBILE_UA : undefined}
          javaScriptEnabled
          domStorageEnabled
          sharedCookiesEnabled
          thirdPartyCookiesEnabled
          allowsFullscreenVideo
          allowsInlineMediaPlayback
          setSupportMultipleWindows={false}
          onShouldStartLoadWithRequest={(req) => {
            const u = req.url.toLowerCase();
            return u.startsWith('https://') || u.startsWith('http://') || u === 'about:blank';
          }}
          style={[styles.webview, { backgroundColor: theme.bg }]}
        />

        {(isVideoPlaying || (hasDetectedPhoto && isInstagramPostUrl(activeUrl))) && (
          <Pressable
            style={({ pressed }) => [
              styles.fab,
              { backgroundColor: theme.accent, borderColor: '#60a5fa' },
              pressed && styles.fabPressed,
            ]}
            onPress={onPressDownloadButton}
            accessibilityLabel="Download media"
          >
            <DownloadIcon size={20} color="#fff" strokeWidth={2.3} />
            <Text style={styles.fabLabel}>
              {isVideoPlaying ? 'Download' : 'Save Photo'}
            </Text>
          </Pressable>
        )}
      </View>

      {/* Single Clean Quality Selection Sheet */}
      <Modal
        visible={sheetOpen}
        transparent
        animationType="slide"
        onRequestClose={closeSheet}
      >
        <View style={[styles.modalBackdrop, { backgroundColor: theme.overlay }]}>
          <Pressable style={styles.backdropTap} onPress={closeSheet} />
          <View style={[styles.sheet, { backgroundColor: theme.surface }]}>
            <View style={[styles.sheetHandle, { backgroundColor: theme.handle }]} />

            <View style={styles.sheetHeader}>
              <Text style={[styles.sheetHeaderTitle, { color: theme.text }]}>
                Select Quality
              </Text>
              <Pressable
                onPress={closeSheet}
                style={[styles.closeBtn, { backgroundColor: theme.buttonBg }]}
              >
                <Text style={[styles.closeBtnText, { color: theme.buttonText }]}>Close</Text>
              </Pressable>
            </View>

            {loginPrompt && allOptions.length === 0 ? (
              <View style={styles.centerState}>
                <View
                  style={[
                    styles.loginCard,
                    { backgroundColor: theme.accentSoft, borderColor: theme.accentBorder },
                  ]}
                >
                  <Text style={[styles.loginTitle, { color: theme.text }]}>
                    Private Account Post
                  </Text>
                  <Text style={[styles.loginBody, { color: theme.textSecondary }]}>
                    {loginPrompt.message}
                  </Text>
                  <View style={styles.loginActions}>
                    <Pressable
                      style={[styles.retryBtn, { backgroundColor: theme.accent, flex: 1, alignItems: 'center' }]}
                      onPress={() => {
                        setSheetOpen(false);
                        navigateTo(INSTAGRAM_LOGIN_URL);
                      }}
                    >
                      <Text style={styles.retryBtnText}>
                        {loginPrompt.loggedIn ? 'Switch / Open Instagram' : 'Log in to Instagram'}
                      </Text>
                    </Pressable>
                    <Pressable
                      style={[styles.closeBtn, { backgroundColor: theme.buttonBg, paddingVertical: 10 }]}
                      onPress={() =>
                        void openSheetForPage(
                          activeVideoPageUrl.current || currentUrl.current,
                          pageTitle.current,
                          [...detectedVideoUrls.current],
                          [...detectedImageUrls.current],
                          isVideoPlaying,
                          true,
                        )
                      }
                    >
                      <Text style={[styles.closeBtnText, { color: theme.buttonText }]}>Retry</Text>
                    </Pressable>
                  </View>
                </View>
              </View>
            ) : extractError && allOptions.length === 0 ? (
              <View style={styles.centerState}>
                <Text style={[styles.errorText, { color: theme.danger }]}>{extractError}</Text>
                <Pressable
                  style={[styles.retryBtn, { backgroundColor: theme.accent }]}
                  onPress={() =>
                    void openSheetForPage(
                      activeVideoPageUrl.current || currentUrl.current,
                      pageTitle.current,
                      [...detectedVideoUrls.current],
                      [...detectedImageUrls.current],
                      isVideoPlaying,
                      true,
                    )
                  }
                >
                  <Text style={styles.retryBtnText}>Try Again</Text>
                </Pressable>
              </View>
            ) : (
              <>
                <View style={styles.videoMetaRow}>
                  {extractData?.thumbnail ? (
                    <Image
                      source={{ uri: extractData.thumbnail }}
                      style={[styles.thumb, { backgroundColor: theme.card }]}
                    />
                  ) : null}
                  <View style={styles.videoMetaText}>
                    <Text style={[styles.videoTitle, { color: theme.text }]} numberOfLines={2}>
                      {extractData?.title || sheetTitle || 'Video'}
                    </Text>
                    {extractData?.uploader ? (
                      <Text
                        style={[styles.videoSub, { color: theme.textMuted }]}
                        numberOfLines={1}
                      >
                        {extractData.uploader}
                      </Text>
                    ) : null}
                  </View>
                </View>

                {/* Video / Audio / Photos tabs */}
                {(videoOptions.length > 0 ? 1 : 0) +
                  (audioOptions.length > 0 ? 1 : 0) +
                  (imageOptions.length > 0 ? 1 : 0) >
                  1 && (
                  <View style={[styles.segmentRow, { backgroundColor: theme.surfaceAlt }]}>
                    {videoOptions.length > 0 && (
                      <Pressable
                        style={[
                          styles.segmentBtn,
                          effectiveTab === 'video' && { backgroundColor: theme.accent },
                        ]}
                        onPress={() => setMediaTab('video')}
                      >
                        <VideoIcon
                          size={15}
                          color={effectiveTab === 'video' ? '#fff' : theme.textMuted}
                        />
                        <Text
                          style={[
                            styles.segmentText,
                            { color: effectiveTab === 'video' ? '#fff' : theme.textMuted },
                          ]}
                        >
                          Video ({videoOptions.length})
                        </Text>
                      </Pressable>
                    )}
                    {audioOptions.length > 0 && (
                      <Pressable
                        style={[
                          styles.segmentBtn,
                          effectiveTab === 'audio' && { backgroundColor: theme.accent },
                        ]}
                        onPress={() => setMediaTab('audio')}
                      >
                        <AudioIcon
                          size={15}
                          color={effectiveTab === 'audio' ? '#fff' : theme.textMuted}
                        />
                        <Text
                          style={[
                            styles.segmentText,
                            { color: effectiveTab === 'audio' ? '#fff' : theme.textMuted },
                          ]}
                        >
                          Audio ({audioOptions.length})
                        </Text>
                      </Pressable>
                    )}
                    {imageOptions.length > 0 && (
                      <Pressable
                        style={[
                          styles.segmentBtn,
                          effectiveTab === 'image' && { backgroundColor: theme.accent },
                        ]}
                        onPress={() => setMediaTab('image')}
                      >
                        <Text
                          style={[
                            styles.segmentText,
                            { color: effectiveTab === 'image' ? '#fff' : theme.textMuted },
                          ]}
                        >
                          Photos ({imageOptions.length})
                        </Text>
                      </Pressable>
                    )}
                  </View>
                )}

                {effectiveTab === 'image' && imageOptions.length > 1 && (
                  <Pressable
                    style={[
                      styles.retryBtn,
                      {
                        backgroundColor: theme.accent,
                        alignItems: 'center',
                        marginBottom: 10,
                      },
                      !!queueingKey && { opacity: 0.6 },
                    ]}
                    onPress={() => void onDownloadAllPhotos()}
                    disabled={!!queueingKey}
                  >
                    <Text style={styles.retryBtnText}>
                      {queueingKey === '__all_photos__'
                        ? 'Queueing…'
                        : `Download All Photos (${imageOptions.length})`}
                    </Text>
                  </Pressable>
                )}

                <FlatList
                  data={visibleOptions}
                  keyExtractor={(o) => o.key}
                  style={styles.optionsList}
                  renderItem={({ item }) => {
                    const preferred = isPreferredOption(item, defaultQuality);
                    return (
                      <Pressable
                        style={[
                          styles.optionRow,
                          {
                            backgroundColor: theme.card,
                            borderColor: preferred ? theme.accentBorder : theme.border,
                          },
                          queueingKey === item.key && { borderColor: theme.accent },
                          !!queueingKey && queueingKey !== item.key && { opacity: 0.45 },
                        ]}
                        onPress={() => void onPickOption(item)}
                        disabled={!!queueingKey}
                      >
                        {item.kind === 'image' && (
                          <Image
                            source={{
                              uri: item.fromUrl,
                              headers: item.headers,
                            }}
                            style={[styles.photoThumb, { backgroundColor: theme.surfaceAlt }]}
                          />
                        )}
                        <View style={{ flex: 1 }}>
                          <View style={styles.optionTitleRow}>
                            <Text style={[styles.optionLabel, { color: theme.text }]}>
                              {item.label}
                            </Text>
                            {preferred && (
                              <View style={[styles.prefBadge, { backgroundColor: theme.accentSoft }]}>
                                <Text style={[styles.prefBadgeText, { color: theme.accentText }]}>
                                  Default
                                </Text>
                              </View>
                            )}
                          </View>
                          {item.sub ? (
                            <Text style={[styles.optionSub, { color: theme.textMuted }]}>
                              {item.sub}
                            </Text>
                          ) : null}
                        </View>
                        <Text style={[styles.optionAction, { color: theme.accentText }]}>
                          {queueingKey === item.key ? 'Starting…' : 'Download'}
                        </Text>
                      </Pressable>
                    );
                  }}
                />
              </>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 6,
    gap: 6,
  },
  navBtn: {
    width: 34,
    height: 36,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navBtnDisabled: { opacity: 0.4 },
  urlInput: {
    flex: 1,
    height: 36,
    borderRadius: 10,
    paddingHorizontal: 10,
    fontSize: 13,
  },
  loadBarBg: { height: 2 },
  loadBarFill: { height: 2 },
  sites: {
    flexGrow: 0,
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  chip: {
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginRight: 8,
  },
  chipText: { fontSize: 12, fontWeight: '600' },
  webWrap: { flex: 1, position: 'relative' },
  webview: { flex: 1 },
  fab: {
    position: 'absolute',
    right: 16,
    bottom: 18,
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 18,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    borderWidth: 1,
  },
  fabPressed: { transform: [{ scale: 0.96 }] },
  fabLabel: { color: '#fff', fontSize: 15, fontWeight: '700', letterSpacing: 0.2 },
  modalBackdrop: { flex: 1, justifyContent: 'flex-end' },
  backdropTap: { flex: 1 },
  sheet: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: 16,
    paddingBottom: 24,
    paddingTop: 10,
    maxHeight: '76%',
  },
  sheetHandle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    marginBottom: 10,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  sheetHeaderTitle: { fontSize: 17, fontWeight: '700' },
  segmentRow: {
    flexDirection: 'row',
    borderRadius: 10,
    padding: 3,
    marginBottom: 10,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    flexDirection: 'row',
    gap: 6,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    borderRadius: 8,
  },
  segmentText: { fontSize: 13, fontWeight: '600' },
  closeBtn: {
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  closeBtnText: { fontSize: 13, fontWeight: '600' },
  centerState: { alignItems: 'center', paddingVertical: 24, gap: 12 },
  errorText: { fontSize: 14, fontWeight: '600', textAlign: 'center', lineHeight: 20 },
  loginCard: {
    width: '100%',
    borderRadius: 14,
    borderWidth: 1,
    padding: 16,
    gap: 10,
  },
  loginTitle: { fontSize: 16, fontWeight: '800' },
  loginBody: { fontSize: 13, lineHeight: 19 },
  loginActions: { flexDirection: 'row', gap: 8, marginTop: 4, alignItems: 'center' },
  retryBtn: { borderRadius: 10, paddingHorizontal: 20, paddingVertical: 10 },
  retryBtnText: { color: '#fff', fontWeight: '700' },
  videoMetaRow: { flexDirection: 'row', gap: 12, marginBottom: 12, alignItems: 'center' },
  thumb: { width: 96, height: 60, borderRadius: 8 },
  photoThumb: { width: 52, height: 52, borderRadius: 8 },
  videoMetaText: { flex: 1 },
  videoTitle: { fontSize: 14, fontWeight: '600' },
  videoSub: { fontSize: 12, marginTop: 4 },
  optionsList: { maxHeight: 330 },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
    marginBottom: 8,
    gap: 10,
  },
  optionTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  optionLabel: { fontSize: 14, fontWeight: '700' },
  prefBadge: { borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  prefBadgeText: { fontSize: 10, fontWeight: '700' },
  optionSub: { fontSize: 12, marginTop: 2 },
  optionAction: { fontSize: 13, fontWeight: '700' },
});
