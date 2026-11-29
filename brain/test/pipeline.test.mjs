import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { build, asPrevious, down, editorData, readFixture, FIX } from './build-helpers.mjs';

// Golden test: the whole build from fixtures with a frozen clock. When a change to the output is intended,
// regenerate with `UPDATE_GOLDEN=1 npm test` and review the diff of brain/test/fixtures/golden/.
test('golden: a healthy build matches the recorded output exactly', async () => {
  const { today, candidates, ics } = await build();
  const files = { 'today.json': JSON.stringify(today, null, 1), 'candidates.json': JSON.stringify(candidates, null, 1), 'matchday.ics': ics.text };
  for (const [name, text] of Object.entries(files)) {
    if (process.env.UPDATE_GOLDEN) writeFileSync(new URL(`golden/${name}`, FIX), text);
    assert.equal(text, readFixture(`golden/${name}`), `golden/${name} differs; if intended, run UPDATE_GOLDEN=1 npm test`);
  }
});

test('a healthy build: no problems, health ok, every event tagged with its source', async () => {
  const { today, candidates, publishable } = await build();
  assert.deepEqual(today.problems, []);
  assert.equal(publishable, true);
  assert.equal(today.health.status, 'ok');
  assert.equal(today.health.sources, 9, 'Stephen Bunting (kind manual) fetches nothing and is not counted');
  assert.equal(today.health.carried, 0);
  for (const e of [...today.events, ...candidates]) {
    if (e.id.startsWith('manual-')) assert.equal(e.origin, undefined);
    else assert.match(e.origin, /^(team|league)\//, e.id);
    assert.equal(e.stale, undefined);
  }
  const sorted = [...today.events].sort((a, b) => a.start.localeCompare(b.start));
  assert.deepEqual(today.events.map(e => e.id), sorted.map(e => e.id), 'chronological');
});

test('one feed fails: its events come back from the previous build, marked stale', async () => {
  const good = await build();
  const prev = asPrevious(good);
  const { today, candidates } = await build({ previous: prev, answer: (u) => u.includes('/teams/301/') ? down() : null });

  // Same board as before, Luton's games stale, nothing else.
  assert.deepEqual(today.events.map(e => e.id), good.today.events.map(e => e.id));
  assert.deepEqual(candidates.map(e => e.id), good.candidates.map(e => e.id));
  const stale = today.events.filter(e => e.stale);
  assert.deepEqual(stale.map(e => e.id), ['soccer-401880726', 'soccer-401880717']);
  for (const e of stale) {
    assert.equal(e.staleSince, good.today.generatedAt);
    assert.equal(e.origin, 'team/Luton Town');
    const { stale: _s, staleSince: _t, ...rest } = e;
    assert.deepEqual(rest, good.today.events.find(g => g.id === e.id), 'otherwise exactly last build\'s copy');
  }

  assert.equal(today.health.status, 'degraded');
  assert.equal(today.health.carried, 2);
  assert.deepEqual(today.health.previous, { from: 'local', generatedAt: good.today.generatedAt });
  const url = 'https://site.api.espn.com/apis/site/v2/sports/soccer/all/teams/301/schedule';
  assert.deepEqual(today.health.failed, [{ source: 'team/Luton Town', since: today.generatedAt, requests: 2,
    errors: [`${url} -> HTTP 503 (3 attempts)`, `${url}?fixture=true -> HTTP 503 (3 attempts)`] }]);
  assert.match(today.health.summary, /^1 of 9 sources failed; 2 events carried over from /);
  assert.deepEqual(today.problems, [`${url} -> HTTP 503 (3 attempts)`, `${url}?fixture=true -> HTTP 503 (3 attempts)`]);
});

test('a team feed fails but its games are on a league scoreboard: fresh copies keep the team\'s tier', async () => {
  // The NBA scoreboard has the Knicks games, but as candidates: only football teams are matched there.
  const good = await build();
  const { today, candidates } = await build({ previous: asPrevious(good), answer: (u) => u.includes('/teams/18/') ? down() : null });
  assert.deepEqual(today.events.map(e => e.id), good.today.events.map(e => e.id));
  assert.deepEqual(candidates.map(e => e.id), good.candidates.map(e => e.id));
  const knicks = today.events.filter(e => e.team === 'New York Knicks');
  assert.equal(knicks.length, 3);
  for (const e of knicks) {
    assert.equal(e.tier, 2);
    assert.equal(e.stale, undefined, 'fresh from the scoreboard');
    assert.equal(e.origin, 'team/New York Knicks', 'so the next build can carry it again');
  }
  assert.equal(today.health.carried, 0);
  assert.equal(today.health.status, 'degraded');
});

test('a fresh copy from another feed beats the stale one', async () => {
  // Arsenal v Manchester City is on Arsenal's schedule and the Premier League scoreboard.
  const prev = asPrevious(await build());
  const { today } = await build({ previous: prev, answer: (u) => u.includes('/teams/359/') ? down() : null });
  const game = today.events.find(e => e.id === 'soccer-401878753');
  assert.equal(game.stale, undefined, 'fresh from the scoreboard');
  assert.equal(game.origin, 'league/Premier League');
  assert.equal(game.tier, 1);
  assert.equal(game.why, editorData().picks['soccer-401878753'].why);
  const brentford = today.events.find(e => e.id === 'soccer-401878750');
  assert.equal(brentford.origin, 'league/Premier League', 'also on the scoreboard');
  // Next game still known (from the board's fresh copy), but flagged: Arsenal's own feed failed.
  const next = today.nextByTeam.find(n => n.team === 'Arsenal');
  assert.equal(next.id, 'soccer-401878753');
  assert.equal(next.stale, true);
});

test('every feed fails: the last good board is kept, stale, and still publishable', async () => {
  const good = await build();
  const { today, candidates, ics, publishable } = await build({ previous: asPrevious(good, 'published'), answer: () => down() });
  assert.equal(publishable, true);
  assert.equal(today.health.status, 'broken');
  assert.deepEqual(today.events.map(e => e.id), good.today.events.map(e => e.id));
  assert.deepEqual(candidates.map(e => e.id), good.candidates.map(e => e.id));
  assert.ok(today.events.every(e => e.id.startsWith('manual-') ? !e.stale : e.stale));
  assert.equal(ics.count, good.ics.count);
  // Picks are applied again from today's picks.json.
  assert.equal(today.events.find(e => e.id === 'cricket-1528709').why, editorData().picks['cricket-1528709'].why);
  // Every Tier 1 team keeps its next game, stale.
  assert.deepEqual(today.nextByTeam.map(n => n.text), good.today.nextByTeam.map(n => n.text));
  assert.ok(today.nextByTeam.every(n => n.stale && n.staleSince === good.today.generatedAt));
  // The breaker stops asking after four hosts' worth of failures, instead of 28 URLs x 3 attempts.
  assert.ok(today.health.fetch.skipped > 0);
});

test('every feed fails and there is no previous build: not publishable', async () => {
  const { today, publishable } = await build({ answer: () => down() });
  assert.equal(publishable, false);
  assert.equal(today.health.status, 'broken');
});

test('stale data does not outlive the window, and keeps its original staleSince', async () => {
  const good = await build();
  const allDown = { answer: () => down() };
  const first = await build({ ...allDown, previous: asPrevious(good) });
  const later = new Date(good.today.generatedAt);
  later.setUTCDate(later.getUTCDate() + 3);
  const second = await build({ ...allDown, previous: asPrevious(first), now: later });
  assert.ok(second.today.events.filter(e => e.stale).every(e => e.staleSince === good.today.generatedAt));
  assert.ok(second.today.events.every(e => new Date(e.start) >= new Date(later - 864e5)), 'nothing older than windowDaysBack');
  assert.ok(second.today.events.length < first.today.events.length);
  // A failing source's "since" carries forward too.
  assert.ok(second.today.health.failed.every(f => f.since === first.today.generatedAt));
});

test('a carried-over candidate the editor promoted goes back to being a candidate when no longer picked', async () => {
  const data = editorData();
  data.picks['basketball-401910068'] = { tier: 'wildcard', why: 'Picked yesterday.' };
  const good = await build({ data });
  assert.equal(good.today.events.find(e => e.id === 'basketball-401910068').tier, 'wildcard');
  const { today, candidates } = await build({ previous: asPrevious(good), answer: (u) => u.includes('nba/scoreboard') ? down() : null });
  assert.equal(today.events.find(e => e.id === 'basketball-401910068'), undefined);
  const c = candidates.find(e => e.id === 'basketball-401910068');
  assert.equal(c.tier, 'candidate');
  assert.equal(c.pick, undefined);
  assert.equal(c.why, undefined);
  assert.equal(c.stale, true);
});

test('a source that throws is reported and treated as failed; the others still run', async () => {
  const prev = asPrevious(await build());
  const { today } = await build({ previous: prev,
    answer: (u) => u.endsWith('/football/nfl/teams/20/schedule') ? new Response('{"events":{"not":"a list"}}') : null });
  assert.ok(today.problems.some(p => /^team\/New York Jets: source failed: /.test(p)), today.problems.join('\n'));
  const jets = today.events.find(e => e.id === 'football-401873089');
  assert.equal(jets.stale, true);
  assert.equal(today.health.failed[0].source, 'team/New York Jets');
  assert.ok(today.events.some(e => e.origin === 'team/Arsenal' && !e.stale));
});

test('broken editor files never stop the build', async () => {
  for (const data of [
    { picks: [], manual: { oops: true }, stories: 'x', brief: ['not', 'an', 'object'] },
    { picks: null, manual: [null, 7, { id: 'manual-x' }], stories: null, brief: 'text' },
    { picks: { 'soccer-401878753': null }, manual: [{ id: 'manual-y', title: 'Y', start: 'soon' }], stories: [null], brief: null },
  ]) {
    const { today, publishable } = await build({ data: { ...data, fileProblems: ['data/stories.json: invalid JSON (Unexpected end); ignored'] } });
    assert.equal(publishable, true);
    assert.ok(today.events.length > 5);
    assert.ok(today.events.every(e => !e.id.startsWith('manual-')));
    assert.ok(today.health.editor.length >= 1);
    assert.ok(today.health.editor.every(p => p.startsWith('data/')));
    assert.ok(today.health.editor.every(p => today.problems.includes(p)));
    assert.equal(today.health.status, 'ok', 'feeds are fine');
  }
});

test('manual events with offsets sort correctly among feed events', async () => {
  const data = editorData();
  data.manual = [{ id: 'manual-tz', sport: 'darts', league: 'Darts', title: 'Darts at 10:00 New York', start: '2026-11-29T10:00:00-05:00', tier: 'wildcard', why: 'x' }];
  const { today } = await build({ data });
  const i = today.events.findIndex(e => e.id === 'manual-tz');
  assert.equal(today.events[i].start, '2026-11-29T15:00:00.000Z');
  assert.equal(today.events[i - 1].id, 'cricket-1528709'); // 08:15Z
  assert.equal(today.events[i + 1].id, 'soccer-401878753'); // 16:30Z
});

test('brief age is counted in New York days', async () => {
  const { today } = await build(); // 2026-11-29T03:00Z is still the 28th in New York
  assert.deepEqual(today.health.brief, { date: '2026-11-28', ageDays: 0 });
  const data = { ...editorData(), brief: { ...editorData().brief, date: '2026-11-25' } };
  assert.equal((await build({ data })).today.health.brief.ageDays, 3);
  assert.deepEqual((await build({ data: { ...editorData(), brief: null } })).today.health.brief, { date: null, ageDays: null });
});
