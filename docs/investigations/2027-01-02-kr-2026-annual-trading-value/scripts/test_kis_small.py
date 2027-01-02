#!/usr/bin/env python3
"""Small-scale KIS API verification for 2026 stocks & ETFs:
1. Verify ETFs receive acml_tr_pbmn normally from FHKST03010100 (market J).
2. Compare Daily (D) sum vs Monthly (M) sum vs Yearly (Y) direct query across
   stocks, corporate-action stocks, 2026 IPO stock, and diverse ETFs.
3. Verify J vs NX vs UN (NXT exclusion) on both D and Y queries.
4. Cross-check 2026 KRX trading dates against backend/src/orders/market-calendar/data/krx-2026.ts.

Credentials are read in memory only and NEVER printed, logged, or saved.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

PATH = "/uapi/domestic-stock/v1/quotations/inquire-daily-itemchartprice"
TR_ID = "FHKST03010100"
D_RANGES = (("20260101", "20260430"), ("20260501", "20260831"), ("20260901", "20261230"))
MIN_INTERVAL_S = 0.30

TEST_SYMBOLS = [
    ("005930", "stock_normal", "삼성전자"),
    ("000660", "stock_normal", "SK하이닉스"),
    ("010170", "stock_adj", "대한광통신"),
    ("006800", "stock_adj", "미래에셋증권"),
    ("439960", "stock_2026_ipo", "코스모로보틱스"),
    ("069500", "etf_kr_index", "KODEX 200"),
    ("122630", "etf_leveraged", "KODEX 레버리지"),
    ("252670", "etf_inverse2x", "KODEX 200선물인버스2X"),
    ("360750", "etf_us_sp500", "TIGER 미국S&P500"),
    ("229200", "etf_kosdaq", "KODEX 코스닥150"),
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


class KisClient:
    def __init__(self, env: dict[str, str]) -> None:
        self._key = env["KIS_APP_KEY"]
        self._secret = env["KIS_APP_SECRET"]
        self._base = env["KIS_REST_BASE_URL"].rstrip("/")
        self._token: str | None = None
        self._last = 0.0
        self.calls = 0

    def issue_token(self) -> None:
        payload = json.dumps({
            "grant_type": "client_credentials",
            "appkey": self._key,
            "appsecret": self._secret,
        }).encode()
        req = urllib.request.Request(
            self._base + "/oauth2/tokenP",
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
        print(f"Token issued OK (expires_at={data.get('access_token_token_expired')})", flush=True)

    def _pace(self) -> None:
        wait = self._last + MIN_INTERVAL_S - time.monotonic()
        if wait > 0:
            time.sleep(wait)
        self._last = time.monotonic()

    def chart(self, code: str, d1: str, d2: str, period: str = "D", mrkt: str = "J", adj: str = "0") -> dict:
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
        for attempt in range(4):
            self._pace()
            self.calls += 1
            req = urllib.request.Request(f"{self._base}{PATH}?{query}", headers=headers, method="GET")
            try:
                with urllib.request.urlopen(req, timeout=20) as resp:
                    status, body = resp.status, resp.read()
            except urllib.error.HTTPError as err:
                status, body = err.code, err.read() or b""
            data = json.loads(body) if body else {}
            if status == 200 and data.get("rt_cd") == "0":
                rows = [
                    r for r in (data.get("output2") or [])
                    if isinstance(r, dict) and any(str(v or "").strip() for v in r.values())
                ]
                return {"ok": True, "output1": data.get("output1") or {}, "rows": rows}
            msg_cd = data.get("msg_cd", "")
            if msg_cd in ("EGW00201", "EGW00133") or status in (429, 500, 502, 503, 504):
                time.sleep(2.0 * (attempt + 1))
                continue
            return {"ok": False, "status": status, "rt_cd": data.get("rt_cd"), "msg_cd": msg_cd, "msg1": data.get("msg1")}
        return {"ok": False, "status": -1, "msg1": "retries exhausted"}


def main() -> None:
    repo_root = sys.argv[1]
    out_path = sys.argv[2]
    cal_sessions = load_calendar_sessions(repo_root)
    print(f"Calendar 2026 sessions: {len(cal_sessions)} ({cal_sessions[0]}..{cal_sessions[-1]})")

    kis = KisClient(read_env(os.path.join(repo_root, "backend/.env.local")))
    kis.issue_token()

    results = []
    for code, kind, label in TEST_SYMBOLS:
        # 1. Daily sum across 3 windows
        d_rows = {}
        d_ok = True
        kis_name = ""
        for d1, d2 in D_RANGES:
            r = kis.chart(code, d1, d2, period="D", mrkt="J", adj="0")
            if not r["ok"]:
                d_ok = False
                print(f"  FAIL D {code} {d1}..{d2}: {r}")
                continue
            kis_name = kis_name or (r["output1"].get("hts_kor_isnm") or "")
            for row in r["rows"]:
                dt_s = row.get("stck_bsop_date", "")
                if "20260101" <= dt_s <= "20261230":
                    d_rows[dt_s] = row
        d_val = sum(int(r.get("acml_tr_pbmn") or 0) for r in d_rows.values())
        d_vol = sum(int(r.get("acml_vol") or 0) for r in d_rows.values())

        # 2. Monthly sum (1 call)
        mr = kis.chart(code, "20260101", "20261230", period="M", mrkt="J", adj="0")
        m_rows = [r for r in (mr.get("rows") or []) if "20260101" <= r.get("stck_bsop_date", "") <= "20261230"]
        m_val = sum(int(r.get("acml_tr_pbmn") or 0) for r in m_rows) if mr["ok"] else None
        m_vol = sum(int(r.get("acml_vol") or 0) for r in m_rows) if mr["ok"] else None

        # 3. Yearly direct (1 call)
        yr = kis.chart(code, "20260101", "20261230", period="Y", mrkt="J", adj="0")
        y_rows = [r for r in (yr.get("rows") or []) if "20260101" <= r.get("stck_bsop_date", "") <= "20261230"]
        y_val = sum(int(r.get("acml_tr_pbmn") or 0) for r in y_rows) if yr["ok"] else None
        y_vol = sum(int(r.get("acml_vol") or 0) for r in y_rows) if yr["ok"] else None

        cal_diff_missing = [d for d in cal_sessions if d not in d_rows] if kind != "stock_2026_ipo" else []
        cal_diff_extra = [d for d in sorted(d_rows) if d not in set(cal_sessions)]

        rec = {
            "code": code,
            "kind": kind,
            "label": label,
            "kis_name": kis_name,
            "d_ok": d_ok,
            "d_sessions": len(d_rows),
            "d_first": min(d_rows) if d_rows else None,
            "d_last": max(d_rows) if d_rows else None,
            "d_val": d_val,
            "d_vol": d_vol,
            "m_rows": len(m_rows),
            "m_dates": [r.get("stck_bsop_date") for r in m_rows],
            "m_val": m_val,
            "m_vol": m_vol,
            "m_val_diff": (m_val - d_val) if m_val is not None else None,
            "m_vol_diff": (m_vol - d_vol) if m_vol is not None else None,
            "y_rows": len(y_rows),
            "y_dates": [r.get("stck_bsop_date") for r in y_rows],
            "y_val": y_val,
            "y_vol": y_vol,
            "y_val_diff": (y_val - d_val) if y_val is not None else None,
            "y_vol_diff": (y_vol - d_vol) if y_vol is not None else None,
            "cal_missing": cal_diff_missing,
            "cal_extra": cal_diff_extra,
        }
        results.append(rec)
        print(
            f"{code} ({kind:14s}) {kis_name:20s} | D={len(d_rows):3d}d {d_val/1e12:8.3f}tn | "
            f"M_diff={rec['m_val_diff']} | Y_diff={rec['y_val_diff']} | "
            f"Y_dates={rec['y_dates']} | cal_miss={len(cal_diff_missing)} extra={len(cal_diff_extra)}",
            flush=True,
        )

    # 4. Market code J vs NX vs UN test on Yearly (Y) and Daily (20261228..20261230)
    nxt_checks = []
    for code in ("005930", "069500", "122630"):
        row_out = {"code": code, "Y": {}, "D_late": {}}
        for mrkt in ("J", "NX", "UN"):
            yr = kis.chart(code, "20260101", "20261230", period="Y", mrkt=mrkt, adj="0")
            y_rows = [r for r in (yr.get("rows") or []) if "20260101" <= r.get("stck_bsop_date", "") <= "20261230"]
            row_out["Y"][mrkt] = {
                "ok": yr["ok"],
                "val": sum(int(r.get("acml_tr_pbmn") or 0) for r in y_rows) if yr["ok"] else None,
                "vol": sum(int(r.get("acml_vol") or 0) for r in y_rows) if yr["ok"] else None,
                "dates": [r.get("stck_bsop_date") for r in y_rows],
            }
            dr = kis.chart(code, "20261228", "20261230", period="D", mrkt=mrkt, adj="0")
            row_out["D_late"][mrkt] = {
                "ok": dr["ok"],
                "rows": [
                    {
                        "date": r.get("stck_bsop_date"),
                        "val": int(r.get("acml_tr_pbmn") or 0),
                        "vol": int(r.get("acml_vol") or 0),
                    }
                    for r in (dr.get("rows") or [])
                ],
            }
        nxt_checks.append(row_out)
        print(f"NXT check {code}: Y={row_out['Y']}", flush=True)

    summary = {
        "calendar_count": len(cal_sessions),
        "calendar_first": cal_sessions[0],
        "calendar_last": cal_sessions[-1],
        "total_calls": kis.calls,
        "results": results,
        "nxt_checks": nxt_checks,
    }
    with open(out_path, "w", encoding="utf-8") as fh:
        json.dump(summary, fh, ensure_ascii=False, indent=2)
    print(f"Done. Total calls={kis.calls}. Saved to {out_path}")


if __name__ == "__main__":
    main()
