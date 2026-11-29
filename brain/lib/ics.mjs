// Calendar feed: Tier 1 plus the editor's picks. Tier 2 stays on the board only.
import { hoursFor } from './sports.mjs';

const icsEsc = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1');
const stamp = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const fold = (line) => line.match(/.{1,73}/gu).join('\r\n ');

export const inCalendar = (e) => (e.tier === 1 || e.pick || e.tier === 'marquee' || e.tier === 'wildcard') && e.state !== 'post';

export function buildIcs(shown, now) {
  const cal = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Matchday//EN', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Matchday', 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H'];
  let count = 0;
  for (const e of shown) {
    if (!inCalendar(e)) continue;
    const start = new Date(e.start), end = new Date(start.getTime() + hoursFor(e.sport, 2.5) * 36e5);
    const owned = e.watch.options.filter(o => o.owned !== false);
    const where = owned.length ? owned.map(o => o.name + (o.owned === null ? '?' : '')).join(' / ')
      : e.watch.options.length ? `Not on your services (${e.watch.options.map(o => o.name).join(', ')})` : 'Where to watch unknown';
    const desc = [e.why, `Watch: ${where}`, e.watch.note, owned[0]?.url].filter(Boolean).join('\n');
    cal.push('BEGIN:VEVENT', `UID:${e.id}@matchday`, `DTSTAMP:${stamp(now)}`);
    if (e.timeTbc) cal.push(`DTSTART;VALUE=DATE:${e.start.slice(0, 10).replace(/-/g, '')}`);
    else cal.push(`DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`);
    cal.push(fold(`SUMMARY:${icsEsc((e.tier === 1 ? '★ ' : '') + e.title + (e.detail ? ` (${e.detail})` : ''))}`),
      fold(`DESCRIPTION:${icsEsc(desc)}`), fold(`LOCATION:${icsEsc(where)}`));
    if (owned[0]?.url) cal.push(fold(`URL:${owned[0].url}`));
    if (!e.timeTbc) cal.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEsc(e.title)}`, 'TRIGGER:-PT10M', 'END:VALARM');
    cal.push('END:VEVENT');
    count++;
  }
  cal.push('END:VCALENDAR');
  return { text: cal.join('\r\n') + '\r\n', count };
}
