# USD/KRW 환율 시스템 (Tiingo FX, 2026-12-26 · 안정성·정합성 보완)

기준 코드: `src/providers/usd-krw-rate.policy.ts`(선택), `fx-market-calendar.ts`(운영시간), `usd-krw-mode-history.service.ts`(활성화 모드 이력), `tiingo/tiingo-fx*.ts`(수집), `fx-rate-snapshot-query.ts`(조회), `usd-krw-refresh.service.ts`(요청 시 복구), `source-selection-diagnostics.ts`(진단).

`TIINGO_FX_ENABLED`의 기본값은 `false`다. 꺼져 있으면 현재 시점의 환율 선택은 도입 전(수출입은행 → ExchangeRate-API, `capturedAt` 기준)과 같다. 이것이 롤백 방법이기도 하다. 아래는 켰을 때의 정책이다.

## 1. 바꾼 이유

수출입은행 환율은 영업일에 한 번 고시된다. 그런데 도입 전에는 받은 시각(`capturedAt`)이 60초/300초를 넘으면 만료로 보았다. 같은 고시를 주문·환전 때마다 다시 받아야 했고, 그 요청이 실패하면 유효한 고시가 DB에 있어도 USD 주문과 환전이 모두 막혔다. 실패한 수집 작업은 60초마다 다시 실행됐다. `fetch`의 실제 원인(`error.cause`)은 버려져 로그에 `PROVIDER_REQUEST_FAILED`만 남았다.

2026-12-26 장애의 직접 원인은 이 구조다. 수출입은행 요청이 왜 실패했는지(DNS, TLS, 차단 등)는 기록이 없어 **확인되지 않았다**. 이제 원인 코드가 남는다(7절).

이후 안정성·정합성 검토 및 최종 보완을 통해 다음 사항을 정리했다.

1. **장애 판정 대기시간 단축 및 기준 분리:** 기존에는 공급처 장애 판정·마감환율 인정 범위·재개장 유예시간이 하나의 15분 상수에 묶여 있어, Tiingo 장애 시 15분 동안 거래 공백이 발생했다. 장애 판정은 **3분**으로 단축하고 마감환율 인정 범위(15분)·재개장 유예시간(15분)·업무별 최신성(60초/300초/7,200초)을 독립 관리한다.
2. **휴장 직전 장애 환율 자동 재활성화 방지:** 마감환율 인정 범위(15분)는 후보 환율의 시간적 범위이며 공급처 장애 해제 조건이 아니다. 공식 폐장(`closedAt`) 직전 이미 3분 장애 기준을 넘긴 환율(예: 16:50 마지막 시세 → 16:55 장애 판정 → 17:00 폐장)은 폐장 시작만으로 재활성화하지 않고 `fx_pre_close_outage`로 유지한다. 공식 폐장 이전에 생성된 유효 마감 시세(`closedAt - 3분 <= effectiveAt <= closedAt`)가 폐장 이후 지연 수신되는 정상 경우는 수신 시점(`capturedAt`) 이후부터 인정한다.
3. **2단계 환율 선택, 과거 정합성 및 활성화 이력 안정화:** 공급처 결정(1단계)과 업무별 거래 허용 검증(2단계)을 분리해 동일 시점 업무별 공급처 분기를 차단했다. `fx_provider_mode_history`는 서버 시작 시 동기화를 확인하고 일시적 DB 장애 시 지수 백오프 재시도로 복구하며, 기존 Tiingo 데이터가 있는 빈 이력 DB에서도 현재 비활성 상태를 기록한다. 기록 지연 구간(`[effectiveAt, recordedAt)`)이나 진행 중 기록 실패 구간(`failedSince <= at`)의 과거 정산·평가는 `fx_mode_history_unverified`로 안전 실패(정산 보류)한다.
4. **공식 일정 기반 휴장 판정 및 회귀 검증:** 근거 미확인 12/24·12/31 추정 휴장을 제거하고 Tiingo 공식 주간 운영시간만 유지하며, `TIINGO_FX_ENABLED=true/false` 양쪽 회귀 검증을 CI에 포함했다.

## 2. 공급처

