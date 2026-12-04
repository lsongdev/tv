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
      // Stable long metadata fixture: verify mobile detail density independently of upstream content.
      const fixture = {
        vod_id: 'detail-density-fixture', vod_name: '移动端详情布局测试作品',
        vod_year: '2026', type_name: '剧情片', vod_area: '日本', vod_lang: '日语',
        vod_remarks: '更新至高清', vod_director: '测试导演',
        vod_actor: '演员甲、演员乙、演员丙、演员丁、演员戊、演员己、演员庚、演员辛、演员壬、演员癸',
        vod_content: '这是一段用于验证移动端长简介折叠与展开的测试文本。'.repeat(24),
        vod_play_from: 'test', vod_play_url: '第一集$https://example.com/fixture.m3u8',
      };
      await page.route('**/api/vod?**', route => route.fulfill({
        json: { list: [fixture], page: 1, pagecount: 1 },
        headers: { 'Access-Control-Allow-Origin': '*' },
      }));
      await page.evaluate(() => { location.hash = '#/s/2026/' + encodeURIComponent('移动端详情布局测试作品'); });
      const card = page.locator('.detail-hero');
      await card.waitFor({ timeout: 30000 });
      const collapsedHeight = (await card.boundingBox()).height;
      assert.ok(collapsedHeight < 340, 'Mobile detail card is too tall: ' + collapsedHeight);
      const expand = page.getByRole('button', { name: '展开详情' });
      await expand.click();
      assert.equal(await page.getByRole('button', { name: '收起详情' }).getAttribute('aria-expanded'), 'true');
      assert.ok((await card.boundingBox()).height > collapsedHeight + 100, 'Full description did not expand');
      await page.getByRole('button', { name: '收起详情' }).click();
      assert.ok(Math.abs((await card.boundingBox()).height - collapsedHeight) <= 2, 'Detail card did not collapse');
      // Player must fill the content column on wide and narrow screens.
      await page.route('https://example.com/fixture.m3u8', route => route.fulfill({ status: 200, contentType: 'application/vnd.apple.mpegurl', body: '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-ENDLIST\n' }));
      await page.getByRole('button', { name: '立即播放' }).click();
      await page.locator('#video-player').waitFor();
      for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 800 }]) {
        await page.setViewportSize(viewport);
        const dimensions = await page.evaluate(() => {
          const width = selector => document.querySelector(selector).getBoundingClientRect().width;
          const video = document.querySelector('#video-player');
          return { card: width('.detail-hero'), shell: width('.player-shell'), video: width('#video-player'), maxHeight: getComputedStyle(video).maxHeight, tabs: getComputedStyle(document.querySelector('.source-tabs')).scrollbarWidth };
        });
        assert.ok(Math.abs(dimensions.card - dimensions.shell) <= 1, 'Player shell does not fill detail width');
        assert.ok(Math.abs(dimensions.shell - dimensions.video - 2) <= 1, 'Video does not fill player shell');
        assert.equal(dimensions.maxHeight, 'none', 'Video height must not constrain full width');
        assert.equal(dimensions.tabs, 'none');
      }
      await page.evaluate(() => { location.hash = '#/browse/movie'; });
      await page.locator('.filter-bar').waitFor();
      const filters = await page.locator('.filter-bar').evaluate(el => ({ scrollbar: getComputedStyle(el).scrollbarWidth, overflow: getComputedStyle(el).overflowX }));
      assert.equal(filters.scrollbar, 'none');
      assert.equal(filters.overflow, 'auto');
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
