// The board's time window: from windowDaysBack before now to windowDaysAhead after.
export function makeWindow(now, cfg) {
  const from = new Date(now.getTime() - cfg.windowDaysBack * 864e5);
  const to = new Date(now.getTime() + cfg.windowDaysAhead * 864e5);
  const inWindow = (iso) => { const d = new Date(iso); return d >= from && d <= to; };
  // ESPN rejects date ranges; whole months work. Ask for every month the window touches (UTC), in order.
  const months = [];
  for (const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1)); d <= to; d.setUTCMonth(d.getUTCMonth() + 1))
    months.push(d.toISOString().slice(0, 7).replace('-', ''));
  // UTC, like the months, so the build asks for the same URLs whatever time zone it runs in.
  const years = [now.getUTCFullYear(), now.getUTCFullYear() + 1];
  return { from, to, inWindow, months, years };
}
