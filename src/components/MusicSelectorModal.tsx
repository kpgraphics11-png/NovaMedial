import React, { useState, useRef, useEffect } from 'react';
import { MusicTrack } from '../types/index.ts';
import { INDIAN_MUSIC_CATALOG, resolveProxiedMusicUrl } from '../utils/musicLibrary.ts';
import { api } from '../services/api.ts';
import { clampAudioSnippetBounds, DEFAULT_AUDIO_COVER_DATA_URI, formatAttachedSongLabel, formatMusicTime, isFullLengthTrack, matchesArtistFilter, matchesMusicSearchQuery, normalizeMusicSearchQuery } from '../utils/socialLogic.ts';
import { isSingleMusicTrack, sanitizeDisplaySongTitle } from '../utils/ytMusicCatalog.ts';
import { useBackInterceptor } from '../utils/backNavigation.ts';

interface MusicSelectorModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectMusic: (song: {
    id: string;
    title: string;
    artist: string;
    genre: string;
    url: string;
    cover: string;
    coverUrl?: string;
    snippetStart: number;
    snippetEnd: number;
    duration: number;
    totalDuration: number;
    isFullSong: boolean;
    startTime: number;
  }) => void;
  currentSong?: {
    id?: string;
    title: string;
    artist?: string;
    genre?: string;
    cover?: string;
    coverUrl?: string;
    url: string;
    duration?: number;
    totalDuration?: number;
    isFullSong?: boolean;
    startTime?: number;
    snippetStart?: number;
    snippetEnd?: number;
  } | null;
  initialDuration?: number;
  initialIsFullSong?: boolean;
}

const FEATURED_ARTISTS = [
  'Phonk',
  'Aura Farming',
  'Brazilian Phonk',
  'Montagem',
  'Arijit Singh',
  'Diljit Dosanjh',
  'Karan Aujla',
  'Sidhu Moose Wala',
  'Talwiinder',
  'Hanumankind',
  'Shubh',
  'AP Dhillon',
  'Masoom Sharma',
  'Dhanda Nyoliwala',
  'Sapna Choudhary',
  'Renuka Panwar',
  'Raju Punjabi',
  'Gulzaar Chhaniwala',
  'Pranjal Dahiya',
  'Anirudh Ravichander',
  'Devi Sri Prasad',
  'Thaman S',
  'King',
  'Mitraz',
  'Anuv Jain',
  'Honey Singh',
  'Badshah',
  'Atif Aslam',
  'Sonu Nigam',
  'Sunidhi Chauhan',
  'Shreya Ghoshal',
  'KK',
  'Mohit Chauhan',
  'B Praak',
  'Jasleen Royal',
  'Neha Kakkar',
  'Guru Randhawa',
  'Jass Manak',
  'Darshan Raval',
  'Armaan Malik',
  'Sachet-Parampara',
  'Harrdy Sandhu',
  'Ammy Virk',
  'Gippy Grewal',
  'Satinder Sartaaj',
  'Rahat Fateh Ali Khan',
  'Kumar Sanu',
  'Shaan',
  'Mika Singh',
  'Karan Randhawa',
  'Emiway Bantai',
  'Paradox',
  'Raftaar',
  'KR$NA',
  'Seedhe Maut',
  'MC STAN',
  'DIVINE',
  'Ikka',
  'Millind Gaba',
  'Baani Sandhu',
  'J Star',
  'Gurnam Bhullar',
  'Jassie Gill',
  'Dhvani Bhanushali',
  'Pawan Singh',
  'Khesari Lal Yadav',
  'The Weeknd',
  'Billie Eilish',
  'Ed Sheeran',
  'Taylor Swift',
  'Sabrina Carpenter',
  'Alan Walker',
  'Bruno Mars',
  'Imagine Dragons',
  'Coldplay',
  'Dua Lipa',
  'Justin Bieber',
  'Eminem',
  'Ariana Grande',
  'Charlie Puth',
  'Maroon 5',
  'Linkin Park',
  'Hans Zimmer',
  'Kordhell',
  'DVRST',
  'INTERWORLD',
  'Hensonn',
  'MoonDeity',
  'SXMPRA'
];

const WAVEFORM_BARS = [
  38, 62, 48, 84, 70, 42, 92, 66, 54, 78,
  96, 60, 45, 88, 72, 58, 94, 80, 50, 74,
  90, 64, 46, 82, 68, 52, 86, 62, 44, 56
];

const COVER_GRADIENTS = [
  'from-purple-600 via-fuchsia-600 to-pink-500',
  'from-indigo-600 via-blue-600 to-cyan-500',
  'from-rose-600 via-pink-600 to-amber-500',
  'from-emerald-600 via-teal-600 to-cyan-500',
  'from-violet-600 via-purple-600 to-indigo-600',
  'from-amber-500 via-orange-600 to-rose-600'
];

function getTrackGradient(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return COVER_GRADIENTS[hash % COVER_GRADIENTS.length];
}

// Guaranteed visible album cover template card with instant fallback if remote artwork fails
const SongCoverThumb: React.FC<{
  cover?: string;
  title: string;
  artist: string;
  isPlaying?: boolean;
  sizeClass?: string;
}> = ({ cover, title, artist, isPlaying = false, sizeClass = 'w-12 h-12' }) => {
  const [imgFailed, setImgFailed] = useState(false);
  const gradient = getTrackGradient(`${title}_${artist}`);

  return (
    <div
      data-testid="song-cover-template"
      className={`relative ${sizeClass} rounded-xl overflow-hidden flex-shrink-0 shadow-md ring-1 ring-white/15 bg-gradient-to-br ${gradient} flex items-center justify-center`}
    >
      {cover && !imgFailed ? (
        <img
          src={cover}
          alt={`${title} artwork`}
          loading="lazy"
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <div className="w-full h-full flex flex-col items-center justify-center text-white p-1">
          <div className="w-6 h-6 rounded-full bg-black/30 border border-white/30 flex items-center justify-center">
            <i className="fa-solid fa-compact-disc text-xs animate-spin" style={{ animationDuration: '6s' }}></i>
          </div>
          <span className="text-[7px] font-black uppercase tracking-wider mt-0.5 line-clamp-1">
            {artist.slice(0, 6)}
          </span>
        </div>
      )}

      {/* Subtle vinyl badge in corner so template always reads clearly as a music card */}
      <span className="absolute bottom-0.5 right-0.5 w-3.5 h-3.5 rounded-full bg-black/70 text-white flex items-center justify-center text-[7px] ring-1 ring-white/25">
        <i className="fa-solid fa-music"></i>
      </span>

      {isPlaying && (
        <div className="absolute inset-0 bg-black/60 flex items-center justify-center">
          <div className="flex items-end gap-0.5 h-3.5">
            <span className="w-1 bg-purple-400 rounded animate-bounce" style={{ height: '60%' }}></span>
            <span className="w-1 bg-pink-400 rounded animate-bounce" style={{ height: '100%', animationDelay: '0.15s' }}></span>
            <span className="w-1 bg-amber-400 rounded animate-bounce" style={{ height: '80%', animationDelay: '0.3s' }}></span>
          </div>
        </div>
      )}
    </div>
  );
};

