// Matchday: builds data/today.json, data/candidates.json and data/matchday.ics from free ESPN endpoints.
// Run: node brain/build.mjs
// The work happens in lib/pipeline.mjs; this file only reads inputs, writes outputs and prints a summary.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFetcher } from './lib/fetch.mjs';
import { runBuild } from './lib/pipeline.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const cfg = JSON.parse(await readFile(join(ROOT, 'config.json'), 'utf8'));
const readJson = async (f, d) => { try { return JSON.parse(await readFile(join(ROOT, 'data', f), 'utf8')); } catch { return d; } };

const now = new Date();
const { get, problems } = createFetcher();
const data = {
  picks: await readJson('picks.json', {}),
  manual: await readJson('manual.json', []),
  stories: await readJson('stories.json', []),
  brief: await readJson('brief.json', null),
};
const { today, candidates, ics } = await runBuild({ cfg, now, get, problems, data });

await mkdir(join(ROOT, 'data'), { recursive: true });
await writeFile(join(ROOT, 'data', 'today.json'), JSON.stringify(today, null, 1));
await writeFile(join(ROOT, 'data', 'candidates.json'), JSON.stringify(candidates, null, 1));
await writeFile(join(ROOT, 'data', 'matchday.ics'), ics.text);

const shown = today.events;
for (const n of today.nextByTeam) console.log(`  next: ${n.text}${n.start ? ' ' + n.start.slice(0, 16) : ''}`);
console.log(`${today.stories.length} stories, ${shown.length} shown, ${candidates.length} candidates, ${ics.count} in calendar, ${problems.length} fetch problems`);
for (const p of problems) console.log('  problem:', p);
for (const e of shown) console.log(`  ${e.start.slice(0, 16)}  [${e.tier}${e.pick ? '+' + e.pick : ''}] ${e.title} (${e.league}) ${e.state} -> ${e.watch.options.map(o => o.name).join('/') || '?'}`);
