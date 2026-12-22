import React, { useEffect, useRef, useState } from 'react';
import { MediaVideoTrimConfig, MusicTrack, SongTimelineSegment } from '../types/index.ts';
import { MusicSelectorModal } from './MusicSelectorModal.tsx';
import { resolveProxiedMusicUrl } from '../utils/musicLibrary.ts';
import {
  formatAttachedSongLabel,
  formatMusicTime,
  getActiveSongSegmentAtTime,
  normalizeAttachedSongPayload,
} from '../utils/socialLogic.ts';

interface MultiSongTimelineEditorProps {
  segments: SongTimelineSegment[];
  singleSong?: MusicTrack | null;
  timelineDurationSec: number;
  maxTimelineSec?: number;
  accentColor?: 'purple' | 'pink' | 'rose';
  testIdPrefix?: string;
  onChangeSegments: (segments: SongTimelineSegment[]) => void;
  onChangeSingleSong?: (song: MusicTrack | null) => void;
  onOpenSingleSongModal?: () => void;
}

const SEGMENT_COLORS = [
  'from-purple-600 to-fuchsia-600 border-purple-400',
  'from-pink-600 to-rose-500 border-pink-400',
  'from-indigo-600 to-cyan-500 border-indigo-400',
  'from-emerald-600 to-teal-500 border-emerald-400',
  'from-amber-500 to-orange-600 border-amber-400',
];

