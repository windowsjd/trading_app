# 일반 시즌 생성·시작 운영 절차 (2026-11-30, current)

> 여기의 "일반 시즌"은 **시즌모드**의 정규 시즌(launch가 아닌 `seasons` 행)이다. 일반모드 시즌(`general_seasons`)은 다른 기능이며 [general-season-contract.md](general-season-contract.md) §13을 본다.

두 번째 `season0`부터 쓰는 **일반 시즌**(launch 아님) 준비 절차다. 코드: `src/seasons/scheduled-season.operations.ts`,
CLI `scripts/launch-season.ts`의 `prepare-season` / `reschedule-season` 동작, 실제 PostgreSQL 검증
`scripts/season-schedule-integration.ts`(`pnpm run integration:season-schedule`, CI core-account 작업의 별도 DB 단계).

**운영 DB에 시즌을 만들거나 시작하는 것은 이 문서의 apply 단계이며 매번 별도 승인이 필요하다.** dry run은 READ ONLY다.

> **2026-12-30부터 새 시즌의 최종 순위 자격은 3종목 × 각 시작 자산의 5% 투자다**
> ([season-final-ranking-eligibility.md](season-final-ranking-eligibility.md) §0). `prepare-season`은
> `--min-turnover-ratio` 대신 `--min-investment-ratio 0.05`를 받고 `--min-traded-instruments`는 3으로 준다. 예:
> `--min-traded-instruments 3 --min-investment-ratio 0.05`. 이 값으로 만든 시즌부터 선물 실배율 상한 5배도
> 적용된다([futures-api-contract.md](futures-api-contract.md)). 4~6절은 2026-11-30 시즌을 만들 때의 이력이며
> 그 시즌은 옛 기준(5종목 + 300%)을 그대로 유지한다.

## 1. 왜 launch 경로가 아닌가

- 첫 출시용 `prepare/arm` 경로(`launch-season0-operations.md`)는 **개발 시즌 `sea_2026_s1`을 같은 트랜잭션에서 중지하며 넘기는
  전환** 전용이다. DB CHECK `seasons_launch_policy_v2_check`가 launch 행(`launch_kind` test/release)에 정확히 504시간(21일),
  이름 `season0`, 10,000,000원, 자격 기준(새 행은 3종목·5%, 옛 행은 5종목·3배)을 강제하고, 활성화는 개발 시즌의 `tradingCutoffAt`이 시작 시각과 같아야 한다.
  개발 시즌은 2026-10-24 출시 때 이미 중지(`suspended_at`)되어 이 전환을 다시 할 수 없다.
- 그래서 이후 시즌은 `launch_kind = NULL`인 **일반 시즌**으로 만든다. CHECK의 일반 분기에는 기간 제한이 없고, 기존 lifecycle
  작업이 `upcoming → active`(시작 시각, 분당 tick) → `ended`(종료 시각) 전환을 이미 지원한다. 참가·초기 지급·랭킹·정산·최종 결과는
  모두 시즌 ID 기준 기존 경로 그대로다. **DB 스키마·마이그레이션·API·정산/랭킹 산식은 바꾸지 않았다.**
- `displayBadge`(beta)는 기존 정책대로 launch 행에만 붙는다. 일반 시즌에는 붙지 않는다(이름이 같아도).

## 2. 날짜 규칙 (Asia/Seoul)

- `--first-day-kst`와 `--last-day-kst`는 앱에 표시할 양끝 운영일이다. `--end-at` 생략 시 기존 방식대로 마지막 운영일 다음 날
  00:00 KST를 종료 경계로 계산한다.
- **설계 의도**는 2026-12-14 **06:00 KST**처럼 확정된 오전 6시 종료를 정확히 저장하는 것이다. `prepare-season`과
  `reschedule-season`의 `--end-at`이 지정되면 그 시각을 배타적 경계로 저장한다. `endAt - 1ms`의 KST 날짜가
  `--last-day-kst`와 같아야 한다. 거래는 `now < endAt`까지만 허용된다.
