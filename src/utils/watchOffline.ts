import { YouTubeVideoItem } from '../types/index.ts';
import type { WatchDownloadQuality } from './socialLogic.ts';

export type WatchDownloadSource = 'youtube-direct' | 'offline-pack';

export interface OfflineWatchVideoMeta {
  videoId: string;
  title: string;
  channel: string;
  viewCountText?: string;
  publishedTimeText?: string;
  lengthText?: string;
  isShort?: boolean;
  thumb?: string;
  thumbDataUrl?: string;
  mimeType: string;
  sizeBytes: number;
  downloadSource: WatchDownloadSource;
  quality?: WatchDownloadQuality;
  packVersion?: number;
  durationSeconds?: number;
  downloadedAt: number;
}

export interface OfflineWatchVideoRecord extends OfflineWatchVideoMeta {
  videoBlob: Blob;
}

export function formatOfflineFileSize(bytes: number): string {
  const safe = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  if (safe < 1024) return `${Math.round(safe)} B`;
  const kb = safe / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

export function sanitizeOfflineVideoFilename(title: string, videoId: string): string {
  const cleaned = String(title || '')
    .replace(/[^\p{L}\p{N}\s_-]+/gu, ' ')
    .replace(/\s+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  const safeId = String(videoId || 'video').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 16) || 'video';
  const base = cleaned || `nova_watch_${safeId}`;
  return `${base}.mp4`;
}

export function filterOfflineWatchVideos(
  items: OfflineWatchVideoMeta[],
  query: string
): OfflineWatchVideoMeta[] {
  const list = Array.isArray(items) ? items : [];
  const q = String(query || '').trim().toLowerCase();
  if (!q) return list;
  return list.filter((item) => {
    const title = String(item.title || '').toLowerCase();
    const channel = String(item.channel || '').toLowerCase();
    return title.includes(q) || channel.includes(q);
  });
}

export function computeOfflineStorageSummary(items: OfflineWatchVideoMeta[]): {
  count: number;
  totalBytes: number;
  formattedSize: string;
} {
  const list = Array.isArray(items) ? items : [];
  const totalBytes = list.reduce(
    (sum, item) => sum + (Number.isFinite(item?.sizeBytes) && item.sizeBytes > 0 ? item.sizeBytes : 0),
    0
  );
  return {
    count: list.length,
    totalBytes,
    formattedSize: formatOfflineFileSize(totalBytes)
  };
}

export function mergeOfflineWatchRecord(
  existing: OfflineWatchVideoMeta[],
  next: OfflineWatchVideoMeta
): OfflineWatchVideoMeta[] {
  const filtered = (Array.isArray(existing) ? existing : []).filter(
    (item) => item.videoId !== next.videoId
  );
  return [next, ...filtered].sort((a, b) => (b.downloadedAt || 0) - (a.downloadedAt || 0));
}

export function toYouTubeVideoItem(meta: OfflineWatchVideoMeta): YouTubeVideoItem {
  return {
    videoId: meta.videoId,
    title: meta.title,
    channel: meta.channel,
    viewCountText: meta.viewCountText || 'Saved Offline',
    publishedTimeText: meta.publishedTimeText || 'Offline Video',
    lengthText: meta.lengthText || (meta.isShort ? 'Shorts' : 'HD'),
    isShort: Boolean(meta.isShort),
    thumb: meta.thumbDataUrl || meta.thumb || ''
  };
}

export function isVerifiedOfflineWatchRecord(
  meta?: Pick<OfflineWatchVideoMeta, 'downloadSource' | 'sizeBytes'> | null
): boolean {
  return Boolean(
    meta &&
      meta.downloadSource === 'youtube-direct' &&
      Number.isFinite(meta.sizeBytes) &&
      meta.sizeBytes > 16384
  );
}

export function partitionOfflineWatchVideosByValidity(
  items: OfflineWatchVideoMeta[]
): { verified: OfflineWatchVideoMeta[]; invalidIds: string[] } {
  const verified: OfflineWatchVideoMeta[] = [];
  const invalidIds: string[] = [];
  for (const item of Array.isArray(items) ? items : []) {
    if (!item?.videoId) continue;
    if (isVerifiedOfflineWatchRecord(item)) {
      verified.push(item);
    } else {
      invalidIds.push(item.videoId);
    }
  }
  return { verified, invalidIds };
}

const DB_NAME = 'nova_watch_offline_v1';
const DB_VERSION = 1;
const STORE_NAME = 'videos';

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Offline storage (IndexedDB) is not available in this browser.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'videoId' });
        store.createIndex('downloadedAt', 'downloadedAt', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Failed to open offline database.'));
  });
}

