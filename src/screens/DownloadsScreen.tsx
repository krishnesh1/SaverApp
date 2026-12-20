import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  Easing,
  FlatList,
  Image,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import { initAds, showInterstitialIfDue } from '../ads/adFrequency';
import { AudioIcon, CheckIcon, PlayIcon, ShareIcon, VideoIcon } from '../components/Icons';
import { InAppPlayerModal } from '../components/InAppPlayerModal';
import { APP_CONFIG } from '../config/appConfig';
import {
  clearCompletedDownloads,
  enqueueDownload,
  exportToPublicDownloads,
  initDownloadManager,
  pauseDownload,
  removeDownload,
  resumeDownload,
  retryDownload,
  shareDownload,
} from '../downloads/downloadManager';
import { useDownloadStore } from '../downloads/downloadStore';
import { extractLink } from '../downloads/linkExtractor';
import type { DownloadItem } from '../downloads/types';
import { hasNativePlayer, openNativeInAppPlayer } from '../extractor/nativeExtractor';
import { useIncomingLink } from '../hooks/useIncomingLink';
import { useAppTheme } from '../theme/theme';
import { requestNotificationPermission } from '../utils/permissions';

const mb = (n: number) => (n / 1024 / 1024).toFixed(1);

const formatDuration = (ms?: number) => {
  if (!ms || ms <= 0) return null;
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (v: number) => String(v).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
};

const isVideoItem = (item: DownloadItem) =>
  Boolean(item.mimeType?.startsWith('video/')) ||
  /\.(mp4|m4v|mov|webm|mkv|avi|3gp)$/i.test(item.fileName);

const isAudioItem = (item: DownloadItem) =>
  Boolean(item.isAudioOnly) ||
  Boolean(item.mimeType?.startsWith('audio/')) ||
  /\.(mp3|m4a|aac|ogg|opus|wav|flac)$/i.test(item.fileName);

const isImageItem = (item: DownloadItem) =>
  Boolean(item.mimeType?.startsWith('image/')) ||
  /\.(jpg|jpeg|png|webp|gif|heic)$/i.test(item.fileName);

const isPlayableItem = (item: DownloadItem) =>
  item.status === 'completed' && (isVideoItem(item) || isAudioItem(item) || isImageItem(item));

const fileExtBadge = (fileName: string) => {
  const ext = fileName.split('.').pop()?.toUpperCase() ?? '';
  return ext.length <= 5 ? ext : '';
};

const VIDEO_PAGE_HOST_RE =
  /(?:^|\.)(youtube\.com|youtu\.be|instagram\.com|instagr\.am|tiktok\.com|facebook\.com|fb\.watch|fb\.com|x\.com|twitter\.com|vimeo\.com|dailymotion\.com|twitch\.tv|reddit\.com|redd\.it|threads\.net|pinterest\.com|pin\.it|snapchat\.com|soundcloud\.com|bilibili\.com|b23\.tv|rumble\.com|streamable\.com|odysee\.com|linkedin\.com|tumblr\.com)$/i;

function isKnownWebpageHost(rawUrl: string): boolean {
  try {
    const { hostname } = new URL(rawUrl);
    return VIDEO_PAGE_HOST_RE.test(hostname);
  } catch {
    return false;
  }
}

function shouldFallbackToExtractor(errorMessage?: string): boolean {
  if (!errorMessage) return false;
  const msg = errorMessage.toLowerCase();
  return (
    msg.includes('webpage') ||
    msg.includes('status 401') ||
    msg.includes('status 403') ||
    msg.includes('status 406') ||
    msg.includes('status 429')
  );
}

