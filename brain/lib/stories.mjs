// Storylines: one-sentence items written by the editor session (data/stories.json). Missing file = none.
export function cleanStories(raw) {
  return (Array.isArray(raw) ? raw : raw?.stories || raw?.items || [])
    .filter(s => s && typeof s.text === 'string' && s.text.trim())
    .map(s => ({ text: s.text.trim(), sport: s.sport || null, url: /^https?:\/\//.test(s.url || '') ? s.url : null, source: s.source || null,
      kind: s.kind === 'event' ? 'event' : 'story', spoiler: !!s.spoiler }));
}
