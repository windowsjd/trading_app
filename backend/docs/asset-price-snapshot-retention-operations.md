# 자산 가격 스냅샷 48시간 보존 — 운영 적용 가이드

대상 독자: Render와 운영 DB를 관리하는 사람. 기준일 2026-12-30.

`asset_price_snapshots`의 오래된 가격을 지우는 자동 작업을 운영에 적용하고, 밀린 삭제를 빨리 끝낸 뒤 평상시 속도로 돌리는 절차다. 동작 원리와 보호 규칙은 [database-operations-monitoring.md](database-operations-monitoring.md) 6절, 원인 분석과 측정값은 [조사 보고서](../../docs/investigations/2026-12-30-asset-price-snapshot-retention-48h/report.md)에 있다.

**먼저 알아 둘 것**

- **지운 데이터는 설정으로 돌아오지 않는다.** 보존 기간을 14일로 되돌려도 그때부터 덜 지울 뿐이다.
- 48시간이 지났다는 이유만으로 지우지 않는다. 주문·체결 등 금융 기록이 참조하는 가격, 종목·출처·거래일별 마지막 가격, 시즌 종료 직전 가격, 관리자가 입력한 가격은 나이와 관계없이 남는다.
- 삭제해도 **DB 파일 크기와 Render의 디스크 사용량은 거의 줄지 않는다.** 빈자리를 새 가격이 다시 쓰므로 증가가 멈추는 것이 효과다.
- 이번 변경에는 migration과 인덱스 추가가 없다.

## 1. 환경변수 전체 목록

이름 앞의 `ASSET_PRICE_SNAPSHOT_RETENTION_`은 표에서 줄였다. 범위를 벗어난 값이면 서버가 시작을 거부하고, Render는 이전 배포를 계속 서비스한다.

| 변수 | 기본값 | 허용 범위 | 평상시 | 강화 | 뜻 |
|---|---|---|---|---|---|
| `…ENABLED` | `false` | `true`/`false` | `true` | `true` | 자동 삭제 켜기 |
| `…DAYS` | 2 | 2–3650 | 2 | 2 | 보존 기간(일). 2 = 정확히 48시간 |
| `…INTERVAL_SECONDS` **(신규)** | 300 | 120–3600 | 300 | **180** | 실행 간격(초) |
| `…BATCH_SIZE` | 1000 | 1–10000 | 1000 | 1000 | 삭제 SQL 한 번이 검사하는 행 수 |
| `…MAX_BATCHES` | 20 | 1–1000 | 20 | **30** | 한 번 실행의 상한 = 이 값 × `BATCH_SIZE`. 마지막 배치를 줄여서라도 넘지 않는다 |
| `DATABASE_STORAGE_MONITOR_ENABLED` | `false` | `true`/`false` | `true` | `true` | 디스크 사용률 감시 |
| `DATABASE_STORAGE_CAPACITY_GB` | 없음 | 1–16384 | **130** | **130** | 할당한 디스크(10진 GB) |

실행당 60초와 SQL당 5초 제한은 코드에 고정되어 있다.

## 2. 고치거나 지울 기존 환경변수

2026-12-30에 운영 실행 기록에서 읽은 값은 보존 14일, 250행 × 80배치, 용량 100 GB다.

| 변수 | 할 일 |
|---|---|
| `ASSET_PRICE_SNAPSHOT_RETENTION_DAYS` | 등록되어 있으면 **삭제**(권장)하거나 `2`로 바꾼다. **`14`가 남아 있으면 새 코드를 배포해도 14일로 동작한다.** |
| `ASSET_PRICE_SNAPSHOT_RETENTION_BATCH_SIZE` | `250` → 삭제하거나 `1000` |
| `ASSET_PRICE_SNAPSHOT_RETENTION_MAX_BATCHES` | `80` → 삭제하거나 `20`. **`BATCH_SIZE`와 반드시 함께 바꾼다.** 1000 × 80이면 한 번에 80,000행이 된다. |
| `DATABASE_STORAGE_CAPACITY_GB` | `100` → `130` |

`250`은 10월에 1000행 배치가 시간 초과되어 줄여 둔 값이다. 이제 느린 종목만 자동으로 배치를 줄였다가 회복하므로 전체를 작게 둘 이유가 없다.

## 3. 48시간 보존 적용

