import { YouTubeVideoItem } from '../types/index.ts';
import { api } from '../services/api.ts';
import {
  normalizeWatchDownloadQuality,
  type WatchDownloadQuality
} from './socialLogic.ts';
import {
  fetchImageAsDataUrl,
  formatOfflineFileSize,
  getOfflineWatchVideoRecord,
  isVerifiedOfflineWatchRecord,
  OfflineWatchVideoMeta,
  sanitizeOfflineVideoFilename,
  saveOfflineWatchVideo,
  toYouTubeVideoItem
} from './watchOffline.ts';

export interface ActiveWatchDownloadJobInfo {
  videoId: string;
  title: string;
  channel: string;
  mode: 'offline' | 'export';
  quality: WatchDownloadQuality;
  progress: number;
  startedAt: number;
}

export interface WatchDownloadSnapshot {
  jobs: ActiveWatchDownloadJobInfo[];
  downloadingMap: Record<string, number>;
  exportingMap: Record<string, boolean>;
}

interface InternalWatchJob extends ActiveWatchDownloadJobInfo {
  item: YouTubeVideoItem;
  controller: AbortController;
  promise: Promise<OfflineWatchVideoMeta | null>;
}

type SnapshotListener = (snapshot: WatchDownloadSnapshot) => void;
type SavedMetaListener = (meta: OfflineWatchVideoMeta) => void;
type ToastFn = (msg: string, type?: 'success' | 'error' | 'info') => void;

const activeJobs = new Map<string, InternalWatchJob>();
const snapshotListeners = new Set<SnapshotListener>();
const savedMetaListeners = new Set<SavedMetaListener>();
let registeredToastFn: ToastFn | null = null;
let cachedSnapshot: WatchDownloadSnapshot = {
  jobs: [],
  downloadingMap: {},
  exportingMap: {}
};

function rebuildSnapshot() {
  const jobs: ActiveWatchDownloadJobInfo[] = [];
  const downloadingMap: Record<string, number> = {};
  const exportingMap: Record<string, boolean> = {};

  for (const job of activeJobs.values()) {
    jobs.push({
      videoId: job.videoId,
      title: job.title,
      channel: job.channel,
      mode: job.mode,
      quality: job.quality,
      progress: job.progress,
      startedAt: job.startedAt
    });
    downloadingMap[job.videoId] = job.progress;
    if (job.mode === 'export') {
      exportingMap[job.videoId] = true;
    }
  }

  jobs.sort((a, b) => a.startedAt - b.startedAt);
  cachedSnapshot = { jobs, downloadingMap, exportingMap };
  for (const listener of snapshotListeners) {
    try {
      listener(cachedSnapshot);
    } catch {}
  }
}

export function registerWatchDownloadToast(fn: ToastFn | null) {
  registeredToastFn = fn;
}

function notifyToast(msg: string, type: 'success' | 'error' | 'info' = 'info', fallbackFn?: ToastFn) {
  const fn = fallbackFn || registeredToastFn;
  try {
    fn?.(msg, type);
  } catch {}
}

export function subscribeWatchDownloads(listener: SnapshotListener): () => void {
  snapshotListeners.add(listener);
  listener(cachedSnapshot);
  return () => {
    snapshotListeners.delete(listener);
  };
}

export function subscribeWatchSavedOffline(listener: SavedMetaListener): () => void {
  savedMetaListeners.add(listener);
  return () => {
    savedMetaListeners.delete(listener);
  };
}

export function getWatchDownloadSnapshot(): WatchDownloadSnapshot {
  return cachedSnapshot;
}

export function isWatchDownloadActive(videoId: string): boolean {
  return Boolean(videoId && activeJobs.has(videoId));
}

export function cancelWatchDownloadJob(videoId: string, title?: string, onToast?: ToastFn): boolean {
  const job = activeJobs.get(videoId);
  if (!job) return false;
  try {
    job.controller.abort();
  } catch {}
  activeJobs.delete(videoId);
  rebuildSnapshot();
  notifyToast(title ? `Download stopped for "${title}".` : 'Download stopped.', 'info', onToast);
  return true;
}

function triggerBrowserFileDownload(blob: Blob, filename: string) {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => {
    try {
      URL.revokeObjectURL(blobUrl);
    } catch {}
  }, 15000);
}

