import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assessHealth, planAlerts, alertMessage, runHealthCheck, sendNtfy } from '../lib/health.mjs';
import { build, asPrevious, down, editorData, fixtureCfg } from './build-helpers.mjs';

const at = (iso) => new Date(iso);
// A healthy today.json built "now", with the brief dated that New York day.
async function todayAt(iso, { answer, previous, brief } = {}) {
  const data = editorData();
  data.brief = brief === undefined ? { ...data.brief, date: new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(at(iso)) } : brief;
  return (await build({ now: at(iso), answer, previous, data })).today;
}
const ids = (issues) => issues.map(i => i.id);

test('a healthy build in the morning: no issues', async () => {
  const now = '2026-11-29T15:00:00Z'; // 10:00 New York
  assert.deepEqual(assessHealth({ today: await todayAt(now), validation: { errors: [] }, now: at(now) }), []);
});

test('brief not dated today: an issue only from 09:30 New York', async () => {
  const today = await todayAt('2026-11-29T14:00:00Z', { brief: { ...editorData().brief, date: '2026-11-28' } });
  assert.deepEqual(ids(assessHealth({ today, validation: {}, now: at('2026-11-29T14:29:00Z') })), [], '09:29');
  const [issue] = assessHealth({ today, validation: {}, now: at('2026-11-29T14:30:00Z') });
  assert.equal(issue.id, 'brief');
  assert.equal(issue.level, 'error');
  assert.match(issue.detail, /dated 2026-11-28/);
  // Daylight saving: 09:30 in July is 13:30Z.
  const july = { generatedAt: '2027-07-01T12:00:00.000Z', brief: { date: '2027-06-30' }, health: { status: 'ok', failed: [] } };
  assert.deepEqual(ids(assessHealth({ today: july, validation: {}, now: at('2027-07-01T13:29:00Z') })), []);
  assert.deepEqual(ids(assessHealth({ today: july, validation: {}, now: at('2027-07-01T13:31:00Z') })), ['brief']);
});

test('no brief at all is caught too', async () => {
  const today = await todayAt('2026-11-29T15:00:00Z', { brief: null });
  assert.deepEqual(ids(assessHealth({ today, validation: {}, now: at('2026-11-29T15:00:00Z') })), ['brief']);
});

test('build missing or old', async () => {
  assert.deepEqual(ids(assessHealth({ today: null, validation: {}, now: at('2026-11-29T15:00:00Z') })), ['build']);
  const today = await todayAt('2026-11-29T12:00:00Z');
  assert.deepEqual(ids(assessHealth({ today, validation: {}, now: at('2026-11-29T13:59:00Z') })), []);
  assert.deepEqual(ids(assessHealth({ today, validation: {}, now: at('2026-11-29T14:01:00Z') })), ['build']);
});

test('most feeds failing is an error; one source failing is a warning after 6 hours', async () => {
  const t0 = '2026-11-29T12:00:00Z';
  const good = await build({ now: at(t0) });
  const broken = await todayAt('2026-11-29T13:00:00Z', { answer: () => down(), previous: asPrevious(good) });
  const [feeds] = assessHealth({ today: broken, validation: {}, now: at('2026-11-29T13:00:00Z') });
  assert.equal(feeds.id, 'feeds');
  assert.match(feeds.detail, /^9 of 9 sources failed; \d+ events carried over/);
  assert.match(feeds.detail, /Failing: Arsenal, New York Jets/);

  const lutonDown = { answer: (u) => u.includes('/teams/301/') ? down() : null };
  let prev = asPrevious(good), today;
  for (const h of [13, 16, 18]) { today = await todayAt(`2026-11-29T${h}:00:00Z`, { ...lutonDown, previous: prev }); prev = asPrevious({ today, candidates: [] }); }
  assert.equal(today.health.failed[0].since, '2026-11-29T13:00:00.000Z');
  const issues = assessHealth({ today, validation: {}, now: at('2026-11-29T18:00:00Z') });
  assert.deepEqual(ids(issues), [], '5 hours');
  const later = assessHealth({ today: { ...today, generatedAt: '2026-11-29T19:00:00.000Z' }, validation: {}, now: at('2026-11-29T19:00:00Z') });
  assert.deepEqual(ids(later), ['source:team/Luton Town']);
  assert.equal(later[0].level, 'warning');
  assert.match(later[0].title, /^Luton Town feed failing since Sun 8:00 AM$/);
});