1. 13절의 백업 항목을 확인한다.
2. Render 웹 서비스의 **Environment**에서 2절의 네 변수를 고치고, 다시 배포하지 않고 저장만 한다(Save only).
3. 이번 커밋을 `main`에 올려 배포한다. 순서를 바꿔 옛 코드에 `DAYS=2`가 먼저 들어가면 옛 코드는 14 미만을 거부해 시작하지 못한다. 2번에서 **삭제**를 권하는 이유다.
4. 배포 후 15초 뒤 첫 실행이 시작된다. 기존 커서를 이어받아 14일 전부터 48시간 전까지 조금씩 지워 나간다. 별도의 대량 삭제는 하지 않는다.

별도의 사전 관찰 기간은 필요 없다. 첫 1시간은 8절대로 확인한다.

## 4. 디스크 130 GB 감시 설정

- `DATABASE_STORAGE_CAPACITY_GB=130`으로 바꾼다. 코드 변경은 없다.
- 117.5%는 계산 오류가 아니라 분모가 옛 용량(100)이라서 나온 값이다. 2026-12-30 값으로 계산하면 다음과 같다.

  | 항목 | 값 | 성격 |
  |---|---|---|
  | DB 크기 | 113.19 GB | 측정값 (`pg_database_size`) |
  | 로그(WAL) 예약 | 4.29 GB | 예약값 (`max_wal_size` 4096 MB) |
  | 용량 100일 때 | 117.5% | |
  | **용량 130일 때** | **90.4%** | |

- **130으로 바꿔도 90%를 넘으므로 `DB_STORAGE_CRITICAL` 경보는 계속 나온다.** 실제로 여유가 약 12.5 GB뿐이라는 뜻이니 끄지 않는다. 삭제만으로는 이 수치가 내려가지 않는다. 내리려면 디스크를 늘리거나 별도 승인을 받아 테이블을 재작성해야 한다.
- 단위는 10진 GB다(130 = 130,000,000,000바이트). 디스크를 바꾸면 이 값도 바꾼다.

## 5. 강화 삭제 켜기

평상시 설정으로 **1시간 이상** 돌려 8절의 항목이 정상이면 켠다.

1단계:

```
ASSET_PRICE_SNAPSHOT_RETENTION_MAX_BATCHES=30
```

30분 정도 지나 `lastRun.durationMs`가 45,000 미만이면 2단계:

```
ASSET_PRICE_SNAPSHOT_RETENTION_INTERVAL_SECONDS=180
```

환경변수를 저장하면 Render가 다시 배포한다. 진행 위치는 DB에 있으므로 재시작해도 이어서 지운다. `/readiness`의 `assetPriceRetention.boosted`가 `true`면 적용된 것이다. 값을 직접 넣지 않으면 강화 설정은 켜지지 않는다.

| | 평상시 | 강화 |
|---|---|---|
| 하루 최대 검사 행 | 576만 | 1,440만 |
| 예상 해소 기간(약 1,850만 행) | 4.5–5일 | 1.5일, 실행이 60초 상한에 걸리면 2–3일 |

기간은 하루에 새로 삭제 대상이 되는 약 110만–160만 행을 뺀 추정이다. 실제 남은 시간은 9절 진단의 `estimatedHoursToCatchUp`으로 본다.

## 6. 평상시로 되돌리기

다음 중 하나면 되돌린다: `progress`가 `caught_up`으로 1시간 이상 유지된다 / `waiting_for_retry`로 1시간 이상 유지된다(남은 종목은 강화해도 빨라지지 않으므로 10절로 원인을 본다) / 11절의 완화 기준에 걸렸다.

`ASSET_PRICE_SNAPSHOT_RETENTION_INTERVAL_SECONDS`와 `ASSET_PRICE_SNAPSHOT_RETENTION_MAX_BATCHES`를 **삭제**하고 저장한다. 기본값 300초·20배치로 돌아가고 `boosted`가 `false`가 된다.

## 7. 배포와 migration 순서

1. 환경변수 수정(저장만) → 2. 코드 배포 → 3. 8절 확인 → 4. 강화 설정 → 5. 평상시 복귀.

- 새 migration은 없다. 코드가 쓰는 `asset_price_snapshot_retention_states`와 `general_seasons` 테이블은 운영에 이미 있다.
- 앱 배포는 필요 없다. `/readiness`에는 필드가 추가되기만 했다.
- 배포 중 두 서버가 잠깐 함께 떠도 DB 잠금 때문에 한 서버만 삭제한다.

## 8. 배포 후 확인

```bash
curl -s https://<서비스>.onrender.com/readiness | jq '.data | {reasons, assetPriceRetention, databaseStorage}'
```

