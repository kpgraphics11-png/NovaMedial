import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  assertSafePublicHttpUrl,
  createSlidingRateLimiter,
  detectMagicMediaType,
  extractBearerToken,
  hashPasswordScrypt,
  isPrivateOrReservedIp,
  isScryptHash,
  isUnsafeHostnameOrIpLiteral,
  resolveConfinedPath,
  sha256Hex,
  signSessionToken,
  verifyPasswordWithUpgrade,
  verifyScryptPassword,
  verifySessionToken
} from './authSecurity.ts';

test('scrypt hashing, verification, and legacy SHA-256 upgrade work securely', () => {
  const secretDigest = sha256Hex('SuperSecurePass!9');
  const scryptHash = hashPasswordScrypt(secretDigest);

  assert.equal(isScryptHash(scryptHash), true);
  assert.equal(verifyScryptPassword(secretDigest, scryptHash), true);
  assert.equal(verifyScryptPassword(sha256Hex('WrongPass'), scryptHash), false);

  // Different salts produce distinct hashes
  const secondHash = hashPasswordScrypt(secretDigest);
  assert.notEqual(scryptHash, secondHash);

  // Legacy SHA-256 verification returns upgraded salted scrypt hash
  const legacyCheck = verifyPasswordWithUpgrade(secretDigest, { plain: 'SuperSecurePass!9' });
  assert.equal(legacyCheck.valid, true);
  assert.ok(legacyCheck.upgradedHash && isScryptHash(legacyCheck.upgradedHash));

  const badLegacy = verifyPasswordWithUpgrade(secretDigest, { plain: 'WrongPass' });
  assert.equal(badLegacy.valid, false);
  assert.equal(badLegacy.upgradedHash, undefined);
});

test('HMAC session tokens sign, verify, reject tampering, and enforce expiry', () => {
  const testSecret = 'unit_test_hmac_signing_secret_value_12345';
  const token = signSessionToken(
    { uid: 'u_alice', role: 'admin', sid: 'sid_1', ttlMs: 120_000 },
    testSecret
  );
  assert.ok(token.startsWith('nova_v1.'));

  const payload = verifySessionToken(token, testSecret);
  assert.ok(payload);
  assert.equal(payload.uid, 'u_alice');
  assert.equal(payload.role, 'admin');
  assert.equal(payload.sid, 'sid_1');

  // Wrong secret fails verification
  assert.equal(verifySessionToken(token, 'different_secret_key_value_99999'), null);

  // Tampered payload fails verification
  const [prefix, encoded, sig] = token.split('.');
  const fakePayload = Buffer.from(
    JSON.stringify({ uid: 'u_attacker', role: 'admin', sid: 'sid_1', iat: Date.now(), exp: Date.now() + 60_000 })
  ).toString('base64url');
  assert.equal(verifySessionToken(`${prefix}.${fakePayload}.${sig}`, testSecret), null);
  assert.equal(verifySessionToken(`${prefix}.${encoded}.invalidsig`, testSecret), null);

  // Bearer extractor handles Authorization header and fallback token
  assert.equal(extractBearerToken(`Bearer ${token}`), token);
  assert.equal(extractBearerToken(undefined, token), token);
  assert.equal(extractBearerToken(undefined, undefined), '');
});

test('SSRF guards block loopback, private, link-local, metadata, IPv6-mapped, and obfuscated hosts', async () => {
  const blockedIps = [
    '127.0.0.1',
    '10.0.0.5',
    '172.16.4.2',
    '192.168.1.1',
    '169.254.169.254',
    '0.0.0.0',
    '100.64.0.1',
    '::1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
    'fc00::1',
    'fe80::1'
  ];
  for (const ip of blockedIps) {
    assert.equal(isPrivateOrReservedIp(ip), true, `Expected ${ip} to be blocked`);
  }

  assert.equal(isPrivateOrReservedIp('93.184.216.34'), false);
  assert.equal(isPrivateOrReservedIp('2606:2800:220:1:248:1893:25c8:1946'), false);

  assert.equal(isUnsafeHostnameOrIpLiteral('localhost'), true);
  assert.equal(isUnsafeHostnameOrIpLiteral('metadata.google.internal'), true);
  assert.equal(isUnsafeHostnameOrIpLiteral('2130706433'), true);
  assert.equal(isUnsafeHostnameOrIpLiteral('0x7f000001'), true);
  assert.equal(isUnsafeHostnameOrIpLiteral('0177.0.0.1'), true);
  assert.equal(isUnsafeHostnameOrIpLiteral('example.com'), false);

  // DNS resolution mocked to private IP must reject
  await assert.rejects(() =>
    assertSafePublicHttpUrl('https://evil.example.com/resource', async () => [
      { address: '169.254.169.254', family: 4 }
    ])
  );

  // DNS resolution mocked to public IP passes
  const safe = await assertSafePublicHttpUrl('https://example.com/media.mp3', async () => [
    { address: '93.184.216.34', family: 4 }
  ]);
  assert.equal(safe.hostname, 'example.com');

  // Non-HTTP(S) schemes rejected
  await assert.rejects(() => assertSafePublicHttpUrl('file:///etc/passwd'));
});

test('detectMagicMediaType validates genuine magic bytes and rejects disguised files', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.deepEqual(detectMagicMediaType(png), { ext: 'png', mime: 'image/png', kind: 'image' });

  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  assert.deepEqual(detectMagicMediaType(jpg), { ext: 'jpg', mime: 'image/jpeg', kind: 'image' });

  const mp4 = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
  assert.deepEqual(detectMagicMediaType(mp4), { ext: 'mp4', mime: 'video/mp4', kind: 'video' });

  const htmlPayload = Buffer.from('<script>alert(1)</script>');
  assert.equal(detectMagicMediaType(htmlPayload), null);
});

test('resolveConfinedPath prevents directory traversal and null-byte injection', () => {
  const base = path.resolve('/tmp/nova-uploads');
  const safePath = resolveConfinedPath(base, 'photo_123.jpg');
  assert.equal(safePath, path.join(base, 'photo_123.jpg'));

  assert.equal(resolveConfinedPath(base, '../secrets.env'), null);
  assert.equal(resolveConfinedPath(base, '../../etc/passwd'), null);
  assert.equal(resolveConfinedPath(base, '/etc/passwd'), null);
  assert.equal(resolveConfinedPath(base, 'ok.jpg\0.php'), null);
});

test('createSlidingRateLimiter enforces per-key window limits and resets cleanly', () => {
  const limiter = createSlidingRateLimiter({ windowMs: 10_000, maxAttempts: 2 });
  const t0 = 1_000_000;

  assert.equal(limiter.check('ip:1', t0).allowed, true);
  assert.equal(limiter.check('ip:1', t0 + 100).allowed, true);
  const blocked = limiter.check('ip:1', t0 + 200);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec >= 1);

  // Separate key is independent
  assert.equal(limiter.check('ip:2', t0 + 200).allowed, true);

  // Window expires after 10s
  assert.equal(limiter.check('ip:1', t0 + 10_500).allowed, true);

  limiter.reset('ip:1');
  assert.equal(limiter.check('ip:1', t0 + 10_600).allowed, true);
});
