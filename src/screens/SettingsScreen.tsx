import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { APP_CONFIG } from '../config/appConfig';
import { type DefaultQuality, useSettingsStore } from '../config/settingsStore';
import { clearCompletedDownloads, pumpDownloadQueue } from '../downloads/downloadManager';
import { useDownloadStore } from '../downloads/downloadStore';
import { clearExtractCache } from '../extractor/api';
import {
  clearNativeBrowserCookies,
  clearOnDeviceExtractCache,
  getOnDeviceExtractorVersion,
  isNativeExtractorAvailable,
  updateOnDeviceExtractor,
} from '../extractor/nativeExtractor';
import { type ThemeMode, useAppTheme } from '../theme/theme';
import { CheckIcon, MoonIcon, PhoneIcon, SunIcon } from '../components/Icons';

const THEME_OPTIONS: { mode: ThemeMode; label: string; desc: string }[] = [
  { mode: 'system', label: 'System', desc: 'Match device dark or light mode' },
  { mode: 'dark', label: 'Dark', desc: 'Dark theme for low-light viewing' },
  { mode: 'light', label: 'Light', desc: 'Clean bright theme' },
];

const QUALITY_OPTIONS: { key: DefaultQuality; label: string }[] = [
  { key: 'best', label: 'Best' },
  { key: '1080', label: '1080p' },
  { key: '720', label: '720p' },
  { key: '480', label: '480p' },
  { key: '360', label: '360p' },
];

const CONCURRENCY_OPTIONS = [1, 2, 3];

