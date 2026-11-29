// The board's time window: from windowDaysBack before now to windowDaysAhead after.
export function makeWindow(now, cfg) {
  const from = new Date(now.getTime() - cfg.windowDaysBack * 864e5);
  const to = new Date(now.getTime() + cfg.windowDaysAhead * 864e5);
  const inWindow = (iso) => { const d = new Date(iso); return d >= from && d <= to; };
  // ESPN rejects date ranges; whole months work. Cover every month the window touches.
  const months = [...new Set([from, now, to].map(d => d.toISOString().slice(0, 7).replace('-', '')))];
  const years = [now.getFullYear(), now.getFullYear() + 1];
  return { from, to, inWindow, months, years };
}
