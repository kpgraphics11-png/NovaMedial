import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MusicTrack, User } from '../types/index.ts';
import { api } from '../services/api.ts';
import {
  buildMusifyShuffleOrder,
  clampMusicSeekTime,
  computeMusicProgressPercent,
  computeNextMusifyTrackIndex,
  DEFAULT_AUDIO_COVER_DATA_URI,
  MUSIFY_EQ_FREQUENCIES,
  MUSIFY_EQ_PRESETS,
  rankMusifyTracksByArtists,
  resolveMusifyOnboardingCompleted,
  splitMusifyArtistsList,
  stepMusicSeekTime,
  type MusifyEqPresetId,
  type MusifyRepeatMode
} from '../utils/socialLogic.ts';
import {
  cancelMusifyDownload,
  computeMusifyOfflineSummary,
  deleteOfflineMusifyTrack,
  exportMusifyAudioFile,
  filterOfflineMusifyTracks,
  getOfflineMusifyTrackRecord,
  listOfflineMusifyTracks,
  mergeOfflineMusifyRecord,
  startMusifyOfflineDownload,
  subscribeMusifyDownloads,
  subscribeMusifySavedOffline,
  toMusifyTrack,
  type MusifyDownloadSnapshot,
  type OfflineMusifyTrackMeta
} from '../utils/musifyOffline.ts';
import { formatOfflineFileSize } from '../utils/watchOffline.ts';
import { applyStudioAudioEnhancement, resumeSharedBoostAudioContext } from '../utils/webAudioBoost.ts';
import {
  buildArtistAvatarFallbackUri,
  isSingleMusicTrack,
  sanitizeDisplaySongTitle,
  stripProviderMentions
} from '../utils/ytMusicCatalog.ts';

interface MusifyArtistItem {
  name: string;
  trackCount: number;
  primaryGenre: string;
  cover: string;
}

interface MusifyPlaylist {
  id: string;
  name: string;
  createdAt: number;
  tracks: MusicTrack[];
}

