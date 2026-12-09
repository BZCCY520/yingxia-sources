// 映匣 / TVBox 数据源 · o4wkawb.com（Vv视频 / Vvtv8）
//
// 站点结构（抓包 + 前端 bundle 还原）：
//   首页分区   GET /api/v2/home/public/video/home        → 19 个分区（hot/last/cate/label/series）
//   分类表     GET /api/v2/home/public/video/cate/list   → 18 个分类
//   详情       GET /api/v2/home/public/video/long/detail?id=
//   搜索       GET /api/v2/home/public/video/search?keyword=&type=1
//   CDN 线路   GET /api/v2/home/public/cdn/index         → {videoUrl, picUrl, bucket, isDefault}
//
// 接口响应都是信封：{code, message, data, key}
//   data = base64url( XOR( 明文 JSON 的 UTF-8 字节, key 的 UTF-8 字节循环 ) )
//
// 封面：上游 thumb 是 *.jpg.enc，AES-256-CBC 加密：
//   key = 前端 bundle 内固定 32 字节串，密文前 16 字节是 IV，其余是密文。
//   插件下载后解成 data:image/jpeg;base64 直接交给映匣显示。
//
// 缓存：home / cdn / channel / token / play / 封面 全部写 local('vv', ...)，带 TTL。
//   冷启动一次拉全部分区（约 160 KB），之后命中缓存，列表与封面秒开。
//
// 播放：列表条目 href → 默认线路拼出未签名 m3u8；登录后 play/url 给签名清单。
//   签名地址在部分出口被拒时自动回退未签名直链。

const HOST = 'https://o4wkawb.com';
const UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const HEADERS = { 'User-Agent': UA, Referer: HOST + '/video', Accept: 'application/json' };

// 前端 chunk-BSlJWDa5.js 里的封面 AES-256-CBC 密钥（32 字节）
const IMG_KEY = 'H0Z%7n#k$H8*M7xSE^N@8xXZPG*RZ&wY';

// 缓存有效期（毫秒）
const HOME_TTL = 15 * 60 * 1000;       // 首页分区：15 分钟
const CDN_TTL = 6 * 60 * 60 * 1000;    // CDN 线路：6 小时
const CHANNEL_TTL = 12 * 60 * 60 * 1000; // 渠道编码：12 小时
const TOKEN_TTL = 25 * 60 * 1000;      // 游客 token：25 分钟
const PLAY_TTL = 4 * 60 * 1000;        // 播放签名地址的短缓存
const PIC_TTL = 7 * 24 * 60 * 60 * 1000; // 封面：7 天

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
/* 持久缓存（local）                                                   */
/* ------------------------------------------------------------------ */

function storeRawGet(k) {
    try {
        if (typeof local !== 'undefined' && local && local.get) {
            const v = local.get('vv', k);
            return typeof v === 'string' && v ? v : null;
        }
    } catch (e) { /* 忽略 */ }
    return null;
}

function storeRawSet(k, v) {
    try {
        if (typeof local !== 'undefined' && local && local.set) local.set('vv', k, String(v));
    } catch (e) { /* 忽略 */ }
}

function cacheGet(key, ttl) {
    const raw = storeRawGet(key);
    if (!raw) return null;
    if (ttl <= 0) return raw;
    try {
        const o = JSON.parse(raw);
        if (!o || typeof o !== 'object' || !o.t) return null;
        if (Date.now() - Number(o.t) > ttl) return null;
        return o.v;
    } catch (e) {
        return null;
    }
}

function cacheSet(key, value) {
    try {
        storeRawSet(key, JSON.stringify({ t: Date.now(), v: value }));
    } catch (e) { /* 忽略 */ }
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
/* 封面：AES-256-CBC 解密 → data:image                                */
/* ------------------------------------------------------------------ */

function shortHash(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul ? Math.imul(h, 16777619) : (h * 16777619) >>> 0;
    }
    return (h >>> 0).toString(16);
}

