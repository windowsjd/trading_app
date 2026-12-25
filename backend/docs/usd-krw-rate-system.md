# USD/KRW 환율 시스템 (Tiingo FX, 2026-12-26)

기준 코드: `src/providers/usd-krw-rate.policy.ts`(선택), `fx-market-calendar.ts`(운영시간), `tiingo/tiingo-fx*.ts`(수집), `fx-rate-snapshot-query.ts`(조회), `usd-krw-refresh.service.ts`(요청 시 복구).

`TIINGO_FX_ENABLED`의 기본값은 `false`다. 꺼져 있으면 현재 시점의 환율 선택은 도입 전(수출입은행 → ExchangeRate-API, `capturedAt` 기준)과 같다. 이것이 롤백 방법이기도 하다. 아래는 켰을 때의 정책이다.

## 1. 바꾼 이유

수출입은행 환율은 영업일에 한 번 고시된다. 그런데 도입 전에는 받은 시각(`capturedAt`)이 60초/300초를 넘으면 만료로 보았다. 같은 고시를 주문·환전 때마다 다시 받아야 했고, 그 요청이 실패하면 유효한 고시가 DB에 있어도 USD 주문과 환전이 모두 막혔다. 실패한 수집 작업은 60초마다 다시 실행됐다. `fetch`의 실제 원인(`error.cause`)은 버려져 로그에 `PROVIDER_REQUEST_FAILED`만 남았다.

2026-12-26 장애의 직접 원인은 이 구조다. 수출입은행 요청이 왜 실패했는지(DNS, TLS, 차단 등)는 기록이 없어 **확인되지 않았다**. 이제 원인 코드가 남는다(7절).

## 2. 공급처

| 순위 | 공급처 | 저장값 | `effectiveAt` | 수집 | 유효 조건 |
| --- | --- | --- | --- | --- | --- |
| 1 | `tiingo_fx_usdkrw` | midPrice | Tiingo `quoteTimestamp` | 30초마다 REST 1건 | 3절 |
| 2 | `korea_exim_exchange_rate` | 매매기준율 | 고시일 00:00 KST | 영업일 11:00 KST 이후 1회 | 최근 영업일 고시. 당일 고시는 13:00 KST부터 필수 |
| 3 | `exchange_rate_api` | 기존 그대로 | 기존 그대로 | 장애 중에만 최대 1분 1회. 비활성이면 호출 0 | `capturedAt`이 업무별 기준 이내 |
| - | `admin_manual` | 기존 그대로 | 기존 그대로 | 관리자 입력 | 기존 범위 그대로(실행 시 금지) |

- bid/ask는 `rawPayloadJson`에 참고용으로만 둔다. 방향별로 적용하지 않는다. 이용자 비용은 기존 환전 수수료다.
- KRX 달력은 수출입은행의 영업일을 판단할 때만 대신 쓴다. 외환시장 운영시간에는 쓰지 않는다.

## 3. Tiingo의 유효성

시각은 셋을 구분한다. 시세가 만들어진 시각(`effectiveAt`), 서버가 받은 시각(`capturedAt`), 평가 시각.

**시장 운영 중**

| 업무 | 기준 |
| --- | --- |
| 주문·환전 실행 | `effectiveAt`과 `capturedAt` 모두 60초 이내 |
| 주문·환전 견적 | 둘 다 300초 이내 |
| 표시·평가 | 둘 다 7,200초 이내(기존 설정값) |

같은 시세를 다시 받으면 저장하지 않는다. 그래서 나이는 계속 늘고 유효기간이 연장되지 않는다. 가격이 같아도 시세 시각이 새로우면 새 관측으로 저장한다.

**휴장** (New York 시각, 서머타임 자동 반영)

- 매주 금 17:00 → 일 20:00. Tiingo 문서의 운영시간이다.
- 12/24와 12/31 16:00 → 다음 날 20:00. Tiingo는 휴일을 문서로 제공하지 않는다. 16:00은 2026-12-24의 마지막 시세(21:00:00Z)로 정했다. 12/31은 이를 준용한 값이며 **실제로 확인하지 않았다**.
- 겹치거나 이어진 휴장은 하나로 합친다.
- 휴장 중에는 마감 직전 15분 안의 시세를 나이와 상관없이 쓴다. 크립토 거래와 환전은 정상이다. 그보다 먼저 끊긴 값은 마감환율이 아니다(`fx_closing_rate_stale`).
- 재개 후 새 시세가 없으면 마감환율을 15분까지만 쓴다.
- 목록에 없는 휴장은 추측하지 않고 장애로 처리한다.

