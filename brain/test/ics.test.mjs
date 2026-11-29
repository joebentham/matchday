import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildIcs, fold, icsEsc, inCalendar } from '../lib/ics.mjs';
import { boardEvent } from './helpers.mjs';

const now = new Date('2026-11-29T03:00:00Z');
const octets = (s) => Buffer.byteLength(s, 'utf8');
const lines = (text) => text.split('\r\n').slice(0, -1);
const unfold = (text) => text.replace(/\r\n /g, '');
const watch = { channels: ['ESPN+'], source: 'listing', note: null, options: [{ key: 'espn', name: 'ESPN+', owned: true, url: 'https://espn.test/' }] };

test('escaping: backslash, comma, semicolon and newlines (including CRLF)', () => {
  assert.equal(icsEsc('a\\b, c; d\ne\r\nf'), String.raw`a\\b\, c\; d\ne\nf`);
  assert.equal(icsEsc(null), '');
});

test('folding: every line is at most 75 octets, even with ★ and emoji, and unfolds to the original', () => {
  for (const s of ['SUMMARY:' + 'x'.repeat(200), 'SUMMARY:★ ' + 'Arsenal v Manchester City '.repeat(6), 'DESCRIPTION:' + '🏏⚽🏉 é '.repeat(40)]) {
    const folded = fold(s);
    for (const l of folded.split('\r\n')) assert.ok(octets(l) <= 75, `${octets(l)} octets: ${l}`);
    assert.equal(folded.replace(/\r\n /g, ''), s);
  }
});

test('folding: never splits a multi-byte character', () => {
  const s = 'S:' + 'a'.repeat(70) + '★★★★';
  const parts = fold(s).split('\r\n ');
  assert.equal(parts[0], 'S:' + 'a'.repeat(70)); // 72 octets: one more ★ (3 octets) would pass 73
  assert.deepEqual(parts.slice(1), ['★★★★']);
  assert.equal(parts.join(''), s);
});

test('folding: ASCII lines fold exactly as before (73 characters a line)', () => {
  const s = 'DESCRIPTION:' + 'abcdefghij'.repeat(20);
  assert.deepEqual(fold(s).split('\r\n ').map(p => p.length), [73, 73, 66]);
});

test('a timed Tier 1 event: star, start/end from the sport, a 10 minute alarm, where to watch', () => {
  const e = boardEvent({ id: 'soccer-9', tier: 1, title: 'Manchester City at Arsenal', why: 'Top of the table; big game.', watch });
  const { text, count } = buildIcs([e], now);
  assert.equal(count, 1);
  const l = lines(unfold(text));
  assert.ok(l.includes('UID:soccer-9@matchday'));
  assert.ok(l.includes('DTSTART:20261129T163000Z'));
  assert.ok(l.includes('DTEND:20261129T183000Z'), 'soccer runs 2 hours');
  assert.ok(l.includes('SUMMARY:★ Manchester City at Arsenal'));
  assert.ok(l.includes(String.raw`DESCRIPTION:Top of the table\; big game.\nWatch: ESPN+\nhttps://espn.test/`));
  assert.ok(l.includes('TRIGGER:-PT10M'));
  assert.ok(l.includes('URL:https://espn.test/'));
  assert.ok(text.endsWith('END:VCALENDAR\r\n'));
  for (const raw of lines(text)) assert.ok(octets(raw) <= 75);
});

test('a time-to-be-confirmed event is all-day with no alarm and no end', () => {
  const e = boardEvent({ id: 'manual-darts', sport: 'darts', tier: 'wildcard', title: 'Darts', start: '2026-11-30T19:00:00.000Z', timeTbc: true });
  const l = lines(buildIcs([e], now).text);
  assert.ok(l.includes('DTSTART;VALUE=DATE:20261130'));
  assert.ok(!l.some(x => x.startsWith('DTEND')));
  assert.ok(!l.includes('BEGIN:VALARM'));
  assert.ok(l.includes('LOCATION:Where to watch unknown'));
});

test('a time-to-be-confirmed event falls on its New York date, not the UTC one', () => {
  const late = boardEvent({ id: 'manual-late', tier: 'wildcard', start: '2026-11-30T04:00:00.000Z', timeTbc: true }); // 23:00 on the 29th in New York
  assert.ok(lines(buildIcs([late], now).text).includes('DTSTART;VALUE=DATE:20261129'));
});

test('who is in the calendar: Tier 1 and picks, not Tier 2, candidates or finished games', () => {
  assert.equal(inCalendar(boardEvent({ tier: 1 })), true);
  assert.equal(inCalendar(boardEvent({ tier: 2 })), false);
  assert.equal(inCalendar(boardEvent({ tier: 2, pick: 'marquee' })), true);
  assert.equal(inCalendar(boardEvent({ tier: 'wildcard' })), true);
  assert.equal(inCalendar(boardEvent({ tier: 1, state: 'post' })), false);
  const owned = (o) => ({ ...watch, options: [{ key: 'msg', name: 'MSG Networks', owned: o, url: 'https://msg.test/' }] });
  const where = (w) => lines(unfold(buildIcs([boardEvent({ tier: 1, watch: w })], now).text)).find(x => x.startsWith('LOCATION:'));
  assert.equal(where(owned(false)), 'LOCATION:Not on your services (MSG Networks)');
  assert.equal(where(owned(null)), 'LOCATION:MSG Networks?');
});
