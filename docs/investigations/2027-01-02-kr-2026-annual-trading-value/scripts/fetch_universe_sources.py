#!/usr/bin/env python3
"""Fetch public metadata sources for the 2026 full-year KR stock & ETF study.

Sources fetched (no credentials used):
1. KRX KIND listed companies (KOSPI, KOSDAQ) + status lists + 2026 delistings
2. Naver mobile marketValue snapshot (KOSPI, KOSDAQ — stocks, ETFs, ETNs)
3. Naver Finance dedicated ETF list (etfItemList.nhn) and ETN list (etnItemList.nhn)
4. KIS official master files (kospi_code.mst.zip, kosdaq_code.mst.zip)
5. KRX data portal probe (single login-gate check for 2026-12-30)
"""
from __future__ import annotations

import datetime as dt
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile

UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/126.0 Safari/537.36"
)


def utc_now() -> str:
    return dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def log_fetch(work_dir: str, **row: object) -> None:
    row.setdefault("fetched_utc", utc_now())
    with open(os.path.join(work_dir, "fetch_log.jsonl"), "a", encoding="utf-8") as fh:
        fh.write(json.dumps(row, ensure_ascii=False) + "\n")


def http(url: str, data: dict | None = None, referer: str | None = None,
         timeout: float = 30.0) -> tuple[int, bytes, str]:
    headers = {"User-Agent": UA, "Accept": "*/*"}
    if referer:
        headers["Referer"] = referer
    body = None
    if data is not None:
        body = urllib.parse.urlencode(data).encode("ascii")
        headers["Content-Type"] = "application/x-www-form-urlencoded; charset=UTF-8"
    req = urllib.request.Request(
        url, data=body, headers=headers, method="POST" if data is not None else "GET"
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, resp.read(), resp.geturl()
    except urllib.error.HTTPError as err:
        return err.code, err.read() or b"", url
    except Exception as exc:
        return -1, str(exc).encode("utf-8"), url


def write_bytes(path: str, payload: bytes) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as fh:
        fh.write(payload)


def euckr_to_utf8_file(src_bytes: bytes, dst: str) -> None:
    text = src_bytes.decode("cp949", errors="replace")
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    with open(dst, "w", encoding="utf-8") as fh:
        fh.write(text)


KIND_LISTS = [
    ("kind_tradinghalt_down", "https://kind.krx.co.kr/investwarn/tradinghaltissue.do",
     {"method": "searchTradingHaltIssueSub", "forward": "tradinghaltissue_down",
      "currentPageSize": "3000", "marketType": "0"},
     "status: current trading halts (매매거래정지)"),
    ("kind_adminissue_down", "https://kind.krx.co.kr/investwarn/adminissue.do",
     {"method": "searchAdminIssueSub", "forward": "adminissue_down",
      "currentPageSize": "3000", "orderMode": "1", "orderStat": "D"},
     "status: current administrative issues (관리종목)"),
    ("kind_invest_m2_warning_2026", "https://kind.krx.co.kr/investwarn/investattentwarnrisky.do",
     {"method": "investattentwarnriskySub", "menuIndex": "2", "forward": "invstwarnisu_down",
      "currentPageSize": "3000", "pageIndex": "1",
      "startDate": "2026-01-01", "endDate": "2026-12-31"},
     "status: investment warning designations 2026 (투자경고)"),
    ("kind_invest_m3_risk_2026", "https://kind.krx.co.kr/investwarn/investattentwarnrisky.do",
     {"method": "investattentwarnriskySub", "menuIndex": "3", "forward": "invstriskisu_down",
      "currentPageSize": "3000", "pageIndex": "1",
      "startDate": "2026-01-01", "endDate": "2026-12-31"},
     "status: investment risk designations 2026 (투자위험)"),
    ("kind_delist_2026", "https://kind.krx.co.kr/investwarn/delistissue.do",
     {"method": "searchDelistIssueSub", "forward": "delistissue_down",
      "currentPageSize": "3000", "pageIndex": "1",
      "marketType": "0", "fromDate": "2026-01-01", "toDate": "2026-12-31"},
     "2026 delisted companies check (상장폐지현황)"),
]


def fetch_kind(raw_dir: str, work_dir: str) -> None:
    out = os.path.join(raw_dir, "kind")
    for mkt in ("stockMkt", "kosdaqMkt"):
        url = f"https://kind.krx.co.kr/corpgeneral/corpList.do?method=download&marketType={mkt}"
        status, body, _ = http(url)
        write_bytes(os.path.join(out, f"kind_corplist_{mkt}.euckr.html"), body)
        euckr_to_utf8_file(body, os.path.join(out, f"kind_corplist_{mkt}.utf8.html"))
        n_rows = body.count(b"<tr>") - 1
        print(f"KIND {mkt}: HTTP {status}, ~{n_rows} rows", flush=True)
        log_fetch(work_dir, source=f"KRX KIND corpList ({mkt})", url=url,
                  http_result=f"{status} - ~{n_rows} rows")
        time.sleep(0.8)

    for label, url, form, used_for in KIND_LISTS:
        status, body, final = http(url, data=form, referer="https://kind.krx.co.kr/")
        write_bytes(os.path.join(out, f"{label}.euckr.html"), body)
        euckr_to_utf8_file(body, os.path.join(out, f"{label}.utf8.html"))
        n_rows = body.count(b"<tr") - 1
        print(f"KIND {label}: HTTP {status}, {len(body)} bytes, ~{n_rows} rows", flush=True)
        log_fetch(work_dir, source=f"KRX KIND {label}", url=url,
                  http_result=f"{status} - {len(body)} bytes, ~{n_rows} rows", used_for=used_for)
        time.sleep(0.8)


def fetch_naver_snap(raw_dir: str, work_dir: str) -> None:
    out = os.path.join(raw_dir, "naver_marketvalue")
    for mkt in ("KOSPI", "KOSDAQ"):
        page, total, got = 1, None, 0
        while True:
            url = f"https://m.stock.naver.com/api/stocks/marketValue/{mkt}?page={page}&pageSize=50"
            status, body, _ = http(url)
            if status != 200:
                raise SystemExit(f"naver snapshot {mkt} page {page}: HTTP {status}")
            write_bytes(os.path.join(out, f"{mkt}_p{page:03d}.json"), body)
            data = json.loads(body)
            total = data.get("totalCount", 0)
            stocks = data.get("stocks", [])
            got += len(stocks)
            if got >= total or not stocks:
                break
            page += 1
            time.sleep(0.2)
        print(f"Naver marketValue {mkt}: {page} pages, {got}/{total}", flush=True)
        log_fetch(work_dir, source=f"Naver marketValue ({mkt})", url=url,
                  http_result=f"200 OK - {got}/{total}")


def fetch_naver_etf_etn(raw_dir: str, work_dir: str) -> None:
    out = os.path.join(raw_dir, "naver_etf")
    for label, url in (
        ("etfItemList", "https://finance.naver.com/api/sise/etfItemList.nhn"),
        ("etnItemList", "https://finance.naver.com/api/sise/etnItemList.nhn"),
    ):
        status, body, _ = http(url, referer="https://finance.naver.com/sise/etf.naver")
        write_bytes(os.path.join(out, f"{label}.raw.json"), body)
        # Naver finance APIs often return euc-kr/cp949 JSON!
        text = None
        for enc in ("utf-8", "cp949", "euc-kr"):
            try:
                text = body.decode(enc)
                parsed = json.loads(text)
                break
            except Exception:
                parsed = None
        if parsed is not None:
            with open(os.path.join(out, f"{label}.utf8.json"), "w", encoding="utf-8") as fh:
                json.dump(parsed, fh, ensure_ascii=False, indent=1)
            key = "etfItemList" if label == "etfItemList" else "etnItemList"
            cnt = len((parsed.get("result") or {}).get(key, []))
            print(f"Naver {label}: HTTP {status}, count={cnt}", flush=True)
            log_fetch(work_dir, source=f"Naver {label}", url=url, http_result=f"{status} - count={cnt}")
        else:
            print(f"Naver {label}: HTTP {status}, parse failed ({len(body)} bytes)", flush=True)
            log_fetch(work_dir, source=f"Naver {label}", url=url, http_result=f"{status} - parse failed")
        time.sleep(0.5)


def fetch_kis_masters(raw_dir: str, work_dir: str) -> None:
    out = os.path.join(raw_dir, "kis_master")
    os.makedirs(out, exist_ok=True)
    for name in ("kospi_code.mst.zip", "kosdaq_code.mst.zip"):
        url = f"https://new.real.download.dws.co.kr/common/master/{name}"
        status, body, _ = http(url, timeout=30.0)
        zip_path = os.path.join(out, name)
        write_bytes(zip_path, body)
        extracted = []
        if status == 200 and body[:2] == b"PK":
            with zipfile.ZipFile(zip_path) as zf:
                zf.extractall(out)
                extracted = zf.namelist()
        print(f"KIS master {name}: HTTP {status}, {len(body)} bytes, extracted={extracted}", flush=True)
        log_fetch(work_dir, source=f"KIS master ({name})", url=url,
                  http_result=f"{status} - {len(body)} bytes, extracted={extracted}")
        time.sleep(0.5)


def fetch_krx_probe(raw_dir: str, work_dir: str) -> None:
    url = "http://data.krx.co.kr/comm/bldAttendant/getJsonData.cmd"
    form = {"bld": "dbms/MDC/STAT/standard/MDCSTAT01501", "locale": "ko_KR",
            "mktId": "STK", "trdDd": "20261230", "share": "1", "money": "1",
            "csvxls_isNo": "false"}
    referer = "http://data.krx.co.kr/contents/MDC/MDI/mdiLoader/index.cmd?menuId=MDC0201020101"
    status, body, _ = http(url, data=form, referer=referer)
    write_bytes(os.path.join(raw_dir, "krx_portal", "probe_20261230.body"), body)
    snippet = body[:80].decode("utf-8", errors="replace").replace("\n", " ")
    print(f"KRX portal probe: HTTP {status} '{snippet}'", flush=True)
    log_fetch(work_dir, source="KRX portal probe", url=url, http_result=f"{status} '{snippet}'")


def main() -> None:
    raw_dir, work_dir = sys.argv[1], sys.argv[2]
    os.makedirs(raw_dir, exist_ok=True)
    os.makedirs(work_dir, exist_ok=True)
    fetch_kind(raw_dir, work_dir)
    fetch_naver_snap(raw_dir, work_dir)
    fetch_naver_etf_etn(raw_dir, work_dir)
    fetch_kis_masters(raw_dir, work_dir)
    fetch_krx_probe(raw_dir, work_dir)


if __name__ == "__main__":
    main()
