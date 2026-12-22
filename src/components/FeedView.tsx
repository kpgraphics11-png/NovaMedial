import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Post, Story, Reel, User, PostLiker, MusicTrack, DownloadRequestItem, MediaEditConfig, SongTimelineSegment } from '../types/index.ts';
import { api } from '../services/api.ts';
import { realtime } from '../services/realtime.ts';
import { MusicSelectorModal } from './MusicSelectorModal.tsx';
import { MultiSongTimelineEditor } from './MultiSongTimelineEditor.tsx';
import { ShareContentModal, ShareableContentPayload } from './ShareContentModal.tsx';
import {
  playSynthesizedMusicSnippet,
  stopSynthesizedMusic,
  setSynthesizedMusicMuted,
  pauseSynthesizedMusic,
  resumeSynthesizedMusic,
  isSynthesizedMusicPlaying
} from '../utils/musicLibrary.ts';
import {
  canModifyComment,
  canViewViewerIdentities,
  clampNativeVideoSpeed,
  extractUrlsFromText,
  filterBlockedItemsForViewer,
  formatAttachedSongLabel,
  formatMultiSongSummary,
  formatMusicTime,
  getActiveSongSegmentAtTime,
  getSongSegmentsMaxEndSec,
  normalizeAttachedSongPayload,
  resolveDownloadPermissionState
} from '../utils/socialLogic.ts';
import { triggerMediaDownload } from '../utils/downloadHelper.ts';
import { useBackInterceptor } from '../utils/backNavigation.ts';
import { DEFAULT_HUMAN_AVATAR } from './AuthModal.tsx';
import { CameraCaptureModal } from './CameraCaptureModal.tsx';
import { CAPTION_EFFECTS, MEDIA_EFFECTS, getCaptionEffectClass } from '../utils/mediaEffects.ts';
import { EditedMediaStage } from './EditedMediaStage.tsx';
import { MediaEditorStudio } from './MediaEditorStudio.tsx';
import { MediaFilterSelector } from './MediaFilterSelector.tsx';
import { SmartVideo } from './SmartVideo.tsx';
import { VideoTrimmerControl } from './VideoTrimmerControl.tsx';
import { DEFAULT_MEDIA_TRANSFORM } from '../utils/mediaEditor.ts';
import { NoteBubbleModal } from './NoteBubbleModal.tsx';
import { StoryStickerOverlay } from './StoryStickerOverlay.tsx';
import {
  attachStickerDraft,
  getAllActiveNotes,
  getRepostedPostIds,
  getSavedPostIds,
  saveStoryStickersLocal,
  setAllActiveNotesCache,
  STICKER_DRAWER_ITEMS,
  toggleRepostPost,
  toggleSavedPost
} from '../utils/superAppFeatures.ts';
import type { ProfileNote, StorySticker, StoryStickerKind } from '../types/index.ts';

interface FeedViewProps {
  currentUser: User;
  posts: Post[];
  stories: Story[];
  reels?: Reel[];
  downloadRequests?: DownloadRequestItem[];
  onDownloadRequestCreated?: (req: DownloadRequestItem) => void;
  onDownloadCompleted?: (requestId: string) => void;
  focusedPostId?: string | null;
  onClearFocusedPost?: () => void;
  onOpenStoryViewer: (index: number) => void;
  onOpenReel?: (reelId: string) => void;
  onViewProfile: (uid: string) => void;
  onOpenCreatePost?: () => void;
  onNavigate?: (tab: string) => void;
  onOpenInAppUrl?: (url: string, title?: string) => void;
  onPostCreated: (post: Post) => void;
  onPostUpdated: (post: Post) => void;
  onPostDeleted: (postId: string) => void;
  onStoryCreated: (story: Story) => void;
  onShowToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const FeedView: React.FC<FeedViewProps> = ({
  currentUser,
  posts,
  stories,
  reels = [],
  downloadRequests = [],
  onDownloadRequestCreated,
  onDownloadCompleted,
  focusedPostId,
  onClearFocusedPost,
  onOpenStoryViewer,
  onOpenReel,
  onViewProfile,
  onOpenCreatePost,
  onNavigate,
  onOpenInAppUrl,
  onPostCreated,
  onPostUpdated,
  onPostDeleted,
  onStoryCreated,
  onShowToast
}) => {
  const [feedFilter, setFeedFilter] = useState<'foryou' | 'following' | 'latest'>('foryou');
  const [commentInputs, setCommentInputs] = useState<Record<string, string>>({});
  const [activeCommentsPostId, setActiveCommentsPostId] = useState<string | null>(null);
  const [activeActivityPost, setActiveActivityPost] = useState<Post | null>(null);
  const [activeViewersPost, setActiveViewersPost] = useState<Post | null>(null);
  const [activityTab, setActivityTab] = useState<'likes' | 'comments' | 'shares'>('likes');
  const [likersList, setLikersList] = useState<PostLiker[]>([]);
  const [loadingLikers, setLoadingLikers] = useState(false);

  // Comment edit & delete state + Post video playback speeds
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editingCommentText, setEditingCommentText] = useState('');
  const [savingCommentId, setSavingCommentId] = useState<string | null>(null);
  const [deletingCommentId, setDeletingCommentId] = useState<string | null>(null);
  const [postVideoSpeeds, setPostVideoSpeeds] = useState<Record<string, number>>({});
  const postVideoRefs = useRef<Record<string, HTMLVideoElement | null>>({});

  // Share Sheet & Download Request State
  const [shareContent, setShareContent] = useState<ShareableContentPayload | null>(null);
  const [requestingDownloadPostId, setRequestingDownloadPostId] = useState<string | null>(null);

  // In-app Delete Post modal (replaces blocked window.confirm)
  const [postToDelete, setPostToDelete] = useState<string | null>(null);
  const [isDeletingPost, setIsDeletingPost] = useState(false);

  // Edit Post modal
  const [editingPost, setEditingPost] = useState<Post | null>(null);
  const [editCaption, setEditCaption] = useState('');
  const [editLocation, setEditLocation] = useState('');
  const [editPostFilter, setEditPostFilter] = useState('none');
  const [editPostCaptionEffect, setEditPostCaptionEffect] = useState('classic');
  const [editPostMediaEdit, setEditPostMediaEdit] = useState<MediaEditConfig | null>(null);
  const [showEditPostMediaStudio, setShowEditPostMediaStudio] = useState(false);

  // Create Story Modal
  const [showCreateStory, setShowCreateStory] = useState(false);
  const [showStoryCamera, setShowStoryCamera] = useState(false);
  const [storyMedia, setStoryMedia] = useState<{ url: string; isVideo: boolean } | null>(null);
  const [storyVideoDurationHint, setStoryVideoDurationHint] = useState<number | undefined>(undefined);
  const [storyMediaEdit, setStoryMediaEdit] = useState<MediaEditConfig | null>(null);
  const [showStoryMediaStudio, setShowStoryMediaStudio] = useState(false);
  const [storyFilter, setStoryFilter] = useState('none');
  const [storyCaptionEffect, setStoryCaptionEffect] = useState('classic');
  const [storyAudience, setStoryAudience] = useState<'followers' | 'public'>('public');
  const [storyCaption, setStoryCaption] = useState('');
  const [storyUploading, setStoryUploading] = useState(false);
  const [selectedStorySong, setSelectedStorySong] = useState<MusicTrack | null>(null);
  const [storySongSegments, setStorySongSegments] = useState<SongTimelineSegment[]>([]);
  const [storyDurationSec, setStoryDurationSec] = useState<number>(15);
  const [storyUseFullLength, setStoryUseFullLength] = useState<boolean>(false);
  const [showStoryMusicModal, setShowStoryMusicModal] = useState(false);

  // Super-app features: 24h Notes, Saved/Bookmarks, Reposts, Story Stickers & Close Friends
  const [activeNotes, setActiveNotes] = useState<Record<string, ProfileNote>>(() => getAllActiveNotes());
  const storyBlobUrlRef = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    api
      .getNotes()
      .then((notesMap) => {
        if (!active || !notesMap) return;
        setActiveNotes(setAllActiveNotesCache(notesMap));
      })
      .catch(() => {});

    const unsub = realtime.subscribe((evt) => {
      if (!active || evt?.type !== 'notes:updated' || !evt.uid) return;
      setActiveNotes((prev) => {
        const next = { ...prev };
        if (evt.note) {
          next[evt.uid] = evt.note as ProfileNote;
        } else {
          delete next[evt.uid];
        }
        return setAllActiveNotesCache(next);
      });
    });

