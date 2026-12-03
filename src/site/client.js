import { readCache, writeCache, cachedRequestKey } from './cache.js';

const DEFAULT_PROXY = 'https://proxy.mengze.vip/proxy/';
const WORKER_ORIGIN = 'https://tv.lsong.org';

export function getApiOrigin(location = window.location) {
  // Only local Wrangler development uses a different API origin.
  return ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
    ? location.origin
    : WORKER_ORIGIN;
}

function requestWithTimeout(url, timeout = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  return fetch(url, {
    signal: controller.signal,
    cache: 'no-cache',
    headers: { Accept: 'application/json' },
  }).finally(() => clearTimeout(timer));
}

function splitGroups(value) {
  return String(value || '').split('$$$').filter(Boolean);
}

export function normalizeWorkTitle(value) {
  return String(value || '')
    .normalize('NFKC')
    .toLocaleLowerCase()
    .replace(/[\p{P}\p{S}\s]+/gu, '');
}

export function normalizeWorkYear(value) {
  return String(value || '').match(/(?:18|19|20)\d{2}/)?.[0] || '';
}

function normalizeDescription(value) {
  const decoder = document.createElement('textarea');
  decoder.innerHTML = String(value || '');
  return decoder.value
    .replace(/<[^>]+>/g, ' ')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseEpisodes(playUrl, playFrom = '') {
  const groups = splitGroups(playUrl);
  const sourceNames = splitGroups(playFrom);

  return groups.flatMap((group, groupIndex) =>
    String(group)
      .split(/[|#]/)
      .filter(Boolean)
      .map((item, index) => {
        const [name, ...urlParts] = item.split('$');
        const url = urlParts.join('$').trim();
        if (!url) return null;
        return {
          name: name?.trim() || `第 ${index + 1} 集`,
          url,
          line: sourceNames[groupIndex] || `线路 ${groupIndex + 1}`,
        };
      })
      .filter(Boolean),
  );
}

export function normalizeVideo(raw, source) {
  const episodes = parseEpisodes(raw.vod_play_url, raw.vod_play_from).map(episode => ({
    ...episode,
    catalogSource: source.name,
    sourceId: source.id,
    groupKey: `${source.id}:${episode.line}`,
  }));

  return {
    key: `${source.id}:${raw.vod_id}`,
    sourceId: source.id,
    sourceName: source.name,
    id: String(raw.vod_id ?? ''),
    title: raw.vod_name || '未命名视频',
    poster: raw.vod_pic || '',
    type: raw.type_name || '未分类',
    typeId: raw.type_id,
    year: raw.vod_year || '',
    area: raw.vod_area || '',
    language: raw.vod_lang || '',
    remark: raw.vod_remarks || '',
    score: raw.vod_score || '',
    actors: raw.vod_actor || '',
    director: raw.vod_director || '',
    content: normalizeDescription(raw.vod_content || raw.vod_blurb),
    updatedAt: raw.vod_time || '',
    episodes,
  };
}

function buildUrl(source, params) {
  const url = new URL(source.url);
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      url.searchParams.set(key, value);
    }
  });
  return url.toString();
}

const inFlight = new Map();

async function requestSource(source, params, proxy) {
  const apiUrl = new URL('/api/vod', getApiOrigin());
  apiUrl.searchParams.set('source', source.id);
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      apiUrl.searchParams.set(key, value);
    }
  });

  async function requestData(url) {
    const response = await requestWithTimeout(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (!Array.isArray(data.list)) throw new Error(data.msg || data.message || '返回格式不正确');
    return data;
  }

  try {
    return await requestData(apiUrl.toString());
  } catch (error) {
    if (!proxy) throw error;
    const target = buildUrl(source, params);
    return requestData(`${proxy}${encodeURIComponent(target)}`);
  }
}