/** Smooth animated progress bar so active downloads always show clear motion. */
function AnimatedProgressBar({
  pct,
  active,
  indeterminate,
  completed,
  failed,
  bgColor,
  fillColor,
  successColor,
  dangerColor,
}: {
  pct: number;
  active: boolean;
  indeterminate: boolean;
  completed: boolean;
  failed: boolean;
  bgColor: string;
  fillColor: string;
  successColor: string;
  dangerColor: string;
}) {
  const slideAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!indeterminate || !active) {
      slideAnim.stopAnimation();
      return;
    }
    slideAnim.setValue(0);
    const loop = Animated.loop(
      Animated.timing(slideAnim, {
        toValue: 1,
        duration: 1150,
        easing: Easing.inOut(Easing.ease),
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [indeterminate, active, slideAnim]);

  const barColor = completed ? successColor : failed ? dangerColor : fillColor;

  if (indeterminate && active) {
    const translateX = slideAnim.interpolate({
      inputRange: [0, 1],
      outputRange: [-90, 260],
    });
    return (
      <View style={[s.barBg, { backgroundColor: bgColor }]}>
        <Animated.View
          style={[
            s.barIndeterminate,
            { backgroundColor: barColor, transform: [{ translateX }] },
          ]}
        />
      </View>
    );
  }

  return (
    <View style={[s.barBg, { backgroundColor: bgColor }]}>
      <View
        style={[
          s.barFill,
          { width: `${Math.max(0, Math.min(pct * 100, 100))}%`, backgroundColor: barColor },
        ]}
      />
    </View>
  );
}

type Props = {
  onWebpageLink?: (url: string) => void;
};

export default function DownloadsScreen({ onWebpageLink }: Props) {
  const theme = useAppTheme();
  const items = useDownloadStore((s) => s.items);
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [playingItem, setPlayingItem] = useState<DownloadItem | null>(null);
  const { incoming, markHandled } = useIncomingLink();
  const seenCompletedRef = useRef<Set<string> | null>(null);
  const isPremium = false; // wire to Play Billing / RevenueCat entitlement

  useEffect(() => {
    requestNotificationPermission().catch(() => {});
    initAds(isPremium).catch(() => {});
    initDownloadManager().catch(() => {});

    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        showInterstitialIfDue(isPremium).catch(() => {});
      }
    });
    return () => sub.remove();
  }, [isPremium]);

  useEffect(() => {
    const completedIds = items.filter((i) => i.status === 'completed').map((i) => i.id);
    if (seenCompletedRef.current === null) {
      seenCompletedRef.current = new Set(completedIds);
      return;
    }

    const hasNewCompletion = completedIds.some((id) => !seenCompletedRef.current!.has(id));
    seenCompletedRef.current = new Set(completedIds);

    if (hasNewCompletion) {
      showInterstitialIfDue(isPremium).catch(() => {});
    }
  }, [items, isPremium]);

  const paste = async () => {
    try {
      const text = await Clipboard.getStringAsync();
      if (text) setLink(extractLink(text) ?? text.trim());
    } catch {
      Alert.alert('Clipboard unavailable', 'Could not read from clipboard.');
    }
  };

  const startDownload = async (rawUrl: string): Promise<boolean> => {
    const trimmed = rawUrl.trim();
    if (!trimmed) return false;
    const targetUrl = extractLink(trimmed) ?? trimmed;

    if (onWebpageLink && isKnownWebpageHost(targetUrl)) {
      onWebpageLink(targetUrl);
      return true;
    }

    setBusy(true);
    try {
      await enqueueDownload(targetUrl);
      return true;
    } catch (e: any) {
      if (onWebpageLink && shouldFallbackToExtractor(e?.message)) {
        onWebpageLink(targetUrl);
        return true;
      }
      Alert.alert('Cannot download', e?.message ?? 'Something went wrong.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    if (await startDownload(link)) {
      setLink('');
    }
  };

  const acceptIncoming = async () => {
    if (!incoming) return;
    const url = incoming.url;
    markHandled();
    await startDownload(url);
  };

  const handleOpenMedia = async (item: DownloadItem) => {
    if (!isPlayableItem(item)) return;
    if (hasNativePlayer() && !isImageItem(item)) {
      try {
        const opened = await openNativeInAppPlayer({
          filePath: item.destination,
          title: item.title || item.fileName,
          mimeType: item.mimeType,
          thumbnailPath: item.localThumbnail ?? undefined,
          isDark: theme.isDark,
        });
        if (opened) return;
      } catch {
        // Fall back to JS modal player below.
      }
    }
    setPlayingItem(item);
  };

  const handleRetrySave = async (item: DownloadItem) => {
    setSavingId(item.id);
    try {
      const dest = await exportToPublicDownloads(item.id);
      Alert.alert('Saved to device', dest);
    } catch (e: any) {
      Alert.alert('Save failed', e?.message ?? 'Could not save file.');
    } finally {
      setSavingId(null);
    }
  };

  const confirmDelete = (item: DownloadItem) => {
    if (item.status === 'downloading' || item.status === 'paused' || item.status === 'queued') {
      Alert.alert('Cancel download?', `Remove "${item.title || item.fileName}" from the queue?`, [
        { text: 'Keep', style: 'cancel' },
        { text: 'Remove', style: 'destructive', onPress: () => removeDownload(item.id) },
      ]);
      return;
    }
    removeDownload(item.id);
  };

  const activeCount = items.filter(
    (i) => i.status === 'downloading' || i.status === 'queued',
  ).length;
  const completedCount = items.filter((i) => i.status === 'completed').length;

  const renderItem = ({ item }: { item: DownloadItem }) => {
    const isCompleted = item.status === 'completed';
    const isDownloading = item.status === 'downloading';
    const isFailed = item.status === 'failed';
    const video = isVideoItem(item);
    const audio = isAudioItem(item);
    const playable = isPlayableItem(item);
    const thumbUri = item.localThumbnail || item.thumbnail;
    const durationLabel = formatDuration(item.durationMs);
    const extBadge = fileExtBadge(item.fileName);

    const hasExactPct =
      item.bytesTotal > 0 || (typeof item.progressPct === 'number' && item.progressPct > 0);
    const pct =
      item.bytesTotal > 0
        ? Math.min(item.bytesDownloaded / item.bytesTotal, 1)
        : typeof item.progressPct === 'number'
          ? Math.min(Math.max(item.progressPct, 0) / 100, 1)
          : isCompleted
            ? 1
            : 0;
    const pctNumber = Math.round(pct * 100);
    const indeterminate =
      isDownloading && !hasExactPct && item.phase !== 'merging' && item.phase !== 'converting';

    const sizeText =
      item.bytesTotal > 0
        ? `${mb(item.bytesDownloaded)} / ${mb(item.bytesTotal)} MB`
        : item.bytesDownloaded > 0
          ? `${mb(item.bytesDownloaded)} MB`
          : '';

    const statusHeadline = isCompleted
      ? item.exportedPath
        ? 'Saved to device'
        : item.autoSaveError
          ? 'Downloaded (tap Save)'
          : 'Completed'
      : isDownloading
        ? item.phase === 'merging'
          ? 'Merging video & audio…'
          : item.phase === 'converting'
            ? 'Converting audio…'
            : hasExactPct
              ? `${pctNumber}%`
              : item.statusText || 'Connecting…'
        : item.status === 'queued'
          ? 'Queued'
          : item.status === 'paused'
            ? hasExactPct
              ? `Paused · ${pctNumber}%`
              : 'Paused'
            : 'Failed';

    const isYtdlpActive = item.sourceType === 'ytdlp' && isDownloading;

    const metaParts: string[] = [];
    if (sizeText) metaParts.push(sizeText);
    if (isDownloading && item.speedText) metaParts.push(item.speedText);
    else if (isDownloading && item.statusText && hasExactPct && !item.speedText) {
      metaParts.push(item.statusText);
    }
    if (isCompleted && item.exportedPath && !item.exportedPath.startsWith('Saved')) {
      metaParts.push(item.exportedPath.split('/').slice(-2).join('/'));
    }

    return (
      <View style={[s.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <Pressable
          style={s.cardTop}
          disabled={!playable}
          onPress={() => void handleOpenMedia(item)}
        >
          {/* Media Thumbnail / Poster */}
          <View
            style={[
              s.thumbWrap,
              {
                backgroundColor: audio ? theme.purpleSoft : theme.surfaceAlt,
                borderColor: theme.border,
              },
            ]}
          >
            {thumbUri ? (
              <Image source={{ uri: thumbUri }} style={s.thumbImg} resizeMode="cover" />
            ) : audio ? (
              <AudioIcon size={26} color={theme.purple} strokeWidth={2.2} />
            ) : video ? (
              <VideoIcon size={26} color={theme.accentText} strokeWidth={2} />
            ) : (
              <Text style={[s.extFallback, { color: theme.textMuted }]}>{extBadge || 'FILE'}</Text>
            )}

            {playable && (
              <View style={s.playOverlay}>
                <View style={s.playCircle}>
                  <PlayIcon size={12} color="#fff" />
                </View>
              </View>
            )}

            {(durationLabel || extBadge) && (
              <View style={s.thumbBadge}>
                <Text style={s.thumbBadgeText}>
                  {durationLabel || extBadge}
                </Text>
              </View>
            )}
          </View>

          {/* Details */}
          <View style={{ flex: 1 }}>
            <Text style={[s.name, { color: theme.text }]} numberOfLines={2}>
              {item.title || item.fileName}
            </Text>
            <View style={s.statusRow}>
              {isCompleted && item.exportedPath && (
                <CheckIcon size={13} color={theme.success} strokeWidth={2.6} />
              )}
              <Text
                style={[
                  s.statusLabel,
                  {
                    color: isCompleted
                      ? theme.success
                      : isFailed
                        ? theme.danger
                        : isDownloading
                          ? theme.accentText
                          : theme.textMuted,
                  },
                ]}
                numberOfLines={1}
              >
                {statusHeadline}
              </Text>
              {metaParts.length > 0 && (
                <Text style={[s.metaInline, { color: theme.textMuted }]} numberOfLines={1}>
                  {' · '}
                  {metaParts.join(' · ')}
                </Text>
              )}
            </View>
            {item.error ? (
              <Text style={[s.errorMeta, { color: theme.danger }]} numberOfLines={2}>
                {item.error}
              </Text>
            ) : playable ? (
              <Text style={[s.tapHint, { color: theme.textMuted }]}>
                Tap to {audio ? 'play audio' : isImageItem(item) ? 'view' : 'watch'} in app
              </Text>
            ) : null}
          </View>
        </Pressable>

        {!isCompleted && (
          <AnimatedProgressBar
            pct={pct}
            active={isDownloading}
            indeterminate={indeterminate}
            completed={isCompleted}
            failed={isFailed}
            bgColor={theme.progressBg}
            fillColor={theme.accent}
            successColor={theme.success}
            dangerColor={theme.danger}
          />
        )}

        <View style={s.row}>
          {playable && (
            <Pressable
              style={[s.btnPrimary, { backgroundColor: theme.accent }]}
              onPress={() => void handleOpenMedia(item)}
            >
              <PlayIcon size={11} color="#fff" />
              <Text style={s.btnPrimaryText}>{audio ? 'Play' : 'Watch'}</Text>
            </Pressable>
          )}
          {(isDownloading || item.status === 'queued') && (
            <Btn
              label={isYtdlpActive ? 'Cancel' : 'Pause'}
              onPress={() => pauseDownload(item.id)}
              bg={theme.buttonBg}
              fg={theme.buttonText}
            />
          )}
          {item.status === 'paused' && (
            <Btn
              label="Resume"
              onPress={() => resumeDownload(item.id)}
              bg={theme.accent}
              fg="#fff"
            />
          )}
          {isFailed && (
            <Btn
              label="Retry"
              onPress={() => retryDownload(item.id)}
              bg={theme.accent}
              fg="#fff"
            />
          )}
          {isCompleted && item.autoSaveError && (
            <Btn
              label={savingId === item.id ? 'Saving…' : 'Save'}
              onPress={() => void handleRetrySave(item)}
              disabled={savingId === item.id}
              bg={theme.buttonBg}
              fg={theme.buttonText}
            />
          )}
          {isCompleted && (
            <Pressable
              style={[s.btn, { backgroundColor: theme.buttonBg, flexDirection: 'row', gap: 5, alignItems: 'center' }]}
              onPress={() => void shareDownload(item.id).catch((e) => Alert.alert('Share failed', e?.message ?? 'Error'))}
            >
              <ShareIcon size={13} color={theme.buttonText} />
              <Text style={[s.btnText, { color: theme.buttonText }]}>Share</Text>
            </Pressable>
          )}
          <Btn
            label="Delete"
            onPress={() => confirmDelete(item)}
            bg={theme.dangerSoft}
            fg={theme.danger}
          />
        </View>
      </View>
    );
  };

  const canSubmit = link.trim().length > 0 && !busy;

  return (
    <SafeAreaView style={[s.safe, { backgroundColor: theme.bg }]} edges={['top']}>
      <View style={[s.container, { backgroundColor: theme.bg }]}>
        <View style={s.header}>
          <View>
            <Text style={[s.title, { color: theme.text }]}>Downloads</Text>
            <Text style={[s.subtitle, { color: theme.textMuted }]}>
              {activeCount} active · {completedCount} completed
            </Text>
          </View>
          {completedCount > 0 && (
            <Btn
              label="Clear Done"
              onPress={() => clearCompletedDownloads()}
              bg={theme.buttonBg}
              fg={theme.buttonText}
            />
          )}
        </View>

        {incoming && (
          <View
            style={[
              s.banner,
              { backgroundColor: theme.accentSoft, borderColor: theme.accentBorder },
            ]}
          >
            <Text style={[s.bannerTitle, { color: theme.accentText }]}>
              {incoming.source === 'share' ? 'Shared link detected' : 'Link found in clipboard'}
            </Text>
            <Text style={[s.bannerUrl, { color: theme.text }]} numberOfLines={2}>
              {incoming.url}
            </Text>
            <View style={s.row}>
              <Btn
                label="Download"
                onPress={acceptIncoming}
                disabled={busy}
                bg={theme.accent}
                fg="#fff"
              />
              <Btn
                label="Fill Input"
                onPress={() => {
                  setLink(incoming.url);
                  markHandled();
                }}
                bg={theme.buttonBg}
                fg={theme.buttonText}
              />
              <Btn
                label="Dismiss"
                onPress={markHandled}
                bg={theme.buttonBg}
                fg={theme.textMuted}
              />
            </View>
          </View>
        )}

        <View style={s.inputRow}>
          <TextInput
            style={[
              s.input,
              {
                backgroundColor: theme.inputBg,
                color: theme.text,
                borderColor: theme.border,
              },
            ]}
            placeholder="Paste a video or file link (https://…)"
            placeholderTextColor={theme.textMuted}
            value={link}
            onChangeText={setLink}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="go"
            onSubmitEditing={canSubmit ? submit : undefined}
          />
          <Btn label="Paste" onPress={paste} bg={theme.buttonBg} fg={theme.buttonText} />
        </View>
        <TouchableOpacity
          style={[s.primary, { backgroundColor: theme.accent }, !canSubmit && { opacity: 0.5 }]}
          disabled={!canSubmit}
          onPress={submit}
        >
          {busy ? <ActivityIndicator color="#fff" /> : <Text style={s.primaryText}>Download</Text>}
        </TouchableOpacity>
        <FlatList
          data={items}
          keyExtractor={(i) => i.id}
          renderItem={renderItem}
          ListEmptyComponent={
            <Text style={[s.empty, { color: theme.textMuted }]}>
              No downloads yet. Browse a video or paste an HTTPS link to start.
            </Text>
          }
          contentContainerStyle={{ paddingVertical: 12 }}
        />

        <View style={s.footer}>
          <Text style={[s.footerText, { color: theme.textMuted }]}>
            Download only files you own or have permission to save.
          </Text>
          {!APP_CONFIG.privacyPolicyUrl.includes('example.com') && (
            <TouchableOpacity
              onPress={() => Linking.openURL(APP_CONFIG.privacyPolicyUrl).catch(() => {})}
            >
              <Text style={[s.footerLink, { color: theme.accentText }]}>Privacy Policy</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

      <InAppPlayerModal item={playingItem} onClose={() => setPlayingItem(null)} />
    </SafeAreaView>
  );
}

const Btn = ({
  label,
  onPress,
  disabled,
  bg,
  fg,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  bg: string;
  fg: string;
}) => (
  <TouchableOpacity
    style={[s.btn, { backgroundColor: bg }, disabled && { opacity: 0.5 }]}
    onPress={onPress}
    disabled={disabled}
  >
    <Text style={[s.btnText, { color: fg }]}>{label}</Text>
  </TouchableOpacity>
);

const s = StyleSheet.create({
  safe: { flex: 1 },
  container: { flex: 1, padding: 16 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  title: { fontSize: 22, fontWeight: '800' },
  subtitle: { fontSize: 12, marginTop: 2 },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: {
    flex: 1,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    height: 46,
    fontSize: 14,
  },
  primary: {
    marginTop: 10,
    borderRadius: 10,
    height: 46,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  card: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    marginBottom: 10,
  },
  cardTop: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  thumbWrap: {
    width: 102,
    height: 66,
    borderRadius: 10,
    borderWidth: 1,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbImg: { width: '100%', height: '100%' },
  extFallback: { fontSize: 11, fontWeight: '800' },
  playOverlay: {
    position: 'absolute',
    inset: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.28)',
  },
  playCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(0,0,0,0.68)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.85)',
  },
  thumbBadge: {
    position: 'absolute',
    right: 4,
    bottom: 4,
    backgroundColor: 'rgba(0,0,0,0.72)',
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
  },
  thumbBadgeText: { color: '#fff', fontSize: 9, fontWeight: '700' },
  name: { fontSize: 14, fontWeight: '700', lineHeight: 19 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4, flexWrap: 'wrap' },
  statusLabel: { fontSize: 12, fontWeight: '700' },
  metaInline: { fontSize: 11 },
  errorMeta: { fontSize: 11, marginTop: 3 },
  tapHint: { fontSize: 11, marginTop: 3 },
  barBg: { height: 6, borderRadius: 3, marginTop: 10, overflow: 'hidden' },
  barFill: { height: 6, borderRadius: 3 },
  barIndeterminate: { width: 96, height: 6, borderRadius: 3 },
  row: { flexDirection: 'row', gap: 8, marginTop: 10, flexWrap: 'wrap', alignItems: 'center' },
  btnPrimary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 8,
  },
  btnPrimaryText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  btn: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8 },
  btnText: { fontSize: 13, fontWeight: '600' },
  empty: { textAlign: 'center', marginTop: 40, fontSize: 14 },
  banner: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
  },
  bannerTitle: { fontSize: 12, fontWeight: '700', marginBottom: 4 },
  bannerUrl: { fontSize: 13 },
  footer: { paddingTop: 8, alignItems: 'center', gap: 4 },
  footerText: { fontSize: 11, textAlign: 'center' },
  footerLink: { fontSize: 11, fontWeight: '600' },
});
