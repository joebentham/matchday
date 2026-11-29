// The morning brief's text and card: sport emoji matching, time lines, spoiler recaps. Offline.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sportOf, formatBrief } from '../send-brief.mjs';
import { splitTime, cardSvg } from '../brief-card.mjs';

const ev = (sport, home, away) => ({ sport, home, away });
// A day's events like today.json's: England in three sports, nicknames shared across sports.
const EVENTS = [
  ev('soccer', 'Sheffield Wednesday', 'Reading'),
  ev('soccer', 'England', 'Ukraine'),
  ev('cricket', 'Australia', 'England'),
  ev('hockey', 'New York Rangers', 'San Jose Sharks'),
  ev('basketball', 'Chicago Bulls', 'New York Knicks'),
  ev('rugby', 'England', 'New Zealand'),
];

test('both teams named in full pick that event, whatever else matches', () => {
  assert.equal(sportOf('11:40 AM: England v New Zealand, Nations Championship, RugbyPass TV', EVENTS), 'rugby');
  assert.equal(sportOf('3:15 AM: Australia v England, 4th T20I, Willow', EVENTS), 'cricket');
  assert.equal(sportOf('10:00 AM: Reading at Sheffield Wednesday, League One', EVENTS), 'soccer');
});

test('a sport named in the line beats a match on one shared name', () => {
  // "Sharks" is also a rugby team; "England" also plays football.
  assert.equal(sportOf('3:00 PM: Sale Sharks v Bath, Premiership Rugby, Peacock', EVENTS), 'rugby');
  assert.equal(sportOf('9:10 AM: England v Wales, Six Nations, Peacock', EVENTS.filter(e => e.sport !== 'rugby')), 'rugby');
  assert.equal(sportOf('England beat Australia by 97 runs in Hobart on Wednesday to win the ODI series 2-1.', EVENTS), 'cricket');
});

test('nicknames alone still work when nothing contradicts them', () => {
  assert.equal(sportOf('7:30 PM: Canadiens at Rangers, Hulu Live.', EVENTS), 'hockey');
  assert.equal(sportOf('8:00 PM: Knicks at Bulls, Peacock', EVENTS), 'basketball');
});

test('names match whole words only', () => {
  const evs = [ev('hockey', 'Vegas Golden Knights', 'Utah Mammoth'), ev('soccer', 'Le Mans', 'Paris FC')];
  assert.equal(sportOf('Knightsbridge 10K: road closures from 8 AM', evs), undefined);
  assert.equal(sportOf('Mansfield Town v Notts County', evs), undefined);
});

test('no event and no keyword means no emoji', () => {
  assert.equal(sportOf('A quiet day.', EVENTS), undefined);
  assert.equal(formatBrief({ today: ['A quiet day.'] }, EVENTS).message, 'Today\nA quiet day.');
});

test('time lines: clock, weekday, TBC and no-minute forms', () => {
  assert.deepEqual(splitTime('11:40 AM: England v New Zealand'), { time: '11:40 AM', day: '', clock: '11:40 AM', rest: 'England v New Zealand' });
  assert.deepEqual(splitTime('Tue 10:30 PM: Australia v England'), { time: 'Tue 10:30 PM', day: 'Tue', clock: '10:30 PM', rest: 'Australia v England' });
  assert.equal(splitTime('TBC: Grand Slam of Curling').time, 'TBC');
  assert.equal(splitTime('All day: UK Championship').time, 'All day');
  assert.equal(splitTime('11 AM: Arsenal v Chelsea').time, '11 AM');
  assert.deepEqual(splitTime('No Tier 1 events today; the next is at 3:00 PM: Arsenal'), { time: '', day: '', clock: '', rest: 'No Tier 1 events today; the next is at 3:00 PM: Arsenal' });
  const { message } = formatBrief({ today: ['Tue 10:30 PM: Australia v England, 3rd ODI', 'TBC: Grand Slam of Curling, ESPN+'] }, EVENTS);
  assert.equal(message, 'Today\n🏏 Tue 10:30 PM · Australia v England, 3rd ODI\n🥌 TBC · Grand Slam of Curling, ESPN+');
});

const SPOILER = 'Arsenal drew 1-1 with Borussia Dortmund at the Emirates';
const brief = { date: '2026-11-28', headline: 'Headline', today: ['Tue 10:30 PM: Australia v England, 3rd ODI'],
  recaps: [{ text: SPOILER, spoiler: true, label: 'Arsenal result' }, { text: 'Rangers beat the Canadiens 3-1.' }, { text: 'Hidden too', spoiler: true }] };

test('spoiler recaps go out as their label only, in the text and on the card', () => {
  const { message } = formatBrief(brief, EVENTS);
  assert.ok(!message.includes(SPOILER) && !message.includes('Hidden too') && !/1-1/.test(message), message);
  assert.match(message, /🙈 Arsenal result: hidden to avoid spoilers/);
  assert.match(message, /🙈 Result: hidden to avoid spoilers/);
  const svg = cardSvg(brief, (l) => sportOf(l, EVENTS));
  assert.ok(!svg.includes('Dortmund') && !svg.includes('Hidden too') && !/1-1/.test(svg));
  assert.match(svg, /Arsenal result: hidden to avoid spoilers/);
});

test('card: a weekday goes under the time, inside its panel', () => {
  const svg = cardSvg(brief, (l) => sportOf(l, EVENTS));
  assert.match(svg, />10:30 PM</);
  assert.match(svg, />TUE</);
  const panel = svg.match(/<rect x="64" y="([\d.]+)" width="952" height="([\d.]+)"/);
  const tue = svg.match(/<text x="92" y="([\d.]+)"[^>]*>TUE</);
  assert.ok(+tue[1] < +panel[1] + +panel[2] - 10, 'weekday sits inside the panel');
});
