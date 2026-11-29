// Offline regression tests for the widget: spoiler safety in every size, stale and empty states, day labels.
// Run: node --test widget/test/*.test.mjs
process.env.TZ = 'America/New_York'; // the owner's zone; set here so the day labels don't depend on the machine
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../matchday-widget.js', import.meta.url), 'utf8');

// Minimal Scriptable stand-ins: enough to run main() and collect every string the widget would draw.
class Stack {
  constructor() { this.children = []; }
  addText(s) { const t = { text: String(s), centerAlignText() {} }; this.children.push(t); return t; }
  addImage() { const i = {}; this.children.push(i); return i; }
  addStack() { const s = new Stack(); this.children.push(s); return s; }
  addSpacer() {} setPadding() {} layoutHorizontally() {} layoutVertically() {}
  topAlignContent() {} centerAlignContent() {}
}
const texts = (n) => [...(n.text != null ? [n.text] : []), ...(n.children || []).flatMap(texts)];

async function loadWidget() {
  const net = { data: null, offline: false, espn: {} };
  const files = new Map();
  const env = {
    ListWidget: class extends Stack {},
    Color: class {}, LinearGradient: class {}, Size: class {}, Rect: class {},
    Font: new Proxy({}, { get: () => () => ({}) }),
    DrawContext: class { setFillColor() {} fillEllipse() {} getImage() { return {}; } },
    Request: class {
      constructor(url) { this.url = url; }
      async loadJSON() {
        if (net.offline) throw new Error('offline');
        if (this.url.includes('today.json')) return structuredClone(net.data);
        const feed = this.url.split('/sports/')[1].replace('/scoreboard', '');
        if (net.espn[feed]) return structuredClone(net.espn[feed]);
        throw new Error('no stub for ' + feed);
      }
    },
    FileManager: { local: () => ({ documentsDirectory: () => '/d', joinPath: (a, b) => `${a}/${b}`,
      fileExists: (p) => files.has(p), readString: (p) => files.get(p), writeString: (p, s) => files.set(p, s) }) },
    Script: { setWidget(w) { env.Script.widget = w; }, complete() {} },
    config: { runsInWidget: true, widgetFamily: 'small' },
  };
  const mod = { exports: {}, __noMain: true };
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
  await new AsyncFunction('module', ...Object.keys(env), src)(mod, ...Object.values(env));
  const W = mod.exports;
  // Draws one widget family at a frozen "now" and returns every string in it.
  W.draw = async (family, data, now, { offline = false, espn = {} } = {}) => {
    Object.assign(net, { data, offline, espn });
    env.config.widgetFamily = family;
    const RealDate = Date;
    globalThis.Date = class extends RealDate {
      constructor(...a) { super(...(a.length ? a : [now.getTime()])); }
      static now() { return now.getTime(); }
    };
    try { await W.main(); } finally { globalThis.Date = RealDate; }
    return texts(env.Script.widget);
  };
  return W;
}
const W = await loadWidget();
const FAMILIES = ['small', 'medium', 'accessoryRectangular', 'accessoryInline', 'accessoryCircular'];

const now = new Date('2026-11-29T17:40:00Z');
const watch = { options: [{ key: 'hulu', name: 'Hulu Live', owned: true, url: 'https://www.hulu.com/live' }] };
const arsenal = { id: 'soccer-401878753', sport: 'soccer', league: 'English Premier League', title: 'Manchester City at Arsenal',
  home: 'Arsenal', away: 'Manchester City', homeAbbr: 'ARS', awayAbbr: 'MNC', feed: 'soccer/eng.1', start: '2026-11-29T16:30:00.000Z',
  state: 'in', statusText: "67'", score: { home: '2', away: '1' }, tier: 1, team: 'Arsenal', hideScore: true, watch };
const scoreboard = (id, state, summary, home, away, name = 'STATUS_SECOND_HALF') => ({ events: [{ id, competitions: [{
  status: { summary, type: { state, name, shortDetail: summary } },
  competitors: [{ homeAway: 'home', score: home }, { homeAway: 'away', score: away }] }] }] });
const day = (data) => ({ generatedAt: '2026-11-29T17:00:00.000Z', problems: [], ...data });
const digits = (lines) => lines.filter((l) => /\d/.test(l) && !/\d{1,2}:\d{2}/.test(l));

test('an Arsenal game shows no score or clock in any size, even after ESPN reports a goal', async () => {
  for (const family of FAMILIES) {
    const lines = await W.draw(family, day({ events: [arsenal] }), now,
      { espn: { 'soccer/eng.1': scoreboard('401878753', 'in', "71'", '3', '1') } });
    const joined = lines.join(' | ');
    assert.doesNotMatch(joined, /\b[0-9]+\s*[–-]\s*[0-9]+\b|\b3\b|71'|67'/, `${family}: ${joined}`);
    assert.match(joined, /LIVE/, `${family} still says it is on`);
  }
});

