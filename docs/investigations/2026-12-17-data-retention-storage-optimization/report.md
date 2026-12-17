# Trading Class 데이터 보관 구조 및 자동 정리 시스템 개선방안 기술 조사 보고서

- **작성일:** 2026-12-17 (KST)
- **조사 범위:** 저장소 전체 코드·Prisma 스키마·마이그레이션·기존 운영 감사 기록(2026-10-12 ~ 2026-10-17) 및 2026-12-17 운영 DB 장애 관측치에 대한 독립 검증·아키텍처 설계
- **작업 제한 준수:** 애플리케이션 코드, DB 스키마, 마이그레이션, 운영 데이터, 운영 환경변수 일체 무변경. 운영 DB에 대한 쓰기·부하 유발 쿼리·`DELETE EXPLAIN ANALYZE` 미실행.
- **근거 표기 규칙:**
  - **`[코드 확인]`** 현재 저장소(`HEAD: 7034d53a`) 소스코드·스키마·마이그레이션에서 직접 확인한 사실
  - **`[실측: 2026-12-17 운영]`** 2026-12-17 운영 DB 조사에서 제공된 실측 지표
  - **`[실측: 2026-10 운영 감사]`** 저장소 내 기존 운영 DB 읽기 전용 실측 증거(`docs/investigations/2026-10-16-*`)
  - **`[계산]` / `[모델]`** 실측 단가·수집 주기에 기반한 산술 계산 및 정상 상태 용량 모델
  - **`[추론]`** 코드·계획·지표를 종합한 공학적 인과 추론
  - **`NOT_VERIFIED`** 본 환경에서 운영 DB/Render API에 직접 접속하지 않아 확정하지 못한 항목(§12에 확인용 읽기 전용 SQL 수록)

---

## 1. 핵심 결론 요약

### 1.1 한눈에 보는 진단

2026-12-17 운영 PostgreSQL 디스크 고갈 장애(전체 **105.08 GB**, 중 `asset_price_snapshots` **83.51 GB / 79.5%**, 약 5,557만 행 `[실측: 2026-12-17 운영]`)의 근본 원인은 **디스크 크기 부족이 아니라 다음 두 가지 구조적 결함의 결합**이다.

1. **단일 테이블에 4가지 상충하는 역할을 혼재시키고, 10초면 수명이 끝나는 실시간 시세 하트비트를 14일간 누적 보관하는 구조:**
   - 현재 활성 종목(암호화폐 현물 100 + 미국주식 100 + 국내주식 70 = **270개 현물 종목** `[코드 확인]`)에서 매일 약 **184만~201만 행**의 가격 스냅샷이 유입된다 `[계산]`.
   - 그러나 이 중 **99.9% 이상**은 체결 신선도(10초)·견적(60초)·표시(300초) 확인에만 쓰이는 단기 실시간 하트비트다. 거래내역·지갑원장·캔들·계좌 평가는 모두 별도 테이블에 독립 저장된다 `[코드 확인]`.
   - 현행 14일 정책은 기능적 필수 요구사항이 아니라 2026-10-15 종목 40개 시점에 제안된 임의의 감사 여유치(제품 결정 P6)였다 `[코드 확인]`. 현 270종목 규모에서는 자동 삭제가 100% 정상 작동하더라도 14일 정상 상태만으로 `asset_price_snapshots`가 **43.7~48.6 GB**를 점유한다 `[모델]`.

2. **자동 정리 SQL의 다중 병목과 워커의 '독성 종목(Poison Asset) 무한 재시도·기아(Starvation)' 구조:**
   - GPT 가설("시즌 정산 보호 조건 ④가 행당 최대 10,000행을 탐색한다")은 **사실**로 확인되었다(`SEASON_EVIDENCE_SCAN_ROWS = 10_000`, `asset-price-snapshot-retention.service.ts:32`) `[코드 확인]`.
   - 독립 검증 결과, 실제 운영 실행 계획(`retention-explain-avax-1000.txt`, `retention-explain-avax-250-postvacuum.txt`)에서 **Rule ④(`SubPlan 25`) 하나가 전체 디스크 읽기의 73.2~99.7%를 점유**함을 실측 증거로 확인했다 `[실측: 2026-10 운영 감사]`. 특히 2026-11-10 추가된 **미국주식 프리/애프터마켓 이중 소스**(`tiingo_us_reference_price` vs `tiingo_us_extended_reference_price`), 국내 레거시 `kis_krx_realtime_trade`, 암호화폐 REST 폴백이 섞인 종목에서 행당 수천~10,000건의 랜덤 힙 I/O가 폭발한다 `[코드 확인·추론]`.
   - 여기에 GPT가 언급하지 않은 **4가지 추가 근본 원인**을 독립 발견했다:
     1. **`BitmapAnd` 플래너 함정:** `candidates` CTE에서 `m.asset_id`와 `m.effective_at < cutoff`를 중복 기재해, 배치마다 해당 종목의 14일 이전 인덱스 전체(수십만 건)를 매번 재스캔함(`asset-price-snapshot-retention.service.ts:244-245, 345`, `retention-explain-avax-1000.txt:31-38`) `[코드 확인·실측]`.
     2. **독성 종목 무한 루프·후속 종목 기아:** `AssetPriceSnapshotRetentionWorker.run()`에서 단일 배치 타임아웃 시 `this.nextAssetId`와 커서를 전진시키지 않고 전체 작업을 중단(`worker.ts:131-169, 182-200`)하므로, 매 5분마다 동일한 실패 종목·동일 커서에 재진입해 84.9% 실패율을 고착시키고 나머지 종목 정리를 영구 마비시킴 `[코드 확인]`.
     3. **인메모리 커서의 24시간·재시작 초기화:** 커서가 Node.js 메모리에만 존재하고 매일 1회 초기화되어(`worker.ts:46-47, 117-120`), 영구 보존 행(레거시 KIS, 일별 종가, FK 참조 행)이 누적된 인덱스 선두 구간을 반복 재스캔함 `[코드 확인]`.
     4. **기본 `autovacuum_vacuum_scale_factor = 0.2`와 인덱스 팽창(+44%):** 5,557만 행 테이블에서는 약 **1,110만 dead tuple**이 쌓여야 autovacuum이 발동하므로, 미정리 dead 인덱스 엔트리가 누적되어 인덱스 단가가 348 B/행(10월) → **500 B/행(12월, 27.76 GB)**으로 44% 팽창하고 스캔 지연을 가속함 `[실측·계산]`.

### 1.2 최종 권장안 요약

| 구분 | 최종 권장 방향 | 핵심 근거 및 기대 효과 |
|---|---|---|
| **즉시~단기 권장 아키텍처** | **방안 2: 현행 테이블 유지 + 집합(Set) 기반 자동정리 재설계 + 일반 스냅샷 48시간 보존 전환 + 원문 슬림 + Autovacuum 튜닝 + 시즌 정산 현물 핀 보강** | - 9개 `RESTRICT` FK·주문/체결/정산 SoT 경로 무변경(금융 회귀 위험 최소)<br>- 100% 동일 보호 규칙(①~⑤) 유지하되 행당 상관 서브쿼리(최대 $1,000 \times 10,000$회)를 종목·배치당 1회 집합 조회로 치환 → 배치 읽기 부하 **95~99% 절감**<br>- `asset_price_snapshots` 정상 상태: **83.51 GB(현재) / 48.6 GB(14일 정상) → ~4.07 GB(−95%)**, 전체 DB **~20~24 GB**(130 GB 디스크의 18% 이하)<br>- 48시간은 기존 `MIN_SNAPSHOT_AGE_DAYS = 2` 안전 하한과 일치하며, 장기 휴장은 Rule ③(현지 일자 마지막 행 영구 보존)으로 완벽 대응 |
| **함께 정리할 부가 비효율** | ① `BINANCE_WS_RAW_SLIM_ENABLED=true`, `KOSCOM_PRICE_RAW_SLIM_ENABLED=true` 확인·적용<br>② 미사용 호가 이력(`crypto_*_order_book_snapshots` 3.6 GB, 리더 0건) 정책 재검토(중단 또는 24~72h)<br>③ 미소비 만료 `quotes` 정리(장기 사용자 증가 시 FK 영구 잠금 폭증 방지)<br>④ `ops_job_runs`·비KRX `market_candle_sync_states` 정리 및 `SCHEDULER_MARKET_CANDLE_RETENTION_ENABLED` 활성화 확인 | - 서버 증설 없이 추가 **4~7 GB** 절감 및 무제한 누적 테이블 차단 |
| **중장기 확장 단계(선택)** | **방안 3: 최신가 테이블(`asset_latest_prices`) + 일별 파티션 단기 틱(`asset_price_ticks`, 48h, `DROP PARTITION`) + 영구 증거 분리** | - 종목 500~1,000개 이상 또는 일일 가격 유입 500만 행/일 초과 시 전환<br>- `DELETE`·`VACUUM`·MVCC 팽창·WAL 삭제 부하를 구조적으로 0에 근접하게 제거 |

---

## 2. 현재 데이터 저장 및 보관 구조

### 2.1 전체 시스템 데이터 인벤토리 및 우선순위

`backend/prisma/schema.prisma`에는 총 **75개 모델(테이블)**이 정의되어 있다 `[코드 확인]`. 2026-10-15 운영 감사 기준 전체 DB의 **99.6%가 시장 데이터**였고 사용자·금융 데이터는 2 MB 미만이었다 `[실측: 2026-10 운영 감사]`. 2026-12-17 기준 전체 DB는 **105.08 GB**이며, 이 중 `asset_price_snapshots`가 **83.51 GB(79.5%)**, 나머지 전체 테이블 합계가 **21.57 GB(20.5%)**이다 `[실측: 2026-12-17 운영]`.

아래 표는 조사 우선순위(저장 공간 점유율 → 쓰기·삭제 부하 → 거래 안전성)에 따라 전체 데이터를 유형별로 분류한 결과다.

