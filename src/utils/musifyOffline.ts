import { MusicTrack } from '../types/index.ts';
import { api } from '../services/api.ts';
import { fetchImageAsDataUrl, formatOfflineFileSize } from './watchOffline.ts';

export interface OfflineMusifyTrackMeta {
  id: string;
  title: string;
  artist: string;
  genre: string;
  cover: string;
  thumbDataUrl?: string;
  url: string;
  duration: number;
  totalDuration?: number;
  isFullSong?: boolean;
  mimeType: string;
  sizeBytes: number;
  downloadedAt: number;
}

export interface OfflineMusifyTrackRecord extends OfflineMusifyTrackMeta {
  audioBlob: Blob;
}

export interface MusifyDownloadJob {
  id: string;
  title: string;
  artist: string;
  progress: number;
}

export interface MusifyDownloadSnapshot {
  downloadingMap: Record<string, number>;
  jobs: MusifyDownloadJob[];
}

export function sanitizeOfflineSongFilename(title: string, trackId: string, ext = 'm4a'): string {
  const cleaned = String(title || '')
    .replace(/[^\p{L}\p{N}\s_-]+/gu, ' ')
    .replace(/\s+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  const safeId = String(trackId || 'song').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 16) || 'song';
  const cleanExt = ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'm4a';
  return `${cleaned || `nova_musify_${safeId}`}.${cleanExt}`;
}

export function filterOfflineMusifyTracks(
  items: OfflineMusifyTrackMeta[],
  query: string
): OfflineMusifyTrackMeta[] {
  const list = Array.isArray(items) ? items : [];
  const q = String(query || '').trim().toLowerCase();
  if (!q) return list;
  return list.filter((item) => {
    const t = String(item.title || '').toLowerCase();
    const a = String(item.artist || '').toLowerCase();
    const g = String(item.genre || '').toLowerCase();
    return t.includes(q) || a.includes(q) || g.includes(q);
  });
}

export function computeMusifyOfflineSummary(items: OfflineMusifyTrackMeta[]): {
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

export function mergeOfflineMusifyRecord(
  existing: OfflineMusifyTrackMeta[],
  next: OfflineMusifyTrackMeta
): OfflineMusifyTrackMeta[] {
  const filtered = (Array.isArray(existing) ? existing : []).filter((t) => t.id !== next.id);
  return [next, ...filtered].sort((a, b) => (b.downloadedAt || 0) - (a.downloadedAt || 0));
}

export function toMusifyTrack(meta: OfflineMusifyTrackMeta): MusicTrack {
  return {
    id: meta.id,
    title: meta.title,
    artist: meta.artist,
    genre: meta.genre,
    cover: meta.thumbDataUrl || meta.cover,
    url: meta.url,
    duration: meta.duration,
    totalDuration: meta.totalDuration || meta.duration,
    isFullSong: meta.isFullSong !== false,
    snippetStart: 0,
    snippetEnd: meta.duration
  };
}

const DB_NAME = 'nova_musify_offline_v1';
const DB_VERSION = 1;
const STORE_NAME = 'tracks';

function openMusifyDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Offline storage (IndexedDB) is not available.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('downloadedAt', 'downloadedAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open Musify offline DB.'));
  });
}

function stripAudioBlob(record: OfflineMusifyTrackRecord): OfflineMusifyTrackMeta {
  const { audioBlob: _b, ...meta } = record;
  return meta;
}

export async function saveOfflineMusifyTrack(
  record: OfflineMusifyTrackRecord
): Promise<OfflineMusifyTrackMeta> {
  const db = await openMusifyDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.put(record);
    req.onerror = () => reject(req.error || new Error('Failed to save offline track.'));
    tx.oncomplete = () => {
      db.close();
      resolve(stripAudioBlob(record));
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Offline save transaction failed.'));
    };
  });
}

export async function listOfflineMusifyTracks(): Promise<OfflineMusifyTrackMeta[]> {
  if (typeof indexedDB === 'undefined') return [];
  try {
    const db = await openMusifyDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? (req.result as OfflineMusifyTrackRecord[]) : [];
        const metas = rows
          .map(stripAudioBlob)
          .sort((a, b) => (b.downloadedAt || 0) - (a.downloadedAt || 0));
        db.close();
        resolve(metas);
      };
      req.onerror = () => {
        db.close();
        reject(req.error || new Error('Failed to read offline library.'));
      };
    });
  } catch {
    return [];
  }
}

export async function getOfflineMusifyTrackRecord(
  id: string
): Promise<OfflineMusifyTrackRecord | null> {
  if (!id || typeof indexedDB === 'undefined') return null;
  try {
    const db = await openMusifyDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(id);
      req.onsuccess = () => {
        const row = (req.result as OfflineMusifyTrackRecord | undefined) || null;
        db.close();
        resolve(row);
      };
      req.onerror = () => {
        db.close();
        reject(req.error || new Error('Failed to load offline track.'));
      };
    });
  } catch {
    return null;
  }
}

export async function deleteOfflineMusifyTrack(id: string): Promise<void> {
  if (!id || typeof indexedDB === 'undefined') return;
  try {
    const db = await openMusifyDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error || new Error('Failed to delete offline track.'));
      };
    });
  } catch {}
}

export async function clearAllOfflineMusifyTracks(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openMusifyDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error || new Error('Failed to clear offline library.'));
      };
    });
  } catch {}
}