test('a finished Arsenal game (any route in, e.g. a Champions League listing) reads "Final" with no result', async () => {
  const ucl = { ...arsenal, id: 'soccer-999001', league: 'UEFA Champions League', feed: 'soccer/uefa.champions', state: 'post',
    statusText: 'FT-Pens', score: { home: '1', away: '1' }, start: '2026-11-29T15:00:00.000Z' };
  for (const family of FAMILIES) {
    const joined = (await W.draw(family, day({ events: [ucl] }), now)).join(' | ');
    assert.doesNotMatch(joined, /1\s*[–-]\s*1|FT-Pens|Pens/, `${family}: ${joined}`);
  }
  assert.equal(W.stateLine(ucl, now), 'Final');
});

test('other games still show their score', async () => {
  const knicks = { id: 'basketball-1', sport: 'basketball', league: 'NBA', title: 'Atlanta Hawks at New York Knicks', home: 'New York Knicks',
    away: 'Atlanta Hawks', homeAbbr: 'NY', awayAbbr: 'ATL', feed: 'basketball/nba', start: '2026-11-29T17:00:00.000Z', state: 'in',
    statusText: 'Q2 5:32', score: { home: '44', away: '40' }, tier: 1, watch };
  const lines = await W.draw('small', day({ events: [knicks] }), now);
  assert.ok(lines.includes('44') && lines.includes('40'), lines.join(' | '));
});

test('the stale marker names the day when the cached data is from another day', () => {
  const info = { stale: true, generatedAt: '2026-11-25T22:00:00.000Z' };
  assert.match(W.staleText(info, now), /^⚠︎ Stale · Wed /);
  assert.match(W.staleText({ stale: true, generatedAt: '2026-11-29T15:00:00.000Z' }, now), /^⚠︎ Stale · \d{1,2}:\d{2}/);
  assert.match(W.staleText({ stale: true, generatedAt: '2026-11-10T15:00:00.000Z' }, now), /^⚠︎ Stale · Nov 10$/);
  assert.equal(W.staleText({ stale: true }, now), '⚠︎ Stale');
});

test('offline with a days-old cache: the widget says how old, with the day', async () => {
  const old = { generatedAt: '2026-11-26T22:00:00.000Z', problems: [], events: [{ ...arsenal, hideScore: false, state: 'pre', score: null,
    start: '2026-11-30T16:30:00.000Z' }] };
  await W.draw('small', old, new Date('2026-11-26T22:05:00Z')); // fills the cache
  const lines = await W.draw('small', null, now, { offline: true });
  assert.ok(lines.some((l) => /^⚠︎ Stale · Thu /.test(l)), lines.join(' | '));
});

test('an empty board says feeds failed when the build reported problems', async () => {
  const quiet = await W.draw('small', day({ events: [] }), now);
  assert.ok(quiet.includes('Nothing on the schedule right now.'), quiet.join(' | '));
  const broken = await W.draw('small', day({ events: [], problems: ['https://site.api.espn.com/... -> HTTP 500'] }), now);
  assert.ok(broken.some((l) => /feeds didn't load/.test(l)), broken.join(' | '));
});

test('a game a week out is not labelled with just today\'s weekday', () => {
  const sat = new Date('2026-11-28T20:00:00Z'); // Saturday afternoon in New York
  const nextSat = new Date('2026-12-05T17:30:00Z');
  assert.notEqual(W.dayText(nextSat, sat), sat.toLocaleDateString([], { weekday: 'short' }));
  assert.match(W.dayText(nextSat, sat), /Dec 5|5 Dec/);
  assert.equal(W.dayText(new Date('2026-11-29T17:30:00Z'), sat), 'Tomorrow');
  assert.equal(W.dayText(new Date('2026-12-02T17:30:00Z'), sat), new Date('2026-12-02T17:30:00Z').toLocaleDateString([], { weekday: 'short' }));
});

test('manual events (no milliseconds, no teams, no feed) are read and shown by title', async () => {
  const chess = { id: 'manual-chess-wcc-2026-g5', sport: 'chess', league: 'FIDE World Championship', title: 'Gukesh v Sindarov, Game 5',
    start: '2026-11-29T14:00:00Z', tier: 'wildcard', state: 'pre', statusText: '', score: null,
    watch: { options: [{ key: 'youtube', name: 'YouTube', owned: true, url: 'https://youtube.com' }] } };
  const lines = await W.draw('small', day({ events: [chess] }), new Date('2026-11-29T14:30:00Z'));
  assert.ok(lines.includes('Gukesh v Sindarov, Game 5') && lines.includes('LIVE'), lines.join(' | '));
});
