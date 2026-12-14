import React, { useState, useEffect } from 'react';
import { User } from '../types/index.ts';
import { api } from '../services/api.ts';

interface ExploreViewProps {
  currentUser: User;
  onViewProfile: (uid: string) => void;
  onStartChat: (user: User) => void;
  onShowToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const ExploreView: React.FC<ExploreViewProps> = ({
  currentUser,
  onViewProfile,
  onStartChat,
  onShowToast
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [discoveredUsers, setDiscoveredUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(false);

  // Fast live search debounce (100ms)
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
        if (!cancelled) setDiscoveredUsers(res.filter(u => u.uid !== currentUser.uid));
      } catch {
        if (!cancelled) onShowToast('Failed to find users', 'error');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 100);

    const auditTimer = q.length >= 2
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
      setDiscoveredUsers(res.filter(u => u.uid !== currentUser.uid));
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

  const [previewMediaUrl, setPreviewMediaUrl] = useState<string | null>(null);

  const trendingMedia = [
    makeSpotlightSvg('Creator Reels', 'Short-form visual stories', '#18181B', '#E1306C'),
    makeSpotlightSvg('Music Studio', 'Pick any Bollywood & Punjabi track', '#0F172A', '#2563EB'),
    makeSpotlightSvg('YouTube Watch', 'Stream music & creators inline', '#141417', '#FF0000'),
    makeSpotlightSvg('Encrypted Chat', 'Instant WhatsApp-grade threads', '#064E3B', '#25D366'),
    makeSpotlightSvg('Public Links', 'Share public reels & posts anywhere', '#1E1B4B', '#4F46E5'),
    makeSpotlightSvg('Viewer Analytics', 'See who watched & replay count', '#1F1228', '#DB2777')
  ];

  return (
    <section className="p-3 sm:p-6 max-w-5xl mx-auto">
      <div className="mb-6">
        <h2 className="text-2xl font-bold font-display text-zinc-900 dark:text-white">
          Discover Universe
        </h2>
        <p className="text-xs text-zinc-500 mt-1">
          Explore registered creators and platform spotlights
        </p>
      </div>

      {/* Search Creators Bar */}
      <div className="mb-8 p-5 rounded-2xl bg-white dark:bg-[#121318] border border-zinc-200 dark:border-zinc-800/90 shadow-sm">
        <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-400 mb-3 flex items-center justify-between">
          <span>Find Registered Creators</span>
          {searchQuery && (
            <span className="text-[11px] font-normal lowercase text-zinc-400">
              Searching: "{searchQuery}"
            </span>
          )}
        </h3>

        <form onSubmit={handleSearch} className="flex gap-2 mb-4">
          <div className="relative flex-1">
            <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-zinc-400">
              <i className="fa-solid fa-magnifying-glass text-xs"></i>
            </span>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by name, @username, email, or phone..."
              className="w-full pl-10 pr-10 py-2.5 text-sm rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-white placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#E1306C] font-medium"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchQuery('')}
                className="absolute inset-y-0 right-0 pr-3 flex items-center text-zinc-400 hover:text-zinc-200 cursor-pointer"
              >
                <i className="fa-solid fa-xmark text-xs"></i>
              </button>
            )}
          </div>
          <button
            type="submit"
            className="px-5 py-2.5 rounded-xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 font-semibold text-xs transition-opacity hover:opacity-90 cursor-pointer"
          >
            Search
          </button>
        </form>

        {loading ? (
          <div className="p-4 text-xs text-zinc-400 text-center flex items-center justify-center gap-2">
            <i className="fa-solid fa-spinner fa-spin text-zinc-400"></i>
            <span>Searching creators...</span>
          </div>
        ) : searchQuery.trim() && discoveredUsers.length === 0 ? (
          <div className="text-center py-6 text-zinc-400">
            <i className="fa-solid fa-user-slash text-2xl text-zinc-500/40 mb-1.5 block"></i>
            <p className="text-xs font-semibold text-zinc-300">No registered creators found</p>
            <p className="text-[11px] text-zinc-500 mt-0.5">Try searching with a different name, @username, email, or phone</p>
          </div>
        ) : discoveredUsers.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
            {discoveredUsers.map((u) => (
              <div
                key={u.uid}
                className="p-3.5 rounded-2xl bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800 flex items-center justify-between"
              >
                <button
                  type="button"
                  onClick={() => onViewProfile(u.uid)}
                  className="flex items-center gap-3 cursor-pointer min-w-0 text-left"
                >
                  <img src={u.avatar} alt={u.fullName} className="w-10 h-10 rounded-full object-cover ring-1 ring-zinc-300 dark:ring-zinc-700" />
                  <div className="min-w-0">
                    <p className="font-bold text-xs truncate text-zinc-900 dark:text-white">{u.fullName}</p>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">@{u.username}</p>
                    {(u.matchedEmail || (u.emailMatch && u.email)) && (
                      <p className="text-[10px] text-purple-500 dark:text-purple-400 truncate font-mono">
                        {u.matchedEmail || u.email}
                      </p>
                    )}
                  </div>
                </button>

                <div className="flex items-center gap-1.5 flex-shrink-0">
                  <button
                    type="button"
                    aria-label={`Message ${u.fullName}`}
                    onClick={() => onStartChat(u)}
                    className="w-9 h-9 rounded-lg bg-zinc-200 dark:bg-zinc-800 hover:bg-[#25D366] hover:text-white text-xs transition-colors flex items-center justify-center cursor-pointer"
                    title="Message"
                  >
                    <i className="fa-regular fa-comment"></i>
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-zinc-500 dark:text-zinc-400 text-center py-4">
            Type any name, @username, email, or phone to instantly discover active creators on NOVA.
          </p>
        )}
      </div>

      <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-400 mb-3">
        Featured Highlights
      </h3>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        {trendingMedia.map((url, i) => (
          <button
            key={i}
            type="button"
            onClick={() => setPreviewMediaUrl(url)}
            className="aspect-square rounded-2xl overflow-hidden bg-zinc-900 border border-zinc-200 dark:border-zinc-800 relative group cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#E1306C]"
          >
            <img src={url} alt={`Highlight ${i + 1}`} className="w-full h-full object-cover group-hover:scale-105 transition-transform" />
          </button>
        ))}
      </div>

      {previewMediaUrl && (
        <div
          className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex items-center justify-center p-4"
          onClick={() => setPreviewMediaUrl(null)}
        >
          <div
            className="relative max-w-lg w-full rounded-2xl overflow-hidden bg-zinc-900 border border-zinc-800 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <img src={previewMediaUrl} alt="Highlight preview" className="w-full max-h-[75dvh] object-contain bg-black" />
            <div className="p-3 flex items-center justify-between bg-zinc-950/90">
              <span className="text-xs font-semibold text-zinc-300">NOVA Explore Spotlight</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(window.location.origin).catch(() => {});
                    onShowToast('NOVA Explore link copied!', 'info');
                  }}
                  className="px-3 py-1.5 rounded-xl bg-white text-zinc-900 text-xs font-semibold cursor-pointer"
                >
                  Copy Link
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewMediaUrl(null)}
                  className="px-3 py-1.5 rounded-xl bg-zinc-800 text-zinc-200 text-xs font-semibold cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