export default function SettingsScreen(): React.JSX.Element {
  const theme = useAppTheme();
  const themeMode = useSettingsStore((s) => s.themeMode);
  const autoSaveToDevice = useSettingsStore((s) => s.autoSaveToDevice);
  const maxConcurrentDownloads = useSettingsStore((s) => s.maxConcurrentDownloads);
  const defaultQuality = useSettingsStore((s) => s.defaultQuality);
  const setThemeMode = useSettingsStore((s) => s.setThemeMode);
  const setAutoSaveToDevice = useSettingsStore((s) => s.setAutoSaveToDevice);
  const setMaxConcurrentDownloads = useSettingsStore((s) => s.setMaxConcurrentDownloads);
  const setDefaultQuality = useSettingsStore((s) => s.setDefaultQuality);

  const completedCount = useDownloadStore(
    (s) => s.items.filter((i) => i.status === 'completed').length,
  );
  const [engineVersion, setEngineVersion] = useState<string | null>(null);
  const [updatingEngine, setUpdatingEngine] = useState(false);
  const useOnDevice = isNativeExtractorAvailable();

  useEffect(() => {
    if (useOnDevice) {
      getOnDeviceExtractorVersion().then(setEngineVersion).catch(() => {});
    }
  }, [useOnDevice]);

  const handleUpdateEngine = async () => {
    setUpdatingEngine(true);
    try {
      const status = await updateOnDeviceExtractor('stable');
      const nextVer = await getOnDeviceExtractorVersion();
      setEngineVersion(nextVer);
      Alert.alert(
        'Extractor update',
        status === 'ALREADY_UP_TO_DATE'
          ? `yt-dlp is already up to date${nextVer ? ` (${nextVer})` : ''}.`
          : `Updated yt-dlp successfully${nextVer ? ` (${nextVer})` : ''}.`,
      );
    } catch (e: any) {
      Alert.alert('Update failed', e?.message ?? 'Could not update yt-dlp.');
    } finally {
      setUpdatingEngine(false);
    }
  };

  const handleClearCache = async () => {
    clearExtractCache();
    await clearOnDeviceExtractCache();
    Alert.alert('Cache cleared', 'Temporary video link metadata has been cleared.');
  };

  const handleClearCompleted = () => {
    Alert.alert(
      'Clear completed downloads?',
      `This removes ${completedCount} completed item(s) from the in-app list. Files already saved to Gallery / Movies / Music stay on your device.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear',
          style: 'destructive',
          onPress: () => void clearCompletedDownloads(),
        },
      ],
    );
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg }]} edges={['top']}>
      <ScrollView
        style={[styles.container, { backgroundColor: theme.bg }]}
        contentContainerStyle={styles.content}
      >
        <Text style={[styles.pageTitle, { color: theme.text }]}>Settings</Text>
        <Text style={[styles.pageSubtitle, { color: theme.textMuted }]}>
          Appearance, downloads, and engine options
        </Text>

        {/* APPEARANCE */}
        <Text style={[styles.sectionTitle, { color: theme.textMuted }]}>APPEARANCE</Text>
        <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
          {THEME_OPTIONS.map((opt, idx) => {
            const selected = themeMode === opt.mode;
            return (
              <Pressable
                key={opt.mode}
                style={[
                  styles.themeRow,
                  idx < THEME_OPTIONS.length - 1 && {
                    borderBottomWidth: StyleSheet.hairlineWidth,
                    borderBottomColor: theme.border,
                  },
                ]}
                onPress={() => setThemeMode(opt.mode)}
              >
                <View
                  style={[
                    styles.iconBox,
                    {
                      backgroundColor: selected ? theme.accentSoft : theme.surfaceAlt,
                      borderColor: selected ? theme.accentBorder : theme.border,
                    },
                  ]}
                >
                  {opt.mode === 'system' && (
                    <PhoneIcon size={17} color={selected ? theme.accentText : theme.textMuted} />
                  )}
                  {opt.mode === 'dark' && (
                    <MoonIcon
                      size={17}
                      color={selected ? theme.accentText : theme.textMuted}
                      bgColor={selected ? theme.accentSoft : theme.surfaceAlt}
                    />
                  )}
                  {opt.mode === 'light' && (
                    <SunIcon size={17} color={selected ? '#f59e0b' : theme.textMuted} />
                  )}
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.rowTitle, { color: theme.text }]}>{opt.label}</Text>
                  <Text style={[styles.rowDesc, { color: theme.textMuted }]}>{opt.desc}</Text>
                </View>
                {selected ? (
                  <View style={[styles.checkPill, { backgroundColor: theme.accentSoft }]}>
                    <CheckIcon size={14} color={theme.accent} strokeWidth={2.6} />
                  </View>
                ) : (
                  <View style={[styles.radioOuter, { borderColor: theme.borderStrong }]} />
                )}
              </Pressable>
            );
          })}
        </View>

        {/* DOWNLOADS */}
        <Text style={[styles.sectionTitle, { color: theme.textMuted }]}>DOWNLOADS</Text>
        <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <View
            style={[
              styles.settingRow,
              { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.border },
            ]}
          >
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={[styles.rowTitle, { color: theme.text }]}>Auto-save to device</Text>
              <Text style={[styles.rowDesc, { color: theme.textMuted }]}>
                Save finished videos to Movies, audio to Music, and files to Downloads automatically
              </Text>
            </View>
            <Switch
              value={autoSaveToDevice}
              onValueChange={setAutoSaveToDevice}
              trackColor={{ false: theme.progressBg, true: theme.accent }}
              thumbColor="#ffffff"
            />
          </View>

          <View
            style={[
              styles.settingBlock,
              { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.border },
            ]}
          >
            <Text style={[styles.rowTitle, { color: theme.text }]}>Default quality</Text>
            <Text style={[styles.rowDesc, { color: theme.textMuted, marginBottom: 10 }]}>
              Preferred resolution highlighted in the download sheet
            </Text>
            <View style={styles.pillRow}>
              {QUALITY_OPTIONS.map((q) => {
                const active = defaultQuality === q.key;
                return (
                  <Pressable
                    key={q.key}
                    style={[
                      styles.pill,
                      {
                        backgroundColor: active ? theme.accent : theme.surfaceAlt,
                        borderColor: active ? theme.accent : theme.border,
                      },
                    ]}
                    onPress={() => setDefaultQuality(q.key)}
                  >
                    <Text
                      style={[
                        styles.pillText,
                        { color: active ? '#fff' : theme.textSecondary },
                      ]}
                    >
                      {q.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View
            style={[
              styles.settingBlock,
              completedCount > 0 && {
                borderBottomWidth: StyleSheet.hairlineWidth,
                borderBottomColor: theme.border,
              },
            ]}
          >
            <Text style={[styles.rowTitle, { color: theme.text }]}>Simultaneous downloads</Text>
            <Text style={[styles.rowDesc, { color: theme.textMuted, marginBottom: 10 }]}>
              How many files download at the same time (lower is faster per video)
            </Text>
            <View style={styles.pillRow}>
              {CONCURRENCY_OPTIONS.map((n) => {
                const active = maxConcurrentDownloads === n;
                return (
                  <Pressable
                    key={n}
                    style={[
                      styles.pill,
                      {
                        backgroundColor: active ? theme.accent : theme.surfaceAlt,
                        borderColor: active ? theme.accent : theme.border,
                        minWidth: 52,
                      },
                    ]}
                    onPress={() => {
                      setMaxConcurrentDownloads(n);
                      pumpDownloadQueue();
                    }}
                  >
                    <Text
                      style={[
                        styles.pillText,
                        { color: active ? '#fff' : theme.textSecondary },
                      ]}
                    >
                      {n}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {completedCount > 0 && (
            <Pressable style={styles.actionRow} onPress={handleClearCompleted}>
              <Text style={[styles.rowTitle, { color: theme.danger }]}>
                Clear completed ({completedCount})
              </Text>
              <Text style={[styles.rowDesc, { color: theme.textMuted }]}>Remove from list</Text>
            </Pressable>
          )}
        </View>

        {/* ENGINE */}
        <Text style={[styles.sectionTitle, { color: theme.textMuted }]}>ENGINE & CACHE</Text>
        <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <View
            style={[
              styles.settingRow,
              { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.border },
            ]}
          >
            <View style={{ flex: 1 }}>
              <Text style={[styles.rowTitle, { color: theme.text }]}>Extractor Engine</Text>
              <Text style={[styles.rowDesc, { color: theme.textMuted }]}>
                {useOnDevice
                  ? `On-device yt-dlp${engineVersion ? ` · v${engineVersion}` : ''}`
                  : 'Server extractor fallback'}
              </Text>
            </View>
            {useOnDevice && (
              <Pressable
                style={[
                  styles.smallActionBtn,
                  { backgroundColor: theme.accentSoft, borderColor: theme.accentBorder },
                  updatingEngine && { opacity: 0.6 },
                ]}
                onPress={handleUpdateEngine}
                disabled={updatingEngine}
              >
                {updatingEngine ? (
                  <ActivityIndicator size="small" color={theme.accentText} />
                ) : (
                  <Text style={[styles.smallActionText, { color: theme.accentText }]}>Update</Text>
                )}
              </Pressable>
            )}
          </View>
          <Pressable
            style={[
              styles.actionRow,
              useOnDevice && {
                borderBottomWidth: StyleSheet.hairlineWidth,
                borderBottomColor: theme.border,
              },
            ]}
            onPress={handleClearCache}
          >
            <Text style={[styles.rowTitle, { color: theme.text }]}>Clear metadata cache</Text>
            <Text style={[styles.rowDesc, { color: theme.textMuted }]}>Free temp cache</Text>
          </Pressable>
          {useOnDevice && (
            <Pressable
              style={styles.actionRow}
              onPress={() =>
                Alert.alert(
                  'Clear browser login cookies?',
                  'This logs you out of websites (like Instagram) inside the in-app Browser.',
                  [
                    { text: 'Cancel', style: 'cancel' },
                    {
                      text: 'Clear',
                      style: 'destructive',
                      onPress: () => {
                        void clearNativeBrowserCookies().then(() => {
                          Alert.alert('Cookies cleared', 'In-app browser sessions have been cleared.');
                        });
                      },
                    },
                  ],
                )
              }
            >
              <Text style={[styles.rowTitle, { color: theme.text }]}>Clear browser cookies</Text>
              <Text style={[styles.rowDesc, { color: theme.textMuted }]}>Log out sites</Text>
            </Pressable>
          )}
        </View>

        {/* ABOUT */}
        <Text style={[styles.sectionTitle, { color: theme.textMuted }]}>ABOUT</Text>
        <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <View
            style={[
              styles.settingRow,
              { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.border },
            ]}
          >
            <Text style={[styles.rowTitle, { color: theme.text }]}>App Version</Text>
            <Text style={[styles.rowDesc, { color: theme.textMuted }]}>v{APP_CONFIG.appVersion}</Text>
          </View>
          {!APP_CONFIG.privacyPolicyUrl.includes('example.com') && (
            <Pressable
              style={styles.actionRow}
              onPress={() => Linking.openURL(APP_CONFIG.privacyPolicyUrl).catch(() => {})}
            >
              <Text style={[styles.rowTitle, { color: theme.accentText }]}>Privacy Policy</Text>
              <Text style={[styles.rowDesc, { color: theme.textMuted }]}>Open</Text>
            </Pressable>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  container: { flex: 1 },
  content: { padding: 16, paddingBottom: 32 },
  pageTitle: { fontSize: 24, fontWeight: '800' },
  pageSubtitle: { fontSize: 13, marginTop: 2, marginBottom: 18 },
  sectionTitle: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.7,
    marginBottom: 8,
    marginLeft: 4,
    marginTop: 4,
  },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    marginBottom: 18,
    overflow: 'hidden',
  },
  themeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  iconBox: {
    width: 38,
    height: 38,
    borderRadius: 11,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  settingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  settingBlock: {
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  rowTitle: { fontSize: 15, fontWeight: '600' },
  rowDesc: { fontSize: 12, marginTop: 2, lineHeight: 16 },
  checkPill: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioOuter: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
  },
  pillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  pill: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 7,
    alignItems: 'center',
  },
  pillText: { fontSize: 13, fontWeight: '600' },
  smallActionBtn: {
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 7,
    minWidth: 68,
    alignItems: 'center',
  },
  smallActionText: { fontSize: 13, fontWeight: '700' },
});
