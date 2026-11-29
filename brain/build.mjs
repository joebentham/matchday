// Matchday: builds data/today.json, data/candidates.json (and its short form for the editor, candidates-digest.json)
// and data/matchday.ics from free feeds.
// Run: node brain/build.mjs
// The work happens in lib/pipeline.mjs; this file only reads inputs, writes outputs and prints a summary.
//
// Last-good data: the previous build's today.json and candidates.json are read first (the local files, or
// the published copies when there are none, as in GitHub Actions where data/ outputs are not committed),
// so a source whose feed fails keeps its events, marked stale. MATCHDAY_PREVIOUS overrides where they
// come from: "none", a directory, or a base URL ending in "/".
//
// Exit codes: 0 written (health problems are reported in today.json `health`, see brain/health.mjs);
// 2 not written, because most feeds failed and there was no previous build to fall back on.
import { readFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFetcher } from './lib/fetch.mjs';
import { runBuild } from './lib/pipeline.mjs';
import { writeFileAtomic, readJsonFile } from './lib/files.mjs';
import { PUBLISHED_DATA } from './lib/site.mjs';
import { digestText } from './lib/digest.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');
const cfg = JSON.parse(await readFile(join(ROOT, 'config.json'), 'utf8'));

// The editor's files. A missing file is the default; a broken one is reported and treated as missing.
const fileProblems = [];
async function editorFile(f, fallback) {
  const r = await readJsonFile(join(DATA, f));
  if (r.error) fileProblems.push(`data/${f}: ${r.error}; ignored`);
  return 'value' in r ? r.value : fallback;
}

async function loadPrevious() {
  const where = process.env.MATCHDAY_PREVIOUS || '';
  if (where === 'none') return null;
  const valid = (t) => t && typeof t === 'object' && Array.isArray(t.events);
  if (!/^https?:/.test(where)) {
    const dir = where || DATA;
    const today = await readJsonFile(join(dir, 'today.json'));
    if (valid(today.value)) {
      const cands = await readJsonFile(join(dir, 'candidates.json'));
      return { from: where ? dir : 'local', today: today.value, candidates: Array.isArray(cands.value) ? cands.value : [] };
    }
    if (where) { console.log(`previous: nothing usable in ${dir}`); return null; }
  }
  const base = /^https?:/.test(where) ? where : PUBLISHED_DATA;
  const { get } = createFetcher({ attempts: 2, timeoutMs: 10000, problems: [] });
  const [today, cands] = await Promise.all([get(base + 'today.json'), get(base + 'candidates.json')]);
  if (!valid(today)) { console.log(`previous: no usable today.json at ${base}`); return null; }
  return { from: 'published', today, candidates: Array.isArray(cands) ? cands : [] };
}

const now = new Date();
const fetcher = createFetcher({
  onRetry: ({ url, attempt, error, waitMs }) => console.log(`  retry: ${url} (${error}, attempt ${attempt}, waiting ${(waitMs / 1000).toFixed(1)}s)`),
});
const data = {
  picks: await editorFile('picks.json', {}),
  manual: await editorFile('manual.json', []),
  stories: await editorFile('stories.json', []),
  brief: await editorFile('brief.json', null),
  fileProblems,
};
const previous = await loadPrevious();
const { today, candidates, ics, publishable } = await runBuild({ cfg, now, get: fetcher.get, problems: fetcher.problems,
  failures: fetcher.failures, stats: fetcher.stats, data, previous });
const { health, problems } = today;

if (!publishable) {
  console.error(`NOT WRITTEN: ${health.summary}, and there is no previous build to fall back on. The last outputs are left as they were.`);
  for (const p of problems) console.error('  problem:', p);
  process.exit(2);
}

await mkdir(DATA, { recursive: true });
await writeFileAtomic(join(DATA, 'today.json'), JSON.stringify(today, null, 1));
await writeFileAtomic(join(DATA, 'candidates.json'), JSON.stringify(candidates, null, 1));
await writeFileAtomic(join(DATA, 'candidates-digest.json'), digestText(candidates));
await writeFileAtomic(join(DATA, 'matchday.ics'), ics.text);

const shown = today.events;
for (const n of today.nextByTeam) console.log(`  next: ${n.text}${n.start ? ' ' + n.start.slice(0, 16) : ''}${n.stale ? ' (stale)' : ''}`);
console.log(`${today.stories.length} stories, ${shown.length} shown, ${candidates.length} candidates, ${ics.count} in calendar, ${problems.length} fetch problems`);
console.log(`health: ${health.status} (${health.summary})${previous ? `; previous build ${previous.from} ${previous.today.generatedAt}` : '; no previous build'}`);
for (const p of problems) console.log('  problem:', p);
for (const e of shown) console.log(`  ${e.start.slice(0, 16)}  [${e.tier}${e.pick ? '+' + e.pick : ''}] ${e.title} (${e.league}) ${e.state} -> ${e.watch.options.map(o => o.name).join('/') || '?'}${e.stale ? ' (stale)' : ''}`);