export function fetchSource(source, params = {}, proxy = DEFAULT_PROXY) {
  const key = cachedRequestKey(getApiOrigin(), source, params);
  const requestKey = JSON.stringify([key, proxy]);
  if (inFlight.has(requestKey)) return inFlight.get(requestKey);
  const promise = requestSource(source, params, proxy).then(data => {
    // Do not cache error payloads or wait for disk before rendering.
    void writeCache(key, data);
    return data;
  }).finally(() => inFlight.delete(requestKey));
  inFlight.set(requestKey, promise);
  return promise;
}

export function workKey(video) {
  return `${normalizeWorkTitle(video.title)}|${normalizeWorkYear(video.year)}`;
}

export function mergeVideos(...batches) {
  const unique = new Map();
  for (const video of batches.flat()) {
    const key = workKey(video);
    const variants = video.variants || [{ sourceId: video.sourceId, sourceName: video.sourceName, id: video.id }];
    const sources = video.sources || [video.sourceName];
    const existing = unique.get(key);
    if (!existing) {
      unique.set(key, { ...video, sources: [...new Set(sources.filter(Boolean))], variants: [...variants] });
      continue;
    }
    for (const source of sources) if (source && !existing.sources.includes(source)) existing.sources.push(source);
    for (const variant of variants) if (!existing.variants.some(item => item.sourceId === variant.sourceId && item.id === variant.id)) existing.variants.push(variant);
    if (!existing.poster && video.poster) existing.poster = video.poster;
    if (String(video.updatedAt || '') > String(existing.updatedAt || '')) existing.updatedAt = video.updatedAt;
  }
  return [...unique.values()];
}

export function nextSourcePage(data, requestedPage) {
  const page = Number(requestedPage);
  const last = Number(data.pagecount);
  if (!Array.isArray(data.list) || !data.list.length) return null;
  if (Number.isFinite(last) && last > 0 && page >= last) return null;
  if (Number(data.page) > 0 && Number(data.page) < page) return null;
  return page + 1;
}

// A batch reports cached data first, then replaces successful sources with fresh responses.
export async function fetchVideos(sources, params, proxy = DEFAULT_PROXY, pages = null, { onCached, read = readCache } = {}) {
  const enabledSources = sources.filter(source => source.isEnabled !== false && (!pages || Object.hasOwn(pages, source.id)));
  const requests = enabledSources.map(source => {
    const page = pages?.[source.id] ?? params.pg ?? 1;
    return { source, page, params: { ...params, pg: page } };
  });
  const cached = onCached ? await Promise.all(requests.map(async request => {
    const data = await read(cachedRequestKey(getApiOrigin(), request.source, request.params));
    return Array.isArray(data?.list) ? data : null;
  })) : [];
  const aggregate = (data, failures = []) => {
    const rawVideos = [], nextPages = {}, batches = [];
    requests.forEach(({ source, page }, index) => {
      const response = data[index];
      if (response) {
        const videos = response.list.filter(item => item && typeof item === 'object').map(item => normalizeVideo(item, source));
        rawVideos.push(...videos);
        batches.push({ sourceId: source.id, page, videos });
      }
      const next = failures[index] || !response ? page : nextSourcePage(response, page);
      if (next !== null) nextPages[source.id] = next;
    });
    return {
      videos: mergeVideos(rawVideos), total: rawVideos.length, nextPages, batches,
      failed: failures.filter(Boolean).length,
      succeeded: failures.length ? requests.length - failures.filter(Boolean).length : data.filter(Boolean).length,
      cached: data.some((value, index) => !!value && (failures[index] || !failures.length)),
    };
  };
  if (cached.some(Boolean)) onCached(aggregate(cached));
  const results = await Promise.allSettled(requests.map(({ source, params }) => fetchSource(source, params, proxy)));
  return aggregate(results.map((result, index) => result.status === 'fulfilled' ? result.value : cached[index]),
    results.map(result => result.status === 'rejected'));
}

export async function fetchDetail(source, id, proxy = DEFAULT_PROXY) {
  const data = await fetchSource(source, { ac: 'detail', ids: id }, proxy);
  return data.list[0] ? normalizeVideo(data.list[0], source) : null;
}

export { DEFAULT_PROXY };
