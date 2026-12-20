import { PermissionsAndroid, Platform } from 'react-native';

/**
 * Requests Android 13+ (API 33+) notification permission so background download
 * progress notifications appear in the system tray. No-op on older Android or iOS.
 */
export async function requestNotificationPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  if (typeof Platform.Version === 'number' && Platform.Version < 33) return true;

  try {
    const perm = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS;
    if (!perm) return true;

    const alreadyGranted = await PermissionsAndroid.check(perm);
    if (alreadyGranted) return true;

    const result = await PermissionsAndroid.request(perm, {
      title: 'Download notifications',
      message: 'Allow notifications to see background download progress and completion alerts.',
      buttonPositive: 'Allow',
      buttonNegative: 'Not now',
    });
    return result === PermissionsAndroid.RESULTS.GRANTED;
  } catch {
    return true;
  }
}

/**
 * Legacy external storage write permission for Android 9 (API 28) and below
 * when exporting files to the public Downloads directory.
 */
export async function requestLegacyStorageWritePermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  if (typeof Platform.Version === 'number' && Platform.Version >= 29) return true;

  try {
    const perm = PermissionsAndroid.PERMISSIONS.WRITE_EXTERNAL_STORAGE;
    if (!perm) return true;

    const alreadyGranted = await PermissionsAndroid.check(perm);
    if (alreadyGranted) return true;

    const result = await PermissionsAndroid.request(perm, {
      title: 'Storage permission',
      message: 'Allow storage access to save downloaded media to your Downloads folder.',
      buttonPositive: 'Allow',
      buttonNegative: 'Cancel',
    });
    return result === PermissionsAndroid.RESULTS.GRANTED;
  } catch {
    return false;
  }
}