| 시점 | 확인할 것 | 정상 |
|---|---|---|
| 10분 | `retentionHours`, `intervalSeconds`, `maxRowsPerRun` | 48, 300, 20000 |
| | `databaseStorage.usedPercent` | 약 90 (117이면 용량이 아직 100) |
| | `consecutiveFailures` | 0 |
| 1시간 | `lastRun.deletedCount` | 대부분 15,000 이상 |
| | `lastRun.durationMs` | 60,000 미만 |
| 3시간 | `progress`, `lagHours` | `shrinking`, 계속 줄어듦 |
| | `stalledAssetCount` | 0 (GE·APH·C·MRK 포함) |
| 해소 후 | `progress` | `caught_up` |

처음 1–2시간에 보일 수 있는 정상 현상:

- **`ASSET_PRICE_SNAPSHOT_RETENTION_STALLED`가 최대 1시간 남는다.** GE·APH·C·MRK의 실패 횟수와 쉬는 시간(최대 60분)이 DB에 저장되어 있어서다. 쉬는 시간이 끝나고 한 번 성공하면 사라진다. 2시간이 지나도 남으면 10절을 따른다.
- **가장 뒤처진 GE·APH·C·MRK부터 지운다.** 4종목이 다른 종목을 따라잡는 데 실행 15회 안팎이 든다.
- **삭제 수가 적은 실행이 섞인다.** 미국 종목마다 뒤쪽 가격을 최대 약 10,000행씩 한 번 읽어 두기 때문이다(`ops_job_runs`의 `lookaheadCount`).
- **`progress`가 1시간 동안 `unknown`이다.** 비교할 이전 값이 서버 메모리에만 있어 재시작할 때마다 그렇다.
- **실행이 매번 상한에 닿는다(`limitReached: true`).** 밀린 양이 많다는 뜻이며 줄고 있으면 경보가 아니다.

## 9. 읽기 전용 진단

```bash
cd backend
DATABASE_URL='<운영 DB 주소>' pnpm tsx scripts/asset-price-snapshot-retention-status.ts
```

읽기 전용 트랜잭션에 5초 제한으로 실행한다. 최근 실행 기록과 종목별 상태 표(종목당 1행), PostgreSQL 통계만 읽고 가격 행은 세거나 훑지 않으므로 반복해도 된다. 주소는 출력하지 않는다. 셸 기록에 주소가 남지 않게 주의한다.

`state`의 뜻:

| 값 | 뜻 |
|---|---|
| `caught_up` | 모든 종목의 정리가 끝났다 |
| `waiting_for_retry` | 다른 종목은 끝났고, 실패한 종목만 재시도를 기다린다. **완료가 아니다** |
| `shrinking` | 상한까지 지우고 있고 줄어든다 |
| `not_shrinking` | 지우고 있지만 줄지 않는다 |
| `stalled_assets` | 5회 이상 연속 실패한 종목이 있다 |
| `failing` | 최근 실행이 3회 이상 연속 실패했다 |
| `not_running` | 1시간 넘게 실행 기록이 없다 |
| `unknown` | 비교할 기록이 아직 부족하거나(새 코드 배포 후 약 1시간) 마지막 실행이 실패했다 |

`/readiness`의 `progress`도 같은 이름을 쓴다. 다만 멈춘 종목은 `progress`가 아니라 `stalledAssetCount`로, 실행 실패는 `failing`으로 따로 보여 준다. `lagHours`는 실패한 종목까지 포함한 평균이다.

SQL로 직접 볼 때:

```sql
BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
SELECT started_at, status, duration_ms,
       result_json->>'deletedCount'     AS deleted,
       result_json->>'lookaheadCount'   AS read_ahead,
       result_json->>'lagHours'         AS lag_hours,
       result_json->>'progress'         AS progress,
       result_json->>'failedAssetCount' AS failed_assets
FROM ops_job_runs
WHERE job_name = 'asset_price_snapshot_retention'
ORDER BY started_at DESC
LIMIT 30;
COMMIT;
```

`SELECT count(*) FROM asset_price_snapshots`나 `EXPLAIN ANALYZE DELETE`는 실행하지 않는다. 앞의 것은 테이블 전체를 읽고, 뒤의 것은 실제로 지운다.

## 10. 오래 멈춘 종목 찾기

`/readiness`의 `stalledAssetCount`가 0보다 크거나 `ASSET_PRICE_SNAPSHOT_RETENTION_STALLED` 경보가 나오면 9절 진단의 `stalledAssets`를 본다. SQL로는 다음과 같다.

