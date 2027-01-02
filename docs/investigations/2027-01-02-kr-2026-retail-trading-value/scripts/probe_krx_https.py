#!/usr/bin/env python3
"""Probe KRX data.krx.co.kr over HTTPS for:
1. MDCSTAT02401 (투자자별 순매수상위종목 / 거래실적): STK, KSQ, ALL, ETF; full year 20260101..20261230
2. MDCSTAT01501 (전종목 시세 — 2026-12-30 exact market cap!)
3. MDCSTAT04301 (ETF 전종목 시세 — 2026-12-30 exact ETF AUM / 기초지수!)
4. MDCSTAT04801 / MDCSTAT04901 (ETF 투자자별 거래실적!)
"""
from __future__ import annotations

import json
import os
import socket
import sys
import urllib.error
import urllib.parse
import urllib.request

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36"
URL = "https://data.krx.co.kr/comm/bldAttendant/getJsonData.cmd"
REF = "https://data.krx.co.kr/contents/MDC/MDI/outerLoader/index.cmd?screenId=MDCSTAT024"


def post_krx(form: dict) -> tuple[int, dict | str]:
    body = urllib.parse.urlencode(form).encode("ascii")
    req = urllib.request.Request(
        URL,
        data=body,
        headers={
            "User-Agent": UA,
            "Referer": REF,
            "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
            "Accept": "application/json, text/javascript, */*; q=0.01",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            raw = resp.read()
            st = resp.status
    except urllib.error.HTTPError as err:
        raw = err.read() or b""
        st = err.code
    try:
        return st, json.loads(raw)
    except Exception:
        return st, raw[:200].decode("utf-8", "replace")


def main() -> None:
    socket.getaddrinfo("data.krx.co.kr", 443)
    out_dir = sys.argv[1]
    os.makedirs(out_dir, exist_ok=True)

    tests = [
        ("mdc02401_STK_2026full", {
            "bld": "dbms/MDC/STAT/standard/MDCSTAT02401", "locale": "ko_KR",
            "mktId": "STK", "invstTpCd": "8000", "strtDd": "20260101", "endDd": "20261230",
            "share": "1", "money": "1", "csvxls_isNo": "false",
        }),
        ("mdc02401_KSQ_2026full", {
            "bld": "dbms/MDC/STAT/standard/MDCSTAT02401", "locale": "ko_KR",
            "mktId": "KSQ", "invstTpCd": "8000", "strtDd": "20260101", "endDd": "20261230",
            "share": "1", "money": "1", "csvxls_isNo": "false",
        }),
        ("mdc02401_ETF_2026full", {
            "bld": "dbms/MDC/STAT/standard/MDCSTAT02401", "locale": "ko_KR",
            "mktId": "ETF", "invstTpCd": "8000", "strtDd": "20260101", "endDd": "20261230",
            "share": "1", "money": "1", "csvxls_isNo": "false",
        }),
        ("mdc01501_ALL_20261230", {
            "bld": "dbms/MDC/STAT/standard/MDCSTAT01501", "locale": "ko_KR",
            "mktId": "ALL", "trdDd": "20261230",
            "share": "1", "money": "1", "csvxls_isNo": "false",
        }),
        ("mdc04301_ETF_20261230", {
            "bld": "dbms/MDC/STAT/standard/MDCSTAT04301", "locale": "ko_KR",
            "trdDd": "20261230", "share": "1", "money": "1", "csvxls_isNo": "false",
        }),
        ("mdc04901_ETF_inv_2026", {
            "bld": "dbms/MDC/STAT/standard/MDCSTAT04901", "locale": "ko_KR",
            "invstTpCd": "8000", "strtDd": "20260101", "endDd": "20261230",
            "share": "1", "money": "1", "csvxls_isNo": "false",
        }),
    ]

    for label, form in tests:
        st, res = post_krx(form)
        if isinstance(res, dict):
            key = next((k for k in ("output", "OutBlock_1", "block1") if isinstance(res.get(k), list)), None)
            rows = res.get(key, []) if key else []
            print(f"{label:26s}: HTTP {st}, keys={list(res.keys())}, rows={len(rows)}")
            if rows:
                print("  sample[0]:", rows[0])
                # Save full json for inspection
                with open(os.path.join(out_dir, f"{label}.json"), "w", encoding="utf-8") as fh:
                    json.dump(res, fh, ensure_ascii=False)
        else:
            print(f"{label:26s}: HTTP {st}, text={res!r}")


if __name__ == "__main__":
    main()
