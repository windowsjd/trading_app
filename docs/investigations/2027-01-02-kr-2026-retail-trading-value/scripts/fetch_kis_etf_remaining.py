#!/usr/bin/env python3
"""Complete 2026 ETF retail trading value collection via KIS FHPTJ04160001 (market J)
for ETFs beyond the 178 already cached from KRX MDCSTAT04901, until the exact
mathematical upper bound (2 * total_2026_krw < retail_100th) is satisfied + safety buffer.

Also runs full-2026 KIS FHPTJ04160001 cross-check on all 7 pre-test symbols.
Credentials are read into memory ONLY and never printed, logged, or saved.
"""
from __future__ import annotations

import csv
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

KIS_PATH = "/uapi/domestic-stock/v1/quotations/investor-trade-by-stock-daily"
KIS_TR_ID = "FHPTJ04160001"
MIN_INTERVAL_S = 0.30
MAX_INTERVAL_S = 2.00
RATE_LIMIT_CODES = {"EGW00201", "EGW00133"}
socket.setdefaulttimeout(20.0)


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
    return out


def parse_int(s: object) -> int:
    t = str(s or "0").replace(",", "").strip()
    return int(t) if t and t != "-" else 0


def extract_krx_etf(rows: list[dict]) -> dict:
    by_name = {r.get("INVST_TP_NM", "").strip(): r for r in rows}
    prsn = by_name.get("개인") or {}
    tot = by_name.get("전체") or {}
    orgn = by_name.get("기관합계") or {}
    frgn = by_name.get("외국인") or {}
    etc_corp = by_name.get("기타법인") or {}
    etc_frgn = by_name.get("기타외국인") or {}
    p_buy = parse_int(prsn.get("BID_TRDVAL"))
    p_sell = parse_int(prsn.get("ASK_TRDVAL"))
    p_net = parse_int(prsn.get("NETBID_TRDVAL"))
    p_buy_vol = parse_int(prsn.get("BID_TRDVOL"))
    p_sell_vol = parse_int(prsn.get("ASK_TRDVOL"))
    t_buy = parse_int(tot.get("BID_TRDVAL"))
    t_sell = parse_int(tot.get("ASK_TRDVAL"))
    t_vol = parse_int(tot.get("BID_TRDVOL"))
    top_cats = [orgn, etc_corp, prsn, frgn, etc_frgn]
    return {
        "source": "KRX_MDCSTAT04901",
        "ok": True,
        "prsn_buy_krw": p_buy,
        "prsn_sell_krw": p_sell,
        "prsn_total_krw": p_buy + p_sell,
        "prsn_net_krw": p_net,
        "prsn_buy_vol": p_buy_vol,
        "prsn_sell_vol": p_sell_vol,
        "prsn_total_vol": p_buy_vol + p_sell_vol,
        "total_krw": t_buy,
        "total_vol": t_vol,
        "total_buy_eq_sell": t_buy == t_sell,
        "sum_cats_buy_diff": sum(parse_int(x.get("BID_TRDVAL")) for x in top_cats) - t_buy,
        "sum_cats_sell_diff": sum(parse_int(x.get("ASK_TRDVAL")) for x in top_cats) - t_sell,
        "prsn_net_eq_diff": p_net == (p_buy - p_sell),
    }


