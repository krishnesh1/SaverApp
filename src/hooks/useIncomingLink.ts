import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, NativeModules, Platform } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import * as Linking from 'expo-linking';
import type { SharedItem } from 'react-native-share-menu';
import { extractLink } from '../downloads/linkExtractor';
import { appStorage } from '../storage';
import { isExpoGo } from '../utils/runtime';

export type IncomingLink = { url: string; source: 'clipboard' | 'share' };

const LAST_KEY = 'incoming.lastHandledLink';

function getNativeShareMenu(): typeof import('react-native-share-menu').default | null {
  if (isExpoGo || !NativeModules.ShareMenu) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return (require('react-native-share-menu') as typeof import('react-native-share-menu')).default;
  } catch {
    return null;
  }
}

/**
 * Finds links the user is likely to want:
 *  - a link sitting in the clipboard when the app opens or returns to the foreground
 *  - a link shared into the app via deep link or Android Share sheet (when linked)
 * It never downloads anything by itself; the screen shows a banner and the user confirms.
 */
export function useIncomingLink() {
  const [incoming, setIncoming] = useState<IncomingLink | null>(null);
  const incomingRef = useRef<IncomingLink | null>(null);

  const setIncomingSynced = useCallback((next: IncomingLink | null) => {
    incomingRef.current = next;
    setIncoming(next);
  }, []);

  const offer = useCallback(
    async (url: string, source: IncomingLink['source']) => {
      // Don't nag about a clipboard link the user already accepted or dismissed.
      if (source === 'clipboard') {
        const last = await appStorage.getStringAsync(LAST_KEY);
        if (last === url) return;
      }
      // Don't overwrite a pending Share intent with a background clipboard scan.
      if (source === 'clipboard' && incomingRef.current?.source === 'share') return;
      setIncomingSynced({ url, source });
    },
    [setIncomingSynced],
  );

  const checkClipboard = useCallback(async () => {
    try {
      if (AppState.currentState !== 'active') return;
      if (Platform.OS === 'ios') {
        const hasUrl = await Clipboard.hasUrlAsync();
        if (hasUrl) {
          const url = extractLink(await Clipboard.getUrlAsync());
          if (url) {
            await offer(url, 'clipboard');
            return;
          }
        }
      }

      const hasText = await Clipboard.hasStringAsync();
      if (!hasText) return;

      const link = extractLink(await Clipboard.getStringAsync());
      if (link) await offer(link, 'clipboard');
    } catch {
      // Clipboard can be unavailable in the background; ignore.
    }
  }, [offer]);

  // Clipboard: on launch and whenever the app comes back to the foreground.
  useEffect(() => {
    checkClipboard();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') checkClipboard();
    });
    return () => sub.remove();
  }, [checkClipboard]);

  // Deep link (Expo Go & standalone) + native ShareMenu (standalone builds when linked).
  useEffect(() => {
    let active = true;

    const handleUrl = (rawUrl?: string | null) => {
      if (!active || !rawUrl) return;
      const parsed = Linking.parse(rawUrl);
      const paramUrl =
        typeof parsed.queryParams?.url === 'string' ? parsed.queryParams.url : null;
      const link = extractLink(paramUrl ?? rawUrl);
      if (link) void offer(link, 'share');
    };

    Linking.getInitialURL()
      .then(handleUrl)
      .catch(() => {});
    const linkingSub = Linking.addEventListener('url', ({ url }) => handleUrl(url));

    const shareMenu = getNativeShareMenu();
    let shareSub: { remove: () => void } | null = null;
    if (shareMenu) {
      const handleShare = (item?: SharedItem | null) => {
        if (!active || !item?.data) return;
        const first = Array.isArray(item.data) ? item.data[0] : item.data;
        const raw = typeof first === 'string' ? first : first?.data;
        const link = extractLink(typeof raw === 'string' ? raw : null);
        if (link) void offer(link, 'share');
      };
      shareMenu.getInitialShare(handleShare);
      shareSub = shareMenu.addNewShareListener(handleShare);
    }

    return () => {
      active = false;
      linkingSub.remove();
      shareSub?.remove();
    };
  }, [offer]);

  const markHandled = useCallback(() => {
    const cur = incomingRef.current;
    if (cur) appStorage.setString(LAST_KEY, cur.url);
    setIncomingSynced(null);
  }, [setIncomingSynced]);

  return { incoming, markHandled };
}
