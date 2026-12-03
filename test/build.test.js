import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildSite } from '../scripts/build.mjs';

test('build publishes one coherent, content-versioned frontend on both hosting bases', async t => {
  const temp = await mkdtemp(join(tmpdir(), 'tv-build-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const output = pathToFileURL(temp + '/');
  const release = await buildSite(output);
  const html = await readFile(new URL('index.html', output), 'utf8');
  assert.match(release, /^[0-9a-f]{16}$/);
  assert.ok(html.includes(`name="tv-release" content="${release}"`));
  for (const file of ['index.css', 'index.js', 'theme.js', 'pwa.js']) {
    assert.ok(html.includes(`./releases/${release}/${file}`));
    assert.equal(await readFile(new URL(`releases/${release}/${file}`, output), 'utf8'), await readFile(new URL(file, output), 'utf8'));
  }
  for (const file of ['client.js', 'cache.js', 'router.js', 'catalog.js', 'vod.json']) {
    assert.equal(await readFile(new URL(`releases/${release}/${file}`, output), 'utf8'), await readFile(new URL(file, output), 'utf8'));
  }
  const manifest = JSON.parse(await readFile(new URL('manifest.json', output), 'utf8'));
  assert.equal(manifest.scope, './');
  assert.equal(manifest.id, './');
  assert.equal(manifest.display, 'standalone');
  for (const size of [192, 512]) {
    const icon = await readFile(new URL(`icons/icon-${size}.png`, output));
    assert.equal(icon.readUInt32BE(16), size);
    assert.equal(icon.readUInt32BE(20), size);
  }
  const sw = await readFile(new URL('sw.js', output), 'utf8');
  assert.ok(sw.includes(`const release = "${release}"`));
  assert.ok(sw.includes(`releases/${release}/cache.js`));
  assert.ok(!sw.includes('__TV_SHELL__'));
  new Function(sw);
  for (const base of ['https://lsong.org/tv/', 'https://tv.lsong.org/']) {
    const entry = new URL(`./releases/${release}/index.js`, base);
    assert.equal(new URL('./client.js', entry).pathname, new URL(`./releases/${release}/client.js`, base).pathname);
  }
  assert.equal(await buildSite(output), release);
});
