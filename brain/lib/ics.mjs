// Calendar feed: Tier 1 plus the editor's picks. Tier 2 stays on the board only.
import { hoursFor } from './sports.mjs';
import { nyDate } from './time.mjs';

export const icsEsc = (s) => String(s ?? '').replace(/\r\n?/g, '\n').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1');
const stamp = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

// RFC 5545 3.1: lines are at most 75 octets (UTF-8 bytes, not characters), continued on lines that start
// with a space. Chunks here are at most 73 octets, so a continuation line (space + chunk) stays under the
// limit, and a multi-byte character (★, emoji, accents) is never split.
const enc = new TextEncoder();
export function fold(line, max = 73) {
  const chunks = [];
  let cur = '', size = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (size + n > max && cur) { chunks.push(cur); cur = ''; size = 0; }
    cur += ch; size += n;
  }
  chunks.push(cur);
  return chunks.join('\r\n ');
}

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
    // All-day on the New York date, as the clients show it (the UTC date is a day late for evening events).
    if (e.timeTbc) cal.push(`DTSTART;VALUE=DATE:${nyDate(start).replace(/-/g, '')}`);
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
