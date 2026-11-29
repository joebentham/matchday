// The health check behind brain/health.mjs: is anything seriously wrong with the board, and who needs telling?
//
// Issues (each has a stable id, so it is alerted at most once a New York day):
//   build          error    data/today.json missing or more than 2 hours old: the build failed or wrote nothing
//   feeds          error    most feed sources failed this build (today.json health.status "broken")
//   brief          error    after 09:30 New York the brief is not dated today: the 07:00 editor run did not finish
//   editor         error    the editor's files break EDITOR.md (brain/validate.mjs)
//   source:<name>  warning  one source has been failing for 6 hours or more
//
// Alerts go to ntfy (the topic that already gets the morning brief). GitHub Actions keeps no state between
// runs, so which issues were alerted today is kept in a small JSON file ({ "<issue id>": "YYYY-MM-DD" })
// that the workflow saves and restores with the Actions cache. Losing it costs at most a repeated alert.
import { readFile, mkdir, appendFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { readJsonFile, writeFileAtomic } from './files.mjs';
import { validateDataDir } from './validate.mjs';
import { nyDate } from './pipeline.mjs';
import { SITE_URL } from './site.mjs';

export const BRIEF_DUE = { hour: 9, minute: 30 }; // New York; the editor runs at 07:00
export const SOURCE_GRACE_HOURS = 6;
export const BUILD_MAX_AGE_HOURS = 2;

const nyClock = (d) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' })
    .formatToParts(d).map(x => [x.type, x.value]));
  return { hour: Number(p.hour), minute: Number(p.minute) };
};
const nyTime = (iso) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));

// today: parsed data/today.json (or null); validation: { errors, warnings } from validate.mjs.
export function assessHealth({ today, validation, now }) {
  const issues = [];
  const add = (id, level, title, detail) => issues.push({ id, level, title, detail });
  const h = today?.health;

  if (!today || !today.generatedAt) {
    add('build', 'error', 'The build did not finish', 'data/today.json was not written. The board keeps its last published data; see the workflow log.');
  } else if (now - new Date(today.generatedAt) > BUILD_MAX_AGE_HOURS * 36e5) {
    add('build', 'error', 'The build did not finish', `data/today.json is from ${nyTime(today.generatedAt)} New York time. The board keeps its last published data; see the workflow log.`);
  }

  if (h?.status === 'broken') {
    const names = h.failed.map(f => f.source.replace(/^(team|league)\//, '')).join(', ');
    add('feeds', 'error', 'Most feeds are failing', `${h.summary}. Failing: ${names}. ${h.failed[0]?.errors?.[0] || ''}`.trim());
  }
  if (h && h.status !== 'broken') for (const f of h.failed || []) {
    if (now - new Date(f.since) >= SOURCE_GRACE_HOURS * 36e5)
      add(`source:${f.source}`, 'warning', `${f.source.replace(/^(team|league)\//, '')} feed failing since ${nyTime(f.since)}`,
        `${f.errors?.[0] || 'no data'}. Its events are carried over from the last good build, marked stale.`);
  }

  const clock = nyClock(now);
  const due = clock.hour > BRIEF_DUE.hour || (clock.hour === BRIEF_DUE.hour && clock.minute >= BRIEF_DUE.minute);
  const briefDate = today ? (typeof today.brief?.date === 'string' ? today.brief.date : null) : undefined;
  if (due && briefDate !== undefined && briefDate !== nyDate(now)) {
    add('brief', 'error', 'No brief today', `brief.json is dated ${briefDate || '(no date)'}. The 07:00 editor run did not finish or did not push.`);
  }

  if (validation?.errors?.length) {
    const n = validation.errors.length;
    add('editor', 'error', `Editor files have ${n} error${n === 1 ? '' : 's'}`, validation.errors.slice(0, 5).join('\n') + (n > 5 ? `\n…and ${n - 5} more` : ''));
  }
  return issues;
}

// Which issues to alert now: those not yet alerted on this New York day. Returns the state to save if they are sent.
export function planAlerts(issues, state, now) {
  const day = nyDate(now);
  const kept = Object.fromEntries(Object.entries(state || {}).filter(([, d]) => d === day));
  const send = issues.filter(i => kept[i.id] !== day);
  const after = { ...kept, ...Object.fromEntries(send.map(i => [i.id, day])) };
  return { send, state: after };
}

export function alertMessage(issues, click) {
  const first = issues[0];
  return {
    title: `Matchday: ${first.title}${issues.length > 1 ? ` (+${issues.length - 1} more)` : ''}`,
    message: issues.map(i => `${i.level === 'error' ? '⚠️' : 'ℹ️'} ${i.title}\n${i.detail}`).join('\n\n'),
    priority: issues.some(i => i.level === 'error') ? 4 : 3,
    tags: ['warning'],
    click,
  };
}

// POST to ntfy's JSON API, retrying network errors and 5xx a couple of times.
export async function sendNtfy({ topic, server = 'https://ntfy.sh', payload, fetchImpl = globalThis.fetch, sleep = (ms) => new Promise(r => setTimeout(r, ms)) }) {
  let last = '';
  for (let n = 1; n <= 3; n++) {
    try {
      const r = await fetchImpl(server, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic, ...payload }), signal: AbortSignal.timeout(15000) });
      if (r.ok) return { ok: true };
      last = `ntfy returned ${r.status}`;
      if (r.status < 500 && r.status !== 429) break;
    } catch (e) { last = e.message; }
    if (n < 3) await sleep(2000 * n);
  }
  return { ok: false, error: last };
}

