import test from 'node:test';
import assert from 'node:assert/strict';
import { findFirstJsonObjectEnd, parseRecoverableDbJson } from './dbJsonRecovery';

test('parseRecoverableDbJson parses clean db JSON without recovery flag', () => {
  const payload = JSON.stringify({ users: [{ uid: 'u1' }], posts: [], watchHistory: { u1: [] } });
  const res = parseRecoverableDbJson(payload);
  assert.equal(res.recovered, false);
  assert.equal(res.data.users.length, 1);
});

test('parseRecoverableDbJson recovers from trailing torn bytes containing > 5 closing braces', () => {
  const validObj = {
    users: [{ uid: 'u1', bio: 'brace } and escaped \" } inside string' }],
    watchHistory: { u1: [{ videoId: 'abc12345678', title: 'Test {1} {2}' }] }
  };
  const validJson = JSON.stringify(validObj);
  // Simulate a torn write leaving > 10 closing braces from an older longer tail
  const tornTail =
    '{"videoId":"old1","watchCount":1},{"videoId":"old2","watchCount":1},' +
    '{"videoId":"old3","watchCount":1},{"videoId":"old4","watchCount":1},' +
    '{"videoId":"old5","watchCount":1},{"videoId":"old6","watchCount":1}]}}';

  const res = parseRecoverableDbJson(validJson + tornTail);
  assert.equal(res.recovered, true);
  assert.deepEqual(res.data, validObj);
});

test('findFirstJsonObjectEnd ignores braces inside quoted strings and escaped quotes', () => {
  const sample = '{"users":[{"bio":"hello \\"} world } { test"}],"n":1}TRAILING{"extra":true}}';
  const endIdx = findFirstJsonObjectEnd(sample);
  assert.equal(sample.slice(0, endIdx + 1), '{"users":[{"bio":"hello \\"} world } { test"}],"n":1}');
});

test('parseRecoverableDbJson handles UTF-8 BOM and trailing NUL bytes', () => {
  const validJson = JSON.stringify({ users: [{ uid: 'u1' }] });
  const res = parseRecoverableDbJson(`\uFEFF${validJson}\u0000\u0000\u0000`);
  assert.equal(res.recovered, true);
  assert.equal(res.data.users[0].uid, 'u1');
});

test('parseRecoverableDbJson throws on genuinely truncated/corrupted JSON', () => {
  assert.throws(() => parseRecoverableDbJson('{"users":[{"uid":"u1"'), SyntaxError);
  assert.throws(() => parseRecoverableDbJson('   '), /Empty database file/);
});
