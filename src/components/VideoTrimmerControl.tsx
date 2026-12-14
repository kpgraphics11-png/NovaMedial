import React, { useEffect, useRef, useState } from 'react';
import { MediaVideoTrimConfig } from '../types/index.ts';
import { clampVideoTrimRange } from '../utils/mediaEditor.ts';
import { formatMusicTime } from '../utils/socialLogic.ts';

interface VideoTrimmerControlProps {
  src: string;
  initialDurationHintSec?: number;
  trim?: MediaVideoTrimConfig | null;
  maxTrimSec?: number;
  accentColor?: 'purple' | 'pink' | 'rose';
  testIdPrefix?: string;
  onChange: (trim: MediaVideoTrimConfig, totalDurationSec: number) => void;
}

export const VideoTrimmerControl: React.FC<VideoTrimmerControlProps> = ({
  src,
  initialDurationHintSec,
  trim,
  maxTrimSec = 60,
  accentColor = 'purple',
  testIdPrefix = 'video',
  onChange,
}) => {
  const probeVideoRef = useRef<HTMLVideoElement | null>(null);
  const [detectedDuration, setDetectedDuration] = useState<number>(() =>
    initialDurationHintSec && Number.isFinite(initialDurationHintSec) && initialDurationHintSec > 0
      ? Math.round(initialDurationHintSec * 10) / 10
      : 0
  );
  const [isPreviewingTrim, setIsPreviewingTrim] = useState(false);

  useEffect(() => {
    setDetectedDuration(
      initialDurationHintSec && Number.isFinite(initialDurationHintSec) && initialDurationHintSec > 0
        ? Math.round(initialDurationHintSec * 10) / 10
        : 0
    );
    setIsPreviewingTrim(false);
  }, [src, initialDurationHintSec]);

  const totalSec = detectedDuration > 0 ? detectedDuration : Math.max(trim?.endSec || 0, 15);
  const effectiveTrim = clampVideoTrimRange(
    trim?.startSec ?? 0,
    trim?.endSec ?? Math.min(totalSec, maxTrimSec),
    totalSec,
    maxTrimSec
  );

  // Only auto-clamp trim when the video actually exceeds maxTrimSec OR an existing trim violates bounds.
  // Never auto-lock a short/probing video at 2s when the user has not trimmed it!
  useEffect(() => {
    if (detectedDuration <= 0.5) return;
    const exceedsMax = detectedDuration > maxTrimSec + 0.25 && !trim;
    const trimInvalid = Boolean(
      trim &&
        (trim.endSec - trim.startSec > maxTrimSec + 0.05 ||
          trim.endSec > detectedDuration + 0.2)
    );
    if (exceedsMax || trimInvalid) {
      const clamped = clampVideoTrimRange(
        trim?.startSec ?? 0,
        trim?.endSec ?? Math.min(detectedDuration, maxTrimSec),
        detectedDuration,
        maxTrimSec
      );
      onChange({ startSec: clamped.startSec, endSec: clamped.endSec }, detectedDuration);
    }
  }, [detectedDuration]);

  const commitTrim = (nextStart: number, nextEnd: number) => {
    const clamped = clampVideoTrimRange(nextStart, nextEnd, totalSec, maxTrimSec);
    onChange({ startSec: clamped.startSec, endSec: clamped.endSec }, totalSec);
    if (probeVideoRef.current) {
      try {
        probeVideoRef.current.currentTime = clamped.startSec;
      } catch {}
    }
  };

  const handleStartChange = (rawStart: number) => {
    const keepLen = Math.min(maxTrimSec, Math.max(1, effectiveTrim.durationSec));
    const maxStart = Math.max(0, totalSec - 1);
    const nextStart = Math.min(maxStart, Math.max(0, rawStart));
    const nextEnd = Math.min(totalSec, nextStart + keepLen);
    commitTrim(nextStart, nextEnd);
  };

  const handleEndChange = (rawEnd: number) => {
    const minEnd = Math.min(totalSec, effectiveTrim.startSec + 1);
    const maxEnd = Math.min(totalSec, effectiveTrim.startSec + maxTrimSec);
    const nextEnd = Math.max(minEnd, Math.min(maxEnd, rawEnd));
    commitTrim(effectiveTrim.startSec, nextEnd);
  };

  const applyWindowPreset = (mode: 'first15' | 'first30' | 'firstMax' | 'middleMax' | 'lastMax') => {
    const span = Math.min(totalSec, maxTrimSec);
    if (mode === 'first15') {
      commitTrim(0, Math.min(totalSec, 15));
    } else if (mode === 'first30') {
      commitTrim(0, Math.min(totalSec, Math.min(30, maxTrimSec)));
    } else if (mode === 'firstMax') {
      commitTrim(0, span);
    } else if (mode === 'middleMax') {
      const start = Math.max(0, Math.round(((totalSec - span) / 2) * 10) / 10);
      commitTrim(start, start + span);
    } else {
      const start = Math.max(0, Math.round((totalSec - span) * 10) / 10);
      commitTrim(start, totalSec);
    }
  };

  const accentBg =
    accentColor === 'pink'
      ? 'bg-pink-600'
      : accentColor === 'rose'
      ? 'bg-rose-600'
      : 'bg-purple-600';
  const accentText =
    accentColor === 'pink'
      ? 'text-pink-400'
      : accentColor === 'rose'
      ? 'text-rose-400'
      : 'text-purple-400';
  const accentBar =
    accentColor === 'pink'
      ? 'from-pink-500 to-purple-500'
      : accentColor === 'rose'
      ? 'from-rose-500 to-amber-500'
      : 'from-purple-500 to-indigo-500';

  const startPct = totalSec > 0 ? Math.min(100, (effectiveTrim.startSec / totalSec) * 100) : 0;
  const widthPct = totalSec > 0 ? Math.max(4, Math.min(100 - startPct, (effectiveTrim.durationSec / totalSec) * 100)) : 100;

  return (
    <div
      data-testid={`${testIdPrefix}-trimmer`}
      className="p-3 rounded-2xl bg-zinc-900/95 border border-zinc-800 space-y-2.5 text-white"
    >
      {/* Probe/preview video: skip dual decoding when initialDurationHintSec is already known until user taps Preview Trim */}
      {(isPreviewingTrim || !(initialDurationHintSec && initialDurationHintSec > 0)) && (
        <div className={isPreviewingTrim ? 'rounded-xl overflow-hidden bg-black border border-white/10 max-h-40 flex items-center justify-center' : 'hidden'}>
          <video
            ref={probeVideoRef}
            src={src}
            playsInline
            preload={isPreviewingTrim ? 'auto' : 'metadata'}
            controls={isPreviewingTrim}
            onLoadedMetadata={(e) => {
              const vid = e.currentTarget;
              if (vid.duration === Infinity && !(initialDurationHintSec && initialDurationHintSec > 0)) {
                setTimeout(() => {
                  try {
                    if (!probeVideoRef.current) return;
                    vid.currentTime = 1e6;
                    const onResolved = () => {
                      vid.removeEventListener('durationchange', onResolved);
                      vid.removeEventListener('seeked', onResolved);
                      if (Number.isFinite(vid.duration) && vid.duration > 0.5) {
                        setDetectedDuration(Math.round(vid.duration * 10) / 10);
                      }
                      try { vid.currentTime = 0; } catch {}
                    };
                    vid.addEventListener('durationchange', onResolved);
                    vid.addEventListener('seeked', onResolved);
                  } catch {}
                }, 250);
              } else if (Number.isFinite(vid.duration) && vid.duration > 0.5) {
                setDetectedDuration(Math.round(vid.duration * 10) / 10);
              }
            }}
            onDurationChange={(e) => {
              const dur = e.currentTarget.duration;
              if (Number.isFinite(dur) && dur > 0.5) {
                setDetectedDuration(Math.round(dur * 10) / 10);
              }
            }}
            onTimeUpdate={(e) => {
              const vid = e.currentTarget;
              if (isPreviewingTrim && vid.currentTime >= effectiveTrim.endSec) {
                vid.currentTime = effectiveTrim.startSec;
              }
            }}
            className="w-full max-h-40 object-contain"
          />
        </div>
      )}

      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className={`w-6 h-6 rounded-lg ${accentBg} text-white flex items-center justify-center text-[11px] flex-shrink-0`}>
            <i className="fa-solid fa-scissors"></i>
          </span>
          <div className="min-w-0">
            <p className="text-xs font-bold text-white truncate">
              Trim Video (Max {maxTrimSec}s)
            </p>
            <p className="text-[10px] text-zinc-400 tabular-nums">
              Selected {formatMusicTime(Math.round(effectiveTrim.startSec))} – {formatMusicTime(Math.round(effectiveTrim.endSec))} ({Math.round(effectiveTrim.durationSec)}s of {Math.round(totalSec)}s)
            </p>
          </div>
        </div>

        <button
          type="button"
          data-testid={`${testIdPrefix}-trim-preview-btn`}
          onClick={() => {
            const next = !isPreviewingTrim;
            setIsPreviewingTrim(next);
            if (next && probeVideoRef.current) {
              try {
                probeVideoRef.current.currentTime = effectiveTrim.startSec;
                probeVideoRef.current.play().catch(() => {});
              } catch {}
            } else if (probeVideoRef.current) {
              probeVideoRef.current.pause();
            }
          }}
          className={`px-2.5 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 flex-shrink-0 cursor-pointer transition-colors ${
            isPreviewingTrim ? `${accentBg} text-white` : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-200'
          }`}
        >
          <i className={`fa-solid ${isPreviewingTrim ? 'fa-stop' : 'fa-play'}`}></i>
          <span>{isPreviewingTrim ? 'Hide Preview' : 'Preview Trim'}</span>
        </button>
      </div>

      {/* Visual timeline window bar */}
      <div className="relative h-2.5 w-full rounded-full bg-zinc-800 overflow-hidden">
        <div
          className={`absolute top-0 bottom-0 rounded-full bg-gradient-to-r ${accentBar} transition-all`}
          style={{ left: `${startPct}%`, width: `${widthPct}%` }}
        />
      </div>

      {/* Start & End Sliders */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-0.5">
        <div>
          <div className="flex justify-between text-[10px] text-zinc-400 mb-0.5 tabular-nums">
            <span>Start Time</span>
            <span className={`font-bold ${accentText}`}>{effectiveTrim.startSec.toFixed(1)}s</span>
          </div>
          <input
            type="range"
            min={0}
            max={Math.max(0.5, totalSec - 1)}
            step={0.5}
            value={effectiveTrim.startSec}
            data-testid={`${testIdPrefix}-trim-start-slider`}
            onChange={(e) => handleStartChange(Number(e.target.value))}
            className="w-full accent-purple-500 cursor-pointer h-1.5"
          />
        </div>
        <div>
          <div className="flex justify-between text-[10px] text-zinc-400 mb-0.5 tabular-nums">
            <span>End Time (max +{maxTrimSec}s)</span>
            <span className={`font-bold ${accentText}`}>{effectiveTrim.endSec.toFixed(1)}s</span>
          </div>
          <input
            type="range"
            min={Math.min(totalSec, effectiveTrim.startSec + 1)}
            max={Math.min(totalSec, effectiveTrim.startSec + maxTrimSec)}
            step={0.5}
            value={effectiveTrim.endSec}
            data-testid={`${testIdPrefix}-trim-end-slider`}
            onChange={(e) => handleEndChange(Number(e.target.value))}
            className="w-full accent-pink-500 cursor-pointer h-1.5"
          />
        </div>
      </div>

      {/* Quick Presets */}
      <div className="flex items-center gap-1.5 flex-wrap">
        <button
          type="button"
          onClick={() => applyWindowPreset('first15')}
          className="px-2 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-[10px] font-semibold text-zinc-200 cursor-pointer"
        >
          First 15s
        </button>
        <button
          type="button"
          onClick={() => applyWindowPreset('first30')}
          className="px-2 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-[10px] font-semibold text-zinc-200 cursor-pointer"
        >
          First 30s
        </button>
        {maxTrimSec >= 60 && (
          <button
            type="button"
            data-testid={`${testIdPrefix}-preset-first-60`}
            onClick={() => applyWindowPreset('firstMax')}
            className="px-2 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-[10px] font-semibold text-zinc-200 cursor-pointer"
          >
            First 60s (1m)
          </button>
        )}
        {totalSec > Math.min(32, maxTrimSec + 2) && (
          <>
            <button
              type="button"
              onClick={() => applyWindowPreset('middleMax')}
              className="px-2 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-[10px] font-semibold text-zinc-200 cursor-pointer"
            >
              Middle {Math.round(Math.min(totalSec, maxTrimSec))}s
            </button>
            <button
              type="button"
              onClick={() => applyWindowPreset('lastMax')}
              className="px-2 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-[10px] font-semibold text-zinc-200 cursor-pointer"
            >
              Last {Math.round(Math.min(totalSec, maxTrimSec))}s
            </button>
          </>
        )}
      </div>
    </div>
  );
};
