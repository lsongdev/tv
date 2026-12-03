import test from 'node:test';
import assert from 'node:assert/strict';
import { getApiOrigin, fetchSource } from '../src/site/client.js';
import { workPath, currentRoute } from '../src/site/router.js';
import worker from '../src/worker/index.ts';

test('detail links work under either hosting base and round-trip Unicode', () => {
  const hash = workPath({ title: '电影 / TV #1', year: '2024' }, '2');
  assert.deepEqual(currentRoute(hash), {
    name: 'detail', year: '2024', title: '电影 / TV #1', requestedEpisode: '2',
  });
  for (const base of ['https://tv.lsong.org/', 'https://lsongdev.github.io/tv/', 'https://lsong.org/tv/']) {
    const url = new URL(hash, base);
    assert.equal(url.pathname, new URL(base).pathname);
    assert.equal(url.hash, hash);
  }
  assert.deepEqual(currentRoute('#/'), { name: 'home' });
  assert.deepEqual(currentRoute('#/s/2024/%'), { name: 'home' });
});

test('Pages uses the Worker gateway; Worker and local dev use same-origin API', () => {
  assert.equal(getApiOrigin(new URL('https://lsongdev.github.io/tv/')), 'https://tv.lsong.org');
  assert.equal(getApiOrigin(new URL('https://lsong.org/tv/')), 'https://tv.lsong.org');
  assert.equal(getApiOrigin(new URL('https://example.org/tv/')), 'https://tv.lsong.org');
  assert.equal(getApiOrigin(new URL('http://127.0.0.1:8787/')), 'http://127.0.0.1:8787');
  assert.equal(getApiOrigin(new URL('http://[::1]:8787/')), 'http://[::1]:8787');
  assert.equal(getApiOrigin(new URL('https://tv.lsong.org/')), 'https://tv.lsong.org');
  assert.equal(getApiOrigin(new URL('http://localhost:8787/')), 'http://localhost:8787');
});

test('Pages requests the gateway directly and falls back only on failure', async t => {
  const oldWindow = globalThis.window;
  const oldFetch = globalThis.fetch;
  t.after(() => { globalThis.window = oldWindow; globalThis.fetch = oldFetch; });
  globalThis.window = { location: new URL('https://lsong.org/tv/') };
  const source = { id: 'demo', url: 'https://example.com/vod' };
  const calls = [];
  let fail = false;
  globalThis.fetch = async url => {
    calls.push(url);
    return fail && calls.length === 1 ? Response.json({ message: 'unavailable' }, { status: 502 }) : Response.json({ list: [] });
  };
  assert.deepEqual(await fetchSource(source, { ac: 'detail', wd: '中文' }, ''), { list: [] });
  assert.equal(new URL(calls[0]).origin, 'https://tv.lsong.org');
  assert.equal(new URL(calls[0]).searchParams.get('wd'), '中文');
  assert.equal(calls.length, 1);
  calls.length = 0;
  fail = true;
  await fetchSource(source, { ac: 'detail' }, 'https://proxy.example/');
  assert.equal(calls.length, 2);
  assert.equal(new URL(calls[1]).origin, 'https://proxy.example');
  calls.length = 0;
  await assert.rejects(fetchSource(source, {}, ''), /HTTP 502/);
  assert.equal(calls.length, 1);
});

test('Worker redirects legacy detail links and exposes API errors to Pages', async () => {
  const redirect = await worker.fetch(new Request('https://tv.lsong.org/s/2024/%E7%94%B5%E5%BD%B1/2'), {});
  assert.equal(redirect.status, 308);
  assert.equal(redirect.headers.get('location'), 'https://tv.lsong.org/#/s/2024/%E7%94%B5%E5%BD%B1/2');
  for (const origin of ['https://lsongdev.github.io', 'https://lsong.org', 'https://untrusted.example']) {
    const error = await worker.fetch(new Request('https://tv.lsong.org/api/vod', { headers: { Origin: origin } }), {});
    assert.equal(error.status, 400);
    assert.equal(error.headers.get('access-control-allow-origin'), origin === 'https://untrusted.example' ? null : origin);
    assert.match(error.headers.get('vary'), /Origin/i);
  }
});

test('Worker catalog responses allow the Pages origin without exposing upstream URLs', async t => {
  const sources = [{ id: 'demo', name: 'Demo', url: 'https://example.com/vod' }];
  const env = { ASSETS: { fetch: async () => Response.json(sources) } };
  for (const origin of ['https://lsongdev.github.io', 'https://lsong.org']) {
    const response = await worker.fetch(new Request('https://tv.lsong.org/api/sources', { headers: { Origin: origin } }), env);
    assert.equal(response.headers.get('access-control-allow-origin'), origin);
    assert.match(response.headers.get('vary'), /Origin/i);
    assert.deepEqual(await response.json(), [{ id: 'demo', name: 'Demo' }]);
  }
  const oldFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = oldFetch; });
  globalThis.fetch = async () => Response.json({ list: [] });
  for (const origin of ['https://lsongdev.github.io', 'https://lsong.org']) {
    const catalog = await worker.fetch(new Request('https://tv.lsong.org/api/vod?source=demo', { headers: { Origin: origin } }), env);
    assert.equal(catalog.status, 200);
    assert.equal(catalog.headers.get('access-control-allow-origin'), origin);
    assert.match(catalog.headers.get('vary'), /Origin/i);
    assert.deepEqual(await catalog.json(), { list: [] });
  }
});
