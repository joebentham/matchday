// Checks the editor's files (data/picks.json, manual.json, brief.json, stories.json) against brain/EDITOR.md.
// Errors break a rule the board or the brief depends on; warnings are worth a look. Used by
// brain/validate.mjs (command line, CI) and brain/health.mjs (alerts).
//
// Messages never quote the editor's text: a spoiler check that quoted the offending sentence would
// spread the spoiler into logs, alerts and today.json.
import { join } from 'node:path';
import { PICK_TIERS } from './editorial.mjs';
import { nyDate } from './pipeline.mjs';
import { readJsonFile } from './files.mjs';

const MANUAL_TIERS = [1, 2, 'marquee', 'wildcard'];
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

// Spoiler rule, mechanically: a result word or a scoreline near a team whose scores are hidden.
// Deliberately strict; rephrase ("Arsenal host City") rather than weaken it.
const RESULT_WORDS = /\b(beat|beats|beaten|beating|won|wins|winning|winner|lost|loses|losing|defeat|defeats|defeated|drew|drawn|draws|victory|victories|thrash(ed|ing)?|hammer(ed|ing)|unbeaten|winless|comeback|equalis(ed|er)|equaliz(ed|er)|scored|conceded|clean sheet|result)\b/i;
const SCORELINE = /(?<![\d:.\/-])\d{1,2}\s?[-–]\s?\d{1,2}(?![\d:.\/-])/;
export const readsLikeResult = (text) => RESULT_WORDS.test(text) || SCORELINE.test(text);
const mentions = (text, name) => new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text);

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const str = (v) => typeof v === 'string' && v.trim() !== '';
const words = (s) => s.trim().split(/\s+/).length;
function httpUrl(s) {
  if (typeof s !== 'string' || !/^https?:\/\//.test(s)) return false;
  try { return !!new URL(s).hostname.includes('.'); } catch { return false; }
}

// files: { picks, manual, brief, stories } as parsed (undefined = missing file);
// fileErrors: { picks: "invalid JSON (…)" } for files that could not be read;
// events: optional list of board events and candidates (data/today.json + candidates.json) for cross-checks.
export function validateEditorFiles({ cfg, files, fileErrors = {}, events = null, now = new Date() }) {
  const errors = [], warnings = [];
  const err = (file, msg) => errors.push(`${file}: ${msg}`);
  const warn = (file, msg) => warnings.push(`${file}: ${msg}`);
  const hidden = cfg.hideScoresFor || [];
  const spoilerTeam = (text) => typeof text === 'string' && readsLikeResult(text) ? hidden.find(n => mentions(text, n)) : null;
  const byId = new Map((events || []).map(e => [e.id, e]));

  const loaded = {};
  for (const f of ['picks', 'manual', 'brief', 'stories']) {
    if (fileErrors[f]) err(`${f}.json`, fileErrors[f]);
    else if (files[f] === undefined) (f === 'brief' ? err : warn)(`${f}.json`, 'missing');
    else loaded[f] = files[f];
  }

  // ---- manual.json
  const manualIds = new Set();
  if ('manual' in loaded) {
    const F = 'manual.json', m = loaded.manual;
    if (!Array.isArray(m)) err(F, 'must be a JSON array of events');
    else m.forEach((e, i) => {
      const at = `[${i}]${isObj(e) && str(e.id) ? ` ${e.id}` : ''}`;
      if (!isObj(e)) return err(F, `${at}: must be an object`);
      if (!str(e.id) || !e.id.startsWith('manual-')) err(F, `${at}: "id" must be a string starting "manual-"`);
      else if (manualIds.has(e.id)) err(F, `${at}: duplicate id`);
      else manualIds.add(e.id);
      for (const k of ['sport', 'league', 'title', 'why']) if (!str(e[k])) err(F, `${at}: "${k}" must be a non-empty string`);
      if (typeof e.start !== 'string' || !ISO_UTC.test(e.start) || Number.isNaN(Date.parse(e.start)))
        err(F, `${at}: "start" must be an ISO 8601 time with a time zone, like "2026-11-28T14:00:00Z"`);
      else {
        if (!e.start.endsWith('Z')) warn(F, `${at}: "start" should be in UTC (ending "Z")`);
        const end = Date.parse(e.start) + 864e5;
        if (end < now.getTime() - (cfg.windowDaysBack ?? 1) * 864e5) warn(F, `${at}: started more than a day before the board's window; remove it`);
      }
      if (!MANUAL_TIERS.includes(e.tier)) err(F, `${at}: "tier" must be 1, 2, "marquee" or "wildcard"`);
      if (e.timeTbc !== undefined && typeof e.timeTbc !== 'boolean') err(F, `${at}: "timeTbc" must be true or false`);
      if (e.watchKeys !== undefined) {
        if (!Array.isArray(e.watchKeys)) err(F, `${at}: "watchKeys" must be a list of service keys`);
        else for (const k of e.watchKeys) if (!cfg.services?.[k]) err(F, `${at}: watchKeys "${k}" is not a service in config.json (${Object.keys(cfg.services || {}).join(', ')})`);
      }
      for (const k of ['title', 'why']) { const t = spoilerTeam(e[k]); if (t) err(F, `${at}: "${k}" mentions ${t} and reads like a result (spoiler rule); rephrase it`); }
    });
  }

  // ---- picks.json
  if ('picks' in loaded) {
    const F = 'picks.json', p = loaded.picks;
    if (!isObj(p)) err(F, 'must be a JSON object keyed by event id');
    else {
      const promotedByDay = new Map();
      for (const [id, v] of Object.entries(p)) {
        if (!/^[a-z]+-[\w.-]+$/.test(id)) err(F, `"${id}": not an event id (like "soccer-401878753" or "manual-…")`);
        if (!isObj(v)) { err(F, `${id}: must be an object { "tier"?, "why" }`); continue; }
        if (!str(v.why)) err(F, `${id}: "why" must be a non-empty sentence`);
        else if (words(v.why) > 60) warn(F, `${id}: "why" is ${words(v.why)} words; it should be one sentence`);
        if (v.tier !== undefined && !PICK_TIERS.includes(v.tier)) err(F, `${id}: "tier" must be "marquee" or "wildcard" (or left out)`);
        for (const k of Object.keys(v)) if (!['tier', 'why'].includes(k)) warn(F, `${id}: unknown field "${k}"`);
        const e = byId.get(id);
        if (events && !e && !manualIds.has(id)) warn(F, `${id}: not on the board or in the candidates (an old pick?)`);
        if (e && v.tier && e.tier === 1) warn(F, `${id}: a Tier 1 event needs only a "why", not a "tier"`);
        // Spoiler rule: a why for a hidden team's game must not read like a result; nor may any why that names the team.
        const forHidden = e && (hidden.includes(e.team) || hidden.includes(e.home) || hidden.includes(e.away));
        if (str(v.why) && readsLikeResult(v.why) && (forHidden || spoilerTeam(v.why)))
          err(F, `${id}: "why" reads like a result for ${forHidden ? hidden.find(n => [e.team, e.home, e.away].includes(n)) : spoilerTeam(v.why)} (spoiler rule); rephrase it`);
        if (e && PICK_TIERS.includes(v.tier) && e.tier !== 1) {
          const day = nyDate(new Date(e.start));
          promotedByDay.set(day, [...(promotedByDay.get(day) || []), id]);
        }
      }
      for (const [day, ids] of promotedByDay)
        if (ids.length > 3) err(F, `${ids.length} events promoted on ${day} (New York); pick at most 3 non-Tier-1 events a day: ${ids.join(', ')}`);
      if (events) for (const e of events) {
        if (e.tier === 1 && e.state !== 'post' && !e.stale && !str(p[e.id]?.why))
          warn(F, `${e.id} (${e.title}, Tier 1) has no "why"; every Tier 1 event in the window gets one`);
      }
    }
  }

  // ---- brief.json
  if ('brief' in loaded) {
    const F = 'brief.json', b = loaded.brief;
    if (!isObj(b)) err(F, 'must be a JSON object');
    else {
      if (typeof b.date !== 'string' || !DAY.test(b.date) || Number.isNaN(Date.parse(b.date))) err(F, '"date" must be a day like "2026-11-28"');
      else if (b.date > nyDate(new Date(now.getTime() + 864e5))) warn(F, `"date" ${b.date} is in the future`);
      if (!str(b.headline)) err(F, '"headline" must be one sentence');
      if (b.today !== undefined) {
        if (!Array.isArray(b.today) || !b.today.every(str)) err(F, '"today" must be a list of "time: event, service" lines');
        else if (b.today.length > 5) err(F, `"today" has ${b.today.length} lines; at most 5`);
      }
      if (b.recaps !== undefined) {
        if (!Array.isArray(b.recaps)) err(F, '"recaps" must be a list of { "text", "spoiler"?, "label"? }');
        else b.recaps.forEach((r, i) => {
          if (!isObj(r) || !str(r.text)) return err(F, `recaps[${i}]: must be { "text": "..." }`);
          if (r.spoiler !== undefined && typeof r.spoiler !== 'boolean') err(F, `recaps[${i}]: "spoiler" must be true or false`);
          if (r.spoiler === true && !str(r.label)) warn(F, `recaps[${i}]: a spoiler recap needs a "label" (e.g. "Arsenal result")`);
          const t = r.spoiler !== true && spoilerTeam(r.text);
          if (t) err(F, `recaps[${i}] mentions ${t} and reads like a result; set "spoiler": true and a "label"`);
        });
      }
      if (b.lookAhead !== undefined && typeof b.lookAhead !== 'string') err(F, '"lookAhead" must be one sentence');
      if (b.lookAhead === undefined) warn(F, '"lookAhead" is missing');
      const spots = [['headline', b.headline], ['lookAhead', b.lookAhead], ...(Array.isArray(b.today) ? b.today.map((t, i) => [`today[${i}]`, t]) : [])];
      for (const [where, text] of spots) {
        const t = spoilerTeam(text);
        if (t) err(F, `${where} mentions ${t} and reads like a result; a ${t} result may only appear in a spoiler recap`);
      }
    }
  }

  // ---- stories.json
  if ('stories' in loaded) {
    const F = 'stories.json', s = loaded.stories;
    if (!Array.isArray(s)) err(F, 'must be a JSON array of stories');
    else {
      if (s.length < 5 || s.length > 8) warn(F, `${s.length} stories; EDITOR.md asks for 5 to 8`);
      const urls = new Set();
      s.forEach((x, i) => {
        const at = `[${i}]`;
        if (!isObj(x)) return err(F, `${at}: must be an object`);
        if (!str(x.text)) err(F, `${at}: "text" must be one sentence`);
        else if (words(x.text) > 35) warn(F, `${at}: "text" is ${words(x.text)} words; keep it to about 28`);
        if (!httpUrl(x.url)) err(F, `${at}: "url" must be a full http(s) address of a page you opened`);
        else if (urls.has(x.url)) warn(F, `${at}: same url as an earlier story`);
        else urls.add(x.url);
        if (!['story', 'event'].includes(x.kind)) err(F, `${at}: "kind" must be "story" or "event"`);
        if (x.spoiler !== undefined && typeof x.spoiler !== 'boolean') err(F, `${at}: "spoiler" must be true or false`);
        if (!str(x.sport)) warn(F, `${at}: "sport" is missing`);
        if (!str(x.source)) warn(F, `${at}: "source" is missing`);
        const t = x.spoiler !== true && spoilerTeam(x.text);
        if (t) err(F, `${at}: mentions ${t} and reads like a result; set "spoiler": true`);
      });
    }
  }

  return { errors, warnings };
}

// Reads the editor's files (and today.json / candidates.json, when present) from a data directory and checks them.
export async function validateDataDir(dir, cfg, now = new Date()) {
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
