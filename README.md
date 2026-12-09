# yingxia-sources

映匣 Yingxia（Apple TV / iPhone / iPad / Mac）的 TVBox 数据源插件集合。纯 JavaScript 单文件插件，无外部依赖，**不含任何代理配置**——直连即用。

## 订阅地址

```
https://raw.githubusercontent.com/BZCCY520/yingxia-sources/main/tvbox.json
```

映匣 → 设置 → 订阅 → 添加地址，粘贴上面这一行。添加后拉一次订阅，来源列表里会出现「探花视频」。

> 打不开 `raw.githubusercontent.com` 的话，把域名换成加速镜像即可（例如把 `raw.githubusercontent.com` 换成你自己的反代域名），路径部分保持不变。

## 仓库结构

```
tvbox.json        订阅入口：sites[] 里用 ./thdh.js 相对引用插件
thdh.js           插件：探花视频（kigr.thdh.cc，苹果CMS V10）
docs/thdh.md      该插件的完整说明：原理、能力矩阵、验证结果、已知限制
```

`api` 用的是相对路径 `./thdh.js`，会按订阅地址所在目录解析。所以直接订阅 `tvbox.json` 就能拿到插件，不需要额外配置；fork 到自己的仓库也不用改任何内容。

## 包含的来源

| key | 名称 | 站点 | 说明 |
| :--- | :--- | :--- | :--- |
| `thdh` | 探花视频 | `kigr.thdh.cc` | 苹果CMS V10。会员内容通过封面 CDN 同目录的 m3u8 直链播放，不走被门禁拦死的播放页 |

能力：首页分类、最新更新、分类翻页（真实页数）、详情与选集、关键词搜索、HLS 播放。
详见 [docs/thdh.md](docs/thdh.md)。

## 自测结果

用官方 `yingxia` CLI 0.2.0 跑过完整链路（home → category → detail → play → 真实媒体字节）：

```
yingxia lint tvbox.json                      ✓ 1 sources, no problems
yingxia check  tvbox.json                    PASS  7.8s · HLS playlist  1/1
yingxia check  tvbox.json --device iphone    PASS  6.3s · HLS playlist  1/1
yingxia check  tvbox.json --device tv        PASS  5.6s · HLS playlist  1/1
```

## 更新

插件有新版本时直接提交到 `main`，映匣重新拉取订阅即可生效。相对路径不变，订阅地址永远不用改。

## 许可

插件代码为本仓库原创，随仓库发布。所指向的站点内容与版权归各站点所有，本仓库只提供数据访问适配，不托管任何媒体文件。
