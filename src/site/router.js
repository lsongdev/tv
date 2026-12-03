import { normalizeWorkYear } from './client.js';

function pathTitle(value) {
  return String(value || '')
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim() || 'untitled';
}

export function workPath({ title, year }, episodeNumber = '') {
  const base = `#/s/${encodeURIComponent(normalizeWorkYear(year) || '0')}/${encodeURIComponent(pathTitle(title))}`;
  return episodeNumber ? `${base}/${encodeURIComponent(episodeNumber)}` : base;
}

export function currentRoute(hash = window.location.hash) {
  const segments = hash.replace(/^#/, '').split('/').filter(Boolean);
  if (segments[0] === 's' && (segments.length === 3 || segments.length === 4)) {
    try {
      return {
        name: 'detail',
        year: decodeURIComponent(segments[1]),
        title: decodeURIComponent(segments[2]),
        requestedEpisode: segments[3] ? decodeURIComponent(segments[3]) : '',
      };
    } catch (_error) {
      return { name: 'home' };
    }
  }
  return { name: 'home' };
}