| 순위 | 공급처 | 저장값 | `effectiveAt` | 수집 | 유효 조건 |
| --- | --- | --- | --- | --- | --- |
| 1 | `tiingo_fx_usdkrw` | midPrice | Tiingo `quoteTimestamp` | 30초마다 REST 1건 | 3절 |
| 2 | `korea_exim_exchange_rate` | 매매기준율 | 고시일 00:00 KST | 영업일 11:00 KST 이후 1회 | 최근 영업일 고시. 당일 고시는 13:00 KST부터 필수(최대 14일 탐색) |
| 3 | `exchange_rate_api` | 기존 그대로 | 기존 그대로 | 장애 중에만 최대 1분 1회. 비활성이면 호출 0 | `capturedAt`이 업무별 기준 이내 |
| - | `admin_manual` | 기존 그대로 | 기존 그대로 | 관리자 입력 | 기존 범위 그대로(실행 시 금지, 과거 조회 시 `capturedAt <= valuationAt` 준수) |

- bid/ask는 `rawPayloadJson`에 참고용으로만 둔다. 방향별로 적용하지 않는다. 이용자 비용은 기존 환전 수수료다.
- KRX 달력은 수출입은행의 영업일을 판단할 때만 대신 쓴다. 외환시장 운영시간에는 절대 쓰지 않는다.

## 3. Tiingo의 유효성과 운영시간

시각은 셋을 구분한다. 시세가 만들어진 시각(`effectiveAt`), 서버가 받은 시각(`capturedAt`), 평가 시각(`at`). 미래 시세(`effectiveAt > at`)는 선택에서 배제한다(`effective_at_in_future`).

**시간 기준 분리 (서로 독립 관리)**

| 기준 | 상수 / 설정 | 기본값 | 역할 |
| --- | --- | --- | --- |
| 공급처 장애 판정 | `TIINGO_FX_OUTAGE_MS` | **3분** (180초, 30초 폴링 6회) | 정상 개장 중 새 시세 미수신 시 보조 공급처 전환 |
| 휴장 직전 마감환율 인정 범위 | `TIINGO_FX_CLOSING_RATE_WINDOW_MS` | **15분** | 마감 시각 직전 `[closedAt - 15분, closedAt]` 구간의 마지막 유효 시세만 마감환율로 인정 |
| 개장 직후 유예시간 | `TIINGO_FX_REOPEN_GRACE_MS` | **15분** | 공식 재개장 후 첫 신규 시세 수신 전까지 직전 마감환율 유지 |
| 주문·환전 실행 최신성 | `fxUsdKrwExecute` (코드 고정) | **60초** | 개장 중 실행 시 `effectiveAt`·`capturedAt` 모두 60초 이내 |
| 주문·환전 견적 최신성 | `PROVIDER_FX_RATE_QUOTE_FRESHNESS_SECONDS` | **300초** | 개장 중 견적 시 `effectiveAt`·`capturedAt` 모두 300초 이내 |
| 표시·평가 최신성 | `PROVIDER_FX_RATE_DISPLAY_FRESHNESS_SECONDS` | **7,200초** | 개장 중 표시·평가 최신성 및 백업 부재 시 표시·평가 유지 한도 |

같은 시세를 다시 받으면 저장하지 않는다. 그래서 나이는 계속 늘고 유효기간이 연장되지 않는다. 가격이 같아도 시세 시각이 새로우면 새 관측으로 저장한다.

**외환시장 휴장 (`fx-market-calendar.ts`, `America/New_York` 벽시계, 서머타임 자동 반영)**

- **공식 주간 운영시간:** 매주 금 17:00 → 일 20:00 (Tiingo 공식 Forex 문서 "8pm EST Sunday through 5pm EST Friday" 기준; 겨울철 EST 금 22:00Z → 월 01:00Z, 여름철 EDT 금 21:00Z → 월 00:00Z, 서머타임 전환 주말 자동 반영).
  - 참고: Tiingo 공식 문서의 "EST" 표기가 여름철 EDT(NY 벽시계)와 정확히 일치하는지 고정 EST(UTC-5)인지는 문서상 명시되지 않아, 기존 `America/New_York` 벽시계 해석을 유지하며 여름철 운영시간 실데이터 확인 항목으로 관리한다.