test('editor errors are an issue, listing the first five', () => {
  const errors = Array.from({ length: 7 }, (_, i) => `picks.json: problem ${i}`);
  const today = { generatedAt: '2026-11-29T15:00:00.000Z', brief: { date: '2026-11-29' }, health: { status: 'ok', failed: [] } };
  const [issue] = assessHealth({ today, validation: { errors }, now: at('2026-11-29T15:00:00Z') });
  assert.equal(issue.id, 'editor');
  assert.equal(issue.title, 'Editor files have 7 errors');
  assert.equal(issue.detail.split('\n').length, 6);
  assert.match(issue.detail, /…and 2 more$/);
});

test('planAlerts: once per issue per New York day', () => {
  const issues = [{ id: 'brief' }, { id: 'feeds' }];
  const first = planAlerts(issues, {}, at('2026-11-29T15:00:00Z'));
  assert.deepEqual(ids(first.send), ['brief', 'feeds']);
  assert.deepEqual(first.state, { brief: '2026-11-29', feeds: '2026-11-29' });
  const again = planAlerts([...issues, { id: 'editor' }], first.state, at('2026-11-30T04:00:00Z')); // 23:00 New York, same day
  assert.deepEqual(ids(again.send), ['editor']);
  const tomorrow = planAlerts(issues, again.state, at('2026-11-30T15:00:00Z'));
  assert.deepEqual(ids(tomorrow.send), ['brief', 'feeds']);
  assert.deepEqual(tomorrow.state, { brief: '2026-11-30', feeds: '2026-11-30' }, 'old days dropped');
});

test('alertMessage: one push for all new issues, high priority when any is an error', () => {
  const m = alertMessage([{ id: 'brief', level: 'error', title: 'No brief today', detail: 'd1' }, { id: 's', level: 'warning', title: 'X feed failing', detail: 'd2' }], 'https://x.test/run');
  assert.equal(m.title, 'Matchday: No brief today (+1 more)');
  assert.equal(m.message, '⚠️ No brief today\nd1\n\nℹ️ X feed failing\nd2');
  assert.equal(m.priority, 4);
  assert.equal(alertMessage([{ level: 'warning', title: 't', detail: 'd' }]).priority, 3);
});

async function dataDir(today, files = editorData()) {
  const dir = await mkdtemp(join(tmpdir(), 'matchday-health-'));
  for (const [f, v] of Object.entries(files)) await writeFile(join(dir, `${f}.json`), JSON.stringify(v));
  if (today) await writeFile(join(dir, 'today.json'), JSON.stringify(today));
  return dir;
}
function fakeNtfy(status = 200) {
  const sent = [];
  return { sent, fetchImpl: async (url, opts) => { sent.push({ url, body: JSON.parse(opts.body) }); return new Response('', { status }); } };
}

test('runHealthCheck: alerts once, remembers it, and goes red only the first time', async () => {
  const now = at('2026-11-29T16:00:00Z');
  const dir = await dataDir(await todayAt('2026-11-29T15:30:00Z', { brief: { ...editorData().brief, date: '2026-11-28' } }));
  const statePath = join(dir, 'state', 'alerts.json');
  const ntfy = fakeNtfy();
  const env = { NTFY_TOPIC: 'topic-x', GITHUB_RUN_ID: '42', GITHUB_REPOSITORY: 'o/r', GITHUB_OUTPUT: join(dir, 'out1') };
  const opts = { dataDir: dir, cfg: fixtureCfg(), now, statePath, notify: true, env, fetchImpl: ntfy.fetchImpl, log: () => {} };

  const first = await runHealthCheck(opts);
  assert.equal(first.exitCode, 1);
  assert.deepEqual(ids(first.sent), ['brief']);
  assert.equal(ntfy.sent.length, 1);
  assert.equal(ntfy.sent[0].url, 'https://ntfy.sh');
  assert.equal(ntfy.sent[0].body.topic, 'topic-x');
  assert.equal(ntfy.sent[0].body.title, 'Matchday: No brief today');
  assert.equal(ntfy.sent[0].body.click, 'https://github.com/o/r/actions/runs/42');
  assert.deepEqual(JSON.parse(await readFile(statePath, 'utf8')), { brief: '2026-11-29' });
  assert.equal(await readFile(join(dir, 'out1'), 'utf8'), 'state-changed=true\nissues=brief\n');

  const second = await runHealthCheck({ ...opts, env: { ...env, GITHUB_OUTPUT: join(dir, 'out2') }, now: at('2026-11-29T17:00:00Z') });
  assert.equal(await readFile(join(dir, 'out2'), 'utf8'), 'state-changed=false\nissues=brief\n');
  assert.equal(second.exitCode, 0, 'already alerted today: green');
  assert.deepEqual(ids(second.issues), ['brief']);
  assert.equal(ntfy.sent.length, 1, 'no second push');
});