| 우선순위 | 데이터 유형 | 주요 테이블 | 저장 목적 | 수집/생성 주기 및 현재 규모 (270현물·100선물 기준) | 중복 저장 여부 | 실제 사용처 | 주요 참조 관계 (FK) | 현재 보관 기간 / 자동 삭제 | 장기 보관 필요성 |
|---|---|---|---|---|---|---|---|---|---|
| **P0 (최우선)** | **현물 자산 가격 기록** | `asset_price_snapshots` | 실시간 체결·견적·표시·평가·휴장 이월·시즌 정산 가격 | Binance WS 100종목 5s(~140만/일), Tiingo US 100종목 5s(~27만~44만/일), KOSCOM KR 70종목 5s(~17만/일) → **~184~201만 행/일** `[계산]`<br>현재 **83.51 GB (5,557만 행)** `[실측: 2026-12-17]` | 높음: `raw_payload_json`(71%), 반복 `note`(9%), 표시전용 `price_krw`, `source_timestamp`(=`effective_at`), Binance 미변동가 5s 반복 삽입 | 주문·견적·지정가 Path A·조건부·평가·시세 표시·시즌 정산·거래대금 정렬(`rawPayloadJson` 유일 리더) | **9개 `ON DELETE RESTRICT` FK** (`orders`, `quotes`, `futures_executions`, `futures_season_prices`, `protection_children`, `conditional_buy_orders`×2, `conditional_sell_orders`×2) | 기본 **14일** (`AssetPriceSnapshotRetentionWorker`, 5분 주기). **운영 실패율 84.9%** | **부분 영구** (FK 참조·일자별 마지막·시즌 종료·`admin_manual`만 영구; 일반 틱은 불필요) |
| **P0** | **선물 Mark / Last 가격 기록** | `futures_mark_snapshots`<br>`futures_last_price_snapshots` | Mark: 위험·청산·미실현손익<br>Last: 체결·지정가·조건부·TP/SL·시즌 최종 청산 | 100계약 × 1s 드레인 → Mark ~840만/일, Last ~480~720만/일 (합 ~1,320~1,560만 행/일) `[실측·모델]`<br>24h 정상 상태 **~11.8 GB** `[모델]` | 낮음(원문 JSON 없음, 힙 ~210 B/행). 단 인덱스 팽창(힙의 ~2.5배) | Mark: `readFuturesMark`<br>Last: `readFuturesLastPrice`, 시즌 최종가 | Mark ← `futures_liquidation_closes`(1)<br>Last ← 체결·시즌가·보호·조건부·TP/SL(7개 FK) | **24시간** (`FuturesMark/LastPriceRetentionService`, 1분 주기, P0/P1 계획 안정화 완료) | **부분 영구** (FK 참조·계약/소스 최신·시즌 `[endAt-10s, endAt]`만) |
| **P1** | **암호화폐 호가 이력** | `crypto_spot_order_book_snapshots`<br>`futures_order_book_snapshots` | 현물 100 + 선물 100의 10단계 호가 60초 이력 (표시/이력 전용) | 200상품 × 1분 → 최대 **28.8만 행/일** (~0.22 GB/일)<br>14일 정상 상태 **~3.58 GB** `[실측·모델]` | 실시간 호가는 메모리/Redis로 팬아웃. DB 이력은 별도 적재 | **백엔드 내 DB 리더 0건** `[코드 확인]` (계약서에도 "Nothing in this contract reads these tables" 명시) | `assets` / `futures_instruments`만 참조 (들어오는 FK 없음) | **14일(336시간)** (`CryptoOrderBookRetentionWorker`, 5분 주기, `ctid` 범위 삭제) | **불필요** (금융·평가·위험 무관, 현재 리더 없음) |
| **P1** | **국내주식 호가 기록 (레거시)** | `asset_orderbook_snapshots` | KOSCOM/KIS 10단계 호가 | 2026-10-17부터 코드 기본값 **OFF** (`KOSCOM_ORDERBOOK_COLLECTION_ENABLED=false`). 기존 축적분 **~0.58+ GB** 잔존 `[실측: 2026-10]` | 높음: 10단계 원문 + 정규화 book 이중 저장 (~1.6 KB/행) | **백엔드 내 DB 리더 0건** `[코드 확인]` | 들어오는 FK 없음 | **자동 삭제 없음 (무기한 잔존)** | **불필요** (리더 0건, 최우선 호가는 현재가 원문에 이미 존재) |
| **P1** | **캔들 및 동기화 체크포인트** | `market_candles`<br>`futures_market_candles`<br>`market_candle_sync_states` | 차트(5m/15m/30m/1h/4h/1d/1w), 지정가 Path B(닫힌 5m), 동기화 커버리지 증명 | 5m/4h/1d/1w 저장 (15m/30m/1h는 5m 읽기 시 집계). 100현물+100미국+70국내+100선물 기준 캔들 정상 상태 **~1.5~2.5 GB** `[모델]`<br>체크포인트는 실행마다 행 추가(25종목 시절 9,500행/일 → 270종목 시 수만 행/일 추정) | P1에서 동일값 재기록 가드 추가됨. 단 체크포인트는 KRX만 일일 병합(`KrxCheckpointCompactionService`) 있고 **암호화폐/미국은 무기한 누적** | 차트 API, 지정가 Path B, 24h 변동률(1d), G4 게이트 | 들어오는 FK 없음 (`limit_order_candle_evidences`는 의도적 비FK 값 복사) | 5m **45일**, 4h **180일**, 1d/1w 영구 (`MarketCandleRetentionService`). **운영 활성화 여부 확인 필요** | 1d/1w 영구; 5m 45일·4h 180일 적정; 체크포인트는 커버리지 병합 후 정리 필요 |
| **P2** | **운영 및 작업 실행 기록** | `ops_job_runs`<br>`ops_job_locks`<br>`batch_job_runs` | 배치/스케줄러 실행 이력, 분산 리스 락, KRX held 내구 증거 | `ops_job_runs`: 선물 보존 2,880/일 + 가격/호가 보존 576/일 + 캔들/정합/매칭 → **일 3,500~5,000+ 행** (`result_json` TOAST 비중 높음) `[코드 확인·추론]`<br>`ops_job_locks`: 행 수 <100이나 시간당 수천 회 UPDATE | 높음: 삭제 0건 하트비트도 매 분 기록 | `/readiness`, 장애 진단, **`market_candle_long_sync`의 KRX held 증거** | 없음 | **자동 삭제 없음 (무기한 누적)** | `market_candle_long_sync` KRX held 증거만 장기 보존; 일반 하트비트/보존 로그는 30~90일 적정 |
| **P2** | **주문 견적 기록** | `quotes`<br>`wallet_transfer_quotes` | 주문·환전 견적 및 수수료율 고정, 슬리피지 한도 검증 | 사용자 견적 요청 시마다 1행 생성 | 소비된 견적은 주문 FK 증거. **미소비 만료 견적도 `active` 상태로 영구 잔존** | 주문/환전 실행 시 소비 검증, 감사 | `asset_price_snapshots`, `fx_rate_snapshots`에 **RESTRICT FK** 보유; `orders.quote_id`가 참조 | **자동 삭제 없음** (회원 탈퇴 시에만 삭제) | **소비 견적만 영구.** 미소비 만료 견적은 장기적으로 `asset_price_snapshots`를 불필요하게 영구 잠금 → 7~30일 정리 검토 필요 |
| **P3** | **환율 기록** | `fx_rate_snapshots` | USD/KRW 환전·주문·선물 체결 FX 고정, 시점별 포트폴리오 평가·정산 | 1시간 주기 + USD 거래 시 on-demand (~24~50행/일, 1년 ~1~2만 행 ≈ **<15 MB**) | 낮음 | 환전, USD 주문, 선물 체결, 평가, 시즌 정산 | `orders`, `quotes`, `exchange_transactions`, `futures_executions` FK + 시점 조회 | **영구 보존** | **영구 필수** (용량 극소, 시점 조회 증거) |
| **P3** | **주문·체결·지갑원장·포지션** | `orders`, `positions`, `cash_wallets`, `wallet_transactions`, `exchange_transactions`, `wallet_transfers`, `futures_*`, `conditional_*`, `protection_*`, `limit_on_close_*`, `session_close_price_evidences`, `limit_order_candle_evidences`, `ad_reward_*`, `general_account_resets` | 핵심 금융 원장, 체결가·수량·수수료·실현손익·잔고, 조건부/LOC/청산 증거 | 사용자 거래량 비례 (현 규모 수 MB 미만; 1만 활성 사용자 기준 연 수 GB 수준) | 의도적 스냅샷 독립 저장: 체결가·수수료·실현손익·잔고가 각 원장 테이블에 독립 기록됨 | 거래내역, 잔고, 포지션, 정산, 랭킹, 회계 무결성 | 다수 `ON DELETE RESTRICT` FK 및 15개 이상 불변 트리거 | **영구 보존** (회원 탈퇴 계약에 따른 파기 제외) | **절대 영구 보존** |
| **P3** | **계좌 평가·시즌 정산·랭킹** | `equity_snapshots`, `daily_portfolio_snapshots`, `seasons`, `season_participants`, `season_rankings`, `futures_season_*`, `season_rewards` | 수익률·TWR·MDD 계산, 일일 평가 추이, 시즌 최종 정산·랭킹·보상 | 거래/환전/광고보상/일일 배치/정산 시 적재 (`futures_valuation_json`은 Mark·FX 값 복사 저장) | 의도적 독립 저장 (가격 스냅샷 삭제 후에도 평가 재현 가능) | 홈/포트폴리오/기록/랭킹/MDD 동점 판정/시즌 최종결과 | `trading_accounts`, `seasons` 등 | **영구 보존** | **영구 필수** (특히 `equity_snapshots`는 MDD 동점 기준이라 솎기 금지) |
| **P3** | **인증·운영감사·문의·푸시·커뮤니티** | `refresh_token_sessions`, `operator_audit_logs`, `inquiries`, `push_notifications`, `email_auth_*`, `community_*` | 개인정보보호법·약관 준수, 운영 감사, 알림, 커뮤니티 | 사용자 활동 비례 (현 규모 극소) | 없음 | 인증, 고객지원, 푸시, 커뮤니티 | 일반 FK | `DataRetentionCleanupService` 등 **자동 삭제 구현·활성화 완료** (세션 90일, 감사로그 1년, 문의 3년, 푸시 30일, 이메일 인증 24h) | 법정·약관 기간 준수 (현행 적정) |

### 2.2 `asset_price_snapshots` 스키마 및 인덱스 구조

`backend/prisma/schema.prisma:863-893` 기준 `asset_price_snapshots`의 구조는 다음과 같다 `[코드 확인]`:

- **PK:** `id TEXT` (`@default(uuid(7))`, 2026-10-16 P1에서 v4→v7 전환. 단 이전 행은 v4 잔존)
- **핵심 컬럼:** `asset_id`, `price (Decimal 24,8)`, `price_krw (Decimal 24,8, 표시 전용)`, `currency_code`, `source_type (provider_api | admin_manual | official_batch)`, `source_name`, `source_timestamp`, `effective_at (naive UTC timestamp)`, `captured_at (naive UTC timestamp)`, `created_at`, `raw_payload_json (jsonb)`, `note (text)`
- **인덱스 4개:**
  1. `asset_price_snapshots_pkey (id)`
  2. `asset_price_snapshots_asset_id_effective_at_idx (asset_id, effective_at)` — **주의: `id`, `source_type`, `source_name`, `price` 미포함**
  3. `asset_price_snapshots_asset_id_captured_at_idx (asset_id, captured_at)`
  4. `asset_price_snapshots_source_type_effective_at_idx (source_type, effective_at)` — `provider_api`가 99.99%+인 저카디널리티 인덱스
- **DB 레벨 외래 키:** 7개 테이블, 9개 컬럼이 `asset_price_snapshots(id)`를 `ON DELETE RESTRICT`로 참조하며, 9개 참조 컬럼 모두 인덱스를 보유함(2026-10-16 마이그레이션 `20261016120000`으로 마지막 누락 컬럼 `futures_season_prices.asset_price_snapshot_id` 인덱스 추가 완료) `[코드 확인]`.

### 2.3 2026-12-17 운영 용량(105.08 GB) 분해 검증

2026-12-17 실측치와 2026-10-16 실측/모델 단가를 교차 검증하면 전체 105.08 GB의 구성이 정합하게 설명된다:

- **`asset_price_snapshots` = 83.51 GB (79.5%)** `[실측: 2026-12-17 운영]`
  - 테이블 데이터(힙): **55.75 GB** ÷ 5,557만 행 = **약 1,003 B/행** `[계산]` (2026-10-15 감사 실측 **1,004 B/행**과 거의 완벽히 일치 → 운영 환경에서 `BINANCE_WS_RAW_SLIM_ENABLED`가 여전히 `false`이거나 미적용 상태일 가능성이 매우 높음 `[추론]`)
  - 인덱스: **27.76 GB** ÷ 5,557만 행 = **약 500 B/행** `[계산]` (2026-10-15 감사 실측 **348 B/행** 대비 **+44% 팽창** → 부분 삭제 실패 반복 및 미청소 dead 인덱스 엔트리 누적의 직접적 증거 `[추론]`)
  - 행 수(5,557만 행) ÷ 일평균 유입(~201만 행/일) ≈ **약 27.6일치 상당의 데이터 누적** `[계산]` (14일 정상 상태 약 2,814만 행의 약 2배로 불어난 상태)
- **나머지 전체 테이블 합계 = 21.57 GB (20.5%)** `[계산: 105.08 - 83.51]`
  - `futures_mark_snapshots` + `futures_last_price_snapshots` (100계약, 24h): **~11.8 GB** `[모델]`
  - `crypto_spot_order_book_snapshots` + `futures_order_book_snapshots` (100+100, 14일): **~3.6 GB** `[모델]`
  - `market_candles` + `futures_market_candles` (270현물 + 100선물; 5m 보존 꺼져 있으면 증가): **~2.5~4.0 GB** `[추론·모델]`
  - `asset_orderbook_snapshots` (레거시 국내 호가): **~0.6 GB** `[실측: 2026-10]`
  - `market_candle_sync_states` + `ops_job_runs` + 금융/사용자 테이블: **~1.5~3.0 GB** `[추론]`
  - 합계 추정 **20.0~23.0 GB**로 실측 나머지 21.57 GB와 정합한다(개별 테이블 실측은 `NOT_VERIFIED`, §12 확인 쿼리 참조).

---

## 3. 데이터 유형별 보관 필요성과 기능 의존 관계

### 3.1 `asset_price_snapshots` 기능별 의존성 전수 분석

저장소 전체에서 `assetPriceSnapshot` / `asset_price_snapshots`를 조회하는 모든 경로를 코드 단위로 추적한 결과는 다음과 같다 `[코드 확인]`.