- **특별 휴장·조기 폐장:** Tiingo는 연간 외환 휴장 캘린더를 공식 제공하지 않는다. 특정 연도의 시세 수신 시각이나 국내·미국 주식 휴장일을 근거로 매년 반복되는 휴장 규칙을 추정 생성하지 않는다(기존 12/24·12/31 16:00 추정 규칙 제거). `CONFIRMED_TIINGO_FX_SPECIAL_CLOSURES`는 현재 비어 있으며, 공식 확인 가능한 일정이 확인될 때만 명시적으로 추가한다.
- **마감환율 엄격 검증 (2중 독립 조건):** 정상 휴장 중 마감환율은 ① 후보 시간 범위(`[closedAt - 15분, closedAt]`, `TIINGO_FX_CLOSING_RATE_WINDOW_MS`)와 ② 폐장 직전 공급처 연속성(`fxMarketOpenMsBetween(quoteAt, closedAt) <= 3분`, `TIINGO_FX_OUTAGE_MS`)을 **모두** 충족해야 인정된다.
  - 마지막 시세가 `closedAt - 15분` 이전이면 후보 범위 밖으로 `fx_closing_rate_stale`이다.
  - 마지막 시세가 `[closedAt - 15분, closedAt)` 안에 있더라도 폐장 직전 이미 3분 장애를 넘겼다면(예: 16:50 마지막 시세 → 16:55 장애 → 17:00 폐장) 폐장 시작만으로 장애가 해제되지 않고 `fx_pre_close_outage`를 유지한다. 재개장 15분 유예 중에도 재활성화되지 않으며, 재개장 시 신규 시세 3건 확인 복구 절차를 거친다.
  - 공식 폐장 이전에 생성된 유효 마지막 시세(`closedAt - 3분 <= effectiveAt <= closedAt`)가 폐장 이후 지연 수신(`capturedAt > closedAt`)되면, 수신 이전 시점에는 소급 적용하지 않고 수신 시점(`capturedAt <= at`)부터 정상 마감환율로 사용한다. 중복 시세나 오래된 시세 재수신은 장애 복구로 인정하지 않는다.
  - 마감 이후·휴장 중에 들어온 시세(`effectiveAt > closedAt`)는 수집 단계에서 저장을 거절하고(`market_closed`), 이미 DB에 있더라도 마감환율로 인정하지 않으며(`fx_closing_rate_invalid`) 정상 마감환율을 가리지 않는다.
- **재개장 이후:** 재개장 후 15분(`TIINGO_FX_REOPEN_GRACE_MS`)까지 직전 유효 마감환율을 유지한다. 15분이 지나도 개장 이후 새 시세가 없으면 `fx_reopen_quote_missing`으로 장애 대응 정책(보조 공급처 전환)을 적용한다.
- **미확인 휴장:** 공식 휴장으로 확인되지 않은 시점에 시세가 멈추면 휴장으로 추측하지 않고 3분 뒤 `fx_source_outage`로 판정해 보조 공급처 전환 정책을 따른다.

## 4. 장애와 복구 및 2단계 선택 일관성

**2단계 선택 구조 (`evaluateUsdKrw`)**

1. **1단계 — 정규 공급처 결정 (업무 무관):** 저장된 행과 기준 시각만으로 단일 공급처를 정한다.
   - Tiingo가 활성이면(개장 중 3분 이내 또는 정상 휴장·재개장 15분 유예 중 유효 마감환율) Tiingo가 정규 공급처다.
   - Tiingo가 비활성(장애·마감환율 무효·재개장 미수신·미수집)이면 `[수출입은행, ExchangeRate-API]` 순으로 자체 유효성, 정규 표시 최신성(`max(업무 기준, fxUsdKrwDisplay)`), 마지막 유효 Tiingo 대비 **200bps** 정규 편차 한도를 통과하는 첫 백업 1개를 정규 공급처로 정한다.
2. **2단계 — 업무별 거래 허용 검증:** 1단계에서 정해진 단일 공급처에만 해당 업무의 최신성(실행 60초, 견적 300초, 표시·평가 7,200초)과 환전 편차 한도(**20bps**, `fx_quote`·`fx_execute`)를 적용한다.
   - 더 엄격한 업무 기준을 통과하지 못하면 **해당 업무만 안전하게 차단**하며, 다른 공급처로 임의로 갈아타지 않는다. 예를 들어 수출입은행이 마지막 Tiingo 대비 +50bps이고 ExchangeRate-API가 +10bps일 때, 주문·자산평가·정산은 수출입은행을 쓰고 환전은 안전 차단된다(진단에서 ExchangeRate-API는 `higher_priority_backup_selected`로 기록).

