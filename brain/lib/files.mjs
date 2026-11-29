// File helpers for the command-line scripts.
import { readFile, writeFile, rename, rm } from 'node:fs/promises';

// Write to a temporary file beside the target, then rename it over the target. A crash or a full disk
// part-way through leaves the old file in place instead of a half-written one that clients cannot parse.
let seq = 0;
export async function writeFileAtomic(path, data) {
  const tmp = `${path}.${process.pid}-${++seq}.tmp`;
  try {
    await writeFile(tmp, data);
    await rename(tmp, path);
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
}

// Parsed JSON file. Missing file -> { missing: true }; unreadable or invalid JSON -> { error }.
export async function readJsonFile(path) {
  let text;
  try { text = await readFile(path, 'utf8'); } catch (e) {
    return e.code === 'ENOENT' ? { missing: true } : { error: e.message };
  }
  try { return { value: JSON.parse(text) }; } catch (e) { return { error: `invalid JSON (${e.message})` }; }
}
