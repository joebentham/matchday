// Checks the editor's files against brain/EDITOR.md. Prints every problem; exits 1 if there are errors.
// Run: node brain/validate.mjs [--json]
// Uses data/today.json and data/candidates.json, when present, to check picks against the board
// (unknown ids, at most 3 promotions a day, Tier 1 events without a "why"); run the build first for those.
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJsonFile } from './lib/files.mjs';
import { validateEditorFiles } from './lib/validate.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = process.env.MATCHDAY_DATA || join(ROOT, 'data');

export async function validateDataDir(dir = DATA, now = new Date()) {
  const cfg = JSON.parse(await readFile(join(ROOT, 'config.json'), 'utf8'));
  const files = {}, fileErrors = {};
  for (const f of ['picks', 'manual', 'brief', 'stories']) {
    const r = await readJsonFile(join(dir, `${f}.json`));
    if (r.error) fileErrors[f] = r.error; else if ('value' in r) files[f] = r.value;
  }
  const today = (await readJsonFile(join(dir, 'today.json'))).value;
  const candidates = (await readJsonFile(join(dir, 'candidates.json'))).value;
  const events = Array.isArray(today?.events) ? [...today.events, ...(Array.isArray(candidates) ? candidates : [])] : null;
  return { ...validateEditorFiles({ cfg, files, fileErrors, events, now }), checkedAgainstBoard: !!events };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const r = await validateDataDir();
  if (process.argv.includes('--json')) console.log(JSON.stringify(r, null, 1));
  else {
    for (const e of r.errors) console.log(`✗ ${e}`);
    for (const w of r.warnings) console.log(`! ${w}`);
    console.log(`Editor files: ${r.errors.length} error${r.errors.length === 1 ? '' : 's'}, ${r.warnings.length} warning${r.warnings.length === 1 ? '' : 's'}`
      + (r.checkedAgainstBoard ? '' : ' (no data/today.json, so picks were not checked against the board; run node brain/build.mjs first)'));
  }
  process.exit(r.errors.length ? 1 : 0);
}
