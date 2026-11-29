// Sends data/brief.json as an ntfy push notification.
// Usage: NTFY_TOPIC=... node brain/send-brief.mjs [--dry-run] [--force]
// Without --force it only sends when the brief is dated today in New York.
// Spoiler recaps are never sent: only their label goes out.
import { readFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { splitTime } from './brief-card.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BOARD = 'https://joebentham.github.io/matchday/';
const args = new Set(process.argv.slice(2));
const dryRun = args.has('--dry-run');
const force = args.has('--force');


// Sport emoji for a brief line: match it to an event in today.json by team names,
// then fall back to keywords. No match means no emoji.
const EMOJI = { soccer: '⚽', football: '🏈', cricket: '🏏', rugby: '🏉', basketball: '🏀', hockey: '🏒', darts: '🎯',
  curling: '🥌', baseball: '⚾', tennis: '🎾', golf: '⛳', snooker: '🎱', cycling: '🚴', athletics: '🏃', running: '🏃',
  motorsport: '🏎️', f1: '🏎️', boxing: '🥊', mma: '🥊', swimming: '🏊', chess: '♟️', sumo: '🤼' };
const KEYWORDS = [[/\b(ODI|T20|Test match|Ashes|wicket)/i, 'cricket'], [/\bdarts|Bunting|Littler/i, 'darts'],
  [/\bNFL|Thursday Night Football|touchdown/i, 'football'], [/\brugby|Six Nations/i, 'rugby'], [/\bNBA\b/i, 'basketball'],
  [/\bNHL\b/i, 'hockey'], [/\bcurling/i, 'curling'], [/\b(Premier League|Champions League|Nations League|FA Cup)/i, 'soccer'],
  [/\b(Grand Prix|Formula 1|F1)\b/i, 'f1'], [/\b(golf|PGA|LPGA|DP World Tour)\b/i, 'golf'], [/\bUFC\b/, 'mma'],
  [/\b(tennis|ATP|WTA|Wimbledon|Roland Garros|Australian Open)\b/i, 'tennis'], [/\b(chess|Gukesh|Sindarov)\b/i, 'chess'],
  [/\bsnooker/i, 'snooker'], [/\b(college football|CFP)\b/i, 'football']];
let events = [];
try { events = JSON.parse(await readFile(join(ROOT, 'data', 'today.json'), 'utf8')).events || []; } catch {}
// A name as a whole word: "Town" isn't in "Townsend", nor "Mans" (Le Mans) in "Mansfield".
const named = (line, name) => new RegExp(`(^|[^\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, 'u').test(line);
export function sportOf(line, evs = events) {
  // Each event scores 2 per team named in full and 1 per team named only by its last word ("Rangers").
  let best = null, bestScore = 0;
  for (const e of evs) {
    let score = 0;
    for (const team of [e.home, e.away].filter(Boolean)) {
      const nick = team.split(' ').pop();
      score += named(line, team) ? 2 : nick !== team && nick.length > 2 && named(line, nick) ? 1 : 0;
    }
    if (score > bestScore) { best = e; bestScore = score; }
  }
  const keyword = KEYWORDS.find(([re]) => re.test(line))?.[1];
  // A sport the line names ("Premiership Rugby", "ODI") beats a match on one name shared across sports:
  // England play football, cricket and rugby; Sharks and Bulls are hockey or basketball and rugby teams.
  if (keyword && best && best.sport !== keyword && bestScore < 4) return keyword;
  return best ? best.sport : keyword;
}
const withEmoji = (line, evs) => { const e = EMOJI[sportOf(line, evs)]; return e ? `${e} ${line}` : line; };

// Plain text: the iPhone notification shows markdown as raw asterisks.
// The headline is the title; the phone already shows when it arrived.
export function formatBrief(b, evs = events) {
  const sections = [];
  // "11:40 AM: …", "Tue 10:30 PM: …", "TBC: …" all become "time · …".
  const line = t => { const { time, rest } = splitTime(t); return withEmoji(time ? `${time} · ${rest}` : t, evs); };
  if (b.today?.length) sections.push(['Today', ...b.today.map(line)]);
  if (b.recaps?.length) sections.push(['Yesterday', ...b.recaps.map(r => r.spoiler ? `🙈 ${r.label || 'Result'}: hidden to avoid spoilers` : withEmoji(r.text, evs))]);
  if (b.lookAhead) sections.push(['Coming up', `🔭 ${b.lookAhead}`]);
  return { title: b.headline || 'Today in sport', message: sections.map(s => s.join('\n')).join('\n\n') };
}

async function main() {
  const brief = JSON.parse(await readFile(process.env.BRIEF_FILE || join(ROOT, 'data', 'brief.json'), 'utf8'));
  const todayNY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());

  if (!force && brief.date !== todayNY) {
    console.log(`Brief is dated ${brief.date}, today in New York is ${todayNY}. Not sending.`);
    process.exit(0);
  }

  const { title, message } = formatBrief(brief);
  if (dryRun) {
    console.log(`${title}\n\n${message}`);
    process.exit(0);
  }

  const topic = process.env.NTFY_TOPIC;
  if (!topic) {
    console.error('NTFY_TOPIC is not set.');
    process.exit(1);
  }
  // Attach the image card when the renderer is installed (the workflow installs it); otherwise text only.
  let png = null;
  try { png = await (await import('./brief-card.mjs')).cardPng(brief, sportOf); } catch (e) { console.log(`No card image: ${e.message}`); }
  const server = process.env.NTFY_SERVER || 'https://ntfy.sh';
  const res = png
    ? await fetch(`${server}/${encodeURIComponent(topic)}?${new URLSearchParams({ title, message, click: BOARD })}`, {
        method: 'PUT', headers: { Filename: `brief-${brief.date}.png` }, body: png })
    : await fetch(server, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ topic, title, message, click: BOARD }) });
  if (!res.ok) {
    console.error(`ntfy returned ${res.status}: ${await res.text()}`);
    process.exit(1);
  }
  console.log(`Sent brief for ${brief.date}${png ? ' with card' : ''}.`);
}

// Run as a script; importing it (the tests) only loads the functions.
const isScript = (() => { try { return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url); } catch { return false; } })();
if (isScript) await main();
