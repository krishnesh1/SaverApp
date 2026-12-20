import React, { useMemo } from 'react';
import {
  Image,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import { shareDownload } from '../downloads/downloadManager';
import type { DownloadItem } from '../downloads/types';
import { useAppTheme } from '../theme/theme';
import { CloseIcon, ShareIcon } from './Icons';

type Props = {
  item: DownloadItem | null;
  onClose: () => void;
};

function isAudioItem(item: DownloadItem): boolean {
  return (
    Boolean(item.mimeType?.startsWith('audio/')) ||
    /\.(mp3|m4a|aac|ogg|opus|wav|flac)$/i.test(item.fileName)
  );
}

function isImageItem(item: DownloadItem): boolean {
  return (
    Boolean(item.mimeType?.startsWith('image/')) ||
    /\.(jpg|jpeg|png|webp|gif|heic)$/i.test(item.fileName)
  );
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function InAppPlayerModal({ item, onClose }: Props): React.JSX.Element | null {
  const theme = useAppTheme();

  const fileUri = useMemo(() => {
    if (!item) return '';
    return item.destination.startsWith('file://')
      ? item.destination
      : `file://${item.destination}`;
  }, [item]);

  const baseDir = useMemo(() => {
    if (!fileUri) return undefined;
    const idx = fileUri.lastIndexOf('/');
    return idx > 0 ? fileUri.slice(0, idx + 1) : fileUri;
  }, [fileUri]);

  if (!item) return null;

  const isAudio = isAudioItem(item);
  const isImage = isImageItem(item);
  const thumb = item.localThumbnail || item.thumbnail;
  const title = item.title || item.fileName;

  const html = `<!doctype html>
<html>
<head>
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1" />
<style>
  html, body {
    margin: 0; padding: 0; width: 100%; height: 100%;
    background: ${isAudio ? theme.bg : '#000'};
    color: ${theme.text};
    display: flex; flex-direction: column;
    align-items: center; justify-content: center;
    font-family: -apple-system, Roboto, sans-serif;
    overflow: hidden;
  }
  video {
    width: 100%; height: 100%; max-height: 100%;
    background: #000; object-fit: contain;
  }
  .audio-wrap {
    display: flex; flex-direction: column; align-items: center;
    width: 90%; max-width: 360px; gap: 18px; text-align: center;
  }
  .art {
    width: 200px; height: 200px; border-radius: 18px; object-fit: cover;
    background: ${theme.card}; border: 1px solid ${theme.border};
  }
  audio { width: 100%; }
  .title { font-size: 16px; font-weight: 700; line-height: 1.35; }
</style>
</head>
<body>
${
  isAudio
    ? `<div class="audio-wrap">
        ${thumb ? `<img class="art" src="${escapeHtml(thumb)}" />` : ''}
        <div class="title">${escapeHtml(title)}</div>
        <audio src="${escapeHtml(fileUri)}" controls autoplay playsinline></audio>
      </div>`
    : `<video src="${escapeHtml(fileUri)}" ${
        thumb ? `poster="${escapeHtml(thumb)}"` : ''
      } controls autoplay playsinline></video>`
}
</body>
</html>`;

  return (
    <Modal visible transparent={false} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={[styles.safe, { backgroundColor: isImage || isAudio ? theme.bg : '#000' }]}>
        <View
          style={[
            styles.header,
            { backgroundColor: theme.surface, borderBottomColor: theme.border },
          ]}
        >
          <Pressable
            style={[styles.iconBtn, { backgroundColor: theme.buttonBg }]}
            onPress={onClose}
            accessibilityLabel="Close player"
          >
            <CloseIcon size={16} color={theme.text} />
          </Pressable>
          <View style={styles.titleWrap}>
            <Text style={[styles.title, { color: theme.text }]} numberOfLines={1}>
              {title}
            </Text>
            <Text style={[styles.subtitle, { color: theme.textMuted }]} numberOfLines={1}>
              {isAudio ? 'Audio Player' : isImage ? 'Image Viewer' : 'Video Player'} · In-App
            </Text>
          </View>
          <Pressable
            style={[styles.iconBtn, { backgroundColor: theme.buttonBg }]}
            onPress={() => void shareDownload(item.id).catch(() => {})}
            accessibilityLabel="Share"
          >
            <ShareIcon size={16} color={theme.text} />
          </Pressable>
        </View>

        <View style={styles.stage}>
          {isImage ? (
            <Image source={{ uri: fileUri }} style={styles.image} resizeMode="contain" />
          ) : (
            <WebView
              originWhitelist={['*']}
              source={{ html, baseUrl: baseDir }}
              style={{ flex: 1, backgroundColor: isAudio ? theme.bg : '#000' }}
              javaScriptEnabled
              domStorageEnabled
              allowFileAccess
              allowFileAccessFromFileURLs
              allowUniversalAccessFromFileURLs
              allowingReadAccessToURL={Platform.OS === 'ios' ? baseDir : undefined}
              allowsInlineMediaPlayback
              allowsFullscreenVideo
              mediaPlaybackRequiresUserAction={false}
            />
          )}
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleWrap: { flex: 1 },
  title: { fontSize: 15, fontWeight: '700' },
  subtitle: { fontSize: 11, marginTop: 1 },
  stage: { flex: 1 },
  image: { width: '100%', height: '100%' },
});