- `--start-at`과 `--end-at`은 `Z` 또는 명시적 오프셋이 있는 ISO 시각을 받는다. 시작의 KST 날짜는 `--first-day-kst`와
  같아야 하며, 종료는 시작보다 뒤여야 한다. DB 시각 기준으로 시작이 미래여야 한다. 이번 적용을 11월 30일 23:00 KST 전에
  안전하게 완료할 수 없으면 중단한다.
- DB 세션은 UTC여야 한다(`seasonDatabaseNow`가 확인). 저장은 UTC instant, 앱은 고정 KST 포맷터로 표시한다.
- 앱 홈 상단 표시(`2026.11.30 ~ 2026.12.14`) = `startAt`의 KST 날짜 ~ (`endAt − 1ms`)의 KST 날짜. plan의
  `schedule.appDisplay`가 같은 규칙으로 미리 보여 준다.

## 3. 검증(코드가 거부하는 것)

새 ID(형식 3–64자, 개발 시즌 ID 불가, 기존 시즌·기존 감사 기록에 없는 ID), 이름 1–40자, 초기자본 양수, 최소 종목 ≥ 1,
종목별 최소 투자 비율 > 0(소수 4자리), 수수료 원본 시즌 존재(수수료는 **입력하지 않고 복사**), 시작이 승인된 첫날·미래,
마지막날 ≥ 첫날, 366일 이하, armed launch 없음, **중지되지 않은 upcoming/active 시즌과 기간이 겹치지 않음**(개발 시즌 포함).
같은 계획의 재적용·동시 적용은 공통 advisory lock + plan 지문으로 하나만 성공한다. 일반 사용자 API에는 생성 경로가 없다
(CLI + active admin/operator ID 필요). 시즌 생성은 아무에게도 자금을 주지 않는다(참가 시 1회 지급).

`reschedule-season`: 이 도구로 만든(감사 `launch_season.prepare-season`) upcoming 일반 시즌만, 원래 시작 전,
참가·랭킹·보상 등 활동 0건일 때만 시작/종료를 옮긴다. 이름·자본·수수료·자격은 그대로.

## 4. 2026-11-30 시즌 설정 (사용자 확정, 이력)

| 항목 | 값 |
| --- | --- |
| 시즌 ID | `sea_2026_s0_20261130` |
| 이름 | `season0` |
| 운영 기간 | 2026.11.30 ~ 2026.12.14 KST |
| 시작 | 2026-11-30 23:00 KST = `2026-11-30T14:00:00Z` |
| 종료 경계 | 2026-12-14 06:00 KST = `2026-12-13T21:00:00Z` |
| 유형 | 일반 시즌 (`launchKind = null`) |
| 초기 가상자본 | 10,000,000 KRW |
| 최종 랭킹 자격 | 서로 다른 5종목 AND 인정 거래대금 300% (`--min-turnover-ratio 3`) |
| 수수료 | 정산 완료된 `sea_2026_s0_20261114`의 거래·환전 수수료를 복사 |

## 5. 명령 (backend/에서)

운영 서비스의 DB 연결 정보와 CLI 대상의 호스트·포트·DB명을 대조한다. DB 현재 시각, 신규 ID와 감사 기록 미존재, 두 과거
시즌의 `settled` 상태, 기간 충돌·활성/예정 중복 여부, 수수료 원본, lifecycle·랭킹·정산 작업 실행 상태를 확인한다. 적용 전에
같은 DB의 백업 식별자 또는 Render PITR 복구 가능 시점과 절차도 확인한다. 검증에 실패하면 적용을 중단한다. Dry Run은
READ ONLY 트랜잭션이며 `PGOPTIONS`로 세션도 읽기 전용으로 고정한다. 계획 파일은 운영자만 읽을 수 있게 생성한다(0600).

