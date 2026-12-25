# 일반모드 시즌 — 정책·API·운영 계약

2026-12-25 도입(코드만). **운영에는 아직 시즌이 없다.** 승인된 시즌이 하나도 없으면 일반모드는 도입 전과 똑같이 동작한다.
시즌모드(`seasons`, `/api/v1/seasons`, `/api/v1/ranking`)와는 테이블·상태·랭킹·정산이 모두 다르다. 이 문서의 "시즌"은 별도 설명이 없으면 일반모드 시즌이다.

## 1. 의도

- 일반모드의 장기 투자 경험은 유지하고, 그 위에 3개월 단위 경쟁을 얹는다.
- 시즌이 끝나도 계정·자산·전체 투자 기록은 이어진다. 개인 투자 성과(투자원금 대비)와 시즌 경쟁 성과(시즌 기준금 대비)는 다른 값이다.
- 이어가기와 초기화는 사용자가 고른다. 동의 없는 초기화는 없다.
- 시즌당 1회 무료 초기화로 다시 도전할 수 있고, 실패에 대한 추가 벌칙은 없다.
- 순위에 외부 자금이 섞이지 않도록 광고 자금 추가는 시즌 도입과 함께 끝난다.
- 코드 배포와 시즌 오픈은 별개의 운영 작업이다.

## 2. 상태

`general_seasons.status`

| 상태 | 뜻 | 사용자 화면 |
|---|---|---|
| (행 없음)·`draft`·`canceled` | 시스템 비활성 | 도입 전 일반모드 그대로 |
| `scheduled` | 운영 승인 완료, 시작 전 | 선택 기간이면 이어가기·초기화 선택 |
| `active` | 진행 중 | 랭킹·티어·무료 초기화 |
| `ended` | 종료, 정산 전 | 최종 결과 집계 중 |
| `settled` | 정산 완료 | 지난 시즌 결과 |

- **`draft`는 날짜가 지나도 시작되지 않는다.** 승인은 운영 CLI의 `approve`뿐이고, 승인 기록(`approved_at`) 없는 활성화는 DB CHECK가 막는다. 별도 환경변수는 없다.
- 승인된 시즌은 배포 없이 시작 시각에 시작된다. worker가 늦어도 판정은 시각으로 한다: `scheduled`이고 `now ≥ start_at`이면 진행 중, `now ≥ end_at`이면 종료로 본다.
- 시작 시각은 포함, 종료 시각은 제외(`[start_at, end_at)`). DB는 UTC, 화면은 KST. 화면의 종료일은 종료 시각 직전 날짜다.
- 다음 시즌은 자동 생성되지 않는다. 승인된 다음 시즌이 없으면 종료된 시즌만 정산되고 일반모드는 랭킹 없이 계속된다.
- 동시에 두 시즌이 활성일 수 없다(`active` partial unique, 기간 겹침 `EXCLUDE`). 시즌모드 시즌과는 서로 검사하지 않는다.

계획된 첫 정식 시즌은 2027-01-02 00:00 KST ~ 2027-04-01 00:00 KST(제외), 이후 분기 단위다. **일정은 운영 입력값이며 코드에 넣지 않는다.**

## 3. 참가와 시즌 기준금

일반계정은 자동 참가한다. 참가 신청, 시즌별 계정 생성, 계정 목록 추가는 없다. 초보모드·시즌모드 계정은 어떤 단계에도 포함되지 않는다.

`general_season_entries`가 (시즌, 계정)당 한 행으로 기준금을 갖는다.

| 경우 | `baseline_reason` | 기준금 |
|---|---|---|
| 시작 전부터 있던 계정, 이어가기 | `season_start` | 시작 경계 시점 T의 총자산 |
| 전환 시 초기화 선택 | `transition_reset` | 초기화 직후 10,000,000원 |
| 시즌 중 만든 계정 | `account_opened` | 10,000,000원(개설 시각) |
| 시즌 중 무료 초기화 | `season_reset` | 초기화 직후 10,000,000원 |

