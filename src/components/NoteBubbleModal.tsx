import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MusicTrack, ProfileNote, ProfileNoteMusicTrack, User } from '../types/index.ts';
import { api } from '../services/api.ts';
import { INDIAN_MUSIC_CATALOG, resolveProxiedMusicUrl } from '../utils/musicLibrary.ts';
import {
  DEFAULT_AUDIO_COVER_DATA_URI,
  matchesMusicSearchQuery,
  normalizeMusicSearchQuery
} from '../utils/socialLogic.ts';
import { isSingleMusicTrack, sanitizeDisplaySongTitle } from '../utils/ytMusicCatalog.ts';
import {
  clearProfileNote,
  createProfileNote,
  saveProfileNote,
  setAllActiveNotesCache
} from '../utils/superAppFeatures.ts';

interface NoteBubbleModalProps {
  currentUser: User;
  existingNote?: ProfileNote | null;
  onClose: () => void;
  onUpdated: (activeNotes: Record<string, ProfileNote>) => void;
  onShowToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const MOODS = ['✨', '🎧', '🔥', '☕', '🚀', '😎', '🎬', '💡'];

function formatSec(sec?: number): string {
  const safe = Number.isFinite(sec) && (sec || 0) > 0 ? Math.floor(sec || 0) : 0;
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function toNoteMusicTrack(t: MusicTrack): ProfileNoteMusicTrack {
  const resolvedUrl =
    t.url && t.url.startsWith('nova-ref://')
      ? resolveProxiedMusicUrl(t.url, t.title, t.artist) || t.url
      : t.url;
  return {
    id: t.id,
    title: sanitizeDisplaySongTitle(t.title),
    artist: t.artist || 'Artist',
    url: resolvedUrl,
    cover: t.cover || DEFAULT_AUDIO_COVER_DATA_URI,
    duration: t.totalDuration || t.duration,
    isFullSong: Boolean(t.isFullSong)
  };
}

export const NoteBubbleModal: React.FC<NoteBubbleModalProps> = ({
  currentUser,
  existingNote,
  onClose,
  onUpdated,
  onShowToast
}) => {
  const [text, setText] = useState(existingNote?.text || '');
  const [mood, setMood] = useState(existingNote?.moodEmoji || '🎧');
  const [selectedTrack, setSelectedTrack] = useState<ProfileNoteMusicTrack | null>(
    existingNote?.musicTrack || null
  );
  const [songQuery, setSongQuery] = useState('');
  const [feedTracks, setFeedTracks] = useState<MusicTrack[]>([]);
  const [liveResults, setLiveResults] = useState<MusicTrack[]>([]);
  const [searching, setSearching] = useState(false);
  const [previewPlayingId, setPreviewPlayingId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const stopPreview = () => {
    if (audioRef.current) {
      try {
        audioRef.current.pause();
        audioRef.current.src = '';
      } catch {}
      audioRef.current = null;
    }
    setPreviewPlayingId(null);
  };

  useEffect(() => {
    let active = true;
    api
      .getMusifyFeed({ limit: 48 })
      .then((res) => {
        if (!active) return;
        const clean = (res.tracks || [])
          .filter((t) => isSingleMusicTrack(t))
          .map((t) => ({
            ...t,
            title: sanitizeDisplaySongTitle(t.title),
            cover: t.cover || DEFAULT_AUDIO_COVER_DATA_URI
          }));
        setFeedTracks(clean);
      })
      .catch(() => {});
    return () => {
      active = false;
      stopPreview();
    };
  }, []);

  useEffect(() => {
    const q = songQuery.trim();
    if (q.length < 2) {
      setLiveResults([]);
      setSearching(false);
      return;
    }
    let active = true;
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const normQ = normalizeMusicSearchQuery(q);
        const [live, cat] = await Promise.all([
          api.searchMusic(normQ, 1).catch(() => []),
          api.getMusicCatalog({ q: normQ, limit: 36 }).catch(() => ({ tracks: [] as MusicTrack[] }))
        ]);
        if (!active) return;
        const combined = [...live, ...(cat.tracks || [])]
          .filter((t) => isSingleMusicTrack(t))
          .map((t) => ({
            ...t,
            title: sanitizeDisplaySongTitle(t.title),
            cover: t.cover || DEFAULT_AUDIO_COVER_DATA_URI
          }));
        const seen = new Set<string>();
        const deduped: MusicTrack[] = [];
        for (const item of combined) {
          const key = `${item.title.toLowerCase()}__${(item.artist || '').toLowerCase()}`;
          if (seen.has(item.id) || seen.has(key)) continue;
          seen.add(item.id);
          seen.add(key);
          deduped.push(item);
        }
        setLiveResults(deduped);
      } finally {
        if (active) setSearching(false);
      }
    }, 260);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [songQuery]);

  const songPool = useMemo(() => {
    const q = songQuery.trim();
    const list: MusicTrack[] = [];
    const seenIds = new Set<string>();
    const seenKeys = new Set<string>();
    const pushClean = (t: MusicTrack) => {
      if (!isSingleMusicTrack(t)) return;
      const cleanTitle = sanitizeDisplaySongTitle(t.title);
      const key = `${cleanTitle.toLowerCase()}__${(t.artist || '').toLowerCase()}`;
      if (seenIds.has(t.id) || seenKeys.has(key)) return;
      seenIds.add(t.id);
      seenKeys.add(key);
      list.push({
        ...t,
        title: cleanTitle,
        cover: t.cover || DEFAULT_AUDIO_COVER_DATA_URI
      });
    };

    if (q.length >= 2) {
      liveResults.forEach(pushClean);
    }
    feedTracks.forEach((t) => {
      if (!q || matchesMusicSearchQuery(t, q)) pushClean(t);
    });
    for (const t of INDIAN_MUSIC_CATALOG) {
      if (list.length >= 60) break;
      if (!q || matchesMusicSearchQuery(t, q)) pushClean(t);
    }
    return list.slice(0, 48);
  }, [songQuery, liveResults, feedTracks]);

  const handleTogglePreview = (track: { id: string; title: string; artist: string; url: string }) => {
    if (previewPlayingId === track.id) {
      stopPreview();
      return;
    }
    stopPreview();
    const src = resolveProxiedMusicUrl(track.url, track.title, track.artist) || track.url;
    if (!src) {
      onShowToast('Preview unavailable for this track', 'info');
      return;
    }
    const audio = new Audio(src);
    audio.preload = 'auto';
    audioRef.current = audio;
    setPreviewPlayingId(track.id);
    audio.onended = () => {
      if (audioRef.current === audio) setPreviewPlayingId(null);
    };
    audio.onerror = () => {
      if (audioRef.current === audio) {
        setPreviewPlayingId(null);
        onShowToast('Could not stream preview — pick another track or attach directly.', 'info');
      }
    };
    audio.play().catch(() => {
      if (audioRef.current === audio) setPreviewPlayingId(null);
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const noteBody = text.trim() || (selectedTrack ? `Listening to ${selectedTrack.title}` : '');
    if (!noteBody) {
      onShowToast('Write a short thought or attach a song first', 'info');
      return;
    }
    stopPreview();
    const localNote = createProfileNote(
      currentUser.uid,
      noteBody,
      mood,
      selectedTrack ? undefined : existingNote?.musicLabel,
      Date.now(),
      selectedTrack || undefined
    );
    let updated = saveProfileNote(localNote);
    onUpdated(updated);
    try {
      const serverRes = await api.upsertNote({
        uid: currentUser.uid,
        text: localNote.text,
        moodEmoji: localNote.moodEmoji,
        musicLabel: localNote.musicLabel,
        musicTrack: localNote.musicTrack
      });
      if (serverRes?.notes) {
        updated = setAllActiveNotesCache(serverRes.notes);
        onUpdated(updated);
      }
      onShowToast('Note shared for 24h!', 'success');
    } catch {
      onShowToast('Note saved locally (will sync when online).', 'info');
    }
    onClose();
  };

  const handleClear = async () => {
    stopPreview();
    let updated = clearProfileNote(currentUser.uid);
    onUpdated(updated);
    try {
      const serverNotes = await api.deleteNote(currentUser.uid);
      if (serverNotes) {
        updated = setAllActiveNotesCache(serverNotes);
        onUpdated(updated);
      }
    } catch {
      // Keep local clear
    }
    onShowToast('Note removed', 'info');
    onClose();
  };

  const handleClose = () => {
    stopPreview();
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
      onClick={handleClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="New 24 hour note"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md max-h-[92dvh] flex flex-col rounded-3xl bg-white dark:bg-[#121318] border border-zinc-200 dark:border-zinc-800 shadow-2xl overflow-hidden"
        data-testid="note-bubble-modal"
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800 shrink-0">
          <h3 className="text-sm font-bold text-zinc-900 dark:text-white">New 24h Note</h3>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close note modal"
            className="w-8 h-8 rounded-full hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-500 dark:text-zinc-400 flex items-center justify-center cursor-pointer"
          >
            <i className="fa-solid fa-xmark"></i>
          </button>
        </div>

        <form onSubmit={handleSave} className="p-4 sm:p-5 space-y-3.5 overflow-y-auto flex-1">
          {/* Live Note Preview Card */}
          <div className="flex items-center gap-3 p-3 rounded-2xl bg-zinc-100/90 dark:bg-zinc-900/90 border border-zinc-200/80 dark:border-zinc-800">
            <img
              src={currentUser.avatar}
              alt={currentUser.fullName}
              className="w-12 h-12 rounded-full object-cover ring-2 ring-emerald-500/50 shrink-0"
            />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-zinc-900 dark:text-white break-words">
                {mood} {text.trim() || (selectedTrack ? `Listening to ${selectedTrack.title}` : 'Share a quick thought...')}
              </p>
              {selectedTrack ? (
                <div className="flex items-center gap-1.5 mt-1 text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold truncate">
                  <i className="fa-solid fa-music text-[10px] shrink-0"></i>
                  <span className="truncate">
                    {selectedTrack.title} — {selectedTrack.artist}
                  </span>
                </div>
              ) : (
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                  Pick a full song below to play on your profile
                </p>
              )}
            </div>
          </div>

          {/* Mood Row */}
          <div className="flex items-center justify-between gap-1">
            {MOODS.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMood(m)}
                aria-label={`Select mood ${m}`}
                className={`w-9 h-9 rounded-xl text-base flex items-center justify-center transition-all cursor-pointer ${
                  mood === m
                    ? 'bg-zinc-900 dark:bg-white scale-110 shadow-sm'
                    : 'bg-zinc-100 dark:bg-zinc-800/80 hover:bg-zinc-200 dark:hover:bg-zinc-700'
                }`}
              >
                {m}
              </button>
            ))}
          </div>

          {/* Thought Input */}
          <div>
            <input
              type="text"
              maxLength={60}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="What's on your mind? (max 60 chars)"
              data-testid="note-text-input"
              className="w-full rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 px-3.5 py-2.5 text-sm text-zinc-900 dark:text-white placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              autoFocus
            />
            <p className="text-[10px] text-right text-zinc-400 mt-1 tabular-nums">{text.length}/60</p>
          </div>

          {/* Attached Song Pill Card */}
          {selectedTrack && (
            <div
              data-testid="note-selected-song-card"
              className="flex items-center gap-2.5 p-2.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/35"
            >
              <img
                src={selectedTrack.cover || DEFAULT_AUDIO_COVER_DATA_URI}
                alt={selectedTrack.title}
                onError={(e) => {
                  e.currentTarget.src = DEFAULT_AUDIO_COVER_DATA_URI;
                }}
                className="w-10 h-10 rounded-xl object-cover shrink-0 bg-zinc-900"
              />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-zinc-950 dark:text-white truncate">
                  {selectedTrack.title}
                </p>
                <p className="text-[11px] text-emerald-700 dark:text-emerald-300 truncate">
                  {selectedTrack.artist}
                  {selectedTrack.duration ? ` · ${formatSec(selectedTrack.duration)}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleTogglePreview(selectedTrack)}
                aria-label={previewPlayingId === selectedTrack.id ? 'Pause attached song' : 'Play attached song'}
                className="w-8 h-8 rounded-full bg-emerald-600 text-white flex items-center justify-center text-xs shrink-0 cursor-pointer"
              >
                <i className={`fa-solid ${previewPlayingId === selectedTrack.id ? 'fa-pause' : 'fa-play ml-0.5'}`}></i>
              </button>
              <button
                type="button"
                onClick={() => setSelectedTrack(null)}
                aria-label="Remove attached song"
                className="w-8 h-8 rounded-full bg-rose-500/15 text-rose-500 hover:bg-rose-500/25 flex items-center justify-center text-xs shrink-0 cursor-pointer"
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>
          )}

          {/* Searchable, Playable Full Song Catalog Picker */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                Attach Song from NOVA Music
              </span>
              <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold">
                Tap ▶ to preview
              </span>
            </div>

            <div className="relative">
              <i
                className={`fa-solid ${
                  searching ? 'fa-spinner fa-spin text-emerald-500' : 'fa-magnifying-glass text-zinc-400'
                } absolute left-3 top-1/2 -translate-y-1/2 text-xs`}
              ></i>
              <input
                type="text"
                data-testid="note-song-search-input"
                value={songQuery}
                onChange={(e) => setSongQuery(e.target.value)}
                placeholder="Search Bollywood, Hollywood, Punjabi, Lo-Fi..."
                className="w-full rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 pl-9 pr-8 py-2 text-xs text-zinc-900 dark:text-white placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
              {songQuery && (
                <button
                  type="button"
                  onClick={() => setSongQuery('')}
                  aria-label="Clear song search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600 cursor-pointer"
                >
                  <i className="fa-solid fa-xmark text-xs"></i>
                </button>
              )}
            </div>

            <div
              data-testid="note-song-list"
              className="max-h-52 overflow-y-auto rounded-2xl border border-zinc-200 dark:border-zinc-800 divide-y divide-zinc-200/70 dark:divide-zinc-800/80 bg-zinc-50 dark:bg-[#0d0e13]"
            >
              {songPool.length === 0 ? (
                <div className="py-6 text-center text-xs text-zinc-500">
                  {searching ? 'Searching songs...' : 'No matching songs found. Try another keyword.'}
                </div>
              ) : (
                songPool.map((track) => {
                  const isAttached = selectedTrack?.id === track.id;
                  const isPlaying = previewPlayingId === track.id;
                  return (
                    <div
                      key={track.id}
                      className={`flex items-center gap-2.5 px-2.5 py-2 transition-colors ${
                        isAttached ? 'bg-emerald-500/10' : 'hover:bg-zinc-100 dark:hover:bg-white/[0.04]'
                      }`}
                    >
                      <img
                        src={track.cover || DEFAULT_AUDIO_COVER_DATA_URI}
                        alt={track.title}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          e.currentTarget.src = DEFAULT_AUDIO_COVER_DATA_URI;
                        }}
                        className="w-9 h-9 rounded-lg object-cover shrink-0 bg-zinc-900"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-zinc-950 dark:text-white truncate">
                          {track.title}
                        </p>
                        <p className="text-[10px] text-zinc-500 dark:text-zinc-400 truncate">
                          {track.artist}
                          {track.duration ? ` · ${formatSec(track.duration)}` : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        data-testid={`note-song-play-btn-${track.id}`}
                        onClick={() => handleTogglePreview(track)}
                        aria-label={isPlaying ? `Pause ${track.title}` : `Preview ${track.title}`}
                        className={`w-8 h-8 rounded-full flex items-center justify-center text-[11px] shrink-0 cursor-pointer transition-colors ${
                          isPlaying
                            ? 'bg-emerald-600 text-white'
                            : 'bg-zinc-200 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-300 dark:hover:bg-zinc-700'
                        }`}
                      >
                        <i className={`fa-solid ${isPlaying ? 'fa-pause' : 'fa-play ml-0.5'}`}></i>
                      </button>
                      <button
                        type="button"
                        data-testid={`note-song-attach-btn-${track.id}`}
                        onClick={() => setSelectedTrack(isAttached ? null : toNoteMusicTrack(track))}
                        className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold shrink-0 cursor-pointer transition-colors ${
                          isAttached
                            ? 'bg-emerald-600 text-white'
                            : 'bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 hover:opacity-90'
                        }`}
                      >
                        {isAttached ? 'Selected ✓' : 'Select'}
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 pt-1 shrink-0">
            {existingNote && (
              <button
                type="button"
                onClick={handleClear}
                className="px-3.5 py-2.5 rounded-xl bg-rose-500/10 text-rose-500 text-xs font-bold hover:bg-rose-500/20 cursor-pointer"
              >
                Clear
              </button>
            )}
            <button
              type="submit"
              data-testid="note-save-btn"
              className="flex-1 py-2.5 rounded-xl bg-zinc-950 dark:bg-white text-white dark:text-zinc-950 text-xs font-bold hover:opacity-90 transition-opacity cursor-pointer"
            >
              Share Note
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
