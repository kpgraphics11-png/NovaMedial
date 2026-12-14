import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AI_MAX_ATTACHMENTS,
  buildGeminiMultimodalParts,
  detectAiAttachmentKind,
  estimateDecodedByteLength,
  extractBase64FromDataUrl,
  extractPublicUrlsFromPrompt,
  formatAttachmentSizeLabel,
  getDefaultPromptForAttachments,
  normalizeAiAttachmentsPayload,
  normalizeAiReasoningMode,
  stripMarkdownForSpeech
} from './aiMediaLogic';

test('detectAiAttachmentKind classifies raster images and videos while rejecting SVG/non-media', () => {
  assert.equal(detectAiAttachmentKind('image/png'), 'image');
  assert.equal(detectAiAttachmentKind('image/jpeg; charset=utf-8'), 'image');
  assert.equal(detectAiAttachmentKind('video/mp4'), 'video');
  assert.equal(detectAiAttachmentKind('video/webm'), 'video');
  assert.equal(detectAiAttachmentKind('image/svg+xml'), null);
  assert.equal(detectAiAttachmentKind('application/pdf'), null);
});

test('extractBase64FromDataUrl strips data URI prefix and computes decoded size', () => {
  const sample = Buffer.from('hello nova gallery').toString('base64');
  const parsed = extractBase64FromDataUrl(`data:image/png;base64,${sample}`);
  assert.equal(parsed.mimeType, 'image/png');
  assert.equal(parsed.base64Data, sample);
  assert.equal(estimateDecodedByteLength(parsed.base64Data), 18);
  assert.equal(formatAttachmentSizeLabel(512), '512 B');
  assert.equal(formatAttachmentSizeLabel(2048), '2 KB');
  assert.equal(formatAttachmentSizeLabel(2 * 1024 * 1024), '2.0 MB');
});

test('normalizeAiAttachmentsPayload validates image and video payloads and enforces cap', () => {
  const b64 = Buffer.from('tiny-binary-media-content').toString('base64');
  const raw = [
    { id: '1', name: 'photo.jpg', mimeType: 'image/jpeg', dataUrl: `data:image/jpeg;base64,${b64}` },
    { id: '2', name: 'clip.mp4', mimeType: 'video/mp4', dataUrl: `data:video/mp4;base64,${b64}` },
    { id: '3', name: 'bad.svg', mimeType: 'image/svg+xml', dataUrl: `data:image/svg+xml;base64,${b64}` },
    { id: '4', name: 'p2.png', mimeType: 'image/png', dataUrl: `data:image/png;base64,${b64}` },
    { id: '5', name: 'p3.webp', mimeType: 'image/webp', dataUrl: `data:image/webp;base64,${b64}` },
    { id: '6', name: 'p4.png', mimeType: 'image/png', dataUrl: `data:image/png;base64,${b64}` }
  ];

  const result = normalizeAiAttachmentsPayload(raw);
  assert.equal(result.items.length, AI_MAX_ATTACHMENTS);
  assert.equal(result.items[0].kind, 'image');
  assert.equal(result.items[1].kind, 'video');
  assert.equal(result.items[0].base64Data, b64);
  assert.ok(result.rejectedReasons.some((r) => r.includes('image/svg+xml')));
  assert.ok(result.rejectedReasons.some((r) => r.includes(`Maximum ${AI_MAX_ATTACHMENTS}`)));
});

test('buildGeminiMultimodalParts emits inlineData before text prompt', () => {
  const b64 = Buffer.from('frame-bytes').toString('base64');
  const parts = buildGeminiMultimodalParts('What monument is this?', [
    {
      id: 'att_1',
      kind: 'image',
      name: 'taj.jpg',
      mimeType: 'image/jpeg',
      base64Data: b64,
      sizeBytes: 11
    }
  ]);
  assert.equal(parts.length, 2);
  assert.deepEqual(parts[0], { inlineData: { mimeType: 'image/jpeg', data: b64 } });
  assert.deepEqual(parts[1], { text: 'What monument is this?' });
});

test('getDefaultPromptForAttachments picks tailored defaults for image, video, research, app, and support', () => {
  assert.match(getDefaultPromptForAttachments([{ kind: 'image' }], 'chat'), /gallery photo/i);
  assert.match(getDefaultPromptForAttachments([{ kind: 'video' }], 'chat'), /gallery video/i);
  assert.match(getDefaultPromptForAttachments([{ kind: 'image' }], 'research'), /deep research/i);
  assert.match(getDefaultPromptForAttachments([{ kind: 'image' }], 'app'), /interactive web app/i);
  assert.match(getDefaultPromptForAttachments([{ kind: 'video' }], 'support'), /troubleshoot/i);
});

test('normalizeAiReasoningMode, extractPublicUrlsFromPrompt, and stripMarkdownForSpeech handle studio power inputs', () => {
  assert.equal(normalizeAiReasoningMode('deep'), 'deep');
  assert.equal(normalizeAiReasoningMode('balanced'), 'balanced');
  assert.equal(normalizeAiReasoningMode('unknown'), 'fast');

  const urls = extractPublicUrlsFromPrompt('Compare https://react.dev/ and http://localhost:3000/foo and https://nodejs.org.');
  assert.deepEqual(urls, ['https://react.dev/', 'https://nodejs.org/']);

  const spoken = stripMarkdownForSpeech('### Title\n**Hello** [NOVA](https://example.com) `code`\n```js\nalert(1)\n```');
  assert.equal(spoken.includes('**'), false);
  assert.ok(spoken.includes('Hello NOVA code'));
});