// App-wide background music download manager (decoupled from component lifecycle)
const downloadJobs = new Map<string, MusifyDownloadJob & { controller: AbortController }>();
const listeners = new Set<(snap: MusifyDownloadSnapshot) => void>();
const savedListeners = new Set<(meta: OfflineMusifyTrackMeta) => void>();

function getSnapshot(): MusifyDownloadSnapshot {
  const downloadingMap: Record<string, number> = {};
  const jobs: MusifyDownloadJob[] = [];
  for (const j of downloadJobs.values()) {
    downloadingMap[j.id] = j.progress;
    jobs.push({ id: j.id, title: j.title, artist: j.artist, progress: j.progress });
  }
  return { downloadingMap, jobs };
}

function emitSnapshot() {
  const snap = getSnapshot();
  for (const cb of listeners) {
    try { cb(snap); } catch {}
  }
}

export function subscribeMusifyDownloads(cb: (snap: MusifyDownloadSnapshot) => void): () => void {
  listeners.add(cb);
  cb(getSnapshot());
  return () => {
    listeners.delete(cb);
  };
}

export function subscribeMusifySavedOffline(cb: (meta: OfflineMusifyTrackMeta) => void): () => void {
  savedListeners.add(cb);
  return () => {
    savedListeners.delete(cb);
  };
}

export function cancelMusifyDownload(trackId: string): boolean {
  const job = downloadJobs.get(trackId);
  if (!job) return false;
  try { job.controller.abort(); } catch {}
  downloadJobs.delete(trackId);
  emitSnapshot();
  return true;
}

export async function startMusifyOfflineDownload(
  track: MusicTrack,
  onToast?: (msg: string, type?: 'success' | 'error' | 'info') => void
): Promise<OfflineMusifyTrackMeta | null> {
  if (!track?.id || !track?.url) return null;
  if (downloadJobs.has(track.id)) {
    onToast?.(`Already saving "${track.title}"...`, 'info');
    return null;
  }

  const controller = new AbortController();
  downloadJobs.set(track.id, {
    id: track.id,
    title: track.title,
    artist: track.artist,
    progress: 1,
    controller
  });
  emitSnapshot();

  try {
    const streamUrl = api.getMusifyAudioStreamUrl(track.url, false, undefined, {
      title: track.title,
      artist: track.artist
    });
    const res = await fetch(streamUrl, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`Audio download failed (${res.status})`);
    }
    const contentLength = Number(res.headers.get('content-length') || 0);
    const mimeType = res.headers.get('content-type') || 'audio/mp4';

    let audioBlob: Blob;
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const chunks: BlobPart[] = [];
      let received = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          received += value.byteLength;
          const job = downloadJobs.get(track.id);
          if (job) {
            const pct =
              contentLength > 0
                ? Math.min(96, Math.max(5, Math.round((received / contentLength) * 95)))
                : Math.min(92, job.progress + 8);
            job.progress = pct;
            emitSnapshot();
          }
        }
      }
      audioBlob = new Blob(chunks, { type: mimeType });
    } else {
      audioBlob = await res.blob();
    }

    if (audioBlob.size < 4096) {
      throw new Error('Downloaded audio file was empty.');
    }

    const thumbDataUrl = await fetchImageAsDataUrl(track.cover);
    const dur = Number(track.duration || track.totalDuration || 180);
    const record: OfflineMusifyTrackRecord = {
      id: track.id,
      title: track.title,
      artist: track.artist,
      genre: track.genre || 'bollywood',
      cover: track.cover || '',
      thumbDataUrl: thumbDataUrl || undefined,
      url: track.url,
      duration: dur,
      totalDuration: track.totalDuration || dur,
      isFullSong: track.isFullSong !== false,
      mimeType: audioBlob.type || mimeType,
      sizeBytes: audioBlob.size,
      downloadedAt: Date.now(),
      audioBlob
    };

    const meta = await saveOfflineMusifyTrack(record);
    downloadJobs.delete(track.id);
    emitSnapshot();
    for (const cb of savedListeners) {
      try { cb(meta); } catch {}
    }
    onToast?.(`Saved "${track.title}" to Music Library (${formatOfflineFileSize(meta.sizeBytes)})`, 'success');
    return meta;
  } catch (err: any) {
    downloadJobs.delete(track.id);
    emitSnapshot();
    if (err?.name !== 'AbortError') {
      onToast?.(err?.message || `Could not download "${track.title}"`, 'error');
    }
    return null;
  }
}

export async function exportMusifyAudioFile(
  track: MusicTrack,
  onToast?: (msg: string, type?: 'success' | 'error' | 'info') => void
): Promise<boolean> {
  try {
    const offline = await getOfflineMusifyTrackRecord(track.id);
    const filename = sanitizeOfflineSongFilename(
      `${track.title}_${track.artist}`,
      track.id,
      offline?.mimeType?.includes('mpeg') ? 'mp3' : 'm4a'
    );
    if (offline?.audioBlob) {
      const blobUrl = URL.createObjectURL(offline.audioBlob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = filename;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 15000);
      onToast?.(`Exported "${track.title}"`, 'success');
      return true;
    }

    const dlUrl = api.getMusifyAudioStreamUrl(track.url, true, filename, {
      title: track.title,
      artist: track.artist
    });
    const a = document.createElement('a');
    a.href = dlUrl;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    onToast?.(`Downloading "${track.title}" audio file...`, 'info');
    return true;
  } catch {
    onToast?.('Could not export audio file.', 'error');
    return false;
  }
}
