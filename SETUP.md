# SaverApp Setup

This folder is organized as a single React Native TypeScript project ready to open in VS Code.

## Project Structure
- `App.tsx` – Root entry rendering `<DownloadsScreen />`
- `src/storage.ts` – MMKV v3 persistence adapter
- `src/ads/adFrequency.ts` – Interstitial ad throttling (1 per 5h)
- `src/downloads/types.ts` – Download item types
- `src/downloads/downloadStore.ts` – Zustand persisted download queue
- `src/downloads/urlValidator.ts` – HTTPS/private-IP validation & media header probing
- `src/downloads/downloadManager.ts` – Background download lifecycle management
- `src/screens/DownloadsScreen.tsx` – Main downloader UI

## Getting Started in VS Code
1. Install JS dependencies:
   ```sh
   npm install
   ```
2. Type-check:
   ```sh
   npm run typecheck
   ```
3. To generate native `android/` and `ios/` folders (if running on a device/emulator), initialize a fresh React Native app with `npx @react-native-community/cli init SaverApp` and copy `App.tsx`, `src/`, and `package.json` dependencies into it.

## Android Notes
- `AndroidManifest.xml`: add `<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />`
- Add your AdMob app ID to `app.json` / `AndroidManifest.xml` (`react-native-google-mobile-ads` docs).
- Replace the placeholder production unit ID in `src/ads/adFrequency.ts` before release (`__DEV__` uses `TestIds.INTERSTITIAL`).