- 기준금은 서버가 확정한다. 접속·첫 거래 시점으로 잡지 않으며, 미접속 계정도 같은 배치가 처리한다.
- 기준금이 0 이하이면 순위에서 빠진다. 계정과 거래는 그대로이고 무료 초기화로 다시 들어온다.
- 평가 불가(가격·환율·Mark 없음)는 0이 아니다. 기준금을 만들지 않고 재시도하며, 초기 자본으로 대신하지 않는다.

### 경계 시점 T의 총자산

늦게 처리해도 T의 값이어야 하므로 현재 잔고를 쓰지 않는다. 계정 잠금 아래, T+60초 이후에 재구성한다.

- 현금: 현재 잔고 − `occurred_at ≥ T`인 원장
- 현물: 현재 수량 − `executed_at ≥ T`인 체결
- 선물: T에 열려 있던 포지션의 T 직전 마지막 체결 상태(수량·평균 진입가)
- 가격: 같은 T는 모든 계정이 `general_season_boundary_prices`에 고정된 같은 값을 쓴다. 한 번 고정하면 바뀌지 않는다. 고정 순서는 ① 실시간 평가 정책을 T 시점에 적용한 값(T 이후 행 제외) ② 정산용 "T 이전 최신" 값 ③ 운영자 `pin-price`. 선물 Mark는 T 이전 5초 이내, 없으면 60초 이내다.

종료 시즌의 최종 총자산과 다음 시즌의 기준금은 같은 T, 같은 계산이라 이어가기 계정에서 항상 같다.

## 4. 수익률

- **개인 수익률**(기존 그대로) = (총자산 − 누적 투자원금) ÷ 누적 투자원금 × 100. 이어가면 시즌이 바뀌어도 이어진다. 초기화하면 원금 1,000만 원, 0%부터다.
- **시즌 수익률** = (총자산 − 시즌 기준금) ÷ 시즌 기준금 × 100. 이어가기·초기화 모두 0%에서 시작한다. 화면에서는 항상 "시즌 수익률"로 쓴다.
- 새 TWR 체계는 없다. 기존 내부 TWR 기록과 무결성 검사는 그대로 유지한다.

## 5. 랭킹과 티어

- 정렬: 시즌 수익률 ↓ → 최대낙폭 ↑ → 체결 수 ↑ → 현재 수익률 도달 시각 ↑ → userId → entry id. 시즌모드의 `compareRankingRows`를 그대로 쓴다. 최대낙폭·체결 수·도달 시각은 현재 기준금 이후만 센다. 초기화하면 함께 초기화된다.
- 티어: 시즌모드의 `assignRankingTier`(마스터~브론즈, 동일 비율·올림 규칙)를 그대로 쓰고 모수는 일반 시즌의 순위 대상자 수다.
- 순위 대상: 기준금 > 0, 일반계정 `active`, 사용자 `active`, 운영자 제외 아님. 최소 거래·회전율·보유 기간 조건은 없다. 초기화한 사용자도 불이익 없이 순위에 든다.
- 갱신은 약 5분마다. 조회 API는 저장된 결과만 읽는다. 지금 평가할 수 없는 계정은 마지막으로 확인된 평가값을 유지한다.
- 첫 순위는 시작 경계 기준금이 모두 확정된 뒤(늦어도 시작 15분 후) 나온다.
- 5시간보다 짧은 시즌(개발시즌)은 갱신 간격이 `max(30초, 기간 ÷ 60)`, 첫 순위 대기가 `max(2분, 기간 ÷ 10)`으로 줄어든다. 정식 시즌에는 영향이 없다.

## 6. 시즌 전환 선택

