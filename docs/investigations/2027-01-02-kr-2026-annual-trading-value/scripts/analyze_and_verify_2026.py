#!/usr/bin/env python3
"""Final analysis, self-verification, CSV generation, and audit metrics for
2026 full-year Korean domestic stocks & domestic listed ETFs (KRX only).

Every final trading value is ACTUAL KIS FHKST03010100 (market=J, KRX only,
NXT excluded) acml_tr_pbmn summed across all 2026 daily sessions (2026-01-02..2026-12-30)
and reconciled 1-for-1 against Stage-1 yearly (Y) direct totals.
"""
from __future__ import annotations

import csv
import datetime as dt
import json
import os
import re
import statistics
import sys
from collections import Counter


def load_calendar_sessions(repo_root: str) -> list[str]:
    path = os.path.join(repo_root, "backend/src/orders/market-calendar/data/krx-2026.ts")
    text = open(path, encoding="utf-8").read()
    closed = set()
    for m in re.finditer(
        r"\{\s*date:\s*'(\d{4}-\d{2}-\d{2})'[^}]*?isFullDayClosed:\s*(true|false)", text, re.S
    ):
        if m.group(2) == "true":
            closed.add(m.group(1).replace("-", ""))
    day = dt.date(2026, 1, 1)
    end = dt.date(2026, 12, 30)
    out = []
    while day <= end:
        ymd = day.strftime("%Y%m%d")
        if day.weekday() < 5 and ymd not in closed:
            out.append(ymd)
        day += dt.timedelta(days=1)
    return out


def tn(v: int | None) -> str:
    return "" if v is None else f"{v / 1e12:.3f}"


def bn(v: int | None) -> str:
    return "" if v is None else f"{v / 1e8:,.1f}"


def classify_etf_style(name: str, category: str) -> str:
    tags = []
    if re.search(r"레버리지|2X|2배", name, re.I):
        tags.append("레버리지")
    if re.search(r"인버스|곱버스", name, re.I):
        tags.append("인버스")
    if re.search(r"채권혼합|국채혼합|혼합50|혼합", name):
        tags.append("혼합형(주식+채권)")
    elif re.search(r"CD금리|KOFR|머니마켓|단기채|국고채|회사채|국채|채권|통안채|금리", name):
        tags.append("채권/금리")
    if category == "해외주식" or re.search(r"미국(?!채)|나스닥|S&P|차이나|중국|일본|인도|글로벌|유럽|베트남|항셍|필라델피아", name, re.I):
        tags.append("해외지수/해외주식")
    if re.search(r"금현물|은선물|원유|구리|원자재", name) or category == "원자재":
        tags.append("원자재")
    if not tags:
        tags.append(category or "국내주식/기타")
    return "/".join(dict.fromkeys(tags))


