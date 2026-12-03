# TV

一个聚合公开影视目录的静态前端，并通过 Cloudflare Worker 提供数据网关。

- Cloudflare Workers: https://tv.lsong.org/
- GitHub Pages: https://lsong.org/tv/ （GitHub 默认入口 https://lsongdev.github.io/tv/）

两个站点共用同一份静态前端；Pages 使用 Worker 的公开只读 API。

## 本地运行

```sh
npm ci
npm run dev
```

## 校验与部署

```sh
npm test
npm run check
npm run deploy
```

Cloudflare Workers 使用现有 Wrangler 配置。GitHub Pages 在仓库 Settings → Pages → Build and deployment 中选择 GitHub Actions，然后由 `.github/workflows/pages.yml` 在推送 master 时发布 `public/`。首次启用后也可以手动运行该 workflow。

更完整的目录、数据流与数据源说明见 [`docs/architecture.md`](docs/architecture.md)。
