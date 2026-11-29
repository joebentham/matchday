import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanStories } from '../lib/stories.mjs';

test('cleanStories: keeps good items, trims text, fills defaults', () => {
  assert.deepEqual(cleanStories([
    { text: '  Curling final tonight.  ', sport: 'curling', url: 'https://bbc.test/x', source: 'BBC', kind: 'event', spoiler: false },
    { text: 'A result.', url: 'javascript:alert(1)', kind: 'news', spoiler: 'yes' },
  ]), [
    { text: 'Curling final tonight.', sport: 'curling', url: 'https://bbc.test/x', source: 'BBC', kind: 'event', spoiler: false },
    { text: 'A result.', sport: null, url: null, source: null, kind: 'story', spoiler: true },
  ]);
});

test('cleanStories: drops items with no usable text', () => {
  assert.deepEqual(cleanStories([null, {}, { text: '   ' }, { text: 7 }, 'string']), []);
});

test('cleanStories: accepts { stories } or { items }, and anything else is no stories', () => {
  assert.equal(cleanStories({ stories: [{ text: 'a' }] }).length, 1);
  assert.equal(cleanStories({ items: [{ text: 'a' }] }).length, 1);
  for (const raw of [null, undefined, 'x', 3, {}]) assert.deepEqual(cleanStories(raw), []);
});
