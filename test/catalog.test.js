import test from 'node:test';
import assert from 'node:assert/strict';
import { browsePath, currentRoute } from '../src/site/router.js';
import { categoryOf, matchesCategory, newestFirst, toggleFavorite } from '../src/site/catalog.js';
import { mergeVideos, nextSourcePage, fetchVideos } from '../src/site/client.js';

test('category/search and favorites routes round trip', () => {
  const route = { name: 'browse', category: 'series', query: '电影 #1 & 2?' };
  assert.deepEqual(currentRoute(browsePath(route.category, route.query)), route);
  assert.deepEqual(currentRoute(browsePath('movie')), { name: 'browse', category: 'movie', query: '' });
  assert.deepEqual(currentRoute('#/favorites'), { name: 'favorites' });
});
test('source categories normalize without assuming type IDs', () => {
  for (const [raw, expected] of [['动作片','movie'], ['喜剧','movie'], ['国产剧','series'], ['欧美剧','series'], ['大陆综艺','variety'], ['日韩动漫','animation'], ['纪录片','documentary'], ['其他','other']]) {
    assert.equal(categoryOf(raw), expected);
    assert.equal(matchesCategory({ type: raw }, expected), true);
  }
});
test('cross-page aggregation preserves variants and latest timestamp', () => {
  const first = { title: '电影', year: '2024', id: '1', sourceId: 'a', sourceName: 'A', updatedAt: '2024-01-01' };
  const second = { ...first, id: '2', sourceId: 'b', sourceName: 'B', updatedAt: '2024-02-01' };
  const other = { ...first, title: '另一部', updatedAt: '2024-03-01' };
  const merged = mergeVideos([first], [second, other]);
  assert.equal(merged.length, 2);
  assert.deepEqual(merged[0].sources, ['A', 'B']);
  assert.equal(merged[0].variants.length, 2);
  assert.equal(merged[0].updatedAt, second.updatedAt);
  assert.equal(newestFirst(merged)[0].title, other.title);
});
test('source pagination handles last page, empty page and repeated page', () => {
  assert.equal(nextSourcePage({ list: [{}], page: 2, pagecount: '4' }, 2), 3);
  assert.equal(nextSourcePage({ list: [{}], page: 4, pagecount: '4' }, 4), null);
  assert.equal(nextSourcePage({ list: [], pagecount: 10 }, 2), null);
  assert.equal(nextSourcePage({ list: [{}], page: 1 }, 3), null);
});
test('independent source cursors preserve retries and stop exhausted sources', async t => {
  const oldWindow = globalThis.window, oldFetch = globalThis.fetch;
  t.after(() => { globalThis.window = oldWindow; globalThis.fetch = oldFetch; });
  globalThis.window = { location: new URL('https://tv.lsong.org/') };
  const called = [];
  globalThis.fetch = async url => {
    const params = new URL(url).searchParams;
    const id = params.get('source'), page = Number(params.get('pg'));
    called.push([id, page]);
    if (id === 'b') return Response.json({}, { status: 502 });
    return Response.json({ list: [], page, pagecount: page });
  };
  const sources = ['a','b','c'].map(id => ({ id, name: id, url: 'https://example.com/' }));
  const result = await fetchVideos(sources, { ac: 'detail' }, '', { a: 3, b: 1 });
  assert.deepEqual(called, [['a',3], ['b',1]]);
  assert.deepEqual(result.nextPages, { b: 1 });
  assert.equal(result.succeeded, 1);
  assert.equal(result.failed, 1);
});
test('favorites use stable work identity and do not store playback URLs', () => {
  const item = { title: '影片', year: '2024', stableTitle: '影片', stableYear: '2024', episodes: [{ url: 'https://example.com/video' }] };
  const saved = toggleFavorite([], item);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].episodes, undefined);
  assert.deepEqual(toggleFavorite(saved, item), []);
});
