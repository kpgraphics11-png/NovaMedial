import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FloatingWatchSession } from '../types/index.ts';
import { api } from '../services/api.ts';
import {
  clampWatchPipRect,
  computeNextWatchPipSizePreset,
  getWatchPipPresetWidth,
  type WatchPipSizePreset
} from '../utils/socialLogic.ts';

interface FloatingWatchMiniPlayerProps {
  session: FloatingWatchSession;
  onClose: () => void;
  onReturnToWatch: (updatedSession: FloatingWatchSession) => void;
  onShowToast?: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const FloatingWatchMiniPlayer: React.FC<FloatingWatchMiniPlayerProps> = ({
  session,
  onClose,
  onReturnToWatch,
  onShowToast
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const ytIframeRef = useRef<HTMLIFrameElement | null>(null);
  const [minimized, setMinimized] = useState(false);
  const [sizePreset, setSizePreset] = useState<WatchPipSizePreset>('medium');
  const [isPlaying, setIsPlaying] = useState(session.isPlaying !== false);
  const [isMuted, setIsMuted] = useState(false);
  const [autoMutedByBrowser, setAutoMutedByBrowser] = useState(false);
  const [buffering, setBuffering] = useState(true);
  const [streamError, setStreamError] = useState(false);
  const [useShieldedFallback, setUseShieldedFallback] = useState<boolean>(
    !session.useOfflinePlayback && session.useNativeStream === false
  );
  const [retryTick, setRetryTick] = useState(0);
  const autoRetriedRef = useRef<string>('');
  const [currentTimeSec, setCurrentTimeSec] = useState(session.currentTimeSec || 0);
  const [durationSec, setDurationSec] = useState(0);
  const initialSeekDoneRef = useRef(false);

  const sendYtMiniCmd = (func: string, args: unknown[] = []) => {
    try {
      ytIframeRef.current?.contentWindow?.postMessage(
        JSON.stringify({ event: 'command', func, args }),
        '*'
      );
    } catch {}
  };

  const aspectRatio = session.video.isShort ? 9 / 16 : 16 / 9;

  const [rect, setRect] = useState(() => {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 720;
    const width = getWatchPipPresetWidth('medium', vw);
    return clampWatchPipRect({
      x: vw - width - 14,
      y: vh - Math.round(width / (session.video.isShort ? 9 / 16 : 16 / 9)) - (vw <= 640 ? 118 : 64),
      width,
      aspectRatio: session.video.isShort ? 9 / 16 : 16 / 9,
      viewportWidth: vw,
      viewportHeight: vh
    });
  });

  const rectRef = useRef(rect);
  rectRef.current = rect;
  const minimizedRef = useRef(minimized);
  minimizedRef.current = minimized;

  const streamSrc = useMemo(() => {
    if (session.useOfflinePlayback && session.offlineBlobUrl) {
      return session.offlineBlobUrl;
    }
    const base = api.getWatchStreamUrl(session.video);
    return retryTick > 0 ? `${base}${base.includes('?') ? '&' : '?'}retry=${retryTick}` : base;
  }, [session.video.videoId, session.video.title, session.video.channel, session.video.isShort, session.video.thumb, session.useOfflinePlayback, session.offlineBlobUrl, retryTick]);

  // Keep rect inside viewport whenever screen resizes or orientation rotates
  useEffect(() => {
    const syncViewportBounds = () => {
      const vw = window.innerWidth || 390;
      const vh = window.innerHeight || 844;
      setRect((prev) =>
        clampWatchPipRect({
          x: prev.x,
          y: prev.y,
          width: prev.width,
          height: prev.height,
          aspectRatio,
          viewportWidth: vw,
          viewportHeight: vh,
          minimized: minimizedRef.current
        })
      );
    };
    window.addEventListener('resize', syncViewportBounds);
    window.addEventListener('orientationchange', syncViewportBounds);
    return () => {
      window.removeEventListener('resize', syncViewportBounds);
      window.removeEventListener('orientationchange', syncViewportBounds);
    };
  }, [aspectRatio]);

  // Reset initial seek when switching videos inside floating player
  useEffect(() => {
    initialSeekDoneRef.current = false;
    autoRetriedRef.current = '';
    setStreamError(false);
    setUseShieldedFallback(!session.useOfflinePlayback && session.useNativeStream === false);
    setBuffering(true);
    setCurrentTimeSec(session.currentTimeSec || 0);
  }, [session.video.videoId, session.useOfflinePlayback, session.useNativeStream]);

  const desiredSpeedRef = useRef<number>(session.playbackSpeed || 1.0);
  const programmaticRateRef = useRef<boolean>(false);

  useEffect(() => {
    desiredSpeedRef.current = session.playbackSpeed || 1.0;
    const vid = videoRef.current;
    if (vid && desiredSpeedRef.current > 0.01) {
      programmaticRateRef.current = true;
      try {
        (vid as any).preservesPitch = true;
        vid.playbackRate = Math.min(4.0, Math.max(0.25, desiredSpeedRef.current));
      } catch {}
      setTimeout(() => {
        programmaticRateRef.current = false;
      }, 60);
    }
  }, [session.playbackSpeed]);

  // Enable OS Auto-PiP & MediaSession controls so leaving the app/browser tab floats the video outside the app
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;

    try {
      (vid as any).autoPictureInPicture = true;
      (vid as any).preservesPitch = true;
    } catch {}

    const syncRate = () => {
      const target = desiredSpeedRef.current;
      if (!Number.isFinite(target) || target <= 0.01) return;
      const clamped = Math.min(4.0, Math.max(0.25, target));
      if (Math.abs(vid.playbackRate - clamped) > 0.05) {
        programmaticRateRef.current = true;
        try {
          vid.playbackRate = clamped;
        } catch {}
        setTimeout(() => {
          programmaticRateRef.current = false;
        }, 60);
      }
    };

    const startSafePlayback = async () => {
      if (session.isPlaying === false) return;
      try {
        syncRate();
        await vid.play();
        syncRate();
        setIsPlaying(true);
      } catch (err: any) {
        if (err?.name === 'NotAllowedError') {
          try {
            vid.muted = true;
            setIsMuted(true);
            setAutoMutedByBrowser(true);
            await vid.play();
            setIsPlaying(true);
          } catch {}
        }
      }
    };
    startSafePlayback();

    const tryEnterOsPip = async () => {
      try {
        if (
          document.pictureInPictureEnabled &&
          !document.pictureInPictureElement &&
          vid.readyState >= 1 &&
          !(vid as any).disablePictureInPicture
        ) {
          await vid.requestPictureInPicture();
          return true;
        }
      } catch {}
      return false;
    };

    if (session.autoRequestOsPip) {
      void tryEnterOsPip();
    }

    const onLeavePip = () => {
      syncRate();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden' && !vid.paused) {
        void tryEnterOsPip();
      } else if (document.visibilityState === 'visible') {
        syncRate();
        setTimeout(syncRate, 250);
      }
    };
    const onFocus = () => syncRate();

    vid.addEventListener('leavepictureinpicture', onLeavePip);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);