class KisClient:
    def __init__(self, env: dict[str, str]) -> None:
        self._key = env["KIS_APP_KEY"]
        self._secret = env["KIS_APP_SECRET"]
        self.base = env["KIS_REST_BASE_URL"].rstrip("/")
        self._token: str | None = None
        self.interval = MIN_INTERVAL_S
        self._last = 0.0
        self.calls = 0
        self.rate_limited = 0

    def preflight(self) -> None:
        socket.getaddrinfo(urllib.parse.urlparse(self.base).hostname or "", 443)

    def body_is_clean(self, body: bytes) -> bool:
        needles = [self._key, self._secret] + ([self._token] if self._token else [])
        return not any(n and n.encode() in body for n in needles)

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
        with urllib.request.urlopen(req, timeout=20) as resp:
            data = json.loads(resp.read())
        self._token = data["access_token"]
        return f"HTTP 200; expires_at={data.get('access_token_token_expired')}"

    def _pace(self) -> None:
        wait = self._last + self.interval - time.monotonic()
        if wait > 0:
            time.sleep(wait)
        self._last = time.monotonic()

    def fetch_day_page(self, code: str, date_ymd: str, cache_path: str | None) -> list[dict] | None:
        if cache_path and os.path.exists(cache_path) and os.path.getsize(cache_path) > 10:
            d = json.load(open(cache_path, encoding="utf-8"))
            if d.get("rt_cd") == "0":
                return [r for r in (d.get("output2") or []) if isinstance(r, dict) and r.get("stck_bsop_date")]

        assert self._token is not None
        query = urllib.parse.urlencode({
            "FID_COND_MRKT_DIV_CODE": "J",
            "FID_INPUT_ISCD": code,
            "FID_INPUT_DATE_1": date_ymd,
            "FID_ORG_ADJ_PRC": "",
            "FID_ETC_CLS_CODE": "",
        })
        headers = {
            "content-type": "application/json; charset=utf-8",
            "authorization": f"Bearer {self._token}",
            "appkey": self._key,
            "appsecret": self._secret,
            "tr_id": KIS_TR_ID,
            "custtype": "P",
        }
        for attempt in range(5):
            self._pace()
            self.calls += 1
            req = urllib.request.Request(f"{self.base}{KIS_PATH}?{query}", headers=headers, method="GET")
            try:
                with urllib.request.urlopen(req, timeout=20) as resp:
                    status, body = resp.status, resp.read()
            except urllib.error.HTTPError as err:
                status, body = err.code, err.read() or b""
            except Exception:
                status, body = -1, b""
            try:
                data = json.loads(body) if body else {}
            except ValueError:
                data = {}
            if status == 200 and data.get("rt_cd") == "0":
                if cache_path and self.body_is_clean(body):
                    os.makedirs(os.path.dirname(cache_path), exist_ok=True)
                    with open(cache_path, "wb") as fh:
                        fh.write(body)
                if self.interval > MIN_INTERVAL_S:
                    self.interval = max(MIN_INTERVAL_S, self.interval * 0.9)
                return [r for r in (data.get("output2") or []) if isinstance(r, dict) and r.get("stck_bsop_date")]
            msg_cd = data.get("msg_cd", "")
            if msg_cd in RATE_LIMIT_CODES or status in (429, 500, 502, 503, 504, -1):
                self.rate_limited += 1
                self.interval = min(MAX_INTERVAL_S, self.interval * 2)
                time.sleep(2.0 * (attempt + 1))
                continue
            return None
        return None

    def fetch_full_2026(self, code: str, list_dd_ymd: str, cache_dir: str) -> dict:
        seen: dict[str, dict] = {}
        cur = "20261230"
        stop_ymd = max("20260102", list_dd_ymd) if list_dd_ymd else "20260102"
        pages = 0
        for _ in range(12):
            cpath = os.path.join(cache_dir, f"{code}_{cur}.json")
            rows = self.fetch_day_page(code, cur, cpath)
            pages += 1
            if not rows:
                break
            dates = [r["stck_bsop_date"] for r in rows]
            min_d = min(dates)
            added = 0
            for r in rows:
                d = r["stck_bsop_date"]
                if "20260101" <= d <= "20261230" and d not in seen:
                    seen[d] = r
                    added += 1
            if min_d <= stop_ymd or added == 0:
                break
            cur = (dt.datetime.strptime(min_d, "%Y%m%d") - dt.timedelta(days=1)).strftime("%Y%m%d")

        # Note: prsn_shnu_tr_pbmn & prsn_seln_tr_pbmn are in 1,000,000 KRW (백만원)!
        # acml_tr_pbmn is in 1 KRW (원)!
        p_buy_m = sum(parse_int(r.get("prsn_shnu_tr_pbmn")) for r in seen.values())
        p_sell_m = sum(parse_int(r.get("prsn_seln_tr_pbmn")) for r in seen.values())
        p_net_m = sum(parse_int(r.get("prsn_ntby_tr_pbmn")) for r in seen.values())
        p_buy_vol = sum(parse_int(r.get("prsn_shnu_vol")) for r in seen.values())
        p_sell_vol = sum(parse_int(r.get("prsn_seln_vol")) for r in seen.values())
        tot_krw = sum(parse_int(r.get("acml_tr_pbmn")) for r in seen.values())
        tot_vol = sum(parse_int(r.get("acml_vol")) for r in seen.values())
        return {
            "source": "KIS_FHPTJ04160001",
            "ok": bool(seen),
            "pages": pages,
            "sessions_2026": len(seen),
            "first_date": min(seen) if seen else None,
            "last_date": max(seen) if seen else None,
            "prsn_buy_krw": p_buy_m * 1_000_000,
            "prsn_sell_krw": p_sell_m * 1_000_000,
            "prsn_total_krw": (p_buy_m + p_sell_m) * 1_000_000,
            "prsn_net_krw": p_net_m * 1_000_000,
            "prsn_buy_vol": p_buy_vol,
            "prsn_sell_vol": p_sell_vol,
            "prsn_total_vol": p_buy_vol + p_sell_vol,
            "total_krw": tot_krw,
            "total_vol": tot_vol,
        }


