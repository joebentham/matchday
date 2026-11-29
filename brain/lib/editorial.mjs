// Editorial layer: manual.json adds events with no feed; picks.json promotes candidates and adds a "why" line to anything.
// The editor's files are written by hand (or by the daily editor session), so anything malformed is skipped
// with a note in `problems` instead of stopping the build. brain/validate.mjs reports the same mistakes in full.
import { watchFor } from './watch.mjs';

export const PICK_TIERS = ['marquee', 'wildcard'];

// manual.json -> the events worth adding. Must be an array of objects with an id, a title and a start time;
// `start` is normalised to ISO 8601 UTC so the board's string sort stays chronological.
export function cleanManual(raw, problems = []) {
  if (raw == null) return [];
  if (!Array.isArray(raw)) { problems.push('data/manual.json: not a JSON array; ignored'); return []; }
  const out = [];
  raw.forEach((m, i) => {
    const at = `data/manual.json[${i}]`;
    if (!m || typeof m !== 'object' || Array.isArray(m)) return problems.push(`${at}: not an object; skipped`);
    if (typeof m.id !== 'string' || !m.id) return problems.push(`${at}: no id; skipped`);
    if (typeof m.title !== 'string' || !m.title) return problems.push(`${at} (${m.id}): no title; skipped`);
    const t = typeof m.start === 'string' || typeof m.start === 'number' ? new Date(m.start) : null;
    if (!t || Number.isNaN(t.getTime())) return problems.push(`${at} (${m.id}): start ${JSON.stringify(m.start ?? null)} is not a date; skipped`);
    out.push({ ...m, start: t.toISOString() });
  });
  return out;
}

export function addManual(cfg, board, manual) {
  for (const m of manual)
    board.add({ state: 'pre', statusText: '', score: null, venue: null, team: null, hideScore: false, detail: null, ...m,
      watch: watchFor(cfg, [], m.league, m.sport, m.watchKeys) });
}

// picks.json -> { id: { tier?, why? } } with only usable values.
export function cleanPicks(raw, problems = []) {
  if (raw == null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) { problems.push('data/picks.json: not a JSON object; ignored'); return {}; }
  const out = {};
  for (const [id, p] of Object.entries(raw)) {
    if (!p || typeof p !== 'object' || Array.isArray(p)) { problems.push(`data/picks.json ${id}: not an object; skipped`); continue; }
    const pick = {};
    if (typeof p.why === 'string' && p.why.trim()) pick.why = p.why;
    if (p.tier != null) {
      if (PICK_TIERS.includes(p.tier)) pick.tier = p.tier;
      else problems.push(`data/picks.json ${id}: tier ${JSON.stringify(p.tier)} is not "marquee" or "wildcard"; tier ignored`);
    }
    out[id] = pick;
  }
  return out;
}

export function applyPicks(all, picks) {
  for (const e of all) {
    const p = picks[e.id];
    if (!p) continue;
    e.why = p.why || null;
    if (p.tier) { e.pick = p.tier; if (e.tier === 'candidate') e.tier = p.tier; }
  }
}
