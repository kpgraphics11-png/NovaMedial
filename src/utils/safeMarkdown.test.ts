import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractAiFollowUps,
  extractHostnameLabel,
  isSafeHttpUrl,
  parseInlineMarkdown,
  parseSafeMarkdown
} from './safeMarkdown';

test('parseSafeMarkdown parses headings, lists, paragraphs, and code blocks', () => {
  const md = `# Overview
India's **Gaganyaan** mission is moving ahead.

- First uncrewed test
- Crew module recovery

1. Step one
2. Step two

\`\`\`js
console.log("hi");
\`\`\``;
  const blocks = parseSafeMarkdown(md);
  assert.equal(blocks[0].type, 'heading');
  assert.equal(blocks[1].type, 'paragraph');
  assert.equal(blocks[2].type, 'ul');
  if (blocks[2].type === 'ul') assert.equal(blocks[2].items.length, 2);
  assert.equal(blocks[3].type, 'ol');
  if (blocks[3].type === 'ol') assert.equal(blocks[3].items.length, 2);
  assert.equal(blocks[4].type, 'code_block');
});

test('parseInlineMarkdown handles bold, italic, code, and safe links', () => {
  const tokens = parseInlineMarkdown('See **ISRO** on [official site](https://www.isro.gov.in) using `v2` *now*');
  assert.ok(tokens.some((t) => t.type === 'bold' && t.text === 'ISRO'));
  assert.ok(tokens.some((t) => t.type === 'link' && t.url === 'https://www.isro.gov.in'));
  assert.ok(tokens.some((t) => t.type === 'code' && t.text === 'v2'));
  assert.ok(tokens.some((t) => t.type === 'italic' && t.text === 'now'));

  // Reject javascript: links
  assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpUrl('https://example.com'), true);
});

test('extractHostnameLabel and extractAiFollowUps work cleanly', () => {
  assert.equal(extractHostnameLabel('https://www.bbc.com/news'), 'bbc.com');
  assert.equal(extractHostnameLabel('bad-url'), 'Source');

  const res = extractAiFollowUps(
    'Direct answer here.\n\n## Follow-up questions\n- When is the launch date?\n- Who are the astronauts?\n- How much does it cost?'
  );
  assert.equal(res.cleanAnswer, 'Direct answer here.');
  assert.deepEqual(res.followUps, [
    'When is the launch date?',
    'Who are the astronauts?',
    'How much does it cost?'
  ]);
});
