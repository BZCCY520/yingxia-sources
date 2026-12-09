// 映匣 / TVBox 数据源 · o4wkawb.com（Vv视频 / Vvtv8）
//
// 站点结构（抓包 + 前端 bundle 还原）：
//   首页分区   GET /api/v2/home/public/video/home        → 19 个分区（hot/last/cate/label/series）
//   分类表     GET /api/v2/home/public/video/cate/list   → 18 个分类
//   详情       GET /api/v2/home/public/video/long/detail?id=
//   搜索       GET /api/v2/home/public/video/search?keyword=&type=1
//   CDN 线路   GET /api/v2/home/public/cdn/index         → {videoUrl, bucket, isDefault}
//
// 接口响应都是信封：{code, message, data, key}
//   data = base64url( XOR( 明文 JSON 的 UTF-8 字节, key 的 UTF-8 字节 循环 ) )
//
// 播放：列表/搜索条目里带 href，形如 /m3u8_video/go/20261209/50875/play.m3u8。
// 拼上「默认线路的 videoUrl + / + bucket」就是真实 m3u8，CDN 不鉴权：
//   https://<videoUrl>/<bucket>/m3u8_video/go/20261209/50875/play.m3u8
//
// 已知限制（实测）：
//   · 分片是 AES-128，清单里写的是 URI="${key}" 占位符，真实密钥只能由站方播放器
//     在登录态下从 /api/v2/home/user/... 取到；匿名访问能拿到清单，但分片解不开。
//   · 封面是 *.jpg.enc 加密图，匿名取到的是密文，故不返回 vod_pic。
//   · /api/v2/home/public/video/list 对匿名恒返回空；分类用首页分区代替（每区 10 条）。
//   · long/detail 不带 href，href 只在列表/搜索条目里，因此按 id 缓存一份映射。

const HOST = 'https://o4wkawb.com';
const UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const HEADERS = { 'User-Agent': UA, Referer: HOST + '/video', Accept: 'application/json' };

/* ------------------------------------------------------------------ */
/* 信封解码：base64url + 按 key 循环异或                               */
/* ------------------------------------------------------------------ */

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function b64urlBytes(s) {
    let str = String(s).replace(/-/g, '+').replace(/_/g, '/');
    while (str.length % 4) str += '=';
    const out = [];
    let buf = 0;
    let bits = 0;
    for (let i = 0; i < str.length; i++) {
        const ch = str.charAt(i);
        if (ch === '=') break;
        const v = B64.indexOf(ch);
        if (v < 0) continue;
        buf = (buf << 6) | v;
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            out.push((buf >> bits) & 0xff);
        }
    }
    return out;
}

function utf8Bytes(s) {
    const out = [];
    for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        if (c < 0x80) out.push(c);
        else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
        else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
    return out;
}

function xorBytes(bytes, key) {
    const kb = utf8Bytes(String(key));
    if (!kb.length) return bytes;
    const out = new Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) out[i] = bytes[i] ^ kb[i % kb.length];
    return out;
}

function bytesToText(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 8192) {
        bin += String.fromCharCode.apply(null, bytes.slice(i, i + 8192));
    }
    if (typeof TextDecoder === 'function') {
        const u8 = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i) & 0xff;
        return new TextDecoder('utf-8').decode(u8);
    }
    return decodeURIComponent(escape(bin));
}

/* ------------------------------------------------------------------ */
/* 请求                                                               */
/* ------------------------------------------------------------------ */

function buildUrl(path, params) {
    let url = HOST + path;
    if (params) {
        const qs = [];
        for (const k in params) {
            const v = params[k];
            if (v === undefined || v === null || v === '') continue;
            qs.push(encodeURIComponent(k) + '=' + encodeURIComponent(v));
        }
        if (qs.length) url += '?' + qs.join('&');
    }
    return url;
}

function api(path, params) {
    const res = req(buildUrl(path, params), { headers: HEADERS, timeout: 20000 });
    if (!res || res.code >= 400) throw new Error('HTTP ' + (res ? res.code : '?') + ' ' + path);
    const text = res.content || '';
    let j;
    try {
        j = JSON.parse(text);
    } catch (e) {
        throw new Error('非 JSON 响应: ' + String(text).slice(0, 60));
    }
    if (!j || typeof j !== 'object') throw new Error('空响应');
    if (typeof j.data === 'string' && typeof j.key === 'string' && j.key) {
        if (j.code !== 200) throw new Error(j.message || '接口错误 ' + j.code);
        return JSON.parse(bytesToText(xorBytes(b64urlBytes(j.data), j.key)));
    }
    if (j.code !== undefined && j.code !== 200) throw new Error(j.message || '接口错误 ' + j.code);
    return j;
}

function json(v) {
    return JSON.stringify(v);
}

/* ------------------------------------------------------------------ */
/* 数据映射                                                           */
/* ------------------------------------------------------------------ */

const HREF_CACHE = {};

function toItem(row) {
    if (!row || !row.id) return null;
    if (row.href) HREF_CACHE[String(row.id)] = String(row.href);

    const item = { vod_id: String(row.id), vod_name: String(row.title || '').trim() };
    const remarks = [];
    if (row.labelTitles) remarks.push(String(row.labelTitles));
    else if (row.classifyTitles) remarks.push(String(row.classifyTitles));
    if (row.point) remarks.push(row.point + '分');
    if (remarks.length) item.vod_remarks = remarks.join(' · ');
    return item;
}

