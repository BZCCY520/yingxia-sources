# Vv视频（o4wkawb.com）适配说明

映匣 / TVBox JavaScript 数据源 `vv.js` + 匿名下载器 `tools/vv_dl.py`。
本文记录接口、信封算法、**匿名播放链路**，以及实测到的 CDN 行为差异。

---

## 一、站点结构

Vue SPA 跑在 `o4wkawb.com`，接口域名从页面内联脚本解出（`window.__API_URLS__`），
但主域 `/api/v2/...` 自身也可用（反向代理），插件直接用主域。

### 反爬：FNV-1a 工作量证明

直接 GET `/video` 会拿到「正在验证浏览器…」，里面两段混淆脚本：一段 `debugger` 反调试陷阱，
一段真挑战（`atob + 循环 XOR` → `{token, postUrl:"/_view/challenge", returnPath}`）。
PoW 是 `fnv1a32(seed + "|" + i)` 前 `difficulty` 位为 0，POST 回去换 `vv_challenge` cookie。

**接口层不校验这个 cookie**，插件不需要过挑战。

---

## 二、信封

```json
{"code":200,"message":"OK","data":"<b64url>","key":"<32 位随机>"}
```

`data = b64url( XOR(明文 JSON 的 UTF-8 字节, key 的 UTF-8 字节 循环) )`。
插件用自实现的 base64 解码 + UTF-8 编码 + XOR 还原，不依赖宿主 crypto。

---

## 三、接口

| 用途 | 接口 | 匿名 |
| :--- | :--- | :-: |
| 站点配置（含 `channelCode`） | `GET /api/v2/home/public/aed/site?domain=o4wkawb.com` | ✅ |
| 首页 19 分区 | `GET /api/v2/home/public/video/home` | ✅ |
| 分类 / 标签 | `video/cate/list`、`video/label/list` | ✅ |
| 详情 | `video/long/detail?id=` | ✅ |
| 搜索 | `video/search?keyword=&type=1` | ✅ |
| CDN 线路 | `video/cdn/index` | ✅ |
| **游客登录** | `POST /api-user/v2/login/fingerprint` | ✅ |
| **播放地址** | `GET /api/v2/home/user/video/play/url?id=`（Bearer） | ✅ 登录后 |
| 列表翻页 | `video/list?type=` | ❌ 恒空 |

> `channelCode = vvsqdh`（`aed/site` 返回），游客登录必须带。
> **v3** 的同名登录接口被 WAF 挡（`403 浏览器验证失败`），**v2 可用**；
> `fingerPrint` 服务端只当游客标识，任意稳定字符串都收（不必真算 SHA-256）。

---

## 四、匿名播放链路（已跑通到解密）

```
1. GET  /api/v2/home/public/aed/site?domain=o4wkawb.com   → channelCode
2. POST /api-user/v2/login/fingerprint {channel, fingerPrint}
        → {accessToken, refreshToken, accessTokenExpireAt}
3. GET  /api/v2/home/user/video/play/url?id=<vid>   (Authorization: Bearer)
        → {masterUrl, p480Url, p720Url}   相对路径
4. masterUrl  →  #EXTM3U + 720p/480p 两条变体
5. 变体        →  #EXT-X-KEY:...URI="/api/v2/home/public/video/long/hls/m3u8/<idCode>_key?cdnId=1",IV=0x…
                 分片是绝对签名地址 https://<cdn>/<时间戳>/<签名>/<bucket>/<路径>
6. key URI    →  16 字节 AES-128 密钥（200）
7. 分片        →  见下
```

### 分片的两种形态

| 形态 | URL | 实测 |
| :--- | :--- | :--- |
| 签名 | `https://<cdn>/<时间戳>/<签名>/<bucket>/<路径>` | **403 AccessDenied**（本机走代理出口时） |
| 未签名 | `https://<cdn>/<bucket>/<路径>` | **200/206**，AES-128 密文 |

用第 6 步拿到的密钥解未签名分片，首字节 `0x47`、64 KB 内 580 个同步字节 —— **明文 TS**。

所以：

- **数据面 100% 通**：匿名登录、清单、密钥、分片、解密全部拿到，`tools/vv_dl.py` 可整片下载；
- **播放器**：`play()` 返回的是签名清单（和站方播放器一致）。签名分片在我这条代理出口被判
  `AccessDenied`，`yingxia check` 因此报 `[media] media URL returned HTTP 403`。
  国内住宅出口是否同样被拒未验证——如果浏览器里站方能播，映匣大概率也能播；
  播不了就用下载器。

---

## 五、插件实现

