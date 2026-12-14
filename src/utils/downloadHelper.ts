import {
  resolveApiUrl,
  normalizeServerBaseUrl,
  SHARED_PUBLIC_APP_URL,
  buildUploadDownloadUrl,
  shouldUseDirectServerDownload
} from './socialLogic.ts';

/**
 * Resolve media download URL safely for both web and file:// APK environments
 */
export function resolveMediaDownloadUrl(url: string): string {
  const clean = String(url || '').trim();
  if (!clean) return '';
  if (clean.startsWith('data:') || clean.startsWith('blob:') || /^https?:\/\//i.test(clean)) {
    return clean;
  }
  const proto = typeof window !== 'undefined' ? window.location.protocol : '';
  let savedOrigin = SHARED_PUBLIC_APP_URL;
  try {
    savedOrigin = normalizeServerBaseUrl(localStorage.getItem('nova_api_server_url'), SHARED_PUBLIC_APP_URL);
  } catch {}
  return resolveApiUrl(clean, proto, savedOrigin);
}

/**
 * Trigger a clean browser/mobile download for a Post, Reel, or Story media asset
 */
export async function triggerMediaDownload(mediaUrl: string, baseName: string, isVideo?: boolean): Promise<boolean> {
  if (typeof document === 'undefined' || !mediaUrl) return false;
  const resolved = resolveMediaDownloadUrl(mediaUrl);
  const cleanBase = String(baseName || 'nova_media')
    .replace(/\.(mp4|webm|mov|m4v|mkv|3gp|jpg|jpeg|png|webp)$/i, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'nova_media';
  const extFromUrl = resolved.split('?')[0].split('#')[0].match(/\.([a-z0-9]{2,5})$/i)?.[1]?.toLowerCase() || '';
  const ext = extFromUrl && !resolved.startsWith('data:') && !resolved.startsWith('blob:')
    ? extFromUrl
    : (isVideo ? 'mp4' : 'jpg');
  const safeName = `${cleanBase}.${ext}`;

  const triggerAnchorDownload = (href: string, filename: string) => {
    const a = document.createElement('a');
    a.href = href;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  if (resolved.startsWith('data:') || resolved.startsWith('blob:')) {
    try {
      triggerAnchorDownload(resolved, safeName);
      return true;
    } catch {
      return false;
    }
  }

  const serverAttachmentUrl = buildUploadDownloadUrl(resolved, cleanBase, isVideo);
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (shouldUseDirectServerDownload({ url: serverAttachmentUrl, userAgent: ua, isVideo })) {
    try {
      const headRes = await fetch(serverAttachmentUrl, { method: 'HEAD' });
      if (!headRes.ok && headRes.status >= 400 && headRes.status !== 405) {
        return false;
      }
      triggerAnchorDownload(serverAttachmentUrl, safeName);
      return true;
    } catch {
      // Fall through to blob fetch below
    }
  }

  try {
    const res = await fetch(serverAttachmentUrl);
    if (res.ok) {
      const blob = await res.blob();
      const blobUrl = window.URL.createObjectURL(blob);
      triggerAnchorDownload(blobUrl, safeName);
      setTimeout(() => window.URL.revokeObjectURL(blobUrl), 15000);
      return true;
    }
  } catch {}

  try {
    triggerAnchorDownload(serverAttachmentUrl, safeName);
    return true;
  } catch {
    return false;
  }
}
