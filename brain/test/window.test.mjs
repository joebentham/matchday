import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWindow } from '../lib/window.mjs';

const win = (iso, back = 1, ahead = 7) => makeWindow(new Date(iso), { windowDaysBack: back, windowDaysAhead: ahead });

test('months inside one month', () => assert.deepEqual(win('2026-11-15T12:00:00Z').months, ['202611']));
test('months across a month boundary', () => assert.deepEqual(win('2026-11-29T03:00:00Z').months, ['202611', '202612']));
test('months across a year boundary', () => {
  assert.deepEqual(win('2026-12-28T12:00:00Z').months, ['202612', '202701']);
  assert.deepEqual(win('2027-01-01T06:00:00Z').months, ['202612', '202701'], 'a day back reaches December');
});
test('a long window asks for every month in between', () => assert.deepEqual(win('2026-11-28T00:00:00Z', 1, 70).months, ['202611', '202612', '202701', '202702']));
test('years are UTC', () => {
  assert.deepEqual(win('2026-12-31T23:30:00-05:00').years, [2027, 2028]); // already 2027 in UTC
  assert.deepEqual(win('2026-11-29T03:00:00Z').years, [2026, 2027]);
});
test('inWindow is inclusive of both ends', () => {
  const w = win('2026-11-29T03:00:00Z');
  assert.equal(w.inWindow('2026-11-28T03:00:00Z'), true);
  assert.equal(w.inWindow('2026-11-28T02:59:59Z'), false);
  assert.equal(w.inWindow('2026-12-06T03:00:00Z'), true);
  assert.equal(w.inWindow('2026-12-06T03:00:01Z'), false);
});
