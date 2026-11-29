// New York is the board's home time zone: the editor's day, the brief's date and calendar all-day dates use it.
const nyDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' });
export const nyDate = (d) => nyDay.format(d); // "2026-11-28"