export const MusicSelectorModal: React.FC<MusicSelectorModalProps> = ({
  isOpen,
  onClose,
  onSelectMusic,
  currentSong,
  initialDuration,
  initialIsFullSong = false
}) => {
  const catalogMatch = currentSong
    ? INDIAN_MUSIC_CATALOG.find(
        (t) =>
          (currentSong.id && t.id === currentSong.id) ||
          (currentSong.url && t.url === currentSong.url) ||
          t.title.toLowerCase() === currentSong.title.toLowerCase()
      )
    : undefined;

  const customCurrentTrack: MusicTrack | null =
    currentSong && !catalogMatch
      ? {
          id: currentSong.id || `selected_${Date.now()}`,
          title: currentSong.title,
          artist: currentSong.artist || 'Music Track',
          genre: currentSong.genre || 'bollywood',
          cover: currentSong.coverUrl || currentSong.cover || DEFAULT_AUDIO_COVER_DATA_URI,
          coverUrl: currentSong.coverUrl || currentSong.cover || DEFAULT_AUDIO_COVER_DATA_URI,
          url: currentSong.url,
          duration: Math.max(10, Math.floor(currentSong.totalDuration || currentSong.duration || 180)),
          totalDuration: Math.max(10, Math.floor(currentSong.totalDuration || currentSong.duration || 180)),
          isFullSong: Boolean(currentSong.isFullSong),
          snippetStart: currentSong.snippetStart ?? currentSong.startTime ?? 0,
          snippetEnd: currentSong.snippetEnd
        }
      : null;

  const [catalog, setCatalog] = useState<MusicTrack[]>(() =>
    customCurrentTrack ? [customCurrentTrack, ...INDIAN_MUSIC_CATALOG] : INDIAN_MUSIC_CATALOG
  );
  const [liveResults, setLiveResults] = useState<MusicTrack[]>([]);
  const [liveFeedTracks, setLiveFeedTracks] = useState<MusicTrack[]>([]);
  const [livePage, setLivePage] = useState<number>(1);
  const [liveHasMore, setLiveHasMore] = useState<boolean>(false);
  const [isLoadingMoreLive, setIsLoadingMoreLive] = useState<boolean>(false);
  const [serverTracks, setServerTracks] = useState<MusicTrack[]>([]);
  const [serverTotalTracks, setServerTotalTracks] = useState<number>(INDIAN_MUSIC_CATALOG.length);
  const [serverFilteredTotal, setServerFilteredTotal] = useState<number>(INDIAN_MUSIC_CATALOG.length);
  const [serverHasMore, setServerHasMore] = useState<boolean>(false);
  const [isLoadingMoreCatalog, setIsLoadingMoreCatalog] = useState<boolean>(false);
  const [isSearchingOnline, setIsSearchingOnline] = useState(false);
  const [isUploadingAudio, setIsUploadingAudio] = useState(false);
  const [audioPlayStatus, setAudioPlayStatus] = useState<'idle' | 'playing' | 'error'>('idle');
  const [selectedGenre, setSelectedGenre] = useState<'all' | 'phonk' | 'haryanvi' | 'birthday' | 'bollywood' | 'hollywood' | 'punjabi' | 'south' | 'indie' | 'retro' | 'sufi' | 'hiphop' | 'regional' | 'custom'>('all');
  const [selectedArtist, setSelectedArtist] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [activePlayingId, setActivePlayingId] = useState<string | null>(null);
  const [playbackCurrentSec, setPlaybackCurrentSec] = useState<number>(0);
  const [visibleLimit, setVisibleLimit] = useState<number>(120);

  // Full screen music browser toggle (defaults to full screen on phones < 640px)
  const [isFullScreen, setIsFullScreen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : true
  );
  const [showTrimPanel, setShowTrimPanel] = useState<boolean>(true);

  const initialMatched = catalogMatch || customCurrentTrack || INDIAN_MUSIC_CATALOG[0];
  const [selectedTrack, setSelectedTrack] = useState<MusicTrack | null>(initialMatched);

  const matchedTotal = Math.max(
    10,
    Math.floor(currentSong?.totalDuration ?? initialMatched?.totalDuration ?? initialMatched?.duration ?? 180)
  );
  const initialFullMode = Boolean(
    currentSong
      ? currentSong.isFullSong ||
        (currentSong.totalDuration && (currentSong.duration || 0) >= currentSong.totalDuration - 1)
      : initialIsFullSong
  );
  const [isFullSongMode, setIsFullSongMode] = useState<boolean>(initialFullMode);

  const initialStart = initialFullMode
    ? 0
    : Math.max(
        0,
        Math.floor(currentSong?.snippetStart ?? currentSong?.startTime ?? initialMatched?.snippetStart ?? 0)
      );
  const initialLen = initialFullMode
    ? matchedTotal
    : Math.max(5, Math.min(matchedTotal, Math.floor(currentSong?.duration ?? initialDuration ?? 15)));
  const initialEnd = initialFullMode
    ? matchedTotal
    : Math.min(
        matchedTotal,
        Math.max(initialStart + 5, Math.floor(currentSong?.snippetEnd ?? initialStart + initialLen))
      );

  const [startSec, setStartSec] = useState<number>(initialStart);
  const [endSec, setEndSec] = useState<number>(Math.min(matchedTotal, initialEnd));

  const preferredDurationRef = useRef<number>(initialLen);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const snippetBoundsRef = useRef({ start: initialStart, end: initialEnd, full: initialFullMode });

  useBackInterceptor(isOpen, () => {
    if (audioRef.current) {
      try {
        audioRef.current.pause();
        audioRef.current.src = '';
      } catch {}
      audioRef.current = null;
    }
    setActivePlayingId(null);
    onClose();
  });

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, []);

  const trackTotalDuration = Math.max(
    10,
    Math.floor(selectedTrack?.totalDuration || selectedTrack?.duration || 180)
  );
  const clamped = isFullSongMode
    ? {
        start: 0,
        end: trackTotalDuration,
        duration: trackTotalDuration,
        maxStart: Math.max(0, trackTotalDuration - 5)
      }
    : clampAudioSnippetBounds(startSec, endSec, trackTotalDuration, 5, 1800);

  useEffect(() => {
    snippetBoundsRef.current = { start: clamped.start, end: clamped.end, full: isFullSongMode };
  }, [clamped.start, clamped.end, isFullSongMode]);

  // Load paginated 26,000+ original song catalog from server (instant cache + filter by genre/artist/query)
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    const trimmedQ = searchQuery.trim();
    const delayMs = trimmedQ.length > 0 ? 220 : 0;

    const timer = setTimeout(async () => {
      try {
        const res = await api.getMusicCatalog({
          genre: selectedGenre === 'custom' ? 'all' : selectedGenre,
          artist: selectedArtist,
          q: trimmedQ ? normalizeMusicSearchQuery(trimmedQ) : '',
          offset: 0,
          limit: 120
        });
        if (cancelled) return;
        const normalized: MusicTrack[] = (res.tracks || [])
          .filter((t: any) => isSingleMusicTrack(t))
          .map((t: any) => ({
            ...t,
            title: sanitizeDisplaySongTitle(t.title),
            cover: t.cover || DEFAULT_AUDIO_COVER_DATA_URI
          }));
        if (normalized.length > 0 || res.totalTracks > 0) {
          setServerTracks(normalized);
          setServerTotalTracks(res.totalTracks || INDIAN_MUSIC_CATALOG.length);
          setServerFilteredTotal(res.filteredTotal ?? normalized.length);
          setServerHasMore(Boolean(res.hasMore));
        }
      } catch {
        // Keep local INDIAN_MUSIC_CATALOG fallback intact when offline
      }
    }, delayMs);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isOpen, selectedGenre, selectedArtist, searchQuery]);

  // Load live trending feed when modal opens with empty query so full live library is ready immediately
  useEffect(() => {
    if (!isOpen) return;
    if (searchQuery.trim().length >= 2 || selectedArtist.trim().length >= 2) return;
    let cancelled = false;
    (async () => {
      try {
        const feed = await api.getMusifyFeed({
          genre: selectedGenre === 'custom' ? 'all' : selectedGenre,
          limit: 72
        });
        if (cancelled) return;
        const normalized: MusicTrack[] = (feed.tracks || [])
          .filter((t: any) => isSingleMusicTrack(t))
          .map((t: any) => ({
            ...t,
            title: sanitizeDisplaySongTitle(t.title),
            cover: t.cover || DEFAULT_AUDIO_COVER_DATA_URI
          }));
        setLiveFeedTracks(normalized);
        if (feed.totalCatalog > 0) {
          setServerTotalTracks(prev => Math.max(prev, feed.totalCatalog));
        }
      } catch {
        // Keep catalog intact when offline
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isOpen, selectedGenre, searchQuery, selectedArtist]);

  // Live online search across full-length Indian, Punjabi, Haryanvi, Tollywood & global tracks
  useEffect(() => {
    const q = (searchQuery.trim() || selectedArtist.trim());
    if (q.length < 2) {
      setLiveResults([]);
      setLivePage(1);
      setLiveHasMore(false);
      setIsSearchingOnline(false);
      return;
    }

    setIsSearchingOnline(true);
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const fetched = await api.searchMusic(normalizeMusicSearchQuery(q), 1);
        if (!cancelled) {
          const normalized = fetched
            .filter((t: any) => isSingleMusicTrack(t))
            .map((t: any) => ({
              ...t,
              title: sanitizeDisplaySongTitle(t.title),
              cover: t.cover || DEFAULT_AUDIO_COVER_DATA_URI
            }));
          setLiveResults(normalized);
          setLivePage(1);
          setLiveHasMore(normalized.length >= 15);
        }
      } catch {
        if (!cancelled) {
          setLiveResults([]);
          setLiveHasMore(false);
        }
      } finally {
        if (!cancelled) setIsSearchingOnline(false);
      }
    }, 260);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchQuery, selectedArtist]);

  useEffect(() => {
    setVisibleLimit(120);
  }, [searchQuery, selectedArtist, selectedGenre]);

  if (!isOpen) return null;

  // Combine custom uploaded tracks + live songs + server 26,000+ catalog + curated local catalog cleanly without duplicates
  const isActivelySearching = searchQuery.trim().length >= 2 || selectedArtist.trim().length >= 2;
  const combinedTracks: MusicTrack[] = [];
  const seenKeys = new Set<string>();
  const seenIds = new Set<string>();
  const liveIdSet = new Set<string>();
  const pushUniqueTrack = (track: MusicTrack, isLiveSource: boolean = false) => {
    const key = `${track.title.toLowerCase()}__${track.artist.toLowerCase()}`;
    if (seenIds.has(track.id) || seenKeys.has(key)) return;
    seenIds.add(track.id);
    seenKeys.add(key);
    if (isLiveSource || track.id.startsWith('nm_') || String(track.url || '').startsWith('nova-ref://')) {
      liveIdSet.add(track.id);
    }
    combinedTracks.push(track);
  };

  for (const t of catalog) {
    if (t.genre === 'custom' || t.id.startsWith('selected_') || t.id.startsWith('custom_')) {
      pushUniqueTrack(t);
    }
  }
  if (isActivelySearching && liveResults.length > 0) {
    for (const t of liveResults) {
      pushUniqueTrack(t, true);
    }
  } else if (!isActivelySearching && liveFeedTracks.length > 0) {
    for (const t of liveFeedTracks) {
      pushUniqueTrack(t, true);
    }
  }
  for (const t of serverTracks) {
    pushUniqueTrack(t);
  }
  for (const t of catalog) {
    pushUniqueTrack(t);
  }

  const handleLoadMoreTracks = async () => {
    setVisibleLimit(v => v + 150);
    const activeQ = (searchQuery.trim() || selectedArtist.trim());
    const tasks: Promise<void>[] = [];

    if (activeQ.length >= 2 && liveHasMore && !isLoadingMoreLive) {
      setIsLoadingMoreLive(true);
      const nextPage = livePage + 1;
      tasks.push(
        api
          .searchMusic(normalizeMusicSearchQuery(activeQ), nextPage)
          .then((fetched) => {
            const normalized: MusicTrack[] = fetched.map((t: any) => ({
              ...t,
              cover: t.cover || DEFAULT_AUDIO_COVER_DATA_URI
            }));
            if (normalized.length > 0) {
              setLiveResults(prev => {
                const existingIds = new Set(prev.map(x => x.id));
                return [...prev, ...normalized.filter(x => !existingIds.has(x.id))];
              });
            }
            setLivePage(nextPage);
            setLiveHasMore(normalized.length >= 15);
          })
          .catch(() => {
            setLiveHasMore(false);
          })
          .finally(() => {
            setIsLoadingMoreLive(false);
          })
      );
    }

    if (serverHasMore && !isLoadingMoreCatalog) {
      setIsLoadingMoreCatalog(true);
      const trimmedQ = searchQuery.trim();
      tasks.push(
        api
          .getMusicCatalog({
            genre: selectedGenre === 'custom' ? 'all' : selectedGenre,
            artist: selectedArtist,
            q: trimmedQ ? normalizeMusicSearchQuery(trimmedQ) : '',
            offset: serverTracks.length,
            limit: 150
          })
          .then((res) => {
            const normalized: MusicTrack[] = (res.tracks || []).map((t: any) => ({
              ...t,
              cover: t.cover || DEFAULT_AUDIO_COVER_DATA_URI
            }));
            if (normalized.length > 0) {
              setServerTracks(prev => {
                const existingIds = new Set(prev.map(x => x.id));
                return [...prev, ...normalized.filter(x => !existingIds.has(x.id))];
              });
            }
            setServerFilteredTotal(res.filteredTotal ?? serverFilteredTotal);
            setServerHasMore(Boolean(res.hasMore));
          })
          .catch(() => {
            // ignore network error; local slice still expands
          })
          .finally(() => {
            setIsLoadingMoreCatalog(false);
          })
      );
    }

    await Promise.all(tasks);
  };

  const filteredTracks = combinedTracks.filter(track => {
    const isLiveHit = isActivelySearching && liveIdSet.has(track.id);
    if (isLiveHit) {
      // Never hide matching live API results behind strict local genre/substring filters
      return true;
    }
    const matchesGenre =
      selectedGenre === 'all' ||
      (selectedGenre === 'phonk'
        ? track.genre === 'phonk' || /phonk(?!.*phoonk)|aura\s*farming|montagem|automotivo|kordhell|dvrst|interworld|hensonn/i.test(`${track.title} ${track.artist}`)
        : selectedGenre === 'haryanvi'
        ? track.genre === 'haryanvi' || /haryanvi|masoom sharma|dhanda nyoliwala|sapna choudhary|renuka panwar|raju punjabi|gulzaar chhaniwala|pranjal dahiya|52 gaj|khasaa aala/i.test(`${track.title} ${track.artist}`)
        : selectedGenre === 'birthday'
        ? track.genre === 'birthday' || matchesArtistFilter(track, 'Birthday')
        : selectedGenre === 'hollywood'
        ? track.genre === 'hollywood' || track.genre === 'english'
        : selectedGenre === 'sufi'
        ? track.genre === 'sufi' || /bhajan|aarti|chalisa|mantra|sufi|qawwali|devotional/i.test(`${track.title} ${track.artist}`)
        : track.genre === selectedGenre);
    const q = searchQuery.trim();
    const matchesSearch = !q || matchesMusicSearchQuery(track, q);
    const matchesArtist = !selectedArtist || matchesArtistFilter(track, selectedArtist);
    return matchesGenre && matchesSearch && matchesArtist;
  });

  const stopAudio = () => {
    if (audioRef.current) {
      try {
        audioRef.current.pause();
        audioRef.current.src = '';
      } catch {}
      audioRef.current = null;
    }
    setActivePlayingId(null);
    setAudioPlayStatus('idle');
  };

  const playTrackSnippet = (track: MusicTrack, fromSec: number, toSec: number, fullMode: boolean = false) => {
    stopAudio();
    const totalDur = Math.max(10, Math.floor(track.totalDuration || track.duration || 180));
    const range = fullMode
      ? { start: 0, end: totalDur, duration: totalDur, maxStart: Math.max(0, totalDur - 5) }
      : clampAudioSnippetBounds(fromSec, toSec, totalDur, 5, 1800);
    snippetBoundsRef.current = { start: range.start, end: range.end, full: fullMode };
    setPlaybackCurrentSec(range.start);

    const proxyUrl = resolveProxiedMusicUrl(track.url, track.title, track.artist);
    const primaryUrl = track.url.startsWith('nova-ref://') ? (proxyUrl || track.url) : track.url;
    let usedProxy = primaryUrl === proxyUrl;

    const audio = new Audio(primaryUrl);
    audio.preload = 'auto';
    audioRef.current = audio;

    const seekToStart = () => {
      if (audioRef.current !== audio) return;
      try {
        const realDur = audio.duration && isFinite(audio.duration) ? Math.floor(audio.duration) : totalDur;
        if (realDur >= 10 && Math.abs(realDur - (track.duration || 0)) >= 2) {
          setCatalog(prev => prev.map(t => (t.id === track.id ? { ...t, duration: realDur, totalDuration: realDur, isFullSong: isFullLengthTrack(realDur) } : t)));
          setSelectedTrack(prev => (prev && prev.id === track.id ? { ...prev, duration: realDur, totalDuration: realDur, isFullSong: isFullLengthTrack(realDur) } : prev));
          if (snippetBoundsRef.current.full) {
            snippetBoundsRef.current.end = realDur;
            setEndSec(realDur);
          }
        }
        const safeStart = Math.min(snippetBoundsRef.current.start, Math.max(0, realDur - 2));
        if (safeStart > 0) {
          audio.currentTime = safeStart;
        }
      } catch {}
    };

    if (audio.readyState >= 1) {
      seekToStart();
    } else {
      audio.addEventListener('loadedmetadata', seekToStart);
    }

    audio.addEventListener('timeupdate', () => {
      if (audioRef.current !== audio) return;
      setPlaybackCurrentSec(audio.currentTime);
      const { start, end, full } = snippetBoundsRef.current;
      if (!full && audio.currentTime >= end) {
        audio.currentTime = start;
      }
    });

    audio.addEventListener('ended', () => {
      if (audioRef.current !== audio) return;
      audio.currentTime = snippetBoundsRef.current.start;
      audio.play().catch(() => {});
    });

    const tryPlay = () => {
      if (audioRef.current !== audio) return;
      audio.play().then(() => {
        if (audioRef.current === audio) {
          setActivePlayingId(track.id);
          setAudioPlayStatus('playing');
        }
      }).catch(err => {
        if (audioRef.current !== audio) return;
        if (!usedProxy && proxyUrl && proxyUrl !== audio.src) {
          usedProxy = true;
          audio.src = proxyUrl;
          audio.load();
          audio.play().then(() => {
            if (audioRef.current === audio) {
              setActivePlayingId(track.id);
              setAudioPlayStatus('playing');
            }
          }).catch(() => {
            if (audioRef.current === audio) {
              setActivePlayingId(null);
              setAudioPlayStatus('error');
            }
          });
          return;
        }
        console.warn('Playback error:', err);
        setActivePlayingId(null);
        setAudioPlayStatus('error');
      });
    };

    audio.addEventListener('error', () => {
      if (audioRef.current !== audio) return;
      if (!usedProxy && proxyUrl && proxyUrl !== audio.src) {
        usedProxy = true;
        audio.src = proxyUrl;
        audio.load();
        tryPlay();
      } else {
        setActivePlayingId(null);
        setAudioPlayStatus('error');
      }
    });

    tryPlay();
  };

  const selectAndPreviewTrack = (track: MusicTrack, autoPlay: boolean = true) => {
    const total = Math.max(10, Math.floor(track.totalDuration || track.duration || 180));
    const keepFull = isFullSongMode;
    const len = keepFull ? total : Math.min(total, Math.max(5, preferredDurationRef.current || 15));
    const maxStartForLen = Math.max(0, total - len);
    const start = keepFull ? 0 : Math.min(maxStartForLen, track.snippetStart || 0);
    const range = keepFull
      ? { start: 0, end: total, duration: total, maxStart: Math.max(0, total - 5) }
      : clampAudioSnippetBounds(start, start + len, total, 5, 1800);
    setSelectedTrack(track);
    setIsFullSongMode(keepFull);
    setStartSec(range.start);
    setEndSec(range.end);
    if (autoPlay) {
      playTrackSnippet(track, range.start, range.end, keepFull);
    }
  };

  const applyCustomRange = (nextStart: number, nextEnd: number, autoPlay: boolean = true, preserveFullSongFlag: boolean = false) => {
    if (!selectedTrack) return;
    const range = clampAudioSnippetBounds(nextStart, nextEnd, trackTotalDuration, 5, 1800);
    const fullCheck = preserveFullSongFlag && range.start === 0 && range.end >= trackTotalDuration - 1;
    setIsFullSongMode(fullCheck);
    if (!fullCheck) {
      preferredDurationRef.current = range.duration;
    }
    setStartSec(range.start);
    setEndSec(range.end);
    snippetBoundsRef.current = { start: range.start, end: range.end, full: fullCheck };
    setPlaybackCurrentSec(range.start);

    if (activePlayingId === selectedTrack.id && audioRef.current) {
      try {
        audioRef.current.currentTime = range.start;
      } catch {}
    } else if (autoPlay) {
      playTrackSnippet(selectedTrack, range.start, range.end, fullCheck);
    }
  };

  const handleFullSongMode = () => {
    if (!selectedTrack) return;
    setIsFullSongMode(true);
    setStartSec(0);
    setEndSec(trackTotalDuration);
    snippetBoundsRef.current = { start: 0, end: trackTotalDuration, full: true };
    playTrackSnippet(selectedTrack, 0, trackTotalDuration, true);
  };

  const handlePlayToggle = (track: MusicTrack, e: React.MouseEvent) => {
    e.stopPropagation();
    if (activePlayingId === track.id) {
      stopAudio();
    } else {
      const total = Math.max(10, Math.floor(track.totalDuration || track.duration || 180));
      const isSameTrack = selectedTrack?.id === track.id;
      const fullMode = isFullSongMode;
      const desiredLen = isSameTrack
        ? clamped.duration
        : Math.min(total, Math.max(5, preferredDurationRef.current || 15));
      const maxStartForLen = Math.max(0, total - desiredLen);
      const baseStart = fullMode
        ? 0
        : isSameTrack
        ? clamped.start
        : Math.min(maxStartForLen, track.snippetStart || 0);
      const range = fullMode
        ? { start: 0, end: total, duration: total, maxStart: Math.max(0, total - 5) }
        : clampAudioSnippetBounds(baseStart, baseStart + desiredLen, total, 5, 1800);
      setSelectedTrack(track);
      setIsFullSongMode(fullMode);
      setStartSec(range.start);
      setEndSec(range.end);
      playTrackSnippet(track, range.start, range.end, fullMode);
    }
  };

  const handleStartSliderChange = (newStart: number) => {
    const keepLen = isFullSongMode
      ? Math.max(5, trackTotalDuration - Math.floor(newStart))
      : Math.max(5, clamped.duration);
    const targetStart = Math.max(0, Math.min(clamped.maxStart, Math.floor(newStart)));
    const targetEnd = Math.min(trackTotalDuration, targetStart + keepLen);
    applyCustomRange(targetStart, targetEnd, false, isFullSongMode);
  };

  const handleEndSliderChange = (newEnd: number) => {
    const minEnd = Math.min(trackTotalDuration, clamped.start + 5);
    const maxEnd = trackTotalDuration;
    const targetEnd = Math.max(minEnd, Math.min(maxEnd, Math.floor(newEnd)));
    applyCustomRange(clamped.start, targetEnd, false);
  };

  const handleDurationPreset = (nextDuration: number) => {
    const safeLen = Math.min(trackTotalDuration, Math.max(5, nextDuration));
    preferredDurationRef.current = safeLen;
    const targetEnd = Math.min(trackTotalDuration, clamped.start + safeLen);
    const adjustedStart = targetEnd - clamped.start < safeLen
      ? Math.max(0, targetEnd - safeLen)
      : clamped.start;
    applyCustomRange(adjustedStart, adjustedStart + Math.min(trackTotalDuration, safeLen), true);
  };

  const handleSectionPreset = (presetStart: number) => {
    const safeStart = Math.max(0, Math.min(Math.max(0, trackTotalDuration - 5), Math.floor(presetStart)));
    if (isFullSongMode) {
      applyCustomRange(safeStart, trackTotalDuration, true, safeStart === 0);
      return;
    }
    const len = Math.max(5, Math.min(trackTotalDuration, preferredDurationRef.current || clamped.duration || 15));
    const safeEnd = Math.min(trackTotalDuration, Math.max(safeStart + 5, safeStart + len));
    applyCustomRange(safeStart, safeEnd, true);
  };

  // Upload Full Song from Phone / Device and persist onto NOVA server
  const handleCustomAudioUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;

    const trackId = 'custom_' + Date.now();
    const fileName = file.name.replace(/\.[^/.]+$/, '');
    const objectUrl = URL.createObjectURL(file);

    const keepFull = isFullSongMode;
    const customTrack: MusicTrack = {
      id: trackId,
      title: fileName || 'Custom Full Song',
      artist: 'Uploaded Device Audio',
      genre: 'custom',
      cover: DEFAULT_AUDIO_COVER_DATA_URI,
      url: objectUrl,
      duration: 180,
      totalDuration: 180,
      isFullSong: true,
      snippetStart: 0,
      snippetEnd: keepFull ? 180 : 15
    };

    // Probe real audio duration immediately so Stories/Reels never get truncated or padded
    try {
      const probe = new Audio(objectUrl);
      probe.preload = 'metadata';
      probe.addEventListener('loadedmetadata', () => {
        if (probe.duration && isFinite(probe.duration) && probe.duration >= 5) {
          const exactDur = Math.min(1800, Math.floor(probe.duration));
          setCatalog(prev =>
            prev.map(t =>
              t.id === trackId
                ? { ...t, duration: exactDur, totalDuration: exactDur, isFullSong: isFullLengthTrack(exactDur) }
                : t
            )
          );
          setSelectedTrack(prev =>
            prev && prev.id === trackId
              ? { ...prev, duration: exactDur, totalDuration: exactDur, isFullSong: isFullLengthTrack(exactDur) }
              : prev
          );
          if (snippetBoundsRef.current.full) {
            snippetBoundsRef.current.end = exactDur;
            setEndSec(exactDur);
          }
        }
      });
    } catch {}

    setCatalog(prev => [customTrack, ...prev]);
    setSelectedTrack(customTrack);
    setSelectedGenre('all');
    setSelectedArtist('');
    setIsFullSongMode(keepFull);
    setStartSec(0);
    setEndSec(keepFull ? 180 : 15);
    playTrackSnippet(customTrack, 0, keepFull ? 180 : 15, keepFull);

    // Persist uploaded file to server so it plays on all devices & reloads
    setIsUploadingAudio(true);
    try {
      const uploaded = await api.uploadAudio(file);
      if (uploaded?.url) {
        setCatalog(prev =>
          prev.map(t => (t.id === trackId ? { ...t, url: uploaded.url } : t))
        );
        setSelectedTrack(prev =>
          prev && prev.id === trackId ? { ...prev, url: uploaded.url } : prev
        );
      }
    } finally {
      setIsUploadingAudio(false);
    }
  };

  const handleConfirm = (overrideTrack?: MusicTrack) => {
    const trackToUse = overrideTrack || selectedTrack;
    if (!trackToUse) return;
    stopAudio();
    const useTotal = Math.max(10, Math.floor(trackToUse.totalDuration || trackToUse.duration || 180));
    const isUsingCurrentSelected = !overrideTrack || overrideTrack.id === selectedTrack?.id;
    const keepFull = isFullSongMode;
    const finalRange = isUsingCurrentSelected
      ? (keepFull
          ? { start: 0, end: useTotal, duration: useTotal }
          : clampAudioSnippetBounds(startSec, endSec, useTotal, 5, 1800))
      : (keepFull
          ? { start: 0, end: useTotal, duration: useTotal }
          : clampAudioSnippetBounds(
              trackToUse.snippetStart || 0,
              (trackToUse.snippetStart || 0) + Math.max(5, preferredDurationRef.current || initialDuration || 15),
              useTotal,
              5,
              1800
            ));

    const resolvedConfirmUrl = trackToUse.url.startsWith('nova-ref://')
      ? (resolveProxiedMusicUrl(trackToUse.url, trackToUse.title, trackToUse.artist) || trackToUse.url)
      : trackToUse.url;

    onSelectMusic({
      id: trackToUse.id,
      title: trackToUse.title,
      artist: trackToUse.artist,
      genre: trackToUse.genre,
      url: resolvedConfirmUrl,
      cover: trackToUse.cover,
      coverUrl: trackToUse.cover,
      snippetStart: finalRange.start,
      snippetEnd: finalRange.end,
      duration: finalRange.duration,
      totalDuration: useTotal,
      isFullSong: keepFull || finalRange.duration >= useTotal - 1,
      startTime: finalRange.start
    });
    onClose();
  };

  const handleRemoveSong = () => {
    stopAudio();
    onSelectMusic(null as any);
    onClose();
  };

  const verseSec = Math.floor(trackTotalDuration * 0.25);
  const hookSec = Math.floor(trackTotalDuration * 0.5);
  const bridgeSec = Math.floor(trackTotalDuration * 0.72);
  const outroSec = Math.max(0, trackTotalDuration - 15);

  return (
    <div
      data-testid="music-selector-modal"
      className={`fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-md animate-fade-in ${
        isFullScreen ? 'p-0' : 'p-2 sm:p-4'
      }`}
    >
      <div
        className={`relative w-full bg-white dark:bg-[#0f172a] border border-gray-200 dark:border-gray-800 shadow-2xl flex flex-col overflow-hidden transition-all ${
          isFullScreen
            ? 'h-[100dvh] max-h-[100dvh] rounded-none border-none'
            : 'max-w-xl rounded-3xl max-h-[92dvh]'
        }`}
      >
        {/* Header */}
        <div className="px-3.5 py-3 border-b border-gray-100 dark:border-gray-800 flex items-center justify-between gap-2 flex-shrink-0 bg-white dark:bg-[#0f172a]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-gradient-to-tr from-purple-600 via-pink-600 to-amber-500 flex items-center justify-center text-white shadow-md shadow-purple-600/30 text-sm flex-shrink-0">
              <i className="fa-solid fa-music"></i>
            </div>
            <div className="min-w-0">
              <h3 className="font-extrabold text-sm sm:text-base text-gray-900 dark:text-white flex items-center gap-1.5 truncate">
                <span className="truncate">Choose Song</span>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 font-bold flex-shrink-0">
                  {Math.max(combinedTracks.length, serverTotalTracks).toLocaleString()}+ &amp; LIVE
                </span>
              </h3>
              <p className="text-[11px] text-gray-500 dark:text-gray-400 truncate">
                Tap any song template to preview &amp; tick ✓
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-shrink-0">
            <button
              type="button"
              aria-label={isFullScreen ? 'Exit full screen music browser' : 'Open music browser in full screen'}
              onClick={() => setIsFullScreen(fs => !fs)}
              className="px-2.5 py-1.5 rounded-xl bg-purple-500/15 hover:bg-purple-500/25 text-purple-600 dark:text-purple-300 text-[11px] font-bold flex items-center gap-1 transition-colors cursor-pointer"
              title={isFullScreen ? 'Compact View' : 'Full Screen'}
            >
              <i className={`fa-solid ${isFullScreen ? 'fa-compress' : 'fa-expand'} text-xs`}></i>
              <span className="hidden xs:inline sm:inline">{isFullScreen ? 'Compact' : 'Full Screen'}</span>
            </button>

            <button
              type="button"
              aria-label="Close music selector"
              onClick={() => {
                stopAudio();
                onClose();
              }}
              className="w-8 h-8 rounded-full bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <i className="fa-solid fa-xmark text-sm"></i>
            </button>
          </div>
        </div>

        {/* Upload Full Song from Phone / Device */}
        <div className="px-3 sm:px-4 pt-2 flex-shrink-0">
          <input
            type="file"
            ref={fileInputRef}
            accept="audio/*"
            onChange={handleCustomAudioUpload}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="w-full py-2 px-3 rounded-2xl bg-gradient-to-r from-purple-900/40 via-indigo-900/40 to-pink-900/40 border border-purple-500/40 hover:border-purple-500 flex items-center justify-between gap-2 shadow-sm transition-all text-left cursor-pointer"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-purple-600 text-white flex items-center justify-center text-xs shadow-md shadow-purple-600/30 flex-shrink-0">
                <i className={`fa-solid ${isUploadingAudio ? 'fa-spinner fa-spin' : 'fa-cloud-arrow-up'}`}></i>
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold text-white truncate">
                  {isUploadingAudio ? 'Saving Full Song to Cloud...' : 'Upload Full Song from Phone / Files'}
                </p>
                <p className="text-[10px] text-purple-300 truncate">Any MP3 / M4A song • Play full or trim</p>
              </div>
            </div>
            <span className="text-xs px-2.5 py-1 rounded-xl bg-purple-600 text-white font-bold flex items-center gap-1 shadow-sm flex-shrink-0">
              <span>Choose</span>
              <i className="fa-solid fa-plus text-[10px]"></i>
            </span>
          </button>
        </div>

        {/* Search Bar */}
        <div className="px-3 sm:px-4 pt-2 pb-1.5 flex-shrink-0">
          <div className="relative">
            <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-purple-500">
              <i className={`fa-solid ${isSearchingOnline ? 'fa-spinner fa-spin' : 'fa-magnifying-glass'} text-xs`}></i>
            </span>
            <input
              type="text"
              aria-label="Search songs"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search songs"
              className="w-full pl-9 pr-9 py-2 text-xs sm:text-sm rounded-xl bg-gray-100 dark:bg-gray-800/80 border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-purple-500"
            />
            {(searchQuery || selectedArtist) && (
              <button
                type="button"
                aria-label="Clear song search"
                onClick={() => {
                  setSearchQuery('');
                  setSelectedArtist('');
                }}
                className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-400 hover:text-gray-200 cursor-pointer"
              >
                <i className="fa-solid fa-xmark text-xs"></i>
              </button>
            )}
          </div>
        </div>

        {/* Genre Filters */}
        <div className="px-3 sm:px-4 py-1 flex items-center gap-1.5 overflow-x-auto no-scrollbar flex-shrink-0">
          {(['all', 'haryanvi', 'phonk', 'bollywood', 'hollywood', 'punjabi', 'south', 'indie', 'retro', 'birthday', 'sufi', 'hiphop', 'regional'] as const).map(genre => (
            <button
              key={genre}
              type="button"
              data-testid={`music-genre-tab-${genre}`}
              onClick={() => setSelectedGenre(genre)}
              className={`px-3 py-1 rounded-xl text-xs font-bold capitalize transition-all whitespace-nowrap flex-shrink-0 cursor-pointer ${
                selectedGenre === genre
                  ? genre === 'phonk'
                    ? 'bg-rose-600 text-white shadow-md shadow-rose-600/30'
                    : genre === 'haryanvi'
                    ? 'bg-amber-600 text-white shadow-md shadow-amber-600/30'
                    : genre === 'birthday'
                    ? 'bg-pink-600 text-white shadow-md shadow-pink-600/30'
                    : genre === 'hollywood'
                    ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30'
                    : 'bg-purple-600 text-white shadow-md shadow-purple-600/30'
                  : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'
              }`}
            >
              {genre === 'all'
                ? 'All Songs'
                : genre === 'haryanvi'
                ? 'Haryanvi'
                : genre === 'phonk'
                ? 'Phonk & Aura'
                : genre === 'birthday'
                ? 'Birthday'
                : genre === 'bollywood'
                ? 'Bollywood'
                : genre === 'hollywood'
                ? 'Hollywood'
                : genre === 'punjabi'
                ? 'All Punjabi'
                : genre === 'south'
                ? 'Tollywood / South'
                : genre === 'retro'
                ? 'Retro Classics'
                : genre === 'sufi'
                ? 'Sufi & Bhakti'
                : genre === 'hiphop'
                ? 'Desi Hip-Hop'
                : genre === 'regional'
                ? 'Regional & Bhojpuri'
                : 'Indie & Trending'}
            </button>
          ))}
        </div>

        {/* Featured Artists Quick Filters */}
        <div className="px-3 sm:px-4 py-1 pb-2 flex items-center gap-1.5 overflow-x-auto no-scrollbar flex-shrink-0 border-b border-gray-100 dark:border-gray-800/70">
          <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400 flex-shrink-0 mr-0.5">
            Artists:
          </span>
          {FEATURED_ARTISTS.map(artist => {
            const active = selectedArtist === artist;
            return (
              <button
                key={artist}
                type="button"
                onClick={() => {
                  setSelectedArtist(active ? '' : artist);
                  if (!active) setSelectedGenre('all');
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all whitespace-nowrap flex-shrink-0 cursor-pointer ${
                  active
                    ? 'bg-pink-600 text-white shadow-sm'
                    : 'bg-purple-500/10 text-purple-600 dark:text-purple-300 hover:bg-purple-500/20'
                }`}
              >
                {artist}
              </button>
            );
          })}
        </div>

        {/* Song List */}
        <div
          data-testid="music-song-list"
          className="flex-1 min-h-0 overflow-y-auto px-2.5 sm:px-4 py-1 space-y-1 no-scrollbar divide-y divide-gray-100 dark:divide-gray-800/60"
        >
          {filteredTracks.length === 0 ? (
            <div className="py-8 text-center text-xs text-gray-400">
              {isSearchingOnline ? (
                <div className="flex items-center justify-center gap-2">
                  <i className="fa-solid fa-spinner fa-spin text-purple-500"></i>
                  <span>Searching full songs for "{searchQuery || selectedArtist}"...</span>
                </div>
              ) : (
                <span>No songs found. Try another song or artist name.</span>
              )}
            </div>
          ) : (
            <>
              {filteredTracks.slice(0, visibleLimit).map(track => {
                const isSelected = selectedTrack?.id === track.id;
                const isPlaying = activePlayingId === track.id;
                const dur = Math.floor(track.totalDuration || track.duration || 30);
                const full = isFullLengthTrack(dur);

                return (
                  <div
                    key={track.id}
                    onClick={() => selectAndPreviewTrack(track, true)}
                    className={`pt-1.5 flex items-center justify-between gap-2 p-2 rounded-2xl cursor-pointer transition-all ${
                      isSelected
                        ? 'bg-purple-500/15 border border-purple-500/50 shadow-sm'
                        : 'hover:bg-gray-100 dark:hover:bg-gray-800/50 border border-transparent'
                    }`}
                  >
                    {/* Left: Guaranteed Cover Template + Track Metadata */}
                    <div className="flex items-center gap-2.5 flex-1 min-w-0">
                      <SongCoverThumb
                        cover={track.cover}
                        title={track.title}
                        artist={track.artist}
                        isPlaying={isPlaying}
                        sizeClass="w-12 h-12"
                      />

                      <div className="flex-1 min-w-0">
                        <p className="font-bold text-xs sm:text-sm text-gray-900 dark:text-white truncate">
                          {track.title}
                        </p>
                        <p className="text-[11px] text-gray-500 dark:text-gray-400 truncate">
                          {track.artist}
                        </p>
                        <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                          <span className="text-[9px] uppercase font-bold tracking-wider px-1.5 py-0.2 rounded bg-purple-500/10 text-purple-500 dark:text-purple-400">
                            {track.genre}
                          </span>
                          <span className={`text-[9px] font-bold px-1.5 py-0.2 rounded ${full ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300' : 'bg-gray-500/15 text-gray-400'}`}>
                            {formatMusicTime(dur)} {full ? '• FULL' : '• CLIP'}
                          </span>
                          {(track.id.startsWith('nm_') || String(track.url || '').startsWith('nova-ref://')) && (
                            <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-cyan-500/15 text-cyan-600 dark:text-cyan-300 inline-flex items-center gap-1">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>
                              LIVE
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Right: Play/Pause + Clear Mobile Tick (✓) Button */}
                    <div className="flex items-center gap-2 flex-shrink-0">
                      <button
                        type="button"
                        aria-label={isPlaying ? `Pause ${track.title}` : `Play ${track.title}`}
                        onClick={(e) => handlePlayToggle(track, e)}
                        className={`w-9 h-9 rounded-full flex items-center justify-center text-xs transition-all cursor-pointer ${
                          isPlaying
                            ? 'bg-purple-600 text-white shadow-lg shadow-purple-600/40'
                            : 'bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-gray-700'
                        }`}
                        title={isPlaying ? 'Pause' : 'Play preview'}
                      >
                        <i className={`fa-solid ${isPlaying ? 'fa-pause' : 'fa-play'}`}></i>
                      </button>

                      <button
                        type="button"
                        data-testid={`tick-song-${track.id}`}
                        aria-label={isSelected ? `${track.title} selected` : `Tick ${track.title}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          selectAndPreviewTrack(track, false);
                        }}
                        className={`h-8 px-2.5 rounded-full border-2 flex items-center justify-center gap-1 text-[11px] font-bold transition-all cursor-pointer ${
                          isSelected
                            ? 'border-emerald-500 bg-emerald-600 text-white shadow-md shadow-emerald-600/30'
                            : 'border-purple-400/60 bg-purple-500/10 text-purple-600 dark:text-purple-300 hover:bg-purple-600 hover:text-white hover:border-purple-600'
                        }`}
                        title="Tick song to select"
                      >
                        <i className="fa-solid fa-check text-xs"></i>
                        <span className="text-[10px]">{isSelected ? 'Ticked' : 'Tick'}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
              {(filteredTracks.length > visibleLimit || serverHasMore || liveHasMore) && (
                <div className="py-3 flex justify-center">
                  <button
                    type="button"
                    data-testid="load-more-songs-btn"
                    onClick={handleLoadMoreTracks}
                    disabled={isLoadingMoreCatalog || isLoadingMoreLive}
                    className="px-4 py-2 rounded-xl bg-purple-600/15 hover:bg-purple-600 text-purple-600 dark:text-purple-300 hover:text-white text-xs font-bold transition-colors cursor-pointer disabled:opacity-60"
                  >
                    {isLoadingMoreCatalog || isLoadingMoreLive
                      ? 'Loading more songs...'
                      : liveHasMore
                      ? 'Load More Songs (Live + Library)'
                      : `Load More Songs (${Math.max(
                          filteredTracks.length - visibleLimit,
                          Math.max(0, serverFilteredTotal - serverTracks.length)
                        ).toLocaleString()} remaining)`}
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        {/* Selected Song Trim & Permanently Pinned Sticky Confirm Bar */}
        {selectedTrack && (
          <div className="bg-gray-50 dark:bg-gray-900 border-t border-gray-200 dark:border-gray-800 flex-shrink-0">
            {/* Collapsible Trim Controls Drawer */}
            <div className="px-3 sm:px-4 pt-2 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setShowTrimPanel(v => !v)}
                className="text-[11px] font-bold text-purple-600 dark:text-purple-300 flex items-center gap-1.5 cursor-pointer"
              >
                <i className="fa-solid fa-scissors"></i>
                <span>{showTrimPanel ? 'Hide Trim Controls' : 'Trim / Choose Song Part'}</span>
                <i className={`fa-solid ${showTrimPanel ? 'fa-chevron-down' : 'fa-chevron-up'} text-[10px]`}></i>
              </button>
              <span className="font-mono text-purple-600 dark:text-purple-300 font-bold bg-purple-500/15 px-2 py-0.5 rounded-lg text-[10px]">
                {formatMusicTime(clamped.start)} - {formatMusicTime(clamped.end)} / {formatMusicTime(trackTotalDuration)}
              </span>
            </div>

            {showTrimPanel && (
              <div className="px-3 sm:px-4 py-2 space-y-2 max-h-[28dvh] overflow-y-auto no-scrollbar">
                {/* Clickable Visual Waveform Bar spanning full 2-6 min track */}
                <div
                  className="flex items-end justify-between gap-0.5 h-7 px-1.5 py-1 rounded-xl bg-gray-200/80 dark:bg-gray-800/80 cursor-pointer"
                  title="Tap any bar to jump to that part of the full song"
                >
                  {WAVEFORM_BARS.map((heightPct, idx) => {
                    const barSec = Math.floor((idx / WAVEFORM_BARS.length) * trackTotalDuration);
                    const inRange = barSec >= clamped.start && barSec <= clamped.end;
                    const isPlayhead =
                      activePlayingId === selectedTrack.id &&
                      Math.abs(playbackCurrentSec - barSec) <= Math.max(1, trackTotalDuration / WAVEFORM_BARS.length);
                    return (
                      <button
                        key={idx}
                        type="button"
                        aria-label={`Jump song part to ${formatMusicTime(barSec)}`}
                        onClick={() => handleSectionPreset(barSec)}
                        className={`flex-1 rounded-full transition-all cursor-pointer ${
                          isPlayhead
                            ? 'bg-amber-400'
                            : inRange
                            ? 'bg-gradient-to-t from-purple-600 to-pink-500'
                            : 'bg-gray-400/50 dark:bg-gray-600/60 hover:bg-purple-400/60'
                        }`}
                        style={{ height: `${heightPct}%` }}
                      />
                    );
                  })}
                </div>

                {/* Quick Duration Pills + Full Song Mode + Section Presets */}
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex flex-wrap items-center gap-1 bg-gray-200 dark:bg-gray-800 p-0.5 rounded-xl text-[10px]">
                    {[5, 10, 15, 30, 60, 90, 120]
                      .filter(sec => sec < trackTotalDuration)
                      .map(sec => (
                        <button
                          key={sec}
                          type="button"
                          data-testid={`music-duration-${sec}`}
                          onClick={() => handleDurationPreset(sec)}
                          className={`px-1.5 sm:px-2 py-1 rounded-lg font-bold transition-all cursor-pointer ${
                            !isFullSongMode && clamped.duration === sec
                              ? 'bg-purple-600 text-white shadow-sm'
                              : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
                          }`}
                        >
                          {sec}s
                        </button>
                      ))}
                    <button
                      type="button"
                      data-testid="music-full-song-btn"
                      onClick={handleFullSongMode}
                      className={`px-2 py-1 rounded-lg font-bold transition-all cursor-pointer ${
                        isFullSongMode
                          ? 'bg-emerald-600 text-white shadow-sm'
                          : 'text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/15'
                      }`}
                    >
                      Full ({formatMusicTime(trackTotalDuration)})
                    </button>
                  </div>

                  <div className="flex items-center gap-1 text-[10px]">
                    {[
                      { label: 'Intro', sec: 0 },
                      { label: 'Verse', sec: verseSec },
                      { label: 'Chorus', sec: hookSec },
                      { label: 'Bridge', sec: bridgeSec },
                      { label: 'Outro', sec: outroSec }
                    ].map(part => (
                      <button
                        key={part.label}
                        type="button"
                        onClick={() => handleSectionPreset(part.sec)}
                        className="px-1.5 py-1 rounded-lg bg-pink-500/10 hover:bg-pink-500/20 text-pink-600 dark:text-pink-300 font-semibold transition-colors cursor-pointer"
                      >
                        {part.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Dual Start & End Sliders */}
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[10px] font-semibold text-gray-500 dark:text-gray-400">
                      <span>Start: {formatMusicTime(clamped.start)}</span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleStartSliderChange(clamped.start - 5)}
                          className="px-1.5 py-0.5 rounded bg-gray-200 dark:bg-gray-800 text-gray-700 dark:text-gray-200 cursor-pointer"
                        >
                          -5s
                        </button>
                        <button
                          type="button"
                          onClick={() => handleStartSliderChange(clamped.start + 5)}
                          className="px-1.5 py-0.5 rounded bg-gray-200 dark:bg-gray-800 text-gray-700 dark:text-gray-200 cursor-pointer"
                        >
                          +5s
                        </button>
                      </div>
                    </div>
                    <input
                      type="range"
                      aria-label="Song snippet start time"
                      min={0}
                      max={clamped.maxStart}
                      step={1}
                      value={clamped.start}
                      onChange={(e) => handleStartSliderChange(Number(e.target.value))}
                      onMouseUp={() => playTrackSnippet(selectedTrack, clamped.start, clamped.end, isFullSongMode)}
                      onTouchEnd={() => playTrackSnippet(selectedTrack, clamped.start, clamped.end, isFullSongMode)}
                      className="w-full accent-purple-600 h-2 bg-gray-200 dark:bg-gray-700 rounded-lg cursor-pointer"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[10px] font-semibold text-gray-500 dark:text-gray-400">
                      <span>End: {formatMusicTime(clamped.end)}</span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleEndSliderChange(clamped.end - 5)}
                          className="px-1.5 py-0.5 rounded bg-gray-200 dark:bg-gray-800 text-gray-700 dark:text-gray-200 cursor-pointer"
                        >
                          -5s
                        </button>
                        <button
                          type="button"
                          onClick={() => handleEndSliderChange(clamped.end + 5)}
                          className="px-1.5 py-0.5 rounded bg-gray-200 dark:bg-gray-800 text-gray-700 dark:text-gray-200 cursor-pointer"
                        >
                          +5s
                        </button>
                      </div>
                    </div>
                    <input
                      type="range"
                      aria-label="Song snippet end time"
                      min={Math.min(trackTotalDuration, clamped.start + 5)}
                      max={trackTotalDuration}
                      step={1}
                      value={clamped.end}
                      onChange={(e) => handleEndSliderChange(Number(e.target.value))}
                      onMouseUp={() => playTrackSnippet(selectedTrack, clamped.start, clamped.end, isFullSongMode)}
                      onTouchEnd={() => playTrackSnippet(selectedTrack, clamped.start, clamped.end, isFullSongMode)}
                      className="w-full accent-pink-600 h-2 bg-gray-200 dark:bg-gray-700 rounded-lg cursor-pointer"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Permanently Pinned Sticky Bottom Confirm Bar (Always Visible on Mobile) */}
            <div className="px-3 sm:px-4 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] bg-white dark:bg-[#0b1120] border-t border-gray-200 dark:border-gray-800 flex items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <SongCoverThumb
                  cover={selectedTrack.cover}
                  title={selectedTrack.title}
                  artist={selectedTrack.artist}
                  isPlaying={activePlayingId === selectedTrack.id}
                  sizeClass="w-10 h-10"
                />
                <div className="min-w-0">
                  <p className="text-xs font-bold text-gray-900 dark:text-white truncate">
                    {selectedTrack.title}
                  </p>
                  <p className="text-[10px] text-purple-500 dark:text-purple-300 truncate font-medium">
                    {formatAttachedSongLabel({
                      duration: clamped.duration,
                      totalDuration: trackTotalDuration,
                      isFullSong: isFullSongMode,
                      snippetStart: clamped.start,
                      snippetEnd: clamped.end
                    })}
                    {audioPlayStatus === 'error' ? ' • Tap Play to retry audio' : ''}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 flex-shrink-0">
                <button
                  type="button"
                  data-testid="music-preview-selected-btn"
                  aria-label={activePlayingId === selectedTrack.id ? 'Pause preview' : 'Play preview'}
                  onClick={(e) => handlePlayToggle(selectedTrack, e)}
                  className={`w-9 h-9 rounded-xl flex items-center justify-center text-xs transition-colors cursor-pointer ${
                    activePlayingId === selectedTrack.id
                      ? 'bg-purple-600 text-white'
                      : 'bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-200 hover:bg-purple-600/20'
                  }`}
                  title={activePlayingId === selectedTrack.id ? 'Pause preview' : 'Play selected part'}
                >
                  <i className={`fa-solid ${activePlayingId === selectedTrack.id ? 'fa-pause' : 'fa-play'}`}></i>
                </button>
                {currentSong && (
                  <button
                    type="button"
                    onClick={handleRemoveSong}
                    className="px-2.5 py-2 rounded-xl text-red-500 hover:bg-red-500/10 text-xs font-semibold transition-colors cursor-pointer"
                    title="Remove song"
                  >
                    <i className="fa-solid fa-trash"></i>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => handleConfirm()}
                  data-testid="confirm-selected-song-btn"
                  className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 via-purple-600 to-pink-600 hover:opacity-95 text-white font-extrabold text-xs shadow-lg shadow-purple-600/30 flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer"
                >
                  <i className="fa-solid fa-check"></i>
                  <span>{isFullSongMode ? `Use Full (${formatMusicTime(clamped.duration)})` : `Use (${clamped.duration}s)`}</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