| 能力 | 做法 |
| :--- | :--- |
| `home` | 19 个分区（`type:id:序号` 作 `type_id`） |
| `homeVod` | 第一个分区（热门推荐），带解密封面 |
| `category` | 该分区的 10 条（上游 `video/list` 对匿名恒空，没有真翻页），带解密封面 |
| `detail` | `long/detail`，正文去掉 `.enc` 加密图，带解密封面 |
| `search` | `video/search`，6000+ 结果，按 `page` 翻，带解密封面 |
| `play` | 游客登录 → `play/url` → 返回签名 masterUrl；失败则回退到未签名 `{videoUrl}/{bucket}{href}` |

### 封面解密

上游 `thumb` 是 `*.jpg.enc`：AES-256-CBC，32 字节固定密钥写在前端 `chunk-BSlJWDa5.js`，
密文前 16 字节是 IV。插件用 `req(url,{buffer:2})` 取 base64，调映匣 `nativeCrypto({op:'aes'})`
解成明文，返回 `data:image/jpeg;base64,...`。Node 与 QuickJS（iPhone/iPad/Apple TV）均实测 10/10 成功。
封面 URL 要带 CDN bucket：`{picUrl}/{bucket}{thumb}`（不带 bucket 返回 403）。

### 持久缓存（提速）

`local('vv', key)` 写带时间戳的 `{t,v}`，各缓存 TTL：

| key | TTL | 说明 |
| :--- | :--- | :--- |
| `home` | 15 分钟 | 19 个分区（约 160 KB），冷加载拉一次 |
| `cdn` | 6 小时 | 线路与 bucket |
| `channel` | 12 小时 | 渠道编码，省掉每次 play 的 `aed/site` |
| `token` | 25 分钟 | 游客 token，省掉重复登录 |
| `play_<id>` | 4 分钟 | 签名地址，短时间重复点播直接用 |
| `pic_<hash>` | 7 天 | 解密后的 data:image，避免重复下载解密 |

实测固定订阅地址连续两次 `homeVod`：冷 4.5 s / 12 请求 → 热 0.45 s / 0 请求（10 张封面全命中）。
`play` 首次 3 请求 5.9 s → 二次 0 请求 0.44 s。

`fingerPrint` 用随机串。
---

## 六、下载器（并发高速）

```bash
python tools/vv_dl.py 128123                     # 全片，默认 16 线程并发 → 128123.ts
python tools/vv_dl.py 128123 -j 32 -o out.ts     # 32 线程
python tools/vv_dl.py 128123 -n 3                # 自检前 3 段
python tools/vv_dl.py 128123 --proxy socks5h://127.0.0.1:10808
python tools/vv_dl.py 128123 --signed            # 强制先试签名地址（仅你的网络能给签名分片 200 时）
```

默认**直接用未签名分片**（跳过必然 403 的签名地址，省掉每段一次 403 往返），
16 线程并发拉取再用 key 解密拼接。实测 16 段 65.6 MB / 16 s（约 4 MB/s），首字节 `0x47`。
依赖：`requests` +（`cryptography` 或 `pycryptodome` 有其一即可）；走 socks 另需 `PySocks`。

转 mp4：`ffmpeg -i 128123.ts -c copy 128123.mp4`。

---

## 播放速度的根因（映匣内）

实测同一分片两种形态：

| 形态 | URL | 状态 | 速度 |
| :--- | :--- | :--- | :--- |
| 签名（播放器默认用） | `https://<cdn>/<时间戳>/<签名>/<bucket>/<路径>` | 403（0.5 KB 错误页） | ~0.7 KB/s ← “几 KB/s” |
| 未签名 | `https://<cdn>/<bucket>/<路径>` | 206 | ~1.5 MB/s |

签名地址绑定生成时的 CDN 出口，换 header/UA/Cookie 全部无效；映匣的 HLSProxy 只重试
502/503/504、只做 host 替换，不删路径段、不替换 key，且播放地址只接受 http(s)（data URI 被拒）。
因此**映匣内无法把签名分片改写成未签名**——这是 App 播放器的能力边界，不是插件缓存能解决的。

结论：列表/封面/启动已靠缓存提速；**视频数据面的速度取决于你的出口能否拿到签名分片**。
浏览器里能播说明你的网络能拿到签名分片；若映匣内只有几 KB/s，用上面的并发下载器最快。
---

## 七、油猴脚本对照

`pasted` 里那份 `Vv视频(Vvtv8) · 去广告 + 解锁超清画质`：

| 脚本能力 | 插件 |
| :--- | :--- |
| 拦广告位 / 清统计代码 | 不需要（插件不渲染页面） |
| 改写 `play/url` 的 `masterUrl` 到最高档 | 已等价实现（直接取 `masterUrl`，清单自带 720p/480p 两档） |
| 拼流时改写 `variant=` | 插件把清单原样交给播放器，由播放器按带宽选档 |
| 探测 `1080p/uhd` | 未做（清单只有 720p/480p） |
