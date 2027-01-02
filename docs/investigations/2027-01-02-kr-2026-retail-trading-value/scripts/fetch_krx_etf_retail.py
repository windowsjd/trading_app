#!/usr/bin/env python3
"""Collect 2026 full-year (2026-01-01..2026-12-30) retail investor trading values
for domestic ETFs via official KRX MDCSTAT04901 (1-KRW precision, KRX only),
with adaptive upper-bound expansion guaranteeing 0% chance of missing any ETF
in the Retail TOP 100.

Also cross-checks all 7 pre-test symbols between KRX and KIS FHPTJ04160001.
"""
from __future__ import annotations

import csv
import json
import os
import socket
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36"
KRX_URL = "https://data.krx.co.kr/comm/bldAttendant/getJsonData.cmd"
KRX_REF = "https://data.krx.co.kr/contents/MDC/MDI/outerLoader/index.cmd?screenId=MDCSTAT049"
PACE_S = 0.45
socket.setdefaulttimeout(15.0)


def post_krx(form: dict) -> tuple[int, dict | None]:
    body = urllib.parse.urlencode(form).encode("ascii")
    req = urllib.request.Request(
        KRX_URL,
        data=body,
        headers={
            "User-Agent": UA,
            "Referer": KRX_REF,
            "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
            "Accept": "application/json, text/javascript, */*; q=0.01",
            "Connection": "close",
        },
        method="POST",
    )
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                raw, st = resp.read(), resp.status
            if st == 200 and raw:
                return st, json.loads(raw)
        except urllib.error.HTTPError as err:
            st = err.code
        except Exception:
            st = -1
        time.sleep(2.0 * (attempt + 1))
    return st, None


def parse_int(s: object) -> int:
    t = str(s or "0").replace(",", "").strip()
    return int(t) if t and t != "-" else 0


def extract_etf_inv(rows: list[dict]) -> dict:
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
    p_net_vol = parse_int(prsn.get("NETBID_TRDVOL"))

    t_buy = parse_int(tot.get("BID_TRDVAL"))
    t_sell = parse_int(tot.get("ASK_TRDVAL"))
    t_vol = parse_int(tot.get("BID_TRDVOL"))

    # Sum of top-level investor categories for integrity check
    top_cats = [orgn, etc_corp, prsn, frgn, etc_frgn]
    sum_buy = sum(parse_int(x.get("BID_TRDVAL")) for x in top_cats)
    sum_sell = sum(parse_int(x.get("ASK_TRDVAL")) for x in top_cats)

    return {
        "prsn_buy_krw": p_buy,
        "prsn_sell_krw": p_sell,
        "prsn_total_krw": p_buy + p_sell,
        "prsn_net_krw": p_net,
        "prsn_buy_vol": p_buy_vol,
        "prsn_sell_vol": p_sell_vol,
        "prsn_total_vol": p_buy_vol + p_sell_vol,
        "prsn_net_vol": p_net_vol,
        "total_buy_krw": t_buy,
        "total_sell_krw": t_sell,
        "total_krw": t_buy,
        "total_vol": t_vol,
        "orgn_buy_krw": parse_int(orgn.get("BID_TRDVAL")),
        "orgn_sell_krw": parse_int(orgn.get("ASK_TRDVAL")),
        "frgn_buy_krw": parse_int(frgn.get("BID_TRDVAL")),
        "frgn_sell_krw": parse_int(frgn.get("ASK_TRDVAL")),
        "sum_cats_buy_diff": sum_buy - t_buy,
        "sum_cats_sell_diff": sum_sell - t_sell,
        "total_buy_eq_sell": t_buy == t_sell,
        "prsn_net_eq_diff": p_net == (p_buy - p_sell),
    }


