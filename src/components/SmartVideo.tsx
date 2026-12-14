import React, { useEffect, useRef, useState } from 'react';

import type { MediaVideoTrimConfig } from '../types/index.ts';
import { sanitizeVideoTrimRange } from '../utils/socialLogic.ts';

export interface SmartVideoProps extends React.VideoHTMLAttributes<HTMLVideoElement> {
  src: string;
  filter?: string;
  videoTrim?: MediaVideoTrimConfig | null;
  videoRefExternal?: React.Ref<HTMLVideoElement>;
  fallbackLabel?: string;
  disableRetryButton?: boolean;
  priorityPlayer?: boolean;
  onFirstFrameReady?: () => void;
}

const PAUSE_NON_PRIORITY_EVENT = 'nova:pause-non-priority-videos';

/**
 * Reliable video element for recorded WebM / gallery MP4 / MOV clips:
 * - Guards against accidental 2-second trim lockouts via sanitizeVideoTrimRange.
 * - Releases non-priority thumbnail decoders when a fullscreen Story/Reel opens on mobile.
 * - Includes a lightweight stall/freeze watchdog that nudges frozen GOP transitions smoothly.
 */
export const SmartVideo: React.FC<SmartVideoProps> = React.memo(({
  src,
  filter,
  videoTrim,
  videoRefExternal,
  fallbackLabel = 'Video preview',
  disableRetryButton = false,
  priorityPlayer = false,
  onFirstFrameReady,
  className = '',
  style,
  autoPlay = false,
  playsInline = true,
  preload = 'auto',
  muted = false,
  onLoadedMetadata,
  onLoadedData,
  onDurationChange,
  onCanPlay,
  onTimeUpdate,
  onPlaying,
  onWaiting,
  onStalled,
  onError,
  ...rest
}) => {
  const internalRef = useRef<HTMLVideoElement | null>(null);
  const [hasFrame, setHasFrame] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  const nudgedSrcRef = useRef<string>('');
  const lastTrimSeekAtRef = useRef<number>(0);
  const autoRetriedSrcRef = useRef<string>('');
  const lastTimeRef = useRef<number>(0);
  const lastMovedAtRef = useRef<number>(Date.now());
  const recoverCountRef = useRef<number>(0);

  const assignRef = (el: HTMLVideoElement | null) => {
    internalRef.current = el;
    if (typeof videoRefExternal === 'function') {
      videoRefExternal(el);
    } else if (videoRefExternal && typeof videoRefExternal === 'object') {
      (videoRefExternal as React.MutableRefObject<HTMLVideoElement | null>).current = el;
    }
  };

  useEffect(() => {
    setHasFrame(false);
    setHasError(false);
    nudgedSrcRef.current = '';
    lastTrimSeekAtRef.current = 0;
    lastTimeRef.current = 0;
    lastMovedAtRef.current = Date.now();
    recoverCountRef.current = 0;
  }, [src, retryTick]);

  // Priority fullscreen players (Stories / Reels) pause background Feed card videos
  // so Android / mobile hardware MediaCodec slots stay free for smooth playback.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (priorityPlayer) {
      window.dispatchEvent(new CustomEvent(PAUSE_NON_PRIORITY_EVENT));
      return;
    }
    const handlePauseOthers = () => {
      const el = internalRef.current;
      if (el && !el.paused) {
        try {
          el.pause();
        } catch {}
      }
    };
    window.addEventListener(PAUSE_NON_PRIORITY_EVENT, handlePauseOthers);
    return () => window.removeEventListener(PAUSE_NON_PRIORITY_EVENT, handlePauseOthers);
  }, [priorityPlayer]);

  // Freeze / stall watchdog: gently unsticks stalled GOP transitions without resetting video
  useEffect(() => {
    if (hasError) return;
    const timer = setInterval(() => {
      const el = internalRef.current;
      if (!el || el.paused || el.ended || el.networkState === 3) return;
      const now = Date.now();
      const cur = Number(el.currentTime || 0);
      if (Math.abs(cur - lastTimeRef.current) > 0.03) {
        lastTimeRef.current = cur;
        lastMovedAtRef.current = now;
        recoverCountRef.current = 0;
        return;
      }
      if (now - lastMovedAtRef.current >= 1650 && recoverCountRef.current < 5) {
        recoverCountRef.current += 1;
        lastMovedAtRef.current = now;
        try {
          const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
          if (dur > cur + 0.2 && el.readyState < 3) {
            el.currentTime = Math.min(dur - 0.1, cur + 0.04);
          }
          el.play().catch(() => {});
        } catch {}
      }
    }, 900);
    return () => clearInterval(timer);
  }, [hasError, src, retryTick]);

  const wakeFirstFrame = (el: HTMLVideoElement) => {
    try {
      if (el.readyState >= 2) {
        setHasFrame(true);
        onFirstFrameReady?.();
      }
      if (!el.paused && el.currentTime > 0.15) {
        return;
      }
      const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : undefined;
      const safeTrim = sanitizeVideoTrimRange(videoTrim, dur);
      if (
        safeTrim &&
        safeTrim.startSec > 0 &&
        el.currentTime < safeTrim.startSec - 0.15
      ) {
        const now = Date.now();
        if (now - lastTrimSeekAtRef.current > 400) {
          lastTrimSeekAtRef.current = now;
          el.currentTime = safeTrim.startSec;
        }
      }
      if (autoPlay && el.paused) {
        el.play().catch(() => {
          el.muted = true;
          el.play().catch(() => {});
        });
        return;
      }
      if (el.paused && nudgedSrcRef.current !== src && el.currentTime === 0) {
        nudgedSrcRef.current = src;
        const knownDur = dur || 1;
        const startOffset = safeTrim?.startSec ?? 0;
        const nudgeTime = startOffset > 0 ? startOffset : Math.min(0.05, Math.max(0.01, knownDur * 0.05));
        if (knownDur > 0.02) {
          el.currentTime = nudgeTime;
        }
      }
    } catch {}
  };

  if (hasError) {
    return (
      <div
        data-testid="smart-video-fallback"
        className={`w-full h-full flex flex-col items-center justify-center gap-2 bg-zinc-900 text-zinc-200 p-3 text-center ${
          disableRetryButton ? 'min-h-0' : 'min-h-[160px] p-4'
        } ${className}`}
      >
        <i className={`fa-solid fa-film text-zinc-400 ${disableRetryButton ? 'text-lg' : 'text-2xl'}`}></i>
        {!disableRetryButton && (
          <>
            <p className="text-xs font-semibold">{fallbackLabel}</p>
            <p className="text-[11px] text-zinc-400 max-w-xs">
              Video codec took too long or is unsupported in preview. Tap retry to reload stream.
            </p>
            <button
              type="button"
              onClick={() => {
                setHasError(false);
                setRetryTick((t) => t + 1);
              }}
              className="px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold cursor-pointer"
            >
              Reload Video
            </button>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="relative w-full h-full flex items-center justify-center bg-zinc-950 overflow-hidden">
      {!hasFrame && (
        <div
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center gap-1.5 bg-zinc-950/85 text-zinc-300 z-[1]"
        >
          <i className="fa-solid fa-circle-notch fa-spin text-base text-purple-400"></i>
          <span className="text-[10px] font-medium text-zinc-400">Loading video frame...</span>
        </div>
      )}
      <video
        key={`${src}-${retryTick}`}
        ref={assignRef}
        src={src}
        autoPlay={autoPlay}
        playsInline={playsInline}
        preload={preload}
        muted={muted}
        disablePictureInPicture
        onLoadedMetadata={(e) => {
          wakeFirstFrame(e.currentTarget);
          onLoadedMetadata?.(e);
        }}
        onLoadedData={(e) => {
          setHasFrame(true);
          onFirstFrameReady?.();
          onLoadedData?.(e);
        }}
        onDurationChange={(e) => {
          onDurationChange?.(e);
        }}
        onSeeked={() => {
          setHasFrame(true);
          lastMovedAtRef.current = Date.now();
          onFirstFrameReady?.();
        }}
        onPlaying={(e) => {
          setHasFrame(true);
          lastMovedAtRef.current = Date.now();
          recoverCountRef.current = 0;
          onFirstFrameReady?.();
          onPlaying?.(e);
        }}
        onWaiting={(e) => {
          onWaiting?.(e);
        }}
        onStalled={(e) => {
          onStalled?.(e);
        }}
        onCanPlay={(e) => {
          setHasFrame(true);
          onFirstFrameReady?.();
          onCanPlay?.(e);
        }}
        onTimeUpdate={(e) => {
          const el = e.currentTarget;
          lastTimeRef.current = Number(el.currentTime || 0);
          lastMovedAtRef.current = Date.now();
          const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : undefined;
          const safeTrim = sanitizeVideoTrimRange(videoTrim, dur);
          if (safeTrim && safeTrim.endSec > safeTrim.startSec) {
            const now = Date.now();
            if (now - lastTrimSeekAtRef.current >= 400) {
              if (el.currentTime < safeTrim.startSec - 0.2) {
                lastTrimSeekAtRef.current = now;
                el.currentTime = safeTrim.startSec;
              } else if (el.currentTime >= safeTrim.endSec) {
                lastTrimSeekAtRef.current = now;
                if (el.loop || autoPlay) {
                  el.currentTime = safeTrim.startSec;
                } else {
                  el.pause();
                  el.currentTime = safeTrim.startSec;
                }
              }
            }
          }
          onTimeUpdate?.(e);
        }}
        onError={(e) => {
          const mediaErr = e.currentTarget.error;
          if (mediaErr && mediaErr.code === 1) return;
          if (autoRetriedSrcRef.current !== src) {
            autoRetriedSrcRef.current = src;
            setTimeout(() => {
              setHasError(false);
              setRetryTick((t) => t + 1);
            }, 120);
            return;
          }
          setHasError(true);
          onError?.(e);
        }}
        style={{
          transform: 'translateZ(0)',
          willChange: 'transform',
          ...style,
          ...(filter && filter !== 'none' ? { filter } : {}),
        }}
        className={className}
        {...rest}
      />
    </div>
  );
});
