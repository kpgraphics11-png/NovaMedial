import React, { useMemo, useState, useEffect } from 'react';
import { Post, Reel, User } from '../types/index.ts';
import { api } from '../services/api.ts';
import { EditedMediaStage } from './EditedMediaStage.tsx';
import { filterBlockedItemsForViewer } from '../utils/socialLogic.ts';

interface ExploreViewProps {
  currentUser: User;
  posts?: Post[];
  reels?: Reel[];
  onOpenReel?: (reelId: string) => void;
  onOpenPost?: (postId: string) => void;
  onViewProfile: (uid: string) => void;
  onStartChat: (user: User) => void;
  onShowToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const ExploreView: React.FC<ExploreViewProps> = ({
  currentUser,
  posts = [],
  reels = [],
  onOpenReel,
  onOpenPost,
  onViewProfile,
  onStartChat,
  onShowToast
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [discoveredUsers, setDiscoveredUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<'all' | 'reels' | 'posts' | 'spotlight'>('all');
  const [previewMediaUrl, setPreviewMediaUrl] = useState<string | null>(null);

  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      setDiscoveredUsers([]);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const res = await api.searchUsers(q, currentUser.uid, { source: 'explore', log: false });
        if (!cancelled) setDiscoveredUsers(res.filter((u) => u.uid !== currentUser.uid));
      } catch {
        if (!cancelled) onShowToast('Failed to find users', 'error');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 100);

    const auditTimer =
      q.length >= 2
        ? setTimeout(() => {
            if (!cancelled) {
              api.searchUsers(q, currentUser.uid, { source: 'explore', log: true }).catch(() => {});
            }
          }, 700)
        : null;

    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (auditTimer) clearTimeout(auditTimer);
    };
  }, [searchQuery, currentUser.uid, onShowToast]);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    setLoading(true);
    try {
      const res = await api.searchUsers(searchQuery, currentUser.uid, { source: 'explore', log: true });
      setDiscoveredUsers(res.filter((u) => u.uid !== currentUser.uid));
    } catch {
      onShowToast('Failed to find users', 'error');
    } finally {
      setLoading(false);
    }
  };

  const makeSpotlightSvg = (title: string, subtitle: string, c1: string, c2: string) =>
    `data:image/svg+xml;utf8,${encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/></linearGradient></defs><rect width="400" height="400" fill="url(#g)"/><circle cx="320" cy="80" r="90" fill="#ffffff14"/><circle cx="70" cy="330" r="110" fill="#ffffff0d"/><text x="32" y="290" fill="#ffffff" font-family="system-ui,sans-serif" font-size="26" font-weight="700">${title}</text><text x="32" y="330" fill="#ffffffb3" font-family="system-ui,sans-serif" font-size="16">${subtitle}</text></svg>`
    )}`;

  const spotlightMedia = [
    makeSpotlightSvg('Creator Reels', 'Short-form visual stories', '#18181B', '#E1306C'),
    makeSpotlightSvg('NOVA Musify', 'Bollywood & Hollywood studio', '#052E2B', '#10B981'),
    makeSpotlightSvg('Watch Videos', 'Movies, shows & creators inline', '#141417', '#EF4444'),
    makeSpotlightSvg('Encrypted Chat', 'Fast private conversations', '#064E3B', '#25D366'),
    makeSpotlightSvg('Story Stickers', 'Polls, quizzes & live timers', '#1E1B4B', '#4F46E5'),
    makeSpotlightSvg('Creator Insights', 'Real views & engagement stats', '#1F1228', '#DB2777')
  ];

  const visiblePosts = useMemo(
    () => filterBlockedItemsForViewer(posts, currentUser).filter((p) => Boolean(p.mediaUrl)),
    [posts, currentUser]
  );
  const visibleReels = useMemo(
    () => filterBlockedItemsForViewer(reels, currentUser),
    [reels, currentUser]
  );

  type DiscoveryTile =
    | { kind: 'reel'; id: string; reel: Reel; tall?: boolean }
    | { kind: 'post'; id: string; post: Post }
    | { kind: 'spotlight'; id: string; url: string };

  const tiles = useMemo<DiscoveryTile[]>(() => {
    const out: DiscoveryTile[] = [];
    if (categoryFilter === 'reels') {
      visibleReels.forEach((r) => out.push({ kind: 'reel', id: `r_${r.id}`, reel: r, tall: true }));
    } else if (categoryFilter === 'posts') {
      visiblePosts.forEach((p) => out.push({ kind: 'post', id: `p_${p.id}`, post: p }));
    } else if (categoryFilter === 'spotlight') {
      spotlightMedia.forEach((url, i) => out.push({ kind: 'spotlight', id: `s_${i}`, url }));
    } else {
      // Interleave live Reels & Posts in asymmetric masonry style (Screenshot #7)
      const maxLen = Math.max(visibleReels.length, visiblePosts.length);
      for (let i = 0; i < maxLen; i++) {
        if (i < visiblePosts.length) out.push({ kind: 'post', id: `p_${visiblePosts[i].id}`, post: visiblePosts[i] });
        if (i < visibleReels.length) {
          out.push({ kind: 'reel', id: `r_${visibleReels[i].id}`, reel: visibleReels[i], tall: i % 2 === 0 });
        }
      }
      if (out.length < 6) {
        spotlightMedia.slice(0, 6 - out.length).forEach((url, i) =>
          out.push({ kind: 'spotlight', id: `sf_${i}`, url })
        );
      }
    }
    return out;
  }, [categoryFilter, visiblePosts, visibleReels]);

  return (
    <section className="p-3 sm:p-6 max-w-5xl mx-auto">
      <div className="mb-5 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold font-display text-zinc-900 dark:text-white tracking-tight">
            Explore
          </h2>
          <p className="text-xs text-zinc-500 mt-0.5">
            Discover creators, reels, music, and trending moments
          </p>
        </div>

        {/* Interactive Category Tabs */}
        <div className="flex items-center gap-1 p-1 rounded-xl bg-zinc-100 dark:bg-[#121318] border border-zinc-200 dark:border-zinc-800 w-fit">
          {[
            { id: 'all' as const, label: 'All' },
            { id: 'reels' as const, label: 'Reels' },
            { id: 'posts' as const, label: 'Photos' },
            { id: 'spotlight' as const, label: 'Highlights' }
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setCategoryFilter(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                categoryFilter === tab.id
                  ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Search Creators Bar */}
      <div className="mb-6">
        <form onSubmit={handleSearch} className="flex gap-2 mb-3">
          <div className="relative flex-1">
            <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-zinc-400">
              <i className="fa-solid fa-magnifying-glass text-xs"></i>
            </span>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search people by name, @username, email, or phone..."
              className="w-full pl-10 pr-10 py-2.5 text-sm rounded-2xl bg-zinc-100 dark:bg-[#121318] border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-white placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-rose-500 font-medium"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchQuery('')}
                className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-zinc-400 hover:text-zinc-200 cursor-pointer"
              >
                <i className="fa-solid fa-xmark text-xs"></i>
              </button>
            )}
          </div>
          <button
            type="submit"
            className="px-5 py-2.5 rounded-2xl bg-zinc-950 dark:bg-white text-white dark:text-zinc-950 font-semibold text-xs transition-opacity hover:opacity-90 cursor-pointer shrink-0"
          >
            Search
          </button>
        </form>

        {loading && (
          <div className="p-4 text-xs text-zinc-400 text-center flex items-center justify-center gap-2">
            <i className="fa-solid fa-spinner fa-spin text-zinc-400"></i>
            <span>Searching creators...</span>
          </div>
        )}

        {!loading && searchQuery.trim() && discoveredUsers.length === 0 && (
          <div className="text-center py-5 text-zinc-400 rounded-2xl bg-white dark:bg-[#121318] border border-zinc-200 dark:border-zinc-800">
            <p className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">No creators found for &ldquo;{searchQuery}&rdquo;</p>
          </div>
        )}

        {!loading && discoveredUsers.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
            {discoveredUsers.map((u) => (
              <div
                key={u.uid}
                className="p-3 rounded-2xl bg-white dark:bg-[#121318] border border-zinc-200 dark:border-zinc-800 flex items-center justify-between"
              >
                <button
                  type="button"
                  onClick={() => onViewProfile(u.uid)}
                  className="flex items-center gap-3 cursor-pointer min-w-0 text-left"
                >
                  <img src={u.avatar} alt={u.fullName} className="w-10 h-10 rounded-full object-cover ring-1 ring-zinc-300 dark:ring-zinc-700 shrink-0" />
                  <div className="min-w-0">
                    <p className="font-bold text-xs truncate text-zinc-900 dark:text-white">{u.fullName}</p>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">@{u.username}</p>
                  </div>
                </button>
                <button
                  type="button"
                  aria-label={`Message ${u.fullName}`}
                  onClick={() => onStartChat(u)}
                  className="w-9 h-9 rounded-xl bg-zinc-100 dark:bg-zinc-800 hover:bg-emerald-500 hover:text-white text-xs transition-colors flex items-center justify-center cursor-pointer shrink-0"
                >
                  <i className="fa-regular fa-comment"></i>
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Asymmetric Instagram-Style Discovery Masonry Grid (Screenshot #7) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 auto-rows-[160px] sm:auto-rows-[210px] gap-1.5 sm:gap-2.5">
        {tiles.length === 0 ? (
          <div className="col-span-full py-12 text-center text-xs text-zinc-500 dark:text-zinc-400 bg-white dark:bg-[#111115] rounded-2xl border border-zinc-200 dark:border-zinc-800">
            No items in this category yet.
          </div>
        ) : (
          tiles.map((tile) => {
            if (tile.kind === 'reel') {
              return (
                <button
                  key={tile.id}
                  type="button"
                  onClick={() => onOpenReel?.(tile.reel.id)}
                  className={`relative rounded-xl sm:rounded-2xl overflow-hidden bg-zinc-900 border border-zinc-200/40 dark:border-zinc-800 group cursor-pointer text-left ${
                    tile.tall ? 'row-span-2' : ''
                  }`}
                >
                  <EditedMediaStage
                    compact
                    mediaEdit={tile.reel.mediaEdit}
                    filter={tile.reel.filter}
                    src={tile.reel.videoUrl}
                    isVideo
                    controls={false}
                    muted
                    playsInline
                    preload="metadata"
                    className="w-full h-full"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent pointer-events-none" />
                  <span className="absolute top-2.5 right-2.5 w-7 h-7 rounded-full bg-black/55 text-white text-[10px] flex items-center justify-center">
                    <i className="fa-solid fa-clapperboard"></i>
                  </span>
                  <div className="absolute inset-x-2.5 bottom-2.5 text-white">
                    <p className="text-[11px] font-bold truncate">@{tile.reel.authorUsername}</p>
                    <p className="text-[10px] text-white/80 tabular-nums">
                      <i className="fa-solid fa-heart text-rose-400 mr-1"></i>
                      {(tile.reel.likes || []).length}
                    </p>
                  </div>
                </button>
              );
            }

            if (tile.kind === 'post') {
              return (
                <button
                  key={tile.id}
                  type="button"
                  onClick={() => onOpenPost?.(tile.post.id)}
                  className="relative rounded-xl sm:rounded-2xl overflow-hidden bg-zinc-900 border border-zinc-200/40 dark:border-zinc-800 group cursor-pointer text-left"
                >
                  <EditedMediaStage
                    compact
                    mediaEdit={tile.post.mediaEdit}
                    filter={tile.post.filter}
                    src={tile.post.mediaUrl || ''}
                    isVideo={tile.post.isVideo}
                    controls={false}
                    muted
                    playsInline
                    preload="metadata"
                    className="w-full h-full"
                  />
                  {tile.post.isVideo && (
                    <span className="absolute top-2.5 right-2.5 w-6 h-6 rounded-full bg-black/60 text-white text-[10px] flex items-center justify-center">
                      <i className="fa-solid fa-play ml-0.5"></i>
                    </span>
                  )}
                  <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-4 text-white text-xs font-bold tabular-nums">
                    <span><i className="fa-solid fa-heart"></i> {(tile.post.likes || []).length}</span>
                    <span><i className="fa-solid fa-comment"></i> {(tile.post.comments || []).length}</span>
                  </div>
                </button>
              );
            }

            return (
              <button
                key={tile.id}
                type="button"
                onClick={() => setPreviewMediaUrl(tile.url)}
                className="relative rounded-xl sm:rounded-2xl overflow-hidden bg-zinc-900 border border-zinc-200/40 dark:border-zinc-800 group cursor-pointer"
              >
                <img
                  src={tile.url}
                  alt="Platform highlight"
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                />
              </button>
            );
          })
        )}
      </div>

      {previewMediaUrl && (
        <div
          className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex items-center justify-center p-4"
          onClick={() => setPreviewMediaUrl(null)}
        >
          <div
            className="relative max-w-lg w-full rounded-3xl overflow-hidden border border-zinc-800 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <img src={previewMediaUrl} alt="Highlight preview" className="w-full h-auto object-contain" />
            <button
              type="button"
              aria-label="Close preview"
              onClick={() => setPreviewMediaUrl(null)}
              className="absolute top-3 right-3 w-9 h-9 rounded-full bg-black/75 text-white flex items-center justify-center hover:bg-black cursor-pointer"
            >
              <i className="fa-solid fa-xmark"></i>
            </button>
          </div>
        </div>
      )}
    </section>
  );
};
