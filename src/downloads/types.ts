export type DownloadStatus =
  | 'queued'
  | 'downloading'
  | 'paused'
  | 'completed'
  | 'failed';

export interface DownloadItem {
  id: string;
  url: string;
  fileName: string;
  destination: string;
  exportedPath?: string;
  status: DownloadStatus;
  bytesDownloaded: number;
  bytesTotal: number;
  mimeType?: string;
  error?: string;
  createdAt: number;
  /** 'direct' = HTTP file download, 'ytdlp' = on-device yt-dlp + FFmpeg engine. */
  sourceType?: 'direct' | 'ytdlp';
  headers?: Record<string, string>;
  formatSelector?: string;
  isAudioOnly?: boolean;
  audioFormat?: 'mp3' | 'm4a' | 'webm' | 'opus' | 'original';
  progressPct?: number;
  statusText?: string;
  speedText?: string;
  phase?: 'preparing' | 'downloading' | 'merging' | 'converting';
  autoSaveError?: string;
  title?: string;
  thumbnail?: string;
  localThumbnail?: string;
  durationMs?: number;
}
