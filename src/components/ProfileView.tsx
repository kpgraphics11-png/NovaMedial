import React, { useEffect, useRef, useState } from 'react';
import { Post, ProfileNote, Reel, Story, StoryHighlight, User, FollowUserItem } from '../types/index.ts';
import { api, hashPassword } from '../services/api.ts';
import { realtime } from '../services/realtime.ts';
import {
  canChangeUsername,
  canMessageUser,
  canViewPrivateFollowLists,
  DEFAULT_AUDIO_COVER_DATA_URI,
  DEFAULT_BANNER_DATA_URI,
  extractUrlsFromText
} from '../utils/socialLogic.ts';
import { resolveProxiedMusicUrl } from '../utils/musicLibrary.ts';
import { getUserPresenceStatus } from '../utils/presence.ts';
import { EditedMediaStage } from './EditedMediaStage.tsx';
import { NoteBubbleModal } from './NoteBubbleModal.tsx';
import {
  computeCreatorDashboardStats,
  deleteHighlightForUser,
  formatCompactCount,
  getAllActiveNotes,
  getHighlightsForUser,
  getSavedPostIds,
  getSubscribedCreatorIds,
  HIGHLIGHT_PRESETS,
  saveHighlightForUser,
  setAllActiveNotesCache,
  toggleCreatorSubscription
} from '../utils/superAppFeatures.ts';

interface ProfileViewProps {
  targetUid: string;
  currentUser: User;
  allPosts?: Post[];
  allReels?: Reel[];
  allStories?: Story[];
  onOpenReel?: (reelId: string) => void;
  onUpdateCurrentUser: (updated: User) => void;
  onStartChat: (user: User) => void;
  onLogout: () => void;
  onOpenInAppUrl?: (url: string, title?: string) => void;
  onShowToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const ProfileView: React.FC<ProfileViewProps> = ({
  targetUid,
  currentUser,
  allPosts = [],
  allReels = [],
  allStories = [],
  onOpenReel,
  onUpdateCurrentUser,
  onStartChat,
  onLogout,
  onOpenInAppUrl,
  onShowToast
}) => {
  const [profileUser, setProfileUser] = useState<User | null>(null);
  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);

  // Edit Profile Modal
  const [showEditModal, setShowEditModal] = useState(false);
  const [editFullName, setEditFullName] = useState('');
  const [editBio, setEditBio] = useState('');
  const [editAvatar, setEditAvatar] = useState('');
  const [editBanner, setEditBanner] = useState('');
  const [editSaving, setEditSaving] = useState(false);

  // Account Settings Modal (Username, Password, Privacy, Danger Zone)
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'profile' | 'username' | 'security' | 'privacy' | 'danger'>('profile');
  const [deletePassword, setDeletePassword] = useState('');
  const [accountActionLoading, setAccountActionLoading] = useState(false);

  // Username change state
  const [newUsername, setNewUsername] = useState('');
  const [usernameSaving, setUsernameSaving] = useState(false);

  // Password change state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [showDeletePassword, setShowDeletePassword] = useState(false);
  const [revokeOthersOnPasswordChange, setRevokeOthersOnPasswordChange] = useState(true);

  // Two-Step Verification setup state
  const [twoStepPassInput, setTwoStepPassInput] = useState('');
  const [showTwoStepPassInput, setShowTwoStepPassInput] = useState(false);
  const [twoStepSaving, setTwoStepSaving] = useState(false);
  const [revokingOtherDevices, setRevokingOtherDevices] = useState(false);

  // Follow Requests state
  const [showRequestsModal, setShowRequestsModal] = useState(false);
  const [pendingRequests, setPendingRequests] = useState<User[]>([]);
  const [loadingRequests, setLoadingRequests] = useState(false);
  const [togglingPrivacy, setTogglingPrivacy] = useState(false);

  // Admin Ban Modal (replaces window.confirm)
  const [adminBanModalOpen, setAdminBanModalOpen] = useState(false);
  const [adminBanReason, setAdminBanReason] = useState('Terms of service violation');
  const [adminBanLoading, setAdminBanLoading] = useState(false);

  // Follow Breakdown Modal
  const [breakdownModalType, setBreakdownModalType] = useState<'followers' | 'following' | null>(null);
  const [breakdownList, setBreakdownList] = useState<FollowUserItem[]>([]);
  const [breakdownLoading, setBreakdownLoading] = useState(false);
  const [breakdownLockedReason, setBreakdownLockedReason] = useState<string | null>(null);

  // User Blocking & Blocked Accounts Management
  const [blockActionLoading, setBlockActionLoading] = useState(false);
  const [blockedProfiles, setBlockedProfiles] = useState<User[]>([]);
  const [loadingBlocked, setLoadingBlocked] = useState(false);

  // Super-App Profile State (Notes, Highlights, Tabs, Professional Dashboard, Subscriptions)
  const [profileTab, setProfileTab] = useState<'posts' | 'reels' | 'saved' | 'exclusive'>('posts');
  const [activeNotes, setActiveNotes] = useState<Record<string, ProfileNote>>(() => getAllActiveNotes());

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
  const [showNoteModal, setShowNoteModal] = useState(false);
  const [highlights, setHighlights] = useState<StoryHighlight[]>(() => getHighlightsForUser(targetUid));
  const [showNewHighlightModal, setShowNewHighlightModal] = useState(false);
  const [newHighlightTitle, setNewHighlightTitle] = useState('');
  const [newHighlightPresetIdx, setNewHighlightPresetIdx] = useState(0);
  const [showDashboardDetails, setShowDashboardDetails] = useState(false);
  const [subscribedCreators, setSubscribedCreators] = useState<string[]>(() => getSubscribedCreatorIds(currentUser.uid));
  const [noteSongPlaying, setNoteSongPlaying] = useState(false);
  const noteAudioRef = useRef<HTMLAudioElement | null>(null);

  const stopNoteAudio = () => {
    if (noteAudioRef.current) {
      try {
        noteAudioRef.current.pause();
        noteAudioRef.current.src = '';
      } catch {}
      noteAudioRef.current = null;
    }
    setNoteSongPlaying(false);
  };

  useEffect(() => {
    setHighlights(getHighlightsForUser(targetUid));
    setProfileTab('posts');
    stopNoteAudio();
    return () => {
      stopNoteAudio();
    };
  }, [targetUid]);

  const handleToggleNoteSong = (note: ProfileNote) => {
    const track = note.musicTrack;
    if (!track?.url) return;
    if (noteSongPlaying && noteAudioRef.current) {
      stopNoteAudio();
      return;
    }
    stopNoteAudio();
    const src = resolveProxiedMusicUrl(track.url, track.title, track.artist) || track.url;
    const audio = new Audio(src);
    audio.preload = 'auto';
    noteAudioRef.current = audio;
    setNoteSongPlaying(true);
    audio.onended = () => {
      if (noteAudioRef.current === audio) setNoteSongPlaying(false);
    };
    audio.onerror = () => {
      if (noteAudioRef.current === audio) {
        setNoteSongPlaying(false);
        onShowToast('Could not play note track preview', 'info');
      }
    };
    audio.play().catch(() => {
      if (noteAudioRef.current === audio) setNoteSongPlaying(false);
    });
  };

  const isSelf = currentUser && targetUid === currentUser.uid;
  const isBlockedByMe = !isSelf && (currentUser.blockedUsers || []).includes(targetUid);
  const savedPostIds = isSelf ? getSavedPostIds(currentUser.uid) : [];
  const savedPosts = isSelf ? allPosts.filter((p) => savedPostIds.includes(p.id)) : [];
  const userReels = allReels.filter((r) => r.authorId === targetUid);
  const isSubscribedToCreator = subscribedCreators.includes(targetUid);
  const dashboardStats = computeCreatorDashboardStats({
    uid: targetUid,
    posts: allPosts.length > 0 ? allPosts : posts,
    reels: allReels,
    stories: allStories
  });

  // Load target user profile
  useEffect(() => {
    const loadProfile = async () => {
      setLoading(true);
      setProfileUser(null);
      if (isBlockedByMe) {
        setLoading(false);
        return;
      }
      try {
        const data = await api.getUserProfile(targetUid, currentUser.uid);
        setProfileUser(data.user);
        setPosts(data.posts);
      } catch (err: any) {
        if (!String(err?.message || '').includes('unavailable')) {
          onShowToast(err.message || 'Could not load profile', 'error');
        }
      } finally {
        setLoading(false);
      }
    };
    loadProfile();
  }, [targetUid, isBlockedByMe, currentUser.uid]);

  useEffect(() => {
    if (!showAccountModal || settingsTab !== 'privacy') return;
    setLoadingBlocked(true);
    api.getBlockedUsers(currentUser.uid)
      .then((list) => setBlockedProfiles(list))
      .finally(() => setLoadingBlocked(false));
  }, [showAccountModal, settingsTab, currentUser.uid, (currentUser.blockedUsers || []).length]);

  const handleToggleBlock = async (uidToToggle: string, shouldBlock: boolean) => {
    if (blockActionLoading) return;
    setBlockActionLoading(true);
    try {
      const res = await api.toggleBlockUser(currentUser.uid, uidToToggle, shouldBlock);
      if (res.user) {
        onUpdateCurrentUser(res.user);
      }
      if (!shouldBlock) {
        setBlockedProfiles((prev) => prev.filter((u) => u.uid !== uidToToggle));
      } else if (uidToToggle === targetUid) {
        setProfileUser(null);
      }
      onShowToast(res.message, shouldBlock ? 'info' : 'success');
    } catch (err: any) {
      onShowToast(err?.message || 'Could not update block setting', 'error');
    } finally {
      setBlockActionLoading(false);
    }
  };

  // Open Edit Profile
  const handleOpenEdit = () => {
    if (!profileUser) return;
    setEditFullName(profileUser.fullName);
    setEditBio(profileUser.bio || '');
    setEditAvatar(profileUser.avatar);
    setEditBanner(profileUser.banner || DEFAULT_BANNER_DATA_URI);
    setShowEditModal(true);
  };

