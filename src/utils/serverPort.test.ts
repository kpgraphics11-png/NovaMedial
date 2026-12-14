import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveServerPort } from './serverPort';

test('uses --port flag with space or equals sign', () => {
  assert.equal(
    resolveServerPort({
      argv: ['node', 'server.ts', '--port', '3005'],
      env: { PORT: '8080', NGINX_PORT: '8080', DEFAULT_APP_PORT: '3000' }
    }),
    3005
  );
  assert.equal(
    resolveServerPort({
      argv: ['node', 'server.ts', '--port=3010'],
      env: { PORT: '8080', NGINX_PORT: '8080', DEFAULT_APP_PORT: '3000' }
    }),
    3010
  );
  assert.equal(
    resolveServerPort({
      argv: ['node', 'server.ts', '-p', '3020'],
      env: { PORT: '8080', NGINX_PORT: '8080', DEFAULT_APP_PORT: '3000' }
    }),
    3020
  );
});

test('avoids NGINX_PORT collision when PORT equals NGINX_PORT without --port flag', () => {
  assert.equal(
    resolveServerPort({
      argv: ['node', 'server.ts'],
      env: { PORT: '8080', NGINX_PORT: '8080', DEFAULT_APP_PORT: '3000' }
    }),
    3000
  );
  assert.equal(
    resolveServerPort({
      argv: ['node', 'server.ts'],
      env: { PORT: '8080', NGINX_PORT: '8080' }
    }),
    3000
  );
});

test('uses PORT directly in standalone mode without NGINX_PORT', () => {
  assert.equal(
    resolveServerPort({
      argv: ['node', 'server.ts'],
      env: { PORT: '8080' }
    }),
    8080
  );
});

test('falls back to DEFAULT_APP_PORT or 3000 when PORT is unset or invalid', () => {
  assert.equal(
    resolveServerPort({
      argv: ['node', 'server.ts'],
      env: { DEFAULT_APP_PORT: '3100' }
    }),
    3100
  );
  assert.equal(
    resolveServerPort({
      argv: ['node', 'server.ts'],
      env: {}
    }),
    3000
  );
});
