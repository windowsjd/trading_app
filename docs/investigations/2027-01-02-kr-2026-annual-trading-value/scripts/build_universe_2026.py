#!/usr/bin/env python3
"""Build unified 2026 full-year universes for:
  1. Domestic common stocks (KOSPI + KOSDAQ, excluding preferred, SPAC, REIT, listed funds, ETN, ELW)
  2. Domestic listed ETFs (all KOSPI-listed ETFs, including leveraged, inverse, overseas)

Cross-checks KRX KIND, KIS official master files (kospi_code.mst / kosdaq_code.mst),
Naver mobile marketValue snapshot, Naver etfItemList / etnItemList, and the app's
currently registered universe (backend/src/providers/kis/kis-fixed-asset-universe.ts).
"""
from __future__ import annotations

import glob
import json
import os
import re
import sys
import tarfile
from collections import Counter

sys.path.insert(
    0,
    "/home/nayuta/projects/trading-app/docs/investigations/2026-10-17-stock-expansion-us100-kr70/research/kr/scripts",
)
from html_tables import read_dicts  # noqa: E402

ETF_TAB_NAMES = {
    1: "국내시장지수",
    2: "국내업종/테마",
    3: "국내파생",
    4: "해외주식",
    5: "원자재",
    6: "채권",
    7: "기타",
}


def load_app_registered(repo_root: str) -> dict[str, dict]:
    path = os.path.join(repo_root, "backend/src/providers/kis/kis-fixed-asset-universe.ts")
    text = open(path, encoding="utf-8").read()
    # Extract FIRST_PHASE_UNIVERSE and EXPANSION_2026_10_17 domestic entries
    out: dict[str, dict] = {}
    phase = "unknown"
    for line in text.splitlines():
        if "export const FIRST_PHASE_UNIVERSE" in line:
            phase = "first_phase_15"
        elif "export const EXPANSION_2026_10_17" in line:
            phase = "expansion_2026_10_17_55"
        elif "export const REPLACEMENT_2026_10_17" in line:
            phase = "replacement"
        elif "export const RETIRED_FIXED_ASSETS" in line:
            phase = "retired"
        m = re.search(
            r"symbol:\s*'([^']+)'[^}]*?name:\s*'([^']+)'[^}]*?market:\s*'([^']+)'[^}]*?assetType:\s*'([^']+)'",
            line,
        )
        if m and m.group(4) == "domestic_stock" and phase != "retired":
            out[m.group(1)] = {
                "symbol": m.group(1),
                "app_name": m.group(2),
                "market": m.group(3),
                "assetType": m.group(4),
                "phase": phase,
            }
    return out


def parse_kis_master(raw_dir: str) -> dict[str, dict]:
    out: dict[str, dict] = {}
    for fn, mkt, tail_len in (("kospi_code.mst", "KOSPI", 227), ("kosdaq_code.mst", "KOSDAQ", 221)):
        path = os.path.join(raw_dir, "kis_master", fn)
        for ln in open(path, "rb").read().splitlines():
            sc = ln[:9].decode("cp949", "replace").strip()
            isin = ln[9:21].decode("cp949", "replace").strip()
            name = ln[21:-tail_len].decode("cp949", "replace").strip()
            part2 = ln[-tail_len:].decode("cp949", "replace")
            grp = part2[:2]
            # Extract listing date (YYYYMMDD) from KIS master part2 if present
            # In kospi/kosdaq mst, listing date is an 8-digit YYYYMMDD around offset 65..85
            m_date = re.search(r"((?:19|20)\d{6})", part2[40:110])
            mst_list_date = m_date.group(1) if m_date else ""
            out[sc] = {
                "code": sc,
                "market": mkt,
                "isin": isin,
                "kis_mst_name": name,
                "grp": grp,
                "mst_list_date": mst_list_date,
                "part2_prefix": part2[:50],
            }
    return out


