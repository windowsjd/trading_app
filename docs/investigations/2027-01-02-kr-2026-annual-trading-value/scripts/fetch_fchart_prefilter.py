#!/usr/bin/env python3
"""Fetch Naver fchart daily OHLCV (count=260) for ALL eligible stocks and ALL ETFs
to compute ESTIMATE (sum close x volume over 2026-01-01..2026-12-30) and select
wide candidate shortlists for KIS API actual queries.

Estimates are strictly for candidate prefiltering, NEVER used for final ranking.
"""
from __future__ import annotations

import concurrent.futures
import json
import os
import re
import socket
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36"
W0, W1 = "20260101", "20261230"
WORKERS = 4
PER_WORKER_SLEEP = 0.15


def fetch_one(code: str, out_dir: str) -> tuple[str, str]:
    dst = os.path.join(out_dir, f"{code}.xml")
    if os.path.exists(dst) and os.path.getsize(dst) > 150:
        return code, "cached"
    url = f"https://fchart.stock.naver.com/sise.nhn?symbol={urllib.parse.quote(code)}&timeframe=day&count=260&requestType=0"
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
    last_err = ""
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                status, body = resp.status, resp.read()
            if status == 200 and b"<chartdata" in body:
                with open(dst, "wb") as fh:
                    fh.write(body)
                time.sleep(PER_WORKER_SLEEP)
                return code, "ok"
            last_err = f"http_{status}"
        except Exception as exc:
            last_err = type(exc).__name__
        time.sleep(1.5 * (attempt + 1))
    return code, f"fail:{last_err}"


def parse_fchart(path: str) -> list[tuple[str, int, int, int, int, int]]:
    raw = open(path, "rb").read().decode("cp949", errors="replace")
    rows = []
    for m in re.finditer(r'<item data="([^"]+)"', raw):
        parts = m.group(1).split("|")
        if len(parts) != 6:
            continue
        d, o, h, l, c, v = parts
        try:
            rows.append((d, int(o), int(h), int(l), int(c), int(v)))
        except ValueError:
            continue
    return rows