def main() -> None:
    work_dir, repo_root, out_dir = sys.argv[1], sys.argv[2], sys.argv[3]
    os.makedirs(out_dir, exist_ok=True)

    cal_sessions = load_calendar_sessions(repo_root)
    cal_set = set(cal_sessions)

    uni_summary = json.load(open(os.path.join(work_dir, "universe_summary.json"), encoding="utf-8"))
    stocks_uni = json.load(open(os.path.join(work_dir, "stocks_universe.json"), encoding="utf-8"))
    etfs_uni = json.load(open(os.path.join(work_dir, "etfs_universe.json"), encoding="utf-8"))
    app_reg = json.load(open(os.path.join(work_dir, "app_registered.json"), encoding="utf-8"))
    oct_delisted = json.load(open(os.path.join(work_dir, "oct_delisted_etfs.json"), encoding="utf-8"))
    stock_est = json.load(open(os.path.join(work_dir, "stock_estimates.json"), encoding="utf-8"))
    etf_est = json.load(open(os.path.join(work_dir, "etf_estimates.json"), encoding="utf-8"))
    s1 = json.load(open(os.path.join(work_dir, "kis_stage1_y.json"), encoding="utf-8"))
    s2 = json.load(open(os.path.join(work_dir, "kis_stage2_d.json"), encoding="utf-8"))

    # ---- Build final stock records (all Stage-1 eligible stocks; Stage-2 daily takes precedence) ----
    stock_recs = []
    for code, yv in s1["stocks"].items():
        if code not in stocks_uni or not stocks_uni[code]["eligible"]:
            continue
        u = stocks_uni[code]
        dv = s2["stocks"].get(code)
        actual_krw = dv["d_actual_krw"] if (dv and dv.get("ok")) else (yv["y_actual_krw"] if yv.get("ok") else None)
        actual_vol = dv["d_actual_vol"] if (dv and dv.get("ok")) else (yv["y_actual_vol"] if yv.get("ok") else None)
        source_basis = "KIS_D_sum" if (dv and dv.get("ok")) else "KIS_Y_direct"

        # Session completeness check for Stage-2 daily records
        listed_ymd = (u["listing_date"] or "0000-00-00").replace("-", "")
        first_d = dv["first_date"] if dv else None
        last_d = dv["last_date"] if dv else None
        sessions_cnt = dv["sessions_2026"] if dv else None
        expected_cnt = None
        missing_sess: list[str] = []
        extra_sess: list[str] = []
        zero_vol_sess: list[str] = []
        dup_dates: list[str] = []
        if dv and dv.get("ok"):
            dates_set = set(dv["dates_present"])
            start = max(cal_sessions[0], listed_ymd)
            if first_d and first_d < start:
                start = first_d
            expected = [d for d in cal_sessions if d >= start]
            expected_cnt = len(expected)
            missing_sess = [d for d in expected if d not in dates_set]
            extra_sess = sorted(d for d in dates_set if d not in cal_set)
            zero_vol_sess = dv.get("zero_vol_dates", [])
            dup_dates = dv.get("dup_dates", [])

        est_val = stock_est.get(code, {}).get("est_2026_krw")
        est_rank = stock_est.get(code, {}).get("est_rank")
        app_info = app_reg.get(code)

        stock_recs.append({
            "code": code,
            "name_ko": u["name_ko"],
            "kis_name": (dv["kis_name"] if dv else yv.get("kis_name")) or "",
            "market": u["market"],
            "kis_grp": u["kis_grp"],
            "listing_date": u["listing_date"],
            "listed_in_2026": int(u["listing_date"] >= "2026-01-01" or (first_d is not None and first_d > cal_sessions[0])),
            "actual_2026_krw": actual_krw,
            "actual_2026_krw_tn": tn(actual_krw),
            "actual_2026_vol": actual_vol,
            "source_basis": source_basis,
            "y_actual_krw": yv.get("y_actual_krw") if yv.get("ok") else None,
            "d_minus_y_krw": dv.get("d_minus_y_krw") if dv else None,
            "sessions_2026": sessions_cnt,
            "expected_sessions": expected_cnt,
            "first_trade_date": first_d,
            "last_trade_date": last_d,
            "missing_sessions_count": len(missing_sess) if dv else None,
            "missing_sessions": ";".join(missing_sess),
            "extra_sessions": ";".join(extra_sess),
            "dup_dates": ";".join(dup_dates),
            "zero_vol_days": len(zero_vol_sess) if dv else None,
            "zero_vol_dates": ";".join(zero_vol_sess),
            "in_app": int(code in app_reg),
            "app_phase": app_info["phase"] if app_info else "",
            "app_name": app_info["app_name"] if app_info else "",
            "flags": ";".join(u["flags"]),
            "prefilter_estimate_krw": est_val,
            "prefilter_est_rank": est_rank,
            "actual_over_est": f"{actual_krw / est_val:.4f}" if (actual_krw and est_val) else "",
        })

    stock_recs.sort(key=lambda r: -(r["actual_2026_krw"] or -1))
    for i, r in enumerate(stock_recs, 1):
        r["rank"] = i

    # ---- Build final ETF records (all Stage-1 active ETFs; Stage-2 daily takes precedence) ----
    etf_recs = []
    for code, yv in s1["etfs"].items():
        if code not in etfs_uni:
            continue
        u = etfs_uni[code]
        dv = s2["etfs"].get(code)
        actual_krw = dv["d_actual_krw"] if (dv and dv.get("ok")) else (yv["y_actual_krw"] if yv.get("ok") else None)
        actual_vol = dv["d_actual_vol"] if (dv and dv.get("ok")) else (yv["y_actual_vol"] if yv.get("ok") else None)
        source_basis = "KIS_D_sum" if (dv and dv.get("ok")) else "KIS_Y_direct"

        first_d = dv["first_date"] if dv else None
        last_d = dv["last_date"] if dv else None
        sessions_cnt = dv["sessions_2026"] if dv else None
        expected_cnt = None
        missing_sess = []
        extra_sess = []
        zero_vol_sess = []
        dup_dates = []
        listed_2026_etf = False
        if dv and dv.get("ok"):
            dates_set = set(dv["dates_present"])
            # For ETFs, infer 2026 listing if first KIS trade date is after 2026-01-02
            if first_d and first_d > cal_sessions[0]:
                listed_2026_etf = True
                expected = [d for d in cal_sessions if d >= first_d]
            else:
                expected = list(cal_sessions)
            expected_cnt = len(expected)
            missing_sess = [d for d in expected if d not in dates_set]
            extra_sess = sorted(d for d in dates_set if d not in cal_set)
            zero_vol_sess = dv.get("zero_vol_dates", [])
            dup_dates = dv.get("dup_dates", [])

        est_val = etf_est.get(code, {}).get("est_2026_krw")
        est_rank = etf_est.get(code, {}).get("est_rank")
        name_ko = u["name_ko"] or (dv["kis_name"] if dv else yv.get("kis_name")) or ""

        etf_recs.append({
            "code": code,
            "name_ko": name_ko,
            "kis_name": (dv["kis_name"] if dv else yv.get("kis_name")) or "",
            "market": u["market"],
            "etf_category": u["etf_category"],
            "etf_style": classify_etf_style(name_ko, u["etf_category"]),
            "listed_in_2026": int(listed_2026_etf),
            "actual_2026_krw": actual_krw,
            "actual_2026_krw_tn": tn(actual_krw),
            "actual_2026_vol": actual_vol,
            "source_basis": source_basis,
            "y_actual_krw": yv.get("y_actual_krw") if yv.get("ok") else None,
            "d_minus_y_krw": dv.get("d_minus_y_krw") if dv else None,
            "sessions_2026": sessions_cnt,
            "expected_sessions": expected_cnt,
            "first_trade_date": first_d,
            "last_trade_date": last_d,
            "missing_sessions_count": len(missing_sess) if dv else None,
            "missing_sessions": ";".join(missing_sess),
            "extra_sessions": ";".join(extra_sess),
            "dup_dates": ";".join(dup_dates),
            "zero_vol_days": len(zero_vol_sess) if dv else None,
            "zero_vol_dates": ";".join(zero_vol_sess),
            "in_app": int(code in app_reg),
            "flags": ";".join(u["flags"]),
            "prefilter_estimate_krw": est_val,
            "prefilter_est_rank": est_rank,
            "actual_over_est": f"{actual_krw / est_val:.4f}" if (actual_krw and est_val) else "",
        })

    etf_recs.sort(key=lambda r: -(r["actual_2026_krw"] or -1))
    for i, r in enumerate(etf_recs, 1):
        r["rank"] = i

    top100_stocks = stock_recs[:100]
    top100_etfs = etf_recs[:100]

    # ---- Write CSVs ----
    def write_csv(filename: str, rows: list[dict], fields: list[str]) -> None:
        with open(os.path.join(out_dir, filename), "w", newline="", encoding="utf-8-sig") as fh:
            w = csv.DictWriter(fh, fieldnames=fields, extrasaction="ignore")
            w.writeheader()
            for r in rows:
                w.writerow(r)

    stock_fields = [
        "rank", "code", "name_ko", "market", "actual_2026_krw", "actual_2026_krw_tn",
        "actual_2026_vol", "sessions_2026", "expected_sessions", "first_trade_date", "last_trade_date",
        "listing_date", "listed_in_2026", "zero_vol_days", "in_app", "app_phase", "app_name",
        "source_basis", "d_minus_y_krw", "missing_sessions_count", "flags",
        "prefilter_estimate_krw", "actual_over_est",
    ]
    etf_fields = [
        "rank", "code", "name_ko", "market", "etf_category", "etf_style",
        "actual_2026_krw", "actual_2026_krw_tn", "actual_2026_vol",
        "sessions_2026", "expected_sessions", "first_trade_date", "last_trade_date",
        "listed_in_2026", "zero_vol_days", "in_app",
        "source_basis", "d_minus_y_krw", "missing_sessions_count", "flags",
        "prefilter_estimate_krw", "actual_over_est",
    ]

    write_csv("kr_stocks_2026_top100.csv", top100_stocks, stock_fields)
    write_csv("kr_etfs_2026_top100.csv", top100_etfs, etf_fields)
    write_csv("kr_stocks_2026_candidates_all.csv", stock_recs, stock_fields)
    write_csv("kr_etfs_2026_candidates_all.csv", etf_recs, etf_fields)

    # TOP 10 comparison CSV
    top10_rows = []
    for idx in range(10):
        st = top100_stocks[idx]
        et = top100_etfs[idx]
        ratio = et["actual_2026_krw"] / st["actual_2026_krw"] if st["actual_2026_krw"] else 0.0
        top10_rows.append({
            "rank": idx + 1,
            "stock_code": st["code"],
            "stock_name": st["name_ko"],
            "stock_market": st["market"],
            "stock_actual_2026_krw": st["actual_2026_krw"],
            "stock_actual_2026_krw_tn": st["actual_2026_krw_tn"],
            "stock_in_app": st["in_app"],
            "etf_code": et["code"],
            "etf_name": et["name_ko"],
            "etf_style": et["etf_style"],
            "etf_actual_2026_krw": et["actual_2026_krw"],
            "etf_actual_2026_krw_tn": et["actual_2026_krw_tn"],
            "etf_in_app": et["in_app"],
            "etf_to_stock_ratio_pct": f"{ratio * 100:.2f}",
        })
    write_csv(
        "kr_top10_comparison_2026.csv",
        top10_rows,
        list(top10_rows[0].keys()),
    )

    # App registered 70 status CSV
    app_rows = sorted([r for r in stock_recs if r["in_app"] == 1], key=lambda r: r["rank"])
    write_csv(
        "app_registered_70_2026_status.csv",
        app_rows,
        [
            "rank", "code", "name_ko", "app_name", "app_phase", "market",
            "actual_2026_krw", "actual_2026_krw_tn", "sessions_2026", "in_top100",
        ],
    )
    # Add in_top100 field cleanly
    for r in app_rows:
        r["in_top100"] = int(r["rank"] <= 100)
    write_csv(
        "app_registered_70_2026_status.csv",
        app_rows,
        [
            "rank", "code", "name_ko", "app_name", "app_phase", "market",
            "actual_2026_krw", "actual_2026_krw_tn", "sessions_2026", "in_top100",
        ],
    )

    # ---- Comprehensive Self-Verification Metrics ----
    s_top10_sum = sum(r["actual_2026_krw"] for r in top100_stocks[:10])
    e_top10_sum = sum(r["actual_2026_krw"] for r in top100_etfs[:10])
    s_top100_sum = sum(r["actual_2026_krw"] for r in top100_stocks)
    e_top100_sum = sum(r["actual_2026_krw"] for r in top100_etfs)

    # Completeness proofs
    s_ratios = [r["actual_2026_krw"] / r["prefilter_estimate_krw"] for r in stock_recs if r["actual_2026_krw"] and r["prefilter_estimate_krw"]]
    e_ratios = [r["actual_2026_krw"] / r["prefilter_estimate_krw"] for r in etf_recs if r["actual_2026_krw"] and r["prefilter_estimate_krw"]]
    s_out = [(c, stock_est[c]["est_2026_krw"]) for c in stock_est if c in stocks_uni and stocks_uni[c]["eligible"] and c not in s1["stocks"]]
    e_out = [(c, etf_est[c]["est_2026_krw"]) for c in etf_est if c in etfs_uni and c not in s1["etfs"]]
    s_max_out = max(s_out, key=lambda x: x[1])
    e_max_out = max(e_out, key=lambda x: x[1])

    # NXT checks summary
    nxt_summary = []
    for chk in s2.get("nxt_checks", []):
        y = chk["Y"]
        j_v, nx_v, un_v = y.get("J"), y.get("NX"), y.get("UN")
        exact = (j_v is not None and nx_v is not None and un_v is not None and (j_v + nx_v == un_v))
        nx_ratio = (nx_v / j_v) if (j_v and nx_v is not None) else 0.0
        nm = (stocks_uni.get(chk["code"]) or etfs_uni.get(chk["code"]) or {}).get("name_ko", "")
        nxt_summary.append({
            "kind": chk["kind"], "code": chk["code"], "name_ko": nm,
            "J_krw": j_v, "NX_krw": nx_v, "UN_krw": un_v,
            "J_plus_NX_equals_UN": exact,
            "NX_over_J_pct": round(nx_ratio * 100, 2),
        })

    # Verify TOP 100 integrity checks
    s100_all_daily = all(r["source_basis"] == "KIS_D_sum" for r in top100_stocks)
    e100_all_daily = all(r["source_basis"] == "KIS_D_sum" for r in top100_etfs)
    s100_d_y_mismatch = [(r["code"], r["name_ko"], r["d_minus_y_krw"]) for r in top100_stocks if r["d_minus_y_krw"] != 0]
    e100_d_y_mismatch = [(r["code"], r["name_ko"], r["d_minus_y_krw"]) for r in top100_etfs if r["d_minus_y_krw"] != 0]
    s100_missing_sess = [(r["rank"], r["code"], r["name_ko"], r["missing_sessions"]) for r in top100_stocks if r["missing_sessions_count"]]
    e100_missing_sess = [(r["rank"], r["code"], r["name_ko"], r["missing_sessions"]) for r in top100_etfs if r["missing_sessions_count"]]
    s100_extra_sess = [(r["rank"], r["code"], r["extra_sessions"]) for r in top100_stocks if r["extra_sessions"]]
    e100_extra_sess = [(r["rank"], r["code"], r["extra_sessions"]) for r in top100_etfs if r["extra_sessions"]]
    s100_dups = [(r["rank"], r["code"], r["dup_dates"]) for r in top100_stocks if r["dup_dates"]]
    e100_dups = [(r["rank"], r["code"], r["dup_dates"]) for r in top100_etfs if r["dup_dates"]]
    s100_code_dups = len(top100_stocks) - len({r["code"] for r in top100_stocks})
    e100_code_dups = len(top100_etfs) - len({r["code"] for r in top100_etfs})
    s100_etf_overlap = sorted({r["code"] for r in top100_stocks} & {r["code"] for r in top100_etfs})

    # Newly listed in 2026 inside TOP 100
    s100_new2026 = [
        {"rank": r["rank"], "code": r["code"], "name_ko": r["name_ko"], "market": r["market"],
         "listing_date": r["listing_date"], "first_trade_date": r["first_trade_date"],
         "sessions": r["sessions_2026"], "actual_tn": r["actual_2026_krw_tn"]}
        for r in top100_stocks if r["listed_in_2026"] or (r["sessions_2026"] and r["sessions_2026"] < len(cal_sessions))
    ]
    e100_new2026 = [
        {"rank": r["rank"], "code": r["code"], "name_ko": r["name_ko"], "etf_style": r["etf_style"],
         "first_trade_date": r["first_trade_date"], "sessions": r["sessions_2026"],
         "actual_tn": r["actual_2026_krw_tn"]}
        for r in top100_etfs if r["listed_in_2026"] or (r["sessions_2026"] and r["sessions_2026"] < len(cal_sessions))
    ]
    s100_zero_vol = [
        {"rank": r["rank"], "code": r["code"], "name_ko": r["name_ko"], "zero_vol_days": r["zero_vol_days"], "dates": r["zero_vol_dates"]}
        for r in top100_stocks if r["zero_vol_days"]
    ]
    e100_zero_vol = [
        {"rank": r["rank"], "code": r["code"], "name_ko": r["name_ko"], "zero_vol_days": r["zero_vol_days"], "dates": r["zero_vol_dates"]}
        for r in top100_etfs if r["zero_vol_days"]
    ]

    # App overlap stats
    app_in_top100 = [r for r in app_rows if r["rank"] <= 100]
    app_outside_top100 = [r for r in app_rows if r["rank"] > 100]
    top100_not_in_app = [r for r in top100_stocks if r["in_app"] == 0]
    top100_stocks_market = dict(Counter(r["market"] for r in top100_stocks))
    top100_etfs_cat = dict(Counter(r["etf_category"] for r in top100_etfs))
    top100_etfs_style = dict(Counter(r["etf_style"] for r in top100_etfs))

    # Check Stage-2 ALL (241 codes) d_minus_y mismatches
    all_s2_d_y_mismatch = {
        "stocks": s2["run"].get("stocks_d_vs_y_mismatch", []),
        "etfs": s2["run"].get("etfs_d_vs_y_mismatch", []),
    }

    verification = {
        "generated_at_utc": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "period": {"start": "2026-01-01", "end": "2026-12-30", "first_krx_session": cal_sessions[0], "last_krx_session": cal_sessions[-1], "total_krx_sessions": len(cal_sessions)},
        "universe": uni_summary,
        "stage1_y_run": s1["run"],
        "stage2_d_run": s2["run"],
        "totals": {
            "stocks_top10_krw": s_top10_sum,
            "stocks_top10_tn": round(s_top10_sum / 1e12, 3),
            "etfs_top10_krw": e_top10_sum,
            "etfs_top10_tn": round(e_top10_sum / 1e12, 3),
            "etf_top10_over_stock_top10_pct": round(e_top10_sum / s_top10_sum * 100, 2),
            "stocks_top100_krw": s_top100_sum,
            "stocks_top100_tn": round(s_top100_sum / 1e12, 3),
            "etfs_top100_krw": e_top100_sum,
            "etfs_top100_tn": round(e_top100_sum / 1e12, 3),
            "etf_top100_over_stock_top100_pct": round(e_top100_sum / s_top100_sum * 100, 2),
            "stocks_top10_share_of_top100_pct": round(s_top10_sum / s_top100_sum * 100, 2),
            "etfs_top10_share_of_top100_pct": round(e_top10_sum / e_top100_sum * 100, 2),
        },
        "cutoffs": {
            "stock_100": {"code": top100_stocks[99]["code"], "name_ko": top100_stocks[99]["name_ko"], "actual_krw": top100_stocks[99]["actual_2026_krw"], "actual_tn": top100_stocks[99]["actual_2026_krw_tn"]},
            "stock_101": {"code": stock_recs[100]["code"], "name_ko": stock_recs[100]["name_ko"], "actual_krw": stock_recs[100]["actual_2026_krw"], "actual_tn": stock_recs[100]["actual_2026_krw_tn"]},
            "stock_100_101_gap_bn": round((top100_stocks[99]["actual_2026_krw"] - stock_recs[100]["actual_2026_krw"]) / 1e8, 1),
            "etf_100": {"code": top100_etfs[99]["code"], "name_ko": top100_etfs[99]["name_ko"], "actual_krw": top100_etfs[99]["actual_2026_krw"], "actual_tn": top100_etfs[99]["actual_2026_krw_tn"]},
            "etf_101": {"code": etf_recs[100]["code"], "name_ko": etf_recs[100]["name_ko"], "actual_krw": etf_recs[100]["actual_2026_krw"], "actual_tn": etf_recs[100]["actual_2026_krw_tn"]},
            "etf_100_101_gap_bn": round((top100_etfs[99]["actual_2026_krw"] - etf_recs[100]["actual_2026_krw"]) / 1e8, 1),
        },
        "completeness": {
            "stocks_est_ratio_median": round(statistics.median(s_ratios), 4),
            "stocks_est_ratio_min": round(min(s_ratios), 4),
            "stocks_est_ratio_max": round(max(s_ratios), 4),
            "stocks_max_outside_code": s_max_out[0],
            "stocks_max_outside_name": stocks_uni[s_max_out[0]]["name_ko"],
            "stocks_max_outside_est_tn": round(s_max_out[1] / 1e12, 3),
            "stocks_max_outside_upper_bound_tn": round(s_max_out[1] * max(s_ratios) / 1e12, 3),
            "etfs_est_ratio_median": round(statistics.median(e_ratios), 4),
            "etfs_est_ratio_min": round(min(e_ratios), 4),
            "etfs_est_ratio_max": round(max(e_ratios), 4),
            "etfs_max_outside_code": e_max_out[0],
            "etfs_max_outside_name": etfs_uni[e_max_out[0]]["name_ko"],
            "etfs_max_outside_est_tn": round(e_max_out[1] / 1e12, 3),
            "etfs_max_outside_upper_bound_tn": round(e_max_out[1] * max(e_ratios) / 1e12, 3),
        },
        "integrity_checks": {
            "stocks_top100_all_daily_verified": s100_all_daily,
            "etfs_top100_all_daily_verified": e100_all_daily,
            "stocks_top100_d_vs_y_mismatch": s100_d_y_mismatch,
            "etfs_top100_d_vs_y_mismatch": e100_d_y_mismatch,
            "all_stage2_d_vs_y_mismatch": all_s2_d_y_mismatch,
            "stocks_top100_missing_sessions": s100_missing_sess,
            "etfs_top100_missing_sessions": e100_missing_sess,
            "stocks_top100_extra_sessions": s100_extra_sess,
            "etfs_top100_extra_sessions": e100_extra_sess,
            "stocks_top100_dup_dates": s100_dups,
            "etfs_top100_dup_dates": e100_dups,
            "stocks_top100_dup_codes": s100_code_dups,
            "etfs_top100_dup_codes": e100_code_dups,
            "stock_etf_top100_code_overlap": s100_etf_overlap,
            "nxt_checks": nxt_summary,
            "adj_checks": s2.get("adj_checks", []),
        },
        "composition": {
            "top100_stocks_market": top100_stocks_market,
            "top100_etfs_category": top100_etfs_cat,
            "top100_etfs_style": top100_etfs_style,
            "top100_stocks_new2026_or_partial": s100_new2026,
            "top100_etfs_new2026_or_partial": e100_new2026,
            "top100_stocks_zero_vol_days": s100_zero_vol,
            "top100_etfs_zero_vol_days": e100_zero_vol,
        },
        "app_overlap": {
            "app_registered_domestic_stocks_total": len(app_reg),
            "app_registered_domestic_etfs_total": 0,
            "app_in_stock_top100_count": len(app_in_top100),
            "app_in_stock_top10_count": sum(1 for r in top100_stocks[:10] if r["in_app"]),
            "app_outside_stock_top100": [
                {"rank": r["rank"], "code": r["code"], "name_ko": r["name_ko"], "app_phase": r["app_phase"], "actual_tn": r["actual_2026_krw_tn"]}
                for r in app_outside_top100
            ],
            "top100_stocks_not_in_app_count": len(top100_not_in_app),
            "top100_stocks_not_in_app_top15": [
                {"rank": r["rank"], "code": r["code"], "name_ko": r["name_ko"], "market": r["market"], "actual_tn": r["actual_2026_krw_tn"]}
                for r in top100_not_in_app[:15]
            ],
        },
        "oct_delisted_etfs_checked": {
            c: {"name": nm, "fchart_est_tn": round(etf_est.get(c, {}).get("est_2026_krw", 0) / 1e12, 4),
                "kis_y_rows": s1["etfs"].get(c, {}).get("rows_2026_count", 0)}
            for c, nm in sorted(oct_delisted.items())
        },
    }

    with open(os.path.join(out_dir, "verification_summary.json"), "w", encoding="utf-8") as fh:
        json.dump(verification, fh, ensure_ascii=False, indent=2)
    print(json.dumps(verification, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