def main() -> None:
    raw_dir, work_dir, repo_root = sys.argv[1], sys.argv[2], sys.argv[3]
    os.makedirs(work_dir, exist_ok=True)

    app_reg = load_app_registered(repo_root)
    kis_mst = parse_kis_master(raw_dir)

    # ---- Naver marketValue ----
    naver_mv: dict[str, dict] = {}
    for path in sorted(glob.glob(os.path.join(raw_dir, "naver_marketvalue", "*.json"))):
        mkt = os.path.basename(path).split("_")[0]
        data = json.load(open(path, encoding="utf-8"))
        for s in data.get("stocks", []):
            code = s.get("itemCode")
            naver_mv[code] = {
                "naver_market": mkt,
                "naver_name": s.get("stockName"),
                "stockEndType": s.get("stockEndType"),
                "close": int(s.get("closePriceRaw") or 0),
                "volume": int(s.get("accumulatedTradingVolumeRaw") or 0),
                "value": int(s.get("accumulatedTradingValueRaw") or 0),
                "mcap": int(s.get("marketValueRaw") or 0),
                "tradableStatus": s.get("tradableStatus"),
                "tradeStopType": (s.get("tradeStopType") or {}).get("name"),
                "localTradedAt": s.get("localTradedAt"),
            }

    # ---- Naver ETF / ETN lists ----
    naver_etfs = {
        x["itemcode"]: x
        for x in json.load(open(os.path.join(raw_dir, "naver_etf", "etfItemList.utf8.json"), encoding="utf-8"))[
            "result"
        ]["etfItemList"]
    }
    naver_etns = {
        x["itemcode"]: x
        for x in json.load(open(os.path.join(raw_dir, "naver_etf", "etnItemList.utf8.json"), encoding="utf-8"))[
            "result"
        ]["etnItemList"]
    }

    # ---- KIND status lists ----
    kind_dir = os.path.join(raw_dir, "kind")
    halts = {
        r["종목코드"].strip(): r["사유"].strip()
        for r in read_dicts(os.path.join(kind_dir, "kind_tradinghalt_down.utf8.html"), "종목코드")
    }
    admin = {
        r["종목코드"].strip(): f'{r["지정일"].strip()} {r["지정사유"].strip()}'
        for r in read_dicts(os.path.join(kind_dir, "kind_adminissue_down.utf8.html"), "종목코드")
    }
    warn_cur: dict[str, list[str]] = {}
    for label, fname in (
        ("투자경고", "kind_invest_m2_warning_2026"),
        ("투자위험", "kind_invest_m3_risk_2026"),
    ):
        for r in read_dicts(os.path.join(kind_dir, fname + ".utf8.html"), "종목코드"):
            code = r["종목코드"].strip()
            if r["해제일"].strip() in ("-", ""):
                warn_cur.setdefault(code, []).append(f'{label} {r["지정일"].strip()}~')

    # ---- 1. Domestic Stock Universe (KIND KOSPI + KOSDAQ) ----
    stocks_all: dict[str, dict] = {}
    for mkt_file, market in (("kind_corplist_stockMkt", "KOSPI"), ("kind_corplist_kosdaqMkt", "KOSDAQ")):
        for r in read_dicts(os.path.join(kind_dir, mkt_file + ".utf8.html"), "종목코드"):
            code = r["종목코드"].strip()
            name = r["회사명"].strip()
            listing_date = r["상장일"].strip()
            km = kis_mst.get(code)
            nm = naver_mv.get(code)
            grp = km["grp"] if km else "MISSING"
            flags = []
            excluded_reason = None

            if not code.endswith("0"):
                flags.append("code_not_ending_0")
                excluded_reason = "preferred_or_non_common"
            if re.search(r"스팩|기업인수목적", name):
                flags.append("SPAC")
                excluded_reason = "SPAC"
            if grp == "RT" or re.search(r"(?<!메)(?<!블)리츠", name):
                flags.append("REIT")
                excluded_reason = "REIT"
            if grp in ("IF", "MF") or name in ("맥쿼리인프라", "KB발해인프라", "맵스리얼티"):
                flags.append("listed_fund")
                excluded_reason = "listed_fund"
            if grp == "DR":
                flags.append("foreign_DR")
            elif grp == "FS":
                flags.append("foreign_stock")
            if listing_date >= "2026-01-01":
                flags.append("listed_2026")
            if code in halts:
                flags.append("halted_now")
            if code in admin:
                flags.append("admin_issue_now")
            if code in warn_cur:
                flags.append("warning_or_risk_now")
            if nm and nm["tradableStatus"] != "tradable":
                flags.append(f"naver_not_tradable:{nm['tradableStatus']}")

            stocks_all[code] = {
                "code": code,
                "name_ko": name,
                "kis_mst_name": km["kis_mst_name"] if km else "",
                "market": market,
                "isin": km["isin"] if km else "",
                "kis_grp": grp,
                "listing_date": listing_date,
                "kind_industry": r["업종"].strip(),
                "flags": flags,
                "excluded_reason": excluded_reason,
                "eligible": excluded_reason is None,
                "in_app": code in app_reg,
                "app_info": app_reg.get(code),
                "naver": nm,
                "halt_reason": halts.get(code),
                "admin_reason": admin.get(code),
            }

    # Check if KIS master has ANY ST/FS/DR code ending in 0 that is missing from KIND!
    kis_common_missing_kind = [
        (c, v["market"], v["grp"], v["kis_mst_name"])
        for c, v in kis_mst.items()
        if v["grp"] in ("ST", "FS", "DR") and c.endswith("0") and c not in stocks_all
    ]

    # ---- 2. Domestic ETF Universe (union of KIS master EF + Naver etfItemList) ----
    etfs_all: dict[str, dict] = {}
    etf_codes = sorted({c for c, v in kis_mst.items() if v["grp"] == "EF"} | set(naver_etfs))
    for code in etf_codes:
        km = kis_mst.get(code)
        ne = naver_etfs.get(code)
        nm = naver_mv.get(code)
        name = (ne.get("itemname") if ne else None) or (km["kis_mst_name"] if km else "")
        tab_code = ne.get("etfTabCode") if ne else None
        flags = []
        if km is None:
            flags.append("missing_in_kis_master")
        if ne is None:
            flags.append("missing_in_naver_etf_list")
        if re.search(r"레버리지|2X|2배", name, re.I):
            flags.append("leveraged")
        if re.search(r"인버스|곱버스|선물인버스", name, re.I):
            flags.append("inverse")
        if tab_code == 4 or re.search(r"미국|나스닥|S&P|차이나|중국|일본|인도|글로벌|유럽|베트남|항셍|테크TOP", name, re.I):
            flags.append("overseas_or_global")
        if nm and nm["tradableStatus"] != "tradable":
            flags.append(f"naver_not_tradable:{nm['tradableStatus']}")

        etfs_all[code] = {
            "code": code,
            "name_ko": name,
            "kis_mst_name": km["kis_mst_name"] if km else "",
            "market": km["market"] if km else "KOSPI",
            "isin": km["isin"] if km else "",
            "kis_grp": km["grp"] if km else "MISSING",
            "etf_tab_code": tab_code,
            "etf_category": ETF_TAB_NAMES.get(tab_code, "미분류") if tab_code else "미분류",
            "naver_etf_market_sum_100m": ne.get("marketSum") if ne else None,
            "naver_etf_amonut_1m": ne.get("amonut") if ne else None,  # Naver's typo 'amonut' (백만원)
            "naver_etf_quant": ne.get("quant") if ne else None,
            "naver_etf_now_val": ne.get("nowVal") if ne else None,
            "flags": flags,
            "eligible": True,
            "in_app": code in app_reg,
            "naver": nm,
        }

    # ---- Also record Oct-2026 delisted ETFs (11 not in active etf_codes) to verify none was huge ----
    tar_path = os.path.join(
        repo_root,
        "docs/investigations/2026-10-17-stock-expansion-us100-kr70/research/kr/kr_raw_cache.tar.xz",
    )
    oct_delisted_etfs: dict[str, str] = {}
    with tarfile.open(tar_path, "r:xz") as tf:
        for m in tf.getmembers():
            if "naver_marketvalue/" in m.name and m.name.endswith(".json"):
                d = json.load(tf.extractfile(m))
                for s in d.get("stocks", []):
                    if s.get("stockEndType") == "etf" and s["itemCode"] not in etfs_all:
                        oct_delisted_etfs[s["itemCode"]] = s.get("stockName") or ""

    # ---- Save outputs ----
    with open(os.path.join(work_dir, "stocks_universe.json"), "w", encoding="utf-8") as fh:
        json.dump(stocks_all, fh, ensure_ascii=False, indent=1)
    with open(os.path.join(work_dir, "etfs_universe.json"), "w", encoding="utf-8") as fh:
        json.dump(etfs_all, fh, ensure_ascii=False, indent=1)
    with open(os.path.join(work_dir, "app_registered.json"), "w", encoding="utf-8") as fh:
        json.dump(app_reg, fh, ensure_ascii=False, indent=1)
    with open(os.path.join(work_dir, "oct_delisted_etfs.json"), "w", encoding="utf-8") as fh:
        json.dump(oct_delisted_etfs, fh, ensure_ascii=False, indent=1)

    elig_stock_codes = sorted(c for c, v in stocks_all.items() if v["eligible"])
    etf_all_codes = sorted(etfs_all)
    with open(os.path.join(work_dir, "fchart_stock_codes.txt"), "w", encoding="utf-8") as fh:
        for c in elig_stock_codes:
            fh.write(c + "\n")
    with open(os.path.join(work_dir, "fchart_etf_codes.txt"), "w", encoding="utf-8") as fh:
        for c in etf_all_codes + sorted(oct_delisted_etfs):
            fh.write(c + "\n")

    excl_counts = Counter(v["excluded_reason"] for v in stocks_all.values() if v["excluded_reason"])
    mkt_counts = Counter(v["market"] for v in stocks_all.values() if v["eligible"])
    etf_cat_counts = Counter(v["etf_category"] for v in etfs_all.values())
    app_in_elig = sum(1 for c in app_reg if c in stocks_all and stocks_all[c]["eligible"])
    app_missing = [c for c in app_reg if c not in stocks_all or not stocks_all[c]["eligible"]]

    summary = {
        "kind_total": len(stocks_all),
        "stocks_eligible": len(elig_stock_codes),
        "stocks_eligible_by_market": dict(mkt_counts),
        "stocks_excluded_from_kind": dict(excl_counts),
        "kis_preferred_excluded": sum(1 for c, v in kis_mst.items() if v["grp"] == "ST" and not c.endswith("0")),
        "kis_etn_excluded": sum(1 for v in kis_mst.values() if v["grp"] == "EN"),
        "kis_other_excluded": dict(Counter(v["grp"] for v in kis_mst.values() if v["grp"] not in ("ST", "FS", "DR", "EF", "EN", "RT", "IF", "MF"))),
        "kis_common_missing_from_kind": kis_common_missing_kind,
        "etfs_total": len(etfs_all),
        "etfs_by_category": dict(etf_cat_counts),
        "oct_delisted_etfs_extra_check": len(oct_delisted_etfs),
        "app_registered_total": len(app_reg),
        "app_registered_in_eligible_stocks": app_in_elig,
        "app_registered_missing": app_missing,
        "stocks_listed_2026": sum(1 for v in stocks_all.values() if v["eligible"] and "listed_2026" in v["flags"]),
        "stocks_halted_now_eligible": sum(1 for v in stocks_all.values() if v["eligible"] and "halted_now" in v["flags"]),
        "stocks_foreign_DR": sum(1 for v in stocks_all.values() if v["eligible"] and "foreign_DR" in v["flags"]),
        "stocks_foreign_FS": sum(1 for v in stocks_all.values() if v["eligible"] and "foreign_stock" in v["flags"]),
    }
    with open(os.path.join(work_dir, "universe_summary.json"), "w", encoding="utf-8") as fh:
        json.dump(summary, fh, ensure_ascii=False, indent=2)
    print(json.dumps(summary, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
