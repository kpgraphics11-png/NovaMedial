import React, { useEffect, useMemo, useState } from 'react';
import { FollowUserItem, User } from '../types/index.ts';
import { api } from '../services/api.ts';
import { buildShareableContentUrl } from '../utils/socialLogic.ts';
import { useBackInterceptor } from '../utils/backNavigation.ts';
import { DEFAULT_HUMAN_AVATAR } from './AuthModal.tsx';

export interface ShareableContentPayload {
  type: 'post' | 'reel' | 'story';
  id: string;
  authorId: string;
  authorName: string;
  authorUsername: string;
  authorIsPrivate?: boolean;
  caption?: string;
  mediaUrl?: string | null;
  isVideo?: boolean;
}

interface ShareContentModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: User;
  content: ShareableContentPayload | null;
  onShared?: (recipients: User[]) => void;
  onShowToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const ShareContentModal: React.FC<ShareContentModalProps> = ({
  isOpen,
  onClose,
  currentUser,
  content,
  onShared,
  onShowToast
}) => {
  const [contacts, setContacts] = useState<FollowUserItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<User[]>([]);
  const [loadingContacts, setLoadingContacts] = useState(false);
  const [searching, setSearching] = useState(false);
  const [sendingUid, setSendingUid] = useState<string | null>(null);
  const [sentUids, setSentUids] = useState<string[]>([]);
  const [customNote, setCustomNote] = useState('');

  useBackInterceptor(isOpen, onClose);

  useEffect(() => {
    if (!isOpen) return;
    setSearchQuery('');
    setSearchResults([]);
    setSentUids([]);
    setCustomNote('');
    setLoadingContacts(true);

    api.getFollowBreakdown(currentUser.uid)
      .then((res) => {
        const merged = new Map<string, FollowUserItem>();
        [...(res.following || []), ...(res.followers || [])].forEach((u) => {
          if (u && u.uid !== currentUser.uid && !(currentUser.blockedUsers || []).includes(u.uid)) {
            merged.set(u.uid, u);
          }
        });
        setContacts(Array.from(merged.values()));
      })
      .finally(() => setLoadingContacts(false));
  }, [isOpen, currentUser.uid]);

  useEffect(() => {
    if (!isOpen) return;
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setSearchResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const found = await api.searchUsers(trimmed, currentUser.uid);
        setSearchResults(
          found.filter(
            (u) => u.uid !== currentUser.uid && !(currentUser.blockedUsers || []).includes(u.uid)
          )
        );
      } finally {
        setSearching(false);
      }
    }, 220);
    return () => clearTimeout(timer);
  }, [isOpen, searchQuery, currentUser.uid]);

  const displayedUsers = useMemo(() => {
    const trimmed = searchQuery.trim().toLowerCase();
    if (!trimmed) return contacts;

    const map = new Map<string, User>();
    contacts.forEach((c) => {
      if (
        c.username.toLowerCase().includes(trimmed) ||
        c.fullName.toLowerCase().includes(trimmed) ||
        String((c as any).email || '').toLowerCase().includes(trimmed)
      ) {
        map.set(c.uid, c);
      }
    });
    searchResults.forEach((u) => map.set(u.uid, u));
    return Array.from(map.values());
  }, [contacts, searchResults, searchQuery]);

  if (!isOpen || !content) return null;

  const shareUrl = buildShareableContentUrl(
    typeof window !== 'undefined' ? window.location.origin : '',
    content.type,
    content.id
  );
  const canSharePublicLink = !content.authorIsPrivate || currentUser.role === 'admin';

  const handleSendToUser = async (target: User) => {
    if (sentUids.includes(target.uid) || sendingUid === target.uid) return;
    setSendingUid(target.uid);
    try {
      const label =
        content.type === 'reel' ? 'Reel' : content.type === 'story' ? 'Story' : 'Post';
      const defaultMsg =
        customNote.trim() ||
        `Shared a ${label} by @${content.authorUsername}`;

      await api.sendMessage({
        senderId: currentUser.uid,
        receiverId: target.uid,
        text: defaultMsg,
        sharedContent: {
          type: content.type,
          id: content.id,
          authorId: content.authorId,
          authorName: content.authorName,
          authorUsername: content.authorUsername,
          caption: content.caption,
          mediaUrl: content.mediaUrl,
          isVideo: content.isVideo
        }
      });

      if (content.type === 'post') {
        api.sharePost(content.id, currentUser.uid).catch(() => {});
      }
      setSentUids((prev) => [...prev, target.uid]);
      onShared?.([target]);
      onShowToast(`Sent ${label} to @${target.username}`, 'success');
    } catch (err: any) {
      onShowToast(err?.message || `Could not send to @${target.username}`, 'error');
    } finally {
      setSendingUid(null);
    }
  };

  const handleCopyLink = async () => {
    if (!canSharePublicLink) {
      onShowToast('This creator account is private — link sharing is restricted. Send directly in NOVA chat above!', 'error');
      return;
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      if (content.type === 'post') api.sharePost(content.id, currentUser.uid).catch(() => {});
      onShowToast('Share link copied!', 'success');
    } catch {
      onShowToast(`Link: ${shareUrl}`, 'info');
    }
  };

  const handleNativeShare = async () => {
    if (!canSharePublicLink) {
      onShowToast('Private accounts can only be shared via NOVA direct chat above.', 'error');
      return;
    }
    try {
      if (typeof navigator !== 'undefined' && navigator.share) {
        await navigator.share({
          title: `${content.authorName} on NOVA`,
          text: content.caption || `Check out @${content.authorUsername}'s ${content.type} on NOVA`,
          url: shareUrl
        });
        if (content.type === 'post') api.sharePost(content.id, currentUser.uid).catch(() => {});
        onShowToast('Shared!', 'success');
      } else {
        await handleCopyLink();
      }
    } catch {}
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label="Share on NOVA"
      data-testid="share-content-modal"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md bg-white dark:bg-[#111216] border border-zinc-200 dark:border-zinc-800 rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[85dvh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-zinc-900 dark:text-white flex items-center gap-2">
              <i className="fa-regular fa-paper-plane text-[#0095F6]"></i>
              <span>Send to NOVA Friends</span>
            </h3>
            <p className="text-[11px] text-zinc-500">
              Followers, Following, or search any active NOVA account
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share sheet"
            className="w-8 h-8 rounded-xl bg-zinc-100 dark:bg-zinc-800 text-zinc-500 hover:text-zinc-900 dark:hover:text-white flex items-center justify-center cursor-pointer"
          >
            <i className="fa-solid fa-xmark"></i>
          </button>
        </div>

        {/* Search & Optional Message */}
        <div className="p-3.5 space-y-2.5 border-b border-zinc-100 dark:border-zinc-800/80">
          <div className="relative">
            <i className="fa-solid fa-magnifying-glass absolute left-3.5 top-1/2 -translate-y-1/2 text-xs text-zinc-400"></i>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search NOVA users by name, @username, email, or phone..."
              className="w-full pl-9 pr-8 py-2 bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl text-xs text-zinc-900 dark:text-white placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#0095F6]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 cursor-pointer"
              >
                <i className="fa-solid fa-circle-xmark text-xs"></i>
              </button>
            )}
          </div>
          <input
            type="text"
            value={customNote}
            onChange={(e) => setCustomNote(e.target.value)}
            placeholder="Write an optional message with this share..."
            className="w-full px-3.5 py-2 bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800 rounded-xl text-xs text-zinc-900 dark:text-white placeholder-zinc-400 focus:outline-none focus:ring-1 focus:ring-[#0095F6]"
          />
        </div>

        {/* Followers / Following / Search Results */}
        <div className="flex-1 overflow-y-auto px-3 py-2 space-y-1 min-h-[180px]">
          {loadingContacts || searching ? (
            <div className="py-10 text-center text-xs text-zinc-400">
              <i className="fa-solid fa-spinner fa-spin mr-1.5"></i>
              Loading NOVA users...
            </div>
          ) : displayedUsers.length === 0 ? (
            <div className="py-10 text-center space-y-1">
              <i className="fa-solid fa-user-group text-2xl text-zinc-300 dark:text-zinc-700"></i>
              <p className="text-xs font-semibold text-zinc-500">
                {searchQuery.trim()
                  ? `No active NOVA user found matching "${searchQuery}"`
                  : 'Follow friends or type a username above to send directly.'}
              </p>
            </div>
          ) : (
            displayedUsers.map((u) => {
              const isSent = sentUids.includes(u.uid);
              const isSending = sendingUid === u.uid;
              return (
                <div
                  key={u.uid}
                  className="flex items-center justify-between gap-3 p-2.5 rounded-2xl hover:bg-zinc-50 dark:hover:bg-zinc-900/70 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <img
                      src={u.avatar || DEFAULT_HUMAN_AVATAR}
                      alt={u.fullName}
                      className="w-10 h-10 rounded-full object-cover bg-zinc-200 dark:bg-zinc-800 flex-shrink-0"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-zinc-900 dark:text-white truncate">{u.fullName}</p>
                      <p className="text-[11px] text-zinc-500 truncate">
                        @{u.username}
                        {(u.matchedEmail || (u.emailMatch && u.email)) ? ` · ${u.matchedEmail || u.email}` : ''}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={isSent || isSending}
                    onClick={() => handleSendToUser(u)}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex-shrink-0 ${
                      isSent
                        ? 'bg-emerald-500/15 text-emerald-500 border border-emerald-500/30'
                        : 'bg-[#0095F6] hover:bg-[#0085DC] text-white shadow-sm'
                    }`}
                  >
                    {isSending ? 'Sending...' : isSent ? 'Sent ✓' : 'Send'}
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* Footer: Other Mobile Apps & Public Share Link */}
        <div className="px-4 py-3 bg-zinc-50 dark:bg-zinc-900/90 border-t border-zinc-200 dark:border-zinc-800 space-y-2">
          <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">
            Other Mobile Apps &amp; Share Link
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleNativeShare}
              className="py-2 px-2 rounded-xl bg-white dark:bg-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-700 border border-zinc-200 dark:border-zinc-700 text-xs font-semibold text-zinc-800 dark:text-zinc-200 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <i className="fa-solid fa-share-nodes text-[#0095F6]"></i>
              <span>Other Apps</span>
            </button>
            <button
              type="button"
              onClick={handleCopyLink}
              className="py-2 px-2 rounded-xl bg-white dark:bg-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-700 border border-zinc-200 dark:border-zinc-700 text-xs font-semibold text-zinc-800 dark:text-zinc-200 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <i className="fa-solid fa-link text-zinc-500"></i>
              <span>Copy Link</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