```sh
# 1) 읽기 전용 계획 (감사 행도 쓰지 않음)
TZ=UTC PGOPTIONS='-c default_transaction_read_only=on -c statement_timeout=20000 -c lock_timeout=1000' \
pnpm run season:launch --action prepare-season --season-id sea_2026_s0_20261130 \
  --actor-user-id "$OPERATOR_USER_ID" --name season0 \
  --start-at 2026-11-30T23:00:00+09:00 --end-at 2026-12-14T06:00:00+09:00 \
  --first-day-kst 2026-11-30 --last-day-kst 2026-12-14 \
  --initial-capital-krw 10000000 --min-traded-instruments 5 --min-turnover-ratio 3 \
  --fee-source-season-id sea_2026_s0_20261114 --out "$PLAN"

# 2) 검토: inspection.preview.schedule(startAtKst/endAtKst/appDisplay), season(자본·자격),
#    feeSource, before(겹치는 upcoming/active 없음, armed 없음)

# 3) 별도 승인 후에만 (계획 이후 상태가 바뀌면 지문 불일치로 거부 → 새 계획)
TZ=UTC pnpm run season:launch --apply --plan "$PLAN" --backup-ref "$VERIFIED_BACKUP_REF" \
  --confirm "<CLI가 출력한 host:port/database>/sea_2026_s0_20261130"
```

시작 전·활동 0건인 일반 시즌의 일정 변경은 `--action reschedule-season`으로 새 계획과 승인을 거친다. 이번 일정에는
2026-11-30 23:00 KST 시작에 대한 승인만 적용된다.

## 6. 적용 후 확인 (읽기 전용)

```sql
SELECT id, name, status, start_at, end_at, launch_kind, launch_armed, suspended_at, trading_cutoff_at,
       initial_capital_krw, trade_fee_rate, fx_fee_rate,
       final_ranking_min_traded_instruments, final_ranking_min_turnover_ratio, final_ranking_min_investment_ratio
FROM seasons ORDER BY start_at;                                   -- 새 행 upcoming, 기존 행 불변
SELECT action, target_id, created_at FROM operator_audit_logs
WHERE target_type = 'launch_season' AND target_id = 'sea_2026_s0_20261130';  -- prepare-season 1행
SELECT count(*) FROM season_participants WHERE season_id = 'sea_2026_s0_20261130';  -- 시작 전 0건
-- 시작 1~2분 후: lifecycle이 활성화했는지
SELECT status, count(*), max(started_at) FROM ops_job_runs
WHERE job_name = 'season_lifecycle_transition' AND started_at > now() - interval '10 minutes' GROUP BY status;
SELECT id, status FROM seasons WHERE id = 'sea_2026_s0_20261130';  -- active
-- 첫 참가 후: 계정 1개, 지갑 4개, initial_grant 1건 10,000,000
```

(`ops_job_*`·`seasons` 타임스탬프 열은 timezone 없는 UTC 값이다. node `pg`로 읽을 때는 `TZ=UTC`로 실행해야 9시간 어긋나
보이지 않는다.) 공개 API `GET /api/v1/seasons/current`도 `effectiveMode: upcoming → active`로 바뀐다.

앱: 기존 앱은 `다음시즌이 곧 시작됩니다`를 60초마다 다시 확인하다 활성화 후 `시즌참가하기`로 바뀐다. 지난 시즌 결과를 아직
보지 않은 사용자는 계정 선택에서 `시즌결과 확인하기`가 먼저 보인다(기존 정책) — 참가는 계정 시트·랭킹 탭에서도 가능하다.

## 7. 종료·정산

12월 14일 06:00 KST부터 주문 및 환전 경로가 신규 거래를 차단한다. lifecycle은 해당 경계에 도달한 tick에서 `ended`로
전환한다. 자격 판정은 `[startAt, endAt)`의 인정 거래를 집계하며, 정산은 `endAt` 기준 선물 Last 가격 증거와 자산 평가를
사용해 적격자의 최종 순위를 확정하고 `settled`로 전환한다. 종료 후 `seasons.status = settled`, 적격자 수와 일치하는 final
랭킹 행, 시즌 계정 `closed`, 앱 최종 결과(`/records/me/seasons/:id/final-result`)를 확인한다.

## 8. 실패 시

- 적용 전 검증 실패 또는 23:00 KST 도달 시 이번 생성 절차를 중단한다.
- 시작 후 lifecycle 실패: 원인을 고치고 기존 lifecycle로 재시도한다. status를 수동으로 바꾸지 않는다.
- 생성의 쓰기 범위는 신규 시즌 1행과 해당 감사 1행이다. 과거 두 시즌의 결과 및 계정·금융 기록은 시즌 ID별로 보존된다.