## 4. 장애와 복구

| 상황 | 동작 |
| --- | --- |
| 새 시세가 60초~15분 없음 | 기준을 넘은 업무만 거절한다. 공급처는 바꾸지 않는다 |
| 운영시간 기준 15분 넘게 없음 | 장애(`fx_source_outage`). 백업으로 전환한다 |
| 백업이 마지막 Tiingo와 너무 다름 | 환전 20bps, 그 밖의 업무 200bps를 넘으면 쓰지 않는다(`backup_rate_deviation_exceeded`) |
| 쓸 백업이 없음 | 주문·환전은 거절한다. 표시·평가는 7,200초까지 마지막 Tiingo를 쓴다 |
| 복구 | 서로 1% 이내이고 60초 이내인 새 시세 3건을 확인한 뒤 저장한다(10초 간격) |

- **15분:** 30회 연속으로 새 시세가 없는 시간이다. 일시 장애로 공급처가 오가지 않게 한다.
- **20bps:** 기본 환전 수수료 0.1%의 왕복 비용이다. 전환 전에 사고 전환 후에 팔아도 두 공급처의 차이로 이익을 낼 수 없다. 환전 수수료를 0.1%보다 낮추면 이 값도 같이 낮춰야 한다. 고시환율은 하루 한 번이라 이 범위를 자주 벗어난다. 그때 환전이 멈추는 것은 의도한 동작이다.
- **200bps:** 통화를 바꾸지 않는 업무의 이상값 차단선이다.
- 마지막 Tiingo가 운영시간 기준 72시간보다 오래되면 편차의 비교 기준으로 쓰지 않는다.
- 공급처 결정은 저장된 행과 시각만으로 한다. 이용자나 요청마다 달라지지 않는다. 확정된 거래는 다시 계산하지 않는다.
- 직전 값보다 3% 넘게 움직인 시세도 3건을 확인한 뒤 받는다. 진짜 급변은 약 20~30초 뒤 반영된다.

## 5. 호출과 저장

- 한 서버만 수집한다(Redis lease 45초). Redis 장애 시에는 서버마다 수집한다. 중복 조회는 무해하지만 환율이 없으면 주문이 멈추기 때문이다.
- 운영 중 최대 2,880건/일, 시간당 120건. 휴장 직후 90분은 5분 간격, 이후 0건이다. 마감환율이 없을 때만 30분마다 시도한다.
- 429는 `Retry-After`(최소 60초), 401·403·404는 10분, 그 밖의 실패는 10초부터 최대 2분까지 늘려 기다린다. `Retry-After`는 최대 15분으로 제한한다.
- 주문·환전은 저장된 환율을 쓴다. 쓸 환율이 없을 때만 거래 트랜잭션 밖에서 한 번 조회하며, 동시 요청은 한 호출을 나누고 최소 10초 간격을 둔다.
- 저장은 많아야 하루 2,880행이다. 1년치에 가까운 768,461행에서 테이블과 인덱스가 273MB였고, 최신 Tiingo 조회는 0.06ms, 장애 중 백업 조회는 2.7ms였다. 스키마와 인덱스는 바꾸지 않았다.
- 미국주식 Tiingo와 토큰만 공유한다. 스위치, 호출 예산, lease, 실패 상태는 따로다.

## 6. 과거 시점 (시즌 정산, 선물 환율 고정, 랭킹 자격)

- 그 시각까지 **서버가 받아 둔** 행만 쓴다. 종료 후 받은 값은 제외한다.
- 그 시각에 Tiingo가 유효했으면 Tiingo, 아니면 당시 유효한 고시, 아니면 더 최근 값을 쓴다.
- Tiingo 행이 없던 시점은 도입 전 우선순위 그대로다. 과거 결과는 바뀌지 않는다.
- 이 규칙은 스위치와 무관하다. 롤백해도 이미 지난 시점의 값은 바뀌지 않는다.
- 스위치를 꺼도 도입 전과 달라지는 점이 하나 있다. 시즌 정산이 종료 후 받은 고시를 쓰지 않는다. 전에는 09:00에 끝난 시즌이 11:00에 나온 당일 고시로 정산될 수 있었다. 선물과 랭킹 자격은 원래 이 규칙이었다.

## 7. 진단

