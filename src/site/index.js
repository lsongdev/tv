import { h, render } from 'https://cdn.jsdelivr.net/npm/preact@10.29.8/+esm';
import { useEffect, useRef, useState } from 'https://cdn.jsdelivr.net/npm/preact@10.29.8/hooks/+esm';
import { bindDialog, showDialog } from 'https://lsong.org/scripts/dom/dialog.js';
import {
  DEFAULT_PROXY,
  fetchDetail,
  getApiOrigin,
  fetchVideos,
  mergeVideos,
  workKey,
  normalizeWorkTitle,
  normalizeWorkYear,
} from './client.js';
import { workPath, browsePath, currentRoute } from './router.js';
import { CATEGORIES, categoryOf, matchesCategory, newestFirst, toggleFavorite } from './catalog.js';
import { getTheme, setTheme } from './theme.js';
import { readCache, writeCache, detailCacheKey } from './cache.js';

const FALLBACK_POSTER = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="420" height="600" viewBox="0 0 420 600"%3E%3Crect width="420" height="600" fill="%2323252b"/%3E%3Ccircle cx="210" cy="260" r="70" fill="none" stroke="%23424752" stroke-width="2"/%3E%3Cpath d="M190 222l62 38-62 38z" fill="%23cbd0d6"/%3E%3Ctext x="210" y="370" text-anchor="middle" fill="%238b929e" font-family="sans-serif" font-size="18"%3ENO POSTER%3C/text%3E%3C/svg%3E';
const PAGE_SIZE = 36;

function Icon({ name, size = 20 }) {
  const paths = {
    search: [h('circle', { cx: 10.5, cy: 10.5, r: 6.5 }), h('path', { d: 'm16 16 4 4' })],
    play: h('path', { d: 'm9 5 11 7-11 7Z', fill: 'currentColor', stroke: 'none' }),
    arrow: h('path', { d: 'M19 12H5m6-6-6 6 6 6' }),
    left: h('path', { d: 'm15 5-7 7 7 7' }),
    right: h('path', { d: 'm9 5 7 7-7 7' }),
    bookmark: h('path', { d: 'M6 4h12v16l-6-4-6 4z' }),
    check: h('path', { d: 'm5 12 4 4L19 6' }),
    pause: h('path', { d: 'M9 5v14m6-14v14' }),
  };
  return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' }, paths[name]);
}

