// 探花视频 (kigr.thdh.cc) — 映匣 / TVBox JavaScript 数据源
//
// 站点：苹果CMS V10（mxprocms 主题）。播放页对非 VIP 直接跳「请升级会员」，
// 页面里连 player_aaaa 都不下发，所以本插件不走播放页，而是按站点自己的
// 存储布局直接取片源：封面图与视频在同一个 CDN 目录里
//
//   https://<cdn>/<YYYYMMDD>/<8位hash>/1.jpg                  ← 列表页 data-original
//   https://<cdn>/<YYYYMMDD>/<8位hash>/index.m3u8             ← master
//   https://<cdn>/<YYYYMMDD>/<8位hash>/2000kb/hls/index.m3u8  ← 媒体清单（AES-128）
//
// CDN 无鉴权，拿到 m3u8 即可播放。
//
// 两道防错：
//   1) 详情页还有 11 张「相关推荐」封面，只认 module-info-poster 里本片那张；
//   2) 上游把部分旧条目的清单重写成了同一个目录，play() 会校验首个分片是否
//      落在本片自己的 /日期/hash/ 目录下，不匹配就报「片源不可用」，不播错片。
//
// 运行环境：映匣在 Mac 用 Node，在 iPhone/iPad/Apple TV 用 QuickJS。
// 只用 prelude 提供的 req()，不依赖 require / process / Intl。

const HOST = 'https://kigr.thdh.cc';
const UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const HEADERS = { 'User-Agent': UA, Referer: HOST + '/', 'Accept-Language': 'zh-CN,zh;q=0.9' };

/* ------------------------------------------------------------------ */
/* 基础工具                                                           */
/* ------------------------------------------------------------------ */

function json(value) {
    return JSON.stringify(value);
}

function get(url, extra) {
    const headers = Object.assign({}, HEADERS, extra || {});
    const res = req(url, { headers: headers, timeout: 20000 });
    if (!res || res.code >= 400 || !res.content) {
        throw new Error('HTTP ' + (res ? res.code : 'no response') + ' ' + url);
    }
    return res.content;
}

function text(url, extra) {
    try {
        return get(url, extra);
    } catch (e) {
        return '';
    }
}

function unesc(s) {
    if (!s) return '';
    return String(s)
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&nbsp;/g, ' ')
        .replace(/&#(\d+);/g, function (m, d) {
            return String.fromCharCode(Number(d));
        });
}