| 기능 / 모듈 | 코드 위치 | 조회 패턴 | 필요한 데이터 범위 | 다른 테이블로 대체 가능 여부 |
|---|---|---|---|---|
| **시장가 주문 체결** | `orders.service.ts:4115-4148` | `WHERE assetId, sourceType='provider_api', sourceName IN (...) ORDER BY effectiveAt DESC LIMIT 10` | **최신 10초 이내(`capturedAt` ≤ 10s)** + 체결 시 선택 행 ID를 `orders.asset_price_snapshot_id`로 FK 고정 | 실시간 최신가 필요. 체결 완료 후 체결가·수수료·실현손익은 `orders`에 독립 저장(단 주문 상세에서 `assetPriceSnapshot.sourceType` 조인 조회: `orders.service.ts:3008, 3207`) |
| **주문 견적 생성** | `orders.service.ts:7347-7466` | 최신 10행 + `admin_manual` 폴백 (`effectiveAt <= quoteAt`) | **최신 60초 이내(`capturedAt` ≤ 60s)** + 선택 행을 `quotes.asset_price_snapshot_id`로 FK 고정 | 실시간 최신가 필요. 단 만료 미소비 견적의 영구 FK 유지는 과잉 |
| **지정가 주문 자동 매칭 (Path A)** | `limit-order-matching.service.ts:497-590` | 정규장/암호화폐 최신 10행, 미국 연장거래는 현재 연장창 내 최신 10행 | **최신 10초 이내(`capturedAt` ≤ 10s)** + 체결 시 `orders.asset_price_snapshot_id` FK 고정 | Path B는 `market_candles`(닫힌 5m 봉, 최근 15분)와 `limit_order_candle_evidences`를 별도 사용 |
| **LOC (종가 지정가) 주문** | `limit-on-close-worker.service.ts`, `schema.prisma:1962-2040` | `session_close_price_evidences`만 조회 | **`asset_price_snapshots` 미사용** | 이미 독립 테이블로 분리 완료 |
| **조건부 매수/매도 · TP/SL 감시 및 트리거** | `conditional-price.ts:32-114` | 현물: `findMarketAwareAssetPriceCandidates` (`orders_execute` 워크플로, 10s)<br>선물: `readFuturesLastPrice` | 현물 **최신 10초 이내** + 등록/트리거 시 FK 고정 (`conditional_*_orders`, `protection_children`) | 선물은 `futures_last_price_snapshots`(24h) 별도 사용 |
| **선물 청산 / 위험 평가 / 미실현손익** | `futures-mark.ts`, `futures-risk-worker.service.ts` | `futures_mark_snapshots` 조회 (5초 신선도) | **`asset_price_snapshots` 미사용** | `futures_mark_snapshots`(24h) 별도 사용 |
| **선물 시즌 종료 정산** | `futures-season-settlement.service.ts:162-209` | 신규 시즌은 `futures_last_price_snapshots`(`[endAt-10s, endAt]`)를 `futures_season_prices`에 고정 | 신규 시즌은 `asset_price_snapshots` 미사용 (레거시 핀의 FK만 유지) | 이미 `futures_season_prices` 핀 테이블 보유 |
| **현물 시즌 종료 정산 / 재실행** | `season-settlement-job.service.ts:880-906`, `portfolio-valuation.service.ts:515-568` | `WHERE assetId, sourceType='provider_api', sourceName IN (...), effectiveAt <= season.endAt, price > 0 ORDER BY effectiveAt DESC LIMIT (소스수×10)` + `admin_manual` 폴백 | **각 시즌 `endAt` 직전 소스별 최신 20행** (`SEASON_EVIDENCE_ROWS = 20`) | 현재 현물용 `season_spot_prices` 핀 테이블이 없어 재실행 시 `asset_price_snapshots`를 재조회함 → **Rule ④ 또는 정산 핀 테이블로 반드시 보호 필요** |
| **실시간 시세 표시 / 홈·포지션·포트폴리오 평가 / 일일 스냅샷** | `asset-price-snapshot-query.ts:33-165`, `assets.service.ts`, `home.service.ts`, `positions.service.ts`, `portfolio-valuation.service.ts` | 개장/암호화폐: 최신 10행(≤300s) + 15분 소스 폴백<br>미국 연장거래: 현재 연장창 최신 1행<br>**휴장(주식):** `latestCompletedSession`의 `[openTime, closeTime]` 내 소스별 최신 1행 + `admin_manual` 폴백 | 개장: **최신 5분**<br>휴장: **직전 완료 세션의 마지막 행 1건** | 일일 평가 이력은 `daily_portfolio_snapshots` / `equity_snapshots`에, 24h 변동률은 `market_candles`(1d)에 별도 저장 |
| **자산 목록 거래대금 정렬** | `assets.service.ts:550-592`, `asset-list-turnover.ts:34-99` | 위에서 선택된 **현재 최신 스냅샷 ID**의 `rawPayloadJson`에서 `accTrdval`(KOSCOM) 또는 `q`(Binance WS) 추출 | **현재 최신 스냅샷 1행의 거래대금 필드만** (과거 행의 `rawPayloadJson`은 단 한 곳도 읽지 않음) | 미국주식·휴장 국내주식은 이미 일봉(`DailyChangeRateService`)에서 조회 |
| **차트 (5m/15m/30m/1h/4h/1d/1w)** | `market_candles`, `futures_market_candles` | 캔들 테이블만 조회 | **`asset_price_snapshots` 미사용** | 완전 분리 |
| **거래내역 / 원장 조회 / MDD / 랭킹** | `records.service.ts`, `orders.service.ts`, `ranking-refresh.service.ts` | `orders`, `wallet_transactions`, `equity_snapshots`, `daily_portfolio_snapshots`, `season_rankings` 조회 | `orders` 조회 시 FK로 연결된 스냅샷의 `sourceType`만 조인 | 체결가·수수료·실현손익·잔고는 각 테이블에 독립 저장. FK 연결 행만 영구 보존하면 100% 충족 |

### 3.2 예외 상황별 의존성 검증

| 예외 상황 | 시스템 동작 (`[코드 확인]`) | 단기 보관(24~48h) 전환 시 안전성 및 필수 조건 |
|---|---|---|
| **일반 휴장 (야간·주말)** | `closedMarketPriceScope()`가 직전 완료 정규 세션 `[openTime, closeTime]`의 최신 1행을 조회(`asset-price-snapshot-query.ts:33-48`). 주말은 금요일 종가로부터 약 65시간 경과. | 일반 틱 48h 삭제만 적용하면 일요일 밤~월요일 개장 전 금요일 종가가 삭제될 위험이 있음. **반드시 Rule ③(자산·소스·거래소 현지 일자별 마지막 행 영구 보존)을 유지**해야 안전함. |
| **장기 휴장 (설·추석·임시공휴일)** | `krx-2026.ts`·`krx-2027.ts` 확인 결과 설·추석+주말 연휴는 통상 4~6일, 임시공휴일 결합 시 최대 9~10일. `resolveStockMarketSessionState()`는 최대 370일 이전 완료 세션까지 탐색. | Rule ③이 현지 일자별 마지막 행을 기간 제한 없이 보존하므로, **10일 이상 장기 휴장이나 장기 거래정지에서도 직전 완료 세션 종가가 100% 유지**됨. |
| **데이터 공급 중단 / 지연 수신** | 개장 중 `capturedAt` > 10s이면 주문 fail-closed(`PRICE_STALE`). 지연 도착(백필) 데이터는 `effectiveAt`이 과거라도 `capturedAt`/`createdAt`이 최근. | Rule ②(자산·소스별 최신 1행 보존)로 마지막 수신가 유지. Rule ⑦(`created_at >= now - 2d OR captured_at >= now - 2d`)로 지연 수신 행을 48시간 보호. |
| **공급사 변경 (KIS→KOSCOM, KIS→Tiingo)** | 과거 공급사 행은 더 이상 추가되지 않으나, 과거 주문 FK·시즌 정산에 필요할 수 있음. | Rule ①(FK) + Rule ③(일자별 마지막) + Rule ④(시즌 종료 전 20행)가 과거 공급사 증거를 유지. 단 **현재 SQL의 Rule ④ 10,000행 전방 스캔을 반드시 집합 기반 역방향 조회로 교체**해야 중단된 공급사 행이 타임아웃 독성 종목이 되지 않음. |
| **미체결 주문 (지정가·조건부·LOC) 및 주문 재시도** | 미체결 지정가는 제출 시 `assetPriceSnapshotId = null`, 체결 시점의 최신 10초 스냅샷(Path A) 또는 5m 캔들(Path B)에 연결. 조건부는 등록 시 `registrationSnapshotId`를 FK 고정. 멱등 재시도는 `orders.responsePayloadJson` 재생. | 등록/체결 시 FK로 고정된 행은 Rule ①이 영구 보호. 미체결 대기 중에는 최신 가격만 필요. 48시간 보관으로 전혀 영향 없음. |
| **시즌 정산 및 재실행** | `season_settlement`는 `effectiveAt <= season.endAt`의 적격 소스 합산 최신 `소스수×10`행(최대 20행)을 조회(`portfolio-valuation.service.ts:515-568`). 정산 실패 후 며칠 뒤 재실행해도 동일 결과가 나와야 함. | Rule ④(모든 시즌 `endAt` 이전 소스별 최신 20행)가 유지되면 정산 재실행 결과가 100% 동일. 추가로 현물도 선물(`futures_season_prices`)처럼 **정산 시점 고정 테이블(`season_spot_prices`)을 도입**하면 향후 정산 재실행이 스냅샷 테이블 스캔에 의존하지 않게 되어 더욱 견고함. |
| **관리자 수동 가격 (`admin_manual`)** | 공급자 장애 시 하한 없이 `effectiveAt <= evaluationAt` 최신 수동 가격 폴백(미국 Tiingo 제외, `source-eligibility.policy.ts:45-53`). | Rule ⑤(`source_type = 'admin_manual'` 전량 영구 보존) 유지로 완벽 보장. |

### 3.3 현행 14일 보관 정책의 기원 및 적정성 판정

코드·문서 교차 검증 결과, **14일 보관 정책은 기능적 요구사항이 아니다.**

- **기원 (`[코드 확인]`):** `docs/investigations/2026-10-15-koscom-100-stock-collection-design/report.md:1099, 1652`에서 "감사 보존 기간(제품 결정 P6, 기본 제안 14일 ≈ 10거래일)"으로 최초 제안되었고, `asset-price-snapshot-retention.config.ts:28`에 하한 `14`일로 하드코딩되었다.
- **당시 전제와 현재의 괴리:** 제안 당시(2026-10-15) 운영 종목은 40개(국내 15 + 암호화폐 25, 약 42만 행/일)로 14일 정상 상태가 약 9 GB 수준이었다. 직후(10-16~11-10) 종목이 **270개(암호화폐 100 + 미국 100 + 국내 70)**로 6.75배 확대되고 미국 연장거래까지 추가되면서 유입량이 **~201만 행/일(약 4.8배)**로 폭증해, 14일 보관의 정상 상태만 **43.7~48.6 GB**에 달하게 되었다.
- **적정성 결론:** 실제 거래·정산·휴장 이월·감사 증거는 모두 보호 규칙 ①~⑤(FK·최신·일자별 종가·시즌 20행·수동)로 영구 보존된다. 따라서 **비참조 일반 틱을 14일간 보관할 기능적 근거는 없으며, 48시간(2일) 보존**이면 기존 Rule ⑦(`MIN_SNAPSHOT_AGE_DAYS = 2`) 안전 하한, 동시 주문/견적 경합, 지연 백필, 시간대(UTC/KST/EST) 경계, 단기 장애 사후 조사 요건을 모두 충족하면서 저장 공간을 85~95% 줄일 수 있다.

---

## 4. 현재 자동 삭제 절차 및 실행 구조

### 4.1 전체 실행 흐름 (`AssetPriceSnapshotRetentionWorker` → `AssetPriceSnapshotRetentionService`)

```mermaid
flowchart TD
    T["5분 타이머 (매 시 :15초 오프셋)<br/>ASSET_PRICE_SNAPSHOT_RETENTION_ENABLED=true"] --> L["OpsJobLock 획득<br/>lockKey: asset_price_snapshot_retention:current (TTL 60s)"]
    L --> R["ops_job_runs (running) 생성<br/>DB 시각 clock_timestamp() 조회<br/>cutoff = now - retentionDays"]
    R --> C{"메모리 커서 경과 ≥ 24h?"}
    C -- "예 (또는 재시작)" --> CC["this.cursors.clear()<br/>모든 종목을 과거 최초 행부터 재스캔"]
    C -- "아니오" --> A
    CC --> A["assets 전체 조회 (ORDER BY id ASC)<br/>this.nextAssetId 위치부터 라운드로빈 시작"]
    A --> B["종목별 내부 루프: deleteBatch(assetId, limit, after=cursor)"]
    B --> CAP{"scannedCount ≥ maxBatches×batchSize<br/>OR 경과 ≥ 60s?"}
    CAP -- "예" --> SET["capped=true; this.nextAssetId = assetId<br/>정상 종료 기록 (succeeded)"]
    CAP -- "아니오" --> SQL["단일 트랜잭션 (timeout 10s)<br/>SET LOCAL statement_timeout = '5s'<br/>assetPriceSnapshotRetentionBatchSql 실행"]
    SQL -- "성공" --> ADV["cursors.set(assetId, batch.next)<br/>scanned < limit이면 다음 종목 이동"]
    ADV --> B
    SQL -- "5초 초과 (SQLSTATE 57014) 등 예외" --> ERR["catch 진입: 전체 실행 즉시 중단!<br/>ops_job_runs (failed) 기록<br/>⚠️ this.nextAssetId 미갱신 / cursor 미전진"]
    ERR --> NEXT["5분 뒤 재실행 시 동일 종목·동일 커서 재진입<br/>→ 무한 실패 루프 & 후속 종목 기아"]
```

### 4.2 주요 설정 및 처리량 한계 (`[코드 확인]`)

| 항목 | 코드 기본값 (`asset-price-snapshot-retention.config.ts`) | 2026-10-16 운영 적용 기록 (`crypto-100` 보고서 §3) | 비고 |
|---|---|---|---|
| 실행 주기 (`intervalMs`) | 300,000 ms (5분, 288회/일) | 동일 (고정 상수) | 선물 Last(:00)·Mark(:30)·호가(:45)와 분산 |
| 보존 기간 (`retentionDays`) | 14일 (허용 범위 **14~3650**, 14 미만 부팅 거부) | 14일 | 코드 하한이 14일로 고정 |
| 배치 크기 (`batchSize`) | 1,000행 (1~10,000) | 250행 (초기 5초 타임아웃 대응) | 현재 운영값은 `NOT_VERIFIED` |
| 실행당 최대 배치 (`maxBatches`) | 20 (검사 행 상한 `20 × 1,000 = 20,000`행/실행) | 80 (`80 × 250 = 20,000`행/실행) | `scannedCount` 기준 상한 |
| 실행당 최대 시간 (`maxRunMs`) | 60,000 ms (60초) | 동일 (고정 상수) | 배치당 `statement_timeout = 5s` |
| **이론 최대 일 처리량** | **576만 행/일** (`288 × 20,000`, 실패율 0% 가정) | 576만 행/일 | 유입량(~201만/일)의 약 2.86배 |
| **실제 운영 처리량 (실패율 84.9%)** | 7일간 1,732회 중 262회 성공 (37.4회/일) → **상한 ≤ 74.8만 행/일** `[계산]` | — | **일 유입(~201만)의 37% 미만 → 매일 +125만~180만 행(+2~2.7 GB) 순증 누적** |

### 4.3 배치 SQL 구조 (`asset-price-snapshot-retention.service.ts:237-347`)

한 번의 `deleteBatch`는 다음 4개 CTE를 5초 `statement_timeout` 안에서 실행한다 `[코드 확인]`:
1. **`scan AS MATERIALIZED`:** `(asset_id, effective_at)` 인덱스로 `asset_id = $1 AND effective_at < cutoff AND (effective_at, id) > cursor` 조건의 행을 `ORDER BY effective_at, id LIMIT $limit` 추출.
2. **`candidates`:** `asset_price_snapshots m JOIN assets a`에서 `m.id = ANY(ARRAY(SELECT s.id FROM scan s))` 조건 **위에** `m.asset_id = $1 AND m.effective_at < cutoff` 및 보호 규칙 ①~⑦을 모두 검사하고 `FOR UPDATE OF m SKIP LOCKED`.
3. **`deleted`:** `DELETE FROM asset_price_snapshots d WHERE d.id = ANY(ARRAY(SELECT c.id FROM candidates c))` (PK 삭제 + 9개 RESTRICT FK 트리거 실행).
4. **`last_row`:** `scan`의 마지막 `(effective_at, id)`를 반환해 메모리 커서 갱신.