- 선택 기간은 `[choice_opens_at, start_at)`. 시즌마다 운영자가 정한다. 기간 안에서는 몇 번이든 바꿀 수 있고 마지막 값이 적용된다. 기본값(행 없음)은 **이어가기**다.
- 첫 시즌에도 같은 기간이 있다. 이미 받은 광고 보상은 원금과 원장에 그대로 남는다.
- 계정마다 한 트랜잭션에서: 종료 시즌 최종 총자산 확정 → (초기화 선택 시) 초기화 → 새 시즌 기준금 확정.
- 이어가기는 아무것도 바꾸지 않는다. 현금·보유·평균단가·선물 포지션·증거금·미체결 주문·예약·감시·투자원금·개인 수익률·기록이 그대로다. 주문의 기존 유효기간 정책도 그대로다. 추가 지급은 없다.
- 초기화는 7절과 같은 정리이며 무료 초기화 1회와 별개다. 시작 직후부터 처리 완료 전(보통 몇 분) 사이에 한 거래도 함께 정리된다. 초기화 선택 계정을 먼저 처리한다.
- 대상 시즌이 이미 끝난 뒤에야 처리되는 경우(장기 장애) 초기화 선택은 실행하지 않고 이어가기로 확정한다.

## 7. 초기화

무료 초기화와 전환 초기화는 같은 처리다. 한 트랜잭션(계정 행 잠금)에서 전부 성공하거나 전부 취소된다.

1. 미체결 지정가·LOC·조건주문·선물 진입·익절·손절·진입 계획을 `account_reset` 사유로 취소하고 예약을 해제한다.
2. 선물 포지션을 종료 상태로 바꾼다. **체결·청산·손익 행은 만들지 않는다.**
3. 현물 보유 수량과 실현손익 집계를 0으로 맞춘다. 매도 체결은 만들지 않는다.
4. 열려 있는 견적을 취소해 초기화 전 견적으로 새 자산을 쓰지 못하게 한다.
5. 남은 것이 없는지 기존 차단 검사로 다시 확인한다.
6. `general_account_resets` 행(출처, 시즌, 초기화 전 지갑·보유·포지션, 취소 목록)을 남기고 지갑별 `account_reset` 원장 1건으로 증권 KRW 10,000,000원, 나머지 0으로 옮긴다.
7. 새 성과 구간 원점 snapshot과 시즌 기준금 10,000,000원을 기록한다.

- `initial_grant`를 추가하지 않고 계정을 다시 만들지 않는다. 과거 주문·체결·원장·종료된 시즌 결과는 그대로다.
- 휴장이나 시세 없음은 초기화를 막지 않는다. 종료 구간의 평가 총자산은 알 수 없으면 NULL로 남기고 추정하지 않는다.
- 무료 초기화는 (계정, 시즌)당 1회이며 partial unique index가 강제한다. 횟수는 성공한 초기화 행으로만 센다. 실패하면 차감되지 않는다. 다음 시즌에는 새로 1회, 이월은 없다.
- 요청에는 `seasonId`가 들어간다. 시즌이 바뀐 뒤 늦게 도착한 요청이 새 시즌의 1회를 쓰지 않는다.
- 평가 불가로 운영자가 제외했던 계정도 초기화하면 기준금이 1,000만 원으로 확정되므로 다시 순위에 든다.
- 초기화와 동시에 들어와 계정 잠금을 기다리던 견적 없는 주문(예: 지정가)은 초기화가 끝난 뒤의 새 주문으로 처리된다. 새 자산 안에서 다시 검증되므로 이전 자산을 쓰지 않는다.
- 전환 처리가 끝나지 않은 계정, 시즌이 없는 기간, 종료된 시즌에서는 할 수 없다.
- 유료 초기화는 없다. 추가하려면 `GeneralAccountResetSource`에 값을 더하고 같은 처리(`GeneralSeasonResetWriter`)를 부르면 된다.

## 8. 광고 자금과 광고 초기화의 종료

첫 승인 시즌이 시작된 순간부터 일반계정의 광고 자금 500만 원과 광고 기반 초기화는 끝난다. 시즌 사이 공백에도 다시 열리지 않는다.

