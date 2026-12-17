# 자산 가격 기록(`asset_price_snapshots`) 자동 정리 시스템 개선 보고서 (2026-12-17)

- **작업 브랜치:** `improve/asset-price-snapshot-retention-20261217` (`main @ 108e3f66` 분기, UI 브랜치 변경 미포함)
- **보관 정책:** **14일 유지** (`ASSET_PRICE_SNAPSHOT_RETENTION_DAYS` 기본값 `14`, 최소값 `14` — 이번 단계에서 48시간으로 변경하지 않음)
- **운영 환경 변경 여부:** **없음** (운영 DB 조회·수정·마이그레이션·부하 테스트·유지보수 미실행, `main` 머지·푸시·Render 배포 미실행)
- **관련 선행 조사:** `docs/investigations/2026-12-17-data-retention-storage-optimization/report.md` (브랜치 `feat/architectural-minimal-ui-20261212`의 방안 2 채택·독립 검증)

---

## 1. 실제 확인한 문제와 원인

기존 구현(`backend/src/providers/asset-price-snapshot-retention.service.ts`, `asset-price-snapshot-retention.worker.ts`)과 실제 PostgreSQL 17.10 / 16.14 실행 계획(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)`)을 독립적으로 검증해 다음 근본 원인을 확인했다.

### 1.1. 자동 정리 SQL 병목 (실행 계획 직접 확인)

1. **행별 상관 서브쿼리 폭발 (Rule ④ 시즌 정산 보호):**
   - 삭제 후보 1,000행 각각에 대해 `seasons` 테이블을 풀 스캔(`Seq Scan`)하고, `asset_price_snapshots_asset_id_effective_at_idx`로 후속 최대 10,000행을 매 행마다 반복 탐색했다(`loops = 1000`).
   - 특히 KIS→KOSCOM 전환 종목처럼 과거 공급사 기록이 끊기고 신규 공급사 기록이 대량 쌓인 구간에서는 **1배치당 최대 수백만 버퍼 접근**이 발생했다(최악 재현 시 500행 1배치에서 **4,584,620 buffers / 1,371ms**).
2. **행별 거래소 현지 날짜 경계 반복 조회 (Rule ③):**
   - `scan` 1,000행에 대해 `assets` 조인과 날짜별 후속 존재 여부(`EXISTS`)를 행마다 반복 실행했다(`loops = 1000`).
3. **`BitmapAnd` 중복 인덱스 탐색 (`locked` CTE):**
   - 기존 `locked` CTE가 `m.id = ANY(...)` 외에 `m.asset_id = $1 AND m.effective_at < $2` 조건을 중복 부여해, 플래너가 PK 인덱스와 `(asset_id, effective_at)` 인덱스를 교차하는 `BitmapAnd`를 선택했다(PG17·PG16 대부분의 시나리오에서 실제 확인).
4. **불필요한 저선택도 인덱스 함정 (`source_type, effective_at`):**
   - 집합 기반 SQL 개선 도중에도 `n.source_type = w.source_type AND n.effective_at = w.effective_at` 조건이 단일 컬럼 동등 비교로 인해 저선택도 인덱스 `asset_price_snapshots_source_type_effective_at_idx`를 타는 함정을 `EXPLAIN`으로 발견했다(`n.source_type::text = w.source_type::text`로 차단).
5. **PostgreSQL `EXCLUDE GROUP` 윈도우 프레임 $O(N^2)$ CPU 병목:**
   - 초기 집합 기반 SQL에서 `RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW EXCLUDE GROUP`을 사용했을 때 1,000행 윈도우 계산에 ~55ms가 소요됨을 실측으로 발견했다. 누적 `RANGE` 합계에서 `PARTITION BY ..., effective_at` 동시각 합계를 빼는 $O(N)$ 방식으로 교체해 배치 CPU 시간과 워커 처리량을 약 2배 개선했다.

### 1.2. 자동 정리 워커 구조 결함

1. **독성 종목(poison asset) 전체 중단:**
   - `AssetPriceSnapshotRetentionWorker.run()`이 단일 `try/catch` 루프에서 예외 시 즉시 전체 작업을 중단했다. 특정 종목의 특정 구간에서 `statement_timeout(5s)`이 반복되면 정상 종목까지 정리가 지연되고, 5분 주기 실행이 반복 실패했다(운영 관측: 7일간 1,732회 중 1,470회 실패, 실패율 84.9%).
2. **휘발성 인메모리 커서(`cursors: Map`):**
   - 서버 재시작·배포 또는 `fullRescanAt` 초기화 시 이미 확인한 영구 보호 prefix(참조 행·일별 종가·시즌 정산 20행 등)를 처음부터 반복 탐색했다.
   - 라운드 로빈 시작 인덱스(`nextAsset`)도 메모리에만 있어 재시작마다 동일 선두 종목부터 반복 실패가 재현될 수 있었다.

---

## 2. 선택한 구현 방법 및 설계 의도

기존 테이블 구조(`asset_price_snapshots` 및 9개 `ON DELETE RESTRICT` FK)와 14일 보관 정책을 **전혀 변경하지 않고**, (A) 단일 패스 집합 기반 SQL, (B) 최소 가산형 영속 상태 테이블 1개, (C) 장애 격리·적응형 배치·재검사 안전 워커의 3축으로 개선했다.

### 2.1. 왜 `asset_price_snapshots`에 인덱스를 추가하지 않았는가

- 운영 Render 배포는 `prisma migrate deploy`를 트랜잭션 안에서 실행한다. 현재 83.51 GB(`105/130 GB` 사용) 규모인 `asset_price_snapshots`에 일반 `CREATE INDEX`를 마이그레이션에 포함하면 장시간 쓰기 락과 약 8~10 GB 추가 디스크를 유발해 장애 위험이 크다.
- 대신 신규 마이그레이션(`20261217120000_add_asset_price_snapshot_retention_states`)은 **종목당 1행만 저장하는 소형 운영 테이블 `asset_price_snapshot_retention_states`만 생성**하며(`SET lock_timeout = '5s'`, 모든 구문 idempotent), `asset_price_snapshots` 테이블에는 락·컬럼·제약·인덱스 변경을 전혀 가하지 않는다.
- 향후 백로그 소진 및 디스크 여유 확보 후 적용할 비차단(`CREATE INDEX CONCURRENTLY`) 보조 인덱스 후보(커버링 인덱스 등)는 8~9절 운영 계획에 별도 분리했다.

### 2.2. 단일 패스 집합 기반 삭제 SQL (`assetPriceSnapshotRetentionBatchSql`)

1. **`asset_tz` / `season_ends` 1회 물질화:** 종목 타임존(`us_stock → America/New_York`, 그 외 `Asia/Seoul`)과 `seasons.end_at` 목록을 배치당 1회만 읽는다.
2. **`scan AS MATERIALIZED` 단일 스캔:** `(asset_id, effective_at)` 인덱스로 `effective_at < cutoff` 구간을 `(effective_at, id)` 순으로 최대 `limit`행만 1회 읽고 필요한 컬럼만 투영한다(`raw_payload_json` 미참조).
3. **인배치 $O(N)$ 윈도우 판정 (`scan_windowed`):**
   - Rule ③: `(source_type, source_name, local_date)` 기준 전체 마지막 행(`day_rn = 1`)과 양수 가격 마지막 행(`pos_day_rn = 1`)을 동시 계산.
   - Rule ④: `in_scan_season_pos_after` / `in_scan_season_all_after`를 누적 `RANGE` − 동일 `effective_at` 파티션으로 $O(N)$ 계산(동일 시각·`price <= 0`·`source_name IS NULL`·다중 시즌 정확 처리).
4. **Rule ③ 경계 프로브를 Rule ④보다 먼저 실행 (`session_boundary_checked`):**
   - 각 `(source_type, source_name, local_date)`의 경계 1~2행에 대해서만 외부 후속 존재 여부를 확인한다(`n.source_type::text = w.source_type::text`로 저선택도 인덱스 함정 차단). 이미 보호가 확정된 경계 행은 Rule ④ 프로브 대상에서 제외된다.
5. **Rule ④ 그룹 단위 1회 프로브 (`season_probe_groups` / `season_probe_results`):**
   - `in_scan_season_pos_after < 20`인 고유 `(source_type, source_name, next_season_end)` 그룹당 최대 1회만 배치 경계(`e_max_at, e_max_id`) 이후를 조회한다.
   - 경계 동시각 잔여 행(`tie`: `effective_at = e_max_at AND id > e_max_id`)과 이후 스트리밍 탐색(`strict_probe`: `effective_at > e_max_at AND effective_at <= next_season_end`, 내부 `LIMIT 10000`, 외부 `LIMIT 20`)의 순번 `probe_pos`를 결합해 행별 `in_scan_season_all_after + tie_total + pos.v <= 10000`을 정확히 평가한다.
   - 단일 SQL 문 안의 모든 CTE는 PostgreSQL의 단일 MVCC 스냅샷을 공유하므로 동시 `INSERT`에 의한 경계 불일치가 발생하지 않는다.
6. **`BitmapAnd` 제거 (`locked` / `deleted`):**
   - `locked AS MATERIALIZED`와 `deleted`가 모두 `id = ANY(ARRAY(...))` PK 단일 조건만 사용해 중복 인덱스 탐색을 완전히 제거했다.
7. **임시 보호 텔레메트리 반환 (`temp_holds`):**
   - `FOR UPDATE SKIP LOCKED`로 건너뛴 행 수(`skipped_locked`), Rule ⑥(`captured_at >= cutoff`)·Rule ⑦(`created_at/captured_at >= youngest`) 임시 보호 행 수(`temp_protected`), 가장 이른 `effective_at`(`min_temp_at`)과 해제 가능 시각(`min_temp_unlock_at`)을 워커에 반환해 재검사 북마크로 활용한다.
8. **Dry-Run SQL 일관화 (`assetPriceSnapshotRetentionDryRunSql`):**
   - `dryRun()`도 Rule ③b(양수 가격 보강)와 Rule ④ 10,000행 탐색 상한을 동일하게 적용하는 집합 기반 단일 패스 SQL로 개선했다.

### 2.3. 장애 격리·영속 진행 관리 워커 (`AssetPriceSnapshotRetentionWorker`)

- **영속 라운드 로빈:** `asset_price_snapshot_retention_states`의 `last_swept_at ASC NULLS FIRST, id ASC` 순으로 순회해 서버 재시작·배치 상한 도달 후에도 미완료 종목을 이어서 처리한다.
- **회복 가능 오류 격리 (`statement_timeout`, `lock_timeout`, FK `23503` 경합):**
  - 타임아웃 시 실행 내 1회 배치 크기를 절반(하한 `MIN_ADAPTIVE_BATCH_SIZE = 50`)으로 줄여 즉시 재시도한다. FK `23503` 경합은 동일 크기로 1회 즉시 재시도한다(Rule ①이 방금 참조된 행을 보호).
  - 재시도도 실패하면 **커서를 절대 전진시키지 않고** 지수 쿨다운(`5m → 15m → 30m → 60m` 상한, 영구 제외 금지)만 기록한 뒤 다음 정상 종목으로 즉시 진행한다.
  - 정상 완료 시 `adaptive_batch_size`는 `×2`로 점진 복원한다.
- **치명적 오류 즉시 중단 (`lease_lost`, `connection`, `disk_full`, `database_error`, `unknown` 또는 시도 종목 전체 실패 `batchCount === 0`):**
  - 즉시 작업을 중단하고 `ops_job_runs`를 `failed`로 기록하며 `RetentionHealth` 장애 카운터를 증가시킨다.
- **부분 실패 투명 기록:**
  - 일부 종목만 실패하고 정상 배치가 커밋된 경우 `ops_job_runs.resultJson`에 `partialFailure: true`, `failedAssetCount`, `failedAssets`(최대 20건), `assetsSkippedCooldown`, `failureKind`를 기록하고 `getStatus()`에도 `lastPartialFailureAt`, `lastPartialFailureKind`, `lastFailedAssetCount`, `cooldownAssetCount`를 노출한다.

---

## 3. 보완사항 4가지 대응 결과 (§5.1~§5.4)

### 3.1. 시즌 정산 보호 알고리즘 정확성 (§5.1)

| 엣지 케이스 | 처리 방식 및 검증 결과 |
|---|---|
| 한 배치에 서로 다른 시즌 종료 시점(`end_at`) 혼재 | `scan_enriched`에서 행별 `next_season_end = min(se.end_at) WHERE se.end_at >= s.effective_at` 계산, `season_scan_bounds`와 `season_probe_groups`를 `next_season_end`별로 분리. |
| 여러 행의 `effective_at` 동일(tie) | `in_scan_season_*_after`에서 `PARTITION BY ..., effective_at` 감산으로 `n.effective_at > a.effective_at` 엄격 부등호 100% 일치. 경계 동시각 잔여분은 `tie` CTE로 정확 계수. |
| `price <= 0` 행 포함 | `in_scan_season_pos_after` / `tie_pos` / `strict_probe`는 `price > 0`만 20행 계수하되, `in_scan_season_all_after` / `tie_total` / `probe_pos`는 `price <= 0`를 포함한 모든 행을 10,000행 상한에 포함. |
| 다중 공급사 혼재·공급사 전환 | `source_type, source_name` 파티션으로 공급사별 20행 보호, 전체 행 수는 자산 전체 기준 10,000행 상한 유지. |
| `source_name IS NULL` | 모든 조인·필터에 `IS NOT DISTINCT FROM` 사용, 윈도우 `PARTITION BY`에서 PostgreSQL 표준 NULL 그룹화 검증. |
| 10,000행 탐색 상한 보수적 보호 | 행별 `in_scan_season_all_after + tie_total + pos.v <= 10000`으로 기존 상한과 100% 일치. 경계 동시각에 10,000행 초과 tie가 몰리는 극단 케이스에서는 보수적으로 `0`을 더해 보호 방향으로 동작(삭제 확대 금지). |

- **검증:** 184행 적대적 픽스처 + 9.81M행 벤치마크 전 시나리오에서 기존 SQL과 신규 SQL의 삭제 집합을 비교해 **설명되지 않은 삭제 확대 0건**을 확인했다(차이 1건은 아래 §3.3의 Rule ③b 안전 보강으로 인한 보호 증가뿐).

### 3.2. 진행 위치 관리 및 재검사 안전성 (§5.2)

| 누락 위험 시나리오 | 대응 메커니즘 |
|---|---|
| `SKIP LOCKED`로 건너뛴 행 | `temp_holds`가 `skipped_locked > 0`, `min_temp_at` 반환 → `recheck_effective_at = min_temp_at - 1ms`, `recheck_due_at = now` 저장 → 다음 실행(5분 후)에서 되감기 재검사. |
| Rule ⑥(`captured_at >= cutoff`) / Rule ⑦(`created_at/captured_at >= youngest`) 임시 보호 행 | `temp_holds`가 정확한 해제 시각(`GREATEST(...) + 1s`)을 반환 → `recheck_due_at` 도래 시 `min_temp_at - 1ms`로 되감기 재검사. |
| 지연 수신 과거 데이터 / 나중에 해제되는 FK 참조 | `sweep_completed = true`로 cutoff까지 따라잡은 종목에 한해 24시간 주기(`FULL_RESCAN_INTERVAL_MS`)로 `cursor = null` 전체 재스캔 수행(백로그 진행 중에는 절대 리셋하지 않음). |
| 되감기 시 커서 전진 방지 | `prepareAssetPass`가 `cursor_effective_at > rewindAt`일 때만 되감기 수행(**rewind-only 불변식**). |
| 배치 실패 / 서버 재시작 | 배치 트랜잭션 커밋 성공 후에만 `saveAssetState` 호출. 실패 시 커서 미전진, 재감기 시작 전에도 상태를 먼저 영속화해 크래시 시 북마크 유실 방지. |

### 3.3. 휴장 이월 가격 보호 (§5.3)

- **실제 취약점 발견 및 보강 (Rule ③b):**
  - 기존 코드 조사 결과, 실시간/휴장 가격 선택기(`findMarketAwareAssetPriceCandidates`)는 `price > 0`인 행만 유효 가격으로 선택하는데, 기존 Rule ③(`sessionLast`)은 `n.price > 0`을 검사하지 않았다. 따라서 같은 거래소 현지 날짜에 유효한 종가(`price > 0`) 뒤에 `price <= 0` 행이 하나 들어오면 기존 SQL이 유효한 종가를 삭제할 수 있었다.
  - 이를 보강해 `AND (w.price <= 0 OR n.price > 0)` 조건(Rule ③b)을 `deleteBatch`와 `dryRun` 모두에 적용했다. 정상 데이터(`price > 0`)에서는 기존과 100% 동일하며, 말미 `price <= 0` 이상 행이 존재할 때만 유효한 마지막 양수 종가를 1건 추가 보호한다.
- **검토한 휴장·경계 시나리오:**
  - KRX/US 주말·장기 휴장·공휴일 override: 거래소 현지 날짜별 마지막 유효 가격 영구 보존 + 4개 조회 워크플로(`assets_with_price`, `home_live_valuation`, `positions_live_valuation`, `live_portfolio_valuation`) 회귀 검증 완료.
  - 미국 정규장 + 연장거래: `tiingo_us_reference_price`와 `tiingo_us_extended_reference_price`가 서로 다른 `source_name`으로 분리 파티셔닝되어 정규장 종가와 연장거래 마지막가가 각각 독립 보호됨.
  - 서머타임 전환(미국 3월 spring-forward / 11월 fall-back): `timezone('UTC', timezone(tz, (local_date + 1)::timestamp))` 및 `timezone(tz, timezone('UTC', n.effective_at))::date = w.local_date` 이중 검증으로 경계 오차 없음.
  - 거래 정지·공급사 변경·공급 중단: `(asset_id, source_type, source_name)`별 최신 행 및 일별 마지막 유효 행이 영구 보호되어 직전 유효 거래일 가격이 유지됨.
  - **기존 레거시 KIS 파서 참고 사항:** 활성 수집기(`koscom_krx_realtime_price`, `tiingo_us_reference_price`)는 `effectiveAt <= session.closeTime`을 보장하나, 레거시 `kis-rest-current-price.parser.ts`는 장 마감 시각 필터 없이 동일 `source_name`으로 기록할 수 있다. 기존 통합 테스트가 동일 날짜의 더 늦은 시각(`F1900`/`F2350`, `ET 23:30`) 존재 시 이전 시각(`F1529`, `ET 15:59`) 삭제를 계약으로 고정하고 있으므로 가격 선택·시장 정책 자체는 변경하지 않고 기존 날짜 경계 정책을 유지했다.

### 3.4. 물리적 저장 공간 회수 및 복구 안전성 (§5.4)

1. **`DELETE`와 디스크 사용량:**
   - PostgreSQL의 `DELETE`는 튜플을 dead tuple로 표시할 뿐 OS에 파일 크기를 반환하지 않는다. `autovacuum`이 완료되면 내부 FSM(Free Space Map)을 통해 **신규 데이터 재사용(추가 증가 억제)** 은 가능하지만 물리 파일 크기는 그대로 남는다.
2. **물리 공간 회수 옵션 및 제약:**
   - **옵션 A — `REINDEX INDEX CONCURRENTLY` + `VACUUM`:** 쓰기 락 없이 인덱스 팽창(~40~50 GB)만 단계적 축소 가능. 단, 대상 인덱스 1개 크기만큼 **임시 여유 디스크 공간**과 대량 WAL이 필요하다(현재 105/130 GB에서 20 GB+ 인덱스 동시 재구축 시 여유 공간 사전 확인 필수).
   - **옵션 B — `pg_repack`:** 테이블+인덱스 온라인 압축. 테이블+인덱스 1벌 이상의 추가 디스크와 확장 설치 권한(Render Managed Postgres 지원 여부 사전 확인 필수), 높은 WAL/I/O 부하 발생.
   - **옵션 C — `VACUUM FULL`:** `ACCESS EXCLUSIVE` 락으로 전 서비스 중단 유발 → 운영 중 실행 부적합.
   - **옵션 D — 신규 소형 DB 논리적 백업/복원 이전 (`pg_dump`/`pg_restore` 또는 논리 복제):** 14일 백로그 정리 완료(또는 향후 48시간 정책 전환 후) 잔여 데이터가 수 GB 수준으로 줄어든 시점에 신규 소형 PostgreSQL 인스턴스로 이전하면 추가 디스크 압박·대규모 온라인 재작성 I/O 없이 즉시 물리 디스크와 비용을 축소할 수 있다.
3. **운영 부하·WAL·복구 안전성:**
   - 대량 백로그 삭제 시 WAL 발생량, 체크포인트 I/O, autovacuum 작업량이 증가하므로 초기에는 기본 속도(`BATCH_SIZE=1000, MAX_BATCHES=20`, 최대 240,000행/시간)로 시작해 DB CPU/IOPS/WAL/주문 지연 시간을 관찰하며 점진 조정한다.
   - **복구 불가 주의:** 보관 기간(`ASSET_PRICE_SNAPSHOT_RETENTION_DAYS`)을 나중에 다시 늘려도 **이미 삭제된 과거 행은 복구할 수 없다.** 대량 정리 재개 또는 향후 48시간 정책 전환 전에는 반드시 운영 DB 스냅샷/백업 및 PITR 복구 가능 시점을 사전 확인·확보해야 한다.
   - 이번 단계에서는 운영 DB에 대한 물리 공간 회수 작업이나 유지보수를 일절 실행하지 않았다.

---

## 4. 성능 개선 전후 비교 결과

로컬 격리 환경에서 **PostgreSQL 17.10**(운영 동일 버전 + 운영 `pg_settings` 적용: `shared_buffers=256MB, effective_cache_size=768MB, work_mem=6617kB, random_page_cost=1.1, track_io_timing=on`) 및 **PostgreSQL 16.14**에서 동일 데이터 스냅샷·롤백 트랜잭션으로 개선 전(Legacy) vs 개선 후(Improved)를 직접 비교했다. 모든 원본 JSON 근거는 `evidence/` 폴더에 저장했다.

### 4.1. PostgreSQL 17.10 운영 규모 데이터셋 (9.52M~9.81M행 / ~10.0 GB, 운영 `pg_settings`)

#### A. 일반 분포 8개 시나리오 — Warm / Cold / Dead-Tuple Bloat (648,484 dead tuples, no VACUUM)

| 시나리오 (배치 1,000행) | 삭제 일치 | Legacy Buffers (Warm) | Improved Buffers (Warm) | 버퍼 절감 (Warm) | Legacy / Improved (Warm ms) | Legacy `BitmapAnd` / `loops` | Improved `BitmapAnd` / `loops` | Bloat 648k Dead 버퍼 절감 |
|---|---:|---:|---:|---:|---:|---|---|---:|
| `crypto_dense_1000` | 1,000 | 48,241 | 32,072 | **−33.5%** | 42.95 / 33.76 (1.3×) | false / 1,000 | **false / 1** | −33.5% |
| `crypto_mixed_ws_rest_1000` | 1,000 | 51,164 | 33,015 | **−35.5%** | 50.83 / 39.02 (1.3×) | false / 1,000 | **false / 2** | −35.6% |
| `us_regular_mid_1000` | 1,000 | 52,709 | 32,482 | **−38.4%** | 58.29 / 40.52 (1.4×) | **true** / 1,000 | **false / 1** | **−85.2%** (swept 재스캔) |
| `us_regular_to_extended_boundary_1000` | 999 | 51,967 | 32,305 | **−37.8%** | 53.19 / 39.03 (1.4×) | **true** / 1,000 | **false / 2** | **−85.2%** (swept 재스캔) |
| `krx_legacy_kis_mid_1000` | 996 | 47,835 | 31,956 | **−33.2%** | 44.04 / 35.65 (1.2×) | **true** / 1,000 | **false / 5** | **−86.4%** (swept 재스캔) |
| `krx_legacy_kis_to_koscom_boundary_1000` | 978 | 76,635 | 32,739 | **−57.3%** | 79.69 / 40.64 (2.0×) | **true** / 1,000 | **false / 4** | **−86.4%** (swept 재스캔) |
| `heavy_permanent_prefix_1000` | 0 | 7,454 | 2,119 | **−71.6%** | 6.24 / 9.66 (0.6×)* | **true** / 1 | **false / 1** | **−71.6%** |
| `boundary_10k_scan_parity_1000` | 998 | 49,679 | 33,117 | **−33.3%** | 46.75 / 41.77 (1.1×) | **true** / 1,000 | **false / 2** | −33.3% |

\* `heavy_permanent_prefix_1000`(0행 삭제, 100% 영구 보호)은 버퍼가 **−71.6%**(7,454 → 2,119; Cold `shared_read` **−95.0%** 2,202 → 110, Cold 시간 12.39ms → 10.79ms) 대폭 감소했으나, 메모리 히트(Warm) 상태에서는 CTE 윈도우 정렬 CPU 비용으로 3.4ms 더 소요되었다. 또한 영속 커서 도입으로 일반 실행에서는 이 영구 보호 prefix 자체를 반복 방문하지 않는다.

#### B. 힙 인터리빙 독성 구간 (공급사 전환·중단 소스, 9.81M행) 및 최악 케이스

| 시나리오 | 삭제 일치 | Legacy Buffers | Improved Buffers | 버퍼 절감 | Legacy / Improved (ms) | 배수 |
|---|---:|---:|---:|---:|---:|---:|
| `toxic_krx_discontinued_kis_interleaved_1000` (Warm) | 980 | 290,394 | 46,012 | **−84.16%** | 106.13 / 46.01 | **2.3×** |
| `toxic_us_regular_to_extended_interleaved_1000` (Warm) | 1,000 | 152,775 | 40,164 | **−73.71%** | 69.44 / 41.60 | **1.7×** |
| `toxic_crypto_stopped_rest_interleaved_1000` (Warm) | 980 | 287,219 | 46,032 | **−83.97%** | 108.90 / 44.85 | **2.4×** |
| **최악 케이스: 1배치 내 500개 중단 레거시 KIS 행 (10,000행 풀 프로브)** | **500** | **4,584,620** | **49,070** | **−98.93% (93.4× 감소)** | **1,371.02 / 34.36** | **39.9×** |

- **Cold `shared_buffers` 해석 (중요):** `toxic_krx_discontinued_kis_interleaved_1000` Cold 실행에서는 총 버퍼가 **292,391 → 46,056 (−84.2%)** 으로 급감했지만, `shared_read`는 12,798 → 12,713으로 비슷했다(1회 남은 10,000행 외부 프로브가 인터리빙된 힙 페이지를 1번은 읽어야 하기 때문). 즉 **반복 논리 읽기·락·CPU는 최대 93.4× 절감**되지만, 운영 Render 저속 디스크에서 완전히 콜드한 단일 공급사 전환 경계 배치 1건은 여전히 디스크 I/O에 따라 느려질 수 있다. 이 단일 경계 케이스는 워커의 **적응형 배치 축소 + 쿨다운 + 영속 커서**로 격리·해소하며, 근본 디스크 읽기 제거(Index-Only Scan)는 향후 백로그 소진 후 `CREATE INDEX CONCURRENTLY`로 대응한다.

#### C. 워커 실제 처리량 및 동시 `INSERT` 영향 (PG17.10, 9.81M행 DB)

- **기본 설정 20틱 연속 실행 (`BATCH_SIZE=1000, MAX_BATCHES=20`):**
  - 총 삭제 **399,668행** (406배치, **부분 실패 0건, 타임아웃 0건**)
  - 틱당 소요 시간: **p50 838.5ms, p95/max 1,048.0ms** (제한 60,000ms의 1.7%)
  - 틱당 평균 삭제 **19,983행** → 5분 주기(일 288틱) 기준 **일 575.5만 행** 처리 가능 (**운영 일 유입량 201만 행의 2.86배**).
- **버스트 실행 (`MAX_BATCHES=250`):** 10.2초 동안 **249,815행 삭제** (**24,495행/초 = 분당 147.0만 행**).
- **동시 실시간 `INSERT` 지연:** 워커 실행 중 병행 `INSERT` 106샘플 기준 **p50 0.85ms, p95 1.16ms, max 3.96ms** (거래/수집 경로 간섭 미미).
- **Dry-Run (`dryRun()`):** 12만 행 크립토 1.87s, 1.5만 행 인터리빙 KRX 265ms, 정리 완료 종목 8~19ms.

### 4.2. PostgreSQL 16.14 회귀 성능 확인 (896,646행 / 0.87 GB)

- `evidence/pg16-medium-bench.json`: 8개 시나리오 전부 삭제 건수 100% 일치, 버퍼 **−51.0% ~ −85.9% 절감**, 최대 **8.1× 속도 향상**(`us_regular_mid_1000`: 296.38ms → 36.72ms; `boundary_10k_scan_parity_1000`: 215.47ms → 37.92ms 5.7×), `BitmapAnd` 전 시나리오 0건.
- 기본 설정 20틱 워커: 399,689행 삭제(실패 0건, p50 821.8ms, 23,323행/초, 일 환산 575.5만 행).

### 4.3. 측정 환경 한계 및 운영 환경과의 차이

- 로컬 테스트는 Linux NVMe SSD 및 호스트 OS 페이지 캐시 환경에서 9.81M행(~10.0 GB) 규모로 측정했다.
- 실제 운영 Render PostgreSQL은 약 5,557만 행(~83.51 GB) 규모이며 네트워크/가상 디스크 랜덤 IOPS가 로컬 NVMe보다 훨씬 낮고, 실제 서비스 트래픽(수집·주문·정산·autovacuum)과 디스크 대역폭을 공유한다.
- 따라서 로컬의 절대 밀리초(ms) 수치를 운영에 그대로 대입해서는 안 되며, **실행 계획 개선(`BitmapAnd` 제거, `loops 1000 → 1~5`), 버퍼 접근량 절감(−33% ~ −98.9%), 장애 격리·영속 커서 안정성**을 핵심 개선 근거로 보고 운영 배포 후 실제 `ops_job_runs` 지표로 처리량을 재확인해야 한다.

---

## 5. 실행한 테스트 및 검증 결과

| 분류 | 테스트 항목 | 환경 | 결과 |
|---|---|---|---|
| 정적 분석 | `pnpm run typecheck`, `pnpm run build`, `eslint --max-warnings=0`, `prettier --check` (수정·신규 6파일) | Local Node 24 | **PASS (0 errors, 0 warnings)** |
| 단위 테스트 | `asset-price-snapshot-retention.worker.spec.ts` (신규 13케이스 포함) + `src/providers/`, `orders`, `season-settlement`, `portfolio`, `conditional`, `ops`, `app.service` | Jest | **111/111 suites, 1,502 tests PASS** |
| 삭제 정확성·워커 PG 통합 | `asset-price-snapshot-retention.integration.spec.ts` (9개 FK, 규칙 ①~⑦, `BitmapAnd` 금지, 184행 Legacy vs New 적대적 동등성, 86k 규모, 워커 격리·영속·`SKIP LOCKED`·Rule ⑦·FK 해제 재스캔·`lease_lost`) | **PG 17.10 & PG 16.14** | **양 버전 PASS** (PG17 6.5s / PG16 5.1s) |
| 신규 금융 회귀 | `asset-price-snapshot-retention-financial-regression.ts` (휴장 이월+말미 `price=0`, 시즌 정산/지연 재실행 평가액 비트 단위 일치 `15641675.00000000`, 동시 삭제+견적 FK 핀 경합) | **PG 17.10 & PG 16.14** | **양 버전 3/3 PASS** |
| 기존 금융 회귀 | `market-execution`, `limit-order-matching`, `limit-order-idempotent-replay`, `conditional-buy-orders` (37), `conditional-sell-orders` (75), `independent-tp-sl` (18), `krx-closed-price`, `order-closed-price-parity` (10+2), `valuation-snapshot-consistency`, `completed-trades`, `sell-order-realized-pnl`, `season-settlement-exclusion-race` (13) | **PG 17.10** | **12/12 PASS** |
| Dry-Run CLI | `asset-price-snapshot-retention-dry-run.ts --retention-days 14` | **PG 17.10** | **PASS** |

---

## 6. 운영 배포 전 필수 조건 및 롤아웃 절차

1. **백업 확인:** 배포 전 Render PostgreSQL 자동 백업 및 PITR 복구 시점 정상 여부 확인.
2. **마이그레이션 검토:** `20261217120000_add_asset_price_snapshot_retention_states`는 가산형 소형 테이블 생성만 수행(`SET lock_timeout = '5s'`, `asset_price_snapshots` 무변경) — 배포 시 자동 적용 안전.
3. **1단계 배포 (`ENABLED=false` 또는 기존 설정 유지 관찰):**
   - 배포 직후 `/readiness`의 `data.assetPriceRetention` 정상 응답 및 `asset_price_snapshot_retention_states` 테이블 생성 확인.
4. **2단계 점진 활성화 (14일 정책 유지):**
   - `ASSET_PRICE_SNAPSHOT_RETENTION_ENABLED=true`, `DAYS=14`, `BATCH_SIZE=1000`, `MAX_BATCHES=20`으로 24~48시간 관찰.
   - `ops_job_runs`에서 `status`, `partialFailure`, `failedAssetCount`, `deletedCount`, `batchCount`와 DB CPU/IOPS/WAL/디스크 증가율, 주문 지연 시간을 모니터링한다.
   - 만약 특정 종목이 `cooldown`에 반복 진입한다면 `asset_price_snapshot_retention_states`의 `last_failure_kind`, `adaptive_batch_size`, `cursor_effective_at`로 해당 종목·시점을 즉시 특정할 수 있다.
5. **긴급 중단 (롤백):** 이상 부하 시 `ASSET_PRICE_SNAPSHOT_RETENTION_ENABLED=false`로 즉시 중단 가능(단, 이미 삭제된 과거 행은 복원 불가).

---

## 7. 향후 48시간 보관 정책 전환 시 남아 있는 작업

1. **제품/운영 정책 승인 및 코드 변경:** `ASSET_PRICE_SNAPSHOT_RETENTION_DAYS` 하한(현재 `14`) 및 `MIN_SNAPSHOT_AGE_DAYS`(현재 `2`) 조정 검토, 설정 테스트·문서 갱신.
2. **사전 백업 및 영향 감사:** 48시간 단축 전 `asset-price-snapshot-retention-dry-run.ts --retention-days 2`로 삭제 예정 규모와 보호 규칙별 보존 건수 사전 확인 및 운영 DB 스냅샷 확보.
3. **14일 백로그 완전 소진 확인:** 현재 83.51 GB의 14일 초과 백로그를 먼저 소진해 정상 steady-state(실패율 0%대, `batchLimitReached=false`) 도달을 확인한 뒤 단축 진행.
4. **선택적 인덱스 최적화 (백로그 소진·디스크 여유 확보 후):**
   - 저선택도 `(source_type, effective_at)` 인덱스의 부분 인덱스화(`WHERE source_type = 'admin_manual'`) 또는 `(asset_id, effective_at) INCLUDE (source_type, source_name, price)` 커버링 인덱스 `CREATE INDEX CONCURRENTLY` 적용 검토.
5. **물리 디스크 회수 계획 실행:** 48시간 정책 전환 및 삭제 완료 후, `REINDEX CONCURRENTLY` / `pg_repack` 또는 **신규 소형 PostgreSQL 인스턴스로 논리적 백업·복원 이전** 중 운영 중단 허용 범위와 디스크 여유에 맞는 방식을 별도 승인 하에 실행.

---

## 8. 근거 파일 목록 (`evidence/`)

- [pg17-prod-cold-legacy.json](evidence/pg17-prod-cold-legacy.json) / [pg17-prod-cold-improved.json](evidence/pg17-prod-cold-improved.json)
- [pg17-prod-warm-both.json](evidence/pg17-prod-warm-both.json)
- [pg17-prod-cold-toxic-legacy.json](evidence/pg17-prod-cold-toxic-legacy.json) / [pg17-prod-cold-toxic-improved.json](evidence/pg17-prod-cold-toxic-improved.json)
- [pg17-prod-warm-toxic-both.json](evidence/pg17-prod-warm-toxic-both.json)
- [pg17-prod-worst-case-timeout.json](evidence/pg17-prod-worst-case-timeout.json)
- [pg17-prod-worker-throughput.json](evidence/pg17-prod-worker-throughput.json)
- [pg17-prod-bloated-dead-tuples.json](evidence/pg17-prod-bloated-dead-tuples.json)
- [pg17-prod-dryrun.json](evidence/pg17-prod-dryrun.json)
- [pg16-medium-bench.json](evidence/pg16-medium-bench.json)
