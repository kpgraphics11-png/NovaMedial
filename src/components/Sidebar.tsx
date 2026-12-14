import React from 'react';
import { User } from '../types/index.ts';

interface SidebarProps {
  currentTab: string;
  currentUser: User;
  unreadMessagesCount?: number;
  pendingRequestsCount?: number;
  onNavigate: (tab: string) => void;
  onViewProfile: (uid: string) => void;
  onOpenCreatePost: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  currentTab,
  currentUser,
  unreadMessagesCount = 0,
  pendingRequestsCount = 0,
  onNavigate,
  onViewProfile,
  onOpenCreatePost
}) => {
  const isAdmin = currentUser.role === 'admin';

  const navGroups: Array<{
    title: string;
    items: Array<{ key: string; label: string; icon: string }>;
  }> = [
    {
      title: 'Social',
      items: [
        { key: 'feed', label: 'Home Feed', icon: 'fa-solid fa-house' },
        { key: 'explore', label: 'Explore', icon: 'fa-solid fa-compass' },
        { key: 'messages', label: 'Chats', icon: 'fa-brands fa-whatsapp' },
        { key: 'requests', label: 'Requests', icon: 'fa-solid fa-user-check' },
        { key: 'spaces', label: 'Spaces', icon: 'fa-solid fa-users-rectangle' }
      ]
    },
    {
      title: 'Watch & Search',
      items: [
        { key: 'reels', label: 'Reels', icon: 'fa-solid fa-clapperboard' },
        { key: 'watch', label: 'Watch Videos', icon: 'fa-brands fa-youtube' },
        { key: 'websearch', label: 'Web Search', icon: 'fa-brands fa-google' },
        { key: 'ai', label: 'NOVA AI', icon: 'fa-solid fa-wand-magic-sparkles' },
        { key: 'map', label: 'Live Map', icon: 'fa-solid fa-location-dot' }
      ]
    },
    {
      title: 'Account',
      items: [
        { key: 'profile', label: 'Profile', icon: 'fa-solid fa-user' },
        { key: 'support', label: 'Help & Support AI', icon: 'fa-solid fa-life-ring' },
        { key: 'info', label: 'App Info', icon: 'fa-solid fa-circle-info' },
        ...(isAdmin
          ? [{ key: 'admin', label: 'Admin Authority', icon: 'fa-solid fa-shield-halved' }]
          : [])
      ]
    }
  ];

  return (
    <>
      {/* DESKTOP LEFT SIDEBAR */}
      <aside className="hidden lg:flex flex-col w-64 px-3.5 py-4 sticky top-14 h-[calc(100vh-3.5rem)] overflow-y-auto border-r border-zinc-200/80 dark:border-zinc-800/80 justify-between bg-[#FAFAFC] dark:bg-[#09090B]">
        <div className="space-y-4">
          {/* Primary Create CTA (Instagram Desktop Style) */}
          <button
            type="button"
            onClick={onOpenCreatePost}
            className="w-full py-2.5 px-4 rounded-xl bg-zinc-950 hover:bg-zinc-800 dark:bg-white dark:hover:bg-zinc-200 text-white dark:text-zinc-950 font-semibold text-sm flex items-center justify-center gap-2 shadow-sm active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap shrink-0"
          >
            <i className="fa-solid fa-plus text-xs"></i>
            <span>Create Post</span>
          </button>

          <nav className="space-y-4">
            {navGroups.map((group) => (
              <div key={group.title} className="space-y-1">
                <p className="px-3 text-[11px] font-semibold text-zinc-400 dark:text-zinc-500">
                  {group.title}
                </p>
                {group.items.map((item) => {
                  const isActive = currentTab === item.key;
                  const isItemAdmin = item.key === 'admin';

                  return (
                    <button
                      key={item.key}
                      type="button"
                      data-testid={`sidebar-nav-${item.key}`}
                      onClick={() => {
                        if (item.key === 'profile') {
                          onViewProfile(currentUser.uid);
                        } else {
                          onNavigate(item.key);
                        }
                      }}
                      className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl font-medium text-[13px] transition-colors cursor-pointer whitespace-nowrap ${
                        isActive
                          ? isItemAdmin
                            ? 'bg-red-500/12 text-red-500 font-semibold'
                            : item.key === 'ai'
                            ? 'bg-indigo-500/12 text-indigo-600 dark:text-indigo-400 font-semibold'
                            : item.key === 'support' || item.key === 'map' || item.key === 'messages'
                            ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 font-semibold'
                            : item.key === 'watch'
                            ? 'bg-red-500/12 text-red-600 dark:text-red-400 font-semibold'
                            : item.key === 'reels'
                            ? 'bg-rose-500/12 text-rose-600 dark:text-rose-400 font-semibold'
                            : 'bg-zinc-200/75 dark:bg-[#17171C] text-zinc-950 dark:text-white font-semibold'
                          : isItemAdmin
                          ? 'text-red-500 hover:bg-red-500/10'
                          : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200/50 dark:hover:bg-[#141419] hover:text-zinc-950 dark:hover:text-white'
                      }`}
                    >
                      <i className={`${item.icon} text-sm w-5 text-center shrink-0`}></i>
                      <span className="flex-1 text-left truncate">{item.label}</span>
                      {item.key === 'messages' && unreadMessagesCount > 0 && (
                        <span className="min-w-5 h-5 px-1.5 rounded-full bg-[#25D366] text-zinc-950 text-[10px] font-bold tabular-nums flex items-center justify-center shrink-0">
                          {unreadMessagesCount > 9 ? '9+' : unreadMessagesCount}
                        </span>
                      )}
                      {item.key === 'requests' && pendingRequestsCount > 0 && (
                        <span className="min-w-5 h-5 px-1.5 rounded-full bg-rose-600 text-white text-[10px] font-bold tabular-nums flex items-center justify-center shrink-0">
                          {pendingRequestsCount > 9 ? '9+' : pendingRequestsCount}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>
        </div>

        {/* Current User Card */}
        <button
          type="button"
          onClick={() => onViewProfile(currentUser.uid)}
          className="mt-4 w-full p-2.5 rounded-2xl bg-white dark:bg-[#111115] border border-zinc-200/80 dark:border-zinc-800/80 flex items-center gap-3 cursor-pointer hover:bg-zinc-100 dark:hover:bg-[#17171D] transition-colors text-left"
        >
          <img
            src={currentUser.avatar}
            alt={currentUser.fullName}
            className="w-9 h-9 rounded-full object-cover border border-zinc-300 dark:border-zinc-700 shrink-0"
          />
          <div className="flex-1 min-w-0">
            <p className="text-xs font-semibold truncate text-zinc-950 dark:text-white flex items-center gap-1.5">
              <span className="truncate">{currentUser.fullName}</span>
              {isAdmin && (
                <span className="text-[10px] text-red-500 font-bold shrink-0">· Admin</span>
              )}
            </p>
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
              @{currentUser.username}
            </p>
          </div>
          <i className="fa-solid fa-chevron-right text-[10px] text-zinc-400 shrink-0"></i>
        </button>
      </aside>

      {/* MOBILE BOTTOM NAVIGATION (Thumb-Zone Unified Bar <=15% cap) */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-[#09090B]/95 backdrop-blur-md border-t border-zinc-200/80 dark:border-zinc-800/80 px-2 pt-1 pb-[max(0.35rem,env(safe-area-inset-bottom))] grid grid-cols-5 items-center">
        <button
          type="button"
          onClick={() => onNavigate('feed')}
          className={`flex flex-col items-center justify-center min-h-[44px] gap-0.5 transition-colors cursor-pointer ${
            currentTab === 'feed'
              ? 'text-zinc-950 dark:text-white font-semibold'
              : 'text-zinc-500 dark:text-zinc-400'
          }`}
          title="Home"
        >
          <i className="fa-solid fa-house text-lg"></i>
          <span className="text-[10px] font-medium">Home</span>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('watch')}
          className={`flex flex-col items-center justify-center min-h-[44px] gap-0.5 transition-colors cursor-pointer ${
            currentTab === 'watch'
              ? 'text-red-500 font-semibold'
              : 'text-zinc-500 dark:text-zinc-400'
          }`}
          title="Watch Videos"
        >
          <i className="fa-brands fa-youtube text-lg"></i>
          <span className="text-[10px] font-medium">Watch</span>
        </button>

        {/* Center Quick Create Button */}
        <div className="flex items-center justify-center">
          <button
            type="button"
            aria-label="Create Post"
            onClick={onOpenCreatePost}
            className="w-11 h-11 rounded-2xl bg-gradient-to-tr from-[#0095F6] via-[#E1306C] to-[#F58529] text-white flex items-center justify-center shadow-md active:scale-95 transition-transform cursor-pointer"
            title="Create Post"
          >
            <i className="fa-solid fa-plus text-base"></i>
          </button>
        </div>

        <button
          type="button"
          aria-label="Reels"
          onClick={() => onNavigate('reels')}
          className={`flex flex-col items-center justify-center min-h-[44px] gap-0.5 transition-colors cursor-pointer ${
            currentTab === 'reels'
              ? 'text-rose-500 font-semibold'
              : 'text-zinc-500 dark:text-zinc-400'
          }`}
          title="Reels"
        >
          <i className="fa-solid fa-clapperboard text-lg"></i>
          <span className="text-[10px] font-medium">Reels</span>
        </button>

        <button
          type="button"
          aria-label="Chats"
          onClick={() => onNavigate('messages')}
          className={`relative flex flex-col items-center justify-center min-h-[44px] gap-0.5 transition-colors cursor-pointer ${
            currentTab === 'messages'
              ? 'text-[#25D366] font-semibold'
              : 'text-zinc-500 dark:text-zinc-400'
          }`}
          title="Chats"
        >
          <i className="fa-brands fa-whatsapp text-lg"></i>
          <span className="text-[10px] font-medium">Chats</span>
          {unreadMessagesCount > 0 && (
            <span className="absolute top-0.5 right-3 min-w-4 h-4 px-1 rounded-full bg-[#25D366] text-zinc-950 text-[9px] font-bold tabular-nums flex items-center justify-center">
              {unreadMessagesCount > 9 ? '9+' : unreadMessagesCount}
            </span>
          )}
        </button>
      </nav>
    </>
  );
};
