// config.json is consistent with the sources and the where-to-watch rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leagueSources, teamSources } from '../sources/index.mjs';
import { eventOf } from '../lib/normalize.mjs';
import { cfg } from './sources-ctx.mjs';

test('every config entry has a source for its kind', () => {
  for (const l of cfg.candidateLeagues) assert.ok(leagueSources[l.kind || 'scoreboard'], `${l.league}: ${l.kind}`);
  for (const t of [...cfg.tier1, ...cfg.tier2]) assert.ok(teamSources[t.kind], `${t.name}: ${t.kind}`);
});

test('every service a rule names exists in services', () => {
  const used = [...Object.values(cfg.channelToService).flat(), ...cfg.leagueFallback.flatMap(r => r.services)].filter(Boolean);
  for (const k of new Set(used)) assert.ok(cfg.services[k], k);
});

test('fallback rules reach the league they are meant for', () => {
  const ruleFor = (league, sport) => eventOf({ id: 'x', sport, league, title: 'x', start: '2026-12-01T00:00:00Z' }, cfg).watch;
  const cases = [
    ['Premiership Rugby', 'rugby', ['flo']], ['Champions Cup', 'rugby', ['flo']], ['United Rugby Championship', 'rugby', ['flo']],
    ['Top 14', 'rugby', ['flo']], ['Six Nations', 'rugby', ['peacock']], ['Conference League', 'soccer', ['paramount']],
    ['EFL Championship', 'soccer', ['paramount']], ['Formula 1', 'f1', ['appletv']], ['LPGA Tour', 'golf', ['hulu']],
    ['PGA Tour', 'golf', ['espn', 'hulu']], ['DP World Tour', 'golf', ['hulu']], ['Australian Open', 'tennis', ['espn', 'hulu']],
    ['Roland Garros', 'tennis', ['hulu']], ['Wimbledon', 'tennis', ['hulu']], ['US Open', 'tennis', ['hulu']],
    ['Rolex Paris Masters', 'tennis', ['tennischannel']], ['UFC', 'mma', ['paramount']],
    // Existing rules are untouched by the new ones.
    ['Premier League', 'soccer', ['peacock', 'hulu']], ['Champions League', 'soccer', ['paramount']],
  ];
  for (const [league, sport, want] of cases) assert.deepEqual(ruleFor(league, sport).options.map(o => o.key), want, league);
});
