import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMediaCssTransform,
  clampMediaTransform,
  clampOverlayPct,
  clampVideoTrimRange,
  computeTiltAutoScale,
  createCaptionOverlay,
  createDefaultMediaEdit,
  createHideOverlay,
  createStickerOverlay,
  getCropAspectCssRatio,
  getHidePortionInlineStyle,
  normalizeMediaEditConfig,
} from './mediaEditor.ts';
import {
  isMessageHiddenByHistoryControl,
  resolveWebAddressInput,
  rewriteHtmlForInAppProxy,
} from './socialLogic.ts';

describe('mediaEditor utilities', () => {
  it('clamps transform crop, zoom, offset, tilt, and 90deg rotate values safely', () => {
    const clamped = clampMediaTransform({
      cropAspect: '4:5',
      zoom: 10,
      offsetX: -120,
      offsetY: 85,
      tiltDeg: 75,
      rotateDeg: 180,
    });
    assert.equal(clamped.cropAspect, '4:5');
    assert.equal(clamped.zoom, 3);
    assert.equal(clamped.offsetX, -50);
    assert.equal(clamped.offsetY, 50);
    assert.equal(clamped.tiltDeg, 45);
    assert.equal(clamped.rotateDeg, 180);
  });

  it('computes auto cover scale for tilted images/videos and CSS transforms', () => {
    assert.equal(computeTiltAutoScale(0), 1);
    assert.ok(computeTiltAutoScale(20) > 1.2);
    const css = buildMediaCssTransform({
      cropAspect: '1:1',
      zoom: 1.2,
      offsetX: 10,
      offsetY: -5,
      tiltDeg: 15,
      rotateDeg: 90,
    });
    assert.match(css, /^translate\(10%, -5%\) scale\([\d.]+\) rotate\(105deg\)$/);
    assert.equal(getCropAspectCssRatio('9:16'), '9 / 16');
    assert.equal(getCropAspectCssRatio('original'), undefined);
  });

  it('normalizes sticker, caption, and hide-portion overlays and strips empty configs', () => {
    const empty = createDefaultMediaEdit();
    assert.equal(normalizeMediaEditConfig(empty), null);

    const sticker = createStickerOverlay({
      stickerId: 'stk_fire',
      stickerUrl: 'data:image/svg+xml;utf8,test',
      label: 'Fire',
      xPct: 120,
      yPct: -10,
    });
    assert.equal(sticker.xPct, 96);
    assert.equal(sticker.yPct, 4);

    const caption = createCaptionOverlay({
      text: 'Hello NOVA!',
      color: '#ffffff',
      bgColor: 'rgba(0,0,0,0.8)',
      effect: 'neon',
      xPct: 33.333,
      yPct: 66.666,
    });
    assert.equal(clampOverlayPct(caption.xPct), 33.33);

    const hideBox = createHideOverlay({
      hideStyle: 'pixelate',
      xPct: 2,
      yPct: 99,
      widthPct: 140,
      heightPct: 2,
    });
    assert.equal(hideBox.kind, 'hide');
    assert.equal(hideBox.xPct, 4);
    assert.equal(hideBox.yPct, 96);
    assert.equal(hideBox.widthPct, 92);
    assert.equal(hideBox.heightPct, 6);
    assert.equal(hideBox.hideStyle, 'pixelate');

    const normalized = normalizeMediaEditConfig({
      transform: { ...empty.transform, tiltDeg: 12 },
      overlays: [sticker, caption, hideBox, { kind: 'caption', text: '   ' }],
    });
    assert.ok(normalized);
    assert.equal(normalized!.overlays.length, 3);
    assert.equal(normalized!.overlays[2].kind, 'hide');
    assert.equal(normalized!.overlays[2].hideStyle, 'pixelate');
    assert.equal(normalized!.transform.tiltDeg, 12);

    assert.match(String(getHidePortionInlineStyle('blur').backdropFilter || ''), /blur/);
    assert.match(String(getHidePortionInlineStyle('pixelate').backgroundImage || ''), /linear-gradient/);
    assert.equal(getHidePortionInlineStyle('blackout').backgroundColor, '#09090b');
    assert.match(String(getHidePortionInlineStyle('frost').backdropFilter || ''), /blur/);
  });

  it('enforces max 60s (1 minute) video trim window by default and preserves videoTrim in normalizeMediaEditConfig', () => {
    const cappedDefault = clampVideoTrimRange(0, 95, 140);
    assert.equal(cappedDefault.startSec, 0);
    assert.equal(cappedDefault.endSec, 60);
    assert.equal(cappedDefault.durationSec, 60);

    const capped30 = clampVideoTrimRange(0, 75, 90, 30);
    assert.equal(capped30.startSec, 0);
    assert.equal(capped30.endSec, 30);
    assert.equal(capped30.durationSec, 30);

    const middle = clampVideoTrimRange(25, 80, 150, 60);
    assert.equal(middle.startSec, 25);
    assert.equal(middle.endSec, 80);
    assert.equal(middle.durationSec, 55);

    const shortVid = clampVideoTrimRange(2, 14, 14, 60);
    assert.equal(shortVid.startSec, 2);
    assert.equal(shortVid.endSec, 14);

    const trimWithin60 = normalizeMediaEditConfig({
      transform: createDefaultMediaEdit().transform,
      overlays: [],
      videoTrim: { startSec: 10, endSec: 55 },
    });
    assert.ok(trimWithin60);
    assert.deepEqual(trimWithin60!.videoTrim, { startSec: 10, endSec: 55 });

    const trimOver60 = normalizeMediaEditConfig({
      transform: createDefaultMediaEdit().transform,
      overlays: [],
      videoTrim: { startSec: 10, endSec: 95 },
    });
    assert.ok(trimOver60);
    assert.deepEqual(trimOver60!.videoTrim, { startSec: 10, endSec: 70 });
  });
});

