import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateEditorFiles, readsLikeResult } from '../lib/validate.mjs';
import { build, editorData, fixtureCfg, NOW } from './build-helpers.mjs';

const cfg = fixtureCfg();
const good = () => { const d = editorData(); return { picks: d.picks, manual: d.manual, brief: d.brief, stories: d.stories }; };
const check = (files, extra = {}) => validateEditorFiles({ cfg, files, now: NOW, ...extra });
const has = (list, re) => list.some(m => re.test(m));

test("the day's real editor files have no errors", async () => {
  const { today, candidates } = await build();
  const r = check(good(), { events: [...today.events, ...candidates] });
  assert.deepEqual(r.errors, []);
  // The 3rd T20I is before the window now, and Ukraine v England had no why yet.
  assert.deepEqual(r.warnings, ['picks.json: cricket-1528708: not on the board or in the candidates (an old pick?)']);
});

test('missing and unreadable files', () => {
  const r = validateEditorFiles({ cfg, files: {}, fileErrors: { picks: 'invalid JSON (Unexpected end of JSON input)' }, now: NOW });
  assert.deepEqual(r.errors, ['picks.json: invalid JSON (Unexpected end of JSON input)', 'brief.json: missing']);
  assert.deepEqual(r.warnings, ['manual.json: missing', 'stories.json: missing']);
});

test('manual.json: shape, ids, ISO starts, tiers, known watchKeys', () => {
  const m = good().manual;
  const files = { ...good(), manual: [
    m[1],
    { ...m[1] }, // duplicate id
    { ...m[1], id: 'chess-g4' },
    { ...m[1], id: 'manual-a', start: '2026-11-28 14:00' },
    { ...m[1], id: 'manual-b', start: '2026-11-28T09:00:00-05:00' },
    { ...m[1], id: 'manual-c', tier: 'candidate', watchKeys: ['youtube', 'dazn'], timeTbc: 'yes' },
    { ...m[1], id: 'manual-d', why: '', title: undefined },
    null,
  ] };
  const { errors, warnings } = check(files);
  assert.deepEqual(errors, [
    'manual.json: [1] manual-chess-wcc-2026-g4: duplicate id',
    'manual.json: [2] chess-g4: "id" must be a string starting "manual-"',
    'manual.json: [3] manual-a: "start" must be an ISO 8601 time with a time zone, like "2026-11-28T14:00:00Z"',
    'manual.json: [5] manual-c: "tier" must be 1, 2, "marquee" or "wildcard"',
    'manual.json: [5] manual-c: "timeTbc" must be true or false',
    `manual.json: [5] manual-c: watchKeys "dazn" is not a service in config.json (${Object.keys(cfg.services).join(', ')})`,
    'manual.json: [6] manual-d: "title" must be a non-empty string',
    'manual.json: [6] manual-d: "why" must be a non-empty string',
    'manual.json: [7]: must be an object',
  ]);
  assert.ok(warnings.includes('manual.json: [4] manual-b: "start" should be in UTC (ending "Z")'));
  assert.deepEqual(check({ ...good(), manual: { events: [] } }).errors, ['manual.json: must be a JSON array of events']);
});