| 상황 | 동작 |
| --- | --- |
| 일시적 요청 실패 (1회 등) | 즉시 공급처를 전환하지 않음. 저장된 유효 시세가 기준 이내면 정상 유지 |
| 개장 중 60초 초과 ~ 3분 이하 새 시세 없음 | 60초 실행만 `PROVIDER_RATE_STALE`로 거절. 300초 견적·표시는 유지, 공급처 미전환 |
| 개장 중 **3분** 초과 새 시세 없음 | 장애(`fx_source_outage`). 유효성·편차 검증을 통과한 보조 공급처로 전환 |
| 재개장 후 15분 초과 새 시세 없음 | 재개장 미수신(`fx_reopen_quote_missing`). 보조 공급처로 전환 |
| 백업이 마지막 Tiingo와 편차 초과 | 정규 200bps 초과 시 해당 백업 배제. 환전(`fx_quote`/`fx_execute`)은 20bps 초과 시 안전 차단(`backup_rate_deviation_exceeded`) |
| 유효한 백업이 없음 | **견적·실행(`fx_quote`, `fx_execute`, `orders_quote`, `orders_execute`)은 안전 거절.** 표시·평가·정산(`DISPLAY_FALLBACK_WORKFLOWS`)만 7,200초 이내 마지막 유효 Tiingo 유지 |
| Tiingo 정상 복구 | 서로 1% 이내이고 60초 이내인 새 시세 3건을 연속 확인한 뒤 저장 및 복귀(10초 간격, `tiingo_recovered`) |

- **3분(180초):** 30초 폴링 6회 연속 신규 시세 미수신 기준이다. 단일 요청 실패나 순간 지연으로 공급처가 오가는 것을 막으면서도 기존 15분 대비 거래 공백을 크게 줄인다.
- **20bps:** 기본 환전 수수료 0.1%의 왕복 비용이다. 전환 전에 사고 전환 후에 팔아도 두 공급처의 차이로 이익을 낼 수 없다. 환전 수수료를 0.1%보다 낮추면 이 값도 같이 낮춰야 한다. 고시환율은 하루 한 번이라 이 범위를 자주 벗어난다. 그때 환전이 멈추는 것은 의도한 동작이다.
- **200bps:** 통화를 바꾸지 않는 업무(주문·평가·표시·정산)의 이상값 차단선이다.
- 마지막 유효 Tiingo가 운영시간 기준 72시간보다 오래되면 편차 비교 기준으로 쓰지 않는다. 마감 이후 무효 시세(`fx_closing_rate_invalid`)는 편차 기준으로 쓰지 않는다.
- 직전 값보다 3% 넘게 움직인 시세도 3건을 확인한 뒤 받는다. 진짜 급변은 약 20~30초 뒤 반영된다.

## 5. 호출과 저장

- 한 서버만 수집한다(Redis lease 45초). Redis 장애 시에는 서버마다 수집한다. 중복 조회는 무해하지만 환율이 없으면 주문이 멈추기 때문이다.
- 운영 중 최대 2,880건/일, 시간당 120건. 휴장 직후 90분은 5분 간격, 이후 0건이다. 마감환율이 없을 때만 30분마다 시도한다.
- 429는 `Retry-After`(최소 60초), 401·403·404는 10분, 그 밖의 실패는 10초부터 최대 2분까지 늘려 기다린다. `Retry-After`는 최대 15분으로 제한한다.
- 주문·환전은 저장된 환율을 쓴다. 쓸 환율이 없을 때만 거래 트랜잭션 밖에서 한 번 조회하며, 동시 요청은 한 호출을 나누고 최소 10초 간격을 둔다.
- 기존 `fx_rate_snapshots` 스키마와 인덱스는 바꾸지 않았다.
- 과거 시점의 `TIINGO_FX_ENABLED` 활성화/비활성화 이력을 정확히 재현하기 위해 최소한의 독립 보조 테이블 `fx_provider_mode_history`를 사용한다(`20261226120000_add_fx_provider_mode_history`). 외부 키가 없으며 기존 데이터·쿼리와 100% 하위 호환된다.
  - **초기 기록 및 기존 데이터 호환:** `TIINGO_FX_ENABLED=false`이면서 기존 `tiingo_fx_usdkrw` 스냅샷도 없는 pre-Tiingo 배포에서는 행을 쓰지 않는다(`skipped_pre_tiingo`). 반대로 이력 테이블이 비어 있더라도 `fx_rate_snapshots`에 기존 Tiingo 행이 존재하면 현재 비활성 상태(`false`)를 기준 행으로 기록하며, 기록되지 않은 과거 활성화 이력을 임의로 추정 생성하지 않는다.
  - **안정성·재시도·다중 인스턴스:** `UsdKrwModeHistoryService.onModuleInit`에서 시작 시 동기화를 확인하되, 일시적 DB 장애로 실패해도 환율 외 서비스를 중단시키지 않고 제한된 지수 백오프(5초→10초→20초→40초→최대 60초)로 자동 재시도한다. `pg_advisory_xact_lock`으로 다중 인스턴스 동시 시작 중복 기록을 방지하며, 순차 배포 중 더 최신 인스턴스가 다른 모드를 이미 기록한 경우(`latest.recordedAt > instanceStartedAt`) 구형 재시도 인스턴스는 덮어쓰지 않고 `superseded`로 양보한다.
  - **적용 시각과 기록 시각 분리:** 정상 시작 기록은 `effectiveAt === recordedAt`으로 공백이 없다. 시작 실패 후 재시도로 복구되어 실제 모드 전환 행이 기록되면 `effectiveAt = failedSince`, `recordedAt = 복구 시각`으로 구분 기록해, 기록 지연 구간(`[effectiveAt, recordedAt)`)을 소급 확정하지 않는다.
