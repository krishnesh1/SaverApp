import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { AudioIcon, VideoIcon } from '../components/Icons';
import { PhotoPickerGrid } from '../components/PhotoPickerGrid';
import { useSettingsStore } from '../config/settingsStore';
import { enqueueExtractedDownload } from '../downloads/downloadManager';
import { extractLink as parseSharedUrl } from '../downloads/linkExtractor';
import { useAppTheme } from '../theme/theme';
import { type ExtractResult, extractLink, getCachedExtract } from './api';
import {
  INSTAGRAM_LOGIN_URL,
  isInstagramLoginRequiredError,
  normalizeVideoPageUrl,
} from './browserUtils';
import {
  cancelActiveExtracts,
  getCookieHeaderForUrl,
  isNativeExtractorAvailable,
} from './nativeExtractor';
import { buildOptions, type Option } from './options';

type Props = {
  incoming?: { url: string; id: number };
  onBeforeDownload?: () => Promise<void>;
  onOpenDownloads?: () => void;
  onOpenBrowserUrl?: (url: string) => void;
};

function isPreferredOption(opt: Option, defaultQuality: string): boolean {
  if (opt.kind !== 'video') return false;
  const label = opt.label.toLowerCase();
  if (defaultQuality === 'best') return opt.key === 'best' || opt.key === 'quick-best';
  return label.includes(`${defaultQuality}p`);
}

