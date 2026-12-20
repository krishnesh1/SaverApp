import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { mmkvStorage } from '../storage';
import type { ThemeMode } from '../theme/theme';

export type DefaultQuality = 'best' | '1080' | '720' | '480' | '360';

interface SettingsState {
  themeMode: ThemeMode;
  autoSaveToDevice: boolean;
  maxConcurrentDownloads: number;
  defaultQuality: DefaultQuality;
  setThemeMode: (mode: ThemeMode) => void;
  setAutoSaveToDevice: (enabled: boolean) => void;
  setMaxConcurrentDownloads: (count: number) => void;
  setDefaultQuality: (quality: DefaultQuality) => void;
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      themeMode: 'system',
      autoSaveToDevice: true,
      maxConcurrentDownloads: 3,
      defaultQuality: '720',
      setThemeMode: (themeMode) => set({ themeMode }),
      setAutoSaveToDevice: (autoSaveToDevice) => set({ autoSaveToDevice }),
      setMaxConcurrentDownloads: (count) =>
        set({ maxConcurrentDownloads: Math.max(1, Math.min(3, Math.round(count))) }),
      setDefaultQuality: (defaultQuality) => set({ defaultQuality }),
    }),
    { name: 'settings', storage: createJSONStorage(() => mmkvStorage) },
  ),
);
