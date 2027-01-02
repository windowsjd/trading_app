#!/usr/bin/env python3
"""Pre-test for 2026 Korean retail investor trading value investigation (Sections 4 & 5).

Tests:
1. Official KIS GitHub example for investor_trade_by_stock_daily (FHPTJ04160001).
2. KRX data portal (data.krx.co.kr) MDCSTAT02401 / MDCSTAT02402 probes.
3. KIS API FHPTJ04160001 on all 7 required pre-test symbols:
   005930, 086520, 069500, 122630, 252670, 0193T0, 459580
   - Inspects output1 & output2 keys, row count per request, date range, exact values.
   - Cross-checks acml_tr_pbmn & acml_vol vs cached FHKST03010100 (exact 1-KRW) to prove units.
   - Checks investor-category buy/sell sum consistency vs acml_tr_pbmn.
   - Tests historical backward pagination across ALL of 2026 (2026-01-02..2026-12-30) on 005930, 069500, 0193T0.
   - Tests market codes J vs NX vs UN on 005930.
4. Public Tiingo supported_tickers.zip download check (no API key).

Credentials are read into memory ONLY and never printed, logged, or saved.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import socket
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36"
KIS_PATH = "/uapi/domestic-stock/v1/quotations/investor-trade-by-stock-daily"
KIS_TR_ID = "FHPTJ04160001"
MIN_INTERVAL_S = 0.30

PRETEST_SYMBOLS = [
    ("005930", "stock", "삼성전자"),
    ("086520", "stock", "에코프로"),
    ("069500", "etf_index", "KODEX 200"),
    ("122630", "etf_lev", "KODEX 레버리지"),
    ("252670", "etf_inv2x", "KODEX 200선물인버스2X"),
    ("0193T0", "etf_single_alpha", "KODEX SK하이닉스단일종목레버리지"),
    ("459580", "etf_rate", "KODEX CD금리액티브(합성)"),
]


def read_env(path: str) -> dict[str, str]:
    wanted = {"KIS_APP_KEY", "KIS_APP_SECRET", "KIS_REST_BASE_URL"}
    out: dict[str, str] = {}
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            m = re.match(r"^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*?)\s*$", line)
            if m and m.group(1) in wanted:
                val = m.group(2)
                if len(val) >= 2 and val[0] == val[-1] and val[0] in "\"'":
                    val = val[1:-1]
                out[m.group(1)] = val
    missing = wanted - out.keys()
    if missing:
        raise SystemExit(f"missing env keys: {sorted(missing)}")
    return out


def http_simple(url: str, data: dict | None = None, referer: str | None = None, timeout: float = 20.0) -> tuple[int, bytes]:
    headers = {"User-Agent": UA, "Accept": "*/*"}
    if referer:
        headers["Referer"] = referer
    body = urllib.parse.urlencode(data).encode("ascii") if data is not None else None
    if body is not None:
        headers["Content-Type"] = "application/x-www-form-urlencoded; charset=UTF-8"
    req = urllib.request.Request(url, data=body, headers=headers, method="POST" if data is not None else "GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, resp.read()
    except urllib.error.HTTPError as err:
        return err.code, err.read() or b""
    except Exception as exc:
        return -1, str(exc).encode("utf-8")


class KisInvestorClient:
    def __init__(self, env: dict[str, str]) -> None:
        self._key = env["KIS_APP_KEY"]
        self._secret = env["KIS_APP_SECRET"]
        self.base = env["KIS_REST_BASE_URL"].rstrip("/")
        self._token: str | None = None
        self._last = 0.0
        self.calls = 0

    def preflight(self) -> None:
        host = urllib.parse.urlparse(self.base).hostname or ""
        socket.getaddrinfo(host, 443)

    def issue_token(self) -> str:
        payload = json.dumps({
            "grant_type": "client_credentials",
            "appkey": self._key,
            "appsecret": self._secret,
        }).encode()
        req = urllib.request.Request(
            self.base + "/oauth2/tokenP",
            data=payload,
            method="POST",
            headers={"content-type": "application/json; charset=utf-8"},
        )
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                status, body = resp.status, resp.read()
        except urllib.error.HTTPError as err:
            status, body = err.code, err.read() or b""
        data = json.loads(body) if body else {}
        token = data.get("access_token")
        if status != 200 or not token:
            raise SystemExit(f"token failed: HTTP {status} {data.get('error_code')} {data.get('error_description')}")
        self._token = token
        return f"HTTP {status}; expires_at={data.get('access_token_token_expired')}"

    def _pace(self) -> None:
        wait = self._last + MIN_INTERVAL_S - time.monotonic()
        if wait > 0:
            time.sleep(wait)
        self._last = time.monotonic()

    def investor_daily(
        self,
        code: str,
        date_ymd: str,
        mrkt: str = "J",
        org_adj: str = "",
        etc_cls: str = "",
    ) -> dict:
        assert self._token is not None
        query = urllib.parse.urlencode({
            "FID_COND_MRKT_DIV_CODE": mrkt,
            "FID_INPUT_ISCD": code,
            "FID_INPUT_DATE_1": date_ymd,
            "FID_ORG_ADJ_PRC": org_adj,
            "FID_ETC_CLS_CODE": etc_cls,
        })
        headers = {
            "content-type": "application/json; charset=utf-8",
            "authorization": f"Bearer {self._token}",
            "appkey": self._key,
            "appsecret": self._secret,
            "tr_id": KIS_TR_ID,
            "custtype": "P",
        }
        for attempt in range(4):
            self._pace()
            self.calls += 1
            req = urllib.request.Request(f"{self.base}{KIS_PATH}?{query}", headers=headers, method="GET")
            try:
                with urllib.request.urlopen(req, timeout=20) as resp:
                    status, body = resp.status, resp.read()
                    resp_headers = {k.lower(): v for k, v in resp.headers.items()}
            except urllib.error.HTTPError as err:
                status, body = err.code, err.read() or b""
                resp_headers = {}
            data = json.loads(body) if body else {}
            if status == 200 and data.get("rt_cd") == "0":
                rows = [
                    r for r in (data.get("output2") or [])
                    if isinstance(r, dict) and any(str(v or "").strip() for v in r.values())
                ]
                return {
                    "ok": True,
                    "status": status,
                    "tr_cont": resp_headers.get("tr_cont", ""),
                    "output1": data.get("output1") or {},
                    "rows": rows,
                }
            msg_cd = data.get("msg_cd", "")
            if msg_cd in ("EGW00201", "EGW00133") or status in (429, 500, 502, 503, 504):
                time.sleep(2.0 * (attempt + 1))
                continue
            return {"ok": False, "status": status, "rt_cd": data.get("rt_cd"), "msg_cd": msg_cd, "msg1": data.get("msg1")}
        return {"ok": False, "status": -1, "msg1": "retries exhausted"}


def load_cached_fhkst_day(prev_raw_dir: str, code: str, ymd: str) -> dict | None:
    p = os.path.join(prev_raw_dir, "kis_d", f"{code}_J_D_20260901_20261230.json")
    if not os.path.exists(p):
        return None
    d = json.load(open(p, encoding="utf-8"))
    for r in d.get("output2") or []:
        if r.get("stck_bsop_date") == ymd:
            return r
    return None


def main() -> None:
    repo_root = sys.argv[1]
    prev_raw_dir = sys.argv[2]
    out_dir = sys.argv[3]
    os.makedirs(out_dir, exist_ok=True)

    kis = KisInvestorClient(read_env(os.path.join(repo_root, "backend/.env.local")))
    kis.preflight()

    summary: dict = {}

    # 1. Fetch official KIS GitHub example
    gh_url = "https://raw.githubusercontent.com/koreainvestment/open-trading-api/main/examples_llm/domestic_stock/investor_trade_by_stock_daily/investor_trade_by_stock_daily.py"
    st, body = http_simple(gh_url)
    gh_text = body.decode("utf-8", errors="replace") if st == 200 else ""
    if st == 200:
        with open(os.path.join(out_dir, "kis_official_example.py"), "w", encoding="utf-8") as fh:
            fh.write(gh_text)
    summary["kis_github_example"] = {"http": st, "bytes": len(body)}
    print(f"[1] KIS GitHub official example: HTTP {st}, {len(body)} bytes", flush=True)

    # 2. KRX MDCSTAT024 probes
    krx_probes = []
    for bld, label in (
        ("dbms/MDC/STAT/standard/MDCSTAT02401", "투자자별 거래실적 (MDCSTAT02401)"),
        ("dbms/MDC/STAT/standard/MDCSTAT02402", "투자자별 순매수상위종목 (MDCSTAT02402)"),
    ):
        url = "https://data.krx.co.kr/comm/bldAttendant/getJsonData.cmd"
        form = {
            "bld": bld, "locale": "ko_KR", "mktId": "STK",
            "invstTpCd": "8000", "strtDd": "20261201", "endDd": "20261230",
            "share": "1", "money": "1", "csvxls_isNo": "false",
        }
        st_k, body_k = http_simple(url, data=form, referer="https://data.krx.co.kr/contents/MDC/MDI/outerLoader/index.cmd?screenId=MDCSTAT024")
        snip = body_k[:120].decode("utf-8", errors="replace").replace("\n", " ")
        krx_probes.append({"bld": bld, "label": label, "http": st_k, "bytes": len(body_k), "snippet": snip})
        print(f"[2] KRX {bld}: HTTP {st_k}, {len(body_k)}B, snippet={snip!r}", flush=True)
    summary["krx_probes"] = krx_probes

    # 3. Tiingo supported_tickers.zip public check
    tiingo_url = "https://apimedia.tiingo.com/docs/tiingo/daily/supported_tickers.zip"
    st_t, body_t = http_simple(tiingo_url, timeout=30.0)
    tiingo_info = {"http": st_t, "bytes": len(body_t)}
    if st_t == 200 and body_t[:2] == b"PK":
        zpath = os.path.join(out_dir, "tiingo_supported_tickers.zip")
        with open(zpath, "wb") as fh:
            fh.write(body_t)
        with zipfile.ZipFile(zpath) as zf:
            zf.extractall(out_dir)
            tiingo_info["files"] = zf.namelist()
    summary["tiingo_supported_tickers"] = tiingo_info
    print(f"[3] Tiingo supported_tickers.zip: {tiingo_info}", flush=True)

    # 4. KIS API FHPTJ04160001 7-symbol pre-test
    token_info = kis.issue_token()
    print(f"[4] KIS token: {token_info}", flush=True)

    sym_results = []
    for code, kind, label in PRETEST_SYMBOLS:
        res = kis.investor_daily(code, "20261230", mrkt="J", org_adj="", etc_cls="")
        if not res["ok"]:
            print(f"  FAIL {code} ({label}): {res}", flush=True)
            sym_results.append({"code": code, "kind": kind, "label": label, "ok": False, "error": res})
            continue

        rows = res["rows"]
        dates = [r.get("stck_bsop_date", "") for r in rows]
        r0 = rows[0] if rows else {}
        ref = load_cached_fhkst_day(prev_raw_dir, code, r0.get("stck_bsop_date", "")) if r0 else None

        # Check all buy/sell pbmn fields in r0
        shnu_fields = {k: int(r0[k]) for k in r0 if k.endswith("_shnu_tr_pbmn") and str(r0[k]).lstrip("-").isdigit()}
        seln_fields = {k: int(r0[k]) for k in r0 if k.endswith("_seln_tr_pbmn") and str(r0[k]).lstrip("-").isdigit()}
        ntby_fields = {k: int(r0[k]) for k in r0 if k.endswith("_ntby_tr_pbmn") and str(r0[k]).lstrip("-").isdigit()}

        rec = {
            "code": code,
            "kind": kind,
            "label": label,
            "ok": True,
            "tr_cont": res["tr_cont"],
            "rows_returned": len(rows),
            "first_date_in_resp": min(dates) if dates else None,
            "last_date_in_resp": max(dates) if dates else None,
            "output1_keys": sorted(res["output1"].keys()),
            "output2_keys": sorted(r0.keys()),
            "sample_row_latest": r0,
            "ref_fhkst_same_day": {
                "stck_bsop_date": ref.get("stck_bsop_date"),
                "acml_tr_pbmn": int(ref.get("acml_tr_pbmn") or 0),
                "acml_vol": int(ref.get("acml_vol") or 0),
            } if ref else None,
            "shnu_pbmn_fields": shnu_fields,
            "seln_pbmn_fields": seln_fields,
            "ntby_pbmn_fields": ntby_fields,
            "sum_top4_shnu": sum(shnu_fields.get(k, 0) for k in ("prsn_shnu_tr_pbmn", "frgn_shnu_tr_pbmn", "orgn_shnu_tr_pbmn", "etc_corp_shnu_tr_pbmn", "etc_shnu_tr_pbmn")),
            "sum_top4_seln": sum(seln_fields.get(k, 0) for k in ("prsn_seln_tr_pbmn", "frgn_seln_tr_pbmn", "orgn_seln_tr_pbmn", "etc_corp_seln_tr_pbmn", "etc_seln_tr_pbmn")),
        }
        sym_results.append(rec)
        print(
            f"  OK {code} ({label:24s}): rows={len(rows):3d} ({rec['first_date_in_resp']}..{rec['last_date_in_resp']}) "
            f"prsn_buy={r0.get('prsn_shnu_tr_pbmn')} prsn_sell={r0.get('prsn_seln_tr_pbmn')} "
            f"acml_tr={r0.get('acml_tr_pbmn')} ref_fhkst={rec['ref_fhkst_same_day']['acml_tr_pbmn'] if rec['ref_fhkst_same_day'] else None}",
            flush=True,
        )
    summary["pretest_7"] = sym_results

    # 5. Full-2026 backward date-stepping test on 005930, 069500, 0193T0
    pag_results = {}
    for code in ("005930", "069500", "0193T0"):
        seen: dict[str, dict] = {}
        cur_date = "20261230"
        steps = []
        for step in range(15):
            r = kis.investor_daily(code, cur_date, mrkt="J")
            if not r["ok"] or not r["rows"]:
                steps.append({"step": step, "req_date": cur_date, "ok": r["ok"], "rows": 0})
                break
            dates = [x.get("stck_bsop_date", "") for x in r["rows"] if x.get("stck_bsop_date")]
            min_d, max_d = min(dates), max(dates)
            added = 0
            for x in r["rows"]:
                d = x.get("stck_bsop_date", "")
                if "20260101" <= d <= "20261230" and d not in seen:
                    seen[d] = x
                    added += 1
            steps.append({"step": step, "req_date": cur_date, "rows": len(r["rows"]), "min_d": min_d, "max_d": max_d, "added_2026": added})
            if min_d <= "20260102" or added == 0:
                break
            prev_day = (dt.datetime.strptime(min_d, "%Y%m%d") - dt.timedelta(days=1)).strftime("%Y%m%d")
            cur_date = prev_day
        prsn_buy_sum = sum(int(x.get("prsn_shnu_tr_pbmn") or 0) for x in seen.values())
        prsn_sell_sum = sum(int(x.get("prsn_seln_tr_pbmn") or 0) for x in seen.values())
        acml_tr_sum = sum(int(x.get("acml_tr_pbmn") or 0) for x in seen.values())
        pag_results[code] = {
            "calls_needed": len(steps),
            "sessions_2026": len(seen),
            "first_2026": min(seen) if seen else None,
            "last_2026": max(seen) if seen else None,
            "prsn_buy_raw_sum": prsn_buy_sum,
            "prsn_sell_raw_sum": prsn_sell_sum,
            "acml_tr_raw_sum": acml_tr_sum,
            "steps": steps,
        }
        print(
            f"[5] Full-2026 pagination {code}: calls={len(steps)}, sessions={len(seen)} "
            f"({pag_results[code]['first_2026']}..{pag_results[code]['last_2026']}), "
            f"prsn_buy_raw={prsn_buy_sum:,}, prsn_sell_raw={prsn_sell_sum:,}, acml_tr_raw={acml_tr_sum:,}",
            flush=True,
        )
    summary["pagination_2026"] = pag_results

    # 6. KRX (J) vs NXT (NX) vs Unified (UN) test on 005930 and 069500 for 20261230
    mrkt_checks = {}
    for code in ("005930", "069500"):
        mrkt_checks[code] = {}
        for mrkt in ("J", "NX", "UN"):
            r = kis.investor_daily(code, "20261230", mrkt=mrkt)
            r0 = r["rows"][0] if (r["ok"] and r["rows"]) else {}
            mrkt_checks[code][mrkt] = {
                "ok": r["ok"],
                "rows": len(r.get("rows") or []),
                "msg_cd": r.get("msg_cd"),
                "msg1": r.get("msg1"),
                "date": r0.get("stck_bsop_date"),
                "acml_tr_pbmn": r0.get("acml_tr_pbmn"),
                "acml_vol": r0.get("acml_vol"),
                "prsn_shnu_tr_pbmn": r0.get("prsn_shnu_tr_pbmn"),
                "prsn_seln_tr_pbmn": r0.get("prsn_seln_tr_pbmn"),
            }
        print(f"[6] Market J/NX/UN {code}: {mrkt_checks[code]}", flush=True)
    summary["market_j_nx_un"] = mrkt_checks
    summary["total_kis_calls"] = kis.calls

    out_path = os.path.join(out_dir, "pretest_summary.json")
    with open(out_path, "w", encoding="utf-8") as fh:
        json.dump(summary, fh, ensure_ascii=False, indent=2)
    print(f"Done. Total KIS calls={kis.calls}. Saved to {out_path}", flush=True)


if __name__ == "__main__":
    main()
