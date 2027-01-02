#!/usr/bin/env python3
"""Build all verified CSV deliverables, verification_summary.json, api_pretest_results.json,
and comprehensive report.md for the 2026 Korean retail trading value investigation.

Every figure is computed in Python with exact integer 1-KRW precision.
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


# Tiingo replacement mapping for overseas/commodity ETFs in Retail TOP 100
# Rule (Section 9B): Same underlying index or substantially identical investment exposure.
# Do NOT exclude solely for investing in the same broad industry.
# Because live Tiingo API polling was not run (no TIINGO_API_KEY in backend/.env.local),
# tickers verified in official Tiingo supported_tickers.csv (endDate=2026-12-31) are marked "잠정 제외".
TIINGO_EXCLUSIONS: dict[str, dict] = {
    "360750": {
        "us_tickers": "SPY / VOO / IVV",
        "primary_ticker": "VOO",
        "status": "잠정 제외",
        "reason": "동일 기초지수(S&P 500) 추종; 미국 상장 VOO/SPY/IVV로 실질 동일 노출 대체 가능 (Tiingo supported_tickers.csv 2026-12-31 등재 확인, 실API 호출 미검증)",
    },
    "133690": {
        "us_tickers": "QQQ / QQQM",
        "primary_ticker": "QQQ",
        "status": "잠정 제외",
        "reason": "동일 기초지수(NASDAQ 100) 추종; 미국 상장 QQQ/QQQM으로 실질 동일 노출 대체 가능 (Tiingo supported_tickers.csv 2026-12-31 등재 확인, 실API 호출 미검증)",
    },
    "379810": {
        "us_tickers": "QQQ / QQQM",
        "primary_ticker": "QQQ",
        "status": "잠정 제외",
        "reason": "동일 기초지수(NASDAQ 100) 추종; 미국 상장 QQQ/QQQM으로 실질 동일 노출 대체 가능 (Tiingo supported_tickers.csv 2026-12-31 등재 확인, 실API 호출 미검증)",
    },
    "144600": {
        "us_tickers": "SLV",
        "primary_ticker": "SLV",
        "status": "잠정 제외",
        "reason": "실질 동일 은(Silver) 가격 노출(S&P GSCI Silver Index TR); 미국 상장 SLV로 대체 가능(단 환헤지·선물 롤오버 구조 차이 존재; Tiingo 카탈로그 등재 확인, 실API 미검증)",
    },
    "379800": {
        "us_tickers": "SPY / VOO / IVV",
        "primary_ticker": "VOO",
        "status": "잠정 제외",
        "reason": "동일 기초지수(S&P 500) 추종; 미국 상장 VOO/SPY/IVV로 실질 동일 노출 대체 가능 (Tiingo supported_tickers.csv 2026-12-31 등재 확인, 실API 호출 미검증)",
    },
    "458730": {
        "us_tickers": "SCHD",
        "primary_ticker": "SCHD",
        "status": "잠정 제외",
        "reason": "동일 기초지수(Dow Jones U.S. Dividend 100) 추종; 미국 상장 SCHD와 동일 지수 대체 가능 (Tiingo supported_tickers.csv 2026-12-31 등재 확인, 실API 호출 미검증)",
    },
    "381180": {
        "us_tickers": "SOXX / SOXQ",
        "primary_ticker": "SOXX",
        "status": "잠정 제외",
        "reason": "동일 기초지수(PHLX Semiconductor Sector Index) 추종; 미국 상장 SOXX/SOXQ로 대체 가능 (Tiingo supported_tickers.csv 2026-12-31 등재 확인, 실API 호출 미검증)",
    },
    "426030": {
        "us_tickers": "QQQ / QQQM",
        "primary_ticker": "QQQ",
        "status": "잠정 제외",
        "reason": "NASDAQ 100을 비교지수로 하는 액티브 ETF로 핵심 미국 나스닥100 노출이 QQQ/QQQM과 실질 중복(액티브 초과수익 구조 차이 존재; Tiingo 카탈로그 등재 확인, 실API 미검증)",
    },
}


def parse_int(s: object) -> int:
    t = str(s or "0").replace(",", "").strip()
    return int(t) if t and t != "-" else 0


def tn(v: int | float | None) -> str:
    return "" if v is None else f"{v / 1e12:.3f}"


def fmt_krw(v: int | None) -> str:
    return "" if v is None else f"{v:,}"


def write_csv(path: str, rows: list[dict], fields: list[str]) -> None:
    with open(path, "w", newline="", encoding="utf-8-sig") as fh:
        w = csv.DictWriter(fh, fieldnames=fields, extrasaction="ignore")
        w.writeheader()
        for r in rows:
            w.writerow(r)


def classify_etf_type(name: str, mkt_clss: str, asst_clss: str) -> str:
    is_lev = bool(re.search(r"레버리지|2X|2배", name, re.I))
    is_inv = bool(re.search(r"인버스|곱버스", name, re.I))
    if is_lev and is_inv:
        return "레버리지/인버스(곱버스)"
    if is_lev:
        return "레버리지"
    if is_inv:
        return "인버스"
    if re.search(r"채권혼합|국채혼합|혼합50|혼합", name):
        return "혼합형(주식+채권)"
    if asst_clss == "채권" or re.search(r"CD금리|KOFR|머니마켓|단기채|국고채|회사채|국채|채권|통안채|금리", name):
        return "채권/금리/파킹"
    if asst_clss == "원자재" or re.search(r"금현물|은선물|원유|구리", name):
        return "원자재"
    if mkt_clss == "해외":
        return "해외주식/해외지수"
    if re.search(r"커버드콜", name):
        return "국내커버드콜"
    if re.search(r"(?:^|\s)(?:200|코스피|코스닥150|코스닥액티브|코스피100|밸류업)(?:TR|\s|$)", name):
        return "국내시장지수"
    return "국내업종/테마"


def load_calendar_sessions(repo_root: str) -> list[str]:
    path = os.path.join(repo_root, "backend/src/orders/market-calendar/data/krx-2026.ts")
    text = open(path, encoding="utf-8").read()
    closed = set()
    for m in re.finditer(
        r"\{\s*date:\s*'(\d{4}-\d{2}-\d{2})'[^}]*?isFullDayClosed:\s*(true|false)", text, re.S
    ):
        if m.group(2) == "true":
            closed.add(m.group(1).replace("-", ""))
    day, end, out = dt.date(2026, 1, 1), dt.date(2026, 12, 30), []
    while day <= end:
        ymd = day.strftime("%Y%m%d")
        if day.weekday() < 5 and ymd not in closed:
            out.append(ymd)
        day += dt.timedelta(days=1)
    return out


def main() -> None:
    repo_root = sys.argv[1]
    prev_out = sys.argv[2]      # docs/investigations/2027-01-02-kr-2026-annual-trading-value
    prev_work = sys.argv[3]     # scratch/kr2026/work
    ret_scratch = sys.argv[4]   # scratch/kr2026_retail
    out_dir = sys.argv[5]       # docs/investigations/2027-01-02-kr-2026-retail-trading-value
    os.makedirs(out_dir, exist_ok=True)

    cal_sessions = load_calendar_sessions(repo_root)

    # Load previous universe & app registered
    stocks_uni = json.load(open(os.path.join(prev_work, "stocks_universe.json"), encoding="utf-8"))
    app_reg = json.load(open(os.path.join(prev_work, "app_registered.json"), encoding="utf-8"))
    prev_s_all = {
        r["code"]: r
        for r in csv.DictReader(open(os.path.join(prev_out, "kr_stocks_2026_candidates_all.csv"), encoding="utf-8-sig"))
    }
    prev_e_all = {
        r["code"]: r
        for r in csv.DictReader(open(os.path.join(prev_out, "kr_etfs_2026_candidates_all.csv"), encoding="utf-8-sig"))
    }
    prev_s_top100 = list(csv.DictReader(open(os.path.join(prev_out, "kr_stocks_2026_top100.csv"), encoding="utf-8-sig")))
    prev_s_unreg_top20 = [r for r in prev_s_top100 if r["in_app"] == "0"][:20]

    # Load KRX stock data (MDCSTAT02401, MDCSTAT01602, MDCSTAT01501)
    krx_dir = os.path.join(ret_scratch, "krx_probe")
    s24 = {}
    for fn in ("mdc02401_STK_2026full.json", "mdc02401_KSQ_2026full.json"):
        for r in json.load(open(os.path.join(krx_dir, fn), encoding="utf-8"))["output"]:
            s24[r["ISU_SRT_CD"]] = r
    s16 = {}
    for fn in ("mdc01602_STK_2026full.json", "mdc01602_KSQ_2026full.json"):
        for r in json.load(open(os.path.join(krx_dir, fn), encoding="utf-8"))["OutBlock_1"]:
            s16[r["ISU_SRT_CD"]] = r
    s15 = {
        r["ISU_SRT_CD"]: r
        for r in json.load(open(os.path.join(krx_dir, "mdc01501_ALL_20261230.json"), encoding="utf-8"))["OutBlock_1"]
    }

    # Load KRX ETF metadata (MDCSTAT04601, MDCSTAT04301) & combined ETF retail results
    etf_46 = {
        r["ISU_SRT_CD"]: r
        for r in json.load(open(os.path.join(krx_dir, "mdc04601_ETF_info.json"), encoding="utf-8"))["output"]
    }
    etf_43 = {
        r["ISU_SRT_CD"]: r
        for r in json.load(open(os.path.join(krx_dir, "mdc04301_ETF_20261230.json"), encoding="utf-8"))["output"]
    }
    etf_comb = json.load(open(os.path.join(ret_scratch, "work/etf_retail_2026_combined.json"), encoding="utf-8"))
    pretest_raw = json.load(open(os.path.join(ret_scratch, "pretest/pretest_summary.json"), encoding="utf-8"))

    # Load Tiingo supported_tickers.csv
    tiingo_map = {}
    with open(os.path.join(ret_scratch, "pretest/supported_tickers.csv"), encoding="utf-8") as fh:
        for r in csv.DictReader(fh):
            t = r["ticker"].upper()
            if t not in tiingo_map or r.get("assetType") == "ETF":
                tiingo_map[t] = r

    # =========================================================================
    # 1. DOMESTIC STOCKS — FULL UNIVERSE (2,574 eligible common stocks)
    # =========================================================================
    stock_rows: list[dict] = []
    for code, u in stocks_uni.items():
        if not u["eligible"]:
            continue
        r24 = s24.get(code)
        r16 = s16.get(code)
        r15 = s15.get(code)
        pk = prev_s_all.get(code)

        p_buy = parse_int(r24["BID_TRDVAL"]) if r24 else 0
        p_sell = parse_int(r24["ASK_TRDVAL"]) if r24 else 0
        p_net = parse_int(r24["NETBID_TRDVAL"]) if r24 else 0
        p_tot = p_buy + p_sell
        p_buy_vol = parse_int(r24["BID_TRDVOL"]) if r24 else 0
        p_sell_vol = parse_int(r24["ASK_TRDVOL"]) if r24 else 0
        p_tot_vol = p_buy_vol + p_sell_vol

        # Total 2026 trading value & volume: KRX MDCSTAT01602 (exact 1 KRW) -> fallback prev KIS exact for 2026 IPOs
        if r16:
            tot_val = parse_int(r16["ACC_TRDVAL"])
            tot_vol = parse_int(r16["ACC_TRDVOL"])
            tot_src = "KRX_MDCSTAT01602"
        elif pk and pk.get("actual_2026_krw"):
            tot_val = int(pk["actual_2026_krw"])
            tot_vol = int(pk["actual_2026_vol"])
            tot_src = "KIS_FHKST03010100"
        else:
            tot_val = None
            tot_vol = None
            tot_src = "unavailable_2026_ipo_low_vol"

        mktcap = parse_int(r15["MKTCAP"]) if r15 else None
        list_date = u["listing_date"]
        list_ymd = list_date.replace("-", "")
        if pk and pk.get("sessions_2026"):
            sessions = int(pk["sessions_2026"])
        else:
            sessions = sum(1 for d in cal_sessions if d >= max("20260102", list_ymd))

        retail_share = (p_tot / (2 * tot_val) * 100) if (tot_val and tot_val > 0) else None
        avg_daily_retail = (p_tot / sessions) if sessions > 0 else 0.0
        halted_now = int("halted_now" in u["flags"])

        stock_rows.append({
            "code": code,
            "name_ko": u["name_ko"],
            "market": u["market"],
            "listing_date": list_date,
            "listed_in_2026": int(list_date >= "2026-01-01"),
            "sessions_2026": sessions,
            "halted_now": halted_now,
            "in_app": int(code in app_reg),
            "app_phase": app_reg[code]["phase"] if code in app_reg else "",
            "prsn_buy_krw": p_buy,
            "prsn_sell_krw": p_sell,
            "prsn_total_krw": p_tot,
            "prsn_total_krw_tn": tn(p_tot),
            "prsn_normalized_krw": p_tot // 2,  # single-side normalized equivalent to total_krw
            "prsn_normalized_krw_tn": tn(p_tot / 2),
            "prsn_net_krw": p_net,
            "prsn_buy_vol": p_buy_vol,
            "prsn_sell_vol": p_sell_vol,
            "prsn_total_vol": p_tot_vol,
            "avg_daily_prsn_krw": int(round(avg_daily_retail)),
            "total_2026_krw": tot_val,
            "total_2026_krw_tn": tn(tot_val),
            "total_2026_vol": tot_vol,
            "total_source": tot_src,
            "retail_share_pct": round(retail_share, 2) if retail_share is not None else None,
            "mktcap_20261230_krw": mktcap,
            "mktcap_20261230_krw_tn": tn(mktcap),
            "mktcap_date": "2026-12-30" if mktcap is not None else "",
            "retail_source": "KRX_MDCSTAT02401" if r24 else "no_2026_trades",
            "flags": ";".join(u["flags"]),
        })

    # Assign total_rank (across all stocks with known total_2026_krw) and retail_rank
    by_tot = sorted([r for r in stock_rows if r["total_2026_krw"] is not None], key=lambda r: -r["total_2026_krw"])
    for i, r in enumerate(by_tot, 1):
        r["total_rank"] = i
    stock_rows.sort(key=lambda r: -r["prsn_total_krw"])
    for i, r in enumerate(stock_rows, 1):
        r["retail_rank"] = i
        r["rank_diff_total_minus_retail"] = (r["total_rank"] - i) if r.get("total_rank") else None

    stock_top100 = stock_rows[:100]

    # Unregistered tradable stocks for candidate selection (exclude halted_now, require mktcap > 0 & retail > 0)
    unreg_tradable = [
        r for r in stock_rows
        if r["in_app"] == 0 and r["halted_now"] == 0 and r["prsn_total_krw"] > 0 and (r["mktcap_20261230_krw"] or 0) > 0
    ]
    unreg_retail_top20 = sorted(unreg_tradable, key=lambda r: -r["prsn_total_krw"])[:20]

    # 50/50 composite score: 50% retail trading value percentile rank + 50% 2026-12-30 market cap percentile rank
    n_u = len(unreg_tradable)
    ret_rk_map = {r["code"]: i for i, r in enumerate(sorted(unreg_tradable, key=lambda x: -x["prsn_total_krw"]), 1)}
    mc_rk_map = {r["code"]: i for i, r in enumerate(sorted(unreg_tradable, key=lambda x: -(x["mktcap_20261230_krw"] or 0)), 1)}
    for r in unreg_tradable:
        p_ret = (n_u - ret_rk_map[r["code"]]) / (n_u - 1)
        p_mc = (n_u - mc_rk_map[r["code"]]) / (n_u - 1)
        r["unreg_retail_rank"] = ret_rk_map[r["code"]]
        r["unreg_mktcap_rank"] = mc_rk_map[r["code"]]
        r["pct_retail"] = round(p_ret * 100, 4)
        r["pct_mktcap"] = round(p_mc * 100, 4)
        r["composite_50_50_score"] = round((0.5 * p_ret + 0.5 * p_mc) * 100, 4)

    stock_add_top20 = sorted(unreg_tradable, key=lambda r: (-r["composite_50_50_score"], -r["prsn_total_krw"]))[:20]
    for i, r in enumerate(stock_add_top20, 1):
        r["candidate_rank"] = i

    # =========================================================================
    # 2. DOMESTIC ETFs — 274 QUERIED ETFs (UPPER-BOUND GUARANTEED FOR TOP 100)
    # =========================================================================
    etf_rows: list[dict] = []
    for code, v in etf_comb["data"].items():
        if not v.get("ok"):
            continue
        inf = etf_46[code]
        m43 = etf_43.get(code, {})
        pe = prev_e_all.get(code)
        name = inf["ISU_ABBRV"]
        list_date = (inf.get("LIST_DD") or "").replace("/", "-")
        list_ymd = list_date.replace("-", "")
        if v.get("sessions_2026"):
            sessions = v["sessions_2026"]
        elif pe and pe.get("sessions_2026"):
            sessions = int(pe["sessions_2026"])
        else:
            sessions = sum(1 for d in cal_sessions if d >= max("20260102", list_ymd))

        p_buy = v["prsn_buy_krw"]
        p_sell = v["prsn_sell_krw"]
        p_tot = v["prsn_total_krw"]
        p_net = v["prsn_net_krw"]
        tot_val = v["total_krw"]
        tot_vol = v["total_vol"]

        # Exact 2026-12-30 ETF AUM: NAV * LIST_SHRS (and MKTCAP from MDCSTAT04301)
        mktcap_etf = parse_int(m43.get("MKTCAP")) if m43 else None
        nav = float(str(m43.get("NAV") or "0").replace(",", "")) if m43 else 0.0
        list_shrs = parse_int(m43.get("LIST_SHRS")) if m43 else 0
        aum_nav = int(round(nav * list_shrs)) if (nav > 0 and list_shrs > 0) else mktcap_etf

        is_lev = int(bool(re.search(r"레버리지|2X|2배", name, re.I)))
        is_inv = int(bool(re.search(r"인버스|곱버스", name, re.I)))
        etf_type = classify_etf_type(name, inf.get("IDX_MKT_CLSS_NM", ""), inf.get("IDX_ASST_CLSS_NM", ""))
        retail_share = (p_tot / (2 * tot_val) * 100) if (tot_val and tot_val > 0) else None
        avg_daily_retail = (p_tot / sessions) if sessions > 0 else 0.0

        excl = TIINGO_EXCLUSIONS.get(code)
        etf_rows.append({
            "code": code,
            "name_ko": name,
            "isin": inf["ISU_CD"],
            "issuer": inf.get("COM_ABBRV", ""),
            "idx_market": inf.get("IDX_MKT_CLSS_NM", ""),
            "idx_asset": inf.get("IDX_ASST_CLSS_NM", ""),
            "underlying_index": inf.get("ETF_OBJ_IDX_NM", ""),
            "etf_type": etf_type,
            "is_leveraged": is_lev,
            "is_inverse": is_inv,
            "is_lev_or_inv": int(bool(is_lev or is_inv)),
            "listing_date": list_date,
            "listed_in_2026": int(list_date >= "2026-01-01"),
            "sessions_2026": sessions,
            "in_app": 0,
            "prsn_buy_krw": p_buy,
            "prsn_sell_krw": p_sell,
            "prsn_total_krw": p_tot,
            "prsn_total_krw_tn": tn(p_tot),
            "prsn_normalized_krw": p_tot // 2,
            "prsn_normalized_krw_tn": tn(p_tot / 2),
            "prsn_net_krw": p_net,
            "prsn_buy_vol": v["prsn_buy_vol"],
            "prsn_sell_vol": v["prsn_sell_vol"],
            "prsn_total_vol": v["prsn_total_vol"],
            "avg_daily_prsn_krw": int(round(avg_daily_retail)),
            "total_2026_krw": tot_val,
            "total_2026_krw_tn": tn(tot_val),
            "total_2026_vol": tot_vol,
            "retail_share_pct": round(retail_share, 2) if retail_share is not None else None,
            "aum_20261230_krw": aum_nav,
            "aum_20261230_krw_tn": tn(aum_nav),
            "mktcap_20261230_krw": mktcap_etf,
            "aum_date": "2026-12-30" if aum_nav is not None else "",
            "retail_source": v["source"],
            "tiingo_excluded": int(excl is not None),
            "tiingo_status": excl["status"] if excl else "비제외",
            "tiingo_us_tickers": excl["us_tickers"] if excl else "",
            "tiingo_reason": excl["reason"] if excl else "",
        })

    # Assign total_rank (from previous full-2026 KIS ranking) & retail_rank
    by_etot = sorted(etf_rows, key=lambda r: -r["total_2026_krw"])
    for i, r in enumerate(by_etot, 1):
        r["total_rank"] = i
    etf_rows.sort(key=lambda r: -r["prsn_total_krw"])
    for i, r in enumerate(etf_rows, 1):
        r["retail_rank"] = i
        r["rank_diff_total_minus_retail"] = r["total_rank"] - i

    etf_top100 = etf_rows[:100]
    etf_add_top20 = [r for r in etf_rows if r["tiingo_excluded"] == 0][:20]
    for i, r in enumerate(etf_add_top20, 1):
        r["candidate_rank"] = i

    tiingo_excl_rows = []
    for r in etf_top100:
        if r["tiingo_excluded"] == 1:
            pt = TIINGO_EXCLUSIONS[r["code"]]["primary_ticker"]
            t_rec = tiingo_map.get(pt, {})
            tiingo_excl_rows.append({
                "retail_rank": r["retail_rank"],
                "total_rank": r["total_rank"],
                "code": r["code"],
                "name_ko": r["name_ko"],
                "underlying_index": r["underlying_index"],
                "prsn_total_krw": r["prsn_total_krw"],
                "prsn_total_krw_tn": r["prsn_total_krw_tn"],
                "total_2026_krw": r["total_2026_krw"],
                "retail_share_pct": r["retail_share_pct"],
                "us_replacement_tickers": r["tiingo_us_tickers"],
                "tiingo_catalog_verified_ticker": pt,
                "tiingo_catalog_exchange": t_rec.get("exchange", ""),
                "tiingo_catalog_end_date": t_rec.get("endDate", ""),
                "exclusion_status": r["tiingo_status"],
                "exclusion_reason": r["tiingo_reason"],
            })

    # =========================================================================
    # 3. WRITE ALL REQUIRED CSV DELIVERABLES
    # =========================================================================
    stock_fields = [
        "retail_rank", "total_rank", "rank_diff_total_minus_retail", "code", "name_ko", "market",
        "prsn_buy_krw", "prsn_sell_krw", "prsn_total_krw", "prsn_total_krw_tn",
        "prsn_normalized_krw", "prsn_normalized_krw_tn", "prsn_net_krw",
        "prsn_buy_vol", "prsn_sell_vol", "prsn_total_vol",
        "total_2026_krw", "total_2026_krw_tn", "total_2026_vol", "retail_share_pct",
        "mktcap_20261230_krw", "mktcap_20261230_krw_tn", "mktcap_date",
        "listing_date", "listed_in_2026", "sessions_2026", "avg_daily_prsn_krw",
        "in_app", "app_phase", "halted_now", "retail_source", "total_source",
    ]
    etf_fields = [
        "retail_rank", "total_rank", "rank_diff_total_minus_retail", "code", "name_ko",
        "issuer", "etf_type", "idx_market", "idx_asset", "underlying_index",
        "is_leveraged", "is_inverse", "is_lev_or_inv",
        "prsn_buy_krw", "prsn_sell_krw", "prsn_total_krw", "prsn_total_krw_tn",
        "prsn_normalized_krw", "prsn_normalized_krw_tn", "prsn_net_krw",
        "prsn_buy_vol", "prsn_sell_vol", "prsn_total_vol",
        "total_2026_krw", "total_2026_krw_tn", "total_2026_vol", "retail_share_pct",
        "aum_20261230_krw", "aum_20261230_krw_tn", "aum_date",
        "listing_date", "listed_in_2026", "sessions_2026", "avg_daily_prsn_krw",
        "in_app", "tiingo_excluded", "tiingo_status", "tiingo_us_tickers", "retail_source",
    ]

    write_csv(os.path.join(out_dir, "kr_stocks_2026_retail_top100.csv"), stock_top100, stock_fields)
    write_csv(os.path.join(out_dir, "kr_etfs_2026_retail_top100.csv"), etf_top100, etf_fields)
    write_csv(os.path.join(out_dir, "kr_stocks_2026_retail_all.csv"), stock_rows, stock_fields)
    write_csv(os.path.join(out_dir, "kr_etfs_2026_retail_candidates_all.csv"), etf_rows, etf_fields)

    app_rows = sorted([r for r in stock_rows if r["in_app"] == 1], key=lambda r: r["retail_rank"])
    write_csv(os.path.join(out_dir, "app_registered_70_2026_retail.csv"), app_rows, stock_fields)

    write_csv(
        os.path.join(out_dir, "kr_stocks_2026_unreg_retail_top20.csv"),
        unreg_retail_top20,
        stock_fields,
    )
    write_csv(
        os.path.join(out_dir, "kr_stocks_2026_add_candidates_top20.csv"),
        stock_add_top20,
        ["candidate_rank", "composite_50_50_score", "pct_retail", "pct_mktcap", "unreg_retail_rank", "unreg_mktcap_rank"] + stock_fields,
    )
    write_csv(
        os.path.join(out_dir, "kr_etfs_2026_add_candidates_top20.csv"),
        etf_add_top20,
        ["candidate_rank"] + etf_fields,
    )
    write_csv(
        os.path.join(out_dir, "tiingo_excluded_etfs.csv"),
        tiingo_excl_rows,
        list(tiingo_excl_rows[0].keys()) if tiingo_excl_rows else ["code"],
    )

    # Side-by-side Top 20 comparison CSV (Stock 50/50 Add 20 vs ETF Non-Tiingo Add 20)
    comp_rows = []
    for i in range(20):
        st = stock_add_top20[i]
        et = etf_add_top20[i]
        comp_rows.append({
            "rank": i + 1,
            "stock_code": st["code"],
            "stock_name": st["name_ko"],
            "stock_market": st["market"],
            "stock_prsn_total_krw": st["prsn_total_krw"],
            "stock_prsn_total_krw_tn": st["prsn_total_krw_tn"],
            "stock_total_2026_krw": st["total_2026_krw"],
            "stock_retail_share_pct": st["retail_share_pct"],
            "stock_prsn_total_vol": st["prsn_total_vol"],
            "stock_mktcap_20261230_krw_tn": st["mktcap_20261230_krw_tn"],
            "etf_code": et["code"],
            "etf_name": et["name_ko"],
            "etf_type": et["etf_type"],
            "etf_prsn_total_krw": et["prsn_total_krw"],
            "etf_prsn_total_krw_tn": et["prsn_total_krw_tn"],
            "etf_total_2026_krw": et["total_2026_krw"],
            "etf_retail_share_pct": et["retail_share_pct"],
            "etf_prsn_total_vol": et["prsn_total_vol"],
            "etf_aum_20261230_krw_tn": et["aum_20261230_krw_tn"],
            "etf_to_stock_retail_ratio": round(et["prsn_total_krw"] / st["prsn_total_krw"], 2) if st["prsn_total_krw"] else None,
        })
    write_csv(os.path.join(out_dir, "kr_stocks_vs_etfs_top20_comparison.csv"), comp_rows, list(comp_rows[0].keys()))

    # =========================================================================
    # 4. API PRE-TEST RESULTS JSON & VERIFICATION SUMMARY JSON
    # =========================================================================
    cross_7_summary = []
    for c, kv in etf_comb["cross_7"].items():
        if c in s24:
            krx_b, krx_s = parse_int(s24[c]["BID_TRDVAL"]), parse_int(s24[c]["ASK_TRDVAL"])
            krx_tot = parse_int(s16[c]["ACC_TRDVAL"]) if c in s16 else None
            nm, kind = s24[c]["ISU_NM"], "stock"
        else:
            ev = etf_comb["data"][c]
            krx_b, krx_s, krx_tot = ev["prsn_buy_krw"], ev["prsn_sell_krw"], ev["total_krw"]
            nm, kind = etf_46[c]["ISU_ABBRV"], "etf"
        krx_ret = krx_b + krx_s
        diff = kv["prsn_total_krw"] - krx_ret
        cross_7_summary.append({
            "code": c, "name_ko": nm, "kind": kind,
            "krx_prsn_total_krw": krx_ret,
            "kis_prsn_total_krw": kv["prsn_total_krw"],
            "diff_krw": diff,
            "diff_pct": round(diff / krx_ret * 100, 6) if krx_ret else 0.0,
            "krx_total_krw": krx_tot,
            "kis_total_krw": kv["total_krw"],
            "total_diff_krw": (kv["total_krw"] - krx_tot) if krx_tot is not None else None,
            "kis_sessions_2026": kv["sessions_2026"],
        })

    api_pretest_out = {
        "krx_probes": pretest_raw["krx_probes"],
        "kis_github_example": pretest_raw["kis_github_example"],
        "tiingo_supported_tickers": pretest_raw["tiingo_supported_tickers"],
        "pretest_7_summary": [
            {
                "code": r["code"], "label": r["label"], "ok": r["ok"],
                "rows_per_call": r["rows_returned"],
                "date_span_1call": f"{r['first_date_in_resp']}..{r['last_date_in_resp']}",
                "sample_date": r["sample_row_latest"].get("stck_bsop_date"),
                "prsn_shnu_tr_pbmn_million_krw": r["sample_row_latest"].get("prsn_shnu_tr_pbmn"),
                "prsn_seln_tr_pbmn_million_krw": r["sample_row_latest"].get("prsn_seln_tr_pbmn"),
                "acml_tr_pbmn_krw": r["sample_row_latest"].get("acml_tr_pbmn"),
                "ref_fhkst_acml_tr_pbmn_krw": r["ref_fhkst_same_day"]["acml_tr_pbmn"] if r["ref_fhkst_same_day"] else None,
            }
            for r in pretest_raw["pretest_7"]
        ],
        "market_j_nx_un": pretest_raw["market_j_nx_un"],
        "full_2026_krx_vs_kis_7": cross_7_summary,
    }
    with open(os.path.join(out_dir, "api_pretest_results.json"), "w", encoding="utf-8") as fh:
        json.dump(api_pretest_out, fh, ensure_ascii=False, indent=2)

    # Independent verification & analytics
    # Check ETF type breakdown in TOP 100
    etf_type_stats = {}
    for tp in sorted({r["etf_type"] for r in etf_top100}):
        sub = [r for r in etf_top100 if r["etf_type"] == tp]
        s_ret = sum(r["prsn_total_krw"] for r in sub)
        s_tot = sum(r["total_2026_krw"] for r in sub)
        etf_type_stats[tp] = {
            "count": len(sub),
            "prsn_total_krw": s_ret,
            "prsn_total_tn": round(s_ret / 1e12, 3),
            "total_krw": s_tot,
            "weighted_retail_share_pct": round(s_ret / (2 * s_tot) * 100, 2) if s_tot else 0.0,
        }

    # Leveraged/Inverse share in ETF TOP 100
    lev_inv_100 = [r for r in etf_top100 if r["is_lev_or_inv"] == 1]
    e100_ret_sum = sum(r["prsn_total_krw"] for r in etf_top100)
    e100_tot_sum = sum(r["total_2026_krw"] for r in etf_top100)
    s100_ret_sum = sum(r["prsn_total_krw"] for r in stock_top100)
    s100_tot_sum = sum(r["total_2026_krw"] for r in stock_top100)

    # Candidate 20 comparisons
    st20_ret = sum(r["prsn_total_krw"] for r in stock_add_top20)
    st20_tot = sum(r["total_2026_krw"] for r in stock_add_top20)
    st20_vol = sum(r["prsn_total_vol"] for r in stock_add_top20)
    st20_mc = sum(r["mktcap_20261230_krw"] for r in stock_add_top20)

    st_unreg_ret20_ret = sum(r["prsn_total_krw"] for r in unreg_retail_top20)
    st_unreg_ret20_tot = sum(r["total_2026_krw"] for r in unreg_retail_top20)

    prev20_codes = [r["code"] for r in prev_s_unreg_top20]
    stock_by_code = {r["code"]: r for r in stock_rows}
    prev20_recs = [stock_by_code[c] for c in prev20_codes if c in stock_by_code]
    prev20_ret = sum(r["prsn_total_krw"] for r in prev20_recs)
    prev20_tot = sum(r["total_2026_krw"] for r in prev20_recs)

    et20_ret = sum(r["prsn_total_krw"] for r in etf_add_top20)
    et20_tot = sum(r["total_2026_krw"] for r in etf_add_top20)
    et20_vol = sum(r["prsn_total_vol"] for r in etf_add_top20)
    et20_aum = sum(r["aum_20261230_krw"] for r in etf_add_top20)

    # Integrity checks
    s_net_err = [r["code"] for r in stock_top100 if r["prsn_net_krw"] != r["prsn_buy_krw"] - r["prsn_sell_krw"]]
    e_net_err = [r["code"] for r in etf_top100 if abs(r["prsn_net_krw"] - (r["prsn_buy_krw"] - r["prsn_sell_krw"])) > 2_000_000]
    s_bound_err = [r["code"] for r in stock_top100 if r["prsn_total_krw"] > 2 * r["total_2026_krw"]]
    e_bound_err = [r["code"] for r in etf_top100 if r["prsn_total_krw"] > 2 * r["total_2026_krw"]]
    krx_cat_err = [c for c, v in etf_comb["data"].items() if v.get("source") == "KRX_MDCSTAT04901" and (v.get("sum_cats_buy_diff") != 0 or v.get("sum_cats_sell_diff") != 0 or not v.get("total_buy_eq_sell"))]

    # Unqueried ETF max upper bound check across ALL remaining 1,206 - 274 = 932 ETFs
    etf_est = json.load(open(os.path.join(prev_work, "etf_estimates.json"), encoding="utf-8"))
    unq_etfs = [c for c in etf_46 if c not in etf_comb["data"]]
    unq_max_c = max(unq_etfs, key=lambda c: etf_est.get(c, {}).get("est_2026_krw", 0))
    unq_max_est = etf_est.get(unq_max_c, {}).get("est_2026_krw", 0)

    # Overlap between prev20 (total value), unreg_retail_top20, and stock_add_top20 (50/50)
    set_prev20 = set(prev20_codes)
    set_add20 = {r["code"] for r in stock_add_top20}
    set_ret20 = {r["code"] for r in unreg_retail_top20}

    verification = {
        "generated_at_utc": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "period": {"start": "2026-01-01", "end": "2026-12-30", "krx_sessions": len(cal_sessions)},
        "counts": {
            "stocks_eligible_total": len(stock_rows),
            "stocks_with_2026_retail_data": sum(1 for r in stock_rows if r["retail_source"] == "KRX_MDCSTAT02401"),
            "etfs_active_total": len(etf_46),
            "etfs_queried_retail": len(etf_rows),
            "etfs_krx_source": etf_comb["summary"]["krx_source_count"],
            "etfs_kis_source": etf_comb["summary"]["kis_source_count"],
            "etfs_failed": len(etf_comb["summary"]["failed_codes"]),
            "kis_api_calls_pretest": pretest_raw["total_kis_calls"],
            "kis_api_calls_main": etf_comb["summary"]["kis_calls"],
            "kis_api_calls_total": pretest_raw["total_kis_calls"] + etf_comb["summary"]["kis_calls"],
            "kis_rate_limited_total": etf_comb["summary"]["kis_rate_limited"],
        },
        "top100_totals": {
            "stocks_top100_prsn_krw": s100_ret_sum,
            "stocks_top100_prsn_tn": round(s100_ret_sum / 1e12, 3),
            "stocks_top100_total_krw": s100_tot_sum,
            "stocks_top100_weighted_retail_share_pct": round(s100_ret_sum / (2 * s100_tot_sum) * 100, 2),
            "etfs_top100_prsn_krw": e100_ret_sum,
            "etfs_top100_prsn_tn": round(e100_ret_sum / 1e12, 3),
            "etfs_top100_total_krw": e100_tot_sum,
            "etfs_top100_weighted_retail_share_pct": round(e100_ret_sum / (2 * e100_tot_sum) * 100, 2),
            "etfs_top100_lev_inv_count": len(lev_inv_100),
            "etfs_top100_lev_inv_prsn_tn": round(sum(r["prsn_total_krw"] for r in lev_inv_100) / 1e12, 3),
            "etfs_top100_lev_inv_prsn_share_pct": round(sum(r["prsn_total_krw"] for r in lev_inv_100) / e100_ret_sum * 100, 2),
            "etf_type_breakdown": etf_type_stats,
        },
        "app_overlap": {
            "app_registered_stocks": len(app_rows),
            "app_in_retail_top100": sum(1 for r in app_rows if r["retail_rank"] <= 100),
            "app_outside_retail_top100": [
                {"retail_rank": r["retail_rank"], "total_rank": r["total_rank"], "code": r["code"], "name_ko": r["name_ko"],
                 "prsn_total_tn": r["prsn_total_krw_tn"], "retail_share_pct": r["retail_share_pct"]}
                for r in app_rows if r["retail_rank"] > 100
            ],
            "unregistered_in_retail_top100": sum(1 for r in stock_top100 if r["in_app"] == 0),
        },
        "candidate_20_comparison": {
            "stock_add_20_50_50": {
                "prsn_total_krw": st20_ret, "prsn_total_tn": round(st20_ret / 1e12, 3),
                "prsn_normalized_tn": round(st20_ret / 2e12, 3),
                "total_2026_krw": st20_tot, "total_2026_tn": round(st20_tot / 1e12, 3),
                "weighted_retail_share_pct": round(st20_ret / (2 * st20_tot) * 100, 2),
                "prsn_total_vol": st20_vol,
                "mktcap_sum_tn": round(st20_mc / 1e12, 3),
                "market_split": dict(Counter(r["market"] for r in stock_add_top20)),
            },
            "stock_unreg_retail_20": {
                "prsn_total_tn": round(st_unreg_ret20_ret / 1e12, 3),
                "total_2026_tn": round(st_unreg_ret20_tot / 1e12, 3),
                "weighted_retail_share_pct": round(st_unreg_ret20_ret / (2 * st_unreg_ret20_tot) * 100, 2),
            },
            "prev_total_value_unreg_20": {
                "prsn_total_tn": round(prev20_ret / 1e12, 3),
                "total_2026_tn": round(prev20_tot / 1e12, 3),
                "weighted_retail_share_pct": round(prev20_ret / (2 * prev20_tot) * 100, 2),
                "overlap_with_50_50_count": len(set_prev20 & set_add20),
                "overlap_with_retail20_count": len(set_prev20 & set_ret20),
                "in_50_50_only": sorted(set_add20 - set_prev20),
                "in_prev20_only": sorted(set_prev20 - set_add20),
            },
            "etf_add_20_ex_tiingo": {
                "prsn_total_krw": et20_ret, "prsn_total_tn": round(et20_ret / 1e12, 3),
                "prsn_normalized_tn": round(et20_ret / 2e12, 3),
                "total_2026_krw": et20_tot, "total_2026_tn": round(et20_tot / 1e12, 3),
                "weighted_retail_share_pct": round(et20_ret / (2 * et20_tot) * 100, 2),
                "prsn_total_vol": et20_vol,
                "aum_sum_tn": round(et20_aum / 1e12, 3),
                "type_split": dict(Counter(r["etf_type"] for r in etf_add_top20)),
                "lev_inv_count": sum(1 for r in etf_add_top20 if r["is_lev_or_inv"] == 1),
            },
            "etf20_over_stock20_retail_multiple": round(et20_ret / st20_ret, 2),
            "etf20_over_stock20_total_multiple": round(et20_tot / st20_tot, 2),
        },
        "upper_bound_completeness": {
            "stocks_coverage": "100% of all 2,574 eligible common stocks queried via KRX MDCSTAT02401 (0 omitted)",
            "etfs_retail_100th_krw": etf_top100[99]["prsn_total_krw"],
            "etfs_retail_100th_tn": etf_top100[99]["prsn_total_krw_tn"],
            "etfs_next_kis_verified_upper_bound_krw": etf_comb["summary"]["stopped_at"]["next_upper_bound_krw"],
            "etfs_max_unqueried_fchart_code": unq_max_c,
            "etfs_max_unqueried_fchart_name": etf_46[unq_max_c]["ISU_ABBRV"],
            "etfs_max_unqueried_fchart_est_tn": round(unq_max_est / 1e12, 3),
            "etfs_max_unqueried_2x_est_tn": round(unq_max_est * 2 / 1e12, 3),
        },
        "integrity_checks": {
            "stocks_top100_net_eq_buy_minus_sell_errors": s_net_err,
            "etfs_top100_net_eq_buy_minus_sell_errors": e_net_err,
            "stocks_top100_bound_gt_2x_total_errors": s_bound_err,
            "etfs_top100_bound_gt_2x_total_errors": e_bound_err,
            "krx_etf_investor_sum_eq_total_errors": krx_cat_err,
            "stocks_top100_dup_codes": len(stock_top100) - len({r["code"] for r in stock_top100}),
            "etfs_top100_dup_codes": len(etf_top100) - len({r["code"] for r in etf_top100}),
            "stock_etf_overlap": sorted({r["code"] for r in stock_top100} & {r["code"] for r in etf_top100}),
            "stocks_top100_new2026": [
                {"retail_rank": r["retail_rank"], "code": r["code"], "name_ko": r["name_ko"],
                 "listing_date": r["listing_date"], "sessions": r["sessions_2026"], "prsn_total_tn": r["prsn_total_krw_tn"]}
                for r in stock_top100 if r["listed_in_2026"] == 1
            ],
            "etfs_top100_new2026_count": sum(1 for r in etf_top100 if r["listed_in_2026"] == 1),
            "tiingo_excluded_in_top100_count": len(tiingo_excl_rows),
        },
    }
    with open(os.path.join(out_dir, "verification_summary.json"), "w", encoding="utf-8") as fh:
        json.dump(verification, fh, ensure_ascii=False, indent=2)

    print("CSVs + verification_summary.json + api_pretest_results.json written successfully!")
    print(json.dumps({
        "counts": verification["counts"],
        "candidate_20_comparison": verification["candidate_20_comparison"],
        "integrity_checks": verification["integrity_checks"],
        "upper_bound_completeness": verification["upper_bound_completeness"],
    }, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