```sql
SELECT a.symbol, s.cursor_effective_at, s.consecutive_failures, s.last_failure_kind,
       s.last_failed_at, s.cooldown_until, s.adaptive_batch_size
FROM asset_price_snapshot_retention_states s
JOIN assets a ON a.id = s.asset_id
WHERE s.consecutive_failures > 0
ORDER BY s.consecutive_failures DESC;
```

| `last_failure_kind` | 뜻 | 할 일 |
|---|---|---|
| `statement_timeout` | SQL이 5초를 넘었다 | 같은 시각 DB CPU·디스크 읽기를 본다. 여러 종목이면 11절대로 낮춘다. 한 종목만 계속되면 진단 출력을 남기고 코드로 조사한다 |
| `lock_timeout` | 다른 작업이 행을 잡고 있다 | 오래 열린 트랜잭션을 확인한다 |
| `data_rejected` | 삭제 중에 새 금융 참조가 생겼다 | 정상적인 보호 동작이다. 반복되면 조사한다 |

종목 상태 표의 커서나 실패 횟수를 손으로 고치지 않는다. 쉬는 시간(최대 60분)이 끝나면 자동으로 다시 시도한다.

## 11. 강화 삭제를 낮추거나 멈출 기준

**낮춘다(6절)** — 다음이 15분 이상 이어질 때:

- `lastRun.durationMs`가 45,000을 넘는다. 60초에 닿으면 강화의 효과도 없다.
- `lastFailedAssetCount`나 `repeatedTimeoutAssetCount`가 계속 늘어난다.
- DB CPU가 80%를 넘거나, 주문·시세 API 응답이 평소의 1.5배를 넘는다.
- 9절 진단의 `table.deadRows`가 `estimatedRows`의 30%를 넘고 `lastAutovacuum`이 하루 넘게 그대로다. 빈자리 정리가 삭제를 따라가지 못한다는 뜻이다.

**즉시 멈춘다(`ASSET_PRICE_SNAPSHOT_RETENTION_ENABLED=false`)**:

- `DB_DISK_FULL`, `CANDLE_DB_UNAVAILABLE`
- 삭제를 켠 뒤 새로 생긴 `FUTURES_MARK_STALE`·`FUTURES_MARK_PERSIST_FAILING`이 이어진다.
- 삭제와 관련된 주문·체결 오류
- 지워지면 안 되는 가격이 없어졌다고 의심될 때

## 12. 롤백

1. `ASSET_PRICE_SNAPSHOT_RETENTION_ENABLED=false`로 저장한다. 다시 배포되면 삭제가 멈춘다. 다른 기능에는 영향이 없다.
2. 48시간이 문제라면 `ASSET_PRICE_SNAPSHOT_RETENTION_DAYS=14`로 저장한다. 새 코드에서도 쓸 수 있는 값이다. **이미 지운 가격은 돌아오지 않는다.**
3. 코드 자체가 문제라면 이전 커밋으로 되돌린다. DB 구조가 같아 되돌리는 migration은 없다. 이때 옛 코드는 14 미만을 거부하므로 `DAYS=2`가 남아 있으면 먼저 지운다.
4. 지운 가격이 꼭 필요하면 13절의 시점 복구로 **새 DB**를 만들고, 거기서 필요한 행만 확인한다. 운영 DB를 통째로 과거로 돌리면 그 뒤의 주문과 체결을 잃는다.

## 13. 백업과 복구 확인

배포 전에 Render 대시보드의 DB **Recovery** 화면에서 확인한다.

- **시점 복구(PITR) 기간.** Render 문서 기준 Hobby 워크스페이스는 최근 3일, Pro 이상은 최근 7일이다([Render 문서](https://render.com/docs/postgresql-backups), 2026-12-30 확인). 이 기간이 지나면 지운 가격은 복구할 수 없다.
- **더 오래 보관하려면 논리 백업(Create export)을 받는다.** Render는 만든 뒤 7일 동안만 보관하므로 내려받아 둔다. DB가 약 113 GB라 시간이 오래 걸리고 부하가 생기므로 거래가 적은 때에 하고, 강화 삭제와 겹치지 않게 한다. 필수는 아니다.
- **시점 복구는 새 DB 인스턴스를 만든다.** 비용이 따로 들고, 현재 크기 이상의 디스크가 필요하다.
- 첫 강화 설정을 켜기 전에 복구 가능 시각이 배포 직전을 포함하는지 확인한다.
