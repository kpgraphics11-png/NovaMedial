import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addQuestionReply,
  attachStickerDraft,
  computeCreatorDashboardStats,
  computePollPercentages,
  computeSliderAverage,
  createProfileNote,
  formatCompactCount,
  formatCountdownParts,
  isNoteActive,
  recordPollVote,
  recordQuizVote,
  recordSliderValue,
  resetStickerInteractionsForTests
} from './superAppFeatures.ts';
import { resolveProxiedMusicUrl } from './musicLibrary.ts';
import type { Post, Reel, Story } from '../types/index.ts';

test('Profile Notes enforce 24h TTL, text trimming, and structured musicTrack attachment', () => {
  const now = 1_700_000_000_000;
  const note = createProfileNote('u1', '  Vibing to new drops  ', '🎧', 'Arijit', now);
  assert.equal(note.text, 'Vibing to new drops');
  assert.equal(isNoteActive(note, now + 1000), true);
  assert.equal(isNoteActive(note, note.expiresAt + 1), false);

  const noteWithTrack = createProfileNote('u1', 'Late night studio', '🎧', '', now, {
    id: 't_1',
    title: 'Kesariya',
    artist: 'Arijit Singh',
    url: 'https://aac.saavncdn.com/kesariya.mp4',
    duration: 268,
    isFullSong: true
  });
  assert.equal(noteWithTrack.musicLabel, 'Kesariya — Arijit Singh');
  assert.equal(noteWithTrack.musicTrack?.id, 't_1');
  assert.equal(noteWithTrack.musicTrack?.isFullSong, true);
});

test('Interactive Story Stickers compute poll percentages, quiz votes, slider avg, and Q&A replies', () => {
  const poll = attachStickerDraft([], 'poll', 'Coffee or Chai?', { options: ['Coffee', 'Chai'] }, 1000);
  assert.equal(poll.kind, 'poll');
  assert.deepEqual(poll.options, ['Coffee', 'Chai']);

  let state = resetStickerInteractionsForTests();
  state = recordPollVote(state, poll.id, 'u1', 0);
  state = recordPollVote(state, poll.id, 'u2', 1);
  state = recordPollVote(state, poll.id, 'u3', 1);
  const pollStats = computePollPercentages(state.pollVotes[poll.id], 2);
  assert.equal(pollStats.total, 3);
  assert.equal(pollStats.percentages[0], 33);
  assert.equal(pollStats.percentages[1], 67);

  const quiz = attachStickerDraft([poll], 'quiz', 'Best city?', { options: ['A', 'B', 'C'], correctIndex: 2 }, 1000);
  state = recordQuizVote(state, quiz.id, 'u1', 2);
  assert.equal(state.quizVotes[quiz.id]['u1'], 2);

  state = recordSliderValue(state, 's1', 'u1', 140);
  state = recordSliderValue(state, 's1', 'u2', 60);
  assert.equal(computeSliderAverage(state.sliderValues['s1']), 80);

  state = addQuestionReply(state, 'q1', 'u1', 'Aarav', 'When is your next reel?', 5000);
  assert.equal(state.questionReplies['q1'].length, 1);
  assert.equal(state.questionReplies['q1'][0].text, 'When is your next reel?');
});

test('formatCountdownParts formats ticking HH:MM:SS and detects expiration', () => {
  const now = 10_000;
  const active = formatCountdownParts(now + (2 * 3600 + 5 * 60 + 9) * 1000, now);
  assert.deepEqual(active, { hours: '02', minutes: '05', seconds: '09', expired: false });

  const expired = formatCountdownParts(now - 500, now);
  assert.deepEqual(expired, { hours: '00', minutes: '00', seconds: '00', expired: true });
});

test('computeCreatorDashboardStats aggregates only own real engagement accurately', () => {
  const posts = [
    {
      id: 'p1',
      authorId: 'u1',
      likes: ['u2', 'u3'],
      comments: [{ id: 'c1', authorId: 'u2', authorName: 'B', authorUsername: 'b', text: 'Hi', timestamp: 1 }],
      shares: ['u4'],
      totalViewsCount: 20
    },
    {
      id: 'p2',
      authorId: 'other',
      likes: ['u1', 'u2', 'u3', 'u4'],
      comments: [],
      shares: [],
      totalViewsCount: 500
    }
  ] as unknown as Post[];

  const reels = [
    { id: 'r1', authorId: 'u1', likes: ['u2'], totalViewsCount: 30 }
  ] as unknown as Reel[];

  const stories = [
    { id: 's1', authorId: 'u1', totalViewsCount: 50 }
  ] as unknown as Story[];

  const stats = computeCreatorDashboardStats({ uid: 'u1', posts, reels, stories });
  assert.equal(stats.totalPosts, 1);
  assert.equal(stats.totalReels, 1);
  assert.equal(stats.totalStories, 1);
  assert.equal(stats.totalReach, 100);
  assert.equal(stats.totalLikes, 3);
  assert.equal(stats.totalComments, 1);
  assert.equal(stats.totalShares, 1);
  assert.equal(stats.engagementRatePct, 5);
  assert.equal(formatCompactCount(14120), '14K');
  assert.equal(formatCompactCount(1500), '1.5K');
});

test('resolveProxiedMusicUrl converts nova-ref:// live tracks to playable /api/music/stream URLs', () => {
  const resolved = resolveProxiedMusicUrl('nova-ref://RqiyStOMcYQ', 'AURA', 'Ogryzek');
  assert.equal(resolved, '/api/music/stream?ref=RqiyStOMcYQ&title=AURA&artist=Ogryzek');
  assert.equal(resolveProxiedMusicUrl('/api/music/stream?ref=RqiyStOMcYQ'), '/api/music/stream?ref=RqiyStOMcYQ');
  assert.equal(resolveProxiedMusicUrl('https://example.com/song.mp3'), 'https://example.com/song.mp3');
});

