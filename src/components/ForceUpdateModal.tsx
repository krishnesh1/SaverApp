import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Linking,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { DownloadIcon } from './Icons';
import {
  checkForRequiredUpdate,
  isUpdateAssetMissing,
  type UpdateInfo,
} from '../utils/appUpdater';

/**
 * Mandatory full-screen update gate.
 * Once a newer GitHub Release with an attached APK is detected, no app screen can be used until updated.
 */
export function ForceUpdateModal(): React.JSX.Element | null {
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    let active = true;
    const runCheck = (force: boolean) => {
      checkForRequiredUpdate(force)
        .then((info) => {
          if (active) setUpdate(info);
        })
        .catch(() => {});
    };

    runCheck(true);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') runCheck(false);
    });
    return () => {
      active = false;
      sub.remove();
    };
  }, []);

  if (!update) return null;

  const openDownload = async () => {
    if (checking) return;
    setChecking(true);
    let targetUrl = update.downloadUrl;
    try {
      const missing = await isUpdateAssetMissing(targetUrl);
      if (missing) {
        const refreshed = await checkForRequiredUpdate(true);
        if (!refreshed) {
          setUpdate(null);
          Alert.alert(
            'Update not available yet',
            'The update file is temporarily unavailable on GitHub. Please try again later.',
          );
          return;
        }
        setUpdate(refreshed);
        targetUrl = refreshed.downloadUrl;
        if (await isUpdateAssetMissing(targetUrl)) {
          Alert.alert(
            'Update file unavailable',
            'The release APK could not be found (404). Please try again once it has been uploaded.',
          );
          return;
        }
      }

      await Linking.openURL(targetUrl);
    } catch {
      Alert.alert(
        'Cannot open browser',
        `Please open this link manually to update:\n${targetUrl}`,
      );
    } finally {
      setChecking(false);
    }
  };

  return (
    <Modal
      visible
      transparent={false}
      animationType="fade"
      statusBarTranslucent
      onRequestClose={() => {
        // Intentionally blocked until the user updates to the latest version.
      }}
    >
      <View style={styles.screen}>
        <View style={styles.card}>
          <View style={styles.iconCircle}>
            <DownloadIcon size={30} color="#fff" strokeWidth={2.5} />
          </View>
          <Text style={styles.badge}>
            v{update.currentVersion} → v{update.latestVersion}
          </Text>
          <Text style={styles.title}>Update Required</Text>
          <Text style={styles.subtitle}>
            A newer version of SaverApp is available. Please update now to continue using the app.
          </Text>

          {update.notes ? (
            <View style={styles.notesBox}>
              <Text style={styles.notesLabel}>What&apos;s new</Text>
              <Text style={styles.notesText}>{update.notes}</Text>
            </View>
          ) : null}

          <Pressable
            style={[styles.button, checking && styles.buttonDisabled]}
            onPress={openDownload}
            disabled={checking}
          >
            {checking ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : (
              <DownloadIcon size={18} color="#fff" strokeWidth={2.3} />
            )}
            <Text style={styles.buttonText}>{checking ? 'Checking...' : 'Update Now'}</Text>
          </Pressable>

          <Text style={styles.hint}>
            Install the downloaded SaverApp.apk directly over your current app — your downloads are kept.
          </Text>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#070b14',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  card: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: '#0f172a',
    borderColor: '#1e293b',
    borderWidth: 1,
    borderRadius: 22,
    padding: 26,
    alignItems: 'center',
  },
  iconCircle: {
    width: 68,
    height: 68,
    borderRadius: 20,
    backgroundColor: '#2563eb',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  badge: {
    color: '#60a5fa',
    backgroundColor: 'rgba(37, 99, 235, 0.16)',
    borderColor: 'rgba(96, 165, 250, 0.35)',
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 4,
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 12,
  },
  title: { color: '#f8fafc', fontSize: 22, fontWeight: '800', marginBottom: 8 },
  subtitle: {
    color: '#94a3b8',
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 16,
  },
  notesBox: {
    width: '100%',
    backgroundColor: '#162036',
    borderColor: '#24324d',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginBottom: 18,
  },
  notesLabel: { color: '#60a5fa', fontSize: 11, fontWeight: '700', marginBottom: 4 },
  notesText: { color: '#cbd5e1', fontSize: 13, lineHeight: 18 },
  button: {
    width: '100%',
    flexDirection: 'row',
    gap: 8,
    backgroundColor: '#2563eb',
    borderRadius: 14,
    paddingVertical: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonDisabled: { opacity: 0.7 },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  hint: { color: '#64748b', fontSize: 12, textAlign: 'center', marginTop: 14, lineHeight: 17 },
});
