import React from 'react';
import type { MediaEditConfig } from '../types/index.ts';
import {
  buildMediaCssTransform,
  getCropAspectCssRatio,
  getHidePortionInlineStyle,
} from '../utils/mediaEditor.ts';
import { getCaptionEffectClass } from '../utils/mediaEffects.ts';
import { SmartVideo } from './SmartVideo.tsx';

interface EditedMediaStageProps {
  mediaEdit?: MediaEditConfig | null;
  filter?: string;
  src?: string;
  isVideo?: boolean;
  alt?: string;
  className?: string;
  stageClassName?: string;
  mediaClassName?: string;
  compact?: boolean;
  controls?: boolean;
  autoPlay?: boolean;
  loop?: boolean;
  muted?: boolean;
  playsInline?: boolean;
  preload?: 'none' | 'metadata' | 'auto';
  disableRetryButton?: boolean;
  onDoubleClick?: React.MouseEventHandler<HTMLElement>;
  onVideoDurationDetected?: (durationSec: number) => void;
  children?: React.ReactNode;
}

export const EditedMediaStage: React.FC<EditedMediaStageProps> = React.memo(({
  mediaEdit,
  filter,
  src,
  isVideo = false,
  alt = 'Media',
  className = '',
  stageClassName = '',
  mediaClassName = '',
  compact = false,
  controls = true,
  autoPlay = false,
  loop = false,
  muted = false,
  playsInline = true,
  preload = 'auto',
  disableRetryButton,
  onDoubleClick,
  onVideoDurationDetected,
  children,
}) => {
  const cropAspect = mediaEdit?.transform?.cropAspect;
  const cropRatio = getCropAspectCssRatio(cropAspect);
  const cssTransform = buildMediaCssTransform(mediaEdit?.transform);
  const hasActiveCrop = Boolean(cropRatio);
  const isPortraitCrop = cropRatio === '9 / 16' || cropRatio === '4 / 5';
  const overlays = mediaEdit?.overlays || [];
  const activeFilter = filter && filter !== 'none' ? filter : undefined;

  return (
    <div
      className={`relative flex items-center justify-center bg-black overflow-hidden ${className}`}
      data-testid="edited-media-stage"
    >
      <div
        className={`relative overflow-hidden flex items-center justify-center bg-black ${
          hasActiveCrop ? 'max-w-full max-h-full' : 'w-full h-full'
        } ${stageClassName}`}
        style={
          cropRatio
            ? {
                aspectRatio: cropRatio,
                width: isPortraitCrop ? 'auto' : '100%',
                height: isPortraitCrop ? '100%' : 'auto',
                minHeight: isPortraitCrop ? (compact ? '130px' : '220px') : compact ? '110px' : '160px',
                maxWidth: '100%',
                maxHeight: '100%',
              }
            : undefined
        }
      >
        <div
          className="w-full h-full flex items-center justify-center transition-transform duration-150 ease-out"
          style={{
            transform: cssTransform === 'none' ? undefined : cssTransform,
            transformOrigin: 'center center',
            filter: !children ? activeFilter : undefined,
          }}
        >
          {children ? (
            children
          ) : isVideo && src ? (
            <SmartVideo
              src={src}
              videoTrim={mediaEdit?.videoTrim}
              controls={controls}
              autoPlay={autoPlay}
              loop={loop}
              muted={muted}
              playsInline={playsInline}
              preload={preload}
              disableRetryButton={disableRetryButton ?? compact}
              fallbackLabel="Video Preview"
              onLoadedMetadata={(e) => {
                const dur = e.currentTarget.duration;
                if (onVideoDurationDetected && Number.isFinite(dur) && dur > 0) {
                  onVideoDurationDetected(Math.round(dur * 10) / 10);
                }
              }}
              onDurationChange={(e) => {
                const dur = e.currentTarget.duration;
                if (onVideoDurationDetected && Number.isFinite(dur) && dur > 0) {
                  onVideoDurationDetected(Math.round(dur * 10) / 10);
                }
              }}
              className={
                mediaClassName ||
                `w-full h-full ${hasActiveCrop ? 'object-cover' : 'object-contain'} bg-black`
              }
            />
          ) : src ? (
            <img
              src={src}
              alt={alt}
              onDoubleClick={onDoubleClick}
              className={
                mediaClassName ||
                `w-full h-full ${hasActiveCrop ? 'object-cover' : 'object-contain'} bg-black`
              }
            />
          ) : null}
        </div>

        {/* Positioned Privacy Hide Portions, Stickers & Floating Captions */}
        {overlays.length > 0 && (
          <div
            className="absolute inset-0 pointer-events-none z-10 overflow-hidden select-none"
            data-testid="edited-media-overlays"
          >
            {overlays.map((ov) =>
              ov.kind === 'hide' ? (
                <div
                  key={ov.id}
                  data-testid={`media-overlay-${ov.id}`}
                  data-overlay-kind="hide"
                  style={{
                    left: `${ov.xPct}%`,
                    top: `${ov.yPct}%`,
                    width: `${ov.widthPct ?? 32}%`,
                    height: `${ov.heightPct ?? 20}%`,
                    transform: `translate(-50%, -50%) rotate(${ov.rotationDeg}deg)`,
                    ...(getHidePortionInlineStyle(ov.hideStyle) as React.CSSProperties),
                  }}
                  className="absolute rounded-lg"
                />
              ) : (
                <div
                  key={ov.id}
                  data-testid={`media-overlay-${ov.id}`}
                  data-overlay-kind={ov.kind}
                  style={{
                    left: `${ov.xPct}%`,
                    top: `${ov.yPct}%`,
                    transform: `translate(-50%, -50%) scale(${ov.scale}) rotate(${ov.rotationDeg}deg)`,
                  }}
                  className="absolute flex items-center justify-center max-w-[85%]"
                >
                  {ov.kind === 'sticker' ? (
                    ov.stickerUrl ? (
                      <img
                        src={ov.stickerUrl}
                        alt={ov.label || 'Sticker'}
                        draggable={false}
                        className={
                          compact
                            ? 'w-9 h-9 object-contain drop-shadow'
                            : 'w-20 h-20 sm:w-24 sm:h-24 object-contain drop-shadow-lg'
                        }
                      />
                    ) : (
                      <span
                        className={
                          compact
                            ? 'text-xl leading-none drop-shadow'
                            : 'text-4xl sm:text-5xl leading-none drop-shadow-lg'
                        }
                      >
                        {ov.emoji}
                      </span>
                    )
                  ) : (
                    <div
                      style={{
                        color: ov.color || '#ffffff',
                        backgroundColor:
                          ov.bgColor !== undefined ? ov.bgColor : 'rgba(9,9,11,0.78)',
                      }}
                      className={`${
                        compact ? 'text-[9px] px-1.5 py-0.5' : 'text-xs sm:text-sm px-3 py-1.5'
                      } rounded-xl font-bold shadow-lg text-center break-words leading-snug ${getCaptionEffectClass(
                        ov.effect
                      )}`}
                    >
                      {ov.text}
                    </div>
                  )}
                </div>
              )
            )}
          </div>
        )}
      </div>
    </div>
  );
});