export function startWatchOfflineDownload(params: {
  item: YouTubeVideoItem;
  quality?: WatchDownloadQuality;
  forceRefresh?: boolean;
  existingSaved?: OfflineWatchVideoMeta | null;
  onToast?: ToastFn;
}): Promise<OfflineWatchVideoMeta | null> {
  const { item, forceRefresh, existingSaved, onToast } = params;
  if (!item?.videoId) return Promise.resolve(null);

  const safeQuality = normalizeWatchDownloadQuality(params.quality, '720p');
  const existingJob = activeJobs.get(item.videoId);
  if (existingJob) {
    return existingJob.promise;
  }

  if (
    existingSaved &&
    !forceRefresh &&
    isVerifiedOfflineWatchRecord(existingSaved) &&
    (!existingSaved.quality || existingSaved.quality === safeQuality)
  ) {
    notifyToast(`"${item.title}" is already saved for offline access.`, 'info', onToast);
    return Promise.resolve(existingSaved);
  }

  const controller = new AbortController();
  const job: InternalWatchJob = {
    videoId: item.videoId,
    title: item.title || 'NOVA Watch Video',
    channel: item.channel || 'NOVA Watch',
    mode: 'offline',
    quality: safeQuality,
    progress: 5,
    startedAt: Date.now(),
    item,
    controller,
    promise: Promise.resolve(null)
  };

  job.promise = (async () => {
    try {
      const thumbCandidate = item.thumb || `https://i.ytimg.com/vi/${item.videoId}/hqdefault.jpg`;
      const [dlResult, thumbDataUrl] = await Promise.all([
        api.downloadWatchVideo(
          item,
          (pct) => {
            if (controller.signal.aborted) return;
            const live = activeJobs.get(item.videoId);
            if (live && live.controller === controller && live.progress !== pct) {
              live.progress = pct;
              rebuildSnapshot();
            }
          },
          controller.signal,
          safeQuality
        ),
        fetchImageAsDataUrl(thumbCandidate)
      ]);

      if (controller.signal.aborted) return null;

      if (dlResult.source !== 'youtube-direct' || dlResult.blob.size <= 16384) {
        throw new Error('Only authentic original video streams can be saved for offline playback.');
      }

      const finalQuality = dlResult.quality || safeQuality;
      try {
        const savedMeta = await saveOfflineWatchVideo({
          videoId: item.videoId,
          title: item.title,
          channel: item.channel,
          viewCountText: item.viewCountText,
          publishedTimeText: item.publishedTimeText,
          lengthText: item.lengthText,
          isShort: Boolean(item.isShort),
          thumb: thumbCandidate,
          thumbDataUrl: thumbDataUrl || undefined,
          mimeType: dlResult.blob.type || 'video/mp4',
          sizeBytes: dlResult.blob.size,
          downloadSource: dlResult.source,
          quality: finalQuality,
          packVersion: dlResult.packVersion,
          durationSeconds: dlResult.durationSeconds,
          downloadedAt: Date.now(),
          videoBlob: dlResult.blob
        });

        for (const cb of savedMetaListeners) {
          try {
            cb(savedMeta);
          } catch {}
        }
        notifyToast(
          `Saved "${item.title}" (${finalQuality} · ${formatOfflineFileSize(savedMeta.sizeBytes)}) for offline viewing!`,
          'success',
          onToast
        );
        return savedMeta;
      } catch {
        if (controller.signal.aborted) return null;
        triggerBrowserFileDownload(dlResult.blob, sanitizeOfflineVideoFilename(item.title, item.videoId));
        notifyToast(`Downloaded "${item.title}" (${finalQuality}) to your device Downloads folder!`, 'success', onToast);
        return {
          videoId: item.videoId,
          title: item.title,
          channel: item.channel,
          viewCountText: item.viewCountText,
          publishedTimeText: item.publishedTimeText,
          lengthText: item.lengthText,
          isShort: Boolean(item.isShort),
          thumb: thumbCandidate,
          thumbDataUrl: thumbDataUrl || undefined,
          mimeType: dlResult.blob.type || 'video/mp4',
          sizeBytes: dlResult.blob.size,
          downloadSource: dlResult.source,
          quality: finalQuality,
          packVersion: dlResult.packVersion,
          durationSeconds: dlResult.durationSeconds,
          downloadedAt: Date.now()
        };
      }
    } catch (err: any) {
      if (controller.signal.aborted || err?.name === 'AbortError') {
        return null;
      }
      notifyToast(err?.message || 'Could not download video right now.', 'error', onToast);
      return null;
    } finally {
      const current = activeJobs.get(item.videoId);
      if (current && current.controller === controller) {
        activeJobs.delete(item.videoId);
        rebuildSnapshot();
      }
    }
  })();

  activeJobs.set(item.videoId, job);
  rebuildSnapshot();
  return job.promise;
}

