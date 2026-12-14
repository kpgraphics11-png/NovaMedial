import React, { useState } from 'react';

interface SpaceItem {
  id: string;
  name: string;
  members: string;
  category: string;
  banner: string;
  joined?: boolean;
}

const makeSpaceBanner = (label: string, c1: string, c2: string) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 220"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/></linearGradient></defs><rect width="600" height="220" fill="url(#g)"/><circle cx="520" cy="40" r="80" fill="#ffffff12"/><text x="28" y="168" fill="#ffffff" font-family="system-ui,sans-serif" font-size="22" font-weight="700">${label}</text></svg>`
  )}`;

const DEFAULT_SPACES: SpaceItem[] = [
  {
    id: 's1',
    name: "IIT & Tech Innovators",
    members: "18.4K",
    category: "Academics",
    banner: makeSpaceBanner("Academics & Engineering", "#111827", "#2563EB")
  },
  {
    id: 's2',
    name: "Full Stack & WebRTC Systems",
    members: "12.2K",
    category: "Engineering",
    banner: makeSpaceBanner("Distributed Systems", "#064E3B", "#059669")
  },
  {
    id: 's3',
    name: "Music & Reel Creators",
    members: "34.1K",
    category: "Creators",
    banner: makeSpaceBanner("Creator Community", "#31102F", "#E1306C")
  }
];

interface SpacesViewProps {
  onShowToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const SpacesView: React.FC<SpacesViewProps> = ({ onShowToast }) => {
  const [spaces, setSpaces] = useState<SpaceItem[]>(DEFAULT_SPACES);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newSpaceName, setNewSpaceName] = useState('');
  const [newSpaceCategory, setNewSpaceCategory] = useState('');

  const handleJoin = (id: string, name: string) => {
    setSpaces(prev =>
      prev.map(s => {
        if (s.id !== id) return s;
        const joined = !s.joined;
        onShowToast(joined ? `Joined "${name}"!` : `Left "${name}"`, 'info');
        return { ...s, joined };
      })
    );
  };

  const handleCreateSpace = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSpaceName.trim()) return;

    const newSpace: SpaceItem = {
      id: 'space_' + Date.now(),
      name: newSpaceName.trim(),
      members: '1',
      category: newSpaceCategory.trim() || 'Community',
      banner: makeSpaceBanner(newSpaceCategory.trim() || 'Community', '#18181B', '#1D4ED8'),
      joined: true
    };

    setSpaces(prev => [newSpace, ...prev]);
    setShowCreateModal(false);
    setNewSpaceName('');
    setNewSpaceCategory('');
    onShowToast(`Created space "${newSpace.name}"!`, 'success');
  };

  return (
    <section className="p-3 sm:p-6 max-w-5xl mx-auto">
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold font-display text-zinc-900 dark:text-white">
            NOVA Spaces
          </h2>
          <p className="text-xs text-zinc-500 mt-1">
            Join interest-driven communities and discussion circles
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreateModal(true)}
          className="px-4 py-2 rounded-xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 text-xs font-semibold flex items-center gap-1.5 shadow-sm hover:opacity-90 transition-opacity cursor-pointer"
        >
          <i className="fa-solid fa-plus"></i>
          <span>Create Space</span>
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
        {spaces.map((space) => (
          <div
            key={space.id}
            className="rounded-2xl bg-white dark:bg-[#121318] border border-zinc-200 dark:border-zinc-800/90 overflow-hidden shadow-sm flex flex-col justify-between"
          >
            <div>
              <img
                src={space.banner}
                alt={space.name}
                className="w-full h-32 object-cover"
              />
              <div className="p-4">
                <span className="text-[10px] font-bold uppercase tracking-wider text-purple-500">
                  {space.category}
                </span>
                <h3 className="font-bold text-base mt-1 text-gray-900 dark:text-white">
                  {space.name}
                </h3>
                <p className="text-xs text-gray-500 mt-1">{space.members} active members</p>
              </div>
            </div>
            <div className="p-4 pt-0">
              <button
                type="button"
                onClick={() => handleJoin(space.id, space.name)}
                className={`w-full py-2 text-xs font-semibold rounded-xl transition-colors ${
                  space.joined
                    ? 'bg-gray-100 dark:bg-gray-800 text-gray-400'
                    : 'bg-purple-50 dark:bg-purple-900/30 text-purple-600 dark:text-purple-300 hover:bg-purple-100 dark:hover:bg-purple-900/50'
                }`}
              >
                {space.joined ? 'Joined' : 'Join Space'}
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* Create Space Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="relative w-full max-w-md bg-white dark:bg-gray-900 rounded-3xl border border-gray-200 dark:border-gray-800 shadow-2xl p-6">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100 dark:border-gray-800 mb-4">
              <h3 className="font-bold text-base font-display text-gray-900 dark:text-white">
                Create Space
              </h3>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="text-gray-400 hover:text-white"
              >
                <i className="fa-solid fa-xmark text-lg"></i>
              </button>
            </div>

            <form onSubmit={handleCreateSpace} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-gray-400 mb-1">
                  Space Name
                </label>
                <input
                  type="text"
                  required
                  value={newSpaceName}
                  onChange={(e) => setNewSpaceName(e.target.value)}
                  placeholder="e.g. AI Engineers Club"
                  className="w-full px-4 py-2.5 text-sm rounded-xl bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-400 mb-1">
                  Category
                </label>
                <input
                  type="text"
                  value={newSpaceCategory}
                  onChange={(e) => setNewSpaceCategory(e.target.value)}
                  placeholder="e.g. Technology, Art, Gaming"
                  className="w-full px-4 py-2.5 text-sm rounded-xl bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white focus:outline-none"
                />
              </div>

              <button
                type="submit"
                className="w-full py-3 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-semibold text-sm transition-colors shadow-md"
              >
                Create Community Space
              </button>
            </form>
          </div>
        </div>
      )}
    </section>
  );
};
