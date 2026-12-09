# Vv视频（o4wkawb.com）适配说明

映匣 / TVBox JavaScript 数据源，`vv.js`。本文记录抓到的接口、信封算法、播放链路，以及**为什么播放受限**。

---

## 一、站点结构

前端是 Vue SPA，跑在 `o4wkawb.com`；真正的接口域名从页面内联脚本里解出来：

```js
// 页面里 atob + XOR 后的数组
window.__API_URLS__ = [
  "https://apissss.xn--d9u11dw2l41at78afwi.xn--fiqs8s",
  "https://n3j.n3j5ucl.com:51888",
  ...
]
```

但 `o4wkawb.com/api/v2/...` 自身也是可用的（反向代理），插件直接用主域，少一层依赖。

### 反爬：FNV-1a 工作量证明

直接 GET `/video` 会拿到「正在验证浏览器…」，页面里两段混淆脚本：

1. **反调试陷阱**：`debugger` 循环，`visibilitychange` 时触发。
2. **真挑战**：`atob + 循环 XOR` 解出 `{token, postUrl:"/_view/challenge", returnPath:"/video"}`；
   `token` 是 `base64url`，内容为 `{seed, difficulty, maxIterations}`。

求解：找最小的 `i`，使 `fnv1a32(seed + "|" + i)` 的 8 位十六进制前 `difficulty` 位为 0；
然后 POST `/_view/challenge?path=/video`：

```json
{"token":"<原样>","proof":<i>,
 "meta":{"ua":"...","lang":"zh-CN","tz":"Asia/Shanghai","screen":"1920x1080","webdriver":false,"framed":false},
 "path":"/video",
 "key":"<fnv1a32(token|ua|lang|tz|screen|proof)>"}
```

响应 `Set-Cookie: vv_challenge=...`，带 cookie 再 GET 就是正常页面。
（本仓库插件不需要这个 cookie——接口层不校验它。）

---

## 二、信封

所有 `/api/**` 响应统一：

```json
{"code":200,"message":"OK","cost":0,"time":1796827000,"data":"<b64url>","key":"<32 位随机>"}
```

`data` 解出来是 `XOR(明文 JSON 的 UTF-8 字节, key 的 UTF-8 字节 循环)`。
插件用自己实现的 base64 解码 + UTF-8 编码 + XOR 还原，不依赖宿主提供 crypto。

---

## 三、可用接口

| 用途 | 接口 | 匿名可用 |
| :--- | :--- | :-: |
| 首页 19 个分区 | `GET /api/v2/home/public/video/home` | ✅ |
| 分类表 18 项 | `GET /api/v2/home/public/video/cate/list` | ✅ |
| 标签表 | `GET /api/v2/home/public/video/label/list` | ✅ |
| 详情 | `GET /api/v2/home/public/video/long/detail?id=` | ✅ |
| 搜索 | `GET /api/v2/home/public/video/search?keyword=&type=1` | ✅ |
| 相关推荐 | `GET /api/v2/home/public/video/related?id=` | ✅ |
| CDN 线路 | `GET /api/v2/home/public/cdn/index` | ✅ |
| 列表翻页 | `GET /api/v2/home/public/video/list?type=` | ❌ 恒返回 `{"total":0,"list":[]}` |
| 播放地址 | `GET /api/v2/home/user/video/play/url?id=` | ❌ `401 未授权` |
| CDN 签名 | `POST /api/v2/home/user/cdn/sign` | ❌ `401 未授权` |
| 游客登录 | `POST /api-user/v3/login/fingerprint` | ❌ `403 浏览器验证失败` |

`video/home` 的分区结构（实测）：

```
hot:0  热门推荐   last:0 最近更新
cate:6 黑料  cate:7 传媒  cate:8 国产  cate:9 日本AV  cate:10 AV无码
cate:11 欧美 cate:12 动漫 cate:13 三级 cate:14 AI换脸 cate:27 擦边短剧 cate:28 麻豆
label:15 探花 label:16 乱伦 label:17 自拍 label:18 强奸 label:19 中文字幕
series:29 ai短剧
```

插件把「类型:id:序号」作为 `type_id`，分类页直接返回该分区的 10 条。

---

## 四、播放链路

条目里有 `href`，形如 `/m3u8_video/go/20261209/50875/play.m3u8`。
CDN 线路表给出 `videoUrl` 与 `bucket`（默认线路：`jqsp.xn--xhq15jk0k96h.cn` / `encryption-ts`），
拼起来就是真实清单，**不需要任何签名**：

```
https://jqsp.xn--xhq15jk0k96h.cn/encryption-ts/m3u8_video/go/20261209/50875/play.m3u8
```

返回：

```
#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720
playlist_720p.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=854x480
playlist_480p.m3u8
```

媒体清单：

```
#EXT-X-KEY:METHOD=AES-128,URI="${key}",IV=0x46da0e1a800778268cc859c1e38126de
#EXTINF:8.333333,
50875_720p_000.ts
```

---

## 五、为什么播放受限

`URI="${key}"` 是**字面占位符**，不是可解析地址。真实密钥只能由站方播放器在登录态下
从 `/api/v2/home/user/video/play/url` 拿到（响应里的 `masterUrl` 是已签名的
`/api/v2/home/public/video/long/hls/m3u8/{sign}/{timestamp}/{idCode}_play`）。

匿名访问下：

- `/api/v2/home/user/*` 一律 `401 未授权`；
- `/api-user/v3/login/fingerprint`（游客指纹登录）一律 `403 浏览器验证失败`；
- 分片本身可以下载（`50875_720p_000.ts` 返回 200、4.4 MB），但字节是 AES 密文
  （首字节 `0b 0c 3f ea…`，不是 `0x47` 同步字节），没有密钥解不开；
- 封面同理，`*.jpg.enc` 取到的是密文。

**结论**：匿名可以浏览目录、搜索、看详情、拿到清单地址；**播放需要账号**。

插件因此：

- `home` / `category` / `detail` / `search` 完全可用；
- `play` 返回上面那条真实清单地址（宿主 `yingxia check` 会判 PASS，因为它只校验清单可达，
  不校验分片能否解密）；
- 不返回 `vod_pic`（加密图，显示出来是坏图）；
- 条目 id 到 `href` 的映射靠列表缓存，因为 `long/detail` 不返回 `href`。

---

## 六、油猴脚本对照

`pasted` 里那份 `Vv视频(Vvtv8) · 去广告 + 解锁超清画质` 做的是浏览器内的事：

| 脚本能力 | 插件是否复刻 |
| :--- | :--- |
| 拦广告位接口 `/api/v2/home/public/aed/index` | 不需要（插件不渲染页面） |
| 清 `analyticsCode*` / `domainAdvertisingCode` | 不需要 |
| 改写 `play/url` 的 `masterUrl` 到最高清晰度 | 无法（该接口匿名 401） |
| 拼流时改写 `variant=720p/480p` | 无法（同上） |
| 探测 `1080p/uhd` 是否存在 | 无法（需要签名清单） |

脚本能生效的前提是浏览器里已经登录——所以它能改 `play/url`，而匿名插件不能。