### 4.4 다른 자동 정리 워커와의 비교

| 워커 | 대상 테이블 | 주기 / 보관 | 삭제 SQL 특성 | 타임아웃 안정성 |
|---|---|---|---|---|
| `FuturesMarkRetentionService` | `futures_mark_snapshots` | 1분 / 24h | `(captured_at, id)` 순서 스캔 + 계약·소스별 최신 `LATERAL LIMIT 1`을 **배치당 1회 배열화** + FK 1개 `NOT EXISTS` + PK `ANY(ARRAY)` 삭제 | 높음 (P0/P1 수정 후 300 ms대 `[실측: 2026-10]`) |
| `FuturesLastPriceRetentionService` | `futures_last_price_snapshots` | 1분 / 24h | 위와 동일 + FK 7개 + 시즌 10초 창 `NOT EXISTS` (자기조인 없음) | 높음 (300 ms대 `[실측: 2026-10]`) |
| `CryptoOrderBookRetentionWorker` | `crypto_spot_*` / `futures_*_order_book_snapshots` | 5분 / 14일 | PK `(bucket_start_at, id)` 선두 범위 스캔 → `ctid` 삭제 (FK·보호 조건 0개) | 매우 높음 |
| `MarketCandleRetentionService` | `market_candles` / `futures_market_candles` | 일 1회(04:00) / 5m 45일, 4h 180일 | `(interval, open_time)` 범위 배치 삭제 (FK 없음) | 양호 (단 운영 활성화 여부 `NOT_VERIFIED`) |
| **`AssetPriceSnapshotRetentionWorker`** | **`asset_price_snapshots`** | **5분 / 14일** | **행당 상관 서브쿼리(Rule ③·④, 최대 10,000행 탐색) + `BitmapAnd` 중복 스캔 + 독성 종목 중단** | **심각 (운영 실패율 84.9%)** |

---

## 5. 확인된 문제와 근본 원인

단순히 `statement_timeout`(5초)을 늘리는 것은 근본 해결책이 아니다. 타임아웃을 60초로 늘리면 느린 랜덤 디스크 I/O가 장시간 연결·I/O 대역폭·MVCC 스냅샷을 점유해 실시간 주문 체결·선물 Mark 저장 지연을 유발한다. **직접적 원인(5초 초과)**과 이를 유발하는 **6가지 근본 원인**을 코드·DB 구조·데이터 규모·서버 자원 관점에서 구분하여 분석한다.

### 5.1 [원인 1 · 코드/SQL 구조 · 영향도 최상] Rule ④(`seasonEvidence`)의 행당 상관 서브쿼리(최대 10,000행 힙 페치)

- **확인된 사실 `[코드 확인]`:** `asset-price-snapshot-retention.service.ts:315-328`은 배치의 **모든 후보 행 `m`(최대 1,000행)마다** 다음 상관 서브쿼리를 반복 실행한다:
  ```sql
  SELECT n.source_type, n.source_name, n.price FROM asset_price_snapshots n
  WHERE n.asset_id = m.asset_id
    AND n.effective_at > m.effective_at
    AND n.effective_at <= (SELECT min(s.end_at) FROM seasons s WHERE s.end_at >= m.effective_at)
  ORDER BY n.effective_at
  LIMIT 10000
  ```
- **실측 증거 `[실측: 2026-10 운영 감사]`:** 테이블이 아직 4.7 GB에 불과했던 2026-10-16 운영 EXPLAIN에서도 이미 `SubPlan 25`(Rule ④)가 지배적 병목이었다:
  - `retention-explain-avax-1000.txt` (AVAX 1,000행, 3,662 ms): 총 `shared read=7,996` 중 **`SubPlan 25` 단독 `shared hit=28,883, read=5,851` (전체 디스크 읽기의 73.2%)**. 당시 소스 혼재가 미미해 루프당 30행(`Rows Removed by Filter: 10`)만 읽었는데도 3.66초 소요!
  - `retention-explain-avax-250-postvacuum.txt` (AVAX 단 **150행**, 1,244 ms): 루프당 87행(`Rows Removed by Filter: 67`)을 읽으며 **`SubPlan 25`가 전체 디스크 읽기의 99.7%(2,060 / 2,067) 점유**!
- **12월 운영 52초+ 지연과의 인과 `[코드 확인·추론]`:**
  1. `(asset_id, effective_at)` 인덱스에 `source_type`, `source_name`, `price`가 없으므로 탐색하는 모든 후속 행마다 **랜덤 힙 페이지 접근(`DataFileRead`)**이 발생한다.
  2. **다중 소스/중단 소스에서 폭발적 악화:**
     - **국내 기존 15종목:** 레거시 `kis_krx_realtime_trade` 행(2026-08~10) 이후에는 `koscom_krx_realtime_price`만 존재 → 레거시 KIS 행마다 **10,000행 전체**를 읽고 힙 페치(1,000행 배치 시 최대 **1,000만 건** 힙 페치).
     - **미국 100종목 (2026-11-10 이후 신규 악화 요인):** `US_STOCK_EXTENDED_HOURS_PRICE_ENABLED` 활성화 시 하루에 `tiingo_us_extended_reference_price`(프리/애프터)와 `tiingo_us_reference_price`(정규장)가 매일 교차 적재됨(`tiingo-snapshot-writer.service.ts:95-101`). 프리마켓 마지막 20행+은 정규장 4,000여 행을 모두 건너뛰며 힙 페치, 정규장 마지막 20행+은 애프터마켓·다음날 프리마켓 5,000여 행을 모두 건너뛰며 힙 페치!
     - **암호화폐 100종목:** `binance_public_rest_24hr_ticker`가 간헐적으로 섞인 구간에서 `binance_spot_ws_ticker` 수천~10,000행을 스캔.
  3. 부가적으로 `seasons` 테이블을 행당 2회(`SubPlan 23` + `InitPlan 24`) 순차 스캔한다(1,000행 배치 시 2,000회).
- **핵심 모순:** 한 종목에서 Rule ④로 보호되어야 할 행은 `시즌 수 × 소스 수 × 20`으로 **종목 전체를 통틀어 수십 개 ID에 불과**하다. 이를 매 행마다 10,000행씩 전방 탐색하는 것은 알고리즘적으로 $O(B \times 10,000)$ 낭비다.

### 5.2 [원인 2 · 코드/SQL 구조 · 영향도 상] Rule ③(`sessionLast`)의 행당 전방 스캔

- **확인된 사실 `[코드 확인]`:** `asset-price-snapshot-retention.service.ts:306-311`의 `sessionLast`는 행마다 `effective_at >= m.effective_at AND effective_at < dateEnd` 범위를 탐색하며 행마다 `timezone(CASE ..., timezone('UTC', ...))` 연산과 힙 페치를 수행한다.
- **병목 조건 `[추론]`:** 같은 거래일 내 단일 소스인 평시에는 바로 다음 1~2행에서 멈추지만(`retention-explain-avax-1000.txt:109-114`, `buffers hit=5,983`), **하루의 마지막 행** 또는 **미국주식 정규장 마감(16:00 NY) 직전 행(이후 자정까지 수천 건의 애프터마켓 행 존재)**이나 **간헐 REST 행**에서는 자정(`dateEnd`)까지의 모든 행을 끝까지 힙 페치한다. 이 역시 거래일·소스당 보호 대상이 **정확히 1행**뿐이므로 배치 내 `(source_type, source_name, local_date)` 조합별 `LATERAL ... ORDER BY effective_at DESC LIMIT 1`로 1회만 구하면 끝난다.

### 5.3 [원인 3 · 코드/SQL·플래너 구조 · 영향도 상] `candidates` CTE의 `BitmapAnd` 중복 스캔 함정

- **확인된 사실 `[코드 확인·실측]`:** `asset-price-snapshot-retention.service.ts:244-245`는 `scan`에서 이미 `asset_id = $1 AND effective_at < cutoff`로 1,000개 `id`를 뽑아 놓고도, `candidates`에서 `f.candidate`(내부에 `m.effective_at < cutoff AND m.asset_id = $1` 중복 포함)를 다시 결합했다.
- **실측 증거 (`retention-explain-avax-1000.txt:31-38`):** PostgreSQL 플래너는 이 중복 조건 때문에 `BitmapAnd`를 선택했다:
  - `Bitmap Index Scan on asset_price_snapshots_pkey` (`actual rows=1,000`, `hit=3,041 read=1,899` — **전체 디스크 읽기의 23.7%**)
  - **`AND` `Bitmap Index Scan on asset_price_snapshots_asset_id_effective_at_idx`** (`actual rows=17,291`, `read=240`)
- **규모 확대 시 증폭 `[추론]`:** 10월 AVAX는 14일 초과 행이 17,291행에 불과했지만, 12월 5,557만 행 백로그 상태에서는 종목당 14일 초과 행이 **20만~40만 행**에 달한다. 배치(250~1,000행)마다 수십만 건의 인덱스 항목을 `BitmapAnd`로 매번 다시 훑고, `scan`에서 이미 읽은 행을 `pkey`로 한 번 더 랜덤 조회하며, `DELETE`에서 `pkey`로 세 번째 조회하는 3중 중복 접근이 발생한다.

### 5.4 [원인 4 · 워커 제어 흐름 · 영향도 최상] 독성 종목 격리 부재와 무한 실패·기아 루프

- **확인된 사실 `[코드 확인]`:** `asset-price-snapshot-retention.worker.ts:125-169, 182-200` 분석 결과:
  1. `this.nextAssetId`는 오직 `capped = true`일 때만 갱신되고(142행), 예외 발생 시 `catch`(182행)로 직행해 **미갱신 상태로 종료**된다.
  2. 실패한 종목의 커서(`this.cursors`)도 전진하지 않는다.
  3. 5분 뒤 다음 실행은 다시 동일한 `this.nextAssetId`(또는 인덱스 0)부터 시작해 **정확히 같은 실패 종목·같은 커서에서 5초 타임아웃을 반복**한다.
  4. 서버 재시작·배포로 `this.nextAssetId = null`이 될 때만 앞쪽 정상 종목들을 몇 회 처리(이것이 최근 7일 성공 262회 / 15.1%에 해당 `[추론]`)하다가, 첫 독성 종목에 도달하는 순간 다시 100% 연속 실패에 빠지며 **독성 종목 이후의 모든 종목이 영구 기아(Starvation)** 상태에 놓인다.
  5. 설상가상으로 `this.cursors`가 메모리에만 있고 24시간마다 `this.cursors.clear()`로 초기화되므로(117행), 영구 보존 행(레거시 KIS, 일별 종가, FK 참조 행)이 누적된 종목 선두를 매일 다시 스캔한다.

### 5.5 [원인 5 · DB 내부 구조(MVCC/VACUUM/인덱스) · 영향도 상] Autovacuum 지연과 인덱스 팽창 악순환

- **확인된 사실 `[코드 확인·실측]`:** `asset_price_snapshots`에는 테이블별 `autovacuum` 설정이 없다(PostgreSQL 기본값 `autovacuum_vacuum_scale_factor = 0.2`, `threshold = 50`).
- **악순환 메커니즘 `[계산·추론]`:**
  - 5,557만 행 규모에서는 **약 1,111만 개의 dead tuple**이 쌓여야 autovacuum이 시작된다.
  - 그동안 삭제된 행의 힙 튜플과 4개 B-tree 인덱스(`27.76 GB`)의 dead 엔트리가 그대로 남아:
    1. `scan`과 `SubPlan 22/25`가 인덱스 리프의 dead 엔트리를 반복 탐색하며 불필요한 힙 가시성 확인(디스크 I/O)을 유발한다(2026-10-16 `crypto-100` 보고서 §3에서도 단 7.9만 dead 행만으로 재검사 타임아웃이 재현되었고 수동 `VACUUM` 1회로 해소됨 `[실측: 2026-10]`).
    2. 4개 인덱스가 348 B/행 → **500 B/행(+44%)**으로 팽창했다 `[계산]`.
    3. 삭제된 공간이 FSM(Free Space Map)에 즉시 등록되지 못해 신규 삽입이 계속 테이블 끝을 확장시키며 물리 파일 크기를 키운다.
  - 또한 `asset_price_snapshots`의 `(asset_id, effective_at)`·`(asset_id, captured_at)` 복합 인덱스는 270개 종목 각각의 구간 끝에 분산 삽입되므로 50:50 B-tree 페이지 분할이 반복되어 본질적으로 fill factor가 낮다.

### 5.6 [원인 6 · 서버 자원 대비 워킹셋 불균형 · 영향도 상] 1 GB RAM(추정) 대비 83.51 GB 냉각 데이터

- **확인된 사실 `[실측: 2026-10 운영 감사]`:** 2026-10-16 기준 운영 Render PostgreSQL은 `0.5 vCPU / 1 GB RAM (shared_buffers 256 MB, effective_cache_size 768 MB, work_mem 6.6 MB)` 사양이었다(현재 12월 플랜 변경 여부는 `NOT_VERIFIED`).
- **병목 메커니즘 `[추론]`:** `asset_price_snapshots`의 인덱스만 **27.76 GB**, 힙이 **55.75 GB**다. 14일 이상 경과한 삭제 대상 구간은 실시간 트래픽이 전혀 읽지 않는 **완전 냉각(Cold) 디스크 페이지**다. `shared_buffers 256 MB`와 OS 페이지 캐시(<700 MB)가 실시간 선물 1s 쓰기·현물 5s 쓰기·읽기 캐시로 이미 점유된 상태에서, 삭제 배치 1회가 수천~수십만 개의 냉각 페이지를 랜덤 `DataFileRead`로 불러오면 5초 제한을 넘는 것은 필연적이다. **보관 기간 단축으로 테이블·인덱스 워킹셋 자체를 줄이는 것**이 서버 증설 없이 디스크 I/O를 줄이는 가장 강력한 레버다.

