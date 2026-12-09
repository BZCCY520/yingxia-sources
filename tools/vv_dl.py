# -*- coding: utf-8 -*-
"""o4wkawb.com 匿名并发下载器：游客登录 → 签名清单取 key → 未签名分片 → AES 解密 → 合并 TS。

用法：
    python tools/vv_dl.py 128123                 # 全片，自动并发（默认 16 线程）
    python tools/vv_dl.py 128123 -n 5            # 只下前 5 段（自检）
    python tools/vv_dl.py 128123 -j 32 -o out.ts # 32 线程并发
    python tools/vv_dl.py 128123 -o out.ts --proxy socks5h://127.0.0.1:10808

为什么默认走未签名分片：
    签名清单里的分片是 https://<cdn>/<时间戳>/<签名>/<bucket>/<路径>，
    很多网络直连该形态会被 CDN 判 403（只有 0.5 KB 错误页，表现为“几 KB/s”）。
    去掉前两段变成 https://<cdn>/<bucket>/<路径> 就是 206、通常上百 KB/s~数 MB/s，
    仍是 AES-128 密文，用清单给的 key 解密即明文 TS。
    --signed 可强制先试签名地址（你的网络能给签名分片 200 时才有用）。

依赖：requests、pycryptodome。并发用标准库 concurrent.futures。
"""
import argparse
import base64
import hashlib
import json
import os
import sys
import uuid
from concurrent.futures import ThreadPoolExecutor, as_completed
from urllib.parse import urljoin, urlsplit

import requests
from urllib3.exceptions import InsecureRequestWarning

requests.packages.urllib3.disable_warnings(InsecureRequestWarning)

BASE = "https://o4wkawb.com"
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")

def make_session(proxy):
    s = requests.Session()
    s.verify = False
    s.headers.update({"User-Agent": UA, "Accept": "application/json",
                      "Accept-Language": "zh-CN,zh;q=0.9",
                      "Referer": BASE + "/video"})
    if proxy:
        s.proxies = {"http": proxy, "https": proxy}
    return s


def envelope(text):
    """{code,data,key} → 明文对象；data = b64url(XOR(明文, key))"""
    j = json.loads(text)
    if not isinstance(j, dict):
        return None
    if isinstance(j.get("data"), str) and j.get("key"):
        if j.get("code") != 200:
            raise RuntimeError(j.get("message") or f"code={j.get('code')}")
        raw = j["data"].replace("-", "+").replace("_", "/")
        raw += "=" * (-len(raw) % 4)
        b = base64.b64decode(raw)
        kb = j["key"].encode()
        return json.loads(bytes(c ^ kb[i % len(kb)] for i, c in enumerate(b)).decode())
    if j.get("code") not in (None, 200):
        raise RuntimeError(j.get("message") or f"code={j.get('code')}")
    return j.get("data", j)

def api(s, path, params=None, headers=None):
    r = s.get(BASE + path, params=params, headers=headers or {}, timeout=25)
    return envelope(r.text)


def unsigned_of(seg):
    """签名分片 → 未签名分片：<时间戳>/<签名>/<bucket>/<路径> → <bucket>/<路径>"""
    sp = urlsplit(seg)
    parts = sp.path.lstrip("/").split("/")
    return f"{sp.scheme}://{sp.netloc}/" + "/".join(parts[2:])


