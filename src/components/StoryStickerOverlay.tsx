import React, { useEffect, useState } from 'react';
import { StorySticker, User } from '../types/index.ts';
import {
  addQuestionReply,
  computePollPercentages,
  computeSliderAverage,
  formatCountdownParts,
  getStickerInteractions,
  recordPollVote,
  recordQuizVote,
  recordSliderValue,
  StoryStickerInteractions
} from '../utils/superAppFeatures.ts';

interface StoryStickerOverlayProps {
  stickers: StorySticker[];
  currentUser: User;
  isOwner?: boolean;
  interactive?: boolean;
  onRemoveSticker?: (stickerId: string) => void;
  onOpenLink?: (url: string, label?: string) => void;
  onShowToast?: (msg: string, type?: 'success' | 'error' | 'info') => void;
  onPauseToggle?: (paused: boolean) => void;
}

export const StoryStickerOverlay: React.FC<StoryStickerOverlayProps> = ({
  stickers,
  currentUser,
  isOwner = false,
  interactive = true,
  onRemoveSticker,
  onOpenLink,
  onShowToast,
  onPauseToggle
}) => {
  const [interactions, setInteractions] = useState<StoryStickerInteractions>(() => getStickerInteractions());
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [questionDrafts, setQuestionDrafts] = useState<Record<string, string>>({});
  const [sliderDrafts, setSliderDrafts] = useState<Record<string, number>>({});
  const [openRepliesId, setOpenRepliesId] = useState<string | null>(null);

  const hasCountdown = stickers.some((s) => s.kind === 'countdown');
  useEffect(() => {
    if (!hasCountdown) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [hasCountdown]);

  if (!stickers || stickers.length === 0) return null;

  const stopProp = (e: React.SyntheticEvent) => {
    e.stopPropagation();
  };

  return (
    <div
      className="absolute inset-x-3 top-20 bottom-28 pointer-events-none flex flex-col items-center justify-center gap-3 z-20 overflow-y-auto no-scrollbar py-2"
      aria-label="Interactive story stickers"
    >
      {stickers.map((stk) => {
        const canRemove = Boolean(onRemoveSticker);

        if (stk.kind === 'poll') {
          const options = stk.options && stk.options.length >= 2 ? stk.options.slice(0, 2) : ['YES', 'NO'];
          const votesMap = interactions.pollVotes[stk.id] || {};
          const myVote = votesMap[currentUser.uid];
          const hasVoted = typeof myVote === 'number';
          const stats = computePollPercentages(votesMap, 2);

          return (
            <div
              key={stk.id}
              onClick={stopProp}
              className="pointer-events-auto relative w-full max-w-[270px] rounded-2xl bg-white/95 dark:bg-zinc-950/92 backdrop-blur-md shadow-2xl border border-black/10 dark:border-white/15 p-3 text-center"
            >
              {canRemove && (
                <button
                  type="button"
                  onClick={() => onRemoveSticker?.(stk.id)}
                  aria-label="Remove poll sticker"
                  className="absolute -top-2 -right-2 w-6 h-6 rounded-full bg-zinc-900 text-white text-xs flex items-center justify-center border border-white/25 cursor-pointer"
                >
                  ×
                </button>
              )}
              <p className="text-xs font-extrabold text-zinc-900 dark:text-white mb-2.5 leading-snug">
                {stk.label}
              </p>
              <div className="grid grid-cols-2 gap-1.5">
                {options.map((opt, idx) => {
                  const pct = stats.percentages[idx] ?? 0;
                  const picked = myVote === idx;
                  return (
                    <button
                      key={idx}
                      type="button"
                      disabled={!interactive}
                      onClick={() => {
                        if (!interactive) return;
                        const next = recordPollVote(interactions, stk.id, currentUser.uid, idx);
                        setInteractions(next);
                        onShowToast?.(`Voted "${opt}"`, 'success');
                      }}
                      className={`relative overflow-hidden rounded-xl py-2.5 px-2 text-xs font-extrabold border transition-all cursor-pointer ${
                        picked
                          ? 'border-emerald-500 text-emerald-700 dark:text-emerald-300 bg-emerald-500/10'
                          : idx === 0
                          ? 'border-teal-500/30 text-teal-600 dark:text-teal-300 bg-zinc-100/90 dark:bg-zinc-900 hover:bg-zinc-200 dark:hover:bg-zinc-800'
                          : 'border-rose-500/30 text-rose-600 dark:text-rose-300 bg-zinc-100/90 dark:bg-zinc-900 hover:bg-zinc-200 dark:hover:bg-zinc-800'
                      }`}
                    >
                      {hasVoted && (
                        <div
                          className={`absolute inset-y-0 left-0 opacity-20 transition-all duration-300 ${
                            idx === 0 ? 'bg-teal-500' : 'bg-rose-500'
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      )}
                      <span className="relative z-10 block truncate">{opt}</span>
                      {hasVoted && (
                        <span className="relative z-10 block text-[10px] font-bold tabular-nums opacity-85 mt-0.5">
                          {pct}%
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              {hasVoted && (
                <p className="text-[10px] text-zinc-500 dark:text-zinc-400 mt-1.5 tabular-nums">
                  {stats.total} vote{stats.total === 1 ? '' : 's'}
                </p>
              )}
            </div>
          );
        }

        if (stk.kind === 'question') {
          const replies = interactions.questionReplies[stk.id] || [];
          const draft = questionDrafts[stk.id] || '';
          const showReplies = openRepliesId === stk.id;

          return (
            <div
              key={stk.id}
              onClick={stopProp}
              className="pointer-events-auto relative w-full max-w-[275px] rounded-2xl bg-white/95 dark:bg-zinc-900/95 backdrop-blur-md shadow-2xl border border-black/10 dark:border-white/15 p-3.5 text-center"
            >
              {canRemove && (
                <button
                  type="button"
                  onClick={() => onRemoveSticker?.(stk.id)}
                  aria-label="Remove question sticker"
                  className="absolute -top-2 -right-2 w-6 h-6 rounded-full bg-zinc-900 text-white text-xs flex items-center justify-center border border-white/25 cursor-pointer"
                >
                  ×
                </button>
              )}
              <p className="text-xs font-extrabold text-zinc-900 dark:text-white mb-2 leading-snug">
                {stk.label}
              </p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (!interactive || !draft.trim()) return;
                  const next = addQuestionReply(interactions, stk.id, currentUser.uid, currentUser.fullName, draft);
                  setInteractions(next);
                  setQuestionDrafts((prev) => ({ ...prev, [stk.id]: '' }));
                  onShowToast?.('Answer sent to creator!', 'success');
                }}
                className="flex items-center gap-1.5"
              >
                <input
                  type="text"
                  value={draft}
                  onFocus={() => onPauseToggle?.(true)}
                  onBlur={() => onPauseToggle?.(false)}
                  onChange={(e) => setQuestionDrafts((prev) => ({ ...prev, [stk.id]: e.target.value }))}
                  placeholder="Type something..."
                  disabled={!interactive}
                  className="flex-1 min-w-0 rounded-xl bg-zinc-100 dark:bg-zinc-800 px-3 py-2 text-xs text-zinc-900 dark:text-white placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-fuchsia-500"
                />
                {interactive && (
                  <button
                    type="submit"
                    className="px-3 py-2 rounded-xl bg-gradient-to-r from-fuchsia-500 to-rose-500 text-white text-[11px] font-bold cursor-pointer shrink-0"
                  >
                    Send
                  </button>
                )}
              </form>
              {(replies.length > 0 || isOwner) && (
                <div className="mt-2">
                  <button
                    type="button"
                    onClick={() => setOpenRepliesId(showReplies ? null : stk.id)}
                    className="text-[10px] font-semibold text-fuchsia-600 dark:text-fuchsia-400 hover:underline cursor-pointer tabular-nums"
                  >
                    {replies.length} response{replies.length === 1 ? '' : 's'} {showReplies ? '▾' : '▸'}
                  </button>
                  {showReplies && replies.length > 0 && (
                    <div className="mt-1.5 space-y-1 max-h-24 overflow-y-auto text-left">
                      {replies.slice(0, 5).map((rep) => (
                        <div key={rep.id} className="rounded-lg bg-zinc-100 dark:bg-zinc-800/80 px-2 py-1 text-[10px]">
                          <span className="font-bold text-zinc-800 dark:text-zinc-200">{rep.name}: </span>
                          <span className="text-zinc-600 dark:text-zinc-300">{rep.text}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        }

        if (stk.kind === 'quiz') {
          const options = stk.options && stk.options.length >= 3 ? stk.options.slice(0, 3) : ['Option A', 'Option B', 'Option C'];
          const correctIndex = stk.correctIndex ?? 0;
          const myPick = interactions.quizVotes[stk.id]?.[currentUser.uid];
          const answered = typeof myPick === 'number';
          const letters = ['A', 'B', 'C'];

          return (
            <div
              key={stk.id}
              onClick={stopProp}
              className="pointer-events-auto relative w-full max-w-[270px] rounded-2xl bg-white/95 dark:bg-zinc-950/92 backdrop-blur-md shadow-2xl border border-black/10 dark:border-white/15 overflow-hidden"
            >
              {canRemove && (
                <button
                  type="button"
                  onClick={() => onRemoveSticker?.(stk.id)}
                  aria-label="Remove quiz sticker"
                  className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-white/20 text-white text-xs flex items-center justify-center cursor-pointer z-10"
                >
                  ×
                </button>
              )}
              <div className="bg-zinc-900 dark:bg-zinc-800 px-3 py-2.5 text-center">
                <p className="text-[11px] font-extrabold text-white leading-snug">{stk.label}</p>
              </div>
              <div className="p-2.5 space-y-1.5">
                {options.map((opt, idx) => {
                  const isCorrect = idx === correctIndex;
                  const isPicked = myPick === idx;
                  let rowStyle = 'border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-100 hover:bg-zinc-50 dark:hover:bg-zinc-800';
                  if (answered && isCorrect) {
                    rowStyle = 'border-emerald-500 bg-emerald-500 text-white';
                  } else if (answered && isPicked && !isCorrect) {
                    rowStyle = 'border-rose-500 bg-rose-500/15 text-rose-600 dark:text-rose-300';
                  }
                  return (
                    <button
                      key={idx}
                      type="button"
                      disabled={!interactive}
                      onClick={() => {
                        if (!interactive) return;
                        const next = recordQuizVote(interactions, stk.id, currentUser.uid, idx);
                        setInteractions(next);
                        onShowToast?.(isCorrect ? 'Correct answer!' : 'Good try — green shows the answer!', isCorrect ? 'success' : 'info');
                      }}
                      className={`w-full flex items-center gap-2 px-2.5 py-2 rounded-xl border text-left text-xs font-semibold transition-all cursor-pointer ${rowStyle}`}
                    >
                      <span className={`w-5 h-5 rounded-full text-[10px] font-extrabold flex items-center justify-center shrink-0 ${
                        answered && isCorrect ? 'bg-white text-emerald-600' : 'border border-current opacity-80'
                      }`}>
                        {answered && isCorrect ? '✓' : letters[idx]}
                      </span>
                      <span className="truncate">{opt}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        }

        if (stk.kind === 'slider') {
          const emoji = stk.sliderEmoji || '😍';
          const savedVal = interactions.sliderValues[stk.id]?.[currentUser.uid];
          const val = sliderDrafts[stk.id] ?? savedVal ?? 65;
          const avg = computeSliderAverage(interactions.sliderValues[stk.id]);

          return (
            <div
              key={stk.id}
              onClick={stopProp}
              className="pointer-events-auto relative w-full max-w-[265px] rounded-2xl bg-white/95 dark:bg-zinc-950/92 backdrop-blur-md shadow-2xl border border-black/10 dark:border-white/15 px-3.5 py-3 text-center"
            >
              {canRemove && (
                <button
                  type="button"
                  onClick={() => onRemoveSticker?.(stk.id)}
                  aria-label="Remove slider sticker"
                  className="absolute -top-2 -right-2 w-6 h-6 rounded-full bg-zinc-900 text-white text-xs flex items-center justify-center border border-white/25 cursor-pointer"
                >
                  ×
                </button>
              )}
              <p className="text-[11px] font-bold text-zinc-900 dark:text-white mb-2">{stk.label}</p>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={val}
                  disabled={!interactive}
                  onMouseDown={() => onPauseToggle?.(true)}
                  onTouchStart={() => onPauseToggle?.(true)}
                  onChange={(e) => setSliderDrafts((prev) => ({ ...prev, [stk.id]: Number(e.target.value) }))}
                  onMouseUp={() => {
                    onPauseToggle?.(false);
                    if (!interactive) return;
                    const next = recordSliderValue(interactions, stk.id, currentUser.uid, val);
                    setInteractions(next);
                    onShowToast?.(`Rated ${val}% ${emoji}`, 'success');
                  }}
                  onTouchEnd={() => {
                    onPauseToggle?.(false);
                    if (!interactive) return;
                    const next = recordSliderValue(interactions, stk.id, currentUser.uid, val);
                    setInteractions(next);
                    onShowToast?.(`Rated ${val}% ${emoji}`, 'success');
                  }}
                  className="flex-1 accent-rose-500 cursor-pointer"
                  aria-label={stk.label}
                />
                <span className="text-xl leading-none select-none" aria-hidden="true">{emoji}</span>
              </div>
              {avg !== null && (
                <p className="text-[10px] text-zinc-500 dark:text-zinc-400 mt-1 tabular-nums">
                  Avg {avg}%
                </p>
              )}
            </div>
          );
        }

        if (stk.kind === 'countdown') {
          const parts = formatCountdownParts(stk.targetTimeMs, nowMs);
          return (
            <div
              key={stk.id}
              onClick={stopProp}
              className="pointer-events-auto relative w-full max-w-[260px] rounded-2xl bg-gradient-to-br from-emerald-500 via-teal-500 to-sky-600 shadow-2xl p-3.5 text-white border border-white/25"
            >
              {canRemove && (
                <button
                  type="button"
                  onClick={() => onRemoveSticker?.(stk.id)}
                  aria-label="Remove countdown sticker"
                  className="absolute -top-2 -right-2 w-6 h-6 rounded-full bg-zinc-900 text-white text-xs flex items-center justify-center border border-white/25 cursor-pointer"
                >
                  ×
                </button>
              )}
              <div className="flex items-center justify-between gap-2 mb-2">
                <p className="text-[11px] font-extrabold tracking-wide truncate">{stk.label}</p>
                <i className="fa-solid fa-bell text-xs opacity-90 shrink-0" aria-hidden="true"></i>
              </div>
              <div className="grid grid-cols-3 gap-1.5 text-center">
                {[
                  { val: parts.hours, lbl: 'hours' },
                  { val: parts.minutes, lbl: 'minutes' },
                  { val: parts.seconds, lbl: 'seconds' }
                ].map((unit) => (
                  <div key={unit.lbl} className="rounded-xl bg-white/95 text-zinc-900 py-1.5 px-1">
                    <span className="block text-lg font-extrabold leading-none tabular-nums font-mono">
                      {unit.val}
                    </span>
                    <span className="block text-[9px] font-semibold text-zinc-500 mt-0.5">{unit.lbl}</span>
                  </div>
                ))}
              </div>
              {parts.expired && (
                <p className="text-[10px] font-bold text-center mt-1.5 opacity-95">Live now!</p>
              )}
            </div>
          );
        }

        // Compact Pill Stickers: hashtag, location, mention, link
        const iconMap = {
          hashtag: 'fa-solid fa-hashtag text-pink-500',
          location: 'fa-solid fa-location-dot text-indigo-500',
          mention: 'fa-solid fa-at text-amber-500',
          link: 'fa-solid fa-link text-sky-500'
        };
        const isLink = stk.kind === 'link' && stk.linkUrl;
        return (
          <div
            key={stk.id}
            onClick={(e) => {
              e.stopPropagation();
              if (isLink && interactive && onOpenLink && stk.linkUrl) {
                onOpenLink(stk.linkUrl, stk.label);
              }
            }}
            className={`pointer-events-auto relative inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/95 dark:bg-zinc-950/92 text-zinc-900 dark:text-white shadow-xl border border-black/10 dark:border-white/20 text-xs font-extrabold tracking-tight ${
              isLink ? 'cursor-pointer hover:scale-[1.03] transition-transform' : ''
            }`}
          >
            {canRemove && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onRemoveSticker?.(stk.id);
                }}
                aria-label={`Remove ${stk.kind} sticker`}
                className="absolute -top-2 -right-2 w-5 h-5 rounded-full bg-zinc-900 text-white text-[10px] flex items-center justify-center border border-white/25 cursor-pointer"
              >
                ×
              </button>
            )}
            <i className={`${iconMap[stk.kind]} text-xs`} aria-hidden="true"></i>
            <span className="truncate max-w-[200px]">{stk.label}</span>
          </div>
        );
      })}
    </div>
  );
};