### 5.7 병목별 영향도 종합 평가

| 병목 원인 | 분류 | 확인 등급 | 5초 타임아웃 기여도 | 용량 폭증 기여도 |
|---|---|---|---|---|
| ① Rule ④ 행당 최대 10,000행 전방 스캔 (`SubPlan 25`) | 코드/SQL | `[코드 확인]` + `[실측: 10월 EXPLAIN]` | **최상 (직접 주범)** | 간접 (삭제 마비 유발) |
| ② 워커 독성 종목 미격리·`nextAssetId` 미전진·커서 초기화 | 코드/워커 | `[코드 확인]` | **최상 (84.9% 실패 고착 주범)** | **최상 (후속 종목 영구 미삭제)** |
| ③ `candidates`의 `BitmapAnd` 중복 인덱스 스캔 + 3중 조회 | 코드/SQL | `[코드 확인]` + `[실측: 10월 EXPLAIN]` | **상** | 간접 |
| ④ Rule ③ 행당 `dateEnd` 전방 스캔 (`SubPlan 22`) | 코드/SQL | `[코드 확인]` | **중~상 (다중소스/종가 구간)** | 간접 |
| ⑤ 14일 보관 + 원문 JSON 비슬림 + 270종목 유입량 | 정책/스키마 | `[코드 확인]` + `[실측: 12월]` | **상 (냉각 I/O 규모 확대)** | **최상 (근본적 공간 점유)** |
| ⑥ `autovacuum_scale_factor=0.2` 및 인덱스 팽창(+44%) | DB 설정 | `[코드 확인]` + `[계산]` | **중~상 (dead prefix 가중)** | **중~상 (인덱스 +8~9 GB 팽창)** |
| ⑦ `0.5c-1g` RAM 대비 83.5 GB 냉각 페이지 (`DataFileRead`) | 서버 자원 | `[실측: 10월]` / 12월 `NOT_VERIFIED` | **상 (I/O 지연 증폭기)** | — |

---

## 6. 기존 구조에서 제거하거나 개선할 수 있는 비효율

사후 삭제 최적화뿐만 아니라 **데이터가 생성·저장·인덱싱되는 방식 자체**에서 확인된 비효율은 다음과 같다.

| # | 대상 | 확인된 비효율 (`[코드 확인]`) | 개선 방향 | 기대 효과 | 안전성/주의사항 |
|---|---|---|---|---|---|
| 1 | `asset_price_snapshots.raw_payload_json` & `note` | Binance 행의 **71%**가 원문 JSON, **9%**가 매 행 동일한 89 B 문자열 `note` `[실측: 2026-10]`. 전체 코드에서 `rawPayloadJson`을 읽는 곳은 **자산 목록 거래대금 정렬 1곳(`asset-list-turnover.ts`)**뿐이며, `note` 리더는 **0건**. | `BINANCE_WS_RAW_SLIM_ENABLED=true`, `KOSCOM_PRICE_RAW_SLIM_ENABLED=true` 활성화(이미 코드 구현 완료). 중장기적으로는 `turnover_quote` 단일 수치 컬럼을 두고 일반 틱에서 `raw_payload_json` 제거 검토. | Binance **−28%/행**(−343 B), KOSCOM **−7%/행**(−65 B) 즉시 절감(신규 행 기준). | 기존 슬림 프로필에 `q`(Binance), `accTrdval`·`isuSrtCd`(KOSCOM) 유지 검증 완료. |
| 2 | `asset_price_snapshots`의 `(source_type, effective_at)` 인덱스 | `provider_api`가 ~100%라 선택도가 없어 과거 미국주식 조회에서 8초 풀스캔 함정을 유발했고, 현재 약 **6~7 GB** 이상 점유 추정. 실제 용도는 `admin_manual` 폴백뿐. | 부분 인덱스 `CREATE INDEX CONCURRENTLY ... ON asset_price_snapshots (asset_id, effective_at) WHERE source_type = 'admin_manual'`로 교체 후 기존 인덱스 제거. | 인덱스 크기 **수 GB → 수 KB**로 절감, INSERT 시 인덱스 갱신·WAL 감소. | `admin_manual` 조회 8곳의 `WHERE` 조건이 부분 인덱스 조건과 일치함 확인 필요. |
| 3 | `asset_price_snapshots`의 `price_krw` 및 `source_timestamp` | `price_krw`는 금융 평가에 쓰지 않는 표시 전용 파생값, `source_timestamp`는 모든 writer에서 `effective_at`과 동일하거나 NULL. | 단기 유지(스키마 변경 최소화), 장기 구조 개편(방안 3) 시 제거. | 행당 ~30~50 B 절감 및 수집기 FX 캐시 의존 제거. | API 응답 호환성 확인 필요. |
| 4 | `asset_price_snapshots`의 9개 FK `NOT EXISTS`와 `DELETE` 중복 검사 | 배치당 9개 테이블 × 1,000행 = 9,000회 인덱스 조회 후, `DELETE` 시 PostgreSQL FK 트리거가 9개 테이블을 다시 9,000회 조회. | 집합 기반 `EXCEPT` / `LEFT JOIN` 또는 방안 3(증거 테이블 분리)으로 영구 해소. | 단기 SQL 단순화, 방안 3에서는 FK 검사 0회. | `ON DELETE RESTRICT` FK 자체는 절대 제거 금지. |
| 5 | `koscom-ingestion.service.ts:614-624`의 매 주기 DB `findFirst` | Binance WS와 Tiingo는 마지막 저장 시각을 메모리에 캐시해 프레임당 `SELECT 0회`로 최적화했으나, KOSCOM은 여전히 5초 × 70종목 = **초당 14회 `SELECT`**를 매번 실행. | Binance/Tiingo와 동일하게 프로세스 메모리 캐시(시작 시 1회 조회 + INSERT 성공 후 갱신) 적용. | 국내장 중 DB 읽기 14 QPS 제거. | 슬롯 락(단일 소유자)하에 동작하므로 안전. |
| 6 | Binance WS 미변동 가격 5초 반복 삽입 | `effectiveAt`(이벤트 시각 `E`)이 매초 바뀌므로 가격이 같아도 5초마다 전량 INSERT(100종목 140만 행/일). | **주의: 체결 신선도 정책(`capturedAt ≤ 10s`) 때문에 단순 변경분만 저장하면 신선도가 깨짐.** 현행 테이블 구조에서는 5초 하트비트 유지 필수. 방안 3(`asset_latest_prices` upsert)에서만 `UPDATE`로 흡수 가능. | 방안 3 적용 시에만 쓰기 행 폭증 해소. | 현행 구조에서 임의 생략 금지(체결 `PRICE_STALE` 회귀). |
| 7 | `crypto_spot_order_book_snapshots` & `futures_order_book_snapshots` | 100+100상품 60초 이력, 14일 보관 시 **~3.58 GB** + 일 28.8만 행 삽입/삭제. **백엔드 내 DB 리더 0건** `[코드 확인]`. | 제품상 14일 과거 호가 이력 활용 계획이 없다면 `CRYPTO_ORDER_BOOK_HISTORY_ENABLED=false` 전환 또는 보관 기간 24~72시간 축소. | **~3.6 GB 즉시 절감** + 일 57.6만 행 쓰기/삭제 WAL 제거. | 실시간 10단계 호가 스트림(Redis/메모리)에 전혀 영향 없음. |
| 8 | `asset_orderbook_snapshots` (레거시 국내 호가) | 수집은 기본 OFF이나 과거 **~0.58+ GB**가 자동 삭제 없이 영구 잔존. 리더 0건, FK 0건. | 제품 승인 후 일괄 정리 또는 14일 보존 적용. | ~0.6+ GB 회수 가능(재사용/재구성 시). | 금융 무관, 리더 0건. |
| 9 | `quotes` 미소비 만료 견적 영구 잔존 | 주문 실행으로 소비되지 않고 30~60초 만에 만료된 견적도 `quotes`에 영구 잔존하며 `asset_price_snapshots` 행을 **`ON DELETE RESTRICT`로 영구 잠금**. | 소비되지 않았고 `orders`가 참조하지 않으며 만료 후 7~30일 지난 `quotes`만 배치 삭제하는 정리 작업 추가. | 사용자 증가 시(1만 유저 기준 연 수백만 건) `asset_price_snapshots` 영구 잠금 폭증 사전 차단. | **소비된 견적(`consumed_at IS NOT NULL` 또는 `orders` 참조)은 절대 삭제 금지.** |
| 10 | `ops_job_runs` & 비KRX `market_candle_sync_states` 무제한 누적 | `ops_job_runs`는 일 3,500~5,000+행(TOAST 포함) 무제한 누적. `market_candle_sync_states`는 KRX만 일일 병합(`KrxCheckpointCompactionService`)이 있고 암호화폐 100·미국 100은 무제한 누적(커버리지 조회 상한 `take: 2000` 초과 위험 포함). | ① `ops_job_runs`: `market_candle_long_sync`(KRX held 증거) 제외 일반 작업 30~90일 보존.<br>② `market_candle_sync_states`: KRX와 동일한 완료 구간 병합 + 오래된 실패 행 정리를 암호화폐·미국으로 확장. | 장기 무제한 증가(연 수 GB) 및 커버리지 단절 버그 예방. | KRX held 증거 및 `coverageComplete=true` 합집합 보존 필수. |
| 11 | `futures_mark_snapshots` / `futures_last_price_snapshots` 인덱스 팽창 | 100계약 24시간만 보관해도 **~11.8 GB**(인덱스가 힙의 ~2.5배). 특히 Mark의 `(instrument_id, effective_at)` 인덱스는 중복 후보(유니크 인덱스로 대체 가능, 운영 스크립트 1곳 폴백만 확인 필요). | 테이블별 `autovacuum_vacuum_scale_factor = 0.02` 적용 및 중복 인덱스 정리 검토. `asset_price_snapshots` 정리 이후 다음 용량 최적화 1순위. | 인덱스 팽창 억제 및 ~2~3 GB 절감 여지. | `futures-price-readiness.ts` 폴백 쿼리 확인 후 진행. |

---

## 7. 개선방안별 상세 설명 및 비교

### 7.1 개선방안 4종 상세 설계

#### 방안 1: 현행 구조 내 최소 최적화 (14일 정책 유지)
- **핵심 변경:** 보관 기간 14일은 유지한 채, 자동 정리 SQL·워커·인덱스·Autovacuum·원문 슬림만 최적화.
  1. **SQL 재설계 (단조성·집합 기반 — 보호 규칙 ①~⑦ 의미 100% 동일, 신규 인덱스 DDL 불필요):**
     - **`BitmapAnd` 함정 및 3중 조회 제거:** `scan` CTE에서 `ctid, id, asset_id, source_type, source_name, effective_at, captured_at, created_at`을 1회만 읽고 `candidates`의 중복 `asset_id`/`effective_at` 조건을 제거.
     - **Rule ④ (`seasonEvidence`) 단조성 기반 1회 검증:** 배치 `scan` 내 각 `(source_type, source_name)`의 가장 최신 시각을 $t_{\max}$라 할 때, 모든 배치 행은 $m.\text{effective\_at} \le t_{\max}$를 만족한다. 따라서 $(t_{\max}, s.\text{end\_at}]$ 구간에 동일 소스 양수 행이 20개 이상 존재하는지 **배치·소스·시즌당 단 1회만** 확인하면(전방 또는 역방 20행 탐색 + 중단 소스용 상한 가드), 조건 충족 시 **배치 내 1,000행 전체가 Rule ④ 보호 대상이 아님이 즉시 증명**된다.
       - *중단 소스 주의:* `(asset_id, effective_at)` 인덱스만으로 `ORDER BY effective_at DESC` 역방향 스캔을 무제한 실행하면, 레거시 중단 소스(`kis_krx_realtime_trade`)는 최신 KOSCOM 수십만 행을 거슬러 훑는 역효과가 생긴다. 따라서 Phase 1(DDL 없음)에서는 $t_{\max}$ 직후 전방 1회 탐색(상한 10,000행, 기존 1,000×10,000 → **1×10,000으로 1,000배 절감**)을 쓰고, 미충족 시 `scan` 내부 윈도 함수(`ROW_NUMBER() OVER (PARTITION BY source ORDER BY effective_at DESC)`)로 상위 20개만 보호한다. Phase 2(테이블 축소 후)에서 `(asset_id, source_name, effective_at)` 인덱스를 추가하거나 현물 시즌 정산 핀(`season_spot_prices`)을 도입하면 중단 소스조차 O(1)이 된다.
     - **Rule ③ (`sessionLast`) 단조성 기반 경계 1회 검증:** `scan` 내 같은 `(source_type, source_name, local_date)` 그룹에서 `ROW_NUMBER() OVER (... ORDER BY effective_at DESC, captured_at DESC, id DESC) = 1`인 **경계 행 1건**을 제외한 나머지 행은 이미 `scan` 내부에 더 최신 행이 존재하므로 DB 조회 0회로 즉시 통과한다. 오직 경계 행(배치당 보통 1~3건)에 대해서만 `effective_at < dateEnd` 구간에 후속 1행이 있는지 확인한다(1,000회 → 1~3회).
  2. **워커 구조 개선 (`AssetPriceSnapshotRetentionWorker`):**
     - **종목별 실패 격리:** 한 종목에서 `statement_timeout` 발생 시 해당 종목만 실패 카운트·로그를 남기고 `continue`로 다음 종목으로 진행(전체 작업 중단 금지, 연속 실패 시 해당 종목 쿨다운 백오프).
     - **커서 영속화:** 종목별 스윕 커서(`effective_at, id`)를 DB 소형 테이블(`retention_cursors` 등)에 저장하고, 24시간 일괄 초기화 대신 `cutoff - 2일` 부근의 일시 보호 행만 재확인하도록 변경.
     - **처리량 여유 확보:** 백로그 해소 기간 동안 `maxBatches`·`maxRunMs` 유연 조정 또는 저부하 시간대 전용 드레인 모드 지원.
  3. **DB·원문 최적화:** `ALTER TABLE asset_price_snapshots SET (autovacuum_vacuum_scale_factor = 0.01, autovacuum_vacuum_cost_limit = 1000)`, `BINANCE_WS_RAW_SLIM_ENABLED=true`, `KOSCOM_PRICE_RAW_SLIM_ENABLED=true`, `(source_type, effective_at)` → `admin_manual` 부분 인덱스 교체.
