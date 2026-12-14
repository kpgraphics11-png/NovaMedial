import React from 'react';
import { MEDIA_EFFECTS } from '../utils/mediaEffects.ts';

interface MediaFilterSelectorProps {
  selectedFilter: string;
  onSelectFilter: (filter: string) => void;
  mediaUrl?: string | null;
  isVideo?: boolean;
  testIdPrefix: 'post' | 'story';
  accentColor?: 'purple' | 'pink';
}

const SAMPLE_FILTER_PREVIEW_SVG =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" viewBox="0 0 120 120">
      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#38bdf8"/>
          <stop offset="55%" stop-color="#f43f5e"/>
          <stop offset="100%" stop-color="#f59e0b"/>
        </linearGradient>
      </defs>
      <rect width="120" height="120" fill="url(#sky)"/>
      <circle cx="84" cy="34" r="16" fill="#fef08a"/>
      <path d="M0 92 L36 58 L64 84 L88 64 L120 96 L120 120 L0 120 Z" fill="#1e1b4b" opacity="0.88"/>
      <path d="M20 120 L54 78 L92 120 Z" fill="#0f766e" opacity="0.85"/>
    </svg>`
  );

export const MediaFilterSelector: React.FC<MediaFilterSelectorProps> = ({
  selectedFilter,
  onSelectFilter,
  mediaUrl,
  isVideo = false,
  testIdPrefix,
  accentColor = 'purple'
}) => {
  const activePreset =
    MEDIA_EFFECTS.find((f) => f.filter === selectedFilter) || MEDIA_EFFECTS[0];

  const previewSrc = mediaUrl && !isVideo ? mediaUrl : SAMPLE_FILTER_PREVIEW_SVG;
  const activeBorderClass =
    accentColor === 'pink'
      ? 'border-pink-500 ring-2 ring-pink-500/35 bg-pink-500/10 text-pink-600 dark:text-pink-300'
      : 'border-purple-500 ring-2 ring-purple-500/35 bg-purple-500/10 text-purple-600 dark:text-purple-300';

  return (
    <div data-testid={`${testIdPrefix}-filter-selector`} className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
          <i className={`fa-solid fa-wand-magic-sparkles ${accentColor === 'pink' ? 'text-pink-500' : 'text-purple-500'}`}></i>
          <span>
            {isVideo ? 'Video Filters' : 'Photo Filters'} ·{' '}
            <span className="text-zinc-900 dark:text-zinc-100 normal-case font-bold">
              {activePreset.label}
            </span>
          </span>
        </label>
        {selectedFilter && selectedFilter !== 'none' && (
          <button
            type="button"
            data-testid={`${testIdPrefix}-filter-reset`}
            onClick={() => onSelectFilter('none')}
            className="text-[11px] font-semibold text-zinc-500 hover:text-zinc-900 dark:hover:text-white cursor-pointer"
          >
            Reset
          </button>
        )}
      </div>

      <div className="flex gap-2 overflow-x-auto pb-1.5 no-scrollbar">
        {MEDIA_EFFECTS.map((f) => {
          const isActive = selectedFilter === f.filter;
          return (
            <button
              key={f.id}
              type="button"
              data-testid={`${testIdPrefix}-media-effect-${f.id}`}
              aria-pressed={isActive}
              onClick={() => onSelectFilter(f.filter)}
              className={`w-[68px] flex-shrink-0 p-1 rounded-xl border transition-all cursor-pointer flex flex-col items-center gap-1 ${
                isActive
                  ? activeBorderClass
                  : 'border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#18181D] text-zinc-600 dark:text-zinc-400 hover:border-zinc-300 dark:hover:border-zinc-700'
              }`}
            >
              <div className="relative w-14 h-12 rounded-lg overflow-hidden bg-zinc-900">
                <img
                  src={previewSrc}
                  alt={f.label}
                  style={{ filter: f.filter }}
                  className="w-full h-full object-cover"
                />
                {isActive && (
                  <span
                    className={`absolute bottom-1 right-1 w-4 h-4 rounded-full text-white flex items-center justify-center text-[8px] shadow ${
                      accentColor === 'pink' ? 'bg-pink-600' : 'bg-purple-600'
                    }`}
                  >
                    <i className="fa-solid fa-check"></i>
                  </span>
                )}
              </div>
              <span className="text-[10px] font-semibold truncate w-full text-center leading-tight">
                {f.label}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
