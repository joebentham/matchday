// Health check: exits 1 when something is seriously wrong that has not been alerted yet today, and with
// --notify sends one ntfy push (NTFY_TOPIC, the topic that gets the morning brief) listing the new problems.
// Run: node brain/health.mjs [--notify] [--state <file>]
//   --notify        send the alert (without it the check only prints what it would send)
//   --state <file>  which problems were already alerted today; read and updated, so each problem
//                   is pushed at most once per New York day (the publish workflow keeps it in the Actions cache)
// Run it after node brain/build.mjs. What it checks is described in brain/lib/health.mjs.
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runHealthCheck, readConfig } from './lib/health.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const stateAt = args.indexOf('--state');
const { exitCode } = await runHealthCheck({
  dataDir: process.env.MATCHDAY_DATA || join(ROOT, 'data'),
  cfg: await readConfig(ROOT),
  statePath: stateAt >= 0 && args[stateAt + 1] ? resolve(args[stateAt + 1]) : null,
  notify: args.includes('--notify'),
});
process.exit(exitCode);