const getProxy = () => { try { return localStorage.getItem('api_proxy') ?? DEFAULT_PROXY; } catch { return DEFAULT_PROXY; } };
const loadSources = () => fetch(new URL('./vod.json', import.meta.url)).then(response => {
  if (!response.ok) throw new Error('无法读取数据源配置');
  return response.json();
});
const isHlsUrl = url => /\.m3u8(?:$|[?#])/i.test(url);
const isDirectMediaUrl = url => /\.(?:m3u8|mp4|m4v|webm|ogv|ogg)(?:$|[?#])/i.test(url);

function PageContent({ children, mainClass = '' }) {
  useEffect(() => {
    const app = document.getElementById('app');
    app.className = `content ${mainClass}`.trim();
    app.removeAttribute('aria-busy');
  }, [mainClass]);
  return children;
}

function Tag({ children, tone = '' }) {
  return h('span', { className: `tag ${tone}`.trim() }, children);
}

function useFallback(event) {
  if (event.currentTarget.src !== FALLBACK_POSTER) event.currentTarget.src = FALLBACK_POSTER;
}

function VideoCard({ video }) {
  return h('a', {
    className: 'video-card',
    href: workPath(video),
  }, [
    h('div', { className: 'poster-wrap' }, [
      h('img', {
        src: video.poster || FALLBACK_POSTER,
        alt: video.title,
        loading: 'lazy',
        onError: useFallback,
      }),
      video.remark && h(Tag, { tone: 'on-poster' }, video.remark),
      h('span', { className: 'poster-play', 'aria-hidden': 'true' }, h(Icon, { name: 'play', size: 26 })),
    ]),
    h('div', { className: 'card-copy' }, [
      h('h3', null, video.title),
      h('p', { className: 'card-meta' }, [
        h('span', null, video.type),
        (video.year || video.area) && h('span', null, video.year || video.area),
      ]),
      video.sources?.length > 1 && h('p', { className: 'source-name' }, `${video.sources.length} 个来源`),
    ]),
  ]);
}

function CatalogSkeleton({ count = 8 }) {
  return h('section', { className: 'video-grid skeleton-grid', 'aria-label': '正在加载视频', 'aria-busy': 'true' },
    Array.from({ length: count }, (_, index) => h('div', { className: 'skeleton-card', key: index }, [
      h('div', { className: 'skeleton skeleton-poster' }),
      h('div', { className: 'skeleton skeleton-title' }),
      h('div', { className: 'skeleton skeleton-meta' }),
    ])),
  );
}

function DetailSkeleton() {
  return h(PageContent, { mainClass: 'detail-page' }, [
    h('div', { className: 'detail-skeleton', 'aria-busy': 'true' }, [
      h('div', { className: 'skeleton skeleton-detail-poster' }),
      h('div', { className: 'detail-skeleton-copy' }, [
        h('div', { className: 'skeleton skeleton-kicker' }),
        h('div', { className: 'skeleton skeleton-heading' }),
        h('div', { className: 'skeleton skeleton-copy' }),
        h('div', { className: 'skeleton skeleton-copy short' }),
      ]),
    ]),
    h('div', { className: 'skeleton skeleton-player' }),
  ]);
}

function useCatalog(query) {
  const [state, setState] = useState({ videos: [], loading: true, failed: 0, error: '', hasMore: true, autoBlocked: false, cached: false });
  const sources = useRef(null);
  const pages = useRef(null);
  const batches = useRef(new Map());
  const busy = useRef(false);
  const generation = useRef(0);

  const loadMore = async () => {
    if (busy.current || (pages.current && !Object.keys(pages.current).length)) return;
    busy.current = true;
    const id = generation.current;
    setState(prev => ({ ...prev, loading: true, error: '', autoBlocked: false }));
    try {
      if (!sources.current) {
        const config = await loadSources();
        if (id !== generation.current) return;
        sources.current = config.filter(source => source.isEnabled !== false);
        pages.current = Object.fromEntries(sources.current.map(source => [source.id, 1]));
      }
      const initialCount = mergeVideos(...batches.current.values()).length;
      const applyBatch = result => {
        for (const batch of result.batches) batches.current.set(JSON.stringify([batch.sourceId, batch.page]), batch.videos);
        return newestFirst(mergeVideos(...batches.current.values()));
      };
      const result = await fetchVideos(sources.current, { ac: 'detail', wd: query }, getProxy(), pages.current, {
        onCached: cached => {
          if (id !== generation.current) return;
          const videos = applyBatch(cached);
          setState(prev => ({ ...prev, videos, cached: true }));
        },
      });
      if (id !== generation.current) return;
      pages.current = result.nextPages;
      const videos = applyBatch(result);
      const error = result.failed && !result.succeeded
        ? (videos.length ? '暂时无法更新，已保留上次加载的内容。' : '数据源暂时无法连接，请重试。') : '';
      setState({ videos, loading: false, failed: result.failed, error, cached: result.cached,
        hasMore: Object.keys(pages.current).length > 0,
        autoBlocked: !!error || (videos.length === initialCount && !!Object.keys(pages.current).length) });
    } catch (error) {
      if (id === generation.current) setState(prev => ({ ...prev, loading: false, error: error.message || '无法加载目录', autoBlocked: true }));
    } finally {
      if (id === generation.current) busy.current = false;
    }
  };

  useEffect(() => {
    generation.current++;
    void loadMore();
    return () => { generation.current++; busy.current = false; };
  }, []);
  return { ...state, loadMore };
}

function Carousel({ videos, loading, cached }) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [interacting, setInteracting] = useState(false);
  const [reduced, setReduced] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  const slides = useRef([]);
  const staleSlides = useRef(false);
  // Replace initial cached slides once fresh data arrives, then keep the selection stable during pagination.
  if ((!slides.current.length || (staleSlides.current && !loading && !cached)) && videos.length) {
    staleSlides.current = cached;
    const candidates = videos.filter(video => video.poster);
    const distinct = [];
    for (const category of CATEGORIES) {
      const match = candidates.find(video => categoryOf(video.type) === category.id);
      if (match) distinct.push(match);
    }
    slides.current = [...distinct, ...candidates.filter(video => !distinct.includes(video))].slice(0, 5);
    if (!slides.current.length) slides.current = videos.slice(0, 5);
  }
  const currentVideos = new Map(videos.map(video => [workKey(video), video]));
  const items = slides.current.map(video => currentVideos.get(workKey(video)) || video);
  useEffect(() => {
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    const change = event => setReduced(event.matches);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);
  useEffect(() => {
    if (items.length < 2 || paused || interacting || reduced) return;
    const timer = setInterval(() => setIndex(value => (value + 1) % items.length), 6500);
    return () => clearInterval(timer);
  }, [items.length, paused, interacting, reduced]);
  if (!items.length) return loading ? h('section', { className: 'carousel-shell skeleton', 'aria-label': '正在加载精选' }) : null;
  const video = items[index % items.length];
  const move = delta => setIndex(value => (value + delta + items.length) % items.length);
  return h('section', { className: 'carousel-shell', 'aria-label': '精选影视', 'aria-roledescription': '轮播',
    onMouseEnter: () => setInteracting(true), onMouseLeave: () => setInteracting(false),
    onFocusIn: () => setInteracting(true), onFocusOut: event => { if (!event.currentTarget.contains(event.relatedTarget)) setInteracting(false); },
    onKeyDown: event => {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); move(event.key === 'ArrowLeft' ? -1 : 1); }
    },
  }, [
    h('img', { className: 'hero-backdrop', src: video.poster || FALLBACK_POSTER, alt: '', onError: useFallback }),
    h('div', { className: 'carousel-slide', key: workKey(video) }, [
      h('div', { className: 'carousel-copy' }, [
        h('p', { className: 'eyebrow' }, '精选 · FEATURED'),
        h('h1', null, video.title),
        h('p', { className: 'hero-meta' }, [video.year, video.type, video.area, video.remark].filter(Boolean).join(' · ')),
        video.content && h('p', { className: 'hero-plot' }, video.content),
        h('a', { className: 'button hero-primary', href: workPath(video) }, [h(Icon, { name: 'play' }), '查看详情']),
      ]),
      h('a', { className: 'carousel-poster', href: workPath(video), 'aria-label': `查看${video.title}` },
        h('img', { src: video.poster || FALLBACK_POSTER, alt: video.title, onError: useFallback })),
    ]),
    items.length > 1 && h('div', { className: 'carousel-controls' }, [
      h('div', { className: 'carousel-dots', 'aria-label': '轮播页码' }, items.map((item, i) => h('button', { type: 'button', key: workKey(item),
        className: i === index % items.length ? 'active' : '', 'aria-label': `第 ${i + 1} 张：${item.title}`, 'aria-current': i === index % items.length ? 'true' : undefined,
        onClick: () => setIndex(i) }))),
      h('div', { className: 'carousel-arrows' }, [
        h('button', { className: 'hero-icon', type: 'button', 'aria-label': '上一张', onClick: () => move(-1) }, h(Icon, { name: 'left' })),
        h('button', { className: 'hero-icon', type: 'button', 'aria-label': paused ? '继续轮播' : '暂停轮播', onClick: () => setPaused(value => !value) }, h(Icon, { name: paused ? 'play' : 'pause' })),
        h('button', { className: 'hero-icon', type: 'button', 'aria-label': '下一张', onClick: () => move(1) }, h(Icon, { name: 'right' })),
      ]),
    ]),
  ]);
}

function CategoryShelf({ category, videos, loading }) {
  const track = useRef(null);
  const scroll = direction => track.current?.scrollBy({ left: direction * track.current.clientWidth * .82, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  return h('section', { className: 'category-shelf', 'aria-label': category.label }, [
    h('div', { className: 'catalog-heading' }, [
      h('h2', null, category.label),
      h('div', { className: 'shelf-actions' }, [
        h('a', { className: 'more-link', href: browsePath(category.id) }, ['查看更多', h(Icon, { name: 'right', size: 16 })]),
        videos.length > 0 && h('div', { className: 'shelf-arrows' }, [
          h('button', { className: 'icon-button', type: 'button', 'aria-label': `向左滚动${category.label}`, onClick: () => scroll(-1) }, h(Icon, { name: 'left', size: 17 })),
          h('button', { className: 'icon-button', type: 'button', 'aria-label': `向右滚动${category.label}`, onClick: () => scroll(1) }, h(Icon, { name: 'right', size: 17 })),
        ]),
      ]),
    ]),
    videos.length ? h('div', { className: 'shelf-track', ref: track }, videos.slice(0, 12).map(video => h(VideoCard, { video, key: workKey(video) })))
      : loading ? h('div', { className: 'shelf-loading' }, h(CatalogSkeleton, { count: 6 }))
      : h('p', { className: 'shelf-empty' }, '当前目录暂无此类作品，可查看更多。'),
  ]);
}

function InfiniteGrid({ videos, catalog, auto = true }) {
  const [limit, setLimit] = useState(PAGE_SIZE);
  const sentinel = useRef(null);
  const buffered = videos.length > limit;
  const more = buffered || catalog.hasMore;
  const advance = () => {
    if (buffered) setLimit(value => value + PAGE_SIZE);
    else if (!catalog.loading && catalog.hasMore) void catalog.loadMore();
  };
  useEffect(() => {
    if (!auto || !videos.length || catalog.loading || !more || (!buffered && catalog.autoBlocked) || !sentinel.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { observer.disconnect(); advance(); }
    }, { rootMargin: '300px' });
    observer.observe(sentinel.current);
    return () => observer.disconnect();
  }, [auto, videos.length, limit, catalog.loading, more, buffered, catalog.autoBlocked]);
  return [
    videos.length ? h('div', { className: 'video-grid' }, videos.slice(0, limit).map(video => h(VideoCard, { video, key: workKey(video) })))
      : catalog.loading ? h(CatalogSkeleton, { count: 12 })
      : h('div', { className: 'state' }, [h(Icon, { name: 'search', size: 30 }), h('h3', null, '暂无相关作品'), h('p', null, catalog.hasMore ? '可以继续加载目录，或更换筛选条件。' : '试试其他关键词或分类。')]),
    h('div', { className: 'feed-status', ref: sentinel, 'aria-live': 'polite' }, [
      catalog.loading && videos.length > 0 ? h('span', null, '正在加载更多…') :
        !catalog.loading && more ? h('button', { className: 'button', type: 'button', onClick: advance }, catalog.error || catalog.autoBlocked ? '重试 / 继续加载' : '加载更多')
        : !catalog.loading && videos.length > 0 ? h('span', null, '已显示全部可用结果') : null,
    ]),
  ];
}

function CatalogView({ route }) {
  const home = route.name === 'home';
  const category = route.category || 'all';
  const query = route.query || '';
  const catalog = useCatalog(query);
  const videos = catalog.videos;
  const [type, setType] = useState('');
  useEffect(() => setType(''), [category, query]);
  const categoryVideos = videos.filter(video => matchesCategory(video, category));
  const types = [...new Set(categoryVideos.map(video => String(video.type || '')).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  const filtered = type ? categoryVideos.filter(video => video.type === type) : categoryVideos;
  const notice = catalog.error || (catalog.failed ? `${catalog.failed} 个来源暂时不可用，其他来源可正常浏览。` : '');
  const message = notice && h('div', { className: 'notice', role: 'status' }, [h('span', null, notice),
    h('button', { className: 'text-button', type: 'button', disabled: catalog.loading || !catalog.hasMore, onClick: catalog.loadMore }, '继续加载')]);
  if (home) return h(PageContent, { mainClass: 'tv-main' }, [
    h(Carousel, { videos, loading: catalog.loading, cached: catalog.cached }),
    ...CATEGORIES.map(item => h(CategoryShelf, { key: item.id, category: item, videos: videos.filter(video => matchesCategory(video, item.id)), loading: catalog.loading })),
    h('section', { className: 'catalog-section latest-section', 'aria-label': '最近更新' }, [
      h('div', { className: 'catalog-heading' }, [h('h2', null, '最近更新'), h('span', { className: 'catalog-count' }, `已加载 ${videos.length} 部`)]),
      message,
      h(InfiniteGrid, { videos, catalog }),
    ]),
  ]);
  return h(PageContent, { mainClass: 'browse-page' }, [
    h('a', { className: 'back-link', href: '#/' }, [h(Icon, { name: 'arrow', size: 18 }), '返回发现']),
    h('div', { className: 'catalog-heading' }, [
      h('h1', null, query ? `搜索：${query}` : CATEGORIES.find(item => item.id === category)?.label || '全部影视'),
      h('span', { className: 'catalog-count' }, `已加载 ${filtered.length} 部`),
    ]),
    h('nav', { className: 'filter-bar', 'aria-label': '影视分类' }, [{ id: 'all', label: '全部' }, ...CATEGORIES].map(item =>
      h('a', { key: item.id, href: browsePath(item.id, query), className: category === item.id ? 'active' : '', 'aria-current': category === item.id ? 'page' : undefined }, item.label))),
    types.length > 1 && h('div', { className: 'type-filter' }, [
      h('label', { htmlFor: 'type-filter' }, '类型'),
      h('select', { id: 'type-filter', value: type, onChange: event => setType(event.currentTarget.value) }, [
        h('option', { value: '' }, '全部类型'), ...types.map(value => h('option', { key: value, value }, value)),
      ]),
    ]),
    message,
    h(InfiniteGrid, { key: category + '|' + type, videos: filtered, catalog, auto: true }),
  ]);
}

function FavoritesView({ favorites }) {
  return h(PageContent, { mainClass: 'browse-page' }, [
    h('div', { className: 'catalog-heading' }, [h('h1', null, '我的收藏'), h('span', { className: 'catalog-count' }, `${favorites.length} 部作品`)]),
    favorites.length ? h('div', { className: 'video-grid favorite-grid' }, favorites.map(video => h(VideoCard, { video, key: workKey(video) })))
      : h('div', { className: 'state favorite-grid' }, [h(Icon, { name: 'bookmark', size: 36 }), h('h3', null, '还没有收藏'), h('p', null, '在作品详情页点击收藏，随时回来观看。'), h('a', { className: 'button', href: '#/' }, '发现影视')]),
  ]);
}

async function loadAggregatedDetail(config, title, year) {
  const normalizedTitle = normalizeWorkTitle(title);
  const normalizedYear = normalizeWorkYear(year);
  let search = await fetchVideos(config, { ac: 'detail', wd: title, pg: 1 }, getProxy());
  let titleMatches = search.videos.filter(video => normalizeWorkTitle(video.title) === normalizedTitle);
  const fallbackKeyword = [...normalizedTitle].slice(0, 4).join('');
  if (!titleMatches.length && fallbackKeyword && fallbackKeyword !== title) {
    search = await fetchVideos(config, { ac: 'detail', wd: fallbackKeyword, pg: 1 }, getProxy());
    titleMatches = search.videos.filter(video => normalizeWorkTitle(video.title) === normalizedTitle);
  }
  const match = titleMatches.find(video => normalizeWorkYear(video.year) === normalizedYear)
    || titleMatches.find(video => !normalizeWorkYear(video.year))
    || (!normalizedYear ? titleMatches[0] : null);
  if (!match) throw new Error('找不到与分享地址匹配的作品');

  const variants = (match.variants || []).filter((item, index, list) =>
    item.sourceId && item.id && list.findIndex(candidate => candidate.sourceId === item.sourceId && candidate.id === item.id) === index,
  );
  const results = await Promise.allSettled(variants.map(async variant => {
    const source = config.find(item => item.id === variant.sourceId);
    if (!source) throw new Error('找不到对应的数据源');
    return fetchDetail(source, variant.id, getProxy());
  }));
  const details = results.filter(result => result.status === 'fulfilled' && result.value).map(result => result.value);
  if (!details.length) throw new Error('该条目已不存在或所有来源均不可用');
  const main = details.find(item => normalizeWorkYear(item.year) === normalizedYear) || details[0];
  return {
    ...main,
    stableTitle: match.title,
    stableYear: normalizedYear || normalizeWorkYear(main.year) || '0',
    sources: [...new Set(details.map(item => item.sourceName))],
    episodes: details.flatMap(item => item.episodes),
  };
}

function groupEpisodes(episodes) {
  const groups = new Map();
  episodes.forEach(episode => {
    if (!groups.has(episode.groupKey)) {
      groups.set(episode.groupKey, {
        key: episode.groupKey,
        label: `${episode.catalogSource} / ${episode.line}`,
        episodes: [],
      });
    }
    groups.get(episode.groupKey).episodes.push(episode);
  });
  return [...groups.values()].sort((left, right) =>
    Number(right.episodes.some(item => isDirectMediaUrl(item.url)))
    - Number(left.episodes.some(item => isDirectMediaUrl(item.url))),
  );
}

function chineseNumber(value) {
  const digits = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  if (/^[零〇一二两三四五六七八九]$/.test(value)) return digits[value];
  if (!/^[零〇一二两三四五六七八九十百]+$/.test(value)) return null;
  let total = 0;
  let current = 0;
  for (const character of value) {
    if (character === '百') {
      total += (current || 1) * 100;
      current = 0;
    } else if (character === '十') {
      total += (current || 1) * 10;
      current = 0;
    } else {
      current = digits[character];
    }
  }
  return total + current;
}

function episodeNumber(episode, index) {
  const name = String(episode?.name || '').normalize('NFKC').trim();
  const numeric = name.match(/第\s*0*(\d{1,4})\s*(?:集|话|期)/)
    || name.match(/^(?:EP(?:ISODE)?|E)\s*0*(\d{1,4})$/i)
    || name.match(/^0*(\d{1,4})(?:\s*(?:集|话|期))?$/);
  if (numeric) return String(Number(numeric[1]));
  const chinese = name.match(/第\s*([零〇一二两三四五六七八九十百]+)\s*(?:集|话|期)/);
  const parsed = chinese ? chineseNumber(chinese[1]) : null;
  return String(parsed || index + 1);
}

function findEpisode(groups, number) {
  if (!number) return null;
  for (const group of groups) {
    const index = group.episodes.findIndex((episode, episodeIndex) => episodeNumber(episode, episodeIndex) === number);
    if (index >= 0) return { group, episode: group.episodes[index], index };
  }
  return null;
}

function VideoPlayer({ episode }) {
  const [playerError, setPlayerError] = useState('');
  const [autoplayMuted, setAutoplayMuted] = useState(false);
  const directMedia = episode && isDirectMediaUrl(episode.url);

  useEffect(() => {
    setPlayerError('');
    setAutoplayMuted(false);
    if (!episode || !directMedia) return undefined;
    const video = document.getElementById('video-player');
    if (!video) return undefined;
    let hls;
    let autoplayStarted = false;
    const fail = () => setPlayerError('该线路暂时无法加载，请在选集面板切换其他来源或线路。');
    const startAutoplay = () => {
      if (autoplayStarted) return;
      autoplayStarted = true;
      void (async () => {
        try {
          video.muted = false;
          await video.play();
        } catch (_error) {
          try {
            video.muted = true;
            await video.play();
            setAutoplayMuted(true);
          } catch (_mutedError) {
            setPlayerError('浏览器阻止了自动播放，请点击播放器开始。');
          }
        }
      })();
    };
    video.addEventListener('error', fail);
    video.addEventListener('canplay', startAutoplay);

    if (isHlsUrl(episode.url) && window.Hls?.isSupported()) {
      hls = new window.Hls({ enableWorker: true });
      hls.on(window.Hls.Events.ERROR, (_event, data) => { if (data.fatal) fail(); });
      hls.loadSource(episode.url);
      hls.attachMedia(video);
    } else if (isHlsUrl(episode.url) && video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = episode.url;
    } else if (isHlsUrl(episode.url)) {
      setPlayerError('当前浏览器不支持 HLS 播放，请在选集面板切换其他线路，或更换浏览器。');
    } else {
      video.src = episode.url;
    }

    return () => {
      video.removeEventListener('error', fail);
      video.removeEventListener('canplay', startAutoplay);
      hls?.destroy();
      video.removeAttribute('src');
      video.load();
    };
  }, [episode?.url, directMedia]);

  if (!episode) return null;
  if (!directMedia) {
    return h('div', { className: 'player-fallback' }, [
      h('p', { className: 'eyebrow' }, 'EXTERNAL PLAYER'),
      h('h2', null, '这条线路是播放页，不是媒体文件。'),
      h('p', null, '为避免出现黑屏，它不会再被放进视频播放器。你可以打开来源提供的原始播放页。'),
      h('a', { className: 'button', href: episode.url, target: '_blank', rel: 'noopener noreferrer' }, '打开原始播放页'),
    ]);
  }
  return h('div', { className: 'player-shell' }, [
    h('video', { id: 'video-player', controls: true, playsInline: true, preload: 'auto', autoPlay: true }),
    playerError && h('div', { className: 'player-error', role: 'status' }, playerError),
    autoplayMuted && h('div', { className: 'autoplay-notice', role: 'status' }, '已静音自动播放，可在播放器中恢复声音。'),
    h('div', { className: 'now-playing' }, [
      h('span', null, episode.name),
      h('span', null, `${episode.catalogSource} / ${episode.line}`),
    ]),
  ]);
}

function DetailView({ title, year, requestedEpisode, favorites, onFavorite }) {
  const [video, setVideo] = useState(null);
  const [episode, setEpisode] = useState(null);
  const [activeGroup, setActiveGroup] = useState('');
  const [error, setError] = useState('');
  const [playing, setPlaying] = useState(Boolean(requestedEpisode));
  const [expanded, setExpanded] = useState(false);
  const [refreshError, setRefreshError] = useState('');
  const selection = useRef(null);
  selection.current = { episode, activeGroup, playing };
  const playerRef = useRef(null);
  const scrollOnPlay = useRef(false);

  useEffect(() => {
    if (playing && scrollOnPlay.current) {
      scrollOnPlay.current = false;
      playerRef.current?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    }
  }, [playing]);

  useEffect(() => {
    let cancelled = false;
    let shown = false;
    setPlaying(Boolean(requestedEpisode));
    setExpanded(false);
    setVideo(null);
    setError('');
    setRefreshError('');
    const key = detailCacheKey(getApiOrigin(), normalizeWorkTitle(title), normalizeWorkYear(year));
    const show = result => {
      if (cancelled) return;
      let groups = groupEpisodes(result.episodes);
      const previous = shown ? selection.current : null;
      // Do not interrupt the currently playing stream during metadata refresh.
      if (previous?.playing && previous.episode && !result.episodes.some(item => item.url === previous.episode.url && item.groupKey === previous.episode.groupKey)) {
        result = { ...result, episodes: [...result.episodes, previous.episode] };
        groups = groupEpisodes(result.episodes);
      }
      const current = previous?.episode && groups.find(group => group.key === previous.activeGroup);
      const same = current?.episodes.find(item => item.url === previous.episode.url);
      const requested = findEpisode(groups, requestedEpisode);
      const initialGroup = current || requested?.group || groups[0];
      if (!shown) {
        const canonicalPath = workPath({ title: result.stableTitle, year: result.stableYear }, requestedEpisode);
        if (window.location.hash !== canonicalPath) window.history.replaceState(null, '', canonicalPath);
      }
      setVideo(result);
      setActiveGroup(initialGroup?.key || '');
      setEpisode(same || (current ? current.episodes[0] : requested?.episode) || initialGroup?.episodes[0] || null);
      shown = true;
    };
    void (async () => {
      try {
        const cached = await readCache(key);
        if (cancelled) return;
        if (cached && Array.isArray(cached.episodes)) show(cached);
        const config = await loadSources();
        if (cancelled) return;
        const result = await loadAggregatedDetail(config, title, year);
        if (cancelled) return;
        show(result);
        void writeCache(key, result);
      } catch (reason) {
        if (cancelled) return;
        if (shown) setRefreshError('暂时无法更新，正在显示缓存内容。');
        else setError(reason.message);
      }
    })();
    return () => { cancelled = true; };
  }, [title, year, requestedEpisode]);

  if (error) {
    return h(PageContent, null, h('div', { className: 'state full-page' }, [
      h('p', null, `加载失败：${error}`),
      h('a', { href: '#/' }, '返回首页'),
    ]));
  }
  if (!video) return h(DetailSkeleton);

  const groups = groupEpisodes(video.episodes);
  const selectedGroup = groups.find(group => group.key === activeGroup) || groups[0];
  const setShareableEpisode = (nextEpisode, index) => {
    setEpisode(nextEpisode);
    window.history.replaceState(null, '', workPath({ title: video.stableTitle, year: video.stableYear }, episodeNumber(nextEpisode, index)));
  };
  const startPlayback = () => {
    if (!episode) return;
    if (playing) playerRef.current?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    else { scrollOnPlay.current = true; setPlaying(true); }
  };
  const canExpand = Boolean(video.content || video.actors || video.director);
  const saved = favorites.some(item => workKey(item) === workKey({ title: video.stableTitle || video.title, year: video.stableYear || video.year }));
  const selectGroup = group => {
    const currentIndex = selectedGroup?.episodes.findIndex(item => item.url === episode?.url) ?? -1;
    const currentNumber = episode ? episodeNumber(episode, Math.max(currentIndex, 0)) : '';
    const nextIndex = group.episodes.findIndex((item, index) => episodeNumber(item, index) === currentNumber);
    const resolvedIndex = nextIndex >= 0 ? nextIndex : 0;
    const nextEpisode = group.episodes[resolvedIndex] || null;
    setActiveGroup(group.key);
    if (nextEpisode) setShareableEpisode(nextEpisode, resolvedIndex);
  };
  return h(PageContent, { mainClass: 'detail-page' }, [
    h('a', { className: 'back-link', href: '#/' }, [h(Icon, { name: 'arrow', size: 18 }), '返回发现']),
    refreshError && h('div', { className: 'notice', role: 'status' }, refreshError),
    h('section', { className: `detail-hero${expanded ? ' expanded-detail' : ' compact-detail'}`, 'aria-label': '影视信息' }, [
      h('img', { className: 'hero-backdrop', src: video.poster || FALLBACK_POSTER, alt: '', onError: useFallback }),
      h('img', { className: 'detail-poster', src: video.poster || FALLBACK_POSTER, alt: video.title, onError: useFallback }),
      h('div', { className: 'detail-info' }, [
        h('div', { className: 'detail-summary' }, [
          h('p', { className: 'eyebrow' }, video.type || '影视详情'),
          h('h1', null, video.title),
          h('div', { className: 'hero-meta' }, [video.year, video.area, video.language, video.remark].filter(Boolean).map((value, i) => h('span', { key: i }, value))),
          h('div', { className: 'detail-credits', id: 'detail-credits' }, [
            video.director && h('p', { className: 'credit' }, `导演：${video.director}`),
            video.actors && h('p', { className: 'credit' }, `主演：${video.actors}`),
          ]),
        ]),
        h('div', { className: 'detail-plot' }, [
          h('div', { className: 'detail-plot-heading' }, [
            h('h2', null, '简介'),
            canExpand && h('button', { className: 'detail-expand', type: 'button', 'aria-expanded': expanded, 'aria-controls': 'detail-description-text detail-credits', onClick: () => setExpanded(value => !value) }, expanded ? '收起详情' : '展开详情'),
          ]),
          h('p', { id: 'detail-description-text' }, video.content || '暂无剧情简介。'),
        ]),
        h('div', { className: 'detail-actions' }, [
          h('button', { className: 'button hero-primary', type: 'button', disabled: !episode, onClick: startPlayback }, [h(Icon, { name: 'play' }), playing ? '继续播放' : '立即播放']),
          h('button', { className: 'button hero-secondary', type: 'button', 'aria-pressed': saved, onClick: () => onFavorite(video) }, [h(Icon, { name: saved ? 'check' : 'bookmark' }), saved ? '已收藏' : '收藏']),
        ]),
      ]),
    ]),
    groups.length ? h('section', { className: 'watch-layout', 'aria-label': '播放与选集' }, [
      h('div', { className: 'watch-main', ref: playerRef }, playing ? h(VideoPlayer, { episode }) :
        h('div', { className: 'player-placeholder' }, [
          h('button', { className: 'big-play', type: 'button', 'aria-label': '开始播放', onClick: startPlayback }, h(Icon, { name: 'play', size: 36 })),
          h('span', null, '点击播放'),
        ])),
      h('section', { className: 'watch-panel', 'aria-label': '播放线路与选集' }, [
        h('div', { className: 'panel-heading' }, [h('h2', null, '播放线路'), h('span', null, `${groups.length} 条线路`)]),
        h('div', { className: 'source-tabs', 'aria-label': '播放线路' }, groups.map(group => h('button', { type: 'button', key: group.key, className: group.key === selectedGroup.key ? 'active' : '', 'aria-pressed': group.key === selectedGroup.key, onClick: () => selectGroup(group) }, group.label))),
        h('div', { className: 'panel-heading episode-heading' }, [h('h2', null, '选集'), h('span', null, `${selectedGroup.episodes.length} 个条目`)]),
        h('div', { className: 'episodes', 'aria-label': '剧集列表' }, selectedGroup.episodes.map((item, index) => h('button', {
          className: episode?.url === item.url ? 'active' : '', type: 'button',
          key: `${index}:${item.url}`, 'aria-pressed': episode?.url === item.url, title: item.name,
          onClick: () => { setShareableEpisode(item, index); setPlaying(true); },
        }, item.name))),
      ]),
    ]) : h('div', { className: 'notice' }, '该条目暂未返回可用播放地址。'),
  ]);
}

function SettingsDialog() {
  const [proxy, setProxy] = useState(getProxy());
  const dialogRef = useRef(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    const unbind = bindDialog(dialog);
    const open = () => {
      setProxy(getProxy());
      showDialog(dialog, { initialFocus: '#proxy' });
    };
    const openFromTrigger = event => {
      if (!event.target.closest?.('[data-settings-trigger]')) return;
      event.preventDefault();
      open();
    };
    document.addEventListener('click', openFromTrigger);
    return () => {
      document.removeEventListener('click', openFromTrigger);
      unbind();
    };
  }, []);

  return h('dialog', { className: 'dialog settings-dialog', ref: dialogRef },
    h('form', {
      onSubmit: event => {
        event.preventDefault();
        localStorage.setItem('api_proxy', proxy.trim());
        dialogRef.current?.close('save');
        window.location.reload();
      },
    }, [
      h('header', { className: 'dialog-header' }, [
        h('div', null, [h('p', { className: 'eyebrow' }, 'CONNECTION'), h('h2', null, '数据连接')]),
        h('button', { className: 'dialog-close', type: 'button', 'data-dialog-close': true, 'aria-label': '关闭设置' }, '×'),
      ]),
      h('div', { className: 'dialog-body' }, [
        h('p', { className: 'muted' }, 'Cloudflare Workers 使用同源 API；GitHub Pages 使用 tv.lsong.org 网关。网关不可用时可使用下方代理，留空则关闭回退。'),
        h('label', { className: 'dialog-field', htmlFor: 'proxy' }, [
          h('span', null, '静态托管回退代理'),
          h('input', { className: 'input', id: 'proxy', value: proxy, onInput: event => setProxy(event.currentTarget.value) }),
        ]),
      ]),
      h('footer', { className: 'dialog-footer' }, [
        h('button', { className: 'button', type: 'button', 'data-dialog-close': true }, '取消'),
        h('button', { className: 'button primary-button', type: 'submit' }, '保存设置'),
      ]),
    ]),
  );
}

function readFavorites() {
  try {
    const saved = JSON.parse(localStorage.getItem('tv_favorites') || '[]');
    return Array.isArray(saved) ? saved.filter(item => item && typeof item.title === 'string') : [];
  } catch { return []; }
}

function App() {
  const [route, setRoute] = useState(currentRoute());
  const [favorites, setFavorites] = useState(readFavorites);
  const [storageError, setStorageError] = useState('');
  const onFavorite = video => {
    const next = toggleFavorite(favorites, video);
    try { localStorage.setItem('tv_favorites', JSON.stringify(next)); setFavorites(next); setStorageError(''); }
    catch { setStorageError('当前浏览器无法保存收藏。'); }
  };
  useEffect(() => {
    const search = document.getElementById('global-search');
    const field = search.elements.q;
    const theme = document.getElementById('theme-select');
    theme.value = getTheme();
    field.value = currentRoute().query || '';
    const onHashChange = () => { const next = currentRoute(); setRoute(next); field.value = next.query || ''; window.scrollTo(0, 0); };
    const onSearch = event => { event.preventDefault(); window.location.hash = browsePath('all', field.value.trim()); };
    const onTheme = () => setTheme(theme.value);
    window.addEventListener('hashchange', onHashChange);
    search.addEventListener('submit', onSearch);
    theme.addEventListener('change', onTheme);
    return () => {
      window.removeEventListener('hashchange', onHashChange);
      search.removeEventListener('submit', onSearch);
      theme.removeEventListener('change', onTheme);
    };
  }, []);
  useEffect(() => {
    document.querySelector('.nav-home')?.toggleAttribute('data-active', route.name !== 'favorites');
    document.querySelector('.header-nav a[href="#/favorites"]')?.toggleAttribute('data-active', route.name === 'favorites');
  }, [route.name]);
  return [
    route.name === 'detail' ? h(DetailView, { ...route, favorites, onFavorite, key: `detail:${route.title}:${route.year}` })
      : route.name === 'favorites' ? h(FavoritesView, { favorites, key: 'favorites' })
      : h(CatalogView, { route, key: `catalog:${route.query || ''}` }),
    storageError && h('div', { className: 'notice storage-notice', role: 'alert' }, storageError),
    h(SettingsDialog, { key: 'settings' }),
  ];
}

const appRoot = document.getElementById('app');
appRoot.replaceChildren();
appRoot.className = 'content';
appRoot.removeAttribute('aria-busy');
render(h(App), appRoot);