function stripTags(s) {
    if (!s) return '';
    return unesc(String(s).replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')).trim();
}

function pick(re, s, group) {
    const m = re.exec(s || '');
    return m ? unesc(m[group || 1]) : '';
}

/* ------------------------------------------------------------------ */
/* 列表解析                                                           */
/* ------------------------------------------------------------------ */

// <a href="/index.php/vod/play/id/212663/sid/1/nid/1.html" title="…"
//    class="module-poster-item module-item">
//   <div class="module-item-note th-vip">VIP</div>
//   <img class="lazy lazyload" data-original="https://cdn/20261207/gIKxFW1y/1.jpg" …>
//   <span class="th-dur">00:00:10</span>
//   <div class="module-poster-item-title">…</div>
//   <div class="th-card-meta">739 次观看</div>
// </a>
const ITEM_RE =
    /<a href="([^"]+)"\s+title="([^"]*)"\s+class="module-poster-item module-item">([\s\S]*?)<\/a>/g;

function parseList(html) {
    const list = [];
    const seen = {};
    if (!html) return list;
    let m;
    ITEM_RE.lastIndex = 0;
    while ((m = ITEM_RE.exec(html)) !== null) {
        const href = m[1];
        const title = unesc(m[2]).trim();
        const body = m[3];
        const id = pick(/\/(?:vod\/play|vod\/detail)\/id\/(\d+)/, href);
        if (!id || !title || seen[id]) continue;
        seen[id] = 1;

        const pic =
            pick(/data-original="([^"]+)"/, body) || pick(/<img[^>]+src="([^"]+)"/, body);
        const dur = pick(/class="th-dur">([^<]*)</, body);
        const meta = pick(/class="th-card-meta">([^<]*)</, body);
        const vip = /th-vip/.test(body);

        const remarks = [];
        if (dur) remarks.push(dur);
        if (vip) remarks.push('VIP');
        if (meta) remarks.push(meta);

        list.push({
            vod_id: id,
            vod_name: title,
            vod_pic: pic,
            vod_remarks: remarks.join(' · '),
        });
    }
    return list;
}

function pageCount(html) {
    let max = 1;
    const re = /\/page\/(\d+)\.html/g;
    let m;
    while ((m = re.exec(html || '')) !== null) {
        const n = Number(m[1]);
        if (n > max) max = n;
    }
    return max;
}

/* ------------------------------------------------------------------ */
/* 片源解析                                                           */
/* ------------------------------------------------------------------ */

// 只认「外站 CDN + /YYYYMMDD/8位hash/ + 1.jpg」这种封面，站内占位图不算。
const CDN_RE =
    /https?:\/\/([a-z0-9.-]+)(\/(\d{8})\/([A-Za-z0-9]{8})\/)1\.(?:jpg|jpeg|png|webp)/gi;

// 详情页里除了本片封面，还有「相关推荐」的一批封面（可能是别的 CDN）。
// 只能认 module-info-poster 里那一张，否则会解析到别的片。
function mainPoster(html) {
    const s = String(html || '');
    const i = s.indexOf('module-info-poster');
    const scope = i >= 0 ? s.slice(i, i + 1600) : s;
    return pick(/data-original="([^"]+)"/, scope);
}

function dirFromUrl(url) {
    CDN_RE.lastIndex = 0;
    const m = CDN_RE.exec(url || '');
    return m ? { host: m[1], mid: m[2] } : null;
}

function ownDirs(html) {
    const own = dirFromUrl(mainPoster(html));
    if (own) return [own];

    // 兜底：全页扫一遍（只在详情页结构变化时用到）
    const dirs = [];
    const seen = {};
    let m;
    CDN_RE.lastIndex = 0;
    while ((m = CDN_RE.exec(String(html || ''))) !== null) {
        const key = m[1] + m[2];
        if (seen[key]) continue;
        seen[key] = 1;
        dirs.push({ host: m[1], mid: m[2] });
    }
    return dirs;
}

function resolveUrl(base, rel) {
    if (/^https?:\/\//i.test(rel)) return rel;
    const origin = /^(https?:\/\/[^/]+)/.exec(base);
    const root = origin ? origin[1] : '';
    if (rel.charAt(0) === '/') return root + rel;
    const cut = base.lastIndexOf('/');
    return base.slice(0, cut + 1) + rel;
}

function firstSegment(playlist, base) {
    const lines = String(playlist || '').split('\n');
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line || line.charAt(0) === '#') continue;
        return resolveUrl(base, line);
    }
    return '';
}

// 返回 { url } 或 { error }
function resolveSource(dir) {
    const masterUrl = 'https://' + dir.host + dir.mid + 'index.m3u8';
    const master = text(masterUrl);
    if (!master || master.indexOf('#EXTM3U') < 0) return { error: 'no m3u8' };

    // master → 第一个 variant
    let variantUrl = masterUrl;
    const lines = master.split('\n');
    for (let i = 0; i < lines.length; i++) {
        if (lines[i].indexOf('#EXT-X-STREAM-INF') === 0) {
            for (let j = i + 1; j < lines.length; j++) {
                const line = lines[j].trim();
                if (!line || line.charAt(0) === '#') continue;
                variantUrl = resolveUrl(masterUrl, line);
                break;
            }
            break;
        }
    }

    const variant = text(variantUrl);
    if (!variant || variant.indexOf('#EXTINF') < 0) return { error: 'no variant' };

    const seg = firstSegment(variant, variantUrl);
    if (!seg) return { error: 'no segment' };

    // 一致性校验：分片必须落在本片自己的 /日期/hash/ 目录下。
    if (seg.indexOf(dir.mid) < 0) return { error: 'stale source' };

    return { url: masterUrl, variant: variantUrl, segment: seg };
}

/* ------------------------------------------------------------------ */
/* 协议实现                                                           */
/* ------------------------------------------------------------------ */

async function init(ext) {}

async function home(filter) {
    return json({
        class: [
            { type_id: '34', type_name: '精品国产' },
            { type_id: '35', type_name: '精品日韩' },
            { type_id: '36', type_name: '精品综合' },
            { type_id: 'new', type_name: '今日更新' },
            { type_id: 'hot', type_name: '热榜' },
        ],
        filters: {},
    });
}

