import AsyncStorage from '@react-native-async-storage/async-storage';
import type { StateStorage } from 'zustand/middleware';
import { isExpoGo } from './utils/runtime';

type MmkvInstance = {
  getString: (key: string) => string | undefined;
  getNumber: (key: string) => number | undefined;
  set: (key: string, value: string | number | boolean) => void;
  delete: (key: string) => void;
};

let nativeMmkv: MmkvInstance | null = null;
if (!isExpoGo) {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { MMKV } = require('react-native-mmkv') as typeof import('react-native-mmkv');
    nativeMmkv = new MMKV({ id: 'saver-app' });
  } catch {
    nativeMmkv = null;
  }
}

const PREFIX = 'saver-app:';

/**
 * Cross-runtime storage helper: uses MMKV in native builds when available
 * and falls back cleanly to AsyncStorage in Expo Go.
 */
export const appStorage = {
  async getStringAsync(key: string): Promise<string | undefined> {
    if (nativeMmkv) return nativeMmkv.getString(key);
    const val = await AsyncStorage.getItem(`${PREFIX}${key}`);
    return val ?? undefined;
  },

  setString(key: string, value: string): void {
    if (nativeMmkv) {
      nativeMmkv.set(key, value);
      return;
    }
    AsyncStorage.setItem(`${PREFIX}${key}`, value).catch(() => {});
  },

  async getNumberAsync(key: string): Promise<number | undefined> {
    if (nativeMmkv) return nativeMmkv.getNumber(key);
    const raw = await AsyncStorage.getItem(`${PREFIX}${key}`);
    if (raw == null) return undefined;
    const num = Number(raw);
    return Number.isFinite(num) ? num : undefined;
  },

  setNumber(key: string, value: number): void {
    if (nativeMmkv) {
      nativeMmkv.set(key, value);
      return;
    }
    AsyncStorage.setItem(`${PREFIX}${key}`, String(value)).catch(() => {});
  },

  delete(key: string): void {
    if (nativeMmkv) {
      nativeMmkv.delete(key);
      return;
    }
    AsyncStorage.removeItem(`${PREFIX}${key}`).catch(() => {});
  },
};

// Adapter so zustand's persist middleware works with MMKV (sync) or AsyncStorage (async).
export const mmkvStorage: StateStorage = {
  getItem: (name: string) => {
    if (nativeMmkv) return nativeMmkv.getString(name) ?? null;
    return AsyncStorage.getItem(`${PREFIX}${name}`);
  },
  setItem: (name: string, value: string) => {
    if (nativeMmkv) {
      nativeMmkv.set(name, value);
      return;
    }
    return AsyncStorage.setItem(`${PREFIX}${name}`, value);
  },
  removeItem: (name: string) => {
    if (nativeMmkv) {
      nativeMmkv.delete(name);
      return;
    }
    return AsyncStorage.removeItem(`${PREFIX}${name}`);
  },
};