test('manual.json: an event long past is flagged for removal', () => {
  const { warnings } = check({ ...good(), manual: [{ ...good().manual[1], start: '2026-11-20T14:00:00Z' }] });
  assert.ok(has(warnings, /started more than a day before the board's window/));
});

test('picks.json: shape, tiers and why', () => {
  const { errors, warnings } = check({ ...good(), picks: { 'soccer-1': { tier: 'Marquee', why: 'x' }, 'soccer-2': { why: '' }, 'Soccer 3': { why: 'y' }, 'soccer-4': 'why', 'soccer-5': { why: 'z', note: 1 } } });
  assert.deepEqual(errors, [
    'picks.json: soccer-1: "tier" must be "marquee" or "wildcard" (or left out)',
    'picks.json: soccer-2: "why" must be a non-empty sentence',
    'picks.json: "Soccer 3": not an event id (like "soccer-401878753" or "manual-…")',
    'picks.json: soccer-4: must be an object { "tier"?, "why" }',
  ]);
  assert.deepEqual(warnings, ['picks.json: soccer-5: unknown field "note"']);
  assert.deepEqual(check({ ...good(), picks: [] }).errors, ['picks.json: must be a JSON object keyed by event id']);
});

test('picks.json: at most 3 non-Tier-1 promotions a New York day, checked against the board', async () => {
  const { today, candidates } = await build();
  const events = [...today.events, ...candidates];
  // Candidates on Wednesday 2 December (New York: 05:00Z to 05:00Z) in the fixtures.
  const day = candidates.filter(e => e.start >= '2026-12-02T05:00' && e.start < '2026-12-03T05:00').map(e => e.id);
  assert.ok(day.length >= 4, `${day.length} candidates`);
  const picks = { ...good().picks };
  for (const id of day.slice(0, 4)) picks[id] = { tier: 'wildcard', why: 'Worth a look.' };
  const { errors } = check({ ...good(), picks }, { events });
  assert.deepEqual(errors, [`picks.json: 4 events promoted on 2026-12-02 (New York); pick at most 3 non-Tier-1 events a day: ${day.slice(0, 4).join(', ')}`]);
  delete picks[day[3]];
  assert.deepEqual(check({ ...good(), picks }, { events }).errors, []);
});

test('picks.json: a tier on a Tier 1 event, and Tier 1 events with no why, are warnings', async () => {
  const { today } = await build();
  const picks = { 'soccer-401878753': { tier: 'marquee', why: 'Arsenal host Manchester City.' } };
  const { warnings, errors } = check({ ...good(), picks }, { events: today.events });
  assert.deepEqual(errors, []);
  assert.ok(warnings.includes('picks.json: soccer-401878753: a Tier 1 event needs only a "why", not a "tier"'));
  assert.ok(warnings.includes('picks.json: cricket-1528709 (Australia v England, Tier 1) has no "why"; every Tier 1 event in the window gets one'));
  assert.ok(!has(warnings, /rugby-604014/), 'finished games need no why');
});

test('spoiler rule: a result for a hideScoresFor team is an error wherever it is not marked spoiler', async () => {
  const { today } = await build();
  const files = good();
  files.brief = { ...files.brief, headline: 'Arsenal beat Manchester City to go top.', today: ['11:30 AM: Arsenal 2-1 Manchester City, Peacock'],
    recaps: [{ text: 'Arsenal won 2-1.' }, { text: 'Arsenal won 2-1.', spoiler: true, label: 'Arsenal result' }, { text: 'Arsenal won.', spoiler: true }],
    lookAhead: 'Arsenal, unbeaten in five, visit Brentford.' };
  files.stories = [...files.stories, { text: 'Saka scored twice as Arsenal won at the Etihad.', sport: 'Soccer', url: 'https://bbc.test/x', source: 'BBC', kind: 'story', spoiler: false },
    { text: 'Arsenal won at the Etihad.', sport: 'Soccer', url: 'https://bbc.test/y', source: 'BBC', kind: 'story', spoiler: true }];
  files.picks = { ...files.picks, 'soccer-401878753': { why: 'A week after a 3-0 win over Spurs.' }, 'basketball-401910056': { why: 'The Knicks host Atlanta two days after Arsenal lost at home.' } };
  files.manual = [{ ...files.manual[1], why: 'Played after Arsenal drew with City.' }];
  const { errors, warnings } = check(files, { events: today.events });
  assert.deepEqual(errors, [
    'manual.json: [0] manual-chess-wcc-2026-g4: "why" mentions Arsenal and reads like a result (spoiler rule); rephrase it',
    'picks.json: soccer-401878753: "why" reads like a result for Arsenal (spoiler rule); rephrase it',
    'picks.json: basketball-401910056: "why" reads like a result for Arsenal (spoiler rule); rephrase it',
    'brief.json: recaps[0] mentions Arsenal and reads like a result; set "spoiler": true and a "label"',
    'brief.json: headline mentions Arsenal and reads like a result; a Arsenal result may only appear in a spoiler recap',
    'brief.json: lookAhead mentions Arsenal and reads like a result; a Arsenal result may only appear in a spoiler recap',
    'brief.json: today[0] mentions Arsenal and reads like a result; a Arsenal result may only appear in a spoiler recap',
    'stories.json: [7]: mentions Arsenal and reads like a result; set "spoiler": true',
  ]);
  assert.ok(warnings.includes('brief.json: recaps[2]: a spoiler recap needs a "label" (e.g. "Arsenal result")'));
  for (const e of errors) assert.ok(!/won|beat|drew|lost|2-1|3-0|unbeaten|scored/.test(e), `messages never repeat the spoiler: ${e}`);
});

test('spoiler rule: fixtures, kick-off times and dates are not results', () => {
  for (const s of ['Arsenal host Manchester City at 11:30 AM on Sunday 29 November.', 'Manchester City at Arsenal (11:30 AM)',
    'Arsenal visit Brentford in the 2026-27 Premier League.', 'Arsenal line up 4-3-3 against City.', 'Arsenal v City, 2026-11-29'])
    assert.equal(readsLikeResult(s), false, s);
  for (const s of ['Arsenal 2-1 City', 'Arsenal beat City', 'a 3 - 0 win', 'Arsenal lost', 'after the draws', 'Arsenal, unbeaten'])
    assert.equal(readsLikeResult(s), true, s);
});

test('brief.json: required fields and limits', () => {
  const b = good().brief;
  const { errors, warnings } = check({ ...good(), brief: { ...b, date: '28/11/2026', headline: '', today: [...b.today, 'one more line'], recaps: ['a string'], lookAhead: undefined } });
  assert.deepEqual(errors, [
    'brief.json: "date" must be a day like "2026-11-28"',
    'brief.json: "headline" must be one sentence',
    'brief.json: "today" has 6 lines; at most 5',
    'brief.json: recaps[0]: must be { "text": "..." }',
  ]);
  assert.ok(warnings.includes('brief.json: "lookAhead" is missing'));
  assert.deepEqual(check({ ...good(), brief: [] }).errors, ['brief.json: must be a JSON object']);
});

test('stories.json: urls, kinds, counts', () => {
  const s = good().stories;
  const { errors, warnings } = check({ ...good(), stories: [{ ...s[0], url: 'skysports.com/x' }, { ...s[1], kind: 'news' }, { ...s[2], spoiler: 'no' }, { ...s[3], url: s[4].url }, s[4], { text: '' }] });
  assert.deepEqual(errors, [
    'stories.json: [0]: "url" must be a full http(s) address of a page you opened',
    'stories.json: [1]: "kind" must be "story" or "event"',
    'stories.json: [2]: "spoiler" must be true or false',
    'stories.json: [5]: "text" must be one sentence',
    'stories.json: [5]: "url" must be a full http(s) address of a page you opened',
    'stories.json: [5]: "kind" must be "story" or "event"',
  ]);
  assert.ok(warnings.includes('stories.json: [4]: same url as an earlier story'));
  assert.ok(!has(warnings, /stories; EDITOR.md asks/), '6 stories is fine');
  assert.ok(has(check({ ...good(), stories: s.slice(0, 2) }).warnings, /2 stories; EDITOR.md asks for 5 to 8/));
  assert.deepEqual(check({ ...good(), stories: { stories: s } }).errors, ['stories.json: must be a JSON array of stories']);
});