  // Image Upload helpers for Avatar & Background Banner
  const handleAvatarFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setEditAvatar(reader.result as string);
    };
    reader.readAsDataURL(file);
  };

  const handleBannerFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setEditBanner(reader.result as string);
    };
    reader.readAsDataURL(file);
  };

  // Save Edit Profile
  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setEditSaving(true);
    try {
      const res = await api.updateProfile({
        uid: currentUser.uid,
        fullName: editFullName.trim(),
        bio: editBio.trim(),
        avatar: editAvatar,
        banner: editBanner
      });
      setProfileUser(res.user);
      onUpdateCurrentUser(res.user);
      setShowEditModal(false);
      onShowToast('Profile & background updated!', 'success');
    } catch {
      onShowToast('Failed to update profile', 'error');
    } finally {
      setEditSaving(false);
    }
  };

  // Follow / Unfollow / Request
  const handleToggleFollow = async () => {
    if (!profileUser || isSelf) return;
    const isFollowing = (currentUser.following || []).includes(profileUser.uid);
    const isRequested = (profileUser.requested || []).includes(currentUser.uid);
    try {
      const action = isFollowing ? 'unfollow' : (isRequested ? 'cancel_request' : undefined);
      const res = await api.followUser(currentUser.uid, profileUser.uid, action);
      onUpdateCurrentUser(res.currentUser);
      setProfileUser(res.targetUser);
      if (isFollowing) {
        onShowToast(`Unfollowed @${profileUser.username}`, 'info');
      } else if (isRequested) {
        onShowToast(`Cancelled follow request to @${profileUser.username}`, 'info');
      } else if (profileUser.isPrivate) {
        onShowToast(`Follow request sent to @${profileUser.username} 🔔`, 'success');
      } else {
        onShowToast(`Now following @${profileUser.username}!`, 'success');
      }
    } catch {
      onShowToast('Action failed', 'error');
    }
  };

  // Load Pending Follow Requests for Self
  const loadPendingRequests = async () => {
    setLoadingRequests(true);
    try {
      const list = await api.getPendingFollowRequests(currentUser.uid);
      setPendingRequests(list);
    } catch {
      setPendingRequests([]);
    } finally {
      setLoadingRequests(false);
    }
  };

  // Respond to incoming follow request (instant optimistic UI)
  const handleRespondRequest = async (requesterUid: string, action: 'accept' | 'decline') => {
    const prevRequests = pendingRequests;
    const prevUser = currentUser;

    setPendingRequests(prev => prev.filter(u => u.uid !== requesterUid));
    const nextRequested = (currentUser.requested || []).filter(id => id !== requesterUid);
    const nextFollowers = action === 'accept' && !(currentUser.followers || []).includes(requesterUid)
      ? [...(currentUser.followers || []), requesterUid]
      : (currentUser.followers || []);
    const optimisticUser: User = {
      ...currentUser,
      requested: nextRequested,
      followers: nextFollowers,
      followersCount: nextFollowers.length
    };
    onUpdateCurrentUser(optimisticUser);
    setProfileUser(optimisticUser);
    onShowToast(action === 'accept' ? 'Follow request accepted ✅' : 'Follow request declined', 'info');

    try {
      const res = await api.respondFollowRequest(currentUser.uid, requesterUid, action);
      onUpdateCurrentUser(res.user);
      setProfileUser(res.user);
    } catch {
      setPendingRequests(prevRequests);
      onUpdateCurrentUser(prevUser);
      setProfileUser(prevUser);
      onShowToast('Action failed', 'error');
    }
  };

  // Toggle Account Privacy (Public vs Private)
  const handleTogglePrivacy = async () => {
    setTogglingPrivacy(true);
    try {
      const res = await api.togglePrivacy(currentUser.uid, !currentUser.isPrivate);
      onUpdateCurrentUser(res.user);
      setProfileUser(res.user);
      onShowToast(res.isPrivate ? 'Account is now Private 🔒' : 'Account is now Public 🌐', 'success');
    } catch (err: any) {
      onShowToast(err.message || 'Failed to update privacy', 'error');
    } finally {
      setTogglingPrivacy(false);
    }
  };

  // Update Last Seen & Online Status Privacy (Everyone, Followers, Nobody)
  const handleUpdateLastSeenPrivacy = async (privacy: 'everyone' | 'followers' | 'nobody') => {
    try {
      const res = await api.setLastSeenPrivacy(currentUser.uid, privacy);
      if (res) {
        onUpdateCurrentUser(res);
        setProfileUser(res);
      } else {
        const updated = { ...currentUser, lastSeenPrivacy: privacy };
        onUpdateCurrentUser(updated);
        setProfileUser(updated);
      }
      onShowToast(
        privacy === 'everyone'
          ? 'Last Seen & Online visible to Everyone 🌐'
          : privacy === 'followers'
          ? 'Last Seen & Online visible to Followers only 👥'
          : 'Last Seen & Online hidden (Appearing Offline) 🔒',
        'success'
      );
    } catch {
      onShowToast('Failed to update status privacy', 'error');
    }
  };

  // Open Follow Breakdown (Who follows me vs who doesn't)
  const handleOpenBreakdown = async (type: 'followers' | 'following') => {
    setBreakdownModalType(type);
    setBreakdownLockedReason(null);

    if (!isSelf && profileUser && !canViewPrivateFollowLists(currentUser, profileUser)) {
      setBreakdownList([]);
      setBreakdownLoading(false);
      setBreakdownLockedReason(
        `Private Account: You can view @${profileUser.username}'s followers & following only after they follow you back.`
      );
      return;
    }

    setBreakdownLoading(true);
    try {
      const data = await api.getFollowBreakdown(targetUid, currentUser.uid);
      if (data.locked) {
        setBreakdownList([]);
        setBreakdownLockedReason(
          data.message ||
            'Private account: Followers and following lists stay locked until this user also follows you back.'
        );
      } else {
        setBreakdownList(type === 'followers' ? data.followers : data.following);
      }
    } catch {
      setBreakdownList([]);
    } finally {
      setBreakdownLoading(false);
    }
  };

  // Deactivate Account (no window.confirm blocker)
  const handleDeactivate = async () => {
    setAccountActionLoading(true);
    try {
      await api.deactivateAccount(currentUser.uid);
      onShowToast('Account deactivated. Sign in any time to reactivate.', 'info');
      onLogout();
    } catch {
      onShowToast('Failed to deactivate account', 'error');
    } finally {
      setAccountActionLoading(false);
    }
  };

  // Permanently Delete Account (password-authenticated confirmation, no window.confirm blocker)
  const handleDeleteForever = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPass = deletePassword.trim();
    if (!cleanPass) {
      onShowToast('Please enter your password to confirm permanent deletion', 'error');
      return;
    }

    setAccountActionLoading(true);
    try {
      const hashedPassword = await hashPassword(cleanPass);
      await api.deleteAccount(currentUser.uid, hashedPassword);
      setShowAccountModal(false);
      setDeletePassword('');
      onShowToast('Your account was permanently deleted.', 'info');
      onLogout();
    } catch (err: any) {
      onShowToast(err.message || 'Incorrect password', 'error');
    } finally {
      setAccountActionLoading(false);
    }
  };

  // Change Username with 30-day rate limit
  const handleChangeUsername = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newUsername.trim().toLowerCase().replace(/^@/, '');
    if (!clean) {
      onShowToast('Please enter a new username', 'error');
      return;
    }
    if (clean === currentUser.username.toLowerCase()) {
      onShowToast('This is already your current username', 'info');
      return;
    }

    setUsernameSaving(true);
    try {
      const res = await api.changeUsername(currentUser.uid, clean);
      onUpdateCurrentUser(res.user);
      if (profileUser && profileUser.uid === currentUser.uid) {
        setProfileUser(res.user);
      }
      setNewUsername('');
      onShowToast(res.message || 'Username updated successfully!', 'success');
    } catch (err: any) {
      onShowToast(err.message || 'Failed to update username', 'error');
    } finally {
      setUsernameSaving(false);
    }
  };

  // Change Password
  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentPassword) {
      onShowToast('Please enter your current password', 'error');
      return;
    }
    if (!newPassword || newPassword.length < 6) {
      onShowToast('New password must be at least 6 characters', 'error');
      return;
    }
    if (newPassword !== confirmPassword) {
      onShowToast('New passwords do not match', 'error');
      return;
    }

    setPasswordSaving(true);
    try {
      const hashedNew = await hashPassword(newPassword);
      const res = await api.changePassword(currentUser.uid, currentPassword, hashedNew, {
        plainNewPassword: newPassword,
        revokeOtherSessions: revokeOthersOnPasswordChange
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      onShowToast(res.message || 'Password changed successfully!', 'success');
    } catch (err: any) {
      onShowToast(err.message || 'Failed to change password', 'error');
    } finally {
      setPasswordSaving(false);
    }
  };

  // Setup / Update Two-Step Verification Password
  const handleSaveTwoStep = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPass = twoStepPassInput.trim();
    if (cleanPass.length < 4) {
      onShowToast('2-Step Verification password must be at least 4 characters', 'error');
      return;
    }
    setTwoStepSaving(true);
    try {
      const hashed = await hashPassword(cleanPass);
      const res = await api.setupTwoStep(currentUser.uid, true, cleanPass, hashed);
      onUpdateCurrentUser(res.user);
      if (profileUser && profileUser.uid === currentUser.uid) {
        setProfileUser(res.user);
      }
      setTwoStepPassInput('');
      onShowToast(res.message, 'success');
    } catch (err: any) {
      onShowToast(err.message || 'Failed to enable 2-Step Verification', 'error');
    } finally {
      setTwoStepSaving(false);
    }
  };

  // Disable Two-Step Verification
  const handleDisableTwoStep = async () => {
    setTwoStepSaving(true);
    try {
      const res = await api.setupTwoStep(currentUser.uid, false);
      onUpdateCurrentUser(res.user);
      if (profileUser && profileUser.uid === currentUser.uid) {
        setProfileUser(res.user);
      }
      setTwoStepPassInput('');
      onShowToast(res.message, 'info');
    } catch (err: any) {
      onShowToast(err.message || 'Failed to turn off 2-Step Verification', 'error');
    } finally {
      setTwoStepSaving(false);
    }
  };

  // Log out all other mobile/device sessions
  const handleRevokeOtherDevices = async () => {
    setRevokingOtherDevices(true);
    try {
      const res = await api.revokeOtherSessions(currentUser.uid);
      onShowToast(res.message || 'Other device sessions logged out!', 'success');
    } catch (err: any) {
      onShowToast(err.message || 'Failed to log out other devices', 'error');
    } finally {
      setRevokingOtherDevices(false);
    }
  };

  // Master Admin Ban from Profile (In-app modal)
  const handleConfirmAdminBan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileUser) return;
    setAdminBanLoading(true);
    try {
      const res = await api.adminBanUser(currentUser.uid, profileUser.uid, adminBanReason);
      setAdminBanModalOpen(false);
      onShowToast(res.message, 'success');
      window.location.reload();
    } catch (err: any) {
      onShowToast(err.message || 'Failed to ban user', 'error');
    } finally {
      setAdminBanLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="py-20 text-center text-xs text-gray-400">
        <i className="fa-solid fa-spinner fa-spin text-2xl text-purple-500 mb-2 block"></i>
        <span>Loading profile...</span>
      </div>
    );
  }

  if (!profileUser) {
    return (
      <div className="py-20 px-4 text-center text-xs text-gray-400 space-y-3">
        <i className={`fa-solid ${isBlockedByMe ? 'fa-ban text-rose-500' : 'fa-user-xmark text-gray-400'} text-3xl block`}></i>
        <p className="font-semibold text-sm text-gray-700 dark:text-gray-200">
          {isBlockedByMe ? 'You have blocked this account' : 'This profile is unavailable'}
        </p>
        <p className="text-xs text-gray-500 max-w-xs mx-auto">
          {isBlockedByMe
            ? 'You and this user cannot see each other’s profile, posts, reels, stories, or messages.'
            : 'Account is unavailable or restricted.'}
        </p>
        {isBlockedByMe && (
          <button
            type="button"
            disabled={blockActionLoading}
            onClick={() => handleToggleBlock(targetUid, false)}
            className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs cursor-pointer"
          >
            {blockActionLoading ? 'Unblocking...' : 'Unblock Account'}
          </button>
        )}
      </div>
    );
  }

  const isFollowing = (currentUser.following || []).includes(profileUser.uid);
  const followsMe = (currentUser.followers || []).includes(profileUser.uid);
  const activeProfileNote = activeNotes[profileUser.uid] || null;
  const presence = getUserPresenceStatus(profileUser, currentUser);

  return (
    <section className="p-3 sm:p-6 max-w-4xl mx-auto">
      {/* Creator Top Bar */}
      <div className="flex items-center justify-between gap-3 px-2 mb-3">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-display font-extrabold text-lg sm:text-xl text-zinc-950 dark:text-white truncate">
            @{profileUser.username}
          </span>
          {profileUser.isPrivate && (
            <i className="fa-solid fa-lock text-xs text-zinc-400" title="Private account"></i>
          )}
          {profileUser.role === 'admin' && (
            <span className="px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-500 text-[10px] font-bold">
              Admin
            </span>
          )}
        </div>
        {isSelf && (
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowNewHighlightModal(true)}
              aria-label="Create story highlight"
              title="New Highlight"
              className="w-9 h-9 rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 hover:border-emerald-500/40 text-zinc-900 dark:text-white flex items-center justify-center text-xs cursor-pointer transition-colors"
            >
              <i className="fa-solid fa-plus"></i>
            </button>
            <button
              type="button"
              onClick={() => setShowAccountModal(true)}
              aria-label="Account Settings"
              title="Account Settings"
              className="w-9 h-9 rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 hover:border-zinc-500 text-zinc-900 dark:text-white flex items-center justify-center text-xs cursor-pointer transition-colors"
            >
              <i className="fa-solid fa-bars"></i>
            </button>
          </div>
        )}
      </div>

      {/* Profile Card */}
      <div className="rounded-3xl bg-white dark:bg-[#0E1015] border border-zinc-200/80 dark:border-white/10 shadow-xl overflow-hidden mb-6">
        {/* Cover / Background Banner Picture */}
        <div className="relative w-full h-36 sm:h-48 bg-zinc-900 overflow-hidden">
          <img
            src={profileUser.banner || DEFAULT_BANNER_DATA_URI}
            alt="Cover background"
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-transparent"></div>
          {isSelf && (
            <button
              type="button"
              data-testid="profile-change-cover-btn"
              onClick={handleOpenEdit}
              className="absolute top-3 right-3 px-3 py-1.5 rounded-xl bg-black/60 backdrop-blur-md hover:bg-black/80 text-white text-xs font-semibold border border-white/15 transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              <i className="fa-solid fa-camera"></i>
              <span>Change Cover</span>
            </button>
          )}
        </div>

        {/* Profile Content Details */}
        <div className="px-4 sm:px-7 pb-6 pt-0 relative">
          <div className="flex flex-col sm:flex-row items-center sm:items-end justify-between -mt-14 sm:-mt-16 mb-5 gap-4">
            {/* Crisp Unclipped Avatar with Story/Creator Ring */}
            <div className="relative shrink-0">
              <div
                className={`p-[3px] rounded-full shadow-2xl ${
                  activeProfileNote
                    ? 'bg-gradient-to-tr from-emerald-400 via-teal-500 to-purple-600'
                    : 'bg-zinc-200 dark:bg-zinc-800'
                }`}
              >
                <img
                  src={profileUser.avatar}
                  alt={profileUser.fullName}
                  className="w-28 h-28 sm:w-32 sm:h-32 rounded-full object-cover ring-4 ring-white dark:ring-[#0E1015] bg-zinc-900"
                />
              </div>
              {!isSelf && (
                <span
                  className={`absolute bottom-2 right-2 w-4 h-4 rounded-full ring-4 ring-white dark:ring-[#0E1015] ${presence.badgeColor}`}
                ></span>
              )}
              {isSelf && (
                <button
                  type="button"
                  onClick={handleOpenEdit}
                  className="absolute bottom-1 right-1 w-8 h-8 rounded-full bg-emerald-500 hover:bg-emerald-400 text-black flex items-center justify-center text-xs shadow-lg ring-2 ring-white dark:ring-[#0E1015] transition-colors cursor-pointer"
                  title="Change Avatar"
                >
                  <i className="fa-solid fa-camera"></i>
                </button>
              )}
            </div>

            {/* Profile Action Buttons */}
            <div className="flex flex-wrap items-center justify-center sm:justify-end gap-2">
              {isSelf ? (
                <>
                  <button
                    type="button"
                    onClick={handleOpenEdit}
                    className="min-h-[38px] px-4 py-1.5 rounded-xl bg-zinc-900 dark:bg-white text-white dark:text-black text-xs font-bold hover:opacity-90 transition-opacity cursor-pointer"
                  >
                    Edit Profile
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const url = `${window.location.origin}?user=${profileUser.username}`;
                      navigator.clipboard?.writeText(url).catch(() => {});
                      onShowToast(`Copied @${profileUser.username} link!`, 'success');
                    }}
                    className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-zinc-100 dark:bg-white/[0.07] hover:bg-zinc-200 dark:hover:bg-white/[0.12] border border-zinc-200 dark:border-white/10 text-xs font-semibold text-zinc-900 dark:text-zinc-100 cursor-pointer transition-colors"
                  >
                    Share Profile
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAccountModal(true)}
                    className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-zinc-100 dark:bg-white/[0.07] hover:bg-zinc-200 dark:hover:bg-white/[0.12] border border-zinc-200 dark:border-white/10 text-zinc-800 dark:text-zinc-200 text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer"
                    title="Account Settings"
                  >
                    <i className="fa-solid fa-gear text-zinc-500 dark:text-zinc-400"></i>
                    <span>Account</span>
                  </button>
                  <button
                    type="button"
                    onClick={onLogout}
                    className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-red-600/12 hover:bg-red-600 text-red-500 hover:text-white border border-red-500/25 text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer"
                    title="Log Out of NOVA"
                  >
                    <i className="fa-solid fa-arrow-right-from-bracket"></i>
                    <span>Log Out</span>
                  </button>
                </>
              ) : (
                <>
                  {(() => {
                    const msgPerm = canMessageUser(currentUser, profileUser);
                    const lockTip =
                      msgPerm.reason === 'follow_back_required'
                        ? 'Private account: Waiting for them to follow you back before messaging'
                        : 'Private account: Mutual follow required to message';
                    return (
                      <button
                        type="button"
                        data-testid="profile-message-btn"
                        onClick={() => onStartChat(profileUser)}
                        className="min-h-[38px] px-4 py-1.5 rounded-xl bg-zinc-100 dark:bg-white/[0.08] hover:bg-purple-600 hover:text-white text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer"
                        title={msgPerm.allowed ? 'Send message' : lockTip}
                      >
                        <i
                          className={`fa-solid ${
                            !msgPerm.allowed
                              ? 'fa-lock text-amber-400'
                              : 'fa-comment'
                          }`}
                        ></i>
                        <span>Message</span>
                      </button>
                    );
                  })()}
                  <button
                    type="button"
                    onClick={handleToggleFollow}
                    className={`min-h-[38px] px-4 py-1.5 rounded-xl text-xs font-bold shadow-sm transition-colors cursor-pointer ${
                      isFollowing
                        ? 'bg-zinc-200 dark:bg-white/[0.08] text-zinc-700 dark:text-zinc-200'
                        : (profileUser.requested || []).includes(currentUser.uid)
                        ? 'bg-purple-600/30 text-purple-300 border border-purple-500/40'
                        : 'bg-emerald-500 hover:bg-emerald-400 text-black'
                    }`}
                  >
                    {isFollowing ? 'Following' : ((profileUser.requested || []).includes(currentUser.uid) ? 'Requested ⏳' : (followsMe ? 'Follow Back' : '+ Follow'))}
                  </button>

                  {profileUser.role !== 'admin' && (
                    <button
                      type="button"
                      disabled={blockActionLoading}
                      onClick={() => handleToggleBlock(profileUser.uid, true)}
                      className="min-h-[38px] px-3 py-1.5 rounded-xl bg-rose-500/10 hover:bg-rose-600 text-rose-500 hover:text-white border border-rose-500/30 font-semibold text-xs flex items-center gap-1.5 transition-all cursor-pointer"
                      title="Block User (Mutual hiding)"
                    >
                      <i className="fa-solid fa-ban"></i>
                      <span>Block</span>
                    </button>
                  )}

                  {currentUser.role === 'admin' && (
                    <button
                      type="button"
                      onClick={() => setAdminBanModalOpen(true)}
                      className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-md shadow-red-600/30 transition-all cursor-pointer"
                      title="Master Admin: Permanently Delete & Ban Account"
                    >
                      <i className="fa-solid fa-trash-can"></i>
                      <span>Delete Forever</span>
                    </button>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Identity + Unclipped Interactive 24h Note & Playable Song Card */}
          <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
            <div className="text-center sm:text-left min-w-0 flex-1">
              <h2 className="text-2xl font-extrabold font-display tracking-tight text-zinc-950 dark:text-white">
                {profileUser.fullName}
              </h2>

              <div className="flex flex-wrap items-center justify-center sm:justify-start gap-x-2 gap-y-1 mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                <span className="font-semibold text-zinc-900 dark:text-zinc-200">
                  @{profileUser.username}
                </span>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <span className={`w-1.5 h-1.5 rounded-full ${presence.badgeColor}`}></span>
                  <span className={presence.isOnline ? 'text-emerald-600 dark:text-emerald-400' : ''}>
                    {presence.statusText}
                  </span>
                </span>
                {profileUser.isPrivate && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1 text-zinc-600 dark:text-zinc-300 font-medium">
                      <i className="fa-solid fa-lock text-[10px]"></i>
                      <span>Private</span>
                    </span>
                  </>
                )}
              </div>

              <p className="text-xs sm:text-sm text-zinc-600 dark:text-zinc-300 mt-2.5 max-w-xl leading-relaxed">
                {onOpenInAppUrl && profileUser.bio
                  ? extractUrlsFromText(profileUser.bio).map((seg, sIdx) =>
                      seg.type === 'url' ? (
                        <button
                          key={sIdx}
                          type="button"
                          onClick={() => onOpenInAppUrl(seg.value, `${profileUser.fullName} Link`)}
                          className="underline font-semibold text-emerald-600 dark:text-emerald-400 hover:opacity-80 cursor-pointer break-all text-left"
                        >
                          {seg.value}
                        </button>
                      ) : (
                        <React.Fragment key={sIdx}>{seg.value}</React.Fragment>
                      )
                    )
                  : profileUser.bio || 'Building on NOVA Universe.'}
              </p>

              {isSelf && (
                <div className="mt-2 text-[11px] text-zinc-500 dark:text-zinc-400 flex items-center justify-center sm:justify-start gap-1.5">
                  <i className="fa-solid fa-lock text-zinc-400 text-[10px]"></i>
                  <span>Private email: <b className="text-zinc-800 dark:text-zinc-200 font-medium">{profileUser.email}</b> (Only visible to you)</span>
                </div>
              )}
            </div>

            {/* Clean Non-Overlapping 24h Note & Attached Music Card */}
            {(isSelf || activeProfileNote) && (
              <div className="w-full md:w-72 shrink-0">
                {activeProfileNote ? (
                  <div
                    data-testid="profile-note-bubble"
                    className="rounded-2xl bg-zinc-100/90 dark:bg-white/[0.05] border border-zinc-200 dark:border-white/10 p-3 space-y-2.5 text-left"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        disabled={!isSelf}
                        onClick={() => isSelf && setShowNoteModal(true)}
                        className={`text-left flex-1 min-w-0 ${isSelf ? 'cursor-pointer hover:opacity-85' : 'cursor-default'}`}
                      >
                        <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400 block">
                          24h Note {isSelf ? '· Tap to edit' : ''}
                        </span>
                        <p className="text-xs font-semibold text-zinc-950 dark:text-white mt-0.5 break-words">
                          {activeProfileNote.moodEmoji || '✨'} {activeProfileNote.text}
                        </p>
                      </button>
                      {isSelf && (
                        <button
                          type="button"
                          onClick={() => setShowNoteModal(true)}
                          aria-label="Edit 24h Note"
                          className="w-7 h-7 rounded-lg bg-zinc-200/80 dark:bg-white/10 text-zinc-700 dark:text-zinc-200 flex items-center justify-center text-[11px] shrink-0 cursor-pointer"
                        >
                          <i className="fa-solid fa-pen"></i>
                        </button>
                      )}
                    </div>

                    {activeProfileNote.musicTrack ? (
                      <div className="flex items-center gap-2.5 p-2 rounded-xl bg-white dark:bg-black/40 border border-zinc-200/80 dark:border-white/10">
                        <img
                          src={activeProfileNote.musicTrack.cover || DEFAULT_AUDIO_COVER_DATA_URI}
                          alt={activeProfileNote.musicTrack.title}
                          onError={(e) => {
                            e.currentTarget.src = DEFAULT_AUDIO_COVER_DATA_URI;
                          }}
                          className="w-9 h-9 rounded-lg object-cover shrink-0 bg-zinc-900"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="text-[11px] font-bold text-zinc-950 dark:text-white truncate">
                            {activeProfileNote.musicTrack.title}
                          </p>
                          <p className="text-[10px] text-zinc-500 dark:text-zinc-400 truncate">
                            {activeProfileNote.musicTrack.artist}
                          </p>
                        </div>
                        <button
                          type="button"
                          data-testid="profile-note-play-btn"
                          onClick={() => handleToggleNoteSong(activeProfileNote)}
                          aria-label={noteSongPlaying ? 'Pause note song' : 'Play note song'}
                          className="w-8 h-8 rounded-full bg-emerald-500 hover:bg-emerald-400 text-black flex items-center justify-center text-xs shrink-0 cursor-pointer transition-colors"
                        >
                          <i className={`fa-solid ${noteSongPlaying ? 'fa-pause' : 'fa-play ml-0.5'}`}></i>
                        </button>
                      </div>
                    ) : activeProfileNote.musicLabel ? (
                      <p className="text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold truncate">
                        ♫ {activeProfileNote.musicLabel}
                      </p>
                    ) : null}
                  </div>
                ) : (
                  <button
                    type="button"
                    data-testid="profile-note-bubble"
                    onClick={() => setShowNoteModal(true)}
                    className="w-full rounded-2xl bg-zinc-100/80 dark:bg-white/[0.04] border border-dashed border-zinc-300 dark:border-white/15 hover:border-emerald-500/60 px-3.5 py-3 flex items-center gap-3 text-left cursor-pointer transition-colors group"
                  >
                    <span className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center text-sm shrink-0 group-hover:scale-105 transition-transform">
                      <i className="fa-solid fa-music"></i>
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-zinc-900 dark:text-white">Share a 24h Note &amp; Song</p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                        Pick any track from NOVA Music
                      </p>
                    </div>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Stats Row with Clickable Followers/Following Breakdown */}
          <div className="grid grid-cols-3 gap-2 sm:gap-4 mt-5 pt-4 border-t border-zinc-200/80 dark:border-white/10 text-center sm:text-left">
            <div className="rounded-2xl bg-zinc-50 dark:bg-white/[0.03] px-3 py-2.5">
              <span className="block font-extrabold text-lg sm:text-xl text-zinc-950 dark:text-white tabular-nums">
                {posts.length}
              </span>
              <span className="text-[11px] text-zinc-500 dark:text-zinc-400 uppercase tracking-wider font-semibold">
                Posts
              </span>
            </div>

            <button
              type="button"
              data-testid="profile-followers-stat"
              onClick={() => handleOpenBreakdown('followers')}
              className="rounded-2xl bg-zinc-50 dark:bg-white/[0.03] hover:bg-zinc-100 dark:hover:bg-white/[0.06] px-3 py-2.5 text-center sm:text-left cursor-pointer group transition-colors"
              title="View who follows"
            >
              <span className="block font-extrabold text-lg sm:text-xl text-zinc-950 dark:text-white group-hover:text-emerald-400 transition-colors tabular-nums">
                {profileUser.followersCount || (profileUser.followers || []).length}
              </span>
              <span className="text-[11px] text-zinc-500 dark:text-zinc-400 group-hover:text-emerald-400 uppercase tracking-wider font-semibold transition-colors inline-flex items-center gap-1">
                Followers <i className="fa-solid fa-chevron-right text-[9px]"></i>
              </span>
            </button>

            <button
              type="button"
              data-testid="profile-following-stat"
              onClick={() => handleOpenBreakdown('following')}
              className="rounded-2xl bg-zinc-50 dark:bg-white/[0.03] hover:bg-zinc-100 dark:hover:bg-white/[0.06] px-3 py-2.5 text-center sm:text-left cursor-pointer group transition-colors"
              title="View following list"
            >
              <span className="block font-extrabold text-lg sm:text-xl text-zinc-950 dark:text-white group-hover:text-emerald-400 transition-colors tabular-nums">
                {profileUser.followingCount || (profileUser.following || []).length}
              </span>
              <span className="text-[11px] text-zinc-500 dark:text-zinc-400 group-hover:text-emerald-400 uppercase tracking-wider font-semibold transition-colors inline-flex items-center gap-1">
                Following <i className="fa-solid fa-chevron-right text-[9px]"></i>
              </span>
            </button>
          </div>
          {/* Professional Dashboard Card */}
          <div className="text-center sm:text-left">
            {isSelf && (
              <div className="mt-4">
                <button
                  type="button"
                  data-testid="profile-dashboard-card"
                  onClick={() => setShowDashboardDetails((v) => !v)}
                  className="w-full text-left rounded-2xl bg-zinc-100/90 dark:bg-zinc-900/90 border border-zinc-200/80 dark:border-zinc-800 px-4 py-3 hover:border-zinc-300 dark:hover:border-zinc-700 transition-colors cursor-pointer"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-xs font-bold text-zinc-950 dark:text-white">Professional dashboard</p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums mt-0.5">
                        {formatCompactCount(dashboardStats.totalReach)} accounts reached · {dashboardStats.engagementRatePct}% engagement rate
                      </p>
                    </div>
                    <i className={`fa-solid fa-chevron-${showDashboardDetails ? 'up' : 'down'} text-xs text-zinc-400`}></i>
                  </div>
                  {showDashboardDetails && (
                    <div className="grid grid-cols-4 gap-2 pt-3 mt-3 border-t border-zinc-200 dark:border-zinc-800 text-center">
                      <div>
                        <p className="text-sm font-extrabold text-zinc-950 dark:text-white tabular-nums">{formatCompactCount(dashboardStats.totalReach)}</p>
                        <p className="text-[10px] text-zinc-500">Reach</p>
                      </div>
                      <div>
                        <p className="text-sm font-extrabold text-rose-500 tabular-nums">{formatCompactCount(dashboardStats.totalLikes)}</p>
                        <p className="text-[10px] text-zinc-500">Likes</p>
                      </div>
                      <div>
                        <p className="text-sm font-extrabold text-sky-500 tabular-nums">{formatCompactCount(dashboardStats.totalComments)}</p>
                        <p className="text-[10px] text-zinc-500">Comments</p>
                      </div>
                      <div>
                        <p className="text-sm font-extrabold text-emerald-500 tabular-nums">{formatCompactCount(dashboardStats.totalShares)}</p>
                        <p className="text-[10px] text-zinc-500">Shares</p>
                      </div>
                    </div>
                  )}
                </button>
              </div>
            )}

            {/* Story Highlights Row (Screenshots #1, #2, #5) */}
            <div className="flex items-center gap-3 overflow-x-auto pb-1 mt-5 no-scrollbar">
              {isSelf && (
                <button
                  type="button"
                  data-testid="profile-new-highlight-btn"
                  onClick={() => setShowNewHighlightModal(true)}
                  className="flex flex-col items-center gap-1.5 flex-shrink-0 cursor-pointer group"
                >
                  <span className="w-14 h-14 rounded-full border-2 border-dashed border-zinc-300 dark:border-zinc-700 flex items-center justify-center text-zinc-500 dark:text-zinc-400 group-hover:border-zinc-500 transition-colors">
                    <i className="fa-solid fa-plus text-sm"></i>
                  </span>
                  <span className="text-[10px] font-medium text-zinc-600 dark:text-zinc-400">New</span>
                </button>
              )}
              {highlights.map((hl) => (
                <div key={hl.id} className="relative flex flex-col items-center gap-1.5 flex-shrink-0 group">
                  <div className={`w-14 h-14 rounded-full p-[2px] bg-gradient-to-tr ${hl.coverGradient}`}>
                    <div className="w-full h-full rounded-full overflow-hidden bg-zinc-900 ring-2 ring-white dark:ring-[#111115] flex items-center justify-center">
                      {hl.coverUrl ? (
                        <img src={hl.coverUrl} alt={hl.title} className="w-full h-full object-cover" />
                      ) : (
                        <span className="text-xl select-none">{hl.coverEmoji}</span>
                      )}
                    </div>
                  </div>
                  <span className="text-[10px] font-medium text-zinc-700 dark:text-zinc-300 max-w-[60px] truncate">
                    {hl.title}
                  </span>
                  {isSelf && (
                    <button
                      type="button"
                      onClick={() => {
                        setHighlights(deleteHighlightForUser(currentUser.uid, hl.id));
                        onShowToast('Highlight removed', 'info');
                      }}
                      aria-label={`Delete highlight ${hl.title}`}
                      className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-zinc-900 text-white text-[9px] hidden group-hover:flex items-center justify-center cursor-pointer"
                    >
                      ×
                    </button>
                  )}
                </div>
              ))}
              {highlights.length === 0 && !isSelf && (
                <p className="text-[11px] text-zinc-400">No story highlights yet.</p>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* PENDING FOLLOW REQUESTS BANNER FOR SELF */}
      {isSelf && (currentUser.requested || []).length > 0 && (
        <div
          onClick={() => {
            setShowRequestsModal(true);
            loadPendingRequests();
          }}
          className="mb-5 p-4 rounded-3xl bg-gradient-to-r from-purple-600/20 via-pink-600/15 to-indigo-600/20 border border-purple-500/30 flex items-center justify-between cursor-pointer hover:border-purple-500/50 transition-all shadow-md group"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-purple-600 to-pink-600 text-white flex items-center justify-center font-bold text-base shadow-sm">
              <i className="fa-solid fa-user-clock"></i>
            </div>
            <div>
              <h4 className="font-bold text-xs sm:text-sm text-gray-900 dark:text-white flex items-center gap-2">
                <span>Follow Requests</span>
                <span className="px-2 py-0.2 rounded-full bg-purple-500 text-white text-[10px] font-bold">
                  {(currentUser.requested || []).length}
                </span>
              </h4>
              <p className="text-[11px] text-gray-400">
                {(currentUser.requested || []).length} {currentUser.requested?.length === 1 ? 'person wants' : 'people want'} to follow your profile
              </p>
            </div>
          </div>
          <span className="text-xs font-semibold px-3 py-1.5 rounded-xl bg-purple-600 text-white flex items-center gap-1 group-hover:bg-purple-500 transition-colors">
            Review <i className="fa-solid fa-chevron-right text-[10px]"></i>
          </span>
        </div>
      )}

      {/* CONTENT: CHECK IF PRIVATE ACCOUNT */}
      {(!isSelf && profileUser.isPrivate && !isFollowing && currentUser.role !== 'admin') ? (
        <div className="py-16 text-center bg-white dark:bg-[#111115] rounded-3xl border border-zinc-200/80 dark:border-zinc-800/80 p-8 shadow-sm">
          <div className="w-16 h-16 rounded-3xl bg-purple-500/10 text-purple-400 mx-auto flex items-center justify-center text-2xl mb-3 border border-purple-500/20">
            <i className="fa-solid fa-lock"></i>
          </div>
          <h3 className="text-base font-bold text-zinc-950 dark:text-white mb-1">This Account is Private</h3>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 max-w-xs mx-auto mb-4">
            Follow this account to see their photos, videos, and stories.
          </p>
          <button
            type="button"
            onClick={handleToggleFollow}
            className="px-5 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-semibold text-xs shadow-md cursor-pointer"
          >
            {(profileUser.requested || []).includes(currentUser.uid) ? 'Requested' : '+ Follow Account'}
          </button>
        </div>
      ) : (
        <>
          {/* 4-Tab Switcher (Posts / Reels / Saved / Exclusive — Screenshots #1 & #2) */}
          <div className="mb-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-around">
            {[
              { id: 'posts' as const, label: `Posts (${posts.length})`, icon: 'fa-solid fa-table-cells' },
              { id: 'reels' as const, label: `Reels (${userReels.length})`, icon: 'fa-solid fa-clapperboard' },
              ...(isSelf
                ? [{ id: 'saved' as const, label: `Saved (${savedPosts.length})`, icon: 'fa-regular fa-bookmark' }]
                : []),
              { id: 'exclusive' as const, label: 'Exclusive', icon: 'fa-solid fa-crown' }
            ].map((tab) => {
              const active = profileTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-testid={`profile-tab-${tab.id}`}
                  onClick={() => setProfileTab(tab.id)}
                  className={`flex-1 py-3 text-xs font-semibold flex items-center justify-center gap-1.5 border-b-2 transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                    active
                      ? 'border-zinc-950 dark:border-white text-zinc-950 dark:text-white'
                      : 'border-transparent text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
                  }`}
                >
                  <i className={`${tab.icon} text-xs`}></i>
                  <span className="hidden sm:inline">{tab.label}</span>
                </button>
              );
            })}
          </div>

          {profileTab === 'posts' && (
            posts.length === 0 ? (
              <div className="text-center py-12 text-xs text-zinc-500 dark:text-zinc-400 bg-white dark:bg-[#111115] rounded-2xl border border-zinc-200/80 dark:border-zinc-800/80 p-6">
                No posts shared yet.
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3">
                {posts.map((post) => (
                  <div
                    key={post.id}
                    className="aspect-square rounded-2xl overflow-hidden bg-zinc-900 border border-zinc-200 dark:border-zinc-800 shadow-sm relative group cursor-pointer"
                  >
                    {post.mediaUrl ? (
                      post.isVideo ? (
                        <>
                          <EditedMediaStage
                            compact
                            mediaEdit={post.mediaEdit}
                            filter={post.filter}
                            src={post.mediaUrl}
                            isVideo
                            controls={false}
                            muted
                            playsInline
                            preload="metadata"
                            className="w-full h-full"
                          />
                          <span className="absolute top-2 right-2 z-20 w-7 h-7 rounded-full bg-black/70 text-white flex items-center justify-center text-[11px]">
                            <i className="fa-solid fa-play"></i>
                          </span>
                        </>
                      ) : (
                        <EditedMediaStage
                          compact
                          mediaEdit={post.mediaEdit}
                          filter={post.filter}
                          src={post.mediaUrl}
                          alt={post.content}
                          className="w-full h-full"
                        />
                      )
                    ) : (
                      <div className="w-full h-full p-4 bg-gradient-to-br from-zinc-900 to-zinc-800 flex flex-col justify-between text-left">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">Post</span>
                        <p className="text-xs text-zinc-100 font-medium line-clamp-4 leading-relaxed">
                          {post.content || 'Shared update'}
                        </p>
                        <span className="text-[10px] text-zinc-500">
                          {post.song ? `♫ ${post.song.title}` : ''}
                        </span>
                      </div>
                    )}
                    <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-4 text-white font-bold text-xs tabular-nums">
                      <span><i className="fa-solid fa-heart"></i> {(post.likes || []).length}</span>
                      <span><i className="fa-solid fa-comment"></i> {(post.comments || []).length}</span>
                    </div>
                  </div>
                ))}
              </div>
            )
          )}

          {profileTab === 'reels' && (
            userReels.length === 0 ? (
              <div className="text-center py-12 text-xs text-zinc-500 dark:text-zinc-400 bg-white dark:bg-[#111115] rounded-2xl border border-zinc-200/80 dark:border-zinc-800/80 p-6">
                No reels published yet.
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3">
                {userReels.map((rl) => (
                  <button
                    key={rl.id}
                    type="button"
                    onClick={() => onOpenReel?.(rl.id)}
                    className="aspect-[9/16] rounded-2xl overflow-hidden bg-zinc-900 border border-zinc-200 dark:border-zinc-800 relative group cursor-pointer text-left"
                  >
                    <EditedMediaStage
                      compact
                      mediaEdit={rl.mediaEdit}
                      filter={rl.filter}
                      src={rl.videoUrl}
                      isVideo
                      controls={false}
                      muted
                      playsInline
                      preload="metadata"
                      className="w-full h-full"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />
                    <span className="absolute top-2 right-2 w-7 h-7 rounded-full bg-black/60 text-white text-[10px] flex items-center justify-center">
                      <i className="fa-solid fa-play ml-0.5"></i>
                    </span>
                    <div className="absolute inset-x-2.5 bottom-2.5 text-white">
                      <p className="text-[11px] font-semibold truncate">{rl.caption || 'Reel'}</p>
                      <p className="text-[10px] text-white/80 tabular-nums">
                        <i className="fa-solid fa-heart text-rose-400 mr-1"></i>
                        {(rl.likes || []).length}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            )
          )}

          {profileTab === 'saved' && isSelf && (
            savedPosts.length === 0 ? (
              <div className="text-center py-12 text-xs text-zinc-500 dark:text-zinc-400 bg-white dark:bg-[#111115] rounded-2xl border border-zinc-200/80 dark:border-zinc-800/80 p-6">
                Tap the bookmark icon on any feed post to save it here.
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3">
                {savedPosts.map((sp) => (
                  <div
                    key={sp.id}
                    className="aspect-square rounded-2xl overflow-hidden bg-zinc-900 border border-zinc-200 dark:border-zinc-800 relative group"
                  >
                    {sp.mediaUrl ? (
                      <EditedMediaStage
                        compact
                        mediaEdit={sp.mediaEdit}
                        filter={sp.filter}
                        src={sp.mediaUrl}
                        isVideo={sp.isVideo}
                        controls={false}
                        muted
                        playsInline
                        preload="metadata"
                        className="w-full h-full"
                      />
                    ) : (
                      <div className="w-full h-full p-4 bg-gradient-to-br from-zinc-900 to-zinc-800 flex flex-col justify-between">
                        <span className="text-[10px] text-zinc-400">Saved · @{sp.authorUsername}</span>
                        <p className="text-xs text-white line-clamp-4">{sp.content}</p>
                      </div>
                    )}
                    <span className="absolute top-2 right-2 w-6 h-6 rounded-full bg-black/65 text-white text-[10px] flex items-center justify-center">
                      <i className="fa-solid fa-bookmark"></i>
                    </span>
                  </div>
                ))}
              </div>
            )
          )}

          {profileTab === 'exclusive' && (
            <div className="rounded-3xl bg-white dark:bg-[#111115] border border-zinc-200/80 dark:border-zinc-800 p-8 text-center space-y-3">
              <div className="w-14 h-14 rounded-2xl bg-amber-500/15 text-amber-500 mx-auto flex items-center justify-center text-2xl">
                <i className={`fa-solid ${isSelf || isSubscribedToCreator ? 'fa-crown' : 'fa-lock'}`}></i>
              </div>
              <h3 className="text-base font-bold text-zinc-950 dark:text-white">
                {isSelf
                  ? 'Subscriber-only space'
                  : isSubscribedToCreator
                  ? `Subscribed to @${profileUser.username}`
                  : 'Subscribers only'}
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 max-w-sm mx-auto leading-relaxed">
                {isSelf
                  ? 'Early drops, close-circle stories, and behind-the-scenes posts appear here for your subscribers.'
                  : isSubscribedToCreator
                  ? 'You have unlocked creator perks and early-access notifications for this profile.'
                  : `Support @${profileUser.username} to unlock exclusive posts, early releases, and subscriber badges.`}
              </p>
              {!isSelf && (
                <button
                  type="button"
                  data-testid="profile-subscribe-btn"
                  onClick={() => {
                    const next = toggleCreatorSubscription(currentUser.uid, targetUid);
                    setSubscribedCreators(next);
                    onShowToast(
                      next.includes(targetUid)
                        ? `Subscribed to @${profileUser.username}!`
                        : `Unsubscribed from @${profileUser.username}`,
                      'success'
                    );
                  }}
                  className={`px-6 py-2.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                    isSubscribedToCreator
                      ? 'bg-zinc-200 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200'
                      : 'bg-sky-500 hover:bg-sky-600 text-white shadow-sm'
                  }`}
                >
                  {isSubscribedToCreator ? 'Subscribed ✓' : 'Subscribe'}
                </button>
              )}
            </div>
          )}

          {/* Modals for Notes & New Highlight */}
          {showNoteModal && (
            <NoteBubbleModal
              currentUser={currentUser}
              existingNote={activeNotes[currentUser.uid] || null}
              onClose={() => setShowNoteModal(false)}
              onUpdated={setActiveNotes}
              onShowToast={onShowToast}
            />
          )}

          {showNewHighlightModal && (
            <div
              className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
              onClick={() => setShowNewHighlightModal(false)}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-sm rounded-3xl bg-white dark:bg-[#121318] border border-zinc-200 dark:border-zinc-800 p-5 space-y-4 shadow-2xl"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-zinc-900 dark:text-white">New Story Highlight</h3>
                  <button
                    type="button"
                    onClick={() => setShowNewHighlightModal(false)}
                    className="w-7 h-7 rounded-full hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-500 flex items-center justify-center cursor-pointer"
                  >
                    <i className="fa-solid fa-xmark"></i>
                  </button>
                </div>
                <input
                  type="text"
                  maxLength={20}
                  value={newHighlightTitle}
                  onChange={(e) => setNewHighlightTitle(e.target.value)}
                  placeholder="Title (e.g. Travel, Music, About)"
                  className="w-full rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 px-3.5 py-2.5 text-sm text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  autoFocus
                />
                <div className="flex items-center justify-between gap-2">
                  {HIGHLIGHT_PRESETS.map((p, i) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setNewHighlightPresetIdx(i)}
                      className={`w-10 h-10 rounded-full bg-gradient-to-tr ${p.gradient} flex items-center justify-center text-base cursor-pointer transition-transform ${
                        newHighlightPresetIdx === i ? 'scale-110 ring-2 ring-white shadow-md' : 'opacity-75 hover:opacity-100'
                      }`}
                    >
                      {p.emoji}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const preset = HIGHLIGHT_PRESETS[newHighlightPresetIdx];
                    const updated = saveHighlightForUser(currentUser.uid, {
                      title: newHighlightTitle.trim() || 'Highlight',
                      coverEmoji: preset.emoji,
                      coverGradient: preset.gradient,
                      storyIds: []
                    });
                    setHighlights(updated);
                    setNewHighlightTitle('');
                    setShowNewHighlightModal(false);
                    onShowToast('Highlight added to your profile!', 'success');
                  }}
                  className="w-full py-2.5 rounded-xl bg-zinc-950 dark:bg-white text-white dark:text-zinc-950 text-xs font-bold cursor-pointer"
                >
                  Save Highlight
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* EDIT PROFILE MODAL (Change Full name, Bio, Avatar & Background Picture) */}
      {showEditModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="relative w-full max-w-md bg-white dark:bg-gray-900 rounded-3xl border border-gray-200 dark:border-gray-800 shadow-2xl p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100 dark:border-gray-800 mb-4">
              <h3 className="font-bold text-base font-display text-gray-900 dark:text-white">
                Edit Profile & Appearance
              </h3>
              <button
                type="button"
                onClick={() => setShowEditModal(false)}
                className="text-gray-400 hover:text-white"
              >
                <i className="fa-solid fa-xmark text-lg"></i>
              </button>
            </div>

            <form onSubmit={handleSaveProfile} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-gray-400 mb-1">Display Name</label>
                <input
                  type="text"
                  value={editFullName}
                  onChange={(e) => setEditFullName(e.target.value)}
                  className="w-full px-4 py-2.5 text-sm rounded-xl bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-400 mb-1">Bio</label>
                <textarea
                  rows={2}
                  value={editBio}
                  onChange={(e) => setEditBio(e.target.value)}
                  className="w-full p-2.5 text-sm rounded-xl bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white focus:outline-none"
                />
              </div>

              {/* Profile Avatar Picker */}
              <div>
                <label className="block text-xs font-semibold text-gray-400 mb-1.5">
                  Change Profile Avatar
                </label>
                <input
                  type="file"
                  id="avatar-file-upload"
                  accept="image/*"
                  onChange={handleAvatarFile}
                  className="hidden"
                />
                <div className="flex items-center gap-3">
                  <img
                    src={editAvatar}
                    alt="Preview avatar"
                    className="w-14 h-14 rounded-2xl object-cover ring-2 ring-purple-500/40"
                  />
                  <button
                    type="button"
                    onClick={() => document.getElementById('avatar-file-upload')?.click()}
                    className="px-3.5 py-2 rounded-xl bg-gray-100 dark:bg-gray-800 hover:bg-purple-600 hover:text-white text-xs font-semibold transition-all"
                  >
                    <i className="fa-solid fa-folder-open mr-1"></i> Choose from Gallery
                  </button>
                </div>
              </div>

              {/* Background Cover Picture Picker */}
              <div>
                <label className="block text-xs font-semibold text-gray-400 mb-1.5">
                  Change Background Cover Picture
                </label>
                <input
                  type="file"
                  id="banner-file-upload"
                  accept="image/*"
                  onChange={handleBannerFile}
                  className="hidden"
                />
                <div className="space-y-2">
                  <div className="w-full h-24 rounded-2xl overflow-hidden bg-gray-800">
                    <img
                      src={editBanner}
                      alt="Banner preview"
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => document.getElementById('banner-file-upload')?.click()}
                    className="w-full py-2 rounded-xl bg-gray-100 dark:bg-gray-800 hover:bg-purple-600 hover:text-white text-xs font-semibold transition-all flex items-center justify-center gap-1.5"
                  >
                    <i className="fa-solid fa-image"></i>
                    <span>Select Background from Gallery</span>
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={editSaving}
                className="w-full py-3 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-semibold text-sm shadow-md transition-colors disabled:opacity-60"
              >
                {editSaving ? 'Saving...' : 'Save Changes'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* FOLLOWERS / FOLLOWING BREAKDOWN MODAL */}
      {breakdownModalType && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="relative w-full max-w-md bg-white dark:bg-gray-900 rounded-3xl border border-gray-200 dark:border-gray-800 shadow-2xl p-6">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100 dark:border-gray-800 mb-4">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleOpenBreakdown('followers')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                    breakdownModalType === 'followers'
                      ? 'bg-purple-600 text-white'
                      : 'bg-gray-100 dark:bg-gray-800 text-gray-400'
                  }`}
                >
                  Followers
                </button>
                <button
                  type="button"
                  onClick={() => handleOpenBreakdown('following')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                    breakdownModalType === 'following'
                      ? 'bg-purple-600 text-white'
                      : 'bg-gray-100 dark:bg-gray-800 text-gray-400'
                  }`}
                >
                  Following
                </button>
              </div>
              <button
                type="button"
                onClick={() => setBreakdownModalType(null)}
                className="text-gray-400 hover:text-white"
              >
                <i className="fa-solid fa-xmark text-lg"></i>
              </button>
            </div>

            <div className="space-y-2.5 max-h-80 overflow-y-auto no-scrollbar">
              {breakdownLoading ? (
                <p className="text-center py-8 text-xs text-gray-400">Loading list...</p>
              ) : breakdownLockedReason ? (
                <div
                  data-testid="private-follow-list-locked"
                  className="py-8 px-4 text-center space-y-2.5 rounded-2xl bg-amber-500/10 border border-amber-500/25"
                >
                  <div className="w-10 h-10 rounded-full bg-amber-500/15 text-amber-500 flex items-center justify-center mx-auto">
                    <i className="fa-solid fa-lock"></i>
                  </div>
                  <p className="text-xs font-bold text-zinc-900 dark:text-white">
                    Followers &amp; Following Hidden
                  </p>
                  <p className="text-[11px] text-zinc-600 dark:text-zinc-300 leading-relaxed max-w-xs mx-auto">
                    {breakdownLockedReason}
                  </p>
                </div>
              ) : breakdownList.length === 0 ? (
                <p className="text-center py-8 text-xs text-gray-400">
                  {breakdownModalType === 'followers'
                    ? 'No followers yet.'
                    : 'Not following anyone yet.'}
                </p>
              ) : (
                breakdownList.map((item) => {
                  let badge = '';
                  if (item.followsYou && item.youFollow) {
                    badge = 'Mutual Follow';
                  } else if (item.followsYou) {
                    badge = 'Follows You';
                  } else {
                    badge = 'Not following you';
                  }

                  return (
                    <div
                      key={item.uid}
                      className="flex items-center justify-between p-2.5 rounded-2xl bg-gray-50 dark:bg-gray-800/80 border border-gray-200 dark:border-gray-700/60"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <img
                          src={item.avatar}
                          alt={item.fullName}
                          className="w-10 h-10 rounded-xl object-cover ring-2 ring-purple-500/30 flex-shrink-0"
                        />
                        <div className="min-w-0">
                          <p className="font-bold text-xs truncate text-gray-900 dark:text-white">
                            {item.fullName}
                          </p>
                          <p className="text-[11px] text-purple-500 truncate">@{item.username}</p>
                          <span
                            className={`text-[9px] px-2 py-0.5 rounded-full font-semibold mt-0.5 inline-block ${
                              item.followsYou && item.youFollow
                                ? 'bg-emerald-500/15 text-emerald-400'
                                : item.followsYou
                                ? 'bg-purple-500/15 text-purple-400'
                                : 'bg-gray-500/15 text-gray-400'
                            }`}
                          >
                            {badge}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 flex-shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setBreakdownModalType(null);
                            onStartChat(item);
                          }}
                          className="px-2.5 py-1 text-xs rounded-lg bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-200 font-semibold"
                        >
                          Chat
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* ADMIN BAN MODAL (IN-APP REPLACEMENT FOR WINDOW.CONFIRM) */}
      {adminBanModalOpen && profileUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md">
          <div className="relative w-full max-w-sm bg-white dark:bg-gray-900 rounded-3xl border border-red-500/40 shadow-2xl p-6">
            <div className="w-12 h-12 rounded-2xl bg-red-500/10 text-red-500 flex items-center justify-center mx-auto mb-3 text-xl">
              <i className="fa-solid fa-shield-halved"></i>
            </div>
            <h3 className="font-bold text-base text-center text-gray-900 dark:text-white mb-1">
              Admin Ban Authority
            </h3>
            <p className="text-xs text-center text-gray-500 dark:text-gray-400 mb-4">
              Permanently delete <b className="text-red-400">@{profileUser.username}</b> ({profileUser.email}) and blacklist their Gmail from ever registering again.
            </p>

            <form onSubmit={handleConfirmAdminBan} className="space-y-3">
              <div>
                <label className="block text-[11px] font-semibold text-gray-400 mb-1">
                  Reason for Ban
                </label>
                <input
                  type="text"
                  value={adminBanReason}
                  onChange={(e) => setAdminBanReason(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white focus:outline-none focus:border-red-500"
                />
              </div>
              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAdminBanModalOpen(false)}
                  disabled={adminBanLoading}
                  className="flex-1 py-2.5 rounded-xl border border-gray-200 dark:border-gray-700 text-xs font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={adminBanLoading}
                  className="flex-1 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-xs font-semibold text-white shadow-lg shadow-red-500/25 flex items-center justify-center gap-1.5"
                >
                  {adminBanLoading ? (
                    <>
                      <i className="fa-solid fa-spinner fa-spin text-xs"></i>
                      <span>Banning...</span>
                    </>
                  ) : (
                    <span>Confirm Ban</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* COMPREHENSIVE SETTINGS & ACCOUNT MODAL */}
      {showAccountModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md">
          <div className="relative w-full max-w-lg bg-white dark:bg-gray-900 rounded-3xl border border-gray-200 dark:border-gray-800 shadow-2xl p-6 max-h-[90vh] flex flex-col">
            {/* Header */}
            <div className="flex items-center justify-between pb-3 border-b border-gray-100 dark:border-gray-800 mb-4">
              <h3 className="font-bold text-base font-display text-gray-900 dark:text-white flex items-center gap-2">
                <i className="fa-solid fa-gear text-purple-500"></i>
                <span>Settings & Account Control</span>
              </h3>
              <button
                type="button"
                aria-label="Close Settings"
                onClick={() => setShowAccountModal(false)}
                className="w-8 h-8 rounded-xl bg-gray-100 dark:bg-gray-800 text-gray-400 hover:text-white flex items-center justify-center transition-colors"
              >
                <i className="fa-solid fa-xmark text-sm"></i>
              </button>
            </div>

            {/* Tab navigation */}
            <div className="flex items-center gap-1 p-1 bg-gray-100 dark:bg-gray-800/60 rounded-2xl mb-4 overflow-x-auto no-scrollbar">
              <button
                type="button"
                onClick={() => setSettingsTab('profile')}
                className={`flex-1 py-2 px-3 rounded-xl text-xs font-semibold transition-all whitespace-nowrap flex items-center justify-center gap-1.5 ${
                  settingsTab === 'profile'
                    ? 'bg-white dark:bg-gray-900 text-purple-600 dark:text-purple-400 shadow-sm'
                    : 'text-gray-500 hover:text-gray-900 dark:hover:text-white'
                }`}
              >
                <i className="fa-solid fa-user-pen text-xs"></i>
                <span>Photos & Bio</span>
              </button>
              <button
                type="button"
                onClick={() => setSettingsTab('username')}
                className={`flex-1 py-2 px-3 rounded-xl text-xs font-semibold transition-all whitespace-nowrap flex items-center justify-center gap-1.5 ${
                  settingsTab === 'username'
                    ? 'bg-white dark:bg-gray-900 text-purple-600 dark:text-purple-400 shadow-sm'
                    : 'text-gray-500 hover:text-gray-900 dark:hover:text-white'
                }`}
              >
                <i className="fa-solid fa-at text-xs"></i>
                <span>Username</span>
              </button>
              <button
                type="button"
                onClick={() => setSettingsTab('security')}
                className={`flex-1 py-2 px-3 rounded-xl text-xs font-semibold transition-all whitespace-nowrap flex items-center justify-center gap-1.5 ${
                  settingsTab === 'security'
                    ? 'bg-white dark:bg-gray-900 text-purple-600 dark:text-purple-400 shadow-sm'
                    : 'text-gray-500 hover:text-gray-900 dark:hover:text-white'
                }`}
              >
                <i className="fa-solid fa-shield-halved text-xs"></i>
                <span>Password</span>
              </button>
              <button
                type="button"
                onClick={() => setSettingsTab('privacy')}
                className={`flex-1 py-2 px-3 rounded-xl text-xs font-semibold transition-all whitespace-nowrap flex items-center justify-center gap-1.5 ${
                  settingsTab === 'privacy'
                    ? 'bg-white dark:bg-gray-900 text-purple-600 dark:text-purple-400 shadow-sm'
                    : 'text-gray-500 hover:text-gray-900 dark:hover:text-white'
                }`}
              >
                <i className="fa-solid fa-lock text-xs"></i>
                <span>Privacy</span>
              </button>
              <button
                type="button"
                onClick={() => setSettingsTab('danger')}
                className={`flex-1 py-2 px-3 rounded-xl text-xs font-semibold transition-all whitespace-nowrap flex items-center justify-center gap-1.5 ${
                  settingsTab === 'danger'
                    ? 'bg-amber-500/10 text-amber-500 shadow-sm'
                    : 'text-gray-500 hover:text-amber-400'
                }`}
              >
                <i className="fa-solid fa-user-slash text-xs"></i>
                <span>Deactivation</span>
              </button>
            </div>

            {/* Tab Body */}
            <div className="flex-1 overflow-y-auto no-scrollbar space-y-4 pr-1">
              {/* TAB 1: PROFILE & PHOTOS */}
              {settingsTab === 'profile' && (
                <div className="space-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-gray-500 dark:text-gray-400 mb-2">
                      Profile Picture (DP) & Cover Banner
                    </label>
                    <div className="p-3 rounded-2xl bg-gray-50 dark:bg-gray-800/40 border border-gray-100 dark:border-gray-800 flex items-center gap-3">
                      <img
                        src={currentUser.avatar}
                        alt="Current Avatar"
                        className="w-14 h-14 rounded-2xl object-cover ring-2 ring-purple-500/40"
                      />
                      <div className="flex-1">
                        <p className="text-xs font-bold text-gray-900 dark:text-white mb-1">
                          Profile Avatar (DP)
                        </p>
                        <p className="text-[11px] text-gray-400 mb-2">
                          Update your photo anytime without limits.
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setShowAccountModal(false);
                            handleOpenEdit();
                          }}
                          className="px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white font-semibold text-xs transition-colors flex items-center gap-1.5 inline-flex"
                        >
                          <i className="fa-solid fa-camera text-xs"></i>
                          <span>Change Photo & Banner</span>
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="p-3 rounded-2xl bg-purple-500/10 border border-purple-500/20">
                    <p className="text-xs font-semibold text-purple-400 mb-1 flex items-center gap-1.5">
                      <i className="fa-solid fa-circle-info"></i>
                      <span>Unlimited Photo Updates</span>
                    </p>
                    <p className="text-[11px] text-gray-400 leading-relaxed">
                      You can change your profile picture and cover banner as often as you like from the Edit Profile screen.
                    </p>
                  </div>
                </div>
              )}

              {/* TAB 2: USERNAME CHANGE (WITH 30-DAY RATE LIMIT) */}
              {settingsTab === 'username' && (
                <div className="space-y-4">
                  {(() => {
                    const status = canChangeUsername(currentUser.usernameChanges);
                    return (
                      <>
                        <div className="p-4 rounded-2xl bg-gray-50 dark:bg-gray-800/50 border border-gray-100 dark:border-gray-800">
                          <div className="flex items-center justify-between mb-2">
                            <span className="text-xs font-bold text-gray-500 dark:text-gray-400">
                              Current Username
                            </span>
                            <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-purple-500/15 text-purple-400">
                              @{currentUser.username}
                            </span>
                          </div>
                          <div className="flex items-center justify-between text-xs text-gray-400 pt-2 border-t border-gray-200 dark:border-gray-700/50">
                            <span>Monthly Allowance:</span>
                            <span className="font-bold text-gray-900 dark:text-white">
                              {status.remaining} of 2 changes remaining
                            </span>
                          </div>
                        </div>

                        {!status.allowed ? (
                          <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30">
                            <h4 className="font-bold text-xs text-amber-400 flex items-center gap-1.5 mb-1">
                              <i className="fa-solid fa-clock"></i> Limit Reached (2 changes / 30 days)
                            </h4>
                            <p className="text-[11px] text-gray-400 leading-relaxed">
                              You have used your 2 username updates for this 30-day window.{' '}
                              {status.nextResetTimestamp && (
                                <span>
                                  Next change will become available on{' '}
                                  <b className="text-amber-300">
                                    {new Date(status.nextResetTimestamp).toLocaleDateString()}
                                  </b>.
                                </span>
                              )}
                            </p>
                          </div>
                        ) : (
                          <form onSubmit={handleChangeUsername} className="space-y-3">
                            <div>
                              <label className="block text-xs font-semibold text-gray-500 dark:text-gray-400 mb-1">
                                New Username
                              </label>
                              <div className="relative">
                                <span className="absolute left-3.5 top-2.5 text-xs font-bold text-purple-400">
                                  @
                                </span>
                                <input
                                  type="text"
                                  value={newUsername}
                                  onChange={(e) => setNewUsername(e.target.value)}
                                  placeholder="new_username"
                                  className="w-full pl-8 pr-4 py-2.5 text-xs rounded-xl bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white focus:outline-none focus:border-purple-500"
                                />
                              </div>
                              <p className="text-[10px] text-gray-400 mt-1">
                                Letters, numbers, and underscores only. Max 2 changes per 30-day window.
                              </p>
                            </div>
                            <button
                              type="submit"
                              disabled={usernameSaving || !newUsername.trim()}
                              className="w-full py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-semibold text-xs shadow-md transition-colors disabled:opacity-50 flex items-center justify-center gap-1.5"
                            >
                              {usernameSaving ? (
                                <>
                                  <i className="fa-solid fa-spinner fa-spin text-xs"></i>
                                  <span>Updating Username...</span>
                                </>
                              ) : (
                                <span>Save Username</span>
                              )}
                            </button>
                          </form>
                        )}
                      </>
                    );
                  })()}
                </div>
              )}

              {/* TAB 3: PASSWORD CHANGE, 2-STEP VERIFICATION & ACTIVE DEVICES */}
              {settingsTab === 'security' && (
                <div className="space-y-4">
                  {/* Two-Step Verification Card */}
                  <div className="p-4 rounded-2xl bg-purple-500/5 border border-purple-500/25 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <div className="w-9 h-9 rounded-xl bg-purple-600/20 text-purple-400 flex items-center justify-center flex-shrink-0">
                          <i className="fa-solid fa-shield-halved text-sm"></i>
                        </div>
                        <div>
                          <h4 className="font-bold text-xs text-gray-900 dark:text-white">
                            2-Step Verification Password
                          </h4>
                          <p className="text-[11px] text-gray-400">
                            Extra password required after normal login on any device.
                          </p>
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold flex-shrink-0 ${
                          currentUser.twoStepEnabled
                            ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                            : 'bg-gray-200 dark:bg-gray-800 text-gray-500 dark:text-gray-400'
                        }`}
                      >
                        {currentUser.twoStepEnabled ? 'Active' : 'Off'}
                      </span>
                    </div>

                    <form onSubmit={handleSaveTwoStep} className="space-y-2.5">
                      <div className="relative">
                        <input
                          type={showTwoStepPassInput ? 'text' : 'password'}
                          aria-label="2-Step Verification Password"
                          value={twoStepPassInput}
                          onChange={(e) => setTwoStepPassInput(e.target.value)}
                          placeholder={
                            currentUser.twoStepEnabled
                              ? 'Enter new 2-step password to update (min 4 chars)'
                              : 'Set 2-Step Verification password (min 4 chars)'
                          }
                          className="w-full pl-3.5 pr-10 py-2.5 text-xs rounded-xl bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white focus:outline-none focus:border-purple-500"
                        />
                        <button
                          type="button"
                          aria-label={showTwoStepPassInput ? 'Hide 2-step password' : 'Show 2-step password'}
                          onClick={() => setShowTwoStepPassInput(!showTwoStepPassInput)}
                          className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-400 hover:text-gray-200"
                        >
                          <i className={`fa-solid ${showTwoStepPassInput ? 'fa-eye-slash' : 'fa-eye'} text-xs`}></i>
                        </button>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="submit"
                          disabled={twoStepSaving || twoStepPassInput.trim().length < 4}
                          className="flex-1 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 disabled:opacity-50 text-white font-semibold text-xs shadow-sm transition-colors flex items-center justify-center gap-1.5"
                        >
                          {twoStepSaving ? (
                            <i className="fa-solid fa-spinner fa-spin text-xs"></i>
                          ) : (
                            <i className="fa-solid fa-key text-xs"></i>
                          )}
                          <span>{currentUser.twoStepEnabled ? 'Update 2-Step Password' : 'Enable 2-Step Verification'}</span>
                        </button>
                        {currentUser.twoStepEnabled && (
                          <button
                            type="button"
                            disabled={twoStepSaving}
                            onClick={handleDisableTwoStep}
                            className="px-3 py-2 rounded-xl bg-red-600/15 hover:bg-red-600 text-red-400 hover:text-white border border-red-500/30 text-xs font-semibold transition-colors"
                          >
                            Turn Off
                          </button>
                        )}
                      </div>
                    </form>
                  </div>

                  {/* Change Login Password Form */}
                  <form onSubmit={handleChangePassword} className="space-y-3 pt-1 border-t border-gray-100 dark:border-gray-800">
                    <h4 className="font-bold text-xs text-gray-900 dark:text-white flex items-center gap-1.5 pt-1">
                      <i className="fa-solid fa-lock text-purple-400"></i>
                      <span>Change Login Password</span>
                    </h4>
                    <div>
                      <label className="block text-xs font-semibold text-gray-500 dark:text-gray-400 mb-1">
                        Current Password
                      </label>
                      <div className="relative">
                        <input
                          type={showCurrentPassword ? 'text' : 'password'}
                          value={currentPassword}
                          onChange={(e) => setCurrentPassword(e.target.value)}
                          placeholder="Enter current password"
                          className="w-full pl-3.5 pr-10 py-2.5 text-xs rounded-xl bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white focus:outline-none focus:border-purple-500"
                        />
                        <button
                          type="button"
                          aria-label={showCurrentPassword ? 'Hide current password' : 'Show current password'}
                          onClick={() => setShowCurrentPassword(!showCurrentPassword)}
                          className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-400 hover:text-gray-200"
                        >
                          <i className={`fa-solid ${showCurrentPassword ? 'fa-eye-slash' : 'fa-eye'} text-xs`}></i>
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-500 dark:text-gray-400 mb-1">
                        New Password
                      </label>
                      <div className="relative">
                        <input
                          type={showNewPassword ? 'text' : 'password'}
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          placeholder="Enter new password (min 6 characters)"
                          className="w-full pl-3.5 pr-10 py-2.5 text-xs rounded-xl bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white focus:outline-none focus:border-purple-500"
                        />
                        <button
                          type="button"
                          aria-label={showNewPassword ? 'Hide new password' : 'Show new password'}
                          onClick={() => setShowNewPassword(!showNewPassword)}
                          className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-400 hover:text-gray-200"
                        >
                          <i className={`fa-solid ${showNewPassword ? 'fa-eye-slash' : 'fa-eye'} text-xs`}></i>
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-500 dark:text-gray-400 mb-1">
                        Confirm New Password
                      </label>
                      <div className="relative">
                        <input
                          type={showConfirmPassword ? 'text' : 'password'}
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          placeholder="Repeat new password"
                          className="w-full pl-3.5 pr-10 py-2.5 text-xs rounded-xl bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white focus:outline-none focus:border-purple-500"
                        />
                        <button
                          type="button"
                          aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                          onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                          className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-400 hover:text-gray-200"
                        >
                          <i className={`fa-solid ${showConfirmPassword ? 'fa-eye-slash' : 'fa-eye'} text-xs`}></i>
                        </button>
                      </div>
                    </div>

                    <label className="flex items-center gap-2 text-[11px] text-gray-500 dark:text-gray-400 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={revokeOthersOnPasswordChange}
                        onChange={(e) => setRevokeOthersOnPasswordChange(e.target.checked)}
                        className="rounded border-gray-600 text-purple-600 focus:ring-purple-500"
                      />
                      <span>Also sign out other logged-in mobiles after changing password</span>
                    </label>

                    <button
                      type="submit"
                      disabled={passwordSaving || !currentPassword || !newPassword}
                      className="w-full py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-semibold text-xs shadow-md transition-colors disabled:opacity-50 flex items-center justify-center gap-1.5"
                    >
                      {passwordSaving ? (
                        <>
                          <i className="fa-solid fa-spinner fa-spin text-xs"></i>
                          <span>Updating Password...</span>
                        </>
                      ) : (
                        <span>Update Password</span>
                      )}
                    </button>
                  </form>

                  {/* Remote Session Log Out */}
                  <div className="p-3 rounded-2xl bg-gray-50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-800 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-bold text-gray-900 dark:text-white">Active Mobile Sessions</p>
                      <p className="text-[11px] text-gray-400">Sign out your account from all other phones immediately.</p>
                    </div>
                    <button
                      type="button"
                      disabled={revokingOtherDevices}
                      onClick={handleRevokeOtherDevices}
                      className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold flex-shrink-0 transition-colors"
                    >
                      {revokingOtherDevices ? 'Signing Out...' : 'Sign Out Others'}
                    </button>
                  </div>
                </div>
              )}

              {/* TAB: ACCOUNT PRIVACY (PUBLIC VS PRIVATE & LAST SEEN) */}
              {settingsTab === 'privacy' && (
                <div className="space-y-4">
                  {/* Private Account Switch */}
                  <div className="p-4 rounded-2xl bg-gray-50 dark:bg-gray-800/40 border border-gray-100 dark:border-gray-800">
                    <div className="flex items-center justify-between mb-3">
                      <div className="flex items-center gap-2.5">
                        <div className="w-9 h-9 rounded-xl bg-purple-500/20 text-purple-400 flex items-center justify-center">
                          <i className={`fa-solid ${currentUser.isPrivate ? 'fa-lock' : 'fa-globe'}`}></i>
                        </div>
                        <div>
                          <h4 className="font-bold text-xs text-gray-900 dark:text-white">
                            Private Account
                          </h4>
                          <p className="text-[11px] text-gray-400">
                            {currentUser.isPrivate ? 'Currently Private: Follow requests required' : 'Currently Public: Anyone can follow you'}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        aria-label="Toggle Private Account"
                        disabled={togglingPrivacy}
                        onClick={handleTogglePrivacy}
                        className={`w-12 h-6 rounded-full transition-colors relative flex items-center px-0.5 ${
                          currentUser.isPrivate ? 'bg-purple-600' : 'bg-gray-300 dark:bg-gray-700'
                        }`}
                      >
                        <span
                          className={`w-5 h-5 rounded-full bg-white shadow-md transform transition-transform ${
                            currentUser.isPrivate ? 'translate-x-6' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>
                    <p className="text-[11px] text-gray-400 leading-relaxed">
                      When your account is private, only people you approve can see your photos, videos, and follow you. People will send you follow requests for approval.
                    </p>
                  </div>

                  {/* Last Seen & Online Status Privacy Selector */}
                  <div className="p-4 rounded-2xl bg-gray-50 dark:bg-gray-800/40 border border-gray-100 dark:border-gray-800 space-y-3">
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center">
                        <i className="fa-solid fa-circle-dot text-sm"></i>
                      </div>
                      <div>
                        <h4 className="font-bold text-xs text-gray-900 dark:text-white">
                          Last Seen & Online Status
                        </h4>
                        <p className="text-[11px] text-gray-400">
                          Choose who can see when you are active on NOVA
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => handleUpdateLastSeenPrivacy('everyone')}
                        className={`py-2 px-3 rounded-xl text-xs font-semibold border transition-all flex flex-col items-center gap-1.5 ${
                          (currentUser.lastSeenPrivacy || 'everyone') === 'everyone'
                            ? 'bg-purple-600/20 border-purple-500 text-purple-400 font-bold shadow-sm ring-1 ring-purple-500/40'
                            : 'bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800'
                        }`}
                      >
                        <i className="fa-solid fa-earth-americas text-xs"></i>
                        <span>Everyone</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleUpdateLastSeenPrivacy('followers')}
                        className={`py-2 px-3 rounded-xl text-xs font-semibold border transition-all flex flex-col items-center gap-1.5 ${
                          currentUser.lastSeenPrivacy === 'followers'
                            ? 'bg-purple-600/20 border-purple-500 text-purple-400 font-bold shadow-sm ring-1 ring-purple-500/40'
                            : 'bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800'
                        }`}
                      >
                        <i className="fa-solid fa-user-group text-xs"></i>
                        <span>Followers</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleUpdateLastSeenPrivacy('nobody')}
                        className={`py-2 px-3 rounded-xl text-xs font-semibold border transition-all flex flex-col items-center gap-1.5 ${
                          currentUser.lastSeenPrivacy === 'nobody'
                            ? 'bg-purple-600/20 border-purple-500 text-purple-400 font-bold shadow-sm ring-1 ring-purple-500/40'
                            : 'bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800'
                        }`}
                      >
                        <i className="fa-solid fa-eye-slash text-xs"></i>
                        <span>Nobody</span>
                      </button>
                    </div>

                    <p className="text-[11px] text-gray-400 leading-relaxed">
                      {(currentUser.lastSeenPrivacy || 'everyone') === 'everyone'
                        ? 'Anyone on NOVA can see your live Online indicator and when you were last active.'
                        : currentUser.lastSeenPrivacy === 'followers'
                        ? 'Only people who follow you or you follow can see your Online status and last seen.'
                        : 'Your Online status and last seen are hidden from all other users. You appear offline.'}
                    </p>
                  </div>

                  {/* Blocked Accounts Manager */}
                  <div className="p-4 rounded-2xl bg-gray-50 dark:bg-gray-800/40 border border-gray-100 dark:border-gray-800 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2.5">
                        <div className="w-9 h-9 rounded-xl bg-rose-500/20 text-rose-400 flex items-center justify-center">
                          <i className="fa-solid fa-ban text-sm"></i>
                        </div>
                        <div>
                          <h4 className="font-bold text-xs text-gray-900 dark:text-white">
                            Blocked Accounts ({blockedProfiles.length})
                          </h4>
                          <p className="text-[11px] text-gray-400">
                            Blocked accounts cannot see your ID, posts, reels, stories, or message you.
                          </p>
                        </div>
                      </div>
                    </div>

                    {loadingBlocked ? (
                      <p className="text-[11px] text-gray-400">Loading blocked accounts...</p>
                    ) : blockedProfiles.length === 0 ? (
                      <p className="text-[11px] text-gray-500">You have not blocked any NOVA accounts.</p>
                    ) : (
                      <div className="space-y-2 max-h-40 overflow-y-auto">
                        {blockedProfiles.map((bu) => (
                          <div
                            key={bu.uid}
                            className="flex items-center justify-between gap-2 p-2 rounded-xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <img
                                src={bu.avatar}
                                alt={bu.fullName}
                                className="w-8 h-8 rounded-full object-cover flex-shrink-0"
                              />
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-gray-900 dark:text-white truncate">{bu.fullName}</p>
                                <p className="text-[10px] text-gray-500 truncate">@{bu.username}</p>
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={blockActionLoading}
                              onClick={() => handleToggleBlock(bu.uid, false)}
                              className="px-2.5 py-1 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-[11px] font-bold cursor-pointer"
                            >
                              Unblock
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* TAB 4: DEACTIVATION & ACCOUNT ACTIONS */}
              {settingsTab === 'danger' && (
                <div className="space-y-4">
                  {/* Log Out Current Session */}
                  <div className="p-4 rounded-2xl bg-gray-50 dark:bg-gray-800/60 border border-gray-200 dark:border-gray-800">
                    <h4 className="font-bold text-xs text-gray-900 dark:text-white flex items-center gap-1.5 mb-1">
                      <i className="fa-solid fa-arrow-right-from-bracket text-purple-400"></i> Log Out of Session
                    </h4>
                    <p className="text-[11px] text-gray-400 leading-relaxed mb-3">
                      Safely log out of your NOVA account on this device. You can log right back in with your username/Gmail and password.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setShowAccountModal(false);
                        onLogout();
                      }}
                      className="w-full py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-semibold text-xs shadow-md shadow-purple-600/25 transition-colors flex items-center justify-center gap-1.5"
                    >
                      <i className="fa-solid fa-arrow-right-from-bracket"></i>
                      <span>Log Out Now</span>
                    </button>
                  </div>

                  {/* Temporary Deactivation */}
                  <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30">
                    <h4 className="font-bold text-xs text-amber-400 flex items-center gap-1.5 mb-1">
                      <i className="fa-solid fa-moon"></i> Temporarily Deactivate Account
                    </h4>
                    <p className="text-[11px] text-gray-400 leading-relaxed mb-3">
                      Your profile, posts, and stories will be hidden. You can sign in anytime to reactivate your account immediately.
                    </p>
                    <button
                      type="button"
                      onClick={handleDeactivate}
                      disabled={accountActionLoading}
                      className="w-full py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-semibold text-xs shadow-sm transition-colors flex items-center justify-center gap-1.5"
                    >
                      {accountActionLoading ? (
                        <>
                          <i className="fa-solid fa-spinner fa-spin text-xs"></i>
                          <span>Deactivating...</span>
                        </>
                      ) : (
                        <span>Deactivate Account</span>
                      )}
                    </button>
                  </div>

                  {/* Permanent Deletion */}
                  <div className="p-4 rounded-2xl bg-red-500/10 border border-red-500/30">
                    <h4 className="font-bold text-xs text-red-400 flex items-center gap-1.5 mb-1">
                      <i className="fa-solid fa-trash"></i> Permanently Delete Account Forever
                    </h4>
                    <p className="text-[11px] text-gray-400 leading-relaxed mb-3">
                      This action cannot be undone. All your posts, photos, comments, and account credentials will be erased forever.
                    </p>

                    <form onSubmit={handleDeleteForever} className="space-y-2.5">
                      <div className="relative">
                        <input
                          type={showDeletePassword ? 'text' : 'password'}
                          value={deletePassword}
                          onChange={(e) => setDeletePassword(e.target.value)}
                          placeholder="Enter your password to confirm deletion"
                          className="w-full pl-3.5 pr-10 py-2.5 text-xs rounded-xl bg-white dark:bg-gray-800 border border-red-500/30 text-gray-900 dark:text-white focus:outline-none"
                        />
                        <button
                          type="button"
                          aria-label={showDeletePassword ? 'Hide password' : 'Show password'}
                          onClick={() => setShowDeletePassword(!showDeletePassword)}
                          className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-400 hover:text-gray-200"
                        >
                          <i className={`fa-solid ${showDeletePassword ? 'fa-eye-slash' : 'fa-eye'} text-xs`}></i>
                        </button>
                      </div>
                      <button
                        type="submit"
                        disabled={accountActionLoading || !deletePassword}
                        className="w-full py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white font-semibold text-xs shadow-md shadow-red-500/25 transition-colors disabled:opacity-50 flex items-center justify-center gap-1.5"
                      >
                        {accountActionLoading ? (
                          <>
                            <i className="fa-solid fa-spinner fa-spin text-xs"></i>
                            <span>Deleting Forever...</span>
                          </>
                        ) : (
                          <span>Delete My Account Forever</span>
                        )}
                      </button>
                    </form>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* PENDING FOLLOW REQUESTS MODAL */}
      {showRequestsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fade-in">
          <div className="relative w-full max-w-md bg-white dark:bg-gray-900 rounded-3xl border border-purple-500/40 p-6 shadow-2xl max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100 dark:border-gray-800 mb-4">
              <h3 className="font-bold text-base text-gray-900 dark:text-white flex items-center gap-2">
                <i className="fa-solid fa-user-clock text-purple-500"></i> Follow Requests
              </h3>
              <button
                type="button"
                onClick={() => setShowRequestsModal(false)}
                className="w-8 h-8 rounded-full bg-gray-100 dark:bg-gray-800 text-gray-400 hover:text-white flex items-center justify-center"
              >
                <i className="fa-solid fa-xmark text-sm"></i>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-3 no-scrollbar pr-1">
              {loadingRequests ? (
                <div className="text-center py-12 text-xs text-gray-400">
                  <i className="fa-solid fa-spinner fa-spin text-2xl text-purple-500 mb-2 block"></i>
                  <span>Loading requests...</span>
                </div>
              ) : pendingRequests.length === 0 ? (
                <div className="text-center py-12 text-xs text-gray-400">
                  <i className="fa-solid fa-check text-2xl text-emerald-500 mb-2 block"></i>
                  <span>No pending follow requests.</span>
                </div>
              ) : (
                pendingRequests.map((reqUser) => (
                  <div
                    key={reqUser.uid}
                    className="p-3 rounded-2xl bg-gray-50 dark:bg-gray-800/80 border border-gray-200 dark:border-gray-700/60 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <img
                        src={reqUser.avatar}
                        alt={reqUser.fullName}
                        className="w-10 h-10 rounded-2xl object-cover ring-2 ring-purple-500/30"
                      />
                      <div className="min-w-0">
                        <p className="font-bold text-xs text-gray-900 dark:text-white truncate">
                          {reqUser.fullName}
                        </p>
                        <p className="text-[11px] text-purple-400 font-medium">
                          @{reqUser.username}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      <button
                        type="button"
                        onClick={() => handleRespondRequest(reqUser.uid, 'accept')}
                        className="px-3 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-semibold text-xs shadow-sm flex items-center gap-1"
                      >
                        <i className="fa-solid fa-check text-[10px]"></i>
                        <span>Accept</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRespondRequest(reqUser.uid, 'decline')}
                        className="px-2.5 py-1.5 rounded-xl bg-gray-200 dark:bg-gray-700 hover:bg-gray-300 dark:hover:bg-gray-600 text-gray-700 dark:text-gray-300 font-semibold text-xs"
                      >
                        Decline
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