function sniffMime(bytes) {
    if (!bytes || bytes.length < 4) return '';
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'image/gif';
    if (bytes.length > 11 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp';
    return '';
}

function coverUrl(thumb) {
    if (!thumb) return '';
    const cdn = defaultCdn();
    const base = (cdn.pic || cdn.base).replace(/\/+$/, '');
    const t = String(thumb).replace(/^\/+/, '');
    // 线路地址已含 bucket 时不要重复拼接
    const pathOnly = base.replace(/^https?:\/\/[^/]*/, '');
    const firstSeg = pathOnly.split('/').filter(Boolean)[0] || '';
    if ((cdn.bucket && firstSeg === cdn.bucket) || (cdn.bucket && t.indexOf(cdn.bucket + '/') === 0)) {
        return base + '/' + t;
    }
    return base + '/' + (cdn.bucket ? cdn.bucket + '/' : '') + t;
}

function coverPic(thumb) {
    if (!thumb) return '';
    let url;
    try {
        url = coverUrl(thumb);
    } catch (e) {
        return '';
    }
    if (!url) return '';
    const ck = 'pic_' + shortHash(url);
    const hit = cacheGet(ck, PIC_TTL);
    if (hit) return hit;
    try {
        // buffer:2 → content 是 base64，避免 QuickJS 里逐字节解码开销
        const res = req(url, {
            headers: { 'User-Agent': UA, Referer: HOST + '/' },
            timeout: 12000,
            buffer: 2,
        });
        if (!res || res.code !== 200 || !res.content) return '';
        const raw = Buffer.from(String(res.content), 'base64');
        if (raw.length <= 32) return '';
        const ivHex = raw.subarray(0, 16).toString('hex');
        const dataHex = raw.subarray(16).toString('hex');
        const dec = nativeCrypto({
            op: 'aes',
            keyText: IMG_KEY,
            ivHex: ivHex,
            dataHex: dataHex,
            encrypt: false,
        });
        if (!dec || !dec.data) return '';
        const plain = Buffer.from(dec.data, 'base64');
        const mime = sniffMime(plain);
        if (!mime) return '';
        const dataUrl = 'data:' + mime + ';base64,' + dec.data;
        cacheSet(ck, dataUrl);
        return dataUrl;
    } catch (e) {
        return '';
    }
}

/* ------------------------------------------------------------------ */
/* 数据映射                                                           */
/* ------------------------------------------------------------------ */

const HREF_CACHE = {};

function toItem(row, withPic) {
    if (!row || !row.id) return null;
    if (row.href) HREF_CACHE[String(row.id)] = String(row.href);

    const item = { vod_id: String(row.id), vod_name: String(row.title || '').trim() };
    if (withPic) {
        const pic = coverPic(row.thumb);
        if (pic) item.vod_pic = pic;
    }
    const remarks = [];
    if (row.labelTitles) remarks.push(String(row.labelTitles));
    else if (row.classifyTitles) remarks.push(String(row.classifyTitles));
    if (row.point) remarks.push(row.point + '分');
    if (remarks.length) item.vod_remarks = remarks.join(' · ');
    return item;
}

function toList(rows, withPic) {
    const out = [];
    for (let i = 0; i < (rows || []).length; i++) {
        const it = toItem(rows[i], withPic);
        if (it && it.vod_name) out.push(it);
    }
    return out;
}

/* ------------------------------------------------------------------ */
/* 首页分区（持久缓存）                                               */
/* ------------------------------------------------------------------ */

function sections() {
    const hit = cacheGet('home', HOME_TTL);
    if (hit && hit.length) {
        // 恢复 href 映射
        for (let i = 0; i < hit.length; i++) toList(hit[i].rows, false);
        return hit;
    }
    const data = api('/api/v2/home/public/video/home');
    const list = (data && data.list) || [];
    const out = [];
    for (let i = 0; i < list.length; i++) {
        const s = list[i];
        if (!s || !s.title) continue;
        toList(s.list || [], false); // 只收 href，不解密封面
        out.push({
            tid: String(s.type || 'cate') + ':' + String(s.id || 0) + ':' + String(i),
            name: String(s.title),
            rows: s.list || [],
        });
    }
    if (out.length) cacheSet('home', out);
    return out;
}

function findSection(tid) {
    const all = sections();
    for (let i = 0; i < all.length; i++) if (all[i].tid === tid) return all[i];
    return null;
}

/* ------------------------------------------------------------------ */
/* CDN 线路（持久缓存）                                               */
/* ------------------------------------------------------------------ */

function defaultCdn() {
    const hit = cacheGet('cdn', CDN_TTL);
    if (hit && hit.base) return hit;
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
    const cdn = {
        base: String(pick.videoUrl).replace(/\/+$/, ''),
        pic: String(pick.picUrl || pick.videoUrl).replace(/\/+$/, ''),
        bucket: String(pick.bucket || '').replace(/^\/+|\/+$/g, ''),
    };
    cacheSet('cdn', cdn);
    return cdn;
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
    return json({ list: toList(all.length ? all[0].rows : [], true) });
}

async function category(tid, pg, filter, extend) {
    const s = findSection(String(tid || ''));
    const list = toList(s ? s.rows : [], true);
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
    const pic = coverPic(d.thumb);
    if (pic) item.vod_pic = pic;
    if (d.classifyTitles) item.vod_class = String(d.classifyTitles);
    if (d.labelTitles) item.vod_remarks = String(d.labelTitles);
    return json({ list: [item] });
}

async function search(wd, quick, pg) {
    const kw = String(wd || '').trim();
    if (!kw) return json({ list: [] });
    const page = Math.max(1, Number(pg) || 1);
    const data = api('/api/v2/home/public/video/search', { keyword: kw, type: 1, page: page });
    const list = toList((data && data.list) || [], true);
    const total = Number(data && data.total) || 0;
    return json({
        page: page,
        pagecount: list.length && total > list.length ? 2 : 1,
        limit: list.length,
        total: total,
        list: list,
    });
}

/* ------------------------------------------------------------------ */
/* 游客登录（匿名）→ 签名播放地址                                      */
/*                                                                     */
/* POST /api-user/v2/login/fingerprint {channel, fingerPrint}           */
/*   → {accessToken, refreshToken, accessTokenExpireAt}                 */
/* GET  /api/v2/home/user/video/play/url?id=  (Bearer)                  */
/*   → {masterUrl, p480Url, p720Url}  相对路径，签名清单                 */
/*                                                                     */
/* 注意：v3 的同名接口被 WAF 挡住（403 浏览器验证失败），v2 可用；         */
/* fingerPrint 服务端只当作游客标识，任意稳定字符串都收。                  */
/* ------------------------------------------------------------------ */

const TOKEN_KEY = 'token';
let TOKEN_MEM = null;
let CHANNEL = null;

function channelCode() {
    if (CHANNEL) return CHANNEL;
    const hit = cacheGet('channel', CHANNEL_TTL);
    if (hit) {
        CHANNEL = hit;
        return hit;
    }
    const conf = api('/api/v2/home/public/aed/site', { domain: 'o4wkawb.com' });
    CHANNEL = String((conf && conf.channelCode) || '');
    if (!CHANNEL) throw new Error('拿不到渠道编码');
    cacheSet('channel', CHANNEL);
    return CHANNEL;
}

function guestToken() {
    if (TOKEN_MEM) return TOKEN_MEM;
    const hit = cacheGet(TOKEN_KEY, TOKEN_TTL);
    if (hit && String(hit).length > 20) {
        TOKEN_MEM = hit;
        return hit;
    }
    const fp =
        'fp-' + Math.random().toString(16).slice(2, 10) + '-' + Date.now().toString(16);
    const url = HOST + '/api-user/v2/login/fingerprint';
    const res = req(url, {
        method: 'POST',
        headers: {
            'User-Agent': UA,
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Origin: HOST,
            Referer: HOST + '/video',
        },
        body: json({ channel: channelCode(), fingerPrint: fp }),
        timeout: 20000,
    });
    if (!res || res.code >= 400) throw new Error('游客登录失败 HTTP ' + (res ? res.code : '?'));
    let j;
    try {
        j = JSON.parse(res.content || '{}');
    } catch (e) {
        throw new Error('游客登录响应异常');
    }
    const data = j && typeof j.data === 'string' && j.key
        ? JSON.parse(bytesToText(xorBytes(b64urlBytes(j.data), j.key)))
        : j && j.data;
    const tok = data && (data.accessToken || data.token);
    if (!tok) throw new Error('游客登录没返回 token');
    TOKEN_MEM = tok;
    cacheSet(TOKEN_KEY, tok);
    return tok;
}

function signedPlayUrl(vodId) {
    const ck = 'play_' + vodId;
    const hit = cacheGet(ck, PLAY_TTL);
    if (hit) return hit;
    const tok = guestToken();
    const url = buildUrl('/api/v2/home/user/video/play/url', { id: vodId });
    const res = req(url, {
        headers: {
            'User-Agent': UA,
            Accept: 'application/json',
            Origin: HOST,
            Referer: HOST + '/video',
            Authorization: 'Bearer ' + tok,
        },
        timeout: 20000,
    });
    if (!res || res.code >= 400) throw new Error('play/url HTTP ' + (res ? res.code : '?'));
    let j;
    try {
        j = JSON.parse(res.content || '{}');
    } catch (e) {
        throw new Error('play/url 响应异常');
    }
    const obj = j && typeof j.data === 'string' && j.key
        ? JSON.parse(bytesToText(xorBytes(b64urlBytes(j.data), j.key)))
        : j && j.data;
    const m = obj && (obj.masterUrl || obj.p720Url || obj.p480Url);
    if (!m) throw new Error('play/url 没返回地址');
    const full = String(m).charAt(0) === '/' ? HOST + m : String(m);
    cacheSet(ck, full);
    return full;
}

async function play(flag, id, flags) {
    const vodId = String(id).split('~')[0];

    // 首选：游客登录 → 签名清单（清单里带真实 key URI）
    try {
        const url = signedPlayUrl(vodId);
        return json({
            parse: 0,
            url: url,
            header: { 'User-Agent': UA, Referer: HOST + '/' },
        });
    } catch (e) {
        /* 落回未签名直链 */
    }

    let href = HREF_CACHE[vodId];
    if (!href) {
        try {
            sections();
        } catch (e) {
            /* 忽略 */
        }
        href = HREF_CACHE[vodId];
    }
    if (!href) {
        try {
            const rel = api('/api/v2/home/public/video/related', { id: vodId });
            toList((rel && rel.list) || [], false);
        } catch (e) {
            /* 忽略 */
        }
        href = HREF_CACHE[vodId];
    }
    if (!href) throw new Error('拿不到该条目的播放地址（请先浏览列表再点播）');

    const cdn = defaultCdn();
    const tail = String(href).replace(/^\/+/, '');
    return json({
        parse: 0,
        url: cdn.base + '/' + (cdn.bucket ? cdn.bucket + '/' : '') + tail,
        header: { 'User-Agent': UA, Referer: HOST + '/' },
    });
}

export default { init, home, homeVod, category, detail, search, play };