function toList(rows) {
    const out = [];
    for (let i = 0; i < (rows || []).length; i++) {
        const it = toItem(rows[i]);
        if (it && it.vod_name) out.push(it);
    }
    return out;
}

/* ------------------------------------------------------------------ */
/* 首页分区                                                           */
/* ------------------------------------------------------------------ */

let SECTION_CACHE = null;

function sections() {
    if (SECTION_CACHE) return SECTION_CACHE;
    const data = api('/api/v2/home/public/video/home');
    const list = (data && data.list) || [];
    const out = [];
    for (let i = 0; i < list.length; i++) {
        const s = list[i];
        if (!s || !s.title) continue;
        toList(s.list || []); // 顺便把 href 收进缓存
        out.push({
            tid: String(s.type || 'cate') + ':' + String(s.id || 0) + ':' + String(i),
            name: String(s.title),
            rows: s.list || [],
        });
    }
    SECTION_CACHE = out;
    return out;
}

function findSection(tid) {
    const all = sections();
    for (let i = 0; i < all.length; i++) if (all[i].tid === tid) return all[i];
    return null;
}

/* ------------------------------------------------------------------ */
/* CDN 线路                                                           */
/* ------------------------------------------------------------------ */

let CDN_CACHE = null;

function defaultCdn() {
    if (CDN_CACHE) return CDN_CACHE;
    const data = api('/api/v2/home/public/cdn/index');
    const list = (data && data.list) || [];
    let pick = null;
    for (let i = 0; i < list.length; i++) {
        const c = list[i];
        if (!c || !c.videoUrl) continue;
        if (c.isDefault === true) {
            pick = c;
            break;
        }
        if (!pick) pick = c;
    }
    if (!pick) throw new Error('没有可用的视频线路');
    CDN_CACHE = {
        base: String(pick.videoUrl).replace(/\/+$/, ''),
        bucket: String(pick.bucket || '').replace(/^\/+|\/+$/g, ''),
    };
    return CDN_CACHE;
}

/* ------------------------------------------------------------------ */
/* 协议实现                                                           */
/* ------------------------------------------------------------------ */

async function init(ext) {}

async function home(filter) {
    const all = sections();
    const cls = [];
    for (let i = 0; i < all.length; i++) cls.push({ type_id: all[i].tid, type_name: all[i].name });
    return json({ class: cls, filters: {} });
}

async function homeVod() {
    const all = sections();
    return json({ list: toList(all.length ? all[0].rows : []) });
}

async function category(tid, pg, filter, extend) {
    const s = findSection(String(tid || ''));
    const list = toList(s ? s.rows : []);
    return json({ page: 1, pagecount: 1, limit: list.length, total: list.length, list: list });
}

async function detail(id) {
    const vodId = String(id).split('~')[0];
    const d = api('/api/v2/home/public/video/long/detail', { id: vodId });
    if (!d || !d.id) throw new Error('详情不可用: ' + vodId);

    const content = String(d.content || '')
        .replace(/<img[^>]*>/gi, '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/&nbsp;/g, ' ')
        .trim();

    const item = {
        vod_id: String(d.id),
        vod_name: String(d.title || '').trim(),
        vod_content: content,
        vod_play_from: 'Vv直链',
        vod_play_url: '正片$' + d.id + '~1',
    };
    if (d.classifyTitles) item.vod_class = String(d.classifyTitles);
    if (d.labelTitles) item.vod_remarks = String(d.labelTitles);
    return json({ list: [item] });
}

async function search(wd, quick, pg) {
    const kw = String(wd || '').trim();
    if (!kw) return json({ list: [] });
    const page = Math.max(1, Number(pg) || 1);
    const data = api('/api/v2/home/public/video/search', { keyword: kw, type: 1, page: page });
    const list = toList((data && data.list) || []);
    const total = Number(data && data.total) || 0;
    return json({
        page: page,
        pagecount: list.length && total > list.length ? 2 : 1,
        limit: list.length,
        total: total,
        list: list,
    });
}

async function play(flag, id, flags) {
    const vodId = String(id).split('~')[0];

    let href = HREF_CACHE[vodId];
    if (!href) {
        try {
            sections();
        } catch (e) {
            /* 忽略，继续兜底 */
        }
        href = HREF_CACHE[vodId];
    }
    if (!href) {
        try {
            const rel = api('/api/v2/home/public/video/related', { id: vodId });
            toList((rel && rel.list) || []);
        } catch (e) {
            /* 忽略 */
        }
        href = HREF_CACHE[vodId];
    }
    if (!href) throw new Error('拿不到该条目的播放地址（请先浏览列表再点播）');

    const cdn = defaultCdn();
    const tail = String(href).replace(/^\/+/, '');
    const url = cdn.base + '/' + (cdn.bucket ? cdn.bucket + '/' : '') + tail;

    return json({
        parse: 0,
        url: url,
        header: { 'User-Agent': UA, Referer: HOST + '/' },
    });
}

export default { init, home, homeVod, category, detail, search, play };
