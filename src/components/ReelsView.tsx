import React, { useState, useEffect, useRef } from 'react';
import { User, Reel, MusicTrack, DownloadRequestItem, MediaEditConfig, SongTimelineSegment } from '../types/index.ts';
import { api } from '../services/api.ts';
import { MusicSelectorModal } from './MusicSelectorModal.tsx';
import { MultiSongTimelineEditor } from './MultiSongTimelineEditor.tsx';
import { ShareContentModal, ShareableContentPayload } from './ShareContentModal.tsx';
import {
  canViewViewerIdentities,
  clampNativeVideoSpeed,
  computePlaybackDurationMs,
  filterBlockedItemsForViewer,
  formatAttachedSongLabel,
  formatMultiSongSummary,
  formatMusicTime,
  getActiveSongSegmentAtTime,
  getSongSegmentsMaxEndSec,
  normalizeAttachedSongPayload,
  resolveDownloadPermissionState,
  sanitizeVideoTrimRange
} from '../utils/socialLogic.ts';
import { resolveProxiedMusicUrl } from '../utils/musicLibrary.ts';
import { triggerMediaDownload } from '../utils/downloadHelper.ts';
import { useBackInterceptor } from '../utils/backNavigation.ts';
import { CameraCaptureModal } from './CameraCaptureModal.tsx';
import { CAPTION_EFFECTS, MEDIA_EFFECTS, getCaptionEffectClass } from '../utils/mediaEffects.ts';
import { EditedMediaStage } from './EditedMediaStage.tsx';
import { MediaEditorStudio } from './MediaEditorStudio.tsx';
import { SmartVideo } from './SmartVideo.tsx';
import { VideoTrimmerControl } from './VideoTrimmerControl.tsx';
import { DEFAULT_MEDIA_TRANSFORM } from '../utils/mediaEditor.ts';
import {
  getReelGiftCounts,
  getSavedReelIds,
  incrementReelGift,
  toggleSavedReel
} from '../utils/superAppFeatures.ts';

interface ReelsViewProps {
  currentUser: User;
  reels?: Reel[];
  downloadRequests?: DownloadRequestItem[];
  onDownloadRequestCreated?: (req: DownloadRequestItem) => void;
  onDownloadCompleted?: (requestId: string) => void;
  onReelsChange?: React.Dispatch<React.SetStateAction<Reel[]>>;
  initialReelId?: string | null;
  onClearInitialReel?: () => void;
  onBackToFeed?: () => void;
  onShowToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const ReelsView: React.FC<ReelsViewProps> = ({
  currentUser,
  reels: controlledReels,
  downloadRequests = [],
  onDownloadRequestCreated,
  onDownloadCompleted,
  onReelsChange,
  initialReelId,
  onClearInitialReel,
  onBackToFeed,
  onShowToast
}) => {
  const [internalReels, setInternalReels] = useState<Reel[]>([]);
  const reels = controlledReels ?? internalReels;
  const updateReels: React.Dispatch<React.SetStateAction<Reel[]>> = (updater) => {
    if (onReelsChange) {
      onReelsChange(updater);
    } else {
      setInternalReels(updater);
    }
  };

  const [loading, setLoading] = useState(!controlledReels || controlledReels.length === 0);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [isAudioBlocked, setIsAudioBlocked] = useState(false);
  const [isMusicStopped, setIsMusicStopped] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [videoFitMode, setVideoFitMode] = useState<'fit' | 'fill'>('fit');
  const [reelSpeed, setReelSpeed] = useState<number>(1);
  const [showReelSpeedMenu, setShowReelSpeedMenu] = useState(false);

  // Modals
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [showViewersModal, setShowViewersModal] = useState(false);
  const [shareContent, setShareContent] = useState<ShareableContentPayload | null>(null);
  const [requestingDownload, setRequestingDownload] = useState(false);
  const [savedReelIds, setSavedReelIds] = useState<string[]>(() => getSavedReelIds(currentUser.uid));
  const [giftCounts, setGiftCounts] = useState<Record<string, number>>(() => getReelGiftCounts());
  const [giftBurst, setGiftBurst] = useState(false);

  // Upload & Edit Reel state
  const [stagedVideo, setStagedVideo] = useState<string | null>(null);
  const [stagedVideoDurationHint, setStagedVideoDurationHint] = useState<number | undefined>(undefined);
  const [reelFilter, setReelFilter] = useState<string>('none');
  const [reelCaptionEffect, setReelCaptionEffect] = useState<string>('classic');
  const [reelMediaEdit, setReelMediaEdit] = useState<MediaEditConfig | null>(null);
  const [showReelMediaStudio, setShowReelMediaStudio] = useState(false);
  const [showReelCamera, setShowReelCamera] = useState(false);
  const [reelCaption, setReelCaption] = useState('');
  const [audioTitle, setAudioTitle] = useState('');
  const [reelDurationSec, setReelDurationSec] = useState<number>(15);
  const [reelUseFullLength, setReelUseFullLength] = useState<boolean>(false);
  const [selectedReelSong, setSelectedReelSong] = useState<MusicTrack | null>(null);
  const [reelSongSegments, setReelSongSegments] = useState<SongTimelineSegment[]>([]);
  const [showReelMusicModal, setShowReelMusicModal] = useState(false);
  const [uploading, setUploading] = useState(false);

  // Edit existing Reel state
  const [showEditReelModal, setShowEditReelModal] = useState(false);
  const [editReelCaption, setEditReelCaption] = useState('');
  const [editReelCaptionEffect, setEditReelCaptionEffect] = useState('classic');
  const [editReelFilter, setEditReelFilter] = useState('none');
  const [editReelMediaEdit, setEditReelMediaEdit] = useState<MediaEditConfig | null>(null);
  const [showEditReelMediaStudio, setShowEditReelMediaStudio] = useState(false);
  const [savingReelEdit, setSavingReelEdit] = useState(false);

  const [videoDurationSec, setVideoDurationSec] = useState<number | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const elapsedMsRef = useRef(0);
  const progressBarRef = useRef<HTMLDivElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const recordedViewsRef = useRef<Set<string>>(new Set());
  const isMusicStoppedRef = useRef(false);
  const isPausedRef = useRef(false);

  useEffect(() => {
    isMusicStoppedRef.current = isMusicStopped;
  }, [isMusicStopped]);

  useEffect(() => {
    isPausedRef.current = isPaused;
  }, [isPaused]);

  useBackInterceptor(showUploadModal, () => setShowUploadModal(false));
  useBackInterceptor(showEditReelModal, () => setShowEditReelModal(false));
  useBackInterceptor(showViewersModal, () => setShowViewersModal(false));
  useBackInterceptor(!!shareContent, () => setShareContent(null));

  const visibleReels = filterBlockedItemsForViewer(reels, currentUser);

  const fetchReels = async () => {
    try {
      setLoading(true);
      const data = await api.getReels(currentUser.uid);
      updateReels(data);
      const filtered = filterBlockedItemsForViewer(data, currentUser);
      if (currentIndex >= filtered.length) {
        setCurrentIndex(Math.max(0, filtered.length - 1));
      }
    } catch {
      if (!controlledReels) updateReels([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchReels();
  }, []);

  // Jump cleanly to shared / clicked Reel when initialReelId changes
  useEffect(() => {
    if (!initialReelId || visibleReels.length === 0) return;
    const idx = visibleReels.findIndex((r) => r.id === initialReelId);
    if (idx >= 0) {
      setCurrentIndex(idx);
      onClearInitialReel?.();
    }
  }, [initialReelId, visibleReels.length]);

  useEffect(() => {
    if (currentIndex >= visibleReels.length && visibleReels.length > 0) {
      setCurrentIndex(visibleReels.length - 1);
    }
  }, [visibleReels.length]);

  const currentReel = visibleReels[currentIndex] || null;
  const isOwnReel = canViewViewerIdentities(currentReel?.authorId, currentUser.uid);

  useEffect(() => {
    const safeSpeed = clampNativeVideoSpeed(reelSpeed);
    if (videoRef.current) {
      try {
        videoRef.current.playbackRate = safeSpeed;
      } catch {}
    }
    if (audioRef.current) {
      try {
        audioRef.current.playbackRate = safeSpeed;
      } catch {
        try { audioRef.current.playbackRate = Math.min(2, safeSpeed); } catch {}
      }
    }
  }, [reelSpeed, currentReel?.id]);
  const isLiked = currentReel && currentReel.likes.includes(currentUser.uid);
  const canDelete =
    currentReel && (currentReel.authorId === currentUser.uid || currentUser.role === 'admin');
  const currentViewers = isOwnReel ? (currentReel?.viewers || []) : [];
  const totalViewsCount =
    typeof currentReel?.totalViewsCount === 'number'
      ? currentReel.totalViewsCount
      : (currentReel?.viewers || []).reduce((sum, v) => sum + (v.viewCount || 1), 0);
  const downloadState = currentReel
    ? resolveDownloadPermissionState({
        contentType: 'reel',
        contentId: currentReel.id,
        ownerId: currentReel.authorId,
        viewerUid: currentUser.uid,
        requests: downloadRequests
      })
    : 'none';
  const approvedReelDownloadReq = currentReel
    ? downloadRequests.find(
        (r) =>
          r.contentType === 'reel' &&
          r.contentId === currentReel.id &&
          r.requesterId === currentUser.uid &&
          r.status === 'approved'
      )
    : undefined;

  const reelSegments = Array.isArray(currentReel?.songSegments) ? currentReel!.songSegments : [];
  const hasReelMultiSegments = reelSegments.length > 0;
  const reelMaxSegmentEndSec = getSongSegmentsMaxEndSec(reelSegments);

  const targetDurationMs = computePlaybackDurationMs({
    songDurationSec: currentReel?.song?.duration,
    selectedDurationSec: currentReel?.durationSec,
    videoDurationSec,
    songSegmentsMaxEndSec: reelMaxSegmentEndSec,
    isFullSong: currentReel?.song?.isFullSong,
    songTotalDurationSec: currentReel?.song?.totalDuration,
    isVideo: true,
    defaultImageDurationSec: 15
  });

  // Record view (who watched & repeat watch count) once per reel play
  useEffect(() => {
    if (!currentReel || !currentUser) return;
    if (currentReel.authorId === currentUser.uid) return;
    const playKey = `${currentReel.id}_${currentUser.uid}`;
    if (recordedViewsRef.current.has(playKey)) return;
    recordedViewsRef.current.add(playKey);

    const estSec = Math.max(3, Math.round(targetDurationMs / 1000));
    api
      .recordReelView(currentReel.id, currentUser, estSec)
      .then((res) => {
        if (res?.viewers && Array.isArray(res.viewers)) {
          updateReels((prev) =>
            prev.map((r) => (r.id === currentReel.id ? { ...r, viewers: res.viewers } : r))
          );
        }
      })
      .catch(() => {});
  }, [currentReel?.id, currentUser?.uid]);

  const activeReelSegKeyRef = useRef<string>('');
  const [activeReelSegmentLabel, setActiveReelSegmentLabel] = useState<string>('');

  // Sync attached song playback when active reel changes (single song; multi-song handled below)
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    activeReelSegKeyRef.current = '';
    setActiveReelSegmentLabel('');
    setIsPaused(false);
    setIsMusicStopped(false);
    setIsAudioBlocked(false);
    isMusicStoppedRef.current = false;
    setVideoDurationSec(null);
    elapsedMsRef.current = 0;
    setElapsedSec(0);
    if (progressBarRef.current) {
      progressBarRef.current.style.transform = 'scaleX(0)';
    }

    if (hasReelMultiSegments) {
      return () => {
        if (audioRef.current) {
          audioRef.current.pause();
          audioRef.current = null;
        }
      };
    }

    let detachUnlock: (() => void) | null = null;
    const normalizedSong = currentReel?.song
      ? normalizeAttachedSongPayload(currentReel.song, currentReel.durationSec)
      : null;

    if (normalizedSong?.url) {
      const proxyUrl = resolveProxiedMusicUrl(normalizedSong.url, normalizedSong.title, normalizedSong.artist);
      const primaryUrl = normalizedSong.url.startsWith('nova-ref://') ? (proxyUrl || normalizedSong.url) : normalizedSong.url;
      let usedProxy = primaryUrl === proxyUrl;
      const audio = new Audio(primaryUrl);
      audio.preload = 'auto';
      const startAt = normalizedSong.startTime;
      const isFullAudio = Boolean(
        normalizedSong.isFullSong ||
          (normalizedSong.totalDuration > 0 && normalizedSong.duration >= normalizedSong.totalDuration - 1)
      );
      const clipEnd = normalizedSong.snippetEnd;
      audio.muted = isMuted;

      const seekToStart = () => {
        if (audioRef.current !== audio) return;
        try {
          const fallbackDur = normalizedSong.totalDuration || 240;
          const dur = audio.duration && isFinite(audio.duration) ? audio.duration : fallbackDur;
          const safeStart = Math.min(startAt, Math.max(0, dur - 2));
          if (safeStart > 0) audio.currentTime = safeStart;
        } catch {}
      };

      if (audio.readyState >= 1) {
        seekToStart();
      } else {
        audio.addEventListener('loadedmetadata', seekToStart);
      }

      audio.addEventListener('playing', () => {
        if (audioRef.current === audio) setIsAudioBlocked(false);
      });

      audio.addEventListener('timeupdate', () => {
        if (audioRef.current !== audio) return;
        if (!isFullAudio && audio.currentTime >= clipEnd) {
          audio.currentTime = startAt;
        }
      });

      audio.addEventListener('ended', () => {
        if (audioRef.current !== audio || isMusicStoppedRef.current) return;
        audio.currentTime = startAt;
        audio.play().catch(() => {});
      });

      const attachGestureUnlock = () => {
        if (detachUnlock || audioRef.current !== audio) return;
        const onGesture = (ev?: Event) => {
          const targetEl = ev?.target as Element | null;
          if (targetEl?.closest?.('[data-song-control="true"]')) return;
          detachUnlock?.();
          detachUnlock = null;
          if (audioRef.current === audio && !isMusicStoppedRef.current && !isPausedRef.current) {
            audio.play().then(() => setIsAudioBlocked(false)).catch(() => {});
          }
        };
        window.addEventListener('click', onGesture, false);
        window.addEventListener('keydown', onGesture, false);
        detachUnlock = () => {
          window.removeEventListener('click', onGesture, false);
          window.removeEventListener('keydown', onGesture, false);
        };
      };

      const attemptPlay = () => {
        if (audioRef.current !== audio || isMusicStoppedRef.current || isPausedRef.current) return;
        audio.play().catch((err: any) => {
          if (audioRef.current !== audio) return;
          if (err?.name === 'NotAllowedError') {
            setIsAudioBlocked(true);
            attachGestureUnlock();
            return;
          }
          if (!usedProxy && proxyUrl && proxyUrl !== audio.src) {
            usedProxy = true;
            audio.src = proxyUrl;
            audio.load();
            audio.play().catch(() => setIsAudioBlocked(true));
          } else {
            setIsAudioBlocked(true);
            attachGestureUnlock();
          }
        });
      };

      audio.addEventListener('error', () => {
        if (audioRef.current !== audio) return;
        if (!usedProxy && proxyUrl && proxyUrl !== audio.src) {
          usedProxy = true;
          audio.src = proxyUrl;
          audio.load();
          attemptPlay();
        }
      });

      audioRef.current = audio;
      attemptPlay();
    }

    return () => {
      detachUnlock?.();
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, [currentReel?.id]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.muted = isMuted;
    }
  }, [isMuted]);

  const handleStopMusic = () => {
    setIsMusicStopped(true);
    isMusicStoppedRef.current = true;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current = null;
    }
    onShowToast('Music stopped', 'info');
  };