- 미국주식 Tiingo와 토큰만 공유한다. 스위치, 호출 예산, lease, 실패 상태는 따로다.

## 6. 과거 시점 (실시간·과거·일괄·시즌 정산 정합성)

동일 기준 시점(`valuationAt`)에서는 실시간 자산평가, 과거 단건 조회(`PortfolioValuationService.selectUsdKrwAsOf`), 시즌 정산(`season_settlement`), 과거 일괄 SQL 조회(`findUsdKrwRatesAtOrBefore`)가 **동일한 환율 선택 정책(`selectUsdKrwAtOrBefore` → `evaluateUsdKrw`)** 을 적용한다.

- **미래 데이터 배제:** 기준 시점까지 실제로 수신된 행(`effectiveAt <= valuationAt` AND `capturedAt <= valuationAt`)만 사용한다. 이는 `provider_api`뿐 아니라 승인된 `admin_manual` 폴백에도 동일하게 적용된다.
- **당시 공급처 활성화 모드 반영 및 실패 구간 안전 실패:** `fx_provider_mode_history`에서 `effective_at <= valuationAt`인 최신 모드 행을 조회한다.
  - `recorded_at <= valuationAt`이고 현재 프로세스의 모드 동기화 실패 구간(`failedSince <= valuationAt`)이 아니면 확정된 당시 모드를 적용한다. 모드 이력이 없는 과거 시점은 당시 보유된 Tiingo 행의 존재 여부로 하위 호환한다.
  - 기록 지연 구간(`effective_at <= valuationAt < recorded_at`)이거나 현재 프로세스의 모드 동기화가 실패·재시도 중(`failedSince <= valuationAt`)이면 `unverified`로 판정하고, **임의의 공급처나 기존 `admin_manual`로 폴백하지 않고 `fx_mode_history_unverified`로 안전 실패(정산 보류)**한다. 실패 시작 이전(`valuationAt < failedSince`)의 과거 시점은 정상 재현된다.
- **일관된 백업·편차·휴장 검증:** 과거 시점과 일괄 조회에서도 실시간 평가와 똑같이 외환시장 상태, 마감환율 범위(`[closedAt - 15m, closedAt]`), 3분 장애, 15분 재개장 유예, 200bps 백업 편차 검증, 백업 우선순위(수출입은행 → ExchangeRate-API), 유효 백업 부재 시 7,200초 표시·평가 유지 한도를 적용한다.
- **근거 부족 시 안전 실패:** 7,200초를 초과한 장애이면서 유효한 백업이나 승인된 `admin_manual`도 없으면 임의의 환율을 확정하지 않고 `null`을 반환해 기존 정산 보류·안전 실패 정책을 따른다.

## 7. 진단

관리자 진단(`FX_RATE_UNAVAILABLE` 등의 evidence)과 `GET /readiness`의 `usdKrw`에서 다음 운영 상태를 구분할 수 있다. 일반 사용자 응답에는 나오지 않으며, 환율 값·URL·키·응답 본문은 남기지 않는다.