def main() -> None:
    repo_root, prev_out, prev_work, krx_dir, work_dir = sys.argv[1:6]
    krx_cache_dir = os.path.join(work_dir, "krx_etf_inv_cache")
    kis_cache_dir = os.path.join(work_dir, "kis_inv_cache")
    os.makedirs(kis_cache_dir, exist_ok=True)

    kis = KisClient(read_env(os.path.join(repo_root, "backend/.env.local")))
    kis.preflight()
    tok = kis.issue_token()
    print(f"KIS token: {tok}", flush=True)

    etf_info = {
        r["ISU_SRT_CD"]: r
        for r in json.load(open(os.path.join(krx_dir, "mdc04601_ETF_info.json"), encoding="utf-8"))["output"]
    }
    prev_etf_kis = {
        r["code"]: int(r["actual_2026_krw"])
        for r in csv.DictReader(open(os.path.join(prev_out, "kr_etfs_2026_candidates_all.csv"), encoding="utf-8-sig"))
        if r.get("actual_2026_krw")
    }
    etf_est = json.load(open(os.path.join(prev_work, "etf_estimates.json"), encoding="utf-8"))

    # Build ordered list of ALL 1,206 ETFs by descending 2026 total trading value
    ordered = []
    for c in sorted([x for x in prev_etf_kis if x in etf_info], key=lambda x: -prev_etf_kis[x]):
        ordered.append((c, prev_etf_kis[c], "kis_exact"))
    seen_set = {c for c, _, _ in ordered}
    rem = [c for c in etf_info if c not in seen_set]
    rem.sort(key=lambda c: -(etf_est.get(c, {}).get("est_2026_krw") or 0))
    for c in rem:
        ordered.append((c, etf_est.get(c, {}).get("est_2026_krw") or 0, "fchart_est"))

    # 1. Cross-check ALL 7 pre-test symbols via KIS FHPTJ04160001 (full 2026)
    pretest_7 = ["005930", "086520", "069500", "122630", "252670", "0193T0", "459580"]
    cross_7 = {}
    for code in pretest_7:
        ld = (etf_info.get(code, {}).get("LIST_DD") or "").replace("/", "")
        cross_7[code] = kis.fetch_full_2026(code, ld, kis_cache_dir)
        print(
            f"  Cross-check 7 {code}: sessions={cross_7[code]['sessions_2026']} "
            f"prsn_tot={cross_7[code]['prsn_total_krw']/1e12:.3f}tn tot={cross_7[code]['total_krw']/1e12:.3f}tn",
            flush=True,
        )

    # 2. Load KRX-cached ETFs + fetch remaining ETFs via KIS until 2 * ref_total < retail_100th + 15 buffer
    results: dict[str, dict] = {}
    retail_vals: list[int] = []
    bound_hit_idx = None
    buffer_n = 15
    stopped_at = None
    krx_used = kis_used = 0
    t0 = time.monotonic()

    for idx, (code, ref_total, ref_kind) in enumerate(ordered):
        if idx >= 180 and len(retail_vals) >= 100:
            cutoff_100 = sorted(retail_vals, reverse=True)[99]
            mult = 1.05 if ref_kind == "fchart_est" else 1.0
            upper = ref_total * 2 * mult
            if upper < cutoff_100:
                if bound_hit_idx is None:
                    bound_hit_idx = idx
                    print(
                        f"  Upper bound met at idx={idx} ({code}): 2x_tot={upper/1e12:.3f}tn < retail_#100={cutoff_100/1e12:.3f}tn. Fetching +{buffer_n} buffer...",
                        flush=True,
                    )
                if idx >= bound_hit_idx + buffer_n:
                    stopped_at = {
                        "idx": idx,
                        "next_code": code,
                        "next_ref_total_krw": ref_total,
                        "next_ref_kind": ref_kind,
                        "next_upper_bound_krw": int(upper),
                        "retail_100th_krw": cutoff_100,
                    }
                    break

        krx_p = os.path.join(krx_cache_dir, f"{code}_2026.json")
        if os.path.exists(krx_p) and os.path.getsize(krx_p) > 20:
            rec = extract_krx_etf(json.load(open(krx_p, encoding="utf-8")))
            krx_used += 1
        else:
            ld = (etf_info[code].get("LIST_DD") or "").replace("/", "")
            rec = kis.fetch_full_2026(code, ld, kis_cache_dir)
            kis_used += 1
        rec["isin"] = etf_info[code]["ISU_CD"]
        rec["ref_total_krw"] = ref_total
        rec["ref_kind"] = ref_kind
        results[code] = rec
        retail_vals.append(rec["prsn_total_krw"])

        if (idx + 1) % 20 == 0:
            c100 = sorted(retail_vals, reverse=True)[99] if len(retail_vals) >= 100 else 0
            print(
                f"  {idx + 1}/{len(ordered)} krx={krx_used} kis={kis_used} kis_calls={kis.calls} "
                f"rl={kis.rate_limited} retail_#100={c100/1e12:.3f}tn cur_2x={ref_total*2/1e12:.3f}tn ({time.monotonic()-t0:.1f}s)",
                flush=True,
            )

    summary = {
        "queried_etfs": len(results),
        "krx_source_count": krx_used,
        "kis_source_count": kis_used,
        "ok": sum(1 for v in results.values() if v.get("ok")),
        "failed_codes": [c for c, v in results.items() if not v.get("ok")],
        "kis_calls": kis.calls,
        "kis_rate_limited": kis.rate_limited,
        "stopped_at": stopped_at,
        "elapsed_s": round(time.monotonic() - t0, 1),
    }
    with open(os.path.join(work_dir, "etf_retail_2026_combined.json"), "w", encoding="utf-8") as fh:
        json.dump({"summary": summary, "cross_7": cross_7, "data": results}, fh, ensure_ascii=False)
    print("\n=== ETF Retail Collection Complete ===")
    print(json.dumps(summary, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
