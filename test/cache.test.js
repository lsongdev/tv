import test from 'node:test';
import assert from 'node:assert/strict';
import { cachedRequestKey, detailCacheKey, CACHE_MAX_AGE, cacheEvictions, isUsableCacheEntry, readCache, writeCache } from '../src/site/cache.js';
import { fetchVideos, fetchSource } from '../src/site/client.js';
const source = { id: 'demo', name: 'Demo', url: 'https://example.com/api' };
const origin = 'https://tv.lsong.org';

test('cache keys normalize parameters but isolate queries, pages, sources and origins', () => {
  const key = cachedRequestKey(origin, source, { ac: 'detail', pg: 1, wd: '猫' });
  assert.equal(key, cachedRequestKey(origin, source, { wd: '猫', pg: '1', ac: 'detail', t: '' }));
  for (const params of [{ ac: 'detail', pg: 2, wd: '猫' }, { ac: 'detail', pg: 1, wd: '狗' }, { ac: 'detail', ids: '1' }]) assert.notEqual(key, cachedRequestKey(origin, source, params));
  assert.notEqual(key, cachedRequestKey(origin, { ...source, id: 'other' }, { ac: 'detail', pg: 1, wd: '猫' }));
  assert.notEqual(key, cachedRequestKey('http://localhost:8787', source, { ac: 'detail', pg: 1, wd: '猫' }));
  assert.notEqual(detailCacheKey(origin, '电影', '2024'), detailCacheKey(origin, '电影', '2025'));
});

test('expiry and cache eviction enforce a bounded recent working set', async () => {
  const now = 1700000000000;
  const entry = { key: 'expired', savedAt: now - CACHE_MAX_AGE - 1, bytes: 10, data: {} };
  assert.equal(isUsableCacheEntry(entry, now), false);
  const items = Array.from({ length: 201 }, (_, i) => ({ key: String(i), savedAt: now - i, bytes: 10, data: {} }));
  assert.deepEqual(cacheEvictions([...items, entry], now), ['200', 'expired']);
  const large = Array.from({ length: 18 }, (_, i) => ({ key: String(i), savedAt: now - i, bytes: 2 * 1024 * 1024, data: {} }));
  assert.deepEqual(cacheEvictions(large, now), ['16', '17']);
  assert.equal(await readCache('not-present'), null);
  await writeCache('test', {});
});

test('cached catalog is emitted before the network response, then replaced; failed refresh retains cache', async t => {
  const previous = { window: globalThis.window, fetch: globalThis.fetch, document: globalThis.document };
  t.after(() => Object.assign(globalThis, previous));
  globalThis.window = { location: new URL(origin) };
  globalThis.document = { createElement: () => ({ set innerHTML(value) { this.value = value; }, value: '' }) };
  const old = { list: [{ vod_id: 1, vod_name: 'old', vod_year: '2024' }], page: 1, pagecount: 2 };
  const fresh = { list: [{ vod_id: 2, vod_name: 'new', vod_year: '2024' }], page: 1, pagecount: 1 };
  const events = [];
  globalThis.fetch = async () => { events.push('network'); return Response.json(fresh); };
  const options = { read: async () => old, onCached: result => { events.push('cached'); assert.equal(result.videos[0].title, 'old'); } };
  const result = await fetchVideos([source], { ac: 'detail' }, '', null, options);
  assert.deepEqual(events, ['cached', 'network']);
  assert.equal(result.videos[0].title, 'new');
  assert.equal(result.batches[0].videos[0].title, 'new');
  assert.equal(result.cached, false);
  assert.deepEqual(result.nextPages, {});
  globalThis.fetch = async () => Response.json({}, { status: 502 });
  const fallback = await fetchVideos([source], { ac: 'detail' }, '', null, options);
  assert.equal(fallback.videos[0].title, 'old');
  assert.equal(fallback.cached, true);
  assert.equal(fallback.failed, 1);
  assert.deepEqual(fallback.nextPages, { demo: 1 });
});

test('identical concurrent requests share a network call', async t => {
  const previous = { window: globalThis.window, fetch: globalThis.fetch };
  t.after(() => Object.assign(globalThis, previous));
  globalThis.window = { location: new URL(origin) };
  let calls = 0;
  globalThis.fetch = async () => { calls++; return Response.json({ list: [] }); };
  await Promise.all([fetchSource(source, { pg: 1, ac: 'detail' }, ''), fetchSource(source, { ac: 'detail', pg: '1' }, '')]);
  assert.equal(calls, 1);
});