- 자금·초기화 요청: 계정 잠금 안에서 확인해 409 `AD_REWARD_CLOSED_FOR_SEASON`(최종 거절). 이미 지급·초기화된 요청의 재시도는 처음 응답을 그대로 돌려준다.
- 광고 세션: 시작 30분 전부터 새로 만들지 않는다(세션 유효 시간만큼). 그래도 시작 뒤에 확인된 광고는 지급하지 않는다. 시작 뒤 지급은 시즌 성과로 섞이기 때문이다. 광고 기록은 남는다.
- 자격 조회는 `enabled: false`로 답한다. 구버전 앱은 "광고 기능 준비 중"으로 표시하고 버튼을 막는다.
- 배너 광고, Meta SDK, 광고 동의 관리는 그대로다. 첫 시즌 전까지는 모두 기존과 같다.

## 9. 종료와 정산

1. `now ≥ end_at`: 종료. 순위 갱신을 멈춘다.
2. T+60초부터 계정별로 최종 총자산, 최대낙폭, 체결 수를 확정한다. 이후 거래와 시세는 영향을 주지 않는다.
3. 모든 참가 계정이 확정(또는 운영자 제외)되면 한 트랜잭션에서 최종 순위·티어·손익·수익률을 쓰고 `settled`로 바꾼다. 확정된 행은 DB trigger가 수정을 막는다.

- 모든 단계는 재실행할 수 있다. 채워진 값은 다시 계산하지 않는다.
- 한 계정이라도 평가할 수 없으면 정산은 기다린다. 틀린 값으로 확정하지 않는다. `status`가 원인을 보여 주며 `pin-price` 또는 `exclude-entry`로 푼다.
- 기준금 0 이하·정지 계정은 순위 없이 결과만 남는다.
- 거래 전체를 멈추지 않는다. 종료 경계와 겹친 거래는 `executed_at`으로 나뉜다.
- 회원이 탈퇴하면 그 회원의 참가 행과 결과만 지운다. 다른 회원의 확정 순위와 저장된 순위 대상자 수(`ranked_count`)는 바뀌지 않는다.

## 10. API

모두 로그인 필요, 봉투는 `success/data`, 금액·비율은 문자열, 시각은 UTC ISO.

### `GET /api/v1/general-seasons/current`

```jsonc
{
  "state": "inactive | upcoming | active | settling",
  "season": { "id", "name", "status", "startAt", "endAt" } | null,   // upcoming이면 그 시즌
  "next": {                                                         // 선택할 수 있는 다음 시즌
    "season": { ... }, "choiceOpensAt", "choiceClosesAt",
    "choiceOpen": true, "choice": "carry_over | reset", "chosenAt": null
  } | null,
  "me": {                                                           // 일반계정이 있을 때
    "state": "ranked | unranked | preparing",
    "reason": null, "entryId", "baselineKrw", "baselineAt", "baselineReason",
    "totalAssetKrw", "pnlKrw", "returnRate", "rank", "participantCount", "tier", "valuedAt"
  } | null,
  "reset": { "limit": 1, "used": 0, "remaining": 1, "available": true, "reason": null, "targetKrwBalance" } | null,
  "adFundingClosed": true
}
```

- `inactive`: 승인된 시즌이 없다. 앱은 도입 전 화면을 그대로 보여 준다.
- `season.status`: `upcoming | active | ended | settled`. 저장된 상태가 아니라 시각으로 판정한 값이다.
- `me.reason`: 준비 중이면 `BASELINE_PENDING`(시작 기준금 확정 전), `RANKING_PENDING`(첫 순위·초기화 직후 다음 갱신 전), `SEASON_SETTLING`(종료 후 정산 전). 순위에서 빠졌으면 `EXCLUDED`(평가 불가로 운영자 제외), `BASELINE_NOT_POSITIVE`, `TRADING_ACCOUNT_NOT_ACTIVE`.
- `reset`은 시즌이 진행 중일 때만 있다. 종료·정산 중이거나 시즌이 없으면 `null`이다.
- `settling`: 종료됐고 정산 전이며 이어지는 시즌이 없다. 다음 시즌이 바로 시작됐으면 `active`가 우선한다.
- `reset.reason`: `SEASON_NOT_ACTIVE`, `TRANSITION_PENDING`, `RESET_ALREADY_USED`, `TRADING_ACCOUNT_NOT_ACTIVE`.

