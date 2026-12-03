import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

const builtHtml = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const expected = builtHtml.match(/name="tv-release" content="([^"]+)"/)?.[1];
assert.ok(expected, 'Build must contain a release marker');
const browser = await chromium.launch({ headless: true });
let failed = false;
try {
  for (const url of ['https://lsong.org/tv/', 'https://tv.lsong.org/']) {
    const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
    const errors = [];
    const assets = new Set();
    const wrongApis = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => {
      const target = new URL(request.url());
      if (target.pathname === '/api/vod' && target.origin !== 'https://tv.lsong.org') wrongApis.push(target.href);
    });
    page.on('response', response => {
      if (response.ok() && new URL(response.url()).pathname.includes('/releases/')) assets.add(new URL(response.url()).pathname);
    });
    try {
      // Deployment propagation is not instantaneous. Do not accidentally test a previous release.
      let actual;
      for (let attempt = 0; attempt < 8; attempt++) {
        const target = new URL(url);
        target.searchParams.set('release', expected);
        target.searchParams.set('probe', String(attempt));
        await page.goto(target.href, { waitUntil: 'domcontentloaded', timeout: 45000 });
        actual = await page.locator('meta[name="tv-release"]').getAttribute('content', { timeout: 2500 }).catch(() => null);
        if (actual === expected) break;
        console.log(url, 'waiting for release', expected, 'served', actual);
        if (attempt < 7) await delay(12000);
      }
      assert.equal(actual, expected, 'Deployment is not serving the tested revision: ' + url);
      await page.locator('.carousel-slide').waitFor({ timeout: 60000 });
      await page.locator('.video-card').first().waitFor({ timeout: 15000 });
      assert.equal(await page.locator('.category-shelf').count(), 5);
      assert.equal(await page.locator('.latest-section').count(), 1);
      assert.equal(await page.locator('.tv-hero').count(), 0, 'Legacy home layout is still rendered');
      for (const name of ['index.css', 'index.js', 'client.js', 'router.js', 'catalog.js', 'theme.js', 'vod.json']) {
        assert.ok([...assets].some(path => path.endsWith('/releases/' + expected + '/' + name)), 'Missing versioned asset: ' + name);
      }
      const width = await page.locator('.header-search svg').evaluate(el => el.getBoundingClientRect().width);
      assert.ok(width >= 12 && width <= 24, 'Invalid search icon width: ' + width);
      await page.locator('#theme-select').selectOption('light');
      assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
      await page.locator('#theme-select').selectOption('dark');
      assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
      await page.setViewportSize({ width: 390, height: 844 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(overflow <= 2, 'Mobile page overflows: ' + overflow);
      await page.locator('.header-nav a[href="#/favorites"]').click();
      await page.getByRole('heading', { name: '我的收藏' }).waitFor();
      assert.deepEqual(wrongApis, []);
      assert.deepEqual(errors, []);
      console.log(url, 'release', actual, 'home, theme, responsive layout and favorites passed');
    } catch (error) {
      failed = true;
      console.error(url, error.message, 'page errors:', errors);
    } finally { await page.close(); }
  }
} finally { await browser.close(); }
if (failed) process.exitCode = 1;