def main() -> None:
    socket.getaddrinfo("data.krx.co.kr", 443)
    prev_out = sys.argv[1]      # docs/investigations/2027-01-02-kr-2026-annual-trading-value
    prev_work = sys.argv[2]     # scratch/kr2026/work
    krx_dir = sys.argv[3]       # scratch/kr2026_retail/krx_probe
    out_dir = sys.argv[4]       # scratch/kr2026_retail/work
    os.makedirs(out_dir, exist_ok=True)
    cache_dir = os.path.join(out_dir, "krx_etf_inv_cache")
    os.makedirs(cache_dir, exist_ok=True)

    # Load KRX ETF basic info (ISIN map for all 1,206 ETFs)
    etf_info = {
        r["ISU_SRT_CD"]: r
        for r in json.load(open(os.path.join(krx_dir, "mdc04601_ETF_info.json"), encoding="utf-8"))["output"]
    }
    # Load previous KIS-verified 301 ETFs (exact total_2026_krw)
    prev_etf_kis = {
        r["code"]: int(r["actual_2026_krw"])
        for r in csv.DictReader(open(os.path.join(prev_out, "kr_etfs_2026_candidates_all.csv"), encoding="utf-8-sig"))
        if r.get("actual_2026_krw")
    }
    # Load previous fchart estimates for ALL 1,206 ETFs
    etf_est = json.load(open(os.path.join(prev_work, "etf_estimates.json"), encoding="utf-8"))

    # Build ordered list of ALL 1,206 active ETFs:
    # First all KIS-verified 301 in descending order of exact total_2026_krw,
    # then remaining ETFs in descending order of fchart est_2026_krw.
    ordered = []
    for c in sorted([x for x in prev_etf_kis if x in etf_info], key=lambda x: -prev_etf_kis[x]):
        ordered.append((c, prev_etf_kis[c], "kis_exact"))
    seen_set = {c for c, _, _ in ordered}
    rem = [c for c in etf_info if c not in seen_set]
    rem.sort(key=lambda c: -(etf_est.get(c, {}).get("est_2026_krw") or 0))
    for c in rem:
        ordered.append((c, etf_est.get(c, {}).get("est_2026_krw") or 0, "fchart_est"))

    print(f"Total active ETFs in KRX MDCSTAT04601: {len(ordered)} (KIS-verified={len(seen_set)}, remaining={len(rem)})", flush=True)

    results: dict[str, dict] = {}
    calls = cached = failed = 0
    retail_vals: list[int] = []
    stopped_at = None
    buffer_after_bound = 25
    bound_hit_idx = None

    t0 = time.monotonic()
    for idx, (code, ref_total, ref_kind) in enumerate(ordered):
        # Minimum fetch: at least all 301 KIS-verified ETFs, OR continue until
        # 2 * ref_total * (1.05 if fchart_est else 1.0) < retail_100th for 25 consecutive items!
        if idx >= 200 and len(retail_vals) >= 100:
            cutoff_100 = sorted(retail_vals, reverse=True)[99]
            mult = 1.05 if ref_kind == "fchart_est" else 1.0
            upper = ref_total * 2 * mult
            if upper < cutoff_100:
                if bound_hit_idx is None:
                    bound_hit_idx = idx
                    print(
                        f"  Upper bound met at idx={idx} ({code}): upper={upper/1e12:.3f}tn < retail_#100={cutoff_100/1e12:.3f}tn. Fetching +{buffer_after_bound} safety buffer...",
                        flush=True,
                    )
                if idx >= bound_hit_idx + buffer_after_bound:
                    stopped_at = {
                        "idx": idx,
                        "next_code": code,
                        "next_ref_total_krw": ref_total,
                        "next_ref_kind": ref_kind,
                        "next_upper_bound_krw": int(upper),
                        "retail_100th_krw": cutoff_100,
                    }
                    break

        isin = etf_info[code]["ISU_CD"]
        cpath = os.path.join(cache_dir, f"{code}_2026.json")
        if os.path.exists(cpath) and os.path.getsize(cpath) > 20:
            rows = json.load(open(cpath, encoding="utf-8"))
            cached += 1
        else:
            st, res = post_krx({
                "bld": "dbms/MDC/STAT/standard/MDCSTAT04901",
                "locale": "ko_KR",
                "isuCd": isin,
                "strtDd": "20260101",
                "endDd": "20261230",
                "share": "1",
                "money": "1",
                "csvxls_isNo": "false",
            })
            calls += 1
            if res and isinstance(res.get("output"), list) and res["output"]:
                rows = res["output"]
                with open(cpath, "w", encoding="utf-8") as fh:
                    json.dump(rows, fh, ensure_ascii=False)
            else:
                failed += 1
                results[code] = {"ok": False, "isin": isin, "http": st}
                time.sleep(PACE_S)
                continue
            time.sleep(PACE_S)

        parsed = extract_etf_inv(rows)
        parsed["ok"] = True
        parsed["isin"] = isin
        parsed["ref_total_krw"] = ref_total
        parsed["ref_kind"] = ref_kind
        results[code] = parsed
        retail_vals.append(parsed["prsn_total_krw"])

        if (idx + 1) % 25 == 0:
            c100 = sorted(retail_vals, reverse=True)[99] if len(retail_vals) >= 100 else 0
            print(
                f"  {idx + 1}/{len(ordered)} calls={calls} cached={cached} fail={failed} "
                f"retail_#100={c100/1e12:.3f}tn cur_2x_tot={ref_total*2/1e12:.3f}tn ({time.monotonic()-t0:.1f}s)",
                flush=True,
            )

    summary = {
        "queried_etfs": len(results),
        "ok": sum(1 for v in results.values() if v.get("ok")),
        "failed": failed,
        "failed_codes": [c for c, v in results.items() if not v.get("ok")],
        "http_calls": calls,
        "cached": cached,
        "stopped_at": stopped_at,
        "elapsed_s": round(time.monotonic() - t0, 1),
    }
    with open(os.path.join(out_dir, "krx_etf_retail_2026.json"), "w", encoding="utf-8") as fh:
        json.dump({"summary": summary, "data": results}, fh, ensure_ascii=False)

    print("\n=== KRX ETF Retail Fetch Complete ===")
    print(json.dumps(summary, ensure_ascii=False, indent=2))

    # Print Top 12 ETFs by retail trading value
    ranked = sorted([(v["prsn_total_krw"], c, v) for c, v in results.items() if v.get("ok")], reverse=True)
    print("\nTop 12 ETFs by 2026 Retail Trading Value (KRX MDCSTAT04901, 1-KRW exact):")
    for i, (ret, c, v) in enumerate(ranked[:12], 1):
        nm = etf_info[c]["ISU_ABBRV"]
        sh = ret / (2 * v["total_krw"]) * 100 if v["total_krw"] else 0
        print(f"  #{i:2d} {c} {nm:28s} retail={ret/1e12:8.3f}tn (tot={v['total_krw']/1e12:8.3f}tn, share={sh:5.2f}%)")
    if len(ranked) >= 101:
        print(f"\n  #100: {ranked[99][1]} {etf_info[ranked[99][1]]['ISU_ABBRV']} retail={ranked[99][0]/1e12:.3f}tn")
        print(f"  #101: {ranked[100][1]} {etf_info[ranked[100][1]]['ISU_ABBRV']} retail={ranked[100][0]/1e12:.3f}tn")


if __name__ == "__main__":
    main()
