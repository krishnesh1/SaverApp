# Google Play Store Release Checklist

The native `android/` and `ios/` projects are now included in this folder. Complete these steps before generating your signed release `.aab` for Google Play:

## 1. Replace Configuration Placeholders
- In `src/config/appConfig.ts`:
  - Set `admobInterstitialUnitId` to your real AdMob Interstitial Ad Unit ID.
  - Set `privacyPolicyUrl` to your live Privacy Policy URL (required in Play Console).
- In `app.json`:
  - Replace the Google sample `android_app_id` (`ca-app-pub-3940256099942544~3347511713`) with your real AdMob **Android App ID**.

## 2. Open & Preview in Android Studio
1. Install **Android Studio** (Android SDK 35 + Build-Tools 35.0.0 + NDK 26.1.10909125 + an Android Emulator, or connect a USB-debugging Android phone).
2. Open the `android/` folder inside Android Studio (or run `npm run android` from the project root).
3. `android/app/src/main/AndroidManifest.xml` already includes `INTERNET`, `POST_NOTIFICATIONS`, legacy `WRITE_EXTERNAL_STORAGE` (`maxSdkVersion="28"`), and the `ACTION_SEND` (`text/plain`) Share intent filter.

## 3. Signing & Release Build
1. Generate an upload keystore (`keytool -genkeypair ...`) and keep it outside git.
2. Replace `signingConfigs.debug` on `buildTypes.release` in `android/app/build.gradle` with your release keystore config.
3. Build the Android App Bundle:
   ```sh
   cd android
   ./gradlew bundleRelease
   ```
4. Test the release build on a real Android device before uploading to Internal Testing.

## 4. Google Play Policy & Data Safety
- **Copyright / Direct Links**: Only promote downloading user-owned or authorized direct media links; do not add YouTube/copyrighted-platform scraping (violates Play Store Policy).
- **Ads & Consent**: UMP GDPR consent (`AdsConsent.requestInfoUpdate()` / `loadAndShowConsentFormIfRequired()`) is integrated in `src/ads/adFrequency.ts`; configure your GDPR message in AdMob Privacy & Messaging.
- **Data Safety Form**: Declare AdMob SDK data collection (Device/Advertising ID, diagnostics) accurately in Play Console.