- **한계:** 14일 유지는 270종목 기준 정상 상태 **28.5~43.7 GB**를 계속 점유하며, 향후 종목 추가 시 130 GB 디스크 압박이 재발함.

#### 방안 2: 현행 테이블 유지 + 집합 기반 자동정리 + **단기 보존(48시간)** 전환 + 원문 슬림 ★(단기~중기 최종 권장)
- **핵심 변경:** 방안 1의 모든 SQL·워커·Autovacuum·원문 슬림·부분 인덱스 최적화를 적용하면서, **비참조 일반 가격 스냅샷의 보관 기간을 14일 → 48시간(2일)**으로 단축.
- **안전 장치 유지 및 보강:**
  - 보호 규칙 ①(9개 `RESTRICT` FK)·②(종목/소스 최신)·③(현지 일자별 마지막 행 — 장기 휴장 이월)·④(시즌 종료 전 소스별 최신 20행)·⑤(`admin_manual` 전량)·⑦(수신/생성 48시간 보호) **전부 유지**.
  - `asset-price-snapshot-retention.config.ts`의 하한을 14일 → **2일(48시간)**(기존 `MIN_SNAPSHOT_AGE_DAYS = 2`와 일치)로 변경.
  - **(권장 추가 보강)** 현물 시즌 정산 시 선정된 스냅샷을 `season_spot_prices` 테이블에 영구 핀(기존 `futures_season_prices` 패턴 재사용)하면, 종료된 시즌에 대해 Rule ④ 탐색 부담까지 장기적으로 제거 가능.
- **핵심 이점:**
  - 9개 `RESTRICT` FK와 모든 주문·체결·평가·정산 읽기/쓰기 경로를 **단 한 줄도 깨뜨리지 않음**.
  - `asset_price_snapshots` 정상 상태가 **83.51 GB → ~4.07 GB(−95%)**, 인덱스 워킹셋이 **27.76 GB → ~1.29 GB(−95%)**로 축소되어 1 GB RAM 환경에서도 디스크 I/O가 극적으로 안정화됨.

#### 방안 3: 역할 분리 하이브리드 — 최신가 테이블 + 일별 파티션 단기 틱(48h) + 영구 증거 분리 (중장기 확장안)
- **핵심 아키텍처:**

```mermaid
flowchart LR
    W["수집기<br/>(Binance / KOSCOM / Tiingo)"] -->|"UPSERT (HOT)"| LP["asset_latest_prices<br/>(~400~600행, <1 MB)<br/>최신가·신선도·거래대금"]
    W -->|"APPEND (Lean ~320B)"| PT["asset_price_ticks (일별 RANGE 파티션)<br/>48시간 보관, FK 없음<br/>DROP TABLE로 10ms 즉시 삭제·디스크 반환"]
    LP -->|"표시·평가·시세 조회"| R["읽기 API / 워커"]
    LP -->|"주문·견적·트리거·정산 시<br/>On-Demand 핀(UPSERT)"| EV["asset_price_snapshots (영구 증거 전용)<br/>9개 RESTRICT FK 유지<br/>FK참조 + 일별종가 + 시즌핀 + 수동 (~0.2~1.7 GB/년)"]
    PT -->|"시즌 종료 직후 지연 정산<br/>또는 48h 장애 사후 조사"| EV
```

- **특징:**
  - `asset_price_ticks`에 들어오는 FK가 **0개**이므로, 48시간 지난 파티션을 `DROP TABLE asset_price_ticks_20261215`로 **<10 ms, dead tuple 0, VACUUM 0, 삭제 WAL ~0, 물리 디스크 즉시 OS 반환**으로 정리.
  - `asset_price_snapshots`는 테이블명·PK·9개 `RESTRICT` FK를 유지한 채 **영구 증거 전용 테이블**로 역할 축소.
  - 일별 종가(휴장 이월용)는 세션 종료 시점 또는 일일 마감 잡이 `asset_price_snapshots`(또는 `asset_daily_closes`)에 1행 핀.
- **왜 지금 당장 1순위가 아닌가:**
  - 4개 수집기(Binance, KOSCOM, Tiingo, KIS)와 15개 이상의 읽기/주문/견적/지정가/조건부/정산 경로를 모두 수정하고, 주문 트랜잭션 내 On-Demand 증거화(동시 요청 시 동일 틱 중복 핀 멱등성·잠금 순서)를 전면 회귀 검증해야 하므로 **구현·전환 기간과 금융 회귀 위험이 현 시점 앱 규모 대비 과도**함.
  - 반면 방안 2로 먼저 4 GB대까지 줄이고 안정화한 뒤, **종목 500~1,000+ 또는 일일 유입 500만 행/일 초과 시점**에 방안 3으로 단계적 진화하는 것이 공학적으로 최적이다.

#### 방안 4: 순수 최신가 덮어쓰기(Upsert) + On-Demand 증거화 (이력 테이블 완전 제거)
- **핵심 변경:** 단기 틱 이력 자체를 저장하지 않고 `asset_latest_prices`(종목·소스당 1행)만 덮어쓰며, 거래 시점에만 `asset_price_snapshots`에 기록.
- **배제 사유 (안전 조건 위배 위험):**
  1. **시즌 정산 시점 유실 위험:** 시즌 종료 시각(`endAt`)과 정산 작업 실행 사이에 단 몇 초의 지연이나 장애만 생겨도 `asset_latest_prices`가 이미 `endAt` 이후 가격으로 덮어씌워져 정산 기준가가 영구 유실됨.
  2. **휴장 이월·장 시작 경합:** 개장 직후 오염/지연 틱이 직전 세션 종가를 덮어쓰는 엣지 케이스 발생.
  3. **장애 사후 검증 불가:** 지정가 미체결·조건부 트리거 누락 등 사용자 민원 시 직전 몇 시간 시세 이력을 확인할 수 없음.
  - 따라서 **단독 아키텍처로는 비권장**(최소 24~48시간 단기 이력이 결합된 방안 2 또는 방안 3이 필수).

### 7.2 9대 평가 기준별 개선방안 비교

| 평가 기준 | 방안 1 (현행 최적화 · 14일 유지) | **방안 2 (집합정리 · 48시간 · 슬림) ★권장** | 방안 3 (최신가+일별파티션+증거분리) | 방안 4 (순수 Upsert · 이력 없음) |
|---|---|---|---|---|
| **1. 저장 공간 감소 효과** (현 83.51 GB 대비, 정상 상태) | 중 (~28.5~43.7 GB, −48~66%) | **매우 높음 (~4.07 GB, −95%)** | **최상 (~1.35 GB + 증거, −98%)** | 최상 (<0.5 GB, −99%+) |
| **2. DB 읽기·쓰기 부하 감소** | 중 (읽기 급감, 쓰기/삭제 유지) | **높음** (워킹셋 95% 축소, 원문 슬림으로 쓰기/WAL −28%, 부분 인덱스) | **최상** (`DELETE`/VACUUM/삭제 WAL 0, 최신가 조회 <1 MB 메모리 상주) | 최상 (쓰기 HOT UPDATE, 삭제 0) |
| **3. 자동 삭제 처리 성능 개선** | **매우 높음** (집합 SQL + 독성 격리 → 배치 <100~300 ms 예상) | **매우 높음** (집합 SQL + 작은 인덱스 워킹셋 → 캐시 적중률 급상승) | **최상** (`DROP PARTITION` <10 ms, O(1)) | 해당 없음 (삭제 불필요) |
| **4. 기존 기능에 미치는 영향** | **없음** | **없음** (보호 규칙 ①~⑤ 및 48h 안전 하한 유지) | 중 (수집·주문·견적·정산 코드 광범위 수정, 이중 읽기 전환) | **높음 (위험)** — 지연 시즌 정산·사후 감사 기능 훼손 우려 |
| **5. 데이터 무결성 및 거래 정확성** | **완전 유지** (9개 FK·규칙 ①~⑦ 동일) | **완전 유지** (9개 FK·규칙 ①~⑦ 동일) | 높음 (단 On-Demand 핀 동시성·정산 경계 정밀 설계 필수) | **미흡** (시즌 종료 지연 시 기준가 유실 위험) |
| **6. 구현 및 유지보수 복잡도** | **낮음** (워커/SQL/설정 중심) | **낮음** (방안 1 + 정책 하한 2일 + 선택적 현물 시즌 핀) | 높음 (파티션 관리 + 15+ 경로 Dual-Write/Read + 핀 동시성) | 높음 (전 경로 재작성 + 시즌 종료 강제 배리어) |
| **7. 기존 데이터 마이그레이션 부담** | 중 (5,557만 행 백로그 드레인 + 1회 `pg_repack`/스왑) | 중 (동일 백로그 드레인 + 1회 `pg_repack`/스왑; 이후 유지 비용 극소) | 높음 (대규모 스키마 전환·기존 FK 이관·컷오버) | 높음 (전면 컷오버) |
| **8. 운영 장애 및 데이터 손실 위험** | **매우 낮음** | **낮음** (14일→48시간은 비참조 틱만 영향; 롤백은 보존 일수 상향으로 즉시 가능) | 중 (컷오버 버그·핀 누락 시 금융 회귀 위험) | **높음** (정산 시세 유실 불가역) |
| **9. 향후 사용자·자산 증가 확장성** | 낮음 (종목 2배 시 ~60~90 GB) | **높음** (종목 2배 = 540개여도 ~8 GB; 미소비 `quotes` 정리 병행 시 사용자 수만 명 대응) | **최상** (1,000+ 종목, 일 1,000만+ 행 무리 없이 수용) | 조건부 높음 (기능 제약) |

---

## 8. 보관 기간별 예상 저장 공간

### 8.1 산출 가정 및 근거

- **일일 유입량 (`[계산·모델]`):** 현재 활성 270종목 기준 달력일 평균 **약 201만 행/일** (미국 연장거래 OFF 시 약 184만 행/일).
  - 암호화폐 현물 100종목: `100 × 14,000행/일 = 140.0만 행/일 (69.7%)` (`[실측: 2026-10]` 13,400~14,368행/일 중간값)
  - 미국주식 99활성 종목(연장거래 ON 가정): `99 × (정규 4,000 + 연장 2,500) × 251/365 = 44.3만 행/일 (22.0%)` (연장 OFF 시 27.2만 행/일)
  - 국내주식 70종목(5초 폴링): `70 × 3,500 × 249/365 = 16.7만 행/일 (8.3%)`
- **행당 단가 (십진 GB = $10^9$ 바이트 기준):**
  - **현재 포맷(블로트 반영):** 힙 1,003 B + 인덱스 500 B = **1,503 B/행** (`[실측: 2026-12-17]` 83.51 GB ÷ 5,557만 행)
  - **현재 포맷(정상화 기준):** 힙 950 B + 인덱스 400 B = **1,350 B/행** (`[실측: 2026-10]` 기반)
  - **방안 2 (원문 슬림 + 부분 인덱스 + Autovacuum 튜닝):** 힙 600 B + 인덱스 320 B = **920 B/행** (`[실측: 2026-10]` 로컬 PG17 슬림 측정치 −343 B/행 및 인덱스 축소 반영)
  - **방안 3 (틱 전용 일별 파티션):** 힙 210 B + 인덱스 110 B = **320 B/행** (`futures_mark_snapshots` 힙 210 B + 단일 인덱스 실측 기반 `[모델]`)
- **정상 상태 오버헤드(재사용 가능 공간 / FSM·dead tuple 여유):** 일반 `DELETE`+`VACUUM`은 10~15%(autovacuum 주기 사이 dead tuple 및 페이지 슬랙), `DROP PARTITION`은 5% 적용.

### 8.2 보관 기간별 `asset_price_snapshots` 정상 상태 예상 용량 (201만 행/일 기준)