export const MultiSongTimelineEditor: React.FC<MultiSongTimelineEditorProps> = ({
  segments,
  singleSong,
  timelineDurationSec,
  maxTimelineSec = 60,
  accentColor = 'purple',
  testIdPrefix = 'multi-song',
  onChangeSegments,
  onChangeSingleSong,
  onOpenSingleSongModal,
}) => {
  const [editingSegmentIdx, setEditingSegmentIdx] = useState<number | 'new' | null>(null);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [previewTimeSec, setPreviewTimeSec] = useState(0);

  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const activeKeyRef = useRef<string>('');
  const previewTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const safeTimelineSec = Math.max(
    5,
    Math.min(maxTimelineSec, Math.round(timelineDurationSec || 15))
  );

  const stopTimelinePreview = () => {
    setIsPreviewing(false);
    setPreviewTimeSec(0);
    activeKeyRef.current = '';
    if (previewTimerRef.current) {
      clearInterval(previewTimerRef.current);
      previewTimerRef.current = null;
    }
    if (previewAudioRef.current) {
      try {
        previewAudioRef.current.pause();
        previewAudioRef.current.src = '';
      } catch {}
      previewAudioRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      stopTimelinePreview();
    };
  }, []);

  // Sync audio stream dynamically to previewTimeSec across segments
  useEffect(() => {
    if (!isPreviewing) return;

    const active = getActiveSongSegmentAtTime(segments, singleSong, previewTimeSec);
    if (!active || !active.song?.url) {
      activeKeyRef.current = '';
      if (previewAudioRef.current) {
        previewAudioRef.current.pause();
      }
      return;
    }

    const nextKey = `${active.segmentId}__${active.song.url}`;
    if (activeKeyRef.current !== nextKey) {
      activeKeyRef.current = nextKey;
      if (previewAudioRef.current) {
        try {
          previewAudioRef.current.pause();
          previewAudioRef.current.src = '';
        } catch {}
      }

      const proxyUrl = resolveProxiedMusicUrl(active.song.url, active.song.title, active.song.artist);
      const primaryUrl = active.song.url.startsWith('nova-ref://') ? (proxyUrl || active.song.url) : active.song.url;
      const audio = new Audio(primaryUrl);
      audio.preload = 'auto';
      let usedProxy = primaryUrl === proxyUrl;

      const seekTarget = active.songSeekSec;
      const applySeek = () => {
        if (previewAudioRef.current !== audio) return;
        try {
          if (seekTarget > 0) audio.currentTime = seekTarget;
        } catch {}
      };
      if (audio.readyState >= 1) applySeek();
      else audio.addEventListener('loadedmetadata', applySeek);

      audio.addEventListener('error', () => {
        if (previewAudioRef.current !== audio) return;
        if (!usedProxy && proxyUrl && proxyUrl !== audio.src) {
          usedProxy = true;
          audio.src = proxyUrl;
          audio.load();
          audio.play().catch(() => {});
        }
      });

      previewAudioRef.current = audio;
      audio.play().catch(() => {
        if (!usedProxy && proxyUrl && proxyUrl !== audio.src) {
          usedProxy = true;
          audio.src = proxyUrl;
          audio.load();
          audio.play().catch(() => {});
        }
      });
    } else if (previewAudioRef.current && previewAudioRef.current.paused) {
      previewAudioRef.current.play().catch(() => {});
    }
  }, [isPreviewing, previewTimeSec, segments, singleSong]);

  const startTimelinePreview = () => {
    if (isPreviewing) {
      stopTimelinePreview();
      return;
    }
    setPreviewTimeSec(0);
    setIsPreviewing(true);
    const startAt = Date.now();
    previewTimerRef.current = setInterval(() => {
      const elapsed = (Date.now() - startAt) / 1000;
      if (elapsed >= safeTimelineSec) {
        stopTimelinePreview();
      } else {
        setPreviewTimeSec(Math.round(elapsed * 10) / 10);
      }
    }, 100);
  };

  const handleOpenAddSegment = () => {
    stopTimelinePreview();
    setEditingSegmentIdx('new');
  };

  const handleSelectSongForSegment = (picked: any) => {
    if (!picked) {
      if (typeof editingSegmentIdx === 'number') {
        const next = segments.filter((_, idx) => idx !== editingSegmentIdx);
        onChangeSegments(next);
      }
      setEditingSegmentIdx(null);
      return;
    }

    const normalized = normalizeAttachedSongPayload(picked);
    if (!normalized) {
      setEditingSegmentIdx(null);
      return;
    }

    if (typeof editingSegmentIdx === 'number' && segments[editingSegmentIdx]) {
      const updated = segments.map((seg, idx) =>
        idx === editingSegmentIdx
          ? {
              ...seg,
              song: normalized,
            }
          : seg
      );
      onChangeSegments(updated);
      setEditingSegmentIdx(null);
      return;
    }

    // Adding new segment
    const nextList: SongTimelineSegment[] = [...segments];

    // If user previously had a single song and now adds a multi-song segment, promote singleSong as Segment 1!
    if (nextList.length === 0 && singleSong) {
      const firstEnd = Math.max(5, Math.min(safeTimelineSec - 5, Math.floor(safeTimelineSec / 2)));
      const normalizedFirst = normalizeAttachedSongPayload(singleSong, firstEnd);
      if (normalizedFirst) {
        nextList.push({
          id: `seg_${Date.now()}_1`,
          videoStartSec: 0,
          videoEndSec: firstEnd,
          song: normalizedFirst,
        });
      }
      onChangeSingleSong?.(null);
    }

    const lastEnd =
      nextList.length > 0
        ? Math.max(...nextList.map((s) => s.videoEndSec))
        : 0;
    const defaultStart =
      lastEnd < safeTimelineSec - 1
        ? lastEnd
        : Math.max(0, safeTimelineSec - Math.min(15, Math.floor(safeTimelineSec / 2)));
    const remaining = safeTimelineSec - defaultStart;
    const defaultSpan =
      nextList.length === 0
        ? Math.min(safeTimelineSec, Math.max(5, Math.min(20, Math.floor(safeTimelineSec / 2) || safeTimelineSec)))
        : Math.max(1, remaining);
    const defaultEnd = Math.min(safeTimelineSec, defaultStart + defaultSpan);

    nextList.push({
      id: `seg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      videoStartSec: Math.round(defaultStart * 10) / 10,
      videoEndSec: Math.round(Math.max(defaultStart + 1, defaultEnd) * 10) / 10,
      song: normalized,
    });

    onChangeSegments(nextList.sort((a, b) => a.videoStartSec - b.videoStartSec));
    setEditingSegmentIdx(null);
  };

  const updateSegmentBounds = (index: number, rawStart: number, rawEnd: number) => {
    const start = Math.round(Math.max(0, Math.min(safeTimelineSec - 1, rawStart)) * 10) / 10;
    const end = Math.round(Math.min(safeTimelineSec, Math.max(start + 1, rawEnd)) * 10) / 10;
    const next = segments
      .map((s, idx) => (idx === index ? { ...s, videoStartSec: start, videoEndSec: end } : s))
      .sort((a, b) => a.videoStartSec - b.videoStartSec);
    onChangeSegments(next);
  };

  const removeSegment = (index: number) => {
    stopTimelinePreview();
    onChangeSegments(segments.filter((_, idx) => idx !== index));
  };

  const accentBadge =
    accentColor === 'pink'
      ? 'bg-pink-600 text-white'
      : accentColor === 'rose'
      ? 'bg-rose-600 text-white'
      : 'bg-purple-600 text-white';

  const activePreviewSeg = isPreviewing
    ? getActiveSongSegmentAtTime(segments, singleSong, previewTimeSec)
    : null;

  return (
    <div
      data-testid={`${testIdPrefix}-editor`}
      className="p-3 rounded-2xl bg-zinc-900/95 border border-zinc-800 space-y-2.5 text-white"
    >
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 min-w-0">
          <span className={`w-6 h-6 rounded-lg ${accentBadge} flex items-center justify-center text-[11px] flex-shrink-0`}>
            <i className="fa-solid fa-layer-group"></i>
          </span>
          <div className="min-w-0">
            <p className="text-xs font-bold text-white truncate">
              Multi-Song Timeline (0s – {safeTimelineSec}s)
            </p>
            <p className="text-[10px] text-zinc-400">
              Play different songs at different seconds (e.g. 0–20s Song A, 20–60s Song B)
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-shrink-0">
          {(segments.length > 0 || singleSong) && (
            <button
              type="button"
              data-testid={`${testIdPrefix}-preview-btn`}
              onClick={startTimelinePreview}
              className={`px-2.5 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 cursor-pointer transition-colors ${
                isPreviewing
                  ? 'bg-amber-500 text-zinc-950'
                  : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-200'
              }`}
            >
              <i className={`fa-solid ${isPreviewing ? 'fa-stop' : 'fa-play'}`}></i>
              <span>{isPreviewing ? `Stop (${previewTimeSec.toFixed(0)}s)` : 'Preview Mix'}</span>
            </button>
          )}
          <button
            type="button"
            data-testid={`${testIdPrefix}-add-btn`}
            onClick={handleOpenAddSegment}
            className={`px-2.5 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 cursor-pointer shadow-sm ${accentBadge}`}
          >
            <i className="fa-solid fa-plus"></i>
            <span>{segments.length > 0 || singleSong ? 'Add Song Part' : 'Add Timed Song'}</span>
          </button>
        </div>
      </div>

      {/* Visual multi-song timeline bar */}
      {segments.length > 0 && (
        <div className="space-y-1">
          <div className="relative h-7 w-full rounded-xl bg-zinc-950 border border-zinc-800 overflow-hidden">
            {segments.map((seg, idx) => {
              const leftPct = Math.min(100, Math.max(0, (seg.videoStartSec / safeTimelineSec) * 100));
              const widthPct = Math.max(
                4,
                Math.min(100 - leftPct, ((seg.videoEndSec - seg.videoStartSec) / safeTimelineSec) * 100)
              );
              const colorCls = SEGMENT_COLORS[idx % SEGMENT_COLORS.length];
              const isActiveInPreview =
                isPreviewing && activePreviewSeg?.segmentId === seg.id;
              return (
                <div
                  key={seg.id}
                  style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                  className={`absolute top-0.5 bottom-0.5 rounded-lg bg-gradient-to-r ${colorCls} border px-1.5 flex items-center overflow-hidden transition-all ${
                    isActiveInPreview ? 'ring-2 ring-white brightness-110 z-10' : 'opacity-90'
                  }`}
                  title={`${seg.song.title}: ${formatMusicTime(seg.videoStartSec)}–${formatMusicTime(seg.videoEndSec)}`}
                >
                  <span className="text-[9px] font-bold text-white truncate">
                    {seg.song.title} ({Math.round(seg.videoStartSec)}–{Math.round(seg.videoEndSec)}s)
                  </span>
                </div>
              );
            })}

            {isPreviewing && (
              <div
                style={{ left: `${Math.min(100, (previewTimeSec / safeTimelineSec) * 100)}%` }}
                className="absolute top-0 bottom-0 w-0.5 bg-white shadow-[0_0_8px_#fff] z-20 pointer-events-none"
              />
            )}
          </div>

          {isPreviewing && (
            <p className="text-[10px] text-amber-300 font-semibold flex items-center gap-1.5 tabular-nums">
              <i className="fa-solid fa-wave-square animate-pulse"></i>
              <span>
                {activePreviewSeg
                  ? `Now at ${previewTimeSec.toFixed(1)}s: "${activePreviewSeg.song.title}"`
                  : `Silent gap at ${previewTimeSec.toFixed(1)}s`}
              </span>
            </p>
          )}
        </div>
      )}

      {/* List of Timed Song Segments */}
      {segments.length === 0 ? (
        <div className="rounded-xl bg-zinc-950/60 border border-dashed border-zinc-800 p-2.5 flex items-center justify-between gap-2">
          <p className="text-[11px] text-zinc-400">
            {singleSong
              ? `Using 1 song ("${singleSong.title}") for the whole clip. Tap "Add Song Part" to switch songs mid-video.`
              : 'No timed song segments yet. Add 1 or more songs with exact second ranges (0s–20s, 20s–45s, etc.).'}
          </p>
          {!singleSong && onOpenSingleSongModal && (
            <button
              type="button"
              onClick={onOpenSingleSongModal}
              className="text-[10px] font-bold px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 flex-shrink-0 cursor-pointer"
            >
              Single Song
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-2 max-h-56 overflow-y-auto pr-0.5 no-scrollbar">
          {segments.map((seg, idx) => (
            <div
              key={seg.id}
              data-testid={`${testIdPrefix}-segment-${idx}`}
              className="p-2.5 rounded-xl bg-zinc-950/85 border border-zinc-800 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-5 h-5 rounded-md bg-purple-600/30 border border-purple-500/40 text-purple-200 text-[10px] font-black flex items-center justify-center flex-shrink-0">
                    {idx + 1}
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-white truncate">{seg.song.title}</p>
                    <p className="text-[10px] text-zinc-400 truncate">
                      {seg.song.artist || 'Music'} • {formatAttachedSongLabel(seg.song)}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1 flex-shrink-0">
                  <button
                    type="button"
                    data-testid={`${testIdPrefix}-change-segment-${idx}`}
                    onClick={() => {
                      stopTimelinePreview();
                      setEditingSegmentIdx(idx);
                    }}
                    className="px-2 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-[10px] font-semibold text-zinc-200 cursor-pointer"
                  >
                    Change
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove song segment ${idx + 1}`}
                    data-testid={`${testIdPrefix}-remove-segment-${idx}`}
                    onClick={() => removeSegment(idx)}
                    className="w-7 h-7 rounded-lg bg-red-500/15 hover:bg-red-600 text-red-400 hover:text-white flex items-center justify-center text-[11px] cursor-pointer"
                  >
                    <i className="fa-solid fa-trash"></i>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 items-center">
                <label className="flex items-center justify-between gap-1.5 bg-zinc-900 rounded-lg px-2 py-1 border border-zinc-800 text-[10px]">
                  <span className="text-zinc-400 font-semibold">From (s)</span>
                  <input
                    type="number"
                    min={0}
                    max={Math.max(0, safeTimelineSec - 1)}
                    step={1}
                    data-testid={`${testIdPrefix}-seg-start-${idx}`}
                    value={seg.videoStartSec}
                    onChange={(e) =>
                      updateSegmentBounds(idx, Number(e.target.value), seg.videoEndSec)
                    }
                    className="w-14 text-right bg-transparent text-white font-bold focus:outline-none tabular-nums"
                  />
                </label>

                <label className="flex items-center justify-between gap-1.5 bg-zinc-900 rounded-lg px-2 py-1 border border-zinc-800 text-[10px]">
                  <span className="text-zinc-400 font-semibold">To (s)</span>
                  <input
                    type="number"
                    min={Math.min(safeTimelineSec, seg.videoStartSec + 1)}
                    max={safeTimelineSec}
                    step={1}
                    data-testid={`${testIdPrefix}-seg-end-${idx}`}
                    value={seg.videoEndSec}
                    onChange={(e) =>
                      updateSegmentBounds(idx, seg.videoStartSec, Number(e.target.value))
                    }
                    className="w-14 text-right bg-transparent text-white font-bold focus:outline-none tabular-nums"
                  />
                </label>
              </div>
            </div>
          ))}
        </div>
      )}

      {editingSegmentIdx !== null && (
        <MusicSelectorModal
          isOpen={editingSegmentIdx !== null}
          currentSong={
            typeof editingSegmentIdx === 'number' && segments[editingSegmentIdx]
              ? segments[editingSegmentIdx].song
              : null
          }
          initialDuration={Math.min(30, safeTimelineSec)}
          onClose={() => setEditingSegmentIdx(null)}
          onSelectMusic={handleSelectSongForSegment}
        />
      )}
    </div>
  );
};