관리자 진단(`FX_RATE_UNAVAILABLE` 등의 evidence)에 다음이 추가된다. 일반 사용자 응답에는 나오지 않는다.

- `providerCandidates[]`: 공급처별 제외 이유, `ageSeconds`(받은 뒤), `sourceAgeSeconds`(시세가 만들어진 뒤)
- `fxMarket`: 운영/휴장과 마감·재개 시각
- `fxCollection`: 마지막 성공·실패, 실패 코드·분류·원인, 다음 시도 시각, 현재 공급처, 마지막 전환과 이유

| 이유 | 뜻 |
| --- | --- |
| `captured_at_stale`, `effective_at_stale` | 받은 시각 또는 시세 시각이 업무 기준을 넘음 |
| `fx_source_outage` | 운영 중인데 15분 넘게 새 시세가 없음 |
| `fx_closing_rate_stale` | 마감 직전 시세가 없어 마감환율이 아님 |
| `notice_outdated` | 최근 영업일의 고시가 아님 |
| `backup_rate_deviation_exceeded` | 백업이 마지막 Tiingo와 너무 다름 |
| `backup_not_needed` | Tiingo가 유효해 백업을 보지 않음 |
| `provider_missing` | 저장된 행이 없음 |

- 전송 실패는 `dns`, `connection_refused`, `connection_reset`, `timeout`, `tls`, `socket`, `redirect`로 나누고 Node 오류 코드(`ENOTFOUND` 등)를 함께 남긴다. HTTP 오류는 상태 코드를 남긴다. URL, 키, 응답 본문은 남기지 않는다.
- `GET /readiness`의 `usdKrw`에서도 같은 수집 상태를 본다(환율 값 없음). 서버 메모리의 값이라 재시작하면 비고, 여러 서버면 수집하지 않는 서버는 `standby`다.
- Tiingo 로그는 첫 실패, 이후 실패 30회마다, 복구, 공급처 전환 때만 남는다. 수출입은행 실패는 원인이 바뀌거나 10분이 지났을 때만 남는다.

## 8. API

`GET /api/v1/fx/rates/current`에 선택 필드가 추가된다(스위치가 켜졌을 때만).

```json
"market": { "state": "closed", "usingClosingRate": true, "reopensAt": "2026-12-28T01:00:00.000Z" }
```

`validUntil`은 마감환율이면 재개 15분 뒤, 백업이면 300초 뒤다. 기존 필드의 형식은 그대로여서 이전 앱도 동작한다.

## 9. 활성화와 롤백

1. 배포한다. 스위치가 없으면 도입 전과 같다.
2. 외환시장 운영시간에 실제 갱신 간격을 확인한다. 가격과 토큰은 출력하지 않는다.
   `TIINGO_LIVE_SMOKE=1 TIINGO_API_TOKEN=... TIINGO_FX_SMOKE_READS=10 pnpm smoke:tiingo-fx`
   `PASS`면 켠다. `maxAgeSeconds`가 60을 자주 넘으면 그동안 주문·환전 실행이 거절되므로 먼저 확인한다.
3. Render 환경변수를 확인한 뒤 `TIINGO_FX_ENABLED=true`를 넣는다. `TIINGO_API_TOKEN`이 없거나 값이 잘못되면 서버가 시작하지 않는다.
   함께 필요한 값: `PROVIDER_INGESTION_ENABLED=true`, 백업용 `KOREA_EXIM_EXCHANGE_ENABLED=true`와 인증키, `SCHEDULER_PROVIDER_FX_ENABLED=true`.
4. `/readiness`의 `usdKrw.activeSource`가 `tiingo_fx_usdkrw`인지, `collector`가 `owner`인 서버가 있는지 본다.
5. 롤백은 `TIINGO_FX_ENABLED=false`다. 저장된 Tiingo 행은 지우지 않는다. 지난 거래와 정산이 참조한다.

## 10. 검증 명령

- 단위: `pnpm exec jest src/providers/usd-krw src/providers/tiingo/tiingo-fx src/providers/provider-transport src/providers/korea-exim`
- PostgreSQL: `NODE_ENV=test USD_KRW_RATE_DB_INTEGRATION=1 DATABASE_URL=<로컬 *_test> pnpm exec tsx scripts/usd-krw-rate-integration.ts`. 자체 DB를 만들고 지우며, DB와 앱의 시각을 함께 옮겨 운영·휴장·장애·재개를 언제든 재현한다.
