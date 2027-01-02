#!/usr/bin/env python3
"""Fetch ACTUAL 2026 KRX trading values (acml_tr_pbmn, market J = KRX only) from KIS Open API.

Modes:
  stage1_y  ENV_FILE RAW_DIR WORK_DIR
      Queries FID_PERIOD_DIV_CODE=Y (20250101..20261230, market=J) for all Stage-1
      stock & ETF candidates (1 API call per symbol). Verified to match sum(D) to 0 KRW.

  stage2_d  ENV_FILE RAW_DIR WORK_DIR [TOP_N=120]
      Selects top TOP_N stocks + all app-registered stocks + top TOP_N ETFs + any Stage-1
      anomalies, and fetches FULL DAILY (FID_PERIOD_DIV_CODE=D) rows across 3 windows
      covering 2026-01-01..2026-12-30, plus J/NX/UN and adj=0/1 verification checks.

Credentials (KIS_APP_KEY, KIS_APP_SECRET, KIS_REST_BASE_URL) are read into memory only
and NEVER printed, logged, or written to disk.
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

PATH = "/uapi/domestic-stock/v1/quotations/inquire-daily-itemchartprice"
TR_ID = "FHKST03010100"
# 3 disjoint windows covering all 244 KRX sessions in 2026 (each <= 84 sessions < 100 cap)
D_RANGES = (
    ("20260101", "20260430"),
    ("20260501", "20260831"),
    ("20260901", "20261230"),
)
MIN_INTERVAL_S = 0.30
MAX_INTERVAL_S = 2.00
RATE_LIMIT_CODES = {"EGW00201", "EGW00133"}


def utc_now() -> str:
    return dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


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


def is_blank(row: dict) -> bool:
    return all((v is None or str(v).strip() == "") for v in row.values())


class Kis:
    def __init__(self, env: dict[str, str]) -> None:
        self._key = env["KIS_APP_KEY"]
        self._secret = env["KIS_APP_SECRET"]
        self.base = env["KIS_REST_BASE_URL"].rstrip("/")
        self._token: str | None = None
        self.interval = MIN_INTERVAL_S
        self._last = 0.0
        self.calls = 0
        self.rate_limited = 0

    def preflight_dns(self) -> None:
        host = urllib.parse.urlparse(self.base).hostname or ""
        socket.getaddrinfo(host, 443)

    def body_is_clean(self, body: bytes) -> bool:
        needles = [self._key, self._secret] + ([self._token] if self._token else [])
        return not any(n and n.encode() in body for n in needles)

    def issue_token(self) -> str:
        if self._token is not None:
            raise RuntimeError("token already issued")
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
            raise SystemExit(
                f"token failed: HTTP {status} {data.get('error_code', '')} {data.get('error_description', '')}"
            )
        self._token = token
        return f"HTTP {status}; expires_at={data.get('access_token_token_expired')}"

    def _pace(self) -> None:
        wait = self._last + self.interval - time.monotonic()
        if wait > 0:
            time.sleep(wait)
        self._last = time.monotonic()

    def chart(self, code: str, d1: str, d2: str, period: str, mrkt: str = "J", adj: str = "0") -> tuple[int, bytes, dict]:
        assert self._token is not None
        query = urllib.parse.urlencode({
            "FID_COND_MRKT_DIV_CODE": mrkt,
            "FID_INPUT_ISCD": code,
            "FID_INPUT_DATE_1": d1,
            "FID_INPUT_DATE_2": d2,
            "FID_PERIOD_DIV_CODE": period,
            "FID_ORG_ADJ_PRC": adj,
        })
        headers = {
            "content-type": "application/json; charset=utf-8",
            "authorization": f"Bearer {self._token}",
            "appkey": self._key,
            "appsecret": self._secret,
            "tr_id": TR_ID,
            "custtype": "P",
        }
        self._pace()
        self.calls += 1
        req = urllib.request.Request(f"{self.base}{PATH}?{query}", headers=headers, method="GET")
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                status, body = resp.status, resp.read()
        except urllib.error.HTTPError as err:
            status, body = err.code, err.read() or b""
        except Exception as exc:
            return -1, b"", {"rt_cd": "net", "msg_cd": type(exc).__name__, "msg1": ""}
        try:
            data = json.loads(body)
        except ValueError:
            data = {"rt_cd": "json", "msg_cd": "", "msg1": f"<non-JSON {len(body)}B>"}
        return status, body, data


def fetch_cached(
    kis: Kis,
    code: str,
    d1: str,
    d2: str,
    period: str,
    mrkt: str,
    adj: str,
    cache_path: str | None,
    log: list[dict],
) -> dict | None:
    if cache_path and os.path.exists(cache_path) and os.path.getsize(cache_path) > 10:
        data = json.load(open(cache_path, encoding="utf-8"))
        if data.get("rt_cd") == "0":
            rows = [r for r in (data.get("output2") or []) if isinstance(r, dict) and not is_blank(r)]
            return {"output1": data.get("output1") or {}, "rows": rows, "cached": True}

    for attempt in range(5):
        status, body, data = kis.chart(code, d1, d2, period=period, mrkt=mrkt, adj=adj)
        rt, msg_cd, msg = data.get("rt_cd"), data.get("msg_cd", ""), data.get("msg1", "")
        entry = {
            "code": code, "d1": d1, "d2": d2, "period": period, "mrkt": mrkt, "adj": adj,
            "http": status, "rt_cd": rt, "msg_cd": msg_cd, "msg1": (msg or "").strip()[:80],
            "attempt": attempt + 1, "at": utc_now(),
        }
        if status == 200 and rt == "0":
            rows = [r for r in (data.get("output2") or []) if isinstance(r, dict) and not is_blank(r)]
            entry["rows"] = len(rows)
            log.append(entry)
            if cache_path and kis.body_is_clean(body):
                os.makedirs(os.path.dirname(cache_path), exist_ok=True)
                with open(cache_path, "wb") as fh:
                    fh.write(body)
            if kis.interval > MIN_INTERVAL_S:
                kis.interval = max(MIN_INTERVAL_S, kis.interval * 0.9)
            return {"output1": data.get("output1") or {}, "rows": rows, "cached": False}
        log.append(entry)
        if msg_cd in RATE_LIMIT_CODES or status in (429, 500, 502, 503, 504) or rt in ("net", "json"):
            kis.rate_limited += 1
            kis.interval = min(MAX_INTERVAL_S, kis.interval * 2)
            time.sleep(2.5 * (attempt + 1))
            continue
        return None
    return None


def run_stage1_y(env_file: str, raw_dir: str, work_dir: str) -> None:
    s_codes = [ln.strip() for ln in open(os.path.join(work_dir, "kis_stage1_stocks.txt")) if ln.strip()]
    e_codes = [ln.strip() for ln in open(os.path.join(work_dir, "kis_stage1_etfs.txt")) if ln.strip()]
    all_codes = [("stock", c) for c in s_codes] + [("etf", c) for c in e_codes]

    kis = Kis(read_env(env_file))
    kis.preflight_dns()
    token_info = kis.issue_token()
    run = {"stage": "stage1_y", "started": utc_now(), "token": token_info, "total_codes": len(all_codes)}
    print(f"Stage-1 (Y) started: {len(s_codes)} stocks + {len(e_codes)} ETFs = {len(all_codes)} codes", flush=True)

    log: list[dict] = []
    out_stocks: dict[str, dict] = {}
    out_etfs: dict[str, dict] = {}
    consecutive_fail = 0

    for i, (kind, code) in enumerate(all_codes):
        cache_path = os.path.join(raw_dir, "kis_y", f"{code}_J_Y_20250101_20261230.json")
        res = fetch_cached(kis, code, "20250101", "20261230", "Y", "J", "0", cache_path, log)
        target = out_stocks if kind == "stock" else out_etfs
        if res is None:
            consecutive_fail += 1
            target[code] = {"ok": False, "error": log[-1] if log else None}
        else:
            consecutive_fail = 0
            rows_2026 = [r for r in res["rows"] if (r.get("stck_bsop_date") or "").startswith("2026")]
            y_val = sum(int(r.get("acml_tr_pbmn") or 0) for r in rows_2026)
            y_vol = sum(int(r.get("acml_vol") or 0) for r in rows_2026)
            target[code] = {
                "ok": True,
                "kis_name": (res["output1"].get("hts_kor_isnm") or "").strip(),
                "kis_code_echo": (res["output1"].get("stck_shrn_iscd") or "").strip(),
                "rows_2026_count": len(rows_2026),
                "rows_2026_dates": [r.get("stck_bsop_date") for r in rows_2026],
                "y_actual_krw": y_val,
                "y_actual_vol": y_vol,
                "all_dates": [r.get("stck_bsop_date") for r in res["rows"]],
            }
        if consecutive_fail >= 5:
            print("ABORTING: 5 consecutive KIS failures!", flush=True)
            break
        if (i + 1) % 50 == 0 or (i + 1) == len(all_codes):
            print(
                f"  {i + 1}/{len(all_codes)} calls={kis.calls} rate_limited={kis.rate_limited} interval={kis.interval:.2f}",
                flush=True,
            )

    run.update({
        "finished": utc_now(),
        "calls": kis.calls,
        "rate_limited": kis.rate_limited,
        "stocks_ok": sum(1 for v in out_stocks.values() if v.get("ok")),
        "stocks_fail": [c for c, v in out_stocks.items() if not v.get("ok")],
        "etfs_ok": sum(1 for v in out_etfs.values() if v.get("ok")),
        "etfs_fail": [c for c, v in out_etfs.items() if not v.get("ok")],
    })
    with open(os.path.join(work_dir, "kis_stage1_y.json"), "w", encoding="utf-8") as fh:
        json.dump({"run": run, "stocks": out_stocks, "etfs": out_etfs}, fh, ensure_ascii=False, indent=1)
    with open(os.path.join(work_dir, "kis_stage1_call_log.jsonl"), "w", encoding="utf-8") as fh:
        for e in log:
            fh.write(json.dumps(e, ensure_ascii=False) + "\n")
    print(json.dumps(run, ensure_ascii=False, indent=2))


def run_stage2_d(env_file: str, raw_dir: str, work_dir: str, top_n: int = 120) -> None:
    s1 = json.load(open(os.path.join(work_dir, "kis_stage1_y.json"), encoding="utf-8"))
    stocks_uni = json.load(open(os.path.join(work_dir, "stocks_universe.json"), encoding="utf-8"))
    etfs_uni = json.load(open(os.path.join(work_dir, "etfs_universe.json"), encoding="utf-8"))
    stock_est = json.load(open(os.path.join(work_dir, "stock_estimates.json"), encoding="utf-8"))
    etf_est = json.load(open(os.path.join(work_dir, "etf_estimates.json"), encoding="utf-8"))
    app_reg = json.load(open(os.path.join(work_dir, "app_registered.json"), encoding="utf-8"))

    # Select Stage-2 stocks: top TOP_N by Y + all app-registered 70 + any Y failure/0-row/large est-vs-Y diff
    s_ranked = sorted(
        [c for c, v in s1["stocks"].items() if v.get("ok")],
        key=lambda c: -s1["stocks"][c]["y_actual_krw"],
    )
    s_anom = [
        c for c, v in s1["stocks"].items()
        if (not v.get("ok")) or v.get("rows_2026_count", 0) != 1
        or (
            stock_est.get(c, {}).get("est_2026_krw", 0) > 0
            and v.get("y_actual_krw", 0) > 0
            and abs(v["y_actual_krw"] / stock_est[c]["est_2026_krw"] - 1.0) > 0.15
        )
    ]
    s_stage2 = list(dict.fromkeys(s_ranked[:top_n] + list(app_reg.keys()) + s_anom))

    # Select Stage-2 ETFs: top TOP_N active ETFs by Y + any Y failure/0-row/large est-vs-Y diff (in top 200)
    e_ranked = sorted(
        [c for c, v in s1["etfs"].items() if v.get("ok") and c in etfs_uni],
        key=lambda c: -s1["etfs"][c]["y_actual_krw"],
    )
    e_anom = [
        c for c, v in s1["etfs"].items()
        if c in etfs_uni and (
            (not v.get("ok"))
            or (v.get("rows_2026_count", 0) != 1 and etf_est.get(c, {}).get("est_2026_krw", 0) > 5e11)
        )
    ]
    e_stage2 = list(dict.fromkeys(e_ranked[:top_n] + e_anom))

    all_targets = [("stock", c) for c in s_stage2] + [("etf", c) for c in e_stage2]

    kis = Kis(read_env(env_file))
    kis.preflight_dns()
    token_info = kis.issue_token()
    run = {
        "stage": "stage2_d",
        "started": utc_now(),
        "token": token_info,
        "stocks_count": len(s_stage2),
        "etfs_count": len(e_stage2),
        "total_codes": len(all_targets),
    }
    print(f"Stage-2 (D) started: {len(s_stage2)} stocks + {len(e_stage2)} ETFs = {len(all_targets)} codes", flush=True)

    log: list[dict] = []
    out_stocks: dict[str, dict] = {}
    out_etfs: dict[str, dict] = {}
    consecutive_fail = 0

    for i, (kind, code) in enumerate(all_targets):
        listed = (stocks_uni.get(code, {}).get("listing_date") or "0000-00-00").replace("-", "") if kind == "stock" else "00000000"
        rows_by_date: dict[str, dict] = {}
        dup_dates: list[str] = []
        range_errors: list[dict] = []
        out1: dict = {}

        for d1, d2 in D_RANGES:
            if listed > d2:
                continue
            cpath = os.path.join(raw_dir, "kis_d", f"{code}_J_D_{d1}_{d2}.json")
            res = fetch_cached(kis, code, d1, d2, "D", "J", "0", cpath, log)
            if res is not None and len(res["rows"]) >= 100:
                mid = (
                    dt.datetime.strptime(d1, "%Y%m%d")
                    + (dt.datetime.strptime(d2, "%Y%m%d") - dt.datetime.strptime(d1, "%Y%m%d")) / 2
                ).strftime("%Y%m%d")
                nxt = (dt.datetime.strptime(mid, "%Y%m%d") + dt.timedelta(days=1)).strftime("%Y%m%d")
                ra = fetch_cached(kis, code, d1, mid, "D", "J", "0", None, log)
                rb = fetch_cached(kis, code, nxt, d2, "D", "J", "0", None, log)
                res = None if ra is None or rb is None else {"output1": res["output1"], "rows": ra["rows"] + rb["rows"]}
            if res is None:
                range_errors.append({"d1": d1, "d2": d2, "last_log": log[-1] if log else None})
                continue
            out1 = out1 or res["output1"]
            for r in res["rows"]:
                d = r.get("stck_bsop_date", "")
                if "20260101" <= d <= "20261230":
                    if d in rows_by_date:
                        dup_dates.append(d)
                    rows_by_date[d] = r

        if range_errors and not rows_by_date:
            consecutive_fail += 1
        else:
            consecutive_fail = 0

        d_val = sum(int(r.get("acml_tr_pbmn") or 0) for r in rows_by_date.values())
        d_vol = sum(int(r.get("acml_vol") or 0) for r in rows_by_date.values())
        zero_vol_dates = sorted(d for d, r in rows_by_date.items() if int(r.get("acml_vol") or 0) == 0)
        adj_dates = sorted(
            d for d, r in rows_by_date.items()
            if r.get("mod_yn") == "Y" or (r.get("prtt_rate") or "0").strip() not in ("", "0", "0.00", "0.0")
        )
        y_rec = (s1["stocks"] if kind == "stock" else s1["etfs"]).get(code, {})
        y_val = y_rec.get("y_actual_krw") if y_rec.get("ok") else None

        target = out_stocks if kind == "stock" else out_etfs
        target[code] = {
            "ok": not range_errors and bool(rows_by_date),
            "kis_name": (out1.get("hts_kor_isnm") or "").strip(),
            "kis_code_echo": (out1.get("stck_shrn_iscd") or "").strip(),
            "sessions_2026": len(rows_by_date),
            "first_date": min(rows_by_date) if rows_by_date else None,
            "last_date": max(rows_by_date) if rows_by_date else None,
            "d_actual_krw": d_val,
            "d_actual_vol": d_vol,
            "y_actual_krw": y_val,
            "d_minus_y_krw": (d_val - y_val) if y_val is not None else None,
            "dup_dates": dup_dates,
            "zero_vol_dates": zero_vol_dates,
            "adj_dates": adj_dates,
            "range_errors": range_errors,
            "dates_present": sorted(rows_by_date.keys()),
        }

        if consecutive_fail >= 5:
            print("ABORTING: 5 consecutive failures!", flush=True)
            break
        if (i + 1) % 25 == 0 or (i + 1) == len(all_targets):
            print(
                f"  {i + 1}/{len(all_targets)} calls={kis.calls} rate_limited={kis.rate_limited} interval={kis.interval:.2f}",
                flush=True,
            )

    # ---- Cross-checks: J vs NX vs UN for Top 5 stocks + Top 5 ETFs, and adj=1 checks ----
    checks_out = []
    top5_s = s_ranked[:5]
    top5_e = e_ranked[:5]
    for kind, code in [("stock", c) for c in top5_s] + [("etf", c) for c in top5_e]:
        entry = {"kind": kind, "code": code, "Y": {}}
        for mrkt in ("J", "NX", "UN"):
            cpath = os.path.join(raw_dir, "kis_checks", f"{code}_{mrkt}_Y_20250101_20261230.json")
            res = fetch_cached(kis, code, "20250101", "20261230", "Y", mrkt, "0", cpath, log)
            if res:
                r26 = [r for r in res["rows"] if (r.get("stck_bsop_date") or "").startswith("2026")]
                entry["Y"][mrkt] = sum(int(r.get("acml_tr_pbmn") or 0) for r in r26)
            else:
                entry["Y"][mrkt] = None
        checks_out.append(entry)

    # adj=1 invariance checks on up to 3 stocks & 2 ETFs that had adj_dates
    adj_checks = []
    for kind, store, limit in (("stock", out_stocks, 3), ("etf", out_etfs, 2)):
        picked = 0
        for code, v in store.items():
            if picked >= limit or not v.get("adj_dates"):
                continue
            day = v["adj_dates"][0]
            d1, d2 = next((a, b) for a, b in D_RANGES if a <= day <= b)
            cpath = os.path.join(raw_dir, "kis_checks", f"{code}_J_D_adj1_{d1}_{d2}.json")
            res1 = fetch_cached(kis, code, d1, d2, "D", "J", "1", cpath, log)
            cpath0 = os.path.join(raw_dir, "kis_d", f"{code}_J_D_{d1}_{d2}.json")
            res0 = json.load(open(cpath0, encoding="utf-8")) if os.path.exists(cpath0) else None
            if res1 and res0:
                m0 = {r["stck_bsop_date"]: int(r["acml_tr_pbmn"]) for r in (res0.get("output2") or []) if r.get("stck_bsop_date")}
                m1 = {r["stck_bsop_date"]: int(r["acml_tr_pbmn"]) for r in res1["rows"] if r.get("stck_bsop_date")}
                common = sorted(set(m0) & set(m1))
                diff_days = [d for d in common if m0[d] != m1[d]]
                adj_checks.append({
                    "kind": kind, "code": code, "adj_day": day, "window": f"{d1}..{d2}",
                    "days_compared": len(common), "diff_days": len(diff_days),
                })
                picked += 1

    run.update({
        "finished": utc_now(),
        "calls": kis.calls,
        "rate_limited": kis.rate_limited,
        "stocks_ok": sum(1 for v in out_stocks.values() if v.get("ok")),
        "stocks_fail": [c for c, v in out_stocks.items() if not v.get("ok")],
        "stocks_d_vs_y_mismatch": [
            (c, v["d_minus_y_krw"]) for c, v in out_stocks.items()
            if v.get("d_minus_y_krw") not in (None, 0)
        ],
        "etfs_ok": sum(1 for v in out_etfs.values() if v.get("ok")),
        "etfs_fail": [c for c, v in out_etfs.items() if not v.get("ok")],
        "etfs_d_vs_y_mismatch": [
            (c, v["d_minus_y_krw"]) for c, v in out_etfs.items()
            if v.get("d_minus_y_krw") not in (None, 0)
        ],
    })
    with open(os.path.join(work_dir, "kis_stage2_d.json"), "w", encoding="utf-8") as fh:
        json.dump(
            {"run": run, "stocks": out_stocks, "etfs": out_etfs, "nxt_checks": checks_out, "adj_checks": adj_checks},
            fh,
            ensure_ascii=False,
            indent=1,
        )
    with open(os.path.join(work_dir, "kis_stage2_call_log.jsonl"), "w", encoding="utf-8") as fh:
        for e in log:
            fh.write(json.dumps(e, ensure_ascii=False) + "\n")
    print(json.dumps(run, ensure_ascii=False, indent=2))


def main() -> None:
    mode = sys.argv[1]
    env_file, raw_dir, work_dir = sys.argv[2], sys.argv[3], sys.argv[4]
    if mode == "stage1_y":
        run_stage1_y(env_file, raw_dir, work_dir)
    elif mode == "stage2_d":
        top_n = int(sys.argv[5]) if len(sys.argv) > 5 else 120
        run_stage2_d(env_file, raw_dir, work_dir, top_n=top_n)
    else:
        raise SystemExit(f"unknown mode {mode}")


if __name__ == "__main__":
    main()
