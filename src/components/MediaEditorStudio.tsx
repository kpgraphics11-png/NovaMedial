import React, { useEffect, useRef, useState } from 'react';
import type {
  MediaCropAspect,
  MediaEditConfig,
  MediaHideStyle,
  MediaOverlayItem,
  MediaTransformConfig,
} from '../types/index.ts';
import {
  DEFAULT_MEDIA_TRANSFORM,
  MEDIA_CROP_PRESETS,
  buildMediaCssTransform,
  clampMediaTransform,
  clampNumber,
  clampOverlayPct,
  createCaptionOverlay,
  createHideOverlay,
  createStickerOverlay,
  getCropAspectCssRatio,
  getHidePortionInlineStyle,
  normalizeMediaEditConfig,
} from '../utils/mediaEditor.ts';
import {
  CAPTION_EFFECTS,
  HIDE_PORTION_STYLES,
  MEDIA_EFFECTS,
  STICKER_CATEGORIES,
  STICKER_PACKS,
  StickerItem,
  getCaptionEffectClass,
} from '../utils/mediaEffects.ts';
import { useBackInterceptor } from '../utils/backNavigation.ts';
import { SmartVideo } from './SmartVideo.tsx';

interface MediaEditorStudioProps {
  isOpen: boolean;
  mediaUrl: string;
  isVideo: boolean;
  initialEdit?: MediaEditConfig | null;
  initialFilter?: string;
  title?: string;
  onClose: () => void;
  onSave: (result: { mediaEdit: MediaEditConfig | null; filter: string }) => void;
}

type EditorTab = 'crop' | 'tilt' | 'hide' | 'stickers' | 'caption' | 'filter';

const QUICK_EMOJIS = ['❤️', '🔥', '😂', '✨', '🎉', '💯', '🇮🇳', '🎶', '😍', '👑'];
const TEXT_COLOR_SWATCHES = ['#ffffff', '#09090b', '#facc15', '#fb7185', '#38bdf8', '#4ade80'];
const BG_COLOR_SWATCHES = [
  { id: 'dark', label: 'Dark', value: 'rgba(9,9,11,0.75)', previewClass: 'bg-zinc-900' },
  { id: 'light', label: 'Light', value: 'rgba(255,255,255,0.9)', previewClass: 'bg-white' },
  { id: 'rose', label: 'Rose', value: 'rgba(225,29,72,0.85)', previewClass: 'bg-rose-600' },
  { id: 'purple', label: 'Purple', value: 'rgba(124,58,237,0.85)', previewClass: 'bg-purple-600' },
  { id: 'clear', label: 'Clear', value: 'transparent', previewClass: 'bg-zinc-700 border-dashed' },
];