def main() -> None:
    socket.getaddrinfo("fchart.stock.naver.com", 443)
    raw_dir, work_dir = sys.argv[1], sys.argv[2]
    fchart_dir = os.path.join(raw_dir, "naver_fchart")
    os.makedirs(fchart_dir, exist_ok=True)

    stock_codes = [ln.strip() for ln in open(os.path.join(work_dir, "fchart_stock_codes.txt")) if ln.strip()]
    etf_codes = [ln.strip() for ln in open(os.path.join(work_dir, "fchart_etf_codes.txt")) if ln.strip()]
    all_codes = list(dict.fromkeys(stock_codes + etf_codes))
    print(f"Fetching fchart for {len(all_codes)} codes (stocks={len(stock_codes)}, etfs={len(etf_codes)})...", flush=True)

    t0 = time.monotonic()
    ok = cached = fail = 0
    failures = []
    lock = threading.Lock()
    done = 0

    with concurrent.futures.ThreadPoolExecutor(max_workers=WORKERS) as ex:
        futs = [ex.submit(fetch_one, c, fchart_dir) for c in all_codes]
        for fut in concurrent.futures.as_completed(futs):
            code, st = fut.result()
            with lock:
                done += 1
                if st == "ok":
                    ok += 1
                elif st == "cached":
                    cached += 1
                else:
                    fail += 1
                    failures.append((code, st))
                if done % 400 == 0 or done == len(all_codes):
                    el = time.monotonic() - t0
                    print(f"  {done}/{len(all_codes)} ok={ok} cached={cached} fail={fail} ({el:.1f}s)", flush=True)

    # Parse all fchart files and compute 2026 estimates
    def eval_group(codes: list[str]) -> tuple[dict[str, dict], list[str]]:
        est: dict[str, dict] = {}
        miss: list[str] = []
        for code in codes:
            p = os.path.join(fchart_dir, f"{code}.xml")
            if not os.path.exists(p):
                miss.append(code)
                continue
            rows = [r for r in parse_fchart(p) if W0 <= r[0] <= W1]
            total = sum(r[4] * r[5] for r in rows)
            max_jump = 0.0
            for a, b in zip(rows, rows[1:]):
                if a[4] > 0 and b[4] > 0:
                    max_jump = max(max_jump, abs(b[4] / a[4] - 1))
            est[code] = {
                "est_2026_krw": total,
                "rows_2026": len(rows),
                "zero_vol_rows": sum(1 for r in rows if r[5] == 0),
                "first_date": rows[0][0] if rows else None,
                "last_date": rows[-1][0] if rows else None,
                "max_abs_close_jump": round(max_jump, 4),
            }
        ranked = sorted(est, key=lambda c: -est[c]["est_2026_krw"])
        for i, c in enumerate(ranked, 1):
            est[c]["est_rank"] = i
        return est, miss

    stocks_uni = json.load(open(os.path.join(work_dir, "stocks_universe.json"), encoding="utf-8"))
    etfs_uni = json.load(open(os.path.join(work_dir, "etfs_universe.json"), encoding="utf-8"))
    app_reg = json.load(open(os.path.join(work_dir, "app_registered.json"), encoding="utf-8"))
    oct_delisted = json.load(open(os.path.join(work_dir, "oct_delisted_etfs.json"), encoding="utf-8"))

    stock_est, stock_miss = eval_group(stock_codes)
    etf_est, etf_miss = eval_group(etf_codes)

    with open(os.path.join(work_dir, "stock_estimates.json"), "w", encoding="utf-8") as fh:
        json.dump(stock_est, fh, ensure_ascii=False)
    with open(os.path.join(work_dir, "etf_estimates.json"), "w", encoding="utf-8") as fh:
        json.dump(etf_est, fh, ensure_ascii=False)

    # Build wide Stage-1 KIS Y candidate lists
    s_ranked = sorted(stock_est, key=lambda c: -stock_est[c]["est_2026_krw"])
    s_top260 = s_ranked[:260]
    s_jump_extra = [
        c for c in s_ranked[260:600] if stock_est[c]["max_abs_close_jump"] >= 0.45
    ]
    s_candidates = list(dict.fromkeys(s_top260 + list(app_reg.keys()) + stock_miss + s_jump_extra))

    e_active_codes = [c for c in etf_codes if c in etfs_uni]
    e_ranked = sorted([c for c in e_active_codes if c in etf_est], key=lambda c: -etf_est[c]["est_2026_krw"])
    e_top260 = e_ranked[:260]
    e_by_aum = sorted(
        e_active_codes,
        key=lambda c: -(etfs_uni[c].get("naver_etf_market_sum_100m") or 0),
    )[:120]
    e_by_dayval = sorted(
        e_active_codes,
        key=lambda c: -(etfs_uni[c].get("naver_etf_amonut_1m") or 0),
    )[:120]
    e_jump_extra = [
        c for c in e_ranked[260:600] if etf_est[c]["max_abs_close_jump"] >= 0.35
    ]
    e_candidates = list(
        dict.fromkeys(
            e_top260 + e_by_aum + e_by_dayval + etf_miss + e_jump_extra + sorted(oct_delisted.keys())
        )
    )

    with open(os.path.join(work_dir, "kis_stage1_stocks.txt"), "w", encoding="utf-8") as fh:
        for c in s_candidates:
            fh.write(c + "\n")
    with open(os.path.join(work_dir, "kis_stage1_etfs.txt"), "w", encoding="utf-8") as fh:
        for c in e_candidates:
            fh.write(c + "\n")

    print("\n=== Prefilter Summary ===")
    print(f"Fchart failures: {len(failures)} {failures[:20]}")
    print(f"Stock candidates for KIS Stage-1 (Y): {len(s_candidates)} (top260 + app70 + miss={len(stock_miss)} + jump={len(s_jump_extra)})")
    for k in (1, 10, 50, 100, 120, 150, 200, 260, 261):
        if k <= len(s_ranked):
            c = s_ranked[k - 1]
            print(f"  Stock est #{k:3d}: {c} {stocks_uni[c]['name_ko']:18s} {stock_est[c]['est_2026_krw']/1e12:8.3f} tn ({stock_est[c]['rows_2026']}d)")
    print(f"ETF candidates for KIS Stage-1 (Y): {len(e_candidates)} (top260 + aum/dayval + miss={len(etf_miss)} + jump={len(e_jump_extra)} + delisted={len(oct_delisted)})")
    for k in (1, 10, 50, 100, 120, 150, 200, 260, 261):
        if k <= len(e_ranked):
            c = e_ranked[k - 1]
            print(f"  ETF   est #{k:3d}: {c} {etfs_uni[c]['name_ko']:26s} {etf_est[c]['est_2026_krw']/1e12:8.3f} tn ({etf_est[c]['rows_2026']}d)")
    print("Oct-delisted ETFs fchart estimates:")
    for c, nm in sorted(oct_delisted.items()):
        v = etf_est.get(c, {}).get("est_2026_krw", 0)
        print(f"  Delisted ETF {c} {nm}: {v/1e12:.4f} tn")


if __name__ == "__main__":
    main()