test('runHealthCheck: a failed push is not remembered, and the run goes red', async () => {
  const dir = await dataDir(null);
  const statePath = join(dir, 'alerts.json');
  const ntfy = fakeNtfy(503);
  const r = await runHealthCheck({ dataDir: dir, cfg: fixtureCfg(), now: at('2026-11-29T16:00:00Z'), statePath, notify: true,
    env: { NTFY_TOPIC: 't' }, fetchImpl: ntfy.fetchImpl, sleep: async () => {}, log: () => {} });
  assert.equal(r.exitCode, 1);
  assert.equal(ntfy.sent.length, 3, 'retried');
  await assert.rejects(readFile(statePath, 'utf8'), 'nothing remembered, so the next run tries again');
});

test('runHealthCheck: warnings are pushed once but do not turn the run red', async () => {
  const t0 = at('2026-11-29T05:00:00Z');
  const good = await build({ now: t0 });
  const today = await todayAt('2026-11-29T15:00:00Z', { answer: (u) => u.includes('/teams/301/') ? down() : null, previous: asPrevious(good) });
  today.health.failed[0].since = '2026-11-29T05:00:00.000Z';
  const dir = await dataDir(today);
  const ntfy = fakeNtfy();
  const r = await runHealthCheck({ dataDir: dir, cfg: fixtureCfg(), now: at('2026-11-29T15:10:00Z'), statePath: join(dir, 's.json'), notify: true,
    env: { NTFY_TOPIC: 't' }, fetchImpl: ntfy.fetchImpl, log: () => {} });
  assert.deepEqual(ids(r.issues), ['source:team/Luton Town']);
  assert.equal(r.exitCode, 0);
  assert.equal(ntfy.sent[0].body.priority, 3);
});

test('runHealthCheck without --notify only reports, and leaves the state alone', async () => {
  const dir = await dataDir(null);
  const lines = [];
  const r = await runHealthCheck({ dataDir: dir, cfg: fixtureCfg(), now: at('2026-11-29T16:00:00Z'), statePath: join(dir, 's.json'), env: {},
    fetchImpl: () => assert.fail('no network'), log: (l) => lines.push(l) });
  assert.equal(r.exitCode, 1);
  assert.ok(lines.some(l => l.startsWith('Would alert: build')));
  await assert.rejects(readFile(join(dir, 's.json'), 'utf8'));
});

test('runHealthCheck writes the step summary and escaped annotations in Actions', async () => {
  const dir = await dataDir(null);
  const summary = join(dir, 'summary.md');
  const lines = [];
  await runHealthCheck({ dataDir: dir, cfg: fixtureCfg(), now: at('2026-11-29T16:00:00Z'), env: { GITHUB_STEP_SUMMARY: summary, GITHUB_ACTIONS: 'true' }, log: (l) => lines.push(l) });
  assert.match(await readFile(summary, 'utf8'), /## Matchday health[\s\S]*\*\*error: The build did not finish\*\*/);
  assert.ok(lines.some(l => /^::error title=The build did not finish::data\/today\.json was not written/.test(l)));
});

test('sendNtfy does not retry a 4xx', async () => {
  const ntfy = fakeNtfy(400);
  const r = await sendNtfy({ topic: 't', payload: { title: 'x', message: 'y' }, fetchImpl: ntfy.fetchImpl, sleep: async () => {} });
  assert.deepEqual(r, { ok: false, error: 'ntfy returned 400' });
  assert.equal(ntfy.sent.length, 1);
});
