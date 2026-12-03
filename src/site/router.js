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

export function browsePath(category = 'all', query = '') {
  const params = new URLSearchParams();
  if (query) params.set('q', query);
  return `#/browse/${encodeURIComponent(category)}${params.size ? '?' + params : ''}`;
}

export function currentRoute(hash = window.location.hash) {
  if (hash === '#/favorites') return { name: 'favorites' };
  if (hash.startsWith('#/browse/')) {
    const [path, search = ''] = hash.slice(9).split('?');
    try {
      return { name: 'browse', category: decodeURIComponent(path) || 'all', query: new URLSearchParams(search).get('q') || '' };
    } catch { return { name: 'home' }; }
  }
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

