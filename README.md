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
vv.js             插件：Vv视频（o4wkawb.com，Vue SPA + 信封接口 + 游客登录）
tools/vv_dl.py    Vv视频匿名下载器（登录 → 密钥 → 分片 → AES 解密 → .ts）
docs/thdh.md      探花视频说明
docs/vv.md        Vv视频说明：接口、信封、匿名播放链路、CDN 分片行为
```

`api` 用相对路径，按订阅地址所在目录解析。订阅 `tvbox.json` 就能拿到全部插件，不用额外配置；fork 到自己的仓库也不用改任何内容。

## 包含的来源

| key | 名称 | 站点 | 浏览 | 搜索 | 播放 |
| :--- | :--- | :--- | :-: | :-: | :-: |
| `thdh` | 探花视频 | `kigr.thdh.cc` | ✅ | ✅ | ✅ 直链 m3u8（绕过 VIP 门禁） |
| `vv` | Vv视频 | `o4wkawb.com` | ✅ | ✅ | ✅ 匿名登录拿签名清单 / ⚠️ 分片视出口 |

### thdh · 探花视频

苹果CMS V10。播放页对非 VIP 直接跳「请升级会员」，插件改走封面 CDN 同目录的 m3u8 直链，
宿主自己完成 AES-128 解密。5 个分类、真实页数、搜索、详情与选集全部可用。
详见 [docs/thdh.md](docs/thdh.md)。

### vv · Vv视频

Vue SPA，接口响应是 `data = base64url(明文 XOR key)` 信封，插件自己实现解码。

**匿名可播**：站点有游客指纹登录 `POST /api-user/v2/login/fingerprint`（v3 被 WAF 挡，v2 可用），
拿 token 后 `play/url` 返回签名清单，清单里的 key URI 给出 16 字节 AES-128 密钥。
插件在 `play()` 里自动完成这一步，token 缓存进 `local`。

**封面已适配**：上游封面 `*.jpg.enc` 是 AES-256-CBC 密文，插件下载后本地解成
`data:image/jpeg;base64` 直接显示，Node / iPhone / Apple TV 全设备实测 10/10 出图。

**持久缓存提速**：home / cdn / channel / token / play / 封面全部写 `local`，带 TTL。
固定订阅连续两次 `homeVod`：冷 4.5 s / 12 请求 → 热 0.45 s / 0 请求；
`play` 首次 3 请求 → 二次 0 请求。首次打开后浏览和点播都走缓存。
**播放几 KB/s 的根因**：播放器用的签名分片在受限出口被判 `403`（只有 0.5 KB 错误页，表现为几 KB/s）；
同一分片换成未签名地址是 206、约 1.5 MB/s。映匣不接受重写后的 m3u8（data URI 被拒、不替换 key），
所以 App 内无法改写；浏览器能播说明你的出口能拿到签名分片。要稳定高速就用并发下载器：

```bash
python tools/vv_dl.py 128123                 # 全片，16 线程并发 → 128123.ts（实测 ~4 MB/s）
python tools/vv_dl.py 128123 -j 32 -o out.ts # 32 线程
ffmpeg -i 128123.ts -c copy 128123.mp4
```

实测 16 段 65.6 MB / 16 s，首字节 `0x47`。依赖 `requests` +（`cryptography` 或 `pycryptodome`）。

详见 [docs/vv.md](docs/vv.md)。

## 自测结果

官方 `yingxia` CLI 0.2.0，完整链路（home → category → detail → play → 媒体探测）。

**本地订阅**：

```
yingxia lint tvbox.json                 ✓ 2 sources, no problems

yingxia check --site thdh               PASS 探花视频  7.8s · HLS playlist  1/1
yingxia check --site thdh --device iphone   PASS  6.3s · HLS playlist  1/1
yingxia check --site thdh --device tv       PASS  5.6s · HLS playlist  1/1

yingxia check --site vv                 FAIL Vv视频  [media] media URL returned HTTP 403
```

`vv` 的 FAIL 是**分片签名在代理出口被判 AccessDenied**，不是插件逻辑问题：同一时刻
`play` 已拿到签名清单、密钥端点返回 16 字节 key、未签名分片 200/206 且解密后是明文 TS
（`tools/vv_dl.py` 实测 3 段 12,714,848 字节，首字节 `0x47`）。

**远程订阅**（直接订阅本仓库地址，验证相对路径解析）：

```
yingxia check https://raw.githubusercontent.com/.../tvbox.json
PASS 探花视频  7.8s · HLS playlist   1/1 passed

yingxia check https://cdn.jsdelivr.net/gh/BZCCY520/yingxia-sources@main/tvbox.json
PASS 探花视频  8.1s · HLS playlist   1/1 passed
```

三个运行面（Mac 的 Node 26、iPhone/iPad 的 QuickJS、Apple TV 的 QuickJS）均通过 `lint` 与插件调用。

## 更新

插件有新版本直接提交到 `main`，映匣重新拉订阅即生效，订阅地址永远不用改。走 jsDelivr 时它有几分钟缓存，改完想立刻生效可在地址后加 `?v=2` 之类的一次性参数，或临时改用 raw 地址。

## 许可

插件代码为本仓库原创，随仓库发布。所指向的站点内容与版权归各站点所有，本仓库只提供数据访问适配，不托管任何媒体文件。
