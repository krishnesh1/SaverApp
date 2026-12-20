import { useColorScheme } from 'react-native';
import { useSettingsStore } from '../config/settingsStore';

export type ThemeMode = 'system' | 'dark' | 'light';

export type AppTheme = {
  isDark: boolean;
  statusBarStyle: 'light' | 'dark';
  bg: string;
  bgElevated: string;
  surface: string;
  surfaceAlt: string;
  card: string;
  border: string;
  borderStrong: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  accent: string;
  accentSoft: string;
  accentBorder: string;
  accentText: string;
  success: string;
  successSoft: string;
  danger: string;
  dangerSoft: string;
  purple: string;
  purpleSoft: string;
  purpleBorder: string;
  tabBar: string;
  tabBarBorder: string;
  inputBg: string;
  chipBg: string;
  chipActiveBg: string;
  overlay: string;
  progressBg: string;
  handle: string;
  buttonBg: string;
  buttonText: string;
};

export const DARK_THEME: AppTheme = {
  isDark: true,
  statusBarStyle: 'light',
  bg: '#0b0f14',
  bgElevated: '#0f172a',
  surface: '#121821',
  surfaceAlt: '#161c25',
  card: '#161d27',
  border: '#222c3a',
  borderStrong: '#334155',
  text: '#f8fafc',
  textSecondary: '#cbd5e1',
  textMuted: '#8d9cb0',
  accent: '#2563eb',
  accentSoft: 'rgba(37, 99, 235, 0.16)',
  accentBorder: 'rgba(96, 165, 250, 0.4)',
  accentText: '#60a5fa',
  success: '#22c55e',
  successSoft: 'rgba(34, 197, 94, 0.14)',
  danger: '#ef4444',
  dangerSoft: 'rgba(239, 68, 68, 0.14)',
  purple: '#a78bfa',
  purpleSoft: '#1b1930',
  purpleBorder: '#362e61',
  tabBar: '#111827',
  tabBarBorder: '#1f2937',
  inputBg: '#1c2430',
  chipBg: '#1f2835',
  chipActiveBg: '#2563eb',
  overlay: 'rgba(0,0,0,0.6)',
  progressBg: '#263142',
  handle: '#364152',
  buttonBg: '#232d3b',
  buttonText: '#f1f5f9',
};

export const LIGHT_THEME: AppTheme = {
  isDark: false,
  statusBarStyle: 'dark',
  bg: '#f4f6f9',
  bgElevated: '#ffffff',
  surface: '#ffffff',
  surfaceAlt: '#eef2f6',
  card: '#ffffff',
  border: '#e2e8f0',
  borderStrong: '#cbd5e1',
  text: '#0f172a',
  textSecondary: '#334155',
  textMuted: '#64748b',
  accent: '#2563eb',
  accentSoft: 'rgba(37, 99, 235, 0.10)',
  accentBorder: 'rgba(37, 99, 235, 0.35)',
  accentText: '#1d4ed8',
  success: '#16a34a',
  successSoft: 'rgba(22, 163, 74, 0.12)',
  danger: '#dc2626',
  dangerSoft: 'rgba(220, 38, 38, 0.10)',
  purple: '#7c3aed',
  purpleSoft: '#f5f3ff',
  purpleBorder: '#ddd6fe',
  tabBar: '#ffffff',
  tabBarBorder: '#e2e8f0',
  inputBg: '#eef2f6',
  chipBg: '#e8edf3',
  chipActiveBg: '#2563eb',
  overlay: 'rgba(15, 23, 42, 0.45)',
  progressBg: '#dce4ee',
  handle: '#cbd5e1',
  buttonBg: '#e8edf3',
  buttonText: '#0f172a',
};

export function resolveTheme(mode: ThemeMode, systemScheme: 'light' | 'dark' | null | undefined): AppTheme {
  if (mode === 'light') return LIGHT_THEME;
  if (mode === 'dark') return DARK_THEME;
  return systemScheme === 'light' ? LIGHT_THEME : DARK_THEME;
}

export function useAppTheme(): AppTheme {
  const themeMode = useSettingsStore((s) => s.themeMode);
  const systemScheme = useColorScheme();
  return resolveTheme(themeMode, systemScheme);
}
