import React, { useEffect, useState, useRef } from 'react';
import {
  Story,
  StoryViewerRecord,
  StoryDownloadRecord,
  StoryReactionRecord,
  User,
  DownloadRequestItem,
  MediaEditConfig
} from '../types/index.ts';
import { api } from '../services/api.ts';
import { ShareContentModal, ShareableContentPayload } from './ShareContentModal.tsx';
import {
  canViewDownloadsList,
  canViewViewerIdentities,
  computePlaybackDurationMs,
  formatAttachedSongLabel,
  formatMultiSongSummary,
  formatMusicTime,
  getActiveSongSegmentAtTime,
  getSongSegmentsMaxEndSec,
  getViewerStoryReaction,
  normalizeAttachedSongPayload,
  resolveDownloadPermissionState,
  sanitizeVideoTrimRange,
  summarizeStoryReactions,
  upsertStoryReaction
} from '../utils/socialLogic.ts';
import { resolveProxiedMusicUrl } from '../utils/musicLibrary.ts';
import { triggerMediaDownload } from '../utils/downloadHelper.ts';
import { useBackInterceptor } from '../utils/backNavigation.ts';
import { CAPTION_EFFECTS, getCaptionEffectClass } from '../utils/mediaEffects.ts';
import { EditedMediaStage } from './EditedMediaStage.tsx';
import { MediaEditorStudio } from './MediaEditorStudio.tsx';
import { SmartVideo } from './SmartVideo.tsx';
import { StoryStickerOverlay } from './StoryStickerOverlay.tsx';
import {
  getStoryStickers,
  HIGHLIGHT_PRESETS,
  saveHighlightForUser
} from '../utils/superAppFeatures.ts';