- `providerCandidates[]`: 공급처별 제외 이유, `ageSeconds`(받은 뒤), `sourceAgeSeconds`(시세가 만들어진 뒤) — 과거 시점(`atOrBefore`) 실패 원인도 함께 설명
- `fxMarket`: 운영/휴장과 마감·재개 시각
- `fxCollection` / `/readiness` `usdKrw`:
  - `state`: `unknown` | `market_closed` | `tiingo_healthy` | `tiingo_transient_failure` | `tiingo_stale` | `tiingo_recovering` | `backup_active` | `reopen_quote_missing` | `unavailable`
  - `tiingo`: `collector`, `lastAttemptAt`, `lastSuccessAt`, `lastFailureAt`, `lastFailure`, `consecutiveFailures`, `nextAttemptNotBefore`, `lastQuoteAt`, `lastOutcome`, `lastRecoveredAt`, `confirmations`
  - `koreaExim`: 마지막 시도·성공·실패·연속 실패·재시도 시각
  - `modeHistory`: `state`(`not_configured` | `pending` | `synced` | `retrying` | `failed` | `superseded`), `configuredEnabled`, `startedAt`, `lastSyncedAt`, `lastRecordedAction`, `lastRecordedEnabled`, `failedSince`, `lastFailureAt`, `lastFailureCode`, `consecutiveFailures`, `nextRetryAt`. 재시도 중에는 `/readiness`에 `USD_KRW_MODE_HISTORY_SYNC_RETRYING`, 3회 이상 지속 실패 시 `USD_KRW_MODE_HISTORY_SYNC_FAILED`(`/readiness/alerts` 503 포함), 순차 배포 양보 시 `USD_KRW_MODE_HISTORY_SUPERSEDED`가 노출된다(`TIINGO_FX_ENABLED=false` 롤백 중 실패 시에도 노출).
  - `activeSource`: 현재 서비스 중인 정상 공급처(장애 중 표시 전용 폴백이나 공급처 부재 시 `null`)
  - `lastSwitch`: `{ from, to, reason, at }` (복구 시 `reason: 'tiingo_recovered'`)

| 이유 코드 | 뜻 |
| --- | --- |
| `captured_at_stale`, `effective_at_stale` | 받은 시각 또는 시세 시각이 해당 업무 기준을 넘음 |
| `effective_at_in_future` | 시세 시각이 평가 기준 시각보다 미래임 |
| `fx_source_outage` | 개장 중 3분 넘게 새 Tiingo 시세가 없음 |
| `fx_pre_close_outage` | 마감 직전 15분 후보 범위 안이지만 공식 폐장 전 이미 3분 장애 상태였음(폐장 자동 재활성화 차단) |
| `fx_closing_rate_stale` | 휴장 직전 15분 후보 범위 안의 마감환율이 없음 |
| `fx_closing_rate_invalid` | 마감 이후·휴장 중 부적절한 시각의 시세임 |
| `fx_reopen_quote_missing` | 재개장 유예 15분 초과 후에도 개장 이후 신규 Tiingo 시세가 없음 |
| `fx_mode_history_unverified` | 기준 시점이 활성화 이력 기록 지연 또는 실패 구간에 포함되어 정책 재현 근거가 부족함(정산 보류) |
| `notice_outdated` | 최근 영업일의 수출입은행 고시가 아님 |
| `backup_rate_deviation_exceeded` | 백업이 마지막 유효 Tiingo 대비 허용 편차(환전 20bps, 일반 200bps)를 넘음 |
| `higher_priority_backup_selected` | 1단계에서 상위 백업(수출입은행)이 정규 공급처로 선택되어 하위 백업으로 전환하지 않음 |
| `backup_not_needed` | Tiingo가 유효해 백업을 보지 않음 |
| `provider_missing` | 저장된 행이 없음 |

- 전송 실패는 `dns`, `connection_refused`, `connection_reset`, `timeout`, `tls`, `socket`, `redirect`로 나누고 Node 오류 코드(`ENOTFOUND` 등)를 함께 남긴다. HTTP 오류는 상태 코드를 남긴다.
- `/readiness`의 `usdKrw`는 서버 메모리 값이라 재시작하면 초기화되며, 여러 서버면 수집하지 않는 서버는 `collector: 'standby'`다.
- Tiingo 로그는 첫 실패, 이후 실패 30회마다, 복구(`recovered`), 공급처 전환 때 남는다. 수출입은행 실패는 원인이 바뀌거나 10분이 지났을 때만 남는다.

## 8. API

`GET /api/v1/fx/rates/current`에 선택 필드가 추가된다(스위치가 켜졌을 때만).