def fetch_one(s, idx, seg, unsigned_urls, decrypt, use_signed, retries=3):
    """取一段并解密，返回 (idx, bytes) 或 (idx, None)。"""
    # 候选顺序：默认未签名优先（快），--signed 时签名优先
    candidates = ([seg] + [unsigned_urls[idx]] if use_signed
                  else [unsigned_urls[idx], seg])
    data = None
    for url in candidates:
        for attempt in range(retries):
            try:
                # 每个线程复用传入 session 的连接池即可（requests.Session 线程取用需谨慎，
                # 这里用独立临时会话头，连接仍由底层控制）。
                rr = s.get(url, headers={"Referer": BASE + "/", "User-Agent": UA},
                           timeout=45)
                if rr.status_code in (200, 206) and len(rr.content) > 188:
                    data = rr.content
                    break
            except Exception:
                pass
        if data is not None:
            break
    if data is None:
        return idx, None
    try:
        plain = decrypt(data)
    except Exception:
        plain = data
    return idx, plain


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("vid", help="视频 id（详情页 / 列表里的 vod_id）")
    ap.add_argument("-o", "--out", default=None)
    ap.add_argument("-n", "--segments", type=int, default=0, help="只下前 N 段，0=全部")
    ap.add_argument("-j", "--jobs", type=int, default=16, help="并发线程数（默认 16）")
    ap.add_argument("--proxy", default=None)
    ap.add_argument("--signed", action="store_true",
                    help="优先尝试签名地址（默认直接用更快的未签名地址）")
    ap.add_argument("--keep-enc", action="store_true", help="保留未解密的原始分片")
    a = ap.parse_args()

    s = make_session(a.proxy)

    conf = api(s, "/api/v2/home/public/aed/site", {"domain": "o4wkawb.com"})
    channel = conf.get("channelCode")
    fp = "fp-" + hashlib.sha256(str(uuid.uuid4()).encode()).hexdigest()[:16]
    r = s.post(BASE + "/api-user/v2/login/fingerprint",
               json={"channel": channel, "fingerPrint": fp},
               headers={"Origin": BASE, "Referer": BASE + "/video"}, timeout=25)
    tok = envelope(r.text)["accessToken"]
    print(f"[1] 游客登录 OK（channel={channel}）")

    auth = {"Authorization": "Bearer " + tok, "Origin": BASE, "Referer": BASE + "/video"}
    play = api(s, "/api/v2/home/user/video/play/url", {"id": a.vid}, headers=auth)
    master = urljoin(BASE + "/", play["masterUrl"])
    print(f"[2] 签名清单 OK")

    mv = s.get(master, headers={"Referer": BASE + "/"}, timeout=25).text
    variant = urljoin(master, [x.strip() for x in mv.splitlines()
                               if x.strip() and not x.startswith("#")][0])
    v = s.get(variant, headers={"Referer": BASE + "/"}, timeout=25).text
    segs = [x.strip() for x in v.splitlines() if x.strip() and not x.startswith("#")]
    keyline = next(l for l in v.splitlines() if "EXT-X-KEY" in l)
    key = s.get(urljoin(variant, keyline.split('URI="')[1].split('"')[0]), timeout=25).content
    iv = bytes.fromhex(keyline.split("IV=0x")[1][:32]) if "IV=0x" in keyline else b"\0" * 16
    print(f"[3] 分片 {len(segs)} 段，key {key.hex()}，并发 {a.jobs} 线程")

    def cipher_factory():
        """返回一次性 CBC 解密器；cryptography / pycryptodome 有其一即可。"""
        try:
            from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
            return Cipher(algorithms.AES(key), modes.CBC(iv)).decryptor()
        except ImportError:
            from Crypto.Cipher import AES
            return AES.new(key, AES.MODE_CBC, iv)

    def decrypt(data):
        n = len(data) // 16 * 16
        d = cipher_factory()
        try:
            return d.update(data[:n]) + d.finalize()
        except Exception:
            # pycryptodome 的 decryptor 无 finalize()
            return d.decrypt(data[:n])

    unsigned_urls = [unsigned_of(x) for x in segs]
    todo_idx = list(range(len(segs)))
    if a.segments:
        todo_idx = todo_idx[: a.segments]

    results = [None] * len(segs)
    done = 0
    total = len(todo_idx)
    jobs = max(1, min(a.jobs, 64))
    # 每个线程一个独立 session，避免共享连接池的线程安全问题
    sessions = [make_session(a.proxy) for _ in range(jobs)]
    with ThreadPoolExecutor(max_workers=jobs) as pool:
        futures = {}
        for slot, idx in enumerate(todo_idx):
            sess = sessions[slot % jobs]
            f = pool.submit(fetch_one, sess, idx, segs[idx], unsigned_urls,
                            decrypt, a.signed)
            futures[f] = idx
        for f in as_completed(futures):
            idx, data = f.result()
            results[idx] = data
            done += 1
            if done % 20 == 0 or done == total:
                got = sum(1 for i in todo_idx if results[i])
                print(f"    进度 {done}/{total}（成功 {got}）")

    out = a.out or f"{a.vid}.ts"
    ok = 0
    with open(out, "wb") as fh:
        for idx in todo_idx:
            data = results[idx]
            if not data:
                continue
            fh.write(data)
            ok += 1
    size = os.path.getsize(out)
    print(f"[4] 完成 {ok}/{total} 段，{size / 1024 / 1024:.1f} MB → {out}")
    if not a.keep_enc and ok:
        with open(out, "rb") as fh:
            head = fh.read(1)
        print(f"[5] 首字节 0x{head.hex()} {'（明文 TS，可 ffmpeg -i 转 mp4）' if head == b'G' else '（异常）'}")


if __name__ == "__main__":
    sys.exit(main())
