import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeMusifyOfflineSummary,
  filterOfflineMusifyTracks,
  mergeOfflineMusifyRecord,
  sanitizeOfflineSongFilename,
  toMusifyTrack,
  type OfflineMusifyTrackMeta
} from './musifyOffline.ts';

test('musifyOffline helpers sanitize filenames, filter library, and summarize storage', () => {
  assert.equal(sanitizeOfflineSongFilename('Kesariya / Arijit!', 'song_1'), 'Kesariya_Arijit.m4a');
  assert.equal(sanitizeOfflineSongFilename('Track', 'id_2', 'mp3'), 'Track.mp3');

  const list: OfflineMusifyTrackMeta[] = [
    {
      id: 'm1',
      title: 'Teri Baaton',
      artist: 'Masoom Sharma',
      genre: 'haryanvi',
      cover: '',
      url: 'https://example.com/1.mp4',
      duration: 185,
      mimeType: 'audio/mp4',
      sizeBytes: 2_400_000,
      downloadedAt: 100
    },
    {
      id: 'm2',
      title: 'Apna Bana Le',
      artist: 'Arijit Singh',
      genre: 'bollywood',
      cover: '',
      url: 'https://example.com/2.mp4',
      duration: 210,
      mimeType: 'audio/mp4',
      sizeBytes: 3_100_000,
      downloadedAt: 200
    }
  ];

  assert.equal(filterOfflineMusifyTracks(list, 'masoom').length, 1);
  assert.equal(filterOfflineMusifyTracks(list, 'bollywood').length, 1);
  const summary = computeMusifyOfflineSummary(list);
  assert.equal(summary.count, 2);
  assert.equal(summary.totalBytes, 5_500_000);

  const merged = mergeOfflineMusifyRecord(list, { ...list[0], downloadedAt: 500 });
  assert.equal(merged[0].id, 'm1');
  assert.equal(toMusifyTrack(list[1]).isFullSong, true);
});
