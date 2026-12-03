# 项目结构

这个项目由静态前端和一个可选的 Cloudflare Worker 数据网关组成。

## 数据流

1. `src/site/vod.json` 保存经过白名单约束的数据源。
2. 浏览器请求 `/api/vod`，只提交数据源 ID 和 MacCMS 查询参数；Workers 和本地开发使用同源 API，GitHub Pages 使用 `https://tv.lsong.org/api/vod`。
3. Worker 根据 `src/site/vod.json` 解析真实上游地址，转发请求并短时缓存响应。
4. `src/site/client.js` 把不同来源的 MacCMS 字段转换成统一的视频模型。
5. 页面按片名、年份和类型去重，并保留来源信息。

GitHub Pages 没有自己的 `/api/vod`，因此默认使用 Cloudflare Worker 网关。生产环境固定使用 `https://tv.lsong.org`，不再从静态站点域名推断网关；只有 localhost、127.0.0.1 和 ::1 使用本地同源 API。Worker 的公开只读 API 允许 `https://lsongdev.github.io` 和 `https://lsong.org` 跨域读取（不使用凭证），并返回 `Vary: Origin`。网关失败时可使用设置页中的 CORS 代理，清空代理地址可禁用回退。

## 数据源格式

```json
{
  "id": "bfzy",
  "name": "暴风资源",
  "url": "https://bfzyapi.com/api.php/provide/vod",
  "format": "maccms-v10",
  "isEnabled": true
}
```

- `id`：稳定且唯一的内部标识，会进入详情页 URL。
- `name`：显示名称。
- `url`：完整的 MacCMS V10 VOD API 地址。
- `format`：适配器类型，目前仅支持 `maccms-v10`。
- `isEnabled`：是否参与聚合；失效或返回非 JSON 的来源应设为 `false`。

## 统一视频模型

前端不直接消费 `vod_*` 字段，而是统一映射成：

```js
{
  key, sourceId, sourceName, id,
  title, poster, type, typeId,
  year, area, language, remark, score,
  actors, director, content, updatedAt,
  episodes: [{ name, url, source }]
}
```

详情键使用 `sourceId:vodId`，避免不同数据源使用相同 `vod_id` 时互相覆盖。

## 运行与部署

项目目录按职责划分：

```text
src/site/      静态站点源码和数据源配置
src/worker/    Cloudflare Worker 网关
scripts/       构建与维护脚本
types/         Wrangler 生成的绑定类型
docs/          项目文档
public/        构建产物（不提交）
```

```sh
npm install
npm run dev
```

本地开发由 Wrangler 同时提供静态资源和 `/api/vod`。部署前执行 `npm run check`，部署到 Cloudflare Workers 执行 `npm run deploy`。

GitHub Pages 使用 `.github/workflows/pages.yml` 自动发布同一份 `public/`，首次部署需要在 Settings → Pages 选择 GitHub Actions。前端使用相对资源路径与 Hash 路由 `#/s/<year>/<title>/<episode>`，因此在站点根目录和 `/tv/` 子目录下均可刷新、分享详情链接。Worker 将原来的 `/s/...` 链接重定向到 Hash 路由。无需额外打包或复制前端源码。

使用 Node.js 24 执行 `npm test`，验证路由、网关选择、回退和 Worker CORS，无需访问真实数据源。

## 前端界面

首页以真实目录数据生成最多五张轮播卡片，电影、电视剧、综艺、动漫、纪录片按统一分类单行横向展示。查看更多进入 `#/browse/<category>`，搜索使用 `?q=`，收藏使用 `#/favorites`。分类映射来自各来源的原始类型名，而不是假定各来源 type_id 一致。当前分类筛选针对逐页取得的聚合目录，不保证一次返回完整分类库存。

最近更新在最后，按更新时间排序并通过 IntersectionObserver 逐页加载，各来源独立保存分页游标，跨页去重；失败保留游标并提供重试。主题支持系统/亮/暗三种设置；主题与收藏存储在当前站点的 localStorage 中，不跨域同步。详情页使用海报及虚化背景，播放由用户主动触发（指定集数的分享链接直接打开播放器），线路和选集置于播放器下方。双端网关和原有详情链接不变。

## 发布一致性与线上探测

构建时根据 HTML、CSS、ESM 模块和目录配置生成内容哈希，HTML 使用相对路径 `./releases/<hash>/` 加载同一版本的所有前端资源，避免新 HTML 使用旧缓存中的 CSS 或 JS。根目录保留原有静态入口及 Worker 所需的 `/vod.json`；PWA manifest 仍位于站点根路径。Worker 对 HTML 使用重新验证，对版本化资源使用长期缓存。GitHub Pages 的缓存时间由平台决定；旧 HTML 在切换部署期间可能需要刷新。

线上检查区分网关错误（CORS、协议或全部来源不可用，检查失败）与单个上游来源暂时返回 502（警告）。浏览器检查版本标记、资源目录一致性、分类模块、主题切换和实际内容，不能仅凭旧版页面渲染海报判断成功。

详情信息卡默认紧凑展示：桌面简介最多三行，手机最多两行，演职员单行截断，展开详情可恢复完整文字。海报与名称、元信息、演职员统一占据同一行布局，播放和收藏按钮保持可见。

## 接口缓存与 PWA

IndexedDB 保存各数据源、请求参数和分页的成功 JSON 响应及聚合详情。默认先显示缓存，随后重新验证请求并替换对应来源与分页的数据；失败时保留已有内容。缓存保留 7 天，最多 200 项、约 32 MiB，单项上限 2 MiB。相同请求合并，缓存不跨域同步，不缓存视频文件。

PWA manifest、图标与 Service Worker 均使用站点相对路径，支持 GitHub Pages 子路径和 Worker 根路径。Service Worker 只处理应用静态资源与导航，API 缓存由 IndexedDB 管理；不拦截其他网站和视频请求。离线时已缓存内容可用，但未下载的媒体及外部依赖不保证可用。
