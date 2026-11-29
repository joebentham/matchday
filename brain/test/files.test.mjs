import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeFileAtomic, readJsonFile } from '../lib/files.mjs';

const scratch = () => mkdtemp(join(tmpdir(), 'matchday-test-'));

test('writeFileAtomic replaces the file and leaves no temporary file behind', async () => {
  const dir = await scratch();
  const f = join(dir, 'today.json');
  await writeFile(f, '{"old":true}');
  await writeFileAtomic(f, '{"new":true}');
  assert.equal(await readFile(f, 'utf8'), '{"new":true}');
  assert.deepEqual(await readdir(dir), ['today.json']);
});

test('writeFileAtomic: when the write fails the old file is untouched and the temporary file removed', async () => {
  const dir = await scratch();
  const f = join(dir, 'today.json');
  await writeFile(f, 'old');
  await mkdir(join(dir, 'blocker'));
  // Renaming a file over a directory fails, after the temporary file was written.
  await assert.rejects(writeFileAtomic(join(dir, 'blocker'), 'new'));
  assert.equal(await readFile(f, 'utf8'), 'old');
  assert.deepEqual((await readdir(dir)).sort(), ['blocker', 'today.json']);
});

test('readJsonFile tells missing, broken and good files apart', async () => {
  const dir = await scratch();
  assert.deepEqual(await readJsonFile(join(dir, 'nope.json')), { missing: true });
  await writeFile(join(dir, 'bad.json'), '{"a":');
  assert.match((await readJsonFile(join(dir, 'bad.json'))).error, /^invalid JSON/);
  await writeFile(join(dir, 'good.json'), '[1]');
  assert.deepEqual(await readJsonFile(join(dir, 'good.json')), { value: [1] });
});