  const effectivelyReelPaused =
    isPaused || showUploadModal || showEditReelModal || showViewersModal || !!shareContent;

  // Synchronize multi-song timeline segments cleanly once per second (no 20Hz thrash)
  useEffect(() => {
    if (!hasReelMultiSegments || effectivelyReelPaused || isMusicStopped) return;
    const active = getActiveSongSegmentAtTime(reelSegments, currentReel?.song, elapsedSec);
    if (!active || !active.song?.url) {
      if (activeReelSegKeyRef.current !== '') {
        activeReelSegKeyRef.current = '';
        setActiveReelSegmentLabel('');
        if (audioRef.current) {
          audioRef.current.pause();
        }
      }
      return;
    }

    const nextKey = `${active.segmentId}__${active.song.url}`;
    if (activeReelSegKeyRef.current !== nextKey) {
      activeReelSegKeyRef.current = nextKey;
      setActiveReelSegmentLabel(`${active.song.title} (${formatMusicTime(active.videoStartSec)}–${formatMusicTime(active.videoEndSec)})`);
      if (audioRef.current) {
        try {
          audioRef.current.pause();
          audioRef.current.src = '';
        } catch {}
      }
      const proxyUrl = resolveProxiedMusicUrl(active.song.url, active.song.title, active.song.artist);
      const primaryUrl = active.song.url.startsWith('nova-ref://') ? (proxyUrl || active.song.url) : active.song.url;
      let usedProxy = primaryUrl === proxyUrl;
      const audio = new Audio(primaryUrl);
      audio.preload = 'auto';
      audio.muted = isMuted;
      const safeSpeed = clampNativeVideoSpeed(reelSpeed);
      try {
        audio.playbackRate = safeSpeed;
      } catch {
        try { audio.playbackRate = Math.min(2, safeSpeed); } catch {}
      }
      const seekSec = active.songSeekSec;
      const applySeek = () => {
        if (audioRef.current !== audio) return;
        try {
          if (seekSec > 0) audio.currentTime = seekSec;
        } catch {}
      };
      if (audio.readyState >= 1) applySeek();
      else audio.addEventListener('loadedmetadata', applySeek);
      audio.addEventListener('playing', () => {
        if (audioRef.current === audio) setIsAudioBlocked(false);
      });
      audio.addEventListener('error', () => {
        if (audioRef.current !== audio) return;
        if (!usedProxy && proxyUrl && proxyUrl !== audio.src) {
          usedProxy = true;
          audio.src = proxyUrl;
          audio.load();
          audio.play().catch(() => setIsAudioBlocked(true));
        }
      });
      audioRef.current = audio;
      audio.play().catch((err: any) => {
        if (audioRef.current !== audio) return;
        if (err?.name === 'NotAllowedError') {
          setIsAudioBlocked(true);
        } else if (!usedProxy && proxyUrl && proxyUrl !== audio.src) {
          usedProxy = true;
          audio.src = proxyUrl;
          audio.load();
          audio.play().catch(() => setIsAudioBlocked(true));
        }
      });
    }
  }, [hasReelMultiSegments, elapsedSec, effectivelyReelPaused, isMusicStopped, currentReel?.id, isMuted, reelSpeed]);

