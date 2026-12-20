// Your deployed backend. Use the same key you set as APP_API_KEY on Render.
// Note: provide EXPO_PUBLIC_EXTRACTOR_API_KEY at build time (never commit real secrets).
export const EXTRACTOR_BASE_URL = 'https://video-downloader-860e.onrender.com';
export const EXTRACTOR_API_KEY =
  process.env.EXPO_PUBLIC_EXTRACTOR_API_KEY ?? 'REPLACE_WITH_APP_API_KEY';