async function homeVod() {
    const list = parseList(text(HOST + '/index.php/label/new.html'));
    return json({ list: list.slice(0, 30) });
}

async function category(tid, pg, filter, extend) {
    const page = Math.max(1, Number(pg) || 1);
    let url;
    if (tid === 'new') url = HOST + '/index.php/label/new.html';
    else if (tid === 'hot') url = HOST + '/index.php/label/hot.html';
    else
        url =
            HOST +
            '/index.php/vod/show/id/' +
            encodeURIComponent(tid) +
            '/page/' +
            page +
            '.html';

    const html = text(url);
    const list = parseList(html);
    return json({
        page: page,
        pagecount: pageCount(html),
        limit: list.length,
        total: 0,
        list: list,
    });
}

async function detail(id) {
    const vodId = String(id).split('~')[0];
    const html = text(HOST + '/index.php/vod/detail/id/' + vodId + '.html');
    if (!html) throw new Error('详情页不可用: ' + vodId);

    const name =
        pick(/<h1>([^<]*)<\/h1>/, html) ||
        pick(/<title>([^<]*)<\/title>/, html).split('详情介绍')[0];
    const content = stripTags(
        pick(/class="module-info-introduction-content">([\s\S]*?)<\/div>/, html)
    );

    // 选集：<a class="module-play-list-link" href="…/id/212635/sid/1/nid/1.html" …><span>第1集</span></a>
    const eps = [];
    const seenEp = {};
    const epRe = /<a class="module-play-list-link"\s+href="([^"]+)"[^>]*>\s*<span>([^<]*)<\/span>/g;
    let m;
    while ((m = epRe.exec(html)) !== null) {
        const href = m[1];
        const label = unesc(m[2]).trim() || '正片';
        const eid = pick(/\/id\/(\d+)\/sid\/(\d+)\/nid\/(\d+)/, href);
        const nid = pick(/\/id\/\d+\/sid\/\d+\/nid\/(\d+)/, href);
        const playId = (eid || vodId) + '~' + (nid || '1');
        if (seenEp[playId]) continue;
        seenEp[playId] = 1;
        eps.push(label + '$' + playId);
    }
    if (!eps.length) eps.push('正片$' + vodId + '~1');

    const year = pick(/\/year\/(\d{4})\.html/, html);
    const tags = [];
    const tagRe = /\/vod\/show\/class\/[^"]+"[^>]*>([^<]{1,16})<\/a>/g;
    let t;
    while ((t = tagRe.exec(html)) !== null) {
        const name2 = unesc(t[1]).trim();
        if (name2 && tags.indexOf(name2) < 0) tags.push(name2);
    }

    const item = {
        vod_id: vodId,
        vod_name: name.trim(),
        vod_pic: mainPoster(html),
        vod_content: content,
        vod_play_from: '映匣直链',
        vod_play_url: eps.join('#'),
    };
    if (year) item.vod_year = year;
    if (tags.length) item.vod_class = tags.join(',');

    return json({ list: [item] });
}

async function search(wd, quick, pg) {
    const page = Math.max(1, Number(pg) || 1);
    const kw = encodeURIComponent(String(wd || '').trim());
    if (!kw) return json({ list: [] });
    const url = HOST + '/index.php/vod/search/wd/' + kw + '/page/' + page + '.html';
    const html = text(url);
    const list = parseList(html);
    return json({
        page: page,
        pagecount: pageCount(html),
        limit: list.length,
        total: 0,
        list: list,
    });
}

async function play(flag, id, flags) {
    const vodId = String(id).split('~')[0];
    const html = text(HOST + '/index.php/vod/detail/id/' + vodId + '.html');
    if (!html) throw new Error('详情页不可用: ' + vodId);

    const dirs = ownDirs(html);
    if (!dirs.length) throw new Error('该条目没有可用的片源目录');

    let last = '';
    for (let i = 0; i < dirs.length; i++) {
        const got = resolveSource(dirs[i]);
        if (got.url) {
            return json({
                parse: 0,
                url: got.url,
                header: { 'User-Agent': UA, Referer: HOST + '/' },
            });
        }
        last = got.error;
    }
    throw new Error('片源不可用（' + last + '）');
}

export default { init, home, homeVod, category, detail, search, play };
