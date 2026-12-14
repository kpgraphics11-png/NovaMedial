import type {
  MediaCropAspect,
  MediaEditConfig,
  MediaHideStyle,
  MediaOverlayItem,
  MediaTransformConfig,
  MediaVideoTrimConfig,
} from '../types/index.ts';

const VALID_HIDE_STYLES: MediaHideStyle[] = ['blur', 'pixelate', 'blackout', 'frost'];

export const MEDIA_CROP_PRESETS: Array<{ id: MediaCropAspect; label: string; ratio?: string }> = [
  { id: 'original', label: 'Original' },
  { id: '1:1', label: '1:1 Square', ratio: '1 / 1' },
  { id: '4:5', label: '4:5 Portrait', ratio: '4 / 5' },
  { id: '9:16', label: '9:16 Story/Reel', ratio: '9 / 16' },
  { id: '16:9', label: '16:9 Wide', ratio: '16 / 9' },
];

export const DEFAULT_MEDIA_TRANSFORM: MediaTransformConfig = {
  cropAspect: 'original',
  zoom: 1,
  offsetX: 0,
  offsetY: 0,
  tiltDeg: 0,
  rotateDeg: 0,
};

export function createDefaultMediaEdit(): MediaEditConfig {
  return {
    transform: { ...DEFAULT_MEDIA_TRANSFORM },
    overlays: [],
  };
}

export function clampNumber(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.min(max, Math.max(min, val));
}

export function clampOverlayPct(pct: number): number {
  return Math.round(clampNumber(pct, 4, 96) * 100) / 100;
}

export function clampMediaTransform(
  input?: Partial<MediaTransformConfig> | null
): MediaTransformConfig {
  const validAspects: MediaCropAspect[] = ['original', '1:1', '4:5', '9:16', '16:9'];
  const cropAspect = validAspects.includes(input?.cropAspect as MediaCropAspect)
    ? (input!.cropAspect as MediaCropAspect)
    : 'original';

  const zoom = Math.round(clampNumber(Number(input?.zoom ?? 1), 1, 3) * 100) / 100;
  const offsetX = Math.round(clampNumber(Number(input?.offsetX ?? 0), -50, 50) * 100) / 100;
  const offsetY = Math.round(clampNumber(Number(input?.offsetY ?? 0), -50, 50) * 100) / 100;
  const tiltDeg = Math.round(clampNumber(Number(input?.tiltDeg ?? 0), -45, 45) * 10) / 10;
  const rawRot = Number(input?.rotateDeg ?? 0);
  const normalizedRot = Number.isFinite(rawRot) ? ((Math.round(rawRot / 90) * 90) % 360 + 360) % 360 : 0;

  return {
    cropAspect,
    zoom,
    offsetX,
    offsetY,
    tiltDeg,
    rotateDeg: normalizedRot,
  };
}

export function normalizeMediaOverlayItem(raw: any): MediaOverlayItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const kind =
    raw.kind === 'sticker'
      ? 'sticker'
      : raw.kind === 'caption'
      ? 'caption'
      : raw.kind === 'hide'
      ? 'hide'
      : null;
  if (!kind) return null;

  const id = String(raw.id || `ov_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`).slice(0, 80);
  const xPct = clampOverlayPct(Number(raw.xPct ?? 50));
  const yPct = clampOverlayPct(Number(raw.yPct ?? 50));
  const scale = Math.round(clampNumber(Number(raw.scale ?? 1), 0.4, 2.8) * 100) / 100;
  const rotationDeg = Math.round(clampNumber(Number(raw.rotationDeg ?? 0), -180, 180) * 10) / 10;

  if (kind === 'hide') {
    const rawStyle = String(raw.hideStyle || 'blur') as MediaHideStyle;
    const hideStyle: MediaHideStyle = VALID_HIDE_STYLES.includes(rawStyle) ? rawStyle : 'blur';
    const widthPct = Math.round(clampNumber(Number(raw.widthPct ?? 30), 8, 92) * 10) / 10;
    const heightPct = Math.round(clampNumber(Number(raw.heightPct ?? 20), 6, 92) * 10) / 10;
    return {
      id,
      kind: 'hide',
      xPct,
      yPct,
      scale: 1,
      rotationDeg,
      widthPct,
      heightPct,
      hideStyle,
    };
  }

  if (kind === 'sticker') {
    const stickerUrl = typeof raw.stickerUrl === 'string' ? raw.stickerUrl.slice(0, 8000) : undefined;
    const emoji = typeof raw.emoji === 'string' ? raw.emoji.slice(0, 16) : undefined;
    if (!stickerUrl && !emoji) return null;
    return {
      id,
      kind: 'sticker',
      xPct,
      yPct,
      scale,
      rotationDeg,
      stickerId: typeof raw.stickerId === 'string' ? raw.stickerId.slice(0, 60) : undefined,
      stickerUrl,
      emoji,
      label: typeof raw.label === 'string' ? raw.label.slice(0, 60) : undefined,
    };
  }

  const text = String(raw.text || '').trim().slice(0, 160);
  if (!text) return null;
  return {
    id,
    kind: 'caption',
    xPct,
    yPct,
    scale,
    rotationDeg,
    text,
    color: typeof raw.color === 'string' ? raw.color.slice(0, 40) : '#ffffff',
    bgColor: typeof raw.bgColor === 'string' ? raw.bgColor.slice(0, 50) : 'rgba(9,9,11,0.72)',
    effect: typeof raw.effect === 'string' ? raw.effect.slice(0, 40) : 'classic',
  };
}