export function startWatchExportDownload(params: {
  item: YouTubeVideoItem | OfflineWatchVideoMeta;
  quality?: WatchDownloadQuality;
  isOnline: boolean;
  onToast?: ToastFn;
}): Promise<OfflineWatchVideoMeta | null> {
  const { item, isOnline, onToast } = params;
  if (!item?.videoId) return Promise.resolve(null);

  const existingJob = activeJobs.get(item.videoId);
  if (existingJob) {
    return existingJob.promise;
  }

  const safeQuality = normalizeWatchDownloadQuality(params.quality, '720p');
  const targetName = sanitizeOfflineVideoFilename(item.title, item.videoId);
  const controller = new AbortController();

  const job: InternalWatchJob = {
    videoId: item.videoId,
    title: item.title || 'NOVA Watch Video',
    channel: item.channel || 'NOVA Watch',
    mode: 'export',
    quality: safeQuality,
    progress: 5,
    startedAt: Date.now(),
    item: toYouTubeVideoItem(item as OfflineWatchVideoMeta),
    controller,
    promise: Promise.resolve(null)
  };

  job.promise = (async () => {
    try {
      const existingRec = await getOfflineWatchVideoRecord(item.videoId);
      if (controller.signal.aborted) return null;

      const qualityMatches =
        !params.quality || !existingRec?.quality || existingRec.quality === safeQuality || !isOnline;

      if (existingRec?.videoBlob && isVerifiedOfflineWatchRecord(existingRec) && qualityMatches) {
        triggerBrowserFileDownload(existingRec.videoBlob, targetName);
        notifyToast(
          `Saved ${targetName}${existingRec.quality ? ` (${existingRec.quality})` : ''}`,
          'success',
          onToast
        );
        const { videoBlob: _b, ...meta } = existingRec;
        return meta;
      }

      if (!isOnline) {
        notifyToast('You are offline. Connect to download new videos.', 'error', onToast);
        return null;
      }

      notifyToast(`Preparing ${targetName} (${safeQuality}) download...`, 'info', onToast);
      const ytItem = toYouTubeVideoItem(item as OfflineWatchVideoMeta);
      const thumbCandidate = ytItem.thumb || `https://i.ytimg.com/vi/${ytItem.videoId}/hqdefault.jpg`;
      const [dlResult, thumbDataUrl] = await Promise.all([
        api.downloadWatchVideo(
          ytItem,
          (pct) => {
            if (controller.signal.aborted) return;
            const live = activeJobs.get(item.videoId);
            if (live && live.controller === controller && live.progress !== pct) {
              live.progress = pct;
              rebuildSnapshot();
            }
          },
          controller.signal,
          safeQuality
        ),
        fetchImageAsDataUrl(thumbCandidate)
      ]);

      if (controller.signal.aborted) return null;
      if (dlResult.source !== 'youtube-direct' || dlResult.blob.size <= 16384) {
        throw new Error('Only authentic original video streams can be exported.');
      }

      const finalQuality = dlResult.quality || safeQuality;
      triggerBrowserFileDownload(dlResult.blob, targetName);

      // Also cache into IndexedDB when possible so future plays/exports are instant
      try {
        const savedMeta = await saveOfflineWatchVideo({
          videoId: ytItem.videoId,
          title: ytItem.title,
          channel: ytItem.channel,
          viewCountText: ytItem.viewCountText,
          publishedTimeText: ytItem.publishedTimeText,
          lengthText: ytItem.lengthText,
          isShort: Boolean(ytItem.isShort),
          thumb: thumbCandidate,
          thumbDataUrl: thumbDataUrl || undefined,
          mimeType: dlResult.blob.type || 'video/mp4',
          sizeBytes: dlResult.blob.size,
          downloadSource: dlResult.source,
          quality: finalQuality,
          packVersion: dlResult.packVersion,
          durationSeconds: dlResult.durationSeconds,
          downloadedAt: Date.now(),
          videoBlob: dlResult.blob
        });
        for (const cb of savedMetaListeners) {
          try {
            cb(savedMeta);
          } catch {}
        }
      } catch {}

      notifyToast(`Downloaded ${targetName} (${finalQuality})`, 'success', onToast);
      return null;
    } catch (err: any) {
      if (controller.signal.aborted || err?.name === 'AbortError') {
        return null;
      }
      notifyToast(err?.message || 'Failed to export MP4 file.', 'error', onToast);
      return null;
    } finally {
      const current = activeJobs.get(item.videoId);
      if (current && current.controller === controller) {
        activeJobs.delete(item.videoId);
        rebuildSnapshot();
      }
    }
  })();

  activeJobs.set(item.videoId, job);
  rebuildSnapshot();
  return job.promise;
}

/**
 * Pure helper to determine whether active download banner should appear while user browses or searches.
 */
export function summarizeActiveWatchDownloads(jobs: ActiveWatchDownloadJobInfo[]): {
  count: number;
  averageProgress: number;
  primaryTitle: string;
} {
  const list = Array.isArray(jobs) ? jobs : [];
  if (list.length === 0) {
    return { count: 0, averageProgress: 0, primaryTitle: '' };
  }
  const sum = list.reduce((acc, j) => acc + Math.max(0, Math.min(100, Number(j.progress) || 0)), 0);
  return {
    count: list.length,
    averageProgress: Math.round(sum / list.length),
    primaryTitle: list[0]?.title || 'Video'
  };
}
