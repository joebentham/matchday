// College football candidates (sources/college-football.mjs): ranked teams, conference title games, the CFP.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collect, cfbWorthIt, cfbDetail } from '../sources/college-football.mjs';
import { cfg, fixture, makeCtx, keys } from './sources-ctx.mjs';

const find = (file, short) => fixture(file).events.find(e => e.shortName === short || e.competitions[0].notes?.[0]?.headline?.includes(short));
const entry = cfg.candidateLeagues.find(l => l.kind === 'collegeFootball');

test('keeps ranked teams, conference title games and the CFP; drops the rest', () => {
  assert.equal(cfbWorthIt(find('cfb-202611.json', 'AUB @ ALA')), true);            // #6 Alabama
  assert.equal(cfbWorthIt(find('cfb-202611.json', 'OU @ MIZ')), true);             // #17 v #23
  const unranked = fixture('cfb-202611.json').events[2];
  assert.equal(unranked.competitions[0].competitors.some(c => (c.curatedRank?.current ?? 99) <= 25), false);
  assert.equal(cfbWorthIt(unranked), false);
  assert.equal(cfbWorthIt(find('cfb-202612.json', 'SEC Championship')), true);
  assert.equal(cfbWorthIt(find('cfb-202612.json', 'MAC Championship')), true);    // unranked, but a title game
  assert.equal(cfbWorthIt(find('cfb-202612.json', 'Celebration Bowl')), false);   // a bowl with no ranked team
  assert.equal(cfbWorthIt(find('cfb-202701.json', 'Sugar Bowl')), true);          // CFP semifinal, teams TBD
  assert.equal(cfbWorthIt(find('cfb-202701.json', 'Citrus Bowl')), false);
});

test('detail is the billing, or the rankings', () => {
  assert.equal(cfbDetail(find('cfb-202611.json', 'AUB @ ALA')), 'AUB at #6 ALA');
  assert.equal(cfbDetail(find('cfb-202611.json', 'OU @ MIZ')), '#17 OU at #23 MIZ');
  assert.equal(cfbDetail(find('cfb-202612.json', 'SEC Championship')), 'SEC Championship');
});

test('collect asks for FBS games and maps the conference networks to Hulu Live', async () => {
  const { ctx, out, calls } = makeCtx({ now: new Date('2026-11-29T00:00:00Z'), routes: [
    ['college-football/scoreboard?dates=202611', 'cfb-202611.json'], ['college-football/scoreboard?dates=202612', 'cfb-202612.json']] });
  await collect(entry, ctx);
  assert.ok(calls.every(u => u.includes('groups=80')));
  assert.deepEqual(out.map(e => e.detail).sort(), ['#17 OU at #23 MIZ', 'AUB at #6 ALA', 'MAC Championship', 'SEC Championship']);
  for (const e of out) {
    assert.equal(e.sport, 'football');
    assert.equal(e.feed, 'football/college-football');
    assert.equal(e.tier, 'candidate');
  }
  const mizzou = out.find(e => e.detail === '#17 OU at #23 MIZ');
  assert.deepEqual(mizzou.watch.channels, ['SEC Network']);
  assert.deepEqual(keys(mizzou), ['hulu']);
});

test('a failed fetch adds nothing', async () => {
  const { ctx, out } = makeCtx({ now: new Date('2026-11-28T12:00:00Z') });
  await collect(entry, ctx);
  assert.equal(out.length, 0);
});
