// Checks the editor's files against brain/EDITOR.md. Prints every problem; exits 1 if there are errors.
// Run: node brain/validate.mjs [--json]
// Uses data/today.json and data/candidates.json, when present, to check picks against the board
// (unknown ids, at most 3 promotions a day, Tier 1 events without a "why"); run the build first for those.
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateDataDir } from './lib/validate.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const cfg = JSON.parse(await readFile(join(ROOT, 'config.json'), 'utf8'));
const r = await validateDataDir(process.env.MATCHDAY_DATA || join(ROOT, 'data'), cfg);
if (process.argv.includes('--json')) console.log(JSON.stringify(r, null, 1));
else {
  for (const e of r.errors) console.log(`✗ ${e}`);
  for (const w of r.warnings) console.log(`! ${w}`);
  const n = (k, w) => `${k} ${w}${k === 1 ? '' : 's'}`;
  console.log(`Editor files: ${n(r.errors.length, 'error')}, ${n(r.warnings.length, 'warning')}`
    + (r.checkedAgainstBoard ? '' : ' (no data/today.json, so picks were not checked against the board; run node brain/build.mjs first)'));
}
process.exit(r.errors.length ? 1 : 0);
