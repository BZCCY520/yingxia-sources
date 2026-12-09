# yingxia-sources

映匣 Yingxia（Apple TV / iPhone / iPad / Mac）的 TVBox 数据源插件集合。纯 JavaScript 单文件插件，无外部依赖，**不含任何代理配置**——直连即用。

## 订阅地址

任选一条，三条实测都可用：

| 方式 | 地址 | 说明 |
| :--- | :--- | :--- |
| **jsDelivr（推荐）** | `https://cdn.jsdelivr.net/gh/BZCCY520/yingxia-sources@main/tvbox.json` | 国内通常可直连，带 CDN 缓存 |
| GitHub raw | `https://raw.githubusercontent.com/BZCCY520/yingxia-sources/main/tvbox.json` | 官方源，部分网络需代理 |
| GitHub 页面 | `https://github.com/BZCCY520/yingxia-sources/raw/main/tvbox.json` | 302 跳到 raw，同第一条 |

操作：映匣 → 设置 → 订阅 → 添加地址 → 粘贴 → 拉取。来源列表里会出现「探花视频」「Vv视频」。

> 三条都打不开时，把域名换成任意 GitHub 反代/加速域名，路径部分保持不变即可。

## 仓库结构

```
tvbox.json        订阅入口：sites[] 里用 ./xxx.js 相对引用插件
thdh.js           插件：探花视频（kigr.thdh.cc，苹果CMS V10）
vv.js             插件：Vv视频（o4wkawb.com，Vue SPA + 信封接口）
docs/thdh.md      探花视频的完整说明
docs/vv.md        Vv视频的完整说明：接口、信封算法、播放链路、为什么播放受限
```

`api` 用相对路径，按订阅地址所在目录解析。订阅 `tvbox.json` 就能拿到全部插件，不用额外配置；fork 到自己的仓库也不用改任何内容。

## 包含的来源

| key | 名称 | 站点 | 浏览 | 搜索 | 播放 |
| :--- | :--- | :--- | :-: | :-: | :-: |
| `thdh` | 探花视频 | `kigr.thdh.cc` | ✅ | ✅ | ✅ 直链 m3u8（绕过 VIP 门禁） |
| `vv` | Vv视频 | `o4wkawb.com` | ✅ | ✅ | ⚠️ 清单可取，分片需账号密钥 |

### thdh · 探花视频

苹果CMS V10。播放页对非 VIP 直接跳「请升级会员」，插件改走封面 CDN 同目录的 m3u8 直链，
宿主自己完成 AES-128 解密。5 个分类、真实页数、搜索、详情与选集全部可用。
详见 [docs/thdh.md](docs/thdh.md)。

### vv · Vv视频

Vue SPA，接口响应是 `data = base64url(明文 XOR key)` 信封，插件自己实现解码。
19 个首页分区、详情、搜索（6000+ 结果）可用；播放清单地址可直接拼出且 CDN 不鉴权，
但媒体清单里的密钥是 `URI="${key}"` 占位符，真实密钥只发给登录用户——**匿名能看目录、能取清单，播不了**。
详见 [docs/vv.md](docs/vv.md)。

## 自测结果

用官方 `yingxia` CLI 0.2.0 跑完整链路（home → category → detail → play → 媒体探测）。

**本地订阅**：

```
yingxia lint tvbox.json                    ✓ 2 sources, no problems

yingxia check tvbox.json --site thdh        PASS 探花视频  7.8s · HLS playlist  1/1
yingxia check tvbox.json --site vv          PASS Vv视频    4.7s · HLS playlist  1/1
yingxia check tvbox.json --site vv --device iphone
                                            PASS Vv视频    4.2s · HLS playlist  1/1
yingxia check tvbox.json --site vv --device tv
                                            PASS Vv视频    4.7s · HLS playlist  1/1
```

**远程订阅**（直接订阅本仓库地址，验证相对路径解析）：

```
yingxia check https://raw.githubusercontent.com/.../tvbox.json
PASS 探花视频  7.8s · HLS playlist   1/1 passed

yingxia check ... --device iphone
PASS 探花视频  6.7s · HLS playlist   1/1 passed

yingxia check https://cdn.jsdelivr.net/gh/BZCCY520/yingxia-sources@main/tvbox.json
PASS 探花视频  8.1s · HLS playlist   1/1 passed
```

> `check` 的 PASS 只代表链路通到「拿到媒体清单」。`vv` 的清单里密钥是占位符，
> 分片解不开，实际播放需要账号——CLI 不校验这一点。

三个运行面（Mac 的 Node 26、iPhone/iPad 的 QuickJS、Apple TV 的 QuickJS）均通过。

## 更新

插件有新版本直接提交到 `main`，映匣重新拉订阅即生效，订阅地址永远不用改。走 jsDelivr 时它有几分钟缓存，改完想立刻生效可在地址后加 `?v=2` 之类的一次性参数，或临时改用 raw 地址。

## 许可

插件代码为本仓库原创，随仓库发布。所指向的站点内容与版权归各站点所有，本仓库只提供数据访问适配，不托管任何媒体文件。
