import React, { useState, useEffect, useRef } from 'react';
import { User, RecentPersonSearch } from '../types/index.ts';
import { api } from '../services/api.ts';
import {
  isMasterAdminUser,
  NOVA_LOGO_FALLBACK_SVG,
  removeRecentPerson,
  resolveAppLogoUrl,
  upsertRecentPerson
} from '../utils/socialLogic.ts';

interface NavbarProps {
  currentUser: User;
  unreadMessagesCount?: number;
  pendingRequestsCount?: number;
  onUpdateCurrentUser?: (user: User) => void;
  onNavigate: (tab: string) => void;
  onViewProfile: (uid: string) => void;
  onStartChat: (user: User) => void;
  onOpenCreatePost: () => void;
  onOpenInstallModal?: () => void;
  onInstallPwaApp?: () => void;
  onLogout: () => void;
  onShowToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  currentUser,
  unreadMessagesCount = 0,
  pendingRequestsCount = 0,
  onUpdateCurrentUser,
  onNavigate,
  onViewProfile,
  onStartChat,
  onOpenCreatePost,
  onOpenInstallModal,
  onInstallPwaApp,
  onLogout,
  onShowToast
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<User[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [showDropdown, setShowDropdown] = useState(false);
  const [showMobileSearch, setShowMobileSearch] = useState(false);
  const [showMobileMore, setShowMobileMore] = useState(false);
  const [isDark, setIsDark] = useState(true);
  const [recentPeople, setRecentPeople] = useState<RecentPersonSearch[]>(() => {
    try {
      const raw = localStorage.getItem(`nova_recent_people_${currentUser.uid}`);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const searchContainerRef = useRef<HTMLDivElement>(null);
  const mobileSearchRef = useRef<HTMLDivElement>(null);
  const mobileMoreRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    const key = `nova_recent_people_${currentUser.uid}`;
    api.getRecentSearches(currentUser.uid).then((res) => {
      if (!active) return;
      if (Array.isArray(res.people)) {
        setRecentPeople(res.people);
        try {
          localStorage.setItem(key, JSON.stringify(res.people));
        } catch {}
      }
    }).catch(() => {});
    return () => {
      active = false;
    };
  }, [currentUser.uid]);

  const recordRecentPerson = (user: User) => {
    const entry: RecentPersonSearch = {
      uid: user.uid,
      fullName: user.fullName,
      username: user.username,
      avatar: user.avatar
    };
    setRecentPeople((prev) => {
      const next = upsertRecentPerson(prev, entry, 10);
      try {
        localStorage.setItem(`nova_recent_people_${currentUser.uid}`, JSON.stringify(next));
      } catch {}
      return next;
    });
    api.addRecentSearch(currentUser.uid, 'people', entry).catch(() => {});
  };

  const handleDeleteRecentPerson = async (uidToRemove: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setRecentPeople((prev) => {
      const next = removeRecentPerson(prev, uidToRemove);
      try {
        localStorage.setItem(`nova_recent_people_${currentUser.uid}`, JSON.stringify(next));
      } catch {}
      return next;
    });
    await api.deleteRecentSearch(currentUser.uid, 'people', uidToRemove, false).catch(() => {});
  };

  const handleClearRecentPeople = async (e: React.MouseEvent) => {
    e.stopPropagation();
    setRecentPeople([]);
    try {
      localStorage.setItem(`nova_recent_people_${currentUser.uid}`, JSON.stringify([]));
    } catch {}
    await api.deleteRecentSearch(currentUser.uid, 'people', undefined, true).catch(() => {});
  };

  // Toggle theme (Day & Night Mode)
  const toggleTheme = () => {
    const nextDark = !isDark;
    setIsDark(nextDark);
    if (nextDark) {
      document.documentElement.classList.add('dark');
      document.documentElement.setAttribute('data-theme', 'dark');
      localStorage.setItem('nova_theme', 'dark');
    } else {
      document.documentElement.classList.remove('dark');
      document.documentElement.setAttribute('data-theme', 'light');
      localStorage.setItem('nova_theme', 'light');
    }
    onShowToast(nextDark ? '🌙 Dark Mode Activated' : '☀️ Light Mode Activated', 'info');
  };

  useEffect(() => {
    const savedTheme = localStorage.getItem('nova_theme');
    const dark = savedTheme !== 'light';
    setIsDark(dark);
    if (dark) {
      document.documentElement.classList.add('dark');
      document.documentElement.setAttribute('data-theme', 'dark');
    } else {
      document.documentElement.classList.remove('dark');
      document.documentElement.setAttribute('data-theme', 'light');
    }
  }, []);

  // Fast Search debounce (100ms) with stale-response protection
  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults([]);
      setIsSearching(false);
      return;
    }

    let cancelled = false;
    setIsSearching(true);
    setShowDropdown(true);

    const timer = setTimeout(async () => {
      try {
        const users = await api.searchUsers(q, currentUser?.uid, { source: 'users', log: false });
        if (!cancelled) setSearchResults(users);
      } catch {
        if (!cancelled) setSearchResults([]);
      } finally {
        if (!cancelled) setIsSearching(false);
      }
    }, 100);

    const auditTimer = q.length >= 2
      ? setTimeout(() => {
          if (!cancelled && currentUser?.uid) {
            api.searchUsers(q, currentUser.uid, { source: 'users', log: true }).catch(() => {});
          }
        }, 700)
      : null;

    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (auditTimer) clearTimeout(auditTimer);
    };
  }, [searchQuery, currentUser?.uid]);

  // Click outside to dismiss search dropdown & mobile more menu
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      const inDesktop = searchContainerRef.current && searchContainerRef.current.contains(target);
      const inMobile = mobileSearchRef.current && mobileSearchRef.current.contains(target);
      if (!inDesktop && !inMobile) {
        setShowDropdown(false);
      }
      if (mobileMoreRef.current && !mobileMoreRef.current.contains(target)) {
        setShowMobileMore(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowDropdown(false);
        setShowMobileMore(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const handleSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q) return;
    setIsSearching(true);
    setShowDropdown(true);
    try {
      const users = await api.searchUsers(q, currentUser?.uid, { source: 'users', log: true });
      setSearchResults(users);
    } catch {
      setSearchResults([]);
    } finally {
      setIsSearching(false);
    }
  };

  const handleFollowClick = async (targetUser: User, e: React.MouseEvent) => {
    e.stopPropagation();
    const isFollowing = (currentUser.following || []).includes(targetUser.uid);
    const isRequested = (targetUser.requested || []).includes(currentUser.uid);
    const prevUser = currentUser;
    const prevResults = searchResults;

    // 0ms Optimistic state update without blocking on a second search call
    if (!isFollowing && !isRequested && !targetUser.isPrivate && onUpdateCurrentUser) {
      onUpdateCurrentUser({
        ...currentUser,
        following: [...(currentUser.following || []), targetUser.uid],
        followingCount: (currentUser.following || []).length + 1
      });
    } else if (isFollowing && onUpdateCurrentUser) {
      const nextFollowing = (currentUser.following || []).filter(id => id !== targetUser.uid);
      onUpdateCurrentUser({
        ...currentUser,
        following: nextFollowing,
        followingCount: nextFollowing.length
      });
    }

    try {
      const action = isFollowing ? 'unfollow' : (isRequested ? 'cancel_request' : undefined);
      const res = await api.followUser(currentUser.uid, targetUser.uid, action);

      if (res?.currentUser && onUpdateCurrentUser) {
        onUpdateCurrentUser(res.currentUser);
      }
      if (res?.targetUser) {
        setSearchResults((prev) =>
          prev.map((u) => (u.uid === targetUser.uid ? { ...u, ...res.targetUser } : u))
        );
      }
      if (isFollowing) {
        onShowToast(`Unfollowed @${targetUser.username}`, 'info');
      } else if (isRequested) {
        onShowToast(`Cancelled request to @${targetUser.username}`, 'info');
      } else if (targetUser.isPrivate) {
        onShowToast(`Follow request sent to @${targetUser.username}`, 'success');
      } else {
        onShowToast(`Followed @${targetUser.username}!`, 'success');
      }
    } catch {
      if (onUpdateCurrentUser) onUpdateCurrentUser(prevUser);
      setSearchResults(prevResults);
      onShowToast('Action failed', 'error');
    }
  };

  const isAdmin = isMasterAdminUser(currentUser);

  return (
    <header className="sticky top-0 z-40 shrink-0 w-full max-w-full overflow-visible border-b border-zinc-200/80 dark:border-zinc-800/80 bg-white/95 dark:bg-[#09090B]/95 backdrop-blur-md px-3 sm:px-4 lg:px-8 pt-[max(0.45rem,env(safe-area-inset-top))] pb-2 transition-colors">
      <div className="max-w-7xl mx-auto w-full flex items-center justify-between gap-2 sm:gap-4">
        
        {/* Brand with Official NOVA Logo */}
        <div
          onClick={() => onNavigate('feed')}
          className="flex items-center gap-2 sm:gap-2.5 cursor-pointer group flex-shrink-0"
        >
          <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-zinc-900 dark:bg-[#111115] overflow-hidden border border-zinc-200 dark:border-zinc-800 group-hover:border-zinc-400 dark:group-hover:border-zinc-700 transition-colors flex-shrink-0">
            <img
              src={resolveAppLogoUrl(typeof window !== 'undefined' ? window.location.protocol : '')}
              onError={(e) => {
                const img = e.currentTarget;
                if (!img.dataset.fallbackTried) {
                  img.dataset.fallbackTried = '1';
                  img.src = NOVA_LOGO_FALLBACK_SVG;
                }
              }}
              alt="NOVA"
              className="w-full h-full object-cover"
            />
          </div>
          <div className="flex flex-col">
            <span className="text-lg sm:text-xl font-display font-extrabold tracking-tight text-zinc-950 dark:text-white leading-none">
              NOVA
            </span>
            <span className="text-[9px] text-zinc-500 dark:text-zinc-400 font-medium tracking-wide mt-0.5">
              park.co.in
            </span>
          </div>
        </div>

        {/* Global Desktop Search Bar */}
        <div ref={searchContainerRef} className="relative flex-1 max-w-md hidden md:block">
          <form onSubmit={handleSearchSubmit} className="relative">
            <span className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-zinc-400">
              <i className="fa-solid fa-magnifying-glass text-xs"></i>
            </span>
            <input
              type="text"
              aria-label="Search registered people by name, username, or email"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onFocus={() => setShowDropdown(true)}
              placeholder="Search name, @username, or email..."
              className="w-full pl-10 pr-9 py-2 text-sm rounded-full bg-zinc-100/90 dark:bg-[#16161B] border border-zinc-200/80 dark:border-zinc-800 text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 focus:outline-none focus:border-zinc-400 dark:focus:border-zinc-600 transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setSearchQuery('');
                  setShowDropdown(false);
                }}
                className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
              >
                <i className="fa-solid fa-xmark text-xs"></i>
              </button>
            )}
          </form>

          {/* Search Dropdown Desktop */}
          {showDropdown && (
            <div className="absolute left-0 right-0 top-full mt-2 bg-white dark:bg-[#111115] rounded-2xl shadow-xl border border-zinc-200 dark:border-zinc-800 p-2 max-h-96 overflow-y-auto z-50">
              {!searchQuery.trim() ? (
                recentPeople.length === 0 ? (
                  <div className="p-4 text-xs text-zinc-500 text-center">
                    No recent people searches
                  </div>
                ) : (
                  <div className="space-y-1" data-testid="recent-people-desktop">
                    <div className="flex items-center justify-between px-2 py-1">
                      <span className="text-[10px] uppercase font-bold tracking-wider text-zinc-400">
                        Recent Searches
                      </span>
                      <button
                        type="button"
                        onClick={handleClearRecentPeople}
                        data-testid="clear-recent-people-btn"
                        className="text-[11px] font-semibold text-rose-500 hover:underline cursor-pointer"
                      >
                        Clear All
                      </button>
                    </div>
                    {recentPeople.map((person) => (
                      <div
                        key={person.uid}
                        onClick={() => {
                          setShowDropdown(false);
                          setSearchQuery('');
                          onViewProfile(person.uid);
                        }}
                        className="flex items-center justify-between p-2 rounded-xl hover:bg-zinc-100 dark:hover:bg-zinc-800/80 cursor-pointer transition-colors"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <img
                            src={person.avatar}
                            alt={person.fullName}
                            className="w-8 h-8 rounded-full object-cover border border-zinc-200 dark:border-zinc-700 flex-shrink-0"
                          />
                          <div className="min-w-0">
                            <p className="font-semibold text-xs truncate text-zinc-900 dark:text-white">{person.fullName}</p>
                            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">@{person.username}</p>
                          </div>
                        </div>
                        <button
                          type="button"
                          aria-label={`Delete recent search ${person.username}`}
                          data-testid={`delete-recent-person-${person.uid}`}
                          onClick={(e) => handleDeleteRecentPerson(person.uid, e)}
                          className="w-7 h-7 rounded-lg text-zinc-400 hover:text-rose-500 hover:bg-rose-500/10 flex items-center justify-center cursor-pointer"
                          title="Permanently delete"
                        >
                          <i className="fa-solid fa-xmark text-xs"></i>
                        </button>
                      </div>
                    ))}
                  </div>
                )
              ) : isSearching ? (
                <div className="p-4 text-xs text-zinc-500 text-center flex items-center justify-center gap-2">
                  <i className="fa-solid fa-spinner fa-spin text-zinc-400"></i>
                  <span>Searching members...</span>
                </div>
              ) : searchResults.length === 0 ? (
                <div className="p-4 text-xs text-zinc-500 text-center">
                  <i className="fa-solid fa-user-slash text-xl text-zinc-400/50 mb-1 block"></i>
                  <span>No registered active user found for "{searchQuery}"</span>
                </div>
              ) : (
                <div className="space-y-1">
                  <span className="text-[10px] uppercase font-bold tracking-wider text-zinc-400 px-2 py-1 block">
                    People on NOVA
                  </span>
                  {searchResults.map((user) => {
                    const isSelf = user.uid === currentUser.uid;
                    const isFollowing = (currentUser.following || []).includes(user.uid);
                    const isRequested = (user.requested || []).includes(currentUser.uid);
                    const followsMe = (currentUser.followers || []).includes(user.uid);

                    return (
                      <div
                        key={user.uid}
                        onClick={() => {
                          recordRecentPerson(user);
                          setShowDropdown(false);
                          setSearchQuery('');
                          onViewProfile(user.uid);
                        }}
                        className="flex items-center justify-between p-2 rounded-xl hover:bg-zinc-100 dark:hover:bg-zinc-800/80 cursor-pointer transition-colors"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <img
                            src={user.avatar}
                            alt={user.fullName}
                            className="w-9 h-9 rounded-full object-cover border border-zinc-200 dark:border-zinc-700 flex-shrink-0"
                          />
                          <div className="min-w-0">
                            <p className="font-semibold text-xs truncate text-zinc-900 dark:text-white flex items-center gap-1.5">
                              <span>{user.fullName}</span>
                              {user.role === 'admin' && (
                                <span className="text-[9px] px-1.5 py-0.5 rounded bg-red-500/15 text-red-500 font-bold">
                                  ADMIN
                                </span>
                              )}
                            </p>
                            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate font-medium">
                              @{user.username}
                              {(user.matchedEmail || (user.emailMatch && user.email)) && (
                                <span className="ml-1.5 text-[10px] text-purple-500 dark:text-purple-400 font-mono">
                                  • {user.matchedEmail || user.email}
                                </span>
                              )}
                              {followsMe && (
                                <span className="ml-1.5 text-[10px] text-sky-500 font-semibold">
                                  • Follows you
                                </span>
                              )}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 flex-shrink-0" onClick={(e) => e.stopPropagation()}>
                          {!isSelf && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  recordRecentPerson(user);
                                  setShowDropdown(false);
                                  setSearchQuery('');
                                  onStartChat(user);
                                }}
                                className="text-xs px-2.5 py-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200 font-semibold transition-colors"
                              >
                                Message
                              </button>
                              <button
                                type="button"
                                onClick={(e) => handleFollowClick(user, e)}
                                className={`text-xs px-2.5 py-1.5 rounded-lg font-semibold transition-colors ${
                                  isFollowing || isRequested
                                    ? 'bg-zinc-200 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400'
                                    : 'bg-[#0095F6] hover:bg-[#0084DC] text-white'
                                }`}
                              >
                                {isFollowing ? 'Following' : (isRequested ? 'Requested' : (followsMe ? 'Follow Back' : 'Follow'))}
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right Actions (Fits cleanly on 360px phones with zero horizontal clipping) */}
        <div className="flex items-center gap-0.5 sm:gap-1.5 flex-shrink-0">
          
          {/* Google-Style Web Search Button */}
          <button
            type="button"
            aria-label="NOVA Web Search"
            data-testid="nav-web-search-btn"
            onClick={() => {
              setShowMobileMore(false);
              onNavigate('websearch');
            }}
            className="w-9 h-9 rounded-xl flex items-center justify-center text-blue-600 dark:text-blue-400 hover:bg-blue-500/10 transition-colors cursor-pointer"
            title="NOVA Web Search & AI Mode"
          >
            <i className="fa-brands fa-google text-sm"></i>
          </button>

          {/* Quick AI Button for Mobile/Tablet */}
          <button
            type="button"
            aria-label="NOVA AI Assistant"
            data-testid="nav-mobile-ai-btn"
            onClick={() => {
              setShowMobileMore(false);
              onNavigate('ai');
            }}
            className="lg:hidden w-9 h-9 rounded-xl flex items-center justify-center text-indigo-600 dark:text-indigo-400 hover:bg-indigo-500/10 transition-colors cursor-pointer"
            title="NOVA AI Assistant"
          >
            <i className="fa-solid fa-wand-magic-sparkles text-sm"></i>
          </button>

          {/* Live Location Map button for Tablet (>=768px, <1024px) */}
          <button
            type="button"
            aria-label="Live Map"
            data-testid="nav-map-btn"
            onClick={() => {
              setShowMobileMore(false);
              onNavigate('map');
            }}
            className="hidden md:flex lg:hidden w-9 h-9 rounded-xl items-center justify-center text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 transition-colors cursor-pointer"
            title="Live Location Map"
          >
            <i className="fa-solid fa-location-dot text-sm"></i>
          </button>

          {/* Help & Support AI direct icon on Tablet (>=768px, <1024px) */}
          <button
            type="button"
            aria-label="Help & Problem AI"
            onClick={() => onNavigate('support')}
            className="hidden md:flex lg:hidden w-9 h-9 rounded-xl items-center justify-center text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 transition-colors cursor-pointer"
            title="Help & Problem Solver AI"
          >
            <i className="fa-solid fa-life-ring text-sm"></i>
          </button>

          {/* Mobile Search Toggle */}
          <button
            type="button"
            aria-label="Search Members"
            data-testid="nav-mobile-search-toggle"
            onClick={() => {
              setShowMobileMore(false);
              const nextOpen = !showMobileSearch;
              setShowMobileSearch(nextOpen);
              if (nextOpen) setShowDropdown(true);
            }}
            className="md:hidden w-9 h-9 rounded-xl flex items-center justify-center text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
            title="Search Members"
          >
            <i className={`fa-solid ${showMobileSearch ? 'fa-xmark' : 'fa-magnifying-glass'} text-sm`}></i>
          </button>

          {/* Master Admin Button (>=768px inline, inside More menu on mobile) */}
          {isAdmin && (
            <button
              type="button"
              onClick={() => onNavigate('admin')}
              className="hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-red-500/10 hover:bg-red-600 text-red-500 hover:text-white border border-red-500/25 text-xs font-semibold transition-colors cursor-pointer"
              title="Admin Control Center"
            >
              <i className="fa-solid fa-shield-halved"></i>
              <span>Admin</span>
            </button>
          )}

          {/* Theme Toggle (>=768px inline, inside More menu on mobile) */}
          <button
            type="button"
            aria-label={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            onClick={toggleTheme}
            className="hidden md:flex w-9 h-9 rounded-xl items-center justify-center text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
            title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          >
            <i className={`fa-solid ${isDark ? 'fa-sun text-amber-400' : 'fa-moon text-zinc-700'} text-sm`}></i>
          </button>

          {/* App Info Button */}
          <button
            type="button"
            data-testid="nav-app-info-btn"
            aria-label="App Info"
            onClick={() => {
              setShowMobileMore(false);
              onNavigate('info');
            }}
            className="w-9 h-9 rounded-xl flex items-center justify-center text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
            title="App Info"
          >
            <i className="fa-solid fa-circle-info text-sm"></i>
          </button>

          {/* Create Post Button (>=768px) */}
          <button
            type="button"
            onClick={onOpenCreatePost}
            className="hidden md:flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 font-semibold text-xs hover:opacity-90 transition-opacity cursor-pointer"
          >
            <i className="fa-solid fa-plus text-xs"></i>
            <span>Create</span>
          </button>

          {/* Install App Button — Admin gets InstallModal; browser users in non-standalone mode get direct 1-tap WebAPK install */}
          {onOpenInstallModal && isMasterAdminUser(currentUser) ? (
            <button
              type="button"
              onClick={onOpenInstallModal}
              className="hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25 font-semibold text-xs transition-colors cursor-pointer"
              title="Install NOVA App on Phone (Admin Only)"
            >
              <i className="fa-solid fa-mobile-screen-button text-xs"></i>
              <span>Install</span>
            </button>
          ) : onInstallPwaApp ? (
            <button
              type="button"
              data-testid="nav-install-pwa-btn"
              onClick={onInstallPwaApp}
              className="hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25 font-semibold text-xs transition-colors cursor-pointer"
              title="Install NOVA Standalone App"
            >
              <i className="fa-solid fa-download text-xs"></i>
              <span>Install App</span>
            </button>
          ) : null}

          {/* Follow Requests (>=768px inline, inside More menu on mobile) */}
          <button
            type="button"
            aria-label="Follow Requests"
            onClick={() => onNavigate('requests')}
            className="hidden md:flex relative w-9 h-9 rounded-xl items-center justify-center text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors flex-shrink-0 cursor-pointer"
            title="Follow Requests"
          >
            <i className="fa-solid fa-user-check text-sm"></i>
            {pendingRequestsCount > 0 && (
              <span className="absolute -top-0.5 -right-0.5 min-w-4 h-4 px-1 rounded-full bg-rose-600 text-white text-[9px] font-bold tabular-nums flex items-center justify-center ring-2 ring-white dark:ring-[#0A0A0C]">
                {pendingRequestsCount > 9 ? '9+' : pendingRequestsCount}
              </span>
            )}
          </button>

          {/* Direct Messages (>=768px inline, inside More menu & Bottom Nav on mobile) */}
          <button
            type="button"
            aria-label="Direct Messenger"
            onClick={() => onNavigate('messages')}
            className="hidden md:flex relative w-9 h-9 rounded-xl items-center justify-center text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors flex-shrink-0 cursor-pointer"
            title="Direct Messenger"
          >
            <i className="fa-regular fa-paper-plane text-sm sm:text-base"></i>
            {unreadMessagesCount > 0 && (
              <span className="absolute -top-0.5 -right-0.5 min-w-4 h-4 px-1 rounded-full bg-[#25D366] text-zinc-950 text-[9px] font-bold tabular-nums flex items-center justify-center ring-2 ring-white dark:ring-[#0A0A0C]">
                {unreadMessagesCount > 9 ? '9+' : unreadMessagesCount}
              </span>
            )}
          </button>

          {/* Profile Avatar */}
          <button
            type="button"
            aria-label="My Profile"
            data-testid="nav-profile-btn"
            onClick={() => {
              setShowMobileMore(false);
              onViewProfile(currentUser.uid);
            }}
            className="flex items-center justify-center w-9 h-9 p-0.5 rounded-full hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors flex-shrink-0 cursor-pointer"
            title="My Profile"
          >
            <img
              src={currentUser.avatar}
              alt={currentUser.fullName}
              className="w-7 h-7 sm:w-8 sm:h-8 rounded-full object-cover border border-zinc-300 dark:border-zinc-700"
            />
          </button>

          {/* Sign Out (>=768px inline, inside More menu on mobile) */}
          <button
            type="button"
            aria-label="Log Out"
            onClick={onLogout}
            className="hidden md:flex w-9 h-9 rounded-xl items-center justify-center text-zinc-500 hover:text-rose-500 hover:bg-rose-500/10 transition-colors flex-shrink-0 cursor-pointer"
            title="Log Out of NOVA"
          >
            <i className="fa-solid fa-arrow-right-from-bracket text-sm"></i>
          </button>

          {/* Mobile Compact More Menu (Requests, Chats, Support AI, Explore, Spaces, Theme, Admin, Logout) */}
          <div ref={mobileMoreRef} className="relative md:hidden">
            <button
              type="button"
              aria-label="More navigation options"
              aria-expanded={showMobileMore}
              data-testid="nav-mobile-more-btn"
              onClick={() => setShowMobileMore((prev) => !prev)}
              className="relative w-9 h-9 rounded-xl flex items-center justify-center text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
              title="Menu"
            >
              <i className={`fa-solid ${showMobileMore ? 'fa-xmark' : 'fa-bars'} text-sm`}></i>
              {(unreadMessagesCount > 0 || pendingRequestsCount > 0) && !showMobileMore && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-rose-500 ring-2 ring-white dark:ring-[#0A0A0C]"></span>
              )}
            </button>

            {showMobileMore && (
              <div
                data-testid="nav-mobile-more-menu"
                className="absolute right-0 top-full mt-2 w-60 rounded-2xl bg-white dark:bg-[#121318] border border-zinc-200 dark:border-zinc-800 shadow-2xl p-2 z-50 space-y-1"
              >
                <button
                  type="button"
                  data-testid="nav-mobile-map-btn"
                  onClick={() => {
                    setShowMobileMore(false);
                    onNavigate('map');
                  }}
                  className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-semibold text-zinc-800 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800/80 transition-colors cursor-pointer"
                >
                  <i className="fa-solid fa-location-dot text-emerald-500 w-4 text-center"></i>
                  <span className="flex-1 text-left">Live Location Map</span>
                </button>

                <button
                  type="button"
                  data-testid="nav-mobile-support-btn"
                  onClick={() => {
                    setShowMobileMore(false);
                    onNavigate('support');
                  }}
                  className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-semibold text-zinc-800 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800/80 transition-colors cursor-pointer"
                >
                  <i className="fa-solid fa-life-ring text-emerald-500 w-4 text-center"></i>
                  <span className="flex-1 text-left">Help &amp; Support AI</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowMobileMore(false);
                    onNavigate('explore');
                  }}
                  className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-semibold text-zinc-800 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800/80 transition-colors cursor-pointer"
                >
                  <i className="fa-solid fa-compass text-sky-500 w-4 text-center"></i>
                  <span className="flex-1 text-left">Explore</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowMobileMore(false);
                    onNavigate('spaces');
                  }}
                  className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-semibold text-zinc-800 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800/80 transition-colors cursor-pointer"
                >
                  <i className="fa-solid fa-users-rectangle text-purple-500 w-4 text-center"></i>
                  <span className="flex-1 text-left">Spaces</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowMobileMore(false);
                    onNavigate('requests');
                  }}
                  className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-semibold text-zinc-800 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800/80 transition-colors cursor-pointer"
                >
                  <i className="fa-solid fa-user-check text-zinc-500 dark:text-zinc-300 w-4 text-center"></i>
                  <span className="flex-1 text-left">Follow Requests</span>
                  {pendingRequestsCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-bold tabular-nums">
                      {pendingRequestsCount > 9 ? '9+' : pendingRequestsCount}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowMobileMore(false);
                    onNavigate('messages');
                  }}
                  className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-semibold text-zinc-800 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800/80 transition-colors cursor-pointer"
                >
                  <i className="fa-regular fa-paper-plane text-emerald-500 w-4 text-center"></i>
                  <span className="flex-1 text-left">Direct Messenger</span>
                  {unreadMessagesCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-[#25D366] text-zinc-950 text-[10px] font-bold tabular-nums">
                      {unreadMessagesCount > 9 ? '9+' : unreadMessagesCount}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    toggleTheme();
                    setShowMobileMore(false);
                  }}
                  className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-semibold text-zinc-800 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800/80 transition-colors cursor-pointer"
                >
                  <i className={`fa-solid ${isDark ? 'fa-sun text-amber-400' : 'fa-moon text-zinc-600'} w-4 text-center`}></i>
                  <span className="flex-1 text-left">{isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}</span>
                </button>

                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowMobileMore(false);
                      onNavigate('admin');
                    }}
                    className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-semibold text-red-500 hover:bg-red-500/10 transition-colors cursor-pointer"
                  >
                    <i className="fa-solid fa-shield-halved w-4 text-center"></i>
                    <span className="flex-1 text-left">Admin Control Center</span>
                  </button>
                )}

                {onOpenInstallModal && isMasterAdminUser(currentUser) ? (
                  <button
                    type="button"
                    onClick={() => {
                      setShowMobileMore(false);
                      onOpenInstallModal();
                    }}
                    className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 transition-colors cursor-pointer"
                  >
                    <i className="fa-solid fa-mobile-screen-button w-4 text-center"></i>
                    <span className="flex-1 text-left">Install NOVA App</span>
                  </button>
                ) : onInstallPwaApp ? (
                  <button
                    type="button"
                    data-testid="nav-mobile-install-pwa-btn"
                    onClick={() => {
                      setShowMobileMore(false);
                      onInstallPwaApp();
                    }}
                    className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 transition-colors cursor-pointer"
                  >
                    <i className="fa-solid fa-download w-4 text-center"></i>
                    <span className="flex-1 text-left">Install NOVA App</span>
                  </button>
                ) : null}

                <div className="border-t border-zinc-200 dark:border-zinc-800 my-1"></div>

                <button
                  type="button"
                  onClick={() => {
                    setShowMobileMore(false);
                    onLogout();
                  }}
                  className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-semibold text-rose-500 hover:bg-rose-500/10 transition-colors cursor-pointer"
                >
                  <i className="fa-solid fa-arrow-right-from-bracket w-4 text-center"></i>
                  <span className="flex-1 text-left">Log Out</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Mobile Expandable Search Row */}
      {showMobileSearch && (
        <div ref={mobileSearchRef} className="pt-2 pb-1 md:hidden relative">
          <form onSubmit={handleSearchSubmit} className="relative">
            <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-purple-400">
              <i className="fa-solid fa-magnifying-glass text-xs"></i>
            </span>
            <input
              type="text"
              autoFocus
              aria-label="Search people by name, username, or email"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onFocus={() => setShowDropdown(true)}
              placeholder="Search name, @username, or email..."
              className="w-full pl-10 pr-10 py-2 text-xs rounded-full bg-gray-100 dark:bg-gray-900 border border-gray-200 dark:border-gray-800 text-gray-900 dark:text-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-purple-500 font-medium"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear mobile search"
                onClick={() => {
                  setSearchQuery('');
                  setShowDropdown(false);
                }}
                className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-400 hover:text-gray-200"
              >
                <i className="fa-solid fa-xmark text-xs"></i>
              </button>
            )}
          </form>

          {/* Mobile Search Results Dropdown */}
          {showDropdown && (
            <div className="mt-2 bg-white dark:bg-[#0f172a] rounded-2xl shadow-2xl border border-gray-200 dark:border-gray-800 p-2 max-h-80 overflow-y-auto">
              {!searchQuery.trim() ? (
                recentPeople.length === 0 ? (
                  <div className="p-3 text-xs text-gray-400 text-center">No recent searches</div>
                ) : (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between px-2 py-1">
                      <span className="text-[10px] uppercase font-bold text-gray-400">Recent Searches</span>
                      <button
                        type="button"
                        onClick={handleClearRecentPeople}
                        className="text-[11px] font-semibold text-rose-500 cursor-pointer"
                      >
                        Clear All
                      </button>
                    </div>
                    {recentPeople.map((person) => (
                      <div
                        key={person.uid}
                        onClick={() => {
                          setShowDropdown(false);
                          setShowMobileSearch(false);
                          setSearchQuery('');
                          onViewProfile(person.uid);
                        }}
                        className="flex items-center justify-between p-2 rounded-xl hover:bg-gray-100 dark:hover:bg-gray-800/80 cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <img src={person.avatar} alt={person.fullName} className="w-8 h-8 rounded-xl object-cover flex-shrink-0" />
                          <div className="min-w-0">
                            <p className="font-bold text-xs truncate text-gray-900 dark:text-white">{person.fullName}</p>
                            <p className="text-[10px] text-purple-500 truncate">@{person.username}</p>
                          </div>
                        </div>
                        <button
                          type="button"
                          aria-label={`Delete recent search ${person.username}`}
                          onClick={(e) => handleDeleteRecentPerson(person.uid, e)}
                          className="w-7 h-7 rounded-lg text-gray-400 hover:text-rose-500 flex items-center justify-center cursor-pointer"
                        >
                          <i className="fa-solid fa-xmark text-xs"></i>
                        </button>
                      </div>
                    ))}
                  </div>
                )
              ) : isSearching ? (
                <div className="p-3 text-xs text-gray-400 text-center flex items-center justify-center gap-2">
                  <i className="fa-solid fa-spinner fa-spin text-purple-500"></i>
                  <span>Searching active members...</span>
                </div>
              ) : searchResults.length === 0 ? (
                <div className="p-3 text-xs text-gray-400 text-center">
                  <i className="fa-solid fa-user-slash text-lg text-gray-500/40 mb-1 block"></i>
                  <span>No registered active user found</span>
                </div>
              ) : (
                <div className="space-y-1">
                  {searchResults.map((user) => {
                    const isSelf = user.uid === currentUser.uid;
                    return (
                      <div
                        key={user.uid}
                        onClick={() => {
                          recordRecentPerson(user);
                          setShowDropdown(false);
                          setShowMobileSearch(false);
                          setSearchQuery('');
                          onViewProfile(user.uid);
                        }}
                        className="flex items-center justify-between p-2 rounded-xl hover:bg-gray-100 dark:hover:bg-gray-800/80 cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <img
                            src={user.avatar}
                            alt={user.fullName}
                            className="w-8 h-8 rounded-xl object-cover ring-1 ring-purple-500/40 flex-shrink-0"
                          />
                          <div className="min-w-0">
                            <p className="font-bold text-xs truncate text-gray-900 dark:text-white">
                              {user.fullName}
                            </p>
                            <p className="text-[10px] text-purple-500 truncate">
                              @{user.username}
                              {(user.matchedEmail || (user.emailMatch && user.email)) ? ` · ${user.matchedEmail || user.email}` : ''}
                            </p>
                          </div>
                        </div>

                        {!isSelf && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              recordRecentPerson(user);
                              setShowDropdown(false);
                              setShowMobileSearch(false);
                              setSearchQuery('');
                              onStartChat(user);
                            }}
                            className="text-xs px-2.5 py-1 rounded-lg bg-purple-600 hover:bg-purple-700 text-white font-semibold transition-colors"
                          >
                            Chat
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </header>
  );
};