export const MediaEditorStudio: React.FC<MediaEditorStudioProps> = ({
  isOpen,
  mediaUrl,
  isVideo,
  initialEdit,
  initialFilter = 'none',
  title = 'Creative Media Studio',
  onClose,
  onSave,
}) => {
  const [activeTab, setActiveTab] = useState<EditorTab>('crop');
  const [transform, setTransform] = useState<MediaTransformConfig>({
    ...DEFAULT_MEDIA_TRANSFORM,
  });
  const [overlays, setOverlays] = useState<MediaOverlayItem[]>([]);
  const [filter, setFilter] = useState<string>(initialFilter || 'none');
  const [selectedOverlayId, setSelectedOverlayId] = useState<string | null>(null);
  const [stickerCategory, setStickerCategory] = useState<StickerItem['category']>('Reactions');

  // Caption draft controls
  const [captionDraft, setCaptionDraft] = useState('');
  const [captionEffect, setCaptionEffect] = useState('classic');
  const [captionColor, setCaptionColor] = useState('#ffffff');
  const [captionBgColor, setCaptionBgColor] = useState('rgba(9,9,11,0.75)');
  const [editorVideoPaused, setEditorVideoPaused] = useState(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const editorVideoRef = useRef<HTMLVideoElement | null>(null);
  const dragStateRef = useRef<{
    mode: 'overlay' | 'pan';
    overlayId?: string;
    startX: number;
    startY: number;
    initialOffsetX: number;
    initialOffsetY: number;
  } | null>(null);

  useBackInterceptor(isOpen, onClose);

  useEffect(() => {
    if (!isOpen) return;
    const normalized = normalizeMediaEditConfig(initialEdit);
    setTransform(normalized?.transform ? { ...normalized.transform } : { ...DEFAULT_MEDIA_TRANSFORM });
    setOverlays(normalized?.overlays ? normalized.overlays.map((o) => ({ ...o })) : []);
    setFilter(initialFilter || 'none');
    setSelectedOverlayId(null);
    setCaptionDraft('');
    setCaptionEffect('classic');
    setCaptionColor('#ffffff');
    setCaptionBgColor('rgba(9,9,11,0.75)');
  }, [isOpen, mediaUrl]);

  const selectedOverlay = overlays.find((o) => o.id === selectedOverlayId) || null;

  // Keep caption draft synced when tapping an existing caption overlay
  useEffect(() => {
    if (selectedOverlay && selectedOverlay.kind === 'caption') {
      setCaptionDraft(selectedOverlay.text || '');
      setCaptionEffect(selectedOverlay.effect || 'classic');
      setCaptionColor(selectedOverlay.color || '#ffffff');
      setCaptionBgColor(selectedOverlay.bgColor ?? 'rgba(9,9,11,0.75)');
    }
  }, [selectedOverlayId]);

  // Global pointer listeners for smooth dragging of stickers, captions, and crop pan
  useEffect(() => {
    if (!isOpen) return;

    const handlePointerMove = (e: PointerEvent) => {
      const drag = dragStateRef.current;
      const stage = stageRef.current;
      if (!drag || !stage) return;

      const rect = stage.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      if (drag.mode === 'overlay' && drag.overlayId) {
        const nextX = clampOverlayPct(((e.clientX - rect.left) / rect.width) * 100);
        const nextY = clampOverlayPct(((e.clientY - rect.top) / rect.height) * 100);
        setOverlays((prev) =>
          prev.map((ov) =>
            ov.id === drag.overlayId ? { ...ov, xPct: nextX, yPct: nextY } : ov
          )
        );
      } else if (drag.mode === 'pan') {
        const dxPct = ((e.clientX - drag.startX) / rect.width) * 100;
        const dyPct = ((e.clientY - drag.startY) / rect.height) * 100;
        setTransform((prev) =>
          clampMediaTransform({
            ...prev,
            offsetX: drag.initialOffsetX + dxPct,
            offsetY: drag.initialOffsetY + dyPct,
          })
        );
      }
    };

    const handlePointerUp = () => {
      dragStateRef.current = null;
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const cropRatio = getCropAspectCssRatio(transform.cropAspect);
  const cssTransform = buildMediaCssTransform(transform);

  const startOverlayDrag = (e: React.PointerEvent, ovId: string) => {
    e.stopPropagation();
    e.preventDefault();
    setSelectedOverlayId(ovId);
    dragStateRef.current = {
      mode: 'overlay',
      overlayId: ovId,
      startX: e.clientX,
      startY: e.clientY,
      initialOffsetX: transform.offsetX,
      initialOffsetY: transform.offsetY,
    };
  };

  const startStagePan = (e: React.PointerEvent) => {
    setSelectedOverlayId(null);
    dragStateRef.current = {
      mode: 'pan',
      startX: e.clientX,
      startY: e.clientY,
      initialOffsetX: transform.offsetX,
      initialOffsetY: transform.offsetY,
    };
  };

  const addStickerPackItem = (sticker: StickerItem) => {
    const stagger = (overlays.length % 5) * 4;
    const item = createStickerOverlay({
      stickerId: sticker.id,
      stickerUrl: sticker.svgDataUri,
      label: sticker.label,
      xPct: 44 + stagger,
      yPct: 42 + stagger,
    });
    setOverlays((prev) => [...prev, item]);
    setSelectedOverlayId(item.id);
  };

  const addEmojiSticker = (emoji: string) => {
    const stagger = (overlays.length % 5) * 4;
    const item = createStickerOverlay({
      emoji,
      label: emoji,
      xPct: 46 + stagger,
      yPct: 44 + stagger,
    });
    setOverlays((prev) => [...prev, item]);
    setSelectedOverlayId(item.id);
  };

  const handleAddOrUpdateCaption = () => {
    const text = captionDraft.trim();
    if (!text) return;

    if (selectedOverlay && selectedOverlay.kind === 'caption') {
      setOverlays((prev) =>
        prev.map((ov) =>
          ov.id === selectedOverlay.id
            ? {
                ...ov,
                text,
                color: captionColor,
                bgColor: captionBgColor,
                effect: captionEffect,
              }
            : ov
        )
      );
      return;
    }

    const item = createCaptionOverlay({
      text,
      color: captionColor,
      bgColor: captionBgColor,
      effect: captionEffect,
      xPct: 50,
      yPct: 72 - ((overlays.length % 3) * 8),
    });
    setOverlays((prev) => [...prev, item]);
    setSelectedOverlayId(item.id);
    setCaptionDraft('');
  };

  const addHideRegion = (hideStyle: MediaHideStyle = 'blur') => {
    const stagger = (overlays.filter((o) => o.kind === 'hide').length % 4) * 5;
    const item = createHideOverlay({
      hideStyle,
      xPct: 48 + stagger,
      yPct: 46 + stagger,
      widthPct: 34,
      heightPct: 22,
    });
    setOverlays((prev) => [...prev, item]);
    setSelectedOverlayId(item.id);
  };

  const addNewCaptionExplicit = () => {
    const text = captionDraft.trim();
    if (!text) return;
    const item = createCaptionOverlay({
      text,
      color: captionColor,
      bgColor: captionBgColor,
      effect: captionEffect,
      xPct: 50,
      yPct: 35 + ((overlays.length % 4) * 10),
    });
    setOverlays((prev) => [...prev, item]);
    setSelectedOverlayId(item.id);
    setCaptionDraft('');
  };

  const updateSelectedOverlay = (patch: Partial<MediaOverlayItem>) => {
    if (!selectedOverlayId) return;
    setOverlays((prev) =>
      prev.map((ov) => (ov.id === selectedOverlayId ? { ...ov, ...patch } : ov))
    );
  };

  const removeOverlay = (id: string) => {
    setOverlays((prev) => prev.filter((o) => o.id !== id));
    if (selectedOverlayId === id) setSelectedOverlayId(null);
  };

  const handleResetAll = () => {
    setTransform({ ...DEFAULT_MEDIA_TRANSFORM });
    setOverlays([]);
    setFilter('none');
    setSelectedOverlayId(null);
    setCaptionDraft('');
  };

  const handleApply = () => {
    const cleanEdit = normalizeMediaEditConfig({ transform, overlays });
    onSave({ mediaEdit: cleanEdit, filter: filter || 'none' });
  };

  return (
    <div
      data-testid="media-editor-studio"
      className="fixed inset-0 z-[70] bg-zinc-950/95 flex items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="w-full h-full sm:h-auto sm:max-h-[94dvh] sm:max-w-xl bg-[#0e1017] text-white sm:rounded-3xl border border-zinc-800 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between gap-2 shrink-0 bg-zinc-950/80">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-gradient-to-tr from-purple-600 to-pink-600 flex items-center justify-center text-xs shrink-0">
              <i className="fa-solid fa-sliders"></i>
            </span>
              <div className="min-w-0">
              <h3 className="text-sm font-bold truncate">{title}</h3>
              <p className="text-[10px] text-zinc-400 truncate">
                Effects · Crop · Tilt · Hide Portion · Stickers &amp; Captions
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleResetAll}
              className="px-2.5 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-[11px] font-semibold text-zinc-300 cursor-pointer"
            >
              Reset
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close media studio"
              className="w-8 h-8 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 flex items-center justify-center cursor-pointer"
            >
              <i className="fa-solid fa-xmark"></i>
            </button>
          </div>
        </div>

        {/* Interactive Visual Canvas Stage */}
        <div className="relative bg-black flex items-center justify-center p-3 shrink-0 min-h-[240px] max-h-[42dvh] sm:max-h-[46dvh] overflow-hidden border-b border-zinc-800/80">
          <div
            ref={stageRef}
            data-testid="media-editor-stage"
            onPointerDown={startStagePan}
            style={
              cropRatio
                ? {
                    aspectRatio: cropRatio,
                    height: cropRatio === '9 / 16' || cropRatio === '4 / 5' ? '36dvh' : 'auto',
                    width: cropRatio === '9 / 16' || cropRatio === '4 / 5' ? 'auto' : '100%',
                    minHeight: '200px',
                    maxHeight: '38dvh',
                    maxWidth: '100%',
                  }
                : {
                    maxHeight: '38dvh',
                    width: '100%',
                  }
            }
            className={`relative overflow-hidden flex items-center justify-center bg-zinc-950 rounded-2xl border border-white/15 touch-none select-none cursor-grab active:cursor-grabbing ${
              cropRatio ? 'mx-auto' : 'h-[36dvh]'
            }`}
          >
            {/* Rule-of-thirds / horizon tilt alignment grid */}
            <div className="absolute inset-0 pointer-events-none z-10 opacity-20 grid grid-cols-3 grid-rows-3">
              {Array.from({ length: 9 }).map((_, idx) => (
                <div key={idx} className="border border-white/25" />
              ))}
            </div>

            {/* Transformed Photo or Video */}
            <div
              className="w-full h-full flex items-center justify-center pointer-events-none"
              style={{
                transform: cssTransform === 'none' ? undefined : cssTransform,
                transformOrigin: 'center center',
                filter: filter && filter !== 'none' ? filter : undefined,
              }}
            >
              {isVideo ? (
                <SmartVideo
                  videoRefExternal={editorVideoRef}
                  src={mediaUrl}
                  autoPlay
                  loop
                  muted
                  playsInline
                  preload="auto"
                  fallbackLabel="Video Editor Preview"
                  className={`w-full h-full ${cropRatio ? 'object-cover' : 'object-contain'}`}
                />
              ) : (
                <img
                  src={mediaUrl}
                  alt="Edit preview"
                  draggable={false}
                  className={`w-full h-full ${cropRatio ? 'object-cover' : 'object-contain'}`}
                />
              )}
            </div>

            {isVideo && (
              <button
                type="button"
                data-testid="media-editor-video-toggle"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  const vid = editorVideoRef.current;
                  if (!vid) return;
                  if (vid.paused) {
                    vid.play().catch(() => {});
                    setEditorVideoPaused(false);
                  } else {
                    vid.pause();
                    setEditorVideoPaused(true);
                  }
                }}
                className="absolute top-2.5 right-2.5 z-30 px-2.5 py-1 rounded-full bg-black/75 hover:bg-black text-white text-[10px] font-bold flex items-center gap-1 border border-white/20 cursor-pointer"
                title={editorVideoPaused ? 'Play video preview' : 'Pause video preview'}
              >
                <i className={`fa-solid ${editorVideoPaused ? 'fa-play' : 'fa-pause'}`}></i>
                <span>{editorVideoPaused ? 'Play' : 'Pause'}</span>
              </button>
            )}

            {/* Draggable Overlays Layer */}
            {overlays.map((ov) => {
              const isSelected = ov.id === selectedOverlayId;
              if (ov.kind === 'hide') {
                return (
                  <div
                    key={ov.id}
                    data-testid={`editor-overlay-${ov.id}`}
                    data-overlay-kind="hide"
                    onPointerDown={(e) => startOverlayDrag(e, ov.id)}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedOverlayId(ov.id);
                      setActiveTab('hide');
                    }}
                    style={{
                      left: `${ov.xPct}%`,
                      top: `${ov.yPct}%`,
                      width: `${ov.widthPct ?? 32}%`,
                      height: `${ov.heightPct ?? 20}%`,
                      transform: `translate(-50%, -50%) rotate(${ov.rotationDeg}deg)`,
                      ...(getHidePortionInlineStyle(ov.hideStyle) as React.CSSProperties),
                    }}
                    className={`absolute z-20 cursor-move touch-none select-none rounded-lg transition-shadow ${
                      isSelected
                        ? 'ring-2 ring-cyan-400 shadow-lg'
                        : 'ring-1 ring-white/40 border border-dashed border-white/50'
                    }`}
                  >
                    <span className="absolute bottom-1 left-1.5 text-[9px] font-bold uppercase tracking-wider text-white/90 bg-black/55 px-1.5 py-0.5 rounded pointer-events-none">
                      <i className="fa-solid fa-eye-slash mr-1"></i>
                      {ov.hideStyle || 'blur'}
                    </span>
                    {isSelected && (
                      <button
                        type="button"
                        aria-label="Remove hidden portion"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          removeOverlay(ov.id);
                        }}
                        className="absolute -top-2.5 -right-2.5 w-6 h-6 rounded-full bg-rose-600 hover:bg-rose-700 text-white flex items-center justify-center text-[10px] shadow-md cursor-pointer"
                      >
                        <i className="fa-solid fa-xmark"></i>
                      </button>
                    )}
                  </div>
                );
              }
              return (
                <div
                  key={ov.id}
                  data-testid={`editor-overlay-${ov.id}`}
                  onPointerDown={(e) => startOverlayDrag(e, ov.id)}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedOverlayId(ov.id);
                    if (ov.kind === 'caption') setActiveTab('caption');
                    if (ov.kind === 'sticker') setActiveTab('stickers');
                  }}
                  style={{
                    left: `${ov.xPct}%`,
                    top: `${ov.yPct}%`,
                    transform: `translate(-50%, -50%) scale(${ov.scale}) rotate(${ov.rotationDeg}deg)`,
                  }}
                  className={`absolute z-20 cursor-move touch-none select-none group ${
                    isSelected ? 'ring-2 ring-cyan-400 rounded-xl p-0.5 bg-cyan-500/10' : ''
                  }`}
                >
                  {ov.kind === 'sticker' ? (
                    ov.stickerUrl ? (
                      <img
                        src={ov.stickerUrl}
                        alt={ov.label || 'Sticker'}
                        draggable={false}
                        className="w-20 h-20 object-contain drop-shadow-lg pointer-events-none"
                      />
                    ) : (
                      <span className="text-4xl leading-none drop-shadow-lg pointer-events-none block">
                        {ov.emoji}
                      </span>
                    )
                  ) : (
                    <div
                      style={{
                        color: ov.color || '#ffffff',
                        backgroundColor:
                          ov.bgColor !== undefined ? ov.bgColor : 'rgba(9,9,11,0.75)',
                      }}
                      className={`px-3 py-1.5 rounded-xl text-xs sm:text-sm font-bold shadow-lg whitespace-pre-wrap text-center max-w-[220px] ${getCaptionEffectClass(
                        ov.effect
                      )}`}
                    >
                      {ov.text}
                    </div>
                  )}

                  {isSelected && (
                    <button
                      type="button"
                      aria-label="Remove item"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        removeOverlay(ov.id);
                      }}
                      className="absolute -top-2.5 -right-2.5 w-6 h-6 rounded-full bg-rose-600 hover:bg-rose-700 text-white flex items-center justify-center text-[10px] shadow-md cursor-pointer"
                    >
                      <i className="fa-solid fa-xmark"></i>
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          <span className="absolute bottom-2 left-3 text-[10px] text-zinc-400 bg-black/70 px-2 py-0.5 rounded-full border border-white/10 pointer-events-none">
            {overlays.length > 0
              ? 'Drag masks, stickers or captions anywhere · Drag media to pan'
              : 'Drag to pan · Effects, Crop, Tilt, Hide Portion, Stickers & Captions'}
          </span>
        </div>

        {/* Selected Overlay Quick Transform Bar */}
        {selectedOverlay && (
          <div className="px-4 py-2 bg-cyan-950/40 border-b border-cyan-500/30 flex items-center gap-3 text-[11px] shrink-0 flex-wrap">
            <span className="font-bold text-cyan-300 uppercase tracking-wider text-[10px]">
              {selectedOverlay.kind === 'hide'
                ? 'Hide Portion'
                : selectedOverlay.kind === 'sticker'
                ? 'Sticker'
                : 'Caption'}{' '}
              Controls
            </span>
            {selectedOverlay.kind === 'hide' ? (
              <>
                <label className="flex items-center gap-1.5 flex-1 min-w-[95px]">
                  <span className="text-zinc-300">W</span>
                  <input
                    type="range"
                    min={8}
                    max={92}
                    step={1}
                    value={selectedOverlay.widthPct ?? 32}
                    onChange={(e) =>
                      updateSelectedOverlay({ widthPct: clampNumber(Number(e.target.value), 8, 92) })
                    }
                    className="w-full accent-cyan-400"
                  />
                </label>
                <label className="flex items-center gap-1.5 flex-1 min-w-[95px]">
                  <span className="text-zinc-300">H</span>
                  <input
                    type="range"
                    min={6}
                    max={92}
                    step={1}
                    value={selectedOverlay.heightPct ?? 20}
                    onChange={(e) =>
                      updateSelectedOverlay({ heightPct: clampNumber(Number(e.target.value), 6, 92) })
                    }
                    className="w-full accent-cyan-400"
                  />
                </label>
              </>
            ) : (
              <label className="flex items-center gap-1.5 flex-1 min-w-[110px]">
                <span className="text-zinc-300">Size</span>
                <input
                  type="range"
                  min={0.4}
                  max={2.6}
                  step={0.05}
                  value={selectedOverlay.scale}
                  onChange={(e) =>
                    updateSelectedOverlay({ scale: clampNumber(Number(e.target.value), 0.4, 2.8) })
                  }
                  className="w-full accent-cyan-400"
                />
              </label>
            )}
            <label className="flex items-center gap-1.5 flex-1 min-w-[100px]">
              <span className="text-zinc-300">Tilt</span>
              <input
                type="range"
                min={-180}
                max={180}
                step={1}
                value={selectedOverlay.rotationDeg}
                onChange={(e) =>
                  updateSelectedOverlay({
                    rotationDeg: clampNumber(Number(e.target.value), -180, 180),
                  })
                }
                className="w-full accent-cyan-400"
              />
            </label>
            <button
              type="button"
              onClick={() => removeOverlay(selectedOverlay.id)}
              className="px-2 py-1 rounded-lg bg-rose-600/20 hover:bg-rose-600 text-rose-300 hover:text-white font-bold text-[10px] cursor-pointer"
            >
              Delete
            </button>
          </div>
        )}

        {/* Tool Tabs */}
        <div className="grid grid-cols-6 gap-1 p-2 bg-zinc-950 border-b border-zinc-800 shrink-0">
          {[
            { id: 'filter' as const, label: 'Effects', icon: 'fa-solid fa-wand-magic-sparkles' },
            { id: 'crop' as const, label: 'Crop', icon: 'fa-solid fa-crop-simple' },
            { id: 'tilt' as const, label: 'Tilt', icon: 'fa-solid fa-rotate' },
            { id: 'hide' as const, label: 'Hide', icon: 'fa-solid fa-eye-slash' },
            { id: 'stickers' as const, label: 'Stickers', icon: 'fa-regular fa-face-smile' },
            { id: 'caption' as const, label: 'Caption', icon: 'fa-solid fa-font' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              data-testid={`editor-tab-${tab.id}`}
              onClick={() => setActiveTab(tab.id)}
              className={`py-2 px-1 rounded-xl text-[10px] sm:text-[11px] font-bold flex flex-col sm:flex-row items-center justify-center gap-1 whitespace-nowrap transition-colors cursor-pointer ${
                activeTab === tab.id
                  ? 'bg-purple-600 text-white shadow-sm'
                  : 'text-zinc-400 hover:bg-zinc-900 hover:text-white'
              }`}
            >
              <i className={tab.icon}></i>
              <span>{tab.label}</span>
            </button>
          ))}
        </div>

        {/* Tab Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3.5 min-h-[170px] max-h-[28dvh] bg-[#10121a]">
          {activeTab === 'crop' && (
            <div className="space-y-3" data-testid="editor-panel-crop">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-400 mb-2">
                  Aspect Ratio Frame
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {MEDIA_CROP_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      data-testid={`crop-aspect-${preset.id}`}
                      onClick={() =>
                        setTransform((prev) =>
                          clampMediaTransform({ ...prev, cropAspect: preset.id as MediaCropAspect })
                        )
                      }
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                        transform.cropAspect === preset.id
                          ? 'bg-purple-600 border-purple-500 text-white'
                          : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="space-y-1 text-xs">
                  <div className="flex justify-between text-zinc-300">
                    <span>Zoom</span>
                    <span className="font-mono">{transform.zoom.toFixed(2)}x</span>
                  </div>
                  <input
                    type="range"
                    data-testid="editor-zoom-slider"
                    min={1}
                    max={3}
                    step={0.05}
                    value={transform.zoom}
                    onChange={(e) =>
                      setTransform((prev) =>
                        clampMediaTransform({ ...prev, zoom: Number(e.target.value) })
                      )
                    }
                    className="w-full accent-purple-500"
                  />
                </label>

                <label className="space-y-1 text-xs">
                  <div className="flex justify-between text-zinc-300">
                    <span>Move X</span>
                    <span className="font-mono">{Math.round(transform.offsetX)}%</span>
                  </div>
                  <input
                    type="range"
                    min={-50}
                    max={50}
                    step={1}
                    value={transform.offsetX}
                    onChange={(e) =>
                      setTransform((prev) =>
                        clampMediaTransform({ ...prev, offsetX: Number(e.target.value) })
                      )
                    }
                    className="w-full accent-purple-500"
                  />
                </label>

                <label className="space-y-1 text-xs">
                  <div className="flex justify-between text-zinc-300">
                    <span>Move Y</span>
                    <span className="font-mono">{Math.round(transform.offsetY)}%</span>
                  </div>
                  <input
                    type="range"
                    min={-50}
                    max={50}
                    step={1}
                    value={transform.offsetY}
                    onChange={(e) =>
                      setTransform((prev) =>
                        clampMediaTransform({ ...prev, offsetY: Number(e.target.value) })
                      )
                    }
                    className="w-full accent-purple-500"
                  />
                </label>
              </div>
            </div>
          )}

          {activeTab === 'tilt' && (
            <div className="space-y-3" data-testid="editor-panel-tilt">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-xs font-bold text-zinc-300">
                    Tilt Angle ({transform.tiltDeg}°)
                  </span>
                  <button
                    type="button"
                    data-testid="editor-rotate-90"
                    onClick={() =>
                      setTransform((prev) =>
                        clampMediaTransform({ ...prev, rotateDeg: (prev.rotateDeg + 90) % 360 })
                      )
                    }
                    className="px-3 py-1 rounded-xl bg-zinc-800 hover:bg-purple-600 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <i className="fa-solid fa-rotate-right"></i>
                    <span>Rotate 90° ({transform.rotateDeg}°)</span>
                  </button>
                </div>

                <input
                  type="range"
                  data-testid="editor-tilt-slider"
                  min={-45}
                  max={45}
                  step={0.5}
                  value={transform.tiltDeg}
                  onChange={(e) =>
                    setTransform((prev) =>
                      clampMediaTransform({ ...prev, tiltDeg: Number(e.target.value) })
                    )
                  }
                  className="w-full accent-pink-500"
                />
              </div>

              <div className="flex flex-wrap gap-1.5">
                {[-20, -10, -5, 0, 5, 10, 20].map((deg) => (
                  <button
                    key={deg}
                    type="button"
                    data-testid={`tilt-preset-${deg}`}
                    onClick={() =>
                      setTransform((prev) => clampMediaTransform({ ...prev, tiltDeg: deg }))
                    }
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                      transform.tiltDeg === deg
                        ? 'bg-pink-600 text-white'
                        : 'bg-zinc-900 border border-zinc-800 text-zinc-300 hover:border-zinc-600'
                    }`}
                  >
                    {deg > 0 ? `+${deg}°` : `${deg}°`}
                  </button>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'hide' && (
            <div className="space-y-3" data-testid="editor-panel-hide">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div>
                  <p className="text-xs font-bold text-white">Hide This Portion (Privacy Mask)</p>
                  <p className="text-[11px] text-zinc-400">
                    Blur, pixelate, or black out sensitive parts anywhere on your photo or video
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="media-editor-add-hide-btn"
                  onClick={() =>
                    addHideRegion(
                      selectedOverlay?.kind === 'hide' ? selectedOverlay.hideStyle || 'blur' : 'blur'
                    )
                  }
                  className="px-3.5 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <i className="fa-solid fa-plus"></i>
                  <span>Hide Portion</span>
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {HIDE_PORTION_STYLES.map((st) => {
                  const isActive =
                    selectedOverlay?.kind === 'hide' &&
                    (selectedOverlay.hideStyle || 'blur') === st.id;
                  return (
                    <button
                      key={st.id}
                      type="button"
                      data-testid={`hide-style-${st.id}`}
                      onClick={() => {
                        if (selectedOverlay?.kind === 'hide') {
                          updateSelectedOverlay({ hideStyle: st.id });
                        } else {
                          addHideRegion(st.id);
                        }
                      }}
                      className={`p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-purple-600/20 border-purple-500 text-white'
                          : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 text-xs font-bold">
                        <i className={`fa-solid ${st.icon} text-purple-400`}></i>
                        <span>{st.label}</span>
                      </div>
                      <p className="text-[10px] text-zinc-400 mt-0.5 truncate">{st.description}</p>
                    </button>
                  );
                })}
              </div>

              {selectedOverlay?.kind === 'hide' && (
                <div className="grid grid-cols-2 gap-3 pt-1">
                  <label className="space-y-1 text-xs">
                    <div className="flex justify-between text-zinc-300">
                      <span>Box Width</span>
                      <span className="font-mono">{Math.round(selectedOverlay.widthPct ?? 32)}%</span>
                    </div>
                    <input
                      type="range"
                      data-testid="hide-width-slider"
                      min={8}
                      max={92}
                      step={1}
                      value={selectedOverlay.widthPct ?? 32}
                      onChange={(e) =>
                        updateSelectedOverlay({
                          widthPct: clampNumber(Number(e.target.value), 8, 92),
                        })
                      }
                      className="w-full accent-purple-500"
                    />
                  </label>
                  <label className="space-y-1 text-xs">
                    <div className="flex justify-between text-zinc-300">
                      <span>Box Height</span>
                      <span className="font-mono">{Math.round(selectedOverlay.heightPct ?? 20)}%</span>
                    </div>
                    <input
                      type="range"
                      data-testid="hide-height-slider"
                      min={6}
                      max={92}
                      step={1}
                      value={selectedOverlay.heightPct ?? 20}
                      onChange={(e) =>
                        updateSelectedOverlay({
                          heightPct: clampNumber(Number(e.target.value), 6, 92),
                        })
                      }
                      className="w-full accent-purple-500"
                    />
                  </label>
                </div>
              )}
            </div>
          )}

          {activeTab === 'stickers' && (
            <div className="space-y-3" data-testid="editor-panel-stickers">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                {QUICK_EMOJIS.map((em) => (
                  <button
                    key={em}
                    type="button"
                    data-testid={`add-emoji-sticker-${em}`}
                    onClick={() => addEmojiSticker(em)}
                    className="w-9 h-9 rounded-xl bg-zinc-900 hover:bg-purple-600/25 border border-zinc-800 text-xl flex items-center justify-center shrink-0 cursor-pointer"
                    title={`Add ${em} sticker`}
                  >
                    {em}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                {STICKER_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setStickerCategory(cat)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap cursor-pointer ${
                      stickerCategory === cat
                        ? 'bg-purple-600 text-white'
                        : 'bg-zinc-900 text-zinc-400 hover:text-white'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-4 gap-2">
                {STICKER_PACKS.filter((s) => s.category === stickerCategory).map((stk) => (
                  <button
                    key={stk.id}
                    type="button"
                    data-testid={`add-pack-sticker-${stk.id}`}
                    onClick={() => addStickerPackItem(stk)}
                    className="p-2 rounded-xl bg-zinc-900 hover:bg-purple-600/20 border border-zinc-800 flex flex-col items-center gap-1 cursor-pointer"
                  >
                    <img
                      src={stk.svgDataUri}
                      alt={stk.label}
                      className="w-11 h-11 object-contain"
                    />
                    <span className="text-[10px] text-zinc-300 truncate w-full text-center">
                      {stk.label}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'caption' && (
            <div className="space-y-3" data-testid="editor-panel-caption">
              <div className="flex gap-2">
                <input
                  type="text"
                  data-testid="editor-caption-input"
                  value={captionDraft}
                  onChange={(e) => setCaptionDraft(e.target.value)}
                  placeholder="Type text sticker to place anywhere on photo/video..."
                  className="flex-1 px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs text-white placeholder-zinc-500 focus:outline-none focus:ring-2 focus:ring-purple-500"
                />
                <button
                  type="button"
                  data-testid="editor-add-caption-btn"
                  disabled={!captionDraft.trim()}
                  onClick={handleAddOrUpdateCaption}
                  className="px-3.5 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer shrink-0"
                >
                  {selectedOverlay?.kind === 'caption' ? 'Update' : 'Add Text'}
                </button>
                {selectedOverlay?.kind === 'caption' && captionDraft.trim() && (
                  <button
                    type="button"
                    onClick={addNewCaptionExplicit}
                    className="px-3 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-white text-xs font-bold cursor-pointer shrink-0"
                  >
                    + New
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <div className="flex items-center gap-1">
                  <span className="text-[10px] text-zinc-400 mr-1">Text:</span>
                  {TEXT_COLOR_SWATCHES.map((col) => (
                    <button
                      key={col}
                      type="button"
                      aria-label={`Text color ${col}`}
                      onClick={() => {
                        setCaptionColor(col);
                        if (selectedOverlay?.kind === 'caption') updateSelectedOverlay({ color: col });
                      }}
                      style={{ backgroundColor: col }}
                      className={`w-5 h-5 rounded-full border cursor-pointer ${
                        captionColor === col ? 'ring-2 ring-cyan-400 border-white' : 'border-zinc-600'
                      }`}
                    />
                  ))}
                </div>
                <div className="flex items-center gap-1">
                  <span className="text-[10px] text-zinc-400 mr-1">Box:</span>
                  {BG_COLOR_SWATCHES.map((bg) => (
                    <button
                      key={bg.id}
                      type="button"
                      aria-label={`Box background ${bg.label}`}
                      onClick={() => {
                        setCaptionBgColor(bg.value);
                        if (selectedOverlay?.kind === 'caption') {
                          updateSelectedOverlay({ bgColor: bg.value });
                        }
                      }}
                      className={`w-5 h-5 rounded-md border cursor-pointer ${bg.previewClass} ${
                        captionBgColor === bg.value ? 'ring-2 ring-cyan-400' : 'border-zinc-600'
                      }`}
                    />
                  ))}
                </div>
              </div>

              <div className="flex gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                {CAPTION_EFFECTS.map((ce) => (
                  <button
                    key={ce.id}
                    type="button"
                    onClick={() => {
                      setCaptionEffect(ce.id);
                      if (selectedOverlay?.kind === 'caption') updateSelectedOverlay({ effect: ce.id });
                    }}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold shrink-0 cursor-pointer border ${
                      captionEffect === ce.id
                        ? 'bg-purple-600 text-white border-purple-500'
                        : 'bg-zinc-900 text-zinc-400 border-zinc-800'
                    }`}
                  >
                    {ce.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'filter' && (
            <div className="flex flex-wrap gap-2" data-testid="editor-panel-filter">
              {MEDIA_EFFECTS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFilter(f.filter)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer flex items-center gap-1.5 border ${
                    filter === f.filter
                      ? 'bg-purple-600 text-white border-purple-500'
                      : 'bg-zinc-900 text-zinc-300 border-zinc-800 hover:border-zinc-600'
                  }`}
                >
                  <span className={`w-2.5 h-2.5 rounded-full ${f.badgeColor}`}></span>
                  <span>{f.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Footer Save / Cancel */}
        <div className="px-4 py-3 border-t border-zinc-800 bg-zinc-950 flex items-center justify-between gap-2 shrink-0">
          <div className="text-[11px] text-zinc-400 truncate">
            {overlays.length} overlay{overlays.length === 1 ? '' : 's'}
            {transform.cropAspect !== 'original' ? ` · ${transform.cropAspect}` : ''}
            {transform.tiltDeg !== 0 ? ` · Tilt ${transform.tiltDeg}°` : ''}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-zinc-200 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="media-editor-apply-btn"
              onClick={handleApply}
              className="px-5 py-2 rounded-xl bg-gradient-to-r from-purple-600 to-pink-600 hover:opacity-95 text-xs font-bold text-white shadow-lg cursor-pointer"
            >
              Apply Edits
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