| 아키텍처 / 포맷 | 보관 기간 | 유효 행 수 | 테이블(힙) | 인덱스 | 유효 데이터 합계 | 삭제 후 재사용 가능 공간 (FSM/Dead) | **정상 상태 총 점유 용량** | 현재(83.51 GB) 대비 절감률 |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| **현재 포맷·블로트 상태** (1,503 B/행, +15%) | **14일** | 2,814만 | 28.22 GB | 14.07 GB | 42.29 GB | 6.34 GB | **48.63 GB** | −41.8% |
| **현재 포맷·정상화 기준** (1,350 B/행, +15%) | **14일** | 2,814만 | 26.73 GB | 11.25 GB | 37.98 GB | 5.70 GB | **43.68 GB** | −47.7% |
| 〃 | **7일** | 1,407만 | 13.36 GB | 5.63 GB | 18.99 GB | 2.85 GB | **21.84 GB** | −73.8% |
| 〃 | **48시간 (2일)** | 402만 | 3.82 GB | 1.61 GB | 5.43 GB | 0.81 GB | **6.24 GB** | −92.5% |
| 〃 | **24시간 (1일)** | 201만 | 1.91 GB | 0.80 GB | 2.71 GB | 0.41 GB | **3.12 GB** | −96.3% |
| **방안 2: 원문 슬림 + 인덱스/VACUUM 최적화** (920 B/행, +10%) | **14일** | 2,814만 | 16.88 GB | 9.00 GB | 25.88 GB | 2.59 GB | **28.47 GB** | −65.9% |
| 〃 | **7일** | 1,407만 | 8.44 GB | 4.50 GB | 12.94 GB | 1.29 GB | **14.24 GB** | −82.9% |
| 〃 | **48시간 (2일) ★권장** | **402만** | **2.41 GB** | **1.29 GB** | **3.70 GB** | **0.37 GB** | **4.07 GB** | **−95.1%** |
| 〃 | **24시간 (1일)** | 201만 | 1.21 GB | 0.64 GB | 1.85 GB | 0.18 GB | **2.03 GB** | −97.6% |
| **방안 3: 틱 전용 일별 파티션** (320 B/행, +5%, `DROP PARTITION`) | **14일** | 2,814만 | 5.91 GB | 3.09 GB | 9.00 GB | 0.45 GB | **9.45 GB** | −88.7% |
| 〃 | **7일** | 1,407만 | 2.95 GB | 1.55 GB | 4.50 GB | 0.23 GB | **4.73 GB** | −94.3% |
| 〃 | **48시간 (2일)** | 402만 | 0.84 GB | 0.44 GB | 1.29 GB | 0.06 GB | **1.35 GB** | −98.4% |
| 〃 | **24시간 (1일)** | 201만 | 0.42 GB | 0.22 GB | 0.64 GB | 0.03 GB | **0.68 GB** | −99.2% |

### 8.3 영구 보존 증거의 연간 누적량 및 전체 DB 정상 상태 추정

- **영구 보존 행의 연간 증가 (`[계산]`):**
  - 시스템 보존(일자별 마지막 행 + 연 12회 시즌 종료 × 20행): 약 **23.4만 행/년 ≈ 0.22 GB/년** (매우 작음).
  - 사용자 FK 참조 행(주문·체결·소비 견적·조건부):
    - 활성 10명 (일 5건): ~1.8만 행/년 (**~0.02 GB/년**)
    - 활성 1,000명 (일 5건): ~182만 행/년 (**~1.68 GB/년**)
    - 활성 10,000명 (일 5건): ~1,825만 행/년 (**~16.8 GB/년**) — *단, 미소비 만료 `quotes` 정리를 함께 도입하면 실제 체결 건수만 남아 약 **1/5~1/10**로 축소됨.*
- **전체 DB 정상 상태 합계 (방안 2 · 48시간 적용 + 물리 공간 회수 후 `[모델]`):**
  - `asset_price_snapshots` (48h + 슬림 + 영구 증거): **~4.1~4.5 GB**
  - `futures_mark_snapshots` + `futures_last_price_snapshots` (100계약, 24h): **~11.8 GB** (향후 최우선 차기 최적화 대상)
  - `crypto_*_order_book_snapshots` (14일 유지 시 ~3.6 GB / **중단 시 0 GB**)
  - `market_candles` + `futures_market_candles` (5m 45일·4h 180일 활성 시): **~1.5~2.0 GB**
  - 기타 테이블 + WAL 여유(`1.3 GB`): **~2.0~3.0 GB**
  - **전체 DB 합계:** 호가 이력 유지 시 **~23~25 GB** (130 GB 디스크의 **~19%**), 호가 이력 중단 시 **~19~21 GB** (130 GB 디스크의 **~16%**).

### 8.4 중요: `DELETE`와 물리적 디스크 반환의 구분 (PostgreSQL MVCC)

| 작업 | 논리적 유효 데이터 | 테이블/인덱스 파일 크기(물리 디스크) | 효과 및 운영 주의사항 |
|---|---|---|---|
| **일반 `DELETE` + `VACUUM` (autovacuum)** | 즉시 감소 (83.51 GB → ~4 GB) | **감소하지 않음 (83.51 GB 파일 그대로 유지)** | 해제된 약 **79 GB**는 테이블 내부 FSM(재사용 가능 공간)이 되어 **향후 수년간 디스크 추가 증가가 0으로 멈춤**. 단, 비어 있는 79 GB 페이지와 27 GB 팽창 인덱스가 남아 스캔·캐시 효율이 완전히 회복되지 않음. |
| **인덱스 재구축 (`REINDEX INDEX CONCURRENTLY`)** | 변화 없음 | **인덱스 27.76 GB → ~1.5~2 GB로 물리 반환** | 무잠금(읽기/쓰기 허용)으로 수행 가능. 먼저 대량 삭제 + `VACUUM` 완료 후 실행 시 인덱스 워킹셋과 조회·삭제 성능이 즉각 회복됨. |
| **테이블 물리 압축 (`pg_repack` 또는 온라인 스왑 / 점검 창 `VACUUM FULL`)** | 변화 없음 | **힙 55.75 GB → ~2.5~4 GB로 물리 반환** | `VACUUM FULL`은 `ACCESS EXCLUSIVE` 잠금으로 서비스 중단 유발 + 일시적 여유 공간 필요. `pg_repack` 확장이 미지원이면 Render 130 GB 디스크에 이미 ~25 GB 여유가 있으므로, **1단계 대량 삭제 + `VACUUM` + `REINDEX CONCURRENTLY`로 ~25 GB 물리 공간을 추가 확보(여유 ~50 GB)**한 뒤 저부하 점검 창에 `VACUUM FULL` 또는 새 테이블 스왑을 선택적으로 수행. |
| **Render 디스크 과금 용량 (130 GB)** | — | **축소 불가** (Render Postgres 디스크는 단방향 확장만 지원) | 물리 파일 크기를 ~25 GB로 줄여도 130 GB 할당 용량 자체는 줄지 않음(추가 증설 방지 및 여유 공간 확보 효과). 할당 용량 자체를 줄이려면 추후 별도 소형 인스턴스로 논리 백업/복구 이관 필요. |

---

## 9. 최종 권장 아키텍처 및 보관 정책

### 9.1 권장 보관 정책표

| 데이터 유형 | 현행 정책 | **권장 정책** | 영구 보존 예외 (불변) |
|---|---|---|---|
| **현물 가격 스냅샷 (`asset_price_snapshots`)** | 14일 (실패율 84.9%) | **48시간 (2일)** + 원문 슬림 ON | ① 9개 `RESTRICT` FK 참조 행 ② 종목·소스별 최신 행 ③ 거래소 현지 일자별 마지막 행 ④ 시즌 종료 직전 소스별 최신 20행(및 현물 시즌 정산 핀) ⑤ `admin_manual` 전량 |
| **선물 Mark / Last (`futures_*_snapshots`)** | 24시간 | **24시간 유지** (Autovacuum 튜닝 + Mark 중복 인덱스 정리 검토) | 기존 FK·최신·시즌 `[endAt-10s, endAt]` 유지 |
| **암호화폐 호가 이력 (`crypto_*_order_book_snapshots`)** | 14일 (리더 0건) | **수집 중단(OFF) 또는 24~72시간 축소** (제품 결정 필요) | 없음 |
| **레거시 국내 호가 (`asset_orderbook_snapshots`)** | 수집 OFF, 무기한 잔존 | **승인 후 일괄 정리(또는 14일 보존)** | 없음 |
| **캔들 (`market_candles`, `futures_market_candles`)** | 5m 45일 / 4h 180일 / 1d·1w 영구 (운영 활성 미확인) | **현행 기간 유지 + 운영 스케줄러 활성화 확인** | 1d/1w 영구 |
| **캔들 체크포인트 (`market_candle_sync_states`)** | KRX만 일일 병합, 암호화폐/미국 무기한 | **암호화폐·미국에도 완료 구간 병합 + 오래된 실패 행(30일+) 정리 확대** | `coverageComplete=true` 합집합, KRX 코호트 시작 증거 |
| **미소비 견적 (`quotes`)** | 무기한 (FK 영구 잠금) | **만료 후 30일 경과한 미소비·미참조 견적만 정리** | **소비된 견적 및 `orders`/`wallet_transfer_quotes` 참조 행 영구 보존** |
| **운영 작업 로그 (`ops_job_runs`)** | 무기한 | **일반 하트비트/보존/동기화 로그 60~90일 보존** | **`market_candle_long_sync`(KRX held 내구 증거) 및 주요 정산 기록 영구 보존** |
| **환율·주문·체결·원장·포지션·평가·시즌·랭킹** | 영구 | **영구 유지 (변경 없음)** | 전체 영구 |

### 9.2 권장 자동 정리 SQL 및 워커 아키텍처 (방안 2 핵심 명세)

1. **단조성·집합 기반 배치 SQL (`assetPriceSnapshotRetentionBatchSql` 개선안):**
   - `scan AS MATERIALIZED`: `(asset_id, effective_at)`에서 `ctid, id, asset_id, source_type, source_name, price, effective_at, captured_at, created_at`을 1회만 읽고, 윈도 함수로 `(source_type, source_name, local_date)`별 순번(`day_rn`) 및 `(source_type, source_name)`별 최신 시각 $t_{\max}$를 메모리 내에서 즉시 계산.
   - **Rule ③ 경계 검증 (1~3회/배치):** `day_rn > 1`인 행은 이미 `scan` 내 후속 행이 있으므로 DB 탐색 0회. `day_rn = 1`인 경계 행(배치당 보통 1~3건)만 `dateEnd`까지 후속 1행 존재 여부를 확인.
   - **Rule ④ 단조성 검증 (1~2회/배치):** `seasons(end_at >= min(scan.effective_at))` × `scan` 내 고유 `(source_type, source_name)` 조합마다 $t_{\max}$ 이후 $(t_{\max}, s.\text{end\_at}]$ 구간에서 동일 소스 양수 행이 20개 미만인지 **단 1회**만 탐색(상한 10,000행 가드 유지 → 최악 시에도 기존 대비 **1,000배 감소**). 부족분 $(20 - k)$개만큼만 `scan` 내 해당 소스의 상위 행을 보호.
   - `candidates`: `scan`의 행만 대상으로 보호 ID 제외 + 9개 FK `NOT EXISTS` 적용 — **`BitmapAnd` 중복 스캔 완전 제거**, `DELETE`는 `pkey ANY(ARRAY)`(또는 `ctid`) 단일 경로.
2. **워커 복원력 설계 (`AssetPriceSnapshotRetentionWorker` 개선안):**
   - **종목별 실패 격리:** 개별 `deleteBatch` 예외를 종목 루프 내부에서 catch하여 실패 종목을 기록하고 쿨다운 맵에 등록한 뒤 **즉시 다음 종목으로 진행**.
   - **영속 커서(`retention_cursors` 테이블):** 종목별 `(last_effective_at, last_id)`를 DB에 저장해 배포·재시작 후에도 레거시/보존 행 재스캔 방지. 단 `cutoff - 2일` 경계 이후의 일시 보호(Rule ⑦/잠금) 행만 하루 1회 재확인하도록 커서 상한을 `cutoff - 2일` 이전으로 유지.
   - **배치 크기 적응형 백오프:** 특정 종목에서 `statement_timeout` 발생 시 다음 시도에서 일시적으로 배치 크기를 절반(예: 1000 → 250 → 100)으로 자동 축소해 냉각 페이지에서도 돌파.
3. **안전 조건 10대 항목 충족 검증:**

| # | 필수 안전 조건 | 방안 2 충족 방식 |
|---|---|---|
| 1 | 기존 거래내역 정확성 유지 | `orders`, `futures_executions` 무변경, 연결된 `asset_price_snapshots` 행 Rule ① 영구 보존 |
| 2 | 지갑 잔액 및 원장 무결성 | `cash_wallets`, `wallet_transactions` 일체 미접근 |
| 3 | 주문·체결·수수료·실현손익 계산 정확성 | 체결 시점 값 독립 저장 유지, 실시간 10s 신선도 정책 무변경 |
| 4 | 미체결·조건부 주문 정상 작동 | 최신가(48h) 및 등록 스냅샷 FK(Rule ①) 유지, Path B 5m 캔들(45일) 무변경 |
| 5 | 손절·익절 및 선물 청산 정책 유지 | 현물 TP/SL은 최신가+FK 유지, 선물은 Mark/Last(24h) 독립 유지 |
| 6 | 시즌 정산 및 재실행 결과 일관성 | Rule ④(종료 전 소스별 20행) 정확히 동일 집합 유지 + 현물 시즌 핀 보강 권장 |
| 7 | 가격 출처 및 체결 근거 추적 가능성 | FK 연결 행 및 `source_type`/`source_name`/`effective_at`/`captured_at`/슬림 원문 영구 보존 |
| 8 | 데이터베이스 참조 무결성 | 9개 `ON DELETE RESTRICT` FK 100% 유지 (최종 안전 울타리) |
| 9 | 동시 주문·체결과 삭제 간 안전성 | `FOR UPDATE OF m SKIP LOCKED` + Rule ⑦(최근 48시간 행 삭제 금지) + `RESTRICT` FK 3중 방어 |
| 10 | 작업 실패 및 재시도 시 무결성 | 배치 단위 개별 커밋(부분 성공 보존) + 영속 커서 + `ops_job_runs` 상태 기록 |

---

## 10. 안전한 단계별 전환 계획

운영 무중단·데이터 무손실을 전제로 한 5단계 전환 계획이다.

