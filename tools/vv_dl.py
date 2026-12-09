# -*- coding: utf-8 -*-
"""o4wkawb.com 匿名下载器：游客登录 → 签名清单取 key → 未签名分片 → AES 解密 → 合并 TS。

用法：
    python tools/vv_dl.py 128123                 # 全片
    python tools/vv_dl.py 128123 -n 5            # 只下前 5 段（自检）
    python tools/vv_dl.py 128123 -o out.ts --proxy socks5h://127.0.0.1:10808

为什么分片走未签名形态：
    签名清单里的分片是 https://<cdn>/<时间戳>/<签名>/<bucket>/<路径>，
    部分网络直连该形态会被 CDN 判 AccessDenied；去掉前两段变成
    https://<cdn>/<bucket>/<路径> 就能取到（AES-128 密文），
    再用签名清单里给出的 key 解密即为明文 TS。
"""
import argparse
import base64
import hashlib
import json
import os
import sys
import uuid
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
    s.headers.update({"User-Agent": UA, "Accept-Language": "zh-CN,zh;q=0.9"})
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


def api(s, path, params=None):
    r = s.get(BASE + path, params=params, timeout=25)
    return envelope(r.text)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("vid", help="视频 id（详情页 / 列表里的 vod_id）")
    ap.add_argument("-o", "--out", default=None)
    ap.add_argument("-n", "--segments", type=int, default=0, help="只下前 N 段，0=全部")
    ap.add_argument("--proxy", default=None)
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
    play = api(s, "/api/v2/home/user/video/play/url", {"id": a.vid})
    master = urljoin(BASE + "/", play["masterUrl"])
    print(f"[2] 签名清单 {master[:96]}…")

    mv = s.get(master, timeout=25).text
    variant = urljoin(master, [x.strip() for x in mv.splitlines()
                               if x.strip() and not x.startswith("#")][0])
    v = s.get(variant, timeout=25).text
    segs = [x.strip() for x in v.splitlines() if x.strip() and not x.startswith("#")]
    keyline = next(l for l in v.splitlines() if "EXT-X-KEY" in l)
    key = s.get(urljoin(variant, keyline.split('URI="')[1].split('"')[0]), timeout=25).content
    iv = bytes.fromhex(keyline.split("IV=0x")[1][:32]) if "IV=0x" in keyline else b"\0" * 16
    print(f"[3] 分片 {len(segs)} 段，key {key.hex()}")

    from Crypto.Cipher import AES

    out = a.out or f"{a.vid}.ts"
    todo = segs[: a.segments] if a.segments else segs
    ok = 0
    with open(out, "wb") as fh:
        for i, seg in enumerate(todo, 1):
            sp = urlsplit(seg)
            parts = sp.path.lstrip("/").split("/")
            # <时间戳>/<签名>/<bucket>/<路径> → <bucket>/<路径>
            unsigned = f"{sp.scheme}://{sp.netloc}/" + "/".join(parts[2:])
            data = None
            for url in (seg, unsigned):
                try:
                    rr = s.get(url, headers={"Referer": BASE + "/"}, timeout=40)
                except Exception:
                    continue
                if rr.status_code in (200, 206) and len(rr.content) > 188:
                    data = rr.content
                    break
            if data is None:
                print(f"    [!] 第 {i} 段取不到")
                continue
            if a.keep_enc:
                fh.write(data)
            else:
                n = len(data) // 16 * 16
                fh.write(AES.new(key, AES.MODE_CBC, iv).decrypt(data[:n]))
            ok += 1
            if i % 50 == 0 or i == len(todo):
                print(f"    {i}/{len(todo)} 段")
    size = os.path.getsize(out)
    print(f"[4] 完成 {ok}/{len(todo)} 段，{size} 字节 → {out}")
    if not a.keep_enc:
        with open(out, "rb") as fh:
            head = fh.read(1)
        print(f"[5] 首字节 0x{head.hex()} {'（明文 TS，可用 ffmpeg 转 mp4）' if head == b'G' else '（异常）'}")


if __name__ == "__main__":
    sys.exit(main())