    try {
      if ('mediaSession' in navigator) {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: session.video.title,
          artist: session.video.channel || 'NOVA Watch',
          artwork: [
            {
              src: session.video.thumb || `https://i.ytimg.com/vi/${session.video.videoId}/hqdefault.jpg`,
              sizes: '480x360',
              type: 'image/jpeg'
            }
          ]
        });
        navigator.mediaSession.setActionHandler('play', () => {
          vid.play().catch(() => {});
        });
        navigator.mediaSession.setActionHandler('pause', () => {
          vid.pause();
        });
        navigator.mediaSession.setActionHandler('enterpictureinpicture' as any, () => {
          void tryEnterOsPip();
        });
      }
    } catch {}

    return () => {
      vid.removeEventListener('leavepictureinpicture', onLeavePip);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
    };
  }, [session.video.videoId, streamSrc]);

  // Smooth drag-to-move anywhere on screen (mouse & touch via Pointer Events)
  const handleStartDrag = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement)?.closest('button, input, a')) return;
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const originRect = rectRef.current;

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      setRect(
        clampWatchPipRect({
          x: originRect.x + dx,
          y: originRect.y + dy,
          width: originRect.width,
          height: originRect.height,
          aspectRatio,
          viewportWidth: window.innerWidth || 390,
          viewportHeight: window.innerHeight || 844,
          minimized: minimizedRef.current
        })
      );
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  // Smooth corner drag-to-resize (small <-> big)
  const handleStartResize = (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const originRect = rectRef.current;

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const nextWidth = originRect.width + dx;
      setRect(
        clampWatchPipRect({
          x: originRect.x,
          y: originRect.y,
          width: nextWidth,
          aspectRatio,
          viewportWidth: window.innerWidth || 390,
          viewportHeight: window.innerHeight || 844
        })
      );
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const applyPresetSize = (direction: 'bigger' | 'smaller') => {
    const nextPreset = computeNextWatchPipSizePreset(sizePreset, direction);
    setSizePreset(nextPreset);
    const vw = window.innerWidth || 390;
    const vh = window.innerHeight || 844;
    const nextW = getWatchPipPresetWidth(nextPreset, vw);
    setMinimized(false);
    setRect((prev) =>
      clampWatchPipRect({
        x: prev.x,
        y: prev.y,
        width: nextW,
        aspectRatio,
        viewportWidth: vw,
        viewportHeight: vh,
        minimized: false
      })
    );
  };

  const toggleMinimize = () => {
    const nextMin = !minimized;
    setMinimized(nextMin);
    const vw = window.innerWidth || 390;
    const vh = window.innerHeight || 844;
    const targetWidth = nextMin ? 248 : getWatchPipPresetWidth(sizePreset, vw);
    setRect((prev) =>
      clampWatchPipRect({
        x: prev.x,
        y: prev.y,
        width: targetWidth,
        height: nextMin ? 56 : undefined,
        aspectRatio,
        viewportWidth: vw,
        viewportHeight: vh,
        minimized: nextMin
      })
    );
  };

  const handleTogglePlayPause = () => {
    if (useShieldedFallback && !session.useOfflinePlayback) {
      if (isPlaying) {
        sendYtMiniCmd('pauseVideo');
        setIsPlaying(false);
      } else {
        sendYtMiniCmd('playVideo');
        setIsPlaying(true);
      }
      return;
    }
    const vid = videoRef.current;
    if (!vid) return;
    if (vid.paused) {
      vid.play().then(() => setIsPlaying(true)).catch(() => {});
    } else {
      vid.pause();
      setIsPlaying(false);
    }
  };

  const handleToggleMute = () => {
    if (useShieldedFallback && !session.useOfflinePlayback) {
      const nextMuted = !isMuted;
      sendYtMiniCmd(nextMuted ? 'mute' : 'unMute');
      setIsMuted(nextMuted);
      if (!nextMuted) setAutoMutedByBrowser(false);
      return;
    }
    const vid = videoRef.current;
    if (!vid) return;
    const nextMuted = !vid.muted;
    vid.muted = nextMuted;
    setIsMuted(nextMuted);
    if (!nextMuted) setAutoMutedByBrowser(false);
  };

  const handleReturn = async () => {
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture().catch(() => {});
      }
    } catch {}
    const liveTime = videoRef.current?.currentTime ?? currentTimeSec;
    onReturnToWatch({
      ...session,
      currentTimeSec: Number.isFinite(liveTime) ? liveTime : session.currentTimeSec,
      isPlaying,
      useNativeStream: !session.useOfflinePlayback && !useShieldedFallback
    });
  };

  const handleClose = async () => {
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture().catch(() => {});
      }
    } catch {}
    onClose();
  };

  return (
    <div
      data-testid="floating-watch-mini-player"
      data-minimized={minimized ? 'true' : 'false'}
      data-size-preset={sizePreset}
      style={{
        left: `${rect.x}px`,
        top: `${rect.y}px`,
        width: `${rect.width}px`
      }}
      className="fixed z-[120] rounded-2xl bg-[#11131a] border border-white/15 shadow-2xl overflow-hidden text-white select-none"
    >
      {/* Top Drag Header (always draggable anywhere on screen) */}
      {!minimized ? (
        <div
          data-testid="watch-pip-drag-handle"
          onPointerDown={handleStartDrag}
          className="flex items-center justify-between gap-1 px-2 py-1.5 bg-black/85 border-b border-white/10 cursor-move touch-none"
        >
          <div className="flex items-center gap-1 min-w-0 flex-1">
            <i className="fa-solid fa-grip-vertical text-[10px] text-zinc-400 shrink-0"></i>
            <span className="text-[11px] font-semibold truncate text-zinc-100">
              {session.video.title}
            </span>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              data-testid="watch-pip-smaller-btn"
              onClick={() => applyPresetSize('smaller')}
              disabled={sizePreset === 'small'}
              className="w-5 h-5 rounded bg-white/10 hover:bg-white/20 disabled:opacity-35 text-[9px] flex items-center justify-center cursor-pointer"
              title="Smaller Window"
            >
              <i className="fa-solid fa-minus"></i>
            </button>
            <button
              type="button"
              data-testid="watch-pip-bigger-btn"
              onClick={() => applyPresetSize('bigger')}
              disabled={sizePreset === 'large'}
              className="w-5 h-5 rounded bg-white/10 hover:bg-white/20 disabled:opacity-35 text-[9px] flex items-center justify-center cursor-pointer"
              title="Bigger Window"
            >
              <i className="fa-solid fa-plus"></i>
            </button>
            <button
              type="button"
              data-testid="watch-pip-minimize-btn"
              onClick={toggleMinimize}
              className="w-5 h-5 rounded bg-white/10 hover:bg-white/20 text-[9px] flex items-center justify-center cursor-pointer"
              title="Minimize Mini-Player"
            >
              <i className="fa-solid fa-window-minimize"></i>
            </button>
            <button
              type="button"
              data-testid="watch-pip-return-btn"
              onClick={handleReturn}
              className="px-1.5 h-5 rounded bg-red-600 hover:bg-red-700 text-white text-[9px] font-bold flex items-center gap-1 whitespace-nowrap cursor-pointer"
              title="Return to NOVA Watch Full Player"
            >
              <i className="fa-solid fa-up-right-from-square text-[8px]"></i>
              <span>App</span>
            </button>
            <button
              type="button"
              data-testid="watch-pip-close-btn"
              onClick={handleClose}
              className="w-5 h-5 rounded bg-white/10 hover:bg-rose-600 text-[9px] flex items-center justify-center cursor-pointer"
              title="Close Mini-Player"
            >
              <i className="fa-solid fa-xmark"></i>
            </button>
          </div>
        </div>
      ) : (
        <div
          data-testid="watch-pip-minimized-pill"
          onPointerDown={handleStartDrag}
          className="flex items-center justify-between gap-2 px-2.5 py-2 bg-[#161822] cursor-move touch-none"
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <img
              src={session.video.thumb || `https://i.ytimg.com/vi/${session.video.videoId}/mqdefault.jpg`}
              alt={session.video.title}
              className="w-9 h-9 rounded-lg object-cover shrink-0 bg-zinc-900"
            />
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-bold text-white truncate">{session.video.title}</p>
              <p className="text-[9px] text-emerald-400 font-medium truncate">
                {isPlaying ? 'Playing Mini' : 'Paused'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              data-testid="watch-pip-play-pause-btn"
              onClick={handleTogglePlayPause}
              className="w-7 h-7 rounded-full bg-white/15 hover:bg-white/25 text-white text-xs flex items-center justify-center cursor-pointer"
              title={isPlaying ? 'Pause' : 'Play'}
            >
              <i className={`fa-solid ${isPlaying ? 'fa-pause' : 'fa-play'}`}></i>
            </button>
            <button
              type="button"
              data-testid="watch-pip-expand-pill-btn"
              onClick={toggleMinimize}
              className="w-7 h-7 rounded-full bg-white/15 hover:bg-white/25 text-white text-xs flex items-center justify-center cursor-pointer"
              title="Expand Mini-Player"
            >
              <i className="fa-solid fa-up-down-left-right text-[10px]"></i>
            </button>
            <button
              type="button"
              data-testid="watch-pip-return-btn"
              onClick={handleReturn}
              className="w-7 h-7 rounded-full bg-red-600 hover:bg-red-700 text-white text-xs flex items-center justify-center cursor-pointer"
              title="Back to NOVA Watch"
            >
              <i className="fa-solid fa-expand text-[10px]"></i>
            </button>
            <button
              type="button"
              data-testid="watch-pip-close-btn"
              onClick={handleClose}
              className="w-7 h-7 rounded-full bg-white/10 hover:bg-rose-600 text-white text-xs flex items-center justify-center cursor-pointer"
              title="Close"
            >
              <i className="fa-solid fa-xmark text-[10px]"></i>
            </button>
          </div>
        </div>
      )}

      {/* Video Surface (kept mounted even when minimized with pointer-events-none h-0 so audio & OS PiP keep playing seamlessly!) */}
      <div className={minimized ? 'relative h-0 overflow-hidden pointer-events-none opacity-0' : 'relative w-full bg-black aspect-video'}>
        {!useShieldedFallback || session.useOfflinePlayback ? (
          <video
            key={`${session.video.videoId}-${retryTick}`}
            ref={videoRef}
            data-testid="watch-pip-video"
            src={streamSrc}
            poster={session.video.thumb || `https://i.ytimg.com/vi/${session.video.videoId}/hqdefault.jpg`}
            autoPlay={session.isPlaying !== false}
            playsInline
            preload="auto"
            onWaiting={() => setBuffering(true)}
            onLoadedData={() => {
              setBuffering(false);
              setStreamError(false);
            }}
            onCanPlay={() => {
              setBuffering(false);
              setStreamError(false);
              if (!initialSeekDoneRef.current && videoRef.current && (session.currentTimeSec || 0) > 0.5) {
                initialSeekDoneRef.current = true;
                try {
                  const dur = videoRef.current.duration;
                  const safeT =
                    Number.isFinite(dur) && dur > 1 ? Math.min(session.currentTimeSec, dur - 0.4) : session.currentTimeSec;
                  videoRef.current.currentTime = Math.max(0, safeT);
                } catch {}
              }
            }}
            onLoadedMetadata={() => {
              setBuffering(false);
              setStreamError(false);
              if (videoRef.current) {
                if (Number.isFinite(videoRef.current.duration)) {
                  setDurationSec(videoRef.current.duration);
                }
                if ((desiredSpeedRef.current || 1) > 0.01) {
                  videoRef.current.playbackRate = Math.min(4.0, Math.max(0.25, desiredSpeedRef.current || 1.0));
                }
              }
            }}
            onPlay={(e) => {
              setBuffering(false);
              setStreamError(false);
              setIsPlaying(true);
              if ((desiredSpeedRef.current || 1) > 0.01) {
                e.currentTarget.playbackRate = Math.min(4.0, Math.max(0.25, desiredSpeedRef.current || 1.0));
              }
            }}
            onPlaying={(e) => {
              if ((desiredSpeedRef.current || 1) > 0.01) {
                e.currentTarget.playbackRate = Math.min(4.0, Math.max(0.25, desiredSpeedRef.current || 1.0));
              }
            }}
            onRateChange={(e) => {
              if (programmaticRateRef.current) return;
              const target = Math.min(4.0, Math.max(0.25, desiredSpeedRef.current || 1.0));
              if (Math.abs(e.currentTarget.playbackRate - target) > 0.05) {
                e.currentTarget.playbackRate = target;
              }
            }}
            onPause={() => setIsPlaying(false)}
            onError={(e) => {
              const mediaErr = e.currentTarget.error;
              if (mediaErr && mediaErr.code === 1) return;
              setIsPlaying(false);
              if (!session.useOfflinePlayback) {
                setUseShieldedFallback(true);
                setStreamError(false);
                setBuffering(true);
                return;
              }
              setBuffering(false);
              setStreamError(true);
            }}
            onTimeUpdate={(e) => {
              setCurrentTimeSec(e.currentTarget.currentTime || 0);
              if (Number.isFinite(e.currentTarget.duration)) {
                setDurationSec(e.currentTarget.duration);
              }
            }}
            onClick={handleTogglePlayPause}
            className="w-full h-full object-contain bg-black cursor-pointer"
          />
        ) : (
          <iframe
            ref={ytIframeRef}
            title={session.video.title}
            src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(session.video.videoId)}?enablejsapi=1&controls=0&modestbranding=1&rel=0&iv_load_policy=3&disablekb=1&fs=0&playsinline=1&autoplay=${
              session.isPlaying !== false ? 1 : 0
            }&start=${Math.floor(currentTimeSec || 0)}&origin=${encodeURIComponent(
              typeof window !== 'undefined' ? window.location.origin : ''
            )}`}
            allow="autoplay; encrypted-media; picture-in-picture"
            onLoad={() => {
              setBuffering(false);
              setStreamError(false);
              const target = Math.min(2.0, Math.max(0.25, desiredSpeedRef.current || 1.0));
              sendYtMiniCmd('setPlaybackRate', [target]);
            }}
            className="w-full h-full border-0 pointer-events-none select-none bg-black"
          />
        )}

        {!minimized && streamError && (
          <div className="absolute inset-0 bg-black/85 flex flex-col items-center justify-center gap-2 p-3 text-center z-10">
            <p className="text-[11px] font-semibold text-white">Mini-player stream interrupted</p>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setStreamError(false);
                  setBuffering(true);
                  setRetryTick((t) => t + 1);
                }}
                className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold cursor-pointer"
              >
                Retry
              </button>
              <button
                type="button"
                onClick={handleReturn}
                className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[10px] font-bold cursor-pointer"
              >
                Open Full Player
              </button>
            </div>
          </div>
        )}

        {!minimized && buffering && !streamError && (
          <div className="pointer-events-none absolute top-2 left-2 px-2 py-0.5 rounded bg-black/80 text-[10px] font-semibold flex items-center gap-1">
            <i className="fa-solid fa-spinner fa-spin text-emerald-400"></i>
            <span>Buffering...</span>
          </div>
        )}

        {!minimized && autoMutedByBrowser && isMuted && (
          <button
            type="button"
            onClick={handleToggleMute}
            className="absolute top-2 left-2 px-2.5 py-1 rounded-full bg-amber-500 text-white text-[10px] font-bold flex items-center gap-1 shadow cursor-pointer"
          >
            <i className="fa-solid fa-volume-high"></i>
            <span>Tap for Sound</span>
          </button>
        )}

        {/* Bottom Overlay Controls */}
        {!minimized && (
          <div className="absolute inset-x-0 bottom-0 px-2 py-1.5 bg-gradient-to-t from-black/95 via-black/60 to-transparent flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="watch-pip-play-pause-btn"
              onClick={handleTogglePlayPause}
              className="w-7 h-7 rounded-full bg-white/15 hover:bg-white/25 text-white text-xs flex items-center justify-center cursor-pointer"
              title={isPlaying ? 'Pause' : 'Play'}
            >
              <i className={`fa-solid ${isPlaying ? 'fa-pause' : 'fa-play'}`}></i>
            </button>
            <button
              type="button"
              onClick={handleToggleMute}
              className="w-7 h-7 rounded-full bg-white/15 hover:bg-white/25 text-white text-xs flex items-center justify-center cursor-pointer"
              title={isMuted ? 'Unmute' : 'Mute'}
            >
              <i className={`fa-solid ${isMuted ? 'fa-volume-xmark' : 'fa-volume-high'}`}></i>
            </button>
            {durationSec > 0 && rect.width >= 215 && (
              <span className="text-[10px] font-mono text-zinc-300 tabular-nums whitespace-nowrap">
                {Math.floor(currentTimeSec / 60)}:{String(Math.floor(currentTimeSec % 60)).padStart(2, '0')}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {/* Bottom-right custom resize grip */}
            <div
              data-testid="watch-pip-resize-handle"
              onPointerDown={handleStartResize}
              title="Drag to resize smaller or larger"
              className="w-5 h-5 rounded bg-white/15 hover:bg-white/30 flex items-center justify-center cursor-nwse-resize touch-none"
            >
              <i className="fa-solid fa-up-right-and-down-left-from-center text-[9px] rotate-90 text-zinc-200"></i>
            </div>
          </div>
          </div>
        )}
      </div>
    </div>
  );
};
