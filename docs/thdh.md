# 探花视频 · 映匣 / TVBox 数据源插件

把 `kigr.thdh.cc`（探花视频，苹果CMS V10）接进 **映匣 Yingxia**（Apple TV / iPhone / iPad / Mac 的 TVBox 播放器），
会员内容直接可播。

| 文件 | 作用 |
| :--- | :--- |
| `thdh.js` | 插件本体：TVBox JavaScript spider，单文件，无外部依赖 |
| `tvbox.json` | 订阅清单，指向 `./thdh.js`，导入映匣或喂给 `yingxia` CLI |

---

## 一、为什么能绕过 VIP

站点把「能不能播」判在 `vod/play` 控制器里，非 VIP 直接跳「您没有权限访问此数据，请升级会员」，
页面里连 `player_aaaa` 都不下发：

```
/index.php/vod/play/id/{id}/sid/1/nid/1.html   →  只有跳转提示，没有播放数据
/index.php/vod/free/...                        →  未登录提示注册，注册后仍提示升级会员
api.php/provide/vod/*                          →  closed（采集接口已关）
/index.php/api/vod/*                           →  404
```

但视频文件放在独立 CDN 上，**路径与封面图同目录**，且不做任何鉴权：

```
https://qfwyshwxsw.com/20261207/zB9CJPyf/1.jpg                  ← 列表页 data-original
https://qfwyshwxsw.com/20261207/zB9CJPyf/index.m3u8             ← master
https://qfwyshwxsw.com/20261207/zB9CJPyf/2000kb/hls/index.m3u8  ← 媒体清单（AES-128）
https://qfwyshwxsw.com/20261207/zB9CJPyf/2000kb/hls/key.key     ← 16 字节密钥，明文可取
```

插件在 `play()` 里按这个布局拼出 m3u8 直接交给播放器，宿主自己完成 AES-128 解密。

---

## 二、两道防错

**1. 只认本片封面**
详情页除本片封面外还有约 11 张「相关推荐」封面，分属不同 CDN。插件只取
`module-info-poster` 块里那张，避免解析到别的片。

**2. 分片归属校验**
上游把部分旧条目的播放列表重写成了同一个目录（十几个 id 的首片都是
`/20261119/eklZ2YH9/1000kb/hls/3XLFKSIJ.ts`）。插件校验首个分片是否落在本片自己的
`/日期/hash/` 目录下，不匹配就抛 `片源不可用（stale source）`，**宁可报错也不播错片**。

---

## 三、能力

| 能力 | 实现 |
| :--- | :--- |
| `home` | 5 个分类：精品国产(34)、精品日韩(35)、精品综合(36)、今日更新、热榜 |
| `homeVod` | `/index.php/label/new.html` 最新 30 条 |
| `category` | `/index.php/vod/show/id/{tid}/page/{pg}.html`，真实页数（tid=34 有 2284 页） |
| `detail` | 标题、封面、简介、年份、标签、选集 |
| `search` | `/index.php/vod/search/wd/{kw}/page/{pg}.html` |
| `play` | 封面 CDN → master → variant → 校验分片归属 → 返回 m3u8 |
| 列表字段 | 时长、VIP 角标、播放量（`vod_remarks`） |

---

## 四、安装

### 1. 导入订阅（推荐）

映匣 → 设置 → 订阅 → 添加地址，指向这份 `tvbox.json`（本地文件或局域网地址均可）。
用 `yingxia serve` 起开发服务器最省事：

```sh
cd yingxia-plugins/thdh
yingxia serve          # 终端会打印 http://<你的IP>:8686/tvbox.json
```

在映匣里添加该地址即可，改 `thdh.js` 保存后自动重载。

### 2. 单文件

把 `thdh.js` 放进订阅目录，sites 里写 `"api": "./thdh.js"`。

### 3. 已有订阅里追加

把 `tvbox.json` 里 `sites[0]` 这段拷进你自己的订阅，`api` 改成 `thdh.js` 的地址。

---

## 五、验证（yingxia CLI 0.2.0）

```
yingxia lint tvbox.json
✓ 1 sources, no problems

yingxia check tvbox.json --keyword 自拍
PASS 探花视频  javascript  7.8s · HLS playlist        1/1 sources passed

yingxia check tvbox.json --device iphone --keyword 自拍
PASS 探花视频  javascript  6.3s · HLS playlist        1/1 sources passed

yingxia check tvbox.json --device tv --keyword 自拍
PASS 探花视频  javascript  5.6s · HLS playlist        1/1 sources passed
```

三个运行面（Mac 的 Node 26、iPhone/iPad 的 QuickJS、Apple TV 的 QuickJS 128MB 堆）全过完整流程：
home → category → detail → play → 真实拉到媒体字节。

逐项抽查：

| id | 结果 |
| :--- | :--- |
| 212655 / 212648 / 212646 / 212642 | 各自独立 m3u8，播放通过 |
| 58248 / 160255（旧条目） | `片源不可用（stale source）`，不误播 |

---

## 六、已知限制

1. **旧条目不可播**：上游把 2025 年及更早的一批清单重写成了同一个目录，分片全部指向同一文件。
   这是源站数据损坏，插件按设计报错而不是播错片。
2. **一条记录 = 一个视频**：站点模型就是这样，插件不猜造季集，`vod_play_url` 里是站点给的真实分集标签。
3. **封面直链**：封面直接用 CDN 地址，没有防盗链；若某个 CDN 域名失效，列表里该条封面会空。
4. **火辣美图（art, id=63）未接入**：那是图片图集模型，与视频条目结构不同，未做半成品适配。
5. **网络**：站点对部分出口不可达，插件本身不做代理，需要宿主所在网络能访问 `kigr.thdh.cc` 与对应 CDN。

---

## 七、开发

```sh
yingxia run  tvbox.json thdh home
yingxia run  tvbox.json thdh category 34
yingxia run  tvbox.json thdh detail 212655
yingxia run  tvbox.json thdh play "212655~1" "映匣直链"
yingxia run  tvbox.json thdh search 自拍
yingxia lint tvbox.json
yingxia check tvbox.json --device iphone --output out/
```

如果本机要走代理，给 CLI 设 HTTP 代理（它读 `HTTPS_PROXY`），并放行回环地址：

```powershell
$env:HTTPS_PROXY='http://127.0.0.1:18080'
$env:HTTP_PROXY='http://127.0.0.1:18080'
$env:NODE_USE_ENV_PROXY='1'
$env:NO_PROXY='127.0.0.1,localhost,::1'
```

`play` 的 id 形如 `212655~1`：`~` 前是 vod id，`~` 后是站点分集号（nid）。当前站点一条记录只有一个片源，
两个字段在解析时等价。