export const MAX_VIDEO_TRIM_SEC = 60;

export function clampVideoTrimRange(
  rawStartSec: number,
  rawEndSec: number,
  totalDurationSec: number,
  maxTrimSec: number = MAX_VIDEO_TRIM_SEC
): MediaVideoTrimConfig & { durationSec: number; totalDurationSec: number } {
  const safeTotal =
    Number.isFinite(totalDurationSec) && totalDurationSec > 0
      ? Math.round(totalDurationSec * 10) / 10
      : MAX_VIDEO_TRIM_SEC;
  const safeMax = Number.isFinite(maxTrimSec) && maxTrimSec > 1 ? maxTrimSec : MAX_VIDEO_TRIM_SEC;
  const minClip = Math.min(1, safeTotal);

  const rawStart = Number.isFinite(rawStartSec) ? rawStartSec : 0;
  const start = Math.round(clampNumber(rawStart, 0, Math.max(0, safeTotal - minClip)) * 10) / 10;

  const defaultEnd = Math.min(safeTotal, start + safeMax);
  const candidateEnd = Number.isFinite(rawEndSec) && rawEndSec > start ? rawEndSec : defaultEnd;
  const minEnd = Math.min(safeTotal, start + minClip);
  const maxEnd = Math.min(safeTotal, start + safeMax);
  const end = Math.round(clampNumber(candidateEnd, minEnd, Math.max(minEnd, maxEnd)) * 10) / 10;
  const durationSec = Math.round(Math.max(minClip, end - start) * 10) / 10;

  return {
    startSec: start,
    endSec: end,
    durationSec,
    totalDurationSec: safeTotal,
  };
}

export function normalizeMediaEditConfig(raw: any): MediaEditConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const transform = clampMediaTransform(raw.transform);
  const overlays = Array.isArray(raw.overlays)
    ? raw.overlays
        .map((item: any) => normalizeMediaOverlayItem(item))
        .filter((x: MediaOverlayItem | null): x is MediaOverlayItem => Boolean(x))
        .slice(0, 24)
    : [];

  let videoTrim: MediaVideoTrimConfig | undefined;
  if (raw.videoTrim && typeof raw.videoTrim === 'object') {
    const startRaw = Number(raw.videoTrim.startSec ?? 0);
    const endRaw = Number(raw.videoTrim.endSec ?? MAX_VIDEO_TRIM_SEC);
    if (Number.isFinite(startRaw) && Number.isFinite(endRaw) && endRaw > startRaw) {
      const startSec = Math.round(Math.max(0, startRaw) * 10) / 10;
      const endSec = Math.round(Math.min(startSec + MAX_VIDEO_TRIM_SEC, Math.max(startSec + 1, endRaw)) * 10) / 10;
      videoTrim = { startSec, endSec };
    }
  }

  const isDefaultTransform =
    transform.cropAspect === 'original' &&
    transform.zoom === 1 &&
    transform.offsetX === 0 &&
    transform.offsetY === 0 &&
    transform.tiltDeg === 0 &&
    transform.rotateDeg === 0;

  if (isDefaultTransform && overlays.length === 0 && !videoTrim) return null;
  return {
    transform,
    overlays,
    ...(videoTrim ? { videoTrim } : {}),
  };
}

export function getCropAspectCssRatio(aspect?: MediaCropAspect): string | undefined {
  switch (aspect) {
    case '1:1':
      return '1 / 1';
    case '4:5':
      return '4 / 5';
    case '9:16':
      return '9 / 16';
    case '16:9':
      return '16 / 9';
    default:
      return undefined;
  }
}

export function computeTiltAutoScale(tiltDeg: number): number {
  const rad = (Math.abs(clampNumber(tiltDeg, -45, 45)) * Math.PI) / 180;
  if (rad === 0) return 1;
  return Math.round((Math.cos(rad) + Math.sin(rad)) * 1000) / 1000;
}