export default function ExtractScreen({
  incoming,
  onBeforeDownload,
  onOpenDownloads,
  onOpenBrowserUrl,
}: Props) {
  const theme = useAppTheme();
  const defaultQuality = useSettingsStore((s) => s.defaultQuality);

  const [link, setLink] = useState('');
  const [data, setData] = useState<ExtractResult | null>(null);
  const [fetchedLink, setFetchedLink] = useState('');
  const [activeLink, setActiveLink] = useState('');
  const [queueingKey, setQueueingKey] = useState<string | null>(null);
  const [mediaTab, setMediaTab] = useState<'video' | 'audio' | 'image'>('video');
  const [loading, setLoading] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [loginPrompt, setLoginPrompt] = useState<{ loggedIn: boolean; message: string } | null>(null);
  const fetchTokenRef = useRef(0);
  const useOnDevice = isNativeExtractorAvailable();

  const fetchLink = async (l: string, forceRefresh = false) => {
    const trimmed = l.trim();
    if (!trimmed) return;
    const rawTarget = parseSharedUrl(trimmed) ?? trimmed;
    const target = normalizeVideoPageUrl(rawTarget) || rawTarget;
    const token = ++fetchTokenRef.current;

    setLink(target);
    setActiveLink(target);
    setExtractError(null);
    setLoginPrompt(null);
    setMediaTab('video');

    if (!forceRefresh) {
      const cached = getCachedExtract(target);
      if (cached) {
        setLoading(false);
        setData(cached);
        setFetchedLink(target);
        if (cached.formats.length > 0 && cached.formats.every((f) => f.is_image)) {
          setMediaTab('image');
        }
        return;
      }
    }

    setData(null);
    setLoading(true);
    void extractLink(target, { forceRefresh })
      .then((res) => {
        if (fetchTokenRef.current !== token) return;
        setData(res);
        setFetchedLink(target);
        if (res.formats.length > 0 && res.formats.every((f) => f.is_image)) {
          setMediaTab('image');
        } else if (res.formats.length === 0) {
          setExtractError('No downloadable media found for this link.');
        }
      })
      .catch(async (err: any) => {
        if (fetchTokenRef.current !== token) return;
        if (isInstagramLoginRequiredError(target, err?.message)) {
          const cookieStr = await getCookieHeaderForUrl(target);
          if (fetchTokenRef.current !== token) return;
          const loggedIn = Boolean(cookieStr && cookieStr.includes('sessionid='));
          setLoginPrompt({
            loggedIn,
            message: loggedIn
              ? 'This is a private account post. Make sure your logged-in Instagram account follows this profile, or open the post in the Browser tab.'
              : 'This is a private account post. Log in to Instagram in the Browser tab with an account that follows this profile to continue.',
          });
          return;
        }
        setExtractError(err?.message ?? 'Could not load this link.');
      })
      .finally(() => {
        if (fetchTokenRef.current === token) {
          setLoading(false);
        }
      });
  };

  useEffect(() => {
    if (incoming?.url) {
      setLink(incoming.url);
      void fetchLink(incoming.url);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incoming?.id]);

  // Always show REAL extracted options (photos vs exact video/audio qualities) — never hardcoded fake presets!
  const allOptions = useMemo(() => {
    if (loginPrompt) return [];
    if (data && fetchedLink) {
      return buildOptions(fetchedLink, data, useOnDevice);
    }
    return [];
  }, [data, fetchedLink, useOnDevice, loginPrompt]);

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

  const onPaste = async () => {
    try {
      const text = await Clipboard.getStringAsync();
      if (!text) return;
      const extracted = parseSharedUrl(text);
      const next = extracted ?? text.trim();
      setLink(next);
      if (extracted) {
        void fetchLink(extracted);
      }
    } catch {
      Alert.alert('Clipboard unavailable', 'Could not read from clipboard.');
    }
  };

  const onPick = async (o: Option) => {
    if (queueingKey) return;
    setQueueingKey(o.key);
    fetchTokenRef.current += 1;
    void cancelActiveExtracts();
    try {
      await onBeforeDownload?.();
      await enqueueExtractedDownload({
        url: o.fromUrl,
        title: data?.title ?? (o.kind === 'image' ? 'instagram_photo' : 'video'),
        thumbnail: o.kind === 'image' ? o.fromUrl : data?.thumbnail,
        ext: o.ext,
        headers: o.headers,
        onDevice: o.onDevice,
      });
      if (onOpenDownloads) {
        onOpenDownloads();
      }
    } catch (e: any) {
      Alert.alert('Download failed', e?.message ?? 'Unknown error');
    } finally {
      setQueueingKey(null);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: theme.bg }]}>
      <Text style={[styles.heading, { color: theme.text }]}>Video Link</Text>
      <Text style={[styles.subheading, { color: theme.textMuted }]}>
        Paste a YouTube, Instagram, TikTok, or video URL to download
      </Text>

      <View style={styles.row}>
        <TextInput
          style={[
            styles.input,
            {
              backgroundColor: theme.inputBg,
              borderColor: theme.border,
              color: theme.text,
            },
          ]}
          placeholder="Paste YouTube, Shorts, Instagram, TikTok, or Facebook link"
          placeholderTextColor={theme.textMuted}
          value={link}
          onChangeText={setLink}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="go"
          onSubmitEditing={() => void fetchLink(link)}
        />
        <Pressable
          style={[styles.smallBtn, { backgroundColor: theme.buttonBg }]}
          onPress={() => void onPaste()}
        >
          <Text style={[styles.btnText, { color: theme.buttonText }]}>Paste</Text>
        </Pressable>
      </View>

      <Pressable
        style={[styles.mainBtn, { backgroundColor: theme.accent }, loading && { opacity: 0.7 }]}
        onPress={() => void fetchLink(link, true)}
        disabled={loading}
      >
        <Text style={styles.mainBtnText}>
          {loading ? 'Checking media…' : 'Get Download Options'}
        </Text>
      </Pressable>

      {loading && (
        <View style={styles.loadingCard}>
          <ActivityIndicator size="small" color={theme.accent} />
          <Text style={[styles.loadingText, { color: theme.textSecondary }]}>
            Detecting photo or video qualities…
          </Text>
        </View>
      )}

      {loginPrompt ? (
        <View
          style={[
            styles.loginCard,
            { backgroundColor: theme.accentSoft, borderColor: theme.accentBorder },
          ]}
        >
          <Text style={[styles.loginTitle, { color: theme.text }]}>Private Account Post</Text>
          <Text style={[styles.loginBody, { color: theme.textSecondary }]}>
            {loginPrompt.message}
          </Text>
          <View style={styles.loginActions}>
            {onOpenBrowserUrl && (
              <Pressable
                style={[styles.mainBtn, { backgroundColor: theme.accent, marginTop: 0, flex: 1 }]}
                onPress={() => onOpenBrowserUrl(loginPrompt.loggedIn ? activeLink : INSTAGRAM_LOGIN_URL)}
              >
                <Text style={styles.mainBtnText}>
                  {loginPrompt.loggedIn ? 'Open in Browser' : 'Log in to Instagram'}
                </Text>
              </Pressable>
            )}
            <Pressable
              style={[styles.smallBtn, { backgroundColor: theme.buttonBg, paddingVertical: 14 }]}
              onPress={() => void fetchLink(activeLink, true)}
            >
              <Text style={[styles.btnText, { color: theme.buttonText }]}>Retry</Text>
            </Pressable>
          </View>
        </View>
      ) : extractError ? (
        <View
          style={[
            styles.noticeBox,
            { backgroundColor: theme.dangerSoft, borderColor: theme.danger },
          ]}
        >
          <Text style={[styles.noticeText, { color: theme.danger }]}>{extractError}</Text>
        </View>
      ) : null}

      {allOptions.length > 0 && (
        <View style={{ flex: 1, marginTop: 16 }}>
          {data?.thumbnail ? (
            <Image
              source={{ uri: data.thumbnail }}
              style={[styles.thumb, { backgroundColor: theme.card }]}
            />
          ) : null}
          {data?.title ? (
            <Text style={[styles.title, { color: theme.text }]} numberOfLines={2}>
              {data.title}
            </Text>
          ) : null}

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

          {effectiveTab === 'image' ? (
            <PhotoPickerGrid
              options={imageOptions}
              busy={Boolean(queueingKey)}
              onDownload={async (selected) => {
                if (queueingKey || selected.length === 0) return;
                setQueueingKey('__photos__');
                try {
                  await onBeforeDownload?.();
                  for (const opt of selected) {
                    await enqueueExtractedDownload({
                      url: opt.fromUrl,
                      title: data?.title ?? 'photo',
                      thumbnail: opt.fromUrl,
                      ext: opt.ext,
                      headers: opt.headers,
                    });
                  }
                  onOpenDownloads?.();
                } catch (e: any) {
                  Alert.alert('Download failed', e?.message ?? 'Unknown error');
                } finally {
                  setQueueingKey(null);
                }
              }}
            />
          ) : (
            <FlatList
              data={visibleOptions}
              keyExtractor={(o) => o.key}
              renderItem={({ item }) => {
                const preferred = isPreferredOption(item, defaultQuality);
                return (
                  <Pressable
                    style={[
                      styles.option,
                      {
                        backgroundColor: theme.card,
                        borderColor: preferred ? theme.accentBorder : theme.border,
                      },
                      queueingKey === item.key && { borderColor: theme.accent },
                      !!queueingKey && queueingKey !== item.key && { opacity: 0.5 },
                    ]}
                    onPress={() => void onPick(item)}
                    disabled={!!queueingKey}
                  >
                    <View style={{ flex: 1 }}>
                      <View style={styles.optionTitleRow}>
                        <Text style={[styles.optionLabel, { color: theme.text }]}>{item.label}</Text>
                        {preferred && (
                          <View style={[styles.prefBadge, { backgroundColor: theme.accentSoft }]}>
                            <Text style={[styles.prefBadgeText, { color: theme.accentText }]}>
                              Default
                            </Text>
                          </View>
                        )}
                      </View>
                      {item.sub ? (
                        <Text style={[styles.optionSub, { color: theme.textMuted }]}>{item.sub}</Text>
                      ) : null}
                    </View>
                    <Text style={[styles.optionAction, { color: theme.accentText }]}>
                      {queueingKey === item.key ? 'Starting…' : 'Download'}
                    </Text>
                  </Pressable>
                );
              }}
            />
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 16 },
  heading: { fontSize: 22, fontWeight: '800' },
  subheading: { fontSize: 13, marginTop: 2, marginBottom: 14 },
  row: { flexDirection: 'row', gap: 8 },
  input: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 46,
    fontSize: 14,
  },
  smallBtn: { borderRadius: 10, paddingHorizontal: 16, justifyContent: 'center' },
  mainBtn: { borderRadius: 10, padding: 14, alignItems: 'center', marginTop: 10 },
  btnText: { fontWeight: '600', fontSize: 14 },
  mainBtnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  thumb: { height: 170, borderRadius: 12, marginBottom: 10 },
  photoThumb: { width: 52, height: 52, borderRadius: 8 },
  noticeBox: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    marginTop: 12,
  },
  noticeText: { fontSize: 13, fontWeight: '600', lineHeight: 18 },
  loadingCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingVertical: 22,
  },
  loadingText: { fontSize: 13, fontWeight: '600' },
  loginCard: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 16,
    marginTop: 14,
    gap: 8,
  },
  loginTitle: { fontSize: 16, fontWeight: '800' },
  loginBody: { fontSize: 13, lineHeight: 19 },
  loginActions: { flexDirection: 'row', gap: 8, marginTop: 6, alignItems: 'center' },
  title: { fontSize: 15, fontWeight: '700', marginBottom: 10 },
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
  option: {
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
  optionSub: { marginTop: 2, fontSize: 12 },
  optionAction: { fontSize: 13, fontWeight: '700' },
});