interface NovaMusifyViewProps {
  currentUser?: User | null;
  isOnline: boolean;
  externalPauseTick?: number;
  onMusifyPlaybackStart?: () => void;
  onShowToast?: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

type MusifySection = 'discover' | 'search' | 'library' | 'artists';
type MusifyLibrarySubTab = 'downloaded' | 'liked' | 'playlists' | 'following';
type MusifyPlayerPanelTab = 'controls' | 'equalizer' | 'queue';
type MixCategoryFilter = 'all' | 'bollywood' | 'hollywood';

const MUSIFY_MOODS = [
  { id: 'all', label: 'For You', genre: 'all', icon: 'fa-sparkles' },
  { id: 'workout', label: 'Workout', genre: 'phonk', icon: 'fa-bolt' },
  { id: 'latenight', label: 'Late Night', genre: 'indie', icon: 'fa-moon' },
  { id: 'lofi', label: 'Lo-Fi & Chill', genre: 'indie', icon: 'fa-mug-hot' },
  { id: 'punjabi', label: 'Punjabi Hits', genre: 'punjabi', icon: 'fa-fire' },
  { id: 'bollywood', label: 'Bollywood', genre: 'bollywood', icon: 'fa-film' },
  { id: 'hollywood', label: 'Hollywood', genre: 'hollywood', icon: 'fa-globe' },
  { id: 'retro', label: '90s Retro', genre: 'retro', icon: 'fa-record-vinyl' },
  { id: 'phonk', label: 'Phonk & Bass', genre: 'phonk', icon: 'fa-wave-square' }
];

const CURATED_FAVORITE_ARTISTS_SEED = [
  'Arijit Singh',
  'The Weeknd',
  'Shreya Ghoshal',
  'A.R. Rahman',
  'Pritam',
  'Diljit Dosanjh',
  'Taylor Swift',
  'Ed Sheeran'
];

const STUDIO_SESSIONS = [
  {
    id: 'midnight-acoustic',
    title: 'Midnight Acoustic',
    subtitle: 'Warm vocal clarity · Studio Flat EQ',
    badge: 'Studio EQ',
    gradient: 'from-emerald-950/90 via-[#101820] to-[#0b0e14]',
    accent: 'text-emerald-400',
    eqPreset: 'vocal' as MusifyEqPresetId,
    speed: 1.0,
    boost: 100
  },
  {
    id: 'slowed-reverb',
    title: 'Slowed + Space',
    subtitle: '0.85x Atmospheric · Deep Low End',
    badge: '0.85x Slowed',
    gradient: 'from-indigo-950/90 via-[#111322] to-[#0b0d14]',
    accent: 'text-indigo-400',
    eqPreset: 'bass' as MusifyEqPresetId,
    speed: 0.85,
    boost: 120
  },
  {
    id: 'club-boost',
    title: 'Club 200% Boost',
    subtitle: '+10 dB Loudness · Punchy Sub-Bass',
    badge: '200% Loud',
    gradient: 'from-rose-950/90 via-[#1b1016] to-[#0b0d14]',
    accent: 'text-rose-400',
    eqPreset: 'bass' as MusifyEqPresetId,
    speed: 1.0,
    boost: 180
  },
  {
    id: 'clean-hifi',
    title: 'Pure Hi-Fi Flow',
    subtitle: 'Crisp Treble & Acoustic Balance',
    badge: 'Hi-Fi Studio',
    gradient: 'from-amber-950/85 via-[#18140f] to-[#0b0d14]',
    accent: 'text-amber-400',
    eqPreset: 'treble' as MusifyEqPresetId,
    speed: 1.0,
    boost: 115
  }
];

function formatDurationSec(sec?: number): string {
  const safe = Number.isFinite(sec) && (sec || 0) > 0 ? Math.floor(sec || 0) : 0;
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function cleanTrackDisplay(t: MusicTrack): MusicTrack {
  return {
    ...t,
    title: sanitizeDisplaySongTitle(t.title),
    artist: stripProviderMentions(t.artist || '') || 'Artist',
    cover: t.cover || DEFAULT_AUDIO_COVER_DATA_URI
  };
}

function sanitizeTrackList(list: MusicTrack[] | undefined | null): MusicTrack[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: MusicTrack[] = [];
  for (const item of list) {
    if (!item?.id || !isSingleMusicTrack(item)) continue;
    const cleaned = cleanTrackDisplay(item);
    const key = `${cleaned.title.toLowerCase()}__${cleaned.artist.toLowerCase()}`;
    if (seen.has(item.id) || seen.has(key)) continue;
    seen.add(item.id);
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

export const NovaMusifyView: React.FC<NovaMusifyViewProps> = ({
  currentUser,
  isOnline,
  externalPauseTick = 0,
  onMusifyPlaybackStart,
  onShowToast
}) => {
  const profileStorageKey = `nova_musify_profile_${currentUser?.uid || 'guest'}`;
  const onboardingDoneGlobalKey = 'nova_musify_onboarding_done_v1';
  const onboardingDoneUserKey = `nova_musify_onboarding_done_${currentUser?.uid || 'guest'}`;

  const readLocalOnboardingCompleted = () => {
    try {
      if (localStorage.getItem(onboardingDoneGlobalKey) === '1') return true;
      if (localStorage.getItem(onboardingDoneUserKey) === '1') return true;
      const saved = JSON.parse(localStorage.getItem(profileStorageKey) || '{}');
      return Boolean(saved.onboardingCompleted || (Array.isArray(saved.favoriteArtists) && saved.favoriteArtists.length > 0));
    } catch {
      return false;
    }
  };

  // User Taste & Library State
  const [favoriteArtists, setFavoriteArtists] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(profileStorageKey) || '{}');
      return Array.isArray(saved.favoriteArtists) ? saved.favoriteArtists : [];
    } catch {
      return [];
    }
  });
  const [likedTracks, setLikedTracks] = useState<MusicTrack[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(profileStorageKey) || '{}');
      return Array.isArray(saved.likedTracks) ? saved.likedTracks : [];
    } catch {
      return [];
    }
  });
  const [playlists, setPlaylists] = useState<MusifyPlaylist[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(profileStorageKey) || '{}');
      return Array.isArray(saved.playlists) ? saved.playlists : [];
    } catch {
      return [];
    }
  });
  const [recentlyPlayed, setRecentlyPlayed] = useState<MusicTrack[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(profileStorageKey) || '{}');
      return Array.isArray(saved.recentlyPlayed) ? saved.recentlyPlayed : [];
    } catch {
      return [];
    }
  });
  const [onboardingCompleted, setOnboardingCompleted] = useState<boolean>(() => readLocalOnboardingCompleted());

  // Navigation & Discovery State
  const [section, setSection] = useState<MusifySection>(() => (!isOnline ? 'library' : 'discover'));
  const [libraryTab, setLibraryTab] = useState<MusifyLibrarySubTab>('downloaded');
  const [selectedGenre, setSelectedGenre] = useState<string>('all');
  const [activeMoodId, setActiveMoodId] = useState<string>('all');
  const [mixFilter, setMixFilter] = useState<MixCategoryFilter>('all');
  const [headerSearchDraft, setHeaderSearchDraft] = useState<string>('');
  const [ownsUploadRights, setOwnsUploadRights] = useState<boolean>(true);
  const importAudioInputRef = useRef<HTMLInputElement | null>(null);

  const [feedTracks, setFeedTracks] = useState<MusicTrack[]>([]);
  const [bollywoodTracks, setBollywoodTracks] = useState<MusicTrack[]>([]);
  const [hollywoodTracks, setHollywoodTracks] = useState<MusicTrack[]>([]);
  const [artistMixes, setArtistMixes] = useState<
    Array<{ artist: string; cover: string; trackCount: number; tracks: MusicTrack[] }>
  >([]);
  const [totalCatalogCount, setTotalCatalogCount] = useState<number>(26083);
  const [feedLoading, setFeedLoading] = useState<boolean>(true);
  const [loadingMore, setLoadingMore] = useState<boolean>(false);
  const [catalogOffset, setCatalogOffset] = useState<number>(0);

  // Search & Artists Directory
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [searchResults, setSearchResults] = useState<MusicTrack[]>([]);
  const [searching, setSearching] = useState<boolean>(false);
  const [searchPage, setSearchPage] = useState<number>(1);
  const [loadingMoreSearch, setLoadingMoreSearch] = useState<boolean>(false);
  const [hasMoreSearch, setHasMoreSearch] = useState<boolean>(false);
  const [artistsDirectory, setArtistsDirectory] = useState<MusifyArtistItem[]>([]);
  const [artistSearchQuery, setArtistSearchQuery] = useState<string>('');
  const [artistFilterGenre, setArtistFilterGenre] = useState<string>('all');
  const [showArtistOnboarding, setShowArtistOnboarding] = useState<boolean>(false);
  const [artistDraftSelection, setArtistDraftSelection] = useState<string[]>([]);
  const hasPromptedOnboardingRef = useRef<boolean>(false);

  // Artist Spotlight Subview
  const [spotlightArtist, setSpotlightArtist] = useState<string | null>(null);
  const [spotlightTracks, setSpotlightTracks] = useState<MusicTrack[]>([]);
  const [spotlightLoading, setSpotlightLoading] = useState<boolean>(false);

  // Playlists Management
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string | null>(null);
  const [newPlaylistName, setNewPlaylistName] = useState<string>('');
  const [playlistPickerTrack, setPlaylistPickerTrack] = useState<MusicTrack | null>(null);

  // Offline Library & Downloads
  const [offlineTracks, setOfflineTracks] = useState<OfflineMusifyTrackMeta[]>([]);
  const [offlineQuery, setOfflineQuery] = useState<string>('');
  const [downloadSnapshot, setDownloadSnapshot] = useState<MusifyDownloadSnapshot>({
    downloadingMap: {},
    jobs: []
  });

  // Continuous Flow Audio Player State
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const blobUrlRef = useRef<string | null>(null);
  const isScrubbingRef = useRef<boolean>(false);
  const seekLockUntilRef = useRef<number>(0);
  const pendingSeekSecRef = useRef<number | null>(null);
  const [queue, setQueue] = useState<MusicTrack[]>([]);
  const [currentTrackIndex, setCurrentTrackIndex] = useState<number>(-1);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isBuffering, setIsBuffering] = useState<boolean>(false);
  const [audioSrc, setAudioSrc] = useState<string>('');
  const [usingOfflineAudio, setUsingOfflineAudio] = useState<boolean>(false);
  const [currentTimeSec, setCurrentTimeSec] = useState<number>(0);
  const [scrubPreviewSec, setScrubPreviewSec] = useState<number | null>(null);
  const [durationSec, setDurationSec] = useState<number>(0);
  const [shuffleEnabled, setShuffleEnabled] = useState<boolean>(false);
  const [repeatMode, setRepeatMode] = useState<MusifyRepeatMode>('all');
  const [autoplayRadio, setAutoplayRadio] = useState<boolean>(true);
  const [volumePercent, setVolumePercent] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('nova_musify_volume_pct') || '100');
      return Number.isFinite(saved) && saved >= 0 && saved <= 200 ? saved : 100;
    } catch {
      return 100;
    }
  });
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1.0);
  const [eqPreset, setEqPreset] = useState<MusifyEqPresetId>('flat');
  const [eqBands, setEqBands] = useState<[number, number, number, number, number]>([0, 0, 0, 0, 0]);
  const [sleepTimerEndsAt, setSleepTimerEndsAt] = useState<number | null>(null);
  const [sleepCountdownLabel, setSleepCountdownLabel] = useState<string>('');
  const [showFullPlayer, setShowFullPlayer] = useState<boolean>(false);
  const [playerPanelTab, setPlayerPanelTab] = useState<MusifyPlayerPanelTab>('controls');

  const currentTrack =
    currentTrackIndex >= 0 && currentTrackIndex < queue.length ? queue[currentTrackIndex] : null;

  const likedIdSet = useMemo(() => new Set(likedTracks.map((t) => t.id)), [likedTracks]);
  const favoriteArtistSet = useMemo(
    () => new Set(favoriteArtists.map((a) => a.toLowerCase())),
    [favoriteArtists]
  );
  const offlineTrackIdSet = useMemo(() => new Set(offlineTracks.map((t) => t.id)), [offlineTracks]);

  const queueRef = useRef(queue);
  queueRef.current = queue;
  const currentIndexRef = useRef(currentTrackIndex);
  currentIndexRef.current = currentTrackIndex;
  const repeatModeRef = useRef(repeatMode);
  repeatModeRef.current = repeatMode;
  const autoplayRadioRef = useRef(autoplayRadio);
  autoplayRadioRef.current = autoplayRadio;
  const volumePercentRef = useRef(volumePercent);
  volumePercentRef.current = volumePercent;
  const isMutedRef = useRef(isMuted);
  isMutedRef.current = isMuted;
  const eqBandsRef = useRef(eqBands);
  eqBandsRef.current = eqBands;
  const feedTracksRef = useRef(feedTracks);
  feedTracksRef.current = feedTracks;

  const markLocalOnboardingCompleted = () => {
    try {
      localStorage.setItem(onboardingDoneGlobalKey, '1');
      localStorage.setItem(onboardingDoneUserKey, '1');
    } catch {}
  };

  // Persist user profile locally + sync to server
  const persistMusifyProfile = (next: {
    favoriteArtists?: string[];
    likedTracks?: MusicTrack[];
    playlists?: MusifyPlaylist[];
    recentlyPlayed?: MusicTrack[];
    onboardingCompleted?: boolean;
  }) => {
    const resolvedOnboarding = next.onboardingCompleted ?? onboardingCompleted;
    if (resolvedOnboarding) {
      markLocalOnboardingCompleted();
    }
    const payload = {
      favoriteArtists: next.favoriteArtists ?? favoriteArtists,
      likedTrackIds: (next.likedTracks ?? likedTracks).map((t) => t.id),
      likedTracks: next.likedTracks ?? likedTracks,
      playlists: next.playlists ?? playlists,
      recentlyPlayed: next.recentlyPlayed ?? recentlyPlayed,
      onboardingCompleted: resolvedOnboarding
    };
    try {
      localStorage.setItem(profileStorageKey, JSON.stringify(payload));
    } catch {}
    if (currentUser?.uid) {
      void api.saveMusifyProfile(currentUser.uid, payload);
    }
  };

  // Initial load: offline IndexedDB tracks + server profile sync + strictly one-time onboarding check
  useEffect(() => {
    let active = true;
    listOfflineMusifyTracks().then((list) => {
      if (active) setOfflineTracks(list);
    });
    const unsubDl = subscribeMusifyDownloads((snap) => {
      if (active) setDownloadSnapshot(snap);
    });
    const unsubSaved = subscribeMusifySavedOffline((meta) => {
      if (!active) return;
      setOfflineTracks((prev) => mergeOfflineMusifyRecord(prev, meta));
    });

    const localDone = readLocalOnboardingCompleted();

    if (currentUser?.uid) {
      api.getMusifyProfile(currentUser.uid).then((prof) => {
        if (!active) return;
        const resolvedFav =
          prof && Array.isArray(prof.favoriteArtists) && prof.favoriteArtists.length > 0
            ? prof.favoriteArtists
            : favoriteArtists;
        if (prof) {
          if (Array.isArray(prof.favoriteArtists) && prof.favoriteArtists.length > 0) {
            setFavoriteArtists(prof.favoriteArtists);
          }
          if (Array.isArray(prof.likedTracks) && prof.likedTracks.length > 0) {
            setLikedTracks(prof.likedTracks);
          }
          if (Array.isArray(prof.playlists) && prof.playlists.length > 0) {
            setPlaylists(prof.playlists);
          }
          if (Array.isArray(prof.recentlyPlayed) && prof.recentlyPlayed.length > 0) {
            setRecentlyPlayed(prof.recentlyPlayed);
          }
        }
        const completed = resolveMusifyOnboardingCompleted({
          localCompleted: localDone || onboardingCompleted,
          serverCompleted: prof?.onboardingCompleted,
          localFavoriteArtists: favoriteArtists,
          serverFavoriteArtists: prof?.favoriteArtists
        });
        setOnboardingCompleted(completed);
        if (completed) {
          markLocalOnboardingCompleted();
          setShowArtistOnboarding(false);
          if (prof && !prof.onboardingCompleted) {
            persistMusifyProfile({ favoriteArtists: resolvedFav, onboardingCompleted: true });
          }
        } else if (isOnline && !hasPromptedOnboardingRef.current) {
          hasPromptedOnboardingRef.current = true;
          markLocalOnboardingCompleted();
          setOnboardingCompleted(true);
          persistMusifyProfile({ onboardingCompleted: true });
          setArtistDraftSelection(resolvedFav || []);
          setShowArtistOnboarding(true);
        }
      });
    } else if (!localDone && !onboardingCompleted && isOnline && !hasPromptedOnboardingRef.current) {
      hasPromptedOnboardingRef.current = true;
      markLocalOnboardingCompleted();
      setOnboardingCompleted(true);
      persistMusifyProfile({ onboardingCompleted: true });
      setArtistDraftSelection([]);
      setShowArtistOnboarding(true);
    }

    return () => {
      active = false;
      unsubDl();
      unsubSaved();
      if (blobUrlRef.current) {
        try { URL.revokeObjectURL(blobUrlRef.current); } catch {}
      }
    };
  }, [currentUser?.uid]);

  // Switch cleanly to offline Downloads library if offline
  useEffect(() => {
    if (!isOnline && section !== 'library') {
      setSection('library');
      setLibraryTab('downloaded');
    }
  }, [isOnline]);

  // Pause Musify audio if WatchView starts playing a video
  useEffect(() => {
    if (externalPauseTick > 0 && audioRef.current && !audioRef.current.paused) {
      audioRef.current.pause();
      setIsPlaying(false);
    }
  }, [externalPauseTick]);

  // Load Artists Directory
  useEffect(() => {
    if (!isOnline) return;
    let active = true;
    const timer = window.setTimeout(() => {
      api
        .getMusifyArtists({
          q: artistSearchQuery.trim() || undefined,
          genre: artistFilterGenre,
          limit: 60
        })
        .then((res) => {
          if (active) setArtistsDirectory(res.artists);
        });
    }, artistSearchQuery ? 200 : 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [isOnline, artistSearchQuery, artistFilterGenre]);

  // Load Personalized Artist-Driven Feed + Dedicated Bollywood & Hollywood Full Songs
  const loadPersonalizedFeed = async (artistsList = favoriteArtists, genre = selectedGenre) => {
    if (!isOnline) {
      setFeedLoading(false);
      return;
    }
    setFeedLoading(true);
    setCatalogOffset(0);
    try {
      const res = await api.getMusifyFeed({
        artists: artistsList,
        likedIds: likedTracks.map((t) => t.id).slice(0, 60),
        genre,
        limit: 72
      });
      const cleanFeed = sanitizeTrackList(res.tracks);
      let cleanBolly = sanitizeTrackList(res.bollywoodTracks);
      let cleanHolly = sanitizeTrackList(res.hollywoodTracks);

      if (cleanBolly.length < 8) {
        const bCat = await api.getMusicCatalog({ genre: 'bollywood', limit: 24 }).catch(() => ({ tracks: [] as MusicTrack[] }));
        cleanBolly = sanitizeTrackList([...cleanBolly, ...(bCat.tracks || [])]).slice(0, 20);
      }
      if (cleanHolly.length < 8) {
        const hCat = await api.getMusicCatalog({ genre: 'hollywood', limit: 24 }).catch(() => ({ tracks: [] as MusicTrack[] }));
        cleanHolly = sanitizeTrackList([...cleanHolly, ...(hCat.tracks || [])]).slice(0, 20);
      }

      setFeedTracks(cleanFeed);
      setBollywoodTracks(cleanBolly);
      setHollywoodTracks(cleanHolly);
      setArtistMixes(
        (res.artistMixes || []).map((mix) => ({
          ...mix,
          tracks: sanitizeTrackList(mix.tracks)
        }))
      );
      if (res.totalCatalog > 0) setTotalCatalogCount(res.totalCatalog);
    } finally {
      setFeedLoading(false);
    }
  };

  useEffect(() => {
    void loadPersonalizedFeed(favoriteArtists, selectedGenre);
  }, [isOnline, selectedGenre, favoriteArtists.join('|')]);

  const handleLoadMoreCatalog = async () => {
    if (loadingMore || !isOnline) return;
    setLoadingMore(true);
    try {
      const nextOffset = catalogOffset + 72;
      const res = await api.getMusicCatalog({
        genre: selectedGenre,
        offset: nextOffset,
        limit: 60
      });
      const cleanExtra = sanitizeTrackList(res.tracks);
      if (cleanExtra.length > 0) {
        setCatalogOffset(nextOffset);
        setFeedTracks((prev) => {
          const existing = new Set(prev.map((t) => t.id));
          const extra = cleanExtra.filter((t: MusicTrack) => !existing.has(t.id));
          return [...prev, ...rankMusifyTracksByArtists(extra, favoriteArtists, likedTracks.map((l) => l.id))];
        });
      }
    } finally {
      setLoadingMore(false);
    }
  };

  // Debounced Music + Artist Search (Unlimited Bollywood & Hollywood Multi-Page)
  useEffect(() => {
    const q = searchQuery.trim();
    if (!q || !isOnline) {
      setSearchResults([]);
      setSearching(false);
      setSearchPage(1);
      setHasMoreSearch(false);
      return;
    }
    let active = true;
    setSearching(true);
    setSearchPage(1);
    const timer = window.setTimeout(async () => {
      try {
        const res = await api.searchMusic(q, 1);
        if (active) {
          const cleaned = sanitizeTrackList(res);
          const ranked = rankMusifyTracksByArtists(cleaned, favoriteArtists, likedTracks.map((t) => t.id));
          setSearchResults(ranked);
          setHasMoreSearch(res.length >= 15);
        }
      } finally {
        if (active) setSearching(false);
      }
    }, 280);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [searchQuery, isOnline]);

  const handleLoadMoreSearch = async () => {
    const q = searchQuery.trim();
    if (!q || !isOnline || loadingMoreSearch) return;
    setLoadingMoreSearch(true);
    try {
      const nextPage = searchPage + 1;
      const more = await api.searchMusic(q, nextPage);
      const cleanMore = sanitizeTrackList(more);
      if (cleanMore.length > 0) {
        setSearchPage(nextPage);
        setSearchResults((prev) => {
          const existing = new Set(prev.map((t) => t.id));
          const fresh = cleanMore.filter((t) => !existing.has(t.id));
          return [...prev, ...rankMusifyTracksByArtists(fresh, favoriteArtists, likedTracks.map((l) => l.id))];
        });
        setHasMoreSearch(more.length >= 12);
      } else {
        setHasMoreSearch(false);
      }
    } finally {
      setLoadingMoreSearch(false);
    }
  };

  // Sleep timer countdown
  useEffect(() => {
    if (!sleepTimerEndsAt) {
      setSleepCountdownLabel('');
      return;
    }
    const tick = () => {
      const remMs = sleepTimerEndsAt - Date.now();
      if (remMs <= 0) {
        setSleepTimerEndsAt(null);
        setSleepCountdownLabel('');
        if (audioRef.current && !audioRef.current.paused) {
          audioRef.current.pause();
          setIsPlaying(false);
        }
        onShowToast?.('Sleep timer paused music cleanly.', 'info');
        return;
      }
      const totalSec = Math.ceil(remMs / 1000);
      const m = Math.floor(totalSec / 60);
      const s = totalSec % 60;
      setSleepCountdownLabel(`${m}:${String(s).padStart(2, '0')}`);
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [sleepTimerEndsAt]);

  // Sync audio volume (0–200% Studio Boost) & 5-band Equalizer live
  const syncAudioGainAndEq = () => {
    applyStudioAudioEnhancement(audioRef.current, volumePercentRef.current, {
      muted: isMutedRef.current,
      eqBandsDb: eqBandsRef.current
    });
  };

  useEffect(() => {
    syncAudioGainAndEq();
    try {
      localStorage.setItem('nova_musify_volume_pct', String(volumePercent));
    } catch {}
  }, [volumePercent, isMuted, eqBands]);

  useEffect(() => {
    if (audioRef.current) {
      try {
        audioRef.current.playbackRate = playbackSpeed;
      } catch {}
    }
  }, [playbackSpeed, audioSrc]);

  // Responsive Song Cursor / Timeline Seek Engine (zero snap-back, supports drag, tap, & pre-load seek)
  const effectiveDurationSec = Math.max(
    durationSec || 0,
    currentTrack?.duration || 0,
    currentTrack?.totalDuration || 0
  );
  const displayedTimeSec = scrubPreviewSec !== null ? scrubPreviewSec : currentTimeSec;
  const displayedProgressPct = computeMusicProgressPercent(displayedTimeSec, effectiveDurationSec);

  const commitSeekToSec = (rawSec: number) => {
    const maxBound = effectiveDurationSec > 0 ? effectiveDurationSec : 600;
    const clamped = clampMusicSeekTime(rawSec, maxBound);
    setScrubPreviewSec(null);
    setCurrentTimeSec(clamped);
    seekLockUntilRef.current = Date.now() + 550;

    const audio = audioRef.current;
    if (!audio) return;
    if (audio.readyState >= 1) {
      pendingSeekSecRef.current = null;
      try {
        audio.currentTime = clamped;
      } catch {}
    } else {
      pendingSeekSecRef.current = clamped;
    }
  };

  const handleStepSeek = (deltaSec: number) => {
    const maxBound = effectiveDurationSec > 0 ? effectiveDurationSec : 600;
    const next = stepMusicSeekTime(displayedTimeSec, deltaSec, maxBound);
    commitSeekToSec(next);
  };

  // Resolve and load audio source when active track changes
  useEffect(() => {
    if (!currentTrack) return;
    let active = true;
    isScrubbingRef.current = false;
    seekLockUntilRef.current = 0;
    pendingSeekSecRef.current = null;
    setScrubPreviewSec(null);
    setIsBuffering(true);
    setCurrentTimeSec(0);
    setDurationSec(currentTrack.duration || currentTrack.totalDuration || 0);

    const resolveSrc = async () => {
      if (blobUrlRef.current) {
        try { URL.revokeObjectURL(blobUrlRef.current); } catch {}
        blobUrlRef.current = null;
      }
      const offline = await getOfflineMusifyTrackRecord(currentTrack.id);
      if (!active) return;
      if (offline?.audioBlob) {
        const objUrl = URL.createObjectURL(offline.audioBlob);
        blobUrlRef.current = objUrl;
        setUsingOfflineAudio(true);
        setAudioSrc(objUrl);
      } else {
        setUsingOfflineAudio(false);
        setAudioSrc(
          api.getMusifyAudioStreamUrl(currentTrack.url, false, undefined, {
            title: currentTrack.title,
            artist: currentTrack.artist
          })
        );
      }
    };
    void resolveSrc();

    // MediaSession metadata for background / lockscreen controls
    try {
      if ('mediaSession' in navigator) {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: currentTrack.title,
          artist: currentTrack.artist || 'NOVA Musify',
          artwork: [
            {
              src: currentTrack.cover || DEFAULT_AUDIO_COVER_DATA_URI,
              sizes: '500x500',
              type: 'image/jpeg'
            }
          ]
        });
        navigator.mediaSession.setActionHandler('play', () => {
          resumeSharedBoostAudioContext();
          audioRef.current?.play().catch(() => {});
        });
        navigator.mediaSession.setActionHandler('pause', () => {
          audioRef.current?.pause();
        });
        navigator.mediaSession.setActionHandler('previoustrack', () => {
          handlePrevTrack();
        });
        navigator.mediaSession.setActionHandler('nexttrack', () => {
          handleNextTrack(true);
        });
      }
    } catch {}

    return () => {
      active = false;
    };
  }, [currentTrack?.id, currentTrack?.url]);

  // Start playing track & set up flow queue
  const playTrackInFlow = (track: MusicTrack, contextList?: MusicTrack[], forceShuffle?: boolean) => {
    resumeSharedBoostAudioContext();
    onMusifyPlaybackStart?.();

    const baseList =
      contextList && contextList.length > 0
        ? contextList
        : queueRef.current.some((t) => t.id === track.id)
        ? queueRef.current
        : [track, ...feedTracksRef.current.filter((t) => t.id !== track.id).slice(0, 40)];

    const shouldShuffle = typeof forceShuffle === 'boolean' ? forceShuffle : shuffleEnabled;
    const nextQueue = shouldShuffle ? buildMusifyShuffleOrder(baseList, track.id) : baseList;
    const nextIdx = Math.max(
      0,
      nextQueue.findIndex((t) => t.id === track.id)
    );

    setQueue(nextQueue);
    setCurrentTrackIndex(nextIdx);
    setIsPlaying(true);

    // Record recently played
    setRecentlyPlayed((prev) => {
      const updated = [track, ...prev.filter((t) => t.id !== track.id)].slice(0, 30);
      persistMusifyProfile({ recentlyPlayed: updated });
      return updated;
    });
  };

  const handleTogglePlayPause = () => {
    resumeSharedBoostAudioContext();
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      onMusifyPlaybackStart?.();
      audio
        .play()
        .then(() => {
          setIsPlaying(true);
          syncAudioGainAndEq();
        })
        .catch(() => {});
    } else {
      audio.pause();
      setIsPlaying(false);
    }
  };

  const handleNextTrack = (manual = false) => {
    const q = queueRef.current;
    const idx = currentIndexRef.current;
    const nextIdx = computeNextMusifyTrackIndex({
      currentIndex: idx,
      queueLength: q.length,
      repeatMode: repeatModeRef.current,
      direction: 'next',
      manual
    });

    if (nextIdx !== null) {
      if (nextIdx === idx && audioRef.current) {
        audioRef.current.currentTime = 0;
        audioRef.current.play().catch(() => {});
        return;
      }
      setCurrentTrackIndex(nextIdx);
      setIsPlaying(true);
      const nextTrack = q[nextIdx];
      if (nextTrack) {
        setRecentlyPlayed((prev) => {
          const updated = [nextTrack, ...prev.filter((t) => t.id !== nextTrack.id)].slice(0, 30);
          persistMusifyProfile({ recentlyPlayed: updated });
          return updated;
        });
      }
      return;
    }

    // Queue finished & Repeat Off -> Autoplay Radio if enabled
    if (autoplayRadioRef.current && feedTracksRef.current.length > 0) {
      const seen = new Set(q.map((t) => t.id));
      const fresh = feedTracksRef.current.filter((t) => !seen.has(t.id)).slice(0, 20);
      if (fresh.length > 0) {
        const merged = [...q, ...fresh];
        setQueue(merged);
        setCurrentTrackIndex(q.length);
        setIsPlaying(true);
        return;
      }
    }
    setIsPlaying(false);
  };

  const handlePrevTrack = () => {
    const audio = audioRef.current;
    if (audio && audio.currentTime > 3) {
      audio.currentTime = 0;
      return;
    }
    const prevIdx = computeNextMusifyTrackIndex({
      currentIndex: currentIndexRef.current,
      queueLength: queueRef.current.length,
      repeatMode: repeatModeRef.current,
      direction: 'prev',
      manual: true
    });
    if (prevIdx !== null) {
      setCurrentTrackIndex(prevIdx);
      setIsPlaying(true);
    }
  };

  const handleToggleShuffle = () => {
    const next = !shuffleEnabled;
    setShuffleEnabled(next);
    if (next && queue.length > 1 && currentTrack) {
      const reordered = buildMusifyShuffleOrder(queue, currentTrack.id);
      setQueue(reordered);
      setCurrentTrackIndex(0);
    }
    onShowToast?.(next ? 'Shuffle flow enabled' : 'Shuffle off', 'info');
  };

  const handleCycleRepeat = () => {
    const next: MusifyRepeatMode =
      repeatMode === 'off' ? 'all' : repeatMode === 'all' ? 'one' : 'off';
    setRepeatMode(next);
    onShowToast?.(
      next === 'one' ? 'Repeat current song' : next === 'all' ? 'Repeat queue flow' : 'Repeat off',
      'info'
    );
  };

  const handleQueuePlayNext = (track: MusicTrack) => {
    if (!currentTrack || queue.length === 0) {
      playTrackInFlow(track);
      return;
    }
    const filtered = queue.filter((t, i) => t.id !== track.id || i === currentTrackIndex);
    const curPos = filtered.findIndex((t) => t.id === currentTrack.id);
    const insertAt = curPos >= 0 ? curPos + 1 : 0;
    const nextQueue = [...filtered.slice(0, insertAt), track, ...filtered.slice(insertAt)];
    setQueue(nextQueue);
    onShowToast?.(`"${track.title}" will play next`, 'success');
  };

  const handleAddToQueue = (track: MusicTrack) => {
    if (!currentTrack || queue.length === 0) {
      playTrackInFlow(track);
      return;
    }
    if (queue.some((t) => t.id === track.id)) {
      onShowToast?.(`"${track.title}" is already in queue`, 'info');
      return;
    }
    setQueue((prev) => [...prev, track]);
    onShowToast?.(`Added "${track.title}" to queue`, 'success');
  };

  const handleToggleLikeTrack = (track: MusicTrack) => {
    const exists = likedIdSet.has(track.id);
    const updated = exists
      ? likedTracks.filter((t) => t.id !== track.id)
      : [track, ...likedTracks.filter((t) => t.id !== track.id)];
    setLikedTracks(updated);
    persistMusifyProfile({ likedTracks: updated });
    onShowToast?.(exists ? `Removed from Liked Songs` : `Added "${track.title}" to Liked Songs`, 'success');
  };

  const handleToggleFavoriteArtist = (artistName: string) => {
    const clean = artistName.trim();
    if (!clean) return;
    const exists = favoriteArtistSet.has(clean.toLowerCase());
    const updated = exists
      ? favoriteArtists.filter((a) => a.toLowerCase() !== clean.toLowerCase())
      : [clean, ...favoriteArtists];
    setFavoriteArtists(updated);
    persistMusifyProfile({ favoriteArtists: updated, onboardingCompleted: true });
    onShowToast?.(
      exists ? `Unfollowed ${clean}` : `Following ${clean} — Feed personalized`,
      'success'
    );
  };

  const dismissArtistOnboarding = (withToast = false) => {
    hasPromptedOnboardingRef.current = true;
    setOnboardingCompleted(true);
    setShowArtistOnboarding(false);
    markLocalOnboardingCompleted();
    persistMusifyProfile({ onboardingCompleted: true });
    if (withToast) {
      onShowToast?.('Saved preference — Pick artists anytime via Pick Artists button', 'info');
    }
  };

  const handleSaveArtistOnboarding = () => {
    const updated = Array.from(new Set(artistDraftSelection.map((s) => s.trim()).filter(Boolean)));
    hasPromptedOnboardingRef.current = true;
    setFavoriteArtists(updated);
    setOnboardingCompleted(true);
    setShowArtistOnboarding(false);
    markLocalOnboardingCompleted();
    persistMusifyProfile({ favoriteArtists: updated, onboardingCompleted: true });
    if (updated.length > 0) {
      onShowToast?.(`Personalized NOVA Musify for ${updated.length} artist${updated.length === 1 ? '' : 's'}!`, 'success');
    }
  };

  const openArtistSpotlight = async (artistName: string) => {
    const clean = artistName.trim();
    if (!clean) return;
    setSpotlightArtist(clean);
    setSpotlightLoading(true);
    try {
      const [catRes, liveRes] = await Promise.all([
        api.getMusicCatalog({ artist: clean, limit: 80 }),
        api.searchMusic(clean)
      ]);
      const seen = new Set<string>();
      const combined: MusicTrack[] = [];
      for (const rawTrack of [...catRes.tracks, ...liveRes]) {
        if (!rawTrack?.id || !isSingleMusicTrack(rawTrack) || seen.has(rawTrack.id)) continue;
        seen.add(rawTrack.id);
        combined.push(cleanTrackDisplay(rawTrack));
      }
      setSpotlightTracks(combined);
    } finally {
      setSpotlightLoading(false);
    }
  };

  const handleImportLocalAudio = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!ownsUploadRights) {
      onShowToast?.('Please confirm you hold rights to the uploaded audio.', 'info');
      return;
    }
    const cleanTitle = file.name.replace(/\.[^/.]+$/, '').trim() || 'Imported Track';
    const objUrl = URL.createObjectURL(file);
    const localTrack: MusicTrack = {
      id: `imported_${Date.now().toString(36)}`,
      title: cleanTitle,
      artist: currentUser?.fullName || 'Local Import',
      genre: 'custom',
      cover: buildArtistAvatarFallbackUri(cleanTitle),
      url: objUrl,
      duration: 180,
      totalDuration: 180,
      isFullSong: true,
      snippetStart: 0,
      snippetEnd: 180
    };
    try {
      const uploaded = await api.uploadAudio(file);
      if (uploaded?.url) localTrack.url = uploaded.url;
    } catch {}
    playTrackInFlow(localTrack, [localTrack, ...feedTracks.slice(0, 20)]);
    onShowToast?.(`Playing imported track "${cleanTitle}"`, 'success');
  };

  const featuredArtistsDisplay = useMemo(() => {
    const byLower = new Map<string, MusifyArtistItem>();
    for (const a of artistsDirectory) {
      if (a?.name) byLower.set(a.name.toLowerCase(), a);
    }
    const pool = favoriteArtists.length > 0 ? favoriteArtists : CURATED_FAVORITE_ARTISTS_SEED;
    const seen = new Set<string>();
    const result: Array<{ name: string; cover: string; trackCount: number }> = [];
    for (const name of pool) {
      const low = name.toLowerCase();
      if (seen.has(low)) continue;
      seen.add(low);
      const dirMatch = byLower.get(low);
      const mixMatch = artistMixes.find((m) => m.artist.toLowerCase() === low);
      const trackMatch = [...feedTracks, ...bollywoodTracks, ...hollywoodTracks].find((t) =>
        t.artist.toLowerCase().includes(low)
      );
      const realCover = mixMatch?.cover || dirMatch?.cover || trackMatch?.cover || '';
      result.push({
        name,
        cover: realCover && !realCover.startsWith('data:') ? realCover : buildArtistAvatarFallbackUri(name),
        trackCount: mixMatch?.trackCount || dirMatch?.trackCount || 25
      });
    }
    for (const extra of artistsDirectory) {
      if (result.length >= 10) break;
      const low = extra.name.toLowerCase();
      if (seen.has(low)) continue;
      seen.add(low);
      result.push({
        name: extra.name,
        cover: extra.cover && !extra.cover.startsWith('data:') ? extra.cover : buildArtistAvatarFallbackUri(extra.name),
        trackCount: extra.trackCount
      });
    }
    return result.slice(0, 10);
  }, [favoriteArtists, artistsDirectory, artistMixes, feedTracks, bollywoodTracks, hollywoodTracks]);

  const handleCreatePlaylist = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newPlaylistName.trim();
    if (!name) return;
    const created: MusifyPlaylist = {
      id: `pl_${Date.now().toString(36)}`,
      name,
      createdAt: Date.now(),
      tracks: playlistPickerTrack ? [playlistPickerTrack] : []
    };
    const updated = [created, ...playlists];
    setPlaylists(updated);
    setNewPlaylistName('');
    setSelectedPlaylistId(created.id);
    if (playlistPickerTrack) {
      onShowToast?.(`Created "${name}" with "${playlistPickerTrack.title}"`, 'success');
      setPlaylistPickerTrack(null);
    } else {
      onShowToast?.(`Playlist "${name}" created`, 'success');
    }
    persistMusifyProfile({ playlists: updated });
  };

  const handleAddTrackToPlaylist = (playlistId: string, track: MusicTrack) => {
    const updated = playlists.map((pl) => {
      if (pl.id !== playlistId) return pl;
      if (pl.tracks.some((t) => t.id === track.id)) return pl;
      return { ...pl, tracks: [track, ...pl.tracks] };
    });
    setPlaylists(updated);
    persistMusifyProfile({ playlists: updated });
    const targetPl = playlists.find((p) => p.id === playlistId);
    onShowToast?.(`Added to "${targetPl?.name || 'Playlist'}"`, 'success');
    setPlaylistPickerTrack(null);
  };

  const handleRemoveFromPlaylist = (playlistId: string, trackId: string) => {
    const updated = playlists.map((pl) =>
      pl.id === playlistId ? { ...pl, tracks: pl.tracks.filter((t) => t.id !== trackId) } : pl
    );
    setPlaylists(updated);
    persistMusifyProfile({ playlists: updated });
  };

  const handleDeletePlaylist = (playlistId: string) => {
    const updated = playlists.filter((p) => p.id !== playlistId);
    setPlaylists(updated);
    if (selectedPlaylistId === playlistId) setSelectedPlaylistId(null);
    persistMusifyProfile({ playlists: updated });
    onShowToast?.('Playlist deleted', 'info');
  };

  const offlineSummary = useMemo(() => computeMusifyOfflineSummary(offlineTracks), [offlineTracks]);
  const filteredOffline = useMemo(
    () => filterOfflineMusifyTracks(offlineTracks, offlineQuery),
    [offlineTracks, offlineQuery]
  );

  const selectedPlaylist = useMemo(
    () => playlists.find((p) => p.id === selectedPlaylistId) || null,
    [playlists, selectedPlaylistId]
  );

  const handleSelectEqPreset = (presetId: MusifyEqPresetId) => {
    setEqPreset(presetId);
    setEqBands([...MUSIFY_EQ_PRESETS[presetId].bands]);
  };

  const handleEqBandChange = (bandIndex: number, dbValue: number) => {
    setEqBands((prev) => {
      const next = [...prev] as [number, number, number, number, number];
      next[bandIndex] = dbValue;
      return next;
    });
  };

  const renderInteractiveSeekCursor = (variant: 'inline' | 'mini' | 'full', testIdPrefix: string) => {
    const maxSlider = effectiveDurationSec > 0 ? effectiveDurationSec : 180;
    const curVal = Math.min(displayedTimeSec, maxSlider);
    const isLightBg = variant === 'inline';

    return (
      <div
        className={`w-full select-none ${
          variant === 'inline'
            ? 'mt-2 pt-2 border-t border-zinc-200/70 dark:border-zinc-800/80'
            : variant === 'mini'
            ? 'px-3 pt-2 pb-1 bg-white/[0.03] border-b border-white/10'
            : 'space-y-1.5'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid={`${testIdPrefix}-rewind-10`}
            onClick={() => handleStepSeek(-10)}
            aria-label="Rewind 10 seconds"
            className={`shrink-0 px-1.5 py-1 rounded-md text-[10px] font-bold tabular-nums cursor-pointer transition-colors ${
              isLightBg
                ? 'bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-700'
                : 'bg-white/10 text-zinc-200 hover:bg-white/20'
            }`}
          >
            -10s
          </button>

          <span
            className={`text-[11px] font-mono tabular-nums shrink-0 ${
              isLightBg ? 'text-zinc-600 dark:text-zinc-300' : 'text-zinc-300'
            }`}
          >
            {formatDurationSec(curVal)}
          </span>

          <div className="relative flex-1 h-7 flex items-center group">
            <div
              className={`w-full h-1.5 rounded-full overflow-hidden ${
                isLightBg ? 'bg-zinc-200 dark:bg-zinc-800' : 'bg-white/15'
              }`}
            >
              <div
                className="h-full bg-emerald-500 rounded-full"
                style={{ width: `${displayedProgressPct}%` }}
              />
            </div>
            <div
              className="pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-emerald-400 border-2 border-white shadow-md"
              style={{ left: `${displayedProgressPct}%` }}
            />
            <input
              type="range"
              data-testid={`${testIdPrefix}-seek-slider`}
              aria-label="Control song cursor position"
              min={0}
              max={maxSlider}
              step={0.25}
              value={curVal}
              onPointerDown={() => {
                isScrubbingRef.current = true;
              }}
              onTouchStart={() => {
                isScrubbingRef.current = true;
              }}
              onMouseDown={() => {
                isScrubbingRef.current = true;
              }}
              onChange={(e) => {
                const sec = Number(e.target.value);
                setScrubPreviewSec(sec);
                // Commit immediately on click-to-jump or keyboard arrow step when not mid-drag
                if (!isScrubbingRef.current) {
                  commitSeekToSec(sec);
                }
              }}
              onPointerUp={(e) => {
                isScrubbingRef.current = false;
                commitSeekToSec(Number(e.currentTarget.value));
              }}
              onTouchEnd={(e) => {
                isScrubbingRef.current = false;
                commitSeekToSec(Number(e.currentTarget.value));
              }}
              onMouseUp={(e) => {
                isScrubbingRef.current = false;
                commitSeekToSec(Number(e.currentTarget.value));
              }}
              onKeyUp={(e) => {
                isScrubbingRef.current = false;
                commitSeekToSec(Number(e.currentTarget.value));
              }}
              onPointerCancel={() => {
                isScrubbingRef.current = false;
                setScrubPreviewSec(null);
              }}
              onTouchCancel={() => {
                isScrubbingRef.current = false;
                setScrubPreviewSec(null);
              }}
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer m-0"
            />
          </div>

          <span
            className={`text-[11px] font-mono tabular-nums shrink-0 ${
              isLightBg ? 'text-zinc-500 dark:text-zinc-400' : 'text-zinc-400'
            }`}
          >
            {formatDurationSec(effectiveDurationSec)}
          </span>

          <button
            type="button"
            data-testid={`${testIdPrefix}-forward-10`}
            onClick={() => handleStepSeek(10)}
            aria-label="Forward 10 seconds"
            className={`shrink-0 px-1.5 py-1 rounded-md text-[10px] font-bold tabular-nums cursor-pointer transition-colors ${
              isLightBg
                ? 'bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-700'
                : 'bg-white/10 text-zinc-200 hover:bg-white/20'
            }`}
          >
            +10s
          </button>
        </div>
      </div>
    );
  };

  const renderTrackRow = (track: MusicTrack, listContext: MusicTrack[], index?: number) => {
    const isCurrent = currentTrack?.id === track.id;
    const isLiked = likedIdSet.has(track.id);
    const isSaved = offlineTrackIdSet.has(track.id);
    const dlProgress = downloadSnapshot.downloadingMap[track.id];
    const isDownloading = dlProgress !== undefined;
    const artistsList = splitMusifyArtistsList(track.artist);

    return (
      <div
        key={`${track.id}-${index ?? 0}`}
        data-testid={`musify-track-row-${track.id}`}
        className={`px-2.5 py-2 rounded-xl border transition-colors ${
          isCurrent
            ? 'bg-emerald-500/10 border-emerald-500/35'
            : 'bg-white dark:bg-[#14161D] border-zinc-200/80 dark:border-zinc-800/80 hover:border-zinc-300 dark:hover:border-zinc-700'
        }`}
      >
        <div className="flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <button
            type="button"
            data-testid={`musify-play-btn-${track.id}`}
            onClick={() => (isCurrent ? handleTogglePlayPause() : playTrackInFlow(track, listContext))}
            className="relative w-12 h-12 rounded-xl overflow-hidden bg-zinc-900 shrink-0 cursor-pointer group border border-zinc-200 dark:border-zinc-800"
            aria-label={isCurrent && isPlaying ? `Pause ${track.title}` : `Play ${track.title}`}
          >
            <img
              src={track.cover || DEFAULT_AUDIO_COVER_DATA_URI}
              alt={track.title}
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={(e) => {
                e.currentTarget.src = DEFAULT_AUDIO_COVER_DATA_URI;
              }}
              className="w-full h-full object-cover"
            />
            <div
              className={`absolute inset-0 flex items-center justify-center transition-opacity ${
                isCurrent ? 'bg-black/55 opacity-100' : 'bg-black/45 opacity-0 group-hover:opacity-100'
              }`}
            >
              <i
                className={`fa-solid ${
                  isCurrent && isPlaying ? 'fa-pause text-emerald-400' : 'fa-play text-white ml-0.5'
                } text-sm`}
              ></i>
            </div>
          </button>

          <div className="min-w-0 flex-1">
            <button
              type="button"
              onClick={() => (isCurrent ? handleTogglePlayPause() : playTrackInFlow(track, listContext))}
              className="text-left block w-full truncate cursor-pointer"
            >
              <span
                className={`text-sm font-semibold truncate ${
                  isCurrent ? 'text-emerald-600 dark:text-emerald-400' : 'text-zinc-950 dark:text-white'
                }`}
              >
                {track.title}
              </span>
            </button>
            <div className="flex items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 truncate">
              <div className="flex items-center gap-1 truncate">
                {(artistsList.length > 0 ? artistsList : [track.artist || 'Artist']).map((artistName, aIdx) => (
                  <React.Fragment key={`${artistName}-${aIdx}`}>
                    {aIdx > 0 && <span aria-hidden="true">,</span>}
                    <button
                      type="button"
                      onClick={() => openArtistSpotlight(artistName)}
                      className="hover:text-emerald-600 dark:hover:text-emerald-400 hover:underline truncate cursor-pointer"
                    >
                      {artistName}
                    </button>
                  </React.Fragment>
                ))}
              </div>
              {track.duration ? (
                <>
                  <span aria-hidden="true">&middot;</span>
                  <span className="font-mono tabular-nums shrink-0">{formatDurationSec(track.duration)}</span>
                </>
              ) : null}
              {isSaved && (
                <>
                  <span aria-hidden="true">&middot;</span>
                  <span className="text-emerald-600 dark:text-emerald-400 font-semibold shrink-0">Offline</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            data-testid={`musify-like-btn-${track.id}`}
            onClick={() => handleToggleLikeTrack(track)}
            aria-label={isLiked ? `Unlike ${track.title}` : `Like ${track.title}`}
            className={`min-w-[40px] min-h-[40px] rounded-lg flex items-center justify-center cursor-pointer transition-colors ${
              isLiked
                ? 'text-rose-500 bg-rose-500/10'
                : 'text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800'
            }`}
          >
            <i className={`fa-${isLiked ? 'solid' : 'regular'} fa-heart text-xs`}></i>
          </button>

          <button
            type="button"
            onClick={() => handleQueuePlayNext(track)}
            title="Play Next in Queue"
            aria-label={`Play ${track.title} next`}
            className="hidden sm:flex min-w-[38px] min-h-[38px] rounded-lg items-center justify-center text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <i className="fa-solid fa-forward-step text-xs"></i>
          </button>

          <button
            type="button"
            onClick={() => setPlaylistPickerTrack(track)}
            title="Add to Playlist"
            aria-label={`Add ${track.title} to playlist`}
            className="min-w-[38px] min-h-[38px] rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <i className="fa-solid fa-list-check text-xs"></i>
          </button>

          <button
            type="button"
            data-testid={`musify-download-btn-${track.id}`}
            onClick={() => {
              if (isDownloading) {
                cancelMusifyDownload(track.id);
              } else if (isSaved) {
                void exportMusifyAudioFile(track, onShowToast);
              } else {
                void startMusifyOfflineDownload(track, onShowToast);
              }
            }}
            title={
              isDownloading
                ? 'Tap to cancel download'
                : isSaved
                ? 'Saved Offline — Tap to export audio file'
                : 'Download to Offline Music Library'
            }
            className={`min-h-[38px] px-2.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
              isDownloading
                ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                : isSaved
                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-700'
            }`}
          >
            <i
              className={`fa-solid ${
                isDownloading ? 'fa-spinner fa-spin' : isSaved ? 'fa-circle-check' : 'fa-download'
              } text-[11px]`}
            ></i>
            <span className="hidden md:inline tabular-nums">
              {isDownloading ? `${dlProgress}%` : isSaved ? 'Saved' : 'Save'}
            </span>
          </button>
        </div>
        </div>
        {isCurrent && renderInteractiveSeekCursor('inline', `musify-row-${track.id}`)}
      </div>
    );
  };

  return (
    <div data-testid="nova-musify-root" className="space-y-4 pb-20">
      {/* Hidden continuous-flow audio element */}
      <audio
        ref={audioRef}
        src={audioSrc || undefined}
        autoPlay={isPlaying}
        preload="auto"
        onLoadStart={() => setIsBuffering(true)}
        onCanPlay={(e) => {
          setIsBuffering(false);
          syncAudioGainAndEq();
          e.currentTarget.playbackRate = playbackSpeed;
          if (pendingSeekSecRef.current !== null && e.currentTarget.readyState >= 1) {
            const target = clampMusicSeekTime(
              pendingSeekSecRef.current,
              Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0
                ? e.currentTarget.duration
                : effectiveDurationSec || 600
            );
            pendingSeekSecRef.current = null;
            try {
              e.currentTarget.currentTime = target;
            } catch {}
          }
          if (isPlaying && e.currentTarget.paused) {
            e.currentTarget.play().catch(() => {});
          }
        }}
        onPlay={() => {
          setIsPlaying(true);
          setIsBuffering(false);
          syncAudioGainAndEq();
        }}
        onPause={() => {
          if (!audioRef.current?.ended) {
            setIsPlaying(false);
          }
        }}
        onTimeUpdate={(e) => {
          if (!isScrubbingRef.current && Date.now() >= seekLockUntilRef.current) {
            setCurrentTimeSec(e.currentTarget.currentTime || 0);
          }
          if (Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0) {
            setDurationSec(e.currentTarget.duration);
          }
        }}
        onDurationChange={(e) => {
          if (Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0) {
            setDurationSec(e.currentTarget.duration);
          }
        }}
        onSeeked={(e) => {
          seekLockUntilRef.current = 0;
          if (!isScrubbingRef.current) {
            setCurrentTimeSec(e.currentTarget.currentTime || 0);
          }
        }}
        onLoadedMetadata={(e) => {
          syncAudioGainAndEq();
          e.currentTarget.playbackRate = playbackSpeed;
          const dur =
            Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0
              ? e.currentTarget.duration
              : effectiveDurationSec;
          if (dur > 0) {
            setDurationSec(dur);
          }
          if (pendingSeekSecRef.current !== null) {
            const target = clampMusicSeekTime(pendingSeekSecRef.current, dur || 600);
            pendingSeekSecRef.current = null;
            try {
              e.currentTarget.currentTime = target;
            } catch {}
          }
        }}
        onEnded={() => handleNextTrack(false)}
        onError={() => {
          setIsBuffering(false);
          // Gracefully skip unavailable upstream track in continuous flow
          if (queueRef.current.length > 1) {
            onShowToast?.(`Skipped unavailable stream "${currentTrack?.title || 'track'}"`, 'info');
            handleNextTrack(true);
          } else {
            setIsPlaying(false);
          }
        }}
      />

      {/* NOVA Musify Studio Header & Clean Navigation Bar */}
      <div className="bg-[#0B0D12] text-white rounded-3xl border border-white/10 p-4 sm:p-5 space-y-4 shadow-xl">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-tr from-emerald-500 to-teal-400 text-black flex items-center justify-center text-lg shadow-lg shadow-emerald-500/25 shrink-0">
              <i className="fa-solid fa-headphones"></i>
            </div>
            <div className="min-w-0">
              <h2 className="font-display font-extrabold text-lg sm:text-xl text-white leading-tight truncate">
                Nova Musify
              </h2>
              <p className="text-[11px] sm:text-xs text-zinc-400 truncate">
                Full song streaming &middot; Offline library &amp; playlists &middot; 200% Boost &amp; 5-Band EQ
              </p>
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!headerSearchDraft.trim()) {
                setSpotlightArtist(null);
                setSection('search');
                return;
              }
              setSearchQuery(headerSearchDraft.trim());
              setSpotlightArtist(null);
              setSection('search');
            }}
            className="flex items-center gap-2 flex-1 min-w-[240px] max-w-md justify-end"
          >
            <div className="relative flex-1 min-w-0">
              <i className="fa-solid fa-magnifying-glass absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400 text-xs"></i>
              <input
                type="text"
                value={headerSearchDraft}
                onChange={(e) => setHeaderSearchDraft(e.target.value)}
                placeholder="Search any song..."
                aria-label="Quick search songs"
                className="w-full min-h-[40px] pl-9 pr-3 py-1.5 rounded-2xl bg-white/[0.06] border border-white/10 text-xs text-white placeholder-zinc-400 focus:outline-none focus:border-emerald-500"
              />
            </div>
            <button
              type="submit"
              className="min-h-[40px] px-4 py-1.5 rounded-2xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              Search
            </button>
            <button
              type="button"
              onClick={() => {
                if (currentTrack) {
                  setShowFullPlayer(true);
                  setPlayerPanelTab('equalizer');
                } else if (feedTracks.length > 0) {
                  playTrackInFlow(feedTracks[0], feedTracks);
                  setShowFullPlayer(true);
                  setPlayerPanelTab('equalizer');
                } else {
                  onShowToast?.('Play any song to open the 5-Band Studio Equalizer', 'info');
                }
              }}
              aria-label="Open equalizer and 200% volume boost"
              title={`Studio Equalizer · ${volumePercent}% Volume`}
              className={`min-w-[40px] min-h-[40px] px-2.5 rounded-2xl border flex items-center justify-center gap-1 text-xs font-bold shrink-0 cursor-pointer transition-colors ${
                volumePercent > 100
                  ? 'bg-amber-500/15 border-amber-400/40 text-amber-300'
                  : 'bg-white/[0.06] border-white/10 text-zinc-200 hover:bg-white/[0.12]'
              }`}
            >
              <i className="fa-solid fa-sliders text-xs"></i>
              <span className="hidden xl:inline tabular-nums">{volumePercent}%</span>
            </button>
          </form>
        </div>

        {/* Navigation Row + Import MP3/WAV + Pick Artists */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1 border-t border-white/10">
          <div className="w-full sm:w-auto flex flex-wrap sm:flex-nowrap items-center gap-1 p-1 rounded-xl bg-white/[0.05]">
            {[
              { id: 'discover', label: 'Discover', icon: 'fa-compass' },
              { id: 'search', label: 'Search', icon: 'fa-magnifying-glass' },
              { id: 'library', label: `Library (${offlineTracks.length})`, icon: 'fa-compact-disc' },
              { id: 'artists', label: 'Artists', icon: 'fa-microphone-lines' }
            ].map((tab) => {
              const active = section === tab.id && !spotlightArtist;
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-testid={`musify-tab-${tab.id}`}
                  onClick={() => {
                    setSpotlightArtist(null);
                    setSection(tab.id as MusifySection);
                  }}
                  className={`min-h-[36px] px-2.5 sm:px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    active
                      ? 'bg-white text-black shadow-sm'
                      : 'text-zinc-300 hover:text-white'
                  }`}
                >
                  <i className={`fa-solid ${tab.icon} text-[11px]`}></i>
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <label className="hidden md:flex items-center gap-1.5 text-[11px] text-zinc-400 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={ownsUploadRights}
                onChange={(e) => setOwnsUploadRights(e.target.checked)}
                className="rounded border-white/20 accent-rose-500"
              />
              <span>I own rights</span>
            </label>
            <input
              ref={importAudioInputRef}
              type="file"
              accept="audio/*"
              onChange={handleImportLocalAudio}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => importAudioInputRef.current?.click()}
              className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-zinc-200 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <i className="fa-solid fa-upload text-[11px]"></i>
              <span>Import MP3/WAV</span>
            </button>
            <button
              type="button"
              data-testid="musify-pick-artists-btn"
              onClick={() => {
                setArtistDraftSelection(favoriteArtists);
                setShowArtistOnboarding(true);
              }}
              className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <i className="fa-solid fa-user-check text-[11px]"></i>
              <span>Pick Artists</span>
            </button>
          </div>
        </div>
      </div>

      {/* Active Artist Spotlight Subview */}
      {spotlightArtist && (
        <div className="space-y-4">
          <div className="bg-[#0E1117] text-white rounded-3xl border border-white/10 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5 min-w-0">
              <button
                type="button"
                onClick={() => setSpotlightArtist(null)}
                aria-label="Back from artist"
                className="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer shrink-0"
              >
                <i className="fa-solid fa-arrow-left text-xs"></i>
              </button>
              <img
                src={spotlightTracks[0]?.cover || buildArtistAvatarFallbackUri(spotlightArtist)}
                alt={spotlightArtist}
                referrerPolicy="no-referrer"
                onError={(e) => {
                  e.currentTarget.src = buildArtistAvatarFallbackUri(spotlightArtist);
                }}
                className="w-14 h-14 rounded-full object-cover border border-white/15 shrink-0"
              />
              <div className="min-w-0">
                <h3 className="font-display font-bold text-lg text-white truncate">
                  {spotlightArtist}
                </h3>
                <p className="text-xs text-zinc-400">
                  {spotlightLoading ? 'Loading discography...' : `${spotlightTracks.length} songs ready to stream & download`}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => handleToggleFavoriteArtist(spotlightArtist)}
                className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${
                  favoriteArtistSet.has(spotlightArtist.toLowerCase())
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                    : 'bg-white/10 text-white'
                }`}
              >
                {favoriteArtistSet.has(spotlightArtist.toLowerCase()) ? 'Following' : 'Follow Artist'}
              </button>
              {spotlightTracks.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => playTrackInFlow(spotlightTracks[0], spotlightTracks, false)}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <i className="fa-solid fa-play text-[11px]"></i>
                    <span>Play All</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => playTrackInFlow(spotlightTracks[0], spotlightTracks, true)}
                    className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white text-black text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <i className="fa-solid fa-shuffle text-[11px]"></i>
                    <span>Shuffle</span>
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="space-y-2">
            {spotlightLoading ? (
              <div className="py-10 text-center text-sm text-zinc-500">Loading {spotlightArtist} songs...</div>
            ) : spotlightTracks.length === 0 ? (
              <div className="py-10 text-center text-sm text-zinc-500">No playable songs found for {spotlightArtist}.</div>
            ) : (
              spotlightTracks.map((t, idx) => renderTrackRow(t, spotlightTracks, idx))
            )}
          </div>
        </div>
      )}

      {/* DISCOVER TAB */}
      {!spotlightArtist && section === 'discover' && (
        <div className="space-y-6">
          {/* Mood / Vibe Selector Row */}
          <div className="flex items-center gap-2 overflow-x-auto pb-0.5 no-scrollbar">
            {MUSIFY_MOODS.map((m) => {
              const active = activeMoodId === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  data-testid={`musify-mood-${m.id}`}
                  onClick={() => {
                    setActiveMoodId(m.id);
                    setSelectedGenre(m.genre);
                  }}
                  className={`min-h-[38px] px-4 py-1.5 rounded-full text-xs font-bold whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer transition-colors ${
                    active
                      ? 'bg-emerald-500 text-black shadow-md shadow-emerald-500/20'
                      : 'bg-zinc-900 border border-white/10 text-zinc-300 hover:bg-zinc-800 hover:text-white'
                  }`}
                >
                  <i className={`fa-solid ${m.icon} text-[11px]`}></i>
                  <span>{m.label}</span>
                </button>
              );
            })}
          </div>

          {/* Spotlight New Release Card */}
          {feedTracks[0] && (
            <div className="space-y-2.5">
              <h3 className="font-display font-extrabold text-base sm:text-lg text-zinc-950 dark:text-white">
                New Release
              </h3>
              <div
                data-testid="musify-new-release-card"
                className="rounded-3xl bg-gradient-to-r from-[#131720] via-[#10131a] to-[#0b0d12] border border-white/10 p-4 sm:p-5 flex items-center justify-between gap-4 shadow-xl"
              >
                <div className="flex items-center gap-4 min-w-0 flex-1">
                  <img
                    src={feedTracks[0].cover || DEFAULT_AUDIO_COVER_DATA_URI}
                    alt={feedTracks[0].title}
                    referrerPolicy="no-referrer"
                    onError={(e) => {
                      e.currentTarget.src = DEFAULT_AUDIO_COVER_DATA_URI;
                    }}
                    className="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl object-cover bg-zinc-900 ring-1 ring-white/15 shrink-0 shadow-lg"
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <span className="inline-block text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                      Nova Spotlight · {formatDurationSec(feedTracks[0].duration || 210)}
                    </span>
                    <h4 className="font-display font-extrabold text-base sm:text-xl text-white truncate">
                      {feedTracks[0].title}
                    </h4>
                    <p className="text-xs sm:text-sm text-zinc-300 truncate">
                      {feedTracks[0].artist}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleToggleLikeTrack(feedTracks[0])}
                    aria-label="Like new release"
                    className={`w-11 h-11 rounded-full border flex items-center justify-center cursor-pointer transition-colors ${
                      likedIdSet.has(feedTracks[0].id)
                        ? 'bg-rose-500/20 border-rose-500/40 text-rose-400'
                        : 'bg-white/[0.06] border-white/10 text-zinc-300 hover:text-white'
                    }`}
                  >
                    <i className={`fa-${likedIdSet.has(feedTracks[0].id) ? 'solid' : 'regular'} fa-heart text-sm`}></i>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      currentTrack?.id === feedTracks[0].id
                        ? handleTogglePlayPause()
                        : playTrackInFlow(feedTracks[0], feedTracks)
                    }
                    aria-label={`Play ${feedTracks[0].title}`}
                    className="w-12 h-12 rounded-full bg-emerald-500 hover:bg-emerald-400 text-black flex items-center justify-center shadow-lg shadow-emerald-500/30 cursor-pointer transition-transform active:scale-95"
                  >
                    <i
                      className={`fa-solid ${
                        currentTrack?.id === feedTracks[0].id && isPlaying ? 'fa-pause' : 'fa-play ml-0.5'
                      } text-base`}
                    ></i>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Your Favorite Artists Carousel (Rich Artwork + Vinyl SVG Fallback — Zero 2-Letter Circles) */}
          {featuredArtistsDisplay.length > 0 && (
            <div className="space-y-3" data-testid="musify-favorite-artists-section">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display font-extrabold text-base sm:text-lg text-zinc-950 dark:text-white">
                  Your Favorite artists
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setArtistDraftSelection(favoriteArtists);
                    setShowArtistOnboarding(true);
                  }}
                  className="text-xs font-bold text-emerald-500 hover:text-emerald-400 cursor-pointer"
                >
                  Edit artists
                </button>
              </div>
              <div className="flex items-center gap-4 overflow-x-auto pb-1 no-scrollbar">
                {featuredArtistsDisplay.map((artist) => (
                  <button
                    key={artist.name}
                    type="button"
                    onClick={() => void openArtistSpotlight(artist.name)}
                    className="flex flex-col items-center gap-2 shrink-0 w-24 group cursor-pointer"
                  >
                    <div className="w-20 h-20 rounded-full p-[2px] bg-gradient-to-tr from-emerald-500/60 via-white/20 to-teal-400/60 group-hover:from-emerald-400 group-hover:to-teal-300 transition-all">
                      <img
                        src={artist.cover}
                        alt={artist.name}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          e.currentTarget.src = buildArtistAvatarFallbackUri(artist.name);
                        }}
                        className="w-full h-full rounded-full object-cover bg-zinc-900"
                      />
                    </div>
                    <span className="text-xs font-bold text-zinc-900 dark:text-zinc-100 truncate w-full text-center group-hover:text-emerald-400 transition-colors">
                      {artist.name}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Quick Mix Bar + New Playlist CTA */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 flex-wrap">
              {[
                { id: 'all' as const, label: 'All Mixes' },
                { id: 'bollywood' as const, label: 'Bollywood' },
                { id: 'hollywood' as const, label: 'Hollywood' }
              ].map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setMixFilter(chip.id)}
                  className={`min-h-[36px] px-4 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
                    mixFilter === chip.id
                      ? 'bg-white text-black'
                      : 'bg-zinc-900 border border-white/10 text-zinc-300 hover:bg-zinc-800'
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                setSection('library');
                setLibraryTab('playlists');
              }}
              className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-zinc-900 border border-white/10 hover:border-emerald-500/40 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <i className="fa-solid fa-plus text-[10px] text-emerald-400"></i>
              <span>New Playlist</span>
            </button>
          </div>

          {/* Personalized Artist Mixes Carousel */}
          {artistMixes.length > 0 && mixFilter === 'all' && (
            <div className="space-y-2.5">
              <h3 className="font-display font-bold text-base text-zinc-950 dark:text-white">
                Made For Your Artists
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                {artistMixes.map((mix) => (
                  <div
                    key={mix.artist}
                    className="rounded-2xl bg-white dark:bg-[#14161D] border border-zinc-200 dark:border-zinc-800/90 p-3 flex flex-col gap-2.5"
                  >
                    <button
                      type="button"
                      onClick={() => openArtistSpotlight(mix.artist)}
                      className="flex items-center gap-2.5 text-left cursor-pointer min-w-0"
                    >
                      <img
                        src={mix.cover || buildArtistAvatarFallbackUri(mix.artist)}
                        alt={mix.artist}
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          e.currentTarget.src = buildArtistAvatarFallbackUri(mix.artist);
                        }}
                        className="w-12 h-12 rounded-xl object-cover bg-zinc-900 shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-zinc-950 dark:text-white truncate">
                          {mix.artist} Mix
                        </p>
                        <p className="text-xs text-zinc-500 dark:text-zinc-400">
                          {mix.trackCount} songs
                        </p>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => mix.tracks[0] && playTrackInFlow(mix.tracks[0], mix.tracks)}
                      className="w-full min-h-[38px] rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <i className="fa-solid fa-play text-[10px]"></i>
                      <span>Play Mix</span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Picked For You (Full Songs) */}
          {mixFilter === 'all' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display font-extrabold text-base sm:text-lg text-zinc-950 dark:text-white">
                    Picked For You (Full Songs)
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    {favoriteArtists.length > 0
                      ? `Tuned for ${favoriteArtists.slice(0, 3).join(', ')}`
                      : `${totalCatalogCount.toLocaleString()}+ instant studio tracks`}
                  </p>
                </div>
                {feedTracks.length > 0 && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => playTrackInFlow(feedTracks[0], feedTracks, true)}
                      className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-zinc-900 border border-white/10 text-emerald-400 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <i className="fa-solid fa-shuffle text-[11px]"></i>
                      <span>Shuffle</span>
                    </button>
                    <button
                      type="button"
                      data-testid="musify-play-all-flow-btn"
                      onClick={() => playTrackInFlow(feedTracks[0], feedTracks, false)}
                      className="min-h-[36px] px-4 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <i className="fa-solid fa-play text-[11px]"></i>
                      <span>Play flow</span>
                    </button>
                  </div>
                )}
              </div>

              {feedLoading ? (
                <div className="space-y-2">
                  {Array.from({ length: 6 }).map((_, i) => (
                    <div
                      key={i}
                      className="h-16 rounded-xl bg-zinc-200/70 dark:bg-zinc-800/50 animate-pulse"
                    />
                  ))}
                </div>
              ) : feedTracks.length === 0 ? (
                <div className="p-8 rounded-2xl border border-zinc-200 dark:border-zinc-800 text-center space-y-2">
                  <p className="text-sm font-semibold text-zinc-700 dark:text-zinc-300">
                    No songs loaded for this filter right now.
                  </p>
                  <button
                    type="button"
                    onClick={() => void loadPersonalizedFeed(favoriteArtists, 'all')}
                    className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold cursor-pointer"
                  >
                    Reload Feed
                  </button>
                </div>
              ) : (
                <>
                  <div className="space-y-2">
                    {feedTracks.slice(0, 12).map((track, idx) => renderTrackRow(track, feedTracks, idx))}
                  </div>
                  {feedTracks.length > 12 && (
                    <div className="pt-1 flex justify-center">
                      <button
                        type="button"
                        onClick={handleLoadMoreCatalog}
                        disabled={loadingMore}
                        className="min-h-[40px] px-5 py-2 rounded-xl bg-zinc-900 border border-white/10 hover:border-emerald-500/40 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        {loadingMore ? 'Loading more songs...' : 'Load More Songs'}
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* Nova Studio Sessions Showcase */}
          {mixFilter === 'all' && feedTracks.length > 0 && (
            <div className="space-y-3" data-testid="musify-studio-sessions-section">
              <div>
                <h3 className="font-display font-extrabold text-base sm:text-lg text-zinc-950 dark:text-white">
                  Nova Studio Sessions (Offline + 200% Boost + 5-Band EQ)
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Save directly to your offline library and test 0.85x Slowed, Space Reverb &amp; 200% loudness boost.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {STUDIO_SESSIONS.map((sess, idx) => {
                  const sessionTrack = feedTracks[(idx + 1) % feedTracks.length] || feedTracks[0];
                  return (
                    <div
                      key={sess.id}
                      className={`rounded-2xl bg-gradient-to-br ${sess.gradient} border border-white/10 p-3.5 flex flex-col justify-between gap-3 text-white`}
                    >
                      <div className="flex items-center gap-3">
                        <img
                          src={sessionTrack.cover || DEFAULT_AUDIO_COVER_DATA_URI}
                          alt={sessionTrack.title}
                          referrerPolicy="no-referrer"
                          onError={(e) => {
                            e.currentTarget.src = DEFAULT_AUDIO_COVER_DATA_URI;
                          }}
                          className="w-12 h-12 rounded-xl object-cover shrink-0 ring-1 ring-white/15"
                        />
                        <div className="min-w-0">
                          <span className={`text-[10px] font-bold uppercase tracking-wider ${sess.accent}`}>
                            {sess.badge}
                          </span>
                          <p className="text-sm font-extrabold truncate">{sess.title}</p>
                          <p className="text-[11px] text-zinc-300 truncate">{sessionTrack.title}</p>
                        </div>
                      </div>
                      <p className="text-[11px] text-zinc-400">{sess.subtitle}</p>
                      <button
                        type="button"
                        onClick={() => {
                          handleSelectEqPreset(sess.eqPreset);
                          setPlaybackSpeed(sess.speed);
                          setIsMuted(false);
                          setVolumePercent(sess.boost);
                          playTrackInFlow(sessionTrack, feedTracks);
                          onShowToast?.(`Started ${sess.title} preset`, 'success');
                        }}
                        className="w-full min-h-[36px] rounded-xl bg-white/10 hover:bg-emerald-500 hover:text-black text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <i className="fa-solid fa-play text-[10px]"></i>
                        <span>Launch Session</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Bollywood Full Songs Section */}
          {(mixFilter === 'all' || mixFilter === 'bollywood') && bollywoodTracks.length > 0 && (
            <div className="space-y-3" data-testid="musify-bollywood-section">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="font-display font-extrabold text-base sm:text-lg text-zinc-950 dark:text-white">
                    Bollywood Full Songs
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Handpicked Hindi &amp; Bollywood hits ready for instant streaming
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => playTrackInFlow(bollywoodTracks[0], bollywoodTracks, false)}
                  className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <i className="fa-solid fa-play text-[10px]"></i>
                  <span>Play Bollywood</span>
                </button>
              </div>
              <div className="space-y-2">
                {bollywoodTracks.slice(0, mixFilter === 'bollywood' ? 24 : 8).map((track, idx) =>
                  renderTrackRow(track, bollywoodTracks, idx)
                )}
              </div>
            </div>
          )}

          {/* Hollywood Full Songs Section (Strict Single Tracks <= 15m, Zero Multi-Hour Compilation Mixes) */}
          {(mixFilter === 'all' || mixFilter === 'hollywood') && hollywoodTracks.length > 0 && (
            <div className="space-y-3" data-testid="musify-hollywood-section">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="font-display font-extrabold text-base sm:text-lg text-zinc-950 dark:text-white">
                    Hollywood Full Songs
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Clean global &amp; English single tracks
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => playTrackInFlow(hollywoodTracks[0], hollywoodTracks, false)}
                  className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <i className="fa-solid fa-play text-[10px]"></i>
                  <span>Play Hollywood</span>
                </button>
              </div>
              <div className="space-y-2">
                {hollywoodTracks.slice(0, mixFilter === 'hollywood' ? 24 : 8).map((track, idx) =>
                  renderTrackRow(track, hollywoodTracks, idx)
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* SEARCH TAB */}
      {!spotlightArtist && section === 'search' && (
        <div className="space-y-4">
          <div className="relative">
            <i className="fa-solid fa-magnifying-glass absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400 text-sm"></i>
            <input
              type="text"
              data-testid="musify-search-input"
              aria-label="Search songs or artists in NOVA Musify"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search any song, singer, movie, or mood (Arijit, Masoom Sharma, Phonk...)"
              className="w-full min-h-[46px] pl-10 pr-10 py-2.5 rounded-2xl bg-white dark:bg-[#14161D] border border-zinc-200 dark:border-zinc-800 text-sm text-zinc-950 dark:text-white placeholder-zinc-400 focus:outline-none focus:border-emerald-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-3 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-zinc-100 dark:bg-zinc-800 text-zinc-500 flex items-center justify-center cursor-pointer"
              >
                <i className="fa-solid fa-xmark text-xs"></i>
              </button>
            )}
          </div>

          {!searchQuery.trim() ? (
            <div className="space-y-3">
              <h3 className="text-sm font-bold text-zinc-950 dark:text-white">Quick Bollywood, Hollywood &amp; Regional Searches</h3>
              <div className="flex flex-wrap gap-2">
                {[
                  'Arijit Singh',
                  'Kishore Kumar',
                  'The Weeknd',
                  'Taylor Swift',
                  'Masoom Sharma',
                  'Ed Sheeran',
                  'Diljit Dosanjh',
                  'Eminem',
                  'Billie Eilish',
                  'Shreya Ghoshal',
                  'Justin Bieber',
                  'Anuv Jain',
                  'Anirudh',
                  'Sidhu Moose Wala'
                ].map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => setSearchQuery(q)}
                    className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-white dark:bg-[#14161D] border border-zinc-200 dark:border-zinc-800 text-xs font-semibold text-zinc-800 dark:text-zinc-200 hover:border-emerald-500 cursor-pointer"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          ) : searching ? (
            <div className="py-10 text-center text-sm text-zinc-500">Searching 10,00,000+ Bollywood, Hollywood &amp; global songs...</div>
          ) : searchResults.length === 0 ? (
            <div className="py-10 text-center text-sm text-zinc-500">
              No matching songs found for &ldquo;{searchQuery}&rdquo;.
            </div>
          ) : (
            <div className="space-y-2.5">
              <p className="text-xs font-semibold text-zinc-500 dark:text-zinc-400">
                {searchResults.length} results for &ldquo;{searchQuery}&rdquo;
              </p>
              {searchResults.map((track, idx) => renderTrackRow(track, searchResults, idx))}
              {hasMoreSearch && (
                <div className="pt-2 flex justify-center">
                  <button
                    type="button"
                    onClick={handleLoadMoreSearch}
                    disabled={loadingMoreSearch}
                    className="min-h-[42px] px-5 py-2 rounded-xl bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-900 dark:text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {loadingMoreSearch ? 'Loading more matches...' : 'Load More Search Results'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* MY LIBRARY TAB */}
      {!spotlightArtist && section === 'library' && (
        <div className="space-y-4">
          <div className="flex items-center gap-2 overflow-x-auto pb-0.5 no-scrollbar">
            {[
              { id: 'downloaded', label: `Downloaded (${offlineTracks.length})` },
              { id: 'liked', label: `Liked (${likedTracks.length})` },
              { id: 'playlists', label: `Playlists (${playlists.length})` },
              { id: 'following', label: `Artists (${favoriteArtists.length}) & Recent` }
            ].map((t) => {
              const active = libraryTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  data-testid={`musify-lib-tab-${t.id}`}
                  onClick={() => {
                    setSelectedPlaylistId(null);
                    setLibraryTab(t.id as MusifyLibrarySubTab);
                  }}
                  className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    active
                      ? 'bg-emerald-600 text-white'
                      : 'bg-white dark:bg-[#14161D] border border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300'
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>

          {/* Sub-Tab 1: Downloaded Offline Music Library */}
          {libraryTab === 'downloaded' && (
            <div className="space-y-3">
              <div className="bg-white dark:bg-[#14161D] rounded-2xl border border-zinc-200 dark:border-zinc-800 p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-display font-bold text-sm sm:text-base text-zinc-950 dark:text-white">
                    Offline Music Library
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    {offlineSummary.count} song{offlineSummary.count === 1 ? '' : 's'} &middot; {offlineSummary.formattedSize} stored on device
                  </p>
                </div>
                {offlineTracks.length > 0 && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      data-testid="musify-play-offline-flow-btn"
                      onClick={() => {
                        const playable = filteredOffline.map(toMusifyTrack);
                        if (playable.length > 0) playTrackInFlow(playable[0], playable, false);
                      }}
                      className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <i className="fa-solid fa-play text-[10px]"></i>
                      <span>Play Offline Flow</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const playable = filteredOffline.map(toMusifyTrack);
                        if (playable.length > 0) playTrackInFlow(playable[0], playable, true);
                      }}
                      className="min-h-[40px] px-3 py-2 rounded-xl bg-zinc-100 dark:bg-zinc-800 text-zinc-900 dark:text-white text-xs font-semibold cursor-pointer"
                    >
                      Shuffle
                    </button>
                  </div>
                )}
              </div>

              {offlineTracks.length > 0 && (
                <input
                  type="text"
                  value={offlineQuery}
                  onChange={(e) => setOfflineQuery(e.target.value)}
                  placeholder="Filter downloaded songs by title, singer, or vibe..."
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-white dark:bg-[#14161D] border border-zinc-200 dark:border-zinc-800 text-xs sm:text-sm text-zinc-950 dark:text-white placeholder-zinc-400 focus:outline-none focus:border-emerald-500"
                />
              )}

              {filteredOffline.length === 0 ? (
                <div className="p-8 rounded-2xl border border-zinc-200 dark:border-zinc-800 text-center space-y-2 bg-white dark:bg-[#14161D]">
                  <i className="fa-solid fa-cloud-arrow-down text-2xl text-emerald-500"></i>
                  <p className="text-sm font-semibold text-zinc-900 dark:text-white">
                    {offlineTracks.length === 0
                      ? 'Your offline music library is empty'
                      : 'No downloaded songs match your filter'}
                  </p>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 max-w-md mx-auto">
                    Tap Save on any song in Discover or Search to download it for zero-data continuous flow playback.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {filteredOffline.map((meta, idx) => {
                    const asTrack = toMusifyTrack(meta);
                    const contextList = filteredOffline.map(toMusifyTrack);
                    return (
                      <div key={meta.id} className="space-y-1">
                        {renderTrackRow(asTrack, contextList, idx)}
                        <div className="flex items-center justify-end gap-3 px-2 text-[11px] text-zinc-500 dark:text-zinc-400">
                          <span className="tabular-nums">{formatOfflineFileSize(meta.sizeBytes)}</span>
                          <button
                            type="button"
                            onClick={() => void exportMusifyAudioFile(asTrack, onShowToast)}
                            className="text-emerald-600 dark:text-emerald-400 font-semibold hover:underline cursor-pointer"
                          >
                            Export File
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await deleteOfflineMusifyTrack(meta.id);
                              setOfflineTracks((prev) => prev.filter((x) => x.id !== meta.id));
                              onShowToast?.(`Removed "${meta.title}" from offline storage`, 'info');
                            }}
                            className="text-rose-500 font-semibold hover:underline cursor-pointer"
                          >
                            Remove
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Sub-Tab 2: Liked Songs */}
          {libraryTab === 'liked' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display font-bold text-base text-zinc-950 dark:text-white">
                  Liked Songs ({likedTracks.length})
                </h3>
                {likedTracks.length > 0 && (
                  <button
                    type="button"
                    onClick={() => playTrackInFlow(likedTracks[0], likedTracks)}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold cursor-pointer"
                  >
                    Play Liked Flow
                  </button>
                )}
              </div>
              {likedTracks.length === 0 ? (
                <div className="p-8 rounded-2xl border border-zinc-200 dark:border-zinc-800 text-center text-sm text-zinc-500 bg-white dark:bg-[#14161D]">
                  Tap the heart icon on any song to build your Liked Songs collection.
                </div>
              ) : (
                <div className="space-y-2">
                  {likedTracks.map((t, idx) => renderTrackRow(t, likedTracks, idx))}
                </div>
              )}
            </div>
          )}

          {/* Sub-Tab 3: Custom Playlists */}
          {libraryTab === 'playlists' && (
            <div className="space-y-4">
              {selectedPlaylist ? (
                <div className="space-y-3">
                  <div className="bg-white dark:bg-[#14161D] rounded-2xl border border-zinc-200 dark:border-zinc-800 p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setSelectedPlaylistId(null)}
                        className="w-9 h-9 rounded-xl bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center cursor-pointer text-zinc-900 dark:text-white"
                      >
                        <i className="fa-solid fa-arrow-left text-xs"></i>
                      </button>
                      <div>
                        <h3 className="font-display font-bold text-base text-zinc-950 dark:text-white">
                          {selectedPlaylist.name}
                        </h3>
                        <p className="text-xs text-zinc-500 dark:text-zinc-400">
                          {selectedPlaylist.tracks.length} song{selectedPlaylist.tracks.length === 1 ? '' : 's'}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {selectedPlaylist.tracks.length > 0 && (
                        <button
                          type="button"
                          onClick={() => playTrackInFlow(selectedPlaylist.tracks[0], selectedPlaylist.tracks)}
                          className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold cursor-pointer"
                        >
                          Play Playlist
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDeletePlaylist(selectedPlaylist.id)}
                        className="min-h-[40px] px-3 py-2 rounded-xl bg-rose-500/12 text-rose-500 text-xs font-semibold cursor-pointer"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                  {selectedPlaylist.tracks.length === 0 ? (
                    <div className="p-8 rounded-2xl border border-zinc-200 dark:border-zinc-800 text-center text-xs text-zinc-500 bg-white dark:bg-[#14161D]">
                      Use the playlist icon on any song to add tracks here.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {selectedPlaylist.tracks.map((t, idx) => (
                        <div key={t.id} className="space-y-1">
                          {renderTrackRow(t, selectedPlaylist.tracks, idx)}
                          <div className="flex justify-end px-2">
                            <button
                              type="button"
                              onClick={() => handleRemoveFromPlaylist(selectedPlaylist.id, t.id)}
                              className="text-[11px] font-semibold text-rose-500 hover:underline cursor-pointer"
                            >
                              Remove from playlist
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <form onSubmit={handleCreatePlaylist} className="flex gap-2">
                    <input
                      type="text"
                      data-testid="musify-new-playlist-input"
                      value={newPlaylistName}
                      onChange={(e) => setNewPlaylistName(e.target.value)}
                      placeholder="New playlist name (e.g. Late Night Drive, Gym Phonk)..."
                      className="flex-1 min-h-[42px] px-3.5 py-2 rounded-xl bg-white dark:bg-[#14161D] border border-zinc-200 dark:border-zinc-800 text-xs sm:text-sm text-zinc-950 dark:text-white placeholder-zinc-400 focus:outline-none focus:border-emerald-500"
                    />
                    <button
                      type="submit"
                      data-testid="musify-create-playlist-btn"
                      className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer shrink-0"
                    >
                      Create
                    </button>
                  </form>

                  {playlists.length === 0 ? (
                    <div className="p-8 rounded-2xl border border-zinc-200 dark:border-zinc-800 text-center text-sm text-zinc-500 bg-white dark:bg-[#14161D]">
                      Create playlists to organize your favorite tracks into continuous mixes.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      {playlists.map((pl) => (
                        <div
                          key={pl.id}
                          className="rounded-2xl bg-white dark:bg-[#14161D] border border-zinc-200 dark:border-zinc-800 p-3.5 flex items-center justify-between gap-3"
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedPlaylistId(pl.id)}
                            className="flex items-center gap-3 min-w-0 text-left cursor-pointer flex-1"
                          >
                            <img
                              src={pl.tracks[0]?.cover || DEFAULT_AUDIO_COVER_DATA_URI}
                              alt={pl.name}
                              referrerPolicy="no-referrer"
                              onError={(e) => {
                                e.currentTarget.src = DEFAULT_AUDIO_COVER_DATA_URI;
                              }}
                              className="w-12 h-12 rounded-xl object-cover bg-zinc-900 shrink-0"
                            />
                            <div className="min-w-0">
                              <p className="text-sm font-bold text-zinc-950 dark:text-white truncate">{pl.name}</p>
                              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                                {pl.tracks.length} song{pl.tracks.length === 1 ? '' : 's'}
                              </p>
                            </div>
                          </button>
                          {pl.tracks.length > 0 && (
                            <button
                              type="button"
                              onClick={() => playTrackInFlow(pl.tracks[0], pl.tracks)}
                              aria-label={`Play ${pl.name}`}
                              className="w-10 h-10 rounded-full bg-emerald-600 text-white flex items-center justify-center cursor-pointer shrink-0"
                            >
                              <i className="fa-solid fa-play text-xs ml-0.5"></i>
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* Sub-Tab 4: Followed Artists & Recent */}
          {libraryTab === 'following' && (
            <div className="space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="font-display font-bold text-sm text-zinc-950 dark:text-white">
                    Favorite Artists ({favoriteArtists.length})
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      setArtistDraftSelection(favoriteArtists);
                      setShowArtistOnboarding(true);
                    }}
                    className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 cursor-pointer"
                  >
                    + Add Artists
                  </button>
                </div>
                {favoriteArtists.length === 0 ? (
                  <p className="text-xs text-zinc-500">No favorite artists selected yet.</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {favoriteArtists.map((artist) => (
                      <div
                        key={artist}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-[#14161D] border border-zinc-200 dark:border-zinc-800 text-xs font-semibold text-zinc-900 dark:text-white"
                      >
                        <button
                          type="button"
                          onClick={() => openArtistSpotlight(artist)}
                          className="hover:text-emerald-600 dark:hover:text-emerald-400 cursor-pointer"
                        >
                          {artist}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleFavoriteArtist(artist)}
                          aria-label={`Remove ${artist}`}
                          className="text-zinc-400 hover:text-rose-500 cursor-pointer ml-1"
                        >
                          <i className="fa-solid fa-xmark text-[10px]"></i>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {recentlyPlayed.length > 0 && (
                <div className="space-y-2">
                  <h3 className="font-display font-bold text-sm text-zinc-950 dark:text-white">
                    Recently Played
                  </h3>
                  {recentlyPlayed.slice(0, 15).map((t, idx) => renderTrackRow(t, recentlyPlayed, idx))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ARTISTS DIRECTORY TAB */}
      {!spotlightArtist && section === 'artists' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={artistSearchQuery}
              onChange={(e) => setArtistSearchQuery(e.target.value)}
              placeholder="Search singer / artist name..."
              className="flex-1 min-w-[200px] min-h-[42px] px-3.5 py-2 rounded-xl bg-white dark:bg-[#14161D] border border-zinc-200 dark:border-zinc-800 text-xs sm:text-sm text-zinc-950 dark:text-white placeholder-zinc-400 focus:outline-none focus:border-emerald-500"
            />
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {MUSIFY_MOODS.slice(0, 6).map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => setArtistFilterGenre(g.genre)}
                  className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                    artistFilterGenre === g.genre
                      ? 'bg-emerald-600 text-white'
                      : 'bg-white dark:bg-[#14161D] border border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300'
                  }`}
                >
                  {g.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
            {artistsDirectory.map((artist) => {
              const followed = favoriteArtistSet.has(artist.name.toLowerCase());
              return (
                <div
                  key={artist.name}
                  className="rounded-2xl bg-white dark:bg-[#14161D] border border-zinc-200 dark:border-zinc-800 p-3 flex flex-col items-center text-center gap-2"
                >
                  <button
                    type="button"
                    onClick={() => openArtistSpotlight(artist.name)}
                    className="flex flex-col items-center gap-2 cursor-pointer w-full"
                  >
                    <img
                      src={artist.cover || buildArtistAvatarFallbackUri(artist.name)}
                      alt={artist.name}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      onError={(e) => {
                        e.currentTarget.src = buildArtistAvatarFallbackUri(artist.name);
                      }}
                      className="w-20 h-20 rounded-full object-cover bg-zinc-900 border border-zinc-200 dark:border-zinc-700"
                    />
                    <p className="text-xs sm:text-sm font-bold text-zinc-950 dark:text-white line-clamp-1">
                      {artist.name}
                    </p>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400 capitalize">
                      {artist.primaryGenre} &middot; {artist.trackCount} songs
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleFavoriteArtist(artist.name)}
                    className={`w-full min-h-[34px] rounded-xl text-xs font-semibold cursor-pointer transition-colors ${
                      followed
                        ? 'bg-emerald-600 text-white'
                        : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-700'
                    }`}
                  >
                    {followed ? 'Following' : 'Follow'}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ARTIST TASTE PICKER MODAL (Asks Once on First Start; Editable Anytime via Pick Artists) */}
      {showArtistOnboarding && (
        <div
          data-testid="musify-artist-onboarding-modal"
          onClick={() => dismissArtistOnboarding(false)}
          className="fixed inset-0 z-[1100] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-2 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl rounded-3xl bg-[#13151C] border border-white/15 text-white shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
          >
            <div className="p-4 sm:p-5 border-b border-white/10 flex items-center justify-between gap-3">
              <div>
                <h3 className="font-display font-bold text-lg text-white">
                  Choose Your Favorite Music Artists
                </h3>
                <p className="text-xs text-zinc-400 mt-0.5">
                  One-time quick setup — pick singers you love (editable anytime via Pick Artists)
                </p>
              </div>
              <button
                type="button"
                data-testid="musify-onboarding-close-btn"
                onClick={() => dismissArtistOnboarding(false)}
                aria-label="Close artist picker"
                className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer shrink-0"
              >
                <i className="fa-solid fa-xmark text-sm"></i>
              </button>
            </div>

            <div className="p-4 space-y-3 border-b border-white/10">
              <input
                type="text"
                data-testid="musify-onboarding-artist-search"
                value={artistSearchQuery}
                onChange={(e) => setArtistSearchQuery(e.target.value)}
                placeholder="Search any Bollywood, Hollywood or regional artist (Arijit, Weeknd, Taylor Swift...)"
                className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-white/5 border border-white/15 text-sm text-white placeholder-zinc-400 focus:outline-none focus:border-emerald-500"
              />
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                {MUSIFY_MOODS.slice(0, 7).map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => setArtistFilterGenre(g.genre)}
                    className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                      artistFilterGenre === g.genre ? 'bg-emerald-600 text-white' : 'bg-white/10 text-zinc-300'
                    }`}
                  >
                    {g.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="p-4 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5 flex-1">
              {artistsDirectory.map((artist) => {
                const picked = artistDraftSelection.some(
                  (a) => a.toLowerCase() === artist.name.toLowerCase()
                );
                return (
                  <button
                    key={artist.name}
                    type="button"
                    data-testid={`musify-onboarding-artist-${artist.name}`}
                    onClick={() => {
                      setArtistDraftSelection((prev) =>
                        prev.some((a) => a.toLowerCase() === artist.name.toLowerCase())
                          ? prev.filter((a) => a.toLowerCase() !== artist.name.toLowerCase())
                          : [...prev, artist.name]
                      );
                    }}
                    className={`p-2.5 rounded-2xl border text-left flex items-center gap-2.5 cursor-pointer transition-colors ${
                      picked
                        ? 'bg-emerald-600/20 border-emerald-500 text-white'
                        : 'bg-white/[0.04] border-white/10 text-zinc-200 hover:bg-white/[0.08]'
                    }`}
                  >
                    <img
                      src={artist.cover || buildArtistAvatarFallbackUri(artist.name)}
                      alt={artist.name}
                      referrerPolicy="no-referrer"
                      onError={(e) => {
                        e.currentTarget.src = buildArtistAvatarFallbackUri(artist.name);
                      }}
                      className="w-10 h-10 rounded-full object-cover shrink-0 bg-zinc-900"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold truncate">{artist.name}</p>
                      <p className="text-[10px] text-zinc-400">{artist.trackCount} songs</p>
                    </div>
                    {picked && <i className="fa-solid fa-circle-check text-emerald-400 text-xs shrink-0"></i>}
                  </button>
                );
              })}
            </div>

            <div className="p-4 border-t border-white/10 flex items-center justify-between gap-3 bg-[#0E1015]">
              <span className="text-xs text-zinc-400 tabular-nums">
                {artistDraftSelection.length} artist{artistDraftSelection.length === 1 ? '' : 's'} selected
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="musify-onboarding-skip-btn"
                  onClick={() => dismissArtistOnboarding(true)}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-zinc-200 text-xs font-semibold cursor-pointer"
                >
                  Skip
                </button>
                <button
                  type="button"
                  data-testid="musify-onboarding-done-btn"
                  onClick={handleSaveArtistOnboarding}
                  className="min-h-[42px] px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold cursor-pointer"
                >
                  Build My Musify Feed
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ADD TO PLAYLIST MODAL */}
      {playlistPickerTrack && (
        <div
          onClick={() => setPlaylistPickerTrack(null)}
          className="fixed inset-0 z-[1100] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-2 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-3xl bg-[#14161D] border border-white/15 text-white p-4 space-y-3 shadow-2xl"
          >
            <div className="flex items-center justify-between gap-2">
              <h4 className="font-display font-bold text-sm truncate">
                Add &ldquo;{playlistPickerTrack.title}&rdquo; to Playlist
              </h4>
              <button
                type="button"
                onClick={() => setPlaylistPickerTrack(null)}
                className="w-8 h-8 rounded-full bg-white/10 flex items-center justify-center cursor-pointer"
              >
                <i className="fa-solid fa-xmark text-xs"></i>
              </button>
            </div>

            <form onSubmit={handleCreatePlaylist} className="flex gap-2">
              <input
                type="text"
                value={newPlaylistName}
                onChange={(e) => setNewPlaylistName(e.target.value)}
                placeholder="Create new playlist..."
                className="flex-1 min-h-[40px] px-3 py-1.5 rounded-xl bg-white/5 border border-white/15 text-xs text-white placeholder-zinc-400"
              />
              <button
                type="submit"
                className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-semibold cursor-pointer"
              >
                Create &amp; Add
              </button>
            </form>

            {playlists.length > 0 && (
              <div className="space-y-1.5 max-h-56 overflow-y-auto">
                {playlists.map((pl) => (
                  <button
                    key={pl.id}
                    type="button"
                    onClick={() => handleAddTrackToPlaylist(pl.id, playlistPickerTrack)}
                    className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 flex items-center justify-between text-xs font-semibold cursor-pointer"
                  >
                    <span className="truncate">{pl.name}</span>
                    <span className="text-zinc-400 tabular-nums">{pl.tracks.length} songs</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* DOCKED CONTINUOUS-FLOW MINI-PLAYER BAR */}
      {currentTrack && (
        <div
          data-testid="musify-mini-player-bar"
          className="sticky bottom-2 z-40 rounded-2xl bg-[#111319]/95 backdrop-blur-md border border-emerald-500/35 text-white shadow-2xl overflow-hidden"
        >
          {/* Interactive Tactile Song Cursor Bar */}
          {renderInteractiveSeekCursor('mini', 'musify-mini')}
          <div className="px-3 py-2 flex items-center justify-between gap-2.5">
            <button
              type="button"
              onClick={() => setShowFullPlayer(true)}
              className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
            >
              <img
                src={currentTrack.cover || DEFAULT_AUDIO_COVER_DATA_URI}
                alt={currentTrack.title}
                referrerPolicy="no-referrer"
                onError={(e) => {
                  e.currentTarget.src = DEFAULT_AUDIO_COVER_DATA_URI;
                }}
                className="w-10 h-10 rounded-xl object-cover bg-zinc-900 shrink-0"
              />
              <div className="min-w-0 flex-1">
                <p className="text-xs sm:text-sm font-bold text-white truncate">
                  {currentTrack.title}
                </p>
                <p className="text-[11px] text-zinc-400 truncate">
                  {currentTrack.artist}
                  {usingOfflineAudio ? ' · Offline' : ''}
                  {volumePercent > 100 ? ` · ${volumePercent}% Boost` : ''}
                </p>
              </div>
            </button>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => handleToggleLikeTrack(currentTrack)}
                aria-label="Like current song"
                className={`w-10 h-10 rounded-xl flex items-center justify-center cursor-pointer ${
                  likedIdSet.has(currentTrack.id) ? 'text-rose-500' : 'text-zinc-300 hover:bg-white/10'
                }`}
              >
                <i className={`fa-${likedIdSet.has(currentTrack.id) ? 'solid' : 'regular'} fa-heart text-sm`}></i>
              </button>
              <button
                type="button"
                data-testid="musify-mini-play-pause"
                onClick={handleTogglePlayPause}
                aria-label={isPlaying ? 'Pause song' : 'Play song'}
                className="w-10 h-10 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-center cursor-pointer"
              >
                <i
                  className={`fa-solid ${
                    isBuffering ? 'fa-spinner fa-spin' : isPlaying ? 'fa-pause' : 'fa-play ml-0.5'
                  } text-sm`}
                ></i>
              </button>
              <button
                type="button"
                onClick={() => handleNextTrack(true)}
                aria-label="Next song"
                className="w-10 h-10 rounded-xl text-zinc-200 hover:bg-white/10 flex items-center justify-center cursor-pointer"
              >
                <i className="fa-solid fa-forward-step text-sm"></i>
              </button>
              <button
                type="button"
                onClick={() => setShowFullPlayer(true)}
                aria-label="Open full music studio player"
                className="w-9 h-9 rounded-xl text-zinc-300 hover:bg-white/10 flex items-center justify-center cursor-pointer"
              >
                <i className="fa-solid fa-chevron-up text-xs"></i>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* EXPANDABLE FULL NOW PLAYING STUDIO SHEET (Boost + 5-Band EQ + Queue + Speed + Sleep Timer) */}
      {showFullPlayer && currentTrack && (
        <div
          data-testid="musify-full-player-modal"
          className="fixed inset-0 z-[1120] bg-[#060808]/98 backdrop-blur-2xl text-white overflow-y-auto p-4 sm:p-6"
        >
          <div className="max-w-xl mx-auto space-y-5 pb-10">
            {/* Top Bar */}
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setShowFullPlayer(false)}
                aria-label="Minimize Now Playing"
                className="min-h-[42px] px-3.5 py-2 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-xs font-semibold flex items-center gap-2 cursor-pointer transition-colors"
              >
                <i className="fa-solid fa-chevron-down text-xs"></i>
                <span>Minimize</span>
              </button>
              <span className="text-[11px] font-semibold text-emerald-400/90 tracking-wide">
                {usingOfflineAudio ? 'Offline Studio' : 'Now Playing'}
                {sleepCountdownLabel ? ` · Sleep ${sleepCountdownLabel}` : ''}
              </span>
              <button
                type="button"
                onClick={() => setPlaylistPickerTrack(currentTrack)}
                aria-label="Add current song to playlist"
                className="min-h-[42px] px-3.5 py-2 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-xs font-semibold cursor-pointer transition-colors"
              >
                + Playlist
              </button>
            </div>

            {/* Hero Artwork + Metadata (Screenshot #4 dark emerald studio) */}
            <div className="flex flex-col items-center text-center gap-4 pt-2">
              <div className="relative">
                <div className="absolute -inset-3 rounded-[2rem] bg-emerald-500/15 blur-2xl pointer-events-none" />
                <img
                  src={currentTrack.cover || DEFAULT_AUDIO_COVER_DATA_URI}
                  alt={currentTrack.title}
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    e.currentTarget.src = DEFAULT_AUDIO_COVER_DATA_URI;
                  }}
                  className="relative w-64 h-64 sm:w-72 sm:h-72 rounded-3xl object-cover bg-zinc-900 shadow-2xl border border-white/10"
                />
              </div>
              <div className="min-w-0 space-y-1.5 w-full px-2">
                <h3 className="font-display font-extrabold text-2xl sm:text-3xl text-white line-clamp-2 tracking-tight">
                  {currentTrack.title}
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    const first = splitMusifyArtistsList(currentTrack.artist)[0] || currentTrack.artist;
                    setShowFullPlayer(false);
                    void openArtistSpotlight(first);
                  }}
                  className="text-sm font-semibold text-zinc-400 hover:text-emerald-400 transition-colors cursor-pointer"
                >
                  {currentTrack.artist}
                </button>
                <div className="flex items-center justify-center gap-2 pt-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => handleToggleLikeTrack(currentTrack)}
                    className={`min-h-[38px] px-4 py-1.5 rounded-full text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
                      likedIdSet.has(currentTrack.id)
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                        : 'bg-white/[0.08] text-zinc-200 hover:bg-white/[0.14]'
                    }`}
                  >
                    <i className={`fa-${likedIdSet.has(currentTrack.id) ? 'solid' : 'regular'} fa-heart`}></i>
                    <span>{likedIdSet.has(currentTrack.id) ? 'Liked' : 'Like'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      offlineTrackIdSet.has(currentTrack.id)
                        ? void exportMusifyAudioFile(currentTrack, onShowToast)
                        : void startMusifyOfflineDownload(currentTrack, onShowToast)
                    }
                    className="min-h-[38px] px-4 py-1.5 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <i className={`fa-solid ${offlineTrackIdSet.has(currentTrack.id) ? 'fa-file-arrow-down text-emerald-400' : 'fa-download'}`}></i>
                    <span>{offlineTrackIdSet.has(currentTrack.id) ? 'Export Audio' : 'Save Offline'}</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Seek Timeline & Transport Controls */}
            <div className="space-y-3 bg-white/[0.04] border border-white/10 rounded-2xl p-4">
              {renderInteractiveSeekCursor('full', 'musify-full')}

              <div className="flex items-center justify-between gap-2 max-w-sm mx-auto">
                <button
                  type="button"
                  onClick={handleToggleShuffle}
                  aria-label="Toggle shuffle"
                  className={`w-11 h-11 rounded-full flex items-center justify-center cursor-pointer ${
                    shuffleEnabled ? 'text-emerald-400 bg-emerald-500/15' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  <i className="fa-solid fa-shuffle text-sm"></i>
                </button>
                <button
                  type="button"
                  onClick={handlePrevTrack}
                  aria-label="Previous song"
                  className="w-12 h-12 rounded-full bg-white/10 hover:bg-white/15 flex items-center justify-center cursor-pointer"
                >
                  <i className="fa-solid fa-backward-step text-base"></i>
                </button>
                <button
                  type="button"
                  onClick={handleTogglePlayPause}
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                  className="w-14 h-14 rounded-full bg-emerald-500 hover:bg-emerald-600 text-black flex items-center justify-center shadow-lg cursor-pointer"
                >
                  <i
                    className={`fa-solid ${
                      isBuffering ? 'fa-spinner fa-spin' : isPlaying ? 'fa-pause' : 'fa-play ml-0.5'
                    } text-lg`}
                  ></i>
                </button>
                <button
                  type="button"
                  onClick={() => handleNextTrack(true)}
                  aria-label="Next song"
                  className="w-12 h-12 rounded-full bg-white/10 hover:bg-white/15 flex items-center justify-center cursor-pointer"
                >
                  <i className="fa-solid fa-forward-step text-base"></i>
                </button>
                <button
                  type="button"
                  onClick={handleCycleRepeat}
                  aria-label={`Repeat mode ${repeatMode}`}
                  className={`w-11 h-11 rounded-full flex items-center justify-center cursor-pointer relative ${
                    repeatMode !== 'off' ? 'text-emerald-400 bg-emerald-500/15' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  <i className="fa-solid fa-repeat text-sm"></i>
                  {repeatMode === 'one' && (
                    <span className="absolute -top-0.5 -right-0.5 w-4 h-4 rounded-full bg-emerald-500 text-black text-[9px] font-bold flex items-center justify-center">
                      1
                    </span>
                  )}
                </button>
              </div>
            </div>

            {/* Studio Inner Tabs: Controls & Boost | Equalizer | Queue */}
            <div className="flex items-center gap-1 p-1 rounded-xl bg-white/5">
              {[
                { id: 'controls', label: '200% Boost & Speed' },
                { id: 'equalizer', label: '5-Band Equalizer' },
                { id: 'queue', label: `Up Next (${queue.length})` }
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setPlayerPanelTab(t.id as MusifyPlayerPanelTab)}
                  className={`flex-1 min-h-[38px] rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                    playerPanelTab === t.id ? 'bg-white text-black' : 'text-zinc-300 hover:text-white'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* Panel 1: 200% Volume Boost + Speed + Sleep Timer */}
            {playerPanelTab === 'controls' && (
              <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-4 space-y-4">
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs font-bold">
                    <span>Volume &amp; Studio Loudness Boost (+10 dB)</span>
                    <span className={`tabular-nums ${volumePercent > 100 ? 'text-amber-300' : 'text-white'}`}>
                      {isMuted ? 'Muted' : `${volumePercent}%`}
                    </span>
                  </div>
                  <input
                    type="range"
                    data-testid="musify-volume-boost-slider"
                    min={0}
                    max={200}
                    step={5}
                    value={isMuted ? 0 : volumePercent}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setIsMuted(val === 0);
                      setVolumePercent(val);
                    }}
                    className="w-full h-1.5 accent-amber-400 cursor-pointer"
                  />
                  <div className="flex items-center gap-2 flex-wrap">
                    {[100, 150, 200].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => {
                          setIsMuted(false);
                          setVolumePercent(pct);
                        }}
                        className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-bold tabular-nums cursor-pointer ${
                          !isMuted && volumePercent === pct
                            ? pct > 100
                              ? 'bg-amber-400 text-black'
                              : 'bg-white text-black'
                            : 'bg-white/10 text-zinc-200'
                        }`}
                      >
                        {pct}%
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2 pt-2 border-t border-white/10">
                  <p className="text-xs font-bold text-zinc-300">Playback Speed</p>
                  <div className="flex items-center gap-2 flex-wrap">
                    {[0.75, 0.85, 1, 1.15, 1.25, 1.5].map((spd) => (
                      <button
                        key={spd}
                        type="button"
                        onClick={() => setPlaybackSpeed(spd)}
                        className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-semibold tabular-nums cursor-pointer ${
                          Math.abs(playbackSpeed - spd) < 0.02
                            ? 'bg-emerald-500 text-black'
                            : 'bg-white/10 text-zinc-200'
                        }`}
                      >
                        {spd === 0.85 ? '0.85x Slowed' : `${spd}x`}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2 pt-2 border-t border-white/10">
                  <p className="text-xs font-bold text-zinc-300">Sleep Timer</p>
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setSleepTimerEndsAt(null)}
                      className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer ${
                        !sleepTimerEndsAt ? 'bg-white text-black' : 'bg-white/10 text-zinc-200'
                      }`}
                    >
                      Off
                    </button>
                    {[10, 15, 30, 45, 60].map((mins) => (
                      <button
                        key={mins}
                        type="button"
                        onClick={() => setSleepTimerEndsAt(Date.now() + mins * 60_000)}
                        className="min-h-[34px] px-3 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold tabular-nums cursor-pointer"
                      >
                        {mins}m
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Panel 2: 5-Band Studio Equalizer */}
            {playerPanelTab === 'equalizer' && (
              <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-4 space-y-4">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {(Object.keys(MUSIFY_EQ_PRESETS) as MusifyEqPresetId[]).map((pid) => (
                    <button
                      key={pid}
                      type="button"
                      onClick={() => handleSelectEqPreset(pid)}
                      className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer ${
                        eqPreset === pid ? 'bg-emerald-500 text-black' : 'bg-white/10 text-zinc-200'
                      }`}
                    >
                      {MUSIFY_EQ_PRESETS[pid].label}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-5 gap-2 pt-1">
                  {MUSIFY_EQ_FREQUENCIES.map((freq, idx) => (
                    <div key={freq} className="flex flex-col items-center gap-1.5">
                      <span className="text-[11px] font-mono tabular-nums text-emerald-300">
                        {eqBands[idx] > 0 ? `+${eqBands[idx]}` : eqBands[idx]} dB
                      </span>
                      <input
                        type="range"
                        min={-8}
                        max={8}
                        step={0.5}
                        value={eqBands[idx]}
                        onChange={(e) => handleEqBandChange(idx, Number(e.target.value))}
                        aria-label={`${freq} Hz EQ slider`}
                        className="w-full accent-emerald-500 cursor-pointer"
                      />
                      <span className="text-[10px] text-zinc-400">
                        {freq >= 1000 ? `${freq / 1000}kHz` : `${freq}Hz`}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Panel 3: Live Flow Queue */}
            {playerPanelTab === 'queue' && (
              <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-zinc-300">
                    Continuous Flow Queue ({queue.length} songs)
                  </span>
                  <button
                    type="button"
                    onClick={() => setAutoplayRadio((prev) => !prev)}
                    className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer ${
                      autoplayRadio ? 'bg-emerald-500 text-black' : 'bg-white/10 text-zinc-300'
                    }`}
                  >
                    Autoplay Radio: {autoplayRadio ? 'On' : 'Off'}
                  </button>
                </div>
                <div className="space-y-1.5 max-h-72 overflow-y-auto">
                  {queue.map((qt, idx) => {
                    const active = idx === currentTrackIndex;
                    return (
                      <div
                        key={`${qt.id}-${idx}`}
                        className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl ${
                          active ? 'bg-emerald-500/20 border border-emerald-500/40' : 'bg-white/5'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setCurrentTrackIndex(idx);
                            setIsPlaying(true);
                          }}
                          className="min-w-0 flex-1 text-left cursor-pointer"
                        >
                          <p className={`text-xs font-bold truncate ${active ? 'text-emerald-300' : 'text-white'}`}>
                            {qt.title}
                          </p>
                          <p className="text-[11px] text-zinc-400 truncate">{qt.artist}</p>
                        </button>
                        {!active && (
                          <button
                            type="button"
                            onClick={() => {
                              setQueue((prev) => {
                                const next = prev.filter((_, i) => i !== idx);
                                if (idx < currentTrackIndex) setCurrentTrackIndex((c) => Math.max(0, c - 1));
                                return next;
                              });
                            }}
                            aria-label={`Remove ${qt.title} from queue`}
                            className="w-8 h-8 rounded-lg hover:bg-white/10 text-zinc-400 hover:text-rose-400 flex items-center justify-center cursor-pointer"
                          >
                            <i className="fa-solid fa-xmark text-xs"></i>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
