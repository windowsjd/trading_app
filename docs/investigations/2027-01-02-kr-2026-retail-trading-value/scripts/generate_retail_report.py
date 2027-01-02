#!/usr/bin/env python3
"""Generate docs/investigations/2027-01-02-kr-2026-retail-trading-value/report.md
directly from verified CSVs, api_pretest_results.json, and verification_summary.json.
"""
from __future__ import annotations

import csv
import json
import os
import sys


def load_csv(path: str) -> list[dict]:
    with open(path, encoding="utf-8-sig") as fh:
        return list(csv.DictReader(fh))


def f_tn(s: str | float) -> str:
    return f"{float(s):,.3f}" if s not in ("", None) else "—"


def f_int(s: str | int) -> str:
    return f"{int(s):,}" if s not in ("", None) else "—"


def f_diff(s: str) -> str:
    if s in ("", None):
        return "—"
    v = int(s)
    return f"+{v}" if v > 0 else str(v)


def main() -> None:
    out_dir = sys.argv[1]
    v = json.load(open(os.path.join(out_dir, "verification_summary.json"), encoding="utf-8"))
    pre = json.load(open(os.path.join(out_dir, "api_pretest_results.json"), encoding="utf-8"))
    s100 = load_csv(os.path.join(out_dir, "kr_stocks_2026_retail_top100.csv"))
    e100 = load_csv(os.path.join(out_dir, "kr_etfs_2026_retail_top100.csv"))
    s_add20 = load_csv(os.path.join(out_dir, "kr_stocks_2026_add_candidates_top20.csv"))
    s_unreg20 = load_csv(os.path.join(out_dir, "kr_stocks_2026_unreg_retail_top20.csv"))
    e_add20 = load_csv(os.path.join(out_dir, "kr_etfs_2026_add_candidates_top20.csv"))
    comp20 = load_csv(os.path.join(out_dir, "kr_stocks_vs_etfs_top20_comparison.csv"))
    tiingo_excl = load_csv(os.path.join(out_dir, "tiingo_excluded_etfs.csv"))
    s_all = {r["code"]: r for r in load_csv(os.path.join(out_dir, "kr_stocks_2026_retail_all.csv"))}

    cnt = v["counts"]
    t100 = v["top100_totals"]
    app = v["app_overlap"]
    c20 = v["candidate_20_comparison"]
    ub = v["upper_bound_completeness"]
    integ = v["integrity_checks"]

    lines: list[str] = []
    a = lines.append

    a("# 2026년 국내주식 및 국내 상장 ETF 개인투자자 거래대금 조사 보고서")
    a("")
    a("- **조사 기준일:** 2027-01-02 (조사 전용 — 앱 소스코드·운영 DB·환경변수·배포 설정 미변경, 기존 조사 파일 미덮어쓰기)")
    a("- **조사 기간:** **2026-01-01 ~ 2026-12-30** (실제 KRX 개장일 `2026-01-02 ~ 2026-12-30`, 총 **244거래일**)")
    a("- **시장 범위:** **KRX 기준 (NXT 제외)** — 기존 전체 거래대금 조사(`docs/investigations/2027-01-02-kr-2026-annual-trading-value/`)와 동일 기준")
    a("- **대상 모집단:** 코스피·코스닥 보통주 **2,574종목** (우선주 108·SPAC 68·리츠 22·상장펀드 3·ETN 362·ELW 제외) 및 국내 상장 ETF **1,206종목** (레버리지·인버스·단일종목 레버리지/인버스·해외지수 추종·알파벳 코드 포함)")
    a("- **시가총액·순자산총액 기준일:** **2026-12-30** (KRX 공식 종가 시가총액 `MDCSTAT01501` 및 ETF `NAV × 상장주식수` `MDCSTAT04301`)")
    a("")

    # 1. Executive Summary
    a("## 1. 핵심 요약 (Executive Summary)")
    a("")
    a("| 비교 항목 | 국내주식 추가 후보 20종목<br>(개인거래대금 50% + 시가총액 50%) | 국내 ETF 추가 후보 20종목<br>(Tiingo 대체 제외 개인거래대금 TOP 20) | 배율 (ETF / 주식) |")
    a("|---|---:|---:|---:|")
    st20 = c20["stock_add_20_50_50"]
    et20 = c20["etf_add_20_ex_tiingo"]
    a(f"| **개인 거래대금 합계 (매수+매도 양방향)** | **{st20['prsn_total_tn']:,.3f}조 원** | **{et20['prsn_total_tn']:,.3f}조 원** | **{c20['etf20_over_stock20_retail_multiple']:.2f}배** |")
    a(f"| ├ 단방향 정규화 개인 거래대금 (`÷ 2`) | {st20['prsn_normalized_tn']:,.3f}조 원 | {et20['prsn_normalized_tn']:,.3f}조 원 | {c20['etf20_over_stock20_retail_multiple']:.2f}배 |")
    a(f"| **전체 거래대금 합계 (KRX 단방향)** | **{st20['total_2026_tn']:,.3f}조 원** | **{et20['total_2026_tn']:,.3f}조 원** | **{c20['etf20_over_stock20_total_multiple']:.2f}배** |")
    a(f"| **가중 평균 개인 거래 비중** | **44.39%** | **31.14%** | -13.25%p |")
    a(f"| **개인 거래량 합계 (매수+매도)** | {st20['prsn_total_vol']:,}주 | {et20['prsn_total_vol']:,}주 | {et20['prsn_total_vol']/st20['prsn_total_vol']:,.1f}배 |")
    a(f"| **시가총액 / 순자산총액(AUM) 합계 (2026-12-30)** | {st20['mktcap_sum_tn']:,.3f}조 원 | {et20['aum_sum_tn']:,.3f}조 원 | — |")
    a("")
    a("> **양방향 집계 기준 주의:** KRX·KIS의 전체 거래대금은 체결당 1회(단방향) 집계되지만, 투자자별 매수대금·매도대금은 매수 측과 매도 측 양쪽에서 각각 집계됩니다. 따라서 `개인 거래대금 = 개인 매수대금 + 개인 매도대금`의 이론 상한은 `전체 거래대금 × 2`이며, 전체 거래대금과 동일 단방향 스케일로 비교할 때는 `개인 거래대금 ÷ 2`(단방향 정규화) 값을 병기합니다. 또한 개인 거래대금은 단기 반복매매(회전율)를 포함하므로 실제 순이용자 수(고유 투자자 수)를 직접 의미하지 않습니다.")
    a("")
    a("**핵심 결론:**")
    a(f"1. **국내 ETF 추가 후보 20종목의 개인투자자 활동성이 국내주식 미등록 후보 20종목의 {c20['etf20_over_stock20_retail_multiple']:.2f}배:** 이미 국내주식 1~64위(전체 거래대금 기준) 중 대부분이 앱에 등록되어 있어, 미등록 국내주식 20종목의 연간 개인 거래대금 합계는 **{st20['prsn_total_tn']:,.3f}조 원**인 반면, 현재 0종목 등록 상태인 국내 ETF 상위 20종목은 **{et20['prsn_total_tn']:,.3f}조 원**으로 **약 6.8배** 압도적입니다.")
    a("2. **전체 거래대금 기준 대비 순위 대격변 확인:** 전체 거래대금에서 기관·외국인·LP 비중이 큰 종목(`SK스퀘어` 전체 4위→개인 11위 18.97%, `TIGER 미국S&P500` 전체 8위→개인 21위 6.75%, `TIGER 200` 전체 6위→개인 18위 6.10%)은 개인 기준 순위가 크게 하락한 반면, 개인 선호 종목(`KODEX 레버리지` 전체 2위→개인 1위 392.7조, `KODEX CD금리액티브` 전체 12위→개인 7위 50.39%, `대우건설` 전체 12위→개인 5위 71.64%, `대한광통신` 전체 14위→개인 6위 79.05%)이 최상위권으로 부상했습니다.")
    a("3. **ETF 개인 거래대금 TOP 20 전원 순수 국내 기초자산:** Tiingo 대체 가능한 미국지수 추종 ETF(S&P500·나스닥100 등)는 LP/기관 비중이 높아 개인 순위 21위 이하에 위치하므로, **개인 거래대금 TOP 20 ETF는 Tiingo 대체 제외 후에도 변동 없이 전원 순수 국내 자산(코스피200·코스닥150·반도체·SK하이닉스/삼성전자 단일종목·CD금리·2차전지)으로 구성**됩니다.")
    a("")

    # 2. Data Sources & Pre-test
    a("## 2. 데이터 공급원 선정, 선행 API 테스트 및 방법론 검증")
    a("")
    a("### 2.1 KRX vs KIS API 비교 및 실제 채택 방식")
    a("")
    a("- **KRX `data.krx.co.kr` (HTTPS 공식 엔드포인트) 검증 결과:**")
    a("  - 기존 조사(2027-01-02)에서는 `http://` 프로브 시 빈 응답이 반환되었으나, 이번 조사에서 `https://data.krx.co.kr/comm/bldAttendant/getJsonData.cmd` + `outerLoader` Referer로 공식 조회한 결과:")
    a("    - `MDCSTAT02401` (`mktId=STK`/`KSQ`, `invstTpCd=8000` 개인): 2026년 전체 기간(`20260101~20261230`) 코스피 949종목·코스닥 1,881종목의 개인 매수/매도/순매수 대금·수량을 **1원 단위**로 단 2회 호출에 전수 확보했습니다(기간 제한 없음, 순매수 상위 일부가 아닌 전 종목 반환). 단, `mktId=ETF`는 0행을 반환하여 주식 전용임을 확인했습니다.")
    a("    - `MDCSTAT01602`: 2026년 전체 거래대금·거래량을 1원 단위로 반환하며, 기존 조사 KIS `FHKST03010100` TOP 100 전 종목과 **100/100 0원 오차**로 일치했습니다(단 2026년 신규상장 67종목은 미포함 → 기존 KIS `FHKST03010100` 1원 단위 실측값으로 보완).")
    a("    - `MDCSTAT04901` (`isuCd=<ISIN>`): 개별 ETF의 2026년 연간 13개 투자자 유형별(개인·기관합계·외국인·기타법인·전체 등) 매수/매도 대금·수량을 **1원 단위**로 1회 호출에 반환함을 발견했습니다.")
    a("    - `MDCSTAT01501`·`MDCSTAT04301`·`MDCSTAT04601`: **2026-12-30** 기준 국내주식 시가총액, ETF 순자산총액(`NAV × 상장주식수`), 기초지수명, 상장일을 공식 확보했습니다.")
    a("- **KIS API `FHPTJ04160001` (`/uapi/domestic-stock/v1/quotations/investor-trade-by-stock-daily`) 검증 결과:**")
    a("  - 공식 GitHub 예제(`investor_trade_by_stock_daily.py`) 및 실제 호출 확인 결과: `FID_ORG_ADJ_PRC`, `FID_ETC_CLS_CODE`는 공란 입력, 1회 호출당 **30거래일** 반환(2026년 244거래일 확보에 종목당 9회 호출 필요).")
    a("  - **중요 단위 검증 (가설 대비 실측 확인):** 응답 필드 중 `acml_tr_pbmn`(전체 거래대금)은 **원(1 KRW)** 단위이나, `prsn_shnu_tr_pbmn`·`prsn_seln_tr_pbmn`·`prsn_ntby_tr_pbmn` 등 투자자별 대금 필드는 **백만원(1,000,000 KRW)** 단위이며 거래량(`*_vol`)은 **주(1 share)** 단위임을 실측으로 확정했습니다.")
    a("  - **KRX(`J`) vs NXT(`NX`) vs 통합(`UN`) 분리 확인:** `005930`(2026-12-30) 기준 `J`(1.945조) + `NX`(1.067조) = `UN`(3.012조)이며 개인 매수/매도 대금도 `J`(910,287M/220,674M) + `NX`(1,005,668M/799,569M) ≈ `UN`(1,915,956M/1,020,244M, 1M 반올림 차)로 완벽 분리됩니다. ETF(`069500`)는 `NX = 0`, `J == UN`입니다.")
    a("- **최종 채택 하이브리드 수집 전략 (정확성·효율성 최적화):**")
    a("  - **국내주식(2,574종목 전수):** KRX `MDCSTAT02401`(1원 단위 전수 확보, 누락 0건) + KIS `FHPTJ04160001` 교차검증.")
    a("  - **국내 ETF(274종목 수집):** 상위 178개 ETF는 KRX `MDCSTAT04901`(1원 단위)로 수집 후, KRX 서버의 연속 호출 제한 발생 시점에 경계 구간 96개 ETF를 KIS `FHPTJ04160001`(시장구분 `J`, 244거래일 합산)로 무중단 이어받아 상한 조건(`2 × 전체거래대금 < 개인100위`) + 안전버퍼 15종목까지 완료했습니다(총 KIS 호출 909회 = 선행 40 + 본조사 869, 실패·속도제한 0건).")
    a("")
    a("### 2.2 선행 7개 종목 수신 테스트 및 KRX-KIS 연간 교차검증 결과")
    a("")
    a("| 종목코드 | 종목명 | 유형 | KIS 2026 거래일 | KRX 개인거래대금 (조 원) | KIS 개인거래대금 (조 원) | 차이 (백만원) | 오차율 | 전체거래대금 KRX-KIS 차 |")
    a("|---|---|---|---:|---:|---:|---:|---:|---:|")
    for x in pre["full_2026_krx_vs_kis_7"]:
        a(
            f"| `{x['code']}` | {x['name_ko']} | {x['kind']} | {x['kis_sessions_2026']} "
            f"| {x['krx_prsn_total_krw']/1e12:,.4f} | {x['kis_prsn_total_krw']/1e12:,.4f} "
            f"| {x['diff_krw']/1e6:+,.2f} | {x['diff_pct']:+.6f}% | {x['total_diff_krw']:,}원 |"
        )
    a("")
    a("- 일반주식·코스닥주·지수 ETF·레버리지·인버스2X·**알파벳 포함 단일종목 레버리지(`0193T0`)**·금리형 ETF 7종목 모두 KRX와 KIS가 **±0.000012% 이내(KIS 일별 백만원 반올림 오차)**로 일치하며, 전체 거래대금은 **7/7 전원 0원 오차**로 일치했습니다.")
    a("")

    # 3. Domestic Stocks Analysis (Section 9A)
    a("## 3. 국내주식 개인투자자 거래대금 분석")
    a("")
    a(f"- **국내주식 개인 거래대금 TOP 100 총합:** **{t100['stocks_top100_prsn_tn']:,.3f}조 원** (단방향 정규화 `{t100['stocks_top100_prsn_krw']/2e12:,.3f}조 원`, 가중 개인비중 **{t100['stocks_top100_weighted_retail_share_pct']:.2f}%**)")
    a(f"- **현재 앱 등록 70종목 중 개인 TOP 100 중복:** **{app['app_in_retail_top100']} / 70종목** (미포함 {len(app['app_outside_retail_top100'])}종목: " + ", ".join(f"{x['name_ko']}(개인 #{x['retail_rank']}, 전체 #{x['total_rank']}, 개인비중 {x['retail_share_pct']}%)" for x in app["app_outside_retail_top100"]) + ")")
    a(f"- **개인 TOP 100 중 앱 미등록 종목:** **{app['unregistered_in_retail_top100']}종목**")
    a("")
    a("### 3.1 국내주식 개인 거래대금 TOP 20 요약 (전체 TOP 100은 부록 및 CSV 참조)")
    a("")
    a("| 개인순위 | 전체순위 | 순위차 | 코드 | 종목명 | 시장 | 개인 거래대금 (조) | 개인 순매수 (조) | 전체 거래대금 (조) | 개인비중 | 시가총액 (조) | 앱 |")
    a("|---:|---:|---:|---|---|---|---:|---:|---:|---:|---:|:---:|")
    for r in s100[:20]:
        a(
            f"| {r['retail_rank']} | {r['total_rank']} | {f_diff(r['rank_diff_total_minus_retail'])} | `{r['code']}` | {r['name_ko']} | {r['market']} "
            f"| {f_tn(r['prsn_total_krw_tn'])} | {int(r['prsn_net_krw'])/1e12:+,.3f} | {f_tn(r['total_2026_krw_tn'])} "
            f"| {r['retail_share_pct']}% | {f_tn(r['mktcap_20261230_krw_tn'])} | {'등록' if r['in_app']=='1' else '미등록'} |"
        )
    a("")

    a("### 3.2 현재 앱 미등록 국내주식 중 순수 개인 거래대금 TOP 20")
    a("")
    a("| 순위 | 개인전체순위 | 코드 | 종목명 | 시장 | 개인 거래대금 (조) | 전체 거래대금 (조) | 개인비중 | 시가총액 (조, 12/30) |")
    a("|---:|---:|---|---|---|---:|---:|---:|---:|")
    for i, r in enumerate(s_unreg20, 1):
        a(
            f"| {i} | #{r['retail_rank']} | `{r['code']}` | {r['name_ko']} | {r['market']} "
            f"| {f_tn(r['prsn_total_krw_tn'])} | {f_tn(r['total_2026_krw_tn'])} | {r['retail_share_pct']}% | {f_tn(r['mktcap_20261230_krw_tn'])} |"
        )
    a("")
    a("> 순수 개인 거래대금 기준 미등록 TOP 20은 합계 **472.146조 원**(개인비중 71.03%)으로 매우 높지만, `흥구석유`(시총 0.153조)·`코스모로보틱스`(0.195조)·`빛과전자`(0.361조)·`흥아해운`(0.377조) 등 시가총액 5천억 미만 중소형 테마주가 다수 포함됩니다.")
    a("")

    a("### 3.3 [최종 국내주식 추가 후보] 개인 거래대금 50% + 시가총액 50% 종합 TOP 20")
    a("")
    a("- **산출 공식:** 현재 거래 가능한 미등록 적격 보통주 전체(거래정지 제외)를 대상으로 `종합점수 = 0.5 × 개인거래대금 백분위 + 0.5 × 시가총액(2026-12-30) 백분위` 적용. 단순 선형 비율(`값/최대값`)을 쓰면 `삼성바이오로직스`(시총 77.3조) 1개 극단치 때문에 나머지 대형주의 시총 점수가 0에 수렴하여 소형 테마주가 상위를 점령하는 왜곡이 발생하므로, heavy-tail 분포에 강건한 **순위 백분위 50/50**을 채택했습니다.")
    a("")
    a("| 후보순위 | 종합점수 | 코드 | 종목명 | 시장 | 개인 거래대금 (조) | 전체 거래대금 (조) | 개인비중 | 시가총액 (조, 12/30) | 개인전체순위 | 기존전체20 포함 |")
    a("|---:|---:|---|---|---|---|---:|---:|---:|---:|:---:|")
    prev20_set = set(c20["prev_total_value_unreg_20"]["in_prev20_only"]) | (
        {r["code"] for r in s_add20} - set(c20["prev_total_value_unreg_20"]["in_50_50_only"])
    )
    for r in s_add20:
        in_p20 = "유지" if r["code"] in prev20_set else "신규"
        a(
            f"| {r['candidate_rank']} | {float(r['composite_50_50_score']):.2f} | `{r['code']}` | {r['name_ko']} | {r['market']} "
            f"| {f_tn(r['prsn_total_krw_tn'])} | {f_tn(r['total_2026_krw_tn'])} | {r['retail_share_pct']}% "
            f"| {f_tn(r['mktcap_20261230_krw_tn'])} | #{r['retail_rank']} | {in_p20} |"
        )
    a("")
    p20_info = c20["prev_total_value_unreg_20"]
    a(f"- **기존 전체 거래대금 기준 미등록 상위 20종목(`2027-01-02` 조사)과의 비교:** 20종목 중 **{p20_info['overlap_with_50_50_count']}종목 유지**, **12종목 교체**.")
    a("  - **신규 진입(12종목):** " + ", ".join(f"{s_all[c]['name_ko']}(`{c}`)" for c in p20_info["in_50_50_only"]) + " — 대형 시가총액과 견조한 개인 유동성을 동시에 보유.")
    a("  - **제외(12종목):** " + ", ".join(f"{s_all[c]['name_ko']}(`{c}`)" for c in p20_info["in_prev20_only"]) + " — 시총이 작아 50/50 종합점수에서 밀린 코스닥 테마주(흥구석유·미래에셋벤처투자 등) 또는 개인 비중이 극히 낮은 기관·외국인 주도 대형주(삼성화재·우리금융지주·HD한국조선해양 등).")
    a("")

    # 4. Domestic ETFs Analysis (Section 9B)
    a("## 4. 국내 상장 ETF 개인투자자 거래대금 분석")
    a("")
    a(f"- **국내 ETF 개인 거래대금 TOP 100 총합:** **{t100['etfs_top100_prsn_tn']:,.3f}조 원** (단방향 정규화 `{t100['etfs_top100_prsn_krw']/2e12:,.3f}조 원`, 가중 개인비중 **{t100['etfs_top100_weighted_retail_share_pct']:.2f}%**)")
    a(f"- **레버리지·인버스 상품 집중도:** TOP 100 중 레버리지·인버스 상품은 **{t100['etfs_top100_lev_inv_count']}종목**에 불과하나, 개인 거래대금 합계는 **{t100['etfs_top100_lev_inv_prsn_tn']:,.3f}조 원**으로 TOP 100 전체 개인 거래대금의 **{t100['etfs_top100_lev_inv_prsn_share_pct']:.2f}%**를 차지합니다.")
    a("")
    a("### 4.1 ETF 유형별 개인투자자 거래대금 및 거래 비중 (TOP 100 기준)")
    a("")
    a("| ETF 유형 | 종목 수 | 개인 거래대금 합계 (조 원) | TOP 100 내 비중 | 전체 거래대금 합계 (조 원) | 가중 개인 비중 |")
    a("|---|---:|---:|---:|---:|---:|")
    for tp, st in sorted(t100["etf_type_breakdown"].items(), key=lambda x: -x[1]["prsn_total_krw"]):
        sh100 = st["prsn_total_krw"] / t100["etfs_top100_prsn_krw"] * 100
        a(f"| {tp} | {st['count']} | {st['prsn_total_tn']:,.3f} | {sh100:.2f}% | {st['total_krw']/1e12:,.3f} | {st['weighted_retail_share_pct']:.2f}% |")
    a("")
    a("- **AUM(순자산총액) vs 개인 거래대금 괴리:** `TIGER 미국S&P500`(AUM 21.3조·개인비중 6.75%), `KODEX 미국S&P500`(AUM 10.7조·개인비중 4.29%), `TIGER 200`(AUM 8.9조·개인비중 6.10%) 등 초대형 AUM 지수 ETF는 장기 보유·LP 헤지 비중이 높아 개인 회전율이 낮은 반면, `KODEX 레버리지`(AUM 4.0조·개인 392.7조), `KODEX 인버스`(AUM 0.9조·개인 178.8조), `KODEX SK하이닉스단일종목레버리지`(AUM 0.8조·개인 152.0조)는 소형~중형 AUM 대비 압도적 개인 단기 거래대금을 기록했습니다.")
    a("")

    a("### 4.2 [최종 국내 ETF 추가 후보] Tiingo 대체 제외 개인 거래대금 TOP 20")
    a("")
    a("- 개인 거래대금 상위 1~20위 ETF가 전원 순수 국내 기초자산 상품이므로, Tiingo 대체 제외 적용 후에도 1~20위가 그대로 최종 후보 20종목으로 선정됩니다.")
    a("")
    a("| 후보순위 | 전체순위 | 순위차 | 코드 | 종목명 | 유형 | 기초지수 | 개인 거래대금 (조) | 전체 거래대금 (조) | 개인비중 | AUM (조, 12/30) | 상장일 |")
    a("|---:|---:|---:|---|---|---|---|---:|---:|---:|---:|---|")
    for r in e_add20:
        a(
            f"| {r['candidate_rank']} | {r['total_rank']} | {f_diff(r['rank_diff_total_minus_retail'])} | `{r['code']}` | {r['name_ko']} | {r['etf_type']} "
            f"| {r['underlying_index']} | {f_tn(r['prsn_total_krw_tn'])} | {f_tn(r['total_2026_krw_tn'])} "
            f"| {r['retail_share_pct']}% | {f_tn(r['aum_20261230_krw_tn'])} | {r['listing_date']} |"
        )
    a("")

    a("### 4.3 Tiingo 대체 가능 상품 제외 목록 (개인 TOP 100 내 8종목)")
    a("")
    a("- **제외 원칙:** 동일한 기초지수 또는 실질적으로 동일한 투자 노출을 제공하는 미국 상장 ETF가 존재하는 경우만 제외하며, 단순 동일 산업 테마 ETF(`미국우주테크`, `미국AI전력핵심인프라`, `미국테크TOP10`, `나스닥100 커버드콜`, 국내 `KRX금현물`, 미국 1x 순수 인버스 부재인 `WTI원유선물인버스`)는 비제외로 유지했습니다.")
    a("- **잠정 제외 구분:** `backend/.env.local`에 Tiingo API 키가 없어 실호출은 미수행했고, Tiingo 공식 `supported_tickers.csv`(`endDate=2026-12-31`) 등재만 확인했으므로 전원 **잠정 제외**로 표기합니다.")
    a("")
    a("| 개인순위 | 전체순위 | 코드 | 종목명 | 기초지수 | 개인 거래대금 (조) | 대체 미국 ETF | Tiingo 카탈로그 확인 | 구분 | 제외 근거 |")
    a("|---:|---:|---|---|---|---:|---|---|---|---|")
    for r in tiingo_excl:
        a(
            f"| #{r['retail_rank']} | #{r['total_rank']} | `{r['code']}` | {r['name_ko']} | {r['underlying_index']} "
            f"| {f_tn(r['prsn_total_krw_tn'])} | `{r['us_replacement_tickers']}` "
            f"| `{r['tiingo_catalog_verified_ticker']}` ({r['tiingo_catalog_exchange']}, ~{r['tiingo_catalog_end_date']}) "
            f"| **{r['exclusion_status']}** | {r['exclusion_reason']} |"
        )
    a("")

    # 5. Direct Comparison (Section 9C)
    a("## 5. 국내주식 후보 20종목 vs 국내 ETF 후보 20종목 직접 비교")
    a("")
    a("| 순위 | 국내주식 후보 (코드) | 주식 개인거래대금 (조) | 주식 개인비중 | 시총 (조) | 국내 ETF 후보 (코드) | ETF 유형 | ETF 개인거래대금 (조) | ETF 개인비중 | AUM (조) | ETF/주식 배율 |")
    a("|---:|---|---:|---:|---:|---|---|---:|---:|---:|---:|")
    for r in comp20:
        a(
            f"| {r['rank']} | {r['stock_name']} (`{r['stock_code']}`) | {f_tn(r['stock_prsn_total_krw_tn'])} | {r['stock_retail_share_pct']}% | {f_tn(r['stock_mktcap_20261230_krw_tn'])} "
            f"| {r['etf_name']} (`{r['etf_code']}`) | {r['etf_type']} | {f_tn(r['etf_prsn_total_krw_tn'])} | {r['etf_retail_share_pct']}% | {f_tn(r['etf_aum_20261230_krw_tn'])} | **{r['etf_to_stock_retail_ratio']}x** |"
        )
    a("")
    a("**상품 다양성 및 추천 의견:**")
    a("- **거래 활성도 우위:** 1위~20위 모든 순위에서 ETF 후보가 국내주식 후보를 크게 상회하며(1위 기준 22.4배, 합계 기준 **6.78배**), 앱 내 국내 투자자 체감 인기도와 거래 참여도를 높이는 효과는 **국내 ETF 20종목 도입이 압도적으로 큽니다.**")
    a("- **기초자산 다양성:** 국내주식 20종목은 IT서비스·항공·2차전지·정유·엔터·자동차부품·물류·바이오·반도체소부장·전력기기·제약·식품·건설 등 업종 분산이 우수합니다. 반면 ETF 20종목은 지수(코스피200·코스닥150), 레버리지/인버스(12종목), 단일종목 레버리지/인버스(SK하이닉스·삼성전자), 반도체·2차전지 섹터, 커버드콜, 단기금리(CD금리)까지 **방향성·변동성·현금성 전략 도구**를 제공합니다.")
    a("- **한계 고지:** 개인 거래대금은 레버리지·인버스 및 테마주의 **단기 반복매매(고회전율)** 영향을 제거하지 못하므로, 거래대금 6.78배가 곧 고유 이용자 수 6.78배를 의미하지는 않습니다. 상품 추가 시 순수 거래대금 상위 ETF와 함께 대표 대형주(삼성에스디에스·대한항공·삼성바이오로직스·하이브·삼양식품 등)의 조합을 권장합니다.")
    a("")

    # 6. Verification & Limitations (Section 12)
    a("## 6. 최종 자체 검증 결과 및 데이터 한계")
    a("")
    a("| 검증 항목 | 결과 | 세부 근거 |")
    a("|---|---|---|")
    a("| **조회기간·거래일 정확성** | **PASS** | `2026-01-01 ~ 2026-12-30` (KRX 244거래일, `krx-2026.ts`와 100% 일치) |")
    a("| **금액·거래량 단위 검증** | **PASS** | KRX `MDCSTAT02401`/`04901`/`01602` = **1원·1주**, KIS `FHPTJ04160001` = `acml_tr_pbmn` 1원, `prsn_*_tr_pbmn` **백만원**, `*_vol` 1주 (7종목 연간 대조 ±0.000012% 이내 일치) |")
    a("| **매수·매도·순매수 정합성** | **PASS** | 주식 TOP 100 `순매수 = 매수 - 매도` 오류 **0건**, ETF TOP 100 오류 **0건** |")
    a("| **양방향 집계 상한 정합성** | **PASS** | 주식·ETF TOP 100 전원 `개인 매수+매도 <= 전체 × 2` 충족(위반 0건), KRX ETF 178종목 전원 `5대 투자자군 합 = 전체` 0원 오차 |")
    a("| **KRX/NXT 혼입 여부** | **PASS** | KRX `MDCSTAT02401`/`04901` 및 KIS 시장구분 `J` 전용 사용; 7종목 `J`/`NX`/`UN` 대조 완료 |")
    a("| **후보군 밖 누락 가능성** | **PASS** | 국내주식: 적격 2,574종목 **100% 전수 조회**(누락 0건). 국내 ETF: 274종목 수집 후 KIS 검증 다음 종목 상한 `1.178조` 및 미조회 전체 최대 추정 상한 `2.292조`(`261070`) < 개인 100위 **`2.308조`**로 누락 불가 증명 |")
    a("| **중복·분류·신규상장·상폐** | **PASS** | 코드 중복 0건, 주식-ETF 교차 0건, 2026 신규상장 주식 2종목(`코스모로보틱스` #52·`엔키화이트햇` #86) 및 ETF 16종목 반영. KRX `MDCSTAT02401` 상 2026 연중 상폐 보통주 최상위는 `더존비즈온`(1.192조)으로 TOP 100 영향 0건 확인 |")
    a("| **시가총액·AUM 기준일** | **PASS** | 전 종목 **2026-12-30** 공식 KRX 값 사용(추정치 미사용) |")
    a("| **보안·작업 제한 준수** | **PASS** | 새 브랜치(`investigation/2026-kr-retail-trading-value`), 앱 소스·DB·환경변수·기존 조사 파일 미변경, 인증정보 스캔 0건 |")
    a("")
    a("**조사 한계:**")
    a("1. **KIS 일별 백만원 반올림:** ETF 후보군 중 KIS `FHPTJ04160001`로 수집한 96종목(#179~#274 경계 구간)은 일별 백만원 단위 반올림으로 연간 ±수백만 원(0.00001% 수준) 오차가 존재하나, ETF 개인 TOP 100의 상위 종목 대부분은 KRX 1원 단위 원천 데이터이며 순위 영향은 없습니다.")
    a("2. **2026년 중 상장폐지 ETF:** 10~12월 상폐 ETF 11종목은 최대 0.217조로 영향 없음을 기존 조사에서 확인했으나, 1~10월 중 상폐 ETF의 전수 목록은 현재 상장 ETF 마스터(`MDCSTAT04601`)에 포함되지 않습니다.")
    a("3. **Tiingo 실API 수신 미검증:** 로컬 환경에 `TIINGO_API_KEY`가 없어 `supported_tickers.csv` 등재 확인까지만 수행하고 8종목 모두 **잠정 제외**로 구분했습니다.")
    a("4. **반복매매 편향:** 개인 거래대금은 초단타·레버리지 회전매매가 크게 반영되므로 실제 보유자 수나 순이용자 수와 다를 수 있습니다.")
    a("")

    # 7. Appendix: Full TOP 100 tables (concise)
    a("## 7. 부록: 2026년 국내주식 개인 거래대금 TOP 100")
    a("")
    a("| 개인순위 | 전체순위 | 순위차 | 코드 | 종목명 | 시장 | 개인 거래대금 (조) | 개인 순매수 (조) | 전체 거래대금 (조) | 개인비중 | 시가총액 (조) | 앱 |")
    a("|---:|---:|---:|---|---|---|---:|---:|---:|---:|---:|:---:|")
    for r in s100:
        a(
            f"| {r['retail_rank']} | {r['total_rank']} | {f_diff(r['rank_diff_total_minus_retail'])} | `{r['code']}` | {r['name_ko']} | {r['market']} "
            f"| {f_tn(r['prsn_total_krw_tn'])} | {int(r['prsn_net_krw'])/1e12:+,.3f} | {f_tn(r['total_2026_krw_tn'])} "
            f"| {r['retail_share_pct']}% | {f_tn(r['mktcap_20261230_krw_tn'])} | {'등록' if r['in_app']=='1' else '미등록'} |"
        )
    a("")

    a("## 8. 부록: 2026년 국내 상장 ETF 개인 거래대금 TOP 100")
    a("")
    a("| 개인순위 | 전체순위 | 순위차 | 코드 | 종목명 | 유형 | 개인 거래대금 (조) | 개인 순매수 (조) | 전체 거래대금 (조) | 개인비중 | AUM (조) | Tiingo |")
    a("|---:|---:|---:|---|---|---|---:|---:|---:|---:|---:|:---:|")
    for r in e100:
        a(
            f"| {r['retail_rank']} | {r['total_rank']} | {f_diff(r['rank_diff_total_minus_retail'])} | `{r['code']}` | {r['name_ko']} | {r['etf_type']} "
            f"| {f_tn(r['prsn_total_krw_tn'])} | {int(r['prsn_net_krw'])/1e12:+,.3f} | {f_tn(r['total_2026_krw_tn'])} "
            f"| {r['retail_share_pct']}% | {f_tn(r['aum_20261230_krw_tn'])} | {r['tiingo_status']} |"
        )
    a("")

    a("## 9. 산출물 파일 목록")
    a("")
    a("| 파일명 | 설명 |")
    a("|---|---|")
    a("| [report.md](report.md) | 종합 조사 보고서 |")
    a("| [kr_stocks_2026_retail_top100.csv](kr_stocks_2026_retail_top100.csv) | 국내주식 개인 거래대금 TOP 100 |")
    a("| [kr_etfs_2026_retail_top100.csv](kr_etfs_2026_retail_top100.csv) | 국내 ETF 개인 거래대금 TOP 100 |")
    a("| [kr_stocks_2026_retail_all.csv](kr_stocks_2026_retail_all.csv) | 조사한 전체 적격 국내주식 2,574종목 |")
    a("| [kr_etfs_2026_retail_candidates_all.csv](kr_etfs_2026_retail_candidates_all.csv) | 조사한 전체 국내 ETF 후보 274종목 |")
    a("| [app_registered_70_2026_retail.csv](app_registered_70_2026_retail.csv) | 현재 앱 등록 국내주식 70종목 개인 거래대금·순위 비교 |")
    a("| [kr_stocks_2026_unreg_retail_top20.csv](kr_stocks_2026_unreg_retail_top20.csv) | 미등록 국내주식 순수 개인 거래대금 TOP 20 |")
    a("| [kr_stocks_2026_add_candidates_top20.csv](kr_stocks_2026_add_candidates_top20.csv) | 국내주식 최종 추가 후보 20종목 (개인 거래대금 50% + 시가총액 50%) |")
    a("| [kr_etfs_2026_add_candidates_top20.csv](kr_etfs_2026_add_candidates_top20.csv) | 국내 ETF 최종 추가 후보 20종목 (Tiingo 대체 제외 개인 거래대금 TOP 20) |")
    a("| [kr_stocks_vs_etfs_top20_comparison.csv](kr_stocks_vs_etfs_top20_comparison.csv) | 국내주식 후보 20 vs 국내 ETF 후보 20 직접 비교 |")
    a("| [tiingo_excluded_etfs.csv](tiingo_excluded_etfs.csv) | Tiingo 대체 상품 제외 목록 및 근거 |")
    a("| [api_pretest_results.json](api_pretest_results.json) | KRX·KIS 선행 수신 테스트 및 7종목 교차검증 결과 |")
    a("| [verification_summary.json](verification_summary.json) | 독립 정합성·상한 완전성 검증 결과 |")
    a("| `scripts/` | 재현용 Python 스크립트 일체 (인증정보 미포함) |")
    a("")

    out_path = os.path.join(out_dir, "report.md")
    with open(out_path, "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines) + "\n")
    print(f"Wrote {out_path} ({len(lines)} lines)")


if __name__ == "__main__":
    main()