  // Pause/resume Reel audio when modals open/close
  useEffect(() => {
    if (!audioRef.current) return;
    if (effectivelyReelPaused || isMusicStopped) {
      audioRef.current.pause();
    } else {
      audioRef.current.play().catch(() => {});
    }
  }, [effectivelyReelPaused, isMusicStopped]);

  // Zero-lag GPU progress tracker via requestAnimationFrame; React timer state updates ONLY at 1Hz
  useEffect(() => {
    if (!currentReel || effectivelyReelPaused) return;
    let lastTs = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const delta = Math.max(0, Math.min(250, now - lastTs)) * clampNativeVideoSpeed(reelSpeed);
      lastTs = now;

      let nextElapsed = elapsedMsRef.current + delta;
      if (nextElapsed >= targetDurationMs) {
        nextElapsed = 0;
        if (hasReelMultiSegments) {
          activeReelSegKeyRef.current = '';
        } else if (audioRef.current && currentReel.song && !isMusicStoppedRef.current) {
          try {
            audioRef.current.currentTime = Math.max(
              0,
              currentReel.song.startTime || currentReel.song.snippetStart || 0
            );
          } catch {}
        }
      }
      elapsedMsRef.current = nextElapsed;

      const ratio = Math.min(1, Math.max(0, nextElapsed / targetDurationMs));
      if (progressBarRef.current) {
        progressBarRef.current.style.transform = `scaleX(${ratio})`;
      }

      const nextWholeSec = Math.floor(nextElapsed / 1000);
      setElapsedSec((prev) => (prev === nextWholeSec ? prev : nextWholeSec));

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [currentReel?.id, effectivelyReelPaused, hasReelMultiSegments, targetDurationMs, reelSpeed]);

  const togglePlay = (e: React.MouseEvent<HTMLVideoElement>) => {
    const video = e.currentTarget;
    if (isAudioBlocked && !isMusicStopped && audioRef.current) {
      setIsMuted(false);
      audioRef.current.muted = false;
      audioRef.current.play().then(() => setIsAudioBlocked(false)).catch(() => {});
      if (video.paused) {
        video.play().catch(() => {});
      }
      setIsPaused(false);
      return;
    }
    if (video.paused) {
      video.play().catch(() => {});
      if (!isMusicStopped) {
        audioRef.current?.play().catch(() => {});
      }
      setIsPaused(false);
    } else {
      video.pause();
      audioRef.current?.pause();
      setIsPaused(true);
    }
  };

  const handleLike = async () => {
    if (!currentReel) return;
    try {
      const updatedLikes = await api.likeReel(currentReel.id, currentUser.uid);
      updateReels((prev) =>
        prev.map((r) => (r.id === currentReel.id ? { ...r, likes: updatedLikes } : r))
      );
    } catch {
      onShowToast('Could not like reel', 'error');
    }
  };

  const handleShareReel = () => {
    if (!currentReel) return;
    setShareContent({
      type: 'reel',
      id: currentReel.id,
      authorId: currentReel.authorId,
      authorName: currentReel.authorName,
      authorUsername: currentReel.authorUsername,
      caption: currentReel.caption,
      mediaUrl: currentReel.videoUrl,
      isVideo: true
    });
  };

  const handleDownloadReel = async () => {
    if (!currentReel || requestingDownload) return;
    if (downloadState === 'owner' || downloadState === 'approved') {
      const ok = await triggerMediaDownload(
        currentReel.videoUrl,
        `nova_reel_${currentReel.authorUsername}_${currentReel.id}`,
        true
      );
      if (approvedReelDownloadReq) {
        api.markDownloadCompleted(approvedReelDownloadReq.id, currentUser.uid).catch(() => {});
        onDownloadCompleted?.(approvedReelDownloadReq.id);
      }
      onShowToast(ok ? 'Reel downloaded!' : 'Opening reel download...', ok ? 'success' : 'info');
      return;
    }

    if (downloadState === 'pending') {
      onShowToast('Waiting for uploader to approve your download request.', 'info');
      return;
    }

    setRequestingDownload(true);
    try {
      const res = await api.requestDownloadPermission({
        contentType: 'reel',
        contentId: currentReel.id,
        requesterId: currentUser.uid
      });
      if (res.alreadyApproved) {
        await triggerMediaDownload(
          currentReel.videoUrl,
          `nova_reel_${currentReel.authorUsername}_${currentReel.id}`,
          true
        );
        if (res.request?.id) {
          api.markDownloadCompleted(res.request.id, currentUser.uid).catch(() => {});
          onDownloadCompleted?.(res.request.id);
        }
        onShowToast('Reel downloaded!', 'success');
      } else {
        onDownloadRequestCreated?.(res.request);
        onShowToast(
          res.message || 'Download request sent! It will auto-download once the uploader approves.',
          'success'
        );
      }
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to request download permission', 'error');
    } finally {
      setRequestingDownload(false);
    }
  };

  const handleDeleteReel = async () => {
    if (!currentReel) return;
    try {
      await api.deleteReel(currentReel.id, currentUser.uid);
      onShowToast('Reel deleted successfully', 'success');
      updateReels((prev) => prev.filter((r) => r.id !== currentReel.id));
      setCurrentIndex(0);
    } catch (err: any) {
      onShowToast(err.message || 'Failed to delete reel', 'error');
    }
  };

  const handleOpenEditReel = () => {
    if (!currentReel) return;
    setEditReelCaption(currentReel.caption || '');
    setEditReelCaptionEffect(currentReel.captionEffect || 'classic');
    setEditReelFilter(currentReel.filter || 'none');
    setEditReelMediaEdit(currentReel.mediaEdit || null);
    setShowEditReelModal(true);
  };

  const handleSaveEditReel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentReel || savingReelEdit) return;
    setSavingReelEdit(true);
    try {
      const updated = await api.editReel(currentReel.id, currentUser.uid, {
        caption: editReelCaption.trim() || currentReel.caption,
        captionEffect: editReelCaptionEffect,
        filter: editReelFilter,
        mediaEdit: editReelMediaEdit
      });
      updateReels((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      setShowEditReelModal(false);
      setShowEditReelMediaStudio(false);
      onShowToast('Reel updated successfully!', 'success');
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to update reel', 'error');
    } finally {
      setSavingReelEdit(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    // Any-MB videos are staged via zero-copy ObjectURL and uploaded in sequential binary chunks on publish
    const objectUrl = URL.createObjectURL(file);
    setStagedVideo(objectUrl);
    setStagedVideoDurationHint(undefined);
    setReelMediaEdit(null);
  };

  const handleUploadReel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stagedVideo) {
      onShowToast('Please select a video from gallery', 'error');
      return;
    }

    try {
      setUploading(true);
      const normalizedReelSong = selectedReelSong
        ? (normalizeAttachedSongPayload(selectedReelSong, reelDurationSec) as Reel['song'])
        : null;
      const trimmedVideoSec = reelMediaEdit?.videoTrim
        ? Math.max(1, Math.round(reelMediaEdit.videoTrim.endSec - reelMediaEdit.videoTrim.startSec))
        : 0;
      const multiSongMaxSec = reelSongSegments.length > 0 ? (getSongSegmentsMaxEndSec(reelSongSegments) ?? 0) : 0;
      const baseDuration = trimmedVideoSec > 0 ? Math.min(60, Math.max(5, trimmedVideoSec)) : reelDurationSec;
      const finalDurationSec = normalizedReelSong
        ? normalizedReelSong.duration
        : multiSongMaxSec > 0
        ? Math.max(baseDuration, Math.round(multiSongMaxSec))
        : baseDuration;

      const newReel = await api.createReel({
        authorId: currentUser.uid,
        videoUrl: stagedVideo,
        filter: reelFilter,
        caption: reelCaption.trim() || 'New Reel on NOVA #reel',
        captionEffect: reelCaptionEffect,
        mediaEdit: reelMediaEdit,
        audioTitle:
          audioTitle.trim() ||
          (reelSongSegments.length > 0
            ? `${reelSongSegments[0].song.title} (+${reelSongSegments.length - 1})`
            : selectedReelSong
            ? `${selectedReelSong.title} — ${selectedReelSong.artist}`
            : `Original Audio — ${currentUser.username}`),
        durationSec: finalDurationSec,
        song: normalizedReelSong,
        songSegments: reelSongSegments.length > 0 ? reelSongSegments : null
      });

      updateReels((prev) => [newReel, ...prev]);
      setCurrentIndex(0);
      setShowUploadModal(false);
      setStagedVideo(null);
      setStagedVideoDurationHint(undefined);
      setReelMediaEdit(null);
      setReelFilter('none');
      setReelCaptionEffect('classic');
      setReelCaption('');
      setAudioTitle('');
      setSelectedReelSong(null);
      setReelSongSegments([]);
      setReelDurationSec(15);
      setReelUseFullLength(false);
      onShowToast(
        reelSongSegments.length > 0
          ? `Reel published with ${reelSongSegments.length}-song mix (${finalDurationSec}s)!`
          : normalizedReelSong?.isFullSong
          ? `Full-length Reel (${formatAttachedSongLabel(normalizedReelSong)}) published!`
          : `Reel published (${finalDurationSec}s) to NOVA!`,
        'success'
      );
    } catch (err: any) {
      onShowToast(err.message || 'Failed to upload reel', 'error');
    } finally {
      setUploading(false);
    }
  };

  const totalSec = Math.round(targetDurationMs / 1000);
  const currentSec = Math.min(totalSec, elapsedSec);

  return (
    <section className="w-full max-w-full sm:max-w-md mx-auto p-0 sm:p-4 min-h-[calc(100dvh-7.5rem)] flex flex-col justify-start">
      {/* Top Header */}
      <div className="flex items-center justify-between px-3 py-2 sm:px-0">
        <div className="flex items-center gap-2">
          {onBackToFeed && (
            <button
              type="button"
              aria-label="Back to Feed"
              onClick={() => {
                audioRef.current?.pause();
                onBackToFeed();
              }}
              className="w-9 h-9 rounded-xl bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200 flex items-center justify-center text-sm transition-colors cursor-pointer"
              title="Back to Feed"
            >
              <i className="fa-solid fa-arrow-left"></i>
            </button>
          )}
          <h2 className="text-lg font-bold font-display text-zinc-950 dark:text-white flex items-center gap-2">
            <i className="fa-solid fa-clapperboard text-zinc-800 dark:text-zinc-200"></i>
            <span>Reels</span>
          </h2>
        </div>

        <button
          type="button"
          onClick={() => setShowUploadModal(true)}
          className="px-3.5 py-2 rounded-xl bg-zinc-950 dark:bg-white text-white dark:text-zinc-950 text-xs font-semibold flex items-center gap-1.5 hover:opacity-90 transition-opacity cursor-pointer"
        >
          <i className="fa-solid fa-plus"></i>
          <span>Upload Reel</span>
        </button>
      </div>

      {loading ? (
        <div className="w-full min-h-[70vh] sm:aspect-[9/16] sm:max-h-[82vh] bg-zinc-900 rounded-none sm:rounded-2xl flex flex-col items-center justify-center text-zinc-400 gap-3 border-y sm:border border-zinc-800">
          <i className="fa-solid fa-circle-notch fa-spin text-2xl text-zinc-300"></i>
          <span className="text-sm font-medium">Loading Reels...</span>
        </div>
      ) : visibleReels.length === 0 ? (
        <div className="w-full min-h-[72vh] sm:min-h-0 sm:aspect-[9/16] sm:max-h-[82vh] bg-zinc-950 rounded-none sm:rounded-2xl border-y sm:border border-zinc-800 p-6 sm:p-8 flex flex-col items-center justify-center text-center">
          <div className="w-16 h-16 rounded-2xl bg-zinc-900 border border-zinc-800 flex items-center justify-center text-2xl text-zinc-300 mb-4">
            <i className="fa-solid fa-film"></i>
          </div>

          <h3 className="text-lg font-bold font-display text-white mb-1.5">
            No Reels Uploaded Yet
          </h3>
          <p className="text-xs text-zinc-400 max-w-xs mb-6 leading-relaxed">
            Share up to a 60s video with your favorite single or multi-song mix. Any video size uploads seamlessly.
          </p>

          <button
            type="button"
            onClick={() => setShowUploadModal(true)}
            className="px-5 py-2.5 rounded-xl bg-white text-zinc-950 font-semibold text-sm flex items-center gap-2 hover:opacity-90 transition-opacity cursor-pointer"
          >
            <i className="fa-solid fa-video"></i>
            <span>Create First Reel</span>
          </button>
        </div>
      ) : (
        /* Clean 3-Tier Reel Cinema Player: Top Toolbar + Unobstructed Video Stage + Bottom Action Dock */
        <div className="relative w-full h-[calc(100dvh-10.5rem)] sm:h-[84vh] sm:max-h-[820px] bg-[#0b0f19] rounded-none sm:rounded-2xl overflow-hidden shadow-xl flex flex-col border-y sm:border border-zinc-800">
          {/* DEDICATED TOP TOOLBAR (Never overlaps video subject) */}
          <div className="flex-shrink-0 px-3 py-2 bg-[#0b0f19] border-b border-white/10 flex items-center justify-between gap-2 z-20">
            <div className="flex items-center gap-2 text-[11px] text-slate-300 tabular-nums">
              <span className="font-semibold text-white">
                {currentIndex + 1} / {visibleReels.length}
              </span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span className="font-mono text-slate-300">
                {formatMusicTime(currentSec)} / {formatMusicTime(totalSec)}
              </span>
            </div>

            <div className="flex items-center gap-1.5 relative">
              <div className="relative">
                <button
                  type="button"
                  data-testid="reel-speed-btn"
                  aria-label={`Playback speed ${reelSpeed}x`}
                  onClick={() => setShowReelSpeedMenu((prev) => !prev)}
                  className={`h-7 px-2 rounded-lg text-[11px] font-bold flex items-center gap-1 border transition-colors cursor-pointer ${
                    reelSpeed !== 1
                      ? 'bg-red-600/90 text-white border-red-400'
                      : 'bg-white/[0.06] text-white border-white/10 hover:bg-white/15'
                  }`}
                  title="Adjust Reel playback speed (0.25x to 4x)"
                >
                  <i className="fa-solid fa-gauge-high text-[10px]"></i>
                  <span>{reelSpeed}x</span>
                </button>
                {showReelSpeedMenu && (
                  <div
                    data-testid="reel-speed-menu"
                    className="absolute right-0 top-8 z-40 bg-zinc-950/95 border border-white/15 rounded-xl p-1.5 shadow-xl flex items-center gap-1 flex-wrap w-48"
                  >
                    {[0.5, 1, 1.5, 2, 3, 4].map((spd) => (
                      <button
                        key={spd}
                        type="button"
                        data-testid={`reel-speed-${spd}`}
                        onClick={() => {
                          setReelSpeed(clampNativeVideoSpeed(spd));
                          setShowReelSpeedMenu(false);
                        }}
                        className={`px-2 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                          reelSpeed === spd
                            ? 'bg-red-600 text-white'
                            : 'bg-white/10 text-zinc-200 hover:bg-white/20'
                        }`}
                      >
                        {spd}x
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="button"
                aria-label="Toggle video fit mode"
                onClick={() => setVideoFitMode((m) => (m === 'fit' ? 'fill' : 'fit'))}
                className="h-7 px-2 rounded-lg bg-white/[0.06] text-white text-[11px] font-semibold flex items-center gap-1 border border-white/10 hover:bg-white/15 transition-colors cursor-pointer"
                title={videoFitMode === 'fit' ? 'Switch to Fill Screen' : 'Switch to Fit Entire Video'}
              >
                <i className={`fa-solid ${videoFitMode === 'fit' ? 'fa-expand' : 'fa-compress'} text-[10px]`}></i>
                <span>{videoFitMode === 'fit' ? 'Fit' : 'Fill'}</span>
              </button>

              {canDelete && (
                <>
                  <button
                    type="button"
                    data-testid="edit-reel-btn"
                    onClick={handleOpenEditReel}
                    title="Edit Reel (Crop, Tilt, Stickers, Caption)"
                    aria-label="Edit Reel"
                    className="w-7 h-7 rounded-lg bg-purple-600/80 text-white flex items-center justify-center text-[11px] hover:bg-purple-600 transition-colors cursor-pointer"
                  >
                    <i className="fa-solid fa-pen"></i>
                  </button>
                  <button
                    type="button"
                    onClick={handleDeleteReel}
                    title="Delete Reel"
                    aria-label="Delete Reel"
                    className="w-7 h-7 rounded-lg bg-red-600/80 text-white flex items-center justify-center text-[11px] hover:bg-red-600 transition-colors cursor-pointer"
                  >
                    <i className="fa-solid fa-trash-can"></i>
                  </button>
                </>
              )}
              {(currentReel?.song?.url || hasReelMultiSegments) && !isMusicStopped && (
                <button
                  type="button"
                  aria-label="Stop Song"
                  onClick={handleStopMusic}
                  title="Stop Music"
                  className="h-7 px-2 rounded-lg bg-rose-600/90 text-white flex items-center justify-center gap-1 text-[11px] font-semibold hover:bg-rose-600 transition-colors cursor-pointer"
                >
                  <i className="fa-solid fa-stop text-[9px]"></i>
                  <span className="hidden xs:inline">Stop</span>
                </button>
              )}
              <button
                type="button"
                data-song-control="true"
                aria-label={isAudioBlocked ? 'Play Audio' : isMuted ? 'Unmute' : 'Mute'}
                onClick={() => {
                  const nextMuted = isAudioBlocked ? false : !isMuted;
                  setIsMuted(nextMuted);
                  if (!nextMuted && audioRef.current) {
                    audioRef.current.muted = false;
                    audioRef.current.play().then(() => setIsAudioBlocked(false)).catch(() => {});
                  }
                }}
                className="w-7 h-7 rounded-lg bg-white/[0.06] text-white flex items-center justify-center text-[11px] border border-white/10 hover:bg-white/15 transition-colors cursor-pointer"
              >
                <i className={`fa-solid ${isMuted || isAudioBlocked ? 'fa-volume-xmark text-red-400' : 'fa-volume-high'}`}></i>
              </button>
            </div>
          </div>

          {/* CENTER VIDEO STAGE (100% unobstructed) */}
          <div className="flex-1 min-h-0 relative w-full bg-black flex items-center justify-center overflow-hidden">
            {currentReel && (
              <EditedMediaStage
                mediaEdit={currentReel.mediaEdit}
                filter={currentReel.filter}
                className="w-full h-full"
                stageClassName="w-full h-full"
              >
                <SmartVideo
                  videoRefExternal={videoRef}
                  priorityPlayer
                  key={currentReel.id}
                  src={currentReel.videoUrl}
                  videoTrim={currentReel.mediaEdit?.videoTrim}
                  autoPlay
                  loop
                  playsInline
                  preload="auto"
                  muted={isMuted || !!currentReel.song?.url || hasReelMultiSegments}
                  fallbackLabel="NOVA Reel"
                  onLoadedMetadata={(e) => {
                    const dur = e.currentTarget.duration;
                    const finiteDur = dur && isFinite(dur) && dur > 0 ? dur : undefined;
                    const safeTrim = sanitizeVideoTrimRange(currentReel.mediaEdit?.videoTrim, finiteDur);
                    if (safeTrim && safeTrim.endSec > safeTrim.startSec) {
                      setVideoDurationSec(Math.min(60, Math.max(1, safeTrim.endSec - safeTrim.startSec)));
                    } else if (finiteDur) {
                      setVideoDurationSec(finiteDur);
                    }
                    try {
                      e.currentTarget.playbackRate = clampNativeVideoSpeed(reelSpeed);
                    } catch {}
                  }}
                  onDurationChange={(e) => {
                    const dur = e.currentTarget.duration;
                    if (dur && isFinite(dur) && dur > 0) {
                      const safeTrim = sanitizeVideoTrimRange(currentReel.mediaEdit?.videoTrim, dur);
                      if (safeTrim && safeTrim.endSec > safeTrim.startSec) {
                        setVideoDurationSec(Math.min(60, Math.max(1, safeTrim.endSec - safeTrim.startSec)));
                      } else {
                        setVideoDurationSec(dur);
                      }
                    }
                  }}
                  onCanPlay={(e) => {
                    const spd = clampNativeVideoSpeed(reelSpeed);
                    if (Math.abs(e.currentTarget.playbackRate - spd) > 0.01) {
                      try { e.currentTarget.playbackRate = spd; } catch {}
                    }
                  }}
                  onPlaying={(e) => {
                    const spd = clampNativeVideoSpeed(reelSpeed);
                    if (Math.abs(e.currentTarget.playbackRate - spd) > 0.01) {
                      try { e.currentTarget.playbackRate = spd; } catch {}
                    }
                  }}
                  onRateChange={(e) => {
                    const spd = clampNativeVideoSpeed(reelSpeed);
                    if (Math.abs(e.currentTarget.playbackRate - spd) > 0.05) {
                      try { e.currentTarget.playbackRate = spd; } catch {}
                    }
                  }}
                  onPlay={(e) => {
                    try {
                      e.currentTarget.playbackRate = clampNativeVideoSpeed(reelSpeed);
                    } catch {}
                  }}
                  onClick={togglePlay}
                  filter={currentReel.filter || 'none'}
                  className={`w-full h-full cursor-pointer bg-black ${
                    videoFitMode === 'fill' ||
                    (currentReel.mediaEdit?.transform?.cropAspect &&
                      currentReel.mediaEdit.transform.cropAspect !== 'original')
                      ? 'object-cover'
                      : 'object-contain'
                  }`}
                />
              </EditedMediaStage>
            )}

            {isAudioBlocked && !isMusicStopped && (currentReel?.song?.url || hasReelMultiSegments) && (
              <button
                type="button"
                onClick={() => {
                  setIsMuted(false);
                  if (audioRef.current) {
                    audioRef.current.muted = false;
                    audioRef.current.play().then(() => setIsAudioBlocked(false)).catch(() => {});
                  }
                }}
                className="absolute bottom-3 right-3 z-20 text-[11px] font-bold px-3 py-1.5 rounded-xl bg-amber-500 text-white shadow-lg cursor-pointer"
              >
                <i className="fa-solid fa-volume-high mr-1"></i>
                Tap for Sound
              </button>
            )}

            {giftBurst && (
              <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center">
                <span className="text-7xl nova-heart-burst select-none">🎁</span>
              </div>
            )}

            {/* Reel Nav Buttons */}
            {visibleReels.length > 1 && (
              <>
                <button
                  type="button"
                  aria-label="Previous Reel"
                  onClick={() => setCurrentIndex((i) => (i > 0 ? i - 1 : visibleReels.length - 1))}
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/55 hover:bg-black/75 text-white flex items-center justify-center text-xs transition-colors cursor-pointer z-10"
                >
                  <i className="fa-solid fa-chevron-up"></i>
                </button>
                <button
                  type="button"
                  aria-label="Next Reel"
                  onClick={() => setCurrentIndex((i) => (i < visibleReels.length - 1 ? i + 1 : 0))}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/55 hover:bg-black/75 text-white flex items-center justify-center text-xs transition-colors cursor-pointer z-10"
                >
                  <i className="fa-solid fa-chevron-down"></i>
                </button>
              </>
            )}

            {/* Reel Progress Bar */}
            <div className="absolute bottom-0 left-0 right-0 h-1 bg-white/20 z-20 overflow-hidden">
              <div
                ref={progressBarRef}
                className="h-full w-full bg-white origin-left will-change-transform"
                style={{ transform: 'scaleX(0)' }}
              />
            </div>
          </div>

          {/* DEDICATED BOTTOM REEL INFO & ACTIONS DOCK */}
          {currentReel && (
            <div className="flex-shrink-0 px-3 py-2.5 bg-[#0d111d] border-t border-white/10 space-y-2 z-20">
              <div className="flex items-start justify-between gap-2.5">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <img
                    src={currentReel.authorAvatar}
                    alt={currentReel.authorName}
                    className="w-8 h-8 rounded-full object-cover border border-white/25 flex-shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-xs">
                      <span className="font-semibold text-white truncate">{currentReel.authorName}</span>
                      <span className="text-slate-400 truncate">@{currentReel.authorUsername}</span>
                    </div>
                    {currentReel.caption && (
                      <p className={`text-[11px] text-slate-200 truncate mt-0.5 ${getCaptionEffectClass(currentReel.captionEffect)}`}>
                        {currentReel.caption}
                      </p>
                    )}
                  </div>
                </div>

                {/* Attached Song + Spinning Vinyl Disc */}
                <div
                  data-testid="reel-song-badge"
                  className="flex items-center gap-2 px-2.5 py-1 rounded-xl bg-white/[0.05] border border-white/10 max-w-[48%] flex-shrink-0"
                >
                  <div className={`w-6 h-6 rounded-full border border-white/40 overflow-hidden bg-zinc-900 flex-shrink-0 ${!isPaused && !isMusicStopped ? 'animate-[spin_6s_linear_infinite]' : ''}`}>
                    <img
                      src={currentReel?.song?.coverUrl || currentReel?.song?.cover || currentReel?.authorAvatar}
                      alt=""
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[11px] text-white font-medium truncate">
                      {isMusicStopped
                        ? 'Music Stopped'
                        : hasReelMultiSegments
                        ? activeReelSegmentLabel || formatMultiSongSummary(reelSegments, currentReel.song)
                        : currentReel.song?.title || currentReel.audioTitle}
                    </p>
                    <p className="text-[10px] text-slate-400 truncate tabular-nums">
                      {hasReelMultiSegments
                        ? `${reelSegments.length} songs · ${formatMusicTime(totalSec)}`
                        : currentReel.song
                        ? formatAttachedSongLabel(normalizeAttachedSongPayload(currentReel.song, currentReel.durationSec))
                        : formatMusicTime(totalSec)}
                    </p>
                  </div>
                </div>
              </div>

              {/* Clean Horizontal Actions Strip (Like, Views, Share, Save, Bookmark, Gift) */}
              <div className="grid grid-cols-6 gap-1 pt-1 border-t border-white/[0.07]">
                <button
                  type="button"
                  onClick={handleLike}
                  className={`py-1.5 px-1 rounded-lg bg-white/[0.04] hover:bg-white/10 flex items-center justify-center gap-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
                    isLiked ? 'text-rose-400' : 'text-slate-200'
                  }`}
                >
                  <i className="fa-solid fa-heart text-xs"></i>
                  <span className="tabular-nums">{(currentReel?.likes || []).length}</span>
                </button>

                {isOwnReel ? (
                  <button
                    type="button"
                    data-testid="reel-viewers-btn"
                    aria-label="View Reel Viewers"
                    onClick={() => setShowViewersModal(true)}
                    className="py-1.5 px-1 rounded-lg bg-white/[0.04] hover:bg-white/10 text-slate-200 flex items-center justify-center gap-1.5 text-[11px] font-medium transition-colors cursor-pointer"
                    title="See who watched and how many times"
                  >
                    <i className="fa-solid fa-eye text-xs text-purple-300"></i>
                    <span className="tabular-nums">{totalViewsCount}</span>
                  </button>
                ) : (
                  <div
                    data-testid="reel-views-count"
                    className="py-1.5 px-1 rounded-lg bg-white/[0.03] text-slate-300 flex items-center justify-center gap-1.5 text-[11px] font-medium"
                    title="Total views"
                  >
                    <i className="fa-solid fa-eye text-xs"></i>
                    <span className="tabular-nums">{totalViewsCount}</span>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleShareReel}
                  className="py-1.5 px-1 rounded-lg bg-white/[0.04] hover:bg-white/10 text-slate-200 flex items-center justify-center gap-1 text-[11px] font-medium transition-colors cursor-pointer"
                  title="Share Reel on NOVA or Link"
                >
                  <i className="fa-solid fa-share-nodes text-xs text-sky-300"></i>
                  <span className="hidden xs:inline">Share</span>
                </button>

                <button
                  type="button"
                  disabled={requestingDownload}
                  onClick={handleDownloadReel}
                  className={`py-1.5 px-1 rounded-lg bg-white/[0.04] hover:bg-white/10 flex items-center justify-center gap-1 text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-60 ${
                    downloadState === 'approved'
                      ? 'text-emerald-300'
                      : downloadState === 'pending'
                      ? 'text-amber-300'
                      : 'text-slate-200'
                  }`}
                  title={
                    downloadState === 'owner' || downloadState === 'approved'
                      ? 'Download Reel'
                      : downloadState === 'pending'
                      ? 'Waiting for Owner Approval'
                      : 'Request Download Permission'
                  }
                >
                  <i
                    className={`fa-solid text-xs ${
                      requestingDownload
                        ? 'fa-spinner fa-spin'
                        : downloadState === 'pending'
                        ? 'fa-clock'
                        : 'fa-download text-emerald-300'
                    }`}
                  ></i>
                  <span className="hidden xs:inline">
                    {downloadState === 'pending'
                      ? 'Wait'
                      : downloadState === 'approved'
                      ? 'Saved'
                      : 'Save'}
                  </span>
                </button>

                <button
                  type="button"
                  data-testid="reel-bookmark-btn"
                  onClick={() => {
                    if (!currentReel) return;
                    const next = toggleSavedReel(currentUser.uid, currentReel.id);
                    setSavedReelIds(next);
                    onShowToast(next.includes(currentReel.id) ? 'Reel bookmarked!' : 'Removed from bookmarks', 'info');
                  }}
                  className="py-1.5 px-1 rounded-lg bg-white/[0.04] hover:bg-white/10 text-slate-200 flex items-center justify-center gap-1 text-[11px] font-medium transition-colors cursor-pointer"
                  title="Bookmark Reel"
                >
                  <i className={`${currentReel && savedReelIds.includes(currentReel.id) ? 'fa-solid text-amber-400' : 'fa-regular'} fa-bookmark text-xs`}></i>
                  <span className="hidden xs:inline">
                    {currentReel && savedReelIds.includes(currentReel.id) ? 'Saved' : 'Mark'}
                  </span>
                </button>

                <button
                  type="button"
                  data-testid="reel-send-gift-btn"
                  onClick={() => {
                    if (!currentReel) return;
                    const nextCount = incrementReelGift(currentReel.id);
                    setGiftCounts((prev) => ({ ...prev, [currentReel.id]: nextCount }));
                    setGiftBurst(true);
                    window.setTimeout(() => setGiftBurst(false), 750);
                    onShowToast(`Sent appreciation gift to @${currentReel.authorUsername}!`, 'success');
                  }}
                  className={`py-1.5 px-1 rounded-lg bg-white/[0.04] hover:bg-white/10 text-amber-300 flex items-center justify-center gap-1 text-[11px] font-medium transition-transform cursor-pointer ${giftBurst ? 'scale-110' : ''}`}
                  title="Send Appreciation Gift"
                >
                  <i className="fa-solid fa-gift text-xs"></i>
                  <span className="tabular-nums">{currentReel ? (giftCounts[currentReel.id] || 0) : 0}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* REEL VIEWERS INSIGHTS MODAL (Strictly Uploader-Only) */}
      {showViewersModal && currentReel && isOwnReel && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/80 backdrop-blur-sm"
          onClick={() => setShowViewersModal(false)}
        >
          <div
            className="w-full sm:max-w-md bg-white dark:bg-[#121318] rounded-t-3xl sm:rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-2xl p-5 max-h-[80vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-zinc-100 dark:border-zinc-800">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-zinc-100 dark:bg-zinc-800 text-zinc-900 dark:text-white flex items-center justify-center text-sm">
                  <i className="fa-solid fa-eye"></i>
                </div>
                <div>
                  <h3 className="font-bold text-sm text-zinc-950 dark:text-white">
                    Reel Viewers
                  </h3>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums">
                    {currentViewers.length} people • {totalViewsCount} total views
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowViewersModal(false)}
                className="w-8 h-8 rounded-full bg-zinc-100 dark:bg-zinc-800 text-zinc-500 hover:text-zinc-900 dark:hover:text-white flex items-center justify-center text-xs cursor-pointer"
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>

            <div className="overflow-y-auto flex-1 mt-3.5 space-y-2 min-h-[160px] pr-0.5">
              {currentViewers.length === 0 ? (
                <div className="text-center py-10 text-zinc-400">
                  <i className="fa-solid fa-eye-slash text-2xl text-zinc-500 mb-2 block"></i>
                  <p className="text-xs font-semibold text-zinc-300">No viewers recorded yet</p>
                  <p className="text-[11px] text-zinc-500 mt-0.5">
                    When other logged-in members watch this Reel, their names and view counts appear here.
                  </p>
                </div>
              ) : (
                currentViewers.map((viewer) => (
                  <div
                    key={viewer.viewerId}
                    className="flex items-center justify-between p-2.5 rounded-xl bg-zinc-50 dark:bg-[#191B22] border border-zinc-200 dark:border-zinc-800"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <img
                        src={viewer.viewerAvatar}
                        alt={viewer.viewerName}
                        className="w-9 h-9 rounded-full object-cover border border-zinc-300 dark:border-zinc-700 flex-shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-zinc-950 dark:text-white truncate">
                          {viewer.viewerName}
                        </p>
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                          @{viewer.viewerUsername}
                        </p>
                        <p className="text-[10px] text-zinc-500 dark:text-zinc-400 mt-0.5 flex items-center gap-1.5 tabular-nums">
                          <span className="text-sky-500 font-semibold">
                            Viewed {viewer.viewCount || 1} time{(viewer.viewCount || 1) > 1 ? 's' : ''}
                          </span>
                          <span>•</span>
                          <span>{viewer.durationSeconds || 5}s watched</span>
                        </p>
                      </div>
                    </div>
                    <span className="text-[10px] text-zinc-400 font-mono tabular-nums flex-shrink-0">
                      {new Date(viewer.viewedAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit'
                      })}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* SHARE CONTENT MODAL (In-App NOVA Members & Links) */}
      <ShareContentModal
        isOpen={!!shareContent}
        onClose={() => setShareContent(null)}
        currentUser={currentUser}
        content={shareContent}
        onShowToast={onShowToast}
      />

      {/* Upload Reel Modal */}
      {showUploadModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="relative w-full max-w-md bg-white dark:bg-[#121318] rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-2xl p-5 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-zinc-100 dark:border-zinc-800 mb-4">
              <h3 className="font-bold text-base font-display text-zinc-950 dark:text-white flex items-center gap-2">
                <i className="fa-solid fa-video text-zinc-700 dark:text-zinc-300"></i>
                <span>Upload Reel</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowUploadModal(false)}
                className="text-zinc-400 hover:text-zinc-900 dark:hover:text-white w-8 h-8 flex items-center justify-center rounded-full hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
              >
                <i className="fa-solid fa-xmark text-lg"></i>
              </button>
            </div>

            <form onSubmit={handleUploadReel} className="space-y-3.5">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-semibold uppercase text-zinc-400">
                    Video Source (Gallery or Record)
                  </label>
                  <button
                    type="button"
                    data-testid="reel-open-camera-btn"
                    onClick={() => setShowReelCamera(true)}
                    className="px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-600 text-rose-400 hover:text-white text-[11px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <i className="fa-solid fa-video"></i>
                    <span>Record Video</span>
                  </button>
                </div>
                <input
                  type="file"
                  id="reel-file-picker"
                  accept="video/*"
                  onChange={handleFileChange}
                  className="hidden"
                />

                {!stagedVideo ? (
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => document.getElementById('reel-file-picker')?.click()}
                      className="border-2 border-dashed border-zinc-300 dark:border-zinc-700 rounded-xl p-5 text-center cursor-pointer hover:bg-zinc-50 dark:hover:bg-zinc-900 transition-colors"
                    >
                      <i className="fa-solid fa-cloud-arrow-up text-2xl text-zinc-400 mb-1.5 block"></i>
                      <p className="text-xs font-semibold text-zinc-700 dark:text-zinc-200">
                        Gallery Video
                      </p>
                      <p className="text-[10px] text-zinc-400 mt-0.5">
                        MP4, MOV, WebM
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowReelCamera(true)}
                      className="border-2 border-dashed border-rose-500/40 rounded-xl p-5 text-center cursor-pointer hover:bg-rose-500/5 transition-colors"
                    >
                      <i className="fa-solid fa-video text-2xl text-rose-500 mb-1.5 block"></i>
                      <p className="text-xs font-semibold text-zinc-700 dark:text-zinc-200">
                        Record in App
                      </p>
                      <p className="text-[10px] text-zinc-400 mt-0.5">
                        Camera Studio
                      </p>
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="relative rounded-xl overflow-hidden bg-black max-h-56 flex items-center justify-center border border-zinc-800">
                      <EditedMediaStage
                        mediaEdit={reelMediaEdit}
                        filter={reelFilter}
                        src={stagedVideo}
                        isVideo
                        controls={true}
                        onVideoDurationDetected={(dur) => {
                          if (dur > 0) setStagedVideoDurationHint(dur);
                        }}
                        className="w-full max-h-56"
                        stageClassName="max-h-56"
                      />
                      <button
                        type="button"
                        aria-label="Remove staged reel video"
                        onClick={() => {
                          setStagedVideo(null);
                          setStagedVideoDurationHint(undefined);
                          setReelMediaEdit(null);
                        }}
                        className="absolute top-2 right-2 z-20 w-7 h-7 rounded-full bg-red-600 text-white flex items-center justify-center text-xs shadow-md hover:bg-red-700 cursor-pointer"
                      >
                        <i className="fa-solid fa-xmark"></i>
                      </button>
                    </div>
                    <VideoTrimmerControl
                      src={stagedVideo}
                      initialDurationHintSec={stagedVideoDurationHint}
                      trim={reelMediaEdit?.videoTrim || null}
                      maxTrimSec={60}
                      accentColor="rose"
                      testIdPrefix="reel-video"
                      onChange={(trim, detectedTotal) => {
                        if (detectedTotal) setStagedVideoDurationHint(detectedTotal);
                        setReelMediaEdit((prev) => ({
                          transform: prev?.transform || { ...DEFAULT_MEDIA_TRANSFORM },
                          overlays: prev?.overlays || [],
                          videoTrim: trim,
                        }));
                        const clippedSec = Math.min(60, Math.max(5, Math.round(trim.endSec - trim.startSec)));
                        if (!selectedReelSong && !reelUseFullLength) {
                          setReelDurationSec(clippedSec);
                        }
                      }}
                    />
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        data-testid="reel-open-media-editor-btn"
                        onClick={() => setShowReelMediaStudio(true)}
                        className="flex-1 py-2 px-3 rounded-xl bg-gradient-to-r from-purple-600 to-pink-600 hover:opacity-95 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <i className="fa-solid fa-sliders"></i>
                        <span>Edit · Effects · Crop · Tilt · Hide Portion</span>
                      </button>
                      {reelMediaEdit && (
                        <button
                          type="button"
                          onClick={() => setReelMediaEdit(null)}
                          className="px-3 py-2 rounded-xl bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 text-xs font-semibold cursor-pointer"
                        >
                          Reset
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Video Effects & Filters */}
              {stagedVideo && (
                <div>
                  <label className="block text-[11px] font-semibold uppercase text-zinc-400 mb-1.5">
                    Video Effects &amp; Filters
                  </label>
                  <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
                    {MEDIA_EFFECTS.map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        data-testid={`reel-media-effect-${f.id}`}
                        onClick={() => setReelFilter(f.filter)}
                        className={`px-3 py-1 rounded-xl text-xs font-semibold transition-colors flex-shrink-0 cursor-pointer flex items-center gap-1.5 ${
                          reelFilter === f.filter
                            ? 'bg-zinc-950 dark:bg-white text-white dark:text-zinc-950'
                            : 'bg-zinc-100 dark:bg-[#191B22] text-zinc-500 hover:text-white'
                        }`}
                      >
                        <span className={`w-2 h-2 rounded-full ${f.badgeColor}`}></span>
                        <span>{f.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Reel Duration Selector */}
              <div>
                <label className="block text-xs font-semibold uppercase text-zinc-400 mb-1.5">
                  Reel Play Duration
                </label>
                <div className="grid grid-cols-4 gap-2">
                  {[15, 30, 60].map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => {
                        setReelUseFullLength(false);
                        setReelDurationSec(sec);
                        if (selectedReelSong) {
                          const total = selectedReelSong.totalDuration || selectedReelSong.duration || sec;
                          const start = selectedReelSong.snippetStart ?? selectedReelSong.startTime ?? 0;
                          setSelectedReelSong({
                            ...selectedReelSong,
                            duration: Math.min(total, sec),
                            snippetEnd: Math.min(total, start + sec),
                            isFullSong: false
                          });
                        }
                      }}
                      className={`py-2 px-2 rounded-xl text-xs font-semibold border transition-colors flex items-center justify-center gap-1 cursor-pointer ${
                        !reelUseFullLength && reelDurationSec === sec
                          ? 'bg-zinc-950 dark:bg-white text-white dark:text-zinc-950 border-zinc-950 dark:border-white'
                          : 'bg-zinc-50 dark:bg-[#191B22] text-zinc-600 dark:text-zinc-300 border-zinc-200 dark:border-zinc-800'
                      }`}
                    >
                      <span>{sec}s</span>
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      const fullDur = selectedReelSong
                        ? Math.max(15, Math.floor(selectedReelSong.totalDuration || selectedReelSong.duration || 180))
                        : 180;
                      setReelUseFullLength(true);
                      setReelDurationSec(fullDur);
                      if (selectedReelSong) {
                        setSelectedReelSong({
                          ...selectedReelSong,
                          startTime: 0,
                          snippetStart: 0,
                          snippetEnd: fullDur,
                          duration: fullDur,
                          totalDuration: fullDur,
                          isFullSong: true
                        });
                      }
                    }}
                    className={`py-2 px-2 rounded-xl text-xs font-semibold border transition-colors flex items-center justify-center gap-1 cursor-pointer ${
                      reelUseFullLength
                        ? 'bg-emerald-600 text-white border-emerald-500'
                        : 'bg-zinc-50 dark:bg-[#191B22] text-emerald-500 border-zinc-200 dark:border-zinc-800'
                    }`}
                  >
                    <span>Full</span>
                  </button>
                </div>
              </div>

              {/* Music Selector for Reel (Single or Multi-Song Timeline) */}
              <div className="space-y-2.5">
                <label className="block text-xs font-semibold uppercase text-zinc-400 flex items-center justify-between">
                  <span>Attach Music (Single or Multi-Song Mix)</span>
                  {(selectedReelSong || reelSongSegments.length > 0) && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedReelSong(null);
                        setReelSongSegments([]);
                      }}
                      className="text-red-500 text-[10px] font-bold cursor-pointer"
                    >
                      Remove
                    </button>
                  )}
                </label>
                {reelSongSegments.length === 0 && (
                  selectedReelSong ? (
                    <div className="p-2.5 rounded-xl bg-zinc-100 dark:bg-[#191B22] border border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-zinc-800 text-white flex items-center justify-center text-xs flex-shrink-0">
                          <i className="fa-solid fa-music"></i>
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-zinc-950 dark:text-white truncate">
                            {selectedReelSong.title}
                          </p>
                          <p className="text-[10px] text-zinc-500 truncate tabular-nums">
                            {selectedReelSong.artist} • {formatAttachedSongLabel(selectedReelSong)}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowReelMusicModal(true)}
                        className="text-[10px] font-semibold px-2.5 py-1 rounded-lg bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 flex-shrink-0 cursor-pointer"
                      >
                        Change / Trim
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setShowReelMusicModal(true)}
                      className="w-full py-2.5 px-3 rounded-xl border border-dashed border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#191B22] hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-200 text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <i className="fa-solid fa-music"></i>
                      <span>Add Music &amp; Choose Song Part</span>
                    </button>
                  )
                )}

                <MultiSongTimelineEditor
                  segments={reelSongSegments}
                  singleSong={selectedReelSong}
                  timelineDurationSec={
                    reelMediaEdit?.videoTrim
                      ? Math.max(5, Math.round(reelMediaEdit.videoTrim.endSec - reelMediaEdit.videoTrim.startSec))
                      : Math.max(15, getSongSegmentsMaxEndSec(reelSongSegments) || reelDurationSec)
                  }
                  maxTimelineSec={reelUseFullLength ? 180 : 60}
                  accentColor="rose"
                  testIdPrefix="reel-multi-song"
                  onChangeSegments={setReelSongSegments}
                  onChangeSingleSong={setSelectedReelSong}
                  onOpenSingleSongModal={() => setShowReelMusicModal(true)}
                />
                {reelSongSegments.length > 0 && (
                  <p className="text-[10px] text-rose-400 font-semibold">
                    {formatMultiSongSummary(reelSongSegments)}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-zinc-500 mb-1">
                  Caption &amp; Tags
                </label>
                <input
                  type="text"
                  value={reelCaption}
                  onChange={(e) => setReelCaption(e.target.value)}
                  placeholder="Write a caption..."
                  className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-zinc-50 dark:bg-[#191B22] border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-white focus:outline-none focus:border-zinc-500"
                />
                <div className="flex gap-1.5 overflow-x-auto pt-2 pb-1 no-scrollbar">
                  {CAPTION_EFFECTS.map((ce) => (
                    <button
                      key={ce.id}
                      type="button"
                      data-testid={`reel-caption-effect-${ce.id}`}
                      onClick={() => setReelCaptionEffect(ce.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold flex-shrink-0 cursor-pointer border ${
                        reelCaptionEffect === ce.id
                          ? 'bg-[#0095F6] text-white border-[#0095F6]'
                          : 'bg-zinc-100 dark:bg-[#191B22] text-zinc-500 border-zinc-200 dark:border-zinc-800'
                      }`}
                    >
                      <span className={`px-1.5 py-0.5 rounded text-[10px] border ${ce.swatchClass}`}>{ce.label}</span>
                    </button>
                  ))}
                </div>
                {reelCaption.trim() && reelCaptionEffect !== 'classic' && (
                  <div className="mt-1.5 p-2 rounded-xl bg-black text-white text-center">
                    <span className={`text-xs ${getCaptionEffectClass(reelCaptionEffect)}`}>{reelCaption}</span>
                  </div>
                )}
              </div>

              {!selectedReelSong && reelSongSegments.length === 0 && (
                <div>
                  <label className="block text-xs font-semibold text-zinc-500 mb-1">
                    Custom Audio Label (Optional)
                  </label>
                  <input
                    type="text"
                    value={audioTitle}
                    onChange={(e) => setAudioTitle(e.target.value)}
                    placeholder="Original Audio"
                    className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-zinc-50 dark:bg-[#191B22] border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-white focus:outline-none focus:border-zinc-500"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={!stagedVideo || uploading}
                className="w-full py-3 rounded-xl bg-[#0095F6] hover:bg-[#0084DC] text-white font-semibold text-sm transition-colors disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer"
              >
                {uploading ? (
                  <>
                    <i className="fa-solid fa-circle-notch fa-spin"></i>
                    <span>Uploading...</span>
                  </>
                ) : (
                  <>
                    <i className="fa-solid fa-cloud-arrow-up"></i>
                    <span>{reelUseFullLength ? 'Publish Full Reel' : `Publish ${reelDurationSec}s Reel`}</span>
                  </>
                )}
              </button>
            </form>
          </div>
        </div>
      )}

      {showReelMusicModal && (
        <MusicSelectorModal
          isOpen={showReelMusicModal}
          initialDuration={reelDurationSec}
          initialIsFullSong={reelUseFullLength}
          currentSong={selectedReelSong}
          onClose={() => setShowReelMusicModal(false)}
          onSelectMusic={(track) => {
            if (!track) {
              setSelectedReelSong(null);
              setReelUseFullLength(false);
              setShowReelMusicModal(false);
              return;
            }
            const normalized = normalizeAttachedSongPayload(track);
            if (!normalized) return;
            setReelDurationSec(normalized.duration);
            setReelUseFullLength(normalized.isFullSong);
            setSelectedReelSong(normalized as any);
            setAudioTitle(`${normalized.title} — ${normalized.artist}`);
            setShowReelMusicModal(false);
            onShowToast(
              `Attached "${normalized.title}" (${formatAttachedSongLabel(normalized)}) to Reel!`,
              'success'
            );
          }}
        />
      )}
      {showReelCamera && (
        <CameraCaptureModal
          isOpen={showReelCamera}
          mode="video"
          initialFilter={reelFilter}
          title="Record NOVA Reel"
          onClose={() => setShowReelCamera(false)}
          onCapture={(res) => {
            setStagedVideo(res.mediaUrl);
            setStagedVideoDurationHint(res.durationSec);
            setReelMediaEdit(null);
            setReelFilter(res.filter);
            if (res.durationSec && !selectedReelSong && !reelUseFullLength) {
              setReelDurationSec(Math.min(60, Math.max(15, res.durationSec)));
            }
            setShowReelCamera(false);
          }}
        />
      )}

      {showReelMediaStudio && stagedVideo && (
        <MediaEditorStudio
          isOpen={showReelMediaStudio}
          mediaUrl={stagedVideo}
          isVideo={true}
          initialEdit={reelMediaEdit}
          initialFilter={reelFilter}
          title="Edit Reel Video"
          onClose={() => setShowReelMediaStudio(false)}
          onSave={({ mediaEdit, filter }) => {
            setReelMediaEdit((prev) =>
              prev?.videoTrim
                ? {
                    transform: mediaEdit?.transform || { ...DEFAULT_MEDIA_TRANSFORM },
                    overlays: mediaEdit?.overlays || [],
                    videoTrim: prev.videoTrim,
                  }
                : mediaEdit
            );
            setReelFilter(filter);
            setShowReelMediaStudio(false);
          }}
        />
      )}

      {showEditReelModal && currentReel && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="relative w-full max-w-md bg-white dark:bg-[#121318] rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-2xl p-5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-zinc-100 dark:border-zinc-800 mb-4">
              <h3 className="font-bold text-base font-display text-zinc-950 dark:text-white flex items-center gap-2">
                <i className="fa-solid fa-pen text-purple-500 text-xs"></i>
                <span>Edit Reel</span>
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowEditReelModal(false);
                  setShowEditReelMediaStudio(false);
                }}
                className="text-zinc-400 hover:text-zinc-900 dark:hover:text-white w-8 h-8 flex items-center justify-center rounded-full"
              >
                <i className="fa-solid fa-xmark text-lg"></i>
              </button>
            </div>

            <form onSubmit={handleSaveEditReel} className="space-y-3.5">
              <div className="space-y-2">
                <div className="rounded-xl overflow-hidden bg-black h-48 flex items-center justify-center border border-zinc-800">
                  <EditedMediaStage
                    compact
                    mediaEdit={editReelMediaEdit}
                    filter={editReelFilter}
                    src={currentReel.videoUrl}
                    isVideo
                    controls={false}
                    muted
                    className="w-full h-48"
                    stageClassName="max-h-48"
                  />
                </div>
                <button
                  type="button"
                  data-testid="edit-reel-open-media-editor-btn"
                  onClick={() => setShowEditReelMediaStudio(true)}
                  className="w-full py-2 px-3 rounded-xl bg-gradient-to-r from-purple-600 to-pink-600 hover:opacity-95 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
                >
                  <i className="fa-solid fa-sliders"></i>
                  <span>Edit · Effects · Crop · Tilt · Hide Portion</span>
                </button>
              </div>

              <div>
                <label className="block text-xs font-semibold text-zinc-400 mb-1">
                  Reel Caption &amp; Effect
                </label>
                <input
                  type="text"
                  value={editReelCaption}
                  onChange={(e) => setEditReelCaption(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm rounded-xl bg-zinc-50 dark:bg-[#191B22] border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-white focus:outline-none"
                />
                <div className="flex gap-1.5 overflow-x-auto pt-2 no-scrollbar">
                  {CAPTION_EFFECTS.map((ce) => (
                    <button
                      key={ce.id}
                      type="button"
                      onClick={() => setEditReelCaptionEffect(ce.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold flex-shrink-0 cursor-pointer border ${
                        editReelCaptionEffect === ce.id
                          ? 'bg-purple-600 text-white border-purple-500'
                          : 'bg-zinc-100 dark:bg-[#191B22] text-zinc-500 border-zinc-200 dark:border-zinc-800'
                      }`}
                    >
                      {ce.label}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="submit"
                disabled={savingReelEdit}
                className="w-full py-3 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-semibold text-sm transition-colors disabled:opacity-50 cursor-pointer"
              >
                {savingReelEdit ? 'Saving...' : 'Save Reel Changes'}
              </button>
            </form>
          </div>
        </div>
      )}

      {showEditReelMediaStudio && currentReel && (
        <MediaEditorStudio
          isOpen={showEditReelMediaStudio}
          mediaUrl={currentReel.videoUrl}
          isVideo={true}
          initialEdit={editReelMediaEdit}
          initialFilter={editReelFilter}
          title="Edit Reel Video"
          onClose={() => setShowEditReelMediaStudio(false)}
          onSave={({ mediaEdit, filter }) => {
            setEditReelMediaEdit(mediaEdit);
            setEditReelFilter(filter);
            setShowEditReelMediaStudio(false);
          }}
        />
      )}
    </section>
  );
};