### `GET /api/v1/general-seasons/ranking`

`/api/v1/ranking`과 같은 쿼리(`scope`, `limit`, `offset`, `anchor=me`, `rankType`, `rankingDate`, `capturedAt`, `seasonId`)와 같은 응답 모양이다. `seasonParticipantId`는 entry id다. 진행 중에는 최신 갱신분만 있으므로 다른 `capturedAt`은 409 `RANKING_SNAPSHOT_CHANGED`다. 종료 후 정산 전에는 `state: "unavailable"`, `reason: "SEASON_SETTLING"`이다(진행 중 값과 최종 값이 섞인 순위를 보여 주지 않는다). 개인정보는 기존 랭킹과 같은 필드만 준다.

### `GET /api/v1/general-seasons/results`

본인의 정산 완료 시즌 결과를 최신순으로 준다(최대 100). 정산 전 시즌은 넣지 않는다.

### `GET /api/v1/general-seasons/users/:userId/summary`

랭킹 행을 눌렀을 때의 시즌 요약. `/users/:userId/season-summary`와 같은 모양이고 `portfolio`는 항상 `null`이다. 일반계정의 보유·거래 내역은 공개하지 않는다.

### `PUT /api/v1/general-seasons/:seasonId/choice`

`{ "choice": "carry_over" | "reset" }`. 응답 `data`는 `/current`의 `next`와 같다. 선택 기간이 아니면 409 `GENERAL_SEASON_CHOICE_CLOSED`.

### `POST /api/v1/trading-accounts/:accountId/season-reset`

`{ "seasonId", "idempotencyKey" }`. 응답 `data`는 `tradingAccountId, duplicate, resetId, seasonId, sequence, resetAt, totalAssetKrw, remaining`. 같은 키의 재시도는 처음 결과를 `duplicate: true`로 준다. 다른 사용자의 계정은 404 `TRADING_ACCOUNT_NOT_FOUND`.

### 오류 코드

| 코드 | HTTP | 뜻 |
|---|---|---|
| `GENERAL_SEASON_INVALID_REQUEST` | 400 | `choice`, `seasonId`, `idempotencyKey` 형식 오류 |
| `GENERAL_ACCOUNT_NOT_FOUND` | 404 | 선택을 저장할 일반계정이 없다 |
| `GENERAL_SEASON_NOT_FOUND` | 404 | 없거나 아직 승인되지 않은 시즌 |
| `GENERAL_SEASON_CHOICE_CLOSED` | 409 | 선택 기간이 아니다 |
| `GENERAL_SEASON_RESET_UNAVAILABLE` | 409 | `details.reason`: `SEASON_NOT_ACTIVE`, `TRANSITION_PENDING`, `TRADING_ACCOUNT_NOT_ACTIVE`, `GENERAL_ACCOUNT_ONLY` |
| `GENERAL_SEASON_RESET_ALREADY_USED` | 409 | 이번 시즌 1회를 이미 썼다 |
| `IDEMPOTENCY_CONFLICT` | 409 | 같은 키를 다른 시즌의 요청에 썼다 |
| `AD_REWARD_CLOSED_FOR_SEASON` | 409 | 시즌 도입으로 광고 자금·광고 초기화가 끝났다 |

## 11. 앱 화면

