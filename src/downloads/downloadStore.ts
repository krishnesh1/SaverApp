import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { mmkvStorage } from '../storage';
import type { DownloadItem } from './types';

interface DownloadState {
  items: DownloadItem[];
  add: (item: DownloadItem) => void;
  update: (id: string, patch: Partial<DownloadItem>) => void;
  remove: (id: string) => void;
  clearByIds: (ids: string[]) => void;
}

export const useDownloadStore = create<DownloadState>()(
  persist(
    (set) => ({
      items: [],
      add: (item) => set((s) => ({ items: [item, ...s.items] })),
      update: (id, patch) =>
        set((s) => ({ items: s.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) })),
      remove: (id) => set((s) => ({ items: s.items.filter((i) => i.id !== id) })),
      clearByIds: (ids) => {
        const drop = new Set(ids);
        set((s) => ({ items: s.items.filter((i) => !drop.has(i.id)) }));
      },
    }),
    { name: 'downloads', storage: createJSONStorage(() => mmkvStorage) },
  ),
);

/**
 * Waits for Zustand persist hydration (sync for MMKV, async for AsyncStorage)
 * before download manager recovery inspects stored items.
 */
export function waitForDownloadStoreHydration(): Promise<void> {
  if (useDownloadStore.persist.hasHydrated()) return Promise.resolve();
  return new Promise((resolve) => {
    const unsub = useDownloadStore.persist.onFinishHydration(() => {
      unsub();
      resolve();
    });
    if (useDownloadStore.persist.hasHydrated()) {
      unsub();
      resolve();
    }
  });
}
