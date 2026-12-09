# yingxia-sources

映匣 Yingxia（Apple TV / iPhone / iPad / Mac）的 TVBox 数据源插件集合。纯 JavaScript 单文件插件，无外部依赖，**不含任何代理配置**——直连即用。

## 订阅地址

任选一条，三条实测都可用：

| 方式 | 地址 | 说明 |
| :--- | :--- | :--- |
| **jsDelivr（推荐）** | `https://cdn.jsdelivr.net/gh/BZCCY520/yingxia-sources@main/tvbox.json` | 国内通常可直连，带 CDN 缓存 |
| GitHub raw | `https://raw.githubusercontent.com/BZCCY520/yingxia-sources/main/tvbox.json` | 官方源，部分网络需代理 |
| GitHub 页面 | `https://github.com/BZCCY520/yingxia-sources/raw/main/tvbox.json` | 302 跳到 raw，同第一条 |

操作：映匣 → 设置 → 订阅 → 添加地址 → 粘贴 → 拉取。来源列表里会出现「探花视频」。

> 三条都打不开时，把域名换成任意 GitHub 反代/加速域名，路径部分保持不变即可。

## 仓库结构

```
tvbox.json        订阅入口：sites[] 里用 ./thdh.js 相对引用插件
thdh.js           插件：探花视频（kigr.thdh.cc，苹果CMS V10）
docs/thdh.md      该插件的完整说明：原理、能力矩阵、验证结果、已知限制
```

`api` 用相对路径 `./thdh.js`，按订阅地址所在目录解析。所以订阅 `tvbox.json` 就能拿到插件，不用额外配置；fork 到自己的仓库也不用改任何内容。

## 包含的来源

| key | 名称 | 站点 | 说明 |
| :--- | :--- | :--- | :--- |
| `thdh` | 探花视频 | `kigr.thdh.cc` | 苹果CMS V10。会员内容通过封面 CDN 同目录的 m3u8 直链播放，不走被门禁拦死的播放页 |

能力：首页分类、最新更新、分类翻页（真实页数）、详情与选集、关键词搜索、HLS 播放。
详见 [docs/thdh.md](docs/thdh.md)。

## 自测结果

用官方 `yingxia` CLI 0.2.0 跑完整链路（home → category → detail → play → 真实媒体字节）。

**远程订阅**（直接订阅本仓库地址，验证相对路径解析）：

```
yingxia sites  https://raw.githubusercontent.com/.../tvbox.json
  1 sources · thdh · javascript mac iphone tv · 探花视频

yingxia check  https://raw.githubusercontent.com/.../tvbox.json
PASS 探花视频  7.8s · HLS playlist   1/1 passed

yingxia check  ... --device iphone
PASS 探花视频  6.7s · HLS playlist   1/1 passed

yingxia check  ... --device tv
PASS 探花视频  6.1s · HLS playlist   1/1 passed

yingxia check  https://cdn.jsdelivr.net/gh/BZCCY520/yingxia-sources@main/tvbox.json
PASS 探花视频  8.1s · HLS playlist   1/1 passed
```

**本地**：`yingxia lint tvbox.json` → `✓ 1 sources, no problems`。

三个运行面（Mac 的 Node 26、iPhone/iPad 的 QuickJS、Apple TV 的 QuickJS）全部通过。

## 更新

插件有新版本直接提交到 `main`，映匣重新拉订阅即生效，订阅地址永远不用改。走 jsDelivr 时它有几分钟缓存，改完想立刻生效可在地址后加 `?v=2` 之类的一次性参数，或临时改用 raw 地址。

## 许可

插件代码为本仓库原创，随仓库发布。所指向的站点内容与版权归各站点所有，本仓库只提供数据访问适配，不托管任何媒体文件。