function stripBlobToMeta(record: OfflineWatchVideoRecord): OfflineWatchVideoMeta {
  const { videoBlob: _blob, ...meta } = record;
  return meta;
}

export async function fetchImageAsDataUrl(imageUrl?: string): Promise<string> {
  const clean = String(imageUrl || '').trim();
  if (!clean) return '';
  if (clean.startsWith('data:')) return clean;
  try {
    const res = await fetch(clean);
    if (!res.ok) return '';
    const blob = await res.blob();
    return await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.onerror = () => resolve('');
      reader.readAsDataURL(blob);
    });
  } catch {
    return '';
  }
}

export async function saveOfflineWatchVideo(
  record: OfflineWatchVideoRecord
): Promise<OfflineWatchVideoMeta> {
  const db = await openOfflineDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.put(record);
    req.onerror = () => reject(req.error || new Error('Failed to store offline video.'));
    tx.oncomplete = () => {
      db.close();
      resolve(stripBlobToMeta(record));
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Failed to save offline video transaction.'));
    };
  });
}

export async function listOfflineWatchVideos(): Promise<OfflineWatchVideoMeta[]> {
  if (typeof indexedDB === 'undefined') return [];
  try {
    const db = await openOfflineDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? (req.result as OfflineWatchVideoRecord[]) : [];
        const metas = rows
          .map(stripBlobToMeta)
          .sort((a, b) => (b.downloadedAt || 0) - (a.downloadedAt || 0));
        db.close();
        resolve(metas);
      };
      req.onerror = () => {
        db.close();
        reject(req.error || new Error('Failed to list offline videos.'));
      };
    });
  } catch {
    return [];
  }
}

export async function getOfflineWatchVideoRecord(
  videoId: string
): Promise<OfflineWatchVideoRecord | null> {
  if (!videoId || typeof indexedDB === 'undefined') return null;
  try {
    const db = await openOfflineDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(videoId);
      req.onsuccess = () => {
        const row = (req.result as OfflineWatchVideoRecord | undefined) || null;
        db.close();
        resolve(row);
      };
      req.onerror = () => {
        db.close();
        reject(req.error || new Error('Failed to read offline video.'));
      };
    });
  } catch {
    return null;
  }
}

export async function deleteOfflineWatchVideo(videoId: string): Promise<void> {
  if (!videoId || typeof indexedDB === 'undefined') return;
  const db = await openOfflineDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.delete(videoId);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Failed to remove offline video.'));
    };
  });
}

export async function clearAllOfflineWatchVideos(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const db = await openOfflineDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.clear();
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Failed to clear offline videos.'));
    };
  });
}

export async function purgeUnverifiedOfflineWatchVideos(): Promise<{
  verified: OfflineWatchVideoMeta[];
  removedCount: number;
}> {
  const all = await listOfflineWatchVideos();
  const { verified, invalidIds } = partitionOfflineWatchVideosByValidity(all);
  if (invalidIds.length === 0 || typeof indexedDB === 'undefined') {
    return { verified, removedCount: 0 };
  }
  try {
    const db = await openOfflineDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const vid of invalidIds) {
        store.delete(vid);
      }
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error || new Error('Failed to purge unverified offline videos.'));
      };
    });
    return { verified, removedCount: invalidIds.length };
  } catch {
    return { verified, removedCount: 0 };
  }
}