- 화면은 `/current` 하나로 갈린다. `active`·`settling`이면 일반계정의 세 번째 탭이 **리그**(랭킹 | 커뮤니티)가 되고, 그 밖에는 기존 **커뮤니티**다. 시즌모드·초보모드 계정은 이 API를 부르지 않는다.
- 랭킹 화면은 시즌모드 화면과 같은 컴포넌트다. 데이터 출처와 캐시 키만 다르다. 참가, 최종 순위 자격, 순위 안내, 보상 관련 표시는 일반모드에 없다.
- 홈: 총자산 아래 시즌 한 줄(이름·기간·순위·시즌 수익률), 총자산 옆 티어. 헤더의 "보상"은 첫 시즌 시작부터 "초기화"로 바뀌고 시즌 사이에는 "가이드"만 남는다.
- 다음 시즌 선택은 홈의 한 줄로만 안내한다. 자동으로 뜨는 창은 없다.
- 지난 시즌 결과는 랭킹 헤더의 "지난 시즌"과 MY › 전적의 "일반모드"에서 같은 목록으로 본다.
- 앱이 켜진 채 시즌이 바뀌어도 재시작이 필요 없다. 평소 60초, 시작·종료 전후와 집계 중에는 15초, 승인된 시즌이 없으면 10분마다 `/current`를 다시 읽고, 앱 복귀 때도 바로 읽는다. 서버가 계정을 초기화했으면 자산·주문 캐시를, 시즌이나 상태가 바뀌었으면 랭킹·결과 캐시를 새로 읽는다.

## 12. 자동 실행

`GeneralSeasonWorker`가 30초마다 한 번 확인한다. 승인된 시즌이 없으면 읽기 1회로 끝난다. 여러 서버에서는 `ops_job_locks`로 하나만 실행한다. 시즌모드 스케줄러 플래그와 무관하다. 작업 기록은 `ops_job_runs`의 `general_season_cycle`에 남는다.

## 13. 운영 CLI

`backend/`에서 `pnpm ops:general-season -- <동작>`. 기본은 읽기 전용 계획이다. 적용에는 `--apply --actor <운영자 user id> --confirm <host>:<port>/<db>/<season id>`가 필요하고 운영 감사 기록이 남는다.

| 동작 | 내용 |
|---|---|
| `status` | 시즌별 상태, 처리 대기 계정, 평가 불가 자산, 다음 시즌 유무 |
| `prepare` | `draft` 생성. `--id --name --start-at --end-at [--choice-opens-at]`. 선택 시작을 생략하면 시즌 시작 14일 전 |
| `approve` | `draft → scheduled`. 시작 10분 이상 전이어야 한다 |
| `reschedule` | 시작 전 이름·기간·선택 기간 변경 |
| `cancel` | 시작 전 취소 |
| `pin-price` | 경계 시점 가격 수동 고정. `--boundary-at --kind asset\|futures_mark\|usd_krw --ref --price --effective-at --source` |
| `exclude-entry` | 평가 불가 계정을 해당 시즌에서 제외. `--account --reason` |

### 정식 시즌 오픈

1. 이 변경의 backend(migration 포함)를 먼저 배포하고, 새 앱을 배포한다.
2. `prepare` → `status`로 확인 → `approve`. 이때부터 앱에 시작 전 안내가 나온다.
3. 회원 안내를 준비한다. 앱 공지사항 "일반모드의 보상과 계정 초기화" 문단(`frontend/src/features/notice/notices.ts`)은 광고 초기화 기준이라 첫 시즌부터 맞지 않는다. 그때의 앱 버전에서 고치거나 관리자 공지로 알린다. 오픈 전에 미리 고치면 시즌을 예고하게 되므로 도입 시점에는 바꾸지 않았다.
4. 선택 기간, 시작, 랭킹은 자동이다. 시작 뒤 `status`로 대기 계정 0을 확인한다.
5. 다음 시즌은 현재 시즌의 선택 기간 전에 같은 방법으로 승인한다. 승인하지 않으면 시즌만 정산된다.

### 개발시즌

`pnpm dev:general-season`은 loopback의 개발·테스트 DB에서만 동작한다. 몇 분짜리 시즌을 연속으로 만들 수 있다: `--minutes 10 --seasons 3 --lead 2 --choice 1`(`--minutes`는 3 이상). `status`로 상태를 보고 `cleanup`으로 정리한다. `cleanup`은 이 명령이 만든 시즌(`dev_gs_*`)만 지우고, 초기화 기록이 걸린 시즌은 기록을 남기기 위해 `canceled`로 바꾼다.