export function buildMediaCssTransform(transform?: MediaTransformConfig | null): string {
  if (!transform) return 'none';
  const clamped = clampMediaTransform(transform);
  const totalRot = clamped.rotateDeg + clamped.tiltDeg;
  const autoScale = clamped.tiltDeg !== 0 ? computeTiltAutoScale(clamped.tiltDeg) : 1;
  const effectiveZoom = Math.round(clamped.zoom * autoScale * 1000) / 1000;

  if (
    effectiveZoom === 1 &&
    clamped.offsetX === 0 &&
    clamped.offsetY === 0 &&
    totalRot === 0
  ) {
    return 'none';
  }

  return `translate(${clamped.offsetX}%, ${clamped.offsetY}%) scale(${effectiveZoom}) rotate(${totalRot}deg)`;
}

export function createStickerOverlay(params: {
  stickerId?: string;
  stickerUrl?: string;
  emoji?: string;
  label?: string;
  xPct?: number;
  yPct?: number;
}): MediaOverlayItem {
  return {
    id: `stk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    kind: 'sticker',
    xPct: clampOverlayPct(params.xPct ?? 50),
    yPct: clampOverlayPct(params.yPct ?? 50),
    scale: 1,
    rotationDeg: 0,
    stickerId: params.stickerId,
    stickerUrl: params.stickerUrl,
    emoji: params.emoji,
    label: params.label,
  };
}

export function createCaptionOverlay(params: {
  text: string;
  color?: string;
  bgColor?: string;
  effect?: string;
  xPct?: number;
  yPct?: number;
}): MediaOverlayItem {
  return {
    id: `cap_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    kind: 'caption',
    xPct: clampOverlayPct(params.xPct ?? 50),
    yPct: clampOverlayPct(params.yPct ?? 72),
    scale: 1,
    rotationDeg: 0,
    text: String(params.text || '').trim().slice(0, 160),
    color: params.color || '#ffffff',
    bgColor: params.bgColor ?? 'rgba(9,9,11,0.72)',
    effect: params.effect || 'classic',
  };
}

export function createHideOverlay(params?: {
  hideStyle?: MediaHideStyle;
  xPct?: number;
  yPct?: number;
  widthPct?: number;
  heightPct?: number;
}): MediaOverlayItem {
  const rawStyle = params?.hideStyle || 'blur';
  const hideStyle: MediaHideStyle = VALID_HIDE_STYLES.includes(rawStyle) ? rawStyle : 'blur';
  return {
    id: `hide_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    kind: 'hide',
    xPct: clampOverlayPct(params?.xPct ?? 50),
    yPct: clampOverlayPct(params?.yPct ?? 50),
    scale: 1,
    rotationDeg: 0,
    widthPct: Math.round(clampNumber(Number(params?.widthPct ?? 32), 8, 92) * 10) / 10,
    heightPct: Math.round(clampNumber(Number(params?.heightPct ?? 20), 6, 92) * 10) / 10,
    hideStyle,
  };
}

export function getHidePortionInlineStyle(style?: MediaHideStyle): Record<string, string | number> {
  const safeStyle: MediaHideStyle = style && VALID_HIDE_STYLES.includes(style) ? style : 'blur';
  if (safeStyle === 'blackout') {
    return {
      backgroundColor: '#09090b',
      boxShadow: '0 4px 16px rgba(0,0,0,0.45)',
    };
  }
  if (safeStyle === 'pixelate') {
    return {
      backgroundColor: 'rgba(18, 18, 24, 0.72)',
      backgroundImage:
        'linear-gradient(45deg, rgba(255,255,255,0.2) 25%, transparent 25%), linear-gradient(-45deg, rgba(255,255,255,0.2) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, rgba(0,0,0,0.5) 75%), linear-gradient(-45deg, transparent 75%, rgba(0,0,0,0.5) 75%)',
      backgroundSize: '12px 12px',
      backgroundPosition: '0 0, 0 6px, 6px -6px, -6px 0px',
      backdropFilter: 'blur(8px)',
      WebkitBackdropFilter: 'blur(8px)',
    };
  }
  if (safeStyle === 'frost') {
    return {
      backgroundColor: 'rgba(244, 244, 248, 0.56)',
      backdropFilter: 'blur(16px) brightness(1.08)',
      WebkitBackdropFilter: 'blur(16px) brightness(1.08)',
      border: '1px solid rgba(255,255,255,0.35)',
    };
  }
  return {
    backgroundColor: 'rgba(12, 12, 16, 0.28)',
    backdropFilter: 'blur(20px) saturate(1.1)',
    WebkitBackdropFilter: 'blur(20px) saturate(1.1)',
  };
}
