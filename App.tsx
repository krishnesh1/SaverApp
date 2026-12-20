import React, { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { showInterstitialIfDue } from './src/ads/adFrequency';
import { ErrorBoundary } from './src/components/ErrorBoundary';
import { ForceUpdateModal } from './src/components/ForceUpdateModal';
import { DownloadIcon, GlobeIcon, LinkIcon, SettingsRingIcon } from './src/components/Icons';
import { useDownloadStore } from './src/downloads/downloadStore';
import DownloadsScreen from './src/screens/DownloadsScreen';
import SettingsScreen from './src/screens/SettingsScreen';
import ExtractScreen from './src/extractor/ExtractScreen';
import BrowserScreen from './src/extractor/BrowserScreen';
import { useAppTheme } from './src/theme/theme';

type Tab = 'browser' | 'extract' | 'downloads' | 'settings';

const TABS: { key: Tab; label: string }[] = [
  { key: 'browser', label: 'Browser' },
  { key: 'extract', label: 'Video link' },
  { key: 'downloads', label: 'Downloads' },
  { key: 'settings', label: 'Settings' },
];

function Shell(): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const theme = useAppTheme();
  const [tab, setTab] = useState<Tab>('browser');
  const [incoming, setIncoming] = useState<{ url: string; id: number } | undefined>();
  const [browserTarget, setBrowserTarget] = useState<{ url: string; id: number } | undefined>();
  const incomingSeqRef = useRef(0);
  const browserSeqRef = useRef(0);
  const activeCount = useDownloadStore(
    (s) => s.items.filter((i) => i.status === 'downloading' || i.status === 'queued').length,
  );

  const show = (t: Tab) => ({ flex: 1, display: tab === t ? ('flex' as const) : ('none' as const) });

  const openInExtractor = (url: string) => {
    incomingSeqRef.current += 1;
    setIncoming({ url, id: incomingSeqRef.current });
    setTab('extract');
  };

  const openInBrowser = (url: string) => {
    browserSeqRef.current += 1;
    setBrowserTarget({ url, id: browserSeqRef.current });
    setTab('browser');
  };

  const beforeDownload = () => showInterstitialIfDue(false).catch(() => {});

  return (
    <View style={[styles.root, { backgroundColor: theme.bg }]}>
      <StatusBar style={theme.statusBarStyle} />
      <View style={[show('browser'), { paddingTop: insets.top, backgroundColor: theme.surface }]}>
        <BrowserScreen
          isActive={tab === 'browser'}
          navigateRequest={browserTarget}
          onBeforeDownload={beforeDownload}
          onOpenDownloads={() => setTab('downloads')}
        />
      </View>
      <View style={[show('extract'), { paddingTop: insets.top, backgroundColor: theme.bg }]}>
        <ExtractScreen
          incoming={incoming}
          onBeforeDownload={beforeDownload}
          onOpenDownloads={() => setTab('downloads')}
          onOpenBrowserUrl={openInBrowser}
        />
      </View>
      <View style={[show('downloads'), { backgroundColor: theme.bg }]}>
        <DownloadsScreen onWebpageLink={openInExtractor} />
      </View>
      <View style={[show('settings'), { backgroundColor: theme.bg }]}>
        <SettingsScreen />
      </View>

      <View
        style={[
          styles.tabBar,
          {
            paddingBottom: insets.bottom + 6,
            backgroundColor: theme.tabBar,
            borderTopColor: theme.tabBarBorder,
          },
        ]}
      >
        {TABS.map((t) => {
          const active = tab === t.key;
          const color = active ? theme.accentText : theme.textMuted;
          return (
            <Pressable key={t.key} style={styles.tab} onPress={() => setTab(t.key)}>
              <View style={styles.tabIconWrap}>
                {t.key === 'browser' && <GlobeIcon size={18} color={color} />}
                {t.key === 'extract' && <LinkIcon size={18} color={color} />}
                {t.key === 'downloads' && <DownloadIcon size={18} color={color} strokeWidth={2} />}
                {t.key === 'settings' && (
                  <SettingsRingIcon size={18} color={color} bgColor={theme.tabBar} />
                )}
                {t.key === 'downloads' && activeCount > 0 && (
                  <View style={[styles.badge, { backgroundColor: theme.accent }]}>
                    <Text style={styles.badgeText}>{activeCount > 9 ? '9+' : activeCount}</Text>
                  </View>
                )}
              </View>
              <Text
                style={[
                  styles.tabText,
                  { color: active ? theme.accentText : theme.textMuted },
                  active && styles.tabActive,
                ]}
              >
                {t.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export default function App(): React.JSX.Element {
  return (
    <SafeAreaProvider>
      <ErrorBoundary>
        <Shell />
        <ForceUpdateModal />
      </ErrorBoundary>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  tabBar: {
    flexDirection: 'row',
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 8,
  },
  tab: { flex: 1, alignItems: 'center', paddingVertical: 6, gap: 3 },
  tabIconWrap: { width: 28, height: 22, alignItems: 'center', justifyContent: 'center' },
  tabText: { fontSize: 11, fontWeight: '500' },
  tabActive: { fontWeight: '700' },
  badge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  badgeText: { color: '#fff', fontSize: 9, fontWeight: '800' },
});