```json
"market": { "state": "closed", "usingClosingRate": true, "reopensAt": "2026-12-28T01:00:00.000Z" }
```

`validUntil`은 마감환율이면 재개 15분 뒤, 백업이면 300초 뒤다. 기존 필드의 형식은 그대로여서 이전 앱도 동작한다.

## 9. 활성화, 환경변수 점검 및 롤백

**환경변수 점검 결과:** 장애 판정 시간(3분), 마감환율 인정 범위(15분), 개장 유예시간(15분), 실행 최신성(60초)은 코드 상수이며 기존 환경변수에 의해 덮어쓰이지 않는다. 기존 환경변수 중 환율 최신성에 영향을 주는 값은 `PROVIDER_FX_RATE_QUOTE_FRESHNESS_SECONDS`(기본 300초)와 `PROVIDER_FX_RATE_DISPLAY_FRESHNESS_SECONDS`(기본 7,200초)뿐이다.

1. DB 마이그레이션(`20261226120000_add_fx_provider_mode_history`)을 포함해 배포한다. `TIINGO_FX_ENABLED`가 `false`(또는 미설정)이면 도입 전 동작 그대로다.
2. **외환시장 정상 개장 시간**에 실제 API 수신 및 갱신 간격을 확인한다. 가격과 토큰은 출력하지 않는다.
   `TIINGO_LIVE_SMOKE=1 TIINGO_API_TOKEN=... TIINGO_FX_SMOKE_READS=10 pnpm smoke:tiingo-fx`
   `PASS`면 켠다. `maxAgeSeconds`가 60을 자주 넘으면 그동안 주문·환전 실행이 거절되므로 먼저 확인한다. (휴장 중에는 마감환율 유효성만 확인할 수 있으며 실시간 개장 갱신 검증으로 간주하지 않는다.)
3. Render 환경변수를 확인한 뒤 `TIINGO_FX_ENABLED=true`를 넣는다. `TIINGO_API_TOKEN`이 없거나 값이 잘못되면 서버가 시작하지 않는다.
   함께 필요한 값: `PROVIDER_INGESTION_ENABLED=true`, 백업용 `KOREA_EXIM_EXCHANGE_ENABLED=true`와 인증키, `SCHEDULER_PROVIDER_FX_ENABLED=true`.
   기존 설정에 `PROVIDER_FX_RATE_QUOTE_FRESHNESS_SECONDS`나 `PROVIDER_FX_RATE_DISPLAY_FRESHNESS_SECONDS`가 비정상적으로 짧거나 길게 덮여 있지 않은지 함께 점검한다.
4. `/readiness`의 `usdKrw.state`가 `tiingo_healthy`(휴장 중이면 `market_closed`)이고 `activeSource`가 `tiingo_fx_usdkrw`, `collector`가 `owner`인 서버가 있는지 확인한다.
5. 롤백은 `TIINGO_FX_ENABLED=false`다. 저장된 Tiingo 행과 `fx_provider_mode_history` 행은 지우지 않는다. 지난 거래와 정산이 참조하며, 롤백 시각이 자동으로 기록되어 이후 시점부터 레거시 정책이 적용된다.

## 10. 검증 명령

- 단위: `pnpm exec jest src/providers/usd-krw src/providers/tiingo/tiingo-fx src/providers/fx-rate-snapshot-query src/providers/source-selection-diagnostics src/providers/provider-transport src/providers/korea-exim src/portfolio/portfolio-valuation.service.spec.ts`
- E2E (`TIINGO_FX_ENABLED=false` / `true` 각각): `pnpm run test:e2e` 및 `TIINGO_FX_ENABLED=true TIINGO_API_TOKEN=test-token pnpm run test:e2e`
- PostgreSQL 통합: `NODE_ENV=test USD_KRW_RATE_DB_INTEGRATION=1 DATABASE_URL=<로컬 *_test> pnpm exec tsx scripts/usd-krw-rate-integration.ts` (자체 DB를 만들고 지우며 DB·앱 시각을 함께 옮겨 운영·휴장·3분 장애·15분 유예·복구·2단계 일관성·과거 모드 이력을 검증)
- CI 회귀: `.github/workflows/ci.yml`에서 `TIINGO_FX_ENABLED=false`와 `TIINGO_FX_ENABLED=true` 양쪽 E2E 및 핵심 PostgreSQL 통합 스위트를 모두 실행
