#!/usr/bin/env python3
"""Check KRX HTTPS endpoints for:
1. MDCSTAT01602 (주식 전종목 기간별 거래대금/거래량 2026-01-01..2026-12-30)
2. MDCSTAT04601 (ETF 전종목 기본정보 — 상장일, 기초지수, 운용사 등)
3. MDCSTAT04801 / MDCSTAT04902 (ETF 투자자별 종목조회 가능 여부)
4. MDCSTAT02401 with mktId=ALL vs STK+KSQ check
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
            raw, st = resp.read(), resp.status
    except urllib.error.HTTPError as err:
        raw, st = err.read() or b"", err.code
    try:
        return st, json.loads(raw)
    except Exception:
        return st, raw[:200].decode("utf-8", "replace")


def main() -> None:
    socket.getaddrinfo("data.krx.co.kr", 443)
    out_dir = sys.argv[1]
    os.makedirs(out_dir, exist_ok=True)

    tests = [
        ("mdc01602_STK_2026full", {
            "bld": "dbms/MDC/STAT/standard/MDCSTAT01602", "locale": "ko_KR",
            "mktId": "STK", "strtDd": "20260101", "endDd": "20261230",
            "adjStkPrc_check": "Y", "adjStkPrc": "2", "share": "1", "money": "1", "csvxls_isNo": "false",
        }),
        ("mdc01602_KSQ_2026full", {
            "bld": "dbms/MDC/STAT/standard/MDCSTAT01602", "locale": "ko_KR",
            "mktId": "KSQ", "strtDd": "20260101", "endDd": "20261230",
            "adjStkPrc_check": "Y", "adjStkPrc": "2", "share": "1", "money": "1", "csvxls_isNo": "false",
        }),
        ("mdc04601_ETF_info", {
            "bld": "dbms/MDC/STAT/standard/MDCSTAT04601", "locale": "ko_KR",
            "share": "1", "csvxls_isNo": "false",
        }),
        ("mdc04801_ETF_inv_all", {
            "bld": "dbms/MDC/STAT/standard/MDCSTAT04801", "locale": "ko_KR",
            "strtDd": "20260101", "endDd": "20261230",
            "share": "1", "money": "1", "csvxls_isNo": "false",
        }),
        ("mdc04901_ETF_inv_069500", {
            "bld": "dbms/MDC/STAT/standard/MDCSTAT04901", "locale": "ko_KR",
            "isuCd": "KR7069500007", "strtDd": "20260101", "endDd": "20261230",
            "share": "1", "money": "1", "csvxls_isNo": "false",
        }),
    ]

    for label, form in tests:
        st, res = post_krx(form)
        if isinstance(res, dict):
            key = next((k for k in ("output", "OutBlock_1", "block1") if isinstance(res.get(k), list)), None)
            rows = res.get(key, []) if key else []
            print(f"{label:26s}: HTTP {st}, rows={len(rows)}")
            if rows:
                print("  sample[0]:", rows[0])
                with open(os.path.join(out_dir, f"{label}.json"), "w", encoding="utf-8") as fh:
                    json.dump(res, fh, ensure_ascii=False)
        else:
            print(f"{label:26s}: HTTP {st}, text={res!r}")


if __name__ == "__main__":
    main()