// The whole check, as brain/health.mjs runs it. Returns { issues, sent, exitCode } and logs as it goes.
//   exitCode 1: an error-level issue was alerted for the first time today, or an alert could not be sent.
//   So a scheduled run goes red (and GitHub emails) once per problem per day, alongside the push.
export async function runHealthCheck({ dataDir, cfg, now = new Date(), statePath = null, notify = false, env = process.env,
  fetchImpl = globalThis.fetch, sleep, log = console.log }) {
  const today = (await readJsonFile(join(dataDir, 'today.json'))).value ?? null;
  const validation = await validateDataDir(dataDir, cfg, now);
  const issues = assessHealth({ today, validation, now });

  const state = statePath ? ((await readJsonFile(statePath)).value || {}) : {};
  const { send, state: next } = planAlerts(issues, state, now);

  log(issues.length ? `Health: ${issues.length} issue${issues.length === 1 ? '' : 's'}` : `Health: ok${today?.health ? ` (${today.health.summary})` : ''}`);
  for (const i of issues) log(`  ${i.level}: ${i.title}${send.includes(i) ? '' : ' (already alerted today)'}\n    ${i.detail.replace(/\n/g, '\n    ')}`);

  let delivered = send.length === 0, sendError = null;
  if (send.length && notify) {
    const topic = env.NTFY_TOPIC;
    const click = env.GITHUB_RUN_ID ? `${env.GITHUB_SERVER_URL || 'https://github.com'}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}` : SITE_URL;
    if (!topic) sendError = 'NTFY_TOPIC is not set';
    else {
      const r = await sendNtfy({ topic, server: env.NTFY_SERVER || 'https://ntfy.sh', payload: alertMessage(send, click), fetchImpl, ...(sleep ? { sleep } : {}) });
      delivered = r.ok; sendError = r.error || null;
    }
    log(delivered ? `Alert sent: ${send.map(i => i.id).join(', ')}` : `Alert NOT sent (${sendError})`);
  } else if (send.length) {
    log(`Would alert: ${send.map(i => i.id).join(', ')} (run with --notify to send)`);
  }

  // Remember what was alerted only once it really went out, so a failed send is tried again next run.
  const remember = !!(statePath && notify && delivered && send.length);
  if (remember) {
    await mkdir(dirname(statePath), { recursive: true });
    await writeFileAtomic(statePath, JSON.stringify(next));
  }
  if (env.GITHUB_OUTPUT) await appendFile(env.GITHUB_OUTPUT, `state-changed=${remember}\nissues=${issues.map(i => i.id).join(' ')}\n`);

  if (env.GITHUB_STEP_SUMMARY) {
    const lines = ['## Matchday health', '', issues.length ? '' : `All good${today?.health ? `: ${today.health.summary}` : ''}.`,
      ...issues.map(i => `- **${i.level}: ${i.title}**${send.includes(i) ? '' : ' _(alerted earlier today)_'}<br>${i.detail.replace(/\n/g, '<br>')}`),
      ...(validation.warnings.length ? ['', '<details><summary>Editor file warnings</summary>', '', ...validation.warnings.map(w => `- ${w}`), '', '</details>'] : [])];
    await appendFile(env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
  }
  // Workflow-command annotations, escaped as GitHub requires.
  const esc = (v) => String(v).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  const escProp = (v) => esc(v).replace(/:/g, '%3A').replace(/,/g, '%2C');
  if (env.GITHUB_ACTIONS) for (const i of issues) log(`::${i.level === 'error' ? 'error' : 'warning'} title=${escProp(i.title)}::${esc(i.detail)}`);

  const newErrors = send.some(i => i.level === 'error');
  return { issues, sent: notify && delivered ? send : [], exitCode: newErrors || (send.length && notify && !delivered) ? 1 : 0 };
}

export const readConfig = async (root) => JSON.parse(await readFile(join(root, 'config.json'), 'utf8'));
