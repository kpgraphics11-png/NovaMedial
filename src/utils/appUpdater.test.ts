import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isBuildMismatch,
  shouldAutoUpdateToBuild,
  isChunkLoadErrorMessage
} from './appUpdater.ts';

test('isBuildMismatch detects version changes across any old/new builds and ignores unknown IDs', () => {
  assert.equal(isBuildMismatch('prod_100_abc', 'prod_200_def'), true);
  assert.equal(isBuildMismatch('prod_200_def', 'prod_200_def'), false);
  assert.equal(isBuildMismatch('unknown', 'prod_200_def'), false);
  assert.equal(isBuildMismatch('', 'prod_200_def'), false);
  assert.equal(isBuildMismatch('prod_100_abc', null), false);
});

test('shouldAutoUpdateToBuild triggers update cleanly on mismatch, defers during active calls, and prevents reload loops', () => {
  const now = 1_700_000_000_000;

  assert.deepEqual(
    shouldAutoUpdateToBuild({
      clientBuildId: 'prod_1',
      serverBuildId: 'prod_2',
      now
    }),
    { shouldUpdate: true, deferUntilCallEnds: false, reason: 'update-available' }
  );

  assert.deepEqual(
    shouldAutoUpdateToBuild({
      clientBuildId: 'prod_2',
      serverBuildId: 'prod_2',
      now
    }),
    { shouldUpdate: false, deferUntilCallEnds: false, reason: 'up-to-date' }
  );

  // Active voice/video call must defer reload until call ends
  assert.deepEqual(
    shouldAutoUpdateToBuild({
      clientBuildId: 'prod_1',
      serverBuildId: 'prod_2',
      isInActiveCall: true,
      now
    }),
    { shouldUpdate: false, deferUntilCallEnds: true, reason: 'active-call-deferred' }
  );

  // Offline & file:// static bundles skip reload
  assert.equal(
    shouldAutoUpdateToBuild({
      clientBuildId: 'prod_1',
      serverBuildId: 'prod_2',
      isOffline: true,
      now
    }).reason,
    'offline'
  );
  assert.equal(
    shouldAutoUpdateToBuild({
      clientBuildId: 'prod_1',
      serverBuildId: 'prod_2',
      isFileProtocol: true,
      now
    }).reason,
    'file-protocol'
  );

  // Same target build attempted within cooldown prevents infinite reload loop
  assert.equal(
    shouldAutoUpdateToBuild({
      clientBuildId: 'prod_1',
      serverBuildId: 'prod_2',
      alreadyAttemptedBuildId: 'prod_2',
      lastAttemptAt: now - 5000,
      now,
      cooldownMs: 30000
    }).reason,
    'already-attempted'
  );

  // After cooldown or for a newer prod_3 republish, auto-update triggers again cleanly
  assert.equal(
    shouldAutoUpdateToBuild({
      clientBuildId: 'prod_1',
      serverBuildId: 'prod_3',
      alreadyAttemptedBuildId: 'prod_2',
      lastAttemptAt: now - 5000,
      now,
      cooldownMs: 30000
    }).shouldUpdate,
    true
  );
});

test('isChunkLoadErrorMessage detects stale bundle dynamic import errors after a republish', () => {
  assert.equal(
    isChunkLoadErrorMessage('TypeError: Failed to fetch dynamically imported module: https://example.com/assets/WatchView-abc.js'),
    true
  );
  assert.equal(isChunkLoadErrorMessage('ChunkLoadError: Loading chunk 42 failed.'), true);
  assert.equal(isChunkLoadErrorMessage('Network request failed'), false);
});