    return () => {
      active = false;
      unsub();
    };
  }, [currentUser.uid]);

  useEffect(() => {
    const nextUrl = storyMedia?.url && storyMedia.url.startsWith('blob:') ? storyMedia.url : null;
    if (storyBlobUrlRef.current && storyBlobUrlRef.current !== nextUrl) {
      URL.revokeObjectURL(storyBlobUrlRef.current);
    }
    storyBlobUrlRef.current = nextUrl;
  }, [storyMedia?.url]);

  useEffect(() => {
    return () => {
      if (storyBlobUrlRef.current) {
        URL.revokeObjectURL(storyBlobUrlRef.current);
        storyBlobUrlRef.current = null;
      }
    };
  }, []);
  const [showNoteModal, setShowNoteModal] = useState(false);
  const [savedPostIds, setSavedPostIds] = useState<string[]>(() => getSavedPostIds(currentUser.uid));
  const [repostedPostIds, setRepostedPostIds] = useState<string[]>(() => getRepostedPostIds(currentUser.uid));
  const [translatedPostIds, setTranslatedPostIds] = useState<Record<string, boolean>>({});
  const [storyStickersDraft, setStoryStickersDraft] = useState<StorySticker[]>([]);
  const [showStickerDrawer, setShowStickerDrawer] = useState(false);
  const [stickerKindDraft, setStickerKindDraft] = useState<StoryStickerKind>('poll');
  const [stickerLabelDraft, setStickerLabelDraft] = useState('');
  const [stickerOptA, setStickerOptA] = useState('YES');
  const [stickerOptB, setStickerOptB] = useState('NO');
  const [stickerOptC, setStickerOptC] = useState('Option C');
  const [stickerCorrectIdx, setStickerCorrectIdx] = useState(0);
  const [stickerHours, setStickerHours] = useState(24);
  const [stickerLinkUrl, setStickerLinkUrl] = useState('');
  const [storyIsCloseFriends, setStoryIsCloseFriends] = useState(false);

  // Auto-playing & interactive Music playback for posts (single or multi-song timeline)
  const [playingSongPostId, setPlayingSongPostId] = useState<string | null>(null);
  const [postAudioState, setPostAudioState] = useState<'idle' | 'playing' | 'paused' | 'blocked' | 'error'>('idle');
  const [postAudioElapsedSec, setPostAudioElapsedSec] = useState<number>(0);
  const [isSongMuted, setIsSongMuted] = useState(false);
  const manuallyStoppedPostIdsRef = useRef<Set<string>>(new Set());
  const playingSongPostIdRef = useRef<string | null>(null);
  const postAudioStateRef = useRef<'idle' | 'playing' | 'paused' | 'blocked' | 'error'>('idle');
  const isSongMutedRef = useRef<boolean>(false);
  const postAudioSegKeyRef = useRef<string>('');
  const postTimelineTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const postTimelineElapsedRef = useRef<number>(0);

  useEffect(() => {
    playingSongPostIdRef.current = playingSongPostId;
  }, [playingSongPostId]);

  useEffect(() => {
    postAudioStateRef.current = postAudioState;
  }, [postAudioState]);

  useEffect(() => {
    isSongMutedRef.current = isSongMuted;
  }, [isSongMuted]);

  useBackInterceptor(showCreateStory, () => setShowCreateStory(false));
  useBackInterceptor(!!editingPost, () => setEditingPost(null));
  useBackInterceptor(!!postToDelete, () => setPostToDelete(null));
  useBackInterceptor(!!activeCommentsPostId, () => setActiveCommentsPostId(null));
  useBackInterceptor(!!activeActivityPost, () => setActiveActivityPost(null));
  useBackInterceptor(!!activeViewersPost, () => setActiveViewersPost(null));
  useBackInterceptor(!!shareContent, () => setShareContent(null));

  const activeCommentsPost = activeCommentsPostId
    ? posts.find((p) => p.id === activeCommentsPostId) || null
    : null;

  // Filter out blocked users' content symmetrically
  const visibleStories = filterBlockedItemsForViewer(stories, currentUser);
  const visibleReels = filterBlockedItemsForViewer(reels, currentUser);
  const unblockedPosts = filterBlockedItemsForViewer(posts, currentUser);

  // Filter posts
  const filteredPosts = unblockedPosts.filter((p) => {
    if (feedFilter === 'following') {
      const followingList = currentUser.following || [];
      return followingList.includes(p.authorId) && p.authorId !== currentUser.uid;
    }
    return true;
  });

  if (feedFilter === 'latest') {
    filteredPosts.sort((a, b) => b.createdAt - a.createdAt);
  }

  const [heartBurstPostId, setHeartBurstPostId] = useState<string | null>(null);
  const heartBurstTimerRef = useRef<number | null>(null);
  const recordedPostIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    return () => {
      if (heartBurstTimerRef.current) window.clearTimeout(heartBurstTimerRef.current);
    };
  }, []);

  const activeCreators = useMemo(() => {
    const map = new Map<string, { uid: string; name: string; username: string; avatar: string; badge: string }>();
    for (const st of visibleStories) {
      if (st.authorId && st.authorId !== currentUser.uid && !map.has(st.authorId)) {
        map.set(st.authorId, {
          uid: st.authorId,
          name: st.authorName || st.authorUsername,
          username: st.authorUsername,
          avatar: st.authorAvatar || DEFAULT_HUMAN_AVATAR,
          badge: 'Active Story'
        });
      }
    }
    for (const rl of visibleReels) {
      if (rl.authorId && rl.authorId !== currentUser.uid && !map.has(rl.authorId)) {
        map.set(rl.authorId, {
          uid: rl.authorId,
          name: rl.authorName || rl.authorUsername,
          username: rl.authorUsername,
          avatar: rl.authorAvatar || DEFAULT_HUMAN_AVATAR,
          badge: 'Reel Creator'
        });
      }
    }
    for (const p of unblockedPosts) {
      if (p.authorId && p.authorId !== currentUser.uid && !map.has(p.authorId)) {
        map.set(p.authorId, {
          uid: p.authorId,
          name: p.authorName || p.authorUsername,
          username: p.authorUsername,
          avatar: p.authorAvatar || DEFAULT_HUMAN_AVATAR,
          badge: 'Creator'
        });
      }
    }
    return Array.from(map.values()).slice(0, 6);
  }, [visibleStories, visibleReels, unblockedPosts, currentUser.uid]);

  // Handle Like (0ms optimistic toggle)
  const handleLike = async (postId: string) => {
    const post = posts.find((p) => p.id === postId);
    if (!post) return;
    const prevLikes = post.likes || [];
    const alreadyLiked = prevLikes.includes(currentUser.uid);
    const optimisticLikes = alreadyLiked
      ? prevLikes.filter((id) => id !== currentUser.uid)
      : [...prevLikes, currentUser.uid];
    onPostUpdated({ ...post, likes: optimisticLikes });

    try {
      const updatedLikes = await api.likePost(postId, currentUser.uid);
      onPostUpdated({ ...post, likes: updatedLikes });
    } catch {
      onPostUpdated({ ...post, likes: prevLikes });
      onShowToast('Failed to like post', 'error');
    }
  };

  const handleDoubleTapLike = (postId: string) => {
    setHeartBurstPostId(postId);
    if (heartBurstTimerRef.current) window.clearTimeout(heartBurstTimerRef.current);
    heartBurstTimerRef.current = window.setTimeout(() => {
      setHeartBurstPostId((curr) => (curr === postId ? null : curr));
    }, 760);

    const post = posts.find((p) => p.id === postId);
    if (post && !(post.likes || []).includes(currentUser.uid)) {
      handleLike(postId);
    }
  };

  // Handle Comment
  const handleComment = async (postId: string, e: React.FormEvent) => {
    e.preventDefault();
    const text = (commentInputs[postId] || '').trim();
    if (!text) return;

    try {
      const res = await api.commentPost(postId, currentUser.uid, text);
      const post = posts.find((p) => p.id === postId);
      if (post) {
        onPostUpdated({ ...post, comments: res.comments });
      }
      setCommentInputs((prev) => ({ ...prev, [postId]: '' }));
      onShowToast('Comment posted!', 'success');
    } catch {
      onShowToast('Failed to post comment', 'error');
    }
  };

  // Handle Edit Comment (Author only)
  const handleSaveCommentEdit = async (postId: string, commentId: string) => {
    const cleanText = editingCommentText.trim();
    if (!cleanText || savingCommentId) return;
    setSavingCommentId(commentId);
    try {
      const res = await api.editPostComment(postId, commentId, currentUser.uid, cleanText);
      const post = posts.find((p) => p.id === postId);
      if (post && Array.isArray(res?.comments)) {
        onPostUpdated({ ...post, comments: res.comments });
      }
      setEditingCommentId(null);
      setEditingCommentText('');
      onShowToast('Comment updated!', 'success');
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to update comment', 'error');
    } finally {
      setSavingCommentId(null);
    }
  };

  // Handle Permanent Delete Comment (Comment Author, Post Owner, or Admin)
  const handleDeleteComment = async (postId: string, commentId: string) => {
    if (deletingCommentId) return;
    setDeletingCommentId(commentId);
    try {
      const res = await api.deletePostComment(postId, commentId, currentUser.uid);
      const post = posts.find((p) => p.id === postId);
      if (post && Array.isArray(res?.comments)) {
        onPostUpdated({ ...post, comments: res.comments });
      }
      if (editingCommentId === commentId) {
        setEditingCommentId(null);
        setEditingCommentText('');
      }
      onShowToast('Comment permanently deleted!', 'success');
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to delete comment', 'error');
    } finally {
      setDeletingCommentId(null);
    }
  };

  const handleSetPostVideoSpeed = (postId: string, rate: number) => {
    const safeSpeed = clampNativeVideoSpeed(rate);
    setPostVideoSpeeds((prev) => ({ ...prev, [postId]: safeSpeed }));
    const el = postVideoRefs.current[postId];
    if (el) {
      try {
        el.playbackRate = safeSpeed;
      } catch {}
    }
  };

  // Handle Share (Open NOVA Friends Share Sheet + Other Mobile Apps)
  const handleShare = (post: Post) => {
    setShareContent({
      type: 'post',
      id: post.id,
      authorId: post.authorId,
      authorName: post.authorName,
      authorUsername: post.authorUsername,
      caption: post.content,
      mediaUrl: post.mediaUrl,
      isVideo: post.isVideo
    });
  };

  // Handle Post Download (Immediate for owner/approved, Permission Request for others)
  const handleDownloadPost = async (post: Post) => {
    if (!post.mediaUrl) return;
    const permState = resolveDownloadPermissionState({
      contentType: 'post',
      contentId: post.id,
      ownerId: post.authorId,
      viewerUid: currentUser.uid,
      requests: downloadRequests
    });

    if (permState === 'owner' || permState === 'approved') {
      const ok = await triggerMediaDownload(
        post.mediaUrl,
        `nova_post_${post.authorUsername}_${post.id}`,
        post.isVideo
      );
      if (permState === 'approved') {
        const approvedReq = downloadRequests.find(
          (r) =>
            r.contentType === 'post' &&
            r.contentId === post.id &&
            r.requesterId === currentUser.uid &&
            r.status === 'approved'
        );
        if (approvedReq) onDownloadCompleted?.(approvedReq.id);
      }
      onShowToast(ok ? 'Post media downloaded!' : 'Could not download media.', ok ? 'success' : 'error');
      return;
    }

    if (permState === 'pending') {
      onShowToast('Download permission request is pending uploader approval.', 'info');
      return;
    }

    setRequestingDownloadPostId(post.id);
    try {
      const res = await api.requestDownloadPermission({
        contentType: 'post',
        contentId: post.id,
        requesterId: currentUser.uid
      });
      if (res?.request) {
        onDownloadRequestCreated?.(res.request);
      }
      if (res?.alreadyApproved) {
        await triggerMediaDownload(
          post.mediaUrl,
          `nova_post_${post.authorUsername}_${post.id}`,
          post.isVideo
        );
        if (res.request?.id) onDownloadCompleted?.(res.request.id);
        onShowToast('Approved! Downloading post media...', 'success');
      } else {
        onShowToast(
          res?.message || `Permission request sent to @${post.authorUsername}. Auto-download starts on approval!`,
          'info'
        );
      }
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to send download request', 'error');
    } finally {
      setRequestingDownloadPostId(null);
    }
  };

  // Save Edit Post
  const handleSaveEditPost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPost) return;
    try {
      const updated = await api.editPost(editingPost.id, currentUser.uid, editCaption, editLocation, {
        filter: editPostFilter,
        captionEffect: editPostCaptionEffect,
        mediaEdit: editingPost.mediaUrl ? editPostMediaEdit : null
      });
      onPostUpdated(updated);
      setEditingPost(null);
      setShowEditPostMediaStudio(false);
      onShowToast('Post updated!', 'success');
    } catch {
      onShowToast('Failed to edit post', 'error');
    }
  };

  const clearPostTimelineTimer = () => {
    if (postTimelineTimerRef.current) {
      clearInterval(postTimelineTimerRef.current);
      postTimelineTimerRef.current = null;
    }
    postAudioSegKeyRef.current = '';
  };

  // Start Post background song helper (supports single song AND multi-song timeline segments)
  const startPostSongAutoPlay = (post: Post, fromUserGesture: boolean = false) => {
    const segs = Array.isArray(post.songSegments) ? post.songSegments : [];
    const hasSegments = segs.length > 0;
    if (!post.song && !hasSegments) return;
    if (!fromUserGesture && playingSongPostIdRef.current === post.id) return;

    const mutedForStart = fromUserGesture ? false : isSongMutedRef.current;
    if (fromUserGesture) {
      manuallyStoppedPostIdsRef.current.delete(post.id);
      if (isSongMutedRef.current) {
        setIsSongMuted(false);
        isSongMutedRef.current = false;
        setSynthesizedMusicMuted(false);
      }
    }

    clearPostTimelineTimer();

    if (hasSegments) {
      const totalSegDurationSec = Math.max(5, getSongSegmentsMaxEndSec(segs) ?? 0);
      playingSongPostIdRef.current = post.id;
      setPlayingSongPostId(post.id);
      postTimelineElapsedRef.current = 0;
      setPostAudioElapsedSec(0);
      setPostAudioState(fromUserGesture ? 'playing' : 'paused');
      postAudioStateRef.current = fromUserGesture ? 'playing' : 'paused';

      const syncSegAt = (sec: number, initialMuted: boolean) => {
        if (playingSongPostIdRef.current !== post.id) return;
        const active = getActiveSongSegmentAtTime(segs, post.song, sec);
        if (!active || !active.song?.url) return;
        const nextKey = `${post.id}__${active.segmentId}__${active.song.url}`;
        if (postAudioSegKeyRef.current !== nextKey) {
          postAudioSegKeyRef.current = nextKey;
          const segDur = Math.max(1, active.videoEndSec - active.videoStartSec);
          playSynthesizedMusicSnippet(
            active.song.url || active.song.title,
            active.songSeekSec,
            segDur + 1,
            undefined,
            {
              muted: initialMuted,
              onPlayStateChange: (nextState) => {
                if (playingSongPostIdRef.current === post.id) {
                  setPostAudioState(nextState);
                  postAudioStateRef.current = nextState;
                }
              }
            }
          );
        }
      };

      syncSegAt(0, mutedForStart);

      let lastTickAt = Date.now();
      postTimelineTimerRef.current = setInterval(() => {
        const now = Date.now();
        const dt = (now - lastTickAt) / 1000;
        lastTickAt = now;
        if (playingSongPostIdRef.current !== post.id) {
          clearPostTimelineTimer();
          return;
        }
        if (postAudioStateRef.current !== 'playing') return;
        let nextSec = postTimelineElapsedRef.current + dt;
        if (nextSec >= totalSegDurationSec) {
          nextSec = 0;
          postAudioSegKeyRef.current = '';
        }
        postTimelineElapsedRef.current = nextSec;
        setPostAudioElapsedSec(Math.floor(nextSec));
        syncSegAt(nextSec, isSongMutedRef.current);
      }, 200);
      return;
    }

    if (!post.song) return;
    const normalized = normalizeAttachedSongPayload(post.song);
    if (!normalized || (!normalized.url && !normalized.title)) return;

    const playDurationSec = normalized.isFullSong ? 0 : normalized.duration;

    playingSongPostIdRef.current = post.id;
    setPlayingSongPostId(post.id);
    setPostAudioElapsedSec(0);
    setPostAudioState(fromUserGesture ? 'playing' : 'paused');
    postAudioStateRef.current = fromUserGesture ? 'playing' : 'paused';

    playSynthesizedMusicSnippet(
      normalized.url || normalized.title,
      normalized.startTime,
      playDurationSec,
      () => {
        if (playingSongPostIdRef.current === post.id) {
          playingSongPostIdRef.current = null;
          setPlayingSongPostId(null);
          setPostAudioState('idle');
          postAudioStateRef.current = 'idle';
          setPostAudioElapsedSec(0);
        }
      },
      {
        muted: mutedForStart,
        onPlayStateChange: (nextState) => {
          if (playingSongPostIdRef.current === post.id) {
            setPostAudioState(nextState);
            postAudioStateRef.current = nextState;
          }
        },
        onProgress: (elapsedSec) => {
          if (playingSongPostIdRef.current === post.id) {
            setPostAudioElapsedSec(Math.floor(elapsedSec));
          }
        }
      }
    );
  };

  const handleTogglePlayPostSong = async (post: Post) => {
    const hasAudio = Boolean(post.song || (post.songSegments && post.songSegments.length > 0));
    if (!hasAudio) return;
    if (playingSongPostId === post.id && postAudioState === 'playing' && isSynthesizedMusicPlaying()) {
      manuallyStoppedPostIdsRef.current.add(post.id);
      pauseSynthesizedMusic();
      setPostAudioState('paused');
      postAudioStateRef.current = 'paused';
      return;
    }
    if (playingSongPostId === post.id && (postAudioState === 'paused' || postAudioState === 'blocked' || !isSynthesizedMusicPlaying())) {
      manuallyStoppedPostIdsRef.current.delete(post.id);
      if (isSongMuted) {
        setIsSongMuted(false);
        isSongMutedRef.current = false;
        setSynthesizedMusicMuted(false);
      }
      const resumed = await resumeSynthesizedMusic();
      if (resumed) {
        setPostAudioState('playing');
        postAudioStateRef.current = 'playing';
        return;
      }
    }
    startPostSongAutoPlay(post, true);
  };

  const handleToggleMutePostSong = (post?: Post) => {
    const nextMuted = !isSongMuted;
    setIsSongMuted(nextMuted);
    isSongMutedRef.current = nextMuted;
    setSynthesizedMusicMuted(nextMuted);
    if (!nextMuted && post) {
      if (playingSongPostId === post.id && (postAudioState === 'paused' || postAudioState === 'blocked')) {
        resumeSynthesizedMusic().then((ok) => {
          if (!ok) startPostSongAutoPlay(post, true);
        });
      } else if (playingSongPostId !== post.id) {
        startPostSongAutoPlay(post, true);
      }
    }
  };

  const handleStopPostSong = (postId: string) => {
    manuallyStoppedPostIdsRef.current.add(postId);
    clearPostTimelineTimer();
    stopSynthesizedMusic();
    playingSongPostIdRef.current = null;
    setPlayingSongPostId(null);
    setPostAudioState('idle');
    postAudioStateRef.current = 'idle';
    setPostAudioElapsedSec(0);
    postTimelineElapsedRef.current = 0;
  };

  // Automatically attempt playback for visible post's attached song
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') {
      const firstSongPost = filteredPosts.find(
        (p) => (p.song || (p.songSegments && p.songSegments.length > 0)) && !manuallyStoppedPostIdsRef.current.has(p.id)
      );
      if (firstSongPost) startPostSongAutoPlay(firstSongPost, false);
      return () => {
        clearPostTimelineTimer();
        stopSynthesizedMusic();
      };
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const postId = (entry.target as HTMLElement).dataset.songPostId;
          if (!postId) continue;
          if (entry.isIntersecting && entry.intersectionRatio >= 0.25) {
            if (!manuallyStoppedPostIdsRef.current.has(postId)) {
              const targetPost = filteredPosts.find((p) => p.id === postId);
              if (targetPost && (targetPost.song || (targetPost.songSegments && targetPost.songSegments.length > 0))) {
                startPostSongAutoPlay(targetPost, false);
              }
            }
          } else if (playingSongPostIdRef.current === postId && !entry.isIntersecting) {
            manuallyStoppedPostIdsRef.current.delete(postId);
            clearPostTimelineTimer();
            stopSynthesizedMusic();
            playingSongPostIdRef.current = null;
            setPlayingSongPostId(null);
            setPostAudioState('idle');
            postAudioStateRef.current = 'idle';
          }
        }
      },
      { threshold: [0, 0.25, 0.6] }
    );

    const els = document.querySelectorAll('[data-song-post-id]');
    els.forEach((el) => observer.observe(el));

    return () => {
      observer.disconnect();
    };
  }, [filteredPosts.map((p) => p.id + (p.song?.url || '') + (p.songSegments?.length || 0)).join('|')]);

  useEffect(() => {
    return () => {
      clearPostTimelineTimer();
      stopSynthesizedMusic();
    };
  }, []);

  // Record post views once per feed load and sync updated viewer analytics into state
  useEffect(() => {
    if (!currentUser || posts.length === 0) return;
    posts.slice(0, 10).forEach((p) => {
      if (p.authorId !== currentUser.uid && !recordedPostIdsRef.current.has(p.id)) {
        recordedPostIdsRef.current.add(p.id);
        api
          .recordPostView(p.id, currentUser, 5)
          .then((res) => {
            if (res?.viewers && Array.isArray(res.viewers)) {
              onPostUpdated({ ...p, viewers: res.viewers });
            }
          })
          .catch(() => {});
      }
    });
  }, [posts.length, currentUser?.uid]);

  useEffect(() => {
    if (!focusedPostId) return;
    const el = document.getElementById(`post-card-${focusedPostId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const timer = setTimeout(() => onClearFocusedPost?.(), 4000);
      return () => clearTimeout(timer);
    }
  }, [focusedPostId, posts.length]);

  // Fetch likers when activeActivityPost opens
  useEffect(() => {
    if (!activeActivityPost) {
      setLikersList([]);
      return;
    }
    let isMounted = true;
    setLoadingLikers(true);
    api.getPostLikers(activeActivityPost.id)
      .then((likers) => {
        if (isMounted) {
          setLikersList(likers);
          setLoadingLikers(false);
        }
      })
      .catch(() => {
        if (isMounted) setLoadingLikers(false);
      });
    return () => {
      isMounted = false;
    };
  }, [activeActivityPost]);

  // Handle Delete Post Confirmation
  const confirmDeletePost = async () => {
    if (!postToDelete) return;
    setIsDeletingPost(true);
    try {
      await api.deletePost(postToDelete, currentUser.uid);
      onPostDeleted(postToDelete);
      onShowToast('Post deleted permanently', 'success');
      setPostToDelete(null);
    } catch {
      onShowToast('Failed to delete post', 'error');
    } finally {
      setIsDeletingPost(false);
    }
  };

  // Handle Story File Upload (Any-MB videos supported via zero-copy ObjectURL + chunked upload)
  const handleStoryFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;

    const isVideo = file.type.startsWith('video') || /\.(mp4|mov|webm|m4v|mkv|avi)$/i.test(file.name);

    if (isVideo) {
      const objectUrl = URL.createObjectURL(file);
      setStoryMedia({ url: objectUrl, isVideo: true });
      setStoryVideoDurationHint(undefined);
      setStoryMediaEdit(null);
    } else {
      const reader = new FileReader();
      // Compress image for fast mobile transfer
      reader.onload = (event) => {
        const img = new Image();
        img.src = event.target?.result as string;
        img.onload = () => {
          const canvas = document.createElement('canvas');
          let width = img.width;
          let height = img.height;
          const maxDim = 900;
          if (width > height && width > maxDim) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else if (height > maxDim) {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx?.drawImage(img, 0, 0, width, height);
          setStoryMedia({ url: canvas.toDataURL('image/jpeg', 0.8), isVideo: false });
          setStoryMediaEdit(null);
        };
      };
      reader.readAsDataURL(file);
    }
  };

  // Publish Story
  const handlePublishStory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!storyMedia) {
      onShowToast('Please select a photo or video from gallery', 'error');
      return;
    }

    setStoryUploading(true);
    try {
      const normalizedStorySong = selectedStorySong
        ? (normalizeAttachedSongPayload(selectedStorySong, storyDurationSec) as Story['song'])
        : null;
      const trimmedVideoSec =
        storyMedia.isVideo && storyMediaEdit?.videoTrim
          ? Math.max(1, Math.round(storyMediaEdit.videoTrim.endSec - storyMediaEdit.videoTrim.startSec))
          : 0;
      const multiSongMaxSec = storySongSegments.length > 0 ? (getSongSegmentsMaxEndSec(storySongSegments) ?? 0) : 0;
      const baseDuration =
        storyMedia.isVideo && trimmedVideoSec > 0
          ? Math.min(60, Math.max(5, trimmedVideoSec))
          : storyDurationSec;
      const finalDurationSec = normalizedStorySong
        ? normalizedStorySong.duration
        : multiSongMaxSec > 0
        ? Math.max(baseDuration, Math.round(multiSongMaxSec))
        : baseDuration;

      const created = await api.createStory({
        authorId: currentUser.uid,
        mediaUrl: storyMedia.url,
        isVideo: storyMedia.isVideo,
        filter: storyFilter,
        audience: storyAudience,
        caption: storyCaption.trim() || undefined,
        captionEffect: storyCaptionEffect,
        mediaEdit: storyMediaEdit,
        durationSec: finalDurationSec,
        song: normalizedStorySong,
        songSegments: storySongSegments.length > 0 ? storySongSegments : null,
        ...(storyStickersDraft.length > 0 ? { stickers: storyStickersDraft } : {}),
        ...(storyIsCloseFriends ? { isCloseFriends: true } : {})
      } as any);
      if (storyStickersDraft.length > 0 && created?.id) {
        saveStoryStickersLocal(created.id, storyStickersDraft);
      }
      onStoryCreated({
        ...created,
        ...(storyStickersDraft.length > 0 ? { stickers: storyStickersDraft } : {}),
        ...(storyIsCloseFriends ? { isCloseFriends: true } : {})
      });
      setShowCreateStory(false);
      setStoryMedia(null);
      setStoryVideoDurationHint(undefined);
      setStoryMediaEdit(null);
      setStoryFilter('none');
      setStoryCaptionEffect('classic');
      setStoryCaption('');
      setSelectedStorySong(null);
      setStorySongSegments([]);
      setStoryDurationSec(15);
      setStoryUseFullLength(false);
      setStoryStickersDraft([]);
      setShowStickerDrawer(false);
      setStoryIsCloseFriends(false);
      onShowToast(
        storySongSegments.length > 0
          ? `Story published with ${storySongSegments.length}-song mix (${finalDurationSec}s)!`
          : normalizedStorySong?.isFullSong
          ? `Story published (${formatAttachedSongLabel(normalizedStorySong)})!`
          : storyIsCloseFriends
          ? `Shared to Close Friends (${finalDurationSec}s)!`
          : `Story published (${finalDurationSec}s)!`,
        'success'
      );
    } catch (err: any) {
      onShowToast(err.message || 'Failed to publish story', 'error');
    } finally {
      setStoryUploading(false);
    }
  };

  return (
    <section className="p-3 sm:p-6 max-w-5xl mx-auto">
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,630px)_300px] gap-6 items-start">
        <div className="min-w-0">
          {/* 24-HOUR STORIES BAR (Instagram + Facebook + Snapchat Hybrid Preview Cards) */}
          <div className="mb-4 p-3.5 sm:p-4 rounded-2xl bg-white dark:bg-[#111115] border border-zinc-200/80 dark:border-zinc-800/80 shadow-sm">
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 flex items-center gap-2">
                <i className="fa-solid fa-bolt text-rose-500"></i> Stories (24h)
              </span>
              <div className="flex items-center gap-3">
                {onNavigate && (
                  <button
                    type="button"
                    onClick={() => onNavigate('explore')}
                    className="text-xs font-semibold text-zinc-500 dark:text-zinc-300 hover:text-rose-500 flex items-center gap-1 cursor-pointer"
                  >
                    <i className="fa-solid fa-compass text-[11px] text-rose-400"></i>
                    <span>Explore</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowCreateStory(true)}
                  className="text-xs font-semibold text-rose-500 hover:underline cursor-pointer"
                >
                  + Add Story
                </button>
              </div>
            </div>

            <div className="flex items-stretch gap-2.5 overflow-x-auto pb-1 pt-4 no-scrollbar">
              {/* Create Story Card + Floating 24h Note Bubble */}
              <div className="relative flex-shrink-0 w-[92px]">
                <button
                  type="button"
                  data-testid="feed-note-bubble-btn"
                  onClick={() => setShowNoteModal(true)}
                  className="absolute -top-4 left-1/2 -translate-x-1/2 z-20 max-w-[92px] px-2 py-0.5 rounded-xl bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 shadow-md text-[10px] font-semibold text-zinc-800 dark:text-zinc-100 truncate cursor-pointer hover:scale-105 transition-transform"
                  title="Share a 24h status note"
                >
                  {activeNotes[currentUser.uid]
                    ? `${activeNotes[currentUser.uid].moodEmoji || ''} ${activeNotes[currentUser.uid].text}`
                    : '+ Note'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowCreateStory(true)}
                  className="relative w-[92px] h-[148px] rounded-2xl overflow-hidden bg-zinc-100 dark:bg-[#18181D] border border-zinc-200/80 dark:border-zinc-800 group cursor-pointer text-left"
                >
                  <img
                    src={currentUser.avatar}
                    alt="My Story"
                    className="w-full h-[98px] object-cover group-hover:scale-105 transition-transform duration-300"
                  />
                  <div className="absolute left-1/2 -translate-x-1/2 top-[84px] w-7 h-7 rounded-full bg-gradient-to-tr from-rose-500 via-fuchsia-500 to-indigo-500 text-white flex items-center justify-center text-xs ring-2 ring-white dark:ring-[#18181D] shadow-md">
                    <i className="fa-solid fa-plus text-[10px]"></i>
                  </div>
                  <div className="absolute inset-x-0 bottom-0 h-[50px] flex items-end justify-center pb-2 px-1">
                    <span className="text-[11px] font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                      Create Story
                    </span>
                  </div>
                </button>
              </div>

              {/* Active Stories Preview Cards */}
              {visibleStories.map((story, idx) => {
                const storyNote = activeNotes[story.authorId];
                const ringClass = story.isCloseFriends
                  ? 'bg-gradient-to-tr from-emerald-400 via-emerald-500 to-teal-400'
                  : 'bg-gradient-to-tr from-amber-400 via-rose-500 to-purple-600';
                return (
                <div key={story.id} className="relative flex-shrink-0 w-[92px]">
                  {storyNote && (
                    <span className="absolute -top-4 left-1/2 -translate-x-1/2 z-20 max-w-[90px] px-2 py-0.5 rounded-xl bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 shadow-sm text-[9px] font-semibold text-zinc-700 dark:text-zinc-200 truncate pointer-events-none">
                      {storyNote.moodEmoji || ''} {storyNote.text}
                    </span>
                  )}
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      const origIdx = stories.findIndex((s) => s.id === story.id);
                      onOpenStoryViewer(origIdx >= 0 ? origIdx : idx);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        const origIdx = stories.findIndex((s) => s.id === story.id);
                        onOpenStoryViewer(origIdx >= 0 ? origIdx : idx);
                      }
                    }}
                    className={`relative w-[92px] h-[148px] rounded-2xl overflow-hidden bg-zinc-900 border group cursor-pointer text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 ${
                      story.isCloseFriends ? 'border-emerald-500/70' : 'border-zinc-200/70 dark:border-zinc-800'
                    }`}
                  >
                    {story.mediaUrl ? (
                      story.isVideo ? (
                        <SmartVideo
                          src={story.mediaUrl}
                          muted
                          playsInline
                          preload="metadata"
                          disableRetryButton
                          filter={story.filter || 'none'}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                        />
                      ) : (
                        <img
                          src={story.mediaUrl}
                          alt={story.authorName}
                          style={{ filter: story.filter || 'none' }}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                        />
                      )
                    ) : (
                      <img
                        src={story.authorAvatar}
                        alt={story.authorName}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                      />
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/15 to-black/20 pointer-events-none" />
                    <div className={`absolute top-2 left-2 p-[2px] rounded-full ${ringClass} shadow-sm`}>
                      <img
                        src={story.authorAvatar}
                        alt={story.authorName}
                        className="w-7 h-7 rounded-full object-cover ring-1.5 ring-black"
                      />
                    </div>
                    {story.isCloseFriends && (
                      <span className="absolute top-2 right-2 w-4 h-4 rounded-full bg-emerald-500 text-white text-[8px] flex items-center justify-center shadow" title="Close Friends">
                        <i className="fa-solid fa-star"></i>
                      </span>
                    )}
                    <span className="absolute bottom-2 left-2 right-2 text-[11px] font-semibold text-white truncate drop-shadow">
                      @{story.authorUsername}
                    </span>
                  </div>
                </div>
                );
              })}
            </div>
          </div>

          {/* FACEBOOK-STYLE QUICK COMPOSER CARD */}
          <div className="mb-4 p-3.5 sm:p-4 rounded-2xl bg-white dark:bg-[#111115] border border-zinc-200/80 dark:border-zinc-800/80 shadow-sm space-y-3">
            <div className="flex items-center gap-3">
              <img
                src={currentUser.avatar}
                alt={currentUser.fullName}
                onClick={() => onViewProfile(currentUser.uid)}
                className="w-10 h-10 rounded-full object-cover ring-2 ring-zinc-200 dark:ring-zinc-700 cursor-pointer flex-shrink-0"
              />
              <button
                type="button"
                onClick={() => (onOpenCreatePost ? onOpenCreatePost() : setShowCreateStory(true))}
                className="flex-1 text-left px-4 py-2.5 rounded-full bg-zinc-100/90 dark:bg-[#18181D] hover:bg-zinc-200/80 dark:hover:bg-zinc-800 text-xs sm:text-sm text-zinc-500 dark:text-zinc-400 font-medium transition-colors cursor-pointer truncate"
              >
                What&apos;s on your mind, {currentUser.fullName.split(' ')[0]}? Share a post or song...
              </button>
            </div>

            <div className="grid grid-cols-4 gap-1.5 pt-2 border-t border-zinc-100 dark:border-zinc-800/80">
          <button
            type="button"
            onClick={() => (onOpenCreatePost ? onOpenCreatePost() : setShowCreateStory(true))}
            className="py-1.5 px-2 rounded-xl hover:bg-gray-100 dark:hover:bg-gray-800 text-[11px] font-semibold text-gray-700 dark:text-gray-300 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <i className="fa-solid fa-images text-emerald-500"></i>
            <span className="truncate">Photo</span>
          </button>
          <button
            type="button"
            onClick={() => (onOpenCreatePost ? onOpenCreatePost() : setShowCreateStory(true))}
            className="py-1.5 px-2 rounded-xl hover:bg-gray-100 dark:hover:bg-gray-800 text-[11px] font-semibold text-gray-700 dark:text-gray-300 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <i className="fa-solid fa-music text-purple-500"></i>
            <span className="truncate">Song</span>
          </button>
          <button
            type="button"
            onClick={() => setShowCreateStory(true)}
            className="py-1.5 px-2 rounded-xl hover:bg-gray-100 dark:hover:bg-gray-800 text-[11px] font-semibold text-gray-700 dark:text-gray-300 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <i className="fa-solid fa-circle-plus text-pink-500"></i>
            <span className="truncate">Story</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate?.('reels')}
            className="py-1.5 px-2 rounded-xl hover:bg-gray-100 dark:hover:bg-gray-800 text-[11px] font-semibold text-gray-700 dark:text-gray-300 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <i className="fa-solid fa-clapperboard text-rose-500"></i>
            <span className="truncate">Reel</span>
          </button>
        </div>
      </div>

      {/* FEED FILTERS */}
      <div className="flex items-center justify-between mb-4 px-1">
        <div className="flex items-center gap-1.5 bg-zinc-100 dark:bg-[#111115] border border-zinc-200/80 dark:border-zinc-800/80 p-1 rounded-xl">
          <button
            type="button"
            onClick={() => setFeedFilter('foryou')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
              feedFilter === 'foryou'
                ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
            }`}
          >
            For You
          </button>
          <button
            type="button"
            onClick={() => setFeedFilter('following')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
              feedFilter === 'following'
                ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
            }`}
          >
            Following
          </button>
          <button
            type="button"
            onClick={() => setFeedFilter('latest')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
              feedFilter === 'latest'
                ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
            }`}
          >
            Latest
          </button>
        </div>
      </div>

      {/* REELS & SHORTS IN FEED (Instagram & YouTube style horizontal carousel) */}
      <div className="mb-4 p-3.5 sm:p-4 rounded-2xl bg-white dark:bg-[#111115] border border-zinc-200/80 dark:border-zinc-800/80">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <span className="w-7 h-7 rounded-lg bg-red-600/15 text-red-500 flex items-center justify-center text-xs">
              <i className="fa-solid fa-clapperboard"></i>
            </span>
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-900 dark:text-zinc-100">
                Reels &amp; Shorts
              </h3>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                Tap any Reel to watch full screen
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate?.('reels')}
            className="text-xs font-semibold text-[#0095F6] hover:underline cursor-pointer"
          >
            {visibleReels.length > 0 ? 'Watch All' : '+ Upload Reel'}
          </button>
        </div>

        {visibleReels.length === 0 ? (
          <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-zinc-50 dark:bg-[#191B22] border border-zinc-200 dark:border-zinc-800">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              No Reels uploaded yet. Upload a short video and it will appear right here inside Posts.
            </p>
            <button
              type="button"
              onClick={() => onNavigate?.('reels')}
              className="px-3 py-1.5 rounded-lg bg-zinc-950 dark:bg-white text-white dark:text-zinc-950 text-xs font-semibold flex-shrink-0 cursor-pointer"
            >
              Create Reel
            </button>
          </div>
        ) : (
          <div className="flex items-stretch gap-3 overflow-x-auto pb-1 no-scrollbar">
            {visibleReels.slice(0, 10).map((reel) => {
              const reelViews =
                typeof reel.totalViewsCount === 'number'
                  ? reel.totalViewsCount
                  : (reel.viewers || []).reduce((sum, v) => sum + (v.viewCount || 1), 0);
              return (
                <div
                  key={reel.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    if (onOpenReel) onOpenReel(reel.id);
                    else onNavigate?.('reels');
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      if (onOpenReel) onOpenReel(reel.id);
                      else onNavigate?.('reels');
                    }
                  }}
                  className="relative flex-shrink-0 w-32 sm:w-36 aspect-[9/16] rounded-xl overflow-hidden bg-black border border-zinc-200 dark:border-zinc-800 group text-left cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
                >
                  <EditedMediaStage
                    compact
                    mediaEdit={reel.mediaEdit}
                    filter={reel.filter}
                    className="w-full h-full"
                    stageClassName="w-full h-full"
                  >
                    <video
                      src={reel.videoUrl}
                      muted
                      playsInline
                      preload="metadata"
                      onLoadedMetadata={(e) => {
                        const vid = e.currentTarget;
                        try {
                          if (vid.paused && vid.currentTime === 0 && Number.isFinite(vid.duration) && vid.duration > 0.05) {
                            vid.currentTime = Math.min(0.05, vid.duration * 0.05);
                          }
                        } catch {}
                      }}
                      style={{ filter: reel.filter || 'none' }}
                      className="w-full h-full object-contain bg-black"
                    />
                  </EditedMediaStage>
                  <div className="absolute inset-0 z-20 bg-gradient-to-t from-black/85 via-transparent to-black/25 pointer-events-none" />
                  <div className="absolute top-2 right-2 w-7 h-7 rounded-full bg-black/60 text-white flex items-center justify-center text-[10px]">
                    <i className="fa-solid fa-play"></i>
                  </div>
                  <div className="absolute bottom-2 left-2 right-2">
                    <p className="text-[11px] font-semibold text-white truncate">
                      @{reel.authorUsername}
                    </p>
                    <p className="text-[10px] text-zinc-300 truncate">{reel.caption}</p>
                    <p className="text-[10px] text-zinc-300 mt-0.5 tabular-nums flex items-center gap-1">
                      <i className="fa-solid fa-eye text-[9px]"></i>
                      <span>{reelViews} views</span>
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* POSTS STREAM */}
      <div className="space-y-5">
        {filteredPosts.length === 0 ? (
          <div className="text-center py-16 bg-white dark:bg-[#111115] rounded-2xl border border-zinc-200/80 dark:border-zinc-800/80 p-8">
            <i className="fa-solid fa-photo-film text-4xl text-zinc-400 mb-3 block"></i>
            <h3 className="font-bold text-zinc-800 dark:text-zinc-200">
              {feedFilter === 'following'
                ? 'No posts from creators you follow'
                : 'No posts in this feed yet'}
            </h3>
            <p className="text-xs text-zinc-500 mt-1 max-w-sm mx-auto">
              {feedFilter === 'following'
                ? 'Search and follow registered creators on NOVA to see their posts here.'
                : 'Be the first to share a post with your friends!'}
            </p>
          </div>
        ) : (
          filteredPosts.map((post, idx) => {
            const isLiked = post.likes && post.likes.includes(currentUser.uid);
            const isAuthor = canViewViewerIdentities(post.authorId, currentUser.uid);
            const postViewTotal =
              typeof post.totalViewsCount === 'number'
                ? post.totalViewsCount
                : (post.viewers || []).reduce((sum, v) => sum + (v.viewCount || 1), 0);
            const isFocused = focusedPostId === post.id;

            const isPostSongPlaying = playingSongPostId === post.id;
            const downloadPerm = post.mediaUrl
              ? resolveDownloadPermissionState({
                  contentType: 'post',
                  contentId: post.id,
                  ownerId: post.authorId,
                  viewerUid: currentUser.uid,
                  requests: downloadRequests
                })
              : 'none';

            return (
              <React.Fragment key={post.id}>
              <article
                id={`post-card-${post.id}`}
                data-song-post-id={post.song || (post.songSegments && post.songSegments.length > 0) ? post.id : undefined}
                className={`bg-white dark:bg-[#111115] rounded-2xl border overflow-hidden transition-colors ${
                  isFocused
                    ? 'border-[#0095F6] ring-2 ring-[#0095F6]/30'
                    : 'border-zinc-200/80 dark:border-zinc-800/80'
                }`}
              >
                {/* Post Header */}
                <div className="p-4 flex items-center justify-between">
                  <div
                    onClick={() => onViewProfile(post.authorId)}
                    className="flex items-center gap-3 cursor-pointer group"
                  >
                    <img
                      src={post.authorAvatar}
                      alt={post.authorName}
                      className="w-10 h-10 rounded-full object-cover ring-2 ring-zinc-200 dark:ring-zinc-800 group-hover:scale-105 transition-transform"
                    />
                    <div>
                      <h4 className="font-semibold text-sm leading-tight text-zinc-950 dark:text-white">
                        {post.authorName}
                      </h4>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        @{post.authorUsername}
                        {post.location && (
                          <span>
                            {' · '}
                            <i className="fa-solid fa-location-dot text-[10px]"></i>{' '}
                            {post.location}
                          </span>
                        )}
                      </p>
                    </div>
                  </div>

                  {/* Author or Admin quick actions */}
                  {(isAuthor || currentUser.role === 'admin') && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        data-testid={`edit-post-btn-${post.id}`}
                        onClick={() => {
                          setEditingPost(post);
                          setEditCaption(post.content);
                          setEditLocation(post.location || '');
                          setEditPostFilter(post.filter || 'none');
                          setEditPostCaptionEffect(post.captionEffect || 'classic');
                          setEditPostMediaEdit(post.mediaEdit || null);
                        }}
                        className="text-xs font-semibold px-2.5 py-1 rounded-lg bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 hover:bg-purple-600 hover:text-white transition-colors"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => setPostToDelete(post.id)}
                        className="text-xs font-semibold px-2.5 py-1 rounded-lg bg-red-500/10 text-red-500 hover:bg-red-600 hover:text-white transition-colors"
                      >
                        Delete
                      </button>
                    </div>
                  )}
                </div>

                {/* Post Media */}
                {post.mediaUrl && (
                  <div className="relative w-full bg-black overflow-hidden flex flex-col items-center justify-center">
                    {post.isVideo ? (
                      <>
                        <EditedMediaStage
                          mediaEdit={post.mediaEdit}
                          filter={post.filter}
                          className="w-full max-h-[480px] bg-black"
                          stageClassName="max-h-[480px]"
                        >
                          <SmartVideo
                            videoRefExternal={(el) => {
                              postVideoRefs.current[post.id] = el;
                            }}
                            src={post.mediaUrl}
                            videoTrim={post.mediaEdit?.videoTrim}
                            controls
                            playsInline
                            preload="auto"
                            fallbackLabel="Post Video"
                            onLoadedMetadata={(e) => {
                              const spd = clampNativeVideoSpeed(postVideoSpeeds[post.id] ?? 1);
                              try {
                                e.currentTarget.playbackRate = spd;
                              } catch {}
                            }}
                            onCanPlay={(e) => {
                              const spd = clampNativeVideoSpeed(postVideoSpeeds[post.id] ?? 1);
                              if (Math.abs(e.currentTarget.playbackRate - spd) > 0.01) {
                                try { e.currentTarget.playbackRate = spd; } catch {}
                              }
                            }}
                            onPlaying={(e) => {
                              const spd = clampNativeVideoSpeed(postVideoSpeeds[post.id] ?? 1);
                              if (Math.abs(e.currentTarget.playbackRate - spd) > 0.01) {
                                try { e.currentTarget.playbackRate = spd; } catch {}
                              }
                            }}
                            onRateChange={(e) => {
                              const spd = clampNativeVideoSpeed(postVideoSpeeds[post.id] ?? 1);
                              if (Math.abs(e.currentTarget.playbackRate - spd) > 0.05) {
                                try { e.currentTarget.playbackRate = spd; } catch {}
                              }
                            }}
                            onPlay={(e) => {
                              const spd = clampNativeVideoSpeed(postVideoSpeeds[post.id] ?? 1);
                              try {
                                e.currentTarget.playbackRate = spd;
                              } catch {}
                            }}
                            filter={post.filter || 'none'}
                            className={`w-full h-full max-h-[480px] bg-black ${
                              post.mediaEdit?.transform?.cropAspect &&
                              post.mediaEdit.transform.cropAspect !== 'original'
                                ? 'object-cover'
                                : 'object-contain'
                            }`}
                          />
                        </EditedMediaStage>
                        <div className="w-full px-3 py-1.5 bg-zinc-950/90 border-t border-white/10 flex items-center justify-between gap-2 flex-wrap">
                          <span className="text-[11px] font-semibold text-zinc-400 flex items-center gap-1.5">
                            <i className="fa-solid fa-gauge-high text-red-400"></i>
                            <span>Speed: {(postVideoSpeeds[post.id] ?? 1)}x</span>
                          </span>
                          <div className="flex items-center gap-1 flex-wrap">
                            {[0.5, 1, 1.5, 2, 3, 4].map((spd) => {
                              const active = (postVideoSpeeds[post.id] ?? 1) === spd;
                              return (
                                <button
                                  key={spd}
                                  type="button"
                                  data-testid={`post-video-speed-${post.id}-${spd}`}
                                  onClick={() => handleSetPostVideoSpeed(post.id, spd)}
                                  className={`px-2 py-0.5 rounded-lg text-[10px] font-bold transition-colors cursor-pointer ${
                                    active
                                      ? 'bg-red-600 text-white'
                                      : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700'
                                  }`}
                                >
                                  {spd}x
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </>
                    ) : (
                      <div className="relative w-full">
                        <EditedMediaStage
                          mediaEdit={post.mediaEdit}
                          filter={post.filter}
                          className="w-full max-h-[520px] bg-black"
                          stageClassName="max-h-[520px]"
                        >
                          <img
                            src={post.mediaUrl}
                            alt="Post media"
                            loading="lazy"
                            decoding="async"
                            style={{ filter: post.filter || 'none' }}
                            onDoubleClick={() => handleDoubleTapLike(post.id)}
                            className={`w-full h-full max-h-[520px] bg-black select-none ${
                              post.mediaEdit?.transform?.cropAspect &&
                              post.mediaEdit.transform.cropAspect !== 'original'
                                ? 'object-cover'
                                : 'object-contain'
                            }`}
                          />
                        </EditedMediaStage>
                        {heartBurstPostId === post.id && (
                          <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center">
                            <i className="fa-solid fa-heart text-7xl text-white drop-shadow-[0_12px_28px_rgba(244,63,94,0.65)] nova-heart-burst"></i>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Attached Music Player Banner (Single song OR Multi-Song Timeline) */}
                {(post.song || (post.songSegments && post.songSegments.length > 0)) && (() => {
                  const isActivelyPlaying = isPostSongPlaying && postAudioState === 'playing';
                  const isBlocked = isPostSongPlaying && postAudioState === 'blocked';
                  const isPausedState = isPostSongPlaying && postAudioState === 'paused';
                  const postSegs = Array.isArray(post.songSegments) ? post.songSegments : [];
                  const activeSeg =
                    postSegs.length > 0 && isPostSongPlaying
                      ? getActiveSongSegmentAtTime(postSegs, post.song, postAudioElapsedSec)
                      : null;
                  const displaySong = activeSeg?.song || postSegs[0]?.song || post.song!;
                  const displaySubtitle =
                    postSegs.length > 0
                      ? activeSeg
                        ? `${activeSeg.song.artist} • ${formatMusicTime(activeSeg.videoStartSec)}–${formatMusicTime(activeSeg.videoEndSec)}`
                        : formatMultiSongSummary(postSegs, post.song)
                      : `${displaySong.artist || 'Indian Music Track'} • ${formatAttachedSongLabel(displaySong)}`;
                  return (
                    <div className="mx-4 mt-2.5 mb-1 p-2.5 rounded-xl bg-zinc-100 dark:bg-[#191B22] border border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-10 h-10 rounded-lg overflow-hidden bg-zinc-800 text-white flex items-center justify-center text-xs flex-shrink-0">
                          {displaySong.coverUrl || displaySong.cover ? (
                            <img
                              src={displaySong.coverUrl || displaySong.cover}
                              alt={displaySong.title}
                              className="w-full h-full object-cover"
                              onError={(e) => {
                                (e.currentTarget as HTMLImageElement).style.display = 'none';
                              }}
                            />
                          ) : (
                            <i className="fa-solid fa-music"></i>
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-gray-900 dark:text-white truncate flex items-center gap-1.5">
                            <span className="truncate">{displaySong.title}</span>
                            {isActivelyPlaying && (
                              <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-500 font-bold flex-shrink-0 tabular-nums">
                                {isSongMuted ? 'Muted' : `Playing ${formatMusicTime(postAudioElapsedSec)}`}
                              </span>
                            )}
                            {isBlocked && (
                              <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-500 font-bold flex-shrink-0">
                                Tap Play
                              </span>
                            )}
                            {isPausedState && (
                              <span className="text-[9px] px-1.5 py-0.5 rounded bg-zinc-500/15 text-zinc-400 font-bold flex-shrink-0">
                                Paused
                              </span>
                            )}
                          </p>
                          <p className="text-[10px] text-purple-400 truncate">
                            {displaySubtitle}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 flex-shrink-0">
                        <button
                          type="button"
                          data-song-control="true"
                          data-testid={`toggle-post-song-${post.id}`}
                          aria-label={isActivelyPlaying ? 'Pause song' : 'Play song'}
                          onClick={() => handleTogglePlayPostSong(post)}
                          className={`h-8 px-2.5 rounded-lg text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer ${
                            isActivelyPlaying
                              ? 'bg-purple-600 text-white'
                              : isBlocked
                              ? 'bg-amber-500 text-white'
                              : 'bg-zinc-200 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-purple-600 hover:text-white'
                          }`}
                          title={isActivelyPlaying ? 'Pause song' : 'Play song'}
                        >
                          <i className={`fa-solid ${isActivelyPlaying ? 'fa-pause' : 'fa-play'} text-[10px]`}></i>
                          <span className="text-[10px]">{isActivelyPlaying ? 'Pause' : 'Play'}</span>
                        </button>
                        <button
                          type="button"
                          data-song-control="true"
                          aria-label={isSongMuted ? 'Unmute song' : 'Mute song'}
                          onClick={() => handleToggleMutePostSong(post)}
                          className={`h-8 px-2.5 rounded-lg text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer ${
                            isSongMuted
                              ? 'bg-rose-500/15 text-rose-500 border border-rose-500/30'
                              : 'bg-zinc-200 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-300 dark:hover:bg-zinc-700'
                          }`}
                          title={isSongMuted ? 'Unmute song' : 'Mute song'}
                        >
                          <i className={`fa-solid ${isSongMuted ? 'fa-volume-xmark' : 'fa-volume-high'}`}></i>
                        </button>
                        {isPostSongPlaying && (
                          <button
                            type="button"
                            data-song-control="true"
                            aria-label="Stop song"
                            onClick={() => handleStopPostSong(post.id)}
                            className="h-8 px-2 rounded-lg bg-red-600/15 hover:bg-red-600 text-red-500 hover:text-white border border-red-500/30 text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer"
                            title="Stop music"
                          >
                            <i className="fa-solid fa-stop text-[10px]"></i>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })()}

                {/* Action Bar */}
                <div className="p-4 pb-2 flex items-center justify-between">
                  <div className="flex items-center gap-3.5">
                    <button
                      type="button"
                      onClick={() => handleLike(post.id)}
                      className={`flex items-center gap-1.5 text-sm font-semibold transition-colors ${
                        isLiked ? 'text-pink-500' : 'text-gray-500 hover:text-pink-500'
                      }`}
                    >
                      <i className={`${isLiked ? 'fa-solid text-pink-500' : 'fa-regular'} fa-heart text-xl`}></i>
                      <span>{(post.likes || []).length}</span>
                    </button>

                    <button
                      type="button"
                      data-testid={`open-comments-${post.id}`}
                      aria-label={`Open comments for post (${(post.comments || []).length})`}
                      onClick={() => setActiveCommentsPostId(post.id)}
                      className="flex items-center gap-1.5 text-sm font-semibold text-gray-500 hover:text-purple-500 transition-colors cursor-pointer"
                    >
                      <i className="fa-regular fa-comment text-xl"></i>
                      <span>{(post.comments || []).length}</span>
                    </button>

                    <button
                      type="button"
                      data-testid={`repost-post-${post.id}`}
                      onClick={() => {
                        const next = toggleRepostPost(currentUser.uid, post.id);
                        setRepostedPostIds(next);
                        onShowToast(next.includes(post.id) ? 'Reposted to your profile!' : 'Repost removed', 'info');
                      }}
                      className={`flex items-center gap-1 text-sm font-semibold transition-colors cursor-pointer ${
                        repostedPostIds.includes(post.id)
                          ? 'text-emerald-500'
                          : 'text-gray-500 hover:text-emerald-500'
                      }`}
                      title="Repost"
                    >
                      <i className="fa-solid fa-retweet text-lg"></i>
                      {repostedPostIds.includes(post.id) && (
                        <span className="text-xs tabular-nums">1</span>
                      )}
                    </button>

                    <button
                      type="button"
                      data-testid={`share-post-${post.id}`}
                      onClick={() => handleShare(post)}
                      className="text-gray-500 hover:text-purple-500 transition-colors flex items-center gap-1 cursor-pointer"
                      title="Send to NOVA friends or share"
                    >
                      <i className="fa-regular fa-paper-plane text-lg"></i>
                      {(post.shares || []).length > 0 && (
                        <span className="text-xs font-semibold tabular-nums">{(post.shares || []).length}</span>
                      )}
                    </button>

                    {post.mediaUrl && (
                      <button
                        type="button"
                        data-testid={`download-post-${post.id}`}
                        disabled={requestingDownloadPostId === post.id}
                        onClick={() => handleDownloadPost(post)}
                        className={`text-xs font-semibold flex items-center gap-1 px-2 py-1 rounded-lg transition-colors cursor-pointer ${
                          downloadPerm === 'pending'
                            ? 'bg-amber-500/15 text-amber-500'
                            : downloadPerm === 'approved' || downloadPerm === 'owner'
                            ? 'bg-emerald-500/15 text-emerald-500 hover:bg-emerald-500/25'
                            : 'text-gray-500 hover:text-[#0095F6] hover:bg-zinc-100 dark:hover:bg-zinc-800'
                        }`}
                        title={
                          downloadPerm === 'owner' || downloadPerm === 'approved'
                            ? 'Download post media'
                            : downloadPerm === 'pending'
                            ? 'Waiting for uploader approval'
                            : 'Request download permission from uploader'
                        }
                      >
                        <i
                          className={`fa-solid ${
                            requestingDownloadPostId === post.id
                              ? 'fa-spinner fa-spin'
                              : downloadPerm === 'pending'
                              ? 'fa-clock'
                              : 'fa-download'
                          } text-sm`}
                        ></i>
                        {downloadPerm === 'pending' && <span className="text-[10px]">Pending</span>}
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      data-testid={`save-post-${post.id}`}
                      aria-label={savedPostIds.includes(post.id) ? 'Remove bookmark' : 'Save post'}
                      onClick={() => {
                        const next = toggleSavedPost(currentUser.uid, post.id);
                        setSavedPostIds(next);
                        onShowToast(next.includes(post.id) ? 'Saved to Profile → Saved' : 'Removed from Saved', 'success');
                      }}
                      className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                        savedPostIds.includes(post.id)
                          ? 'text-zinc-950 dark:text-white bg-zinc-200/80 dark:bg-zinc-800'
                          : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800'
                      }`}
                      title="Save post"
                    >
                      <i className={`${savedPostIds.includes(post.id) ? 'fa-solid' : 'fa-regular'} fa-bookmark text-base`}></i>
                    </button>

                    {/* Viewers list is STRICTLY uploader-only; non-uploaders only see public view count */}
                    {isAuthor ? (
                      <button
                        type="button"
                        data-testid={`post-viewers-btn-${post.id}`}
                        onClick={() => setActiveViewersPost(post)}
                        className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-700 transition-colors flex items-center gap-1 tabular-nums cursor-pointer"
                        title="View who watched your post and how many times"
                      >
                        <i className="fa-solid fa-eye text-[10px]"></i>
                        <span>
                          Seen by {(post.viewers || []).length} ({postViewTotal} views)
                        </span>
                      </button>
                    ) : (
                      <span
                        data-testid={`post-views-count-${post.id}`}
                        className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-zinc-100 dark:bg-zinc-800/70 text-zinc-500 dark:text-zinc-400 flex items-center gap-1 tabular-nums"
                      >
                        <i className="fa-solid fa-eye text-[10px]"></i>
                        <span>{postViewTotal} views</span>
                      </span>
                    )}

                    {/* Activity button (Shows who liked, commented, shared) */}
                    <button
                      type="button"
                      onClick={() => setActiveActivityPost(post)}
                      className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-700 transition-colors cursor-pointer"
                    >
                      Activity
                    </button>
                  </div>
                </div>

                {/* Social Proof Liked-by Line */}
                {(post.likes || []).length > 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveActivityPost(post)}
                    className="px-4 pb-1 text-left text-[11px] text-zinc-600 dark:text-zinc-400 hover:underline cursor-pointer tabular-nums"
                  >
                    Liked by{' '}
                    <span className="font-bold text-zinc-900 dark:text-zinc-200">
                      {isLiked ? 'you' : 'NOVA community'}
                    </span>
                    {(post.likes || []).length > 1 && (
                      <>
                        {' '}and{' '}
                        <span className="font-bold text-zinc-900 dark:text-zinc-200">
                          {(post.likes || []).length - 1} other{(post.likes || []).length - 1 === 1 ? '' : 's'}
                        </span>
                      </>
                    )}
                  </button>
                )}

                {/* Post Caption */}
                <div className="px-4 py-1 text-sm text-gray-800 dark:text-gray-200">
                  <span className="font-bold mr-1">{post.authorName}</span>
                  <span className={getCaptionEffectClass(post.captionEffect)}>
                    {onOpenInAppUrl
                      ? extractUrlsFromText(post.content || '').map((seg, sIdx) =>
                          seg.type === 'url' ? (
                            <button
                              key={sIdx}
                              type="button"
                              onClick={() => onOpenInAppUrl(seg.value, 'Post Link')}
                              className="underline font-semibold text-purple-600 dark:text-purple-400 hover:opacity-80 cursor-pointer break-all text-left"
                            >
                              {seg.value}
                            </button>
                          ) : (
                            <React.Fragment key={sIdx}>{seg.value}</React.Fragment>
                          )
                        )
                      : post.content}
                  </span>
                  {(post.content || '').trim().length > 12 && (
                    <button
                      type="button"
                      onClick={() =>
                        setTranslatedPostIds((prev) => ({ ...prev, [post.id]: !prev[post.id] }))
                      }
                      className="ml-2 text-[11px] font-semibold text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
                    >
                      {translatedPostIds[post.id] ? 'Hide translation' : 'See translation'}
                    </button>
                  )}
                  {translatedPostIds[post.id] && (
                    <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400 italic">
                      Original caption · {post.content}
                    </p>
                  )}
                </div>

                {/* Hidden Comments Trigger (Comments are NEVER rendered inline outside until tapped) */}
                <div className="px-4 pt-2 pb-3.5 border-t border-gray-100 dark:border-gray-800/80 mt-2">
                  <button
                    type="button"
                    data-testid={`comments-trigger-${post.id}`}
                    onClick={() => setActiveCommentsPostId(post.id)}
                    className="w-full text-left py-2 px-3 rounded-xl bg-gray-50 dark:bg-gray-800/60 hover:bg-gray-100 dark:hover:bg-gray-800 text-xs font-semibold text-gray-500 dark:text-gray-400 flex items-center justify-between transition-colors cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <i className="fa-regular fa-comment-dots text-purple-500"></i>
                      <span>
                        {(post.comments || []).length > 0
                          ? `Tap to view & write comments (${(post.comments || []).length})`
                          : 'Tap to add the first comment'}
                      </span>
                    </span>
                    <i className="fa-solid fa-chevron-right text-[10px]"></i>
                  </button>
                </div>
              </article>

              {/* Suggested Reels Carousel (Screenshot #7 inspiration) */}
              {visibleReels.length > 0 && idx === 0 && (
                <div className="my-5 rounded-2xl bg-white dark:bg-[#111115] border border-zinc-200/80 dark:border-zinc-800/80 p-3.5 sm:p-4 shadow-sm">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-xs font-bold text-zinc-900 dark:text-white flex items-center gap-2">
                      <i className="fa-solid fa-clapperboard text-rose-500"></i>
                      <span>Suggested reels</span>
                    </h3>
                    <button
                      type="button"
                      onClick={() => onNavigate?.('reels')}
                      className="text-[11px] font-semibold text-rose-500 hover:underline cursor-pointer"
                    >
                      Watch all
                    </button>
                  </div>
                  <div className="flex gap-2.5 overflow-x-auto pb-1 no-scrollbar">
                    {visibleReels.slice(0, 8).map((rl) => (
                      <button
                        key={rl.id}
                        type="button"
                        onClick={() => (onOpenReel ? onOpenReel(rl.id) : onNavigate?.('reels'))}
                        className="relative flex-shrink-0 w-[124px] h-[200px] rounded-2xl overflow-hidden bg-zinc-900 border border-zinc-200/60 dark:border-zinc-800 group cursor-pointer text-left"
                      >
                        <SmartVideo
                          src={rl.videoUrl}
                          muted
                          playsInline
                          preload="metadata"
                          disableRetryButton
                          filter={rl.filter || 'none'}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/10 to-transparent pointer-events-none" />
                        <span className="absolute top-2 right-2 w-6 h-6 rounded-full bg-black/50 text-white text-[9px] flex items-center justify-center">
                          <i className="fa-solid fa-play ml-0.5"></i>
                        </span>
                        <div className="absolute inset-x-2 bottom-2">
                          <p className="text-[10px] font-bold text-white truncate">@{rl.authorUsername}</p>
                          {rl.caption && (
                            <p className="text-[9px] text-white/80 truncate">{rl.caption}</p>
                          )}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              </React.Fragment>
            );
          })
        )}
      </div>
        </div>

        {/* DESKTOP DISCOVERY & QUICK LAUNCH RAIL */}
        <aside className="hidden xl:block sticky top-20 space-y-4">
          {/* Quick Self Profile Card */}
          <div className="p-4 rounded-2xl bg-white dark:bg-[#111115] border border-zinc-200/80 dark:border-zinc-800/80 space-y-3">
            <div className="flex items-center gap-3">
              <img
                src={currentUser.avatar}
                alt={currentUser.fullName}
                onClick={() => onViewProfile(currentUser.uid)}
                className="w-11 h-11 rounded-full object-cover ring-2 ring-zinc-200 dark:ring-zinc-800 cursor-pointer flex-shrink-0"
              />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-zinc-950 dark:text-white truncate">
                  {currentUser.fullName}
                </p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                  @{currentUser.username}
                </p>
              </div>
            </div>
            <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400 pt-2 border-t border-zinc-100 dark:border-zinc-800/80 tabular-nums">
              <span>
                <b className="text-zinc-900 dark:text-white">
                  {currentUser.followersCount || (currentUser.followers || []).length}
                </b>{' '}
                Followers
              </span>
              <span>
                <b className="text-zinc-900 dark:text-white">
                  {currentUser.followingCount || (currentUser.following || []).length}
                </b>{' '}
                Following
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onViewProfile(currentUser.uid)}
                className="py-1.5 px-2.5 rounded-xl bg-zinc-100 dark:bg-zinc-800/90 hover:bg-zinc-200 dark:hover:bg-zinc-800 text-xs font-semibold text-zinc-800 dark:text-zinc-200 transition-colors cursor-pointer"
              >
                My Profile
              </button>
              <button
                type="button"
                onClick={() => (onOpenCreatePost ? onOpenCreatePost() : setShowCreateStory(true))}
                className="py-1.5 px-2.5 rounded-xl bg-gradient-to-r from-rose-500 to-purple-600 text-white text-xs font-semibold hover:opacity-95 transition-opacity cursor-pointer"
              >
                + New Post
              </button>
            </div>
          </div>

          {/* Active Creators in Your Feed */}
          {activeCreators.length > 0 && (
            <div className="p-4 rounded-2xl bg-white dark:bg-[#111115] border border-zinc-200/80 dark:border-zinc-800/80 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  Active Creators
                </h3>
                {onNavigate && (
                  <button
                    type="button"
                    onClick={() => onNavigate('explore')}
                    className="text-[11px] font-semibold text-rose-500 hover:underline cursor-pointer"
                  >
                    See All
                  </button>
                )}
              </div>
              <div className="space-y-2.5">
                {activeCreators.map((creator) => (
                  <button
                    type="button"
                    key={creator.uid}
                    onClick={() => onViewProfile(creator.uid)}
                    className="w-full flex items-center justify-between gap-2.5 p-1.5 -mx-1.5 rounded-xl hover:bg-zinc-100/80 dark:hover:bg-zinc-800/60 transition-colors text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <img
                        src={creator.avatar}
                        alt={creator.name}
                        className="w-9 h-9 rounded-full object-cover flex-shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                          {creator.name}
                        </p>
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                          @{creator.username} · {creator.badge}
                        </p>
                      </div>
                    </div>
                    <span className="text-[11px] font-semibold text-rose-500 flex-shrink-0">
                      View
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Quick Jump Apps */}
          {onNavigate && (
            <div className="p-4 rounded-2xl bg-white dark:bg-[#111115] border border-zinc-200/80 dark:border-zinc-800/80 space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                NOVA Apps
              </h3>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onNavigate('watch')}
                  className="p-2.5 rounded-xl bg-zinc-100/80 dark:bg-[#18181D] hover:bg-zinc-200/80 dark:hover:bg-zinc-800 text-left transition-colors cursor-pointer"
                >
                  <i className="fa-solid fa-play text-red-500 text-sm mb-1 block"></i>
                  <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 block">
                    Watch 4x
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('websearch')}
                  className="p-2.5 rounded-xl bg-zinc-100/80 dark:bg-[#18181D] hover:bg-zinc-200/80 dark:hover:bg-zinc-800 text-left transition-colors cursor-pointer"
                >
                  <i className="fa-brands fa-google text-sky-500 text-sm mb-1 block"></i>
                  <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 block">
                    Web Search
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('ai')}
                  className="p-2.5 rounded-xl bg-zinc-100/80 dark:bg-[#18181D] hover:bg-zinc-200/80 dark:hover:bg-zinc-800 text-left transition-colors cursor-pointer"
                >
                  <i className="fa-solid fa-wand-magic-sparkles text-purple-500 text-sm mb-1 block"></i>
                  <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 block">
                    NOVA AI
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('messages')}
                  className="p-2.5 rounded-xl bg-zinc-100/80 dark:bg-[#18181D] hover:bg-zinc-200/80 dark:hover:bg-zinc-800 text-left transition-colors cursor-pointer"
                >
                  <i className="fa-solid fa-comments text-emerald-500 text-sm mb-1 block"></i>
                  <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 block">
                    Messenger
                  </span>
                </button>
              </div>
            </div>
          )}
        </aside>
      </div>

      {/* CREATE STORY MODAL */}
      {showCreateStory && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md">
          <div className="relative w-full max-w-md bg-white dark:bg-gray-900 rounded-3xl border border-gray-200 dark:border-gray-800 shadow-2xl p-6 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100 dark:border-gray-800 mb-4">
              <h3 className="font-bold text-base font-display text-gray-900 dark:text-white flex items-center gap-2">
                <i className="fa-solid fa-wand-magic-sparkles text-pink-500"></i> Story Studio
              </h3>
              <button
                type="button"
                onClick={() => setShowCreateStory(false)}
                className="text-gray-400 hover:text-white"
              >
                <i className="fa-solid fa-xmark text-lg"></i>
              </button>
            </div>

            <form onSubmit={handlePublishStory} className="space-y-4">
              {/* Gallery & Camera File Input */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-semibold uppercase text-gray-400">
                    Photo / Video (Gallery or Camera)
                  </label>
                  <button
                    type="button"
                    data-testid="story-open-camera-btn"
                    onClick={() => setShowStoryCamera(true)}
                    className="px-2.5 py-1 rounded-lg bg-pink-500/15 hover:bg-pink-600 text-pink-500 hover:text-white text-[11px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <i className="fa-solid fa-camera"></i>
                    <span>Camera</span>
                  </button>
                </div>
                <input
                  type="file"
                  id="story-file-picker"
                  accept="image/*,video/*"
                  onChange={handleStoryFile}
                  className="hidden"
                />

                {!storyMedia ? (
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => document.getElementById('story-file-picker')?.click()}
                      className="border-2 border-dashed border-pink-500/40 rounded-2xl p-5 text-center cursor-pointer hover:bg-pink-500/5 transition-all"
                    >
                      <i className="fa-solid fa-images text-2xl text-pink-400 mb-1.5 block"></i>
                      <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">
                        Gallery
                      </p>
                      <p className="text-[10px] text-gray-400 mt-0.5">
                        Photo / Video
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowStoryCamera(true)}
                      className="border-2 border-dashed border-purple-500/40 rounded-2xl p-5 text-center cursor-pointer hover:bg-purple-500/5 transition-all"
                    >
                      <i className="fa-solid fa-camera text-2xl text-purple-400 mb-1.5 block"></i>
                      <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">
                        Take Photo / Video
                      </p>
                      <p className="text-[10px] text-gray-400 mt-0.5">
                        In-App Camera
                      </p>
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="relative rounded-2xl overflow-hidden bg-black max-h-64 flex items-center justify-center">
                      <EditedMediaStage
                        mediaEdit={storyMediaEdit}
                        filter={storyFilter}
                        src={storyMedia.url}
                        isVideo={storyMedia.isVideo}
                        alt="Story preview"
                        controls={true}
                        onVideoDurationDetected={(dur) => {
                          if (dur > 0) setStoryVideoDurationHint(dur);
                        }}
                        className="w-full max-h-64"
                        stageClassName="max-h-64"
                      />
                      {storyStickersDraft.length > 0 && (
                        <StoryStickerOverlay
                          stickers={storyStickersDraft}
                          currentUser={currentUser}
                          interactive={false}
                          onRemoveSticker={(id) =>
                            setStoryStickersDraft((prev) => prev.filter((s) => s.id !== id))
                          }
                        />
                      )}
                      <button
                        type="button"
                        aria-label="Remove staged story media"
                        onClick={() => {
                          setStoryMedia(null);
                          setStoryVideoDurationHint(undefined);
                          setStoryMediaEdit(null);
                        }}
                        className="absolute top-2 right-2 z-20 w-7 h-7 rounded-full bg-red-600 text-white flex items-center justify-center text-xs shadow-md cursor-pointer"
                      >
                        <i className="fa-solid fa-xmark"></i>
                      </button>
                    </div>
                    {storyMedia.isVideo && (
                      <VideoTrimmerControl
                        src={storyMedia.url}
                        initialDurationHintSec={storyVideoDurationHint}
                        trim={storyMediaEdit?.videoTrim || null}
                        maxTrimSec={60}
                        accentColor="pink"
                        testIdPrefix="story-video"
                        onChange={(trim, detectedTotal) => {
                          if (detectedTotal) setStoryVideoDurationHint(detectedTotal);
                          setStoryMediaEdit((prev) => ({
                            transform: prev?.transform || { ...DEFAULT_MEDIA_TRANSFORM },
                            overlays: prev?.overlays || [],
                            videoTrim: trim,
                          }));
                          const clippedSec = Math.min(60, Math.max(5, Math.round(trim.endSec - trim.startSec)));
                          if (!selectedStorySong && !storyUseFullLength) {
                            setStoryDurationSec(clippedSec);
                          }
                        }}
                      />
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        data-testid="story-open-media-editor-btn"
                        onClick={() => setShowStoryMediaStudio(true)}
                        className="flex-1 py-2 px-3 rounded-xl bg-gradient-to-r from-pink-600 to-purple-600 hover:opacity-95 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-sm cursor-pointer"
                      >
                        <i className="fa-solid fa-sliders"></i>
                        <span>Edit · Effects · Crop · Tilt · Hide Portion</span>
                      </button>
                      {storyMediaEdit && (
                        <button
                          type="button"
                          onClick={() => setStoryMediaEdit(null)}
                          className="px-3 py-2 rounded-xl bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 text-xs font-semibold cursor-pointer"
                        >
                          Reset
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Story Photo & Video Filter Selection UI (Grayscale, Sepia, Vibrant, etc.) */}
              <MediaFilterSelector
                selectedFilter={storyFilter}
                onSelectFilter={setStoryFilter}
                mediaUrl={storyMedia?.url}
                isVideo={Boolean(storyMedia?.isVideo)}
                testIdPrefix="story"
                accentColor="pink"
              />

              {/* Audience Selector */}
              <div>
                <label className="block text-xs font-semibold text-gray-400 mb-1">
                  Story Audience
                </label>
                <select
                  value={storyAudience}
                  onChange={(e) => setStoryAudience(e.target.value as any)}
                  className="w-full px-4 py-2.5 text-xs rounded-xl bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-gray-100 focus:outline-none"
                >
                  <option value="followers">Followers Only (Approved followers can see)</option>
                  <option value="public">Public (Everyone on NOVA)</option>
                </select>
              </div>

              {/* Story Duration Selector (15s, 30s, 60s, or Full Song / Full Video) */}
              <div>
                <label className="block text-xs font-semibold uppercase text-gray-400 mb-1.5">
                  Story Play Duration
                </label>
                <div className="grid grid-cols-4 gap-2">
                  {[15, 30, 60].map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => {
                        setStoryUseFullLength(false);
                        setStoryDurationSec(sec);
                        if (selectedStorySong) {
                          const total = selectedStorySong.totalDuration || selectedStorySong.duration || sec;
                          const start = selectedStorySong.snippetStart ?? selectedStorySong.startTime ?? 0;
                          setSelectedStorySong({
                            ...selectedStorySong,
                            duration: Math.min(total, sec),
                            snippetEnd: Math.min(total, start + sec),
                            isFullSong: false
                          });
                        }
                      }}
                      className={`py-2 px-2 rounded-xl text-xs font-bold border transition-all flex items-center justify-center gap-1 cursor-pointer ${
                        !storyUseFullLength && storyDurationSec === sec
                          ? 'bg-pink-600 text-white border-pink-500 shadow-md shadow-pink-600/25'
                          : 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-700 hover:border-pink-500/40'
                      }`}
                    >
                      <span>{sec}s</span>
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      const fullDur = selectedStorySong
                        ? Math.max(15, Math.floor(selectedStorySong.totalDuration || selectedStorySong.duration || 180))
                        : 180;
                      setStoryUseFullLength(true);
                      setStoryDurationSec(fullDur);
                      if (selectedStorySong) {
                        setSelectedStorySong({
                          ...selectedStorySong,
                          startTime: 0,
                          snippetStart: 0,
                          snippetEnd: fullDur,
                          duration: fullDur,
                          totalDuration: fullDur,
                          isFullSong: true
                        });
                      }
                    }}
                    className={`py-2 px-2 rounded-xl text-xs font-bold border transition-all flex items-center justify-center gap-1 cursor-pointer ${
                      storyUseFullLength
                        ? 'bg-emerald-600 text-white border-emerald-500 shadow-md shadow-emerald-600/25'
                        : 'bg-gray-50 dark:bg-gray-800 text-emerald-500 border-gray-200 dark:border-gray-700 hover:border-emerald-500/40'
                    }`}
                  >
                    <span>Full</span>
                  </button>
                </div>
              </div>

              {/* Music Selection for Story (Single or Multi-Song Timeline) */}
              <div className="space-y-2.5">
                <label className="block text-xs font-semibold uppercase text-gray-400 flex items-center justify-between">
                  <span>Story Background Music</span>
                  {(selectedStorySong || storySongSegments.length > 0) && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedStorySong(null);
                        setStorySongSegments([]);
                      }}
                      className="text-red-400 text-[10px] font-bold cursor-pointer"
                    >
                      Remove
                    </button>
                  )}
                </label>

                {storySongSegments.length === 0 && (
                  selectedStorySong ? (
                    <div className="p-2.5 rounded-2xl bg-pink-500/10 border border-pink-500/30 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="w-10 h-10 rounded-xl overflow-hidden bg-gradient-to-br from-pink-600 to-purple-600 text-white flex items-center justify-center text-xs flex-shrink-0 ring-1 ring-white/15">
                          {selectedStorySong.coverUrl || selectedStorySong.cover ? (
                            <img
                              src={selectedStorySong.coverUrl || selectedStorySong.cover}
                              alt={selectedStorySong.title}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <i className="fa-solid fa-music"></i>
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-gray-900 dark:text-white truncate">
                            {selectedStorySong.title}
                          </p>
                          <p className="text-[10px] text-pink-400 truncate">
                            {selectedStorySong.artist} • {formatAttachedSongLabel(selectedStorySong)}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowStoryMusicModal(true)}
                        className="text-[10px] font-bold px-2.5 py-1 rounded-lg bg-pink-600 text-white flex-shrink-0 cursor-pointer"
                      >
                        Change / Trim
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setShowStoryMusicModal(true)}
                      className="w-full py-2.5 px-3 rounded-2xl border border-dashed border-pink-500/40 bg-pink-500/5 hover:bg-pink-500/10 text-pink-500 text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer"
                    >
                      <i className="fa-solid fa-music"></i>
                      <span>Add Music &amp; Choose Song Part</span>
                    </button>
                  )
                )}

                <MultiSongTimelineEditor
                  segments={storySongSegments}
                  singleSong={selectedStorySong}
                  timelineDurationSec={
                    storyMedia?.isVideo && storyMediaEdit?.videoTrim
                      ? Math.max(5, Math.round(storyMediaEdit.videoTrim.endSec - storyMediaEdit.videoTrim.startSec))
                      : Math.max(15, getSongSegmentsMaxEndSec(storySongSegments) || storyDurationSec)
                  }
                  maxTimelineSec={storyUseFullLength ? 180 : 60}
                  accentColor="pink"
                  testIdPrefix="story-multi-song"
                  onChangeSegments={setStorySongSegments}
                  onChangeSingleSong={setSelectedStorySong}
                  onOpenSingleSongModal={() => setShowStoryMusicModal(true)}
                />
                {storySongSegments.length > 0 && (
                  <p className="text-[10px] text-pink-400 font-semibold">
                    {formatMultiSongSummary(storySongSegments)}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-400 mb-1">Caption &amp; Caption Effect</label>
                <input
                  type="text"
                  value={storyCaption}
                  onChange={(e) => setStoryCaption(e.target.value)}
                  placeholder="Capturing moments ✨"
                  className="w-full px-4 py-2 text-sm rounded-xl bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white focus:outline-none"
                />
                <div className="flex gap-1.5 overflow-x-auto pt-2 pb-1 no-scrollbar">
                  {CAPTION_EFFECTS.map((ce) => (
                    <button
                      key={ce.id}
                      type="button"
                      data-testid={`story-caption-effect-${ce.id}`}
                      onClick={() => setStoryCaptionEffect(ce.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold flex-shrink-0 cursor-pointer border ${
                        storyCaptionEffect === ce.id
                          ? 'bg-pink-600 text-white border-pink-500'
                          : 'bg-gray-100 dark:bg-gray-800 text-gray-500 border-gray-200 dark:border-gray-700'
                      }`}
                    >
                      <span className={`px-1.5 py-0.5 rounded text-[10px] border ${ce.swatchClass}`}>{ce.label}</span>
                    </button>
                  ))}
                </div>
                {storyCaption.trim() && storyCaptionEffect !== 'classic' && (
                  <div className="mt-1.5 p-2 rounded-xl bg-black text-white text-center">
                    <span className={`text-xs ${getCaptionEffectClass(storyCaptionEffect)}`}>{storyCaption}</span>
                  </div>
                )}
              </div>

              {/* Interactive Story Stickers Drawer & Close Friends (Screenshots #3, #5, #6) */}
              <div className="space-y-2 rounded-2xl bg-zinc-50 dark:bg-zinc-800/50 border border-zinc-200 dark:border-zinc-700/70 p-3">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    data-testid="story-toggle-stickers-btn"
                    onClick={() => setShowStickerDrawer((v) => !v)}
                    className="text-xs font-bold text-zinc-900 dark:text-white flex items-center gap-1.5 cursor-pointer"
                  >
                    <i className="fa-solid fa-face-smile-wink text-amber-500"></i>
                    <span>Interactive Stickers ({storyStickersDraft.length})</span>
                    <i className={`fa-solid fa-chevron-${showStickerDrawer ? 'up' : 'down'} text-[10px] text-zinc-400`}></i>
                  </button>
                  <button
                    type="button"
                    onClick={() => setStoryIsCloseFriends((v) => !v)}
                    className={`px-2.5 py-1 rounded-full text-[10px] font-bold flex items-center gap-1 transition-colors cursor-pointer ${
                      storyIsCloseFriends
                        ? 'bg-emerald-500 text-white shadow-sm'
                        : 'bg-zinc-200 dark:bg-zinc-700 text-zinc-600 dark:text-zinc-300'
                    }`}
                  >
                    <i className="fa-solid fa-star text-[9px]"></i>
                    <span>{storyIsCloseFriends ? 'Close Friends' : 'Your Story'}</span>
                  </button>
                </div>

                {showStickerDrawer && (
                  <div className="space-y-2.5 pt-2 border-t border-zinc-200 dark:border-zinc-700/70">
                    <div className="grid grid-cols-3 gap-1.5">
                      {STICKER_DRAWER_ITEMS.map((item) => (
                        <button
                          key={item.kind}
                          type="button"
                          onClick={() => {
                            setStickerKindDraft(item.kind);
                            setStickerLabelDraft(item.defaultLabel);
                          }}
                          className={`px-2 py-1.5 rounded-xl text-[10px] font-extrabold transition-all cursor-pointer border ${
                            stickerKindDraft === item.kind
                              ? `bg-gradient-to-r ${item.accent} text-white border-transparent shadow-sm`
                              : 'bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 border-zinc-200 dark:border-zinc-700'
                          }`}
                        >
                          {item.badgeText}
                        </button>
                      ))}
                    </div>

                    <input
                      type="text"
                      value={stickerLabelDraft}
                      onChange={(e) => setStickerLabelDraft(e.target.value)}
                      placeholder="Sticker prompt or text..."
                      className="w-full rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 px-3 py-1.5 text-xs text-zinc-900 dark:text-white"
                    />

                    {(stickerKindDraft === 'poll' || stickerKindDraft === 'quiz') && (
                      <div className={`grid gap-1.5 ${stickerKindDraft === 'quiz' ? 'grid-cols-3' : 'grid-cols-2'}`}>
                        <input
                          type="text"
                          value={stickerOptA}
                          onChange={(e) => setStickerOptA(e.target.value)}
                          placeholder="Option A"
                          className="rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 px-2 py-1 text-[11px] text-zinc-900 dark:text-white"
                        />
                        <input
                          type="text"
                          value={stickerOptB}
                          onChange={(e) => setStickerOptB(e.target.value)}
                          placeholder="Option B"
                          className="rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 px-2 py-1 text-[11px] text-zinc-900 dark:text-white"
                        />
                        {stickerKindDraft === 'quiz' && (
                          <input
                            type="text"
                            value={stickerOptC}
                            onChange={(e) => setStickerOptC(e.target.value)}
                            placeholder="Option C"
                            className="rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 px-2 py-1 text-[11px] text-zinc-900 dark:text-white"
                          />
                        )}
                      </div>
                    )}

                    {stickerKindDraft === 'quiz' && (
                      <div className="flex items-center gap-1.5 text-[10px] text-zinc-500">
                        <span>Correct:</span>
                        {[0, 1, 2].map((i) => (
                          <button
                            key={i}
                            type="button"
                            onClick={() => setStickerCorrectIdx(i)}
                            className={`px-2 py-0.5 rounded font-bold cursor-pointer ${
                              stickerCorrectIdx === i ? 'bg-emerald-500 text-white' : 'bg-zinc-200 dark:bg-zinc-700 text-zinc-700 dark:text-zinc-200'
                            }`}
                          >
                            {['A', 'B', 'C'][i]}
                          </button>
                        ))}
                      </div>
                    )}

                    {stickerKindDraft === 'countdown' && (
                      <div className="flex items-center gap-2 text-[11px] text-zinc-600 dark:text-zinc-300">
                        <span>Ends in (hours):</span>
                        <input
                          type="number"
                          min={1}
                          max={99}
                          value={stickerHours}
                          onChange={(e) => setStickerHours(Math.max(1, Math.min(99, Number(e.target.value) || 1)))}
                          className="w-16 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 px-2 py-1 text-xs"
                        />
                      </div>
                    )}

                    {stickerKindDraft === 'link' && (
                      <input
                        type="url"
                        value={stickerLinkUrl}
                        onChange={(e) => setStickerLinkUrl(e.target.value)}
                        placeholder="https://..."
                        className="w-full rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 px-3 py-1.5 text-xs text-zinc-900 dark:text-white"
                      />
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        const draft = attachStickerDraft(
                          storyStickersDraft,
                          stickerKindDraft,
                          stickerLabelDraft,
                          {
                            options: stickerKindDraft === 'quiz' ? [stickerOptA, stickerOptB, stickerOptC] : [stickerOptA, stickerOptB],
                            correctIndex: stickerCorrectIdx,
                            hoursFromNow: stickerHours,
                            linkUrl: stickerLinkUrl
                          }
                        );
                        setStoryStickersDraft((prev) => [...prev.slice(0, 2), draft]);
                        setStickerLabelDraft('');
                        onShowToast(`${stickerKindDraft.toUpperCase()} sticker added!`, 'success');
                      }}
                      className="w-full py-1.5 rounded-xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 text-xs font-bold cursor-pointer"
                    >
                      + Add Sticker to Story
                    </button>
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={storyUploading || !storyMedia}
                className={`w-full py-3 rounded-xl text-white font-semibold text-sm shadow-md hover:opacity-95 transition-opacity disabled:opacity-60 ${
                  storyIsCloseFriends
                    ? 'bg-gradient-to-r from-emerald-500 to-teal-600'
                    : 'bg-gradient-to-r from-pink-600 to-purple-600'
                }`}
              >
                {storyUploading ? 'Publishing...' : storyIsCloseFriends ? 'Share to Close Friends' : 'Publish Story'}
              </button>
            </form>
          </div>
        </div>
      )}

      {showNoteModal && (
        <NoteBubbleModal
          currentUser={currentUser}
          existingNote={activeNotes[currentUser.uid] || null}
          onClose={() => setShowNoteModal(false)}
          onUpdated={setActiveNotes}
          onShowToast={onShowToast}
        />
      )}

      {/* EDIT POST MODAL */}
      {editingPost && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="relative w-full max-w-md bg-white dark:bg-gray-900 rounded-3xl border border-gray-200 dark:border-gray-800 shadow-2xl p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100 dark:border-gray-800 mb-4">
              <h3 className="font-bold text-base font-display text-gray-900 dark:text-white">
                Edit Post
              </h3>
              <button
                type="button"
                onClick={() => {
                  setEditingPost(null);
                  setShowEditPostMediaStudio(false);
                }}
                className="text-gray-400 hover:text-white"
              >
                <i className="fa-solid fa-xmark text-lg"></i>
              </button>
            </div>
            <form onSubmit={handleSaveEditPost} className="space-y-3.5">
              {editingPost.mediaUrl && (
                <div className="space-y-2">
                  <div className="rounded-2xl overflow-hidden bg-black max-h-44 flex items-center justify-center border border-zinc-800">
                    <EditedMediaStage
                      compact
                      mediaEdit={editPostMediaEdit}
                      filter={editPostFilter}
                      src={editingPost.mediaUrl}
                      isVideo={editingPost.isVideo}
                      controls={false}
                      muted
                      className="w-full max-h-44"
                      stageClassName="max-h-44"
                    />
                  </div>
                  <button
                    type="button"
                    data-testid="edit-post-open-media-editor-btn"
                    onClick={() => setShowEditPostMediaStudio(true)}
                    className="w-full py-2 px-3 rounded-xl bg-gradient-to-r from-purple-600 to-pink-600 hover:opacity-95 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <i className="fa-solid fa-sliders"></i>
                    <span>Edit · Effects · Crop · Tilt · Hide Portion</span>
                  </button>
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-gray-400 mb-1">Caption &amp; Effect</label>
                <textarea
                  rows={3}
                  value={editCaption}
                  onChange={(e) => setEditCaption(e.target.value)}
                  className="w-full p-3 rounded-xl bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white text-sm focus:outline-none"
                />
                <div className="flex gap-1.5 overflow-x-auto pt-1.5 no-scrollbar">
                  {CAPTION_EFFECTS.map((ce) => (
                    <button
                      key={ce.id}
                      type="button"
                      onClick={() => setEditPostCaptionEffect(ce.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold flex-shrink-0 cursor-pointer border ${
                        editPostCaptionEffect === ce.id
                          ? 'bg-purple-600 text-white border-purple-500'
                          : 'bg-gray-100 dark:bg-gray-800 text-gray-500 border-gray-200 dark:border-gray-700'
                      }`}
                    >
                      {ce.label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-400 mb-1">Location</label>
                <input
                  type="text"
                  value={editLocation}
                  onChange={(e) => setEditLocation(e.target.value)}
                  className="w-full px-4 py-2 rounded-xl bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white text-sm focus:outline-none"
                />
              </div>
              <button
                type="submit"
                className="w-full py-3 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-semibold text-sm transition-colors"
              >
                Save Changes
              </button>
            </form>
          </div>
        </div>
      )}

      {/* IN-APP POST DELETION CONFIRMATION MODAL */}
      {postToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="relative w-full max-w-sm bg-white dark:bg-gray-900 rounded-3xl border border-red-500/20 shadow-2xl p-6 text-center animate-in fade-in zoom-in-95 duration-150">
            <div className="w-14 h-14 mx-auto mb-4 rounded-2xl bg-red-500/10 text-red-500 flex items-center justify-center text-2xl">
              <i className="fa-solid fa-trash-can"></i>
            </div>
            <h3 className="font-bold text-lg text-gray-900 dark:text-white mb-2">
              Delete Post Permanently?
            </h3>
            <p className="text-xs text-gray-500 dark:text-gray-400 mb-6 leading-relaxed">
              This post will be permanently deleted from the feed and cannot be recovered.
            </p>
            <div className="flex gap-2.5">
              <button
                type="button"
                onClick={() => setPostToDelete(null)}
                disabled={isDeletingPost}
                className="flex-1 py-2.5 rounded-xl border border-gray-200 dark:border-gray-700 text-xs font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmDeletePost}
                disabled={isDeletingPost}
                className="flex-1 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-xs font-semibold text-white shadow-lg shadow-red-500/25 transition-all flex items-center justify-center gap-1.5"
              >
                {isDeletingPost ? (
                  <>
                    <i className="fa-solid fa-spinner fa-spin text-xs"></i>
                    <span>Deleting...</span>
                  </>
                ) : (
                  <span>Delete Post</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ENHANCED POST ACTIVITY MODAL */}
      {activeActivityPost && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="relative w-full max-w-md bg-white dark:bg-gray-900 rounded-3xl border border-gray-200 dark:border-gray-800 shadow-2xl p-6 max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100 dark:border-gray-800 mb-3">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-purple-500/10 text-purple-500 flex items-center justify-center text-sm">
                  <i className="fa-solid fa-chart-simple"></i>
                </div>
                <div>
                  <h3 className="font-bold text-sm text-gray-900 dark:text-white leading-tight">
                    Post Insights & Activity
                  </h3>
                  <p className="text-[11px] text-gray-500">
                    Live community engagement metrics
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveActivityPost(null)}
                className="w-8 h-8 rounded-xl bg-gray-100 dark:bg-gray-800 text-gray-400 hover:text-white flex items-center justify-center transition-colors"
              >
                <i className="fa-solid fa-xmark text-sm"></i>
              </button>
            </div>

            {/* Tabs */}
            <div className="flex items-center gap-1.5 p-1 bg-gray-100 dark:bg-gray-800/60 rounded-xl mb-4">
              <button
                type="button"
                onClick={() => setActivityTab('likes')}
                className={`flex-1 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center justify-center gap-1.5 ${
                  activityTab === 'likes'
                    ? 'bg-white dark:bg-gray-900 text-pink-500 shadow-sm'
                    : 'text-gray-500 hover:text-gray-900 dark:hover:text-white'
                }`}
              >
                <i className="fa-solid fa-heart text-xs"></i>
                <span>Likes ({(activeActivityPost.likes || []).length})</span>
              </button>
              <button
                type="button"
                onClick={() => setActivityTab('comments')}
                className={`flex-1 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center justify-center gap-1.5 ${
                  activityTab === 'comments'
                    ? 'bg-white dark:bg-gray-900 text-purple-500 shadow-sm'
                    : 'text-gray-500 hover:text-gray-900 dark:hover:text-white'
                }`}
              >
                <i className="fa-solid fa-comment text-xs"></i>
                <span>Comments ({(activeActivityPost.comments || []).length})</span>
              </button>
              <button
                type="button"
                onClick={() => setActivityTab('shares')}
                className={`flex-1 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center justify-center gap-1.5 ${
                  activityTab === 'shares'
                    ? 'bg-white dark:bg-gray-900 text-emerald-500 shadow-sm'
                    : 'text-gray-500 hover:text-gray-900 dark:hover:text-white'
                }`}
              >
                <i className="fa-solid fa-paper-plane text-xs"></i>
                <span>Shares ({(activeActivityPost.shares || []).length})</span>
              </button>
            </div>

            {/* Tab Body */}
            <div className="flex-1 overflow-y-auto no-scrollbar space-y-2.5 min-h-[160px] max-h-72">
              {activityTab === 'likes' && (
                <div>
                  {loadingLikers ? (
                    <div className="py-8 text-center text-xs text-gray-500 flex items-center justify-center gap-2">
                      <i className="fa-solid fa-spinner fa-spin text-purple-500"></i>
                      <span>Loading people who liked this post...</span>
                    </div>
                  ) : likersList.length === 0 ? (
                    <div className="py-8 text-center">
                      <div className="w-10 h-10 rounded-2xl bg-pink-500/10 text-pink-500 flex items-center justify-center mx-auto mb-2 text-base">
                        <i className="fa-regular fa-heart"></i>
                      </div>
                      <p className="text-xs text-gray-400">No likes yet. Be the first!</p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {likersList.map((liker) => (
                        <div
                          key={liker.uid}
                          className="flex items-center justify-between p-2.5 rounded-2xl bg-gray-50 dark:bg-gray-800/40 border border-gray-100 dark:border-gray-800/60 hover:border-purple-500/30 transition-all"
                        >
                          <div
                            onClick={() => {
                              setActiveActivityPost(null);
                              onViewProfile(liker.uid);
                            }}
                            className="flex items-center gap-3 cursor-pointer group"
                          >
                            <img
                              src={liker.avatar || DEFAULT_HUMAN_AVATAR}
                              alt={liker.fullName}
                              className="w-9 h-9 rounded-full object-cover border border-zinc-200 dark:border-zinc-700"
                            />
                            <div>
                              <h5 className="text-xs font-bold text-gray-900 dark:text-white group-hover:text-purple-400 transition-colors">
                                {liker.fullName}
                              </h5>
                              <p className="text-[11px] text-gray-500">@{liker.username}</p>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setActiveActivityPost(null);
                              onViewProfile(liker.uid);
                            }}
                            className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-purple-500/10 text-purple-500 hover:bg-purple-600 hover:text-white transition-colors"
                          >
                            View
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {activityTab === 'comments' && (
                <div>
                  {(activeActivityPost.comments || []).length === 0 ? (
                    <div className="py-8 text-center">
                      <div className="w-10 h-10 rounded-2xl bg-purple-500/10 text-purple-500 flex items-center justify-center mx-auto mb-2 text-base">
                        <i className="fa-regular fa-comment"></i>
                      </div>
                      <p className="text-xs text-gray-400">No comments yet</p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {(activeActivityPost.comments || []).map((c) => (
                        <div
                          key={c.id}
                          className="p-2.5 rounded-2xl bg-gray-50 dark:bg-gray-800/40 border border-gray-100 dark:border-gray-800/60"
                        >
                          <div className="flex items-center justify-between mb-1">
                            <span className="text-xs font-bold text-purple-400">
                              @{c.authorUsername}
                            </span>
                            <span className="text-[10px] text-gray-400">
                              {new Date(c.timestamp).toLocaleDateString()}
                            </span>
                          </div>
                          <p className="text-xs text-gray-800 dark:text-gray-200">{c.text}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {activityTab === 'shares' && (
                <div className="py-4 text-center space-y-4">
                  <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 text-emerald-500 flex items-center justify-center mx-auto text-xl">
                    <i className="fa-solid fa-paper-plane"></i>
                  </div>
                  <div>
                    <h4 className="text-2xl font-bold text-gray-900 dark:text-white font-display">
                      {(activeActivityPost.shares || []).length}
                    </h4>
                    <p className="text-xs text-gray-500">Total Shares across NOVA</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const postToShare = activeActivityPost;
                      setActiveActivityPost(null);
                      handleShare(postToShare);
                    }}
                    className="w-full py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-semibold text-xs transition-colors flex items-center justify-center gap-2"
                  >
                    <i className="fa-regular fa-paper-plane"></i>
                    <span>Send to NOVA Friends / Share</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* POST VIEWERS MODAL (Shows who watched post, view count, and duration in seconds) */}
      {activeViewersPost && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-fade-in">
          <div className="relative w-full max-w-md bg-white dark:bg-gray-900 rounded-3xl border border-pink-500/30 p-6 shadow-2xl max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100 dark:border-gray-800">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-pink-500/20 text-pink-500 flex items-center justify-center text-sm">
                  <i className="fa-solid fa-eye"></i>
                </div>
                <div>
                  <h3 className="font-bold text-sm text-gray-900 dark:text-white">
                    Post Viewers Insights
                  </h3>
                  <p className="text-[10px] text-gray-400">
                    {(activeViewersPost.viewers || []).length} registered members watched this post
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveViewersPost(null)}
                className="w-7 h-7 rounded-full bg-gray-100 dark:bg-gray-800 text-gray-400 hover:text-white flex items-center justify-center text-xs"
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>

            <div className="overflow-y-auto flex-1 mt-4 space-y-2.5 pr-1 no-scrollbar min-h-[160px]">
              {(activeViewersPost.viewers || []).length === 0 ? (
                <div className="text-center py-10 text-gray-400">
                  <i className="fa-solid fa-eye-slash text-2xl text-gray-500 mb-2 block"></i>
                  <p className="text-xs font-semibold text-gray-300">No views recorded yet</p>
                  <p className="text-[10px] text-gray-500 mt-0.5">
                    When users scroll past or interact with your post, their view metrics will show here.
                  </p>
                </div>
              ) : (
                (activeViewersPost.viewers || []).map((viewer) => (
                  <div
                    key={viewer.viewerId}
                    className="flex items-center justify-between p-2.5 rounded-2xl bg-gray-50 dark:bg-gray-800/60 border border-gray-200 dark:border-gray-700/60"
                  >
                    <div className="flex items-center gap-2.5">
                      <img
                        src={viewer.viewerAvatar}
                        alt={viewer.viewerName}
                        className="w-9 h-9 rounded-full object-cover ring-1 ring-purple-500/40"
                      />
                      <div>
                        <p className="text-xs font-bold text-gray-900 dark:text-white leading-tight">
                          {viewer.viewerName}
                        </p>
                        <p className="text-[10px] text-purple-400 font-medium">
                          @{viewer.viewerUsername}
                        </p>
                        <p className="text-[9px] text-gray-500 dark:text-gray-400 mt-0.5 flex items-center gap-1.5 font-medium">
                          <span className="text-pink-500 font-semibold"><i className="fa-solid fa-clock-rotate-left"></i> Watched {viewer.durationSeconds || 4}s</span>
                          <span>•</span>
                          <span className="text-purple-400 font-semibold"><i className="fa-solid fa-repeat"></i> Viewed {viewer.viewCount || 1} time{(viewer.viewCount || 1) > 1 ? 's' : ''}</span>
                        </p>
                      </div>
                    </div>
                    <span className="text-[10px] text-gray-400 font-medium">
                      {new Date(viewer.viewedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                ))
              )}
            </div>

            <div className="pt-3 border-t border-gray-100 dark:border-gray-800 flex justify-end">
              <button
                type="button"
                onClick={() => setActiveViewersPost(null)}
                className="px-4 py-1.5 rounded-xl bg-gray-100 dark:bg-gray-800 text-xs font-semibold text-gray-700 dark:text-gray-200"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* STORY MUSIC SELECTOR MODAL */}
      {showStoryMusicModal && (
        <MusicSelectorModal
          isOpen={showStoryMusicModal}
          initialDuration={storyDurationSec}
          initialIsFullSong={storyUseFullLength}
          currentSong={selectedStorySong}
          onClose={() => setShowStoryMusicModal(false)}
          onSelectMusic={(track) => {
            if (!track) {
              setSelectedStorySong(null);
              setStoryUseFullLength(false);
              setShowStoryMusicModal(false);
              return;
            }
            const normalized = normalizeAttachedSongPayload(track);
            if (!normalized) return;
            setStoryDurationSec(normalized.duration);
            setStoryUseFullLength(normalized.isFullSong);
            setSelectedStorySong(normalized as any);
            setShowStoryMusicModal(false);
            onShowToast(
              `Attached "${normalized.title}" (${formatAttachedSongLabel(normalized)}) to Story!`,
              'success'
            );
          }}
        />
      )}
      {/* IN-APP SHARE SHEET (Followers / Following / Search + Other Mobile Apps) */}
      <ShareContentModal
        isOpen={!!shareContent}
        onClose={() => setShareContent(null)}
        currentUser={currentUser}
        content={shareContent}
        onShared={() => {
          if (shareContent?.type === 'post') {
            const target = posts.find((p) => p.id === shareContent.id);
            if (target && !(target.shares || []).includes(currentUser.uid)) {
              onPostUpdated({ ...target, shares: [...(target.shares || []), currentUser.uid] });
            }
          }
        }}
        onShowToast={onShowToast}
      />

      {/* DEDICATED POST COMMENTS DRAWER / MODAL (Opened only when user taps Comment) */}
      {activeCommentsPost && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/80 backdrop-blur-sm"
          data-testid="post-comments-modal"
          onClick={() => setActiveCommentsPostId(null)}
        >
          <div
            className="w-full sm:max-w-md bg-white dark:bg-[#121318] rounded-t-3xl sm:rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-2xl p-5 max-h-[82vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-zinc-100 dark:border-zinc-800">
              <div className="min-w-0">
                <h3 className="font-bold text-sm text-zinc-950 dark:text-white flex items-center gap-2">
                  <i className="fa-regular fa-comment text-purple-500"></i>
                  <span>Comments ({(activeCommentsPost.comments || []).length})</span>
                </h3>
                <p className="text-[11px] text-zinc-500 truncate">
                  Post by @{activeCommentsPost.authorUsername}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close comments"
                onClick={() => setActiveCommentsPostId(null)}
                className="w-8 h-8 rounded-full bg-zinc-100 dark:bg-zinc-800 text-zinc-500 hover:text-zinc-900 dark:hover:text-white flex items-center justify-center text-xs cursor-pointer"
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>

            <div className="overflow-y-auto flex-1 py-3 space-y-2.5 min-h-[180px] no-scrollbar">
              {(activeCommentsPost.comments || []).length === 0 ? (
                <div className="text-center py-10 text-zinc-400">
                  <i className="fa-regular fa-comments text-2xl text-purple-400 mb-2 block"></i>
                  <p className="text-xs font-semibold text-zinc-600 dark:text-zinc-300">No comments yet</p>
                  <p className="text-[11px] text-zinc-500 mt-0.5">
                    Be the first to share your thoughts below.
                  </p>
                </div>
              ) : (
                (activeCommentsPost.comments || []).map((comment) => {
                  const perms = canModifyComment({
                    commentAuthorId: comment.authorId,
                    postAuthorId: activeCommentsPost.authorId,
                    viewerUid: currentUser.uid,
                    viewerRole: currentUser.role
                  });
                  const isEditingThis = editingCommentId === comment.id;

                  return (
                    <div
                      key={comment.id}
                      data-testid={`comment-item-${comment.id}`}
                      className="p-2.5 rounded-xl bg-zinc-50 dark:bg-[#191B22] border border-zinc-200 dark:border-zinc-800/80 text-xs space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-bold text-purple-500 truncate">@{comment.authorUsername}</span>
                          {comment.editedAt && (
                            <span className="text-[9px] text-zinc-400 italic">(edited)</span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 flex-shrink-0">
                          <span className="text-[10px] text-zinc-400">
                            {new Date(comment.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                          {perms.canEdit && !isEditingThis && (
                            <button
                              type="button"
                              data-testid={`edit-comment-${comment.id}`}
                              aria-label={`Edit comment by @${comment.authorUsername}`}
                              onClick={() => {
                                setEditingCommentId(comment.id);
                                setEditingCommentText(comment.text);
                              }}
                              className="px-1.5 py-0.5 rounded bg-zinc-200 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 hover:bg-purple-600 hover:text-white text-[10px] font-semibold cursor-pointer"
                            >
                              Edit
                            </button>
                          )}
                          {perms.canDelete && !isEditingThis && (
                            <button
                              type="button"
                              data-testid={`delete-comment-${comment.id}`}
                              aria-label={`Delete comment by @${comment.authorUsername}`}
                              disabled={deletingCommentId === comment.id}
                              onClick={() => handleDeleteComment(activeCommentsPost.id, comment.id)}
                              className="px-1.5 py-0.5 rounded bg-red-500/10 text-red-500 hover:bg-red-600 hover:text-white text-[10px] font-semibold cursor-pointer disabled:opacity-50"
                            >
                              {deletingCommentId === comment.id ? '...' : 'Delete'}
                            </button>
                          )}
                        </div>
                      </div>

                      {isEditingThis ? (
                        <div className="flex items-center gap-1.5 pt-0.5">
                          <input
                            type="text"
                            data-testid={`edit-comment-input-${comment.id}`}
                            value={editingCommentText}
                            onChange={(e) => setEditingCommentText(e.target.value)}
                            className="flex-1 py-1.5 px-2.5 text-xs rounded-lg bg-white dark:bg-zinc-900 border border-purple-500 text-zinc-900 dark:text-white focus:outline-none"
                          />
                          <button
                            type="button"
                            data-testid={`save-comment-edit-${comment.id}`}
                            disabled={savingCommentId === comment.id || !editingCommentText.trim()}
                            onClick={() => handleSaveCommentEdit(activeCommentsPost.id, comment.id)}
                            className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-[10px] font-bold cursor-pointer disabled:opacity-50"
                          >
                            {savingCommentId === comment.id ? 'Saving...' : 'Save'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingCommentId(null);
                              setEditingCommentText('');
                            }}
                            className="px-2 py-1.5 rounded-lg bg-zinc-200 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 text-[10px] font-semibold cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <p className="text-zinc-800 dark:text-zinc-200 leading-relaxed">{comment.text}</p>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            <form
              onSubmit={(e) => handleComment(activeCommentsPost.id, e)}
              className="pt-3 border-t border-zinc-100 dark:border-zinc-800 flex items-center gap-2"
            >
              <input
                type="text"
                data-testid="modal-comment-input"
                value={commentInputs[activeCommentsPost.id] || ''}
                onChange={(e) =>
                  setCommentInputs((prev) => ({ ...prev, [activeCommentsPost.id]: e.target.value }))
                }
                placeholder="Write a comment..."
                className="flex-1 py-2 px-3.5 text-xs rounded-xl bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-500"
              />
              <button
                type="submit"
                data-testid="modal-comment-submit"
                className="px-4 py-2 text-xs font-semibold bg-purple-600 hover:bg-purple-700 text-white rounded-xl shadow-sm transition-colors cursor-pointer"
              >
                Post
              </button>
            </form>
          </div>
        </div>
      )}

      {/* IN-APP STORY CAMERA STUDIO */}
      {showStoryCamera && (
        <CameraCaptureModal
          isOpen={showStoryCamera}
          mode="both"
          initialFilter={storyFilter}
          title="Story Camera"
          onClose={() => setShowStoryCamera(false)}
          onCapture={(res) => {
            setStoryMedia({ url: res.mediaUrl, isVideo: res.isVideo });
            setStoryVideoDurationHint(res.durationSec);
            setStoryMediaEdit(null);
            setStoryFilter(res.filter);
            if (res.isVideo && res.durationSec && !selectedStorySong && !storyUseFullLength) {
              setStoryDurationSec(Math.min(60, Math.max(5, res.durationSec)));
            }
            setShowStoryCamera(false);
          }}
        />
      )}

      {/* STORY MEDIA EDITOR STUDIO */}
      {showStoryMediaStudio && storyMedia && (
        <MediaEditorStudio
          isOpen={showStoryMediaStudio}
          mediaUrl={storyMedia.url}
          isVideo={storyMedia.isVideo}
          initialEdit={storyMediaEdit}
          initialFilter={storyFilter}
          title="Edit Story Photo / Video"
          onClose={() => setShowStoryMediaStudio(false)}
          onSave={({ mediaEdit, filter }) => {
            setStoryMediaEdit((prev) =>
              prev?.videoTrim
                ? {
                    transform: mediaEdit?.transform || { ...DEFAULT_MEDIA_TRANSFORM },
                    overlays: mediaEdit?.overlays || [],
                    videoTrim: prev.videoTrim,
                  }
                : mediaEdit
            );
            setStoryFilter(filter);
            setShowStoryMediaStudio(false);
          }}
        />
      )}

      {/* EDIT POST MEDIA EDITOR STUDIO */}
      {showEditPostMediaStudio && editingPost?.mediaUrl && (
        <MediaEditorStudio
          isOpen={showEditPostMediaStudio}
          mediaUrl={editingPost.mediaUrl}
          isVideo={Boolean(editingPost.isVideo)}
          initialEdit={editPostMediaEdit}
          initialFilter={editPostFilter}
          title="Edit Post Photo / Video"
          onClose={() => setShowEditPostMediaStudio(false)}
          onSave={({ mediaEdit, filter }) => {
            setEditPostMediaEdit(mediaEdit);
            setEditPostFilter(filter);
            setShowEditPostMediaStudio(false);
          }}
        />
      )}
    </section>
  );
};