### Phase 0: 사전 현황 확인 및 즉시 출혈 완화 (코드 변경 없음, 1일)
1. §12의 **읽기 전용 진단 SQL**로 운영 DB의 실제 테이블별 크기, `BINANCE_WS_RAW_SLIM_ENABLED` 적용 여부, `SCHEDULER_MARKET_CANDLE_RETENTION_ENABLED` 상태, 실패 상위 독성 종목(KRX 레거시 KIS vs 미국 연장거래 vs 암호화폐)을 확정.
2. 제품 승인 하에 즉시 효과가 나는 기존 플래그 적용:
   - `BINANCE_WS_RAW_SLIM_ENABLED=true`, `KOSCOM_PRICE_RAW_SLIM_ENABLED=true` (신규 행 즉시 −28% / −7%)
   - `SCHEDULER_MARKET_CANDLE_RETENTION_ENABLED=true` (미국 4h 합성 완료 확인 후)
   - 미사용 `CRYPTO_ORDER_BOOK_HISTORY_ENABLED=false` 여부 제품 결정.
3. Render `OPS_READINESS_ALERTS_URL` 또는 외부 HTTP 모니터를 `GET /readiness/alerts`에 연결해 경보 전달 활성화.

### Phase 1: 자동 정리 SQL·워커 근본 수정 및 Autovacuum 튜닝 (14일 유지 상태로 먼저 안정화, 1주)
1. **코드 배포:** 집합 기반 SQL(Rule ③·④ 사전 산출 + `BitmapAnd` 제거), 워커 독성 종목 격리 + 적응형 배치 축소 + 영속 커서 구현 및 PG16/PG17 통합·계획 회귀 테스트 통과 후 배포.
2. **DB 튜닝(무잠금/저부하):** `asset_price_snapshots`, `futures_mark_snapshots`, `futures_last_price_snapshots`에 `autovacuum_vacuum_scale_factor = 0.01~0.02` 설정.
3. **14일 백로그 해소 관찰:** 먼저 14일 정책 그대로 실패율 **84.9% → <1%** 하락과 14일 초과 백로그(약 2,700만 행) 정상 드레인을 24~72시간 검증.
   - 필요 시 저부하 시간대(주말/국내·미국장 마감)에 일시적으로 `MAX_BATCHES` 상향 또는 수동 `VACUUM (ANALYZE)` 병행.

### Phase 2: 48시간 보관 정책 전환 및 인덱스 물리 공간 회수 (1~2주)
1. 제품 승인 후 `ASSET_PRICE_SNAPSHOT_RETENTION_DAYS` 허용 하한을 `2`(48시간)로 개방하고, 단계적으로 **14일 → 7일 → 2일(48시간)** 순차 축소(각 단계마다 24시간 안정성·WAL·복제/아카이브 지연·휴장 이월·정산 dry-run 확인).
2. 48시간 정상 상태(약 400만 행) 도달 및 `VACUUM (ANALYZE)` 완료 후:
   - `CREATE INDEX CONCURRENTLY`로 `admin_manual` 부분 인덱스 생성 후 `(source_type, effective_at)` 인덱스 `DROP INDEX CONCURRENTLY`.
   - `REINDEX TABLE CONCURRENTLY asset_price_snapshots`로 **27.76 GB 팽창 인덱스 → ~1.3~1.5 GB로 무중단 물리 회수** (~26 GB 즉시 OS 반환).

### Phase 3: 부가 누적 테이블 정리 및 선택적 힙 물리 압축 (2~4주)
1. **부가 정리 도입:** 미소비 만료 `quotes`(30일+), `ops_job_runs`(KRX held 제외 60~90일), 암호화폐·미국 `market_candle_sync_states` 일일 병합, 현물 시즌 정산 핀 테이블(`season_spot_prices`) 도입.
2. **힙 55.75 GB 물리 압축(선택):** Phase 2 완료 후 이미 디스크 여유가 ~50+ GB 확보되므로 긴급성은 낮음. 단, 힙 스캔 효율 최적화와 OS 페이지 캐시 효율 극대화를 위해 저부하 점검 창에 `pg_repack`(확장 가능 시 무중단) 또는 테이블 스왑/짧은 점검 `VACUUM FULL`으로 55.75 GB → ~2.5 GB 회수.

### Phase 4: 중장기 확장 트리거 (방안 3 전환 기준)
- 다음 조건 중 하나라도 도달하면 **방안 3(최신가 테이블 + 일별 파티션 단기 틱 + 영구 증거 분리)**로 전환 착수:
  1. `asset_price_snapshots` 일일 유입량이 **500만 행/일** 초과(예: 종목 600~1,000개 확장).
  2. `asset_price_snapshots`의 삭제 WAL 또는 Autovacuum I/O가 DB CPU/I/O의 30%를 상시 초과.
  3. 선물 `futures_mark_snapshots` + `futures_last_price_snapshots`와 함께 시계열 파티셔닝 표준화 필요 시.

---

## 11. 향후 구현 시 필요한 검증 및 회귀 테스트

구현 단계에서는 기존 테스트 스위트(`asset-price-snapshot-retention-integration.ts`, `asset-price-snapshot-retention.worker.spec.ts`)를 기반으로 다음 항목을 반드시 검증해야 한다.

1. **집합 기반 SQL 정합성 동등성(Oracle Parity) 검증:**
   - 기존 SQL(독립 오라클)과 신규 집합 기반 SQL이 **100% 동일한 삭제 후보 ID 집합**을 산출함을 PG16·PG17에서 검증.
   - 필수 경계 케이스: KRX/미국 서머타임(DST) 전환일 자정, UTC/KST/EST 세션 타임존 3종, 다중 소스 교차(미국 정규+연장, 국내 레거시 KIS+KOSCOM, 암호화폐 WS+REST), 0/음수 가격 행, 종료 시즌 + 진행 중 시즌 복수 존재, `admin_manual`, 최근 48시간 이내 백필(`effective_at` 과거 + `captured_at` 최근).
2. **실행 계획 및 성능 회귀 단언 (PG16 & PG17, `random_page_cost=1.1` 및 `4.0`):**
   - `EXPLAIN (ANALYZE, BUFFERS)`에서 **스냅샷 표 `Seq Scan` 금지, `BitmapAnd` 금지, `SubPlan` 내 10,000행 전방 스캔 금지**.
   - 레거시 중단 소스 1,000행 + 신규 소스 10만 행, 미국 정규+연장 교차 10만 행 픽스처에서 배치당 버퍼 접근량과 소요 시간 비교 측정.
3. **워커 장애 격리 및 커서 영속성 테스트:**
   - 종목 A에서 `57014`(statement_timeout) 주입 시 종목 B·C가 정상 정리되고 `ops_job_runs`에 부분 성공·실패 종목이 기록됨을 검증.
   - 프로세스 재시작 시 DB 영속 커서로부터 이어서 스캔하며 영구 보존 선두 행을 재검사하지 않음 검증.
   - `cutoff - 2일` 경계 이후 일시 보호(Rule ⑦, `SKIP LOCKED`) 행이 기간 만료 후 누락 없이 재검사·삭제됨을 검증.
4. **금융 동시성 및 예외 상황 회귀 테스트:**
   - 48시간 삭제 실행 중 동시 시장가 주문·견적·지정가 Path A·조건부 등록/트리거 실행 시 FK 위반·데드락·`PRICE_STALE` 오탐 0건.
   - **장기 휴장(10일 연속 휴장) 시뮬레이션:** 일반 틱 48시간 삭제 이후에도 직전 완료 세션 종가(Rule ③)로 홈/포지션/일일 평가 정상 동작 검증.
   - **시즌 정산 지연 재실행:** 시즌 종료 후 10일 경과 + 48시간 정리 완료 상태에서 시즌 정산 실행 및 재실행 시 결과가 100% 일치함 검증.
5. **대형 객체 비교 방지 규칙 준수 (`AGENTS.md`):**
   - 테스트 단언문에서 대형 객체 직접 비교 대신 원시값(ID 배열, 건수, boolean) 비교 유지.

---

## 12. 확인하지 못한 사항과 추가 조사 필요성

본 조사는 코드·스키마·기존 운영 감사 기록(2026-10-12~17) 및 제공된 2026-12-17 수치를 기반으로 수행했으며, 본 환경에서 운영 DB·Render API에 직접 접속하지 않았으므로 아래 항목은 **`NOT_VERIFIED`**이다. Phase 0 착수 시 아래 안전한 읽기 전용 SQL(`BEGIN READ ONLY; SET LOCAL statement_timeout = '10s';`)로 사실관계를 최종 확정해야 한다.

| # | 미확인 항목 (`NOT_VERIFIED`) | 확인이 필요한 이유 |
|---|---|---|
| 1 | **나머지 21.57 GB의 테이블별 정확한 크기 분포** (`futures_mark/last`, `crypto_*_order_book`, `market_candles`, `market_candle_sync_states`, `ops_job_runs`, `asset_orderbook_snapshots`) | 2차 최적화 우선순위(`market_candles` 보존 미활성 여부, `ops_job_runs`/`sync_states` 크기) 확정 |
| 2 | **현재 운영 Render 환경변수 실제 값** (`BINANCE_WS_RAW_SLIM_ENABLED`, `KOSCOM_PRICE_RAW_SLIM_ENABLED`, `US_STOCK_EXTENDED_HOURS_PRICE_ENABLED`, `ASSET_PRICE_SNAPSHOT_RETENTION_BATCH_SIZE/MAX_BATCHES`, `SCHEDULER_MARKET_CANDLE_RETENTION_ENABLED`, `CRYPTO_ORDER_BOOK_HISTORY_ENABLED`) | 힙 1,003 B/행이 슬림 미적용 때문인지 확인 및 즉시 적용 가능한 플래그 식별 |
| 3 | **현재 운영 Render Postgres 플랜(CPU/RAM) 및 `pg_settings`** (`shared_buffers`, `work_mem`, `autovacuum_*`, `n_dead_tup`, `last_autovacuum`) | 10월의 `0.5c-1g`에서 상향되었는지, `asset_price_snapshots`의 실제 dead tuple 수와 마지막 autovacuum 시각 확인 |
| 4 | **`asset_price_snapshots`의 공급사(`source_name`)별 행 비중 및 독성 종목(실패 집중 종목) 식별** | 레거시 KIS vs 미국 연장거래 vs 암호화폐 중 어느 종목/소스가 84.9% 타임아웃의 주된 트리거인지 정밀 확인 |
| 5 | **`asset_price_snapshots`의 인덱스 4개별 개별 크기** (`pg_relation_size`) | 27.76 GB 중 `(source_type, effective_at)`·`pkey`·`(asset_id, effective_at)`·`(asset_id, captured_at)` 각각의 비중과 팽창률 확정 |
| 6 | **현재 `quotes` 미소비 행 수 및 `asset_price_snapshots` FK 참조 행 비율** | 영구 보존 대상(Rule ①)의 실제 운영 비중 확인 |
| 7 | **Render Postgres `pg_repack` 확장 지원 여부** | Phase 3 물리 힙 압축 방식(`pg_repack` 무중단 vs 점검 창 `VACUUM FULL`/스왑) 결정 |

### Phase 0 운영 확인용 안전 읽기 전용 SQL (카탈로그·통계 전용, 풀스캔 없음)

```sql
BEGIN READ ONLY;
SET LOCAL statement_timeout = '10s';

-- 1. 상위 15개 테이블 크기(힙/인덱스/합계) 및 추정 행 수 / dead tuple / 마지막 autovacuum
SELECT
  c.relname AS table_name,
  pg_size_pretty(pg_total_relation_size(c.oid)) AS total_size,
  pg_size_pretty(pg_table_size(c.oid)) AS table_size,
  pg_size_pretty(pg_indexes_size(c.oid)) AS index_size,
  s.n_live_tup,
  s.n_dead_tup,
  s.last_autovacuum,
  s.last_vacuum
FROM pg_class c
JOIN pg_stat_user_tables s ON s.relid = c.oid
ORDER BY pg_total_relation_size(c.oid) DESC
LIMIT 15;

-- 2. asset_price_snapshots 인덱스별 크기 및 사용 횟수
SELECT
  indexrelname AS index_name,
  pg_size_pretty(pg_relation_size(indexrelid)) AS size,
  idx_scan,
  idx_tup_read,
  idx_tup_fetch
FROM pg_stat_user_indexes
WHERE relname = 'asset_price_snapshots'
ORDER BY pg_relation_size(indexrelid) DESC;

-- 3. asset_price_snapshots 공급사별 분포 (pg_stats MCV 기반 — 테이블 스캔 0)
SELECT most_common_vals, most_common_freqs, avg_width
FROM pg_stats
WHERE tablename = 'asset_price_snapshots'
  AND attname IN ('source_name', 'source_type', 'raw_payload_json', 'note');

-- 4. 최근 24시간 asset_price_snapshot_retention 실행 결과 요약
SELECT
  status,
  result_json->>'failureKind' AS failure_kind,
  count(*) AS runs,
  sum(COALESCE((result_json->>'deletedCount')::bigint, 0)) AS total_deleted,
  sum(COALESCE((result_json->>'scannedCount')::bigint, 0)) AS total_scanned
FROM ops_job_runs
WHERE job_name = 'asset_price_snapshot_retention'
  AND started_at >= now() - interval '24 hours'
GROUP BY 1, 2
ORDER BY 3 DESC;

-- 5. pg_repack 확장 설치 가능 여부 및 메모리/autovacuum 설정 확인
SELECT name, setting, unit FROM pg_settings
WHERE name IN ('shared_buffers', 'work_mem', 'maintenance_work_mem', 'max_wal_size',
               'autovacuum_vacuum_scale_factor', 'autovacuum_vacuum_cost_limit');

SELECT name, default_version, installed_version
FROM pg_available_extensions
WHERE name IN ('pg_repack', 'pg_stat_statements', 'pgstattuple');

COMMIT;
```