describe('real-site proxy & chat history controls', () => {
  it('rewrites forms, window.open, target=_blank, and anchor links for in-app proxy browsing', () => {
    const html = `<html><head><meta http-equiv="Content-Security-Policy" content="frame-ancestors 'none'"></head><body><a href="/wiki/India" target="_blank">India</a><form action="/search" method="get"><input name="q"/></form></body></html>`;
    const rewritten = rewriteHtmlForInAppProxy(html, 'https://en.wikipedia.org/wiki/Main_Page');
    assert.ok(!rewritten.includes('frame-ancestors'));
    assert.ok(!rewritten.includes('target="_blank"'));
    assert.ok(rewritten.includes('<base href="https://en.wikipedia.org/wiki/Main_Page" target="_self">'));
    assert.ok(rewritten.includes('window.open=function'));
    assert.ok(rewritten.includes("addEventListener('submit'"));
  });

  it('resolves direct domain inputs into safe public HTTPS URLs', () => {
    assert.equal(resolveWebAddressInput('wikipedia.org'), 'https://wikipedia.org');
    assert.equal(resolveWebAddressInput('https://example.com/news'), 'https://example.com/news');
    assert.equal(resolveWebAddressInput('http://localhost:3000'), null);
    assert.equal(resolveWebAddressInput('how to cook pasta'), null);
  });

  it('hides messages deleted for user, cleared before timestamp, or past autoDeleteDays', () => {
    const now = 1_700_000_000_000;
    assert.equal(
      isMessageHiddenByHistoryControl({
        uid: 'u1',
        deletedFor: ['u1'],
        timestamp: now - 1000,
        now,
      }),
      true
    );
    assert.equal(
      isMessageHiddenByHistoryControl({
        uid: 'u1',
        clearedAt: now - 5000,
        timestamp: now - 6000,
        now,
      }),
      true
    );
    assert.equal(
      isMessageHiddenByHistoryControl({
        uid: 'u1',
        clearedAt: now - 5000,
        timestamp: now - 1000,
        now,
      }),
      false
    );
    assert.equal(
      isMessageHiddenByHistoryControl({
        uid: 'u1',
        autoDeleteDays: 1,
        timestamp: now - 2 * 24 * 60 * 60 * 1000,
        now,
      }),
      true
    );
  });
});