interface StoryViewerProps {
  stories: Story[];
  currentIndex: number;
  currentUser: User;
  downloadRequests?: DownloadRequestItem[];
  onDownloadRequestCreated?: (req: DownloadRequestItem) => void;
  onDownloadCompleted?: (requestId: string) => void;
  onClose: () => void;
  onStoryUpdated?: (story: Story) => void;
  onStoryDeleted: (storyId: string) => void;
  onSendMessage: (receiverId: string, text: string) => void;
  onShowToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const StoryViewer: React.FC<StoryViewerProps> = ({
  stories,
  currentIndex: initialIndex,
  currentUser,
  downloadRequests = [],
  onDownloadRequestCreated,
  onDownloadCompleted,
  onClose,
  onStoryUpdated,
  onStoryDeleted,
  onSendMessage,
  onShowToast
}) => {
  const [index, setIndex] = useState(initialIndex);
  const progressBarRef = useRef<HTMLDivElement | null>(null);
  const [replyText, setReplyText] = useState('');
  const [showViewersModal, setShowViewersModal] = useState(false);
  const [activeSheetTab, setActiveSheetTab] = useState<'viewers' | 'reactions' | 'downloads'>('viewers');
  const [showMoreReactions, setShowMoreReactions] = useState(false);
  const [reactionBurst, setReactionBurst] = useState<string | null>(null);

  // In-app story deletion confirmation (no window.confirm)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [isDeletingStory, setIsDeletingStory] = useState(false);

  // Edit Story state
  const [showEditStory, setShowEditStory] = useState(false);
  const [editCaption, setEditCaption] = useState('');
  const [editAudience, setEditAudience] = useState<'followers' | 'public'>('followers');
  const [editFilter, setEditFilter] = useState<string>('none');
  const [editCaptionEffect, setEditCaptionEffect] = useState<string>('classic');
  const [editMediaEdit, setEditMediaEdit] = useState<MediaEditConfig | null>(null);
  const [showEditStoryMediaStudio, setShowEditStoryMediaStudio] = useState(false);
  const [isSavingStory, setIsSavingStory] = useState(false);

  const [shareContent, setShareContent] = useState<ShareableContentPayload | null>(null);
  const [requestingDownload, setRequestingDownload] = useState(false);

  const currentStory = stories[index];
  const [viewers, setViewers] = useState<StoryViewerRecord[]>(currentStory?.viewers || []);
  const [downloads, setDownloads] = useState<StoryDownloadRecord[]>(currentStory?.downloads || []);
  const [reactions, setReactions] = useState<StoryReactionRecord[]>(currentStory?.reactions || []);
  const [isAudioMuted, setIsAudioMuted] = useState(false);
  const [isAudioBlocked, setIsAudioBlocked] = useState(false);
  const [isMusicStopped, setIsMusicStopped] = useState(false);
  const [musicReloadSeq, setMusicReloadSeq] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [videoDurationSec, setVideoDurationSec] = useState<number | null>(null);
  const [actualAudioDurationSec, setActualAudioDurationSec] = useState<number | null>(null);
  const [songElapsedSec, setSongElapsedSec] = useState<number>(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const isMusicStoppedRef = useRef(false);
  const effectivelyPausedRef = useRef(false);

  const storySegments = Array.isArray(currentStory?.songSegments) ? currentStory.songSegments : [];
  const hasMultiSegments = storySegments.length > 0;
  const maxSegmentEndSec = getSongSegmentsMaxEndSec(storySegments);

  const normalizedCurrentSong = currentStory?.song
    ? normalizeAttachedSongPayload(currentStory.song, currentStory.durationSec)
    : null;
  const effectiveSongDurationSec =
    normalizedCurrentSong?.isFullSong && actualAudioDurationSec
      ? Math.max(normalizedCurrentSong.duration, actualAudioDurationSec)
      : currentStory?.song?.duration;
  const effectiveSongTotalSec =
    normalizedCurrentSong?.isFullSong && actualAudioDurationSec
      ? Math.max(normalizedCurrentSong.totalDuration, actualAudioDurationSec)
      : currentStory?.song?.totalDuration;

  const songKey = hasMultiSegments
    ? storySegments.map((s) => `${s.id}:${s.videoStartSec}-${s.videoEndSec}:${s.song?.url || ''}`).join('|')
    : normalizedCurrentSong
    ? `${normalizedCurrentSong.url}|${normalizedCurrentSong.startTime}|${normalizedCurrentSong.snippetEnd}|${normalizedCurrentSong.duration}|${normalizedCurrentSong.totalDuration}|${normalizedCurrentSong.isFullSong ? 1 : 0}`
    : '';

  const targetDurationMs = computePlaybackDurationMs({
    songDurationSec: effectiveSongDurationSec,
    selectedDurationSec: currentStory?.durationSec,
    videoDurationSec,
    songSegmentsMaxEndSec: maxSegmentEndSec,
    isFullSong: normalizedCurrentSong?.isFullSong ?? currentStory?.song?.isFullSong,
    songTotalDurationSec: effectiveSongTotalSec,
    isVideo: currentStory?.isVideo,
    defaultImageDurationSec: 5
  });

  // Back button closes nested sheets first, then closes StoryViewer back to Feed (never exits app)
  const hasSubDialogOpen = showViewersModal || showDeleteConfirm || showEditStory || showEditStoryMediaStudio || !!shareContent;
  useBackInterceptor(true, () => {
    if (audioRef.current) {
      audioRef.current.pause();
    }
    onClose();
  });
  useBackInterceptor(hasSubDialogOpen, () => {
    if (showEditStoryMediaStudio) {
      setShowEditStoryMediaStudio(false);
      return;
    }
    setShowViewersModal(false);
    setShowDeleteConfirm(false);
    setShowEditStory(false);
    setShareContent(null);
  });

  const effectivelyPaused =
    isPaused || showViewersModal || showDeleteConfirm || showEditStory || showEditStoryMediaStudio || !!shareContent;
  useEffect(() => {
    effectivelyPausedRef.current = effectivelyPaused;
  }, [effectivelyPaused]);

  useEffect(() => {
    isMusicStoppedRef.current = isMusicStopped;
  }, [isMusicStopped]);

  const activeMultiSegmentKeyRef = useRef<string>('');
  const [activeSegmentTitle, setActiveSegmentTitle] = useState<string>('');

  // Play real story background music automatically (single song OR multi-song timeline)
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    activeMultiSegmentKeyRef.current = '';
    setActiveSegmentTitle('');
    setActualAudioDurationSec(null);
    setSongElapsedSec(0);
    setIsMusicStopped(false);
    setIsAudioBlocked(false);
    isMusicStoppedRef.current = false;

    if (hasMultiSegments) {
      return () => {
        if (audioRef.current) {
          audioRef.current.pause();
          audioRef.current = null;
        }
      };
    }

    let detachUnlock: (() => void) | null = null;
    const normalizedSong = normalizedCurrentSong;

    if (normalizedSong && normalizedSong.url) {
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
      audio.muted = isAudioMuted;
      let pendingResumeTime = startAt;

      const handleLoadedMetadata = () => {
        if (audioRef.current !== audio) return;
        try {
          if (audio.duration && isFinite(audio.duration) && audio.duration > 5) {
            const roundedDur = Math.round(audio.duration);
            if (isFullAudio) {
              setActualAudioDurationSec(roundedDur);
            }
          }
          const fallbackDur = normalizedSong.totalDuration || 240;
          const dur = audio.duration && isFinite(audio.duration) ? audio.duration : fallbackDur;
          const safeTarget = Math.min(pendingResumeTime, Math.max(0, dur - 2));
          if (safeTarget > 0) audio.currentTime = safeTarget;
        } catch {}
      };

      if (audio.readyState >= 1) {
        handleLoadedMetadata();
      } else {
        audio.addEventListener('loadedmetadata', handleLoadedMetadata);
      }

      audio.addEventListener('playing', () => {
        if (audioRef.current === audio) setIsAudioBlocked(false);
      });

      audio.addEventListener('timeupdate', () => {
        if (audioRef.current !== audio) return;
        setSongElapsedSec(Math.max(0, Math.floor(audio.currentTime)));
        if (!isFullAudio && audio.currentTime >= clipEnd) {
          audio.currentTime = startAt;
        }
      });

      audio.addEventListener('ended', () => {
        if (audioRef.current !== audio || isMusicStoppedRef.current) return;
        pendingResumeTime = startAt;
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
          if (audioRef.current === audio && !isMusicStoppedRef.current && !effectivelyPausedRef.current) {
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

      const switchToProxyPreservingPosition = () => {
        if (audioRef.current !== audio || usedProxy || !proxyUrl || proxyUrl === audio.src) return false;
        usedProxy = true;
        if (isFinite(audio.currentTime) && audio.currentTime > 1) {
          pendingResumeTime = audio.currentTime;
        }
        audio.src = proxyUrl;
        audio.load();
        return true;
      };

      const startPlayback = () => {
        if (audioRef.current !== audio) return;
        audio.play().catch((err: any) => {
          if (audioRef.current !== audio) return;
          if (err?.name === 'NotAllowedError') {
            setIsAudioBlocked(true);
            attachGestureUnlock();
            return;
          }
          if (switchToProxyPreservingPosition()) {
            audio.play().catch(() => setIsAudioBlocked(true));
          } else {
            setIsAudioBlocked(true);
            attachGestureUnlock();
          }
        });
      };

      audio.addEventListener('error', () => {
        if (switchToProxyPreservingPosition()) {
          startPlayback();
        }
      });

      audioRef.current = audio;
      startPlayback();
    }

    return () => {
      detachUnlock?.();
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, [currentStory?.id, songKey, hasMultiSegments, musicReloadSeq]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.muted = isAudioMuted;
    }
  }, [isAudioMuted]);

  const handleStopMusic = () => {
    setIsMusicStopped(true);
    isMusicStoppedRef.current = true;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current = null;
    }
    onShowToast('Story song stopped', 'info');
  };

  const handleResumeMusic = () => {
    setIsMusicStopped(false);
    isMusicStoppedRef.current = false;
    setIsAudioBlocked(false);
    setMusicReloadSeq((n) => n + 1);
  };

  // Pause/resume audio & video cleanly when sheets open or user toggles pause
  useEffect(() => {
    if (audioRef.current) {
      if (effectivelyPaused || isMusicStopped) {
        audioRef.current.pause();
      } else {
        audioRef.current.play().catch(() => {});
      }
    }
    if (videoRef.current) {
      if (effectivelyPaused) {
        videoRef.current.pause();
      } else {
        videoRef.current.play().catch(() => {});
      }
    }
  }, [effectivelyPaused, isMusicStopped]);

  // Update viewers/downloads state and record view when story changes
  useEffect(() => {
    if (!currentStory) return;
    setVideoDurationSec(null);
    setIsPaused(false);
    setViewers(currentStory.viewers || []);
    setDownloads(currentStory.downloads || []);
    setReactions(currentStory.reactions || []);
    setShowViewersModal(false);
    setShowMoreReactions(false);
    setReactionBurst(null);
    setShowDeleteConfirm(false);
    setShowEditStory(false);
    setShowEditStoryMediaStudio(false);
    setEditCaption(currentStory.caption || '');
    setEditAudience(currentStory.audience || 'followers');
    setEditFilter(currentStory.filter || 'none');
    setEditCaptionEffect(currentStory.captionEffect || 'classic');
    setEditMediaEdit(currentStory.mediaEdit || null);

    if (currentUser) {
      const durSec = Math.round(
        computePlaybackDurationMs({
          songDurationSec: currentStory.song?.duration,
          selectedDurationSec: currentStory.durationSec,
          isVideo: currentStory.isVideo,
          defaultImageDurationSec: 5
        }) / 1000
      );
      api.recordStoryView(currentStory.id, currentUser, durSec).then(res => {
        if (res && res.viewers) {
          setViewers(res.viewers);
        }
      });
    }
  }, [currentStory?.id, currentUser]);

  const elapsedMsRef = React.useRef(0);
  const [elapsedSec, setElapsedSec] = useState(0);

  // Reset elapsed progress when switching stories
  useEffect(() => {
    elapsedMsRef.current = 0;
    setElapsedSec(0);
    if (progressBarRef.current) {
      progressBarRef.current.style.transform = 'scaleX(0)';
    }
  }, [index, currentStory?.id]);

  // Synchronize multi-song timeline segments cleanly once per second (never 20Hz!)
  useEffect(() => {
    if (!hasMultiSegments || effectivelyPaused || isMusicStopped) return;
    const active = getActiveSongSegmentAtTime(storySegments, currentStory?.song, elapsedSec);
    if (!active || !active.song?.url) {
      if (activeMultiSegmentKeyRef.current !== '') {
        activeMultiSegmentKeyRef.current = '';
        setActiveSegmentTitle('');
        if (audioRef.current) {
          audioRef.current.pause();
        }
      }
      return;
    }

    const nextKey = `${active.segmentId}__${active.song.url}`;
    setSongElapsedSec(elapsedSec);
    if (activeMultiSegmentKeyRef.current !== nextKey) {
      activeMultiSegmentKeyRef.current = nextKey;
      setActiveSegmentTitle(`${active.song.title} (${formatMusicTime(active.videoStartSec)}–${formatMusicTime(active.videoEndSec)})`);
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
      audio.muted = isAudioMuted;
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
  }, [hasMultiSegments, elapsedSec, effectivelyPaused, isMusicStopped, currentStory?.id, songKey, isAudioMuted]);

  // Smooth zero-re-render GPU progress loop via requestAnimationFrame; React state updates ONLY at 1Hz
  useEffect(() => {
    if (effectivelyPaused) return;
    let lastTs = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const delta = Math.max(0, Math.min(250, now - lastTs));
      lastTs = now;

      const nextElapsed = elapsedMsRef.current + delta;
      elapsedMsRef.current = nextElapsed;

      const ratio = Math.min(1, Math.max(0, nextElapsed / targetDurationMs));
      if (progressBarRef.current) {
        progressBarRef.current.style.transform = `scaleX(${ratio})`;
      }

      const nextWholeSec = Math.floor(nextElapsed / 1000);
      setElapsedSec((prev) => (prev === nextWholeSec ? prev : nextWholeSec));

      if (nextElapsed >= targetDurationMs) {
        if (index < stories.length - 1) {
          setIndex((i) => i + 1);
        } else {
          onClose();
        }
        return;
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [index, stories.length, onClose, effectivelyPaused, targetDurationMs]);

  if (!currentStory) return null;

  const isOwnStory = canViewViewerIdentities(currentStory.authorId, currentUser?.uid);
  const canSeeDownloads = canViewDownloadsList(currentStory.authorId, currentUser?.uid);
  const canManage = isOwnStory || (currentUser && currentUser.role === 'admin');
  const storyViewTotal =
    typeof currentStory.totalViewsCount === 'number'
      ? currentStory.totalViewsCount
      : viewers.reduce((sum, v) => sum + (v.viewCount || 1), 0);

  const executeDeleteStory = async () => {
    setIsDeletingStory(true);
    try {
      await api.deleteStory(currentStory.id, currentUser.uid);
      onStoryDeleted(currentStory.id);
      onShowToast('Story deleted permanently', 'success');
      setShowDeleteConfirm(false);
      if (stories.length <= 1) {
        onClose();
      } else if (index >= stories.length - 1) {
        setIndex(stories.length - 2);
      }
    } catch {
      onShowToast('Failed to delete story', 'error');
    } finally {
      setIsDeletingStory(false);
    }
  };

  const handleSaveEditStory = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingStory(true);
    try {
      const updated = await api.editStory(
        currentStory.id,
        currentUser.uid,
        editCaption.trim(),
        editAudience,
        {
          filter: editFilter,
          captionEffect: editCaptionEffect,
          mediaEdit: editMediaEdit
        }
      );
      if (onStoryUpdated) {
        onStoryUpdated(updated);
      }
      setShowEditStory(false);
      onShowToast('Story updated successfully!', 'success');
    } catch {
      onShowToast('Failed to update story', 'error');
    } finally {
      setIsSavingStory(false);
    }
  };

  const handleSendReply = (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyText.trim()) return;
    onSendMessage(currentStory.authorId, `Replied to your story: "${replyText.trim()}"`);
    setReplyText('');
    onShowToast('Reply sent as direct message!', 'success');
  };

  const QUICK_STORY_REACTIONS = ['🔥', '❤️', '😂', '😮', '👏', '🙌'];
  const EXTENDED_STORY_REACTIONS = ['😍', '🥳', '💯', '🙏', '😢', '🤯', '🤩', '🫶'];
  const viewerReaction = getViewerStoryReaction(reactions, currentUser?.uid);
  const reactionSummary = summarizeStoryReactions(reactions);

  const handleQuickReact = (emoji: string) => {
    if (!currentStory || !currentUser || isOwnStory) return;
    const { reactions: optimistic } = upsertStoryReaction(reactions, {
      uid: currentUser.uid,
      fullName: currentUser.fullName,
      username: currentUser.username,
      avatar: currentUser.avatar,
      emoji
    });
    setReactions(optimistic);
    setShowMoreReactions(false);
    setReactionBurst(emoji);
    setTimeout(() => {
      setReactionBurst((curr) => (curr === emoji ? null : curr));
    }, 850);
    onStoryUpdated?.({ ...currentStory, reactions: optimistic });
    onSendMessage(currentStory.authorId, `Reacted ${emoji} to your story`);
    api.reactToStory(currentStory.id, currentUser, emoji).then((res) => {
      if (res?.reactions) {
        setReactions(res.reactions);
        if (res.story) {
          onStoryUpdated?.(res.story);
        }
      }
    });
    onShowToast(`Sent ${emoji} reaction to @${currentStory.authorUsername}`, 'success');
  };

  const downloadState = resolveDownloadPermissionState({
    contentType: 'story',
    contentId: currentStory.id,
    ownerId: currentStory.authorId,
    viewerUid: currentUser.uid,
    requests: downloadRequests
  });
  const approvedStoryDownloadReq = downloadRequests.find(
    (r) =>
      r.contentType === 'story' &&
      r.contentId === currentStory.id &&
      r.requesterId === currentUser.uid &&
      r.status === 'approved'
  );

  const handleOpenShare = () => {
    setShareContent({
      type: 'story',
      id: currentStory.id,
      authorId: currentStory.authorId,
      authorName: currentStory.authorName,
      authorUsername: currentStory.authorUsername,
      authorIsPrivate: currentStory.audience === 'followers',
      caption: currentStory.caption,
      mediaUrl: currentStory.mediaUrl,
      isVideo: currentStory.isVideo
    });
  };

  const handleDownload = async () => {
    if (requestingDownload) return;
    if (downloadState === 'owner' || downloadState === 'approved') {
      if (currentUser) {
        try {
          const res = await api.recordStoryDownload(currentStory.id, currentUser);
          if (res && res.downloads) {
            setDownloads(res.downloads);
          }
        } catch {}
      }
      await triggerMediaDownload(
        currentStory.mediaUrl,
        `nova_story_${currentStory.authorUsername}_${currentStory.id}`,
        currentStory.isVideo
      );
      if (approvedStoryDownloadReq) {
        api.markDownloadCompleted(approvedStoryDownloadReq.id, currentUser.uid).catch(() => {});
        onDownloadCompleted?.(approvedStoryDownloadReq.id);
      }
      onShowToast('Story media saved & download logged!', 'success');
      return;
    }

    if (downloadState === 'pending') {
      onShowToast('Waiting for uploader to approve your download request.', 'info');
      return;
    }

    setRequestingDownload(true);
    try {
      const res = await api.requestDownloadPermission({
        contentType: 'story',
        contentId: currentStory.id,
        requesterId: currentUser.uid
      });
      if (res.alreadyApproved) {
        await triggerMediaDownload(
          currentStory.mediaUrl,
          `nova_story_${currentStory.authorUsername}_${currentStory.id}`,
          currentStory.isVideo
        );
        if (res.request?.id) {
          api.markDownloadCompleted(res.request.id, currentUser.uid).catch(() => {});
          onDownloadCompleted?.(res.request.id);
        }
        onShowToast('Story media downloaded!', 'success');
      } else {
        onDownloadRequestCreated?.(res.request);
        onShowToast(
          res.message || 'Download permission request sent! It will auto-download once approved.',
          'success'
        );
      }
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to request story download', 'error');
    } finally {
      setRequestingDownload(false);
    }
  };

  const formatViewTime = (timestamp: number) => {
    const diff = Math.max(0, Date.now() - timestamp);
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return 'Just now';
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    return `${Math.floor(hours / 24)}d ago`;
  };

  const showMobileTapSoundPrompt = isAudioBlocked && !isMusicStopped && Boolean(currentStory.song || hasMultiSegments);

  return (
    <div className="fixed inset-0 z-50 bg-black/95 backdrop-blur-md flex items-center justify-center p-0 sm:p-4">
      <div className="relative w-full h-full md:max-w-4xl md:h-[90vh] md:max-h-[820px] sm:rounded-3xl overflow-hidden shadow-2xl border border-white/10 flex flex-col md:flex-row bg-[#080b12]">

        {/* LEFT / TOP STAGE: Dedicated Header + 100% Unobstructed Photo/Video + Caption */}
        <div className="flex-1 min-h-0 flex flex-col bg-black relative">

          {/* CLEAN TOP BAR (Never overlaps subject face/video) */}
          <div className="flex-shrink-0 z-30 px-3.5 pt-3 pb-2.5 bg-[#0b0f19] border-b border-white/[0.08]">
            <div className="w-full h-1 bg-white/20 rounded-full overflow-hidden mb-2.5">
              <div
                ref={progressBarRef}
                className="h-full w-full bg-white origin-left will-change-transform"
                style={{ transform: 'scaleX(0)' }}
              ></div>
            </div>

            <div className="flex items-center justify-between gap-2.5 text-white">
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <img
                  src={currentStory.authorAvatar}
                  alt={currentStory.authorName}
                  className={`w-9 h-9 rounded-full object-cover ring-2 shadow-md flex-shrink-0 ${
                    currentStory.isCloseFriends ? 'ring-emerald-400' : 'ring-purple-500'
                  }`}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="font-semibold text-sm text-white truncate leading-tight">
                      {currentStory.authorName}
                    </span>
                    {currentStory.isCloseFriends && (
                      <span className="text-[10px] font-semibold text-emerald-400 whitespace-nowrap flex-shrink-0">
                        · Close Friends
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-slate-400 min-w-0 tabular-nums">
                    <span className="truncate">@{currentStory.authorUsername}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-slate-200 whitespace-nowrap flex-shrink-0">
                      {formatMusicTime(Math.min(Math.round(targetDurationMs / 1000), elapsedSec))} / {formatMusicTime(Math.round(targetDurationMs / 1000))}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="whitespace-nowrap flex-shrink-0">{Math.round(targetDurationMs / 1000)}s Story</span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5 flex-shrink-0">
                <button
                  type="button"
                  onClick={() => setIsPaused(p => !p)}
                  className="w-8 h-8 rounded-full bg-white/[0.08] hover:bg-white/20 text-white flex items-center justify-center text-xs transition-colors cursor-pointer"
                  title={isPaused ? 'Resume Story' : 'Pause Story'}
                  aria-label={isPaused ? 'Resume Story' : 'Pause Story'}
                >
                  <i className={`fa-solid ${isPaused ? 'fa-play' : 'fa-pause'}`}></i>
                </button>
                {(currentStory.song || currentStory.isVideo || hasMultiSegments) && (
                  <button
                    type="button"
                    data-song-control="true"
                    onClick={() => {
                      const nextMuted = isAudioBlocked ? false : !isAudioMuted;
                      setIsAudioMuted(nextMuted);
                      if (!nextMuted && audioRef.current) {
                        audioRef.current.muted = false;
                        audioRef.current.play().then(() => setIsAudioBlocked(false)).catch(() => {});
                      }
                    }}
                    className="w-8 h-8 rounded-full bg-white/[0.08] hover:bg-white/20 text-white flex items-center justify-center text-xs transition-colors cursor-pointer"
                    title={isAudioBlocked ? 'Play Audio' : isAudioMuted ? 'Unmute Audio' : 'Mute Audio'}
                    aria-label={isAudioBlocked ? 'Play Audio' : isAudioMuted ? 'Unmute Audio' : 'Mute Audio'}
                  >
                    <i className={`fa-solid ${isAudioMuted || isAudioBlocked ? 'fa-volume-xmark text-red-400' : 'fa-volume-high text-purple-400'}`}></i>
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Back to Feed"
                  onClick={() => {
                    if (audioRef.current) audioRef.current.pause();
                    onClose();
                  }}
                  className="w-8 h-8 rounded-full bg-white/[0.08] hover:bg-white/20 text-white flex items-center justify-center text-sm transition-colors cursor-pointer"
                  title="Back to Feed"
                >
                  <i className="fa-solid fa-xmark"></i>
                </button>
              </div>
            </div>
          </div>

          {/* CENTER MEDIA STAGE: Zero overlay buttons blocking the photo or video */}
          <div className="flex-1 min-h-0 w-full flex items-center justify-center bg-black relative z-10 overflow-hidden">
            <EditedMediaStage
              mediaEdit={currentStory.mediaEdit}
              filter={currentStory.filter}
              className="w-full h-full"
              stageClassName="w-full h-full"
            >
              {currentStory.isVideo || /\.(mp4|webm|mov|m4v|mkv|avi|3gp)(\?|$)/i.test(currentStory.mediaUrl || '') ? (
                <SmartVideo
                  videoRefExternal={videoRef}
                  priorityPlayer
                  src={currentStory.mediaUrl}
                  videoTrim={currentStory.mediaEdit?.videoTrim}
                  autoPlay
                  playsInline
                  loop
                  preload="auto"
                  muted={isAudioMuted || !!currentStory.song?.url || hasMultiSegments}
                  onLoadedMetadata={(e) => {
                    const dur = e.currentTarget.duration;
                    const finiteDur = dur && isFinite(dur) && dur > 0 ? dur : undefined;
                    const safeTrim = sanitizeVideoTrimRange(currentStory.mediaEdit?.videoTrim, finiteDur);
                    if (safeTrim && safeTrim.endSec > safeTrim.startSec) {
                      setVideoDurationSec(Math.min(60, Math.max(1, safeTrim.endSec - safeTrim.startSec)));
                    } else if (finiteDur) {
                      setVideoDurationSec(finiteDur);
                    }
                  }}
                  onDurationChange={(e) => {
                    const dur = e.currentTarget.duration;
                    if (dur && isFinite(dur) && dur > 0) {
                      const safeTrim = sanitizeVideoTrimRange(currentStory.mediaEdit?.videoTrim, dur);
                      if (safeTrim && safeTrim.endSec > safeTrim.startSec) {
                        setVideoDurationSec(Math.min(60, Math.max(1, safeTrim.endSec - safeTrim.startSec)));
                      } else {
                        setVideoDurationSec(dur);
                      }
                    }
                  }}
                  className={`max-w-full max-h-full select-none ${
                    currentStory.mediaEdit?.transform?.cropAspect &&
                    currentStory.mediaEdit.transform.cropAspect !== 'original'
                      ? 'w-full h-full object-cover'
                      : 'w-auto h-auto object-contain'
                  }`}
                  filter={currentStory.filter || 'none'}
                />
              ) : (
                <img
                  src={currentStory.mediaUrl}
                  alt="Story"
                  style={{ filter: currentStory.filter || 'none' }}
                  onError={(e) => {
                    const target = e.currentTarget;
                    if (!target.dataset.fallbackApplied) {
                      target.dataset.fallbackApplied = '1';
                      target.style.opacity = '0.2';
                    }
                  }}
                  className={`max-w-full max-h-full select-none ${
                    currentStory.mediaEdit?.transform?.cropAspect &&
                    currentStory.mediaEdit.transform.cropAspect !== 'original'
                      ? 'w-full h-full object-cover'
                      : 'w-auto h-auto object-contain'
                  }`}
                />
              )}
            </EditedMediaStage>

            {/* Interactive Story Stickers Overlay (Poll, Q&A, Quiz, Slider, Countdown, Tags, Link) */}
            <StoryStickerOverlay
              stickers={getStoryStickers(currentStory)}
              currentUser={currentUser}
              isOwner={isOwnStory}
              interactive
              onPauseToggle={(paused) => setIsPaused(paused)}
              onShowToast={onShowToast}
              onOpenLink={(url) => {
                if (/^https?:\/\//i.test(url)) {
                  onShowToast(`Link: ${url}`, 'info');
                }
              }}
            />

            {showMobileTapSoundPrompt && (
              <button
                type="button"
                onClick={() => {
                  setIsAudioMuted(false);
                  if (audioRef.current) {
                    audioRef.current.muted = false;
                    audioRef.current.play().then(() => setIsAudioBlocked(false)).catch(() => {});
                  }
                }}
                className="absolute bottom-3 right-3 z-30 text-[11px] font-semibold px-3 py-1.5 rounded-xl bg-amber-500 text-white shadow-lg cursor-pointer"
              >
                <i className="fa-solid fa-volume-high mr-1.5"></i>
                Tap for Sound
              </button>
            )}

            {/* Floating Emoji Burst on Reaction */}
            {reactionBurst && (
              <div
                data-testid="story-reaction-burst"
                className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center"
              >
                <span className="text-7xl drop-shadow-2xl nova-heart-burst select-none">
                  {reactionBurst}
                </span>
              </div>
            )}

            {/* Left / Right touch navigation overlays */}
            <div
              className="absolute left-0 top-4 bottom-4 w-1/4 z-15 cursor-pointer"
              onClick={() => {
                if (index > 0) setIndex((i) => i - 1);
              }}
            ></div>
            <div
              className="absolute right-0 top-4 bottom-4 w-1/4 z-15 cursor-pointer"
              onClick={() => {
                if (index < stories.length - 1) setIndex((i) => i + 1);
                else onClose();
              }}
            ></div>
          </div>

          {/* STORY CAPTION BAR (Cleanly below the photo/video, never overlapping media) */}
          {currentStory.caption && (
            <div className="flex-shrink-0 z-20 px-4 py-2 bg-[#0b0f19] border-t border-white/[0.07]">
              <p className={`text-sm font-medium text-white text-center md:text-left ${getCaptionEffectClass(currentStory.captionEffect)}`}>
                {currentStory.caption}
              </p>
            </div>
          )}
        </div>

        {/* SEPARATE STORY CONTROLS & INSIGHTS DASHBOARD (Right sidebar on desktop, bottom dock on mobile) */}
        <aside
          data-testid="story-controls-dashboard"
          aria-label="Story controls dashboard"
          className="flex-shrink-0 w-full md:w-[320px] bg-[#0d111d] border-t md:border-t-0 md:border-l border-white/10 px-3 py-2.5 md:p-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:pb-4 flex flex-col md:justify-between gap-2.5 md:gap-4 z-30"
        >
          <div className="space-y-2.5 md:space-y-3.5">
            {/* Desktop Dashboard Header */}
            <div className="hidden md:flex items-center justify-between pb-2.5 border-b border-white/[0.08]">
              <div>
                <h3 className="text-sm font-semibold text-white">Story Dashboard</h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  {currentStory.audience === 'public' ? 'Public story' : 'Followers only'} · {stories.length > 1 ? `${index + 1} of ${stories.length}` : 'Active story'}
                </p>
              </div>
              <span className="text-[11px] font-mono text-slate-300 tabular-nums">
                {formatMusicTime(elapsedSec)} / {formatMusicTime(Math.round(targetDurationMs / 1000))}
              </span>
            </div>

            {/* Dedicated Music Player Strip */}
            {(currentStory.song || hasMultiSegments) && (
              <div
                data-testid="story-song-badge"
                className="rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 flex items-center justify-between gap-2.5"
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <div className="w-8 h-8 rounded-lg bg-purple-600/25 border border-purple-400/30 flex items-center justify-center flex-shrink-0 text-pink-400">
                    <i className={`fa-solid fa-compact-disc ${isMusicStopped || isAudioBlocked ? '' : 'animate-spin'} text-sm`}></i>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-white truncate">
                      {isMusicStopped
                        ? 'Music Stopped'
                        : hasMultiSegments
                        ? (activeSegmentTitle || formatMultiSongSummary(storySegments, currentStory.song))
                        : `${currentStory.song!.title}${currentStory.song!.artist ? ` — ${currentStory.song!.artist}` : ''}`}
                    </p>
                    <p className="text-[11px] text-slate-400 truncate tabular-nums">
                      {isMusicStopped
                        ? (currentStory.song?.title || 'Tap Play to resume audio')
                        : hasMultiSegments
                        ? `${storySegments.length} tracks · ${formatMusicTime(songElapsedSec)}`
                        : `${formatAttachedSongLabel({
                            ...normalizedCurrentSong,
                            duration: effectiveSongDurationSec,
                            totalDuration: effectiveSongTotalSec
                          })}${songElapsedSec > 0 ? ` · ${formatMusicTime(songElapsedSec)}` : ''}`}
                    </p>
                  </div>
                </div>

                {!isMusicStopped ? (
                  <button
                    type="button"
                    data-song-control="true"
                    onClick={handleStopMusic}
                    className="h-7 px-2.5 rounded-lg bg-rose-600/90 hover:bg-rose-600 text-white flex items-center gap-1 text-[11px] font-semibold transition-colors flex-shrink-0 cursor-pointer"
                    title="Stop Music"
                    aria-label="Stop Music"
                  >
                    <i className="fa-solid fa-stop text-[9px]"></i>
                    <span>Stop</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    data-song-control="true"
                    onClick={handleResumeMusic}
                    className="h-7 px-2.5 rounded-lg bg-emerald-600/90 hover:bg-emerald-600 text-white flex items-center gap-1 text-[11px] font-semibold transition-colors flex-shrink-0 cursor-pointer"
                    title="Resume Music"
                    aria-label="Resume Music"
                  >
                    <i className="fa-solid fa-play text-[9px]"></i>
                    <span>Play</span>
                  </button>
                )}
              </div>
            )}

            {/* Unified Story Actions Grid (Edit, Share, Download, Highlight, Delete) */}
            <div
              className={`grid gap-1.5 ${
                canManage && isOwnStory
                  ? 'grid-cols-5 md:grid-cols-3'
                  : canManage
                  ? 'grid-cols-4 md:grid-cols-2'
                  : 'grid-cols-2'
              }`}
            >
              {canManage && (
                <button
                  type="button"
                  onClick={() => setShowEditStory(true)}
                  className="py-2 px-2 rounded-xl bg-white/[0.05] hover:bg-purple-600/30 border border-white/10 text-slate-100 flex flex-col md:flex-row items-center justify-center gap-1 md:gap-2 text-[10px] md:text-xs font-medium transition-colors cursor-pointer"
                  title="Edit Story"
                  aria-label="Edit Story"
                >
                  <i className="fa-solid fa-pen text-xs text-purple-300"></i>
                  <span>Edit</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleOpenShare}
                className="py-2 px-2 rounded-xl bg-white/[0.05] hover:bg-white/15 border border-white/10 text-slate-100 flex flex-col md:flex-row items-center justify-center gap-1 md:gap-2 text-[10px] md:text-xs font-medium transition-colors cursor-pointer"
                title="Share Story"
                aria-label="Share Story"
              >
                <i className="fa-solid fa-share-nodes text-xs text-sky-300"></i>
                <span>Share</span>
              </button>

              <button
                type="button"
                disabled={requestingDownload}
                onClick={handleDownload}
                className={`py-2 px-2 rounded-xl bg-white/[0.05] hover:bg-white/15 border border-white/10 flex flex-col md:flex-row items-center justify-center gap-1 md:gap-2 text-[10px] md:text-xs font-medium transition-colors cursor-pointer disabled:opacity-60 ${
                  downloadState === 'approved'
                    ? 'text-emerald-300'
                    : downloadState === 'pending'
                    ? 'text-amber-300'
                    : 'text-slate-100'
                }`}
                title={
                  downloadState === 'owner' || downloadState === 'approved'
                    ? 'Save media'
                    : downloadState === 'pending'
                    ? 'Pending uploader approval'
                    : 'Request permission to download'
                }
                aria-label="Download Story"
              >
                <i
                  className={`fa-solid text-xs ${
                    requestingDownload
                      ? 'fa-spinner fa-spin'
                      : downloadState === 'pending'
                      ? 'fa-clock text-amber-300'
                      : 'fa-download text-emerald-300'
                  }`}
                ></i>
                <span>
                  {downloadState === 'pending'
                    ? 'Pending'
                    : downloadState === 'approved'
                    ? 'Saved'
                    : 'Save'}
                </span>
              </button>

              {isOwnStory && (
                <button
                  type="button"
                  data-testid="story-add-highlight-btn"
                  onClick={() => {
                    const title = (currentStory.caption || '').trim().slice(0, 14) || 'Highlight';
                    saveHighlightForUser(currentUser.uid, {
                      title,
                      coverUrl: !currentStory.isVideo ? currentStory.mediaUrl : undefined,
                      coverEmoji: HIGHLIGHT_PRESETS[0].emoji,
                      coverGradient: HIGHLIGHT_PRESETS[0].gradient,
                      storyIds: [currentStory.id]
                    });
                    onShowToast(`Saved "${title}" to Profile Highlights!`, 'success');
                  }}
                  className="py-2 px-2 rounded-xl bg-white/[0.05] hover:bg-emerald-600/25 border border-white/10 text-slate-100 flex flex-col md:flex-row items-center justify-center gap-1 md:gap-2 text-[10px] md:text-xs font-medium transition-colors cursor-pointer"
                  title="Save to Profile Highlights"
                >
                  <i className="fa-solid fa-circle-plus text-xs text-emerald-300"></i>
                  <span>Highlight</span>
                </button>
              )}

              {canManage && (
                <button
                  type="button"
                  onClick={() => setShowDeleteConfirm(true)}
                  className="py-2 px-2 rounded-xl bg-red-500/10 hover:bg-red-600/35 border border-red-500/25 text-red-300 hover:text-white flex flex-col md:flex-row items-center justify-center gap-1 md:gap-2 text-[10px] md:text-xs font-medium transition-colors cursor-pointer"
                  title="Delete Story"
                  aria-label="Delete Story"
                >
                  <i className="fa-solid fa-trash text-xs"></i>
                  <span>Delete</span>
                </button>
              )}
            </div>
          </div>

          {/* Insights Summary (Owner) OR Reactions + Direct Reply (Viewer) */}
          <div className="pt-2 md:pt-3 border-t border-white/[0.08]">
            {isOwnStory ? (
              <button
                type="button"
                data-testid="story-viewers-btn"
                onClick={() => setShowViewersModal(true)}
                className="w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2 min-w-0 tabular-nums">
                  <i className="fa-solid fa-chart-line text-purple-300"></i>
                  <span className="truncate">
                    {storyViewTotal} views
                    {reactions.length > 0 ? ` · ${reactions.length} reactions` : ''}
                    {canSeeDownloads ? ` · ${downloads.length} downloads` : ''}
                  </span>
                </div>
                <span className="text-[11px] text-purple-300 flex items-center gap-1 flex-shrink-0">
                  <span>Insights</span>
                  <i className="fa-solid fa-chevron-up text-[10px]"></i>
                </span>
              </button>
            ) : (
              <div className="space-y-2">
                {viewerReaction && (
                  <div
                    data-testid="story-reacted-indicator"
                    className="inline-flex items-center gap-1.5 text-xs text-purple-300 font-medium"
                  >
                    <span className="text-sm leading-none">{viewerReaction.emoji}</span>
                    <span>You reacted</span>
                  </div>
                )}

                <div className="relative flex flex-col gap-1.5">
                  {showMoreReactions && (
                    <div
                      data-testid="story-extended-reactions-tray"
                      className="flex items-center justify-between gap-1 bg-[#14192a] border border-white/15 rounded-xl px-2 py-1.5 shadow-xl"
                    >
                      {EXTENDED_STORY_REACTIONS.map((emoji) => {
                        const isSelected = viewerReaction?.emoji === emoji;
                        return (
                          <button
                            key={emoji}
                            type="button"
                            data-testid={`story-quick-react-${emoji}`}
                            onClick={() => handleQuickReact(emoji)}
                            aria-label={`React with ${emoji}`}
                            title={`Send ${emoji} reaction`}
                            className={`w-7 h-7 rounded-lg flex items-center justify-center text-sm transition-transform hover:scale-125 active:scale-95 cursor-pointer ${
                              isSelected
                                ? 'bg-purple-600/80 ring-2 ring-purple-300 scale-110'
                                : 'hover:bg-white/15'
                            }`}
                          >
                            {emoji}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <div
                    data-testid="story-quick-reactions-bar"
                    className="flex items-center justify-between gap-1 bg-white/[0.04] border border-white/10 rounded-xl px-2 py-1"
                  >
                    {QUICK_STORY_REACTIONS.map((emoji) => {
                      const isSelected = viewerReaction?.emoji === emoji;
                      return (
                        <button
                          key={emoji}
                          type="button"
                          data-testid={`story-quick-react-${emoji}`}
                          onClick={() => handleQuickReact(emoji)}
                          aria-label={`React with ${emoji}`}
                          title={`Send ${emoji} reaction`}
                          className={`w-7 h-7 rounded-lg flex items-center justify-center text-sm transition-transform hover:scale-125 active:scale-95 cursor-pointer ${
                            isSelected
                              ? 'bg-purple-600/80 ring-2 ring-purple-300 scale-110'
                              : 'hover:bg-white/15'
                          }`}
                        >
                          {emoji}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      data-testid="story-more-reactions-btn"
                      onClick={() => setShowMoreReactions((prev) => !prev)}
                      aria-label={showMoreReactions ? 'Hide more emoji reactions' : 'More emoji reactions'}
                      title="More emoji reactions"
                      className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-bold transition-colors cursor-pointer ${
                        showMoreReactions
                          ? 'bg-purple-600 text-white'
                          : 'text-white/80 hover:bg-white/15 hover:text-white'
                      }`}
                    >
                      <i className={`fa-solid ${showMoreReactions ? 'fa-chevron-down' : 'fa-plus'}`}></i>
                    </button>
                  </div>
                </div>

                <form onSubmit={handleSendReply} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder="Send reply..."
                    className="flex-1 px-3.5 py-2 text-xs rounded-xl bg-white/[0.08] text-white placeholder-slate-400 border border-white/15 focus:outline-none focus:ring-1 focus:ring-purple-400"
                  />
                  <button
                    type="submit"
                    aria-label="Send reply"
                    className="w-9 h-9 rounded-xl bg-purple-600 hover:bg-purple-700 text-white flex items-center justify-center text-xs shadow-lg transition-transform active:scale-95 cursor-pointer"
                  >
                    <i className="fa-solid fa-paper-plane"></i>
                  </button>
                </form>
              </div>
            )}
          </div>
        </aside>

        {/* IN-APP STORY DELETION MODAL */}
        {showDeleteConfirm && (
          <div className="absolute inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="w-full max-w-xs bg-[#111827] border border-red-500/30 rounded-3xl p-5 text-center shadow-2xl animate-in zoom-in-95">
              <div className="w-12 h-12 rounded-2xl bg-red-500/10 text-red-500 flex items-center justify-center mx-auto mb-3 text-xl">
                <i className="fa-solid fa-trash-can"></i>
              </div>
              <h4 className="text-sm font-bold text-white mb-1.5">Delete Story Permanently?</h4>
              <p className="text-xs text-gray-400 mb-5">
                This story, its views, and downloads will be deleted immediately.
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowDeleteConfirm(false)}
                  disabled={isDeletingStory}
                  className="flex-1 py-2 rounded-xl border border-gray-700 text-xs font-semibold text-gray-300 hover:bg-gray-800 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={executeDeleteStory}
                  disabled={isDeletingStory}
                  className="flex-1 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-xs font-semibold text-white shadow-lg transition-all"
                >
                  {isDeletingStory ? 'Deleting...' : 'Delete'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* IN-APP EDIT STORY MODAL */}
        {showEditStory && (
          <div className="absolute inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="w-full max-w-xs bg-[#111827] border border-purple-500/30 rounded-3xl p-5 shadow-2xl animate-in zoom-in-95 max-h-[90vh] overflow-y-auto">
              <div className="flex items-center justify-between pb-3 border-b border-gray-800 mb-3">
                <h4 className="text-sm font-bold text-white flex items-center gap-2">
                  <i className="fa-solid fa-pen text-purple-400 text-xs"></i>
                  <span>Edit Story</span>
                </h4>
                <button
                  type="button"
                  onClick={() => setShowEditStory(false)}
                  className="text-gray-400 hover:text-white"
                >
                  <i className="fa-solid fa-xmark text-sm"></i>
                </button>
              </div>
              <form onSubmit={handleSaveEditStory} className="space-y-3">
                {currentStory.mediaUrl && (
                  <div className="space-y-2">
                    <div className="rounded-2xl overflow-hidden bg-black h-36 flex items-center justify-center border border-gray-800">
                      <EditedMediaStage
                        compact
                        mediaEdit={editMediaEdit}
                        filter={editFilter}
                        src={currentStory.mediaUrl}
                        isVideo={currentStory.isVideo}
                        controls={false}
                        muted
                        className="w-full h-36"
                        stageClassName="max-h-36"
                      />
                    </div>
                    <button
                      type="button"
                      data-testid="edit-story-open-media-editor-btn"
                      onClick={() => setShowEditStoryMediaStudio(true)}
                      className="w-full py-2 px-3 rounded-xl bg-gradient-to-r from-pink-600 to-purple-600 hover:opacity-95 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <i className="fa-solid fa-sliders"></i>
                      <span>Edit · Effects · Crop · Tilt · Hide Portion</span>
                    </button>
                  </div>
                )}
                <div>
                  <label className="block text-[11px] font-semibold text-gray-400 mb-1">
                    Caption &amp; Effect
                  </label>
                  <input
                    type="text"
                    value={editCaption}
                    onChange={(e) => setEditCaption(e.target.value)}
                    placeholder="Story caption..."
                    className="w-full px-3 py-2 text-xs rounded-xl bg-gray-900 border border-gray-800 text-white focus:outline-none focus:border-purple-500"
                  />
                  <div className="flex gap-1 overflow-x-auto pt-1.5 no-scrollbar">
                    {CAPTION_EFFECTS.map((ce) => (
                      <button
                        key={ce.id}
                        type="button"
                        onClick={() => setEditCaptionEffect(ce.id)}
                        className={`px-2 py-0.5 rounded-lg text-[10px] font-semibold flex-shrink-0 cursor-pointer border ${
                          editCaptionEffect === ce.id
                            ? 'bg-purple-600 text-white border-purple-500'
                            : 'bg-gray-900 text-gray-400 border-gray-800'
                        }`}
                      >
                        {ce.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-gray-400 mb-1">
                    Audience
                  </label>
                  <select
                    value={editAudience}
                    onChange={(e) => setEditAudience(e.target.value as 'followers' | 'public')}
                    className="w-full px-3 py-2 text-xs rounded-xl bg-gray-900 border border-gray-800 text-white focus:outline-none focus:border-purple-500"
                  >
                    <option value="followers">Followers Only</option>
                    <option value="public">Public</option>
                  </select>
                </div>
                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowEditStory(false)}
                    className="flex-1 py-2 rounded-xl border border-gray-700 text-xs font-semibold text-gray-300 hover:bg-gray-800"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingStory}
                    className="flex-1 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-xs font-semibold text-white shadow-lg"
                  >
                    {isSavingStory ? 'Saving...' : 'Save'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {showEditStoryMediaStudio && currentStory.mediaUrl && (
          <MediaEditorStudio
            isOpen={showEditStoryMediaStudio}
            mediaUrl={currentStory.mediaUrl}
            isVideo={currentStory.isVideo}
            initialEdit={editMediaEdit}
            initialFilter={editFilter}
            title="Edit Story Media"
            onClose={() => setShowEditStoryMediaStudio(false)}
            onSave={({ mediaEdit, filter }) => {
              setEditMediaEdit(mediaEdit);
              setEditFilter(filter);
              setShowEditStoryMediaStudio(false);
            }}
          />
        )}

        {/* STORY VIEWERS & DOWNLOADS BOTTOM SHEET (Strictly Uploader-Only) */}
        {showViewersModal && isOwnStory && (
          <div className="absolute inset-0 z-40 bg-black/75 backdrop-blur-sm flex flex-col justify-end">
            <div className="bg-[#111827] border-t border-purple-500/30 rounded-t-3xl max-h-[75%] p-4 pb-6 flex flex-col shadow-2xl animate-in slide-in-from-bottom">
              {/* Drawer Handle */}
              <div className="w-12 h-1 bg-gray-600 rounded-full mx-auto mb-3"></div>

              {/* Drawer Header with Tabs */}
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-gray-800">
                <div className="flex items-center gap-1 p-1 bg-gray-900 rounded-xl overflow-x-auto no-scrollbar">
                  <button
                    type="button"
                    onClick={() => setActiveSheetTab('viewers')}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                      activeSheetTab === 'viewers'
                        ? 'bg-purple-600 text-white shadow-sm'
                        : 'text-gray-400 hover:text-white'
                    }`}
                  >
                    <i className="fa-solid fa-eye text-xs"></i>
                    <span>Views ({viewers.length})</span>
                  </button>
                  <button
                    type="button"
                    data-testid="story-insights-reactions-tab"
                    onClick={() => setActiveSheetTab('reactions')}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                      activeSheetTab === 'reactions'
                        ? 'bg-purple-600 text-white shadow-sm'
                        : 'text-gray-400 hover:text-white'
                    }`}
                  >
                    <i className="fa-solid fa-face-smile text-xs"></i>
                    <span>Reactions ({reactions.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveSheetTab('downloads')}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                      activeSheetTab === 'downloads'
                        ? 'bg-purple-600 text-white shadow-sm'
                        : 'text-gray-400 hover:text-white'
                    }`}
                  >
                    <i className="fa-solid fa-download text-xs"></i>
                    <span>Downloads ({downloads.length})</span>
                  </button>
                </div>
                <button
                  type="button"
                  aria-label="Close Insights"
                  onClick={() => setShowViewersModal(false)}
                  className="w-7 h-7 rounded-full bg-gray-800 hover:bg-gray-700 text-gray-300 flex items-center justify-center text-xs shrink-0 cursor-pointer"
                >
                  <i className="fa-solid fa-xmark"></i>
                </button>
              </div>

              {/* Tab Content List */}
              <div className="overflow-y-auto flex-1 mt-3 space-y-2.5 pr-1 max-h-60 no-scrollbar">
                {activeSheetTab === 'viewers' ? (
                  viewers.length === 0 ? (
                    <div className="text-center py-8 px-4 text-gray-400">
                      <i className="fa-regular fa-eye-slash text-2xl text-gray-500 mb-2 block"></i>
                      <p className="text-xs font-semibold text-gray-300">No views yet</p>
                      <p className="text-[11px] text-gray-500 mt-0.5">
                        When people watch your story, their profile and timestamp will appear here.
                      </p>
                    </div>
                  ) : (
                    viewers.map((viewer) => (
                      <div
                        key={viewer.viewerId}
                        className="flex items-center justify-between p-2 rounded-xl bg-gray-900/80 border border-gray-800/80"
                      >
                        <div className="flex items-center gap-2.5">
                          <img
                            src={viewer.viewerAvatar}
                            alt={viewer.viewerName}
                            className="w-9 h-9 rounded-full object-cover ring-1 ring-purple-500/40"
                          />
                          <div>
                            <p className="text-xs font-bold text-white leading-tight">
                              {viewer.viewerName}
                            </p>
                            <p className="text-[10px] text-purple-400 font-medium">
                              @{viewer.viewerUsername}
                            </p>
                            <p className="text-[9px] text-gray-300 mt-0.5 flex items-center gap-1.5 font-medium">
                              <span className="text-pink-400"><i className="fa-solid fa-clock-rotate-left"></i> Watched {viewer.durationSeconds || 5}s</span>
                              <span>•</span>
                              <span className="text-purple-300"><i className="fa-solid fa-repeat"></i> {viewer.viewCount || 1} time{(viewer.viewCount || 1) > 1 ? 's' : ''}</span>
                            </p>
                          </div>
                        </div>
                        <span className="text-[10px] text-gray-400 font-medium">
                          {formatViewTime(viewer.viewedAt)}
                        </span>
                      </div>
                    ))
                  )
                ) : activeSheetTab === 'reactions' ? (
                  reactions.length === 0 ? (
                    <div className="text-center py-8 px-4 text-gray-400">
                      <i className="fa-regular fa-face-smile text-2xl text-gray-500 mb-2 block"></i>
                      <p className="text-xs font-semibold text-gray-300">No reactions yet</p>
                      <p className="text-[11px] text-gray-500 mt-0.5">
                        When viewers tap an emoji reaction on your story, it appears here.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {reactionSummary.groups.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pb-1">
                          {reactionSummary.groups.map((grp) => (
                            <span
                              key={grp.emoji}
                              className="px-2.5 py-1 rounded-full bg-gray-900 border border-gray-800 text-xs font-bold text-white flex items-center gap-1.5"
                            >
                              <span>{grp.emoji}</span>
                              <span className="text-amber-300 tabular-nums">{grp.count}</span>
                            </span>
                          ))}
                        </div>
                      )}
                      {reactions.map((r) => (
                        <div
                          key={`${r.uid}-${r.reactedAt}`}
                          data-testid={`story-reaction-row-${r.uid}`}
                          className="flex items-center justify-between p-2 rounded-xl bg-gray-900/80 border border-gray-800/80"
                        >
                          <div className="flex items-center gap-2.5">
                            <img
                              src={r.avatar}
                              alt={r.fullName}
                              className="w-9 h-9 rounded-full object-cover ring-1 ring-amber-500/40"
                            />
                            <div>
                              <p className="text-xs font-bold text-white leading-tight">
                                {r.fullName}
                              </p>
                              <p className="text-[10px] text-purple-400 font-medium">
                                @{r.username} • {formatViewTime(r.reactedAt)}
                              </p>
                            </div>
                          </div>
                          <span className="text-xl leading-none">{r.emoji}</span>
                        </div>
                      ))}
                    </div>
                  )
                ) : (
                  downloads.length === 0 ? (
                    <div className="text-center py-8 px-4 text-gray-400">
                      <i className="fa-solid fa-arrow-down text-2xl text-gray-500 mb-2 block"></i>
                      <p className="text-xs font-semibold text-gray-300">No downloads recorded</p>
                      <p className="text-[11px] text-gray-500 mt-0.5">
                        When a follower saves or downloads this story media, it is logged here.
                      </p>
                    </div>
                  ) : (
                    downloads.map((d) => (
                      <div
                        key={`${d.uid}-${d.downloadedAt}`}
                        className="flex items-center justify-between p-2 rounded-xl bg-gray-900/80 border border-gray-800/80"
                      >
                        <div className="flex items-center gap-2.5">
                          <img
                            src={d.avatar}
                            alt={d.fullName}
                            className="w-9 h-9 rounded-full object-cover ring-1 ring-emerald-500/40"
                          />
                          <div>
                            <div className="flex items-center gap-1.5">
                              <p className="text-xs font-bold text-white leading-tight">
                                {d.fullName}
                              </p>
                              <span className="text-[9px] px-1.5 py-0.2 rounded-full bg-emerald-500/20 text-emerald-300 font-bold">
                                Saved
                              </span>
                            </div>
                            <p className="text-[10px] text-gray-400 font-medium">
                              @{d.username}
                            </p>
                          </div>
                        </div>
                        <span className="text-[10px] text-gray-400 font-medium">
                          {formatViewTime(d.downloadedAt)}
                        </span>
                      </div>
                    ))
                  )
                )}
              </div>
            </div>
          </div>
        )}

        {/* SHARE STORY MODAL */}
        <ShareContentModal
          isOpen={!!shareContent}
          onClose={() => setShareContent(null)}
          currentUser={currentUser}
          content={shareContent}
          onShowToast={onShowToast}
        />

      </div>
    </div>
  );
};
