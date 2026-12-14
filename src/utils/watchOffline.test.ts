import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeOfflineStorageSummary,
  filterOfflineWatchVideos,
  formatOfflineFileSize,
  isVerifiedOfflineWatchRecord,
  mergeOfflineWatchRecord,
  OfflineWatchVideoMeta,
  partitionOfflineWatchVideosByValidity,
  sanitizeOfflineVideoFilename,
  toYouTubeVideoItem
} from './watchOffline.ts';

const sampleMeta: OfflineWatchVideoMeta[] = [
  {
    videoId: 'Tn6-PIqc4UM',
    title: 'React in 100 Seconds — Fireship Tech Explainer',
    channel: 'Fireship',
    lengthText: '2:14',
    mimeType: 'video/mp4',
    sizeBytes: 1_572_864,
    downloadSource: 'offline-pack',
    downloadedAt: 2000
  },
  {
    videoId: 'BddP6PYo2gs',
    title: 'Kesariya - Brahmastra | Arijit Singh',
    channel: 'Sony Music India',
    lengthText: '4:28',
    mimeType: 'video/mp4',
    sizeBytes: 524_288,
    downloadSource: 'youtube-direct',
    downloadedAt: 1000
  }
];

test('formatOfflineFileSize formats B, KB, MB, and GB cleanly', () => {
  assert.equal(formatOfflineFileSize(0), '0 B');
  assert.equal(formatOfflineFileSize(512), '512 B');
  assert.equal(formatOfflineFileSize(1536), '1.5 KB');
  assert.equal(formatOfflineFileSize(1_572_864), '1.5 MB');
  assert.equal(formatOfflineFileSize(2 * 1024 * 1024 * 1024), '2.00 GB');
});

test('sanitizeOfflineVideoFilename strips unsafe characters and ensures .mp4 extension', () => {
  assert.equal(
    sanitizeOfflineVideoFilename('Kesariya - Arijit Singh! / HD?', 'BddP6PYo2gs'),
    'Kesariya_-_Arijit_Singh_HD.mp4'
  );
  assert.equal(sanitizeOfflineVideoFilename('   ', 'Tn6-PIqc4UM'), 'nova_watch_Tn6-PIqc4UM.mp4');
});

test('filterOfflineWatchVideos matches title or channel case-insensitively', () => {
  assert.equal(filterOfflineWatchVideos(sampleMeta, '').length, 2);
  assert.equal(filterOfflineWatchVideos(sampleMeta, 'fireship').length, 1);
  assert.equal(filterOfflineWatchVideos(sampleMeta, 'arijit')[0].videoId, 'BddP6PYo2gs');
  assert.equal(filterOfflineWatchVideos(sampleMeta, 'missing').length, 0);
});

test('computeOfflineStorageSummary sums counts and bytes accurately', () => {
  const summary = computeOfflineStorageSummary(sampleMeta);
  assert.equal(summary.count, 2);
  assert.equal(summary.totalBytes, 2_097_152);
  assert.equal(summary.formattedSize, '2.0 MB');
});

test('mergeOfflineWatchRecord deduplicates by videoId and orders newest first', () => {
  const updated: OfflineWatchVideoMeta = {
    ...sampleMeta[1],
    downloadedAt: 5000,
    sizeBytes: 900_000
  };
  const merged = mergeOfflineWatchRecord(sampleMeta, updated);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].videoId, 'BddP6PYo2gs');
  assert.equal(merged[0].sizeBytes, 900_000);
});

test('toYouTubeVideoItem prefers cached offline thumbDataUrl for offline cards', () => {
  const item = toYouTubeVideoItem({
    ...sampleMeta[0],
    thumb: 'https://i.ytimg.com/vi/Tn6-PIqc4UM/hqdefault.jpg',
    thumbDataUrl: 'data:image/jpeg;base64,/9j/4AAQ'
  });
  assert.equal(item.thumb, 'data:image/jpeg;base64,/9j/4AAQ');
  assert.equal(item.videoId, 'Tn6-PIqc4UM');
});

test('isVerifiedOfflineWatchRecord and partitionOfflineWatchVideosByValidity reject audio-substituted offline-packs', () => {
  assert.equal(isVerifiedOfflineWatchRecord(sampleMeta[0]), false);
  assert.equal(isVerifiedOfflineWatchRecord(sampleMeta[1]), true);
  assert.equal(isVerifiedOfflineWatchRecord({ downloadSource: 'youtube-direct', sizeBytes: 100 }), false);

  const partitioned = partitionOfflineWatchVideosByValidity(sampleMeta);
  assert.deepEqual(partitioned.verified.map((v) => v.videoId), ['BddP6PYo2gs']);
  assert.deepEqual(partitioned.invalidIds, ['Tn6-PIqc4UM']);
});
