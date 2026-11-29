// Cached JSON fetcher. A failed request is recorded in `problems` and resolves to null,
// so one broken feed never stops the build.
export function createFetcher({ fetchImpl = globalThis.fetch, problems = [] } = {}) {
  const cache = new Map();
  async function fetchJson(url) {
    try {
      const r = await fetchImpl(url);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) {
      problems.push(`${url} -> ${e.message}`);
      return null;
    }
  }
  const get = (url) => { if (!cache.has(url)) cache.set(url, fetchJson(url)); return cache.get(url); };
  return { get, problems };
}
