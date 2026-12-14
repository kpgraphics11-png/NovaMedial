import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractSongSearchQueries,
  normalizeJioSaavnWebSongResult,
  scoreFullAudioCandidate
} from './fullAudioResolver';

test('extractSongSearchQueries strips YouTube pipe clutter and extracts Artist + Song cleanly', () => {
  const queries = extractSongSearchQueries(
    'King - Tu Aake Dekhle | The Carnival | The Last Ride | Prod. by Shahbeatz | Latest Hit Songs 2020',
    'King'
  );
  assert.ok(queries.length >= 1);
  assert.equal(queries[0], 'Tu Aake Dekhle King');
  assert.ok(queries.includes('Tu Aake Dekhle'));
});

test('scoreFullAudioCandidate ranks full original tracks above remixes, slowed versions, and mashups', () => {
  const originalScore = scoreFullAudioCandidate({
    queryTitle: 'King - Tu Aake Dekhle | Official Video',
    queryChannel: 'King',
    candidateTitle: 'Tu Aake Dekhle',
    candidateArtist: 'King',
    durationSeconds: 270
  });
  const slowedScore = scoreFullAudioCandidate({
    queryTitle: 'King - Tu Aake Dekhle | Official Video',
    queryChannel: 'King',
    candidateTitle: 'Tu Aake Dekhle - Slowed and Reverb',
    candidateArtist: 'LoFi World',
    durationSeconds: 307
  });
  const mashupScore = scoreFullAudioCandidate({
    queryTitle: 'King - Tu Aake Dekhle | Official Video',
    queryChannel: 'King',
    candidateTitle: 'Maan Meri Jaan x Tu Aake Dekhle Mashup',
    candidateArtist: 'DJ Mix',
    durationSeconds: 320
  });

  assert.ok(originalScore > slowedScore);
  assert.ok(originalScore > mashupScore);
});

test('scoreFullAudioCandidate rejects short preview clips under 60 seconds', () => {
  const previewScore = scoreFullAudioCandidate({
    queryTitle: 'Kesariya - Arijit Singh',
    queryChannel: 'Sony Music India',
    candidateTitle: 'Kesariya',
    candidateArtist: 'Arijit Singh',
    durationSeconds: 29
  });
  assert.equal(previewScore, -100);
});

test('normalizeJioSaavnWebSongResult marks >= 60s JioSaavn track as full song', () => {
  // Known 8-byte DES-ECB test vector encrypted with key '38346591' for "https://aac.saavncdn.com/test_96.mp4"
  const normalized = normalizeJioSaavnWebSongResult({
    id: 'test123',
    title: 'Kesariya',
    subtitle: 'Arijit Singh - Brahmastra',
    language: 'hindi',
    image: 'https://c.saavncdn.com/123/Kesariya-150x150.jpg',
    more_info: {
      duration: '268',
      vlink: 'https://aac.saavncdn.com/123/kesariya_320.mp4',
      artistMap: {
        primary_artists: [{ name: 'Pritam' }, { name: 'Arijit Singh' }]
      }
    }
  });
  assert.ok(normalized);
  assert.equal(normalized!.isFullSong, true);
  assert.equal(normalized!.totalDuration, 268);
  assert.equal(normalized!.artist, 'Pritam, Arijit Singh');
  assert.ok(normalized!.cover.endsWith('-500x500.jpg'));
});
