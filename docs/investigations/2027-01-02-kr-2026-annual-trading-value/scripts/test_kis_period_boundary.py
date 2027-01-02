#!/usr/bin/env python3
"""Test KIS FHKST03010100 M and Y boundary behavior with wider FID_INPUT_DATE_1 (20250101)."""
from __future__ import annotations

import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from test_kis_small import KisClient, TEST_SYMBOLS, read_env  # noqa: E402


def main() -> None:
    repo_root = sys.argv[1]
    prev_path = sys.argv[2]
    out_path = sys.argv[3]
    prev = {r["code"]: r for r in json.load(open(prev_path, encoding="utf-8"))["results"]}

    kis = KisClient(read_env(os.path.join(repo_root, "backend/.env.local")))
    kis.issue_token()

    out = []
    for code, kind, label in TEST_SYMBOLS:
        d_val = prev[code]["d_val"]
        d_vol = prev[code]["d_vol"]

        # Test M with 20251201..20261230 (filter stck_bsop_date starting with 2026)
        mr = kis.chart(code, "20251201", "20261230", period="M", mrkt="J", adj="0")
        m_all_dates = [r.get("stck_bsop_date") for r in (mr.get("rows") or [])]
        m_2026 = [r for r in (mr.get("rows") or []) if (r.get("stck_bsop_date") or "").startswith("2026")]
        m_val = sum(int(r.get("acml_tr_pbmn") or 0) for r in m_2026)
        m_vol = sum(int(r.get("acml_vol") or 0) for r in m_2026)

        # Test Y with 20250101..20261230 (filter stck_bsop_date starting with 2026)
        yr = kis.chart(code, "20250101", "20261230", period="Y", mrkt="J", adj="0")
        y_all_dates = [r.get("stck_bsop_date") for r in (yr.get("rows") or [])]
        y_2026 = [r for r in (yr.get("rows") or []) if (r.get("stck_bsop_date") or "").startswith("2026")]
        y_val = sum(int(r.get("acml_tr_pbmn") or 0) for r in y_2026)
        y_vol = sum(int(r.get("acml_vol") or 0) for r in y_2026)

        rec = {
            "code": code,
            "kind": kind,
            "label": label,
            "d_val": d_val,
            "m_2026_count": len(m_2026),
            "m_all_dates": m_all_dates,
            "m_val": m_val,
            "m_val_diff": m_val - d_val,
            "m_vol_diff": m_vol - d_vol,
            "y_2026_count": len(y_2026),
            "y_all_dates": y_all_dates,
            "y_val": y_val,
            "y_val_diff": y_val - d_val,
            "y_vol_diff": y_vol - d_vol,
        }
        out.append(rec)
        print(
            f"{code} ({kind:14s}) | M_cnt={len(m_2026):2d} M_diff={rec['m_val_diff']:+d} | "
            f"Y_cnt={len(y_2026)} Y_dates={y_all_dates} Y_diff={rec['y_val_diff']:+d}",
            flush=True,
        )

    with open(out_path, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False, indent=2)
    print(f"Done. calls={kis.calls}")


if __name__ == "__main__":
    main()
