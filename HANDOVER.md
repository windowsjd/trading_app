# 프로젝트 인수인계서

## 2027-01-01 — 친구 리그: 2주 수익률 경쟁 · 전용 채팅 · 초대 · 신고/차단 · 매매 공유 · 결과 (`main`, 미커밋, 기준 `7a390639`, 백엔드·프런트·DB·CI·문서)

**의도:**
- **왜 기존 지수만 쓰는가:** 새 계산식을 만들면 광고 보상, 환전, 초기화에서 앱의 다른 수익률과 어긋난다. 그래서 계좌의 시간가중 지수를 두 시각에서 읽어 나누기만 한다. 초기화로 손실을 지울 수 있으면 경쟁이 되지 않으므로 이월 지수로 이어 붙인다.
- **왜 리그가 스스로 물러나는가:** 주문, 시세, 시즌, 초기화는 리그 때문에 늦거나 실패하면 안 된다. 금융 트랜잭션에 들어가는 리그 코드는 초기화의 지수 이월 하나뿐이고, 그것도 SAVEPOINT와 최대 0.5초 대기 안에서만 돈다. 놓쳐도 `general_account_resets`에서 나중에 똑같이 복구한다.
- **왜 차단이 두 종류인가:** 닉네임으로 차단했을 때 익명 글까지 사라지면 누가 썼는지 드러난다. 닉네임 차단은 닉네임 글에만, 익명 차단은 익명 글에만 적용하고 어떤 응답에서도 둘을 잇지 않는다.
- **왜 매매 공유의 숫자를 서버가 읽는가:** 앱이 보낸 숫자는 꾸밀 수 있다. 앱은 어떤 거래인지만 보낸다.

계약: `backend/docs/friend-league-contract.md`(새 문서). 정한 것 100가지와 이유, 측정: `docs/design/friend-league/PROGRESS.md`. 규칙과 시안: `docs/friend-leauge/friend-league/friend-league/SPEC.md`(폴더 이름의 오타는 그대로 두었다).

- **서버:**
  - `src/friend-leagues/`(리그, 회차, 5분 집계, 마감, 채팅, 초대, 신고, 정리), `src/blocks/`(커뮤니티와 함께 쓰는 차단), `src/completed-trades/trade-result.ts`(거래 한 건의 결과), `src/notifications/push-league-sources.ts`(알림 5종).
  - 워커 하나가 30초마다 돈다: 자정 마감과 다음 회차, 5분 집계, 하루 기록, 한 시간마다 60일 정리. 리그가 없으면 짧은 조회 두 번뿐이다.
  - 채팅은 앱의 기존 WebSocket에 `friend_league` 채널로 얹었다. 멤버인지는 HTTP 요청마다, 구독할 때와 메시지를 보낼 때마다 확인한다.
- **앱:** 가운데 탭이 모든 모드에서 "리그"(랭킹 · 친구 리그 · 커뮤니티, 초보모드는 랭킹 없음)가 되었다. 01~23 화면, 홈 카드, 관리자 콘솔의 채팅 신고. 새 라이브러리는 없다.
- **기존 정책이 바뀐 것 (SPEC대로):** 랭킹의 "지난 시즌" 버튼과 "친구" 필터를 없앴다(`PastSeasonsButton.tsx` 삭제, 서버의 `scope=friends`는 예전 앱을 위해 유지). 일부 매도와 선물 일부 종료도 공유할 수 있다. 직접 종료한 선물은 한 줄 안내 대신 결과 화면(16)이 뜬다. 해당 테스트는 새 정책을 확인하도록 고쳤다.
- **DB:** `20261231120000_add_friend_league_enums`, `20261231120100_add_friend_leagues`. 더하기만 한다(표 13개, `notification_preferences.friend_league`, 사진 정리 표의 키 검사 확장). 기존 행은 바뀌지 않는다.

- **배포 순서:** 서버(마이그레이션 포함) 먼저, 앱은 그다음. 링크로 앱 열기, 사진 권한 문구, Android 인텐트 수정은 **새 앱 빌드**부터 적용된다(iOS는 Associated Domains 권한도 필요).
- **새 환경변수(Render):** `APP_LINK_BASE_URL`(기본값은 지금 서버 주소), `APP_LINK_APPLE_TEAM_ID`, `APP_LINK_ANDROID_SHA256`(Play Console의 **앱 서명 키** 지문). 뒤의 둘이 없으면 `/.well-known/*` 두 파일만 404이고 나머지는 그대로 돈다. 알림은 기존 `PUSH_NOTIFICATIONS_ENABLED`를 따른다.

- **지켜야 할 것 (바꾸면 돈이나 개인정보에 영향이 간다):**
  - 잠금 순서: 회원 → 회원 쌍 → 계좌 → 리그 → 회차 → 성적 → 채팅. 회원탈퇴만 리그를 계좌보다 먼저 잠근다. 리그 줄은 `FOR NO KEY UPDATE`여야 메시지와 교착하지 않는다.
  - 확정된 성적은 DB trigger가 막는다. 탈퇴한 회원의 연결을 끊는 경우만 예외다.
  - 두 종류의 차단을 한 응답에서 비교할 수 있게 만들지 않는다(`user-block.reader.ts`).
  - 리그 숫자(50명, 3개, 60일 등)는 `league.limits.ts`와 `chat.policy.ts`에만 있다.

- **검증 (최종 코드):**
  - 백엔드: 타입 검사, 빌드, `lint:accounts:check`(새 파일 포함) 통과. 단위 6,637건, E2E 489건 통과. 진단 규칙 검사(backend, frontend) 통과. 실패는 전부터 있던 `auth-email.service.spec.ts` 하나뿐이다(이 PC에 `express`가 없음).
  - PostgreSQL 16 + Redis 7(로컬): 새 통합 117건(리그 30, 채팅 21, 신고·차단 19, 초대 25, 매매 공유 10, 탈퇴 12), 기존 통합(커뮤니티 130, 친구 104, 알림 56, 거래 완료 23, 계정 삭제 27, 일반시즌 19, 초기화 15) 통과. 빈 DB와 기존 데이터가 있는 DB 양쪽에 마이그레이션 적용, 스키마 차이 0.
  - 프런트: `npm run check` 통과(린트, 가이드 검사, 타입 검사, 테스트 4,776건 모두 성공, 건너뜀 0).
  - 브라우저: 친구 리그 화면 484건(320·390px, 큰 글자, 다크), 수익 공유 510건, 초보자 안내 전체. 실제 앱을 실제 서버와 DB에 붙여 여러 사람으로 가입부터 회차 마감까지 확인했다.
  - 속도: 50명 × 100개(계좌 5,001개)에서 5분 집계 7~9초, 100개가 한꺼번에 끝나는 자정 마감 13초.
- **실행하지 않은 것 (통과로 보지 않는다):**
  - 실제 폰: 카카오톡에서 링크를 눌러 앱이 열리는지, 알림 수신, 우승자 화면의 부드러움, 사진 보내기(실제 저장소 R2 포함). 따라 할 순서와 넣을 값: `docs/design/friend-league/PHONE-CHECK.md`.
  - 운영 DB, 배포, GitHub Actions, iOS·Android 네이티브 빌드(번들 생성과 `MainActivity.kt` 컴파일만 확인).
  - 전부터 낡아서 커밋된 코드에서도 똑같이 실패하는 브라우저 스크립트: `friends`, `home`, `homeDiscovery`, `homeHero`, `homeTier`, `rootTabs`, `mainTabHeaders`, `motion`, `conditional`, `rankingTier`, `record`(전적).
- **정해 주셔야 하는 것:** 이용약관과 개인정보처리방침. 수정안만 `docs/design/friend-league/LEGAL-TEXT-PROPOSAL.md`에 있고 `legalDocuments.ts`는 바꾸지 않았다. 약관 버전을 올리려면 서버가 이전 버전도 받도록 먼저 고쳐야 한다(지금은 정확히 같은 버전만 받아서, 그냥 올리면 설치된 앱에서 가입이 막힌다).

## 2026-12-31 — 일반시즌 홈·랭킹 순위·티어 동기화 및 집계 기준 시각 표시 (`main`, 미커밋, 기준 `952e52a6`, 백엔드·프런트·문서)

**의도:**
- **순위·티어 동기화 개선:** 동일 일반계정이 홈과 랭킹 탭에서 서로 다른 순위·티어를 표시하는 혼란을 방지한다.
- **홈 화면 자산 평가 유지:** 홈 화면에서는 사용자가 현재 보유자산의 실시간 평가 결과를 확인할 수 있도록 기존 계정 포트폴리오 기준을 유지한다.
- **랭킹 화면 자산 평가 유지:** 랭킹에서는 참가자 간 비교 기준의 일관성을 위해 기존 서버 집계 자산을 그대로 유지한다(내 순위 카드만 실시간 평가액으로 바꾸지 않는다).
- **집계 기준 시각 표시:** 두 화면의 총자산이 서로 다른 평가 시점의 값이라는 사실을 사용자가 이해할 수 있도록 진행 중인 일반시즌의 내 순위 카드에 실제 서버 랭킹 집계 기준 시각을 표시한다.
- **서버 부하 보호:** 불필요한 서버·외부 시세 API 부하 증가를 막기 위해 기존 서버 랭킹 집계 주기·재계산 정책·폴링 간격은 유지한다.

상세 정책·계약: `backend/docs/general-season-contract.md`(10·11절), `backend/docs/policy-decisions.md`. DB 스키마·마이그레이션, 랭킹 계산·티어·자격·정산·집계 주기, 자산 평가·거래·원장, 특별시즌·초보모드 동작은 변경하지 않았다.

- **확인된 원인:**
  - DB·랭킹 계산 이상은 없었다(`SeasonRankingService.publish()`가 `general_seasons.ranking_captured_at`·`ranked_count`와 `general_season_entries.current_rank`를 한 트랜잭션에서 갱신하며, `/current`와 `/ranking` 모두 같은 `RepeatableRead` 읽기와 `assignRankingTier` 정책을 사용한다).
  - 백엔드 `GET /api/v1/general-seasons/current`는 이미 `SEASON_SELECT`로 `rankingCapturedAt`을 읽고 있었으나 응답 `me`에 노출하지 않았다(개별 평가 시각 `valuedAt`만 노출해 `republish`(+1ms)나 개별 평가 실패 후 재집계 시 최신성 기준이 없었다).
  - 주 원인은 프런트엔드 캐시 분리였다: `/current`와 `/ranking`이 독립 캐시·독립 60초 폴링으로 동작했고, `generalSeasonChange`는 시즌 상태·기준금 변화만 감지해 순위·티어·참가자 수·집계 시각 변화를 무시했으며, 탭이 언마운트되지 않는 `MainTabs` 구조에서 탭 전환 재확인과 응답 순서 역전 방어가 없었다.
- **백엔드 최소 변경 (`backend/src/general-seasons/general-seasons.service.ts`):**
  - `GET /api/v1/general-seasons/current`의 `me` 응답에 `rankingCapturedAt: active?.rankingCapturedAt?.toISOString() ?? null`을 추가했다. `GET /api/v1/general-seasons/ranking`의 `capturedAt`과 정확히 같은 서버 집계 기준 시각이며 추가 DB 조회는 0건이다.
  - 기존 클라이언트는 추가 필드를 무시하므로 하위 호환을 유지한다.
- **프런트엔드 양방향 동기화 및 최신성 판단:**
  - `rules.ts`: `me.rankingCapturedAt` ↔ `capturedAt`을 최신성 기준으로 삼는 순수 함수(`pickFresherGeneralSeasonCurrent`, `pickFresherGeneralRanking`, `generalRankingSyncAction`, `mergeGeneralRankingIntoCurrent`, `isGeneralRankingBehindCurrent`, `generalRankingSyncKey`)를 추가하고, `generalSeasonChange`를 `{ assets, season, ranking }`으로 확장해 순위뿐 아니라 참가자 수·수익률·티어·집계 시각·평가액 변화를 모두 감지한다.
  - **응답 역전 방어:** 같은 시즌 안에서 더 과거의 `rankingCapturedAt`/`capturedAt`, 이전 `baselineAt`, `settling → active`, `available → RANKING_UNAVAILABLE` 역행을 거부한다. 서로 다른 시즌·계정 간에는 비교하지 않는다.
  - **랭킹 → 홈:** `GeneralRankingScreen`이 비고정 `scope=all` 응답을 받으면 `syncCurrentFromGeneralRanking`이 세션 세대(`sessionGeneration`)·계정·시즌·`entryId === seasonParticipantId` 일치 시 서버 확정 값(`rank`, `tier`, `returnRate`, `totalAssetKrw`, `participantCount`, `rankingCapturedAt`)을 `/current` 캐시에 즉시 반영하고 `/current`를 1회 무효화한다(클라이언트 재계산 없음, 동일·과거 스냅샷이면 무동작).
  - **홈 → 랭킹:** `GeneralSeasonSync`가 `change.ranking`을 감지했을 때 캐시된 랭킹 집계가 없거나 뒤처진 경우에만 `rankingAll(accountId)`를 `refetchType: 'none'`으로 표시해 비포커스 탭의 백그라운드 호출을 막는다. `RankingScreen`(`RankingView`)은 포커스 시 뒤처짐·무효화·30초 stale 상태를 `(focusSeq, syncSignature)`로 중복 제거해 `topQuery`를 1회 재조회하며, `topQuery`의 새 `capturedAt`이 `rankingQueryKey`를 갱신해 내 순위 카드·시상대·목록·페이지네이션이 하나의 집계 기준으로 함께 이동한다.
  - `HomeScreen`도 일반계정 포커스 복귀 시 `/current`가 무효화·오류·30초 경과 상태일 때만 1회 재조회한다.
- **랭킹 화면 집계 기준 시각 표시 (`StandingCard.tsx`, `RankingScreen.tsx`, `rules.ts`):**
  - `formatRankingCapturedAt(capturedAt, now)`가 기존 `formatKstDateTime`(`Asia/Seoul`, 기기 시간대 무관)을 재사용해 KST 당일은 `HH:mm 집계 기준`(예: `22:40 집계 기준`), 다른 날짜는 `M월 D일 HH:mm 집계 기준`(예: `12월 25일 22:40 집계 기준`)으로 표시한다. 누락·날짜만·시간대 없는 잘못된 값은 표시하지 않는다.
  - **적용 범위:** 진행 중인 일반시즌(`general && rankType === 'daily' && seasonStatus === 'active'`) 상단 내 순위 카드(`StandingCard`의 `figuresFootnote`, `testID="ranking-my-captured-at"`)의 총자산 아래에만 보조 위계(12pt, `tabular-nums`, 티어 배경 위 `foreground` + `opacity: 0.82` + `fontWeight: '600'`, 줄바꿈 허용)로 표시한다. 특별시즌, 정산 중·확정(`final`)·미집계·자격 미달 상태, 목록 행, 다른 카드에는 표시하지 않는다.
- **배포 순서:** DB 마이그레이션 및 신규 환경변수 없음. 백엔드(`me.rankingCapturedAt` 추가, 하위 호환) 선배포 → 프런트엔드 앱 업데이트 순서를 권장한다(구버전 서버에서도 프런트는 fallback 비교로 동작하지만 `republish`(+1ms)·개별 평가 실패 시나리오까지 포함한 완전한 최신성 판단에는 백엔드 배포가 필요하다).
- **검증 (수행 완료):**
  - 백엔드: `npm run typecheck`, `npm run lint:accounts:check`, 변경 2파일 `eslint --no-fix --max-warnings=0`, `npm run build`, `node scripts/diagnostic-enforcement.cjs backend` PASS.
  - 백엔드 Jest: `src/general-seasons/|src/ranking/` 22개 실행 스위트 **304건 PASS**(DB opt-in 3스위트 skip, `general-seasons.service.spec.ts` 15/15 포함), `npm run test:e2e` 3/3 스위트 **489건 PASS**.
  - 프런트 정적·빌드: `npm run lint:accounts:check`, `StandingCard.tsx` `eslint --max-warnings=0`, `npm run typecheck`, `node scripts/diagnostic-enforcement.cjs frontend`, `HOME=/tmp EXPO_NO_TELEMETRY=1 npm run export:web`(1,481 모듈 번들), 수정 테스트 헬퍼 3파일 `node --check` PASS.
  - 프런트 테스트(최종 코드 기준): 일반시즌·홈·랭킹·네비게이션·배지·포맷 핵심 스위트 **268/268 PASS**(26스위트) + 참여·거래게이트·최종결과·홈 통합 포함 일반시즌 스위트 **129/129 PASS**(22스위트, 시나리오 1–10 전부 검증).
  - `git diff --check` PASS(0건).
- **실행하지 않은 것 (통과로 보지 않는다):**
  - 로컬 PostgreSQL / Docker 개발시즌 실제 기동 통합 검증(현재 환경에 PostgreSQL·Docker 미설치/미기동으로 `pg_isready` 무응답).
  - 프런트 전체 스위트(4,500+건) 및 백엔드 전체 단위 스위트 일괄 실행(`auth-email.service.spec.ts`는 로컬 `express` 미설치로 전부터 미실행).
  - 브라우저 Playwright 시각 렌더링(`test/browser/generalSeasonMocks.js`) 및 실기기(iOS·Android) 다크/라이트·시스템 글자 크기 실측, GitHub Actions 원격 CI.

## 2026-12-30 (3) — 가격 스냅샷 삭제: 실행당 상한 엄수 · 완료 판정 수정 (`main`, 기준 `3aceaa01`, 백엔드·문서)

**의도:**
- **상한을 정확히 지키는 이유:** 상한은 0.5 CPU 운영 DB가 한 번에 받을 부하를 정하는 값이다. 실제로는 최대 한 배치(1,000행)만큼 넘을 수 있어서, 설정값만 보고 부하를 계산할 수 없었다.
- **완료 판정을 고친 이유:** 실패해서 쉬는 종목은 실행 대상에서 빠지므로, 나머지만 끝나도 `caught_up`이 됐다. 운영자가 정리가 끝난 줄 알고 강화 설정을 끄거나 정체를 놓칠 수 있었다.

- **상한:** 배치 크기는 종목의 적응형 크기와 남은 허용량 중 작은 쪽이다. 최소 크기 50보다도 작아질 수 있다. 이렇게 줄인 배치는 종목의 저장된 크기를 바꾸지 않는다. 시간 초과 때도 줄이기 전 크기를 기준으로 절반을 저장한다.
  - 세는 것은 커밋된 배치가 검사한 행이다(보호되어 남은 행 포함). 롤백된 배치와 미리 읽은 행은 전처럼 세지 않으며, 종목당 재시도 1회·SQL당 1,000행·실행당 60초가 막는다.
- **진행 상태:** `caught_up`은 마지막 실행에서 **모든 종목**이 끝났을 때만 나온다. 실패한 종목만 남으면 새 값 `waiting_for_retry`다. 종목 상태가 DB에 있으므로 재시작 뒤 첫 실행부터 똑같이 판정한다. 실행이 실패하면 이전 값을 남기지 않고 `unknown`이 된다.
  - `lagHours` 평균에 실패한 종목도 넣는다. 전에는 빠져서 실제보다 작게 보였다.
  - 진단 스크립트의 `state`도 같은 기준이다. `BACKLOG`·`STALLED`의 조건은 바꾸지 않았다.
- **바꾸지 않은 것:** 삭제 SQL과 보호 규칙, 48시간, 커서·재시도·잠금, 환경변수, DB 구조.
- **검증:**
  - PostgreSQL 16·17: 보존 통합 3종(기존 규칙, 48시간 정책, 이전 SQL과 비교 차이 0)과 금융 회귀 4/4 PASS. 정책 통합에는 실제 시간 초과를 낸 종목의 상태를 워커와 진단이 똑같이 말하는지 확인하는 시나리오를 더했다. 상한을 느슨하게 허용하던 단언 3곳을 정확한 값으로 고쳤다.
  - 백엔드 단위 6,513건, E2E 489건, 빌드(타입 검사 포함), 변경 파일 eslint·prettier, 진단 규칙 검사 PASS. `auth-email.service.spec.ts`는 로컬에 `express`가 없어 전부터 실행되지 않고, DB가 필요한 다른 스위트 97개는 건너뛰었다.
  - 고친 부분 9곳을 하나씩 되돌리면 모두 테스트가 실패한다.
- **실행하지 않은 것:** 운영 DB 확인, 배포, GitHub Actions. 재시작 뒤 `shrinking` 판정에는 전처럼 1시간의 새 기록이 필요하다.

## 2026-12-30 (2) — 자산 가격 스냅샷 48시간 보존 · 자동 삭제 시간 초과 해결 (`main`, 기준 `4aa948f2`, 백엔드·문서)

**의도:**
- **왜 48시간인가:** 14일치 가격(약 2,157만 행, 90.7 GB)이 운영 DB의 80%를 차지하고 디스크 여유는 약 12.5 GB뿐이다. 이틀이 지난 가격 중 실제로 쓰이는 것은 금융 기록이 참조하는 행과 종가·정산 근거뿐이다.
- **왜 보호 규칙은 그대로인가:** 과거 체결의 근거, 휴장일 평가, 시즌 정산이 그 행들을 다시 읽는다. 지우면 되돌릴 수 없고 금액이 달라진다. 그래서 나이만으로는 지우지 않는다.
- **왜 삭제 속도를 무제한으로 올리지 않는가:** 운영 DB는 0.5 CPU·1 GB다. 삭제가 디스크 읽기를 다 쓰면 주문과 시세 저장이 밀린다. 실행당 행 수·60초, SQL당 5초 상한을 유지한다.

운영 절차: `backend/docs/asset-price-snapshot-retention-operations.md`(환경변수, 강화 삭제, 확인, 롤백). 원인·측정: `docs/investigations/2026-12-30-asset-price-snapshot-retention-48h/report.md`. 동작 설명: `backend/docs/database-operations-monitoring.md` 6절.

- **보존 기간:** `ASSET_PRICE_SNAPSHOT_RETENTION_DAYS` 기본값과 최솟값이 2(= 정확히 48시간, UTC 경과 시간)다. 더 길게는 설정할 수 있다. 기존 커서를 이어받아 조금씩 지우며 별도의 대량 삭제는 없다. **운영에 `14`가 등록되어 있으면 새 코드에서도 14일이다.**
- **GE·APH·C·MRK가 멈춘 원인:** 드문 시간외 가격의 "다음 가격"을 찾으려고 삭제문 하나가 정규장 약 4,600행을 두 번 읽었다(규칙 ③의 그날 마지막 가격, 규칙 ④의 정산용 20행). 배치 크기와 무관한 비용이라 50행까지 줄여도 5.8초가 걸렸다.
- **해결:** 삭제문은 뒤쪽을 200행까지만 읽는다. 모자라면 **아무것도 지우지 않고** 돌아오고, 워커가 별도 SQL(최대 1,000행씩)로 더 읽은 뒤 같은 배치를 다시 판정한다. 근거 행이 아직 있는지는 삭제문이 직접 확인한다. 종목 예외, 인덱스, migration은 없다.
- **워커:** 가장 뒤처진 종목부터 한 배치씩 처리해 여러 종목이 같은 페이지를 함께 쓴다. 한 종목은 다른 종목이 기다리는 동안 실행의 1/4까지만 쓴다.
- **지켜야 할 것 (바꾸면 금융 데이터가 지워진다):**
  - 20행·10,000행(`asset-price-snapshot-lookahead.ts`)과 세는 방법. 10,000행은 출처와 무관한 다음 행 기준이다. 같은 출처만 먼저 걸러 세면 보호 결과가 달라진다.
  - 판정이 끝나지 않은 배치는 0행을 지우고 커서도 움직이지 않는다.
  - 새 금융 테이블이 가격 행을 참조하면 `ON DELETE RESTRICT` 외래키를 걸고 `ASSET_PRICE_SNAPSHOT_REFERENCES`에 추가한다.
  - 삭제 SQL을 고치면 `asset-price-snapshot-retention-parity-integration.ts`가 이전 SQL(`scripts/lib/…-legacy-sql.ts`)과 결과를 비교한다.
- **일반모드 시즌 보호를 추가했다.** 정산은 종료 시각 직전 가격을 읽는데 규칙 ④는 `seasons`만 봤다. 14일에 가려져 있던 의존이라 `general_seasons.end_at`에도 같은 보호를 적용했다. 계산은 바꾸지 않았다.
- **평상시 / 강화 설정:** 300초·1000×20 / 180초·1000×30. 간격은 새 변수 `ASSET_PRICE_SNAPSHOT_RETENTION_INTERVAL_SECONDS`다. 강화는 환경변수를 직접 넣어야만 켜지고, 지우면 평상시로 돌아간다.
- **상태 표시:** `ASSET_PRICE_SNAPSHOT_RETENTION_BACKLOG`는 "상한에 닿으면서 줄지도 않음"으로 뜻이 바뀌었다. 새 `…_STALLED`는 5회 연속 실패한 종목이 있다는 뜻이다. **둘 다 이제 `/readiness/alerts`를 503으로 만든다.** 종목 이름과 원인은 공개 화면이 아니라 읽기 전용 진단 `scripts/asset-price-snapshot-retention-status.ts`에서 본다.
- **DB 사용률 117.5%:** 코드는 맞고 `DATABASE_STORAGE_CAPACITY_GB`가 100으로 남아 있었다. 130으로 바꾸면 90.4%다. 경보는 계속 나오며 실제로 여유가 적다는 뜻이다.
- **예상:** 약 1,850만 행 삭제에 평상시 4.5–5일, 강화 1.5–3일. **디스크 사용량은 줄지 않고 증가가 멈춘다.**
- **검증:**
  - PostgreSQL 16·17: 보존 통합 테스트 3종(기존 규칙, 48시간 정책, 이전 SQL과 비교 35개 조합·85,204행 차이 0), 금융 회귀 4/4 PASS. CI가 돌리는 `asset-price-snapshot-retention.integration.spec.ts`에 새 2종을 넣었고 `ci.yml`은 바꾸지 않았다.
  - 백엔드 단위 6,505건, E2E 489건, 빌드(typecheck 포함), 변경 파일 eslint·prettier, 진단 규칙 검사 PASS. `auth-email.service.spec.ts`는 로컬에 `express`가 없어 전부터 실행되지 않는다. DB가 필요한 다른 스위트 97개는 건너뛰었다.
  - 로컬 PG17 237만 행: 전체 정리 83.9초 → 61.3초, 삭제 1행당 디스크 읽기 1.04 → 0.14페이지, 시간 초과 0.
  - 운영 DB(읽기 전용, 삭제·잠금 제외): 멈춘 MRK·C 배치에서 새 SQL의 모든 문장이 1초 안에 끝났다.
- **실행하지 않은 것:** 운영 DB에서의 삭제(읽기 전용으로 판정만 확인), Render 배포와 환경변수 변경, 0.5 CPU 서버에서의 전체 정리 속도 측정, GitHub Actions.

## 2026-12-30 — 최종 순위 자격 개정 · 선물 실배율 상한 5배 (`main`, 미커밋, 기준 `7ae4b14d`, 백엔드·프런트·DB·문서)

**의도: 투기성 매매 한두 번의 운으로 순위권에 드는 일을 줄인다.** 옛 기준(5종목 + 인정 거래대금 300%)은 활동량만 봤다. 전 재산을 걸고 두 번 사고팔면 채워지고, 여러 종목을 나눠 사서 오래 든 사람은 떨어졌다. 그래서 자격은 "여러 종목에 의미 있는 금액을 투자했는가"로 바꾸고, 과한 베팅은 순위에서 빼는 벌칙이 아니라 선물 주문 단계에서 막는다. 시즌모드와 일반모드에 똑같이 적용한다.

계약 문서: `backend/docs/season-final-ranking-eligibility.md`(0절이 새 기준), `backend/docs/general-season-contract.md`(5·9·10·13절), `backend/docs/futures-api-contract.md` 「Effective leverage cap」, `backend/docs/push-notifications-contract.md` 2.3절.

- **최종 순위 자격:** 3종목 이상에 각각 시작 자산의 5% 이상을 투자해야 최종 순위와 티어를 받는다. 현물 매수 `grossAmount`와 선물 진입 `notional`(레버리지로 나누지 않음)만 센다. 진행 중의 순위와 티어는 전과 같이 모두에게 보이고, 자격은 정산에서만 적용한다.
  - 판정은 `src/ranking/investment-qualification.ts` 하나를 두 모드가 함께 쓴다. 체결을 읽는 곳은 `qualification-fills.ts`, 두 자격 조회의 응답은 `qualification-response.ts`다.
  - 일반모드의 이어가기는 참여 확정 때 종목별 평가액을 `general_season_entries.carried_investments_json`에 저장한다. **나중에 다시 계산하지 않는다.** 저장된 값이 깨졌으면 0으로 보지 않고 그 시즌의 정산을 멈춘다.
  - 기준은 시즌 행에 저장하고 시작 뒤에는 DB trigger가 변경을 막는다. 옛 기준(5종목·300%) 시즌은 판정과 화면이 그대로다. 두 기준을 한 행에 함께 넣을 수는 없다.
- **선물 실배율 상한:** 모든 선물 포지션 금액(Mark)의 합이 계정 전체 총자산의 5배를 넘게 되는 신규·추가 진입을 서버가 거절한다. 일반모드는 시즌 사이에도 항상, 시즌모드는 새 기준 시즌만, 초보모드는 적용하지 않는다. 축소·종료·손절·청산은 총자산을 평가하지도 않는다.
  - 계산은 `src/futures/futures-effective-leverage.ts`의 순수 함수뿐이다. **새 진입 경로를 만들면 반드시 `FuturesEntryCapService.assertEntry`를 계정 잠금 안에서 부른다.**
  - 지정가 진입은 체결될 때 다시 검사해, 넘으면 `effective_leverage_exceeded`로 취소하고 예약을 푼다. 푸시(`futures_limit_entry`)와 앱의 주문 내역에 이유가 나온다.
  - 지정가의 취소 안내(즉시 취소 / 취소 가능)는 서버가 체결과 같은 함수로 계산한다. 앱에 같은 식을 만들지 않는다.
- **일반계정의 선물 체결:** 자격 기준이 있는 시즌에 참여한 계정은 시즌모드처럼 체결에 USD/KRW를 고정한다. DB trigger도 같은 조건이다.
- **화면:** 최종 랭킹 참가 기준 안내를 일반모드 랭킹의 같은 자리에 같은 컴포넌트로 띄운다. 선물 주문 화면은 남은 한도를 보여 주고, 비율 100%는 담보와 실배율 중 작은 쪽이다.
- **문서로 정해지지 않아 정한 것 (바꾸려면 여기부터):**
  - 상한의 총자산은 거래 전 값이고 수수료는 빼지 않는다. 정확히 5배는 허용한다. 총자산을 평가할 수 없는 순간에 지정가가 닿으면 취소하지 않고 기다린다.
  - 지정가 정정은 수량을 줄이는 경우에도 등록과 같은 검사를 한다.
  - 현재 Mark가 이미 지정가를 지나 있으면 취소 안내는 지정가 대신 Mark로 계산한다. 실제 체결이 그 가격이기 때문이다.
  - 앱이 남은 한도를 읽지 못하면 주문을 막지 않는다. 판정은 서버가 한다.
- **첫 일반시즌을 열기 전에 반드시 할 일:** 이 코드 이전에 `prepare`·`approve`한 시즌 행에는 자격 기준이 없다. **시작 전에** `pnpm ops:general-season -- set-rule --id <시즌 id>`를 실행한다. 시작하면 넣을 수 없고, 기준 없는 시즌은 모두가 최종 순위에 든다. 계획된 첫 시즌은 2027-01-02 00:00 KST다. 시즌모드에 이미 만들어 둔 `upcoming` 시즌은 만들 때의 5종목·300%로 진행된다.
- **배포 순서:** migration(`20261230120000_add_investment_qualification`)과 서버 → `set-rule` → 앱. 구버전 앱은 새 기준의 응답을 모르면 안내를 띄우지 않고, 상한 거절은 일반 오류 문구로 보인다.
- **되돌리기:** 자격 기준이 있는 시즌이 시작된 뒤에는 이전 서버로 되돌리지 않는다. 참여한 일반계정의 선물 체결이 DB trigger에 막히고, 일반시즌은 모두에게 최종 순위를 주며, 시즌모드 정산은 멈춘다.
- **검증 (모두 DB 없이):**
  - 백엔드: typecheck, build, `lint:accounts:check`, 진단 규칙 검사(`diagnostic-enforcement.cjs backend`), 단위 테스트 6,481건, E2E 489건 PASS. `auth-email.service.spec.ts`는 로컬에 `express`가 없어 전부터 실행되지 않는다. DB가 필요한 97개 스위트는 건너뛰었다.
  - 프런트: `npm run check`의 네 항목(린트 2종, typecheck, 전체 테스트 4,528건)과 진단 규칙 검사 PASS.
  - 브라우저(Chromium, 가짜 응답): 폭 320·390px, 글자 1배·2배에서 두 모드의 랭킹 안내와 ⓘ 시트, 옛 기준 시트, 선물 주문 화면의 한도 문구 3종, 취소 안내 2종, 대기 목록을 그려 잘리거나 화면을 벗어난 글자가 없음을 확인했다. 두 모드의 안내는 390px에서 같은 높이에 뜬다. 확인용 스크립트는 저장소에 넣지 않았다.
- **실행하지 않은 것 (통과로 보지 않는다):**
  - PostgreSQL이 필요한 모든 통합 스크립트. 새 정책에 맞게 고치고 시나리오를 더했지만 실행하지 않았다: `season-final-qualification-integration.ts`(17·18번), `general-season-integration.ts`(`finalRankingRule`, `futuresEntry`), `futures-limit-entry-integration.ts`(`effectiveLeverageCap`), `futures-integration.ts`, `season-schedule-integration.ts`, `launch-season-integration.ts`, `season-final-qualification-benchmark.ts`.
  - migration은 어떤 DB에도 적용하지 않았다. SQL 문법만 파서로 확인했다. **배포 전에 별도의 테스트 DB에서 적용하고 위 스크립트를 돌린다.**
  - 동시에 낸 주문 두 개, 체결 중 취소 같은 잠금 동작은 실제 PostgreSQL에서 확인하지 않았다.
  - 실기기(iOS·Android), 실제 푸시 전달, GitHub Actions.

## 2026-12-29 — 초보모드 퀘스트 기반 거래 기능 제한 전면 해제 (`main`, 미커밋, 기준 `4b928c9a`, 백엔드·프런트·문서)

**의도:**
- 퀘스트를 필수 거래 해금 과정에서 선택형 학습 콘텐츠로 전환한다.
- 신규·기존 초보모드 사용자 모두 계정 개설 시점부터 운영상 허용된 모든 거래 기능을 자유롭게 이용할 수 있게 보장한다.
- 퀘스트 진행도와 거래 권한의 의존성을 완전히 분리해 거래 명령 경로의 불필요한 퀘스트 증거 조회와 UI 잠금 의존을 제거한다.
- 기존 10개 퀘스트 학습 구조(공통 기초 01–06 순차, 심화 07–10 독립, 실제 커밋 금융 증거 판정, 안내·스포트라이트·완료 연출, 가이드)와 금융 안전·운영 정책을 그대로 유지한다.

상세 정책·계약: `backend/docs/beginner-mode.md`, `backend/docs/policy-decisions.md`. DB 스키마·마이그레이션, 기존 사용자 데이터·퀘스트 기록, 금융 엔진·위험 관리·수수료·환율·운영 플래그, 일반·시즌모드 동작은 변경하지 않았다.

- **백엔드 권한 분리 및 정리:**
  - `backend/src/trading-accounts/beginner-learning-policy.ts` 및 `.spec.ts`를 삭제하고, 12개 명령 서비스(`orders.service.ts`, `futures.service.ts`, `futures-limit.service.ts`, `futures-conditional-entry.service.ts`, `futures-leverage.service.ts`, `futures-tp-sl.service.ts`, `conditional-buy.service.ts`, `conditional-sell.service.ts`, `conditional-registration.ts`, `entry-tp-sl.service.ts`, `trading-account-wallet-transfer.service.ts`, `trading-account-wallet-fx-transfer.service.ts`)에서 `assertBeginnerLearningAccess` 호출을 모두 제거했다. 선물 1배 진입 제한과 동일 방향 열린 포지션 추가 진입 제한도 함께 제거됐다.
  - `backend/src/trading-accounts/beginner-quest-evidence.ts`: `beginnerLearningPermissions()`가 인자 없이 11개 키 모두 `true`를 반환하도록 변경하고, 권한 판정 전용이던 `prisma.futuresPosition.findMany` 조회를 제거했다. 기존 10개 퀘스트 증거 조회(선물 `leverage > 1` 완료 증거 포함)와 `BeginnerQuestAcknowledgement` 검증은 유지했다.
  - `backend/src/common/public-error-message.ts`에서 폐기된 6개 초보 잠금 메시지를 정리했다(`Quests are available only for beginner accounts.`는 유지).
- **프런트엔드 잠금 UI 제거 및 선택형 퀘스트 전환:**
  - `frontend/src/features/quest/useLearningAccess.ts`(`.test.ts`)와 `LearningLock.tsx`를 삭제했다.
  - `CTAButton.tsx`(`learningHint`·`learningCaption`·`lockedGroup`·`splitPlacement`), `OrderTypeSelect.tsx`(`learningHints`), `TpSlButton.tsx`(`learningHint`), `ConditionalBuyForm.tsx`, `SellIntentForm.tsx`, `OrderPanel.tsx`, `AssetDetailScreen.tsx`, `FuturesDetailScreen.tsx`, `FuturesScreen.tsx`(1배 레버리지 잠금·열린 포지션 레버리지 변경 잠금 포함), `FuturesLimitEntryForm.tsx`, `FuturesConditionalEntryForm.tsx`, `ProtectionPanel.tsx`, `EntryTpSl.tsx`, `FuturesPositionTpSl.tsx`, `SpotHoldingTpSl.tsx`, `WalletScreen.tsx`, `WalletTransferSheet.tsx`, `WalletFxSheet.tsx`에서 퀘스트 권한 조회·잠금 표시·버튼 비활성화·클릭 차단을 모두 제거했다. 거래 화면은 `/quests`를 조회하지 않으므로 퀘스트 API 로딩·실패·오류가 거래를 막지 않는다.
  - 과거 DB 실패 행 표시 및 서버 순차 배포 호환용 에러 매핑(`ERROR_CODE.BEGINNER_FEATURE_LOCKED`, `conditionalBuyDisplay.ts`, `errorMapper.ts`, `walletTransfer.ts`, `orderFeedback.ts`)은 유지했다.
  - `questProgress.ts`: `canStartQuest`가 완료된 모든 퀘스트에 대해 다른 퀘스트 완료 여부와 무관하게 `true`(다시하기 허용)를 반환하도록 변경했다(미완료 퀘스트의 01–06 순차·07–10 독립 순서는 유지). `BeginnerQuestList.tsx`, `questContent.ts`, `questGuideModel.ts`, `tradingGuideSteps.ts`, `BeginnerAccountEntry.tsx`, `GuestModesScreen.tsx` 문구를 새 정책에 맞게 갱신했다.
- **API 하위 호환성 및 배포 순서:**
  - 구버전 앱의 `parseBeginnerQuests`가 6개 `learningAccess` 키를 `quests` 완료 상태와 엄격 비교하므로 `learningAccess`는 기존 `quests` 기반 도출을 동결 유지한다.
  - `learningPermissions`(11개 키)는 모두 `true`를 반환해 B차(2026-10-18) 배포 앱도 파서 검증을 통과하며 서버 배포 즉시 거래 잠금 UI와 다시하기 제한이 해제된다. 단, B차 배포 앱은 거래 화면의 `/quests` 조회 의존성과 구 안내 문구를 유지하고, B차 이전 구버전 앱은 `learningAccess`에 의존하므로 **서버 선배포 → 앱 후배포** 순서를 권장하며 완전한 반영을 위해 앱 업데이트가 필요하다.
- **검증 (수행 완료):**
  - 백엔드: `typecheck`, `lint:accounts:check`, 변경 16파일 `eslint --max-warnings=0`, `build`, `diagnostic-enforcement.cjs backend` PASS.
  - 백엔드 Jest 단위: 399/399 스위트 **6,364건 PASS** (`express` 미설치로 기존 로컬 실패하는 `auth-email.service.spec.ts` 제외, DB opt-in 97스위트 skip).
  - 백엔드 E2E: 3/3 스위트 **489건 PASS**.
  - 프런트: `lint:accounts:check`, `lint:guides:check`, `typecheck`, `diagnostic-enforcement.cjs frontend`, `HOME=/tmp EXPO_NO_TELEMETRY=1 npm run export:web`(1,479 모듈 번들) PASS, `frontend/test/` 수정 JS/CJS 6파일 `node --check` PASS.
  - 프런트 테스트: 전체 스위트 `npm run test` 실행 시 4,495건 중 4,493건 PASS 후 실패 2건(`FuturesLearningGate.test.ts` 옵션명 `tradingMode→mode`, `orderWalletFunding.test.ts` 미사용 변수 제거) 수정 완료 → 수정된 15개 테스트 파일 일괄 재실행 **201/201 PASS**, 퀘스트 가이드·학습 화면 5개 파일 **99/99 PASS**, 조건부·TP/SL 7개 파일 **97/97 PASS**.
  - `git diff --check` PASS(0건).
- **미검증 사항 (통과로 간주하지 않음):**
  - 실제 PostgreSQL 통합 테스트(`beginner-quest-integration.ts`, `beginner-full-quest-integration.ts`, `beginner-permission-profile.ts`, `conditional-buy/sell`, `futures-conditional-entry`, `limit-on-close`, `limit-on-close-us` 등 8개 스크립트): 새 정책에 맞게 갱신 및 타입검사는 통과했으나, 현재 로컬 환경에 PostgreSQL/Docker 미기동(`pg_isready` 무응답)으로 미실행.
  - `backend/src/auth/auth-email.service.spec.ts`: 기존 로컬 `express` 모듈 부재로 미통과(이번 작업 무관).
  - 프런트 전체 스위트 4,495건 일괄 재실행(마지막 2건 테스트 수정 및 `OrderTypeSelect.tsx` 주석 정리 후에는 관련 27개 스위트 397건과 전체 정적/빌드 검사로 재검증; 나머지 미수정 스위트는 직전 전체 실행에서 통과).
  - 브라우저 Playwright 스크립트(`frontend/test/browser/beginnerMocks.js`, `tradingQuestMocks.js`), 네이티브 Yoga 레이아웃 검증(`frontend/test/native/assetDetailYoga.cjs`, 로컬 `yoga-layout` 미설치), 실기기 iOS/Android 화면 및 GitHub Actions 원격 CI.

## 2026-12-28 (2) — 일반시즌 참여 화면 개편 · 자동 참여 폐지 (`main`, 미커밋, 기준 `6083b62a`, 백엔드·프런트·문서)

**의도: 회원이 새 시즌이 시작됐다는 것을 분명히 알고, 스스로 눌러서 참여하게 한다.** 이전에는 긴 화면 하나에 결과·자산·선택이 모두 있었고, 시즌 중에 만든 계정은 모르는 사이에 참여했다. 화면은 단계로 나누고, 자동 참여는 없앴다. 디자인·문구·정책의 기준은 `docs/design/season-entry/season-entry (1)/season-entry/SPEC.md`(2판)이고, 옆의 `docs/design/season-entry/season-entry/`는 이전 1판이다. 정책·API 기준은 `backend/docs/general-season-contract.md`. DB 마이그레이션, 새 라이브러리, 운영 시즌 생성·승인, 앱 버전 변경은 없다.

- **자동 참여 폐지 (서버):** 계정을 언제 만들었든 `POST …/season-entry`로 확정해야 참여한다. 확정 전에는 순위·참가자 수·티어 모수에 없고 새 거래는 409다. 근거: 가입만 한 계정이 참가자 수와 티어 비율을 바꾸지 않아야 한다.
  - `season-boundary`의 `enterNewAccounts`와 `general-season.policy`의 `entersAutomatically`를 지웠다. 거래 제한, 참여, 무료 초기화, `/current`, 마감 확인에서 계정 개설 시각을 보던 조건도 모두 뺐다.
  - **정산(`season-ranking.service.ts` `finalize`)이 "시즌 중 만든 계정의 참여 행"을 기다리던 검사도 지웠다.** 남겨 두면 참여하지 않은 신규 계정 하나 때문에 시즌이 영원히 정산되지 않는다. 다시 넣지 않는다.
  - enum 값 `account_opened`는 남겼다. 새로 쓰지 않고 기존 행은 그대로 조회·순위·정산된다. `me.reason`의 `BASELINE_PENDING`은 더 이상 보내지 않는다.
- **화면 (`GeneralSeasonEntryScreen.tsx`가 단계만 정하고, 모양은 `SeasonEntry*.tsx`·`entryStage.tsx`):** 지난 결과가 있으면 결과부터, 없으면 시즌 안내부터 시작해 → 시작 방법 → 완료로 간다. 확정 요청, 중복 방지, 세션 확인, 실패 구분, 캐시 갱신은 이전 코드 그대로다.
  - **시작 자산만 있는 계정은 고르게 하지 않는다 (`untouchedAccount.ts`).** 이어가기와 초기화의 결과가 같기 때문이다. 지갑·보유·포지션·주문·조건·진입 계획을 모두 읽어 비었다고 확인된 때만 "참여하기 → 시작 인트로"로 간다. 하나라도 못 읽으면 선택 화면이다. **대기 주문의 종류를 새로 만들면 여기에도 넣는다.** 빠지면 주문이 있는 회원이 선택 화면을 보지 못한다.
  - 뒤로 가기는 `usePreventRemove` 한 곳에서 처리한다(화살표, Android 버튼, iOS 밀기). 요청 중에는 막고, 끝난 뒤에는 선택 화면으로 돌아가지 않는다.
  - "참여하기"와 "초기화하고 시작"은 화면이 나타나고 0.4초가 지나야 눌린다. 앞 화면의 버튼과 같은 자리에 있어, 빠르게 두 번 누르면 읽기 전에 확정되기 때문이다.
  - 티어 비율은 `tierRatios.ts` 한 곳에 있다. 서버의 `ranking-tier.policy.ts`와 다르면 `entryText.test.ts`가 실패한다.
- **함께 바뀐 문구:** 일반모드 설명 3곳(모드 선택, 비회원 모드 안내, 계정 목록). **새 앱을 배포하면 첫 시즌 전에도 보인다**(알고 정한 것).
- **검증 (모두 DB 없이):**
  - 백엔드: typecheck, build, `lint:accounts:check`, 관련 jest(`general-seasons`·`ranking`·`trading-accounts`·`ad-rewards`·`orders`·`fx`·`portfolio`·`futures`·`conditional`) 2,288건 PASS. DB가 필요한 48개 스위트는 건너뛰었다. 참여하지 않은 신규 계정이 있어도 정산되는지는 가짜 DB 응답으로 만든 단위 테스트로 확인했다.
  - 프런트: `npm run check`의 네 항목(린트 2종, typecheck, 전체 테스트 4,506건) PASS.
- **실행하지 않은 것 (이번 범위 밖, 통과로 보지 않는다):**
  - `integration:general-season`, `integration:general-season-reset`: 새 정책에 맞게 고쳤지만 실행하지 않았다. 바뀐 SQL(거래 제한, 정산)은 실제 PostgreSQL에서 돌려 본 적이 없다.
  - `frontend/test/browser/generalSeasonBrowser.cjs`: 새 흐름에 맞게 고쳤지만 실행하지 않았다.
  - 앱 실행, `screens/`와의 화면 비교, 작은 폰·큰 글자·어두운 모드, 실기기의 뒤로 가기와 애니메이션, GitHub Actions. 전체 목록은 SPEC 8절이다.
- **첫 시즌을 열기 전에 할 일:** 위 항목을 먼저 확인한다. 새 앱을 배포하고 최소 버전을 올린 뒤 시즌을 승인한다. 구버전 앱에서는 기존 회원뿐 아니라 **시즌 중에 새로 가입한 회원도** 거래할 수 없다. 공지사항 "일반모드의 보상과 계정 초기화"는 아직 고치지 않았다.

## 2026-12-28 — Tiingo USD/KRW 환율 시스템 최종 보완 (`main`, 미커밋, 기준 `af6db367`, 백엔드·문서)

**의도: 기존 Tiingo USD/KRW 환율 시스템을 전면 개편하지 않고, (A) 휴장 직전 장애 판정된 환율이 공식 폐장 시점에 자동 재활성화되는 문제와 (B) `fx_provider_mode_history` 활성화 이력 기록 실패·누락 및 정산 재현성 취약점을 보완한다.** 상세 계약: `backend/docs/usd-krw-rate-system.md`. DB 스키마·마이그레이션 추가, 외부 API 계약 변경, 프런트엔드 UI, 국내·미국 주식 캘린더, 암호화폐 운영시간, 재무 계산식, 운영 환경변수 변경 및 배포는 수행하지 않았다.

- **핵심 설계 의도 4가지:**
  1. **정상 휴장과 휴장 직전 장애를 구분하는 이유:** 정상 폐장은 폐장 직전까지 유효하게 수신되던 시세가 공식 휴장 일정으로 중단된 상태이므로 마감환율 유지가 타당하지만, 폐장 이전부터 공급처 장애가 지속된 상태(예: 16:50 마지막 시세 → 16:55 장애 판정 → 17:00 폐장)는 이미 거래 불가 장애였으므로 정상 휴장과 동일하게 취급하면 안 된다.
  2. **폐장 시작만으로 장애를 해제하지 않는 이유:** 마감환율 인정 범위(15분, `TIINGO_FX_CLOSING_RATE_WINDOW_MS`)는 후보 환율의 시간적 범위를 정의하는 기준이지 공급처 장애(3분, `TIINGO_FX_OUTAGE_MS`)를 해제하는 기준이 아니다. 15분 범위와 3분 장애 기준·15분 재개장 유예는 독립 유지하되, 폐장 직전 이미 3분 장애를 넘긴 환율은 `fx_pre_close_outage`로 유지해 폐장이나 재개장 유예만으로 자동 재활성화되지 않게 한다. 공식 폐장 전 생성된 유효 마감 시세의 폐장 후 지연 수신만 수신 시점(`capturedAt`) 이후부터 인정하며, 중복·오래된 시세 재수신은 장애 복구로 보지 않는다.
  3. **공급처 활성화 이력의 안정성을 확보하는 이유:** 기존 구현은 서버 시작 시 비동기 1회 기록 후 실패하면 경고만 남기고 종료했고, 기존 Tiingo 행이 있는 빈 이력 DB에서 비활성(`false`) 시작 시 아무 행도 남기지 않아 실제 운영 모드와 기록된 모드가 어긋날 수 있었다. 시작 시 동기화 확인, 일시적 DB 장애에 대한 제한적 지수 백오프 재시도(5초→최대 60초), 기존 Tiingo 데이터 보유 환경의 초기 `false` 기준 행 기록, 순차 배포 중 구형 재시도 인스턴스의 양보(`superseded`), `/readiness`·`/readiness/alerts` 진단 노출로 불일치 기간과 침묵 실패를 제거했다.
  4. **과거 환율 선택의 재현성을 보장하는 이유:** 기록 지연 후 복구 시 실제 적용 시점(`effectiveAt`)과 DB 확정 시점(`recordedAt`)을 구분 저장해 지연 구간(`[effectiveAt, recordedAt)`)을 소급 확정하지 않으며, 이력 기록이 지연되거나 진행 중인 실패 구간(`failedSince <= at`)의 과거 자산평가·일괄 조회·시즌 정산은 임의의 공급처나 기존 `admin_manual`로 추측 확정하지 않고 `fx_mode_history_unverified`로 안전 실패(정산 보류)해 과거 결과 왜곡을 방지한다.
- **주요 구현 내역:**
  - **보완 A (`usd-krw-rate.policy.ts`, `source-selection-diagnostics.ts`):** `closingRateRejectionReason`으로 15분 마감 후보 범위(`fx_closing_rate_stale`)와 폐장 직전 3분 장애 연속성(`fx_pre_close_outage`), 마감 이후 무효 시세(`fx_closing_rate_invalid`)를 독립 검증. 3개 상수(`3m` / `15m` / `15m`) 독립 유지. 폐장 전 장애 상태에서 재개장 시 15분 유예 중에도 자동 재활성화되지 않으며 3건 확인 복구 절차를 유지. 실시간·과거 단건·일괄 SQL·시즌 정산·수집기·갱신·진단 전체에 일관 적용.
  - **보완 B (`usd-krw-mode-history.service.ts`, `usd-krw-collection-status.ts`, `fx-rate-snapshot-query.ts`, `portfolio-valuation.service.ts`, `app.service.ts`):** `UsdKrwModeHistoryService`에 `async onModuleInit` / `onModuleDestroy`, 직렬화 재시도(`5s→60s`), 3회 지속 실패 시 `failed` 승격, 기존 `tiingo_fx_usdkrw` 스냅샷 존재 시 초기 `false` 기준 행 기록(과거 미기록 `true` 추정 생성 금지), 순차 배포 `superseded` 양보 추가. `findUsdKrwTiingoModeAt` 및 일괄 SQL `findUsdKrwRatesAtOrBefore`가 지연/실패 구간을 `'unverified'`로 반환하고 `PortfolioValuationService`가 `admin_manual` 폴백 없이 `fx_mode_history_unverified`로 안전 실패하도록 통일. `/readiness`에 `USD_KRW_MODE_HISTORY_SYNC_RETRYING`·`USD_KRW_MODE_HISTORY_SYNC_FAILED`(503 alert 포함)·`USD_KRW_MODE_HISTORY_SUPERSEDED` 및 `usdKrw.modeHistory` 노출(`TIINGO_FX_ENABLED=false` 롤백 실패 시에도 노출).
- **검증:**
  - 정적·빌드: `lint:candles:check`, `format:candles:check`, `lint:accounts:check`, 변경 6파일 ESLint(`--max-warnings=0`), `typecheck`, `build`, `diagnostic-enforcement.cjs backend` 모두 PASS.
  - 단위·E2E: 백엔드 Jest 단위 397/397 스위트 **6,364/6,364** PASS(`express` 미설치로 기존 실패하는 `auth-email.service.spec.ts` 제외, DB 통합 97스위트 opt-in skip). E2E `TIINGO_FX_ENABLED=false` 489/489 PASS, `TIINGO_FX_ENABLED=true` 489/489 PASS.
  - GitHub Actions 기준 커밋(`af6db367`, run `51840971619`): 7개 전체 잡(Frontend/Backend quality, E2E, Limit order + Tiingo ON PostgreSQL, Core account PostgreSQL, Candle fixture, PG17 retention) 모두 `success` 확인.
  - **미완료·미검증 항목:**
    - 로컬 PostgreSQL 통합 테스트(`scripts/usd-krw-rate-integration.ts` 등): 현재 세션 재시작 이후 호스트 Docker Desktop/PostgreSQL이 미기동 상태(`127.0.0.1:5432 ECONNREFUSED`)여서 로컬 DB 실행은 미수행(통과로 보고하지 않음; Docker 기동 후 즉시 실행 가능).
    - 실제 Tiingo API 검증(`pnpm smoke:tiingo-fx`): 로컬에 `TIINGO_API_TOKEN` 부재로 `NOT_RUN`.
    - 이번 변경의 원격 GitHub Actions 실행 및 운영 환경 검증·배포.

## 2026-12-26 (2) — Tiingo USD/KRW 환율 시스템 안정성·정합성 보완 (`main`, 미커밋, 기준 `421ef7b2`, 백엔드·CI·문서)

**의도: 기존 Tiingo 기반 USD/KRW 환율 시스템을 전면 재설계하지 않고, 공급처 장애 대응 대기시간 단축, 실시간·과거·일괄·시즌 정산 간 환율 선택 일관성 확보, 공식 일정 기반 외환 휴장 판정 정교화, `TIINGO_FX_ENABLED=true/false` 양쪽 회귀 검증을 보완한다.** 상세 계약: `backend/docs/usd-krw-rate-system.md`. 프런트엔드 UI, 국내·미국 주식 캘린더, 암호화폐 운영시간, 주문·환전·수수료·손익·정산 재무 계산식은 변경하지 않았다. 운영 DB·운영 환경변수 변경 및 배포는 수행하지 않았다.

- **핵심 설계 의도 6가지:**
  1. **보조 환율 전환시간을 15분 → 3분으로 단축한 이유:** 기존 15분 장애 판정 시간은 주문·환전 실행(60초)과 견적(300초) 최신성보다 훨씬 길어, Tiingo 장애 시 보조 공급처로 넘어가지 못한 채 긴 거래 공백이 생겼다. 3분(30초 폴링 6회 연속 미수신)으로 줄여 단일 요청 실패나 일시 지연의 오전환은 막으면서 서비스 공백을 단축했다.
  2. **공급처 장애 판정과 휴장·재개장 기준을 분리한 이유:** 기존에는 `TIINGO_FX_OUTAGE_MS` 하나에 장애 판정·마감환율 인정 범위·재개장 유예시간이 함께 묶여 있었다. 장애 대기시간을 3분으로 줄이면서 마감 직전 15분(`TIINGO_FX_CLOSING_RATE_WINDOW_MS`)과 재개장 유예 15분(`TIINGO_FX_REOPEN_GRACE_MS`), 실행 60초·견적 300초·표시 7,200초를 독립 관리해 정상 휴장·재개장 허용 범위가 불필요하게 축소되지 않도록 했다.
  3. **환율 선택 정책의 일관성을 확보한 이유:** 기존에는 업무별 20bps/200bps 편차 검증이 공급처 탐색 루프 안에 섞여 있어 같은 시각에 주문·평가는 수출입은행, 환전은 ExchangeRate-API를 고르는 분기가 가능했고, 과거·일괄 조회는 백업 편차 검증과 당시 스위치 모드를 반영하지 못했다. 1단계 정규 공급처 결정과 2단계 업무별 검증을 분리하고 실시간·과거 단건·과거 일괄·시즌 정산이 동일한 정책을 공유하게 해 동일 시점 평가·거래 불일치를 차단했다.
  4. **Tiingo 공식 운영 일정을 외환시장 기준으로 삼은 이유:** 주 공급처가 Tiingo FX이므로 외환시장 개폐장 역시 Tiingo 공식 운영시간(뉴욕 벽시계 금 17:00 → 일 20:00, 서머타임 자동 반영)과 일치해야 정상 휴장과 공급처 장애를 정확히 가를 수 있다. 국내·미국 주식 휴장일은 외환시장 휴장에 쓰지 않고, 수출입은행 일정은 보조 고시 유효성 판단에만 쓴다.
  5. **정상 휴장 중 마감환율을 유지하는 이유:** 암호화폐 현물·선물과 환전은 외환시장 주말 휴장 중에도 정상 운영되며, 공식 휴장으로 신규 시세가 없는 것은 장애가 아니다. 단 `[closedAt - 15분, closedAt]` 구간의 실제 유효 마감환율만 인정하고, 휴장 전 장애(`fx_closing_rate_stale`)나 마감 이후·휴장 중 부적절한 시세(`fx_closing_rate_invalid`)는 거부한다.
  6. **공식 확인되지 않은 휴장 일정을 추정하지 않는 이유:** Tiingo는 연간 외환 휴장 캘린더를 제공하지 않는다. 특정 연도의 시세 시각(2026-12-24 21:00Z 등)이나 타 거래소 일정을 근거로 매년 반복되는 조기 폐장을 넣으면 실제 개장일에도 휴장으로 오판해 장애 대응이 막힐 수 있다. 기존 추정 규칙(12/24·12/31 16:00)을 제거하고 `CONFIRMED_TIINGO_FX_SPECIAL_CLOSURES`는 공식 확인 일정만 수용하도록 비워 두었으며, 미확인 중단은 3분 장애 전환으로 처리한다.
- **주요 구현 내역:**
  - **작업 A (`usd-krw-rate.policy.ts`):** `TIINGO_FX_OUTAGE_MS = 3m`, `TIINGO_FX_CLOSING_RATE_WINDOW_MS = 15m`, `TIINGO_FX_REOPEN_GRACE_MS = 15m` 분리. 유효 백업 부재 시 7,200초 마지막 Tiingo 유지는 `DISPLAY_FALLBACK_WORKFLOWS`로 한정해 3분 장애 대기시간이 5분 견적 기준보다 짧아도 장애 Tiingo가 견적·실행에 쓰이지 않게 보완. 기존 환경변수 전수 점검 결과 장애·휴장 상수를 덮어쓰는 변수는 없음을 확인.
  - **작업 B (`usd-krw-rate.policy.ts`, `fx-rate-snapshot-query.ts`, `portfolio-valuation.service.ts`, `usd-krw-mode-history.service.ts`):** 2단계 `evaluateUsdKrw` 도입(업무별 엄격 검증 실패 시 타 공급처 전환 금지·안전 차단). `selectUsdKrwAtOrBefore`와 일괄 SQL `findUsdKrwRatesAtOrBefore`를 `evaluateUsdKrw(..., workflow: 'season_settlement')`로 통합. 과거 조회·`admin_manual` 폴백에 `capturedAt <= valuationAt` 일관 적용. 과거 `TIINGO_FX_ENABLED` 전환·롤백 이력 보존을 위해 최소 독립 테이블 `fx_provider_mode_history` 추가(`20261226120000_add_fx_provider_mode_history`, FK 없음, 기존 데이터 완전 하위 호환).
  - **작업 C (`fx-market-calendar.ts`, `tiingo-fx.service.ts`, `usd-krw-refresh.service.ts`):** 추정 12/24·12/31 규칙 제거, `FxSpecialClosure` 구조 도입(현재 빈 배열). `isClosingRate` 상한(`<= closedAt`) 및 미래 시세 거부(`effective_at_in_future`), 수집 단계 마감 이후 시세 저장 거부(`market_closed`), 재개장 유예 만료 사유 `fx_reopen_quote_missing` 분리, `findRepresentativeTiingoCandidate` 및 오픈 세션 중 휴장 구간(`(previousCloseAt, openedAt)`) 이상치 배제 적용.
  - **진단 및 스모크 (`usd-krw-collection-status.ts`, `tiingo-fx-collector.service.ts`, `source-selection-diagnostics.ts`, `scripts/tiingo-fx-smoke.ts`):** `/readiness` `usdKrw.state`(9종 운영 상태)와 `tiingo.lastRecoveredAt` 추가, 장애 중 표시 폴백을 정상 `activeSource: tiingo_fx_usdkrw`로 오표시하던 결함 수정, 복구 전환 사유 `tiingo_recovered` 및 과거 시점 진단 설명 추가.
  - **작업 D & CI (`.github/workflows/ci.yml`, 단위·통합 테스트):** 정책 변경에 따라 구형 "수출입은행/ExchangeRate-API 60~120초 `capturedAt` 만료"를 전제하던 테스트(`fx.execute`, `general-account-fx`, `wallet-fx-transfer`, `market-execution`, `limit-on-close-us`)만 Tiingo 모드 정합성에 맞게 보완(검증 완화 없음). CI에 `TIINGO_FX_ENABLED=true` E2E 및 독립 DB 기반 10종 PostgreSQL 통합 회귀 단계 추가.
- **검증:**
  - 정적·빌드: `lint:candles:check`, `format:candles:check`, `lint:accounts:check`, 변경 provider 9파일 ESLint(`--max-warnings=0`), `typecheck`, `build`, `diagnostic-enforcement.cjs backend` 모두 PASS.
  - 단위·E2E: 백엔드 Jest 단위 397/397 스위트 6,356/6,356건 PASS(`express` 미설치로 기존 실패하는 `auth-email.service.spec.ts` 제외, DB 통합 97스위트 opt-in skip). E2E `TIINGO_FX_ENABLED=false` 489/489 PASS, `TIINGO_FX_ENABLED=true` 489/489 PASS.
  - PostgreSQL 17.9(`Etc/UTC`) 통합: 112개 마이그레이션 적용 후 `prisma migrate diff --exit-code` 차이 0건. `TIINGO_FX_ENABLED=false` 20종 핵심 통합 스위트 PASS(`general-season` 17항목 포함). `TIINGO_FX_ENABLED=true` 11종 핵심 통합 스위트(`fx.execute`, `general-account-fx`, `wallet-fx-transfer`, `orders.execute`, `market-execution`, `limit-on-close-us`, `valuation-snapshot-consistency`, `season-settlement-exclusion-race`, `season-final-qualification`, `usd-krw-rate` 9항목, `general-season` 17항목) 모두 PASS.
  - **미완료·미검증 항목:** 실제 Tiingo API 호출(`pnpm smoke:tiingo-fx`는 로컬에 `TIINGO_API_TOKEN` 부재로 `NOT_RUN`), 외환시장 실제 개장 중 실시간 갱신 간격 및 여름철 EDT/EST 마감·재개장 실데이터 확인, GitHub Actions 원격 실행, 운영 DB 마이그레이션 및 배포.
- **운영 배포 시 필요 조치:** `20261226120000_add_fx_provider_mode_history` 마이그레이션 배포 → 외환시장 정상 개장 시간에 `pnpm smoke:tiingo-fx` 실행 확인 → 기존 Render 환경변수(`PROVIDER_FX_RATE_QUOTE_FRESHNESS_SECONDS`, `PROVIDER_FX_RATE_DISPLAY_FRESHNESS_SECONDS` 등) 점검 후 `TIINGO_FX_ENABLED=true` 활성화.

## 2026-12-26 — Tiingo USD/KRW 환율 도입 · 환율 수집/유효성/장애 대응 개편 (`main`, 미커밋, 기준 `fa9f2336`, 백엔드·프런트)

**의도: 환율을 실제 시장에 가깝게 유지하고, 외환시장이 쉬거나 외부 API가 실패해도 주문·환전·평가가 불필요하게 멈추지 않게 한다. 오래된 환율로 거래되거나 공급처 전환으로 차익이 생기는 일은 막는다.** 상세 계약: `backend/docs/usd-krw-rate-system.md`. 스위치 `TIINGO_FX_ENABLED`의 기본값은 `false`이며, 운영에는 켜지 않았다. DB 스키마·마이그레이션·수수료·견적 허용 범위·원장 처리는 바꾸지 않았다.

- **기존 장애의 원인 (코드로 확인):** 수출입은행 환율은 하루 한 번 고시되는데 받은 시각이 60초/300초를 넘으면 만료로 보았다. 그래서 주문마다 같은 고시를 다시 받아야 했고, 그 요청이 실패하면 유효한 고시가 있어도 USD 주문·환전이 503이 됐다. 실패한 수집 작업은 60초마다 재시도했다. `error.cause`를 버려 로그로는 원인을 알 수 없었다. **2026-12-26에 수출입은행 요청이 왜 실패했는지는 확인되지 않았다.**
- **수집 (`providers/tiingo/tiingo-fx-collector.service.ts`, `tiingo-fx.service.ts`):** 한 서버만 30초마다 `/tiingo/fx/usdkrw/top`을 읽는다(Redis lease). `effectiveAt`은 Tiingo의 시세 시각, `capturedAt`은 받은 시각이다. 같은 시세는 저장하지 않으므로 다시 받아도 유효기간이 늘지 않는다. 429는 `Retry-After`를 따른다. 미국주식 Tiingo와는 토큰만 공유한다.
  - Ops 작업이 아니라 별도 타이머인 이유: 30초 주기를 넣으려면 공용 tick이 빨라져 다른 작업에 영향이 가고, 감사 행이 하루 약 2,900개 늘어난다.
- **선택 정책은 한 곳 (`providers/usd-krw-rate.policy.ts`):** 주문, 지정가 체결, 환전, 지갑, 보유, 홈, 기록, 자산 목록, 랭킹, 정산이 모두 이것을 쓴다. **환율을 읽는 코드를 추가하면 `findUsdKrwProviderSnapshotCandidates` + `selectUsdKrwProviderSnapshot`을 쓴다.** 공급처는 저장된 행과 시각만으로 정해지므로 동시 요청이 서로 다른 공급처를 쓰지 않는다.
  - 우선순위: Tiingo 중간가 → 수출입은행 최근 영업일 고시 → ExchangeRate-API(꺼져 있으면 호출 0). 관리자 수동 환율의 범위는 그대로다.
  - 운영 중: 실행 60초, 견적 300초, 표시·평가 7,200초. 시세 시각과 받은 시각이 모두 기준 안이어야 한다.
  - 휴장(`fx-market-calendar.ts`): 뉴욕 시각 금 17:00~일 20:00, 12/24·12/31 16:00~다음 날 20:00. 마감 직전 15분 안의 시세로 정상 서비스하고, 재개 후에는 15분까지만 쓴다.
  - 장애: 운영 중 15분간 새 시세가 없으면 백업으로 바꾼다. 백업은 마지막 Tiingo와 환전 20bps, 그 밖의 업무 200bps 이내일 때만 쓴다. 20bps는 기본 환전 수수료 0.1%의 왕복 비용이다. **환전 수수료를 낮추면 이 값도 낮춰야 한다.**
  - 복구와 3% 초과 급변은 서로 맞는 새 시세 3건을 확인한 뒤 받는다.
- **요청 시 복구 (`usd-krw-refresh.service.ts`):** 쓸 환율이 없을 때만 금융 트랜잭션 밖에서 한 번 조회한다. 동시 요청은 한 호출을 나눈다.
- **과거 시점:** 그때까지 서버가 받아 둔 행만 쓴다. Tiingo 행이 없던 시점은 이전 우선순위 그대로다. 스위치와 무관하므로 롤백해도 지난 결과가 바뀌지 않는다. **스위치를 꺼도 달라지는 점:** 시즌 정산이 종료 뒤에 받은 고시를 쓰지 않는다.
- **수출입은행 (`ensureDailyNotice`):** 스위치가 켜지면 영업일 고시를 하루 한 번만 받는다. 실패하면 10분 뒤에 다시 시도한다.
- **진단:** 관리자 진단과 `/readiness`의 `usdKrw`에 공급처별 제외 이유, 시장 상태, 실패 분류(`dns`·`tls`·`timeout` 등), 마지막 전환이 나온다. 환율 값, URL, 키, 응답 본문은 남기지 않는다.
- **앱:** 환전 화면에 "외환시장 휴장 중이라 마지막 환율을 적용합니다." 한 줄을 추가했다. API에는 선택 필드 `market`만 늘어 이전 앱도 그대로 동작한다.
- **검증:**
  - 백엔드 전체 jest 6,332건, e2e 489건(스위치 끔·켬 각각), 프런트 전체 테스트 PASS. typecheck·build·lint·진단 게이트 PASS.
  - 새 PostgreSQL 통합 테스트 8개(`scripts/usd-krw-rate-integration.ts`)는 DB와 앱의 시각을 함께 옮겨 운영·휴장·장애·재개를 재현한다. CI에 추가했다.
  - 기존 PostgreSQL 통합 테스트: 스위치를 끈 상태로 PASS. 켠 상태에서는 `wallet-fx-transfer`, `market-execution`, `limit-on-close-us`가 이전 정책("오래전에 받은 고시는 만료")을 단언하는 지점에서 멈춘다. 정책이 바뀐 결과이며 CI는 끈 상태로 실행한다. `limit-on-close-us`는 그 시나리오를 뺀 25개가 켠 상태에서도 PASS다.
  - **통과로 보지 않는 것:** 실제 Tiingo API 수신(로컬에 토큰 없음, `NOT_RUN`), 실기기 화면, GitHub Actions. `auth-email.service.spec.ts`는 로컬에 `express` 모듈이 없어 실행되지 않는다(이번 변경과 무관).
- **켜기 전에 할 일:** 외환시장 운영시간에 `pnpm smoke:tiingo-fx`로 실제 갱신 간격을 본다. 새 시세 간격이 60초를 자주 넘으면 그동안 주문·환전 실행이 거절된다. 순서와 환경변수는 상세 계약 9절에 있다. 롤백은 `TIINGO_FX_ENABLED=false`다.
- **남은 확인:** 12/31 휴장 시각은 12/24를 준용한 값이다. 목록에 없는 휴장은 장애로 처리되며, 그때 고시가 20bps 넘게 벌어지면 환전이 멈춘다.

## 2026-12-25 (6) — 일반모드 개발시즌 로컬 테스트 환경 (`main`, 미커밋, 기준 `13a12a85`, 개발용 스크립트·문서만)

**의도: 일반모드 시즌의 시작·참여·순위·정산·전환을 내 컴퓨터에서 실제 시세로 확인할 수 있게 한다. 운영 DB에는 어떤 경로로도 닿지 않게 한다.** 제품 코드, 시즌 정책, DB 스키마는 바꾸지 않았다. 사용법과 주의사항: `backend/docs/local-season-test.md`.

- **실행 도구 (`backend/scripts/local-season-test.ts`, `pnpm local:season <명령>`):** `backend`·`web`·`prepare`·`start`·`join`·`status`·`cleanup`·`check`. 매번 `export`할 필요가 없다.
- **운영 분리 (`scripts/lib/local-season-env.ts`):** `.env.local`이 운영 DB를 가리키고, `export`에서 빠진 키는 백엔드가 그 파일로 채운다. 실제로 기존 실행 방식에서는 KIS 조회와 캔들 동기화가 켜져 있었다. 그래서 서버 주소는 `.env.development`에서만 읽고, env 파일의 다른 키는 유지 목록 외에 모두 비우거나 고정한다. 접속한 서버가 Docker 컨테이너 자체인지 서버 식별자로 비교하고, 다르면 멈춘다.
- **테스트 계정 `SeasonTest01`~`09`:** 가입은 `AuthService.signup`(인증번호는 메모리로만 전달), 개설·환전·매수는 실행 중인 백엔드의 API를 쓴다. 지갑·보유·체결 행을 직접 쓰지 않는다. 고정된 멱등키로 재실행해도 중복되지 않는다. 비밀번호는 Git에서 제외되는 `backend/.env.season-test`에만 있다.
- **자동 참여:** 시즌이 시작되면 위 9개 계정만 로그인해 `season-entry`에 이어가기를 보낸다. `dev_gs_` 시즌에만 보낸다. 기준금 산정과 중복 방지는 서버의 기존 로직이다. 상시 기능으로 제품에 넣지 않았다.
- **주의:** `cleanup`은 시즌 기록만 지우고 거래·잔액·초기화 결과는 되돌리지 않는다. 주식 시세를 받지 않으므로 주식 보유 계정은 초기화만 확정할 수 있다.
- `dev-general-season.ts`는 `DEV_PREFIX`를 export한 것 말고는 그대로다.

## 2026-12-25 (5) — 일반시즌 참여 방식 변경 · 시즌 전환 안정성 보완 (`main`, 미커밋, 기준 `0fff17f7`, 백엔드·프런트·DB)

**의도: 이전 시즌 결과와 지금 자산을 먼저 본 뒤에 이어갈지 초기화할지 고르게 한다. 시즌 성과는 그 선택을 확정한 순간부터만 잰다.** (3)차의 "시작 전에 미리 선택하고 서버가 시작 때 처리"를 "시작 뒤 첫 진입에서 직접 확정"으로 바꿨다. 이어가기는 보유·주문·투자원금·개인 수익률이 그대로 이어져 장기 투자의 연속성을 지킨다. 접속하지 않은 기간의 손익은 시즌 성과에서 빼서, 이미 오른 수익을 보고 골라 담을 수 없게 했다. 운영 시즌 생성·승인, 운영 DB 변경, 개발시즌 생성, 공지사항 수정은 하지 않았다. 정책·API 기준: `backend/docs/general-season-contract.md` 3·6·7·9·10절.

- **바꾸기 전의 문제 (코드로 확인):**
  1. 초기화를 예약한 계정은 시작 시각이 아니라 작업기가 그 계정을 처리하는 순간에 초기화됐다. 시작 직후부터 처리 전까지(보통 몇 분, 지연되면 더 길게) 한 거래도 함께 지워졌다. 계약 문서에도 그렇게 적혀 있던 동작이다.
  2. 선택은 시작 전 일정(`choice_opens_at`)에 묶여 있어 일정 변경·지연과 예약된 초기화가 어긋날 수 있었다.
  3. 모든 일반계정이 자동 참가해, 접속하지 않은 회원도 기준금·순위·티어 모수에 들어갔다.
  4. 다음 시즌이 바로 이어지면 앱은 이전 시즌의 정산 완료를 알 수 없었다(`/current`가 새 시즌만 알려 줌). 지난 시즌 결과가 앱을 다시 켤 때까지 갱신되지 않았다.
- **참여 = 참여 행 하나 (`general-season-entry.service.ts`):** `general_season_entries` 행의 존재가 곧 확정이다. 별도 플래그나 새 테이블은 없다. `POST /trading-accounts/:accountId/season-entry`가 계정 행을 잠그고 한 트랜잭션에서 처리한다. 같은 선택의 재시도는 처음 결과를 돌려주고, 확정 뒤의 다른 선택은 409다. 시즌 중 만든 계정은 선택 없이 1,000만 원으로 참여한다(**2026-12-28 (2)에 없앴다. 지금은 모든 계정이 직접 확정한다**).
- **기준금:** 이어가기는 확정 순간의 총자산(`carry_over`), 초기화는 1,000만 원이다. 둘 다 0%에서 시작한다. 평가할 수 없으면 참여를 만들지 않고 거절한다. 경계 처리(`season-boundary.service.ts`)는 이제 종료 시즌의 최종 총자산만 확정한다.
- **확정 전 거래 제한 (`season-entry-gate.ts`):** 새 금융 명령만 서버가 거절한다. 계정 잠금 안, 멱등 재시도 확인 뒤에 부른다. 이미 등록한 주문·조건주문·익절/손절의 체결, 취소, 증거금 관리, 청산에는 넣지 않았다. **새 주문 경로를 추가하면 여기도 불러야 한다.**
  - 사용자가 직접 하는 선물 축소·종료는 허용했다. 위험만 줄이고, 시세가 없어 확정할 수 없는 순간에도 닫을 수 있어야 하기 때문이다.
  - 확정이 끝나기 전에 시작된 요청은 잠금을 기다렸다가 순서가 와도 거절된다. 이전 자산을 보고 보낸 주문이 초기화된 자산을 쓰지 못한다.
- **초기화와 지난 정산의 순서:** 최종 총자산은 초기화가 정리하는 행으로 재구성한다. 그래서 초기화 전에 **그 계정의** 지난 시즌 마감을 먼저 확정하고, 아직이면 `PREVIOUS_SEASON_PENDING`으로 거절한다. 전체 정산은 기다리지 않는다. 이어가기는 기다릴 이유가 없어 막지 않는다.
- **폐지한 사전 선택:** `general_season_choices`와 `choice_opens_at`은 읽지도 쓰지도 않는다. 기존 행은 지우지 않았고 어떤 초기화도 일으키지 않는다. 구버전 앱의 `PUT …/choice`는 항상 409다. `SeasonChoiceSheet`는 삭제했다.
- **앱:** 새 화면 `GeneralSeasonEntryScreen`이 시즌 소개 → 지난 결과 → 현재 자산·보유·미체결 → 선택 → 최종 확인 순으로 보여 준다. 처음에는 아무것도 선택돼 있지 않고 초기화는 확인을 한 번 더 받는다. 일반모드에 들어올 때마다 홈에서 한 번 열리며 닫을 수 있다(`useSeasonEntryOffer`). 닫은 뒤에는 홈의 시즌 줄과 주문·선물·지갑의 안내에서 다시 연다. 응답을 못 받으면 같은 요청으로 결과만 확인한다.
- **지난 결과 자동 갱신 (`useGeneralSeason.ts`):** `/current`가 마지막 정산 시즌(`latestSettled`)과 내 직전 시즌(`previous`)을 함께 준다. 정산 완료, 앱 복귀, 연결 복구 때 결과·랭킹을 다시 읽는다. 결과 캐시는 회원별로 나눴고, 결과 화면은 집계 중인 시즌이 있을 때만 60초마다 확인한다.
- **DB:** `20261225180000_general_season_entry_confirmation`. enum 값 `carry_over` 추가와 `choice_opens_at` NULL 허용뿐이며 기존 행은 건드리지 않는다. 운영에는 적용하지 않았다.
- **개발시즌 명령 변경:** `--choice`가 없어졌다. `pnpm dev:general-season -- --minutes 10 --seasons 3 --lead 2`(loopback DB 전용), 확인은 `status`, 정리는 `cleanup`. 선택 화면을 보려면 **시즌 시작 전에 만든** 일반계정이 있어야 한다(2026-12-28 (2)부터는 언제 만들었든 된다). 운영 CLI `prepare`·`reschedule`의 `--choice-opens-at`도 없앴다.
- **검증:**
  - 백엔드: 실제 PostgreSQL 16에서 시즌 주기 17항목·초기화 15항목 PASS(동시 확정, 확정과 주문·체결 경합, 중간 실패 원복, 지난 정산 보존, 사전 선택 행 무시 포함). 전체 jest 6,201건, e2e 489건(앱 476·탈퇴 5·프로필 8) PASS. build·`lint:accounts:check` PASS. 빈 DB에 전체 migration 적용 후 스키마 차이 없음.
  - 프런트: 전체 테스트 4,477건, typecheck, `lint:accounts:check`(새 화면 추가), `lint:guides:check`, `export:web` PASS. RN-Web 348화면(320/360/390/430px × 글꼴 1/1.3/2배 × 라이트/다크, 흐름 9개) 문제 0건.
  - **통과로 보지 않는 것:** `futures.integration.spec.ts`(PostgreSQL)와 `auth-email.service.spec.ts`는 로컬에서 실패한다. 기준 커밋에서도 똑같이 실패하며(각각 WSL 시계 역행, `express` 의존성 없음) CI에서 확인해야 한다. 실기기(iOS/Android), GitHub Actions, 운영 규모의 처리 시간은 실행하지 않았다.
- **첫 시즌을 열기 전에 할 일:**
  - 구버전 앱에는 참여 화면이 없어 시즌이 시작되면 새 거래를 할 수 없다. 새 앱을 배포하고 최소 버전을 올린 뒤 시즌을 승인한다.
  - 공지사항 "일반모드의 보상과 계정 초기화"는 광고 초기화 기준이라 시즌부터 맞지 않는다. 문구 변경은 별도 승인 사항으로 남겼다.
  - 위 migration을 포함한 운영 배포와 시즌 승인은 각각 별도 승인이 필요하다.

## 2026-12-25 (4) — Trading Class 퀘스트 안내 카드 배치 개선 (`main`, 미커밋, 기준 `c84f8b2d` · 검토 기준 `8ea7b9e8`, 프런트만)

**의도: 작은 화면·확대 글꼴·키보드 표시 환경에서 퀘스트 안내 카드가 강조 대상이나 조작해야 할 버튼·입력란을 가리지 않도록, 대상 가시 영역은 그대로 유지한 채 카드 배치 가능 영역만 앱 전체 안전 영역까지 확장한다.** 퀘스트 단계·완료 조건·보상·문구·기능 잠금 정책, 주문 확인·체결·수수료·증거금·청산 로직, 퀘스트 미진행 시 주문 화면 UI/UX, 백엔드·DB 스키마는 변경하지 않았다.

- **확인한 실제 원인:**
  1. **스크롤 뷰포트에 묶인 카드 배치 (`QuestGuideOverlay.tsx`):** `CHROME_TARGETS`와 `SHEET_VIEWPORT`를 제외한 모든 대상은 카드 배치 영역(`area`)을 `VIEWPORT_TARGET`(`order-viewport`, `futures-viewport` 등)으로 제한했다. 12-24 통합 개편 이후 주문/선물 화면은 상단 고정 헤더·탭과 하단 고정 주문 영역이 생겨, 320×640(인셋 24/48)에서는 `futures-viewport`가 ~160px, 320×740·글꼴 2배에서는 `order-viewport`가 ~205px만 남았고, 360px·1.3배 및 390px·1.5배의 `포지션` 탭에서는 포지션 카드가 뷰포트 대부분을 채웠다. 그 결과 어둡게 가려진 상단 헤더·하단 주문 영역에 충분한 빈 공간이 있는데도 카드가 `숏(Short)`·주문 유형 버튼·입력란·미리보기·`포지션 종료` 위를 덮었다.
  2. **보유·포지션 탭 뷰포트 하단 안전 영역 누락:** `order-viewport`/`futures-viewport`는 하단 주문 영역이 숨겨지는 `보유`·`포지션` 탭에서 창 끝까지 내려가는데, 기존 `area`가 `screenArea`로 교차 제한되지 않아 하단 시스템 바 인셋 안으로 들어갈 여지가 있었다.
  3. **추가 발견 — 320×740·글꼴 2배에서 `futures-funding` 대상 언마운트 (`FuturesScreen.tsx`):** `useCompactTradingChrome`은 본문 여유가 부족하면 상단 가격 행과 하단 `FooterFigures`를 접는다. 320×740·글꼴 2배의 선물 퀘스트 0단계(1배 학습 잠금 문구 포함)에서 키보드 없이도 `chrome.compact === true`가 되어 `FooterFigures` 안의 `가용 증거금`(`futures-funding`) 자체가 언마운트되었고, 이로 인해 안내 카드와 `다음` 버튼이 전혀 나타나지 않고 멈췄다.
- **구현 (`questGuideModel.ts`, `QuestGuideOverlay.tsx`, `FuturesScreen.tsx`):**
  - **대상 가시 영역과 카드 배치 영역 분리 (`QuestGuideOverlay.tsx`):** 스크롤 대상의 가시성 클리핑(`clip`)과 링 경계(`holeBounds`)는 기존대로 `viewportArea`(시트 대상은 `sheet ∩ screenArea`, 고정 크롬 대상은 `screenArea`)를 유지한다. 따라서 고정 헤더 뒤나 하단 고정 영역 아래로 스크롤돼 가려진 대상은 절대 강조되지 않는다. 반면 카드 배치에는 `screenArea`(상·하·좌·우 시스템 안전 영역 인셋과 키보드 상단 반영)를 확장 가능 영역으로 넘기고, 우선 영역(`area`)도 `viewportArea ∩ screenArea`로 안전 영역을 보장한다. `sameFrame`에 `screenArea`를 포함해 안전 영역·키보드 변화에 즉시 반응하면서도 1px 이하 노이즈에는 흔들리지 않게 했다.
  - **단계적 배치 우선순위 (`layoutGuideCard`, `questGuideModel.ts`):** 기존 `placeGuideCard`를 재사용해 (1) 우선 `area`에 전체 카드(겹침·스크롤 없음) → (2) 부족하면 `screenArea`에 전체 카드(겹침·스크롤 없음) → (3) 여전히 부족하면 `area`에 압축 카드(스크롤·겹침 없음) → (4) 최종적으로 `screenArea`에 압축 카드(필요 시 본문 스크롤, 그래도 안 들어가면 `overlaps: true`로 기존 `다른 항목 보기` 대상별 순차 안내 발동) 순으로 배치한다. 기존 일반·큰 화면에서 뷰포트 안에 온전히 들어가던 단계는 위치가 바뀌지 않는다.
  - **선물 `futures-funding` 단계 보호 (`FuturesScreen.tsx`):** `FuturesFooter`에 `compact={chrome.compact && guide?.highlightedTarget !== 'futures-funding'}`만 적용했다. 상단 헤더는 그대로 압축된 채 0단계에서 `가용 증거금` 대상만 유지되고, `다음`으로 넘어가거나 퀘스트 미진행 상태에서는 기존과 100% 동일하게 동작한다.
- **테스트 보완:**
  - `questGuideModel.test.ts`: `layoutGuideCard`의 4단계 우선순위(기존 뷰포트 유지, 320×640 확장 배치, 360px/390px 포지션 카드 상단 헤더 배치, 본문 스크롤, 압축 뷰포트 유지, 전체 화면 초과 시 `overlaps` 반환, 메시지 카드 확장) 단위 테스트 추가.
  - `QuestGuideOverlay.test.ts`: 기존 축소·스크롤 테스트 2건의 모의 화면 높이를 실제 단말기 비율(`root` 320×574 / 320×654)에 맞춰 보정하고, 확장 배치·상단 헤더 배치 및 좌우/상하 안전 영역 준수·스크롤 가림 대상 비강조 및 부분 클리핑·키보드 표시/해제 전환 단위 테스트 4건 추가.
  - `FuturesLearningGate.test.ts` · `futuresHarness.cjs`: 320×740·2배 환경에서 `futures-funding` 단계일 때만 `가용 증거금`이 유지되고 다음 단계에서 다시 접히는 단위 테스트 추가.
  - `questSpotlightBrowser.cjs`: `cardInSafeArea`(상·하 안전 영역 인셋 준수) 실패 조건을 추가하고, `포지션 종료`를 키보드 `Enter` 우회 대신 실제 포인터 `.scrollIntoViewIfNeeded() + .click()`으로 강화했으며, 교차 테마 확인용 선택 환경변수 `QUEST_SPOTLIGHT_THEME`를 추가했다.
- **검증:**
  - 프런트 단위·정적 검사: `npm run lint:accounts:check` PASS, `npm run lint:guides:check` PASS, `npm run typecheck` PASS, `npm run test` **4,439/4,439 PASS**(0 fail, 0 skip), `EXPO_NO_TELEMETRY=1 HOME=/tmp/expo-home npm run export:web` PASS.
  - `questSpotlightBrowser.cjs` 전 7개 설정 + 교차 테마(각 10/10 퀘스트, 76단계):
    - `base`(390×844 라이트 1x): 76표본, 문제 0, 안전영역 위반 0, 페이지 오류 0 PASS
    - `nav3`(390×844 라이트 1x, 인셋 24/48): 76표본, 문제 0, 안전영역 위반 0, 페이지 오류 0 PASS
    - `wide`(430×932 라이트 1x, 인셋 24/48): 76표본, 문제 0, 안전영역 위반 0, 페이지 오류 0 PASS
    - `small`(320×640 라이트 1x, 인셋 24/48, 강화 검증): 77표본(`fx` 1건 순차 안내), 문제 0, 안전영역 위반 0, 페이지 오류 0 PASS
    - `compact`(320×740 다크 2x Reduced Motion, 강화 검증): 76표본, 문제 0, 안전영역 위반 0, 페이지 오류 0 PASS
    - `mid`(360×780 라이트 1.3x, 인셋 24/24, 강화 검증): 77표본(`fx` 1건 순차 안내), 문제 0, 안전영역 위반 0, 페이지 오류 0 PASS
    - `large`(390×844 라이트 1.5x, 인셋 24/48, 강화 검증): 77표본(`fx` 1건 순차 안내), 문제 0, 안전영역 위반 0, 페이지 오류 0 PASS
    - 교차 테마: `small` 다크 모드(77표본, 문제 0 PASS), `compact` 라이트 모드(76표본, 문제 0 PASS)
  - `beginnerBrowser.cjs`: 전체 파트(A·B·R·V·C·D·E·F·G, 19레이아웃·12흐름, 라이트/다크·320/360/390/430·1x/2x) PASS.
  - `FULL_QUEST_BROWSER=1`: 기본 설정(390×844 라이트 1x) 8개 트레이딩 퀘스트(10/10 완료) PASS, `QUEST_COMPACT=1`(320×740 다크 2x) 8개 트레이딩 퀘스트(10/10 완료) PASS.
- **회귀·자체 검토 결과:**
  - `base` 스크린샷 대조로 일반 화면에서 불필요한 카드 이동이 없음을 확인했고, `small`/`compact`/`mid`/`large` 스크린샷에서 숏 버튼·주문 유형·입력란·미리보기·보유·포지션 카드·`가용 증거금`의 겹침 해소와 안전 영역 여백을 확인했다.
  - 변경된 모든 테스트 단언은 원시값/boolean 비교만 사용해 대형 객체 출력(OOM) 위험이 없다.
- **잔여·미검증 사항:**
  - 브라우저 검증은 모두 RN-Web(Playwright/Chromium) 관찰이며, 샌드박스 내 한글 시스템 글꼴(`fonts-nanum` 등)이 없어 브라우저 스크린샷의 한글은 폴백 글리프로 렌더링되었다(배치 계산 자체는 실제 측정 높이 기반).
  - 실기기(iOS/Android)의 실제 소프트웨어 키보드 애니메이션, 시스템 안전 영역(노치/제스처 바/3버튼 바), 한글 시스템 글꼴 1.3~2배 확대 및 VoiceOver/TalkBack은 실기기 확인이 필요하다.
  - GitHub Actions 및 백엔드 테스트는 백엔드 무변경으로 실행하지 않았다.
- **주요 변경 파일 (미커밋, `HEAD` `c84f8b2d`):**
  - 제품 코드: `frontend/src/features/quest/questGuideModel.ts`, `frontend/src/features/quest/QuestGuideOverlay.tsx`, `frontend/src/screens/futures/FuturesScreen.tsx`.
  - 테스트·문서: `frontend/src/features/quest/questGuideModel.test.ts`, `frontend/src/features/quest/QuestGuideOverlay.test.ts`, `frontend/src/screens/futures/FuturesLearningGate.test.ts`, `frontend/test/futuresHarness.cjs`, `frontend/test/browser/questSpotlightBrowser.cjs`, `frontend/test/browser/README.md`, `HANDOVER.md`.

## 2026-12-25 (3) — 일반모드 시즌제 도입 (`main`, 미커밋, 기준 `8ea7b9e8`, 백엔드·프런트·DB)

**의도: 일반모드의 장기 투자 기록은 이어가면서 3개월마다 새로 겨룰 수 있게 한다. 코드 배포와 시즌 오픈은 서로 다른 일이다.** 운영자가 승인한 시즌이 없으면 일반모드는 지금과 똑같이 동작한다. 운영 시즌을 만들거나 승인하지 않았고 운영 DB도 건드리지 않았다. 정책·API·운영 절차의 기준 문서: `backend/docs/general-season-contract.md`.

- **왜 시즌모드의 `seasons`를 쓰지 않았나:** 그 테이블에는 참가자별 계정, 보상, 최종 순위 자격, launch 규칙이 함께 묶여 있다. 여기에 얹으면 두 정책이 같이 바뀐다. 그래서 `general_seasons`와 참가·선택·경계 가격 테이블을 따로 두고, 정렬·티어·평가·초기화 원장처럼 규칙이 같은 함수만 함께 쓴다.
- **시작은 승인으로만 (`general-season.policy.ts`, `scripts/general-season.ts`):** `draft`는 날짜가 지나도 열리지 않고, DB CHECK도 승인 기록 없는 활성화를 막는다. 환경변수 스위치는 없다. 승인한 시즌은 재배포 없이 시작 시각에 열린다.
- **시즌 기준금 (`season-boundary.service.ts`, `boundary-valuation.ts`):** 시작·종료 시각의 총자산은 나중에 처리해도 그 시각의 값이어야 한다. 현재 잔고가 아니라 원장·체결을 되돌려 계산하고, 경계 가격은 한 번 고정해 모든 계정이 같은 값을 쓴다. 평가할 수 없으면 기다린다. 0원이나 초기 자본으로 대신하지 않는다.
- **초기화 (`general-season-reset.writer.ts`):** 시즌당 1회 무료 초기화와 전환 시 초기화가 같은 처리다. 보유·선물·주문·예약을 한 트랜잭션에서 정리하고, 가짜 체결·청산·손익은 만들지 않는다. 정리한 내용은 `general_account_resets`에 남는다. 횟수는 카운터가 아니라 성공한 초기화 행의 유니크 인덱스로 제한한다.
- **광고 자금 종료 (`general-season-state.ts`):** 첫 승인 시즌이 시작되면 광고 500만 원과 광고 초기화는 서버에서 끝난다. 구버전 앱에는 이미 알고 있는 "비활성" 응답을 준다. 시작 뒤 도착한 광고 검증도 지급하지 않는다. 배너 광고와 Meta SDK는 그대로다.
- **앱:** 시즌 중에는 일반계정의 커뮤니티 탭이 리그(랭킹 | 커뮤니티)가 된다. 랭킹은 시즌모드 화면을 그대로 쓰고 데이터 출처만 바꾼다(`RankingScreen`의 `source`). 홈에는 시즌 한 줄과 티어, 헤더에는 보상 대신 초기화가 나온다. 지난 시즌 결과는 랭킹 헤더와 MY › 전적에서 본다. 시즌이 바뀌어도 앱을 다시 켤 필요가 없다(`useGeneralSeason.ts`).
- **DB:** `20261225120000_add_general_season_enums`, `20261225120100_add_general_seasons`. 추가만 하고 기존 행은 바꾸지 않는다. `general_account_resets`의 광고 전용 열 3개가 NULL을 허용하게 됐고, 금액 CHECK는 광고 초기화의 규칙을 유지한 새 CHECK로 바뀌었다.
- **개발시즌:** `pnpm dev:general-season -- --minutes 10 --seasons 3 --lead 2 --choice 1`(loopback DB 전용). 정리는 `cleanup`. 이번 작업에서 만들어 두지 않았다.
- **검증:**
  - 백엔드: 전체 jest 6,199건(DB 전용 스위트는 따로), e2e 487건, 실제 PostgreSQL 16에서 시즌 주기 16항목·초기화 7항목과 기존 DB 통합 스위트 PASS. typecheck·build·변경 파일 lint PASS.
  - 프런트: 전체 테스트·typecheck·`lint:accounts:check`·`lint:guides:check` PASS. RN-Web 렌더 197화면(320/360/390/430px × 글꼴 1/1.3/2배 × 라이트/다크)과 초기화·선택·시즌 전환 흐름 PASS.
  - 실행하지 않은 것: 실기기(iOS/Android), GitHub Actions, 운영 데이터 규모의 경계 처리 시간 측정.
  - 기존 실패: `auth-email.service.spec.ts`는 로컬 의존성에 `express`가 없어 시작하지 못한다(HEAD에서도 같음).
- **남은 것:**
  - 배포는 백엔드(마이그레이션 포함) 먼저, 앱은 그다음이다. 구버전 앱은 시즌 중에도 거래할 수 있지만 랭킹·초기화 화면이 없다.
  - 첫 시즌 전에 공지사항의 보상·초기화 문단을 바꾸거나 관리자 공지로 알려야 한다(계약 문서 §13).
  - 경계 시각에 가격이 없는 종목이 있으면 그 계정의 처리와 정산이 기다린다. 시작·종료 직후 `status`를 보고 `pin-price`나 `exclude-entry`로 풀어야 한다.
  - 유료 초기화는 만들지 않았다.

## 2026-12-25 (2) — 관리자 신고내역 권한 재확인 · 기존 실패 테스트 3건 · 브라우저 회귀 스크립트 갱신 (`main`, 미커밋, 기준 `4f2ff80f`, 프런트만)

**의도: 관리자 권한을 잃은 뒤에는 이미 읽은 신고 내용이 다시 보이지 않게 하고, 화면 개편 뒤로 멈춰 있던 테스트를 현재 제품 동작 기준으로 되살린다.** 주문·체결·예약·수수료·원장·청산·시즌 정책, 멱등성·재시도 정책, 신고 보존·개인정보 정책, DB 스키마, 백엔드 코드는 변경하지 않았다.

- **관리자 신고내역 (`AdminReportParts.tsx`, 목록·상세 화면):**
  - 실제 원인: 서버는 요청마다 DB의 역할을 다시 읽어 403을 주지만, 앱이 다시 묻지 않는 구간이 있었다. 상세는 다시 들어와도(focus) 읽지 않았고, 앱이 백그라운드에서 돌아와도 읽지 않았다. 전역 `retry: 1`이 403도 한 번 더 보내 그동안 이전 내용이 남았고, 캐시는 화면을 닫은 뒤 5분간 살아 있었다.
  - 판정은 서버가 한다. 두 화면은 focus와 백그라운드→활성 복귀(iOS의 잠깐 `inactive`는 제외) 때 같은 조회를 다시 보낸다. 별도 권한 API나 폴링은 없다. 403이면 다음 그리기 전에 화면을 닫고 목록·상세 캐시를 모두 지운다. 뒤로 가도 다시 나오지 않는다.
  - 4xx는 자동으로 다시 보내지 않는다. 연결 실패·5xx만 앱의 기본 1회 재시도를 쓰고, 이때는 권한 상실로 보지 않아 읽은 내용을 유지한다. 신고 캐시는 화면과 함께 사라진다(`gcTime: 0`). 서버에서 없어진 신고(404)도 이전 내용을 남기지 않는다.
- **기존 실패 3건:**
  - `FuturesOrderForm.test.ts` 2건은 실제 결함이었다. `9e5c802c`에서 `[격리 · 10x ▾]`가 주문방식 옆에 들어가는지를 글자 수로 추정해 레버리지가 `10…`으로 잘릴 수 있었다. 라벨의 실제 폭을 재서 배치하고 말줄임을 없앴다.
  - `walletQuestGuide.test.ts` 1건은 제품이 옳고 검사가 낡았다(소스 문자열 정규식). 같은 의도를 실제 동작으로 확인하는 검사로 바꿨다.
- **브라우저 스크립트를 돌리다 찾아 고친 결함:**
  - 비율 칩의 굵은 `100%`가 360px·1.3배, 430px·1.5배에서 칩 밖으로 1~2px 나왔다. 줄바꿈 기준을 실제 글자 폭(2.95em)으로 바꿨다(`orderTones.tsx`).
  - 퀘스트 안내의 `다른 항목 보기`로 스크롤된 입력란에 돌아가면 안내가 통째로 사라졌다. 12-24 개편의 `revealOutside`가 고정 헤더 밑으로 스크롤된 항목을 위치만 보고 헤더의 일부로 판정했기 때문이다. 위치 추정을 지우고 대상 이름(`CHROME_TARGETS`)으로 판정한다.
  - 320×568·글꼴 2배에서 주문 폼 높이가 0이 될 수 있었다. RN Web은 크기를 한 박자 늦게 재므로, 축소된 헤더·하단 높이가 전체 높이로 기록되면 축소가 풀린 채 멈췄다. 콜백이 최신 상태를 보게 했다(`useCompactTradingChrome`).
  - 아주 긴 값·이름이 웹에서 보유 카드, 선물 헤더, 마켓 행 밖으로 나가지 않게 최소·최대 폭을 지정했다.
- **브라우저 회귀 스크립트 (`frontend/test/browser/`):** 우선순위 9개(homeMarket, futuresOrderLayout, orderLayout, trading, orderMethod, sellOrder, futures, beginner, orderFlows)와 stockOrder, tpSlSheet, pendingTpSlEdit, futuresCloseSheet, futuresTwoWay, futuresIntegration, holdings, usStockName, assetSearchSheet, guestBrowsing, questSpotlight, orderScreenRevamp를 현재 탭·칩·하단·확인 시트에 맞췄다. 마켓 정렬 드롭다운·즐겨찾기·검색 조합과 주문 11경로의 확인 시트 검사를 저장소에 넣었다. 폭·부분별 실행 방법은 `frontend/test/browser/README.md`.
- **검증:**
  - 프런트 전체 테스트 369개 파일 4,371건, typecheck, `lint:accounts:check`, `lint:guides:check`, 웹 export PASS.
  - 위 브라우저 스크립트는 questSpotlight를 빼고 모두 PASS(폭 320/360/390/430). beginner는 전체 퀘스트(FULL_QUEST) 기본 설정까지 PASS.
  - 백엔드(코드 변경 없음): 운영자 권한·커뮤니티 103건, 주문·인증·계정·즐겨찾기 1,049건 PASS. DB가 필요한 스위트는 건너뛰었다. `auth-email.service.spec.ts`는 로컬 의존성에서 `express`를 찾지 못해 시작하지 못했다.
- **남은 것:**
  - **퀘스트 안내 카드가 작은 화면에서 대상을 덮는다.** 고정 헤더와 하단 사이만 카드 자리로 쓰기 때문이다. 320×640(시스템 바 포함)에서는 `숏(Short)`, 320×740·글꼴 2배에서는 주문방식 버튼이 가려져 누를 수 없고, 360px·1.3배와 390px·1.5배에서는 포지션 카드 등의 일부를 덮는다. 카드가 고정 영역 위에도 놓이게 할지는 배치 결정이라 바꾸지 않았다. questSpotlight의 compact·small·mid·large 설정과 `QUEST_COMPACT=1`이 이 때문에 실패한다(base·nav3·wide는 PASS).
  - 권한 재확인 응답이 오기 전이나 오프라인일 때는 이미 읽은 신고 내용이 화면에 남아 있다.
  - 갱신하지 않은 스크립트. 12-22 소스(`2f0ffa18`) 사본에서도 실패해 이번 개편이 원인이 아닌 것: home, homeDiscovery, homeHero, homeTier, mainTabHeaders, rootTabs, wallet, profileFinancial, portfolioRecovery, settledPortfolio, motion, primaryButton, adminDiagnostic, brandGradientAudit, chartPriceLines, orderControls(없어진 주문 유형 메뉴), conditional(없어진 OCO 등록 화면), friends·uiCleanup·realtime(모의 모듈 누락), rankingSpotlightAnchor, rankingTier(시간 초과). 비교하지 못한 것: record, uiPolish, authEmail(11-13부터 알려진 실패), signupConsent·rankingSpotlight(별도 환경값 필요). marketExecution, tiingoTrial은 실행하지 않았다.
  - 모두 RN Web 관찰이다. 실기기(iOS/Android)에서는 확인하지 않았다.

## 2026-12-25 — 주문 확인 단계 · 마켓 정렬 드롭다운과 즐겨찾기 · MY 계정변경 · 관리자 신고내역 조회 (`main`, 미커밋, 기준 `9e5c802c`)

**의도: 주문이 버튼 한 번으로 바로 나가지 않도록 모든 신규 주문 경로에 공용 확인 시트를 하나 두고, 회원이 관심 종목만 모아 볼 수 있게 하며, 계정 전환을 MY에서도 하고, 관리자가 DB를 열지 않고 신고 내용을 읽을 수 있게 한다.** 주문·체결·예약·수수료·증거금·청산·조건주문·LOC·주식 소수점·시즌 정산·신고 접수·익명성 정책은 변경하지 않았다. 새 테이블은 `market_favorites` 하나이고 금융 도메인은 이 테이블을 읽지 않는다.

- **주문 완료 시트 (`mapper.ts`, `OrderSuccessBottomSheet.tsx`):**
  - 가격·금액에 서버 응답 통화로 `원`/`$`를 붙인다. 응답에 통화가 없으면 단위를 추정하지 않고 숫자만 쓴다. 수량·비율·가격 변동에는 붙이지 않고 자릿수 정책은 그대로다.
  - `홈으로 가기` 모서리는 이 시트의 스타일로만 12로 맞췄다. 공용 버튼은 그대로다.
- **주문 확인 시트 (`OrderConfirmSheet.tsx` 신규, 현물·주식·조건·선물 폼 6곳):**
  - 왜 이렇게: 주문 버튼은 묻기만 하고, 확인 버튼이 기존 제출 함수를 그대로 부른다. 견적·잠금·멱등성 키·불확실 응답 재확인·재견적이 한 곳에 남아 있어야 중복 주문이 생기지 않는다.
  - 확인 전에는 견적·주문·예약 요청이 없다. 계정·종목·방향·유형·수량·가격·레버리지·증거금 모드·익절/손절 초안 중 하나라도 바뀌거나 화면을 떠나면 시트가 닫히고 다시 묻는다. 확인할 때 기존 검사를 한 번 더 한다.
  - 결과가 불확실한 요청은 시트 없이 같은 견적·키로 재확인한다. 포지션 종료와 익절/손절 설정은 자체 확인 단계가 있어 제외했다.
  - 상세: `frontend/docs/asset-detail-order-flow.md` 「2026-12-25」.
- **마켓 정렬 (`MarketSortControl.tsx`):** 기준은 드롭다운 하나(거래대금·등락률), 방향은 위/아래 화살표다. 정렬 값·서버 정렬·스냅샷·갱신 정책은 그대로다. 메뉴는 버튼을 창 기준으로 재서 `SheetPortal` 위에 그린다(홈 평가 손익 말풍선과 같은 방식). 주문 화면의 종목 변경 시트도 같은 컨트롤을 쓰므로 그 창 안에 `ScreenSheetHost`를 두었다. 큰 글자에서는 상태 문구와 컨트롤이 두 줄로 나뉜다.
- **즐겨찾기 (백엔드 `src/market-favorites/`, 마이그레이션 `20261224120000_add_market_favorites`; 프런트 `favoritesApi.ts`, `useMarketFavorites.tsx`, `FavoriteStar.tsx`):**
  - 회원 단위로 서버에 저장한다(거래 계정 아님). 현물 자산과 선물 상품은 서로 다른 id라 같은 코인도 따로 등록된다. `(회원, 상품)` 유니크 제약과 "둘 중 하나만" CHECK를 둔다.
  - 왜 서버 필터: `GET /assets?favoritesOnly=true`가 전체 정렬 스냅샷에서 회원의 종목만 먼저 고른 뒤 페이지를 자른다. 그래서 뒤쪽 페이지의 즐겨찾기가 빠지지 않고 총수·순서·검색이 맞는다. 공개 스냅샷에는 회원 정보가 들어가지 않는다. 선물은 전체 상품이 한 응답이라 앱에서 거른다.
  - 별은 "반대로"가 아니라 "이 상태로"를 PUT/DELETE로 보낸다(멱등). 상품마다 요청은 하나만 나가고 연속 탭은 마지막 상태만 보낸다. 실패하면 서버 상태를 다시 읽고 한 번 안내한다. 세션이 바뀌면 이전 회원의 별은 남지 않는다.
  - 손님은 별·필터를 누르면 기존 로그인 안내가 열리고 요청은 없다. 서버도 401이다. 계약: `backend/docs/market-favorites-contract.md`.
- **MY (`MyScreen.tsx`, `AccountSwitcher.tsx`):** 첫 박스는 모든 모드에서 `투자 모드 / 현재 모드 / 계정변경 ›`이다. `AccountSwitcher`에 `trigger`를 더해 홈과 같은 시트·전환 규칙을 연다(복제하지 않음). MY는 더 이상 랭킹을 읽지 않으며 티어·순위는 홈과 랭킹에 그대로 있다.
- **관리자 신고내역 (백엔드 `community-report-read.service.ts`; 프런트 `reportAdminApi.ts`, `AdminReportsScreen`, `AdminReportScreen`, `AdminReportParts`):**
  - `GET /api/v1/operator/community/reports`, `/:reportId`. 매 요청 DB의 현재 역할로 관리자만 통과한다(`AdminGuard`; 운영자·회원 403, 손님 401). 읽기 전용이고 조회는 기존 운영자 감사 로그에 남는다.
  - 신고자와 작성자는 id도 돌려주지 않는다. 삭제·숨김된 글은 저장된 본문을 보여 주고, 보관 기간이 지나 지워진 내용은 지워졌다고 표시한다. 게시글에는 제목 필드가 없어 목록은 본문 앞부분을 보여 준다. 삭제된 글의 사진 파일은 이미 지워져 장수만 표시한다.
  - 서버가 403을 돌려주거나 역할이 바뀌면 두 화면이 닫히고 읽어 둔 신고 데이터를 캐시에서 모두 지운다. 계약: `backend/docs/community-api-contract.md` §9.6.
- **배포 순서:** 백엔드(마이그레이션 포함) 먼저, 앱은 그다음이다. 새 앱이 이전 서버를 만나면 별은 "확인 전"으로 흐리게 보이고 누르면 실패를 안내한다. 이전 앱은 새 서버에서 그대로 동작한다.
- **검증:**
  - 프런트: typecheck, `lint:accounts:check`(신규 5개 파일 추가), `lint:guides:check`, 진단 게이트, 웹 export PASS. 전체 테스트 4,362건 중 4,359건 PASS(실패 3건은 아래 기존 실패).
  - 백엔드: 전체 jest 6,169건, e2e 483건(환경 파일 없는 사본), load-test 113건 PASS. typecheck·build·lint 2종·포맷·진단 게이트 PASS.
  - PostgreSQL 16(로컬 임시 DB): 빈 DB에 전체 마이그레이션 적용·`migrate diff` 차이 없음. CI의 핵심 통합 스위트 33개, 즐겨찾기 HTTP 통합 92항목, 커뮤니티 130항목, 회원탈퇴 27항목 PASS.
  - RN-Web 렌더(스크래치 스크립트, 저장소에 넣지 않음): 마켓·정렬 메뉴·즐겨찾기·선물·MY·콘솔·신고 목록/상세 320/360/390 × 라이트/다크 × 글꼴 1/1.3/2배 180화면, 확인 시트 10개 주문 경로 × 6조합. 잘림·겹침 없음, 확인 전 POST 0건, 확인 버튼 두 번 연속 클릭에 중복 전송 없음. 확인 시트 한 조합(국내 시장가 320px)에서 한 번 측정된 겹침은 단독 재실행 2회에서 나오지 않았다(움직이는 시트를 잰 것으로 추정).
  - 실행하지 않은 것: CI의 나머지 DB 작업(지정가 주문·캔들·인증 메일 등)과 GitHub Actions 자체.
- **기존 실패(HEAD 사본에서도 동일):** `FuturesOrderForm.test.ts` 2건(레버리지 통합 시트, `[격리 · 10x ▾]` 배치)과 `walletQuestGuide.test.ts` 1건("never imports the switcher…"). 브라우저 스크립트 `futuresOrderLayout`·`orderLayout`·`trading`·`orderMethod`·`sellOrder`·`futures`·`beginner`(FULL_QUEST)·`orderFlows`(선물 숏 320px 2배 1건)는 12-24 개편 이전 배치를 가정해 HEAD와 같은 지점에서 멈춘다. 주문 버튼을 누르는 곳에는 확인 단계를 추가해 두었다. `homeMarketBrowser.cjs`의 예전 정렬 라디오 검사는 홈 단계에서 먼저 멈춰 갱신하지 않았다.
- **남은 것:** 실기기(iOS/Android)에서 확인 시트의 키보드·안전 영역·연속 탭, 드롭다운 위치, 별 터치 영역, VoiceOver/TalkBack을 확인하지 못했다. 운영 DB 마이그레이션과 배포는 하지 않았다.

## 2026-12-24 — 주문 화면 통합 UI/UX 개편 (국내·미국 주식, 암호화폐 현물, 선물) (`main`, 미커밋, 기준 `18208a6a`, 프런트만)

**의도: 네 주문 화면을 하나의 열린(open·flat) 구조 — 고정 헤더, 밑줄 3탭, 주문 탭 전용 고정 하단 — 로 통일하고, 현물·선물 호가를 38%/62%로 폼 옆에 두며, 주문 폼의 비율 슬라이더를 직접 입력·−/+·25~100% 칩으로 바꾼다.** 백엔드·API·DB·주문/체결/정산 공식·비율·수수료 버퍼·예약·반올림·검증 로직은 변경하지 않았다. 현물과 선물의 주문 로직은 합치지 않았고, 공통 프레임 조각만 공유한다. 설계 요약은 `frontend/docs/asset-detail-order-flow.md`의 「2026-12-24 — 주문 화면 통합 개편」.

- **프레임 (`TradingFrame.tsx` 신규, `MainTabs.tsx`, `MarketStack.tsx`):**
  - `Order`·`Futures` route는 하단 탭바를 숨기고 스택 헤더 대신 `TradingHeader`를 쓴다. 헤더 구성: 뒤로, 종목명 ▾ = 종목 변경, 현재가와 `전일대비`, 도구(KRW 전환·차트·현물/선물만 호가 접기). 주식 장 상태·종가·시간외 라벨은 유지한다.
  - 선물 가격은 Futures Last이고, 전일대비는 상세 화면과 같은 `futuresPreviousDayChange`(직전 UTC 1d 종가)를 쓴다.
  - 큰 글씨·긴 가격에서는 도구가 다음 줄로 내려가고 가격 글자가 줄어든다(`FIT_SLACK`).
  - 탭은 주식·현물 `주문|보유|대기`, 선물 `주문|포지션|대기`이며 배지가 없다. 주문 폼은 탭을 옮겨도 마운트된 채 숨겨져 입력이 유지된다. 종목·계정·방향이 바뀌면 화면이 다시 키잉돼 주문 탭부터 시작한다.
- **호가 (`OrderScreen`, `FuturesScreen`, `AssetOrderLadder`, `orderBook.ts`):**
  - 현물·선물은 호가 38% / 폼 62%다. 접거나 다른 탭에 있거나 화면이 포커스를 잃으면 구독을 끈다. 주식은 단일 열이고 호가를 새로 만들지 않았다.
  - 호가 행을 누르면 원본 가격이 들어간다: 지정가 → 지정가, 조건 → 포커스한 칸(기본 감시가격), 시장가 → 없음. 다른 종목의 호가는 그리지 않고, 오래된 호가는 누를 수 없다.
- **폼:**
  - 방향 → 주문 유형 순서다. 수량·금액은 `OrderStepperField`/`orderStepper.ts`로 입력한다: 주식 1주, USD 10, 수량은 입력한 마지막 소수 자리 1단위이며 0 이하로 내려가지 않는다. 비율 칩은 들어가지 않으면 2×2로 바뀐다(`useRatioChipGrid`). 비율을 쓸 수 없는 이유는 칩의 접근성 힌트와 누를 때의 안내로 전한다.
  - 선물 증거금 모드와 레버리지는 한 시트(`FuturesLeverageSelect`)에서 바꾸며, 트리거 행은 `[격리 · 25x ▾] [주문 유형 ▾]`이다.
  - 조건 주문은 이상/이하 도달 2열 칩이다. 일반 안내는 ⓘ 시트(`TriggerPriceLabel`)에 두고, 긴급 사유는 본문에 둔다.
  - 고정 하단(`TradingFooter`/`FooterFigures`): 주식·현물은 주문 가능 금액/매도 가능, 예상 예약금액·예상 수령액·예상 결제금액, 주 버튼. 선물은 가용 증거금, 예상 증거금, 예상 청산가(교차 `해당 없음`), 주 버튼. 바닥 크기로도 안 들어가는 금액은 라벨·값 행으로 쌓인다.
- **탭 내용:**
  - 보유(`AccountHoldings.tsx` 재작성, `holdingsOrder.ts` 신규): 현재 종목 고정(미보유 상태 포함) + 다른 보유 종목. 정렬은 매입금액 내림차순이며, 통화가 섞이면 유효 환율(`isPreviewFxAvailable`)이 있을 때만 함께 비교한다. 홈 정렬은 그대로다. 다른 종목을 누르면 같은 계정으로 그 종목의 주문 탭이 열린다.
  - 포지션(`FuturesPositionCard.tsx`): 열린 행과 3×2 지표, `익절/손절 설정`·`포지션 종료`. 현재 종목을 먼저 보여 주고, 교차 공동 담보 안내를 유지한다.
  - 대기(`PendingOrders`·`PendingHistory` `scope`): 주식·현물 화면은 주식+현물만, 선물 화면은 선물만 보여 준다.
- **문구·가이드:** TP/SL 버튼·안내를 `익절/손절 설정`(`TP_SL_TITLE`)으로 통일했다. 학습 가이드는 단계가 다른 탭에 있으면 먼저 그 탭을 가리킨다(`guideStepTab`, `CHROME_TARGETS`). 공지 본문도 이에 맞췄다.
- **테마:** 주문 화면 전용 `orderTones.tsx`(divider #EEF1F5, accent #326FE5, chip #F6F8FA/#EEF4FF, radius 8, 다크 대응)를 쓴다. 공통 테마·다른 화면은 바꾸지 않았다.
- **독립 리뷰 반영:**
  - 보유 갱신 테스트가 탭 재활성화만으로도 통과하던 약점을 보완했다. 이제 보유 탭을 열기 전에 캐시가 무효화됐는지 단언하며, 무효화를 뺀 변형에서 실패하는 것을 확인했다.
  - 선물 만료 비율 테스트를 실제로 선택된 비율이 해제되는지 보도록 강화했다.
  - 미국 예상 호가 스트림은 주문 탭에서만 켠다.
  - 하단이 없을 때(계정 확인 실패 등)는 폼 끝에 하단 안전 영역 여백(`FooterInsetSpacer`)을 둔다.
  - 조건 매도 하단의 `10 주` 표기를 `10주`로 고쳤고, QUEST 04 결과 문구를 `익절/손절 설정`으로 맞췄다.
  - 선물 조건주문의 "등록할 때는 담보를 예약하지 않습니다."를 감시가격 옆 ⓘ 시트로 옮겼다(§6-4의 "자금 미예약" 안내). 11-06의 "가격 ⓘ는 현물 전용" 결정보다 이번 요구를 우선했다. 현물 승인 문구는 재사용하지 않고 선물 전용 설명(`FUTURES_TRIGGER_PRICE_HELP`, 선물 Last·진입 기준)을 새로 썼다. **이 문구는 제품 검토가 필요하다.**
  - 유지한 것: 시장가 매수 하단 라벨 `예상 결제금액`은 예약이 아닌 즉시 결제를 뜻하는 기존 정확한 라벨이다. 웹 데스크톱의 선물 본문 1120px 제한은 현물과 맞추려고 제거했다(모바일 영향 없음).
- **검증:**
  - `npm run typecheck`, `npm run lint:accounts:check`(신규 4개 파일을 스크립트 범위에 추가), `npm run lint:guides:check`, `npm run export:web` 모두 PASS.
  - 전체 테스트(최종 코드): 4308개 중 4307개 PASS. 실패 1건은 `walletQuestGuide`의 "never imports the switcher…"다. `WalletFxSheet` 소스 정규식 검사로, 커밋된 코드에서 온 기존 실패다(지갑 파일 미변경).
  - RN-Web 렌더 검사 `test/browser/orderScreenRevampBrowser.cjs`(신규): 320/360/390/430 × Light/Dark × 글꼴 1/2배 464화면 문제 0. 강제 넘침·숫자 줄바꿈 음성 대조 PASS.
- **남은 것:**
  - 기존 `stockOrderBrowser.cjs`·`futuresOrderLayoutBrowser.cjs` 등은 이전 배치를 가정해 갱신하지 않았다.
  - 극단값(경 단위) 포지션 지표는 HEAD와 같이 열 안에서 줄바꿈된다.
  - 실기기(iOS/Android)의 키보드·안전 영역·VoiceOver/TalkBack 확인은 하지 못했다.

## 2026-12-23 (2) — 홈 버튼 색상 복구 · 환전 불확실 상태 안전성 보완 · 자금 내역 `includeInitialGrant` 응답 검증 강화 (`main`, 미커밋, 기준 `d334235d`)

**의도: 커밋 `6f66a82`에서 회색으로 바뀐 홈·지갑의 `자산추이 보기` 및 `보유종목 자세히 보기/접기` 버튼 색상을 기존 파란 계열 토큰으로 복구하고, 환전 실행 결과가 불확실할 때 지갑·방향·금액 변경이나 시트 닫기·재열기로 멱등성 키가 무단 폐기되어 중복 환전이 발생하는 위험을 차단하며, 자금 내역의 `includeInitialGrant` 요청에 대한 서버 응답 계약 검증을 fail-closed로 강화한다.** 백엔드 금융 쓰기 로직·수수료·수익률·원장·DB 스키마·공통 `secondaryButton` 토큰·평가 손익 툴팁은 변경하지 않았다.

- **홈·지갑 버튼 색상 복구 (`HomeAssetTrend.tsx`, `HomeHoldings.tsx`):**
  - `HomeAssetTrend.tsx`(홈·지갑 공유)의 `자산추이 보기` 배경(`semantic.secondaryActionSurface`), 글자 및 펼침·접힘 삼각형 아이콘(`semantic.secondaryActionForeground`)을 `6f66a82` 이전 파란 계열 토큰으로 복구했다.
  - `HomeHoldings.tsx`의 `보유종목 자세히 보기/접기` 버튼도 동일한 토큰으로 복구했다.
  - 반경 12px, 버튼 크기·여백·터치 피드백·펼침 동작과 `controlStyles.ts`의 공통 `secondaryButton`(중립 회색)은 그대로 유지해 다른 화면의 보조 버튼에는 영향이 없다.
- **환전 결과 불확실 상태 안전성 보완 (`fxUncertainCommand.ts`, `WalletFxSheet.tsx`):**
  - 견적 확보 후 `/execute`에서 네트워크 오류·타임아웃·5xx·응답 계약 오류(`WalletTransferContractError`)·서버 처리 중(`IDEMPOTENCY_PENDING`, `IDEMPOTENCY_PENDING_STALE`)이 발생하면 확정 실패 대신 **미확정 안내 카드(`fx-uncertain-notice`)** 와 `환전 결과 다시 확인` 버튼을 표시한다.
  - 미확정 상태에서는 USD 지갑 선택, 방향 전환, 금액 수정, 비율 선택을 차단해 기존 `quoteId`·`idempotencyKey`·지갑 경로·방향·금액이 무단 폐기되지 않도록 했다.
  - 재확인 시에는 기존 `quoteId`와 `idempotencyKey`를 그대로 재전송하며, 서버가 이미 커밋한 요청을 재조회할 때 바뀐 잔액·선물 담보·환율 오류·수수료 조회 실패·계정 상태 변경으로 재확인이 불필요하게 차단되지 않도록 했다(백엔드 단독·복합 환전 모두 커밋된 멱등성 재생을 상태·만료·잔액 검사보다 먼저 수행).
  - 반대로 서버가 `409 QUOTE_EXPIRED`, `FX_RATE_CHANGE_EXCEEDED`, `INSUFFICIENT_BALANCE`, `IDEMPOTENCY_FAILED` 등 확정적 4xx 미실행을 반환하면 미확정 상태를 해제하고 폼을 잠금 해제해 새 환전을 진행할 수 있게 했다.
  - 신규 경량 메모리 저장소 `fxUncertainCommand.ts`에 `(sessionGeneration, accountId)` 단위로 미확정 요청을 유지해, 시트 닫기·재열기(사용자를 화면에 가두지 않음)와 `A → B → A` 계정 전환에서도 A의 미확정 요청을 안전하게 복원하면서 계정 간·세션 간 격리를 유지한다. 계정 전환 첫 프레임 드래프트 누수도 `draftAccountId`로 차단했다.
  - **복구 범위 한계:** 과도한 영속 요청 관리 시스템을 도입하지 않았으므로 앱 프로세스 완전 종료·재시작 시에는 메모리 상태가 초기화되며, 이 경우 사용자는 자금 내역·지갑 잔액에서 반영 여부를 확인해야 한다.
- **자금 내역 `includeInitialGrant` 응답 계약 검증 강화 (`transactions.ts`):**
  - `parseWalletLedgerResponse`에서 `params.includeInitialGrant`가 명시적으로 전달된 경우(`true`/`false`) 서버 응답 `filters.includeInitialGrant`가 누락(`undefined`)되거나 불일치하면 `WalletLedgerContractError`로 fail-closed 처리한다(배포 버전 불일치로 최초 지급금이 누락된 응답을 정상 내역으로 오표시 방지).
  - 기간·지갑·유형 필터로 인해 최초 지급금이 실제로 0건인 정상 응답(`filters.includeInitialGrant === true`, `transactions: []`)과 구버전 클라이언트의 옵션 미지정 요청(기존 3키 `filters` 응답) 호환성은 모두 유지했다. 백엔드는 이미 해당 응답 계약을 충족하므로 코드 변경 없음(`backend/docs/trading-account-finance-api-contract.md`만 보완).
- **주요 변경 파일:**
  - 신규: `frontend/src/features/wallet/fxUncertainCommand.ts`.
  - 수정: `frontend/src/screens/home/{HomeAssetTrend.tsx,HomeHoldings.tsx,homeIntegration.test.ts}`, `frontend/src/screens/wallet/{WalletFxSheet.tsx,WalletFxSheet.test.ts,WalletScreen.test.ts}`, `frontend/src/features/wallet/{transactions.ts,transactions.test.ts}`, `backend/docs/trading-account-finance-api-contract.md`, `HANDOVER.md`.
- **검증:**
  - 프런트: `npm run lint:accounts:check`, `npm run lint:guides:check`, `npm run typecheck` PASS.
  - 프런트 테스트: 핵심 8개 스위트(`homeIntegration`, `WalletFxSheet`, `WalletScreen`, `transactions`, `fxUiDisplay`, `WalletTransferSheet`, `orderWalletFunding`, `pressFeedback`) **211/211 PASS** + 추가 12개 스위트(`appearance`, `native`, `guestBrowse`, `homeAssetHero`, `holdingsAndPositions`, `homeDiscovery`, `financialDiagnostics`, `walletQuestGuide`, `fxAccountScope`, `walletTransfer`, `quotedAction`, `invalidation`) 및 보조 버튼 4개 스위트(`CTAButton`, `ActionPressable`, `uiPrimitives`, `MyProfileEditor`, **66/66 PASS**) 모두 PASS.
  - 백엔드: `npm run typecheck`, 지갑·환전 멱등성 단위 3개 스위트 **65/65 PASS**(백엔드 소스 무변경).
  - 미검증: 로컬 PostgreSQL 미기동으로 DB 통합 테스트 미실행, 실기기/에뮬레이터 다크·라이트 시각 확인 미실행.

## 2026-12-23 — 홈·지갑 자산 요약 통일 · 자금 내역 개선 · 환전 대상 USD 지갑 선택 (`main`, 미커밋)

**의도: 홈·지갑 상단 자산 요약의 수익 지표를 `총 손익 (수익률)`과 `평가 손익 ?` 2행으로 통일하고, 지갑 상단의 원금 상세를 자금 내역으로 옮겨 세로 공간을 확보하며, 자금 내역의 기간·통화·지갑·최초 지급금 조회와 지갑 탭의 다중 USD 지갑 환전을 기존 금융 정책·안전 불변조건·하위 호환성을 유지한 채 제공한다.** DB 스키마·마이그레이션·레거시 `/api/v1/wallets/transactions`·금융 쓰기/수수료/수익률 계산 정책은 변경하지 않았다. API 계약 상세는 `backend/docs/trading-account-finance-api-contract.md`, `backend/docs/wallet-transfers-api-contract.md`에 반영했다.

- **홈·지갑 상단 자산 요약 통일 (`HomeAssetHero`, `homePortfolio.ts`):**
  - 단독 `수익률` 행을 제거하고 `총 손익` 금액 + 소수점 2자리 수익률을 같은 행에 강조 표시하며, 바로 아래에 `평가 손익`을 원화 금액 열 정렬(`onLayout` 라벨 폭 동기화) + `tabular-nums`로 배치했다.
  - 일반·초보자 모드는 서버 `investmentPnlKrw`·`returnRate`를 그대로 사용한다. 시즌(활성·종료·정산 완료)은 `investmentPnlKrw`가 `null`이어도 0원으로 대체하지 않고 서버 `totalAssetKrw`와 계정의 `initialCapitalKrw`(`initialFundingKrw`)로 `Decimal` 차감 계산하며, 반올림된 수익률에서 역산하지 않는다. 데이터 미확정/실패 시 0원·0%로 대체하지 않는다.
  - `평가 손익` 옆 14px 원형 `?` 아이콘(44×44 터치 영역)을 누르면 `SheetPortal` + `DismissBackdrop` 말풍선 툴팁을 띄우며, 외부 터치·화면 이탈·계정 전환·Android 뒤로가기 시 닫힌다. 기존 시즌 엠블럼 배치를 유지했다.
- **지갑 탭 상단 간소화 및 USD 소수점 2자리 통일 (`WalletScreen.tsx`):**
  - 지갑 상단의 `누적 투자원금`·`최초 지급금 · 광고 보상금`·별도 `투자 손익` 블록을 제거하고 공통 `HomeAssetHero`에 `finalResult`·`initialCapitalKrw`·`accountId`까지 전달해 홈과 동일한 지표를 표시한다.
  - `지갑 구성`의 세 USD 지갑(`증권 USD`, `암호화폐 · 현물 USD`, `암호화폐 · 선물 USD`)에 기존 표시 전용 `formatFixedMoneyDecimal`을 적용해 소수점 2자리 고정(`$0.00`, `$1,000.00`, `$429.50`)으로 통일했다(API·입력·내부 정밀도 무변경).
- **자금 내역 화면 및 백엔드 조회 API 개선 (`wallets.service.ts`, `trading-account-wallets.controller.ts`, `WalletTransactionsScreen.tsx`, `transactions.ts`):**
  - 내비게이션·문구를 `자금 내역`으로 통일하고 본문 중복 제목을 제거했다. 상단에 서버 포트폴리오/계정 응답 기반 투자원금 요약(`누적 투자원금`, `최초 지급금`/`초기화 기준 자금`, `누적 광고 보상금` — 초보자 광고 항목 생략, 시즌 최초 지급금만 표시, 하단 거래 필터와 독립)을 배치했다.
  - `GET /api/v1/trading-accounts/:accountId/wallet-transactions`에 선택 쿼리 `walletScope`, `walletId`, `fromDate`, `toDate`(KST `UTC+9` 포함 시작~익일 00:00 배타), `includeInitialGrant`를 추가해 서버에서 count·페이지네이션 이전에 필터링한다. 타 계정 `walletId`·잘못된 날짜 범위·통화/지갑 충돌은 `400`으로 차단한다.
  - **하위 호환성:** 구버전 앱은 `initial_grant` 응답을 계약 오류로 거부하므로, `includeInitialGrant` 미지정/`false` 호출은 기존대로 `initial_grant`를 제외하고 3키 `filters` 응답 형태를 유지한다. 새 앱만 `includeInitialGrant=true`로 기존 원장의 `initial_grant`를 `account_reset`과 구분해 노출한다(신규 지급·원장 수정 없음).
  - 화면 필터는 기간(`전체`/`1주`/`1개월`/`3개월`/`직접 선택` KST 달력)·통화(`전체`/`KRW`/`USD`, 통화 간 합산 금지)·지갑 5종(`전체`/`증권 KRW`/`증권 USD`/`암호화폐 현물`/`암호화폐 선물`, 통화-지갑 충돌 방지)·방향·유형(`최초 지급금` 포함)으로 구성했다.
- **환전 대상 USD 지갑 선택 및 기존 복합 이체 API 재사용 (`WalletFxSheet.tsx`, `WalletFundingSheet.tsx`, `FxReceipt.tsx`, `mapper.ts`, `invalidation.ts`):**
  - `KRW Wallet`/`USD Wallet` 명칭을 `증권 KRW`/`증권 USD`로 통일했다.
  - 지갑 탭 환전 시트에서 `증권 KRW`를 고정한 채 USD 지갑(`증권 USD` 기본, `암호화폐 현물`, `암호화폐 선물`)을 선택해 6개 양방향 경로를 지원한다. `증권 KRW ↔ 증권 USD`는 기존 `fx/quote`·`fx/execute`, `증권 KRW ↔ 암호화폐 현물/선물`은 이미 구현된 단일 트랜잭션 복합 API `wallet-transfers/quote`·`wallet-transfers/execute`를 직접 호출한다(프런트 순차 호출 금지, 백엔드 금융 쓰기 로직 무변경).
  - 선물 출금 경로는 `futuresCollateral` 가용 담보를 사전 확인하고 서버 담보 검증·초보자 `fxTransfer` 퀘스트 게이트·견적 만료/재가격·멱등성·계정/지갑 변경 시 상태 초기화를 유지한다. 주문 화면과 이체 화면 복귀(`환전하기 ›`)에서 여는 환전 시트는 `allowUsdWalletSelection=false`로 `증권 USD`에 고정해 기존 자금 조달 흐름을 보호했다.
- **주요 변경 파일:**
  - 백엔드: `backend/src/wallets/{wallets.service.ts,trading-account-wallets.controller.ts,trading-account-wallets.spec.ts}`, `backend/test/app.e2e-spec.ts`.
  - 프런트엔드: `frontend/src/features/tradingAccount/{api.ts,homePortfolio.ts,invalidation.ts}`, `frontend/src/features/wallet/{api.ts,mapper.ts,transactions.ts}`, `frontend/src/screens/home/{HomeAssetHero.tsx,GeneralAccountHome.tsx,SeasonAccountHome.tsx,WalletTransactionsScreen.tsx}`, `frontend/src/screens/wallet/{WalletScreen.tsx,WalletFundingSheet.tsx,WalletFxSheet.tsx,FxReceipt.tsx}`, `frontend/src/components/common/BottomSheetBackdrop.tsx`, `frontend/src/app/navigation/WalletStack.tsx`, 테스트/하니스/브라우저 QA 스크립트 14개 파일(신규 `homeAssetHero.test.ts` 포함).
  - 문서: `HANDOVER.md`, `backend/docs/trading-account-finance-api-contract.md`, `backend/docs/wallet-transfers-api-contract.md`.
- **검증:**
  - 프런트: `npm run lint:accounts:check`, `npm run lint:guides:check`, `npm run typecheck` PASS. 관련 23개 테스트 파일 **523/523 PASS** + 내비게이션·주문 회귀 10개 파일 **89/89 PASS**(최종 `HomeAssetHero.tsx` 수정 후 관련 7개 파일 84/84 및 린트/타입체크 재검증 완료).
  - 백엔드: 수정 파일 `eslint --max-warnings=0`, `npm run lint:accounts:check`, `npm run typecheck`, `npm run build` PASS. 관련 지갑/FX/포트폴리오/계정 단위 28 suites **565/565 PASS**(전체 단위 352/353 suites **5,573/5,573 PASS** — 기존 `auth/auth-email.service.spec.ts`의 로컬 `express` 미설치 1건 제외), HTTP E2E `app.e2e-spec.ts` **470/470 PASS**.
- **미검증·주의:**
  - 로컬 환경에 PostgreSQL 서버가 실행 중이 아니어서(`/var/run/postgresql:5432 - no response`) DB 통합 테스트(`wallet-fx-transfer.integration.spec.ts` 등)는 실행하지 못했다. 복합 이체 백엔드 쓰기 로직은 무변경이나, 배포/CI PostgreSQL 환경에서 통합 테스트 실행을 권장한다.
  - 실기기·에뮬레이터 환경이 없어 실제 iOS/Android 화면의 다크모드·글씨 확대(1.5~2배)·말풍선 툴팁 위치·달력 바텀시트 제스처·VoiceOver/TalkBack 낭독은 실기기 확인이 필요하다.

## 2026-12-17 (3) — 마켓 인라인 검색 · 탭 도착 · 터치 피드백 · 바텀시트 모션 (`improve/asset-price-snapshot-retention-20261217`, 미커밋, 프런트만)

**의도: 마켓 검색에서 화면 이동을 없애고, 버튼·탭·바텀시트가 즉시 반응하고 자연스럽게 감속하도록 공통 컴포넌트에서 고친다.** API·DB·주문·지갑·정산·시즌 로직은 바꾸지 않았다. 터치·시트·탭 모션의 상세 근거는 `frontend/docs/pressed-feedback.md`의 2026-12-17 절에 있다.

- **확인한 실제 원인:**
  - **버튼:** 97% 축소는 `pressed` 재렌더 뒤의 effect에서 시작됐다. 해제는 Pressability가 130ms 늦게 보내는 `onPressOut`을 기다렸는데, 화면을 여는 버튼은 그동안 JS가 새 화면을 마운트하느라 막혀 있었다. 그래서 눌린 채 멈췄다가 튀어 올라오는 느낌이 났다. 그 밖에 press마다 Pressable 내용 전체가 재렌더됐고, Android native `timing`은 60fps 프레임 표를 보간 없이 재생해 90/120Hz에서 같은 값이 반복된다.
  - **바텀시트:** 이동 거리가 창 높이였다. 짧은 시트는 상승 초반이 화면 밖이라 늦게 나타났고, 닫을 때는 초반에 사라진 뒤 보이지 않는 이동이 이어졌다. 닫힘이 시작되면 키보드만큼 아래로 툭 떨어졌다. `WalletFundingSheet`는 닫히는 순간 패널이 비고 제목이 '이체하기'로 바뀌었고, `FuturesLeverageChangeSheet`는 본문이 비었다.
  - **검색:** 별도 `MarketSearch` 화면이었고, 오류가 나면 `ErrorState`가 입력창까지 포함한 화면 전체를 대체했다.
  - **탭:** 11-06에 교차 페이드를 없앤 이유(반투명 겹침, 마운트 지연 동안 정지, 비활성 탭 유지)는 코드 기록과 일치했다. 그래서 교차 페이드를 되살리지 않았다.
- **구현:**
  - **공통 spring(`criticalSpring.ts`):** 임계감쇠 spring을 ω×거리 속도로 출발시키면 정확히 1−e^(−ωt)를 그린다. 첫 프레임부터 움직이고 overshoot가 없으며, 기기 프레임 시계로 적분된다. `SpringTrack`은 연속 입력 때 현재 위치와 속도를 이어받는다(monotonic `performance.now`).
  - **ActionPressable·InkRipple:** 잉크 확산과 97% 축소가 같은 press 곡선(ω 22: 100ms에 89%, 137ms에 95%)을 탄다. 해제 곡선은 ω 26으로, 100ms에 93%, 130ms에 97%이며 반동이 없다. 둘 다 터치 이벤트에서 바로 시작하고, 해제는 손을 뗀 시점(`onPress` 래퍼)에 시작한다. 늦게 오는 `onPressOut`은 아무것도 다시 시작하지 않는다. `onPress` 자체는 감싸기만 하고 지연하지 않는다. 정적 style/children이면 press가 내용을 재렌더하지 않는다. 잉크는 계속 라벨 아래에 두어 대비를 유지한다. 라벨은 같은 표면 transform으로 함께 눌린다. 비활성·busy·Reduced Motion 정책은 그대로다.
  - **InlineBottomSheet:** 열린 프레임이 높이를 잰 뒤(`ready`) 시트 높이+아래 여백+키보드만큼만 상승한다(ω 13: 177ms에 90%). 닫힘은 ω 18(128ms에 90%)이다. 측정 전에 닫히면 움직이지 않고 바로 언마운트한다. 닫히는 동안 키보드 오프셋을 고정하고, 이동 거리는 늘어나기만 한다. 닫히는 중 다시 열면 현재 위치와 속도에서 이어간다. dim은 같은 progress를 쓴다. 지갑 이체·환전 시트와 레버리지 시트는 닫히는 동안 마지막 패널·제목을 같은 key로 그린다. 그동안 입력은 막히고(`pointerEvents none`) 요청을 다시 보내거나 상태를 재활성화하지 않는다.
  - **하단 탭:** 내장 전환은 모든 플랫폼에서 `none`이다(web의 190ms 페이드도 제거). 탭 navigator `layout`이 전환을 같은 렌더에서 읽고, 각 탭의 `screenLayout`이 도착한 탭만 opacity 0.8→1, 6dp→0으로 ω 22 spring에 맞춰 정착시킨다(native driver). 떠나는 탭은 즉시 사라진다. 같은 탭 재선택이나 위 화면 닫힘은 전환으로 보지 않는다. Reduced Motion에서는 움직이지 않는다.
  - **마켓 인라인 검색:** `MarketSearchScreen`과 `MarketSearch` 라우트를 삭제했다(퀘스트 허용 목록·타입·`ROUTES`·브라우저 fixture 포함). 검색창(`MarketSearchField`)은 같은 자리에 같은 크기로 직접 입력한다. 검색어는 200ms 디바운스 뒤 기존 서버 검색(`useMarketAssetSearch`)으로 보내고, 결과가 목록 영역을 대체한다. 기본 범위는 현재 시장이고 칩으로 '전체 시장'을 고른다. 검색어를 비우면 즉시 시장 목록으로 돌아온다. 텍스트·범위·정렬마다 캐시 키가 따로라 늦은 응답이 최신 결과를 덮지 않는다. 입력 중에는 같은 범위·정렬의 이전 결과를 `placeholderData`로 유지하고 하단 로더를 표시한다. 로딩·결과 없음·오류·게스트 로그인 안내는 검색창 아래 목록 영역에만 나타나며, 입력과 포커스는 유지된다. 상세에 갔다 오거나 다른 탭에 갔다 와도 검색은 남는다. 홈의 '마켓으로 이동' 같은 명시적 시장 요청은 검색을 비운다. 키보드는 드래그, 탭 이탈, 상세 진입 때 내려가고, 행·칩·지우기 탭은 키보드가 떠 있어도 바로 동작한다. 하단 탭의 키보드 정책(`tabBarHideOnKeyboard` 미사용)은 그대로다. 선물 목록의 자체 검색은 변경 없다.
  - **네이티브 스택:** 설정을 유지했다(iOS `simple_push` 350ms / Android `ios_from_right`). 체감 병목으로 확인된 것은 버튼 해제가 새 화면 렌더 뒤로 밀리는 문제였고, 위 press 수정으로 해결했다.
- **변경 파일:**
  - 신규: `frontend/src/components/common/criticalSpring.ts`, `frontend/src/app/navigation/tabScreenLayout.tsx`, `frontend/src/screens/market/MarketSearchField.tsx`, `frontend/test/sheetLayout.cjs`(테스트 렌더러에서 시트 onLayout을 발생시키는 헬퍼), 그리고 `criticalSpring`·`tabScreenLayout`의 `.test.ts`.
  - 수정: `ActionPressable`, `InkRipple`, `pressFeedback`, `InlineBottomSheet`, `WalletFundingSheet`, `FuturesLeverageChangeSheet`, `transitionPolicy`, `MainTabs`, `MarketScreen`, `useMarketAssetSearch`(`keepResultsWhileTyping` 옵션, 기본 false라 주문 시트는 동작 불변), `MarketStack`, `types`, `questGuideModel`, `constants/routes`, `package.json`(lint 범위에 새 파일 추가).
  - 삭제: `MarketSearchScreen.tsx`.
  - 기존 테스트 19개 파일과 브라우저 스크립트·fixture 6개, `test/browser/README.md`를 갱신했다.
- **검증:**
  - 프런트 전체 4,204/4,204 통과(기준 4,189 + 신규 15). typecheck와 `lint:accounts:check`·`lint:guides:check` 통과.
  - RN-Web(Playwright, 실제 navigator fixture)에서 탭 도착 첫 프레임 0.8/6px → 100ms 0.962 → 133ms 0.982를 확인했다. 검색 입력·범위 칩·지우기·탭 왕복 후 텍스트 유지가 동작했고 페이지 오류는 0건이었다.
  - trading fixture의 币安人生·애플 '전체 시장' 검색 흐름이 통과했다.
  - 실기기·에뮬레이터는 미실행(adb 없음, `/dev/kvm` 접근 불가).
- **주의·후속:**
  - rootTabs fixture는 HEAD에서도 모든 화면이 "Couldn't find a navigation object"로 실패한다. trading fixture는 `tradingMocks.js`에 `useFocusEffect`가 없어 빌드되지 않는다. 둘 다 기존 문제이고 이번에 고치지 않았다.
  - 320px에서는 검색 시작 시 범위 칩과 정렬이 두 줄로 접혀 헤더가 44px 늘어난다.
  - 실기기 확인 필요 항목: Android 90/120Hz에서 spring 체감, 키보드가 떠 있을 때 시트 열기·닫기, iOS 탭 정착, 화면 이동 버튼의 해제, 한글 IME 조합 중 디바운스, VoiceOver·TalkBack 범위 칩 낭독.

## 2026-12-17 (2) — PR #10 CI 실패 원인 해결 (`improve/asset-price-snapshot-retention-20261217`)

**의도: 보관 정책·정리 알고리즘·제품 정책은 바꾸지 않고, PR #10의 CI 실패 6건을 근본 원인별로 해결.** 신규 문제는 A·B(이 브랜치), 기존 문제는 C(main `108e3f66` 이전부터)·D(main `2820c421`의 Meta SDK·개인정보 작업부터)다.

- **A. 스키마 드리프트(Core account·Limit order·Futures 25 공통):** 마이그레이션은 `updated_at DEFAULT CURRENT_TIMESTAMP`, 스키마는 `@updatedAt`만 선언 → `migrate diff` 불일치. 마이그레이션은 수정하지 않고(로컬·벤치 DB에 이미 적용됐을 수 있어 체크섬 보존, backend AGENTS "migration 임의 변경 금지") 스키마를 `@default(now()) @updatedAt`로 맞췄다. 모든 쓰기는 Prisma `upsert`라 값은 여전히 클라이언트가 설정한다. 생성 파일 변경은 `internal/class.ts` inline schema뿐(타입 불변).
- **B. 진단 게이트(Backend quality):** 전 종목 실패·커밋 배치 0건일 때의 `new Error(...)` 폴백을, 같은 파일의 lease 오류 패턴대로 별도 `throw`로 분리하고 `@diagnosticSurface internal:` 근거(같은 `run()` catch가 고정 `errorCode/errorMessage`로 Ops 실패 기록·health 실패, tick은 코드만 로그)를 달았다. 동작은 동일하다(실제 DB 오류는 그대로 재던져 실패 종류 분류 유지). 비-`Error` rejection 경로 단위 테스트를 추가했다(실패 처리, 고정 문구만 기록, 종목별 격리·커서 미전진).
- **C. 프런트 기존 실패 20건:** 모두 정상 기능 추가 뒤 갱신되지 않은 테스트였다. `RootNavigator`의 `SeasonAccountHistoryScreen`(11-14)·`AdMeasurementHost`(11-21), `MainTabs`의 `ModeSelectionScreen`(11-14)이 테스트 mock 목록에 없어 실제 모듈(PNG·`StyleSheet.create`)이 로드됨 → 기존 형제들과 같은 방식으로 mock 추가(+`AdMeasurementHost` 1회 마운트 단언). `AccountSwitcher`는 11-14 의도대로 `accounts.filter(isSwitchableAccount)` → 정규식 갱신. 푸시 가드는 새 루트 `SeasonAccountHistory`의 분류를 요구 → 모드 선택 전에도 열리므로 `SeasonFinalResult`와 같이 entry(탭 대기)로 기록(앱 동작 무변경, `MAIN_ROUTES` 주석만 갱신).
- **D. 개인정보 E2E:** `CURRENT_PRIVACY_VERSION === '2026-11-21'` 고정 단언이 12-15 버전 상향 후 갱신되지 않음. 현행 버전 `2026-12-15.2`·허용 목록 4개를 고정하고, 이전 3개 버전 각각이 HTTP로 가입되며 보낸 버전 그대로 기록되는지 검증하도록 바꿨다(거부 케이스는 기존 테스트 유지).
- **변경 파일:** `backend/prisma/schema.prisma`, `backend/src/generated/prisma/internal/class.ts`, `backend/src/providers/asset-price-snapshot-retention.worker{,.spec}.ts`, `backend/test/app.e2e-spec.ts`, `frontend/src/app/navigation/RootTheme.test.ts`, `frontend/src/components/{navigation/TabBarButton,states/ScreenErrorBoundary,tradingAccount/seasonEntryContract}.test.ts`, `frontend/src/features/notifications/PushNotificationsHost{.test.ts,.tsx(주석)}`.
- **로컬 검증:** 드리프트 PG16·PG17 모두 "No difference"(HEAD 스키마로는 CI와 같은 차이 재현). 백엔드 typecheck·build·lint/format 게이트·진단 게이트·단위 6,152 통과(로컬 `express` 미설치로 1 suite 로드 실패, CI는 통과), e2e 468/468. 프런트 4,189/4,189, typecheck·lint 2종·진단 게이트 통과. PG17 retention safety 3/3, Core account 32/32 + 후속 단계 전부 통과. Limit order 34 suites는 WSL 시계 역행(65초에 2회, −3.8 s)으로 실행마다 다른 신선도 계열 실패가 나며 GitHub에서 통과한 main `2820c421` 사본도 같은 조건에서 7개 실패 → 환경 문제로 분류, 이 브랜치에서는 34개 모두 최소 1회(단독 실행 포함) 통과. Futures 25 픽스처는 드리프트·guard·prepare/final 감사 `CORRECTNESS PASS`(10계정, 0건), 시계 가드만 로컬 역행으로 실패. **로컬은 `.env*`가 픽스처에 로드되므로 CI 재현은 `.env` 없는 사본에서 할 것.**

## 2026-12-17 — 자산 가격 기록(`asset_price_snapshots`) 자동 정리 SQL·워커 개선 (`improve/asset-price-snapshot-retention-20261217`, 14일 정책 유지)

**기능 구현 의도: 기존 테이블·9개 `ON DELETE RESTRICT` FK·14일 보관 정책을 그대로 유지한 채, `asset_price_snapshots` 자동 정리의 5초 타임아웃(운영 실패율 84.9%)과 단일 종목 실패로 인한 전체 정리 마비를 해소하고 향후 48시간 정책 전환의 안전한 기반을 마련하기 위함.** 상세 보고서·근거: `docs/investigations/2026-12-17-asset-price-snapshot-retention-improvement/report.md`, 운영 절차: `backend/docs/database-operations-monitoring.md` §6.

- **핵심 설계 및 이유:**
  - **단일 패스 집합 기반 SQL(`assetPriceSnapshotRetentionBatchSql`, `dryRun`):** `asset_tz`·`season_ends`·`scan`을 1회 물질화하고, 인배치 Rule ③/④를 $O(N)$ 누적 `RANGE` − 동일 시각 파티션으로 계산해 행별 상관 서브쿼리(`loops = 1000`)와 `EXCLUDE GROUP` $O(N^2)$ CPU 병목을 제거했다. Rule ③ 경계 프로브를 Rule ④보다 먼저 수행하고 `n.source_type::text = w.source_type::text`로 저선택도 `(source_type, effective_at)` 인덱스 함정을 차단했다. Rule ④는 `in_scan_season_pos_after < 20`인 고유 `(source_type, source_name, next_season_end)` 그룹당 최대 1회만 외부 탐색하며 `in_scan_season_all_after + tie_total + pos.v <= 10000`으로 기존 10,000행 탐색 상한과 정확히 일치시킨다. `locked`/`deleted`는 PK 단일 조건만 사용해 `BitmapAnd`를 완전히 제거했다.
  - **휴장 이월 보호 보강(Rule ③b):** 휴장 가격 선택기는 `price > 0`만 유효가로 읽으나 기존 Rule ③은 `price <= 0`을 구분하지 않아 말미 0/음수 행이 일별 마지막 유효 종가를 밀어낼 수 있었다. `(w.price <= 0 OR n.price > 0)`을 추가해 이상 가격 존재 시에도 일별 마지막 유효 양수 종가를 보호한다.
  - **영속 상태 및 장애 격리 워커(`asset_price_snapshot_retention_states`):** `asset_price_snapshots`에 락/인덱스 DDL을 가하지 않고 종목당 1행 소형 운영 테이블만 가산 추가했다(`SET lock_timeout = '5s'`). 영속 라운드 로빈(`last_swept_at ASC NULLS FIRST, id ASC`)으로 재시작 후에도 진행 위치를 이어가고, 회복 가능 오류(`statement_timeout`, `lock_timeout`, FK `23503`)는 실행 내 1회 재시도(타임아웃 시 배치 크기 절반 축소, 하한 50) 후 커서 미전진 + 상한 60분 지수 쿨다운(`5m→15m→30m→60m`, 영구 제외 금지)으로 격리해 정상 종목 처리를 계속한다. 치명적 오류(`lease_lost`, `connection`, `disk_full`, `database_error`, 전 종목 0배치 실패)는 즉시 중단한다. `SKIP LOCKED`·Rule ⑥/⑦ 임시 보호는 rewind-only 북마크로 재검사하고, cutoff까지 완료된 종목만 24시간 주기 전체 재스캔으로 지연 수신·FK 해제 행을 포착한다.
  - **유지한 정책:** 14일 보관 정책(`DAYS=14`, 최소 `14`), 9개 `ON DELETE RESTRICT` FK, 주문·체결·정산·포지션·지갑·가격 선택 정책, 타 테이블 보관 정책, 프런트엔드 무변경.
- **변경 파일:** `backend/prisma/schema.prisma`, `backend/prisma/migrations/20261217120000_add_asset_price_snapshot_retention_states/migration.sql`, `backend/src/generated/prisma/*`, `backend/src/providers/{asset-price-snapshot-retention.service.ts,asset-price-snapshot-retention.worker.ts,asset-price-snapshot-retention.worker.spec.ts}`, `backend/scripts/{asset-price-snapshot-retention-integration.ts,asset-price-snapshot-retention-benchmark.ts,asset-price-snapshot-retention-financial-regression.ts}`, `backend/docs/database-operations-monitoring.md`, `docs/investigations/2026-12-17-asset-price-snapshot-retention-improvement/{report.md,evidence/*.json}`, 이 `HANDOVER.md`.
- **검증 결과:**
  - 정적 검사: `pnpm run typecheck`, `pnpm run build`, 수정·신규 6파일 `eslint --max-warnings=0` / `prettier --check` PASS.
  - 단위 테스트: `asset-price-snapshot-retention.worker.spec.ts` 포함 관련 111 suites / 1,502 tests PASS.
  - 삭제 정확성·워커 PG 통합: `asset-price-snapshot-retention.integration.spec.ts`(184행 Legacy vs New 적대적 동등성, `BitmapAnd` 금지, 86k 규모, 워커 격리·영속·`SKIP LOCKED`·Rule ⑦·FK 해제 재스캔·`lease_lost`) **PG 17.10 & PG 16.14 모두 PASS**.
  - 금융 회귀: 신규 `asset-price-snapshot-retention-financial-regression.ts`(휴장 이월+말미 `price=0`, 시즌 정산/재실행 평가액 일치, 동시 삭제+견적 FK 핀) **PG 17.10 & PG 16.14 모두 3/3 PASS**, 기존 금융 통합 12종(시장가·지정가·조건부 매수/매도·독립 TP/SL·휴장 가격·평가 정합성·체결내역·실현손익·시즌 정산 경합) **PG 17.10 12/12 PASS**.
  - 성능 벤치마크(PG 17.10 운영 `pg_settings`, 9.52M~9.81M행 / ~10.0 GB): 일반 배치 버퍼 **−33.2% ~ −71.6%**(dead-tuple 재스캔 **−86.4%**), 인터리빙 독성 구간 **−73.7% ~ −84.2%**, 최악 500개 중단 레거시 배치 **−98.93%(93.4× 감소, 1,371ms → 34.4ms 39.9×)**, `BitmapAnd` 0건. 기본 20틱 워커 399,668행 삭제(실패 0건, p50 838ms, 일 환산 **575.5만 행 = 일 유입량 201만 행의 2.86배**), 동시 `INSERT` p95 1.16ms. PG 16.14(896k행) 버퍼 **−51.0% ~ −85.9%**, 최대 **8.1×** 향상.
- **미검증·배포 전 조건:** 로컬 NVMe(10 GB) 측정이므로 실제 Render 83.51 GB 저속 디스크·실트래픽 환경의 절대 소요시간은 배포 후 `ops_job_runs` 관찰 필요(완전 콜드한 단일 공급사 전환 경계 1배치는 여전히 10,000행 1회 프로브의 디스크 읽기가 발생하며 워커 적응형 축소·쿨다운으로 격리). 운영 DB·Render·`main` 브랜치는 미변경이며, 승인 후 배포 전 백업 확인 → 기본 속도 점진 활성화 순으로 진행한다.
## 2026-12-15 (2) — iOS ATT와 Meta 개인정보 고지 보완

- 앱 내 개인정보 제공·국외 이전 동의를 저장하고 시트를 닫은 뒤, 미결정 상태인 활성 iOS 앱에서 ATT를 요청한다. 신규 사용자가 설정으로 이동하기 전에 권한을 선택할 수 있다. Apple은 현지 법령상 별도 동의 화면을 허용하며, SDK 실행에는 앱 내 동의와 시스템 허용이 모두 필요하다.
- iOS SDK 초기화 시도와 실행 확인을 분리했다. 초기화 전에 다음 실행의 큐 폐기 표식과 로깅·광고 ID 수집 비활성화를 준비한다. 예외가 나면 자동 전송 차단을 시도하고 현재 프로세스에서 재시작을 막는다. 의존성 구성 확인 뒤에만 SDK 설정 API를 호출한다.
- Meta 공식 개인정보 문의센터를 상세 고지와 앱 방침에 추가해 양쪽 버전을 `2026-12-15.2`로 갱신했다. 구버전 가입 방침 세 개를 계속 받는다. 실제 계약 법인·연락처, 전체 이전 국가와 보유·이용 기간은 출시 전 확인 사항이다.
- 프론트엔드 관련 테스트 326개와 타입 검사·린트, 백엔드 Jest 75개와 타입 검사, Expo 번들 3종과 iOS prebuild를 통과했다. 실기기 ATT·초기화·전송 및 Meta 수신 검증은 남았다. [Meta SDK 운영 문서](frontend/docs/meta-ad-measurement.md)

## 2026-12-15 — MY 메뉴와 Meta 광고 성과 측정

- MY 전체 메뉴는 최소 74dp와 상하 24dp 여백으로 화면 상단의 밀집을 줄였다. 여섯 메뉴의 순서, 이동, 친구 요청 표시, 글꼴과 테마는 기존 경로를 사용한다.
- 선택 동의 바텀시트에 수신자·제공 범위와 거부 방법을 먼저 제시하고 상세 고지를 펼칠 수 있게 했다. 회원과 둘러보기 이용자는 같은 개인정보 설정을 사용한다. 현재 고지 동의가 없는 경우 스위치가 꺼져 있으며 **설정 저장**으로만 선택을 적용한다. iOS 앱 내 동의와 ATT 시스템 요청은 별도 조작이다.
- 광고 전환에 필요한 가입 완료만 표준 이벤트로 추가했다. 서버의 가입 트랜잭션 커밋 뒤 `201` 응답에서 호출하며, 앱이 제공하는 이벤트 데이터는 없다. 회원·금융 정보 및 AdMob 동의와 연결하지 않는다. Android 시작 provider 제거와 iOS Expo 시작 구독 제거를 유지했다. 전용 네이티브 호출과 철회 시 전송 차단, 다음 프로세스에서 이전 큐 폐기를 적용했다.
- 개인정보처리방침과 Meta 선택 동의 고지 버전은 `2026-12-15`다. 기존 선택 동의는 새 고지에 유효하지 않다. 서버는 가입 시 개인정보처리방침 `2026-11-21`과 `2026-10-20`도 받는다.
- 관련 프론트엔드 테스트 317개, 백엔드 Jest 74개, 양쪽 타입 검사, 프론트엔드 게이트 린트, Expo 번들 3종과 iOS prebuild를 통과했다. [MY 및 개인정보 설정 시각 검증](frontend/docs/artifacts/meta-measurement-2026-12-15/verification.json)
- 운영·법무 검토, 웹 방침 동기화, 새 네이티브 빌드와 실기기 무전송·전환·AdMob 검증, Meta 데이터 소스 분류와 캠페인 최적화, 스토어 공개 사항은 [Meta 운영 문서](frontend/docs/meta-ad-measurement.md)에 정리했다.

## 2026-11-30 — 일반 `season0` 오전 6시 종료 지원

- **설계 의도**는 `sea_2026_s0_20261130`의 확정 종료 시각인 12월 14일 06:00 KST를 배타적 거래 경계로 저장하는 것이다. 일반 시즌 CLI의 `prepare-season`·`reschedule-season`에서 `--end-at`을 받는다. 생략 시 마지막 운영일 다음 날 00:00 KST, 지정 시 `endAt - 1ms`의 KST 날짜가 마지막 운영일이어야 한다. 계획 지문은 명시적 종료 입력도 포함한다. [일반 시즌 운영 절차](backend/docs/season-schedule-operations.md)
- **확정 일정**은 11월 30일 23:00 KST(`2026-11-30T14:00:00Z`) 시작과 12월 14일 06:00 KST(`2026-12-13T21:00:00Z`) 종료다. 표시 기간은 `2026.11.30 ~ 2026.12.14`다. `launchKind = null`, 초기자본 10,000,000 KRW, 서로 다른 5종목 및 인정 거래대금 300%, `sea_2026_s0_20261114`에서 거래·환전 수수료 각 `0.001` 복사다.
- **검증**은 백엔드 타입 검사, 관련 단위 테스트 201개, PostgreSQL 일반 시즌 66개·기존 launch 57개 검증, 최종 랭킹·정산 16개 시나리오, 선물 F3 49개 시나리오를 통과했다. F3 첫 실행은 Mark 가격 조회 실패가 있었고 새 격리 DB에서 전체 재검증을 통과했다. 앱 기간 테스트 5개와 확정 시각을 넣은 포맷 확인을 통과했다. 계정 선택의 기존 소스 정규식 테스트는 `accounts.map`을 기대해 `accounts.filter(...).map`에서 실패했다.
- **운영 읽기 전용 검증**에서 Render PostgreSQL `trading_app_fbbk`의 UTC 세션과 시각, 정산 완료 `season0` 두 건, 신규 ID 및 감사 행 0건, 활성·예정 충돌 0건, lifecycle·랭킹·정산 작업의 최근 자동 실행 성공을 확인했다. 직전 시즌을 준비한 활성 관리자를 조회 권한 확인에 사용했고 Dry Run의 계획 파일에 포함된 시각·표시 기간·설정·수수료를 검토했다.
- **운영 적용 상태**는 보류다. Render CLI 인증이 만료되어 이번 적용 시점의 백업 또는 PITR 복구 가능 시점을 확인하지 못했다. Dry Run 뒤 신규 시즌과 감사 행은 각각 0건이었고, 공개 시즌 목록은 정산 완료된 두 시즌을 반환했다. 운영 생성과 `active` 전환 확인은 미실행이다. 적용 마감은 11월 30일 23:00 KST다.

## 2026-11-21 (3) — 약관·개인정보처리방침 상시 열람 및 iOS 1.0.5 준비

**의도:** 가입 시 동의한 문서를 서비스 이용 중에도 언제든 확인할 수 있게 한다. 기존 문서·표시 화면을 재사용하고 열람과 동의 행위를 분리한다. 다음 App Store 배포용 iOS 표시 버전만 독립적으로 올린다.

- **조사·구현:** 기존 `LegalDocumentScreen`은 `AuthStack`에만 등록되어 있었다. 같은 컴포넌트를 `MyStack`과 `ModesStack`에도 등록하고 공통 화면 props가 세 스택을 수용하도록 확장했다. 각 호출 화면 위에 일반 스택 화면으로 열리므로 기존 화면·탭·상위 세션/투자계정 provider를 유지하고 `goBack()`으로 복귀한다. 루트 이동·탭 전환·reset이 필요 없어 `RootNavigator`, `AuthStack`, `SignupScreen`은 수정하지 않았다. 새 화면·라이브러리·공통 UI 추상화는 추가하지 않았다.
- **경로:** 로그인 `MY → 설정 → 약관 및 정책 → 이용약관 / 개인정보처리방침`, 비로그인 `투자모드 탭 → 약관 및 정책 → 이용약관 / 개인정보처리방침`. 회원가입의 두 `자세히 보기` 경로는 그대로다. 새 항목은 기존 카드·semantic 테마·ActionPressable을 사용하고 접근성 이름/힌트, 최소 48dp 터치 높이, 높이 제한 없는 줄바꿈 텍스트를 제공한다.
- **유지:** 모든 경로가 동일한 `LEGAL_DOCUMENTS`와 표시 화면을 사용한다. 문서 내용·요약·버전(약관 `2026-10-20`, 개인정보 `2026-11-21`)은 무변경이며 기존 해시 고정 테스트를 통과했다. 전체 문단·목록·표 행/셀·외부 링크·오류 안내·돌아가기 버튼, 회원가입 입력 4개와 동의 체크 3개, 기존 투자모드 안내/로그인 시트·설정값·광고 측정 카드 유지. 열람은 navigation 호출만 하며 동의 기록·API·계정 선택을 변경하지 않는다. Meta/AdMob·백엔드·금융/시즌 동작은 수정하지 않았다.
- **버전:** `frontend/app.json`의 `ios.version`만 `1.0.4 → 1.0.5`. 루트 `version = 1.0.3`, Android `versionName = 1.0.3` / 로컬 `versionCode = 1`, Android 패키지 `com.nanghwa.tradingclass`, iOS Bundle ID `com.leagueoftrading` 유지. `app.config.js`는 플랫폼 설정을 그대로 전달한다. 설치된 Expo config/plugin으로 동적 설정을 해석하고 `CFBundleShortVersionString = 1.0.5`를 만드는 것을 단위 테스트로 확인했다(실제 네이티브 빌드는 아님).
- **원격 조회(2026-11-21):** `eas build:version:get --platform ios --profile production --json --non-interactive` → 원격 buildNumber `17`. 최근 iOS EAS 빌드도 production `1.0.4 (17)`, FINISHED(`7cfeee6e-4288-4763-9d64-defe1b310eca`). `eas.json`의 `appVersionSource: remote`, production `autoIncrement: true` 유지, 로컬 buildNumber를 임의 지정하지 않았다. 다음 production 빌드는 원격 자동 증가 정책을 따르며 실제 할당 번호는 빌드 때 확인해야 한다.
- **업데이트 안내:** 기존과 같은 [Apple 한국 공개 조회](https://itunes.apple.com/lookup?bundleId=com.leagueoftrading&country=kr)에서 Bundle ID 일치, 현재 공개 버전 `1.0.4`(세 자리)를 확인했다. 설치 예정 버전 `1.0.5`와 형식 일치. `1.0.4 → 공개 1.0.5` 안내, 동일 버전·공개 버전보다 최신인 설치본에는 안내 없음 테스트 PASS. 비교 정책 및 자동 안내 구현은 무변경이다.

변경 파일:
- 설정/화면: `frontend/app.json`, `frontend/src/screens/my/SettingsScreen.tsx`, `frontend/src/screens/entry/GuestModesScreen.tsx`, `frontend/src/screens/auth/LegalDocumentScreen.tsx`(공유 용도 주석만).
- 내비게이션: `frontend/src/app/navigation/{MyStack.tsx,ModesStack.tsx,types.ts}`.
- 테스트: `frontend/src/app/navigation/legalNavigation.test.ts`(신규), `frontend/src/screens/my/SettingsScreen.test.ts`, `frontend/src/screens/home/guestScreens.test.ts`, `frontend/src/screens/auth/signupConsent.test.ts`, `frontend/src/features/appRelease/{appUpdate.test.ts,appVersionSource.test.ts}`.
- 문서: 이 `HANDOVER.md`.

검증 결과:
- 관련 **10파일 72개 PASS**, skip/삭제 없음: `legalNavigation` 6, `legalDocuments` 5, `LegalDocumentScreen` 3, `signupConsent` 5, `SettingsScreen` 16, `guestScreens` 7, `appVersionSource` 5, `appUpdate` 8, `AppUpdateNotice` 7, `AdMeasurementSettingsSection` 10. 실제 스택 선언과 Navigation 코어를 사용하는 새 테스트에서 3개 진입 스택 × 2개 문서의 버튼/헤더/시스템 뒤로가기, 호출 화면 route key·마운트·로컬 상태 유지 확인. 화면 테스트에서는 입력·체크·설정 캐시·비로그인 상태, 문서 전문/표/링크, 기존 광고 측정 카드·안내 동작 확인. 네이티브 전환과 호출 화면 일부는 경계 mock이므로 실기기 검증을 대체하지 않는다.
- 테스트는 파일별 프로세스로 `NODE_OPTIONS=--max-old-space-size=1536 timeout -k 5s 90s node --test --test-isolation=none <파일>` 실행. 수정·신규 단언과 실패 경로는 원시값/작은 DTO를 사용해 ReactTestInstance 직접 출력 위험을 검토했다.
- `npm run typecheck`, `npm run lint:accounts:check`, `npm run lint:guides:check`, `git diff --check` PASS. 신규 파일을 포함한 전체 diff 자체 검토 완료. 전체 프런트/백엔드 테스트와 클라우드/네이티브 빌드는 실행하지 않았다.

남은 검증:
- iOS/Android 실기기에서 라이트·다크, 작은 화면·큰 글자·표/긴 URL 줄바꿈, VoiceOver/TalkBack, iOS 스와이프/Android 하드웨어 뒤로가기, 실제 로그인/선택 계정 및 가입 입력 복귀 확인. 이 환경은 네이티브 실행 도구가 없어 시각적 잘림·제스처를 검증하지 못했다.
- 실제 iOS production 빌드의 표시 버전 `1.0.5`와 원격에서 할당된 buildNumber 확인, App Store Connect의 기존 업로드와 번호 충돌 여부 및 등록 버전 `1.0.5` 일치 확인. EAS 최근 빌드/원격 번호만 조회했으며 App Store Connect의 전체 업로드 내역은 조회하지 않았다. 실제 빌드·업로드·제출은 실행하지 않았다.

## 2026-11-21 (2) — Meta SDK 광고 측정 동의 제어 안전성 보완 (main, 미커밋, 기준 6f36a999)

**기능 구현 의도: 이번 실행에서 유효한 동의가 확인된 뒤에만 Meta SDK가 동작하게 하고, 시작·중단은 네이티브가 실제로 반영했다고 답한 뒤에만 완료로 처리하기 위함.** 상세: `frontend/docs/meta-ad-measurement.md` 2~4·10절.

- **실제 원인(가설을 SDK 18.3.0 소스·바이트코드로 검증):** ① 맞음 — Android SDK의 `FacebookInitProvider`(ContentProvider)가 모든 프로세스 시작 시 JS보다 먼저 `sdkInitialize()`를 부르고, 기존 구현은 동의 후 `AutoInit/AutoLog/AdvertiserIDCollection=true`를 SDK 설정에 저장했다 → 다음 실행이 동의 기록 확인 전에 완전 초기화·추적·실행 이벤트 전송. 고지문 개정·기록 누락/손상·읽기 실패에도 JS가 끄기 전에 나갈 수 있었다. ② 가설보다 넓음 — 플래그를 모두 꺼도 provider는 지난 실행의 미전송 이벤트를 무조건 flush하고(POST 본문은 완전 초기화 검사 전에 전송, 오류 −1 → 재저장 → 매 실행 재전송), 서버가 내려준 `auto_log_app_events_enabled` 캐시가 앱의 false보다 우선한다 → 철회의 `setAutoLogAppEventsEnabled(false)`만으로는 철회를 보장할 수 없다. ③ 맞음 — `start()/stop()`은 `@ReactMethod void`(브리지리스 interop에서 비동기 큐)라 JS는 큐에 넣자마자 완료로 보고 `sdkOn:false`를 저장했고, 그 뒤 `apply()`는 `active || sdkOn`일 때만 끄므로 네이티브 on / JS off 불일치가 고착될 수 있었다. ④ 추가 — 철회 저장 실패 시 다음 실행에서 측정이 재개됐고, 설정 화면은 중단 실패에도 "아무 정보도 보내지 않습니다"를 표시했다.
- **해결 방향과 이유:** SDK가 스스로 시작할 경로를 없애는 것만이 SDK 플래그·서버 값과 무관한 보장이다 → 앱 매니페스트에서 provider 제거(`tools:node="remove"`). SDK 전체에서 `sdkInitialize` 호출처는 이 provider와 비노출 `FacebookActivity`뿐(바이트코드 확인), 외부에서 열리는 `CustomTabActivity` 경로·RN 모듈 생성자 10개는 SDK를 초기화하지 않고, RN 0.83은 레거시 모듈 `initialize()`를 JS가 그 모듈을 쓸 때만 부른다. 기존 패치의 `setAutoInitEnabled`·`activateApp`(저장되는 fire-and-forget)은 지우고 Promise로 답하는 `startMeasurement(consent)`/`stopMeasurement(consent)` 두 개로 바꿨다(메인 스레드에서 모든 단계 후 응답).
- **앱 시작 시 동의 검증 보장:** 매 실행 SDK 코드가 전혀 돌지 않은 채 시작한다. JS가 이번 실행에서 동의 기록을 읽어 현재 고지문 버전의 `granted`(iOS는 + ATT 허용)일 때만 `startMeasurement`를 부르고, 네이티브는 첫 요청 전에 완전 초기화(−1 재전송 없음) → 추적 시작 → 설치 1회 → SDK가 Unity용으로 공개한 `onActivityCreated/onActivityResumed`로 현재 활동을 재생해 이번 실행을 기록한다(SDK 18.3.0 private `activityReferences` +1로 백그라운드 표시 보정, ProGuard keep). `sdkOn`은 중단 재시도 표시일 뿐 시작 권한이 아니다.
- **철회 시 네이티브 상태 변경:** SDK를 **먼저** 멈춘 뒤 선택을 저장한다. `stopMeasurement`: flush `EXPLICIT_ONLY`(이번 프로세스에서 자동 전송 없음, 앱은 flush를 안 부름) → `LimitEventAndDataUsage`(Facebook 앱으로의 기기 내 전달 차단) → 광고 ID 수집(전송 시점 확인)·자동 이벤트·자동 초기화 off → 그 동의(`decidedAt`)를 모듈 SharedPreferences에 `commit()` → 저장 여부로 응답. 이후 같은 동의로 시작하면 `withdrawn`(JS가 동의하지 않음으로 다시 저장), 다음 시작은 초기화 전에 SDK 미전송 이벤트 파일·저장 세션을 지운다(철회 전·중 기록은 재동의 후에도 안 보냄). SDK는 추적 해제·메모리 큐 비우기 API가 없어 한 번 돌다 멈춘 프로세스에서는 재시작하지 않는다(`nextLaunch` → "앱을 다시 실행하면 측정을 시작합니다").
- **중간 종료·실패 처리 원칙:** 확인된 시작만 `active`, 확인된 중단만 중단. 중단 실패·무응답(10초)은 `sdkOn` 유지 → 다음 실행에서 다시 중단 + "측정을 바로 중단하지 못했습니다" 안내(다음 실행은 거부 기록이라 시작 안 함). 철회 저장 실패는 Android에서 SDK 쪽 기록이 남으면 철회로 처리, 둘 다 실패하면 "저장하지 못했습니다". 동의 저장 실패·`sdkOn` 표시 실패·시작 실패는 측정하지 않음. 읽기 실패·누락·손상은 측정 없음(손상·누락은 다시 질문). 측정 실패는 로그인·앱 이용을 막지 않는다.
- **유지한 기존 기능:** 동의 화면·설정 카드·문구(상태 줄 2개 추가), 기기 단위 저장, 재동의, iOS ATT 흐름(기존 호출 그대로 + 같은 메인 큐의 읽기 호출 `getAdvertiserTrackingEnabled`로 실행 완료 확인), Meta App ID·식별자, 설치·실행 자동 이벤트, `AD_ID` 정책·AdServices 제거, AdMob·UMP 코드(무변경), 개인정보처리방침·회원가입 버전(무변경), 백엔드(무변경). 사용자 지정 이벤트·권한·수집 범위 추가 없음.

변경 파일: `frontend/android/app/src/main/AndroidManifest.xml`(provider 제거), `frontend/android/app/proguard-rules.pro`, `frontend/patches/react-native-fbsdk-next+13.4.3.patch`(`FBSettingsModule`, `FBSDKPackage` — iOS 부분 동일), `frontend/src/features/adMeasurement/{controller.ts,metaSdk.native.ts,metaSdk.ts,consent.ts,adMeasurement.ts,AdMeasurementSettingsSection.tsx}` + 테스트 `{controller,nativeConfig,AdMeasurementSettingsSection}.test.ts`, `frontend/docs/meta-ad-measurement.md`, 이 인수인계서.

검증 결과:
- `npm run typecheck`, `npm run lint:accounts:check`(adMeasurement 포함) PASS. 광고 측정 테스트 5파일 78개 PASS(controller 21 → 32개, 기존 단언은 모두 유지·확장)(필수 시나리오: 최초·거부·유효 동의·구버전·읽기 실패·누락/손상 7종, 측정 중 철회·철회 직후 종료·중단 실패·`sdkOn` 미확정·저장 실패·중단/저장 도중 종료·같은 실행/다음 실행 재동의, iOS 동일 경로). 전체 `npm test`(마지막 controller 테스트 1개 추가 전): **4,152 중 4,132 PASS / 20 FAIL — 20개 모두 기존 실패**(RootTheme 2·ScreenErrorBoundary 6·TabBarButton 10 = `@react-navigation/elements`의 `.png`, seasonEntryContract 1, PushNotificationsHost 1 = `SeasonAccountHistory`가 MAIN_ROUTES에 없음). 변경을 stash한 6f36a999에서 그 5파일을 돌려 같은 20개(38 중) 실패를 확인했다. AdMob(`src/features/ads`) 포함 나머지는 모두 PASS. 모든 실행에 NODE_OPTIONS 힙 한도 + timeout, skip/삭제 없음, 단언은 작은 값만.
- 음성 대조 11개(철회 저장 선행, `nextLaunch`를 시작으로 처리, `withdrawn` 무시, 실패한 중단을 완료로 기록, 미유지 중단에서 `sdkOn` 해제, iOS에 네이티브 철회 기록 가정, 읽기 실패 시 중단 생략, 미확인 중단을 "보내지 않음"으로 표시, provider 유지, 어댑터 fire-and-forget 복귀, 패치에 빌드 산출물 포함) 모두 해당 테스트 실패 확인 후 sha256 동일 원복. 첫 회에서 놓친 1개(미유지 중단)는 테스트를 추가해 잡았다.
- Android 실제 빌드: 스크래치 SDK·Gradle로 `:app:assembleRelease`(x86_64) 성공, 패치 Java 컴파일(경고는 deprecated `sdkInitialize`뿐). APK 매니페스트: `FacebookInitProvider` 없음, 세 플래그 false, `AD_ID` 유지, AdServices 4종 없음. dex의 `FBSettingsModule`: `startMeasurement/stopMeasurement/replayLifecycle/countStartedActivity` 있음, `setAutoInitEnabled/activateApp` 없음. Hermes 번들: 새 호출 있음, 옛 호출 없음.
- 패치: npm에서 받은 13.4.3 원본(sha512 = lockfile integrity)에 `git apply` 성공, 결과가 설치본과 바이트 동일. 재생성 시 `--exclude '^android/build/|package\.json$'` 필요(로컬 빌드 산출물). `git diff --check`의 지적 3줄은 패치 파일의 빈 컨텍스트 줄(형식상 필요, HEAD 패치에도 존재).

미검증(실기기 필요 — KVM·EAS·Meta 콘솔 접근 없음): 실제 Android/iOS 실행에서 프로세스 시작 직후 Meta 연결 없음, 재생된 실행 이벤트의 수신·`_inBackground` 값·60초 규칙, 철회 후 같은 실행의 무전송, iOS 장벽 호출 순서(소스상 같은 메인 큐 `dispatch_async` FIFO 확인), 서버가 실제로 `auto_log_app_events_enabled`를 내려주는지. **미보장 창:** 철회 탭 직후 네이티브 중단이 실행되기도 전에 앱이 죽으면 어디에도 기록되지 않아 기존 동의가 유지된다. iOS는 철회 저장 실패 시 다음 실행에 측정이 재개될 수 있다(두 번째 저장소 없음, ATT 허용 시). 철회한 Android 프로세스 안에서는 SDK가 이벤트를 로컬에만 기록하거나 설정 GET(이벤트·광고 ID 없음)을 보낼 수 있다(서버 자동 로깅 강제 시, 다음 시작 전 삭제).

개인정보 고지와 실제 처리(법무 확인 필요, 문구는 수정하지 않음): SDK는 자체 설정 이벤트(`fb_sdk_settings_changed` — 설정 비트, `fb_sdk_initialize` — 포함된 SDK 모듈)도 보내며 고지문·방침 2항은 이를 "SDK 오류 기록" 외에 따로 적지 않는다. 서버 기능(기기 내 처리)이 켜지면 이벤트가 이 기기의 Facebook 앱을 거쳐 Meta로 전달될 수 있다(수신자는 같은 Meta). 커밋·푸시·배포·콘솔 변경 없음.

## 2026-11-21 — Meta SDK 연동 · 동의 기반 광고 성과 측정 (main, 미커밋)

**기능 구현 의도: Meta(Facebook·Instagram) 앱 설치 광고가 실제로 설치·실행으로 이어졌는지 측정하되, 동의하지 않은 기기에서는 Meta SDK가 아무것도 보내지 않게 하기 위함.** 상세·콘솔 절차: `frontend/docs/meta-ad-measurement.md`.

- **원인 가설 검증:** 맞음 — Meta SDK 없음, Android 매니페스트가 `AD_ID`를 `tools:node="remove"`로 제거(app.json `blockedPermissions`도). 추가로 확인: ① iOS SDK는 v9.0부터 `FacebookAutoInitEnabled`가 없고, `react-native-fbsdk-next`의 Expo 어댑터(`FacebookAppDelegate`)가 매 실행 SDK를 초기화해 동의 전 Meta 서버에 설정 요청을 보낸다(upstream #704). ② Android 라이브러리의 `initializeSDK()`는 이번 프로세스만 완전 초기화 → 다음 실행에서 JS보다 먼저 기록된 이벤트가 "초기화 전" 상태로 전송되고 오류(−1=연결 없음)로 재큐잉되어 **중복 전송** 가능(SDK 소스 `GraphResponse`/`AppEventQueue`). ③ AdMob 25.0.0도 `AD_ID`·AdServices 권한을 선언 → `AD_ID`를 켜면 Android 13+에서 AdMob도 광고 ID를 읽는다. ④ 개인정보처리방침의 "광고 ID … 수집하지 않습니다"는 새 동작과 모순.
- **SDK:** `react-native-fbsdk-next` **13.4.3 고정**(Android SDK `facebookSdkVersion = '18.3.0'` 고정, iOS FBSDKCoreKit ~> 18.0), `expo-tracking-transparency` ~55.0.18(공식 ATT API), `patch-package` 8.0.1 + `postinstall`. 패치(`frontend/patches/…13.4.3.patch`): iOS 어댑터 미링크(`expo-module.config.json` → `platforms: []`), Android `FBSettings`에 Meta 문서의 `setAutoInitEnabled`(저장됨)·`activateApp`(설치 1회 즉시 기록) 추가. 앱 JS는 라이브러리 JS를 import하지 않고 `NativeModules.FBSettings`만 쓴다(이벤트·로그인·공유 모듈 미생성, `logEvent` 등 사용 불가 — 경계 테스트).
- **동의 정책:** 첫 실행(스플래시 다음 화면) 1회 질문, `동의`/`동의하지 않음` 같은 모양, 첫 질문은 닫기 없음, 둘 다 앱 진입. Android = 동의 시 측정. iOS = 동의 후에만 ATT 요청(미결정일 때 1회), **동의 + ATT 허용일 때만** SDK 초기화·측정, 거부·제한이면 측정 안 함, 재요청 없음, 백그라운드 복귀 시 iOS 설정 변경을 따름. 기기 단위 저장(AsyncStorage, 로그아웃 무관), 철회는 MY › 설정 / 둘러보기의 투자모드 탭(스위치 끄면 즉시). 기록 읽기 실패 = 측정 안 함, 저장 실패 = 적용 안 함(철회는 이번 세션 SDK 중단). 고지문 버전(`AD_MEASUREMENT_CONSENT_VERSION`)이 바뀌면 재동의. UMP 결과는 Meta 동의로 쓰지 않는다.
- **왜 이벤트 전송을 동의로 제어하나:** 설치·실행 이벤트에도 광고 ID·기기 정보·IP·Meta 임의 식별자가 실린다(SDK 소스로 항목 확인 — 고지문·방침 2항). Meta는 자체 목적에도 쓰는 제3자이고 국외(미국 등)로 전송된다. 그래서 별도 선택 동의 없이는 SDK가 초기화조차 되지 않게 했다(Android는 SDK 제공자가 설정만 읽고 이벤트·광고 ID·네트워크 없음, iOS는 미초기화).
- **AdMob과 분리한 이유:** 광고 제공(AdMob, UMP·비개인화)과 측정(Meta, 선택 동의)은 목적·수신자·법적 성격이 다르다. 초기화 경로·동의·코드가 서로를 참조하지 않으며 AdMob 코드는 변경하지 않았다. 단 권한은 앱 단위라 `AD_ID`(Android 13+)와 ATT 허용(iOS)은 AdMob에도 적용된다 → 방침·ATT 문구·스토어 공개에 반영. AdServices 권한 4개(Meta가 새로 선언한 `CUSTOM_AUDIENCE` 포함)는 계속 제거.
- **이벤트를 늘릴 때의 경계:** 이메일·닉네임·회원 ID·잔액·수익률·포트폴리오·주문·체결·거래·지갑·원장·시즌·토큰은 어떤 형태로도 Meta에 보내지 않는다. 새 항목은 고지문·방침·두 버전을 먼저 고치고, 호출은 `metaSdk.native.ts`에서 `measurementAllowed`를 거친다. 이벤트 관리자의 **자동 고급 매칭은 꺼야 한다**(켜지면 입력란 이메일을 해시해 보냄).
- **개인정보처리방침:** 앱 내 방침 `2026-11-21` 초안(목적·항목·보유기간·제3자 제공/국외·철회 방법, AdMob 포함). 백엔드는 **최소 변경**: `ACCEPTED_PRIVACY_VERSIONS = ['2026-11-21', '2026-10-20']` — 구버전 앱 가입 유지, 회원이 본 버전을 기록(스키마 변경 없음). 서버 먼저 배포.

변경 파일: `frontend/{package.json,package-lock.json,app.json}`, `frontend/patches/react-native-fbsdk-next+13.4.3.patch`, `frontend/android/{build.gradle,app/src/main/AndroidManifest.xml,app/src/main/res/values/strings.xml}`, `frontend/src/features/adMeasurement/{consent.ts,controller.ts,metaSdk.native.ts,metaSdk.ts,adMeasurement.ts,AdMeasurementHost.tsx,AdMeasurementConsentSheet.tsx,AdMeasurementSettingsSection.tsx}` + 테스트 5개, `frontend/src/app/navigation/RootNavigator.tsx`, `frontend/src/screens/my/SettingsScreen.tsx`, `frontend/src/screens/entry/GuestModesScreen.tsx`, `frontend/src/constants/{legal.ts,legalDocuments.ts,legalDocuments.test.ts}`, `frontend/src/screens/auth/signupConsent.test.ts`, `frontend/src/screens/my/SettingsScreen.test.ts`, `frontend/src/screens/home/guestScreens.test.ts`, `frontend/src/features/friends/friends.test.ts`, `frontend/src/features/ads/adMobUnits.test.ts`, `frontend/test/secondaryDiagnosticsHarness.cjs`, `frontend/docs/meta-ad-measurement.md`, `backend/src/auth/{terms.constants.ts,auth.service.ts,auth.service.spec.ts}`, `backend/test/app.e2e-spec.ts`, `backend/docs/auth-api-contract.md`, 이 인수인계서.

검증 결과:
- frontend: `npm run typecheck`·`lint:accounts:check`(새 폴더 `src/features/adMeasurement`를 게이트에 추가)·`lint:guides:check`·diagnostic gate PASS, 웹 export PASS(웹 번들에 `FBSettings`/ATT 모듈 없음). 새 테스트 5파일 61개 PASS. 전체 `npm test` **4,136 중 4,116 PASS / 20 FAIL — 20개 모두 HEAD(fce55653)에서도 같은 수로 실패하는 기존 실패**(RootTheme 2·ScreenErrorBoundary 6·TabBarButton 10 = `@react-navigation/elements`의 `.png` 해석, seasonEntryContract 1, PushNotificationsHost 1 = `SeasonAccountHistory`가 MAIN_ROUTES에 없음). 1차 전체 실행에서 이 변경이 깬 5개(secondaryDiagnostics 4 — 설정 화면 하네스에 새 카드 경계 mock 추가, adMobUnits 1 — `AD_ID` 차단 고정 단언을 새 정책(AD_ID 유지·AdServices 4종 제거)으로 같은 강도로 교체)는 고쳤다. 테스트는 파일별·전체 모두 NODE_OPTIONS 힙 한도 + timeout으로 실행, skip/삭제 없음, 단언은 작은 값만.
- 음성 대조 9개 — iOS ATT 조건 제거, 시작 전 `sdkOn` 표시 제거, 저장된 선택 재질문, 설정 스위치 무단 동의, Android 자동 로깅 true, 스플래시 위 질문, 라이브러리 JS bare import, ATT 모듈 외부 import, 서버 이전 버전 제거 — 모두 해당 테스트 실패 확인 후 sha256 동일 원복. 첫 시도에서 bare import를 놓친 경계 정규식을 보강했다.
- backend: build typecheck PASS, auth 단위 152 PASS(`auth-email.service.spec`의 로컬 `express` 해석 실패는 기존), e2e **465/465**(`.env*` 없는 사본 + `env -i`, 구버전 개인정보 버전 가입 케이스 추가), diagnostic gate PASS.
- Android 실제 빌드: 스크래치 SDK(36)·Gradle 9.0으로 `:app:assembleRelease`(x86_64) 성공. APK 매니페스트: `AD_ID` 있음, AdServices 4종 없음, Meta `AutoInit/AutoLog/AdvertiserIDCollection=false`, `FacebookInitProvider` exported=false, `leagueoftrading` 스킴 유지, AdMob 메타데이터 그대로. dex에 패치 메서드(`setAutoInitEnabled`, `activateApp`), Meta SDK 18.3.0 해석. 머지로 새로 들어온 항목: `BIND_GET_INSTALL_REFERRER_SERVICE`(installreferrer 2.2, Meta 설치 기여), SDK 로그인용 `FacebookActivity`/`CustomTab*`(`fbconnect://cct.com.nanghwa.tradingclass`), `com.facebook.katana` 패키지 쿼리. javac로 패치 Java를 facebook-core 18.3.0에 대해 별도 컴파일 확인.
- iOS: 스크래치 사본 `expo prebuild -p ios --no-install` — Info.plist에 Meta 키·세 스위치 false·ATT 문구·SKAdNetwork 3개(Meta 2 + Google 1)·URL 스킴 `leagueoftrading`/`com.leagueoftrading`/`fb1450675133819583`, AppDelegate에 Meta 코드 없음, 생성된 ExpoModulesProvider에 `FacebookAppDelegate` 없음(패치 없는 사본에서는 있음), RN podspec 링크. `pod install`·Xcode 컴파일은 macOS가 없어 **미검증**.
- 미검증: 실기기·에뮬레이터 실행(KVM 접근 불가), Meta 이벤트 수신, 캠페인 귀속.

**상태: 코드 연동 완료(자동 검증 통과) — 이벤트 측정 검증·운영 광고 성과 측정 검증은 미완료**(EAS 빌드·실기기·Meta 콘솔 접근 없음). 커밋·푸시·배포·콘솔 변경 없음.

배포 차단 조건(운영자 확인 필요): ① 고지문·방침 초안의 법무 검토(제3자 제공/국외 이전 고지 항목, Meta·Google 보유기간 표현, AdMob 광고 ID 처리의 근거) 후 웹 게시본과 동일화·시행 전 공지 ② Play Console 광고 ID 선언·데이터 보안, App Store Connect 앱 개인정보 ③ Meta 앱 설정(플랫폼·스토어 ID), 이벤트 관리자 자동 이벤트 로깅 켜짐·자동 고급 매칭 꺼짐 ④ AdMob UMP의 IDFA 설명 메시지 미게시 확인 ⑤ 서버 배포 → 새 EAS 빌드 → 실기기 검증 → 출시. App Review가 ATT 앞 자체 동의 화면의 '동의하지 않음'을 문제 삼을 위험(포럼 사례)이 있다.

## 2026-11-14 — 계정 변경과 과거 시즌 기록 분리

**기능 구현 의도: 운영 중인 투자계정 선택과 종료된 시즌 기록 열람을 분리하기 위함.**

- 실제 원인: AccountSwitcher는 modeSelection의 seasonPast가 아니라 보유 accounts 전체를 map했다. 저장된 계정·fallback 역시 과거 시즌을 허용했다.
- 계정 변경/기본 선택에는 기존 isParticipatingSeasonAccount 판정(계정 active + 시즌 active + 기존 참가 허용 상태)을 공유한다. ended/settled/제외·닫힌 시즌은 제외하고 일반·초보 계정 정책은 보존한다. 이름이 같은 season0도 ID와 서버 상태로 구분한다. 서버 보유 목록은 전혀 필터링하지 않는다.
- 종료 계정이 저장돼 있으면 세션 복원 시 기존 모드 선택 화면을 연다. 사용 중 종료되면 기존 유효 계정으로 fallback하고, 유효 계정이 없으면 같은 모드 선택 화면을 제공한다. 계정 개설·시즌 참가는 사용자 버튼으로만 실행한다. 새 계정 생성 직후의 선택도 기존 refetch/선택 순서를 유지한다.
- 신규 로그인은 기존 모드 선택과 미확인 최종 결과 버튼을 유지한다. 최종 결과 자동 안내는 선택 계정 대신 보유 계정의 미확인 결과/정산 대기를 감시한다. 일반·초보모드로 옮겨져도 안내를 유지하며 guest는 제외한다. 서버에서 settled + 명시적 viewedAt null + 표시 가능한 결과가 확인돼야 열고, 기존 overlay·가이드·중복 방지 규칙은 유지한다. ended 계정 목록도 polling하여 정산 완료를 읽는다.
- MY → 시즌 전적 → 상세의 수익 분석·거래 내역은 유지한다. 같은 화면에 기존 시즌최종결과 및 보유자산·지갑 기록 진입을 연결했다. 로그인 선택 화면의 지난 시즌 기록도 같은 전용 경로를 사용한다.
- SeasonAccountHistory는 route의 소유 accountId로만 기존 WalletStack(지갑·현물·선물 보유 내역·원장)을 재사용한다. HistoricalAccountProvider는 그 화면 하위에서만 읽기 주체를 덮어쓰고 현재 투자계정/저장값은 바꾸지 않는다. 거래 권한과 거래 화면 진입은 비활성화한다. 주문 내역은 기존 accountId/seasonId 고정 경로로 열며, 뒤로 가면 기존 투자계정 그대로다. 다른 회원 ID·운영 중 계정은 이 기록 경로에서 해석하지 않는다.
- API/DB/서버/정산·랭킹·금융 데이터·보상은 변경하지 않았다. /api/v1 기존 계약의 소유자 조회(active/suspended/closed 읽기 허용)를 사용한다. 최종 자산·수익률은 기존 시즌 전적의 확정값이며, 지갑 화면은 기존 계정 조회값이다.

변경 파일: `frontend/src/features/tradingAccount/{accountSelection.ts,accountSelection.test.ts,TradingAccountContext.tsx,TradingAccountContext.test.ts,HistoricalAccountProvider.test.ts,modeSelection.ts}`, `frontend/src/components/tradingAccount/{AccountSwitcher.tsx,AccountSwitcherSheet.test.ts,FuturesPositionsSection.tsx}`, `frontend/src/features/auth/{entry.ts,entry.test.ts}`, `frontend/src/features/season/{SeasonResultAutoOpen.tsx,SeasonResultAutoOpen.test.ts,seasonResultRules.ts}`, `frontend/src/screens/entry/{ModeSelectionScreen.tsx,ModeSelectionScreen.test.ts}`, `frontend/src/screens/record/{SeasonAccountHistoryScreen.tsx,RecordSeasonDetailScreen.tsx,recordPresentation.test.ts}`, `frontend/src/screens/wallet/WalletScreen.tsx`, `frontend/src/app/navigation/{MainTabs.tsx,MainTabs.test.ts,RootNavigator.tsx,types.ts}`, 이 인수인계서.

검증: 관련 40개 파일 402개 테스트 PASS(계정 선택/목록 상태 전환/동일 이름/저장 선택/회원별 저장·세션 캐시/일반·초보·시즌 참가/조회 실패·재시도/최종 결과 안내/MY 전적·뱃지/주문·보유자산·지갑). `npm run typecheck`, `npm run lint:accounts:check`, `git diff --check` PASS. 테스트는 Node 24의 `--test-isolation=none`을 파일별 별도 실행하고, 자식까지 적용되는 NODE_OPTIONS 힙 한도와 전체 timeout을 적용했다. 여러 파일을 한 프로세스에서 실행한 초기 시도는 기존 전역 timer hook 충돌로 실패하여 파일별 격리로 검증했다. 실패를 성공으로 치환하거나 테스트를 skip/삭제하지 않았다. 신규·수정 단언은 작은 원시값/DTO만 사용하며 ReactTestInstance를 null/undefined와 직접 비교하지 않는다.

남은 확인: 이 환경에 adb/iOS 실행 도구가 없어 실기기·에뮬레이터 화면/뒤로가기·전환 애니메이션은 미검증이다. 배포·EAS 빌드·운영 데이터 변경은 실행하지 않았다.


## 2026-11-14 — 랭킹 최종 랭킹 자격 안내 · 정산 완료 시 시즌최종결과 자동 표시 · 새 season0(일반 시즌) 생성 절차 · 시즌모드 홈 운영 기간 (main, 미커밋)

- **기준/범위:** 시작 HEAD = `6d0a67ff`(작업 트리 깨끗, origin/main과 같음). frontend 3건 + backend 운영 CLI(동작 2개·모듈 1개·PG 러너·CI 단계) + 문서. **API·DB 스키마·마이그레이션 변경 없음.** **무변경:** 주문·체결·선물·청산·지갑·원장·환전·잔고·손익·시즌 최종 평가·최종 랭킹 산식·티어·보상·시세, 기존 launch(첫 출시) 경로와 그 CHECK/트리거, lifecycle/정산/랭킹 작업, 계정 목록 30초 폴링. **운영 DB에 시즌을 만들지 않았다**(읽기 전용 dry run만). 커밋·푸시·배포·환경 변수 변경 없음.

### A. 랭킹 탭 최종 랭킹 참가 기준 안내
- **구현:** `screens/ranking/RankingQualificationNotice.tsx` + 순수 판정 `features/ranking/qualification.ts` + `getRankingQualification`(`GET /ranking/qualification?seasonId=`), 키 `['ranking','qualification',seasonId]`. 내 순위 카드 → 순위 안내 → TOP3 → **안내** → 목록 탭(목록에 가장 가까운 위치). 13px `semantic.error`, 카드·배경·테두리 없음, 줄바꿈. 문구+ⓘ 한 버튼 → 기존 floating `InlineBottomSheet`(TriggerPriceLabel 패턴): 종목 수·인정 거래대금 각각 필요/현재 인정/추가 필요, 판정 기준(잠정/확정), 인정 거래대금 설명.
- **의도:** 서버 판정이 유일한 근거. `available` + `qualified:false` + 응답 시즌 ID = 화면 시즌일 때만, 서버 필드가 서로 모순되면 표시 안 함(추측 금지). 미참가(요청 안 함)·참가 제외·기준 없는 시즌·조회 오류는 표시 안 함. 금액은 진척을 과장하지 않게(필요·잔여 올림, 현재 내림). 거래 차단 아님(안내 문구에 명시).
- **정산 전/후:** 진행 중 `…아직 충족하지 못했습니다.`, 종료~정산 전 `…정산 후 확정됩니다.`, 정산 후 `…최종 순위에 포함되지 않았습니다.` 기존에 정산 시즌 미달자의 내 순위 카드가 `내 랭킹 생성 대기 중입니다.`, 적격자 0명 시즌이 `랭킹 생성 대기 중`으로 잘못 보이던 것을 `최종 랭킹 자격 미충족` / `최종 랭킹 참가 기준을 충족한 참가자가 없습니다.`로 고침(서버 확정 판정을 따름).
- **기존 기능과의 관계:** 순위·페이지네이션·친구·TOP10·순위 안내·시상대 코드는 그대로(헤더에 한 줄 추가). 60초 재조회는 탭이 보이고 진행 중 미달일 때만, 체결 후에는 기존 `ranking.all` 무효화로 재조회.

### B. 정산 완료 시 시즌최종결과 자동 표시
- **실제 원인(가설 검증):** 맞음 — `TradingAccountContext` 계정 목록 폴링은 시즌 계정이 `active`일 때만 30초(계정 DTO의 `seasonStatus`는 DB 원본 상태). 종료 tick에 `ended`가 되면 폴링이 멈춰 `ended → settled`를 재로그인 전까지 못 본다. 홈에는 결과 화면 자동 이동이 없고(버튼만), 계정 선택 화면에만 미확인 결과 정책이 있었다. 추가로 확인: 같은 MainTabs에 업데이트 안내·공지 팝업이 쓰는 진입 overlay 슬롯(한 번에 하나)과 '탭 첫 화면에서만' 정책이 이미 있어 재사용했다.
- **구현:** `features/season/SeasonResultAutoOpen.tsx`(MainTabs의 overlay 슬롯 안, 시즌 계정 모드에서만) + 순수 규칙 `seasonResultRules.ts`. 선택된 시즌 계정이 `ended`면 앱이 앞에 있을 때만 30초마다 목록 재조회, 배경→앞 복귀 시 즉시 재조회. `settled` + `finalResultViewedAt === null`(명시적 null) → 결과 GET → 같은 시즌·settled·viewedAt null·표시 상태(available/not_qualified/excluded)일 때만, **홈 첫 화면**·가이드 없음·슬롯 획득 후 350ms 뒤 기존 `SeasonFinalResult`로 이동(실행 중 회원·계정·시즌당 1회, 이미 열려 있으면 안 함). 결과 화면이 떠 있는 동안 슬롯 유지 → 업데이트 안내·공지 팝업과 겹치지 않음. 확인 기록은 기존대로 결과 화면이 표시 후 POST(실패 시 기존 재시도 버튼, 자동 반복 push 없음).
- **취소·실패:** 계정 전환·로그아웃·일반/초보 모드 → 대기 중 이동 취소(키 변경·언마운트, 이동 직전 재확인). 결과 GET 실패 → 열지 않음, 앞 복귀·60초 간격 최대 5회 재조회. 새 시즌 계정 사용 중에는 지난 시즌 미확인 결과를 덮어 띄우지 않음(계정 선택 `시즌결과 확인하기`·그 계정 홈 버튼으로 확인 — 기존 정책).
- **의도:** 주문 입력·체결 확인·차트·다른 탭에서는 덮지 않고 진입 화면(홈)으로 돌아왔을 때 표시. 영구 고빈도 폴링 없음(정산 대기 중인 선택 계정만, 정산되면 중지).

### C. 새 season0(일반 시즌) 생성·시작 절차
- **조사 결과:** 첫 출시 경로(`prepare/arm`)는 개발 시즌을 같은 트랜잭션에서 중지하며 넘기는 전용이고, DB CHECK `seasons_launch_policy_check`가 launch 행에 **504시간(21일)** 을 강제, 활성화는 개발 시즌 cutoff = 시작 시각을 요구한다(개발 시즌은 10-24에 이미 중지). → 이번 시즌은 `launch_kind = NULL` **일반 시즌**으로 만든다. CHECK 일반 분기에는 기간 제한이 없고 기존 lifecycle이 `upcoming→active→ended`를 지원한다. **21일 계약은 우회·완화하지 않았고 DB 변경도 없다**(launch 행에만 계속 적용). 그래서 16일(11-14~11-29)을 그대로 쓰고 12월로 늘리지 않았다. beta는 launch 행에만 붙는 기존 정책대로 새 시즌에는 없다.
- **구현:** `src/seasons/scheduled-season.operations.ts` + `season:launch` CLI의 `prepare-season`·`reschedule-season`(기존 READ ONLY dry run·0600 plan·지문·`--confirm`·`--backup-ref`·감사 행 재사용; `planLaunchRequest`/`applyLaunchPlan`을 추출해 테스트 가능하게 함 — 기존 동작 동일, 기존 season0 러너 57/57). 입력은 첫/마지막 **KST 운영일** + 정확한 시작 시각; 종료 경계는 마지막날 다음 00:00 KST로 **계산**(타이핑 불가). 시작은 승인된 첫날·DB 시각 기준 미래(소급 없음 → 11-15 이후 적용 시 자동 거부), 새 ID(기존·감사 기록 ID 불가), 자본·자격 검증, 수수료는 지정 시즌에서 **복사**, armed launch 없음, 중지되지 않은 upcoming/active와 기간 겹침 금지. reschedule은 이 도구로 만든 미사용 upcoming만.
- **PG 통합(`scripts/season-schedule-integration.ts`, CI 별도 DB 단계 추가):** 운영 형태(개발 중지 + 정산된 release season0 + 참가자 있는 정산된 일반 season0) 위에서 dry run 무기록, 거부 11종, 대상 DB/확인 문자열, 같은 기간 동시 apply 2개 → 1개만, 재적용 거부, 겹침 거부, 정확한 UTC instant·KST 날짜, 감사 행, 공개 목록 3개 season0(ID별, beta는 launch만), 시작 전 참가 거부, reschedule, **기존 lifecycle 활성화**, 동시 참가 1승·재참가 거부·초기 지급 1회 10,000,000·지갑 4개·자금 미승계·생성만으로 지급 없음, 두 season0 계정 구분, 이전 결과 미확인→확인 기록(새 시즌과 분리), 자격 API(잠정/확정), 새 시즌 종료(픽스처에서만 경계 앞당김)→정산→최종 결과 unseen, **이전 시즌 3개 행 전부 불변** — 61 assertions, 2회 연속 PASS.
- **운영 dry run(읽기 전용, 2026-11-14 16:29 KST):** 운영 시즌 = `sea_2026_s0_release`(settled, 10-24~11-14T00:00Z, 수수료 0.001/0.001, 5/3) + 중지된 개발 시즌. 충돌·armed 없음. 계획: `sea_2026_s0_20261114`, 시작 20:00 KST(11:00Z, 예시), 종료 2026-11-29T15:00Z = 11-30 00:00 KST, 16일, 앱 표시 `2026.11.14 ~ 2026.11.29`, 지문 `756a389a…`. lifecycle·정산·랭킹 작업 분당 성공 중. 이전 season0: 참가 13명(적격 3, 미달 10), 결과 미확인 10명, 계정 13개 모두 closed, 정산 09:01 KST 성공.

### D. 시즌모드 홈 상단 운영 기간
- **구현:** `AccountSwitcher` homeHeader(시즌 계정): `season0 [beta]` 아래 `2026.11.14 ~ 2026.11.29`(12/16, `semantic.secondary`), 계정변경 칩은 옆 그대로, 한 44dp 버튼, 접근성 이름에 기간 포함. `features/season/seasonPeriod.ts` = 그 계정 시즌의 `startAt` KST 날짜 ~ `endAt − 1ms` KST 날짜(서버 `endAt`은 배타적 경계 → 11.30으로 잘못 표시하지 않음), 기존 고정 KST 포맷터 사용, 값이 불완전하면 표시 안 함. 일반·초보 없음.
- **헤더 높이:** 네이티브 바는 iOS 44pt로 늘어나지 않고 Android 툴바는 56dp → 두 줄(이름 줄 28→24 + 기간 16)이 들어가도록 `homeSeasonHeaderLayout`이 글꼴 배율 상한(iOS 1.1, Android 1.4; 시스템 내비게이션 바도 큰 글꼴을 따르지 않음)과 폭 상한(기간이 계정변경 옆에서 줄바꿈되지 않게)을 계산. 이름 한 줄 말줄임은 기존 그대로(시트에 전체 이름).
- **검증:** 새/이전 season0 날짜, 동일 이름·다른 ID 전환, 일반·초보 없음, 경계(UTC/KST, 끝 1ms), 기기 시간대 무관, 320/360/390/430 × 1~2배 × iOS/Android/web 높이·폭 예산, RN-Web(아래).

### 공통 검증·남은 조치
- **frontend:** `npm run typecheck`·`lint:accounts:check`(새 파일 6개를 게이트 범위에 추가) PASS, 전체 `npm test` **4,068/4,068**(513 suites, skip 0). 새 테스트 파일 6개 + 헤더/MainTabs/TabBarButton 테스트(새 overlay 경계 stub과 마운트 단언 추가 — 기존 단언 약화 없음). 음성 대조 8개(기간 끝 1ms, qualified/시즌 ID 검사, 명시적 null, 홈 첫 화면, 슬롯 유지, ended 폴링, iOS 높이 상한) 모두 해당 테스트 실패 확인 후 원복(바이트 동일).
- **backend:** typecheck PASS, 단위 **6,130 PASS**(실패 1 suite = `auth-email.service.spec`의 로컬 `express` 해석, CI 통과 이력), e2e **464/464**(`.env*` 없는 사본 + `env -i`), PG(사용자 공간 PG16 127.0.0.1:55714, `*_test` 템플릿): 새 러너 61×2, 기존 season0 러너 57. 음성 대조: 첫날·소급·겹침 검사를 빼면 단위/PG 실패.
- **RN-Web(Playwright, 스크래치 픽스처 — 실제 AccountSwitcher·RankingQualificationNotice·InlineBottomSheet, 텍스트는 기기처럼 `maxFontSizeMultiplier` 적용, 헤더는 iOS 44/Android 56 높이 막대):** 224화면(헤더 160 = iOS·Android × 새/이전/긴 이름 season0 × 320/360/390/430 × 1/1.3/1.5/2배 × 라이트/다크, 랭킹 64 = 잠정/확정 × 4폭 × 4배율 × 2모드) 문제 0·페이지 오류 0. 검사: 이름·beta·기간·계정변경이 막대 안, 기간은 이름 아래 한 줄·글자 넘침 없음·보조 색, 계정변경과 겹침 없음, 안내는 카드와 탭 사이·배경 없음·빨간 색·줄바꿈 넘침 없음, 시트 6개 값이 시트 안. **첫 실행에서 결함 발견·수정:** iOS 2배에서 이전 season0의 `beta` 알약이 이름 상한을 따르지 않아 기간 줄을 막대 밖으로 밀었다(beta −2.8…29.2, 기간 29.2…46.8 vs 0…44) → `SeasonTitle`이 받은 `maxFontSizeMultiplier`를 배지 글자에도 적용(홈 헤더만 이 값을 넘김) + 회귀 단언.
- **실기기 미검증:** iOS 내비게이션 바/Android 툴바 안의 실제 두 줄 높이·Dynamic Type, 실제 백그라운드 복귀 타이밍, 정산 직후 자동 이동 — EAS 빌드·기기 없음.
- **운영 적용(별도 승인 필요, 순서):** ① 오늘(11-14 KST) 중 시작 시각 확정 → 그 시각으로 새 dry run(plan) → 검토 ② 백업 근거(Render PITR 상태) 확인 → `--backup-ref` ③ `pnpm run season:launch --apply --plan … --backup-ref … --confirm <host:port/db>/sea_2026_s0_20261114` ④ 시작 1~2분 후 lifecycle 활성화·첫 참가(지갑 4·지급 1회) 확인. **백엔드 배포 불필요**(배포된 lifecycle이 일반 시즌을 활성화; CLI는 로컬 실행). 앱 3건은 새 EAS 빌드·스토어 배포 후에만 보인다(구 앱도 새 시즌 참가·거래는 정상, 날짜·안내·자동 표시만 없음). 11-15 00:00 KST가 지나면 계획은 자동 거부 → 날짜는 다시 승인받는다.
- **이번 시즌이 21일이 아닌 이유:** 21일은 첫 출시(launch) 행의 DB 계약이며 이번은 개발 시즌 전환이 없는 일반 시즌이다. 사용자가 지정한 11-14~11-29(16일)를 그대로 쓴다.

## 2026-11-13 — 스토어 최신 버전 자동 감지 · 차트 상하좌우 이동/가격축/십자선 고정 · 관리자 전용 콘솔/공지 팝업 · 회원가입 약관 개별 동의 (main, 미커밋)

- **기준/범위:** 시작 HEAD = `2ba4431f`(작업 트리 깨끗). frontend + backend + additive DB 마이그레이션 2개. **무변경:** 주문·체결·지정가·조건주문·선물·청산·지갑·원장·환전·보유자산·손익·시즌 정산·랭킹·보상·시세 처리, 기존 API 주소, operator API 권한(OperatorGuard = operator+admin 그대로), Render 환경변수, 운영 DB. 커밋·푸시·배포·공지 발행·스토어 제출 없음.

### ① 스토어 최신 버전 자동 감지
- **구현:** Android = 기기의 Google Play In-App Updates API(`AppUpdateManager.getAppUpdateInfo`)를 읽는 로컬 Expo 모듈 `frontend/modules/play-app-update`(Kotlin, Android 전용 autolink, `com.google.android.play:app-update:2.1.0`, 읽기만 — 업데이트 플로 시작 안 함). `UPDATE_AVAILABLE` + 설치 versionCode보다 큰 코드일 때만 안내, 버전 **이름은 표시하지 않음**(Play가 주지 않음, 추정 금지). iOS = 서버가 Apple iTunes Lookup(`bundleId=com.leagueoftrading&country=kr`)을 15분 캐시(실패 5분, 5초 타임아웃, 동시 요청 1회로 합침)해 `GET /api/v1/app-release`의 `ios`를 채움 — trackId가 실제 App Store ID(2026-11-12 조회: 6824899937). `APP_RELEASE_IOS_*`는 더 이상 읽지 않음. 시트 UI·나중에/업데이트하기·실행당 1회·30분/5분 재확인 그대로.
- **의도:** 운영자가 버전을 손으로 넣지 않아도 되게 하되, 스토어가 실제로 이 설치에 제공할 때만 안내(Play는 단계적 출시·기기 대상까지 Play가 판단, App Store 조회는 공개 버전만). 실패는 항상 '안내 없음'.
- **발견(중요):** App Store 공개 버전 문자열이 **`1.03`**(2026-11-11T21:37Z 출시)인데 `app.json`은 `1.0.3`. 느슨히 비교하면 1.03=1.3>1.0.3으로 모든 iOS 사용자에게 영원히 안내가 뜨므로, **자릿수(점 개수)가 다른 버전은 비교하지 않음**(안내 없음). 앞으로 App Store Connect 버전과 `app.json`·`build.gradle` versionName을 같은 x.y.z로 맞출 것. 현재 설치본이 보고하는 버전은 기기 `설정 › 앱 정보`로 확인 필요.
- **호환:** 구 Android 빌드는 여전히 `/app-release`의 `android`(env `APP_RELEASE_ANDROID_*`)를 읽음 → 유지. 신 빌드는 무시. 제거 시점: Play Console에서 Play 모듈 이전 versionCode 설치가 사실상 0이 되면 env와 `readLegacyAndroidRelease`·`android` 키 삭제(`backend/docs/app-release-contract.md`). 구 iOS 빌드는 서버가 자동으로 채운 `ios`를 그대로 사용(단, 구 앱은 x.y.z만 받아들여 `1.03`이면 안내 안 함 — 안전).
- **검증:** frontend 규칙·컴포넌트 18 + 출처 고정 4(서버 bundle id = app.json, 모듈 config/Kotlin 클래스/JS 이름 일치, 업데이트 플로 미사용), backend 5(파싱·캐시·동시성·실패·라우트), e2e 464/464(AppModule DI 포함), Apple 실제 응답으로 형식 확인, autolinking이 로컬 모듈을 Android에만 연결함(`expo-modules-autolinking resolve`), Kotlin은 kotlinc 2.1.21로 실제 expo-modules-core(SDK 55 빌드 산출물)·Play `app-update` 2.1.0·`play-services-tasks`·android-35에 대해 컴파일 통과(API 오타를 넣으면 실패하는 음성 대조 확인). **미실행:** Gradle 연결(EAS 빌드)·Android 실기기(Play에서 설치한 정식 빌드의 가능/불가능)·iOS 실기기 — 새 EAS 네이티브 빌드 필요(Play 모듈은 OTA 불가).

### ② 차트 상하좌우 이동·가격축·십자선
- **원인(가설 검증):** 한 손가락 pan이 `activeOffsetX`+`failOffsetY`로 세로 드래그를 부모 ScrollView에 넘김, Web은 `onPan(dx)`만·`touch-action: pan-y`, 가격축 조정은 고정 창의 배율만 바꾸고 위치 이동 경로가 없음(축 조정 후 세로 이동 불가), 가로는 캔들 단위 반올림(확대 시 둔감하다 튐), 십자선은 세션 종료마다 삭제·픽셀 저장 — 모두 코드로 확인. 차이: Native에는 한 손가락 가격축 드래그가 아예 없었음(Web·두 손가락만).
- **구현:** 플롯 드래그 = 가로·세로 이동(가로 픽셀 단위 연속 `rightOffset`, 로딩 범위 밖 금지). 가격 자동 맞춤 중에는 세로 12px 이상·거의 수평이 아닌 드래그에서 화면의 가격 창을 넘겨받아(점프 없음) 따라가고, 축 조정 후에는 첫 픽셀부터 양방향. 가격 창은 크기 유지·0 아래 금지·로딩된 실제 고저 일부가 항상 보이게 제한. 오른쪽 가격축 드래그 = 가격 확대·축소(Native 신규). 탭/클릭 = 십자선 고정, 다시 탭 = 해제, 롱프레스 스크럽 후 손 떼면 고정, 십자선은 캔들 시간+가격으로 저장(이동·확대 중 같은 날짜·가격). Web hover는 고정 없을 때만. 시간봉·종목·`최신`이 초기화. 차트 드래그는 어느 방향이든 4px에서 활성화(스크롤 슬롭보다 먼저) → 차트에서 시작한 드래그만 차트가, 밖은 화면 스크롤·당겨서 새로고침 그대로(scrollEnabled 토글·전역 차단 없음).
- **의도:** 참고 앱처럼 손가락을 그대로 따라오는 지도형 이동, 그러면서 옆으로 훑어보기는 자동 맞춤 유지, 언제든 `최신`으로 복구. 표시 좌표만 바뀌고 가격선은 캔들과 같은 변환.
- **검증:** Native 통합 34(설치된 RNGH builder·eventReceiver→차트→renderer; 세로/대각선/반대/2px=2px/축/창 제한/탭 고정·해제/이동·확대 중 같은 캔들/숨김·복귀/두 손가락·드래그는 탭 아님/초기화 3종/회전, 활성화 안 된 pan이 두 손가락 가격 조정을 끝내지 않음 — 가드 제거 시 실패하는 음성 대조), Web 통합 6, viewport 38, 정책 34, 가격선 10, 실제 Chromium 마우스 17항목(`chartMovesBrowser.cjs`: 세로 60px→48px 이동·가격선 동일 이동, 가로 80px=고정 십자선 80.00px, 축·최신·휠). **미실행:** Android/iOS 실기기 터치(세로 드래그가 스크롤 대신 차트를 잡는지, 탭/롱프레스 감각, 고주사율 렌더 부하). 기록: `frontend/docs/candlestick-android-gestures.md` 2026-11-13 절.

### ③ 관리자 전용 콘솔 · 공지 팝업
- **구현:** MY 화면에 `관리자 전용 콘솔`(성공한 `/me`의 `role === 'admin'`일 때만; 조회 실패·operator·user는 안 보임) → 콘솔(지금은 `공지사항 관리`만) → 목록(초안/게시됨/철회됨·팝업·작성/게시/철회 시각·푸시 발송 수·본문 미리보기·게시/철회 확인 단계) / 작성(제목·요약·본문, 빈 줄=문단·줄바꿈 유지·`## 소제목`, 팝업 선택, 목록·팝업 미리보기, 초안 저장, 게시 확인 후 게시). 기존 operator API 재사용(멱등 키를 내용이 같으면 재사용 → 결과 불명 재시도에도 중복 초안 없음, 초안 저장 후 게시 실패면 같은 초안만 게시). 서버: `showPopup`(선택, 엄격 boolean, 멱등 비교·감사 포함), `GET /api/v1/notices/popup`(본인 미확인·게시·팝업 공지 최신 5개), `POST /api/v1/notices/:id/acknowledgement`(본인만, `ON CONFLICT DO NOTHING`, 초안 404, 철회된 것은 수락). 앱: MainTabs에 팝업 호스트 — 진입 시 1회 조회, 최신부터 하나씩, 퀘스트 안내 중·업데이트 안내 중·탭 첫 화면이 아닐 때는 대기, 확인/Back/자세히 보기(=공지사항에서 전문) 모두 확인 기록. 업데이트 안내와는 `EntryOverlayProvider`로 한 번에 하나.
- **의도:** 공지 시스템 중복 없이 기존 초안·발행·철회·감사·푸시를 그대로 쓰고, 팝업 여부만 추가. 확인 상태의 기준은 서버 DB(기기·재로그인·여러 투자계정과 무관하게 회원·공지당 1행). 과거 공지는 `show_popup=false`라 재노출 없음. 팝업과 푸시는 독립(팝업은 푸시를 추가로 만들지 않음).
- **DB:** `important_notices.show_popup BOOLEAN NOT NULL DEFAULT false`, 새 테이블 `important_notice_acknowledgements(user_id, notice_id) PK, acknowledged_at`(FK CASCADE), 회원탈퇴 purge 목록에 추가.
- **검증:** backend 단위(팝업 플래그·조회 조건·멱등 확인·초안 404·철회 수락) + 신규 PG 통합 `important-notice-popup.integration.spec.ts`(`NOTICE_POPUP_DB_INTEGRATION=1`; 5기기 동시+재시도=1행·첫 시각 유지, 회원 독립, 초안 불가, 철회 후 미노출, PK 인덱스 사용 EXPLAIN — 마이그레이션 전 DB에서는 실패하는 음성 대조), 회원탈퇴 통합 27/27(확인 기록 삭제 포함), frontend 팝업 5·관리자 16·규칙 5·초안 파서 4, RN-Web 48화면(320/375/430×1/2배×Light/Dark, 긴 제목·본문, 팝업 카드 화면 안·버튼 터치·뒤 화면 차단). **미실행:** 실기기, 운영 공지 발행(금지사항).

### ④ 회원가입 이용약관·개인정보처리방침 개별 동의
- **구현:** `[필수] 만 16세 이상입니다` / `[필수] 이용약관에 동의합니다` / `[필수] 개인정보처리방침에 동의합니다` 세 체크박스(모두 미체크 시작, 서로 독립), 문서마다 `자세히 보기` → 앱 내 문서 화면(제목 → 핵심 내용 요약 → 전문(표는 행마다 카드, 셀 이름 포함) → 돌아가기). 문서를 열어도 체크되지 않고 가입 입력값 유지. 빠진 항목 이름 안내(인증번호 요청 전에도 막음). 기존 안내문 "가입하면 … 동의한 것으로 봅니다" 삭제. 서버: `ageConfirmed`/`termsAgreed`/`privacyAgreed` 각각 정확히 `true` + `termsVersion`=`CURRENT_TERMS_VERSION`, `privacyVersion`=`CURRENT_PRIVACY_VERSION`(둘 다 `2026-10-20` = 게시된 문서의 개정 라벨, 앱에 시행일로 표시하지 않음), 이메일 증명 소비 전 검증, 계정 생성 트랜잭션에서 서버 시각 하나로 `terms_agreed_at`·`privacy_version`·`privacy_agreed_at`·`age_confirmed_at` 저장. `terms_accepted_at`(안내문 시절 기록)은 새 가입에 쓰지 않고 기존 값 소급 변경 없음. 마이그레이션 `20261113120000_add_user_explicit_signup_consent`(nullable 3열 + CHECK 2개).
- **의도:** 체크박스 증거와 안내문 기록을 다른 열로 분리해 의미를 섞지 않음. 문서 버전은 서로 독립, 문서 글자와 버전을 테스트로 고정(`legalDocuments.test.ts` 지문 — 글자를 바꾸면 버전도 올려야 실패가 풀림). 원문은 부록 그대로이며 게시된 웹페이지(nanghwa.com/tradingclass/terms·privacy)와 줄 단위 일치를 확인함.
- **구버전 앱/배포 순서:** 구 앱은 두 문서 동의를 보내지 않으므로 이 서버 배포 후 가입이 거부되고 기존 오류 문구가 '업데이트' 안내(우회 경로 없음, 기존 회원 로그인·이용 영향 없음). 권장: 두 스토어 심사 통과 → 서버 배포 → 즉시 앱 출시(그 사이만 가입 불가). 새 앱은 같은 `termsVersion`이라 구 서버에도 가입은 되지만(구 열만 기록) 그 구간은 짧게.
- **검증:** backend 단위 66(누락·false·"true"·1·다른/뒤바뀐 버전·구 앱 형태 거부, 저장 필드·서버 시각·`termsAcceptedAt` 미기록), e2e(구 앱 거부·증명 유지·저장 필드), PG: 기존 데이터 위 마이그레이션(안내문 회원 값 그대로·새 열 NULL·CHECK/PK/FK 동작), auth DB smoke(마이그레이션 전 DB에서는 실패하는 음성 대조), frontend signup 5·문서 4·문서 화면 3·이메일 흐름 11·busy 1, RN-Web 36화면 + 동작(`signupConsentBrowser.cjs`).
- **정책 문구 대조(수정하지 않음, 확인 필요):** (a) 웹페이지는 `시행일 2026년 10월 20일`을 표시하는데 지시서는 시행일 미확정 — 앱에는 날짜를 표시하지 않음. (b) 3항 "시즌 최종 결과 알림 중복방지 기록 15일" ↔ 코드는 푸시 outbox 전체 30일 삭제(최종 결과 행 포함). (c) "고객문의 처리 완료 후 3년" ↔ 코드는 답변 시각(미답변은 접수 시각) 기준 1095일. (d) Google AdMob(react-native-google-mobile-ads, production 빌드에서 실광고 단위)이 4항 처리위탁·국외 처리 목록에 없음(Android는 AD_ID 권한 차단·광고 추적 목적 수집 없음 문구와는 일치하나 SDK가 IP·기기정보를 Google로 보냄). (e) "서버 오류 로그 30일"은 Render 로그 보관 설정에 달림(코드 밖). (f) 2항 '약관 버전, 동의 시각'에 이제 개인정보처리방침 버전·시각도 저장됨(문구 보강 검토). 법적 적합성은 확인하지 않았음.

### 공통 · 배포
- **검증 합계:** frontend `npm run check`(lint 2종·typecheck·전체 테스트) 통과 — 전체 **4,019/4,019**(507 suites, skip 0; 시작 HEAD 3,958 + 신규·변경 — 쓰이지 않게 된 `isHorizontalPanIntent` 테스트 4개 삭제 포함); backend 단위 6,107 통과(1 suite는 로컬 pnpm 배치로 `express`를 못 불러오는 기존 현상 — CI 통과 이력), e2e 464/464, PG 통합(auth smoke, 팝업, 회원탈퇴 27) 통과, 스키마 drift 없음. Metro `expo export` Android(Hermes)·web 번들 성공. RN-Web 101화면+17 동작. **실기기·네이티브 컴파일·스토어: 전부 미실행.**
- **운영 배포 전 조치(승인 필요):** ① 운영 DB 마이그레이션 2개(additive, `SET lock_timeout`, 재실행 안전) — main push 시 Render 빌드에서 적용됨. ② Android·iOS 새 EAS production 빌드(Play 모듈·새 가입 화면·차트), 버전 문자열을 x.y.z로 통일. ③ 배포 순서: 앱 심사 통과 → 서버 배포 → 앱 출시. ④ Render: iOS용 `APP_RELEASE_IOS_*`는 무의미해짐(남아 있어도 무시), Android env는 구 빌드용으로만. ⑤ 서버에서 `itunes.apple.com` 외부 요청 허용 여부 확인. ⑥ 정책 문구 (a)~(f) 법무 검토.
- **실기기 확인 절차:** Android(Play 정식 설치): 이전 버전 설치 상태에서 새 버전 단계적 출시 → 앱 실행/30분 후 복귀 시 안내(새 버전 이름 없이), 최신 설치본·preview/dev APK는 안내 없음. iOS(App Store 설치): 공개 버전 > 설치 버전(같은 자릿수)일 때만. 차트(주식 상세·코인 현물·선물 상세와 전체화면): 차트 위 상하좌우·대각선 드래그, 가격축 위아래 드래그 후 이동, 핀치, 탭 고정/해제, 롱프레스 스크럽, 차트 밖 스크롤·당겨서 새로고침·입력창·버튼, 회전·앱 복귀·종목/시간봉 전환. 관리자: admin 계정으로 콘솔·초안·미리보기·게시(테스트 서버)·철회, 일반 계정 버튼 없음, 팝업 1회·재로그인/다른 기기 미표시·업데이트 안내와 순차. 가입: 세 체크박스·문서 화면·구 앱 거부 문구.

## 2026-11-11 (2) — Android 버튼이 눌림만 보이고 실행되지 않음: react-native-screens shadow 상태 원인 수정 (main, 미커밋)

- **기준/범위:** 시작 HEAD = `a2f1c908`(작업 트리 깨끗). frontend만: `App.tsx`(플래그 1줄 + 주석), `SegmentedControl.tsx`(stationaryTap 제거 — `a2f1c908` 직전과 바이트 동일), `stationaryTap.ts`·`stationaryTap.test.ts` 삭제, 테스트(신규 `src/app/screensShadowStateReset.test.ts`, 수정 `uiPrimitives.test.ts`·`homeDiscovery.test.ts`), `package.json` lint 목록에서 삭제 파일 제거. **무변경:** ActionPressable·Pressable·ScrollView·RefreshControl, 주문·환전·이체·선물·체결·원장·견적·멱등성, 네이티브 코드·의존성 버전, backend, Render 환경변수. 커밋·푸시·배포 없음.
- **증상:** 홈 HOT 카테고리·자세히 보기 등에서 눌림 표시(onPressIn/onPressOut)는 나오지만 onPress가 실행되지 않음. 스크롤은 정상, 시세 갱신(재렌더)으로 복구되지 않음, 화면이 다시 마운트되면(계정 전환·앱 재시작) 복구.
- **원인:** react-native-screens 4.23.0(4.19~4.28)의 Android 실험 플래그 `androidResetScreenShadowStateOnOrientationChangeEnabled`(기본 true)가 창 크기가 바뀔 때(회전 등) 커밋 훅으로 **모든** Screen의 shadow 상태 frameSize를 0으로 초기화한다. 그때 앞에 있던 화면은 네이티브 재배치로 상태를 다시 보내 복구되지만, 앞에 있지 않던 네이티브 헤더 화면(다른 탭, 쌓인 화면 아래, 루트 스택의 전체화면 차트 아래)은 같은 크기로 다시 붙을 때 `changed == false`·크기 캐시(dedupe) 때문에 상태를 보내지 않는다. 이후 재렌더마다 `appendChild`가 '첫 배치' 헤더 보정을 다시 켜고, 남아 있던 contentOffset(헤더 높이)과 **이중 적용**되어 Fabric `measure()`가 내용을 헤더 높이만큼 아래로 보고한다. Pressability는 손가락이 measure 사각형(+20~30dp) 안에 있을 때만 누름을 유지하므로, 실제 손가락의 첫 미세 이동(MOVE)에서 LEAVE_PRESS_RECT → 손을 떼도 onPress 없음. 손 떨림이 없는 탭(adb `input tap`, 마우스)은 동작한다. 업스트림: software-mansion/react-native-screens #4551(같은 증상·원인 추적, Samsung Android 16), #4289(4.18 정상·4.19부터 회귀, 플래그 false로 해결), 4.29.0의 #4760에서 수정.
- **이 앱의 유발 조건:** MainActivity는 방향 고정이 아니고(`screenOrientation` 없음, `orientation|screenSize` configChanges로 재생성 없이 크기 변경), 차트(`AssetChart`·`FuturesChart`)는 루트 스택 fullScreenModal이며 회전을 따른다 → 차트를 가로로 보고 돌아오면 그 아래 덮여 있던 탭 화면 전부(헤더 있음)가 이 상태가 된다. 네이티브 헤더가 있는 스택: 홈·마켓·지갑·MY·리그·커뮤니티·가이드·투자모드·기록.
- **수정(의도: 상태를 망가뜨리는 라이브러리 동작 자체를 끄고, 터치 우회 없이 Pressable 그대로 동작하게):** `App.tsx` 모듈 최상단(어떤 Screen도 그려지기 전)에서 `featureFlags.experiment.androidResetScreenShadowStateOnOrientationChangeEnabled = false`. JS만 변경(네이티브 빌드·라이브러리 업그레이드 불필요). 대가: 회전 직후 보이는 화면의 배치가 잠깐 늦을 수 있음(#2933, 4.18 이전과 동일한 일시적 시각 현상). 4.29 이상으로 올리면 재검토(가드 테스트가 버전 범위를 벗어나면 실패).
- **stationaryTap 제거:** 같은 원인의 증상을 세그먼트에서만 보완하던 터치 경로였다(자세히 보기 등은 그대로 실패). 원인을 끄면 Pressable onPress가 정상이므로 중복 경로를 없애고 `SegmentedControl`을 이전 구현(onPress만)으로 되돌렸다. 선택은 다시 Pressability의 취소 규칙(밀어서 취소·스크롤 취소)만 따른다.
- **기존에 해결되지 않았던 이유:** 조건이 '창 크기 변화 + 그 화면이 가려져 있었음 + 손가락 미세 이동'이라 앱 실행→홈→탭 같은 일반 확인, 단위 테스트(`onPress()` 직접 호출), RN-Web(DOM 측정), adb `input tap`(MOVE 없음) 어느 것에서도 나타나지 않는다. 이전 작업은 measure 불일치까지 좁혔으나 shadow 상태가 왜 틀어지는지(라이브러리 훅)를 찾지 못해 세그먼트만 보완했다.
- **검증:** frontend `npm run typecheck`·`lint:accounts:check` 통과(App.tsx는 게이트 밖이라 별도 eslint 통과). 전체 `npm test` **3,958/3,958**(493 suites, skip 0; 시작 3,962 − 삭제된 stationaryTap 테스트 6 + 신규 가드 2). 가드 테스트는 HEAD의 App.tsx로 돌리면 실패하는 음성 대조 확인. web export 빌드 통과(플래그 포함), RNS 플래그 setter는 Node에서 true→false·재설정 시 오류 없음 확인. 로컬 Android 빌드: release APK(x86_64, API는 로컬 mock)와 진단 번들 3종(수정 전 HEAD / 플래그만 끔 / 최종 작업 트리 — Pressability 신호·measure 사각형·손가락 좌표·onPress·루트 크기 로그) 준비. **Android 런타임 비교: 미실행.** 연결된 기기가 없고 `/dev/kvm`이 root 전용(sudo 비밀번호 필요)이라 에뮬레이터를 띄우지 못했다(소프트웨어 에뮬레이션은 API 36 x86_64가 부팅 중 멈춤 — 확인). 따라서 원인은 소스 추적·업스트림 기기 분석(#4551 — 같은 증상·같은 판별 신호)·영상 증상 일치로 판정했고, 이 앱에서의 이벤트 로그 증거는 없다. 권한이 생기면 scratchpad의 진단 APK 3종으로 같은 절차(덮인 홈 + 회전 → 손떨림 탭)를 수정 전/후 비교한다.
- **남은 제약:** 사용자 기기에서 이 상태를 만든 정확한 계기(회전 외의 창 크기 변화 포함)는 확인하지 못했다 — 같은 메커니즘의 모든 계기를 플래그가 막는다. 회전 직후 보이는 화면 배치가 잠깐 늦을 수 있음(#2933). native-driver 애니메이션이 진행 중인 화면의 버튼(RN #51621, 시트가 미끄러져 오는 약 0.2초 등)은 별개의 일시적 현상으로 범위 밖. react-native-screens를 4.29 이상으로 올리면 가드 테스트가 실패하므로 그때 플래그 유지 여부를 재검토. **기기 확인 절차(특수 빌드 불필요):** ① 현재 설치된 앱: 자동 회전 켜기 → 마켓 → 종목 상세 → 차트 전체화면 → 가로·세로로 돌린 뒤 차트 닫기 → 홈 탭 → HOT 탭·자세히 보기를 손가락으로 누르면 실행 안 됨(재현). USB 디버깅 시 같은 좌표에 `adb shell input tap X Y`는 실행되고 `adb shell input swipe X Y X+4 Y+4 110`(손떨림 MOVE 포함)은 실행 안 됨 → 이 원인 확정. ② 수정 빌드(EAS)로 같은 절차 → 둘 다 실행. 계정 전환·앱 재시작은 증상을 일시적으로 없애므로 확인 전 하지 말 것.

## 2026-11-11 — 공지 3건 문구 최신화 · 홈 HOT 카테고리 터치 · 퀘스트 강조 누락(한 번에 하나씩) · 앱 업데이트 안내 · 설정 앱 버전 (main, 미커밋)

- **기준/범위:** 시작 HEAD = `f4d37c92`(작업 트리 깨끗). frontend(공지, SegmentedControl 터치, 퀘스트 overlay·선물 진입 대상, 앱 업데이트 안내, 설정 앱 정보), Android `build.gradle` versionName 1줄, backend 문서 1개(`docs/app-release-contract.md`, 코드 무변경), 테스트·RN-Web 점검 스크립트. **무변경:** DB 스키마·마이그레이션, 주문·체결·예약·원장·정산·수수료·환율 계산, 계정 검증·거래 권한, 퀘스트 서버 완료 조건, ActionPressable(공통 버튼), Render 환경변수. 커밋·푸시·배포 없음.
- **① 공지 3건(의도: 확정 문구를 글자 그대로 싣고 기존 ID·링크·서버 중요공지 병합 유지):** 주문방식·체결 기준 — 시장가 2문단(A-1·A-2), 지정가 첫 문단·확장시간·10초 신선도 문단(B-1~3) 교체, 선물 2문단(C-1·C-2) 추가. 수익률 — '광고 보상금은 투자 수익이 아닙니다' 다음에 '일반모드의 보상과 계정 초기화'(D-1~3), '예시로 알아보기' 첫 문단 D-4(공식·예시값 그대로). 체결괴리 — '대신 체결괴리 방지시스템이 적용됩니다' 문단을 E-1~5로 교체. 3건 게시일 2026-11-11(같은 날짜라 기존 순서 유지, 같은 날의 중요공지는 맨 앞). **검증:** 지시문을 따로 한 번 더 옮겨 적은 참조본과 프로그램으로 16문장+제목 글자 단위 일치, 가운뎃점 U+00B7만 사용. 정책 대조(backend 코드): 8개 주장 모두 일치(레버리지 변경 시 격리 증거금은 재계산됨·보상 목적은 광고 전에 고름·장외 주식 시장가는 접수 단계에서 거절 — 문구와 모순 없음). 남은 중복: B-1과 기존 지정가 11번째 문단(암호화폐 신규 지정가 매도 없음·기존 주문 확인)은 내용이 겹치지만 기존 문단 유지 지시대로 남김. RN-Web 320/360/390/430 × 글꼴 1/1.5/2배(+320 2배 다크) 39화면 글자 이탈·잘림·가로 스크롤 0(nowrap 강제 시 1,542건 검출되는 음성 대조).
- **② 홈 HOT 카테고리 터치 — 영상 근거(의도: 원인을 좁힌 뒤 선택 컨트롤만 가장 작게 보완):** 사용자 영상(Samsung, Android 16, 4.5초)을 프레임 단위로 측정했다. 국내주식 눌림 9회·암호화폐 2회·**자세히 보기 5회 모두 동작 없음**(HOT만이 아니라 홈의 Pressable 전체), 화면 내용 위치는 약 20번의 탭 동안 0.1px 이내로 고정(네이티브 ScrollView가 터치를 가져가 드래그한 흔적 없음), 자세히 보기 잉크는 정상 페이드(재마운트 아님). 오른쪽 끝의 막대는 스크롤바가 아니라 Samsung Edge 패널 손잡이. RN 0.83.6 소스 확인으로 배제: Android 스크롤 이벤트는 `responderIgnoreScroll: true`라 JS 응답자를 빼앗지 못함, ScrollView `_isAnimating`은 momentum 이벤트가 없어 해당 없음, 한 손가락 touchEnd는 정상 release, freeze·Suspense 없음. 남는 경로는 Pressability의 press rect 판정(LEAVE_PRESS_RECT): 새 아키텍처 Android에서 `measure()`(shadow tree)가 실제 위치와 어긋나면 움직이지 않은 손가락도 밖으로 판정돼 onPressIn·onPressOut만 오고 onPress가 없다(react-native-screens #2219, react-native PR #51835와 같은 증상). **기기 없이 확정하지 못함**(adb 연결 기기 없음, KVM 권한 없음).
- **② 수정:** `components/common/stationaryTap.ts` + `SegmentedControl` — 세그먼트(되돌릴 수 있는 선택)에 한해, 한 손가락이 touchStart→touchEnd(취소 아님) 사이 10dp 이내로 움직였으면 네이티브 좌표만으로 그 탭을 선택한다. Pressable onPress(키보드·스크린리더·웹)는 그대로이고 한 제스처는 한 번만 선택(네이티브는 onPress가 touchEnd보다 먼저 — Fabric 플러그인 순서 확인), 스크롤(취소)·밀기·두 손가락은 선택하지 않는다. `onPressIn` 전환·스크롤 비활성화·애니메이션 조정·공통 Pressable 교체 없음. 개발 빌드(기기)에서 이 경로로 선택되면 `measure()` 영역과 손가락 좌표를 경고로 남겨 실제 어긋남을 확인할 수 있게 했다(원인 확정 후 제거 대상). 기존 테스트가 놓친 이유: 단위 테스트는 `onPress()`를 직접 호출하고, RN-Web은 DOM으로 측정·클릭해 shadow tree와 네이티브 좌표의 차이가 생길 수 없다.
- **③ 퀘스트 강조 누락 — 원인:** 여러 대상을 함께 강조하는 단계(QUEST 01 환전 금액+비율, 02 이체 금액+비율, 03/05/07/08 금액+비율, 06 지정가격+매수 금액+비율, 09·10 선물 진입)가 작은 화면·큰 글꼴에서 카드 자리가 없으면 뒤쪽 대상을 **그 단계 끝까지 빼 버렸다**(11-10 "양보"). 그래서 비율 조절바·선물 입력이 한 번도 강조되지 않았다. **해결(의도: 어떤 조작 대상도 안내에서 빠지지 않게, 카드가 대상을 덮지 않게):** 함께 둘 자리가 없으면 같은 단계 안에서 **한 번에 하나씩**(화면 위→아래 순) 가리키고, 카드에 `다른 항목 보기 1/n` 버튼(스크린리더: "n개 중 i번째, 비율 조절바와 비율 버튼…")으로 다음 대상으로 옮긴다. 대상마다 카드 층을 새로 두어 그 대상 옆에 자리를 만들도록 화면을 한 번 스크롤하고(기존 room 요청), 화면 밖 대상은 기존 reveal로 보이게 한다. 다음 버튼·완료 조건·입력 검증은 그대로. 선물 진입의 한 덩어리 `futures-input`(금액·예상치·비율·주문가능)은 320·2배에서 화면보다 커 카드가 금액 입력칸을 덮었으므로 `futures-amount`(금액 입력)·`futures-ratio`(비율 조절바+버튼)로 나눴다(FuturesAmountField에 ref 2개, 레이아웃 무변경). 모달·하단 시트 대상·키보드 처리·마지막 수단(화면보다 큰 대상 위 최소 카드)은 기존 그대로.
- **④ 앱 업데이트 안내 — 코드 원인 3개(의도: 실제 스토어 버전과 설치 버전을 정확히 비교하고, 비로그인도 받으며, 세션을 건드리지 않게):** (a) `GET /app-release`를 세션 인증 경로로 보내 세션이 없는 앱(로그아웃·게스트 둘러보기)에서 **보내기 전에 예외** → 게스트는 한 번도 받을 수 없었다 → `skipSessionAuth`(자격 증명 없이, 갱신·만료와 무관). (b) 앱 실행 때 한 번만 읽고(retry 없음, React Query 포커스 재조회 미연결) 다시 읽지 않음 → 백그라운드 복귀 시 마지막 읽기가 30분 이상 지났거나 실패 후 5분 이상이면 다시 읽음(그 외 복귀는 요청 없음, 같은 버전 팝업은 실행당 1회 유지). (c) **Android 설치 버전이 항상 1.0**: 이 프로젝트는 `android/`를 직접 쓰므로 EAS가 app.json `version`(1.0.2)을 넣지 않고 `build.gradle` `versionName "1.0"`이 그대로 나간다 → 스토어 버전과 구분 불가(1.0.2를 등록하면 최신 빌드 사용자에게도 계속 안내) → `versionName "1.0.2"`로 맞추고 두 값 일치를 테스트로 고정. 설정 › 앱 정보는 고정 문자열 "앱 버전 0.1.0" 대신 설치된 앱의 실제 버전·빌드 번호(expo-application, 웹은 "앱 버전 확인 불가"). 테스트·개발 빌드 제외 정책 유지.
- **검증:** frontend `npm run typecheck`·`lint:accounts:check`(범위에 `SegmentedControl.tsx`·`stationaryTap.ts` 추가)·`lint:guides:check` 통과. 전체 `npm test` **3,962/3,962** 통과(493 suites, skip 0; 시작 HEAD 3,945/490 + 신규 테스트 파일 3개). 대상별: 공지 5 + NoticesScreen·가이드 36, 앱 업데이트 13(실제 세션 경계 위 공개 조회 2 — `skipSessionAuth`를 빼면 2/2 실패하는 음성 대조) + 안내 컴포넌트 6(복귀 재확인 2 신규) + 설정 15, 탭 판정 6 + SegmentedControl 13(기기 시나리오: onPress 없이 touchEnd → 선택 1회, 순서 반대 1회, 취소·밀기·비활성 없음), 홈 HOT 16(실제 홈 트리에서 dropped 탭 전환·스크롤 취소·빠른 연속 전환 마지막 반영·실패 시 탭 유지+오류+재시도), 퀘스트·선물 144 + overlay 20(한 번에 하나씩: 위→아래 순서, 버튼 이동·순환, 상태 변경 후 유지, 단일 대상은 버튼 없음). backend 무변경, 계약 확인으로 `app-release` policy·route-access(공개) spec 4 통과. **RN-Web 퀘스트 전수(10개 퀘스트 전 단계, 7구성: 390 · 390 3버튼 inset · 320×740 글꼴 2배 Dark Reduced Motion · 360 글꼴 1.3배 · 320×640 3버튼 · 430 3버튼 · 390 글꼴 1.5배 3버튼):** 최종 코드에서 7구성 모두 10/10 퀘스트·68단계 표본·문제 0·페이지 오류 0(표본 390 68 · 390 3버튼 68 · 430 68 · 320·2배 76 · 360·1.3배 76 · 320×640 83 · 390·1.5배 74). 한 번에 하나씩이 된 단계는 모든 대상이 차례로 링을 받음(`✗ never ringed` 0): 320·2배 = QUEST 01·02·06·09·10, 360·1.3배 = 01·09·10, 320×640 = 01·03·05·06·07·08·09·10, 390·1.5배 = 09·10. 화면보다 큰 선물 포지션 카드(320·360·390 큰 글꼴, 320×640)는 기존과 같은 마지막 수단. `◌`(1초 이상 그림 없음)은 정보용: 320·2배 환전 금액으로 돌아올 때 화면 스크롤 동안 약 1.1초.
- **점검 스크립트(`test/browser/questSpotlightBrowser.cjs`):** 표본을 단계×현재 대상마다 찍고, `다른 항목 보기`를 끝까지 눌러 대상마다 확인, 한 번도 링을 받지 못한 대상이 있으면 실패(`✗ never ringed`). 320×640·430·390 글꼴 1.5배(3버튼 inset) 구성 추가, 저장 결과 재판정(`QUEST_SPOTLIGHT_REPORT`). 웹 전용 가로 스크롤 오작동을 피하려고 버튼 포커스는 `preventScroll`, 한 번에 하나씩인 선물 진입은 사용자가 하듯 진입 버튼으로 링을 옮긴 뒤 누른다(중간 실행에서 카드가 덮은 진입을 Playwright가 재시도 스크롤로 눌러 화면 전체가 8px 밀린 것을 확인). 동시 실행 3개+전체 테스트 부하에서 보이던 단일 대상 단계의 약 2초 `◌`는 단독 재실행에서 사라졌다.
- **실기기·네이티브 검증: 전부 미실행.** adb.exe는 있으나 연결된 기기가 없고 `/dev/kvm`은 root 전용이라 에뮬레이터도 못 띄웠다. Android SDK·Gradle이 없어 실제 컴파일도 못 했다 — `MainActivity.kt`는 이번에 바꾸지 않았고 11-10에 kotlinc stub 컴파일한 내용과 바이트 동일(`9e63b259`과 diff 0), `build.gradle`은 versionName 문자열 1개만 바꿨다. **기기 확인 절차(새 EAS 빌드 필요):** ① 설정 › 앱 정보에 `앱 버전 1.0.2 (빌드 n)`과 이번 커밋의 `빌드 xxxxxxxx`가 보이는지. ② 홈(시즌·일반·초보·게스트)에서 HOT까지 스크롤 → 국내/미국/암호화폐를 빠르게·길게 누르기, 살짝 움직이며, 스크롤 직후·스크롤 중, 시세 갱신 중, 3개 반복 전환 → 매번 선택·목록 일치, 스크롤 중 탭은 전환 없음, 당겨서 새로고침·종목 상세·마켓 이동 정상. ③ 같은 화면에서 자세히 보기·HOT 종목 행·마켓으로 이동도 눌러 본다 — **이들은 이번 보완 밖(공통 Pressable 그대로)이라 영상처럼 반응이 없으면 같은 원인이 앱 전체에 있다는 뜻**이다. 그때는 개발 빌드(`eas build --profile development` + `npx expo start --dev-client`)에서 HOT 탭을 눌러 Metro 로그의 `[SegmentedControl] Pressable did not select this tap…` 경고(손가락 좌표와 `measure()` 영역)를 확인해 어긋남 크기를 보고 다음 수정을 정한다. ④ 퀘스트 10개를 320·360dp 기기(또는 글꼴 크게)·3버튼 내비에서 진행하며 `다른 항목 보기`로 모든 대상이 링을 받는지, 키보드가 열린 채 금액 입력·비율 조작이 가려지지 않는지. ⑤ 초보 계정 전환 후 퀘스트 주문 진입, 암호화폐 금액 매도, 수익 공유 시스템 목록·이미지 저장(이번 변경 없음, 11-10 미검증 항목 그대로). ⑥ 업데이트 안내: production 빌드에서 Render 값을 설치 버전보다 높게 둔 테스트 환경으로 앱 실행·백그라운드 30분 후 복귀·게스트 상태 각각.
- **Render·운영 설정(코드 변경 없음, 수동 필요):** 업데이트 안내가 실제로 뜨려면 Render에 `APP_RELEASE_ANDROID_PACKAGE=com.nanghwa.tradingclass`, `APP_RELEASE_ANDROID_LATEST_VERSION`(Play에 **공개된** 버전, x.y.z), iOS는 `APP_RELEASE_IOS_BUNDLE_ID=com.leagueoftrading`·`APP_RELEASE_IOS_APP_STORE_ID`(숫자)·`APP_RELEASE_IOS_LATEST_VERSION`, 선택 `APP_RELEASE_NOTES`. **주의:** 이번 변경 전에 만든 Android 빌드는 모두 `1.0`을 보고하므로, `1.0.2` 이상을 넣으면 versionName이 고쳐진 빌드가 Play에 공개되기 전까지 모든 Android 사용자에게 안내가 뜬다 — Android 값은 이 빌드가 공개된 뒤에 넣는다. preview·development APK는 정책대로 안내가 뜨지 않는다. Render 환경변수는 이번에 바꾸지 않았다.
- **남은 위험:** HOT 근본 원인(`measure()`와 네이티브 좌표의 어긋남)은 영상·소스·공개 이슈로 좁혔지만 기기에서 확정하지 않았다. 세그먼트 밖의 Pressable(행·버튼)은 그대로라 같은 조건에서 계속 안 눌릴 수 있다(③으로 확인). 선택 컨트롤 보완은 명령 버튼(주문·이체)에 쓰지 않는다(밀어서 취소 유지). 퀘스트 한 번에 하나씩: `다른 항목 보기`를 누르면 다음 대상으로 화면이 스크롤되는 동안 링·카드가 잠깐 사라질 수 있다(RN-Web 320·2배 환전 금액 복귀 약 1초). RN-Web fixture는 키보드·`maxFontSizeMultiplier`를 재현하지 않는다. 공지 B-1과 기존 지정가 문단의 부분 중복은 지시대로 남겼다(문구 판단은 제품 결정).
- **배포:** frontend + 문서. `build.gradle` versionName 때문에 다음 Android 네이티브 빌드에 반영(JS만 OTA로는 버전이 바뀌지 않음). backend 코드 무변경 → 순서 제약 없음. 커밋·푸시·배포 안 함.

## 2026-11-10 (2) — 퀘스트 강조 영역·초보 계정 연결·암호화폐 금액 매도·수익 공유 단순화 + 이전 작업 보완 (main, 미커밋)

- **기준/범위:** 시작 HEAD = `6dba4d83`(작업 트리 깨끗). frontend(퀘스트 overlay·단계·대상, 주문 화면, 계정 전환, 수익 공유, 안내 문구), backend(주문 입력 정책·견적/체결 가드, 일반·초보 일별 확정 스냅샷 가격 목적), Android `MainActivity.kt`, 테스트(단위·PG·RN-Web), 문서. **무변경:** DB 스키마·마이그레이션, 체결가·수수료·환율·평단·실현손익 산식, 지갑·원장·포지션 상태 전이, 예약·취소·정산, 선물·주식 입력 방식, 퀘스트 서버 완료 조건. 커밋·푸시·배포·Render 환경변수 변경 없음.
- **① 강조 박스가 버튼을 다 감싸지 못함 — 원인:** 하단 시트(주문방식, 익절가/손절가, 레버리지)는 탭바까지 덮는 레이어에 그려지는데, overlay가 시트 안 대상을 **뒤 화면의 viewport**(탭바 위에서 끝남)로 잘랐다. HEAD 측정: 3버튼 내비(하단 48) 390px에서 TP/SL 편집 영역 20px, 390px에서 등록하기 21px 잘림. **해결:** `SHEET_VIEWPORT`(bridge)로 시트 대상마다 시트의 스크롤 영역(`order-method-viewport`·`tp-sl-viewport`·`futures-leverage-viewport`)을 등록해 그 영역으로 자르고, 카드는 화면 전체(안전 영역·키보드 제외)에 배치, 시트 대상에 대해 뒤 화면을 스크롤하지 않음. 시트 안 대상이 시트의 접힌 아래에 있으면 시트 자신의 스크롤로 보이게 한다(`registerQuestGuideSheetReveal`, TP/SL 시트) — 320px·글꼴 2배에서 QUEST 04 등록하기 단계가 링도 카드도 없이 비어 있던 문제(HEAD 동일). 대상보다 카드가 놓일 곳이 전혀 없으면(화면보다 큰 포지션 카드 등) 전체 카드 대신 가장 작은 카드(두 줄 + 버튼, 본문 스크롤)를 여유가 큰 가장자리에 둔다.
- **② QUEST 06 지정가격 미강조 / ③ 조절바·비율 버튼 누락:** 단계에 `targets`(여러 대상, 필수 먼저)를 추가. 금액 단계 = 입력칸 + `order-ratio`(조절바·25/50/75/100%), QUEST 01 환전 금액 = `fx-amount` + `fx-ratio`, QUEST 02 이체 금액 = `transfer-amount` + `transfer-ratio`(이체 가능 금액 포함), QUEST 06 = 매수 금액 + `order-price` + `order-ratio`, 선물 진입 = 진입 버튼 + `futures-input`(주문 금액·비율·주문가능). 레버리지 조절은 기존 `futures-margin`, TP/SL 가격·비율은 기존 `protection-editor`에 이미 포함. 작은 화면·큰 글꼴에서 묶음 때문에 카드가 놓일 곳이 없으면 뒤쪽 추가 대상부터 한 번씩 양보(첫 대상은 유지). 다음 버튼은 기존대로 두 값이 모두 유효할 때만 활성(`amountValid`에 지정가 검증 포함), 미입력 시 카드에 무엇이 남았는지 안내. QUEST 05 문구는 금액 매도 기준.
- **④ 초보 계정 "선택한 계정이 변경되었습니다." — 원인(재현함):** 홈·내 자산·지갑 원장의 계정 전환(`AccountSwitcher`)은 선택만 바꾸고, MainTabs는 계정별 key로 탭 navigator를 새로 그리지만 React Navigation이 루트 route에 남은 **이전 계정의 탭 스택(예: 일반 계정의 주문 화면)**을 그대로 복원한다. 이후 퀘스트가 `initial: false`로 마켓 탭에 진입하면 core 7.17이 복원된 스택에 대한 중첩 params를 "소비됨"으로 표시만 하고 적용하지 않아, 사용자는 일반 계정에 묶인 주문 화면을 보게 되고 계정 보호가 정상적으로 차단했다(QUEST 04·05·09·10, 03/06 검토 재진입). **해결:** 전환과 같은 이벤트에서 보이지 않는 탭들의 저장 상태·중첩 params를 비움(`app/navigation/accountSwitchTabs.ts`; 지금 보는 탭은 유지 — 지갑 원장 등 선택을 따르는 화면). 계정 바인딩·보호 로직은 그대로(실제로 바뀐 계정의 주문 화면은 여전히 차단). 모드 선택·시즌 참가는 이미 홈으로 reset하고 있었다.
- **⑤ 암호화폐 매도 금액 입력:** API(가산): crypto SELL은 `quantity` 또는 수수료 차감 전 예상 매도대금 `amount` 중 하나(둘 다·없음 `INVALID_ORDER_INPUT`, 보호 주문 자식은 quantity만). 견적이 `floor6(amount/가격)`(지정가는 지정가)으로 수량을 정하고 `sourceAmount`·hash에 묶음 → Create 동일 의도 검증(다른 금액·같은 수량을 quantity로 보내면 `QUOTE_MISMATCH`, 다른 금액 재사용 `ORDER_IDEMPOTENCY_CONFLICT`) → **체결은 그 수량 그대로의 수량 SELL**(BUY와 달리 체결가에서 재계산하지 않음: 매도대금은 체결가를 따르고 견적보다 많이 팔지 않음). 앱: 입력은 매도 금액(USD), 비율은 매도 가능 수량(보유−다른 주문 예약)의 지분을 **수량**으로 보냄(100% = 예약되지 않은 전부, 소수 연산으로 정확), 금액 칸에는 그 수량의 현재 시세 추정 금액(보내는 수량은 불변; 보유·예약이 바뀌어 그 비율의 지분이 아니게 되면 선택 해제, 초과면 차단 문구), 비율 수량은 기존처럼 끝자리 0 없이 보냄, 미리보기 "예상 매도대금·예상 수수료·예상 수령액" + "수수료 차감 전, 실제 수령액은 체결가격에 따라 달라짐". 암호화폐 지정가 매도는 11-07 결정대로 주문방식에 없음(API는 금액 지정가 SELL도 지원·검증). 구버전 수량 SELL·TP/SL·조건 매도·LOC·대기 주문 변경은 그대로.
- **⑥ 수익 공유:** 공유하기(시스템 공유 목록, 기존 `openShareSheet`) + 이미지 저장 두 버튼. 앱별 버튼·설치 확인·인스타그램/텔레그램 전송·브랜드 아이콘·`shareConfig.ts` 제거. 카드·품질·수익금액/수익률 선택·중복 방지·닫힘/로그아웃 중단·취소 시 무오류 유지. 네이티브 `<queries>`(3개)·iOS `LSApplicationQueriesSchemes`는 남겨 둠(다음 네이티브 빌드에서 제거 가능), 라이브러리 유지.
- **⑦ MainActivity:** `class df` → `class MainActivity` 복구(9e63b259와 바이트 동일). 6dba4d83의 다른 네이티브 변경 없음.
- **⑧ 확정 스냅샷:** 일반·초보 일별 job이 `home_live_valuation`(장외 가격 허용)을 써서 확장 시간에 돌면 장외 가격이 확정 행에 들어갈 수 있었다. 전용 워크플로 `general_daily_snapshot`(출처·carry-forward·신선도는 home과 동일, KRX KIS fallback 없음, 장외 가격만 제외). 실시간 조회·이벤트 스냅샷은 그대로. 시즌 일별(`daily_portfolio_snapshot`)·정산·LOC·캔들은 이미 제외.
- **⑨ 문구:** 공지(주문방식·체결 기준, 2026-11-10 게시일) — 한국 주식 정규장 대기, 미국 주식은 서비스가 확장시간 체결을 **운영하는 동안만** 프리·애프터마켓 지정가 체결 가능(현재 적용은 주문 화면 안내·「체결 대기」/「정규장 대기」), 장외 시장가 불가, 오래된/부적격 시세는 자동 체결 안 함, 접수≠체결(기존 문장). 초보 가이드(장 마감 레슨) 동일. 암호화폐 금액 매도 문장 추가.
- **검증:** frontend `typecheck`·`lint:accounts:check` 통과, 전체 `node --test` ****3,945/3,945** 통과(490 suites)**. 첫 전체 실행(3,941)의 실패 13건 = 암호화폐 매도를 수량 입력으로 전제한 하네스 12 + AccountSwitcher 소스 계약 1 → 금액 계약으로 같은 강도로 갱신(입력=amount·비율=정확 수량, quote 결속 amount/quantity 각각, 보유·예약 초과 차단, 정지 계정), 추가: 가격 이동·보유/예약 변경 시 비율 선택, 시트 reveal 등록·해제. RN-Web 퀘스트 점검 `questSpotlightBrowser.cjs` 4구성(390×844 · 3버튼 inset · 320×740 글꼴 2배 Dark Reduced Motion · 360×780 글꼴 1.3배 inset) × 10퀘스트: 모든 구성에서 **68/68 단계 표본·문제 0·페이지 오류 0**(단계마다 표본이 찍힐 때까지 기다림) — 양보(`↘ gave way`): 320 글꼴 2배 = QUEST 01 `fx-ratio`·QUEST 02 `transfer-ratio`·QUEST 06 `order-ratio`·선물 진입 `futures-input`(09·10), 360 글꼴 1.3배 = QUEST 01 `fx-ratio`·선물 `futures-input`; 최후 수단: 선물 포지션 카드(320·360); `◌` 320 선물 진입에서 금액 입력 후 약 1.5초(아래 남은 위험). 수익 공유 `tradeShareBrowser` quick 129/129. backend `typecheck`(build) 통과, 변경 spec 4개 96 tests, 관련 모듈 단위 186 suites·2,888 tests 통과(DB 게이트 56 suites는 PG로), PG(로컬 PG16 UTC, 템플릿 복제 새 `*_test` DB, loopback 고정) 20개 스위트 통과 — order-input-policy(암호화폐 금액 매도: 시즌·일반·초보, 시장가/지정가 예약·취소·체결, 불일치·둘 다·멱등 재생·초과·예약 보호·100% 수량, QUEST 05 증거), us-extended-hours 10/10(실시간 110 vs 확정 스냅샷 정규장 100), beginner-quest 16, 설정 변경, 조건 매도·독립 TP/SL·조건, 수수료 고정, 평가 일관성, 일반 성과, 일반 계정 거래, 재생·취소 범위 등. Android: kotlinc 2.1.21 stub 컴파일 — HEAD `class df`는 `this@MainActivity` 라벨 미해결로 실패, 복구본은 `com.nanghwa.tradingclass.MainActivity`로 컴파일, Manifest `.MainActivity`와 일치(Gradle·기기 빌드 없음: 이 환경에 Android SDK 없음).
- **남은 위험/미검증:** 실기기·EAS 빌드 없음(키보드 열림 상태의 강조·카드, Android 공유 목록 취소 결과, iOS 공유·저장, 저장 권한, MainActivity는 stub 컴파일만). 320·360px 큰 글꼴에서 선물 진입 단계에 주문 금액을 입력하면 포커스 스크롤로 진입 버튼이 화면 밖으로 나가 그동안 안내가 그려지지 않음(HEAD 동일, 진입이 다시 보이거나 기기에서 키보드가 닫히면 복귀; 점검 출력 `◌`). 기기에서 키보드가 열릴 때 안내의 1회 reveal과 입력 포커스 스크롤의 상호작용은 미검증. 화면보다 큰 선물 포지션 카드(320·360 큰 글꼴)는 가장 작은 안내 카드가 위쪽을 덮음(설계된 최후 수단, 320 글꼴 2배에서는 예상 청산가가 스크롤 아래). 암호화폐 지정가 매도는 주문방식에 노출하지 않음(11-07 결정 유지, API·PG 검증 완료) → 노출 여부는 제품 결정. 느린 계정 목록 응답과 퀘스트 이동의 경합 전용 테스트는 없음(동기 reset 단위 테스트 + 웹 재현). 웹 fixture는 `maxFontSizeMultiplier`를 무시해 큰 글꼴 구성이 기기보다 가혹함. 수동 RN-Web 도구 중 `tradingBrowser.cjs`의 BNB 매도 조절바 구간은 수량 입력 전제(이미 tradingFixture 빌드 실패, 갱신 필요), `tradingQuestFlows.cjs`·`beginnerBrowser.cjs`는 숨겨진 퀘스트 탭을 눌러 이미 stale. 홈 헤더 퀘스트 배지가 화면 오른쪽 밖 8px(HEAD부터, 이번 범위 아님). 비빌드 `tsconfig.json`의 spec 타입 오류와 backend spec lint 오류는 HEAD와 같은 줄. **배포 순서:** backend 먼저(구 backend는 금액 매도에 `INVALID_ORDER_INPUT`), MainActivity는 새 네이티브 빌드 필요, 환경변수 변경 없음.

## 2026-11-10 — 미국주식 프리마켓·애프터마켓 시세와 지정가 체결 (main, 미커밋)

- **기준/범위:** 시작 HEAD = `c2f0c597`(작업 트리 깨끗). backend(신규 `orders/us-extended-hours.policy.ts`·`us-extended-hours.config.ts`, Tiingo writer·구간 분류, 공유 가격 선택·후보 읽기, 등락률, 자산 응답·ticker, 매처·체결 검증, 주문 능력, 부팅 검증), frontend(표시·주문 카드), 테스트(단위·PG 러너·CI 목록), 문서(`backend/docs/us-extended-hours.md` 외). **무변경:** DB 스키마·마이그레이션, 체결가·수수료·예약·원장·손익 산식, 시장가·LOC·조건주문·손절/익절, 시즌 정산·일별 확정 스냅샷·캔들, 국내주식·암호화폐·선물. 커밋·푸시·배포·Render 환경변수 변경 없음.
- **원인(가설 검증):** 가설 1–7 모두 코드와 일치(정규장만 저장, 장 마감 시 체결용 가격 미선택, `MARKET_CLOSED`, Path A 개장 요구, 체결 재검증, Path B 정규장 5분봉, 매처 환율 미준비 — 정기 FX 1시간 주기라 60초 증거가 거의 없음, 암호화폐도 동일). **가설에 없던 결정 요인:** 시즌 정산은 종료 시각 이전 최신 `tiingo_us_reference_price`를 쓰고 시즌 0 종료(11-14 09:00 KST)는 뉴욕 애프터마켓이다 → 확장 시간 가격을 같은 이름으로 저장하면 정산이 바뀐다. 조기 폐장일 애프터마켓은 17:00 종료(NYSE)인데 기존 분류는 20:00이었다.
- **해결(의도: 정규장 데이터·정산 기준은 바이트 단위로 유지, 확장 시간은 명시적 경로로만):**
  - 확장 시간 tick은 별도 이름 `tiingo_us_extended_reference_price`(이름별 throttle·순서 상태, 실시간 채널 미발행). 창 정의는 정책 모듈 하나(04:00→개장, 마감→20:00/조기 폐장 17:00).
  - 표시·실시간 평가 4개 워크플로만 현재 창의 최신 확장 가격(창 안 carry-forward, 실측상 tick이 드묾), 없으면 기존 장마감 규칙. 등락률은 직전 완료 정규장 확정 EOD 대비.
  - 지정가: 매처 Path A가 창 안 확장 가격(수신 10초 이내·제출 이후)으로 계획, 체결 트랜잭션이 DB 시각으로 창·소스·신선도 재검증. 지정가 스위치가 켜지면 사이클당 1회 `UsdKrwRefreshService` 준비(정규장 포함, 실패 후 60초 쿨다운).
  - 스위치 2개 기본 false: `US_STOCK_EXTENDED_HOURS_PRICE_ENABLED`(tiingo 필요), `US_STOCK_EXTENDED_HOURS_LIMIT_MATCHING_ENABLED`(시세 스위치 필요, 매처 꺼짐이면 경고).
  - API 추가 필드: 자산·ticker `extendedHoursSession`, 주문 능력 `limitOrder.extendedHoursMarkets`. 앱은 상태 배지·가격 라벨·안내·주문 카드 문구.
- **검증:** backend 단위 6,085 통과(로컬 `auth-email.service.spec`만 express 설치 구조로 로드 불가 — CI 통과, 무관), typecheck·build·lint(accounts/candles)·prettier·진단 게이트 통과. 신규 PG 러너 9 시나리오 통과(실제 금액·원장·예약·증거·취소 경쟁·멱등). 기존 PG 13개(매칭·종목 확대·시간 경계·실현손익·설정 변경·조건 BUY/SELL·TP/SL·주문 실행·시장가·KRX/US LOC·평가 일관성) 통과 — conditional-sell 1회 FX 신선도 실패는 WSL 시계 단계(30초 주기 journal 확인)로 단독 재실행 2/2 통과. frontend typecheck·lint 통과, 전체 테스트 3,937/3,937 통과.
- **실측(운영 `/readiness` 읽기 전용, 2026-11-10 프리마켓):** 100종목 모두 프리마켓 수신, 29.7분 동안 종목당 분당 0.45 tick·35종목 0건 → 표시는 창 안 최신 가격+시각, 체결은 tick 직후 10초 안에서만.
- **남은 일:** 운영 활성화(문서 순서: 백엔드 배포 → 앱 배포 → 시세 스위치 → 지정가 스위치)는 승인 필요. 초보 가이드 지정가 문장, 암호화폐 지정가 환율 준비, 야간(20:00–04:00) 거래는 범위 밖. 실기기·웹 번들 확인 미실시.

## 2026-11-08 (2) — AdMob 보상 자동 복구 안전성 보완: 최종 거절 초기화의 지연 실행 차단 · 거절 기록 실패 안전 · 앱 표시 일치 (main, 미커밋)

- **기준/범위:** 시작 HEAD = `5ee063fe`(main = origin, 작업 트리 깨끗). backend(`admob-reward-session.service.ts`·신규 `admob-redemption-policy.ts`·두 명령 컨트롤러·워커 집계·오류 코드 2개·공개 문구 1개·스키마 주석과 생성 클라이언트 주석), frontend(보상 시트 표시·분류·문구), 테스트(단위·e2e·PG 러너·프런트), 문서(API 계약 "Server recovery" 재작성, `frontend/docs/admob-ads-2026-11-07.md`). **무변경:** claim/reset 금융 트랜잭션(원장·지갑·성과·차단 조건·멱등 키·행 잠금), 500만 원·무제한·쿨다운 0·`initialCapitalKrw`, 24시간 창·백오프, 광고 단위 ID·배너, 주문·체결·선물·환전·시즌·랭킹, 마이그레이션(신규 없음). 커밋·푸시·배포·운영 DB·Render/EAS·AdMob 콘솔 변경 없음.
- **실제 원인(코드 조사):** ① 자동 재시도 분류가 HTTP 상태만 봄 → 초기화의 `503 GENERAL_ACCOUNT_RESET_UNAVAILABLE`(평가 불가)·`AD_REWARD_DISABLED`·무결성 500 같은 **명령의 업무 응답**도 pending → 조건이 풀리면 워커가 과거 초기화 실행. ② 거절 기록 쓰기 실패 시 세션이 평범한 pending(재시도 대상)으로 남음 → 차단 해제 후 워커가 초기화. ③ 앱의 같은 키 호출(`결과 확인`)이 **명령을 실제로 실행**: 세션 상태를 기록하지 않아 앱이 본 업무 거절을 서버는 pending으로 두고, 서버가 refused로 확정한 초기화도 조건이 풀린 뒤 결과 확인이 실행(새 동의처럼 작동). 앱은 코드 있는 5xx를 최종 거절로 표시. ④ Google 재시도·재전송 콜백도 매번 명령 재실행. ⑤ `settle()` 변경 0건 미확인. **가설과 다른 점:** 분류만이 아니라 ③·④의 실행 경로가 핵심이었고, 충전의 평가 불가(FX 정체 → 비HTTP 오류)는 서버 재시도가 맞는 경우(유지).
- **해결(의도: 가상자금 누락은 복구, 사용자 의사와 어긋난 지연 초기화는 차단, 최종/미확정 분리, 금융 처리는 기존 단일 경로):**
  - 분류 정책(`admob-redemption-policy.ts`, 순수): **충전** = 4xx만 최종, 나머지 재시도(기존). **초기화** = 일시적 DB 장애만 재시도(P2034/40001/40P01·P2028·P2024·P1008·연결 끊김·statement/lock timeout — Prisma 7 adapter-pg 실측 형태), 명령의 모든 응답(코드 있는 5xx 포함)과 분류 불가 오류는 즉시 최종(`REDEEM_FAILED_UNCLASSIFIED`).
  - 실패 안전 시도 표시: 모든 자동 시도는 실행 **전** `redemption_error_code = ATTEMPT_UNSETTLED`로 조건부 예약(기록 콜백의 첫 시도는 이벤트 기록 UPDATE에서 함께), 결과가 같은 예약 조건으로 덮어씀. 시도 시간이 지나도 표시가 남으면 결과 미기록 → claim 있으면 명령 재생(redeemed), 충전은 재실행(1회 지급), **초기화는 실행 없이 `refused / REDEMPTION_OUTCOME_UNKNOWN`**.
  - 실행 주체: 이벤트를 기록한 콜백(첫 시도)과 워커뿐. 재전송 콜백은 행 상태만 응답(`REDEMPTION_PENDING`/`REDEEMED`/`REDEMPTION_REFUSED`/`REDEMPTION_EXHAUSTED`).
  - 앱 호출 = 결과 조회(`memberCommand`, 두 컨트롤러): claim 있으면 기존 명령의 재생, 미기록이면 PENDING/FAILED(검증기와 같은 규칙, **명령 미실행** → 기록 직후 경합 없음), pending이면 `409 AD_REWARD_REDEMPTION_PENDING`, refused/exhausted면 `409 AD_REWARD_REDEMPTION_CLOSED`(`details.status/reasonCode`). 다른 회원·계정·키·목적의 증명은 기존 명령 그대로(검증기가 거절). 거절된 초기화를 다시 하려면 확인 단계 + 새 세션·새 광고.
  - 초기화가 pending인 동안 새 광고 세션 `409 AD_REWARD_REDEMPTION_PENDING`(늦게 끝나는 초기화가 그 사이 충전을 지우거나 두 번 초기화하지 않게).
  - settle 0건 → 행 재조회 후 실제 상태 보고(콜백 응답·워커 `skipped`), 쓰기 실패 → `unsettled`. 24시간 경과 시 claim 확인(granted → redeemed, rejected → refused, 없음 → exhausted). Ops run은 retrying·exhausted·unknown·unsettled가 있으면 failed.
  - 앱: `processing` 분류 → 확인 대기 "광고 시청은 확인됐고, 처리를 마무리하고 있어요"(나중에 반영될 수 있음, 초기화는 "그 사이 주문이나 보유 종목이 생기면 초기화되지 않으며"), 응답 유실 문구에 "결과는 나중에 반영될 수 있으며", CLOSED는 저장 사유 문구 + "이 광고로 요청한 처리는 다시 진행되지 않습니다". 결과 확인 버튼은 조회만.
- **DB/API/환경:** 마이그레이션 없음(표시·코드는 기존 varchar 열 값). `schema.prisma` 주석만 → 생성 클라이언트 2파일 주석/인라인 스키마(`prisma generate` 결정적, `migrate diff --exit-code` 무차이). API: 오류 코드 2개(409) + claim/reset의 AdMob 세션 증명 응답 의미(기록 후 조회 전용) + 세션 생성 409 사유 1개. 요청 본문·환경변수 무변경.
- **운영:** 확정 미적용 세션 조회 SQL·로그 이벤트는 API 계약 "Server recovery › Operations". 미처리 세션으로 수동 지급·초기화 금지(새 광고가 재시도 방법).
- **검증:** backend `typecheck`·`build`·`lint:accounts:check`·`lint:candles:check`·`format:candles:check`·`test:load-test`(113)·진단 게이트(backend·frontend) PASS. 단위 전체 **6,039 PASS·0 실패**(378 suites; 불러오기 실패 1개 = `auth-email.service.spec`의 `express` 로컬 해석, 기존과 동일·CI 통과), `admob-redemption.spec` 48개(HEAD 14). **E2E 464/464**(신규: HTTP로 두 명령이 서버 소유 세션을 조회만, 쓰기 없음). **PostgreSQL**(로컬 PG16 UTC + Redis 7, `.env*` 없는 사본 + `env -i`, 새 `*_test` DB, CI env): AdMob 러너 **21 checks**(신규 = 평가 불가 거절 후 회복, 평가 불가 중 충전 대기→1회 지급, 거절 기록 실패(트리거, 콜백·워커 각각)→DB 복구·차단 해제·재전송·**재시작 서버**에서도 초기화 없음, UPDATE 0건 재조회, 지급/초기화 후 기록 실패→재생만, 광고 꺼짐 중 초기화=최종, 초기화 pending 중 새 세션 거절, 회원의 새 세션 초기화 1회). CI core-account 31/32 + limit-order 31/33(한 DB) + `futures-price-safety` 1/1 — 실패 3건(`beginner-quest`, `futures-two-way` `FUTURES_INSTRUMENT_UNVERIFIED`, `conditional-sell` `CONDITIONAL_PRICE_UNAVAILABLE`)은 모두 `Clock change detected` 시각(±1 s)과 일치, 새 DB 단독 재실행에서 HEAD·변경 모두 통과; `beginner-quest`는 시계 단계를 DB 구간에 맞춘 실험에서 **HEAD와 변경이 같은 테스트로 함께 실패**(단계가 안 걸린 회차는 둘 다 통과) → 환경 요인 확정. `prisma migrate status`·`migrate diff --exit-code` 무차이, generate 결정적, 비빌드 `tsconfig.json` 오류 155개 = HEAD와 동일 집합. **음성 대조**(사본에서 하나씩 끄고 실패 확인): 초기화 5xx 재시도화, 미기록 초기화 재실행(→ 재시작 워커가 실제 초기화), 재전송 콜백 재실행, 앱 호출 실행(→ 결과 확인이 차단 초기화 재실행), settle 0건 무시, pending 초기화 중 새 세션 허용, 24h claim 확인 제거, 워커 예약 표시 제거 — 모두 PG 러너 실패(해당 시나리오에서); 프런트 REDEMPTION_PENDING을 거절로(3건 실패)·종료 사유 문구 제거(2건 실패). frontend `npm run check`(lint 2종·typecheck·**3,929/3,929**) PASS. `git diff --check` 무경고. **미실행:** GitHub Actions(푸시 안 함), PG17 retention job(로컬 바이너리 없음, 무관 영역), 실기기·실제 Google 콜백.
- **남은 위험·미검증:** 실제 Google SSV·실기기(Android/iOS)·AdMob 콘솔·Render 값 미검증(기존 운영 전환 순서 그대로). 프로세스 크래시·결과 쓰기 실패 때 초기화는 사용자가 새 광고로 다시 해야 함(안전 우선 선택, 충전은 자동 복구). 기록 콜백의 첫 시도가 일시적 장애로 실패하면 이후 복구는 워커(최소 60초) — Google 재시도는 더 이상 명령을 재실행하지 않음. 앱 재시작 후에는 진행 중 시도를 앱이 기억하지 않음(돈 화면·세션 거절 문구로만 확인). 초기화 pending 중의 직접 거래는 막지 않음 — 그때 보유·미체결이 남아 있으면 초기화가 최종 거절, 매수 후 매도처럼 아무것도 남지 않으면 초기화가 진행. 2026-11-08 이전 기록 세션(상태 NULL)은 기존대로 회원 명령이 실행(운영에는 없음, 광고 꺼짐).

## 2026-11-08 — AdMob 보상 서버 복구 · CI 실패 3건 정상화(진단 게이트 · 회원가입 E2E · 지정가 PG 러너) (main, 미커밋)

- **기준/범위:** 시작 HEAD = `448ec3d7`(main = origin, 작업 트리 깨끗). backend(광고 보상 복구 워커·SSV 콜백 정산, 진단 경계 주석, 테스트 하네스 2곳) + 확장형 마이그레이션 2개 + 문서(`backend/docs/general-account-and-ad-rewards-api-contract.md` "Server recovery", `frontend/docs/admob-ads-2026-11-07.md` 한 문장). **무변경:** claim/reset 트랜잭션·금액·원장·지갑, 주문·체결·선물·환전·시즌 정산·랭킹, 회원가입 서비스, 마이그레이션 원본(이미 운영 적용 가능성), 광고 단위 ID·배너, 프런트 코드·API 요청/응답. 커밋·푸시·배포·운영 DB·Render/EAS·AdMob 콘솔 변경 없음.
- **CI 실제 원인(GitHub job 로그 + 로컬 재현):** `Backend quality`는 `448ec3d7`에서 처음 실패(진단 게이트가 새 AdMob 파일의 throw 4개 지적). `Release-critical E2E`와 `Limit order PostgreSQL integration`은 `5c7e2082` push(커뮤니티 백엔드 `d5fd3c51` 포함)부터 실패 — AdMob 변경과 무관. ① E2E: 회원가입 트랜잭션에 추가된 `applyCommunitySanctionCarryover(tx, …)`가 E2E Prisma 목에 없는 `communitySanctionCarryover` 모델을 호출 → TypeError → 500(회원가입 코드는 정상, 실DB `auth`·`community` suite 통과). ② 지정가 job: `spot-wallet-transfer` 러너가 `add_community` 머리말 **주석**의 `CONCURRENTLY`를 실제 문으로 오인해 문 분할 경로로 보냈고, 그 경로의 평문 DDL 단언이 실패(마이그레이션 자체는 정상).
- **① 진단 게이트(의도: 경고를 숨기지 않고 각 예외가 실제로 잡히는 경계를 기록):** 4개 throw의 호출자를 추적 — 키 서버 응답·키 파일 오류는 `AdMobSsvKeyStore.key()`만 잡아 버리고 콜백은 고정 503 `KEYS_UNAVAILABLE`만 답함, 설정 오류 2개는 부팅 `validateEnv`가 모아 서버 기동 전 거부(런타임 재조회도 같은 검증된 env, 전역 필터가 메시지 비공개). 저장소 관례 `// @diagnosticSurface internal: <경계>`를 각 throw 앞에. 광고 단위 형식 오류 메시지에서 입력값 원문(`Received: …`) 제거(설정 이름만). 게이트 스크립트·대상 파일·SSV 검증·키 조회 정책 무변경.
- **② 회원가입 E2E(의도: 실제 회원가입 트랜잭션과 목을 일치시켜 출시 필수 테스트 정상화):** 목에 `communitySanctionCarryover`(findMany → `[]`, deleteMany)·`communitySanction.create` 추가, 회원가입 테스트에 "같은 트랜잭션에서 정규화 이메일 해시로 승계 제재를 조회, 없으니 생성·삭제 없음" 단언 추가. 201·응답·토큰 단언 그대로.
- **③ 마이그레이션 재생 러너(의도: SQL 문만 보고 판단):** `CONCURRENTLY` 판별을 전체 줄 주석 제거 후 코드로. 진짜 CONCURRENTLY 파일의 평문 DDL 단언(`$$`·인용 안 `;` 금지)은 그대로. 지갑·주문·원장 코드 무변경.
- **④ SSV 확인 후 지급 실패의 서버 복구(의도: Google이 서명한 시청은 일시적 서버 장애로 사라지지 않게, 단 제품 규칙상 거절된 명령은 절대 자동 재실행하지 않게):**
  - 상태(`ad_reward_sessions`): `redemption_status` NULL(Google 미확인) / `pending`(기록됨·명령 미완료) / `redeemed` / `refused`(4xx 제품 규칙 거절, 코드 보관) / `exhausted`(확인 후 24시간 경과) + `redemption_attempt_count`·`redemption_next_attempt_at`·`redemption_error_code`(고정 코드만). 이벤트를 기록하는 **같은 UPDATE**에서 pending → 기록과 지급 사이 크래시도 유실 없음. CHECK: 상태는 기록된 세션만, 다음 시도 시각은 pending일 때만, refused는 코드 필수. 지급/초기화의 근거는 여전히 `AdRewardClaim`(+원장·지갑, `GeneralAccountReset`) — 세션 상태는 자동 경로의 장부일 뿐.
  - 분류: 성공(지급 또는 확정분 재생) → redeemed, 4xx → refused, 5xx·DB 오류·예외 → pending 유지(`AD_REWARD_VERIFICATION_PENDING`은 기록된 이벤트에 불가능하므로 거절로 확정하지 않음).
  - 워커 `AdMobRedemptionWorker`(기존 `CommunityPhotoCleanupWorker` 패턴): 60초마다, Ops lease `ad_reward_redemption:current`(새 `OpsJobName.ad_reward_redemption`), 일이 있을 때만 `ops_job_runs` 기록(서버 실패로 남은 것이 있으면 `failed`), 유휴 틱은 인덱스 조회 1회. 첫 시도는 기록 60초 뒤(콜백·Google 재시도·앱 폴링이 먼저), 실패마다 1·2·4·8·16·32·60분, 1회 25건. 실행 전 조건부 예약(시도 수 +1·다음 시각)으로 같은 시도 중복·크래시 루프 없음. **기존 claim/reset 명령**(세션의 회원·계정·키, proof = 세션)만 호출 → 소유자·일반계정·활성·기능 스위치·목적·차단·금융 검증·(계정,키)/(제공자,transaction_id) unique·계정 행 잠금이 그대로 → 콜백·앱·워커가 겹쳐도 1회.
  - 광고 OFF/다른 제공자: 워커 정지(시도 소모 없음), 다시 켜면 창 안에서 재개. 24시간 창: 지나면 명령 없이 exhausted → 며칠 뒤 자동 지급·초기화 없음. 재전송 콜백: refused/exhausted면 명령 없이 200 `REDEMPTION_REFUSED`/`REDEMPTION_EXHAUSTED`. 회원 본인 명령은 기존 계약 그대로(예: 차단 해제 후 같은 키로 1회 초기화).
  - 유지한 정책: 일반계정 전용, 광고 1회 = 500만 KRW `ad_reward` 원장·KRW 지갑 또는 초기화 1회, `initialCapitalKrw` 불변, 무제한·쿨다운 0, 미확정 세션 상한 100, 초기화 차단 조건, 클라이언트 EARNED_REWARD는 증거 아님.
- **DB/API/환경:** 마이그레이션 `20261108120000_add_ad_reward_redemption_enums`(enum `AdRewardRedemptionStatus` + Ops 작업명, 분리 패턴), `20261108120100_add_ad_reward_session_redemption`(열 4개·CHECK·인덱스 `ad_reward_sessions_redemption_due_idx`, `lock_timeout 5s`, 재실행 가능, 기존 행 재작성 없음 → 구 서버 공존). 이전 기록 세션은 NULL로 남아 서버가 복구하지 않음(운영은 광고 꺼져 있어 해당 없음). API 요청·응답·오류 코드 무변경, 환경변수 추가 없음. 생성 클라이언트 6개 파일 갱신.
- **검증:** backend `typecheck`·`build`·`lint:accounts:check`·`lint:candles:check`·`format:candles:check`·`test:load-test`(113) PASS, 진단 게이트 backend·frontend PASS(CI 기준 `f5e4f623`, 다음 push 기준 `448ec3d7` 둘 다). 단위 전체 **6,005 PASS·378 suites**(실패 1 = `auth-email.service.spec`의 `express` 로컬 해석 — 무관, CI 통과), 신규 `admob-redemption.spec.ts` 14개(분류·예약 순서·24h 창·백오프·워커 lease/run/정지/겹침). **E2E 463/463 PASS**(새 워커 DI 부팅 포함). **PostgreSQL**(로컬 PG16 UTC + Redis 7, `.env*` 없는 사본 + `env -i`, 새 `*_test` DB, CI env 그대로): CI core-account 목록 **32/32 suites**(49 tests), CI limit-order 목록 **33/33 suites**(34 tests, 한 DB), `futures-price-safety` 1/1, `spot-wallet-transfer` PASS(HEAD 러너는 같은 DB에서 CI와 같은 단언으로 FAIL — 음성 대조). AdMob 러너 14 checks(신규 7: 트리거로 그 계정 원장 insert에 40001 주입 → P2034로 지급/초기화 전체 롤백 후 워커 단독으로 1회·Ops run 기록, 지급분 재처리는 재생만, 콜백·앱과 워커 동시 실행 1회, 정지 계정 refused·재활성 후 자동 지급 없음, 광고 OFF 정지·강제 실행도 미지급·재개 후 1회, 24h 경과 exhausted, 차단 초기화 자동 재실행 없음). **음성 대조**(사본에서 하나씩 제거): pending 표시 제거 → 실패, refused 단락 제거 → 차단 해제 후 재전송 콜백이 자동 초기화(`REDEEMED`)해 실패, 4xx를 재시도로 분류 → 실패. `prisma migrate deploy`·`status`·`diff --exit-code` 무차이, 생성 클라이언트 재생성 결정적. frontend `npm run typecheck` PASS(코드 무변경). **미실행:** GitHub Actions(푸시 안 함), PG17(Retention·운영 버전 — 로컬 바이너리 없음), Futures release fixture.
- **남은 위험·미검증:** **실제 Google SSV 미수신**(모의 서명·로컬 키), Android/iOS 실기기·UMP·배너 배치·AdMob 콘솔·Render 값·EAS 빌드는 이번 범위 밖(기존 운영 전환 순서 그대로). **앱 표시와의 차이:** 앱은 코드가 붙은 5xx(예: `GENERAL_ACCOUNT_RESET_UNAVAILABLE`)를 그 시도의 거절로 표시하는데, 서버는 그 이벤트를 pending으로 두고 24시간 안에 완료할 수 있다 — 중복 지급은 없지만 "잠시 후 다시" 안내 뒤 초기화가 나중에 자동 완료될 수 있음(차단 조건은 그때 다시 검사, 그 사이 거래했으면 refused). 앱 문구 조정 여부는 별도 결정. **이중 장애:** 4xx 거절 직후 그 기록 쓰기만 실패하면 콜백은 503으로 Google 재시도를 유도하지만, 그것도 모두 실패하면 워커가 나중에 같은 명령을 다시 실행할 수 있다(그 사이 차단이 풀렸다면 회원이 요청한 그 초기화가 실행됨). **기록조차 안 된 이벤트**(Google 재시도 내내 DB가 응답 불가)는 여전히 복구 불가.

## 2026-11-07 (3) — 홈 프로필·계정변경 · 홈 커뮤니티 카드 → 글 상세 · 차트 `일` · 장외 주식 익절가/손절가 · 주식 지정가 매도 복원 · AdMob 보상형(SSV)·배너 · 글쓰기 헤더 (main, 미커밋)

- **기준/범위:** 시작 HEAD = `f5e4f623`(main). frontend + backend(광고 보상 SSV, 장외 TP/SL 등록) + 확장형 마이그레이션 1개 + 문서(`backend/docs/general-account-and-ad-rewards-api-contract.md` AdMob 절, `backend/docs/conditional-sell-and-loc-sell-contract.md`, 신규 `frontend/docs/admob-ads-2026-11-07.md`). **무변경:** 주문·체결·선물 청산·환전·시즌 정산·랭킹 계산, 원장 구조, 기존 금융 검증·단언. 커밋·푸시·배포·운영 DB·Render/EAS 환경변수 변경·실광고 활성화 없음.
- **① 홈 프로필·계정변경(의도: 지금 계정과 바꾸는 방법이 한눈에 보이게, 작은 화면·큰 글꼴에서도 글자를 자르지 않게):** `HomeAccountContext` 아바타 32→36dp, 닉네임 16→18sp. 헤더 ⇄ 아이콘 → `계정변경` 텍스트 칩(13/600, 글꼴 1.3배 상한, 같은 계정 시트, beta 배지 유지). 칩은 줄지도 줄바꿈되지도 않는다. 자리가 부족하면 기존 규칙대로 가이드/보상/퀘스트가 아이콘만 남고, 그래도 부족하면 칩은 1배로 고정되고 모드명 글꼴 상한을 0.1씩 낮춰 네 글자 전체를 보인다(`homeHeaderLayout`). 시즌명은 기존대로 한 줄 말줄임(시트에 전체 이름).
- **② 홈 커뮤니티 카드 → 그 글(의도: 카드에 보이는 글을 누르면 바로 그 글을 읽게, 자동 전환 중에도 다른 글로 가지 않게):** HOT/최신 카드 = 표시 중인 글의 기존 `PostDetail`(초보·일반 = 커뮤니티 탭, 시즌 = 리그 스택; `communityPostEntry`, `initial:false`로 목록 위에) + `returnTab: 'HomeTab'` → 헤더·Android·iOS 스와이프 뒤로 = 홈(`returnToEntryTab`, 화살표만, 스크린리더 `뒤로`). 전환 중 누르면 누른 순간 더 보이던 글(전환 225ms 전 = 나가는 글)로 즉시 정착, 누르는 동안 순환 정지, 놓으면 그 글. 스크롤로 바뀐 터치는 대상을 남기지 않는다(이후 스크린리더 활성화 = 읽어 준 글). `getId = postId`(두 스택): 다른 글 상세가 열린 스택에는 새 화면을 쌓는다 — 열린 글의 댓글 초안·답글 대상·시트가 새 글로 넘어가지 않게(React Navigation v7은 getId 없이 같은 이름의 포커스 화면 파라미터만 바꾼다). 같은 글이면 그 화면을 다시 연다. 초대·실패 카드는 기존대로 목록. 슬라이드 내용 세로 중앙(가로 시작 무변경). HOT→최신→초대 정책 무변경.
- **③ 차트 `일 / 주` → `일`**(문구만). **④ 글쓰기 헤더:** 제목 `theme.fonts.heavy`(마켓 상세와 같은 굵기), `취소` 제거 → 네이티브 뒤로(Android·iOS 스와이프 포함), `등록` 유지. 등록 성공 시 이미 떠난 화면이면 다시 뒤로 가지 않음(`isFocused`).
- **⑤ 장외 주식 익절가·손절가(의도: 장이 닫힌 시간에도 다음 정규장을 대비한 보호 설정을 미리 걸 수 있게, 단 장외·과거 가격으로는 절대 발동하지 않게):** 서버 `sellReference`가 국내·미국 주식의 TP/SL 등록·변경에도 조건 주문과 같은 `conditionalRegistrationReference`를 쓴다 → 확정 휴장(`MARKET_CLOSED`)은 가격 없이 등록(`registrationSnapshotId` null, 이미 도달 검사 없음), 일정 불명은 `MARKET_CALENDAR_UNAVAILABLE` 거절(휴장으로 보지 않음), 장중은 기존대로 최신 증거 필수(장중 시세 장애 = `CONDITIONAL_PRICE_UNAVAILABLE`). 평가는 무변경: `conditionalPrice`는 닫힌 장을 읽지 않고 증거는 `max(createdAt, revisedAt)` 이후만 → 다음 정규장 첫 적격 가격, 시가 갭이면 즉시 발동 → 기존 시장가 매도(수량·소수·동시 매도·계정/시즌 종료·OCO 충돌 규칙 그대로). 암호화폐 TP/SL·선물·진입 계획은 기존대로 최신 가격 필수. 추가 필드 `capabilities.protection.offSessionMarkets`, `registeredOffSession` = 등록가 없음 && (조건 || 진입 계획 활성화가 아님 || 변경됨). 앱: 휴장 + 서버 목록이면 `정규장 외 시간이에요…` 안내, 도달 경고 문구 교체, 등록 결과·설정 행·대기목록에 `다음 정규장부터 감시`.
- **⑥ 주식 일반 지정가 매도 복원(의도: 11-05에 막았던 국내·미국 주식 지정가 매도를, 서버가 실제로 접수하고 자동 체결할 때만 다시 고를 수 있게):** SELL 주문방식 = 시장가 + (주식만) 지정가 + 조건 + LOC. `getLimitSellGate` = 주문 capabilities `limitOrder.enabled && autoExecutionEnabled`(아니면 사유 표시·선택 불가). 장외 등록(다음 정규장 대기)·정수 주·예약(매도 가능 수량 초과 문구)·초보 전체 퀘스트 게이트는 기존 서버 규칙 그대로. 암호화폐 지정가 매도는 계속 없음. 공지 갱신.
- **⑦ AdMob 보상형 + SSV(의도: 실제 광고 시청과 금융 처리를 분리 — 앱의 시청 완료는 서버에 물어볼 자격일 뿐, 돈과 초기화는 Google 서명 콜백으로 확인된 시청에만):** 앱이 먼저 `POST /api/v1/trading-accounts/:accountId/ad-rewards/sessions`(purpose·platform·멱등 키)로 세션을 받는다(회원·일반계정·목적·명령 고정, 지금 실패할 명령이면 광고 없이 거절) → 세션의 `ssv`(세션별 해시 userId, customData = 세션 id)로 광고 → Google이 `GET /api/v1/ad-rewards/admob/ssv`(공개 라우트) 호출: ECDSA 서명·Google 키 서버(캐시 ≤24h, 모르는 key_id 1분 1회 재조회)·보상형 단위·플랫폼·사용자·만료 검증 후 `transaction_id` 기록 → 서버가 그 자리에서 **기존** claim/reset 명령(같은 멱등 키, proof = 세션 id)으로 지급/초기화 → 앱은 같은 명령을 다시 묻는다(확인 전 409 `AD_REWARD_VERIFICATION_PENDING`, 아무것도 쓰지 않음; 2초 간격 30초 후 `확인 대기` + 결과 확인; 시트를 닫거나 계정을 바꿨다 와도, 광고 중 시트가 다시 마운트돼도 같은 로그인·계정이면 다음 열기 때 재확인; 보상 후 SDK 오류도 서버 확인으로). 앱이 꺼져도 콜백이 오면 서버가 처리한다. 콜백 파싱은 이름 평문(`[a-z_]`)·디코드 값에 `&`/`=` 금지 → 원문과 디코드 두 읽기가 같은 파라미터로만 갈라져 '서명된 것 = 적용되는 것'(다른 광고 단위의 진짜 서명을 재인코딩한 위조 차단). 키 서버 조회 실패는 10초 재시도 금지, 실패 중 모르는 key_id는 503. 콜백은 `expiresAt`까지만 기록하고 앱 명령의 '만료(최종)'는 그 2분 뒤.
- **⑧ 무제한 정책과 이중 지급 방지(의도: '제한 없음'은 큰 숫자가 아닌 명시적 해제, 한 번 지급은 한도가 아니라 데이터 제약이 보장):** `AD_REWARD_DAILY_MAX_COUNT`/`_AMOUNT_KRW` = `unlimited` → null(검사 생략), 빈 값·오타는 여전히 부팅 거절, 쿨다운 0. 한 번 지급 = 기존 unique (계정, 멱등 키)·(제공자, providerEventId = transaction_id) + 세션의 `ssvTransactionId` unique·조건부 기록 + 기존 트랜잭션. 콜백·앱 순서 역전·중복 콜백·동시 요청 모두 한 번. 목적은 세션에 고정돼 충전 광고로 초기화·초기화 광고로 충전 불가. 시험 키 서명 콜백(콘솔 Verify URL)은 200만 답하고 지급 없음. 미사용 세션은 계정당 100개·30분 만료(429 `AD_REWARD_SESSION_LIMIT`, 스크립트 남용 방지 — 하루 한도·쿨다운 아님).
- **⑨ 배너(의도: 광고가 콘텐츠·버튼·시트를 가리거나 잘못 눌리지 않게, 실패해도 화면이 흔들리지 않게):** 홈 맨 아래(본문 다음, 탭바 바로 위; 일반·초보·시즌)·커뮤니티 피드 맨 아래(커뮤니티 탭·리그 › 커뮤니티)의 별도 띠(상단 1px 선 + surface). 글쓰기 버튼은 목록 영역 안이라 배너 위 24dp. 고정형 적응형, 비개인화, 광고 도착 전 높이 0, 실패하면 자리 없음 + 백그라운드에서 돌아올 때만 1회 재시도(루프 없음), iOS는 복귀 시 재로드, 언마운트 시 구독 해제. 보상 API와 무관.
- **⑩ 광고 단위·빌드:** `config/admob.cjs` + `features/ads/adMobUnits.ts`: development/preview = Google 샘플 단위만, production = 운영 단위만(보상형·배너, 플랫폼별, 앱 상수로 재대조), 그 밖(로컬·모르는 프로필) = 광고 없음 → 운영 단위는 개발 빌드·자동 테스트에서 요청되지 않는다. UMP 동의 후 `canRequestAds`일 때만 SDK 시작, 필요하면 `광고 개인정보 선택` 버튼. 테스트 패널·`rewardedTest*` 모듈 삭제.
- **DB/API/환경:** 마이그레이션 `20261107130000_add_ad_reward_sessions`(새 테이블만, `lock_timeout 5s`, CHECK·unique·FK RESTRICT, 기존 테이블 무변경 → 구 버전 서버와 공존). API 추가: 세션 생성·SSV 콜백. 오류 코드: `AD_REWARD_VERIFICATION_PENDING`(409)·`AD_REWARD_SESSION_LIMIT`(429). eligibility 남은 횟수·금액 nullable. 환경변수: `ADMOB_REWARDED_AD_UNIT_ID_ANDROID/IOS`, 한도 값 `unlimited`. 탈퇴 삭제·런치 정리에 `ad_reward_sessions`. CI core-account 목록에 `admob-ssv.integration.spec.ts`.
- **검증:** frontend 전체 `npm test` **3,923/3,923 PASS·488 suites·skip 0**(3 GB·시간 제한 단일 실행), `npm run typecheck`·`npm run lint:accounts:check` PASS(게이트에 `RankingStack`·`communityPostEntry`·`features/ads`·`components/ads` 추가). 신규·수정 테스트: `communityPostEntry`(실제 navigation core — 초보·일반·시즌 → 그 글·뒤로 = 홈, 열린 다른 글 화면 보존·같은 글 재사용), `homeCommunityTicker`(전환 100/300ms 누름 → 더 보이던 글, 누름 중 정지, 스크롤 취소 후 스크린리더 = 읽어 준 글, 세로 중앙), `homeHeader`(320–430 × 1–2배 `계정변경`·모드명 전체), `MainTabHeaderTitle`, `communityComposeFlow`, `ChartTimeframeSelector`, `orderMethods`·`sellLimitFlows`·`beginnerStockGates`·`orderControls`·`orderInputPolicy`, `sellIntentFlows`(+3), `notices`, `rewardFlow`, `GeneralRewardSheet`(15), `rewardedAdNative`(6), `BannerAdSlot`(8), `adMobUnits`. **음성 대조:** 서명·파싱 규칙, `getId`, 스크롤 취소 대상, 재마운트 재확인 — 각 수정을 빼면 해당 테스트가 정확히 실패. **RN-Web(Playwright, 스크래치 픽스처):** 헤더·프로필·홈 카드·글쓰기·피드 × 320/360/390/430 × 라이트/다크 × 1/1.5/2배 = 120화면, 페이지 오류 0(남은 4건 = 아래 기존 결함). **네이티브 설정·번들:** `expo config` 프로필별 `extra.adMob`(development/preview = 샘플, production = 운영 4단위, 그 외 disabled), `expo export` Android·iOS Hermes 번들 성공(테스트 패널 문자열 0). **backend:** `pnpm run typecheck`·`lint:accounts:check` PASS, 단위 **5,991 PASS·377 suites**(실패 1 = `auth-email.service.spec`의 `express` 로컬 해석 — 무관, CI 통과). **PostgreSQL**(로컬 PG16, `.env*` 없는 사본 + `env -i`, loopback `*_test?schema=public`): CI core-account 목록 31/32(실패 1 = `krx-session-close-recovery` REDIS_URL 없음, 범위 밖), AdMob SSV 러너 7 checks(확인 전 무기록 → 1회 500만 원 `ad_reward` 원장·재시도 재생, 중복·동시 콜백 + 앱 동시 요청 = claim·원장·입금 1건, 무제한·쿨다운 0 연속 지급 Android·iOS, 위조·모르는 키·변조 403·재인코딩 서명 400·테스트 키·다른 단위·다른 사용자·만료 유예·재사용 이벤트 무적용, 목적 교차 불가, 막힌 초기화, 탈퇴 삭제), 초기화·일반계정 suite, 조건 SELL 러너 75 PASS(장외 TP/SL KRX·US·변경, 장외·이전 증거 거부, 시가 갭 발동 → 시장가, 소수·동시 매도·종료·OCO), 독립 TP/SL 러너(+진입 계획 활성화 행 = 장외 아님), 주문 입력 정책 러너(일반·시즌·초보 × 국내·미국: 정수 지정가 매수·매도 CLOSED 등록·세션 전환·Path A/B), 탈퇴 suite, `prisma migrate diff` 무차이. **독립 검토(별도 에이전트, 읽기 전용) 반영:** HIGH — 디코드 서명과 원문 파싱의 불일치로 공격자 자신의 광고 단위 서명을 재인코딩해 우리 단위·세션처럼 보이게 할 수 있었음(위 파싱 규칙으로 차단); 키 서버 실패 처리, 만료 경계 경합(유예), 세션 상한이 쿨다운처럼 작동, 재마운트 중 시도 유실 — 모두 수정. 자체 검토 수정: 보상 후 SDK 오류, 다른 글 상세가 열린 스택(`getId`), 스크롤 취소 대상, iOS 복귀 판정, 오래된 주석.
- **남은 위험·미검증:** **실제 Google SSV 미수신** — 서명 검증은 로컬 생성 키(모의 서명)로만 확인; 실제 콜백(콘솔 Verify URL·실광고)과 Google이 원문/디코드 중 무엇을 서명하는지는 배포 후 확인(둘 다 받되 같은 파라미터로만 해석). **네이티브 미실행**(에뮬레이터·기기 없음) — 실제 광고 로드·표시, UMP, 배너 높이·Safe Area·탭바, iOS 복귀 재로드, 헤더 실제 글꼴 폭은 RN-Web/Node로만. **미지급 한계** — 콜백이 Google 재시도(약 5초) 내내 기록·처리되지 못하고 앱도 같은 명령을 다시 못 보내면(앱 완전 종료) 기록만 남고 미지급(돈은 안 움직임; 조회 조건은 계약 문서), 운영자가 광고를 끈 동안 본 광고·기록 전 만료도 미지급. **정책** — 무제한이라 일반계정 가상자금은 시청만큼 늘어남(시즌 랭킹 무관); 보상 아이템 이름에 `&`·`=` 금지; `ANCHORED_ADAPTIVE_BANNER` deprecated 표시(대형 전환은 실기기 확인 후); SKAdNetwork는 Google 1개. **헤더** — `계정변경` 칩이 ⇄보다 넓어 360dp·1배 일반모드부터 가이드·보상이 아이콘만 표시(390dp 이상은 글자), 시즌명은 320@2배에서 더 짧게 말줄임(시트에 전체 이름). **기존 결함(범위 밖, HEAD 동일)** — 글쓰기 `종목 태그` 칩이 320@1.5배↑에서 글자 상자 이탈. **운영 전환(별도 승인 후)** — 순서·콘솔/Render 값은 `frontend/docs/admob-ads-2026-11-07.md`: backend 배포(마이그레이션, `AD_REWARD_ENABLED=false` 유지) → 보상형 2단위 SSV URL·Verify URL → 새 EAS production 빌드를 내부 배포만(Play 내부 테스트·TestFlight) → Render 광고 값 켬(세션은 켜져 있어야 열린다; 스토어의 기존 빌드는 광고 불가, 지급은 서명 콜백 필수) → 내부 빌드 실기기 충전·초기화 각 1회 `admob_ssv_callback REDEEMED`·지갑·원장 확인(실패 시 끔) → 그 뒤 공개 출시.

## 2026-11-07 (2) — 커뮤니티 보완: 좋아요 하트 · 홈 카드 대체 표시 · 사용자 조회 실패 · 티어 앰블럼 · 친구 화면 · 선물 롱(Long)/숏(Short) (main, 미커밋)

- **기준/범위:** 시작 HEAD = `5c7e2082`(main, clean). frontend만 + 문서(`backend/docs/community-api-contract.md` 2줄, 이 항목). **무변경:** backend 코드·DB·마이그레이션·API 계약, HOT 점수·선정 기준, 친구 관계·포트폴리오 공개 정책, 익명성·이용규칙·제재, 주문·체결·지갑·원장·수수료·증거금·청산·시즌 정산·랭킹 점수·티어 산정. 커밋·푸시·배포 없음(요청 없음).
- **커뮤니티 기존 구현(인수인계 요약, 커밋 `d5fd3c51` backend · `5c7e2082` frontend):** 계약 = `backend/docs/community-api-contract.md`(§16 사용자 결정). backend `backend/src/community/` — 피드(전체·자유·이론·HOT)·상세·댓글(최신순·좋아요순, 답글 1단계)·글(사진 4장 multipart, 종목 태그, 공개·익명)·좋아요 PUT/DELETE·신고·이용규칙 동의·운영자 삭제/계정 관리/이용 제한, 탈퇴 시 '탈퇴계정' 댓글·제재 승계(이메일 해시)·보존기간 자동 파기. frontend — 초보·일반 = 커뮤니티 탭, 시즌 = 리그 탭(랭킹|커뮤니티) 같은 `CommunityFeedView`; `PostDetailScreen`·`PostComposeScreen`·`CommunitySheets`; `useCommunityWrite`(동의·제한 게이트), `useCommunityLikes`(낙관적 표시 + 서버 수), `communityCache`(한 글을 모든 목록에서 함께 갱신), `api.ts`(모든 응답 형식 검사, 어긋나면 `CommunityResponseError`), 홈 `HomeCommunityTicker`. **기능 구현 의도:**
  - *익명성·이용규칙·제재는 서버가 판정:* 작성자 표시는 서버 `community-views.ts` 한 곳에서만 정하고 익명 글·댓글 응답에는 userId·닉네임·사진·티어가 어떤 형태로도 없다(유일한 등급도 신원이 되므로 티어도 제외). 앱의 게이트(동의 시트·제한 안내)는 안내일 뿐, 모든 쓰기는 서버가 403으로 막는다 — 앱을 고쳐도 우회되지 않게.
  - *글·댓글 등록 멱등:* `(회원, clientRequestId)` unique + 내용 비교. 앱은 결과를 모를 때(무응답·5xx·응답 형식 오류) 같은 id를 유지하고 확정 거절(4xx)이면 새 id — 모바일 네트워크에서 응답만 잃어도 다시 보내기가 중복 글이 되지 않게.
  - *HOT은 서버 단일 정책:* 최근 24시간, 다른 회원 좋아요 ×1 + 다른 회원 댓글·답글 ×2, 3점 이상, 최대 30개(`community-hot.policy.ts`). HOT 칩·피드의 `isHot`·홈 카드가 같은 정의를 쓰도록 앱은 순위를 계산하지 않는다.
  - *캐시:* 모든 키에 로그인 회원 id(계정 전환·로그아웃 시 섞이지 않음), 좋아요·댓글 수는 `patchCommunityPost`로 피드·홈 미리보기·상세를 함께, 새 글·삭제·운영자 처리는 `refreshCommunityLists`로 다시 읽음.
- **① 좋아요 하트 사라짐(의도: 좋아요 상태는 숫자 색만이 아니라 하트 모양으로도 보여야 함):** 원인 = `CountButton`이 `financialColors.rise[mode]`를 썼는데 `financialColors`는 이미 모드별 색 문자열(`getFinancialColors(mode)`)이라 `'#c8241e'['light']` → `undefined`. SVG가 stroke·fill 없이 그려져 하트가 투명(tsconfig에 `strict`가 없어 타입 검사가 잡지 못함). 재현 = HEAD를 RN-Web으로 빌드하면 누른 글 24개 레이아웃 모두 computed `stroke: none; fill: none`, 누르는 즉시 하트 소실(사용자 스크린샷과 같은 "빨간 숫자만"). 수정 = `financialColors.rise` 한 줄(`CommunityParts.tsx`). 좋아요 로직(낙관적 표시·서버 수 반영·실패 복구·중복 요청 방지·본인 글 금지)은 무변경. 전·누름·취소 모두 하트 유지(누름 = 숫자와 같은 rise 색으로 채움, 취소 = secondary 외곽선), `aria-selected`/`accessibilityState.selected` = `likedByMe`.
- **② 홈 커뮤니티 카드 대체 표시(의도: 글이 있는데도 HOT 기준 미달이면 홈에서 커뮤니티가 통째로 사라지던 문제를, HOT 기준을 건드리지 않고 해결):** 표시 순서 HOT 상위 3개 → (HOT가 빈 것이 확인된 뒤에만) `전체` 최신 3개(`category=all&limit=3`, 서버가 삭제·숨김 제외) → 글이 없으면 `커뮤니티에서 첫 이야기를 시작해 보세요.` → 조회 실패(HOT·최신·회원 정보)는 `커뮤니티에서 투자 이야기를 확인해 보세요.`(글 수를 단정하지 않는 이동 안내, 홈은 그대로). 최신 글 카드는 HOT 카드와 같은 레이아웃·순환(4초, 포커스·백그라운드·누름·Reduce Motion 정지)이고 HOT 표시는 없다(접근성 이름 `커뮤니티 최신 글`). 누르면 HOT 카드 → HOT 칩, 그 밖 → `전체`(초보·일반 = 커뮤니티 탭, 시즌 = 리그 › 커뮤니티, `pop: true`). 상태 판정은 순수 함수 `features/community/homeCommunityCard.ts`, 새 키 `community.latestPreview(userId)`(1분 staleTime, HOT가 비었을 때만 활성), `communityCache`의 patch/drop/refresh가 최신 미리보기도 함께 갱신. 홈 복귀 시 마지막 조회(성공·실패) 1분 경과면 다시 읽음(실패 후에도 재시도), 당겨서 새로고침은 HOT → 비었으면 최신. **HOT 기준을 유지하는 이유:** HOT 칩·`isHot`·홈이 같은 서버 정의를 써야 'HOT'의 의미가 하나이고, 기준을 낮추거나 앱이 순위를 매기면 조작·불일치가 생긴다. 계약 문서 §5.2·§7에 대체 표시를 적었다(서버 변경 없음).
- **③ 공백만 입력한 글(조사 결과가 가설과 다름):** HEAD 글쓰기는 이미 `communityTextLength`(= JS `trim()` 후 코드포인트 수, 서버 `parseCommunityText`와 같음)로 `등록` 활성화를 판정하고, 댓글도 `text.trim()` 기준이라 공백·탭·줄바꿈·전각 공백(U+3000)·NBSP만으로는 버튼이 켜지지 않는다. 코드 변경 없이 회귀 테스트로 고정(빈 값, 7가지 공백 조합, 500/501자, 링크 차단 → 요청 0건). 추가로 회원을 모를 때도 `등록`을 끔(아래 ④).
- **④ 사용자 정보 조회 실패(의도: 일시 장애를 무한 로딩·로그아웃·이용 제한으로 오인하지 않기):** 원인 = `useCommunityViewer`가 `getMe` 실패를 버려 userId가 없으면 피드·글 상세가 영원히 로더. 수정 = `{ failed, error, retry }` 추가(데이터가 한 번도 없고 오류일 때만 `failed`; 이후 새로고침 실패는 기존 회원 유지). 피드(리그 커뮤니티 포함)·글 상세 = `커뮤니티 정보를 불러오지 못했어요.` + 다시 시도(`CommunityViewerError`, 기존 `ErrorState`), 글쓰기 = 작성자 줄 `작성자 정보를 불러오지 못했어요. 다시 시도`(bootstrap 실패도 같은 줄). 세션 만료(refresh 거절)는 기존대로 API 클라이언트가 세션을 끝내고 로그인으로 보낸다. 회원 id 없이는 커뮤니티 요청 0건, 쓰기 권한 없음.
- **⑤ 커뮤니티 티어 = 실제 앰블럼(의도: 랭킹과 커뮤니티가 같은 티어 그림·이름 규칙을 공유해 어긋나지 않게):** `TierMark`가 다이아몬드 대신 랭킹의 `TierEmblem`(같은 PNG·`preparation.json`·광학 보정)을 랭킹 행과 같은 크기 18(`COMMUNITY_TIER_EMBLEM`, 테스트가 `RankingScreen`의 `ROW_EMBLEM`과 같음을 확인) + 기존 11px 티어명. 매핑은 `getHomeTier`(master → Whale). 홈 고유 id(`home-emblem-*`, `home-tier-image`)와 겹치지 않게 `community-tier-emblem-*` id. 쓰는 곳 전부 자동 적용: 피드 카드·글 상세·댓글/답글·글쓰기 미리보기·홈 카드·운영자 계정 관리 카드. 익명·탈퇴계정·삭제 댓글은 `authorDisplay`가 tier를 null로 주므로 표시 없음, 모르는 티어·순위 없음도 없음. 더 이상 쓰지 않는 `getTierAccent`/`TIER_ACCENTS` 삭제. 좁은 폭·큰 글꼴에서 앰블럼·티어명은 줄어들지 않고 닉네임이 먼저 말줄임, 시간 표시는 한 줄 고정(이전엔 2–3줄로 꺾임).
- **⑥ MY › 친구:** 친구 카드의 `친구` 문구 삭제(요청 보냄·받은 요청·이용 불가 문구는 유지), 상단 탭 3개 글자 600(선택 탭 배경·글자색 유지), `친구 삭제`만 `tone="danger"`(errorSurface 배경 + error 글자 600; 대비 라이트 8.9:1·다크 6.2:1). 요청·수락·거절·더 보기는 기존 버튼. 삭제는 기존 확인창 → `취소`는 아무것도 하지 않음, 실패는 관계 재조회 + 안내(행을 앱이 지우지 않음), 성공은 기존 `refreshFriendship`(친구 목록·친구 랭킹·유저 시즌 요약 재조회).
- **⑦ 선물 롱(Long)/숏(Short):** 종목 상세 하단 버튼 `숏(Short)`(파랑, 왼쪽) / `롱(Long)`(빨강, 오른쪽), 방향·이동·학습 잠금 무변경. 주문 화면 방향 선택: 기존 규칙(`width < 220·fontScale + 80`이면 롱/숏)은 여유가 0이라 글꼴이 조금만 넓어도 이름이 두 줄로 꺾였다(RN-Web 측정 63개 폭×배율 중 9개, 예: 320@1×, 360@1.15×, 390@1.3×). `OrderSideSegment`에 선택적 `compactLabels`: 전체 이름을 화면에 안 보이는 한 줄 측정기로 재고, 두 이름이 각 칸에 들어가면 `롱(Long)/숏(Short)`, 아니면 `롱/숏`(측정 전에는 기존 규칙이 첫 추정). 매수/매도(현물)는 측정기 없음·무변경, 음성 이름은 항상 전체.
- **⑧ 검증 중 발견해 고침 — 홈 카드 큰 글꼴 잘림:** 슬라이드가 68dp 고정 + `overflow: hidden`이라 시스템 글꼴이 1보다 크면 본문 둘째 줄이 잘렸다(HEAD 동일). `tickerSlideLayout(fontScale)`: 카드 글자 상한(1.3)까지 행·본문 줄 높이를 따라 커짐(1× = 68 그대로, 1.3× 이상 = 85). 자리표시자·초대 카드도 같은 높이.
- **검증:** frontend 전체 `npm test` **3,903/3,903 PASS·482 suites·skip 0**(메모리 3 GB·시간 제한 하 단일 실행), `npm run typecheck`·`npm run lint:accounts:check`·`npm run lint:guides:check` PASS(친구 화면은 게이트 밖 — 개별 eslint 0건; 게이트 밖 `queryKeys.ts:562`의 1건은 HEAD에도 있는 기존 오류). 신규 하네스 `test/communityTestHarness.cjs` = 계약대로 동작하는 메모리 커뮤니티 서버(보이는 글만, HOT 24h·3점, 동의·제한 403, 멱등 재전송, 좋아요 PUT/DELETE) 위에서 실제 `api.ts`(응답 검사 포함)·실제 쿼리 캐시·실제 화면. 신규 테스트: `communityFeedFlow`(10: 회원 조회 실패·재시도, 동의 → 글쓰기, 제한, 하트 라이트/다크 전·중·후, 빠른 연속 탭 1요청, 실패 복구, 다른 글 무영향, 동의 전 좋아요, 목록·홈·상세 캐시 일치, 앰블럼·익명·긴 닉네임), `communityComposeFlow`(10: 공백 7종·500/501자·링크, 정상 등록 → 아래 피드 갱신, 응답 유실 → 같은 id 재전송 1건, 5xx 같은 id·4xx 새 id, 익명 미리보기·전송, 사진 첨부·삭제, 회원 실패·재시도, 제한), `communityDetailFlow`(7: 댓글 trim·글 수 동기화, 답글·답글의 답글 → 최상위, 공백 댓글, 댓글 응답 유실 1건, 익명 글 작성자 잠금·글쓴이, 공개/익명 댓글 앰블럼, 상세 좋아요 ↔ 피드), `communityParts`(13: 하트 라이트/다크 × 빨강파랑/초록빨강 × 전/후 색·채움·접근성, 6개 티어 앰블럼 이미지·크기·이름, 없음·모름, 랭킹 크기 동일), `homeCommunityCard`(7), `homeCommunityTicker`(16: 네 상태·로딩, 이동 경로 초보/일반/시즌 × HOT/최신/초대/실패, 순환·정지·Reduce Motion, 실제 쿼리로 HOT만 읽기·최신 3개·삭제 제외·실패·회원 실패, 1분 이내 재진입 무요청·1분 후 HOT 전환, 당겨서 새로고침, 좋아요 즉시 반영·새 글 갱신, 큰 글꼴 높이), `friends`(+4), `orderControls`(+3: 측정 기반 이름 선택), `tickerRotation`(+1), `FuturesDetailScreen`(라벨 기대값). **음성 대조:** 하트 수정만 되돌리면 하트 테스트 2개가 정확히 실패. **RN-Web(스크래치 픽스처, 실제 화면 + 모의 전송, `maxFontSizeMultiplier`를 기기처럼 적용한 nativeWeb 사본):** 피드·글 상세·글쓰기·홈 카드 5상태·친구(목록·받은 요청·찾기) × 320/360/390/430 × 라이트/다크 × 1/1.5/2배 = 168화면, 페이지 오류 0, 하트 미표시 0, 앰블럼 로드·비율 정상, 글자 이탈·겹침 0(남은 1건은 아래 기존 결함). 같은 픽스처를 HEAD로 빌드하면 하트 미표시 48건 + 클릭 후 소실 8건. 선물 상세: `assetSearchSheetBrowser` 80화면 PASS(아래 스크래치 보정으로 실행) — 라벨 모두 버튼 안, 320@2×만 `숏 / (Short)` 두 줄(CTAButton은 자르지 않고 줄바꿈하는 설계). 주문 화면 방향 선택 63개 폭×배율: 수정 전 9개 줄바꿈 → 수정 후 0개.
- **남은 위험·미검증:** 실기기(Android/iOS) 미실행 — 하트 색·앰블럼 선명도·큰 글꼴 배치는 RN-Web과 Node에서만 확인(RN-Web 글꼴 NanumGothic은 Roboto·SF보다 넓어 실기기가 더 여유 있을 것으로 예상, 미검증). 키보드와 글쓰기 하단 입력줄 충돌은 이번 변경과 무관해 RN-Web으로 확인하지 못함. **기존 결함(HEAD 동일, 범위 밖이라 미수정):** 글쓰기 하단 `종목 태그` 칩이 320폭·1.5배 이상에서 글자 상자가 칩 밖으로 나감(RN-Web에서 Text `minWidth: 0` 부재로 보임, 네이티브 Yoga는 말줄임 예상); `test/browser/tradingMocks.js`에 `useFocusEffect`가 없어 `tradingFixture` 기반 브라우저 스크립트(`assetSearchSheetBrowser` 등)가 `35fe1e57` 이후 빌드되지 않음 — 이번엔 `useFocusEffect`를 더한 임시 사본으로 실행했고 저장소 모의는 고치지 않음. **정책 질문:** U+200B(폭 없는 공백)·U+3164(한글 채움 문자)는 JS `trim()`이 지우지 않아 서버가 받아들이므로 앱도 같은 규칙으로 허용한다(보이지 않는 글 가능). 막으려면 서버 `parseCommunityText`부터 바꿔야 한다. 홈 카드에서 HOT ↔ 최신 전환은 홈 재진입 1분 경과·당겨서 새로고침·새 글/삭제 때만 일어난다(폴링 없음, 기존 정책).

## 2026-11-07 — 주식 지정가 0주 비율 안내 정확화 · 선물 퀘스트 양방향 문구 · 선물 상세 접근성 문구 (main, 미커밋)

- **기준/범위:** 시작 HEAD = `ac5f050d`(main, clean). frontend만 9개 파일: `OrderPanel`(0주 안내 분기 + 판정 함수 1개), 퀘스트 문구 3곳(`tradingGuideSteps`·`questGuideModel` 힌트·`questContent` 주제), `FuturesDetailScreen` 롱/숏 접근성 힌트, 테스트 3개 + 하네스 1줄(`inlineTradingHarness`의 `h.accountDetailState`). **무변경:** 비율 수량 계산(여유분 `max(0.2%, 실제 수수료율)` + 주식 지정가/LOC 정수 내림)·`최대 수량`·실시간 잔액 검사·견적·주문·예약금·체결·지갑·원장, 시장가 소수점·암호화폐 정책, 선물 엔진·레버리지·증거금·청산, 퀘스트 시작·진행·완료·보상 조건, backend·DB·API.
- **① 지정가 0주 안내(의도: "비율 자동 계산이 0주"와 "실제로 1주를 살 수 없음"을 혼동하지 않기):** 원인 = 11-06 (5)는 100% 비율로도 0주면 `…1주를 매수할 수 없어요`라고 단정했다. 그러나 비율은 여유분 최소 0.2%를 쓰고, 서버는 계정 수수료율(일반 기본 0.1%, 시즌은 시즌 값 — 화면이 읽는 `feePolicy.tradeFeeRate`와 같은 값)로 1주 예약액 = `round8(지정가) + round8(지정가×수수료율)`을 계산해 `사용 가능 < 예약액`일 때만 거절한다(`calculateLimitBuyReservation`, `buildLimitBuyQuotePreview`). 예: 지정가 182 USD·사용 가능 182.182 USD → 서버는 1주 접수, 비율 100% = 182.182 ÷ (182×1.002) → 0주 → 오안내. 수정 = 비율이 0주일 때(주식·매수·지정가/LOC) 1주 판정을 이미 있는 실시간 잔액 검사와 같은 계산(`orderPreview` 수량 1 + `exceedsAvailable`)으로 한다: 안 들어가면 기존 문구, 들어가면 `선택한 비율로는 1주를 계산할 수 없어요. 주식 지정가 주문은 1주 단위예요.`, 수수료율을 모르면(조회 중·실패·형식 오류) 같은 문구 + `수량을 직접 입력해 확인해 주세요.`(어느 쪽도 단정하지 않음). 그래서 "1주를 매수할 수 없어요"가 뜨는 경우 = 1을 직접 입력하면 `잔액이 부족합니다.`가 뜨는 경우와 정확히 같다(테스트로 고정). 비율 0%·미입력 무문구, 지정가·수량 변경 시 초기화는 기존 그대로.
- **② 선물 퀘스트 문구(의도: 일반 거래 정책 = 양방향, 퀘스트 고유 규칙 = 새 포지션 실습을 구분):** 조사 = 가이드는 퀘스트 방향의 `open` 명령만 실습으로 채택한다(같은 방향 추가 진입 = increase, 미채택). 서버는 모든 퀘스트 완료 전(첫 진행)에는 그 방향 포지션이 어느 종목에든 열려 있으면 새 open을 막고 increase도 막는다(`beginnerLearningPermissions`·`beginnerFuturesAction`); 다시하기는 10개 완료 후에만 열린다(전체 거래). 반대 방향 포지션은 어떤 경우에도 막지 않는다. 기존 힌트는 FuturesScreen이 보고하는 포지션(선택 방향 → 없으면 그 종목의 아무 포지션)이 반대 방향이어도 떠서 `One-way 정책은 그대로 적용돼요`라고 했다. 수정 = `선물 종목` 단계 본문 `같은 종목에서 롱과 숏 포지션을 각각 보유할 수 있어요. 같은 방향으로 추가 진입하면 기존 포지션에 합산돼요.`; 진입 전(1–4단계) 힌트는 보고된 포지션 방향(`positionDirection`, 이미 보고되던 값)이 퀘스트 방향일 때만 `이 종목에는 롱 포지션이 이미 있어요. 이 퀘스트는 새 포지션의 진입부터 종료까지 연습해야 해요.` + 첫 진행 `이 포지션을 먼저 전량 종료해 주세요.` / 다시하기 `이 포지션을 전량 종료하거나 다른 종목을 선택해 주세요.` 힌트는 안내일 뿐 `다음`·진행 판정에 쓰이지 않는다. 숏 퀘스트 주제 `One-way` → `롱·숏 각각 보유`(`topics`는 현재 화면에 렌더링되지 않음).
- **③ 선물 상세 접근성:** 롱/숏 힌트 `…신규 진입 주문을 엽니다.` → `롱(Long) 주문 화면을 엽니다.` / `숏(Short) 주문 화면을 엽니다.`(신규·추가 진입 모두 포괄). 이동·방향 파라미터 무변경.
- **검증:** frontend 전체 `npm test` **3,788/3,788 PASS·455 suites·skip 0**(직전 기록 3,767 + 신규 21), `npm run typecheck`·`npm run lint:accounts:check` PASS(퀘스트 파일은 게이트 밖이라 개별 eslint 0건). 신규·수정 테스트: `quantityRatio.test.ts` — 미국/국내 × 지정가/LOC에서 매수 불가 금액(25/50/75/100%·슬라이더·0%·지정가 변경 초기화 + 1 입력 시 `잔액이 부족합니다.` 일치), 실제 수수료 포함 1주 정확 경계·1e-8 부족, 1주 가능하나 25/50%는 0주, 일반 0.1%·시즌 0.3%·0% 수수료, 수수료 조회 중·실패·형식 오류 × 두 금액, 시장가 소수점, 암호화폐 금액 문구. `tradingQuests.test.ts` — 본문 문구·One-way 부재, 롱/숏 × 첫 진행/다시하기 × 1–4단계 힌트(없음·반대 방향 없음·같은 방향 있음·화면 방향 무관), `다음` 불변, 5단계 무힌트. `FuturesDetailScreen.test.ts` 힌트 기대값. **음성 대조:** 신규 테스트를 HEAD 코드에 돌리면 정확히 버그 케이스만 실패(비율 13개, 퀘스트 2개), 매수 불가·퀘스트 진행·완료 테스트는 양쪽 통과. **RN-Web(스크래치, Playwright):** A-2 주문 카드 7개 시나리오(국내 지정가/LOC·미국 지정가, 정확 경계·부족·수수료 0.3%·수수료 조회 실패) × 320/360/390 × 1/1.5/2x(+320 다크 2x) = 70화면, 문구 1개만 표시·비율 수량 빈칸 유지·잘림/겹침 0(검출기 음성 대조 통과). 실제 `QuestGuideOverlay`에 모델 출력을 넣은 고립 픽스처 288장(롱/숏 × 첫/다시 × 1단계 없음/반대/같은 방향·4단계 × 320/360/390 × 568/740 × 1/1.5/2x) 잘림·겹침 0, 접힌 카드의 숨은 줄은 모두 스크롤로 도달 가능.
- **남은 위험·미검증:** 실기기 미실행. B 상태에서 `최대 수량`은 기존 비율 용량이라 `-`(1주는 직접 입력해 주문 가능) — 비율·최대 수량 정책 동결 범위라 그대로 둠. 퀘스트 카드: 포지션이 없을 때 새 본문이 약 10자 길어 2x 글꼴 320×740·360×568에서 72장 중 4장이 HEAD보다 더 접힘·스크롤(잘림 아님, 카드 설계대로 스크롤), 반대 방향 포지션일 때는 스크롤 28→8장으로 개선. 첫 진행 중 다른 종목에 같은 방향 포지션이 있으면 힌트 대신 기존 버튼 잠금 문구(`진행 중인 롱 포지션을 전량 종료하면 새로 진입할 수 있어요.`)가 안내한다. 같은 종목에 롱·숏이 모두 있고 화면 방향이 반대쪽이면 힌트는 2단계(방향 선택)부터 보인다. backend 영문 레거시 메시지(`public-error-message.ts`의 one-way 2줄)는 앱이 코드별 한국어로 매핑해 표시되지 않아 범위 밖. `mapper.ts:134` 조사 오류도 범위 밖.

## 2026-11-06 (5) — 주식 지정가 1주 안내 · 본인 시즌 포트폴리오 · Whale 금테 · MY 티어명 · 선물 조건주문 문구/단방향 주석 (main, 미커밋)

- **기준/범위:** 시작 HEAD = `1b326268`(main, clean). backend: `readPortfolioAccess` 본인 예외 1줄 + 단위 테스트(신규 `friendship.policy.spec.ts`, `records.service.spec.ts`) + PG 통합 스크립트 3개 단언 + 계약 문서 2개. frontend: 주문 비율 안내, MY 티어 표시명, Whale 배경 파생본 2개(+생성 스크립트·`whale-rim.json`), 선물 조건주문 요약 문구, 선물 관련 주석. 주문 수량·수수료·예약금, 지갑·원장·체결·정산, 선물 엔진·레버리지·증거금, 랭킹 산정·보상, 친구 저장, DB 스키마·마이그레이션 무변경. 커밋·푸시·배포 없음(요청 없음).
- **① 주식 지정가 1주 안내(의도: 지정가 정수 수량 정책은 그대로 두고 안내만 명확히):** 원인 = `OrderPanel`의 비율 계산이 주식 지정가(LOC 포함)에서 `Math.floor`한 결과가 0이면 일반 문구 `계산된 수량이 너무 작습니다.`를 냄(정책상 정상 제한). 수정 = 같은 분기에서 **매수·주식·지정가/LOC이고 100%(= 화면의 `최대 수량`과 같은, 수수료 여유분 포함 용량)로도 1주 미만**일 때만 확정 문구 `지정가 주문은 1주 단위로 가능해요. 현재 주문 가능 금액으로는 1주를 매수할 수 없어요.` 100%로는 1주 이상 되지만 작은 비율이 0주인 경우·매도 LOC·암호화폐 금액 매수는 기존 문구. 0%는 기존처럼 입력 초기화, 비율을 쓰기 전에는 문구 없음, 가격을 바꾸면 사라짐. LOC도 지정가 주문이라 같은 문구(기존 LOC 정수 오류 문구도 '지정가'로 안내). 판정은 기존 용량 계산을 그대로 쓰므로 수수료 여유분(0.2%) 경계에서는 '1주 불가'로 안내할 수 있다(직접 1주 입력 시 실제 잔액 검사가 최종 판단, 기존과 같음).
- **② 본인 포트폴리오(의도: 본인 접근은 허용하되 타인 통제는 그대로) — 명시적 정책 변경:** 원인 = `readPortfolioAccess`에 본인 예외가 없어 수락된 친구 관계가 없으면 본인도 `not_friend`(계약 문서도 "no special bypass"였음). 수정 = 대상 사용자가 활성일 때 `viewerId === targetId`면 `available`. `viewerId`는 JWT의 `request.user.userId`이며 라우트 `:userId`가 아니다. 이 함수가 첫 판정과 금융 조회 후 재판정에 모두 쓰여 두 곳이 같은 규칙. 시즌 참가·숨김/제외·현재 활성 시즌·시즌 계정 활성·참가자↔계정 소유 재검증은 본인에게도 그대로(본인이 비공개여도 자기 것은 보이고, 비활성 본인은 `unavailable`). 응답은 기존 친구 투영 그대로(새 필드·새 API·새 집계 없음). 앱 코드는 무변경: 서버가 `available`일 때만 표시하고 구 서버의 `not_friend`를 바꾸지 않으며, 로그아웃/로그인은 쿼리 캐시 전체 삭제, 요약 쿼리는 `gcTime 0`·조회 중 숨김(기존). 배포 순서 무관(구 앱도 새 서버의 `available`을 그대로 표시). 문서: `friends-api-contract.md`, `records-api-contract.md`.
- **③ Whale 금테(의도: 디자인 정체성은 유지하고 금테만 미세 조정):** 조사 = 금테는 PNG에 그려져 있다(Light 약 9.4–10.0 source px, Dark 약 5.9–6.6; 다른 티어 약 2px → 358dp 카드에서 Light 약 4.2dp). `TierCardBackground` 분할값을 바꾸면 금테 바깥 선이 잘리거나 모서리가 끊긴다. 그래서 원본 2개는 그대로 두고(manifest 해시 불변) 금테만 원래 두께의 75%로 그린 파생본 `06_Whale_{Light,Dark}_thin-rim.png`를 표시한다. `frontend/scripts/prepare-whale-tier-rim.cjs`가 원본에서 바깥 윤곽(변별 inset, 모서리별 반지름 35.6–39.2px)과 두께를 측정하고, 금테 픽셀만 법선(직선 변)·반지름(모서리) 방향으로 원본에서 다시 샘플링한다 → 금속 단면(바깥 선·밝은 띠·안쪽 선)·바깥 윤곽·모서리 곡선 유지, 안쪽 16px 배경 띠가 폭 차이를 흡수, 그 밖의 픽셀(패싯·광택·여백)은 원본과 동일. 크기가 같아 카드 비율·분할·확장 규칙·글자/엠블럼 위치·애니메이션 무변경. 측정: 두께 비 0.76–0.80(경계 임계값 측정 특성상 0.75보다 약간 크게 측정), 윤곽 이동 ≤0.08px, 반지름 변화 ≤0.17px. 기록 `whale-rim.json`, 상세 `frontend/docs/home-tier-card.md`. 사용처는 `TIER_BACKGROUNDS` 하나 → `TierCard` → `StandingCard`(랭킹 내 순위·유저 시즌 요약·내 뱃지/시즌 최종 결과). 홈은 지금 배경 없이 엠블럼만 써서 영향 없음. 다른 티어 파일·코드 무변경. 다시 조정하려면 `RIM.scale`만 바꿔 스크립트를 재실행(항상 원본에서 파생).
- **④ MY 티어명(의도: 랭킹 내부 코드와 사용자 표시명 분리):** 원인 = `MyScreen`이 `getRankingTier`의 코드값(`master`)을 그대로 출력. 수정 = `tierPresentation.ts`에 `getHomeTierName`(같은 표, `getHomeTier` 재사용; MY 하네스에 AppearanceProvider가 없어 `useAppearance`는 쓰지 않음) → `현재 등급 Whale`/`Silver`…, 모르는 코드·순위 없음은 기존처럼 `-`. 진행/정산 시즌의 daily/final 선택, 일반 계정 문구, 순위·참여 시즌 수 무변경. DB 값·랭킹 산정·티어 경계 무변경.
- **⑤ 선물 조건주문 문구(의도: 주문 방식은 그대로, 설명만 양방향 정책에 맞춤):** `…로 새 포지션에 진입합니다` → 시장가 `선물 Last가 $110 이상이 되면 롱(Long) 시장가 진입을 시도합니다.`, 지정가 `선물 Last가 $110 이상이 되면 $111로 롱(Long) 지정가 주문을 접수합니다.`(지정가 입력 전에는 가격 생략). '시도' = 담보는 실행 때 확인, '접수' = 발동 후 지정가는 체결이 아니라 접수. 신규 진입·같은 방향 추가 진입을 모두 포괄. 기존 조사 오류(`이상가 되면`)도 `이상이`/`이하가`로 바로잡음. 발동 기준·체결·합산·레버리지·증거금 무변경.
- **⑥ 단방향 주석 정리(동작 무변경, 주석만):** `orderMethods.ts`의 겹친 JSDoc 2개 → 1개(종목별 롱/숏 독립 보유, 방향당 포지션 1개로 통합, 지정가·조건주문은 체결 때 open/add 결정, 레버리지 변경 = 사용자 승인 + 서버 검증, 증거금 모드 = 포지션 수명 동안 고정). 같은 내용으로 `futures/api.ts` 조건주문 타입, `FuturesConditionalEntryForm`, `FuturesDetailScreen`(one-way 문장), `FuturesLeverageSelect`("열린 포지션 레버리지는 고정" → 승인 후 변경), `FuturesMarginModeField`.
- **검증:** frontend `npm run check` PASS(lint accounts·guides, typecheck, **3,767/3,767 tests·455 suites, skip 0**). 신규·수정 테스트: `quantityRatio.test.ts`(+5: 미국 지정가·국내 지정가·국내 LOC에서 25/50/75/100%·슬라이더 → 확정 문구, 0%·조작 전에는 문구 없음, 가격 변경 시 해제 후 정수 수량; 100%로 1주 이상이면 일반 문구; 시장가 소수점 0.141859 유지), `ranking.test.ts`(MY `현재 등급` 줄 = Silver/Whale/Diamond, 모르는 코드·순위 없음 `-`, API 코드 미노출), `userSummaryFriend.test.ts`(+1: 본인은 서버가 승인한 포트폴리오만 표시, 구 서버의 `not_friend`는 그대로 잠금), `FuturesConditionalEntry.test.ts`(방향×실행 4가지 문구 전문 일치, 지정가 입력 전/후), `tierAssets.test.ts`(원본 12개 해시, Whale 파생본 매핑·해시, 스크립트 재생성 픽셀 동일, 두께 비·윤곽·곡선, 띠 밖 픽셀 변경 0). 변이 검사: LOC 제외·문구 원복·100% 조건 제거를 각각 검출. backend: 운영 typecheck PASS, 변경 파일 ESLint 0(`records.service.spec.ts`는 HEAD와 같은 기존 10건만), `src/friends`+`src/records` 92 PASS(신규 13: 정책 4 + 본인 허용·타인 불가·본인 게이트 7종), 본인 예외 제거 변이 시 5건 실패. 로컬 PG16 실DB + 실제 `AccessTokenGuard` HTTP `friends-integration` 104 단언 PASS(신규 3: 토큰 본인은 비공개여도 열람, 다른 뷰어는 `not_friend`, 본인 숨김 참가는 `unavailable`), 변이 시 'owner reads own portfolio' 실패. RN-Web 브라우저: `rankingTierBrowser` 320/390 × 1·2배 × Light/Dark PASS(224 레이아웃/896 행, 내 순위 글자 대비 576장 최저 5.21:1), HEAD 빌드와 카드 크기 동일(358×225/223, 288×513), `userSummaryBrowser` 312 화면 PASS, DPR 3 캡처에서 금테 두께 Light 11→8·Dark 7→5 device px. 주문 화면 1주 문구는 임시 스크립트(저장소 미포함, `stockOrderBrowser`의 잘림·겹침 검사 재사용)로 48 화면(미국/국내 × 320–430 × Light/Dark × 1–2배) 잘림·겹침 0.
- **남은 위험·미검증:** 실기기(Android/iOS) 미실행 — Whale 금테 체감 두께, MY·주문 문구는 RN-Web/Node에서만 확인. **사전 결함(HEAD 동일, 미수정):** RN-Web에서 Whale Light 390dp처럼 측면 확장 띠 높이가 약 0.016dp일 때 하단 모서리 띠 시작선에 1 device px 밝은 선이 금테를 가로지르고, 360dp처럼 확장 띠가 있을 때 그 시작점에서 오른쪽 금테가 1 device px 어긋난다(Chromium이 아주 얇은 SVG 조각을 자르는 방식 때문으로 보이며, 네이티브는 레이아웃 반올림으로 1px 뷰포트가 되어 생기지 않을 것으로 분석 — 미검증). 공용 렌더러라 이번 범위에서 고치지 않았다. **범위 밖이라 남긴 단방향/표현 문구:** `features/quest/tradingGuideSteps.ts:21`("같은 종목은 One-way 방식이에요. 반대 포지션이 열려 있다면 먼저 종료해야 해요." — 현재 정책과 다름), `questGuideModel.ts:380`("One-way 정책은 그대로 적용돼요."), `questContent.ts:65` 학습 주제 'One-way', 선물 상세 롱/숏 접근성 힌트 "…신규 진입 주문을 엽니다", 현물 지정가 안내 `mapper.ts:134`의 매도 쪽 조사 오류("지정가 이상가 되면"). 초보 퀘스트 문구는 퀘스트 실습 규칙과 함께 제품 결정이 필요하다.

## 2026-11-06 (4) — 현물 매도 주문별 실현손익 저장 · 주문 내역 표시 (main, 미커밋)

- **기준/범위:** 시작 HEAD = `9e63b259`(main, clean). backend: `orders.realized_pnl` nullable 컬럼 1개(마이그레이션 `20261106180000_add_order_realized_pnl`) + 매도 체결 2경로에서 저장 + 주문 내역 조회 응답 + 계약 문서(`orders-api-contract.md` 「Per-order realized PnL」, account orders·records 계약, docs README). frontend: 현물 거래 내역의 매도 행. 손익·평균단가·수수료·환율·반올림 산식, 지갑/원장/정산, 주문 체결 알고리즘, 선물, 거래 완료·수익 공유 집계 무변경. 커밋·푸시·배포 없음(요청 없음).
- **조사 결과:** 현물 매도를 체결하는 코드는 두 곳뿐이다(`order_sell` 원장 작성처 전수 확인). ① 시장가 `OrdersService.executeSellOrderInTransaction`(신규 생성+즉시 체결, 레거시 execute, ERS 부분 체결 공통): `round(net − round(평균단가×체결수량))`. ② 지정가 경로 A/B·LOC `LimitOrderExecutionService.fillLimitOrder → settleSellPosition`: `round(net − 평균단가×수량)`. 조건 SELL·독립 손절/익절·OCO 청산은 `createOrderForTradingAccount`로 일반 시장가/지정가 주문을 만들어 이 두 경로로 체결된다. 두 경로 모두 결과를 `positions.realized_pnl(_krw)` 누적에만 더하고 주문에는 남기지 않았다(지시서 가설과 일치). `rejected` 주문을 쓰는 경로는 현재 없다.
- **구현:** 시장가는 이미 계산한 `realizedPnlDelta`를 `finalizeExecutedOrder`의 `status: submitted` 가드 updateMany(주문을 executed로 바꾸는 바로 그 문장)에, 지정가/LOC는 `settleSellPosition`이 포지션 SQL에 넘긴 문자열 그대로를 상태 전환 updateMany에 함께 쓴다. 새 계산 없음, 매수는 쓰지 않음(NULL). 정산 통화 기준(KRW 주문 = KRW, USD 주문 = USD), 주문별 KRW 값은 두지 않음(KRW 정책은 포지션에만).
- **의도·설계 이유:** 과거 평균원가를 재구성하지 않고, 체결 순간 엔진이 확정한 값을 그대로 보존하기 위함. 별도 테이블이 아니라 `orders` 컬럼인 이유: 값이 주문 1건의 체결 결과(1:1)이고, 주문을 executed로 바꾸는 같은 문장에 써야 원자성과 1회 기록이 추가 장치 없이 보장되며, 조회도 기존 주문 내역 select에 한 필드만 더하면 된다(별도 테이블은 쓰기 경로·정합성 검사·계정 삭제/초기화 경로가 늘어난다).
- **데이터 정책:** NULL = 기록 없음(매수, 미체결·취소·LOC 미체결/만료, 컬럼 이전의 매도). 실제 손익 0 = `0.00000000`. 백필 없음 — 과거 매도는 계속 NULL이고 앱은 `실현손익 확인 불가`로 보여 준다(추정하지 않음). 저장값이 주문별 손익의 최종 권위이며, 앱은 재계산하지 않고 포지션 누적값을 주문 값으로 쓰지 않는다.
- **API:** 주문 내역 조회 행에 `realizedPnl: string | null`(계좌별 목록·상세, 레거시 `/orders` 목록·상세, `/records/me/seasons/:id/orders`, `/records` 주문 섹션). 견적·생성·execute·취소·설정 변경 응답과 저장된 최초 응답(`responsePayloadJson`)·재생은 키가 없고 바이트 그대로(프레젠터는 select한 호출에서만 키를 출력 — `revision`과 같은 관례).
- **앱:** 매도 체결 행 = 수량·체결가·수수료·**실현손익**(기존 수령액 자리, 굵게; 부호+단위, KRW 정수·USD 2자리, 수익/손실 색, 0 또는 0으로 보이는 값은 중립색). 값이 없으면(NULL·구 서버) `실현손익 확인 불가` + `주문별 손익 기록 전 거래예요` — 0원으로 표시하지 않는다. 매수 총액·미체결 예약 표기·부분 체결·필터·페이지·거래 완료/공유 무변경. 320px에서 금액 칸이 이름 아래로 줄바꿈되면 오른쪽 끝에 붙도록 `marginLeft: 'auto'`(줄바꿈되지 않는 행은 그대로).
- **마이그레이션·배포:** `ADD COLUMN "realized_pnl" DECIMAL(24,8)` 한 문장(기본값·인덱스·CHECK·백필 없음; PG11+ 카탈로그 변경만 — 로컬 측정 0 ms, relfilenode 불변 = 재작성 없음)을 `lock_timeout 5s`로 감쌌다. 긴 트랜잭션이 orders 잠금을 쥐고 있으면 ALTER가 5초 안에 포기하고(뒤에 줄 선 조회는 그동안만 대기: 측정 4.3초) 빌드가 실패해 이전 배포가 계속 서비스한다. 이때 Prisma는 마이그레이션을 실패로 기록해 다음 배포가 P3009로 멈춘다 → 운영 DB에 컬럼이 없음을 확인한 뒤 `prisma migrate resolve --rolled-back 20261106180000_add_order_realized_pnl`, 긴 배치/시즌 정산이 없는 시간에 재배포(로컬에서 이 절차 그대로 재현). 순서: 마이그레이션(Render 빌드) → 백엔드 → 앱. 이전 백엔드는 컬럼을 읽지도 쓰지도 않아 새 스키마에서 정상 동작하고, 전환 구간에 이전 백엔드가 체결한 매도만 NULL(=확인 불가; 금전·포지션·원장 영향 없음 → 체결 중단 불필요, 백필 안 함). 구 앱 + 신 서버: 새 키 무시. 신 앱 + 구 서버: 확인 불가(0 아님). main 푸시 = Render 자동 배포·운영 마이그레이션이므로 운영 적용은 별도 승인 필요.
- **검증(로컬 PG16 + Redis 7, env 파일 없는 복사본):** backend 운영 typecheck PASS, 단위 5,887 PASS(실패 1 = `auth-email.service.spec` 로컬 `express` 미설치, 기존·CI 통과), e2e 463/463, load-harness 113/113, 진단 게이트 backend/frontend PASS, 재생성한 Prisma 산출물 안정(새 필드만 diff). 신규 PG 러너 `sell-order-realized-pnl-integration.ts`(18개 검증: 시장가 KRW 두 가격 매수 후 부분 매도·재매수 후 손실·전량, USD crypto, 지정가 A/B, 취소/미체결 NULL, 정확히 0, 재생·already-executed 무변경, 동시 매도 1건만 체결·기록, 체결 후속 쓰기 실패/손익 쓰기 자체 실패 시 시장가·지정가 전부 롤백(주입 지점 오류임을 확인), 실패 후 같은 키 재시도 1회 기록, 6개 조회 응답, 컬럼 이전 행 null, Σ주문 손익 = 포지션 누적(KRW 포함), 컬럼 형태) PASS; 변이 4종(시장가 저장 제거·지정가 저장 제거·KRW 저장·다른 값 저장) 모두 검출. 기존 러너 보강: 조건 SELL 러너 `invariants()`(48회 호출)에 주문 손익 불변식 → 73/73, ERS 부분 체결(market-execution) PASS, 일반 계좌 초기화 전/후 매도(reset) PASS. CI limit-order 33개 단일 DB 1회: 21 PASS + futures-risk `FUTURES_INSTRUMENT_UNVERIFIED`(WSL 시계 후퇴 -2초/30초 측정) 뒤 P2002 (market, symbol) 연쇄 11개 → 실패 12개를 각각 새 DB에서 단독 재실행 10/12 PASS, 남은 2개는 작업본/HEAD 교차 3회씩: futures F1 작업본 1/3·HEAD 2/3(같은 시계 신호), conditional 3/3·3/3. CI core-account 30개 1회: 29 PASS, general-performance-hardening `trading_accounts_closed_after_opened_check`(시계) → 새 DB 단독 작업본 2/2·HEAD 2/2. 업그레이드 검증: 이전 head DB의 기존 주문 값 해시 동일·전부 NULL·status clean·drift 없음. frontend `npm run check`: lint(accounts·guides)·typecheck PASS, 테스트 3,759/3,760(PG 묶음과 동시 실행 중 `OrderFillNotifier` 백그라운드 복귀 타이밍 1건 — 단독 작업본 3/3·HEAD 3/3 PASS) → 부하 없이 재실행 3,760/3,760 PASS(이전 3,752 + 신규 8). 브라우저(RN-Web) `recordBrowser.cjs` history 96개 레이아웃 PASS(문구·색·0 중립·확인 불가·총액/수령액 없음). 현실적인 큰 값(−987,654,322원) 48개 레이아웃 잘림 0.
- **남은 위험·미실행:** 실기기(Android/iOS) 표시 미확인. 16자리 가짜 금액(`long` 픽스처)은 RN-Web에서 320–390px×1.5–2배 잘림(HEAD도 같은 16개 레이아웃에서 총액/수령액이 잘림 — 웹의 끊을 수 없는 숫자 최소 폭) + 새 줄은 부호·`원`만큼 길어 430px×2배 4개 레이아웃이 추가로 잘림(실제 금액 범위에서는 발생 안 함, 네이티브는 긴 단어를 줄바꿈). 2배 글꼴에서 줄바꿈된 줄은 금액 칸 안에서 왼쪽 정렬(기존 `체결가 … KRW`와 같은 동작). 로컬 단일 DB CI 목록은 WSL 시계 후퇴로 연쇄 실패하므로 CI에서 최종 확인 필요. `recordBrowser.cjs`의 금융 색 상수는 10-12 팔레트 변경 이후 낡아 있어 이번에 갱신(같은 낡은 상수가 homeDiscovery/profileFinancial/wallet 브라우저 스크립트에 남아 있음, 미수정). 운영 DB 적용·배포 NOT_RUN.

## 2026-11-06 (3) — 모바일 사용성 개선 · 잠재 결함 선제 감사: Android 뒤로가기 · 화면 전환 잔상 · 마켓 터치 · iOS 상단 겹침 + 감사 결함 수정 (main, 미커밋)

- **기준/범위:** 시작 HEAD = `35fe1e57`(main, clean, 기준 테스트 3,703/3,703 PASS). 변경은 `frontend/`와 이 문서뿐(네이티브는 `android/.../MainActivity.kt` 1개). backend·DB·마이그레이션·주문/체결/정산·원장·손익/수수료 산식·시즌/랭킹·선물 위험관리·시세 정확성 정책 무변경. 사용자 영상은 첨부되지 않아(첨부 폴더 비어 있음) 증상 설명과 코드로 추적했다. 실기기·에뮬레이터·시뮬레이터 검증은 전부 미실행(기기·adb·Xcode 없음).
- **① Android 뒤로가기 → 앱 이탈 — 원인 확정(네이티브):** RN 0.83.6 `ReactActivity`는 targetSdk 36에서 Back을 `OnBackPressedCallback`으로 JS에 넘기는데, JS가 처리하지 못한 Back(홈에서 뒤로)의 기본 동작 `invokeDefaultOnBackPressed()`가 그 콜백을 끄고 **다시 켜지 않는다**. Android 12+는 루트 액티비티를 종료하지 않고 백그라운드로만 보내므로, 앱을 다시 열면 같은 액티비티에서 콜백이 꺼진 채라 **이후 모든 Back이 JS를 거치지 않고 앱을 떠난다**(Android 16 기기 = 예측 뒤로 경로; 13~15·12 이하는 레거시 경로라 영향 없음 — "간헐적"의 이유). 수정: `MainActivity`가 RN 것보다 나중에(=먼저 물어보는) 등록하는 자기 콜백을 두고, 기본 동작이 도는 동안만 끈다(`finally`로 재활성화). Android 11 이하 `moveTaskToBack` 경로 유지. 검증: RN 0.83.6 `ReactActivity`·AndroidX 디스패처 의미를 그대로 옮긴 JVM 스텁으로 HEAD/수정본 `MainActivity.kt`를 kotlinc 2.1로 컴파일·실행 — HEAD는 "한 번 나갔다 온 뒤 Back → 시스템 기본(앱 이탈)"을 재현, 수정본은 JS로 전달. 소스 계약 테스트(`androidBackCallback.test.ts`)는 RN 쪽 원인 코드도 고정해 RN이 고치면 알린다. **새 EAS 빌드 필요**(JS 번들만으로는 반영 안 됨).
- **① 뒤로가기 정책(JS):** 우선순위 = 열린 시트/Modal 닫기(시트 BackHandler·Modal `onRequestClose`가 먼저) → 스택 pop → 탭 간 상세는 진입 탭 복귀(`returnTab` 유지) → 탭 첫 화면은 **방문한 탭 순서**(`backBehavior: 'history'`) → 이전 탭이 없으면 홈(`tabBackPolicy.ts`: 홈만 남긴 이력으로 이동, 루프 없음) → 홈(또는 로그인 등 첫 화면)에서 앱을 떠나는 Back은 **2초 안에 한 번 더**(`AndroidExitConfirm` + 토스트 "뒤로 가기를 한 번 더 하면 앱이 종료됩니다.", 두 번째는 시스템 기본 동작 = 백그라운드 이동, 프로세스 강제 종료 없음). iOS 무변경. 탭 간 상세에서 돌아올 때는 탭 자체의 Back으로 돌아가 마켓 방문 기록을 남기지 않는다(홈 → 보유 종목 상세 → 뒤로 → 홈 → 뒤로 = 종료 확인, 마켓 목록이 끼지 않음). 퀘스트 이동 제한은 합성 라우터에서 그대로 적용(`mainTabsRouter` = 홈 단계 → `questNavigationRouter`). 같은 계열 결함 수정: React Navigation 7의 `navigate`는 현재 화면이 아니면 **새로 push**하므로 홈/포트폴리오/지갑/게스트 홈의 "마켓으로" 링크가 주문 화면 위에 두 번째 마켓 목록을 쌓았다 → `pop: true`; 푸시·친구 배너·퀘스트가 루트 화면(거래 내역·차트) 위에서 `navigate('MainTabs')`하면 **MainTabs 전체가 하나 더** 쌓였다(퀘스트 command sink 교체 위험) → `{ pop: true }`; 랭킹 "친구 찾기"는 MY 미방문 시 친구 화면만 남아 → `initial: false`.
- **② 버튼·화면 전환 잔상 — 근거 확인된 원인 수정:** bottom-tabs v7의 `fade`는 이전 탭과 새 탭을 **동시에 반투명으로** 190ms 그리고(이전 화면이 겹쳐 보임), 새 탭 첫 마운트가 UI 스레드를 멈추면 그 혼합 프레임이 그대로 남으며, 애니메이션이 있으면 포커스 탭 왼쪽의 탭들은 detach되지 않고 아래에 붙어 있다(라이브러리 코드 확인: activityState 보간이 progress −1에서 1). → **휴대폰은 탭 즉시 전환**(iOS·Android 기본 탭바와 같음), 웹만 기존 fade. 스택 push/pop(`simple_push`/`ios_from_right`)·터치 잉크·Reduced Motion은 그대로(애니메이션 일괄 제거 아님). 잉크·스택 쪽은 10-20 감사 이후 새 결함 근거 없음(변경 없음). 실기기 체감 미검증.
- **③ 마켓 터치 불능 — 코드상 실패 경로 3개 수정(재현은 미검증):** (a) **시트가 다른 화면 위에 남음**: 시트 레이어(`ScreenSheetHost`)는 모든 탭 위에 있어, 화면이 시트를 연 채 배너·푸시·퀘스트로 다른 탭/화면으로 이동하면 dim이 새 화면의 터치를 모두 막고 시트의 BackHandler가 다음 Back을 가져갔다. → `SheetPortal`이 소유 화면 포커스(`useOwnerScreenFocused`, 화면 밖이면 항상 true)를 시트에 전달, `InlineBottomSheet`는 가려진 동안 **마운트 유지(폼·진행 중 명령 상태 보존)·`display:none`·터치 없음·Back 리스너 해제**, 돌아오면 다시 보임. RN Modal 시트(`BottomSheetBackdrop`, 종목 선택 `OrderAssetSheet`)도 가려지면 숨김(별도 창이라 앱 전체를 막을 수 있음). (b) **시세 1건마다 마켓 화면 전체 리렌더, 숨겨져도 계속**: 상세·다른 탭에 가려진 목록도 틱마다 다시 그려 JS 스레드를 점유. → `useMarketTickers({ visible, diagnostics })`: 가려진 동안 **구독은 유지·렌더 중지**(돌아오면 최신 수락 시세 즉시 + 시계 기준 stale 재판정), 보이는 동안 **프레임당 최대 1회**(store가 항상 최신값을 가지므로 손실 없음), 소켓 runtime 변화는 관리자 진단에서만 렌더. 시세 수락/stale 정책 무변경. (c) **백그라운드 복귀 후 시세 동결**: 재연결이 저장된(만료) 토큰을 써 1008/UNAUTHORIZED → `auth_failed`가 영구였다 → 거부된 토큰이면 **한 번만** 갱신 토큰으로 재연결(`renewToken`, 구독 ACK 전까지 재요청 없음 = 루프 없음), HTTP 갱신 성공 시에도 `auth_failed` 소켓 재연결.
- **④ iPhone 상태 표시줄과 뒤로가기 겹침 — 코드로 확인된 경로 1개 수정:** 전체 화면 차트(`AssetChart`·`FuturesChart`, `fullScreenModal`)의 safe-area-context `SafeAreaView`는 iOS에서 모달이 앱 provider 뷰 밖이라 자기 inset을 창 진입 시점에 **한 번만** 읽고(Fabric 구현에 `safeAreaInsetsDidChange` 없음) 갱신되지 않는다 → 상단 `←`가 상태 표시줄 아래로 갈 수 있음. → 차트 화면마다 자체 `SafeAreaProvider`(provider는 safe area 변경을 통지). 나머지 뒤로가기 버튼은 모두 네이티브 헤더가 inset을 담당하며 코드상 결함을 찾지 못했다(고정 상단 padding 추가 안 함). 영상이 없어 실제 화면을 특정하지 못했고 iOS 빌드·시뮬레이터가 없어 **미검증**. 참고(미변경): MY › 전적(중첩 `RecordStack` 첫 화면)은 UIKit 특성상 iOS 네이티브 뒤로 버튼이 없을 수 있음 — 기기 확인 필요.
- **감사(독립 4영역 병렬 검토 → 직접 검증 후 수정):** ① **일시적 refresh 실패 = 강제 로그아웃(P1)**: `/auth/refresh`의 오프라인·타임아웃·429·5xx도 세션 만료로 처리해 토큰·캐시를 지우고 로그인으로 보냈다(백엔드는 한 트랜잭션에서 회전하므로 저장 토큰은 유효). → 400/401/403(서버 판정)만 만료, 그 외는 요청만 네트워크/서버 오류로 실패하고 세션 유지, 다음 요청이 다시 갱신. ② **선물 지정가/조건 진입 중 2초 폴링 1회 실패 → 화면 잠김 고착(P1)**: 폼이 오류 화면으로 언마운트되면 `onBusy(false)`가 영영 안 불려 포지션 종료·TP/SL 버튼까지 막혔다 → 진행 중이면 결과가 나올 때 해제, 아니면 언마운트 시 해제(서버가 방향당 대기 진입 1건만 허용 — 중복 불가 확인). ③ **레버리지 변경 확인 후 다른 명령 전송(P1)**: "변경하고 주문"이 확인 당시가 아닌 현재 화면 값으로 명령을 다시 만들어, 시트가 열린 사이 포지션이 닫히면 **새 포지션 진입**, 가격이 움직이면 다른 수량을 보냈다 → 확인한 수량으로 전송, 포지션이 바뀌었으면 보내지 않고 시트에 사유. ④ **견적 만료를 휴대폰 시계로 판정(P1)**: 시계가 15초 이상 빠르면 모든 현물 주문이 "견적 만료"로 전송 전 거부 → 서버 `quoteAt` + 요청 이후 경과 시간으로 판정(`quoteServerNow`). ⑤ **현물 차트가 마감 캔들을 잃음(P1)**: 기준 캔들은 한 번 읽고 소켓은 진행 중 봉만 보내, 봉이 바뀔 때마다 마감된 봉이 읽을 때의 부분값으로 되돌아가거나 사라졌다 → 다음 봉 시작 시 마감 봉의 마지막 실시간 값을 캐시 기준에 반영(그 사이 기준을 다시 읽었으면 서버 값 우선), 병합은 메모. ⑥ 로그인 응답으로 채운 `me`가 1분간 신선 취급(프로필 사진 등 없음) → 즉시 stale(`updatedAt: 0`). ⑦ 선물 화면 1초 시계·랭킹 60초 폴링을 화면 포커스에서만. ⑧ 마켓 행·검색 진입·검색 시장 칩에 role/선택 상태.
- **미수정·별도 작업 권장(근거와 함께 보고):** 결과 불명 주문의 같은 키 재시도가 폼 재마운트(화면 재진입·매수/매도 전환·종목 변경)·이체 시트 닫기로 사라져 새 키로 재주문 가능(P1, 상위 상태로 attempt 이동 필요); TP/SL 권한 조회 실패 시 매수 무응답(P2); 로그아웃 시 푸시 토큰 해제 실패 후 게스트 진입하면 재시도 안 됨(이전 사용자 알림 수신, P1·개인정보); 무토큰 콜드스타트 401로 입력 중인 로그인/가입 폼 초기화(P2); 시즌 참가/일반 계좌 개설 완료 직후 세션 만료 시 홈으로 이동(P2); 계좌 전환 중 발동·체결 이벤트 커서 선행(P2); 구독 ACK 감시·재전송 없음(기존 메모 `ws-subscribe-open-race`, P1 위험); React Query `onlineManager`/`focusManager` RN 미연결(재연결 후 자동 재조회 없음 — NetInfo 네이티브 의존성·새 빌드 필요); 주문 화면 호가 stale 시계 250ms 리렌더(임계 시점 타이머로 대체 권장, 타이머 테스트 갱신 필요); 백그라운드 중 소켓 유지(Android); 시트·배너 스크린리더 모달/자동 닫힘; 검색 오류 시 입력란 사라짐; 업데이트 시트 z-order; uncertain 레버리지 추가 재시도가 `fromLeverage` 없이 새 키(기존 동작, 위 재시도 문제와 함께); RankingScreen `useMemo` deps·`sharedRealtimeSocket` 캐스트 lint 부채(게이트 밖, 미변경).
- **검증:** frontend `npm run typecheck`·`lint:accounts:check`(새 모듈 7개 범위 추가)·`lint:guides:check` PASS. 전체 `npm test` **3,752/3,752 PASS**(453 suites, skip 0; 기준 HEAD 3,703/444) — 1차 전체 실행의 실패 3건은 의도한 호출 형태(`pop: true`·`initial: false`·견적 서버 시계)를 고정한 기존 테스트로, 기대값만 갱신 후 재실행 통과. 신규/갱신 테스트: 실제 `@react-navigation/core` 라우터로 탭 이력·홈 폴백·루프 없음·탭 간 상세 복귀·마켓 링크 중복·친구 initial·MainTabs 중복·퀘스트 보류(`tabBackPolicy.test.ts`, 원인 재현 포함), 종료 확인 핸들러·Android 전용 등록·해제, `MainActivity` 계약, 시트 소유 화면 포커스(실제 host 렌더: 가려지면 숨김·터치 없음·Back 해제·상태 유지), Modal 숨김, 시세 훅(버스트 1회 렌더·숨김 중 무렌더·복귀 시 최신값·진단만 runtime 렌더·언마운트 정리), refresh 판정(오프라인/타임아웃/503/429 유지, 400/401/403 만료, 변이 테스트), 소켓 토큰 갱신(성공·없음·루프 없음·ACK 후 재허용)·`renewAccessToken`, 선물 잠금 고착·확인 후 포지션 변경, 견적 시계, 캔들 마감 반영. 변이 확인: HEAD 코드로 되돌리면 시세 훅 4/4, 시트 포커스, 선물 잠금, 레버리지 확인, 캔들, refresh 테스트가 각각 실패. 기존 테스트는 의도한 변경(탭 전환 none, `pop: true`, `{ pop: true }` 인자, 소켓 라우터 배선)만 기대값 갱신.
- **남은 위험·배포:** 실기기 NOT_RUN 전부(Android 16 Back·제스처 Back·종료 토스트, 탭 즉시 전환 체감, 시트 숨김/복귀, iOS 차트 상단, 백그라운드 복귀 후 시세 재개). `MainActivity` 변경 때문에 **새 EAS 빌드 필수**. 커밋·푸시·배포 없음(요청 없음) — 커밋 시 frontend 전용이므로 `[skip render]`.

## 2026-11-06 (2) — 주문 완료 공유하기 · 주문으로 돌아가기 · 선물 거래 내역 포지션 진입/종료 · 현물 내역 금액 표시 · 초보모드 버튼 · 선물 상세 롱/숏 (main, 미커밋)

- **기준/범위:** 시작 HEAD = `a9a6db3f`(main, clean). backend 읽기 전용 보완 3건(완료 거래 `lastSellOrderId`, `GET …/futures/position-history`, 선물 체결 푸시 `futuresView: exits`) + 계약 문서·단위/PG 통합 테스트·CI 플래그, frontend 6건. DB 스키마·마이그레이션·주문/체결/정산·손익/수수료 산식·지갑/원장/증거금·강제청산/시즌 정산 엔진 무변경. 커밋·푸시·배포 없음(요청 없음). **배포 순서: 백엔드 먼저** — 구 서버면 선물 거래 내역은 "기록을 불러오지 못했습니다"(404), 주문 완료 공유하기는 "확인하지 못했어요"로 비활성(추측 공유 없음).
- **조사 결과(변경 전):** 현물 매도 1건의 실현손익은 체결 순간 `round(net − round(avgCost×qty))`(지정가 경로는 `round(net − avgCost×qty)`)로 계산돼 `positions.realized_pnl`(계좌·종목 누적)에 더해질 뿐, 주문·원장·스냅샷 어디에도 주문별 값이나 체결 시점 평균원가가 남지 않는다. 완료 거래(현물) 항목은 종목 키(`spot:<assetId>`)만 있어 어느 매도가 완료시켰는지 알 수 없었다. 선물 기록 API는 executions/liquidations 두 개의 offset 목록이라 진입/종료로 나누려면 클라이언트 필터·병합이 필요했다(페이지 누락·중복 위험). 푸시는 모든 선물 체결에 `futuresView: executions`.
- **① 매도 완료 → 공유하기(의도: 기존 수익 공유 카드를, 이 매도가 실제로 완료시킨 거래일 때만 연다):** 백엔드 완료 거래 현물 항목에 `lastSellOrderId`(에포크 안 마지막 체결 매도; 같은 시각 매도 2건이면 null). 앱: 체결된(재조회 포함) 매도 결과에만 `공유하기`(매수·미체결 지정가/LOC 등록·계좌 없음은 없음). 결과가 보이면 그 계좌의 완료 거래+해당 종목 보유를 1회 조회(주문별 쿼리 키 → 이전 목록 재사용 없음), 같은 계좌·종목 항목의 `lastSellOrderId`가 이 주문 ID일 때만 활성 → 기존 `TradeShareSheet`(카드·수익금액/수익률·인스타/카카오/텔레그램/더보기·이미지 저장 그대로). 아니면 비활성+사유(보유 남음 / 이 매도로 완료된 거래 확인 불가 → 거래 완료 탭 안내), 조회 실패는 다시 누르면 재조회. 공유 중엔 결과 시트(Modal)가 비켜 있고 닫으면 돌아온다; 주문 재실행·중복 실행 없음. 카드 수치는 기존 거래 완료 정책 그대로(초기화 이후 재진입 합산 누적).
- **② 주문으로 돌아가기(의도: 주문 직후 같은 주문 화면에 남는다):** `종목 상세로 돌아가기` → `주문으로 돌아가기` = 시트만 닫음(내비게이션 없음, 계좌·종목·입력 초기화/갱신 정책 그대로). `주문내역 보기`(지정가 등록·부분 체결)와 `홈으로 가기` 동작 유지. 주문 화면의 `종목으로 돌아가기`(차단 상태)는 기존 back/popTo 유지. 큰 글자에서도 시트 전체가 화면 안에 있도록 시트 최대 높이를 두고 결과 영역이 먼저 스크롤된다(`BottomSheetBackdrop`에 선택 prop `sheetStyle` 추가, 다른 사용처 무변경).
- **③ 선물 기록 = 포지션 진입 / 포지션 종료(의도: 사건 단위 원본을 그대로, 서버가 한 번에 정렬·페이지):** `GET /api/v1/trading-accounts/:id/futures/position-history?phase=entry|exit&limit&offset` — entry = open/increase 체결, exit = reduce/close 체결 + 강제청산(한 사건=한 기록, 여러 포지션 close 포함) + 포지션을 닫은 시즌 종료 정산. 세 종류 UNION을 시각·종류·id 내림차순 한 순서로 offset 페이지(RepeatableRead 1회, 소유 계좌만 404, 각 기록은 기존 executions/liquidations 응답과 같은 모양). 앱: `포지션 진입 | 포지션 종료`, 체결/강제청산 카드 기존 정보 유지, 시즌 정산은 `시즌 종료 정산 · N개 포지션` 별도 카드. 라우트 `futuresView`는 기존 값 호환: `liquidations`·`exits` → 종료, `executions`(구 푸시 포함) → 진입; 앱 내 배너는 손절/익절 체결·발동 → 종료; 서버 푸시는 reduce/close 체결에 `exits`(구 앱은 기존처럼 체결 목록으로 해석). 기존 executions/liquidations/final-settlement API는 그대로.
- **④ 현물 내역 금액(의도: 매수 마지막 줄은 실제 결제금액):** 매수 체결 = 수량·체결가·수수료·**총액(서버 `netAmount`=수수료 포함 차감액)**, 중간 총액(gross) 삭제. 부분 체결·예약금/예약 수량·자동취소 표시 유지. **매도 실현손익(④B)은 미구현** — 주문별 확정 실현손익이 영속화돼 있지 않아 임의 계산(평균원가 재생 등)을 하지 않았고, 매도 행은 기존 `총액·수수료·수령액` 그대로. 구현하려면 승인 필요: 매도 체결 트랜잭션(시장가 `executeSellOrderInTransaction`, 지정가/LOC `settleSellPosition` 계열)에서 이미 계산하는 `realizedPnlDelta`(+KRW)를 주문 행에 함께 저장하는 nullable 컬럼 마이그레이션 + 기록 API 노출 + 앱 표시; 과거 주문은 null(검증된 백필은 별도 승인).
- **⑤ 초보모드:** 기존 초보 계좌가 있을 때 버튼 `초보모드 계속하기` → `초보모드`(선택·생성·이동 동작 동일, `초보모드 계정만들기` 유지).
- **⑥ 선물 상세 하단:** `매도하기`/`매수하기` → `숏`/`롱`(위치·색·testID·숏/롱 진입 방향·학습 제한·비회원 로그인 시트 동일, 접근성 이름 = 새 라벨, 힌트 `숏(Short)/롱(Long) 신규 진입 주문을 엽니다.`). 비회원 시트 문구 `선물 매수·매도 주문은…`은 그대로 둠.
- **검증:** backend 전체 jest(maxWorkers 4) 5,881 pass·130 skip, 실패 1 = `auth-email.service.spec.ts` 로컬 `express` 미해석(기존 문제). 신규 단위 `futures-position-history.spec.ts` 3, 완료 거래 동시각 tie 1, 푸시 view 단언. 개인 PG16(127.0.0.1:55741, fresh `history_share_test`, 전체 마이그레이션): `scripts/futures-position-history-integration.ts` 18 checks(같은 시각 강제청산/감소 순서, 2개씩 페이지 이동 시 중복·누락 없음, 닫은 포지션 없는 시즌 정산 제외, 계좌 격리, 401/404/400, 읽기 전용; CI `FUTURES_POSITION_HISTORY_DB_INTEGRATION`), `completed-trades-integration.ts` 14 checks(`lastSellOrderId` 시즌·일반 초기화 구간·동시각 null), jest 래퍼 2/2. build tsc·eslint(변경 파일)·진단 게이트 backend/frontend PASS. frontend `npm run check` PASS(gated lint — `OrderSuccessBottomSheet.tsx` 범위 추가, guides lint, typecheck, 테스트 3,702/3,702), 최종 시트 수정 뒤 관련 10개 파일 158/158 재실행. RN-Web: `marketExecutionBrowser` 188 layouts(320–430 × 글자 1/1.5/2, 매도 공유 상태 5종 라이트/다크: 제목·버튼 화면 안, 가로 잘림 없음, 공유→시트→닫기→결과 복귀, 주문으로 돌아가기), `recordBrowser` 선물 96 layouts(진입/종료, 긴 값 포함)·현물 48 layouts(일반 값; 긴 값 320/1.5×는 HEAD 사본도 같은 지점 실패), `primaryButtonBrowser` 주문 결과 구간 310 checks(앞 구간은 HEAD에서도 실패해 임시 사본으로 건너뜀), `assetSearchSheetBrowser` quick 20 layouts(숏/롱 한 줄·숏 진입).
- **미검증/잔여:** 실기기·시뮬레이터 미실행(RN-Web+Node만) — 실제 Modal↔공유 시트 전환, 시스템 공유창. 320dp·글자 2배에서 공용 SegmentedControl이 `포지션 진입`을 글자 중간에서 줄바꿈(같은 컨트롤의 기존 현상). 16자리 금액 픽스처의 가로 잘림(주문 완료 `large`·거래 내역 long)은 HEAD에서도 동일한 기존 문제. 동시 매도 2건이 거의 같은 시각에 보유를 닫으면 공유하기는 "확인 불가"로 안전하게 막힌다(오공유 없음). 운영 배포·EAS 빌드 없음.

## 2026-11-06 — 거래 수익 공유: 거래 내역 › 거래 완료 · 수익 공유 카드 · 인스타그램 스토리/메신저 공유 · 이미지 저장 (main, 미커밋)

- **기준/범위:** 시작 HEAD = `bd821e4e`(main, clean). backend 읽기 전용 API 1개(+계약 문서·단위/통합 테스트·CI 플래그), frontend(거래 내역 탭·공유 시트·카드·네이티브 공유 설정). DB 스키마·마이그레이션·주문/체결/정산·손익/수익률 산식·지갑/원장/증거금 무변경. 커밋·푸시·배포·운영 설정 없음(요청 없음).
- **조사 결과(변경 전):** 현물 실현손익은 주문 단위로 저장되지 않고 `positions.realized_pnl`(계좌·종목 누적)에만 쌓인다 → 현물에서 확정 손익을 믿을 수 있는 "완료 거래"는 기존 거래 완료 종목 정책(전량 매도된 보유 종목, 라운드·재진입 합산)뿐. 선물은 lifetime(`futures_positions` + 체결 + 강제청산/시즌 종료 close 행)에 실현손익·수수료·진입/청산 체결이 모두 있다. 이 정책은 친구 시즌 요약(`friend-completed-trades.ts`)에서만 쓰였고 본인용 API는 없었다(친구 API는 우회 수단으로 쓰지 않음). 일반 계좌 초기화는 종료 보유 종목의 realized를 0으로 재설정하므로 초기화 이전 주문을 합치면 기준 금액이 틀어진다.
- **API(의도: 친구 화면과 같은 확정 수치에, 본인 거래에만 보여줄 수 있는 근거만 더한다):** `GET /api/v1/trading-accounts/:accountId/completed-trades`(소유 계좌만, 타인/없음 404, RepeatableRead 1회, 최신 30개+`hasMore`). 손익·수익률·제외 규칙은 `summarizeSpotCompletedTrade`/`summarizeFuturesCompletedTrade` 그대로(재계산 없음). 추가 근거: 완료 시각(현물 마지막 매도·선물 closedAt), 가격(현물 Σgross/Σ체결수량, 선물 Σ(가격×수량)/Σ수량 — 진입 open/increase, 청산 reduce/close+강제청산/시즌 close, 근거 없으면 null), 레버리지(lifetime 저장값)·증거금 모드·종료 방식(closed/liquidated/season_closed)·표시 자릿수. 일반 계좌는 최신 초기화 이후 주문만 집계. 계약: `backend/docs/completed-trades-share-contract.md`. **백엔드 먼저 배포**(구 서버면 거래 완료 탭이 오류+다시 불러오기).
- **프런트(의도: 거래 내역의 "라우트가 고정한 계좌" 원칙 안에서 확정된 결과만 공유하고, 공유 카드는 거래 화면과 분리된 컴포넌트로 둔다):** 거래 내역 `현물 | 선물 | 거래 완료`; 거래 완료 = 그 계좌의 완료 거래(친구 목록과 같은 표시 규칙) + 행별 `공유`. 공유 시트(`InlineBottomSheet`): 카드 미리보기, `수익금액 | 수익률`(기본 수익금액, UI 상태만, 수익률 없으면 비활성+안내), 인스타그램 스토리·카카오톡·텔레그램·더보기(큰 글자에서는 2×2), 이미지 저장. 카드(`components/share/TradeShareCard.tsx`)는 1080×1920 설계 격자에 동적 렌더링: 본인 프로필(기존 `ProfileAvatar`·기본 아바타, `/me` 닉네임), KST 완료 시각(초), 선물 `<SYMBOL> Perpetual`·Long/Short·레버리지 / 현물 종목명·코드, 큰 숫자 하나(수익금액+실제 통화 USD/원 또는 수익률), 진입가·평균 청산가 / 평균 매수가·평균 매도가, 파도, `트레이딩 클래스`·`가상트레이딩 리그에 참여해보세요!`. 시안 PNG에서 고래·파도만 배경 키잉으로 분리(텍스트 제거, `src/assets/share-card/README.md`), 배경은 SVG 그라데이션. 수익 #14FA2A 단색·손실 #FF3B4A·0 중립(목록은 기존 앱 색 유지). 카드 글자는 시스템 글자 크기를 따르지 않음(이미지 고정), 긴 값은 축소·긴 닉네임 2줄 후 말줄임, 인스타 상하단 250px 비움.
- **공유 동작(의도: 지원되는 방식만 "직접"으로 보이게):** 캡처 `react-native-view-shot` 4.0.3(카드 뷰 자체를 1080×1920 PNG, 9:16 아니면 거부, 그림·프로필 로드 뒤에만 가능), 공유 `react-native-share` 12.3.1, 저장 `expo-media-library`(iOS 사진 추가 권한, Android 13+ 무권한, 12 이하 기존 저장 권한). 인스타 스토리 = Meta 공식 방식(Android `ADD_TO_STORY` / iOS `instagram-stories://`+pasteboard), **Meta App ID 필수** → `EXPO_PUBLIC_META_APP_ID` 미설정 시 "준비 중" 안내만(인스타 미실행, 임의 ID 없음). 텔레그램 = Android 직접 / iOS 시스템 공유+선택 안내. 카카오톡 = 양 플랫폼 시스템 공유+선택 안내(직접 이미지 공유는 Kakao SDK·앱 키 등록 필요, 미구현). 앱 미설치는 확인 후 안내, 취소는 오류 아님, "보냈어요"는 앱이 실제로 백그라운드로 간 경우에만(게시 완료는 주장하지 않음). 동시 실행 1개, 시트 닫힘·로그아웃/재로그인 시 진행 중 공유 폐기.
- **네이티브/빌드:** 새 네이티브 모듈 3개 → **새 EAS 빌드 필요**(구 빌드는 공유 동작만 실패, 화면 정상 — 모듈은 사용 시점에 import). Android(커밋된 `android/`, prebuild 없음): manifest `<queries>` 패키지 3개, `READ_MEDIA_VISUAL_USER_SELECTED` 제거(신규 권한 없음). iOS(prebuild): `app.json` `LSApplicationQueriesSchemes`(instagram-stories·kakaotalk·tg) + expo-media-library 플러그인(사진 추가 문구; 기존 사진 접근 문구 유지). 문서 `frontend/docs/trade-share.md`(설정·실기기 QA 표).
- **검증:** backend 신규 jest 14 + PG16 통합 `scripts/completed-trades-integration.ts` 12 checks(가중평균 SQL·초기화 구간·친구 정책과 같은 수치·401/404/200·읽기 전용; CI `COMPLETED_TRADES_DB_INTEGRATION`), build tsc·eslint·진단 게이트 통과, 전체 jest 5,877 pass·129 skip(실패 1 = `auth-email.service.spec.ts` 로컬 express 미해석, 기존 문제). frontend `npm run check` 통과(gated lint·guides lint·typecheck·테스트 3,685/3,685), 신규 테스트 42(표시/대상 정책 19, 시트·목록·카드 21, 거래 내역 2). RN-Web `test/browser/tradeShareBrowser.cjs` 440 checks(카드 9 시나리오 1080×1920 + 시트 320–430dp×글자 1/1.5/2배×라이트/다크: 잘림·겹침·가로 스크롤 0, 안전 영역). 기존 `recordBrowser.cjs` 거래 내역 48 레이아웃 통과(3분할 탭 잘림 없음; 긴 금액 시나리오는 주문 행 금액 잘림으로 변경 전부터 실패). `expo export` web/android/ios 번들 성공(공유 모듈은 네이티브 번들에만).
- **미검증/잔여:** iOS/Android 실기기·시뮬레이터 미실행 — 인스타 편집 화면 진입, 메신저 전달, 사진 저장, iOS 캡처 크기는 코드·RN-Web 수준까지만 확인. Meta App ID 미등록. 현물 완료 거래는 기존 정책대로 종목 단위 누적(재진입 합산). 목록은 최근 30개. 선물 lifetime 중간에 레버리지를 바꿨다면 카드·수익률 기준은 lifetime의 최종 레버리지(기존 정책).

## 2026-11-06 — 선물 양방향 포지션 · 레버리지 변경 · 주문 UI 유지 · 포지션 카드 바로가기 · 수익률/평가 기준가 · 선물 대기목록 분리 · 손절가/익절가 활성화 준비 (main, 미커밋)

- **기준/범위:** 시작 HEAD = `6e807526`(main, clean). backend(선물 서비스·DB 마이그레이션 1개·API 2개 추가·문서) + frontend(선물 화면). 현물 주문·체결·보유·지갑·원장 정책, 수수료·환율·손익 계산식, 강제청산·시즌 정산 알고리즘 무변경. 커밋·푸시·배포·운영 환경변수 변경 없음(요청 없음).
- **변경 전 구조/원인:** 선물은 계좌·종목당 open lifetime 1개(One-way)였다 — DB partial unique `futures_positions_one_way_open_unique`(account, instrument), 트리거 `guard_futures_position_lifetime`가 레버리지 변경 자체를 금지, 지정가/조건 진입은 flat 전용 + 종목당 대기 1개(partial unique 2개), 시장가 open은 대기 지정가가 있으면 거부, 화면은 포지션이 있으면 롱/숏·증거금·레버리지 대신 고정 조건 + 수량 추가/감소/전량 종료 폼을 보여 줬다. 선물 대기목록은 현물까지 모두 읽는 통합 목록(11-05 설계)을 그대로 썼다. 「현재 선물 손절가/익절가를 새로 등록할 수 없어요」는 서버 `capabilities.canCreate=false` 문구이며 운영 Render의 `FUTURES_TP_SL_ORDERS_ENABLED`가 **미설정(=false)** 이 원인(2026-11-06 읽기 전용 확인: `FUTURES_TRADING_MODE=ENABLED`, risk engine·Mark·Last 수집 true, `FUTURES_CONDITIONAL_ENTRY_ENABLED`도 미설정). 코드 결함 아님.
- **양방향 포지션(의도: 사용자가 고른 롱/숏이 실제 주문 의도와 같게, 레버리지·진입시각별 다중 포지션은 만들지 않음):** 계좌·종목·**방향**당 open lifetime 1개(`futures_positions_one_open_per_direction`). 같은 방향은 그 lifetime에 합산(가중평균·entry basis·증거금 기존 규칙), 반대 방향은 독립 lifetime(수량·평균가·손익·TP/SL 불변), 자동 상계·감소·반전 없음. 시장가는 open(해당 방향 무포지션)/increase(positionId 고정) 명시 유지. 모든 대기 진입(지정가, 조건주문의 시장가 실행, 조건주문이 만든 지정가)은 **체결 시점** 최신 포지션으로 하나의 규칙(`futures-position-policy.ts` `resolveFuturesEntryFill`): 없으면 신규, 같은 모드·레버리지면 추가, 다른 레버리지는 승인(같은 lifetime·같은 기존 레버리지)과 일치할 때만 변경+추가, 그 밖(다른 모드·승인 밖)은 체결 안 함. 대기 지정가/조건주문은 방향별 1개(partial unique 2개 교체), 시장가는 대기 주문 때문에 거부하지 않는다. 체결 불가 지정가는 가격 도달 시 `position_changed`로 취소(예약 해제·플랜 종료, 기존 취소 코어), 조건주문은 기존 `failed` 정책. 레거시 OCO가 붙은 진입은 기존 lifetime으로 확장하지 않는다.
- **레버리지 변경(의도: 선택기 조작만으로는 절대 바뀌지 않고, 명시적 확인 후 증거금만 재계산):** ① 시장가 추가와 한 transaction(execute `increase` + `fromLeverage`), ② `POST …/futures/positions/:positionId/leverage {leverage, fromLeverage, idempotencyKey}`(레버리지만), ③ 대기 진입은 등록 때 `fromLeverage`로 승인 저장(`leverage_change_position_id/from`, 트리거가 그 open lifetime·그 레버리지인지 확인·불변), 체결 때 적용. 격리 = 할당 증거금을 `ceil8(entryNotional/새 레버리지)`로 재산정(추가/해제), 교차 = 할당 0 유지·Mark 초기 요구액만 변화(격리식 반환/차감으로 처리하지 않음). 검사는 increase와 동일(격리 유지증거금 버퍼, 교차 base/free ≥0·교차 equity > 유지). 수량·평균진입가·entry basis·체결이력·실현손익·TP/SL 유지, 현금·수수료·손익 원장·fill count·성과 snapshot 없음. 증거 `futures_leverage_changes`(append-only, UPDATE 금지 트리거, 추가 체결의 execution 또는 레버리지만 명령의 key/hash/첫 응답 중 정확히 하나), **deferred constraint trigger**가 같은 transaction(`txid_current()`)의 증거 없는 레버리지 변경과 종료 lifetime의 변경을 거부. 미리보기 `GET …/positions/:id/leverage-preview?leverage=&quantity=&price=`(읽기 전용, 같은 plan/검사, Mark 없으면 값 null·추정 금지, `refusal` 코드). 증거금 모드 변경 기능은 범위 밖.
- **잠금/동시성:** 모든 선물 경로가 Futures 지갑 `FOR UPDATE` 뒤 position(동일 종목 양방향 id 순) — 잠금 순서 신규 없음. 같은 방향 동시 open은 직렬화되어 두 번째가 `FUTURES_POSITION_ALREADY_OPEN`, partial unique가 최종 방어. TP/SL은 레버리지 경합(`FUTURES_LEVERAGE_MISMATCH`)을 재시도 가능으로 분류해 다음 시도에서 다시 읽는다. 청산·시즌 정산은 position id 기반이라 롱/숏 각각 처리(격리=lifetime별, 교차=양방향 함께, 요구액 합산·상계 없음).
- **프런트(의도: 포지션 보유와 무관하게 같은 주문 UI, 확인 전에는 아무것도 바뀌지 않음):** 주문 화면 상단 Last·Mark 행 제거(호가창 현재가·상세·Mark 지연 안내·관리자 진단 유지). 폼은 항상 롱/숏·격리/교차·레버리지·주문방식·금액·비율·주문 버튼; 증거금·레버리지 기본값은 선택 방향 보유 포지션을 따름(강제 아님), 그 포지션에 추가될 때 「보유 롱 포지션에 추가 · 격리 10x」. 다른 증거금 모드 = 「…로 고정돼 있어요」+ 주문 비활성. 다른 레버리지 = 「포지션 레버리지 10x → 50x」 + 「레버리지만 변경」; 주문/레버리지만 변경 모두 `FuturesLeverageChangeSheet`(서버 미리보기: 전후 레버리지·필요 증거금·추가/해제 담보·주문가능 담보·격리 예상 청산가/교차 청산 여유, 확인 불가·거부면 값 없음·확인 비활성). 수량 감소/전량 종료는 카드의 포지션 종료만. 카드 상단(종목·L/S·미실현 손익·수익률)이 그 종목·방향 주문으로 이동(주문 실행 없음, 다른 종목 입력값 초기화, 버튼 2개는 별도 터치). 문구 ROI→수익률, Mark Price→평가 기준가(카드·시트 요약·홈 행 a11y·관련 Mark 안내). 선물 화면 대기 주문은 `PendingOrders scope="futures"`(현물 소스는 읽지도 않음, 종료 이력도 선물만); 다른 화면 통합 목록 무변경. 승인 레버리지 변경이 있는 대기 카드에 「체결 시 … 함께 변경」 노트.
- **DB/배포:** 마이그레이션 `20261106120000_add_futures_two_way_positions_and_leverage_changes`(expand-only: 기존 행 모두 만족, 구 서버 무영향). **백엔드 먼저 배포 후 앱**(구 서버는 `fromLeverage` 400·레버리지 라우트 없음). main push(backend 변경, `[skip render]` 없음)는 Render 자동 배포 + 빌드 중 운영 마이그레이션 적용 → 승인 필요. 양방향 lifetime이 생긴 뒤 서버 롤백 비지원(구 코드는 종목당 1개 가정 → 두 번째 lifetime 감소/종료 거부): 롤백 전 한 방향 정리 필요. 계정 삭제·테스트 시즌 정리 목록에 새 표 추가.
- **손절가/익절가 신규 등록:** 코드 준비 완료(양방향 롱/숏 각각 독립 발동·부분 수량·레버리지 변경 후 설정 유지 PG 검증). **운영 활성화는 안 함** — 배포 후 Render `FUTURES_TP_SL_ORDERS_ENABLED=true` 설정 + 재배포(env 변경만으로는 프로세스 미반영)가 필요. 조건주문(`FUTURES_CONDITIONAL_ENTRY_ENABLED`)도 운영은 꺼져 있음.
- **검증:** backend 단위(jest, maxWorkers 4) 5,863 pass·128 skip, 실패 1 = `auth-email.service.spec.ts`의 로컬 `express` 미해석(기존 로컬 설치 문제, CI 통과). 신규 `futures-two-way.spec.ts` 12. 개인 PG16(127.0.0.1:55611) fresh DB별: 신규 `futures-two-way-integration.ts` 88 checks, F1 296(HEAD 사본 290), F2 83, F3 49, F3.1 31, Limit 65, 조건 진입 45, F2.1 isolated boundary 112, price safety 14 groups, OCO 82, 독립 TP/SL 18, 설정 변경 15, 계정 삭제 26, 초보자 퀘스트 19, 시즌 자격 ok. 마이그레이션은 fresh DB·HEAD DB 위 모두 적용, `migrate diff --exit-code` drift 없음. CI 목록에 `futures-two-way.integration.spec.ts` + `FUTURES_TWO_WAY_DB_INTEGRATION` 추가. frontend `npm run check`(gated lint·guides lint·typecheck·테스트 3,643/3,643) 통과, RN-Web 브라우저: 신규 `futuresTwoWayBrowser.cjs` 112 screens(320/360/390/430 × light/dark × 1/2배, 잘림·가로 스크롤 0), `futuresCloseSheetBrowser` 64, `orderMethodBrowser` quick 60(현물 통합 대기목록 회귀 없음), `futuresOrderLayoutBrowser` quick은 기존 지정가 단계(`futures-limit-price`)에서 HEAD 사본과 동일하게 중단(기존 문제).
- **미검증/잔여 위험:** iOS/Android 실기기 확인 안 함(RN-Web만). 운영 DB 마이그레이션·배포·플래그 활성화 안 함. 지정가 진입 예약금은 기존대로 진입 자체 증거금+수수료이며 레버리지 하향 변경에 필요한 추가 담보는 체결 시점 검사(부족하면 기존 정책대로 대기 유지). `position_changed` 자동 취소는 앱 푸시/배너가 없다(등록 확인 시트에서 사전 안내). 상세: `backend/docs/futures-api-contract.md` 「Two-way positions and leverage change (2026-11-06)」, `policy-decisions.md` 「선물 양방향 포지션·레버리지 변경」.

## 2026-11-06 — 주문방식 공지 최신화 · 대기목록 문구 · 지정가 조건 문구 · 유저 시즌 요약 티어 카드 · 친구 요청 버튼 · 친구 요청 앱 내 배너 · 조건주문 가격 ⓘ (main, 미커밋)

- **기준/범위:** 시작 HEAD = `f6defe1c`(main, clean). frontend + backend 읽기 전용 API 1개(`GET /api/v1/friends/relationships/:userId`)와 그 계약 문서. DB 스키마·마이그레이션·주문/체결/예약/해제·정산·랭킹 계산·푸시 발송 로직·운영 환경변수 변경 없음. 커밋·푸시·배포 없음(요청 없음). **배포 순서:** 앱보다 백엔드가 먼저(구 서버면 관계 조회가 404 → 앱은 "친구 관계를 확인하지 못했어요 · 다시 시도"를 보여 주고 요청 버튼을 추측해 띄우지 않음).
- **1. 공지 「주문방식 및 체결 기준 안내」(publishedOn 2026-11-06):** 의도 — 최근 UI 변경과 어긋나거나 서로 모순인 문장만 고치고, 맞는 체결 기준은 그대로 둔다. 추가: 현물 매수 지정가 유지와 대기목록 표기(이하/이상 도달), 지정가는 등록 = 접수·체결 완료 = 목록에서 빠짐, 조건주문의 등록 → 조건 충족 → 주문 접수 → 체결 완료 구분, 조건 충족 후 접수된 지정가 주문부터 예약, 현물 익절가/손절가는 신규·변경 모두 시장가만·감시 중 보유 수량 무예약(예약은 실제 접수된 지정가·LOC만). 모순 해소: "정규장 중에는 감시 방향을 고르지 않는다"를 **새 등록**으로 한정하고 감시 중인 조건주문은 「설정 변경」에서 방향·가격을 바꿀 수 있음을 명시. LOC·선물 문단, "체결을 보장하는 가격이 아닙니다", 지정가 매도 엔진/기존 주문 설명 무변경.
- **2. 통합 대기목록:** `대기 N건`(`· 먼저 등록한 순`만 삭제; 정렬은 `buildPendingItems` 등록 시각 오름차순·동률 kind/id 그대로). 현물 **일반 지정가 매수** 카드의 `예약 금액 … (수수료 포함)` 줄 삭제 — 의도: 카드는 주문 조건만 말하고 예약은 서버 금융 상태로 둔다(`reservedAmount`·예약/해제·체결·취소·변경 무변경, 설정 변경의 초기값 그대로). 유지: LOC 매수의 같은 줄(LOC 고유 안내), 선물 `예약 증거금`, 조건주문 상태·정규장 외 등록 안내.
- **3. 지정가 조건 문구:** 현물 일반 지정가만 `지정가 $70,000 이하 도달`(매수) / `이상 도달`(기존 매도) — 의도: "그 가격에서만 체결"로 읽히지 않게(매수는 이하, 매도는 이상의 적격 시세에서 충족). LOC `지정가 … · 종가 기준`, 선물 `지정가 $X`, 조건주문 `감시가격 … · 지정가 …`는 그대로.
- **4. 유저 시즌 요약 상단 = 내 순위 티어 카드:** 새 카드가 아니라 공유 `StandingCard`(TierCard 배경 아트·엠블럼·티어명·전경색·글자) 재사용. 머리글 = 대상 유저 사진+닉네임(36/18 내 순위와 같음), 라벨 `시즌 순위`, 수익률·총자산 = 요약 응답 `season` 값만(로그인 사용자 `/me`·myRanking 미사용). 티어/순위 없음·미참가·시즌 없음은 StandingCard의 일반 카드에 `-`(값 생성 없음), 최종 랭킹이면 `최종 랭킹 확정`. 카드로 옮겨져 중복이 된 `현재 시즌 요약` 카드는 제거, 시즌명은 카드 위 한 줄. 조명·입장 애니메이션 재사용(저모션 정책 동일)하되 입장 기억을 카드별로 분리(`TierSpotlight.memory`, 기본 = 내 순위) — 의도: 다른 유저 카드를 먼저 봐도 내 순위의 첫 입장이 사라지지 않게. 자산 배분·보유·포지션·거래 완료·공개 정책·조회 시점 무변경.
- **5. 친구 요청(요약 화면, 카드 바로 아래 `UserFriendAction`):** 기존 API로는 특정 user id의 관계를 정확히 알 수 없음(관계는 닉네임 접두 검색에만 있고 보낸 요청 목록은 없음) → 최소 읽기 API: `GET /friends/relationships/:userId` → `{ userId, relationship: none|sent|received|friend|self, requestId }`, search와 같은 판정 함수(`relationshipOf`) 재사용, 미존재·비활성 404 `USER_NOT_FOUND`, 저장 구조 무변경. 앱: 없음 `친구 요청` / 보냄 `요청 보냄 · 수락 대기 중` / 받음 `○○님이 친구 요청을 보냈어요.`+`수락`·`거절` / 친구 `친구` / 본인 미표시(조회도 안 함) / 조회 실패는 다시 시도(없음으로 취급 안 함, 다른 id의 응답·알 수 없는 값도 오류). 명령은 친구 화면과 같은 `changeFriendship`+`refreshFriendship`(친구·받은 요청·검색·관계·친구 랭킹 갱신, 수락이면 요약 리셋 → 서버가 공개권한 재판정; 비공개는 그대로 비공개). 연속 탭: ref 가드 + isPending(관계 재조회 끝날 때까지) + 서버 unique. 거절/중복/처리됨 오류는 이유 문구 + 최신 관계.
- **6. 친구 요청 앱 내 배너(`FriendRequestNotifier`, RootNavigator):** 의도 — 서버 푸시가 꺼져 있어도 앱 사용 중 새 요청을 어느 화면에서나 알린다. 새 저장소·이벤트 시스템 없이 기존 `받은 요청` 쿼리(친구 화면·MY 점과 같은 키, 30 s 주기)를 앱 활성 + 메인 화면 + 로그인 + `친구 요청`·`전체 알림` 스위치 on일 때만 읽음(같은 키·주기의 관찰자는 React Query가 매 읽기마다 타이머를 재시작해 1회로 합쳐짐 — 가짜 시계 테스트로 확인, 15 s 대조군은 2배로 늘어남). 활성화 뒤 첫 읽기 = 기준(이미 있던 요청·백그라운드 중 도착분은 OS 푸시와 점 담당 → 배너 없음), 이후 새 requestId만 세션당 1회, 동시 도착은 배너 1개 + 대기 1개(`○○님 외 N명`), 대기 중 처리된 요청은 제외, 감지 시 열린 요약의 관계도 재조회. 로그아웃/사용자 전환은 세션 키(generation:userId) 재마운트로 이전 상태 폐기. `받은 요청 보기` = 푸시 탭과 같은 `navigateTo`·퀘스트 가드. 배너 틀은 체결 배너에서 `TopNoticeBanner`로 추출(같은 트리·testID·시간)하고 상단 한 자리를 공유 — 체결 배너와 겹치지 않고 차례로 표시. 포그라운드 푸시는 원래대로 OS 배너 없음 + 목록 갱신(`pushRefresh`)이라 앱 배너와 중복되지 않음.
- **7. 조건주문 가격 ⓘ(`TriggerPriceLabel`):** 현물 조건부 매수 `감시가격 (통화)`, 조건 매도 `매도 기준가 (통화)` 라벨 오른쪽. 선물 `증거금 모드 ⓘ` 패턴(24pt 표시/44pt 터치, `SheetPortal`+떠 있는 `InlineBottomSheet`+ScrollView), 열 때 키보드 내림, 닫기·배경·뒤로 닫힘, 입력값 유지. 문구는 확정안 그대로(`triggerPriceHelp.ts`), 체결 보장 관련 주의문 없음(테스트로 고정). 선물 폼·설정 변경 시트·공용 입력 컴포넌트 무변경. 주문방식 영역 전체 설명 버튼은 만들지 않음.
- **검증:** frontend `npm run lint:accounts:check`(새 파일 6개를 범위에 추가)·`lint:guides:check`·`typecheck` PASS, 전체 `npm test` 3,640/3,640 PASS(시작 3,607). 진단 게이트 frontend·backend PASS. backend: 새 단위 spec 3개 + 라우트/가드/진단 spec 포함 6 suites 79/79, `tsc -p tsconfig.build.json` PASS, `src/friends` lint 0, 로컬 PG16(새 `friends_relationship_test`, HEAD까지 migrate) `scripts/friends-integration.ts` PASS(101 assertions + HTTP: 없음/본인/보냄/받음/친구/거절 후 없음/미존재 404/비활성 404/무인증 401). RN-Web: `orderMethodBrowser.cjs` 전체 720화면(기존 672 + ⓘ 시트 2종 × 24 레이아웃; 대기 건수·지정가 이하/이상 도달·예약 금액 없음 단언 추가) 잘림·가로 스크롤 0, 새 `userSummaryBrowser.cjs` 312화면(320/360/390/430 × 라이트/다크 × 글꼴 1/1.5/2배 × Bronze·Whale·티어 없음 × 긴 닉네임·금액 × 관계 5상태 + 요청·수락 흐름 + 본인; 카드/동작 영역 글자 잘림·가로 스크롤·44px 미만 버튼 0, 잘림 검출기 대조군 발동)·`friendRequestBannerBrowser.cjs` 48배너(같은 24 레이아웃 × 긴 닉네임·3건 동시; 기준 요청 무배너, 글자·버튼 카드 안, 받은 요청 이동) PASS, `rankingTierBrowser.cjs` QUICK — 내 순위 카드 112 레이아웃 문제 0·대비 최저 5.43:1(변경 없음 확인).
- **남은 것/한계:** 실기기·시뮬레이터(Android/iOS) 미확인 — 소프트 키보드 위 ⓘ 시트, 하드웨어 뒤로, 배너의 안전영역·노치, 큰 글꼴 실기기 줄바꿈, 실제 OS 푸시와 앱 배너 동시 수신(운영 서버 푸시 off). 앱 배너는 받은 요청 화면을 보고 있을 때도 뜰 수 있음(목록도 함께 갱신). 수락 직후 요약은 공개권한 재판정을 위해 잠깐 전체 로딩으로 바뀜(기존 `refreshFriendship` 리셋 정책). 백엔드 신규 API 운영 미배포. 2026-10-15 이전 지정가 실행형 손절/익절 문구는 범위 밖.

## 2026-11-05 (2) — 조건부 매수 설정 변경 소수 수량 · 현물 매도 `매도 기준가` 통일 · 대기목록 취소 문구 · 주문방식 RN-Web 점검 갱신 (main, 미커밋)

- **기준/범위:** 시작 HEAD = `0c6e6619`(main, clean, origin/main과 같음). frontend만(앱 코드·단위 테스트·RN-Web 점검 스크립트/픽스처). 백엔드·DB·API 계약·마이그레이션·주문/체결/예약·정산 로직 변경 없음. 커밋·푸시 없음(요청 없음).
- **1. 조건부 매수 설정 변경의 주식 소수 수량(실제 버그):** edit spec이 주식이면 `quantityScale: 0`이라, 시장가로 정상 등록된 소수 수량(예 3.164126주)은 감시가격만 바꿔도 "수량은 1 이상의 정수로" 오류로 저장할 수 없었음(바로 아래 항목에서 보고만 했던 ①). 백엔드는 등록·변경 모두 수량 6자리 파서 + `assertOrderInputPolicy`(주식은 지정가 실행일 때만 정수, 아니면 `FRACTIONAL_LIMIT_ORDER_NOT_SUPPORTED`) — 서버 기준은 두고 앱 검증을 거기에 맞춤: 조건부 매도와 같은 `quantityScale: 6` + 주식만 `limitQuantityScale: 0`. 입력값을 그대로 보내며 반올림·절사하지 않음. 시장가→지정가로 바꾸는 순간 수량 아래에 안내(`wholeShareNotice`: 소수가 남아 있으면 경고 "지정가로 실행하려면 수량을 정수로 수정해 주세요", 정수면 일반 안내), 확인 단계는 기존 `checkEdit` 문구로 막음. 같은 시트라 주식 조건부 매도에도 같은 안내가 뜸(규칙은 원래 같음). 크립토 조건부 매수(금액 기준)·일반 지정가·손절/익절은 무변경.
- **2. `매도 기준가` 통일(현물 매도 설정만):** 등록 화면과 대기 카드·설정 변경이 같은 값을 다른 이름으로 부르지 않게. 조건주문 매도 등록 폼의 라벨·placeholder·접근성 라벨·검증 오류·"현재가와 같은 가격은 매도 기준가로 쓸 수 없어요"·"현재가가 매도 기준가를 지났어요"·등록 결과 줄, 발동 배너(이벤트 피드의 현물 SELL 발동 = `side==='sell'`), 차트 가격선 `조건 매도 기준가`, 서버 오류 문구 2개(`CONDITIONAL_SELL_ALREADY_MET`·`INVALID_CONDITIONAL_SELL_PRICE` — 백엔드에서 조건부 매도 경로만 던짐), 공지 「조건주문」 첫 문단의 괄호 한 개. 등록 폼에도 설정 변경 시트와 같은 한 줄 "매도 기준가는 자동 매도 여부를 판단하는 가격이에요. 실제 체결가격은 다를 수 있어요." — 새 이름이 체결가로 읽히지 않게(라벨·문장 원본은 `conditionalSellDisplay`의 `SELL_REFERENCE_LABEL/HINT` 하나). 공용 `getTriggerDirectionText`/`useTriggerDirection`은 `term` 인자(기본 `감시가격`)만 추가 → 조건부 매수·선물·체결 후 계획(진입 주문 쪽 설정이라 이번에도 `감시가격`)·`triggerPrice` 필드·발동 판단 무변경. `감시 방향`·`감시 조건`·`감시 중`은 그대로. 손절/익절 등록 시트는 원래 가격을 `익절가/손절가`로 불러 해당 없음.
- **3. 취소 확인 문구:** 예약 설명 문장을 빼고 무엇을 취소하는지 묻는 한 문장만. 감시 → `조건부 매수/조건부 매도/익절가 매도/손절가 매도 설정을 취소할까요?`; 감시가 낸 실제 지정가 주문 → `조건부 매수로 접수된 지정가 매수 주문을 취소할까요?`(설정이 아니라 주문 취소임을 명시); 일반 → `지정가 매수/매도 주문을…`, LOC는 기존 문구가 "지정가"라 유형이 안 보여 `LOC 매수/매도 주문을…`; 선물은 설명 문장만 삭제. 취소 API·대상 id·버튼·중복 방지·실패 처리·무효화 무변경(단위 테스트가 종류·상태별 kind/id까지 고정). 미사용 레거시 `ConditionalBuyOrdersList`/`ConditionalSellOrdersList`(import 없음)와 거래 내역 화면의 지정가 취소 Alert(통합 대기목록 밖)는 손대지 않음.
- **4. `orderMethodBrowser.cjs` 5번 교체:** 901a55ed에서 없어진 `pending-kind-*` 탭을 기다리다 30 s 타임아웃으로 멈추던 구간(손대지 않은 HEAD 사본에서 재현: 1~4번 18화면 통과 후 정지)을 통합 대기목록 검증으로 바꿈. 픽스처 `pendingMix=1`(등록 시각을 고정한 7건) + `…/modify` 응답 추가. 확인: 등록순·배지·방향 줄·용어, 익절가 카드의 설정 변경 진입(시트 상세는 `pendingTpSlEditBrowser.cjs`에 두고 중복 안 함), 조건부 매수 지정가 전환 안내·감시가격만 바꾼 저장(요청에 3.164126 그대로), 7개 카드의 취소 질문·유지·취소하기 1건, 상태별 조건부 매수(종료 행은 카드 아님·접수된 주문의 취소 질문), 종료 35건 뒤의 오래된 감시 3건, 종료 이력, 경합 취소 오류 문구. 뺀 검증 1개: 옛 목록 `더 보기`로 35건까지 넘기는 이력 페이징 — 통합 종료 이력은 "유형별 최근 30건까지"(다음 페이지 없음, 901a55ed 정책) → 30건 표시 확인으로 대체.
- **검증:** `npm run lint:accounts:check`·`lint:guides:check`·`typecheck` PASS, 전체 `npm test` 3,607/3,607 PASS(시작 3,600 + 신규 7). 새 매수 테스트 4개는 수정만 되돌린 사본에서 실패함을 확인(감시가격만 바꾼 변경이 "수량은 1 이상의 정수로…"로 막힘). RN-Web: `orderMethodBrowser.cjs` 전체 672화면(320/360/390/430 × 라이트/다크 × 글꼴 1/1.5/2배) 잘림·가로 스크롤 0. `pendingTpSlEditBrowser.cjs` 128/128(첫 실행에서 한 번 시트가 고정 450 ms 대기 안에 다 올라오지 않아 위치 검사 실패 → 측정하니 450 ms 안에 뷰포트 안으로 정착, 재실행 128/128, HEAD 사본도 128/128). 임시 점검으로 조건주문 매도 등록 폼 10개 레이아웃(320~430 × KRX/크립토)의 라벨·placeholder·접근성 라벨·안내·같은 가격 문구 확인, 잘림 0. `sellOrderBrowser.cjs`·`tpSlSheetBrowser.cjs`는 손대지 않은 HEAD 사본에서도 같은 줄에서 실패(이미 없어진 `order-method-protection` 행, 통합 전 `pending-order-buy-tp-sl` testID를 기다림) — 기존부터 낡은 스크립트로 이번에 고치지 않음.
- **남은 것/한계:** 실기기·시뮬레이터(Android/iOS, 소프트 키보드) 미확인. 320px·글꼴 2배에서 카드 `취소하기`·`설정 변경` 버튼 라벨이 두 줄로 꺾이는 것, 주식 주문 카드 왼쪽 열이 좁아 문구가 여러 줄이 되는 것은 기존 레이아웃(이번 변경은 질문을 짧게 했고, 등록 폼 안내 한 줄은 그 열에서 7줄로 읽힘·잘림 없음). 거래 내역 화면의 지정가 취소 Alert에는 예약 설명이 남아 있음(범위 밖). 2026-10-15 이전 지정가 실행형 손절/익절의 호환성은 요청대로 제외.

## 2026-11-05 — 현물 매도 UI 통합 · 익절가/손절가 문구 · 설정 변경 수량 비율 (커밋 `0c6e6619`)

- **기준/범위:** 시작 HEAD = `901a55ed`(main, clean). frontend만(앱 코드·테스트·RN-Web 점검 스크립트 1개). 백엔드·DB·API 계약·마이그레이션·데이터 변경 없음. 커밋·푸시 없음(요청 없음).
- **의도:** 새 현물 매도의 진입점을 시장가·조건주문·LOC·익절가/손절가로 줄인다 — 지정가 매도를 "새로 만들 수 없게" 할 뿐 엔진·기존 주문은 그대로. 현물 익절가/손절가는 폼 순서대로 익절 먼저 부르고, 트리거 가격은 체결가격이 아니라 자동 매도 여부를 판단하는 가격으로 읽히게 `매도 기준가`로 부른다. 설정 변경에서 수량을 보유 대비 비율로도 고를 수 있게 하되 입력 보조일 뿐 서버 규칙은 그대로.
- **1. 매도 주문방식:** SELL = 시장가·조건주문(+주식 LOC). `getLimitSellGate` 삭제, 크립토 SELL은 order-capabilities를 읽지 않음(남은 용도는 주식 LOC 게이트). 장 마감 SELL 안내는 지정가를 권하지 않음. 이미 접수된 지정가 매도: 대기목록 카드·설정 변경(`/orders/:id/modify`)·취소·체결·예약/해제 무변경. 매수 지정가·조건주문 지정가 실행·선물·LOC 무변경. 퀘스트(05 시장가 매도, 06 지정가 매수)는 SELL 지정가를 쓰지 않음. 공지 「주문방식 및 체결 기준 안내」의 "매도 지정가는 … 선택할 수 있습니다"를 사실대로 교체(publishedOn 2026-11-05).
- **2. 익절가/손절가 문구는 현물 보유만:** `SPOT_TP_SL_TITLE`(`익절가/손절가 설정`) = 보유 카드(내 보유·보유 목록) 버튼, `spot_holding` 시트 제목, QUEST 04 안내·결과명, 그 시트의 안내. 선물 포지션과 체결 대기 진입의 계획(BUY 지정가·조건부 매수·선물 진입, 현물·선물 공용 컴포넌트) 버튼·시트는 `손절가/익절가 설정` 유지 — 공유 문구 일괄 치환 금지. `기존 손절가/익절가(OCO)` 명칭 유지.
- **3. 대기 카드:** 현물 손절/익절 배지 `익절가/손절가`, 방향 줄 `매도 · 손절가`/`매도 · 익절가`, 문장용 `kindLabel`(취소·변경 알림 "삼성전자 손절가 설정을…"). 손절/익절 구분은 표시 문자열(`typeLabel.includes('손절')`)이 아니라 edit spec의 `trigger.kind`. 현물 매도 조건·손절/익절의 카드·설정 변경 라벨·접근성·검증·변경 확인은 `매도 기준가`(시트에 "실제 체결가격은 다를 수 있어요" 한 줄). `(최대 n주)` → `(n주)`, 금액·`≈`·정밀도 그대로. 조건부 매수·선물·체결 후 계획은 `감시가격`/`선물 Last`, 선물 `(최대 …)` 유지. 등록 폼(조건주문 매도)의 `감시가격`은 범위 밖이라 그대로.
- **4. 설정 변경 수량 비율(현물 손절/익절만):** 수량 입력 아래 `OrderRatioControls`(슬라이더 + 25/50/75/100%). 기준은 이 계좌·종목의 **총 보유수량**(공유 holdings 쿼리; 감시 중 무예약이라 다른 주문 예약을 빼지 않음). 입력값이 진실 — 열 때 수량 불변, 직접 입력은 썸만 움직임, 선택은 등록과 같은 `quantityForPercent`(6자리 내림). 조회 중·실패·보유 없음이면 비율만 꺼지고 사유 표시(실패 시 마지막 응답도 기준으로 쓰지 않음), 입력은 유지. 최소 단위 미만 비율은 아무것도 쓰지 않고 안내. 등록 수량 > 현재 보유면 자동 축소 없이 경고만(서버가 `CONDITIONAL_SELL_QUANTITY_EXCEEDS_HOLDING`으로 거절). 같은 종류 합계·중복 가격도 서버 규칙(합계 오류 문구에 "변경" 추가). 저장은 기존 단일 modify·revision·멱등 키 그대로 — 취소 후 재등록 없음.
- **5. 실제 버그(수정):** 현물 조건부 매도/손절/익절 edit spec이 주식이면 `quantityScale: 0`이라, 정상 등록된 소수 수량(예 3.164126주)은 가격만 바꿔도 "정수로 입력" 오류로 저장할 수 없었음. 백엔드는 등록·수정 모두 `assertOrderInputPolicy`(6자리, 주식은 지정가 실행일 때만 정수) → 앱도 6자리 + `limitQuantityScale: 0`(주식 조건주문을 지정가 실행으로 바꿀 때만 정수).
- **남은 불일치(보고만, 미수정):** ① 조건부 매수의 주식 edit도 `quantityScale: 0`이라 시장가 소수 수량 감시는 수량을 정수로 바꾸지 않으면 변경 불가(백엔드는 허용) — 매수는 이번 범위 밖. ② 2026-10-15 이전 지정가 실행으로 등록된 레거시 손절/익절은 설정 변경 시 계약대로 시장가로 저장되는데 변경 확인에 그 전환이 표시되지 않음(기존 동작).
- **검증:** `npm run check` 통과(lint 2종·typecheck·테스트 3,600/3,600; 시작 시 3,593/3,593). 새 RN-Web 점검 `test/browser/pendingTpSlEditBrowser.cjs` 128화면(320/360/390/430 × 라이트/다크 × 글꼴 1/2배 × 크립토/국내주식) 잘림·가로 스크롤 0 — 단, 내 보유 `평가손익`의 320/2배 잘림은 HEAD에도 같은 위치(이 픽스처의 247만 주 보유 때문)라 그 요소만 제외. `orderMethodBrowser.cjs`는 수정한 SELL 구간 통과 후 5번(`pending-kind-*` 탭, 901a55ed에서 제거)에서 멈춤 — HEAD부터 낡음. 실기기(Android/iOS)·소프트 키보드·네이티브 슬라이더 제스처·세로 스크롤 충돌은 미확인.

## 2026-11-05 — 통합 개선: 흰 화면 복구 경로 · 티어 엠블럼 · 통합 대기목록 · 설정 변경 · 이체 비율 · 업데이트 안내 · 발동/체결 알림 (커밋 `901a55ed`)

- **기준/범위:** 시작 HEAD = `fb83df64`(main, clean). frontend + backend(신규 API: 설정 변경 라우트 7개 · 발동/체결 피드 · 앱 릴리스 manifest, 마이그레이션 1개) + CI(통합 테스트 1개) + 계약 문서 3개. 커밋·푸시·배포·운영 DB/ENV 변경 없음(요청 없음).
- **1. iOS 흰 화면 — 원인 미확정(해결 완료 아님):** 첨부 영상은 직접 확인하지 못함(텍스트 설명만). 이 저장소에 `ios/`가 없고 iOS EAS 빌드는 자격 증명에서 멈춘 상태라 재현 기기·시뮬레이터 없음. 코드로 확인된 경로는 하나: 계정 읽기가 실패하면 MainTabs가 탭바 없는 `FullPageLoading`에 영원히 머묾(axios 10 s + 재시도 ≈ 11 s 뒤 "흰 화면"과 일치). → 실패 시 `ErrorState`(사유·다시 시도·`처음 화면으로`)로 바꿈. 렌더 예외는 루트 경계만 있어 탭 전체가 대체되던 것을 탭 스택 화면마다 `ScreenErrorBoundary`(`이전 화면으로` 포함)로 감싸 탭바를 유지. 검증하지 못한 가설(iOS 탭 fade + `simple_push` 겹침, 차트 `fullScreenModal`)과 재현 절차(Reduce Motion A/B, Xcode view debugger, Maestro 반복 이동)는 보고서에만 기록 — 증거 없이 내비게이션을 교체하지 않음, 타이머 강제 리마운트 없음.
- **2. 랭킹 티어 엠블럼 누락 — 원인 확정:** native driver로 도는 drop을 중간에 멈추면(탭 이탈·pause) RN이 마지막 프레임 값을 JS로 돌려보내는데, 그 값이 cleanup의 `setValue(3)` **뒤에** 들어오고 Fabric이 커밋 → 시작 근처(투명)에서 고정. 휴식 자세는 native가 돌린 값을 믿지 않고 새 `Animated.Value(3)`로 교체(끝까지 돈 값만 WeakSet으로 재사용). 진입 중 티어가 바뀌면 cleanup은 자기 drop만 정리(다음 티어의 숨은 시작 상태를 1프레임 노출하지 않게). 회귀 테스트 2건은 수정 전 코드에서 실패 확인.
- **3. 통합 대기목록(`PendingOrders`):** 8개 원천(현물 지정가/LOC, 조건부 매수, 조건부 매도, 손절/익절, 선물 지정가, 선물 조건주문, 선물 손절/익절, 체결 후 손절/익절)을 한 목록·첫 등록 시각 오름차순(동률: 종류→id). 종류 그룹/필터/종류별 빈 카드 제거. 카드: 종목명, 우상단 유형 배지, 방향·등록 시각(KST), `금액 (수량)`·`실행 유형`·`주문 조건`; 시장가 감시는 `예상 금액`, 선물은 명목금액(증거금과 분리), 체결 시 정해지는 수량은 만들어 내지 않음("수량은 체결 시 결정"). 조건이 낸 자식 주문은 부모 카드 하나로만. 원천 하나라도 실패하면 그 원천의 오류+다시 시도, "대기 중인 주문이 없습니다"는 모든 원천이 답하고 비었을 때만. 종료 이력은 `종료 이력 보기` 한 곳(유형별 최근 30건, 실패한 유형은 이름으로 표시). 기존 OCO는 새 목록 종류가 아니라 살아 있는 동안만 아래 별도 섹션(감시·취소·이력 유지). 폴링: 행이 있는 원천 4 s, 빈 원천 15 s(이 기기의 등록·변경·취소는 즉시 무효화) — 한 화면에 8개 원천이 모두 올라와 HEAD보다 요청이 늘지 않게.
- **4. 설정 변경(서버 원자 변경):** 앱이 취소+재등록을 하지 않음. 종류별 `POST …/:id/modify` 7개 — 등록과 같은 파서·검증·락(계정 fence → 행 FOR UPDATE), **상태 검사 전에 재생 검사**(응답 유실 재시도는 `duplicate: true`), `expectedRevision` 불일치 = `PENDING_ORDER_CHANGED`, 예약은 기존 primitive로만 차액 조정(현물 BUY는 등록 때 고정된 수수료율, SELL은 보유 예약 수량, 선물은 등록과 같은 재계산·담보 확인), 조건/플랜은 예약 없음. `revision + 1`, `revised_at`, append-only `pending_order_modifications`(before/after·요청 해시). **증거 하한** `revised_at ?? 등록 시각`을 모든 매처/평가기에 적용 — 변경 전에 관측된 가격으로 새 조건이 체결·발동되지 않음. 변경 불가와 이유를 카드에 표시: LOC(종가 결정 계약), 조건 충족 후 처리 중/접수된 지정가, 살아 있는 기존 OCO가 붙은 진입 주문. 손절/익절은 시장가 고정, 지정가 전용 기능에 시장가 추가 없음. 시트: 현재 값 채움 → 변경 내용 확인(전→후) → 저장; 결과 불명(무응답/5xx)은 같은 키로만 재확인, 다른 곳에서 바뀜/더 이상 대기 아님이면 `닫기`만. 체결가·수수료·FX·청산·정산·랭킹 코드 무변경. 별도 읽기 전용 검토에서 금융 결함은 없었고, 현물 경로 4건은 수정: 퇴출(비활성) 종목은 변경 거부(등록과 동일), 시즌 종료·계정 상태 변화 직후 재시도도 `duplicate`(트랜잭션 전 재생 확인), 같은 키로 두 주문을 동시에 바꾸면 500이 아니라 409, 등록과 같은 기존 OCO 상태 검사.
- **5. 이체:** `이체하기` 아이콘 화살촉-지갑 간격 수정. `WalletTransferSheet`에 비율 슬라이더 + 25/50/75/100(`OrderRatioControls` 재사용): 이체 가능 금액(USD = 잔액−예약, 선물 = 기존 가용 담보) × 비율을 8자리 내림 → 100%도 초과 불가, 입력하면 슬라이더가 따라옴, 보내는 지갑을 바꾸면 그 지갑 기준으로 다시 계산. 정밀도·검증·중복 방지·불명 재시도 규칙 그대로, 백엔드 무변경.
- **6. 업데이트 안내:** 스토어에 실제로 게시된 버전은 저장소·EAS·TestFlight 어디에도 없고 Google Play는 공개 조회 API가 없음(HTML 스크래핑 금지) → 운영자가 게시 확인 후 넣는 읽기 전용 `GET /api/v1/app-release`(env `APP_RELEASE_*`, 미설정 = 안내 없음, `docs/app-release-contract.md`). 앱은 EAS `production` 릴리스 빌드(+iOS는 App Store 서명)이고 app id가 일치하며 스토어 버전이 더 높을 때만, 정상 진입 후(MainTabs 시트 층, 퀘스트 안내 중엔 대기) 실행당 버전별 1회. `업데이트하기` = 스토어 앱(`market://`·`itms-apps://`) → 실패 시 웹 페이지 → 그래도 실패면 안내 문구, `나중에`로 항상 닫힘. TestFlight 설치본은 기기에서 App Store 서명과 구분 불가(자기보다 높은 버전만 안내) — 한계로 문서화. Android id `com.nanghwa.tradingclass`(아직 Play 미게시), iOS App Store id 없음 → 둘 다 env에만, 임의 생성 안 함. `expo-application`은 이미 설치·링크된 모듈을 직접 의존성으로 명시만 함.
- **7. 발동·체결 알림:** 푸시와 분리된 읽기 전용 `GET …/pending-order-events?after=`(커밋된 행에서 파생, 금융 트랜잭션과 무관, 운영 푸시 미활성화 유지, `docs/pending-order-events-contract.md`). 커서 없음 = 커서만 받음(새 로그인/첫 실행에 과거 폭주 없음), 2분 look-back + 표시 키로 중복 제거, 시장가 발동은 30 s 유예 후 체결이 없을 때만(발동 직후 체결은 체결 1건), 지정가 발동은 즉시. 앱(`OrderFillNotifier`): 계정별 AsyncStorage 커서, 포그라운드 진입·30 s마다, 백그라운드엔 읽지 않음, 기존 배너 큐(3개 초과는 "외 N건" — 발동이 섞이면 "체결"이라 하지 않음), 현물 체결은 기존 세션 추적기와 주문 id로 1회만. 발동은 `조건 충족 … 처리 결과는 거래 내역에서` — 절대 `체결 완료` 아님. 탭 → 그 계정의 거래 내역(현물 / 선물 체결).
- **검증:** frontend `npm run typecheck`·`lint:accounts:check`(새 pending/appRelease 모듈을 범위에 추가)·`lint:guides:check` PASS. 전체 `npm test` 3,592/3,592 PASS(1차 실행의 20건 실패는 이번 변경의 테스트 이관 누락 — 탭/헤더 테스트 mock, 옛 testID, MainTabs에 `ActionPressable`를 금지하는 소스 가드 → `ErrorState.secondaryAction`으로 해결). 마지막 수정(OCO 연결 주문 표시) 뒤 대기목록을 싣는 50개 스위트 935/935 PASS. backend `typecheck`·`lint:accounts:check`·prettier PASS, 전체 jest 362 suites / 5,848 tests PASS(127 skip = opt-in DB/live), 실패 1개 `auth-email.service.spec.ts`는 로컬 `express` 해석 문제(CI 통과, 기존과 동일). 실제 PostgreSQL(사용자 공간 PG16, loopback 새 `*_test` DB): 변경 통합 15/15 PASS(새 현물 가드 3개는 각 수정을 빼면 실패함을 확인), 회원탈퇴 통합 24/24 PASS. 브라우저(RN-Web) 시각 점검은 도구(/tmp)가 없어 미실행.
- **미검증(NOT_VERIFIED):** iOS·Android 실기기/시뮬레이터 전 항목(빠른 이동, 느린 네트워크, 재실행, 계정 전환 경합, 키보드+시트, 작은 화면·큰 글꼴, 라이트/다크, safe area, 차트 제스처, 메모리) — 연결 기기·iOS 빌드 없음, 하네스로만 확인. 업데이트 안내는 env 미설정이라 운영에서 표시되지 않음. 흰 화면 원인.
- **배포 주의:** 마이그레이션 `20261105120000_add_pending_order_modifications`(컬럼 추가 + 새 테이블, 기존 행 revision 0·backfill 없음)가 들어 있어 `[skip render]` 없이 main에 푸시하면 Render 빌드에서 운영 DB에 적용됨 → 별도 승인 필요. 순서: backend 먼저(새 앱이 modify·events·app-release를 부름; 구 백엔드면 404 → 앱은 조용히 실패·오류 문구), 그다음 새 EAS 빌드.

## 2026-11-04 (2) — 차트 평단가 라벨: 왼쪽 수익률 · 오른쪽 가격축 `평단가` + 가격 (main, push, `[skip render]`)

- **기준/범위:** 시작 HEAD = origin/main `ba67bcee`. 작업 트리에 미기록으로 남아 있던 1단계(평단가 라벨을 왼쪽 수익률 / 오른쪽 축 가격으로 분리)를 이어받아 `평단가` 문구를 더해 함께 커밋. 공용 `CandlestickChartRenderer`·`chartPriceLines.ts`·테스트·인수인계서만 → 현물·선물 차트 4곳 모두 적용. 평단가·수익률 계산/조회(현물 서버 `valuation.returnRate`, 선물 `getFuturesPositionDisplay` ROI), 선 생성(`spot/futuresChartPriceLines`), 백엔드·금융 로직 무변경.
- **의도:** 평단가를 현재가처럼 가격축에서 눈금과 바로 비교하고, 플롯 왼쪽에는 수익률만 남겨 라벨을 짧게. 가격 줄과 수익률 라벨은 같은 빨간 실선 높이에 놓아 한 선의 두 값으로 읽히게.
- **표시:** 왼쪽 = `-10.52%`(부호 유지, 빨강; 수익률이 없으면 왼쪽 라벨 없음 — 만들어 내지 않음). 오른쪽 축 = 빨간 테두리 상자 2줄 `평단가`(보통 9px) / `242,242원`(굵게, 현재가 상자와 같은 글자 크기 규칙). 채운 현재가 상자와 달리 테두리만(상승 현재가도 빨강이라 구분). 선물은 같은 자리에 기존 제목 `롱/숏 진입가`(두 방향 포지션 구분). 범위 밖이면 `▲/▼`는 제목 줄에(가격 글자 크기 유지). 지정가·감시가 왼쪽 라벨, 현재가 선·상자, 접근성 이름(`평단가 $X · +5.2%`)은 그대로.
- **배치(`layoutAxisLabels`):** 가격 줄(16px)을 선 높이 중앙에, 제목 줄(12px)은 그 위 → 상자(28px)는 위로만 커짐. 현재가 상자는 고정(절대 이동 안 함)이고 겹치면 평단가 상자가 가까운 쪽 위/아래로 비켜남(간격 2px). 자리가 없으면 축 라벨만 생략(선 유지). 상자에 가리는 눈금 글자는 생략(눈금선 유지), 크로스헤어 상자가 맨 위. 선의 Y 위치·가격 범위·제스처·원화 보기(라벨만 `displayRate`) 불변.
- **검증:** lint:accounts·lint:guides·typecheck PASS. 차트 관련 217 tests PASS. 전체 `npm test` 3,548 중 3,543 PASS, 실패 5건은 모두 선물 주문 제출 비활성(`FuturesLimitEntry`·`FuturesOrderSafety`·`FuturesScreen`) — 재실행마다 다른 테스트가 실패, 단조 시계 preload로는 작업 트리 150/150 ×2, 변경 없는 `git archive HEAD` 사본도 같은 증상(1/2회) → WSL 벽시계 튐 flake, 이번 변경과 무관. 브라우저 `chartPriceLinesBrowser.cjs` 120개(320/360/390px × Light/Dark × 글꼴 1x/2x × 시나리오 5 × USD/원화) PASS: 두 줄 글자가 상자 안, 제목이 가격 바로 위, 가격 줄이 평단가 선 위(현재가 회피 때 제외), 현재가 상자·눈금 글자와 안 겹침. 최소 글자 크기: 제목 9 / 가격 8.34(긴 원화).
- **미검증:** Android/iOS 실기기 NOT_VERIFIED(연결 기기 없음; RN-Web·RNGH 하네스로만 확인).
- **이전 항목 CI:** `ba67bcee` CI 전 job + Futures release fixture PASS(run 41804031739/41804031743) — 아래 11-04 항목의 로컬 `wallet-fx-transfer` 실패는 WSL 시계 문제로 확정.
- **배포:** frontend·인수인계서만 → `[skip render]`, Render 배포 없음. 앱 반영은 새 EAS 빌드.

## 2026-11-04 — 차트 거래 가격선(평단가·지정가·감시가) · 환전 KRW/USD 양방향 입력·방향 화살표·비율 바 (main, push, `[skip render]`)

- **기준/범위:** 시작 HEAD = origin/main `d4c8e0c2`. `frontend/` + 인수인계서만. 백엔드·API·DB·환율/수수료/원장/주문·체결·환전 실행 정책·운영 env·배포 무변경.
- **차트 가격선 — 의도:** 내 보유단가·대기 주문가·감시가를 시장 가격과 차트에서 바로 비교. 공통 `CandlestickChart`에 `priceLines`를 더하고 공유 렌더러만 확장(별도 차트 시스템 없음). 현물 상세·전체화면 차트, 선물 상세·전체화면 차트 4곳.
- **차트 가격선 — 데이터(SoT = 서버 응답만):** 현물 평단가 = `positions(assetId)`의 `averageCost`, 수익률 = 같은 행의 서버 `valuation.returnRate`(state `available`일 때만; stale/unavailable은 가격만). 선물 = 포지션 `averageEntryPrice` + 카드와 같은 `getFuturesPositionDisplay` ROI(레버리지·증거금 기준, Mark 신선할 때만). 지정가 = 활성 대기주문(`status=submitted`·`orderType=limit`, LOC 포함, 조건주문이 만든 주문 포함)의 `limitPrice` / 선물 `submitted` 지정가 진입. 감시가 = `state=watching`인 조건 BUY·조건 SELL·독립 손절가/익절가·선물 조건 진입·선물 손절가/익절가의 `triggerPrice`, 옛 OCO는 서버가 감시 중(`enabled && canMonitor*`)인 active 그룹의 armed 다리만(선물은 그 포지션 것만). triggered 이후 조건은 감시가 대신 만들어진 지정가 주문 선으로, 종료·취소 행과 미감시 entry 손절가/익절가 plan은 표시 안 함. 조건의 발동 후 제출 지정가는 그리지 않음(감시가와 혼동 방지). 종목·통화가 다른 행 제외.
- **차트 가격선 — 조회:** 주문·선물 화면과 같은 query key·함수(캐시 공유, 새 엔드포인트·서버 변경 없음) → 기존 주문/취소/손절가·익절가 invalidation이 그대로 갱신. 포커스 중이면서 이 종목에 선(또는 발동 직후 행)이 있을 때만 재조회(목록 4초, 선물 포지션 2초 — ROI 5초 신선도), 없으면 재조회 없음, 실시간 시세 틱은 요청을 만들지 않음. 게스트·계정 전환 중(선택 ≠ 확인된 계정)·선택 계정이 아닌 선물 화면 계정은 조회 0·선 0, 응답 `tradingAccountId` 재검사(다른 계정 데이터 비표시).
- **차트 가격선 — 표시:** 평단가 = 빨간 실선 + 빨간 라벨 `평단가 $X · +5.2%`(선물 `롱/숏 진입가`; 부호 유지, 양·음 모두 빨강, P&L 문구·손익금액 없음), 지정가 = 파란 파선 `지정가 매수/매도`(선물 롱/숏, LOC), 감시가 = 보라 점선 `조건 매수/매도 감시가`·`손절가`·`익절가`·`조건 롱/숏 감시가`. 현재가(캔들색 3 3 파선 + 오른쪽 축 상자)는 그대로, 라벨은 플롯 왼쪽이라 현재가 상자와 겹치지 않음. 같은 종류·같은 가격은 `· N건` 한 줄, 가까운 라벨은 위아래로 밀어 겹침 없음(공간이 모자라면 우선순위 낮은 라벨만 생략·선은 유지), 표시 범위 밖 가격은 선 없이 그 가장자리에 `▲/▼` 라벨 — Y 범위·수동 스케일·이동·확대·크로스헤어 불변. `최신` 버튼이 보이면 라벨은 그 아래부터(버튼 높이 측정). 원화 보기 = 라벨만 기존 `displayRate`로 환산(선 위치 불변). 차트 접근성 이름에 선 목록.
- **환전 — 의도:** 받고 싶은 금액 기준으로도 환전 금액을 정하고(양방향 입력), 사용 가능 잔액 기준으로 빠르게 정하게(비율 바).
- **환전 — 구조:** 위 `KRW Wallet`(사용 가능 = 잔액 − 예약, 표시 단위로 내림 — 할 수 있는 것보다 크게 보이지 않음) → 가운데 ↓(KRW→USD)·↑(USD→KRW) 화살표 2개(글자 없음, 접근성 이름 `KRW에서 USD로 환전` 등, radio, 선택 = 채움 + 테두리) → 아래 `USD Wallet`. 방향을 바꿔도 지갑 위치 고정, 칸 이름만 `보낼 금액`/`받을 금액 (예상)`으로 바뀜. 그 아래 주문 화면과 같은 `OrderRatioControls`(슬라이더 0~100% + 25/50/75/100%, 별도 최대 버튼 없음), 예상 환전 견적(적용 환율·예상 수수료·예상 수령액; 금액이 없으면 `-`), 환전하기. 환율 오류·재조회·거래 제한·퀘스트 안내 유지.
- **환전 — 입력 모델:** 상태는 마지막으로 입력한 칸과 그 원문뿐(`FxAmountEntry`), 반대 칸은 렌더 중 계산(`resolveFxAmounts`) → 서로 덮어쓰는 갱신 루프가 구조적으로 없고 입력 중인 칸은 원문 그대로(포커스·커서 유지). 보내는 지갑 칸 = 보낼 금액 그대로 `sourceAmount`. 받는 지갑 칸 = 받을 금액 → `fxSourceForTarget`(정밀도 40으로 역산 후 8자리 올림, 기존 `fxPreview`(서버 공식·반올림)로 수령액 ≥ 목표 확인 = 정확 수령액이 목표에 닿는 최소 8자리 금액). 서버 계약(출금 금액 기준 quote → execute)·수수료 차감 통화 무변경, 정확 수령을 약속하지 않음(안내 문구). 8자리 초과·0·지수 표기 등은 기존 문구로 거부.
- **환전 — 견적·멱등 보호:** 방향 변경 = 입력 칸·원문 유지, 새 방향으로 재계산, 기존 action·견적·멱등 키 폐기(기존 동작). 받을 금액 기준은 환율·수수료가 바뀌면 보낼 금액이 다시 계산되므로, 보관된 명령(불확실 아님)의 금액과 다르면 새 의도로 교체(새 견적·새 키). 결과 불명(uncertain)은 그 명령 그대로만 재시도하고 화면 기준을 그 명령의 보낼 금액으로 전환(다른 금액을 보여주며 재전송하지 않음). 계정 전환 시 입력·비율·견적·키 초기화(기존 epoch 범위 검사 유지).
- **환전 — 비율 바:** 기준 = 현재 방향의 보내는 지갑 사용 가능 잔액(예약 제외), 비율 × 잔액을 8자리 내림(100% = 정확히 사용 가능 잔액, 초과 불가), 0% = 금액 비움·실행 불가. 어느 칸에 입력하든 보낼 금액/사용 가능 잔액으로 슬라이더 반영, 잔액 초과면 기존 `잔액이 부족합니다.`, 잔액 0·미확인이면 비활성 + 사유. 실행 직전 신선한 지갑 재조회·서버 재검증은 기존 그대로.
- **퀘스트:** QUEST 01 방향 단계 문구를 화살표 기준으로(`아래 화살표(KRW → USD)…`, 잘못된 방향 `아래 화살표를 선택해 주세요.`), 금액 단계 대상(`fx-amount`) = 보내는 지갑 칸. 완료 판정·명령 보고 무변경.
- **테스트 하네스:** `tradingUiHarness`가 대기주문(`orders`) 읽기와 SELL 종류별 open 읽기, 바뀌는 중인 계정 선택(`h.selectedAccountId`)을 지원. `ledgerTestHarness`는 슬라이더 mock이 없을 때 주문 폴더의 `OrderRatioControls`도 브라우저 슬라이더를 쓰게 함(FX 시트를 실제로 그리는 홈 통합 테스트용). 새 파일 4개(+차트 2개)는 계정 lint 범위에 추가.
- **검증:** 프런트 lint:accounts·lint:guides·typecheck PASS. 전체 `npm test` 3,539 tests/423 suites(신규 52: FX 계산 10·FX 시트 9·환율 갱신 기준별 2·가격선 배치 8·차트 통합(RNGH 하네스) 6·현물/선물 선 생성 6+3·현물/선물 화면 조회 4+4). 일반 실행 3,533 PASS — 실패 6 중 3은 홈 통합 테스트의 슬라이더 로딩(하네스 규칙 수정 후 38/38), 3은 선물 주문 폼 테스트의 시계 진동 flake(같은 파일을 손대지 않은 `git archive HEAD` 사본에서도 매 실행 다른 케이스 실패, 단조 시계 preload로 90/90). 단조 시계 preload 전체 실행 3,538/3,539(나머지 1 = preload가 `Date.now()`를 소수로 만든 산출물, 일반 실행·정수 preload 7/7). 변이 10개(보관 명령 교체 제거, uncertain 재기준 제거, 역산 내림, 비율을 총잔액으로, 발동된 조건 표시, 계정 검사 제거, 범위 밖 선 그리기, 라벨 겹침 처리 제거, 선물 화면 선택 계정 무시, 범위 확장) 전부 테스트 실패로 검출. RN-Web(Playwright): `chartPriceLinesBrowser` 36/36, `fxSheetBrowser` 5개 배치 + 받을 금액 기준 실행(보낸 27,027.02702703원 → 수령 20.00000000 USD) PASS, `guestBrowsingBrowser` quick 112 PASS(비회원 계정 조회 0), `beginnerBrowser` 기본 실행: QUEST 01 환전 실습 390/1x·320/2x/다크 모두 통과(손대지 않은 HEAD는 320/2x에서 옛 방향 칩이 안내 카드에 가려 실패), 이체 실습은 390 통과·320/2x/다크 검토 단계 카드 겹침으로 실패 — 바꾸지 않은 이체 시트이며 HEAD 3회는 그 전에 실패(위 방향 칩, 390의 `dim fully shown` 애니메이션 단언 2회)해 직접 비교 불가. 백엔드(무변경, env 파일 없는 사본): FX·지갑 단위 387 PASS, PG16(UTC, 루프백 `*_test`) `fx.execute`(Quote→Execute·롤백·재전송·충돌·환율 없음/오래됨·동시 초과 인출)·`general-account-fx`·`beginner-quest` 통합 PASS.
- **미검증:** Android/iOS 실기기 NOT_VERIFIED(연결 기기 없음; RN-Web·RNGH 이벤트 하네스로만 확인). 로컬 PG의 `wallet-fx-transfer` 통합 suite는 3회 모두 매번 다른 신선도 코드(`BEGINNER_QUEST_EVIDENCE_REQUIRED`·`FUTURES_INSTRUMENT_UNVERIFIED`·`CONDITIONAL_PRICE_UNAVAILABLE`)로 실패 — 이 호스트의 벽시계가 약 5.5초마다 +7.7초 뒤 −8.2초 튀는 상태(측정)라 20초 suite가 매번 걸침, 백엔드 무변경이라 CI 결과로 확인. 계산된 금액이 긴 경우(8자리 소수) 입력 칸 안에서 가로로 넘겨 보이는 것은 일반 입력과 같음.
- **배포:** frontend·인수인계서만 → `[skip render]`, Render 배포 없음. 앱 반영은 새 EAS 빌드(새 API 없음 → 서버 배포 순서 무관).

## 2026-10-28 — CI 실패 3건 복구 · 대기목록 손절가/익절가 문구 · 퀘스트 카드 떨림 · USD 주문 견적 환율 갱신 · 퀘스트 잔액 부족 이체하기 (main, push, `[skip render]`)

- **기준/범위:** 시작 HEAD = origin/main `f6decd2d`(사용자 미커밋 `frontend/app.json`·`frontend/upload_certificate.pem`은 건드리지 않고 커밋 제외). 백엔드 테스트 러너·부하 fixture·주문 견적 FX 경로 + 프런트. 마이그레이션·DB 스키마·운영 env·배포 무변경.
- **A-1 Core account(`krx-session-close-recovery` 2≠4, d61b027d부터):** d61b027d가 KOSCOM 국내 호가 수집 기본값을 끔(`KOSCOM_ORDERBOOK_COLLECTION_ENABLED` 기본 false, 운영 정책 — config spec도 false를 고정). 장중 수집이 가격 2건만 만드는데 CASE 5가 옛 기본값(가격 2+호가 2)을 기대. 복구 처리 결함 아님. CASE 5 = 운영 기본값(가격 2 생성·호가 요청 0·호가 행 0) + 명시적 opt-in(true)에서 호가 2건 저장·같은 가격 중복 skip·실시간 이벤트 불변.
- **A-2 Limit order(`spot-wallet-transfer` 25001, 2e0a60ae부터):** 러너가 마이그레이션 파일을 multi-statement 단일 query로 보내 PG implicit transaction 안에서 `20261017120100`(CONCURRENTLY 2문장)이 거부. Prisma `migrate deploy`는 문장별 실행이라 운영 무관(로컬 확인). 이 오류가 다음을 가렸다: `20261020120100`의 `pg_constraint` 이름 조회가 DB 전역이라 public의 제약 때문에 private schema에 제약을 안 만들고 `20261020120300` VALIDATE가 42704. 러너만 수정(CONCURRENTLY 파일은 문장별 — 주석 줄 제거 후 분리, `$$`·세미콜론 포함 리터럴이면 중단; pg_constraint 조회는 기존 pg_type 치환처럼 현재 schema 한정). 마이그레이션 파일·이력 무변경. 이후 같은 작업에서 드러난 `futures-limit` 1회 실패(0c4299fa): `snapshot()`이 순서 없는 `findMany` 결과를 JSON 비교 — 같은 값의 취소 주문 두 행이 물리 순서만 바뀌어 'invalid attachment creates no entry…'가 실패. 행을 id 순으로 읽음(내용이 다르면 여전히 실패).
- **A-3 Futures 25(`EMAIL_UNAVAILABLE`, ddeb5576부터):** 가입에 이메일 인증 토큰이 필요해졌는데 fixture 서버에 메일 설정이 없었다. `scripts/load-test/auth-email.ts`: 서버 env에 fixture 전용 키·발신자·secret(controlSecret HMAC), 기존 provider replay가 `api.resend.com` 요청을 프로세스 안에서 응답하고 코드를 실행별 Valkey `load-test:auth-email:<challengeId>`(10분)에 저장 — fixture 키·`@example.invalid` 수신자·`auth-email/<uuid>` Idempotency-Key만, 그 외 차단. prepare는 실제 HTTP `email/request → verify → signup`(요청당 응답 패딩 ~5초). 외부 메일·운영 계정 없음. **그 뒤에 가려 있던 다음 실패**(10-18 이후 처음 노출): 미국 장중에는 `provider_kis_ingest`가 기본 `websocket_trade` 방식으로 KIS WebSocket 승인키(`/oauth2/Approval`)를 요청 → replay가 없는 외부 호출이라 fixture 서버가 설계대로 `EXTERNAL_PROVIDER_ATTEMPT`로 스스로 중단 → 진행 중 catalog smoke 요청 500 또는 최종 감사 `HTTP_TRANSPORT_FAILURE`(CI 3회 모두 같은 순서; 마지막 성공 10-18 07:42Z는 미국 휴장). 원인은 0c4299fa에서 fixture 증거에 막힌 경로(host+path)와 예기치 않은 서버 예외(클래스·코드·숫자 제거 메시지)를 남기게 한 뒤 확정. 9daf273e: fixture env에 `KIS_PRICE_INGESTION_MODE=rest_current_price`(이미 `KIS_WEBSOCKET_STREAMING_ENABLED=false`, replay는 KIS REST만 제공) + REST 방식이 KRX 장중에 읽는 국내 현재가(`quotations/inquire-price`)를 KOSCOM replay와 같은 가격으로 제공(국내 주문은 KOSCOM만 읽음). 승인키 요청은 계속 외부 시도로 차단. 운영 기본값·제품 코드 무변경.
- **B:** 대기목록 `기존 TP/SL(OCO)` → `기존 손절가/익절가(OCO)`(OCO 구분 유지), 다리 `손절 SL/익절 TP` → `손절가/익절가`, 종료 이력 문구 4개, 현물 목록 제목 `손절·익절` → `손절가/익절가`, 대기목록을 가리키는 안내(`대기 목록의 TP/SL…`, `… > TP/SL 종료 이력`) 5곳. 식별자·API·OCO·취소 조건 무변경. 대기목록 밖(선물 포지션 카드의 기존 OCO 영역, 공지, QUEST 04 제목, 레거시 ProtectionPanel)은 그대로.
- **C 원인(Android):** Fabric/Yoga가 각 뷰를 절대 위치 기준 픽셀 격자로 반올림(높이 = round(아래) − round(위)) → 카드가 1dp 움직이면 같은 내용의 측정 높이가 1px 달라짐 → 기존 코드는 높이마다 `Math.ceil` 후 1 미만 차이만 무시해 0.38dp(2.625배)가 1dp 변화로 통과 → 대상 위 카드의 top(= 대상 − 12 − 높이)이 다시 변하는 루프. 측정 주기·실시간 데이터는 원인 아님(가설 1·3 기각, 2·4·5 채택). 재현: 실제 오버레이 + Yoga 반올림식 2.625배 → top 406/404/405/407 무한 반복(수정 전 테스트 FAIL). 수치 모델: 2.625/2.75/2.8125/3.5배에서 설정의 13.5~23.5% 진동, 2·3배(iOS) ≈0, 수정 후 전 배율 0. **수정:** 원시 높이 유지 + 1dp 미만 변화 무시, 합계만 한 번 올림. 160/48ms 측정·추적·키보드·전환 효과 무변경.
- **D 원인:** 주문 quote `findFreshUsdKrwSnapshot`이 DB만 읽고 provider 관측 300초를 요구, 운영 수집은 ~61분 주기 Korea EXIM 단독(ExchangeRate-API는 매 회 `PROVIDER_DISABLED` → "partially failed"). quote가 먼저 실패해 execute의 기존 갱신(`UsdKrwRefreshService`)에 도달 못함. 운영 앱 로그(읽기 전용, 코드·시각만): 10-27 `FX_RATE_UNAVAILABLE` 18건(10:44:27–10:47:14Z 14, 13:16:37–52Z 4) — 직전 정기 관측 24~54분 뒤, provider 정상; 7일간 정기 수집 전체 실패 3회(각 ~1분 내 복구), `FX_RATE_STALE`/`PROVIDER_RATE_*` 0. **수정:** committed 증거가 없거나 오래됐을 때만 기존 coordinator `prepare('orders_quote')`(300초, FX quote와 같은 병합 슬롯, 프로세스당 동시 1회, 신선하면 호출 없음, 금융 transaction 밖) 후 같은 eligibility·우선순위로 현재 시각에 재선택. 실패 시 기존 `FX_RATE_UNAVAILABLE`/`FX_RATE_STALE`(503), quote 미생성, 다음 요청에서 다시 시도(실패 캐시 없음). quoteAt 기준 TTL 15초·30bps·execute 60초 provider-only 재선택·admin_manual 60초·limit fill DB-only·KRW 경로 무변경. 앱 FX 문구에 `잠시 후 다시 시도해주세요.`. 계약 문서 갱신(orders-api-contract, policy-decisions).
- **D 잔여 위험:** execute 60초 갱신은 기존 정책이라 USD 체결이 1분마다 이어지면 최대 분당 1회 갱신(주말·월요일 오전은 회당 2~4회 조회) — Korea EXIM 일일 한도와 ExchangeRate-API 폴백 비활성 상태를 운영에서 확인할 것.
- **E:** 주문 화면이 기존 판정(`buyInsufficientReason`: 수수료 포함·예약 제외 사용 가능 잔액·미확인 시 없음)과 이체 경로·시트 열림을 guide fact로 공개 → 카드 행동 영역(스크롤 밖)에 같은 문구 + `이체하기`(이체 경로가 있는 지갑: 암호화폐 현물·증권 USD; 증권 원화는 문구만), `다음` 비활성 유지. `이체하기` = 이 주문 화면의 기존 `WalletFundingSheet`(퀘스트 가드·학습 게이트·선택 계정 그대로, 열기만으로 자금 이동 없음). 현물 퀘스트 가드에 시트 이름 `WalletTransfer`/`WalletFx` 허용(지갑 탭 자체는 보류 유지). 시트가 열린 동안 안내는 비켜서고 닫히면 같은 단계, 이체 성공 후 지갑 재조회로 해제. 이체는 퀘스트 완료가 아님(기존 판정).
- **검증:** 프런트 `npm run check`(lint:accounts·lint:guides·typecheck·test) PASS 3,428/3,428(401 suites, skip 0; HEAD 3,423 + 신규 5: C 떨림 재현 — 수정 전 FAIL, 카드 안 잔액 안내·이체하기, 공급자 이체 동작·가드, 모델 잔액 부족 상황 묶음, 주문 화면 fact·시트·취소·성공 재조회). 기존 `sellIntentFlows` 1건은 바뀐 OCO 문구로 기대값만 갱신. web export·진단 게이트 PASS. 백엔드 typecheck·진단 게이트 PASS, e2e 3 suites 422/422(env 파일 없는 사본), 단위 전체 5,783 PASS — dev-baseline 3건은 내가 넣은 더미 `DATABASE_URL` 때문(빼고 8/8 PASS), `auth-email.service.spec`은 이 기기 pnpm 배치에서 `express` 해석 불가로 로드 실패(파일 무변경, HEAD CI PASS). orders/fx/refresh 270·load-test harness 111/111 PASS. 로컬 PG16(UTC)+Redis7에 CI env·목록 그대로: Core account 28/28 suites PASS(KRX 포함). Limit order 30 suites 한 DB 연속 실행은 15 FAIL — 첫 실패(wallet-fx-transfer 초보 fixture `BEGINNER_QUEST_EVIDENCE_REQUIRED`)가 journal 시계 역행 15:08:57Z와 같은 초, 정리 FK 실패로 남은 fixture가 뒤 suite를 연쇄 실패(기록된 WSL 패턴). 15개를 fresh DB 단독 재실행 12 PASS, 남은 3개(conditional·futures-f3·wallet-fx-transfer)는 각각 역행 초(15:14:10·15:14:42·15:22:46)에 실패, 역행 직후 시작하면 각 2/2 PASS. spot-wallet-transfer·market-execution·orders.execute·fx.execute는 연속 실행에서도 PASS — 30 suites 모두 로컬 PASS 확인, 최종은 CI. Futures 25 로컬(ts-node, PG 55431·Redis 56381): migrate·serve·guard·prepare PASS(10계정 email request/verify/signup 각 10, 감사 CORRECTNESS PASS·finding 0); catalog smoke·final audit·시계 검사는 CI(이 호스트는 역행으로 시계 검사가 설계상 FAIL). RN-Web(Playwright): 대기목록 320/390 × 글꼴 1/2/3 글자 넘침 0(음성 대조 검출 확인)·TP/SL 문자열 0; QUEST 03 실제 화면 4조합(390/1x·320/1x·320/2x 다크·360/1.3x): 5/8에서 카드 안 `잔액이 부족합니다.`(주문 화면 문구와 동일)·이체하기·다음 비활성, 입력창·링 미가림, 카드 넘침 0, 1.5초 92프레임 카드 위치·높이 변화 0, 이체하기 → 주문 화면 이체 시트(받는 지갑 암호화폐 현물)·안내 비켜섬(보류 안내 없음), 닫기 → 같은 단계·금액 유지, 100 USD 이체 성공 → 안내 해제·다음 활성·금액 유지.
- **GitHub Actions:** b594e8a3/6e535e76/bdf87151 push 후 CI — Core account(A-1)·Backend quality·Frontend quality·Release-critical E2E·Retention·Candle PASS, Limit order는 spot-wallet-transfer PASS(A-2)·futures-limit 순서 1건 FAIL, Futures 25는 prepare·이메일 인증 PASS 후 KIS 승인키 중단으로 FAIL(재실행 동일). 0c4299fa(증거 보강)는 Futures 25 FAIL(최종 감사 transport, 막힌 경로 `/oauth2/Approval` 확인). **9daf273e: CI 7개 job 전부 PASS(run 40542844947) + Futures release fixture PASS(run 40542844949, 미국 장중).**
- **미검증:** Android 실기기(C 떨림 해소, E 흐름·시트) NOT_VERIFIED — 연결 기기 없음, 실제 Yoga 반올림을 모사한 테스트·RN-Web으로만 확인. 운영 배포 미실행.
- **배포:** 커밋 전부 `[skip render]` → Render 자동 배포 없음. **D는 운영 백엔드 배포가 있어야 반영**(마이그레이션 없음; 수동 배포는 그 시점 main 최신 커밋을 배포하므로 승인 후 진행). 앱(B·C·E·FX 문구)은 새 EAS 빌드 후 반영, 서버 배포와 순서 무관(새 API 없음).

## 2026-10-27 — 종목 상세 뒤로가기(탭 간 진입)·주문 대기목록 전체 보기·차트 Y축 핀치/원화 표시 (main, push, `[skip render]`)

- **기준/범위:** 시작 HEAD = origin/main `c545adb6`. `frontend/` + 인수인계서만(사용자 미커밋 `frontend/app.json`·`frontend/upload_certificate.pem`은 건드리지 않고 커밋 제외). 백엔드·API·DB·운영 환경변수·배포 무변경.
- **A 원인:** 홈 보유종목/HOT·포트폴리오·지갑 보유종목·선물 포지션·퀘스트 실습이 `navigate('MainTabs', { screen: 'MarketTab', params: { screen: 'AssetDetail' } })`로 탭을 건너 열 때, 마켓 탭이 아직 한 번도 열리지 않았으면(앱 시작·로그인·계정 전환 직후 — "간헐적") React Navigation이 대상을 마켓 스택의 **유일한** 화면으로 만든다(`initial` 기본값). 아래 화면이 없어 native-stack 헤더에 뒤로가기가 없고, 상세는 탭바도 숨겨 화면 안에서 나갈 수단이 없다. Android 뒤로가기는 탭 이력(`firstRoute`)으로 항상 홈 탭(지갑에서 와도 홈)으로 갔고 고아 상세가 마켓 탭에 남아, 이후 마켓 탭을 누르면 같은 상세(뒤로가기·탭바 없음)가 다시 나와 마켓 목록에 갈 수 없었다 — 이 반복에서 홈의 다음 뒤로가기는 최상위 종료다. 실제 `@react-navigation/core` 빌더·라우터로 재현·검증(`app/navigation/marketTabEntry.test.ts`, 수정 제거 변이 시 4/8 실패). 상세 화면에서 곧바로 앱이 종료되는 경로는 모델에서 재현되지 않았다(실기기 확인 항목).
- **A 수정:** `app/navigation/marketTabEntry.ts` — `openInMarketTab`(탭 간 진입은 `initial: false`: 마켓 목록이 항상 스택 첫 화면, 대상은 그 위에 push → 헤더 뒤로가기 항상 표시, 헤더 뒤로 = 시스템 뒤로) + `returnToEntryTab`(MarketStack `screenListeners`: `returnTab`이 있는 상세를 뒤로가기(GO_BACK/POP — 헤더·Android·iOS 스와이프)로 닫으면 연 탭으로 복귀, 상세는 마켓 스택에서 빠져 마켓 탭은 자기 화면 유지). 홈·포트폴리오 → `HomeTab`, 지갑 → `WalletTab`. 선물 포지션 → 선물 화면은 탭바가 보이는 마켓 탭 화면이라 `initial: false`만(뒤로 → 마켓 목록). 퀘스트 실습(상세·주문·선물)도 `initial: false`. 주문 화면의 종목 변경 후 복귀 `popTo`는 `{ merge: true }`로 `returnTab` 유지. 탭 간 상세의 iOS 뒤로 표시는 화살표만(`minimal`, 접근성 이름 `뒤로` — `마켓`이 아님). MainTabs `backBehavior`·최상위 Android 종료·Navigator 구조·전환 애니메이션 무변경. 새 모듈은 계정 lint 범위에 추가.
- **B:** `PendingOrders` 기본 = 전체(선택된 필터 없음), 선택된 필터 재선택 = 전체, 다른 필터 = 교체. `TP/SL` → `손절가/익절가`(넘칠 때만 슬래시 뒤에서 줄바꿈: U+2060/U+200B, 접근성 이름은 원문). 전체 보기는 기존 목록을 종류별 제목(지정가·손절가/익절가·조건주문) 아래 그대로 렌더하고, 종류별 키로 전체↔필터 전환 시 목록을 다시 마운트·조회하지 않는다. 중복: 선물 조건주문이 만든 지정가 주문은 전체 보기에서 그 조건주문 카드(주문 대기·지정가 주문 취소)에만 표시(현물 `conditionalChildId`와 같은 방향, 지정가 필터에서는 기존대로 표시). 취소·조회·계정 격리 로직 무변경.
- **C-1:** 두 손가락 핀치가 주로 세로로 벌어지거나 오므라들면(수직 기준 약 35° 이내, `VERTICAL_PINCH_RATIO` 1.4) Y축 가격 확대·축소, 그 외 핀치는 기존 X 확대(제스처당 한 의도 고정). `zoomPriceScale`은 기존 수동 Y 스케일(`ManualPriceScale`)을 확장: 핀치 시작 지점의 가격 고정, 기존 factor 한계 0.1~10, 0 아래로 내려가지 않음. 제스처 종료·새 캔들 후 유지, `최신`·종목/봉 변경 시 초기화(기존). 평행 세로 드래그 스케일·X 핀치·가로 드래그·크로스헤어·웹 제스처 무변경.
- **C-2:** 원 선택 시 차트도 원화. 캔들·범위·수동 스케일은 원래 통화로 두고 쓰는 값만(Y축·현재가 라벨·크로스헤어·접근성) `displayRate`로 환산 → 전환해도 이동·확대·Y 스케일 그대로, 캔들 원본·시간·개수 불변. 환율 = 헤더 원화 가격과 같은 서버 환산(`priceKrw / priceLocal`, 같은 basis) — 차트 현재가 = 헤더 원화, 앱 자체 환율·지난 환율 없음, 원화 불가면 달러(헤더와 동일). 원화 소수 = 달러 소수 − 환율 자릿수(BTC·미국주식 정수 원, SUI 1자리, PEPE 5자리 — 정수만으론 `0원` 축). 원래 KRW 자산은 선언 정밀도와 무관하게 정수 원(기존 가드 유지). 선물 차트·국내주식·전체화면 차트 무변경.
- **검증:** 프런트 `npm run check`(lint:accounts·lint:guides·typecheck·test) PASS 3,423/3,423(401 suites, skip 0). 신규 22: 실제 core 라우터 탐색 8(원인 재현 포함), 대기 목록 필터 2, 상세 원화 차트 2, RNGH 이벤트 하네스 세로 핀치·원화 라벨 4, 가격 스케일·두 손가락 판정 2, 차트 원화 포맷 1, 원화 환율·정밀도 3. 기존 8개 파일은 의도한 호출 형태(`initial: false`·`returnTab`·`merge`)·전체 보기 기본값·정밀도 가드로 기대값만 갱신(의미 유지, 선물 조건주문 지정가 주문은 전체 보기 1회·지정가 필터 표시로 분리 검증). 변이: `initial: false` 제거 4/8 실패, 탭 복귀 제거 4/8, 필터 전환 재마운트 → 재조회 테스트 실패, 세로 핀치 판정 제거 2 실패, 라벨 환산 제거 2 실패. RN-Web(Playwright, 실제 RootNavigator·native-stack web·bottom-tabs + 고정 응답, 320/390px): 마켓 탭 미방문 상태 홈 HOT → 상세 헤더 뒤로가기 표시(접근성 `뒤로`) → 홈, 마켓 탭 → 목록(남은 상세 없음), 지갑 기원 → 지갑; 대기 목록 글꼴 1/2/3배에서 `손절가/익절가` 한 줄·칩/화면 안·대기 구역 글자 넘침 0, 전체→필터→해제; 원화 차트 PEPE/SUI/BTC × 글꼴 1/2배 라벨 전부 원·4개 이상 서로 다름·차트 안, 달러 복귀.
- **미검증/남은 것:** 실기기(Android 시스템/헤더 뒤로가기·iOS 스와이프·핀치 감도·Y/X 판정 각도) NOT_RUN — 단위·실제 core 라우터·RNGH 이벤트 하네스·RN-Web으로만 확인. 헤더 원화는 기존 정책대로 정수 원이라 PEPE 헤더는 `0원`(차트는 소수) — 헤더 정밀도는 별도 결정. 전체 보기는 대기 목록 조회가 동시에 돈다(중복 요청 없음, 기존 주기 그대로).
- **배포:** frontend·인수인계서만 → Render 배포 없음(`[skip render]`), 앱 반영은 새 빌드 후.

## 2026-10-21 (2차) — season0 CI 회귀 원인 분리·랭킹 자동 갱신 운영 상태 규명·출시 전 절차 확정 (main, `[skip render]`, 운영 미적용)

- **기준:** 시작 clean HEAD = origin/main `d3e47823e20ab058d982617aabbd139ab1759586`. 운영 live 백엔드 `48ef6741`(5986d7f7·d3e47823 미배포). 근거·수치 전체는 [2차 보고서](backend/docs/launch-season0-readiness-2026-10-21.md), 절차는 [운영 절차](backend/docs/launch-season0-operations.md).
- **CI:** 신규 실패는 Release-critical E2E 7건뿐. `test/app.e2e-spec.ts`가 owned 계정 조회 `where`를 시즌 커밋의 비공개 필터 없이 정확 비교했다(1차 검증이 `test:e2e`를 안 돌림). 새 계약으로 단언 보완, 필터 제거 변이 시 7건 FAIL 확인. 나머지는 기존 실패: Backend quality(`auth-email-fixture.ts` require-await, ddeb5576부터 — 뒤의 typecheck/build/unit/진단 게이트를 CI에서 건너뛰게 했으므로 수정), Core account(`krx-session-close-recovery` 2≠4, d61b027d부터), Limit order(`spot-wallet-transfer` 25001, 2e0a60ae부터), Futures 25(`EMAIL_UNAVAILABLE`, ddeb5576부터). 뒤 둘·krx는 미수정. 독립 fresh DB 단계 5개(season0 포함)는 `if: ${{ !cancelled() }}`로 앞 실패와 무관하게 실행(작업은 계속 FAIL).
- **랭킹:** 운영 `SCHEDULER_RANKING_ENABLED`·`ENABLE_RANKING_SCHEDULER` 미설정 → `season_ranking_generation` 실행 0건, 발행은 시즌 체결 직후 이벤트 갱신뿐(마지막 10-20 13:41:44Z, 그 전 10-10), 5분 스냅숏 없음. 결정 기록 없는 설정 누락이며 코드 결함 아님(코드 무변경). 실패 시 기존 순위 유지, 앱 60초 재조회는 최신 발행본. 켜려면 승인 후 env 추가+재배포. refresh가 참가자별 시즌 전체 스냅숏 이력을 읽어 21일차 참가자당 ~35ms(로컬 PG17, 500명 17초) — 수백 명 이상이면 별도 개선 검토.
- **재검증:** 전환 원자성·cutoff·금융 경로 공통 잠금·개발 시즌 비정산·정리 범위/FK/롤백을 코드와 로컬 PG16/PG17로 확인. 정리 apply의 "Ops lease 0" 조건은 끄는 env가 없는 1초 금융 worker 6개+LOC 때문에 서비스 중지 없이는 결정적으로 보장되지 않음 → 운영 절차에 A(서비스 suspend)/B(플래그+재배포 후 재시도)/C(`restore-development`만) 정리. 중지된 개발 시즌 선물은 청산이 멈추고 risk worker가 `SEASON_NOT_ACTIVE`를 기록(진단 소음).
- **앱:** 서버 새 오류 `SEASON_TEST_ACCESS_DENIED`가 미매핑이라 비승인 사용자에게 "잠시 후 다시 시도해주세요."가 보였다 → 고정 문구 매핑(새 빌드부터).
- **운영 조회(읽기 전용):** env 플래그 이름·불리언만, PG는 READ ONLY 세션+롤백. 미적용 마이그레이션은 `20261021020000_add_launch_season_control` 1건(확장형, 구 코드 호환). PITR AVAILABLE(2026-10-16T23:43:38Z부터), export 0건. launch 행/cutoff 생성 뒤에는 season0 이전 코드로 롤백 금지.
- **미실행/미검증:** 운영 배포·migrate·env 변경·시즌 생성/arm/정리, EAS 빌드, 실기기, PITR 복원 연습.

## 2026-10-21 — season0 준비·개발 시즌 안전 전환·제한 테스트/정리 (main, 운영 미적용)

- **기준:** 시작 clean HEAD/origin/main `5986d7f7111f6c8eb4f80f2a3eb1282c8f5b88e1`. 기존 병행 worktree/브랜치는 보존. 사용자 승인 범위에 따라 backend/frontend·기존 CI·문서 수정. [운영 절차](backend/docs/launch-season0-operations.md), [전체 검증/파일 보고](backend/docs/launch-season0-validation-2026-10-21.md).
- **원인/설계:** 2000~2099 active 개발 시즌 때문에 기존 lifecycle의 중복 활성 검증과 충돌한다. ended로 바꾸면 자동 금융 정산에 포함되어 일시 복구와 기록 보존을 해친다. Season에 출시 식별/명시적 arm/시즌 전체 suspension/예약 cutoff/복구 소유권 등 7개 필드만 추가했다. 기존 네 상태/스케줄러 유지. 준비만 한 upcoming은 개발을 막지 않는다. arm 시 개발 cutoff를 저장해 scheduler가 늦어도 서버 DB 시각부터 거래를 닫고, 기존 lifecycle에서 dev 비공개/중단 + launch active를 원자적으로 처리한다. 원장/잔액/주문/포지션을 복구 명목으로 재작성하지 않는다.
- **정책:** test/release 모두 이름 season0, 초기 1,000만 원·개발 수수료·정확히 504시간·최종 5종목 AND 인정 거래대금 300%. 개발에 소급 없음. 미사용 upcoming의 원래 시작 전만 날짜 변경, +21일 재계산, 기간 충돌 거부. DB CHECK/trigger도 보완. 공식 출시 날짜는 미정이며 운영 DB에 launch 행을 만들지 않았다.
- **공개/거래:** 공통 시즌/계정 필터를 현재·목록·홈·계정·랭킹·전적·최종 결과·타인 조회·보상/배지·금융 읽기에 적용. 기존 Season 잠금과 잠금 후 DB 시각에서 신규 금융 쓰기를 거부한다. 중지된 개발 시즌은 자동 정산/예약 cleanup 대상에서 제외. 일반·초보 및 기존 일반 종료 시즌 replay/정산 계산 유지. dev seed/복구는 원격/production 쓰기 차단.
- **운영 CLI:** `pnpm run season:launch`는 기본 strict read-only 계획(감사도 무쓰기), active admin/operator 전용, UTC DB 세션 필요. 검토 plan·DB/season 확인·백업 증거 참조를 갖춘 apply만 허용하며 기존 감사에 같은 TX 기록. 테스트 1~20명 allowlist, stop 후 worker drain. cleanup은 전용 시즌/계정의 44개 테이블만 명시 순서로 삭제하고 같은 TX에서 dev 표식을 복구한다. 전체 incoming FK·건수/행 지문·계정/JSON 참조·외부 전송/지급/과거 처리 흔적·활성 Ops lease를 검사하고 차이가 있으면 중단/전체 롤백. 보상/지급 요청의 nullable 순환 포인터만 대상 시즌 안에서 명시 해제하고 건수 검증한다. 사용자·공유 시세/FX·다른 계정·공통 Ops/감사는 보존. 테스트/출시는 새 ID, 활동한 시즌 날짜 재사용 금지.
- **앱:** 서버 displayBadge만으로 회색 beta. 공통 SeasonTitle로 홈·참가/차단·계정 선택/전환·MY 배지·전적/최종 결과·타인 요약에 적용. 개발·일반·초보 미표시. 큰 글꼴 wrap/최소 높이, 기존 제목 clamp 유지. 계정 목록 30초 갱신·cutoff timer·비공개 계정 제거 시 이전 선택/관련 캐시 정리로 기존 참가 흐름을 사용한다.
- **검증:** 프런트 `npm run check` 3,392/3,392 PASS(397 suites, skip0), 이후 홈 wrapper 폭 배분 보완 관련73·최종 typecheck/계정 lint 재검사 PASS. 백엔드 전체 5,790 PASS(358 suites, 기존 opt-in126 skip), 로컬 PG17 UTC 출시/정리57 assertions·기존 최종 자격/정산16 scenarios·금융 계정 scope2 suites PASS, CLI read-only/승인/감사/stale plan PASS. backend typecheck/build·계정 lint·신규/직접 변경 코드 lint·candle format·Prisma 재생성84파일 일치·migration drift 없음·양쪽 진단 게이트·diff check PASS. 실제 SeasonTitle RN-Web 8조합 + 실제 홈/계정 provider 16조합(320/390×글꼴1/2×Light/Dark×기본/긴 이름) 제목·beta·계정 변경 버튼 겹침/넘침 없음. 기존 전체 candle lint는 무변경 auth-email-fixture.ts:22 require-await 1건으로 FAIL; 검사/테스트를 약화하지 않았다.
- **운영 실측/미검증:** Render read-only 조회 dev 참가 7·랭킹 19(과거 21과 다름), fee 각0.001, DB UTC. 로컬 PG의 KST 초기 세션이 추가 주문/FX 회귀를 만료시켜 UTC로 맞춰 재검증했고 운영 CLI에 비UTC 거부를 추가했다. 실제 백업/PITR 복구 창과 복원 연습·운영 앱 참가/거래·실기기/네이티브 UI는 미검증. 운영 apply 전에 절차에 따라 확인해야 한다.
- **배포:** Render backend/main commit 자동 배포 및 build의 `prisma migrate deploy`를 확인했다. 이번 반영은 `[skip render]`; 운영 deploy/환경 변경/migrate/시즌 생성·전환·삭제는 미실행. 다음 커밋/수동 배포에는 skip이 적용되지 않으므로 다음 운영 배포의 schema 포함을 별도 승인해야 한다. 신규 클라우드 DB 생성 없음.

## 2026-10-20 — 내 순위·시즌 뱃지 카드 수익률 = 총자산 글자 · 선물 종목상세 전일대비(직전 UTC일 확정 일봉 종가 기준) (main, push)

- **시작/범위:** origin/main = HEAD `48ef6741a87a9732ab01c3a2ee899e769b297d1d`(clean, GPT 조사 기준과 동일). `frontend/` + 인수인계서만. 백엔드·API·DB·운영 환경변수 무변경.
- **A 카드 수익률:** `StandingCard`(랭킹 `내 순위`, MY `내 뱃지`, 시즌최종결과 하단 뱃지 — 셋 다 이 컴포넌트)의 수익률을 총자산과 같은 `Text`·같은 스타일로 그린다: `figureValue`(16/700/줄높이 22/tabular-nums) + 카드 전경색(티어 아트 = `tierForeground` 색과 그림자, 티어 없는 카드 = 화면 기본 글자색). 방향 칩(`riseSurface/fallSurface`)·방향색 제거, 위치·문구·부호·반올림(`getRecordFinancialDisplay`) 그대로. 일반 랭킹 행·TOP 3 시상대·시즌최종결과 상단 `수익률` 수치(방향색 유지)·`rankingFigureText`·금융 색 정책은 그대로.
- **B 선물 전일대비:** 종목상세의 `24시간 변동률`(Binance rolling 24h `priceChangePercent`)을 `전일대비` = (신선한 Futures Last − 같은 계약의 직전 UTC일 확정 1d 종가) / 그 종가 × 100으로 바꿨다. 하루 = 00:00~24:00 UTC(서버 시계, `futuresServerNow`). 기준 봉은 기존 `GET /futures/instruments/:id/candles?interval=1d&range=1y&limit=2`(1d 차트와 같은 라우트·서버 공유 캐시, 응답 2봉: 직전일 확정 + 오늘 진행 중). 쿼리 키에 직전 UTC일 시작 시각이 들어가 날짜가 바뀌면 새로 읽고 이전 날 값은 남지 않는다. 표시 조건(`detailDisplay.ts`): 계약 id·심볼·`1d`·`contract_last_trade`·`binance_usdm`·`PERPETUAL` 일치, 정확히 그 날짜의 봉 1개, `provisional:false`, 응답 `fetchedAt` ≥ 그 날의 끝, 종가 > 0, Last 신선(`freshFuturesReference`). 하나라도 아니면 `전일대비 -`(0% 아님, 전전날로 대체 안 함). `$`/`원` 전환과 무관하게 USD 가격끼리 계산. 기준이 있으면 120초(1d 차트 주기), 없으면 15초마다 다시 읽음(화면 포커스 중만). 문구·형식·색은 현물 상세와 같다(`formatPercent`, 0은 `0%`, 상승/하락색). 선물 마켓 목록의 24시간 통계(`marketStats`)·Last/Mark 수집·차트·주문·포지션·정산은 그대로.
- **호출 비용:** 앱→서버는 상세 1화면당 위 1건(+주기 재조회), 응답 2봉. 서버→Binance는 기존 1d 공급자 캐시(계약당 1개, 1d 차트와 공유, 10분 미사용 시 폐기)로: 차가운 첫 조회 1회(366행, weight 2), 120초 신선도 안에서는 호출 없음, 이후 꼬리 읽기(<100행, weight 1). 1회씩·150ms 간격·분당 상한·복구 예약 weight 240 등 기존 보호 그대로.
- **검증:** 프런트 `npm run check`(lint:accounts·lint:guides·typecheck·test) PASS 3,388/3,388(397 suites, skip 0; HEAD 3,381 + 순증 7 — `detailDisplay` 순수 규칙: UTC 경계·KST 아님·확정/미확정·전전날 대체 금지·타 계약/구간/가격 기준·수신 시각·포맷, 상세 화면: Last 기준 +/−/0·24시간 값 미사용·원 전환 무관·`-` 5종·서버 시계 자정 통과(새 날 읽기 대기 중 `-`, 이후 새 기준)·계약 전환 시 이전 계약 값 미표시·목록 밖 계약은 1d 읽기 없음; 카드: 수익률 스타일 = 총자산(티어 6종×라이트/다크×두 팔레트×상승/하락/0/없음), 칩 없음, 같은 화면 목록 행은 방향색 유지, 시즌최종결과 상단 수치 방향색 유지). `test/futuresFixtures.cjs` 캔들 픽스처 `source`에 서버처럼 `delivery`·`fetchedAt`·`stale` 추가. 기존 `rankingTierBrowser`(RN-Web) QUICK PASS(14 layouts, 내 순위 대비 48카드 최저 5.41:1) + 대비 전체(320/390/430 × 1·2배 × 일반/긴 값 × 라이트/다크 × 두 팔레트 × 6티어 × 상승/하락 = 576카드, 최저 5.21:1, 56 layouts/224 rows) PASS. 백엔드는 일회용 jest 스펙(커밋 안 함)으로 실제 `FuturesCandlesService`의 1d·limit 2 응답을 확인: 낮 [직전일 확정, 오늘], 자정 직후 자정 전 사본이면 막 끝난 날은 제외(미확정을 확정으로 내보내지 않음), 갱신 후 [막 끝난 날 확정, 새 날], 오늘 봉이 아직 없어도 직전일 포함 — 4/4 PASS, 기존 선물 캔들 스펙 3개 41건 PASS. `queryKeys.ts`의 기존 lint 오류(`normalizeFilterKey`, 게이트 범위 밖)는 HEAD부터 있던 것으로 그대로 둠. 실기기 확인은 하지 않았다.
- **배포:** `frontend/`·인수인계서만 바뀌어 push해도 Render 배포 없음(rootDir backend). 앱 반영은 새 빌드 후. 기존 API만 쓰므로 서버와 순서 무관.

## 2026-10-20 — 랭킹 전체 탭: 내 순위에서 시작 · 맨위로/맨아래로 · TOP 3 시상대 (main, push)

- **시작/범위:** origin/main = HEAD `2ad3a126d59a568574ec5fa70b114cf1a227759e`(직전 시즌최종결과 작업 push 직후, clean; GPT 조사 기준 `6408bab7`). 프런트 랭킹 화면 + 백엔드 랭킹 조회 파라미터 1개. DB·랭킹 계산·스냅샷·공개/제외 정책 무변경. [상세](frontend/docs/ranking-all-tab-podium-2026-10-20.md).
- **백엔드:** `GET /api/v1/ranking?anchor=me`(scope all만, 그 외 400 `INVALID_RANKING_ANCHOR`) — 같은 RR 스냅샷에서 공개 행 중 내 위의 수(`rank < 내 rank`, 제외·숨김 미포함)를 offset으로 써서 내 행부터 반환, `pagination.offset`이 시작점. 내 행이 없으면 offset 0(기존과 동일). count 1회 추가(인덱스 `seasonId,rankType,rankingDate,rank`). [계약](backend/docs/ranking-api-contract.md).
- **전체 탭:** 첫 페이지 anchor=me → 내 행을 화면 맨 위로(헤더는 위로 밀림) → 바로 위 한 페이지만 읽음. 위로 스크롤 시 화면 2개 이내면 한 페이지씩(배치 전 금지, 동시 1개, 도착 후 다시 위로 스크롤해야 다음) — 650위에게 1~649위를 먼저 읽지 않는다. iOS/Android는 `maintainVisibleContentPosition {minIndexForVisible:0}`(RN 0.83 VirtualizedList가 헤더 +1, 렌더 창도 이동)로 보던 행 유지. 탭 복귀·새 발행본 → 새 구간(쿼리 키 `시작:nonce`)으로 내 행에서 다시. 친구·TOP10 무변경.
- **맨위로/맨아래로:** 전체 탭에만, 오른쪽 아래 36dp 원형 2개(터치 48, 아이콘만, 접근성 이름 맨위로/맨아래로). 구간 밖이면 첫 페이지 또는 마지막 페이지(`total−50`)만 읽고 이동, 맨아래는 측정된 끝으로(목록 `scrollToEnd` 추정치는 웹에서 헤더만큼 모자랐음) + 1.5초 끝 따라가기(드래그 시 중단). 비활성은 실제 경계(구간 시작 0·스크롤 0 / 구간 끝 = total·끝까지)로만. 목록 아래 여백 104.
- **TOP 3 시상대:** 기존 발행본 조회(scope all, limit 3)의 1·2·3위가 정확할 때만, 순위 안내 아래·탭 위(위·아래 16), 화면 2·1·3, 스크린리더 1·2·3. 사양 수치 그대로(카드·조명·링·왕관·단상·글자), 고정 높이는 최소 높이로(큰 글꼴에서 잘림 방지, 기본 크기 약 219), 단상 숫자 `maxFontSizeMultiplier 1.3`, 큰 수익률은 열 안 줄바꿈. `ProfileAvatar`에 선택 prop `frameStyle` 추가(기본 무변경). 목록 1~3위 행 그대로.
- **검증:** 백엔드 typecheck·`nest build`·prettier PASS, 단위 전체 357 suites/5,781 PASS(126 opt-in skip; anchor 3건 추가), e2e 3 suites/422 PASS(빈 cwd, `anchor` scalar 행 포함), 진단 게이트 backend/frontend PASS. 프런트 `npm run check`(lint:accounts — 신규 `RankingPodium.tsx`·`podium.ts`를 게이트 범위에 추가 — ·lint:guides·typecheck·test) PASS 3,381/3,381(397 suites, skip 0; 신규 `RankingAllTab.test.ts` 13·`podium.test.ts` 3·ProfileAvatar 1, 기존 테스트는 페이지 파라미터 `limit`·행 SVG 범위만 갱신), web export PASS. RN-Web 확인(일회용, 저장소 밖) 24조합(320/360/390 × 글꼴 1/2배 × 라이트/다크 × 일반/긴 닉네임·큰 수익률): 내 행 시작·위 한 페이지·맨위로(시상대+1위, 비활성)·맨아래로(마지막 행이 버튼 위, 비활성)·시상대 글자 잘림 없음·왕관 카드 안·단상 카드 바닥 밀착. 기존 `rankingTierBrowser` QUICK PASS. RankingScreen의 기존 lint 경고(viewState useMemo deps)는 HEAD부터 있던 것으로 그대로 둠(게이트 범위 밖). 웹(RN-Web 0.21)은 maintainVisibleContentPosition이 없어 위 페이지 도착 시 화면이 바뀜 — 웹은 위 페이지를 사용자 스크롤 때만 한 페이지씩 읽음(폭주 방지 확인). iOS/Android 실기기 확인은 하지 못했다(연결 기기 없음) — 위치 유지·관성 스크롤·시스템 글꼴은 기기에서 확인 필요.
- **배포:** 백엔드 변경(파라미터 추가, 기존 요청 동작 동일)이라 `[skip render]` 없이 push하면 Render 자동 배포. 구 서버는 `anchor`를 무시(알 수 없는 쿼리 키는 무시)하므로 새 앱 + 구 서버 조합이면 전체 탭이 1위부터 열리고 내 행 위치 이동만 빠진다(오류 없음).

## 2026-10-20 — 시즌최종결과 화면·결과 확인 상태·계정 선택 UI 개편 (main, push)

- **시작/범위:** origin/main = HEAD `6408bab7aedcd8a9b55cefec0a01104aa8d811b7`(clean, GPT 조사 기준 `a8d09b27` 이후 이용약관 커밋 1개). 바로 아래 이용약관 항목은 그 커밋 `6408bab7`로 이미 main/origin에 있다(제목의 "미커밋"은 작성 당시 기준). 백엔드+프런트+문서.
- **결과 확인 상태(SoT=서버):** `season_participants.final_result_viewed_at`(nullable, 마이그레이션 `20261021010000_add_season_participant_final_result_viewed_at` = ADD COLUMN 1개, 백필 없음 — 이미 정산된 시즌 참가자도 NULL로 시작해 화면을 보기 전까지 미확인). `rewardGrantedAt`·보상 상태와 무관. `GET /api/v1/records/me/seasons/:seasonId/final-result` = 정산 저장값만(시즌·참가자·final 행을 REPEATABLE READ 한 스냅샷, final 행 계정 범위 검증): `available`(참가자 finalRank/finalTier = 내 뱃지 값, 자산·수익률 = final 행, 행 rank = finalRank 필수) / `not_qualified`(참가자 정산 합계, 순위·티어 없음) / `excluded` / `pending`(settled 전) / `unavailable`(final 행 없음·불일치 등) / `not_joined`. `POST …/final-result/view` = 표시 가능한 3상태만 기록(그 외 409 `SEASON_FINAL_RESULT_UNAVAILABLE`, 미참가 404 `SEASON_NOT_JOINED`), `UPDATE … WHERE final_result_viewed_at IS NULL` 후 저장값 반환 → 멱등·동시 요청에도 최초 시각 1개. 계정 목록 `season.finalResultViewedAt`로 노출. 계정 삭제의 정산 시즌 고스트 행은 이 값을 복사하지 않는다(개인 표시 상태). [계약](backend/docs/records-api-contract.md), [계정 목록](backend/docs/trading-accounts-api-contract.md).
- **계정 선택(로그인 직후):** 순서 시즌모드 → 일반모드 → 초보모드(지난 시즌 계정 목록은 맨 아래 그대로). 시즌 설명 `정해진 기간동안 가상투자로 수익률을 경쟁해보세요!`. 시즌 진입: 참가 중 시즌 카드(기존) + 진입 카드 1개 — 정산 완료·미확인 시즌(최신 종료 순, `finalResultViewedAt === null`일 때만; 필드 없는 구 서버는 미확인으로 보지 않음) `시즌결과 확인하기` → `SeasonFinalResult` / 확인 후 참가 가능 `시즌참가하기` → SeasonJoin(기존 참가 정책: 실효 active·미참가·계정 없음) / 그 외 비활성 `다음시즌이 곧 시작됩니다`(이 상태에서만 현재 시즌을 60초마다 다시 읽어 시즌이 열리면 자동 전환). 종료·정산 대기 시즌이 있으면 `○○ 결과를 정산하고 있습니다…` 안내만(확정 결과 없음). 미보유 버튼 `일반모드 계정만들기`/`초보모드 계정만들기`, 보유 시 기존 버튼·동작 그대로. 자동 선택·생성·참가 없음.
- **시즌최종결과 화면(`SeasonFinalResult`, 루트 스택·헤더 제목 `시즌최종결과`):** 시즌명 → 티어 엠블럼(기존 이미지) → 티어명 → 최종순위 → 수익률 → 최종자산 → 최종 시즌 뱃지(내 뱃지와 같은 `SeasonBadgeCard`, 같은 `toSeasonBadges` 규칙) → 확인(뒤로). 자격 미달: 엠블럼 대신 빈 링, 티어명·최종순위 `최종 랭킹 자격 미충족`, 정산 자산·수익률 표시, 뱃지 없음 안내. 제외·정산 대기·검증 불가·미참가는 안내 문구만. 결과가 화면에 표시된 뒤에만 view POST 1회(조회 실패·pending·unavailable은 기록 안 함), 저장 실패 시 미확인 유지 + `다시 시도`(자동 반복 없음), 성공 시 서버가 돌려준 시각으로 결과·계정 목록 캐시 갱신 후 계정 목록 재조회.
- **기존 화면:** SeasonAccountHome의 `보상 확인` 삭제 → 정산 시즌에만 `시즌최종결과 보기`(같은 결과 화면, 과거 시즌 재열람용 — 지시서 밖 추가, 원치 않으면 버튼 1개 삭제). 자격 미달 정산 계정: 홈 히어로가 `not_qualified` 확정 자산·수익률 표시(이전엔 "수익률을 계산할 수 없습니다"), 홈 티어명 `최종 랭킹 자격 미충족`(랭킹 API final + `FINAL_RANKING_NOT_QUALIFIED`일 때만), 포트폴리오 요약·비중 안내 동일 처리. MY 내 뱃지·보상 지급 내역·일반계정 광고 보상 그대로.
- **계정 변경 바텀시트:** 일반계정 없음 → 초보모드와 같은 카드(`ModeEntryCard`: 제목 `일반모드`, 설명, 전체 폭 그라데이션 CTA `일반모드 계정만들기`, 로딩·원본 오류 ErrorNotice). `매매 가능 · KRW↔USD 환전 가능`·오른쪽 `시작` 삭제. 생성 API·생성 후 선택 동작 그대로. 높이 `min(480, 70%)` → `accountSheetMaxHeight` = min(창 85%, 창 − 상태바·하단 inset − 시트 프레임 40 − 탭으로 닫을 배경 24), 넘치면 내부 스크롤. 계정 목록 순서 그대로.
- **검증:** 백엔드 typecheck·`nest build`·`lint:accounts:check` PASS, 단위 전체 357 suites/5,778 PASS(126 opt-in skip; HEAD 356/5,767), e2e 인증 표(새 2 라우트 포함, 빈 cwd) PASS, 신규 파일 prettier/eslint(레포 공통 `jest.requireActual` any 외) PASS. 로컬 일회용 PG16 `final_result_view_test`(UTC): 마이그레이션 94개 적용·재실행 무변화·`migrate diff` 무차이, 실 DB 확인 스크립트(순위/자격미달/제외/정산대기/손상 상태, 409·404 무기록, 동시 8회 → 시각 1개, 재호출 동일, 타 참가자 무영향, 계정 목록 노출) PASS 후 DB 삭제. 진단 게이트 backend/frontend PASS. 프런트 `lint:accounts:check`(신규 화면을 스크립트 범위에 추가)·`lint:guides:check`·typecheck PASS, 전체 테스트 3,364/3,364(392 suites, skip 0; 첫 실행의 9건은 루트 화면 목록을 고정한 테스트 4개 파일이 새 라우트를 몰라서 — 스텁·목록 갱신 후 통과), `expo export --platform web` PASS. RN-Web 확인(일회용 스크립트, 저장소 밖) 80화면: 계정 선택 6상태·결과 화면 3상태·계정 변경 시트 × 320/390 × 글꼴 1/2배 × 라이트/다크 — 글자 잘림·가로 넘침 없음, 결과 화면당 확인 기록 1회, 시트 최대 85%·내부 스크롤·CTA 도달. 실기기(Android/iOS) 확인은 하지 않았다.
- **배포:** 이 커밋은 백엔드를 포함하고 `[skip render]`가 없어 push 시 Render가 자동 배포하며 빌드에서 마이그레이션이 적용된다(nullable ADD COLUMN, 짧은 잠금; 구 코드와 호환). 새 API는 추가뿐이고 계정 목록 필드도 추가라 구 앱 영향 없음. 앱의 새 화면은 새 빌드(EAS) 배포 후 사용자에게 보인다 — 서버 먼저가 안전하다(구 서버에서는 계정 목록에 필드가 없어 `시즌결과 확인하기`가 나오지 않고, 홈의 `시즌최종결과 보기`만 조회 오류가 된다).

## 2026-10-20 — 이용약관 결정사항 반영 1·2·3·4·7·8번: 만 16세 확인·약관 링크·정지 안내·제재 사유 필수·보관기간 자동 삭제·최종 결과 푸시 30일 (미커밋, 운영 배포 없음)

- **시작/범위:** HEAD `a8d09b27c7c8b782c123da135bb54ad1e345158b`(main, clean)에서 작업 트리 직접 수정. 커밋·push 없음(지시서 정책). 백엔드+프런트+인수인계서. 사용자 입력: 약관 버전 `2026-10-20`, 이용약관·개인정보처리방침 주소는 둘 다 `nanghwa.com`으로 답해 `https://nanghwa.com`(홈)으로 넣었다. 웹에는 실제 문서 `https://nanghwa.com/tradingclass/terms/`·`/tradingclass/privacy/`(둘 다 시행일 2026-10-20)가 있으나 선택되지 않았다 — `frontend/src/constants/legal.ts` 한 줄로 바꿀 수 있다.
- **A(1·2번) 가입 동의:** `POST /auth/signup`에 `ageConfirmed: true`와 `termsVersion`(= 서버 `CURRENT_TERMS_VERSION`, `backend/src/auth/terms.constants.ts`)이 필수. 아니면 400 `AUTH_SIGNUP_CONSENT_REQUIRED`(누락·불일치 공통). 다른 본문 검증과 같은 단계, IP 완료 예산·이메일 증명 소비 전이라 거절돼도 증명이 남고 회원은 생기지 않는다. `users`에 `terms_version VARCHAR(32)`·`terms_accepted_at`·`age_confirmed_at`(nullable, 마이그레이션 `20261021000000_add_user_terms_consent` = ADD COLUMN만, 백필·재동의 없음) — 가입 트랜잭션의 서버 시각 하나로 기록, me/로그인/가입 응답에 노출하지 않음, 탈퇴 시 행과 함께 삭제. `terms_accepted_at`은 "그 약관 버전과 고지 문구가 표시된 화면에서 가입이 완료된 시각"(약관 체크박스 없음). 앱: 체크박스는 `[필수] 만 16세 이상입니다` 하나(기본 해제, 미체크면 인증번호 발송·가입 모두 막고 입력 오류 문구), 그 아래 `가입하면 이용약관과 개인정보처리방침에 동의한 것으로 봅니다.`(두 단어가 외부 브라우저 링크, 열기 실패는 오류 문구). 약관을 바꾸면 백엔드·프런트 상수를 함께 올린다(프런트 테스트가 두 값을 대조).
- **C(3번):** 정지 `회원님의 계정이 정지됐습니다. admin@nanghwa.com으로 문의하세요.`, 삭제 `…삭제 처리됐습니다…`, 알 수 없음(`USER_NOT_ACTIVE`) `…정지되었거나 삭제 처리됐습니다…`(상수 `BLOCKED_ACCOUNT_MESSAGES`). 로그인·가입의 기존 차단 줄 그대로, `selectable`. 스플래시·시즌 참가 화면은 `USER_NOT_ACTIVE` 매핑으로 같은 문구(ErrorState라 복사 불가).
- **D(4번):** 회원 정지·삭제, 시즌 제외·랭킹 숨김(`hidden: true`)·최종 결과 정정은 사유 필수(공백·누락·비문자열 → 400 기존 코드 `INVALID_MODERATION_TEXT`, 감사 로그·상태 변경 없음). 복구·정지 해제(`active`)·숨김 해제는 선택 유지. 최대 길이 500/120 유지. 상태 변경은 권한·상태값·자기 자신 검사(기존 실패 감사 유지) 뒤, 트랜잭션 전에 사유를 본다. 회원 통지는 운영자 수동 이메일(코드 없음).
- **E(7번):** `DataRetentionCleanupService` — Auth 유지보수 tick(1분)에서 이메일 정리 직후, 매시간: 세션 종료(폐기는 `LEAST(expires_at, revoked_at)`) 후 90일, 감사로그 1년, 문의+답변은 답변 시각(미답변은 접수일, 가정) 후 3년. 표마다 500행·advisory lock·SKIP LOCKED·고정 SQL, 가득 차면 10배치 후 1분 뒤. 설정 4개(`DATA_RETENTION_CLEANUP_ENABLED`·`AUTH_SESSION_RETENTION_DAYS`·`OPERATOR_AUDIT_LOG_RETENTION_DAYS`(최소 365)·`INQUIRY_RETENTION_DAYS`)는 기본값으로 동작, 운영 env 미설정. [보관기간 계약](backend/docs/data-retention.md).
- **F(8번):** push prune의 `season_final_result` 면제 제거(30일). 최종 결과는 종료 14일 이내 시즌만 스캔하고 행은 종료 뒤 생성되므로 30일 뒤 삭제돼도 재발송되지 않는다 — 주석·계약 §2.6/§5·설정 테스트(30일−14일 ≥ 7일)·DB 시나리오로 고정.
- **검증:** 백엔드 typecheck·nest build PASS, 단위 전체 356 suites/5,767 PASS(126 opt-in skip), e2e 3/417 PASS(빈 cwd에서 실행 — `.env*` 미로드), 진단 게이트 backend/frontend PASS, `lint:accounts:check`(백·프런트)·`lint:guides:check` PASS, 수정 파일 eslint는 HEAD 대비 새 위반 0(기존 위반은 그대로)·prettier PASS(e2e 파일의 HEAD 미포맷 구간은 손대지 않음). 로컬 일회용 PG16(127.0.0.1, UTC) `*_test` DB: 마이그레이션 93개 적용·재실행 변화 없음·schema drift 없음, DB 스위트 data-retention(16 checks)·auth+email·account-deletion·active-admin race·trading-account-link·settlement exclusion race·final qualification·push(최종 결과 30일 시나리오 포함)·inquiries·mvp-flow·limit-order create race 전부 PASS. 프런트 전체 `npm run check`(lint:accounts·lint:guides·typecheck·test) PASS — 388 suites/3,332 tests, 실패·skip 0(인증 화면 신규·수정 테스트 포함), `export:web` PASS. 실기기·브라우저 화면 확인은 하지 않았다.
- **배포/리스크:** 운영 배포·운영 DB·운영 env·Render/EAS 조작 없음(이번 작업은 운영 환경을 보지도 바꾸지도 않았다. HANDOVER 기록상 `PROFILE_IMAGE_STORAGE_ENDPOINT` 시작 실패는 10-20 수동 배포 시작 정상으로 해소된 상태). ① 서버를 앱보다 먼저 배포하면 새 필드를 보내지 않는 구 앱의 가입이 400 → 앱 먼저(또는 동시), 출시 전이라 구 앱 사용자가 없으면 순서 무관. ② 첫 배포 직후(시작 ~23초) 보관기간이 지난 과거 행이 즉시·영구 삭제(10-15 감사 기준 세션 459/감사로그 0/문의 1 → 오래된 세션만 예상) — 배포 전 백업·건수 확인은 사용자 몫. ③ 마이그레이션은 `users` nullable 3열(메타데이터만, 짧은 잠금) — 한산한 시간에. ④ 감사로그·답변이 삭제되면 그것만이 운영 흔적이던 전 운영자는 셀프 탈퇴 가능(회원탈퇴 계약 §3). ⑤ `refresh_token_sessions.replaced_by_session_id` 인덱스 없음 — 지금 규모는 무해, 커지면 검토.
- **사용자 확인 필요:** 미답변 문의 보관 기준(접수일 가정), 감사로그 365일, 정지 안내·가입 고지 문구 최종본, 약관 버전 갱신 절차, 약관 링크(홈 vs 상세 페이지), 체크박스 없이 고지 문구로 약관·처리방침 동의를 받는 방식(`terms_accepted_at`의 의미)은 법률 검토 대상.

## 2026-10-20 — AdMob 보상형 테스트 광고 SDK (main, 실광고·금융 보상 차단)

- **시작/범위:** HEAD/fetch한 origin/main `6fe9b6ce23442616261cd0b09025aa9a1bb54b8b`, clean. 사용자 지시로 main에서 작업, 기존 worktree 보존. 프런트와 인수인계서만 수정했다. 최종 SDK/권한 소스 `dfbf7b4164b7dd6902dba5b2c6e59d20ff7891f8`.
- **SDK 선택:** `react-native-google-mobile-ads` **16.3.4 정확히 고정**. Expo 55.0.17/RN 0.83.6/React 19.2.0 보존. 최신 17.3.0은 RN >=0.86 peer로 제외. 처음 검토한 16.5.0은 실제 EAS에서 GMA 25.4.0 Kotlin metadata 2.3/기존 Kotlin 2.1 충돌로 실패했다. maintainer의 16.3.4 권고와 실제 SDK 버전을 확인하고 내렸다(GMA Android 25.0.0/iOS 13.1.0). 컴파일러 업그레이드·검사 우회 없음.
- **설정:** Plugin에 사용자의 Android/iOS 앱 ID를 등록하고, Git 관리 AndroidManifest에도 동일 metadata를 반영했다. iOS Bundle ID는 사용자 승인으로 `com.leagueoftrading` 최초 설정. 기존 Plugin·패키지·EAS 프로필·커밋 스탬프 보존. AD_ID 및 SDK가 자동 병합한 AdServices 광고 ID/기여도/관심사 권한 3개 제거, 측정 초기화 지연, UMP 동의 후 SDK 초기화/NPA 요청. ATT 권한은 추가하지 않았다.
- **환경:** development/preview는 Google 공식 플랫폼별 Rewarded 테스트 단위로 강제한다. production은 항상 disabled이며, 향후 운영 단위 2개만 EAS production 프로젝트 환경에 저장했다. 명시 프로필 env는 실제 EAS CLI의 worker-placeholder 평가 차이를 해소한다. SDK 진입점에서도 프로필·정확한 테스트 단위를 재검사한다. Expo Go/웹/구 APK 실패가 앱 시작·거래를 차단하지 않는다.
- **UI/경계:** 일반모드 보상 시트에 수동 불러오기→준비→수동 표시→OPENED→보상 이벤트→닫기/조기 종료를 구분하는 테스트 패널을 추가했다. 준비/로딩/표시 오류·45초 제한·연속 클릭·구독/계정/로그아웃 정리·표시 잠금을 처리한다. 자동 재시도 없음. 완료는 `테스트 광고 시청 완료`이며 proof를 만들지 않는다. 금융용 provider는 계속 null: eligibility/claim/reset/원장·잔액·성과 변경·금융 캐시 무효화 요청 0을 통합 테스트했다. 서버/DB/검증기 변경 없음.
- **검증:** 관련 광고/보상/상세/시트 회귀 89개, 타입·accounts/guide lint·진단 게이트 PASS. 전체 check는 메모리 한도 조정 후 테스트 2,890개에서 600초 제한(exit 124); 프로세스 종료 확인 후 취소된 36파일만 실행해 434개 PASS → 전체 파일 3,324개 검증, skip/단언 실패 없음(단일 명령 성공으로 표현하지 않음). Android/iOS 실제 EAS config 평가·Expo introspect·격리 iOS prebuild·Android Hermes/Web export PASS. 작은 화면/큰 글꼴/라이트·다크 RN-Web 8개 PASS(네이티브 검증 아님). 최종 Android EAS Preview `062b84f1-6f9d-48f6-a346-fd877d3d458f`/소스 `dfbf7b41` **FINISHED**, 기존 keystore로 APK 생성. APK binary manifest/app.config에서도 앱 ID·네 광고 권한 부재·공식 테스트 단위·빌드 스탬프 확인. 권한 정리 후 회귀 7개·타입·introspect도 PASS. EAS Doctor의 기존 네이티브 config 동기화/Expo 계열 patch 불일치 경고(18/20)는 남아 있다.
- **실기기/후속:** Android/iOS 연결 기기 없음, 실제 Google 광고 표시·네이티브 시스템 바/Safe Area NOT_RUN. iOS EAS는 기존 내부 배포 서명 credentials가 없어 빌드 생성 전 중단, 원격 buildNumber만 1로 최초 초기화. Apple 팀/App ID/기기/프로비저닝 준비 후 `cd frontend && eas build -p ios --profile preview`. SSV·재생 방지·사용자/일반계정/목적 결합 후에만 금융 provider 연결 가능. UMP 메시지·개인정보처리방침·Play Data safety·Apple App Privacy/ATT/암호화 분류와 운영 광고 검증은 후속 작업이며 준수 완료로 판정하지 않았다.
- **Git/배포:** 모든 커밋 `[skip render]`. 승인한 Render `league of trading`의 trading_app은 backend/main commit 자동 배포이며 live `9ed671c2`를 읽기 전용 확인했다. 이 태그는 Render 자동 배포만 건너뛴다. 운영 배포·EAS Update·스토어 제출 없음. 전체 diff 및 테스트 대형 객체 출력/검증 삭제 위험을 검토했다. [상세 설정·검증 결과·실기기 절차](frontend/docs/admob-test-ads-2026-10-20.md).

## 2026-10-20 — 국내·미국주식/암호화폐 현물 상세 Android 하단 CTA 높이 수정 (실기기 미검증)

- **시작:** fetch한 origin/main = HEAD `26dbe0ab12e44a71d8ab67c281224908b170d324`, 작업 트리 clean. 기존 병행 worktree 보존. 작업 브랜치 `fix/asset-detail-android-footer-20261020`.
- **재현된 코드 원인:** footer의 가로 너비를 나누는 QuestTarget 안쪽 CTA에도 `flex:1`이 있어, 네이티브 기본 Yoga가 세로 basis 0으로 부모 슬롯 높이를 과소 계산했다. 실제 스타일 재현에서 슬롯 28dp/CTA 50dp → 내용이 22dp 넘쳐 정상 inset 48dp여도 겹침. 이전 Safe Area/inset 테스트는 패딩 값만 확인해 내부 overflow를 놓쳤다. 사용자 기기의 유일한 원인인지는 실측 전 확정하지 않는다.
- **수정:** 공통 AssetDetailScreen 한 곳에서 너비 flex를 QuestTarget에만 두고 CTA 세로 flex 제거. `8+insets.bottom`, 차트/ScrollView, 주문·퀘스트·종목 선택·계정 연결 그대로. 정상 선물은 원래 내부 CTA flex가 없으며 소스 변경 없음.
- **검증:** typecheck·accounts lint PASS. 관련 8개 파일 68개 및 후속 ADB 파일 5개 PASS(중복 제외 69개). 세 시장 각각 진입·주문 경로·장외/상시·캔들 로딩/오류·긴 이름/큰 가격·계정 전환·초보 잠금 확인. 실제 footer/CTA 스타일 Yoga 432개 비교: 수정 216개 여백 8dp·텍스트/캡션 포함 슬롯 내, 내부 flex 복원 216개 겹침 재현. 기기 좌표 아님. UIAutomator null-root는 과거 XML 미사용·스크린샷 우선 저장·검증 불가 exit 2, 라벨만 찾은 경우도 불합격. 경계로 역산한 inset을 실제 hook 값으로 단정하지 않도록 진단 보완.
- **미완료:** ADB/연결 기기·에뮬레이터 없음. Android 3버튼/제스처·SM-S936N 실제 수정 전후 좌표·스크린샷·재실행·OS 배율·iOS·실제 차트 터치 검증 NOT_RUN. 코드 수정 완료와 실기기 해결 확인을 구분한다. 운영 배포·main 병합 없음.
- **자체 검토:** 전체 diff·공백·테스트 대형 객체 actual 위험 검토, 검증 삭제/skip·임의 패딩·새 라이브러리·금융/백엔드/API 변경 없음. [상세 보고서 및 실기기 잔여 절차](frontend/docs/asset-detail-android-footer-2026-10-20.md).

## 2026-10-20 — 종목 상세 검색 시트 보완·흐릿한 국내 로고 제외(LG전자 포함)·MY 프로필 편집 이전·상세 매도하기/매수하기 (프런트, `[skip render]`)

- 기준 HEAD/origin/main `9ed671c2`(원격과 동일 확인). 프런트·문서만 변경, 백엔드·DB·운영 환경변수 변경 없음. 운영 배포 안 함(커밋 `[skip render]`).
- **A 종목검색 시트:** 종목 상세 ▼ → `OrderAssetSheet`에 `scope`(그 종목의 시장: 국내/미국/암호화폐 현물)와 `selectedAssetId`를 넘긴다. 시장 칩 없음, 모든 조회가 그 `assetType`(한글명 검색도 그 시장만), 제목 `국내주식/미국주식/암호화폐 종목 선택`, 빈 목록 안내는 `잠시 후 다시 확인해주세요.`. 현재 종목 행은 테두리(info)·바탕(raised)·이름 뒤 ✓·`selected` 접근성 상태(선물 계약 선택기와 같은 표현) — `MarketAssetRow`의 선택 prop, 다른 행·다른 화면 무변경. 같은 종목을 누르면 닫기만, 다른 종목은 `setParams` → 상세 재생성(이전 시세·차트·통화 선택 잔존 없음, 매수하기가 새 종목으로 주문). 시장은 상세 자신의 캐시 응답에서 읽고, 아직 모르거나 상세 조회가 실패하면 ▼를 숨기고 선택기를 비활성(접근성 disabled)으로 둔다(전체 시장으로 열지 않음; 뒤로 가서 다른 종목 선택). 시트는 연 시점의 시장을 닫힐 때까지 유지. 미국 ETF는 별도 유형이 없고 현재 미국 100종목에 ETF가 없다(`us_stock`이면 같이 검색됨). 주문 화면 시트(전체·칩)·마켓 검색 화면·선물 계약 선택기(이미 선물 카탈로그만·✓ 표시) 무변경.
- **B 로고 제외:** `assetLogoSource.ts`의 `KRX_LOGO_EXCLUDED` — 시장 KRX·`domestic_stock`·6자리 코드가 모두 맞을 때만 Logo.dev 요청 없이 이니셜. 009150 삼성전기(KR7009150004)·006400 삼성SDI(KR7006400006)·036930 주성엔지니어링(KR7036930006)·010120 LS ELECTRIC(KR7010120004)·086520 에코프로(KR7086520004)·007660 이수페타시스(KR7007660004)·090710 휴림로봇(KR7090710005) + 066570 LG전자(KR7066570003). 백엔드 고정 유니버스·KRX 종목약명표와 대조하는 테스트 포함. 삼성전자·에코프로비엠·LG에너지솔루션·LG화학·LG이노텍은 그대로. 공통 `AssetLogo` 한 곳이라 마켓·검색·홈 HOT·보유·지갑·포트폴리오·주문·친구 모두 동일. 종목·시세·주문 무변경.
- **C LG전자 조사(이미지 직접 확인):** 기존 ISIN `KR7066570003` → Logo.dev가 `lge.co.kr`과 바이트 동일한 이미지(128px, 구형 입체 심벌, 라플라시안 분산 23 — LG에너지솔루션 3,450). 후보 `lg.com`: 같은 LG 심벌의 선명한 평면판(4,147)이지만 얼굴 획이 투명, `theme=dark`도 같은 바이트 → 다크 행에서 획이 화면색(빨강과 약 2.1:1, 라이트 7.9:1). LG전자 공식 다크 배경 로고는 흰 획(불투명, 투명 0px 확인) → 다크 모드에서 공식과 다르고 3:1 미만이라 미채택. `lge.com`: 밝은 빨강 사각 앱 타일+작은 "LG" 문자 — 회사 표장과 다르고 36dp에서 판독 불가, 미채택. 공식 브랜드 자료실(lge.co.kr/company/info/brandAsset): 심벌+로고타입 조합·로고타입만 제공(심벌 단독 없음), 사이트 "무단 전재, 복사, 배포 등을 금합니다", 제3자 앱 사용 허락 문구 없음 → 번들 불가(허락 필요), 미채택. LG에너지솔루션 이미지는 다른 종목의 것이라 쓰지 않음. 결과: 이니셜 `L`. 조회는 Logo.dev 9회(≤1회/초, 키 비노출 `eas env:exec`)와 LG 자료실 페이지·다크 배경 로고 이미지 각 1회(확인용, 저장소에 넣지 않음).
- **D MY 프로필:** 새 `screens/my/MyProfileEditor.tsx`(설정의 코드를 옮김 — 같은 API·사진 선택기·크기/형식 검사·세션 보호·`applyProfileImageResponse`). MY 프로필 카드의 아바타·닉네임 바로 아래: `프로필 사진 변경`(사진 유무와 무관, 진행 중 `사진 준비 중...`/`업로드 중...`), 사진 있을 때 `사진 삭제`, 오류 문구, `닉네임 변경` → 같은 자리 입력창(현재 닉네임으로 채움)+`취소`/`저장`(쉬는 동안 닉네임이 두 번 보이지 않음). 빈 값은 `입력 확인`, 앞뒤 공백 제거, 실패 시 입력 유지·`저장 실패`(서버 중복 등 검증 정책 그대로), 성공 시 `/me` 재조회+랭킹 목록·내 시즌 요약 갱신(닉네임도 표시하므로; 사진과 같은 `invalidateIdentityViews`)·닫힘. 이 갱신은 **화면에 행이 있는 랭킹 항목만** 다시 읽는다 — 실패해 아무것도 없는 항목(MY 자신의 순위 등)을 다시 읽으면 상태가 로딩으로 돌아가 MY 전체가 로딩 화면이 되고 편집 중 입력이 사라졌다(독립 리뷰 지적, 사진 경로 포함 수정). 같은 틱 두 번 저장은 1회만(ref). 로그아웃·다른 로그인 뒤 늦게 온 닉네임 응답은 알림·무효화 없이 버린다(이전엔 알림이 떴다; 캐시는 원래부터 덮지 않음). 설정에서 두 카드와 관련 상태·스타일 제거(화면 모드·금융 색상·포트폴리오 공개·알림·앱 정보·로그아웃·회원탈퇴 유지). 테스트 ID `my.*` 추가, `settings.nicknameInput/saveNickname` 삭제.
- **E 버튼 문구:** 국내·미국·현물 상세(`AssetDetailScreen`)와 선물 상세(`FuturesDetailScreen`) `판매하기→매도하기`, `구매하기→매수하기`. testID·색·크기·배치·활성 조건·이동 파라미터(현물 sell/buy, 선물 short/long 신규 진입)·퀘스트 게이트 그대로. 퀘스트 안내 문구 중 이 버튼을 부르는 2곳(`tradingGuideSteps`)과 adb 하단 버튼 측정 도구 기본 라벨도 새 문구로. 주문 화면 등 다른 문구 무변경. 현재 동작을 설명하는 문서(`frontend/docs/asset-detail-order-flow.md`·`domestic-order-book.md`, `backend/docs/policy-decisions.md`)도 새 문구로.
- **F 문서·배포:** 아래 `9ed671c2` 항목의 "미커밋, 운영 미배포"를 실제 상태로 정정(첫 줄의 "조회·배포 없음"도 그 세션 기준으로 명확히), `824060a8` 항목 제목·배포 단락에 사후 수동 배포 정정(마이그레이션 5개 = 그 항목 4개 + `256aee0d`의 1개). `backend/docs/futures-chart-timeframes.md`를 운영 120 기준으로 맞춤(5분봉 ≈ 30개는 15초 꼬리 조회 가정의 단순 상한, 공용 예산·240 예약·가중치·대기열에 따라 더 적을 수 있음 유지; 기본값 60일 때 ≈ 15). Render 읽기 전용 확인: `9ed671c2`는 `[skip render]`가 없어 자동 배포(new_commit, 15:45~15:47 KST) 후 현재 live, 빌드 마이그레이션 없음. 운영 환경변수 상한 120·예산 1200 확인(값 두 개만 읽음).
- **검증:** 프런트 — `lint:accounts:check`·`lint:guides:check`·`typecheck`·진단 게이트(frontend/backend) PASS, 전체 테스트 3,289/3,289(386 suites, skip 0), 웹 export PASS. 독립 리뷰 1회(높음·중간 없음; 낮음 2건 — ▼ 무반응, MY 로딩 전환으로 편집 상태 유실 — 과 문서 3건 모두 반영, 새 테스트는 수정을 빼면 실패함을 확인). RN-Web: 새 `test/browser/assetSearchSheetBrowser.cjs` 80/80(320/360/390/430 × 라이트/다크 × 글꼴 1/2 — 국내·미국·암호화폐 시트 제목·칩 없음·`assetType` 고정·현재 종목 표시·같은 종목 닫기, BNB→BTC 교체 뒤 매수하기 주문 대상 BTC, 선물 상세 매도하기=숏; 넘침·겹침 없음, 버튼 문구 한 줄; 리뷰 수정 뒤 320 재실행 20/20). `profileImageBrowser.cjs`(MY로 이전): 24 레이아웃 + 실제 Expo Web 파일 선택·취소·PNG→512 JPEG·EXIF·업로드/교체/실패 보존/삭제·대기 문구(320·글꼴 2배, 두 테마)·설정에 편집 없음·닉네임(빈 값 거절·공백 제거·긴 닉네임) PASS — 홈/랭킹 반영 단계는 rootTabs 고정물의 기존 `Couldn't find a navigation object`(HEAD 사본도 같은 지점에서 실패)라 그 단계만 뺀 임시 사본으로 실행. KRX 70종목 `AssetLogo` 실제 렌더(로고 요청은 로컬 응답): 라이트·다크 각 62건 요청, 제외 8종목 요청 0·이니셜.
- **관찰(기존, 미변경):** 320 px·글꼴 2배에서 검색창 안내 문구 `종목명 또는 심볼 검색`이 입력창 폭을 넘어 잘린다 — 주문 화면 시트·마켓 검색 화면과 같은 기존 입력창이라 이번 범위 밖(입력한 글자는 정상 스크롤).
- **미검증·남은 위험:** Android/iOS 실기기 NOT_RUN(시트 뒤로가기·키보드·Safe Area·확대 글꼴은 RN-Web·단위 테스트로만). 실제 Logo.dev 화면 확인은 앱 새 빌드가 필요. LG전자 로고는 Logo.dev가 다크 변형을 주거나 LG전자 허락을 받으면 재검토(`lg.com` 경로는 `US_LISTING_ISIN` 같은 작은 매핑과 제외 목록 1줄 삭제로 가능하나, 다크 모드 판독성 해결이 먼저).

## 2026-10-20 — Binance 선물 차트 호출 안전성·일반계정 초기화 손익 검증·종목검색 시트·로고 통일 (커밋 `9ed671c2`, 운영 배포됨)

- 기준 `824060a8`(origin/main 동일). 이 작업 중 Render 환경변수 조회·변경·수동 배포는 없었다(push가 자동 배포를 일으킴 — 아래 배포 정정). 근거·수치: [보고서](docs/investigations/2026-10-20-chart-safety-reset-pnl-search-logo/report.md).
- **A 차트 호출 안전성:** 운영 상한 120으로 병합·분당 제한(슬라이딩 60초, 초과 즉시 거절·재시도 없음)·10/20/30 시리즈·대기 응답(2초 stale/8초 503) 이상 없음(`market-candle-futures-provider.safety.spec.ts`). **실제 문제 1건:** 현물 캔들 수집(600)과 차트 콜드 버스트(상한 120×가중치 5)가 같은 1분이면 공유 예산 1200이 소진되어 Futures Last/Mark REST 복구가 15~18초 거절됨(실제 조정기+Redis 측정). **수정:** 차트 호출만 `budget − 240`(Last 40 + Mark 200 1분치, `BINANCE_REST_RECOVERY_RESERVE_WEIGHT`)까지 허용 — 기존 ACQUIRE 예산 인자로 전달, Lua·기본값 60·운영값 120·예산 1200 불변. 수정 후 같은 상황 거절 0, 최장 간격 3.5~3.7초. 측정 fixture `binance-rest-chart-coexistence.integration.spec.ts`(opt-in, CI 미포함, 약 6분). 이 호스트의 시계 역행 때문에 분 합계는 Redis 카운터로 판정.
- **B 초기화 손익:** 코드 변경 없음. 리셋 통합 스크립트에 "초기화 뒤 같은 종목 재매매(손실) → 같은 포지션 행에 새 기간 실현손익만, 2차 초기화 행에 그것만, 과거 주문·원장·선물 실현손익 불변" 단언 추가, 로컬 PG16 통과.
- **C 종목검색 시트:** 종목 상세 이름 ▼ → 주문 화면의 `OrderAssetSheet`를 그 자리에서 열고 선택 시 `setParams({assetId})`(선물 상세와 같은 방식). 마켓 탭 `종목 검색` 화면은 유지.
- **D 로고:** `AssetLogo`를 `PositionAssetRow`(홈·지갑·포트폴리오·주문 다른 보유·친구 요약), `FuturesPositionRow`, 홈 HOT 행에 추가. 레이아웃 가드 불변.
- **배포(10-20 정정):** 이 커밋은 `[skip render]` 없이 push되어 Render가 자동 배포했다 — `dep-dbbgs9t9fdbs73e567f0`, trigger `new_commit`, 2026-10-20 15:45:59~15:47:58 KST, 빌드 `No pending migrations to apply.`, 상태 live(현재 운영 백엔드). 그 전에 `824060a8`이 수동 배포 2회(13:51 KST 빌드에서 마이그레이션 5개 적용, 14:23 KST 변경 없음)로 이미 운영에 올라가 있었다. Render 환경변수 `FUTURES_CANDLE_PROVIDER_MAX_CALLS_PER_MINUTE=120`, `BINANCE_REST_WEIGHT_BUDGET_PER_MINUTE=1200` 읽기 전용 확인(변경 없음). 실기기 화면 확인 미실행.

## 2026-10-20 — 선물 상세 통일·선물 차트 5분~1일·일반계정 광고 보상/초기화 (프런트+백엔드, 커밋 당시 미배포 → 같은 날 수동 배포로 운영 반영)

- 기준 HEAD/origin/main `256aee0d`(직전 UI·UX 14건). 그 커밋의 CI(run 39303008975/39303009131): Core account PG(`krx-session-close-recovery` 1건), Backend quality(Candle-layer lint `scripts/lib/auth-email-fixture.ts:22` require-await 1건 — 이 단계에서 멈춰 이후 format·account lint·typecheck·build·unit·진단 게이트가 CI에서 돌지 않음), Limit order PG(`spot-wallet-transfer` 1건), Futures 25 fixture 실패 — 모두 이번 변경 전부터. 그래서 멈춘 단계들을 로컬에서 전부 돌렸다(아래 검증).
- **A 선물 상세(`FuturesDetailScreen`):** 일반 종목 상세 배치 그대로 — 헤더 `종목 상세`(MarketStack, heavy), 종목명 ▼(`FuturesInstrumentSheet`, 제공 중인 계약만) → `setParams({instrumentId})`, 화면을 `${accountId}:${instrumentId}`로 다시 만들어 이전 계약의 가격·변동률·차트·봉 시간·통화 선택이 남지 않는다. USD 배지 + `BTCUSDT · USDⓈ-M 무기한`, 큰 현재가 = **신선한 Futures Last만**(서버 시계 기준 `freshFuturesReference`; Mark·Spot 대체 없음, 없으면 `시세 확인 불가`), 원화 줄 = Last × 현재 USD/KRW(유효기간·서버 시계 기준, 재조회 실패 시 표시 안 함, 유효기간 끝에 재조회 — 보유 목록과 같은 규칙), 차트 아이콘 자리에 `$ | 원`(표시 전용), `24시간 변동률 ±x%`(marketStats, 서버 60초 창 안에서만, 아니면 `-`; `전일 대비` 아님), 차트 + 왼쪽 아래 봉 시간(기본 5분). 지운 문구 3개·차트 아이콘. 전체화면 차트는 일반 종목처럼 주문 화면의 차트 버튼(`FuturesChart`, 봉 시간 위쪽). 하단 `판매하기`=숏 신규·`구매하기`=롱 신규(포지션이 있으면 주문 화면이 그 포지션 조건을 유지 — 기존 그대로). 초보 계정: 이 계약에 포지션이 없을 때만 버튼마다 `futuresShortOpen`/`futuresLongOpen` 게이트(일반 상세 구매하기와 같은 안내·차단), 포지션이 있거나 모르면 주문 화면이 판정(위험 감소 경로를 막지 않음). 인셋·탭바는 AssetDetail과 같다(탭바 숨김, 하단 바가 하단 인셋만큼 패딩).
- **B 선물 차트 봉 시간(서버+앱):** 같은 경로 `GET /api/v1/futures/instruments/:id/candles?interval&range&limit`에 5m/2d·15m/3d·30m/14d·1h/14d·1d/1y 추가, 4h/96d는 저장 이력 그대로(기본값·응답 동일). 4h 외에는 `FuturesCandleProviderService`가 그 계약의 `/fapi/v1/klines`(체결가)를 **요청 시** 읽어 프로세스 메모리에 공유 캐시(계약×봉 시간, single flight, 꼬리만 재조회 = weight 1, 직전 마감 봉 재확인, 빈 봉은 창 전체 1회 재조회, 호출은 한 번에 하나·150 ms 간격 → 코디네이터 슬롯 하나는 Last/Mark 복구용으로 남음, 분당 60회 상한, 418/429 시 전체 ≥30 s 정지, 실패 시 마지막 정상값 `source.stale:true`·없으면 503 `FUTURES_CANDLES_UNAVAILABLE`, 10분 미조회 시 제거). Mark·Index·Spot klines는 읽지 않고, 빈 봉을 만들지 않는다. **저장·보존·백필 없음(운영 백필 실행 안 함).** 앱은 계약×봉 시간별 쿼리 키, 신선도 주기 폴링, 지연 시 `차트 갱신이 지연되고 있습니다.` 상세: `backend/docs/futures-chart-timeframes.md`.
- **C/D/E 일반계정 보상(앱):** 일반 계정 홈 헤더 오른쪽 `보상`(선물 상자 아이콘) → `자금 관리` 시트: `가상자금 500만 원 추가`, `일반계정 초기화`(별도 확인 5항목). **광고 SDK가 없어 provider=null → 두 버튼 비활성 + `광고 기능 준비 중`, 요청을 하나도 보내지 않는다(조회 포함).** SDK가 생기면: 광고 전에 목적 결정 → 제공자 증명 + 새 멱등 키로 1회 전송, 응답 불명은 같은 키·증명으로 재확인(시트를 닫아도 유지, 닫을 때 지갑·포트폴리오 등 재조회), 거절은 서버 사유 표시, 성공 시 지갑·포트폴리오·포지션·주문·조건주문·보호·선물 무효화. 시즌·초보 계정에는 버튼이 없다. 원장 라벨 `계정 초기화`, 포트폴리오·지갑에 `초기화 기준 자금`/기간 안내.
- **C/D/E 일반계정 보상(서버):** `ad_reward_claims.purpose`(funding|account_reset) + 검증기 계약 `expectedPurpose`/`purpose`, `UNIQUE(provider, providerEventId)`가 두 목적 전체에 걸려 **광고 1회 = 명령 1건**. 새 `GET/POST /api/v1/trading-accounts/:accountId/account-reset(/eligibility)`. 차단 사유(보유·선물 포지션·미체결·LOC·감시 중 조건주문/TP/SL/진입 계획/보호 그룹·예약금)가 있으면 409, 대신 팔거나 취소하지 않는다. 광고 검증 **전에** RepeatableRead 한 스냅샷에서 무결성·연속성·차단·마감 평가(USD 현금은 현재 환율 필요, 없으면 503 `GENERAL_ACCOUNT_RESET_UNAVAILABLE`)를 확인해 검증을 낭비하지 않는다. 초기화 트랜잭션 하나(계정 행 `FOR UPDATE` — 모든 금융 경로와 같은 울타리): claim → `general_account_resets` 행(마감 총자산·원금·손익, 지갑별 이전 잔액, 재기준한 포지션) → 지갑별 차액만 `account_reset` 원장(balanceAfter=목표) → 증권 KRW 1,000만·USD 지갑 3개 0 → 빈 현물 포지션 실현손익 0으로 재기준 → 기간 원점 스냅샷(총자산=원금=1,000만, 수익률 0) → claim granted. 최초 지급 원장·`initialCapitalKrw`·주문·체결·환전·이체·과거 원장은 그대로, 계정 삭제·재지급 없음. 성과는 기간 단위: 원금 = 1,000만 + 초기화 뒤 광고 보상, 자산 추이·요약은 현재 기간만(`performanceEpoch`). 충전도 이제 최신 스냅샷 뒤 시각으로 찍는다(서버·DB 시계 차이로 연속성이 깨지는 것 방지). 감사 스크립트에 초기화 코드 7종, 회원탈퇴 삭제 순서에 초기화 행 추가.
- **DB(마이그레이션 4개, 추가 전용·기존 행 불변):** `20261020120000`(enum: `AdRewardPurpose`, `SnapshotReason/WalletTransactionReferenceType.general_account_reset`, `WalletTransactionType.account_reset`) → `120100`(claims.purpose DEFAULT 'funding' — 메타데이터만, `general_account_resets` 표·인덱스·FK RESTRICT·CHECK, 원장 CHECK NOT VALID; **문장마다 IF NOT EXISTS/이름 검사라 중간 실패 시 확인 후 `migrate resolve --rolled-back` + 재배포로 끝난다**) → `120200`(원장 부분 unique `CREATE UNIQUE INDEX CONCURRENTLY`, 중단 시 INVALID 인덱스를 `DROP INDEX CONCURRENTLY` 후 resolve — IF NOT EXISTS를 일부러 뺐다) → `120300`(VALIDATE만, SHARE UPDATE EXCLUSIVE). Prisma 7.6은 문장마다 트랜잭션. 로컬 새 DB 전체 체인 적용·재실행 무변화·`migrate diff` 차이 없음 확인.
- **API(`/api/v1`만, `/api/v2` 없음):** 새 경로 2개(위). 응답 필드 추가: 선물 캔들 `source.delivery/fetchedAt/stale`, 광고 claim 목록 `purpose`, 포트폴리오 `summary.performanceEpoch`·자산 추이 `performanceEpoch`. 새 오류: `FUTURES_CANDLES_UNAVAILABLE`(503), `GENERAL_ACCOUNT_RESET_BLOCKED`(409), `GENERAL_ACCOUNT_RESET_UNAVAILABLE`(503); `FUTURES_CANDLES_INVALID_QUERY` 메시지 갱신. 계약: `backend/docs/general-account-and-ad-rewards-api-contract.md` 끝 절, 정책: `backend/docs/policy-decisions.md` 맨 위 두 절.
- **환경변수:** `FUTURES_CANDLE_PROVIDER_MAX_CALLS_PER_MINUTE`(1..600, 미설정=60 권장 — 코디네이터 예산과 함께만 올린다). `AD_REWARD_ENABLED`는 **실제 어댑터가 등록될 때까지 false**(운영 registry 비어 있음 → 모든 충전·초기화 503). 켤 때 권장: `AD_REWARD_PROVIDER=<어댑터 키>`, `AD_REWARD_AMOUNT_KRW=5000000`, `AD_REWARD_DAILY_MAX_COUNT=3`, `AD_REWARD_DAILY_MAX_AMOUNT_KRW=15000000`, `AD_REWARD_COOLDOWN_SECONDS=60`, `AD_REWARD_DAY_TIME_ZONE=Asia/Seoul`. 운영 환경변수는 바꾸지 않았다.
- **배포 순서·롤백:** **이 커밋은 `[skip render]` — 운영 배포·마이그레이션 없음.** (10-20 정정: 이후 수동 배포 2회로 운영 반영 — 13:51 KST 빌드에서 아래 4개와 `256aee0d`의 `20261020090000_add_notification_all_enabled`까지 마이그레이션 5개 적용, 시작 정상. 맨 위 `9ed671c2` 항목 참고.) Render 기록(읽기 전용)으로 확인: `[skip render]` 커밋(367fbe5e·9e0d9dc7·256aee0d)은 자동 배포가 없었고, **수동 배포(trigger=manual)는 메시지와 무관하게 main 최신을 배포**한다. 10-19 13:46·16:00 수동 배포 두 번은 빌드(마이그레이션 단계 통과) 뒤 시작 시 `PROFILE_IMAGE_STORAGE_ENDPOINT must be an HTTP(S) base URL …` 환경 검증 실패로 `update_failed` — 운영은 13:40에 뜬 `cedc9f20`이 계속 서비스 중. **이 환경변수를 고치기 전에는 어떤 새 배포도 시작하지 못하며, 운영 인스턴스가 재시작되면 같은 이유로 뜨지 못할 수 있다**(이번 작업과 무관한 사전 문제, 운영 환경변수는 건드리지 않았다). 수동 배포 시 빌드가 먼저 마이그레이션을 적용하므로, 이 4개는 확장 전용(구 코드가 새 열·표·enum 값을 쓰지 않음)이라 시작 실패로 구 코드가 계속 돌아도 안전하다. 다음 비-skip main 푸시가 이 4개 마이그레이션과 서버 코드를 함께 배포한다(Render 빌드의 `prisma migrate deploy`). 순서: ① 서버(한산한 시간, 긴 트랜잭션 없는지 확인; 필요하면 별도 명령으로 `options=-c lock_timeout=…`을 붙여 먼저 migrate) ② 그다음 앱 빌드 — **앱을 먼저 내보내면 구 서버가 5분봉을 400으로 거절해 선물 상세 차트가 오류**. 롤백: 서버 코드를 되돌려도 새 열·표·enum 값은 구 코드가 쓰지 않아 무해(초기화 기록이 생긴 뒤 되돌리면 구 코드는 기간을 모르므로 초기화가 있었던 계정의 성과가 맞지 않음 — 광고가 꺼져 있는 동안은 초기화가 생길 수 없다). 앱 롤백: 구 앱은 4h만 요청.
- **독립 리뷰 3건(백엔드 초기화/선물 캔들/프런트)에서 확인·수정:** ① **치명 — 앱 부팅 실패**: `FuturesCandleProviderService`의 선택 생성자 인자가 Nest DI에서 풀리지 않아 AppModule이 뜨지 않았다(단위·DB 테스트는 `new`로 만들어 못 잡음; `test:e2e`를 안 돌렸던 것이 원인). 팩토리 등록으로 고치고 AppModule DI 스모크(수정 전 실패/후 통과)와 e2e(되돌리면 실패 확인)로 검증. ② 캔들: 호출 직렬화, 418/429만 전체 정지, 직전 마감 봉 재확인·빈 봉 1회 재조회, 메모리 정리, 요청 시계 역전. ③ 초기화: 검증 전 FX 확인, 일관 스냅샷, 충전 시각 보정, 마이그레이션 재실행 안전·CIC IF NOT EXISTS 제거, 문서. ④ 프런트: 거절 사유 표시, SDK 없을 때 조회도 안 함, 응답 불명 유지, 홈 오류 화면에서 시트 유지, FX 오류·서버 시계·재조회 주기, 복귀 시 시계 재시작, 폴링 실패 시 목록 유지, 포커스 잃으면 선택 시트 닫기, 초보 게이트, KST 시각 형식, 테스트 보강.
- **검증:** 백엔드 — `tsc -p tsconfig.build.json`·`nest build` PASS, 단위 5,715/5,833(118 skip = 옵트인 DB/live, 실패 0), Candle lint는 사전 1건(`auth-email-fixture.ts:22`)만, Candle format·account lint·진단 게이트 PASS, `prisma generate` 결과 = 커밋본, **`test:e2e` 416/416**(`.env*` 없는 복사본에서 — `backend/.env.local`은 운영 DB라 그대로 돌리지 않는다), AppModule 전체 DI 컴파일 스모크(수정 전 실패·후 통과), 로컬 PG(사용자 공간 16, loopback `*_test`) DB 스위트 7개(초기화 통합 + 일반계정·성과 하드닝·초보·일반 거래·FX·감사) 통과, 회원탈퇴 통합도 이 작업 중 통과, 마이그레이션 새 체인 적용·재실행 무변화·`migrate diff` 차이 없음. 전체 스키마 `tsc -p tsconfig.json`의 spec 오류 141건은 HEAD와 동일(사전). 프런트 — 린트 2종·타입·진단 게이트 PASS, 전체 테스트 3,265/3,265(384 suites, skip 0), 웹 export PASS, RN-Web 레이아웃 80개(선물 상세 320/360/390/430 × 라이트/다크 × 글꼴 1/2배 × 긴 이름·큰 가격, 보상 시트 같은 조합 × SDK 없음/사용 가능/차단 — 넘침 없음, 지운 문구 없음, `전일 대비` 없음, 하단 버튼 화면 안, 봉 시간 왼쪽 아래, 확인 5항목, 실제 화면 캡처 확인).
- **미검증·남은 위험:** Android/iOS 실기기(인셋·뒤로가기·글꼴 확대·탭바) NOT_RUN — RN-Web 레이아웃 검사로만 확인. 실제 광고 SDK·서버 검증기 없음(초기화·충전은 테스트 검증기로만 끝까지 검증). 운영 DB 마이그레이션·운영 Binance 요청 부하는 측정하지 않았다. 320 px·글꼴 2배에서 큰 현재가(특히 원화)가 여러 줄로 나뉘는 것은 **일반 종목 상세와 같은 기존 공통 배치**(같은 조건 비교 스크린샷 확인) — 별도 개선 과제(가격 글꼴 확대 상한 또는 맞춤). 기존 정책 그대로: 충전이 일일 한도·cooldown에 걸리면 그 광고 완료는 소모된다. 더 이상 팔 수 없는 보유가 있으면 초기화할 수 없다. 위 사전 CI 실패들은 그대로.
- **광고 SDK 연동 시 남은 작업:** 앱 `features/adRewards/rewardedAd.ts`의 `getRewardedAdProvider`가 SDK 어댑터를 돌려주게 한다(목적·계정·멱등 키를 제공자 서버 검증 custom data로 묶어 광고 표시, 완료 시 불투명 증명 반환). 서버는 같은 제공자의 `AdRewardVerifier`(서명·이벤트 ID·사용자/계정 결합·**custom data의 목적** — 요청 목적을 되돌려주면 안 됨)를 만들어 `AdRewardsModule` registry에 등록하고 어댑터 계약 테스트를 추가한 뒤, 운영 `AD_REWARD_*`를 설정해 켠다. 그 전에는 켜지 않는다.

## 2026-10-20 — UI·UX 개선 및 기존 기능 보완 14건 (프런트+백엔드, 운영 미배포)

- 기준 HEAD/origin/main `9e0d9dc7`(직전 Android 감사 커밋). 그 커밋의 CI(run 39284323430): Frontend quality·E2E·Candle·Retention 성공, Backend quality(Candle-layer lint)·Core account PG·Limit order PG 실패 — 기준 `367fbe5e` 실행(39274506421)과 같은 잡·같은 단계 실패라 사전 존재(이번 변경과 무관), Futures 25 fixture도 두 커밋 모두 실패. 이전 7건은 다시 구현하지 않았다.
- **1·4 빈 지갑 안내(주문 화면):** 결제 지갑의 **총 잔액이 정확히 0**일 때만 상품별 문구(`증권 원화/증권 달러/암호화폐 현물/암호화폐 선물 지갑이 비어 있습니다.`)와 작은 텍스트 액션을 보인다. 로딩·오류·지갑 없음은 0이 아니다. 총액>0인데 사용 가능액이 0이면(예약·증거금) 별도 문구. 예상 수량과 독립(함께 표시)이며 주문 오류를 가리지 않는다. 경로는 지원되는 것만(`features/wallet/walletFunding.ts` FUNDING_WALLET): 증권 KRW=환전(USD→KRW)만, 증권 USD=환전(KRW→USD)+USD 이체, 현물·선물=USD 이체. 사용 가능액 초과(`잔액이 부족합니다.`/서버 INSUFFICIENT_BALANCE·선물 담보 부족)에는 같은 액션만(`order-funding-actions`, `futures-funding-actions`). 기존 `USD 환전하러 가기`(지갑 탭 화면 이동, 암호화폐에도 뜨던 것)는 제거. 선물은 Open/Increase에서만 보이고 Reduce/Close에는 없다.
- **2·3 이체·환전 시트:** 새 `screens/wallet/WalletFundingSheet.tsx`가 기존 `WalletTransferSheet` 패널과 환전 패널(`WalletFxScreen`→`WalletFxSheet.tsx`, 성공 화면은 별도 모달 대신 시트 안 `FxReceipt.tsx`)을 **한 번에 한 시트**로 띄운다(지갑 탭·주문·선물 공통, 금융 코어 재구현 없음 — 견적/실행/멱등키/불확실 재시도/계정 범위 그대로). 주문 화면은 받는 지갑을 미리 고르고(`initial`), 성공하면 닫혀 주문으로 돌아온다(입력 유지, 지갑·선물 포지션/담보 무효화 — `invalidateAfterWalletTransfer`에 선물 positions 키 추가). 이체 중 닫기 불가. 화면 이탈·계정 변경 시 닫힌다. 이체 시트에서 보내는 증권 USD 총액이 0이면 `환전하기 ›`가 같은 시트를 환전(KRW→USD)으로 바꾸고, 환전 성공 또는 닫기 시 같은 이체(지갑·금액 유지, 잔액 재조회)로 돌아오며 이체는 자동 실행하지 않는다. 지갑 탭 `환전하기`도 시트가 되어 `WalletFx` 라우트를 없앴다(퀘스트는 의사 라우트 `WalletFx` 가드와 시트가 게시하는 fx facts로 그대로 안내 — 완료 조건 불변).
- **5 FuturesChart 푸시:** 푸시 탭 적용 가능 루트 집합 `MAIN_ROUTES`에 `AssetChart`·`FuturesChart`를 넣었다(전체화면 차트 위 탭이 무시되던 회귀). RootNavigator 화면 ⊆ MAIN_ROUTES ∪ 진입 라우트 테스트 추가.
- **6 친구 빨간 점:** 받은 요청이 있으면 표시, 수락·거절 즉시 갱신(기존 무효화), MY 전체가 포커스이고 앱이 active일 때만 30초 폴링, 백그라운드·비활성 중지, 복귀 시 1회 재조회. 기존 API·캐시 재사용.
- **7 선물 상세:** 마켓 선물 행 → 새 `FuturesDetail`(종목명·Last·4시간봉 차트·전체화면 차트, 하단 `판매하기`=Short 신규 / `구매하기`=Long 신규) → 선물 주문(`direction` 파라미터). Reduce/Close로 해석하지 않는다. 같은 상품에 반대 방향 포지션이 있으면 주문 화면이 그 포지션 조건을 유지하고 안내한다. 서버 one-way 거절(POSITION_ALREADY_OPEN/ONE_WAY_VIOLATION/LEVERAGE·MARGIN_MODE_MISMATCH)은 일반 문구 대신 해야 할 일을 안내. Mark·증거금·청산 정책·초보 제한 불변. 퀘스트 허용 라우트에 FuturesDetail 추가.
- **8 KRX 한글명:** `utils/krStockKoreanNames.ts`(고정 70종목, KRX 종목약명 finder 2026-10-20 조회·KIND 대조, 추측 번역 없음)로 국내주식 첫 줄=공식 한글명, 둘째 줄=`(005930)`(앞자리 0 보존). 목록·검색(한글 검색 포함)·상세·주문·기록·홈에 같은 `getAssetNameDisplay` 적용. DB·식별 키 불변.
- **9 전체 알림:** `notification_preferences.all_enabled`(기본 true, 마이그레이션 `20261020090000_add_notification_all_enabled`, 추가 전용). 끄면 디스패처가 발송 시점에 모두 보류(`preference_disabled`)하고 중요 공지는 fan-out 대상에서 제외, 7개 값은 덮어쓰지 않아 다시 켜면 그대로 복원. API는 `{ allEnabled, preferences }`(구 앱은 `preferences`만 읽음, 신 앱은 필드 없는 구 서버에서 전체 스위치를 숨김). 설정 화면: 전체 알림 + 접힌 `알림 종류별 설정`(화면 상태만, 저장 안 함), 끄면 7개는 값 유지·비활성, 저장 중·실패·`다시 시도`, OS 권한 별도. 계약: `backend/docs/push-notifications-contract.md` §6·§7·§9.
- **10 Logo.dev:** 공급자 유지. 원격 로고는 40×40 영역에 최대 36×36 `contain`, 가운데, 원형 마스크·배경 없음(이미지 재가공 없음), 다크 모드는 Logo.dev `theme=dark` 변형. 암호화폐 번들 아이콘과 이니셜 대체(원)는 그대로.
- **11 퀘스트 잠금 문구:** 서버 권한으로 잠긴 버튼 아래 `퀘스트 완료 후 이용 가능합니다.`(CTAButton·주문방식 행·지갑 이체 타일), 자물쇠·비활성 모양 유지, 문구를 누르면 기존 퀘스트 안내. 위험 감소(시장가 매도·Reduce/Close)는 잠그지 않고, 진행도 조회 실패는 미완료로 보지 않는다.
- **12·13 친구 포트폴리오:** 4초 폴링·1초 시계 제거 — 진입·재진입(캐시의 포트폴리오를 지우고 서버 재검증)·당겨서 새로고침·무효화·앱 복귀 때만 읽는다. 선물 값은 `조회 시점 기준 평가`로 표시. 시즌 요약의 최대 낙폭 줄 삭제(UI만; 랭킹·정산·저장값 불변).
- **14 거래 완료 종목(서버 읽기 집계 + UI):** `GET /users/:userId/season-summary`의 기존 보호된 `portfolio`에 `completedTrades { items(≤30, 최신 완료순), hasMore }` 추가(`backend/src/friends/friend-completed-trades.ts`). 현물=지금 수량 0인 종목: 매수 금액=그 계정의 체결 BUY 순금액(수수료 포함) 합, 실현 손익=포지션의 확정 실현손익, 재진입·반복은 한 번씩 합산, 다시 보유 중이면 제외. 선물=종료된 포지션 수명 하나씩: LONG/SHORT, 진입 증거금=ceil(Σ open/increase 명목/레버리지, 8자리), 실현 손익=포지션 확정 실현손익 − 그 수명의 모든 수수료(체결·강제청산/시즌 종료). 수익률=실현 손익/기준×100(8자리 반올림), 기준≤0이면 null(가짜 0% 없음). 통화는 거래 통화(환산 없음). 수량 불일치·금액 누락·실현손익 불일치 항목은 추측하지 않고 제외. 주문·체결·수량·가격·평균단가·수수료 줄·시각·레버리지·포지션 ID·원장은 반환하지 않는다. 친구·공개·현 시즌 참가·계정 소유·랭킹 노출 자격과 응답 전 재검증은 기존 경로 그대로(거부 시 조회 자체를 안 함). 쿼리: 닫힌 현물 포지션(≤400) + 해당 자산 집계 1회, 닫힌 선물 최신 31건 + positionId 집계 1회(RepeatableRead). 기존 `history`(30일)는 구 앱용으로 응답에 남기고 화면에서만 `거래 완료 종목`으로 대체. 계약: `backend/docs/friends-api-contract.md`.
- **API/DB 요약:** DB 변경은 9의 컬럼 1개뿐(테이블 추가 없음). API는 응답 필드 추가 2건(`allEnabled`, `completedTrades`)과 PATCH 키 `allEnabled` 허용. `/api/v2` 없음.
- **배포 순서·롤백:** 서버 먼저(Render 빌드의 `prisma migrate deploy`가 컬럼 추가 — 기본값 있는 ADD COLUMN, 구 앱 호환), 그다음 앱. 롤백: 서버를 되돌려도 컬럼은 남아 무해(전체 알림을 끈 사용자는 재배포 전까지 다시 수신), 컬럼 삭제 불필요. **이번 커밋은 `[skip render]`로 운영 배포하지 않았다** — 배포는 별도 승인 후.
- **검증:** 프런트 `npm run check`(린트 2종 — 게이트에 krStockKoreanNames·AssetLogo·assetLogoSource·koreanNameSearch·MarketAssetRow·MarketScreen·UserSeasonSummaryScreen·completedTradeDisplay 추가 — ·타입·전체 테스트), 진단 게이트(frontend/backend) PASS. 백엔드: `tsc -p tsconfig.build.json` PASS, jest records·friends·notifications 172/172(+DB 2 skip), 새 파일 eslint 0건·수정 파일은 HEAD와 같은 건수. 로컬 PostgreSQL 16(루프백, 일회용 `push_master_test`)에 전체 마이그레이션 적용 후 push 통합 54 assertions(전체 알림 단계 포함)·friends HTTP 통합 94 assertions(거래 완료 종목 정확 값 + 공개 해제 후 null) PASS — 운영 DB·운영 데이터 미사용. 브라우저(RN-Web, 임시 fixture): 주문 빈 지갑 안내·이체→환전→이체 시트 8 레이아웃(대비 ≥4.5 포함 — 다크 모드에서 액션 색이 배경과 겹치던 것을 이 검사로 발견해 secondaryActionForeground로 수정), 이름·로고(넓은/작은/없는 로고, 라이트/다크 변형)·잠금 문구·알림 설정·친구 요약·선물 상세 8 레이아웃, 마켓→선물 상세→구매하기 8 레이아웃 PASS. 결과 수치는 커밋 메시지에 기록.
- **브라우저 스크립트 정리:** `WalletFx` 라우트 제거에 맞춰 beginner/primaryButton/mainTabHeaders/wallet 브라우저 스크립트와 realtimeFixture를 시트 기준으로 고쳤다(walletBrowser는 HEAD에서도 fixture 문제로 시작하지 못하는 사전 상태라 실행하지 않음). tradingFixture에 FuturesDetail 경로 추가.
- **미검증·남은 위험:** Android/iOS 실기기(시트 키보드·뒤로가기, 글꼴 확대, 푸시 탭) NOT_RUN. 실제 환전·이체 실행을 브라우저에서 끝까지 누르지는 않았다(단위·통합 테스트로 확인). friends 통합 스크립트는 CI 목록에 없다(로컬 실행만). 320px·글꼴 2배에서 잠긴 반폭 버튼은 기존 자물쇠 아이콘 때문에 라벨이 줄바꿈된다(사전 동작, 잘림 없음).

## 2026-10-20 — Android 터치 피드백·잔상·하단 CTA 겹침 감사 (프런트 전용, 기기 검증 미수행)

- 기준 HEAD/origin/main `367fbe5e7a9fa96aa7a7a46d44dc70cf1a4d8b1a`(GPT 기준 `cedc9f20` + 직전 7건 커밋), 시작 작업 트리 clean, 다른 worktree는 별도 브랜치(미접촉). 변경은 `frontend/`와 이 문서뿐이다. 금융 계산·주문/체결·API(`/api/v1`)·DB·네이티브 빌드 설정(android/, gradle) 변경 없음. 추정 호가 문구/카드는 건드리지 않았다.
- **A 터치 피드백 — 확인된 원인 2건(공통 컴포넌트에서 수정):** ① `useInkRipple`은 잉크 레이어의 `onLayout`으로 크기를 안 뒤에만 잉크를 시작했다. Fabric의 onLayout은 JS로 비동기 전달되므로 화면 전환 직후·실시간 시세로 바쁜 JS에서 첫 터치가 onLayout보다 먼저 오면 잉크가 없었다(화면 전환 직후 첫 터치 누락). → 크기를 모르면 레이어를 `measure`해 시작한다(Fabric은 커밋된 레이아웃으로 즉시 응답, 웹은 비동기). 측정 전에 손을 떼도 잠깐 보였다 사라지고, 새 터치가 이전 측정 응답을 대체하며, 크기 0이면 그리지 않는다. ② Android의 native-driven `setValue`는 호출마다 별도 배치로 UI 스레드에 반영된다(RN 0.83 기본값: single-op·debounce 꺼짐, Fabric은 `didDispatchMountItems`에서 완료된 배치만 실행 — 소스 확인). 기존 재시작 순서(위치 → 불투명도 1 → 크기 축소)는 그 사이에 프레임이 끼면 이전 터치의 다 퍼진 잉크를 새 위치·불투명도 1로 한 프레임 그릴 수 있었다(카드 전체 깜빡임 또는 덮지 못한 곡선). → 크기 축소 → 위치 → 표시 순서로 바꿔 어떤 중간 프레임도 퍼진 잉크를 그리지 않는다. 시각 디자인·시간·Reduced Motion은 그대로.
- **A — 조사 후 결함 아님(미변경):** 세그먼트(국내/미국/암호화폐, 현물/선물, 매수/매도) 선택 표시는 선택 라벨과 같은 커밋에서 출발한다(이산 이벤트의 passive effect는 커밋 끝에 동기 실행, 이동은 native driver spring). 체감 지연은 새 시장 목록 렌더 시간이며 "다른 시장 행을 남기지 않는다" 규칙 때문에 지연 렌더로 바꾸지 않았다. 로딩·비활성 전환은 기존 `useInkReleaseWhileBlocked`로 정상 종료, 탭 버튼은 Android 네이티브 ripple(JS 지연 무관).
- **B 잔상 — 확인된 원인:** 테두리 있는 카드·버튼(마켓·랭킹 행, 학습 잠금 CTA 등)의 잉크 레이어는 테두리 안쪽(padding box)에 놓이는데 바깥 반경을 그대로 써서, 잉크가 보이는 동안 네 모서리마다 테두리 안쪽 곡선과 잉크 곡선 사이에 칠해지지 않은 얇은 초승달이 남았다(테두리 1·반경 12 → 대각선 약 0.4dp, 2.6배 기기에서 약 1px) = "카드 가장자리의 가느다란 곡선형 흔적". → 모서리마다 인접 변의 테두리만큼 줄인 안쪽 반경(일괄 반경은 가장 얇은 변 기준이라 테두리 없는 모서리에서 외곽선 밖으로 나가지 않음). RN-Web 픽셀 측정(Chromium 2배, 테두리 8/반경 40으로 과장, 일반·Reduced Motion): HEAD는 행·버튼 모두 초승달 0/126px 잉크, 수정본 126/126, 외곽선 밖 0, 놓은 뒤 잔류 0. A-②의 순서 수정도 "이전 프레임 잉크" 노출을 없앤다.
- **B — 조사 후 배제(미변경):** Fabric 뷰 재활용(Stable 릴리스 레벨에서 `enableViewRecycling` 꺼짐 → 재사용 뷰에 이전 애니메이션 값이 남을 수 없음), FlatList(셀 재사용 없음, `removeClippedSubviews`는 행 단위 detach — 전역 비활성화 금지 준수), 애니메이션 중 언마운트(뷰와 함께 제거), AnimatedProps 노드(재렌더 시 같은 노드 재사용), 세그먼트 썸 그림자(근거 없음). 잉크 레이어는 삭제하지 않았다.
- **C 하단 CTA — 코드 결함 미확인, 해결 선언하지 않음:** 현재 `AssetDetail`은 탭바 숨김, 화면 SafeAreaView는 좌우만, 주문 바가 `8 + insets.bottom`(React Navigation 루트 provider — 탭바와 같은 값, edge-to-edge에서 `navigationBars()` inset), `content`는 `flex:1·minHeight:0`이라 바가 밀려나지 않는다. 정적 분석으로 결함을 찾지 못해 패딩을 임의로 늘리지 않았다. 10-15 `20d4bb04` 이전에는 애니메이션 push 중 갱신되는 네이티브 SafeAreaView bottom edge에 의존해 겹쳤고, 20d4bb04는 지금 구조로 바꿨지만 실기기 없이 하네스·RN-Web(인셋 0)만 통과했다 — 이전 수정의 한계는 "검증 수단이 없었다"는 점이다.
- **C — APK와 코드:** EAS preview 빌드 12개 모두 `1.0`/`1`이라 기기에서 구분할 수 없다. 10-15 08:12 UTC(`dc0fcc72`) 이후 4개(최신 10-18 `a40fe95d`)는 20d4bb04를 포함하고 상세 화면 관련 파일이 HEAD와 같다. 10-14 `eebcdde5` 이전 빌드는 미포함. 사용자 기기 APK가 어느 것인지는 확인 불가.
- **C — 추가한 확인 수단:** ① `app.config.js`가 EAS 빌드에 커밋·프로필·빌드 ID를 `extra.build`로 넣고(expo-constants가 APK에 포함), MY › 설정 › 앱 정보에 `빌드 <8자리> · preview`(그 외 `개발 빌드`)를 표시한다. ② `frontend/scripts/android-layout-check.cjs`(adb): 기기·내비게이션 모드·density, 설치 앱(version·lastUpdateTime), `dumpsys window`의 내비게이션 바 프레임, `uiautomator`의 판매하기/구매하기 터치 영역과 주문 바(`asset-order-actions`) 경계, 간격(px·dp), 주문 바 패딩에서 역산한 앱 실제 하단 inset, 진단(정상 / inset 0 / inset < 내비 바 / 화면이 디스플레이 밖으로 초과). 종료 코드 0 정상·1 겹침·2 비교 불가.
- **C — 사용자 확인 절차(완료 전 잔여 조건):** 1) 이 커밋 이후 `eas build -p android --profile preview`로 만든 APK 설치 → 설정 › 앱 정보가 `빌드 <커밋>`인지 확인. 2) USB 디버깅 연결, 종목 상세 열기. 3) `cd frontend && node scripts/android-layout-check.cjs --adb <adb 경로(WSL은 Windows platform-tools adb.exe)> --screenshot asset-3button.png`. 4) 설정에서 제스처 내비게이션으로 바꿔 다시 실행. 5) 주문 화면 갔다 복귀·다른 종목·다크 모드·큰 글꼴·백그라운드 복귀 후 각각 다시 실행. 출력 JSON(`actions[].gapDp`, `footer.appBottomInsetDp`, `navigationBar.heightDp`, `diagnosis`)과 스크린샷으로 원인을 가른다. 결과가 나오기 전까지 C는 미해결로 둔다.
- **앱 전체 감사 — 확인된 결함과 수정:** React Native 기본 `SafeAreaView`는 iOS에서만 패딩하므로 Android edge-to-edge에서 탭 밖 화면은 상태바·내비게이션 바 아래로 그려진다. 사용처 21개를 내비게이터별로 분류: 탭 안 15개 화면(헤더+탭바가 인셋 담당)과 가운데 정렬만 하는 Splash·EmptyState·FullPageLoading은 결함 아님(유지). 실제 결함: ModeSelection·SeasonJoin(헤더 없음 → 네 변), TradeHistory·OrderFailure(네이티브 헤더 아래 → 하단·좌우) → safe-area-context 뷰로 교체. 루트 화면에서 화면 전체로 반환되는 ErrorState·BlockedState·AccountSetupPanel은 큰 글꼴에서 스크롤 끝(재시도·시작 버튼)이 내비게이션 바 뒤에 남았다 → 겹칠 때만 패딩하는 safe-area-context 뷰로 교체(탭 안에서는 0, iOS 동작 동일).
- **앱 전체 감사 — RN Modal 하단 시트(C와 같은 유형):** RN 0.83은 edge-to-edge 플래그(`edgeToEdgeEnabled=true` → 생성된 진입점이 켬)가 켜지면 Modal의 `navigationBarTranslucent`가 항상 true라 대화상자 창도 내비게이션 바 아래까지 그려진다(소스 확인). `BottomSheetBackdrop`(주문 완료·환전 완료 시트, 계정 선택, 시간봉 선택)은 하단 여백이 고정 20dp라 3버튼 바(48dp)에서 마지막 CTA 행·목록 끝이 바 뒤로 들어간다. → 공통 시트가 `max(insets.bottom, 12) + 8`(InlineBottomSheet와 같은 규칙, inset 0이면 기존 20)로 바 위에서 끝나고, 자체적으로 목록 끝에 inset을 더하던 시간봉 시트는 중복을 없앴다(최대 높이에서 하단 inset도 뺌). iOS는 홈 인디케이터 위로 22dp 더 올라간다. 인라인 시트(`InlineBottomSheet`)와 `OrderAssetSheet`는 이미 inset을 쓰고 있었다.
- **검증:** 최종 `npm run check` 전체 — 린트 2종(게이트 범위에 `InkRipple`·`BottomSheetBackdrop`·`buildInfo` 추가)·타입 PASS, 테스트 3,175/3,175(371 suites, skip 0), 웹 export PASS. 새/변경 테스트 — 첫 터치(Android/iOS 버튼·행, 웹 비동기 측정+조기 release, 새 터치 우선, 크기 0), 재시작 순서(이전 잉크 정지/페이드 중 2건 — 이전 순서로 되돌리면 실패 확인), 안쪽 곡선(일괄·모서리별·비대칭 변·start/end·퍼센트·선택 tint·compact·테두리 버튼), 앱 정보 빌드 표시·`app.config.js` 스탬프, adb 파서·진단(Android 12/14/15 dumpsys 형식), 탭 밖 SafeAreaView 계약(ErrorState를 되돌리면 실패 확인), 상세 주문 바 inset 48/24/0dp, Modal 시트 inset 48/24/34/0dp, 시간봉 시트 inset 1회·전체 높이. adb 스크립트는 가짜 기기로 실행 경로 확인(겹침 exit 1+진단, 정상 exit 0, adb 없음/기기 없음 exit 2). 진단 우회 게이트(frontend) PASS.
- **iOS·금융 회귀 검토:** iOS는 RN SafeAreaView와 safe-area-context 뷰가 모두 뷰 위치 기준 safe area를 패딩하므로 같은 결과이고, 상세 화면 주문 바·탭바 구조는 그대로다. 의도된 iOS 변화는 Modal 하단 시트뿐이다(하단 여백 20 → 42dp, 홈 인디케이터 위; 시간봉 시트는 54 → 42dp). 잉크 변경은 시각 레이어만(입력·`onPress`·비활성/로딩 차단·중복 제출 차단 경로 불변 — 기존 테스트 통과). 주문·체결·계정·시즌·원장 코드는 변경 없음.
- **미검증·남은 위험:** Android 실기기·에뮬레이터 검증 전부 NOT_RUN(adb·기기·KVM 없음) — A의 실제 체감, B의 실제 프레임, C 전체, 60Hz/고주사율, 글꼴 확대·화면 크기 변경 모두 미확인. RN-Web 결과는 Android 검증을 대신하지 않는다. `motionBrowser`의 누름 probe(146행)는 이전 wash 디자인(첫 자식 opacity ≤ 0.07)을 단언하는 기존 실패로 이번에 수정하지 않았다(잉크 확인은 별도 일회성 픽셀 측정으로 대체). 세그먼트 썸 elevation/그림자 등 증거 없는 후보는 바꾸지 않았다.
- **배포:** 프런트 전용 + `[skip render]` 커밋(Render 서비스 rootDir `backend`). EAS 빌드·업데이트는 실행하지 않았다 — 빌드 스탬프는 다음 EAS 빌드부터 들어간다.

## 2026-10-19 — UI·사용성 개선 7건 (프런트 전용)

- 기준 HEAD/origin/main `cedc9f206e57db6c156ef48470751dc3f6cdce79`, 시작 작업 트리 clean. 변경은 `frontend/`와 이 문서뿐이다. 금융 계산·주문/체결·Mark 서버 신선도·위험관리·시즌/랭킹 정책, API(`/api/v1`)·DTO·스키마는 바꾸지 않았다.
- **1. 윗 티어 엠블럼:** 순위 안내의 `{티어} 티어까지` 메시지만 원+이니셜 대신 기존 `TierEmblem`(같은 `home-tiers` PNG)을 그린다. 원이 차지하던 32×32 칸을 그대로 두고 `tierEmblemSizeToFit`으로 긴 변 32에 비율 유지·가운데 정렬 — 새 이미지 없이 Home·랭킹 행과 같은 그림을 쓰고, 행 높이·전환·점·접근성 라벨은 그대로 두기 위해서다. 다른 메시지의 원·글리프는 그대로.
- **2. 지갑이 비어있습니다:** 암호화폐 현물 매수 금액 아래 기본 문구(`예상 수량은 서버 견적에서…`)를 지웠다. 이 계좌·이 종목의 결제 지갑(`crypto_spot` + 결제 통화)의 **총잔액(balanceAmount)이 정확히 0**일 때만 표시한다. 예약으로 사용 가능액만 0인 경우, 조회 중·실패·지갑 행 없음은 "모름"으로 보고 표시하지 않는다(빈 지갑으로 단정하지 않기 위해). 예상 수량이 계산되면 기존대로 그 줄이 우선한다. 계산·검증 로직은 그대로.
- **3. 차트 고래 로딩:** 데이터 기반 캔들 차트는 두 곳(일반 종목 `AssetMarketChart` 전체화면/상세, 선물 차트)뿐이며 둘 다 회색 스켈레톤이었다. 새 `components/charts/ChartLoading`(기존 `WhaleLoader` 40 + 문구)을 **차트 박스 안에만** 그린다. 조건은 "이 요청의 캔들이 아직 없음"(`isPending`): 최초 진입·새 봉 시간·종목 변경·오류 후 재시도. 캐시된 봉 시간은 즉시 그리고 뒤에서 갱신(깜빡임 없음), 오류·빈 데이터에선 로더가 남지 않는다. `placeholderData`가 없어 이전 봉을 새 봉처럼 보이지 않는다(테스트로 고정). 홈/기록의 선 차트 스켈레톤은 범위 밖이라 그대로.
- **4. 선물 차트 전체 화면:** 일반 종목처럼 헤더 차트 버튼(라벨 `전체화면 차트 열기`)이 새 루트 화면 `FuturesChart`(fullScreenModal, AssetChart와 같은 전환)를 연다. 접이식 280px 인라인 차트는 제거했다. 차트는 남은 높이 전체(측정 높이 전달)를 쓰되 이전 인라인 높이 280 미만으로는 줄이지 않는다(작은 화면·큰 글꼴·가로에서는 화면이 스크롤). 차트는 상자 위에 절대 배치해 자기 높이가 측정 상자를 키우는 순환이 없다. 헤더에 계약(선물 화면처럼 `무기한` 배지)·신선한 Futures Last, 4시간봉·Last 기준·Mark 역할 문구를 유지한다. 선물 화면은 아래에 그대로 있어 뒤로가기 시 입력이 보존된다. 캔들은 계정 없는 기존 4h/96일 계약(Last) 그대로, 현재가 선은 신선한 Last만(Mark·Spot 대체 없음). 비계정 차트 데이터 + Last 표시용 계정 상품 목록(선물 화면과 같은 캐시 키, 2초 조회). 선물 퀘스트 이동 허용 목록에 `FuturesChart` 추가(현물 퀘스트의 AssetChart와 동일).
- **5. Mark 경고 노출:** 판단은 그대로 `markFresh`(서버 5초 계약·주문 제한 불변). 표시만 바꿨다: 관리자(`useAdminDiagnostics`)는 기존 진단 문구를 즉시 + 관리자 진단 패널. 일반 회원은 Mark가 **10초(= 서버 Mark 신선도 5초 × 2) 이상 연속** 확인되지 않을 때만 짧은 안내(`가격 확인이 지연되어 신규 진입과 추가 주문이 잠시 제한될 수 있습니다.`), 그 전엔 Mark 칸 `확인 중`·비율 사유 `가격을 확인하는 중입니다.`. 근거: 1초 Mark 스트림은 3초 무신호면 REST로 복구되고 화면은 2초마다 읽으므로 그보다 짧은 공백은 자체 복구다. 화면이 안 보던 시간(차트 화면이 위에 있음/백그라운드, 1초 렌더가 3초 이상 끊김)은 세지 않아 복귀 순간 깜빡이지 않는다. 다시 신선해지면 즉시 사라지고 새 공백은 다시 10초를 채워야 하므로 반복 노출이 없다. 가짜·Last 대체 Mark 표시 없음, 버튼 활성 조건·서버 오류 코드 불변.
- **6. 친구 빨간 점:** MY 전체의 `친구` 박스 오른쪽 위(안쪽 10px)에 8px 점(숫자 없음, 절대 위치라 박스 크기·라벨 위치 불변, 스크린리더 라벨 `친구, 받은 친구 요청 있음`). 서버 `GET /friends/requests`(대기 중·받은 요청만, 보낸 요청 제외)를 친구 화면의 받은 요청 쿼리와 같은 키로 읽는다 — 수락/거절(`refreshFriendship`)·푸시(`pushRefresh`) 무효화와 화면 복귀 재조회로 갱신된다. 별도 읽음 원장 없음. 로딩·실패는 점 없음. 로그아웃/로그인 시 캐시 전체 삭제 + 이전 세션 응답 거부로 다른 회원 상태가 남지 않는다.
- **7. 미국주식 추정 호가 안내 삭제:** `추정 호가` 제목, `Tiingo 통계 추정` 배지, 두 안내 문구를 지웠다. 추정값이 없으면 카드 자체를 그리지 않는다(빈 카드 없음). 추정값이 있으면 `매도 추정`/`매수 추정` 행과 `추정 스프레드 … 기준` 줄, 지연·재연결 상태 문구는 유지해 실제 호가로 오인되지 않게 했다. 관리자 진단 패널·구독/신선도 로직·국내/암호화폐 호가는 그대로.
- **검증:** `npm run check` 전체(린트 2종·타입·테스트) — 1차 3,153/3,158(실패 5건은 실행 중 고친 `ScreenErrorBoundary` 루트 화면 mock 누락, 단독 5/5), 최종 3,158/3,158(365 suites, skip 0) + 린트·타입 PASS. 진단 우회 게이트(frontend) PASS. 새 테스트: 엠블럼 매핑·맞춤(6티어), 빈 지갑 7가지 상태, 실제 QueryClient로 차트 로딩(최초/봉 전환/캐시/오류·재시도/빈/종목 전환 — `placeholderData` 변이로 실패 확인), 선물 전체화면 차트 9건, Mark 노출(회원 유예·관리자 즉시·읽기 중단·안 보던 시간), 친구 점(대기/0건/수락·거절/새 요청 복귀/실패/회원 전환).
- **브라우저(RN-Web, 임시 fixture 포함):** 선물 전체화면 차트 24 레이아웃(320×568~768×1024·가로 844×390 × 글꼴 1/2 × 라이트/다크: 축·가격 라벨 잘림 없음, 차트=남은 상자, 로딩/오류/빈/오래된 Last) PASS. 현물 차트 로딩 16(상세/전체화면 × 320/390 × 1/2배 × 2모드: 고래 중앙, 로딩 중 이전 봉 없음, 같은 페이지 로딩→차트 전환 시 아래 요소 이동 없음, 캐시 봉 즉시) PASS. 친구 점 18(320/390/768 × 1/2/3배 × 2모드) PASS. `tiingoTrialBrowser` 19 화면 PASS. `rankingTierBrowser`(320/390 × 1/2배) 224 레이아웃·896행 + 순위 안내 슬롯 32 레이아웃(높이 변화 0, 잘림·가장자리 이상 없음) PASS. `futuresOrderLayoutBrowser`는 지정가 시트 단계(214행)에서 멈추며 미수정 HEAD 사본도 동일 — 기존 실패. 그 단계를 뺀 임시 사본은 Mark 결측/오래됨 × Last 전환 포함 전체 PASS. `motionBrowser`는 누름 피드백 probe(146행)에서 멈추며 HEAD 사본도 동일 — 기존 실패(다음 Android 터치 피드백 작업에서 확인 대상).
- **미검증·남은 것:** Android/iOS 실기기(전체화면 차트 제스처·뒤로가기, 글꼴 확대, 3버튼/제스처 내비게이션) NOT_RUN. 상세 화면 차트는 캔들이 첫 측정 전에 오면 반응형 기본 높이로 그려지는 기존 경합이 있다(로더와 무관, 이번 범위 밖). 포지션 카드·보유 행의 `Mark 확인 불가 · 평가 대기`, 홈/기록 선 차트 스켈레톤은 범위 밖이라 그대로.
- **배포:** Render 웹 서비스는 rootDir `backend`(main 커밋 자동 배포)뿐이고 프런트 빌드 서비스는 없다 — 프런트 전용 변경 + `[skip render]` 커밋으로 운영 배포가 발생하지 않는다. EAS 빌드/업데이트 없음.

## 2026-10-19 — 이메일 인증 UI·운영 보완 (미배포)

- 기준 HEAD/origin/main `7ffeed0b90b47bf3f2f67face119e248acd948ca`, 시작 작업 트리 clean. 기준 감사 SHA 이후 회원탈퇴 인증 목적/유지보수 경로를 보존했다.
- 가입·재설정 최초 발송 응답 성공 뒤 기본 발송 버튼을 제거했다. 오류/만료/재발송 응답 유실에도 최초 버튼이 돌아오지 않는다. 인증 증거 무효화는 재인증으로 안내하며 서버가 최종 권위다.
- 로그인 아래 회원가입 | 비밀번호 찾기를 같은 너비·높이의 행으로 배치했다. 기존 이동·이메일 전달·진행 중 버튼 동작은 보존했다.
- 기존 Auth 유지보수 타이머에 이메일 만료 정리를 연결했다. 각 테이블 500행/시간/인스턴스, 만료 24시간 경과 조건(증거 만료도 포함), 짧은 트랜잭션·try advisory lock·SKIP LOCKED. 설정 불필요, 운영 DB 실행 없음.
- Resend/config 진단은 고정 이벤트/실패 유형만 기록하며 로깅 실패를 격리했다. Resend 수락과 실제 수신을 구분한다. API/6자리·10분·5회·예산·세션 폐기/금융 계약은 그대로다.
- 프런트 인증 관련 10개 파일, 백엔드 84 tests, 인증 PostgreSQL 68 grouped checks, 회원탈퇴 PostgreSQL 26 checks, 브라우저 228 사례 PASS. 양쪽 타입·빌드·관련 lint PASS. 전체 프런트 246개 파일도 누적 시간 제한 뒤 취소/미완료 파일을 이어서 실행해 162 + 44 + 40개 모두 PASS를 확인했다.
- Render 읽기 전용 조회로 main 자동 배포를 확인했다. hop/헤더 정책은 확정할 수 없어 설정을 바꾸지 않았다. 운영 ingress 검증, 실제 메일·기기 OS FontScale/키보드 QA는 남아 있다.
- Push·배포·Render 환경변수 변경 없음. 자세한 변경 파일/검증/운영 확인: [보고서](docs/investigations/2026-10-19-auth-email-ui-ops/report.md), [QA](frontend/docs/auth-email-qa.md), [Auth 계약](backend/docs/auth-api-contract.md).


이 문서는 두 영역으로 구성한다.

1. **작업 단위 기록** — 작업 단위별 목적/변경/검증/주의사항.
2. **최신 작업 시간순 기록** — 최신 작업이 위에 오는 시간순 로그.

세부 계약·정책의 기준 문서는 `backend/docs/*.md`와 `backend/README.md`이며,
이 문서는 "무엇을 왜 바꿨고 다음 사람이 무엇을 알아야 하는가"만 기록한다.

---

## 2026-10-18 회원탈퇴·개인정보 삭제

- **시작:** main HEAD `a40fe95d`, 작업 트리 clean. **커밋·push·운영 DB migration·Render/EAS 배포·실메일·실저장소 삭제 없음** — 전부 main 작업 트리에 미커밋.
- **방식:** 탈퇴 확정 = 한 DB 트랜잭션 hard delete. 본인 확인 증거 검사, 회원·개인정보·모든 가상 투자 데이터(47개 테이블, 자식 → 부모 명시 순서), 영수증(`account_deletions`)을 함께 commit하거나 아무것도 바꾸지 않는다. `UserStatus.deleted`(운영자 제재·복구 가능)는 쓰지 않는다. FK/Cascade는 그대로이며 RESTRICT가 완전성 검사다(`account-deletion.purge.spec.ts`가 schema에서 누락 테이블을 잡는다). 미체결 주문·조건주문·선물 포지션은 체결·청산 없이 삭제.
- **시즌:** 진행·정산 전 참가는 일별 순위까지 삭제(제외/제재 기록 아님). 정산 완료 시즌에서 최종 순위 행이 있는 참가만 원 회원과 연결 없는 익명 placeholder(`@deleted-member.invalid`, "탈퇴한 회원 XXXXXX", `status=deleted`)로 옮겨 다른 회원의 확정 순위·등급·보상을 지킨다. placeholder 복구는 409. 일별 순위 공백(audit 집계)은 결정 필요.
- **상태:** 서버 영수증 `cleanup_pending`(데이터 삭제됨, 관리형 프로필 사진 객체 정리 중) / `completed`. 사진은 durable queue + 전용 워커(Ops lease, 지수 재시도·포기 없음, 7일 초과 경고)로 지운다. 업로드는 저장소 쓰기 전 lease 등록이라 탈퇴와 겹친 업로드도 추적된다.
- **API(`/api/v1`):** `POST /me/account-deletion/password-check`, `POST /me/account-deletion`, 공개 `POST /auth/account-deletion`(웹, `account_deletion` 목적 이메일 인증 증거), `POST /auth/account-deletion/status`(요청 키). 운영자·관리자·운영 기록 행위자·비활성 회원은 스스로 탈퇴 불가.
- **앱:** 설정 맨 아래 "회원탈퇴" → 안내 확인 → 비밀번호 본인 확인 → 최종 확인 → 영수증 판정 → 로그아웃과 같은 세션 종료 → 결과 화면. 응답 유실은 같은 요청 키로 상태 조회.
- **웹:** nanghwa.com 코드는 이 저장소에 없다. 서버 API와 페이지 계약만 준비했다. **페이지가 공개되지 않았으므로 Google Play 계정 삭제 URL은 준비되지 않음.** 배포 시 `CORS_ORIGINS`에 페이지 Origin 추가 필요.
- **Migration:** `20261018200000_add_account_deletion_enums`, `20261018200100_add_account_deletion` — 추가만(enum 값 2, 새 테이블 2). main push는 Render 자동 배포 + 운영 migration이므로 승인 전 push 금지(`[skip render]` 커밋 후 별도 승인 배포 권장). 서버 먼저, 앱 나중.
- **검증:** 통합 PG 러너 26/26(최종 트리 2회), 백엔드 단위 349 suites/5,651 tests, e2e 변경 2 스위트 13/13(구현 중 전체 411), 인증 DB 3/3, core account 26/27(기존 main 실패 1), 거래 회귀 5 스위트 단독 새 DB 5/5, 프론트 check·Web export·진단 게이트, 브라우저 156 레이아웃. **Futures F1은 로컬 미통과:** 내 트리 4/4와 HEAD 사본 4/4가 같은 조건에서 WSL 시계 역전 순간에 같은 계열로 실패(F1 약 32초 > 역전 주기 약 30.5초) → CI 확인 필요. 실기기·실메일·실저장소·운영은 NOT_RUN.
- **결정 필요(임의로 정하지 않음):** 백업·애플리케이션 로그·운영 감사/작업 기록·영수증·익명 결과의 보존기간, 재가입 남용 방지 식별자 보존, 운영자·정지 회원 삭제 절차, 일별 순위 공백 처리, 법정 보존 의무.
- **상세:** [보고서](docs/investigations/2026-10-18-account-deletion/report.md), [계약](backend/docs/account-deletion-contract.md), [앱 QA](frontend/docs/membership-deletion-qa.md).

## 2026-10-18 A·B차 통합 후속 보완 및 회귀 검증

- **기준:** 원격 main/HEAD `4b376d2a40036a61faf50870e39390b68104473a`, 시작 작업 트리 clean. 앞선 A·B 기록은 당시 정책/증거로 보존한다.
- **수정 완료:** Logo.dev 참조를 `process.env.EXPO_PUBLIC_LOGO_DEV_KEY`로 정리하고 EAS production 환경을 명시했다. 기존 선택적 참조도 설치된 Expo 변환기에서는 치환됐으므로 실제 미치환 장애를 재현했다고 주장하지 않는다. 호가 전용 역할색은 설정과 독립적으로 Ask 빨강/Bid 파랑. 선물 시장가·지정가·조건부 진입이 `BEGINNER_FEATURE_LOCKED`를 받으면 현물처럼 해당 계정의 퀘스트만 재조회한다(오래된 버튼 권한 갱신).
- **검증 완료:** FE 변경 영역 타입·린트, 관련 회귀 34개 파일(중복 실행 제외), BE 단위 14스위트/535개 및 초보 DB 2스위트/17개. 전체 퀘스트 PG 러너에 기존 선물 지정가 예약·체결 유지와 조건부 진입 발동 시 권한 재검사를 추가했다. 별도 조건부 진입 PG 45검증, 초보계정/FX·이체/현물 지정가 멱등 재생 통과. 브라우저: 호가 16화면, 총자산 quick 24배치, 미국주식명 quick 5화면.
- **Logo.dev:** 연결 프로젝트 `@mycroft7947/leagueoftrading`/`ea6190e3-80cd-43df-a7b1-d2b780f05985`, preview·production 모두 공개 키 존재 및 대표 미국 3·국내 3종목 PNG 200 확인. 키 값은 출력·기록하지 않았다. Android/iOS/Web 로컬 Expo 번들의 테스트 공개 값 치환, 미치환 참조/Secret Key 표식 부재 확인. 앱 내 출처 링크는 정확해 유지.
- **추가 조치 필요:** 현재 Logo.dev 요금제·개별 계약·출처 승인 상태는 계정 대시보드 접근이 없어 미확인. 공식 무료 상업용 모바일 조건상 앱 웹사이트 또는 스토어 공개 페이지에 `Logos provided by Logo.dev` → `https://logo.dev` 링크가 필요하다. 앱 내부 표기만으로 충족되지 않는다. 외부 정보 수정·결제는 하지 않았다. 상세 근거와 캐시/저장 조건은 [후속 검증 보고서](docs/investigations/2026-10-18-ab-followup/report.md).
- **성능:** 새 `backend/scripts/beginner-permission-profile.ts`는 명시 opt-in + localhost + `_test` DB만 허용한다. 실제 퀘스트 실습/기존 fixture, `pg_stat_statements`, 20회씩/최대 동시 4개를 사용한다. 권한 판정 Q6/전체 완료 17/18 SQL, 단일 p95 10.24/9.16ms; 일반계정 0 SQL. 견적+체결 p95 일반 149.14ms/완료 초보 263.91ms(139.1/211 SQL). 소규모 결과이며 운영 처리량을 보증하지 않는다. 캐시·금융 엔진 최적화는 추가하지 않았다.
- **불변조건:** 서버 증거/`learningPermissions`가 권한 기준, Q6는 전체 해금 아님, 전체 10개 후 해금. 시장가 매도·보호 발동·감소/종료·취소·멱등 재생 유지. 일반/시즌 정책, 계산식, 트랜잭션, 원장, API `/api/v1`, 스키마/migration 변경 없음. 백엔드 제품 코드 변경 없음.
- **배포 인계:** 별도 배포 시 서버(호환 필드·학습 403 포함)부터 반영하고 신규 앱을 반영한다. 신규 앱+구서버는 Q6 해금 규칙을 따른다. 구앱+신서버는 Q6 이후 버튼이 열려도 서버가 403으로 거부한다. 구앱 공통/현물 매퍼는 학습 안내, 구선물 전용 매퍼는 일반 주문 거절 문구를 표시한다. 구앱의 단계별 버튼·선물 학습 사유 상세 표시는 업데이트가 필요하다. 이번 작업에서 EAS 빌드/Update·스토어·Render 배포는 하지 않는다. 커밋은 기존 `[skip render]` 관행을 따른다.
- **CI 검증:** 코드 커밋 `e52730691816209d2d311686b9c2df628f260f6c`의 [CI](https://github.com/windowsjd/trading_app/actions/runs/39117473071)에서 프론트 전체 357스위트/3,100개(skip 0), 린트·타입·웹 번들 통과. F1·위험/청산·F3/F3.1·선물 지정가/조건부 진입·주문 실행/멱등성 및 초보계정/전체 퀘스트 PG 통과. 따라서 로컬 WSL 시계 역전으로 못 끝낸 F1 공백은 CI로 보완했다(실제 로컬 Close `09:47:00.917` < Open `09:47:02.698` UTC). 시각 fixture 변경 실험은 원복, 검증 조건 완화 없음. 후속 문서·증거 전용 커밋은 `[skip ci] [skip render]`로 중복 전체 실행/배포를 피하며 검증 코드 SHA를 보존한다.
- **추가 조치 필요/전체 CI 미통과:** 시작 SHA에서도 같았던 이메일 fixture 린트, 지갑 이전 migration 재생(`CREATE INDEX CONCURRENTLY`/25001), 국내 종가 복구 테스트의 `created` 기대값(2≠4), 별도 Futures release fixture의 `EMAIL_UNAVAILABLE`은 이번 범위에서 수정하지 않았다. 상세 baseline/현재 링크는 보고서. 기존 종합 profileFinancial 브라우저도 navigation/버튼 기대값에서 실패해 원복했고 호가 집중 러너를 추가했다. 전체 출시 검증 완료라고 보고하지 않는다. 실기기·에뮬레이터는 요청대로 제외.

## 2026-10-18 Resend 이메일 인증 가입·비밀번호 재설정

- **시작:** fetch한 `origin/main`과 HEAD `6f7459cff55dd9a63acb8af946b47c52870efb80`, main 작업 트리 clean. 기존 다른 worktree/stash는 보존했다. 커밋·push·PR·Render/EAS 배포·운영 DB 변경·실메일 발송 없음.
- **가입:** 공통 `/api/v1/auth/email/request` → `/email/verify`의 이메일/목적 한정 일회용 증거 → 기존 `/signup`. 증거 소비·User·Refresh Session을 한 트랜잭션으로 처리한다. 기존 앱의 무인증 가입은 차단하며 투자 모드 선택은 기존 흐름을 유지한다.
- **재설정:** 로그인 버튼 아래 찾기 링크 → 이메일/코드/새 비밀번호·확인 → `/api/v1/auth/password/reset` → 완료 문구와 로그인 복귀. 자동 로그인 없음. DB 변경·증거 소비·전체 Refresh 폐기·tokenVersion 증가가 원자적이다. Guard와 새 WebSocket 연결 인증은 JWT `tv`와 DB 버전을 비교한다. 기존 JWT의 누락 `tv`와 migration 기본값은 0이므로 배포만으로 기존 세션을 끊지 않는다.
- **저장/보안:** 인증 목적 두 개를 한 challenge 테이블에서 처리하고 IP 예산만 별도 bucket에 둔다. 6자리 crypto 난수·서버 비밀값 HMAC·10분·5회 오입력·60초·이메일 합계 5회/시간. PostgreSQL 잠금으로 서버 간 발송/검증/소비를 직렬화한다. 알 수 없는/비활성 주소는 메일을 보내지 않고 동일한 응답/지연을 제공한다. DB 시간은 timezone 해석을 피한 epoch 기준이다.
- **설정/migration:** `20261018120000_auth_email_verification`은 User의 nullable `emailVerifiedAt`, 기본 0 `tokenVersion`, 인증 두 테이블만 추가한다. 실제 인증을 하지 않은 기존 회원의 시각은 null이다. backend-only `RESEND_API_KEY`, `EMAIL_FROM="Trading Class <admin@nanghwa.com>"`, 별도 랜덤 `EMAIL_VERIFICATION_SECRET`(32자 이상)이 모두 필요하다. 실제 ingress 확인 후 `AUTH_TRUST_PROXY_HOPS`를 지정한다.
- **검증:** backend 전체 346 suites/5,618 tests PASS(83 suites/116 tests 기존 opt-in skip), HTTP E2E 411 PASS, Auth PostgreSQL 2 suites PASS, 기존 MVP PostgreSQL PASS. frontend 전체 243 파일 항목 PASS, 최종 Auth 9 파일 PASS, typecheck/lint/빌드·Web export·진단 보안 게이트 PASS. 격리 PostgreSQL만 사용했고 실제 Resend는 모의 처리했다.
- **레이아웃:** Web 320/375/430 × Light/Dark × 글자 1/2배 × 7 화면 = 84 사례 PASS. 네이티브 OS FontScale·Android/iOS 실제 키보드·실메일은 NOT_RUN.
- **전환:** 운영 승인 후 migration → backend 전체 인스턴스 교체/설정 → 새 앱 제공 순서. 혼합 배포 중 이전 서버에서 무인증 가입이 통과하지 않게 가입 ingress를 제한한다. 구버전 기존 로그인은 유지되지만 회원가입은 업데이트가 필요하다. rollback도 증거/버전 Guard를 유지해야 한다. 인증 만료 행은 기존 DB 유지보수에서 24시간 경과 후 제한된 batch로 정리하도록 연결한다.
- **상세:** [보고서·전체 변경 파일](docs/investigations/2026-10-18-auth-email/report.md), [Auth 계약](backend/docs/auth-api-contract.md), [QA·준비 순서](frontend/docs/auth-email-qa.md).

## 2026-10-18 국내주식 휴장 시 KOSCOM 일봉 종가 표시 통일

- **결정:** 휴장 중 국내주식 표시 가격 = 마지막 완료 세션의 KOSCOM 일봉(`koscom_history`) 종가. 그 세션 스냅샷보다 먼저이며 70종목 같은 기준이다.
  잠정값(NXT 마지막 체결가)이어도, 5분봉이 없거나 달라도 표시한다. 정책: `backend/docs/policy-decisions.md` 맨 위 절.
- **원인:** 이전 규칙은 스냅샷 우선(15종목: 15:19:5x 마지막 연속매매가) + 스냅샷이 없을 때만 5분봉 종가 단일가 교차 검증(47종목 단일가, 5분봉 없는
  8종목은 표시 불가)이었다. 10-18 운영 DB 읽기 전용 측정: 이전 62/70 표시·일봉과 같은 값 7/70 → 새 코드 70/70·70/70.
- **코드:** `DailyChangeRateService.findKrxLatestSessionClose`가 확인된 일봉 행의 종가를 그대로 반환한다(`krxAuctionClose`·5분봉 읽기 제거, 행 검사는
  등락률 기준과 같음). `AssetsService`는 휴장 국내주식에서 이를 공급자 스냅샷·admin_manual보다 먼저 시도하고, 없으면 기존 선택을 그대로 쓴다.
  `sourceName`은 `koscom_history`, `priceCapturedAt`은 일봉 수신 시각이다. 휴장 국내주식 목록 거래대금은 같은 일봉의 `amount`(`findLatestSessionTurnovers`)다.
  이게 없으면 표시 가격에 스냅샷 증거가 없어 홈 국내 거래대금 TOP 5가 빈다.
- **불변:** 정규장 선택, 주문·LOC·조건주문·평가·정산·랭킹·원장, 캔들 날짜 귀속·5분봉/4h 생성, 미국·암호화폐 정책, 앱 문구는 그대로다.
  PG 러너 `krx-closed-price-integration`(6 시나리오)이 표시=일봉, 평가=스냅샷 분리를 실제 DB로 고정한다.
- **배포:** 커밋은 `[skip render]`(B차 등 보류 커밋과 함께 배포되므로 사용자 승인 대기). Render live는 `e46bafe5`이다.
- **미결:** KRX LOC 체결 근거(장 마감 뒤 18:30 전 KOSCOM 일봉 `trdPrc`)가 잠정 구간이라 KRX 단일가·확정 일봉과 다를 수 있다. 별도 결정 대상이다.

## 2026-10-18 B차 통합 개선 (호가 색·선물 목록 폭·미국 종가 날짜·초보모드 단계별 거래 권한·빈 상태 문구·매도 예상 행)

- **시작:** `main`=`origin/main`=`a209c74f`(clean). 스키마·migration·운영 설정·운영 DB 변경 없음.
- **B-1 호가 색:** 원인은 공통 `AssetOrderLadder`가 주문 버튼 역할색(`financial.sell/buy`)을 써서 기본 빨강/파랑 설정에서
  매도호가=파랑, 매수호가=빨강이었던 것. 호가 전용 역할(`askText/askSurface/bidText/bidSurface`, `theme/financialColors.ts`)을 두어
  매도호가는 항상 빨강, 매수호가는 설정의 다른 색(빨강/파랑=파랑, 초록/빨강=초록)으로 숫자·행 배경을 칠한다. 현물·선물 호가창이 같은
  컴포넌트라 둘 다 바뀐다. 위치·색은 Ask/Bid 측으로만 정하며 현재가와 가격이 엇갈린 비정상 스냅샷도 재분류하지 않는다(테스트 고정).
  주문 버튼·캔들·등락 색은 그대로.
- **B-2 선물 목록 폭:** `FuturesMarketList`가 마켓 헤더 카드(좌우 12dp 패딩) 안에 행까지 그려 현물 행보다 24dp 좁았다. 목록 상태를
  `useFuturesMarket` 훅으로 분리해 검색·정렬·거래 제한 안내는 카드 안(`FuturesMarketControls`), 행은 카드 밖 현물 행 자리
  (`FuturesMarketRows`, 같은 `MarketAssetRow`)에 그린다. 헤더 카드·세그먼트는 같은 트리 위치에 남아 현물/선물 전환 슬라이드가 유지된다.
- **B-3 미국 종가:** `lastSessionClose.ts`가 날짜 없이 `종가`, `미국 정규장 마감 · 종가 (실시간 시세 아님)`만 만든다(마켓 행·주문 카드·
  상세 공지). 서버 `priceEffectiveAt`·EOD 선택·국내 종가 표시는 그대로.
- **B-4 초보모드(핵심):** 정책·계약은 `backend/docs/beginner-mode.md` 「단계별 학습 권한」. 요점:
  - 서버 `beginnerLearningPermissions`(증거 리더 안)가 단계별 권한의 유일한 기준. QUEST 06 완료는 전체 해제가 아니며 10개 모두 완료해야
    `allTrading`. 자유 진행 단계는 미완료 퀘스트의 실습만(국내/미국 시장가 매수, 선물 롱/숏 시장가 진입 — 레버리지 1배 초과, 같은 방향
    열린 포지션 없을 때). 암호화폐 시장가 매수는 QUEST 03~05(보유분 재마련), 손절/익절은 QUEST 04 단계, 지정가 매수는 QUEST 06 단계에만.
  - SELL 예외를 좁혔다: 시장가 SELL·발동된 SELL(보호주문·매도 설정)만 위험 축소. 사용자의 지정가·LOC SELL은 전체 완료 후.
    선물 increase도 전체 완료 후. reduce/close·취소·멱등 재생은 그대로 항상 허용.
  - 이미 접수된 선물 지정가 진입의 체결은 다시 검사하지 않는다(거부 시 예약이 묶인 채 1초마다 재시도하는 경로였다). 조건부 매수·선물
    조건부 진입 발동은 기존처럼 재검사하며 거부 시 실패 종료(예약 없음).
  - 응답에 `learningPermissions` 추가. 기존 `learningAccess` 6키는 구버전 앱 파서가 정확히 비교하므로 의미 동결(`allTrading`=QUEST 06).
    새 앱은 `learningPermissions`가 없으면 이전 서버 규칙을 쓴다. 공개 오류 문구는 검토된 영문 고정 문구 6개(`public-error-message.ts`).
  - 앱: `useLearningAccess`가 서버 권한과 단계별 사유(`learningLockMessage`)를 쓰고, 주문(주식 시장가 매수 퀘스트별, 지정가·LOC 잠금),
    종목 상세 구매하기(해당 시장의 어떤 매수든 열려 있으면 진입), 선물(방향·1배 레버리지·증액), 다시하기(실습 명령이 열려 있을 때만)
    게이트를 맞췄다. 퀘스트 문구에서 「QUEST 06 = 모든 제한 해제」를 지웠다.
- **B-5 빈 상태:** 보유종목 빈 상태 = `보유 중인 종목이 없습니다.`, 포지션 = `포지션이 없습니다.`(제목만; `InlineEmptyState`의 message를
  선택으로). 홈은 둘 다 없을 때 각 영역을 따로 표시. 조회 중·실패·확인 불가 상태와 그 문구는 유지.
- **B-6:** 주식 매도 예상 박스의 `주문 후 매도 가능` 행 제거(매수의 `주문 후 사용 가능`·매도 가능 수량 계산·검증은 그대로).
- **테스트 픽스처 영향(중요):** `prepareLearnedBeginner`(선물·주문 입력 정책·FX 이체·일반계정 거래 PG 스위트의 "완전 학습 초보")가
  이제 QUEST 07~10도 실제 명령으로 끝낸다(`practiceMarkets`: 국내·미국 1주 매수 후 매도, 전용 카탈로그 계약에서 2배 롱/숏 진입·종료).
  세션 픽스처를 서비스보다 먼저 import(헬퍼가 첫 import로 가져옴)해야 하며, 호출 측 세션 창은 저장·복원한다. 선물 F1 러너의 계정 전체
  집계 3곳은 시나리오 계약/기준선으로 좁혔다. 부하 테스트 기본 계정 비중의 beginner를 0으로 했다(장외에는 주식 퀘스트를 끝낼 수 없음).
- **WSL 로컬 PG 주의:** 이 머신 시계가 약 35초마다 1.5초씩 뒤로 간다(측정). 퀘스트 확인·증거 순서·시세 신선도 검사가 무작위로 실패할 수
  있어 실패 지점이 시각 비교면 새 DB로 재실행해 분류한다(CI 컨테이너에는 없음). 실패한 실행이 남긴 카탈로그 계약 자산은 다음 실행의
  고유키 충돌을 부르므로 DB를 새로 만든다.

## 2026-10-18 A차 잔여 보완 (미국주식 이름 표시 일관성·검색 로딩·총자산 갱신 흔들림, Logo.dev 제외)

- **구현 목표:** A차(`839c4002`) 이후 검토에서 나온 잔여 문제 — 미국주식 한국어·영문 이름의 화면별 불일치, 한국어 검색의 조회·정합성,
  총자산·엠블럼 레이아웃 예외 — 를 실제 측정으로 확인하고 최소 변경으로 보완. frontend만, 백엔드·API·Logo.dev·B차 범위 무변경.
- **확인된 원인과 보완:**
  - **이름:** 정책 전체(한국어 기본 + `(영문) · 심볼`)가 마켓 행에만 있었다. 거래 기록·대기 주문(`features/record/api.ts`)은 `market`을 넘기지 않아
    영문으로 나왔고(응답에는 `market`이 있음), 종목 상세 헤더와 보유 행(`PositionAssetRow` = 홈·지갑·포트폴리오·친구 요약·주문 화면 다른 보유)은
    한국어만, 손절가/익절가 대기 시트 헤더는 helper를 우회했다. 부제목 형식을 `getAssetEnglishNameLine`(format.ts) 하나로 모아 마켓 행·상세
    헤더·보유 행·거래 기록이 같이 쓰고, 기록 매핑에 `market`을 넘겼다. 시장 정보가 없으면 영문 그대로(심볼만으로 추측 안 함). 요약·좁은 줄
    (주문 결과 시트, 체결 배너, 홈 핫, 조건주문 목록, 거래 쌍 헤더)은 한국어 기본 한 줄만 유지. **남은 영문 화면(백엔드에 `market`이 없어 이번
    범위 밖):** 주문 실패 알림 화면, 지갑 원장, 기존 OCO 보호 목록, 서버 푸시 문구.
  - **검색:** 구조(첫 페이지·한국어 일치 때만 US 목록, 정렬별 30초 캐시, id 중복 제거, 검색어·시장·정렬별 키)는 유지. 실패·재시도·늦은 응답·
    30초 만료·정렬 변경을 테스트로 고정했다. 검증 중 찾은 **기존 결함**: 검색 화면이 새 검색어를 불러오는 동안 화면 전체를 `FullPageLoading`으로
    바꿔 입력창이 사라졌다(키 입력마다 키보드가 닫힘, 최초 커밋부터). 로딩은 결과 영역에만 그리도록 바꿨다(주문 종목 시트와 같은 방식).
    오류 화면(재시도)은 그대로다.
  - **총자산:** 정적 배치는 720조합 모두 안전했다. 금액이 갱신되며 자릿수가 늘면(예: 9,999,999원 → 10,000,000원) 새 금액을 이전 금액의
    측정 폭으로 맞춘 크기로 먼저 그려 1프레임 이상 두 줄(카드 높이 변화)이 됐다. 측정 전에는 직전 측정 폭을 글자 폭 비율로 환산한 값으로
    맞추도록(`heroTotalWidth`) 해 갱신 중 흔들림을 없앴다. 계산식·최소 크기·엠블럼 크기 정책은 그대로다.
- **남은 조건(설계상 안전, 보고):** 최초 표시 직후 폭 측정 전 1~2프레임은 기본 크기로 그려 긴 금액이 두 줄로 보일 수 있다(기존 동작).
  엠블럼이 총자산 아래로 가는 조건 — 글꼴 1배는 16자리뿐, 1.3배는 320/360dp의 8자리(Diamond)·9자리(넓은 엠블럼)·10자리 이상과 390dp
  10자리(Diamond/Whale), 2배는 대부분. 16자리 + 글꼴 2배는 최소 크기에서도 두 줄(겹침·잘림 없음).
- **검증:** 단위·화면 테스트(이름 helper·보유 행·기록 매핑·체결 배너·상세 헤더·홈 보유 렌더, 검색 실패/역전/만료/정렬, 총자산 추정·갱신),
  RN-Web `homeHeroBrowser.cjs`(796 배치, 실패 0)·`usStockNameBrowser.cjs`(120 화면). Android/iOS 실기기 미검증.

## 2026-10-18 현물 매도 지정가·조건주문 비율 슬라이더·감시 방향 메시지 구분·주식 조건주문 장외 등록

- **구현 목표:** ① 현물 매도에 지정가 노출, ② 조건부 매수·매도에 비율 슬라이더·25/50/75/100%, ③ 「현재가를 확인할 수 없어 감시 방향을 정할 수 없어요」를
  장외/시세 장애/시장 상태 불명으로 구분, ④ 국내·미국 주식 일반 조건주문(매수, 매도 조건)의 정규장 외 등록. 시작 `origin/main`=`edbc396a`(clean).
  PR #8·`feature/stock-conditional-offhours-registration-20261018`은 참고하지 않았다. **스키마·migration·운영 설정 변경 없음.**
- **원인:** ① `orderMethods.ts`가 SELL에서 지정가를 빼 두었을 뿐, 서버 매도 지정가(보유 수량 원자 예약·경로 A/B·취소 해제)는 그대로 동작했다.
  ③④ 등록 경로가 `conditionalPrice`(정규장 밖이면 null)를 그대로 써서 장외 등록은 `CONDITIONAL_PRICE_UNAVAILABLE`, 앱은 기준가가 없으면
  어떤 상황이든 같은 문구로 막았다.
- **기능 구현 의도:**
  - **매도 지정가는 자동 체결이 켜져 있을 때만 선택 가능.** `order-capabilities.limitOrder`의 `enabled && autoExecutionEnabled`를 게이트로 쓴다
    (매칭이 꺼지면 접수만 되고 체결되지 않으므로 「이용 불가」). 매도 가능 수량(보유−예약) 초과는 서버와 같은 이유로 미리 막고, 장외 시장가 안내는
    매도 지정가를 쓸 수 있을 때만 「지정가를 선택하면…」을 붙인다. 매수 지정가 노출·게이트는 바꾸지 않았다.
  - **비율(`OrderRatioControls` + 공용 `QuantityRatioSlider`, 계산은 `features/conditional/conditionalRatio.ts`):** 모두 내림이라 잔액·보유를 넘지 않는다.
    주식 매수 = 주문 가능 금액 ÷ (기준가 × (1+max(0.2%, 수수료))), 기준가는 지정가 발동이면 지정가격, 시장가 발동이면 신선한 현재가와 감시가격 중
    높은 값(현재가가 없으면 비율 끔·직접 입력 유지 — 장외에 전일 종가를 쓰지 않음). 암호화폐 매수는 기존 원금 계산(`buyAmountAtRatio`), 매도는 보유
    수량 기준(감시 중 무예약이므로 예약분 제외 아님; 발동 시 서버가 다시 계산). 입력값 → 비율 표시만 역산하고 서로 쓰지 않아 무한 갱신이 없다.
    기존 「보유 전량」 칩은 100%로 대체했다.
  - **감시 방향 3상태(`features/conditional/directionMode.ts`):** 정규장·암호화폐 = 기존 자동 결정(시세 없으면 「현재가를 확인할 수 없습니다. 시세가
    업데이트된 후 다시 시도해주세요.」 + 시세 다시 불러오기), 확정 휴장(`marketStatus=closed`) + 서버 `offSessionMarkets`에 그 시장 = 사용자가 이상/이하를
    고름(미선택 불가, 미리 선택 없음), 그 밖(`unknown`, 구버전 서버의 휴장) = 등록 제한과 원인 문구. 장이 열리면 고른 방향을 버리고 가격으로 다시 정한다.
  - **서버(`conditionalRegistrationReference`):** 잠금 뒤 DB 시각으로 세션 판정. 정규장·암호화폐는 기존(신선한 가격 + `*_ALREADY_MET`), 확정 휴장은
    가격 없이 저장(`registrationSnapshotId=null`, 방향은 보낸 그대로), 캘린더 불명은 `MARKET_CALENDAR_UNAVAILABLE`. 감시·발동 코드는 그대로라 장외에는
    평가하지 않고, 다음 정규장 세션 안·등록 이후 체결 증거만 쓰며 개장 갭은 첫 시세로 바로 충족된다. 손절가/익절가·선물·LOC는 범위 밖(손절/익절은
    휴장 중 계속 가격 필요). 응답에 `offSessionMarkets`(매도는 `condition.offSessionMarkets`)와 행별 `registeredOffSession` 추가.
- **설계·변경 파일:** backend `conditional/conditional-price.ts`·`conditional-buy.service.ts`·`conditional-sell.service.ts`·`conditional-markets.ts`,
  신규 `conditional-registration-reference.spec.ts`, PG 러너 `scripts/conditional-{buy,sell}-orders-integration.ts`(`offSessionRegistration`), 계약 2종·
  `policy-decisions.md`. frontend `orderMethods.ts`(`getLimitSellGate`), `OrderPanel.tsx`, `ConditionalBuyForm.tsx`, `SellIntentForm.tsx`, 신규
  `OrderRatioControls.tsx`·`TriggerDirectionChoice.tsx`·`directionMode.ts`·`conditionalRatio.ts`, DTO·결과 문구, 공지 「주문방식 및 체결 기준 안내」(10-18 개정),
  `lint:accounts:check` 범위에 새 컴포넌트 2개 추가, 브라우저 `orderMethodBrowser.cjs`·`tradingMocks.js`(`limitSell=enabled`, `offSession=1`).
- **검증:** backend typecheck·`lint:accounts:check`·conditional 단위(+5), PG(격리 PG16 UTC): 조건부 매수 37/37(KRX·US 장외 등록 시나리오 포함),
  조건부 매도 73/73, 지정가 관련 기존 스위트 4종(order-input-policy·reservation·matching·general-account) 통과. frontend typecheck·lint·진단 게이트,
  신규/갱신 테스트, 전체 `npm test`, RN-Web `orderMethodBrowser`(320~430 × 라이트/다크 × 글꼴 1/1.5/2배).
- **주의:** 프론트의 장외 방향 선택은 서버가 `offSessionMarkets`를 줄 때만 열린다 — 이 커밋의 백엔드가 배포되기 전 앱은 휴장 중 등록을 막는다.
  커밋은 `[skip render]`로 push했으므로 운영 반영은 별도 배포가 필요하다. Android/iOS 실기기 확인은 하지 않았다(RN-Web만).

## 2026-10-18 운영진 문의 답변 UI·문의 화면 갱신·문의 DB 통합 CI 편입

- **구현 목표:** 운영자·관리자가 앱(MY > 문의하기)에서 전체 문의를 보고 공식 답변을 등록하고, 사용자는 화면에 돌아오면 새 답변을 보며,
  문의 PostgreSQL 통합 테스트가 CI에서 자동 실행되게 한다. 시작 `main`=`origin/main`=`839c4002`(clean; 지시서 기준 `64b72d7a` 이후 2개
  커밋은 문의 코드와 무관 — 문의·운영자·CI 파일 diff 없음 확인). **새 API·테이블·migration 없음**, backend 제품 코드 무변경
  (통합 스크립트·jest 래퍼만). 커밋·push·배포·운영 DB 변경 없음.
- **원인 조사 결과(가설 4개 모두 코드로 확인):** ① 운영자 API 3개는 있었지만 frontend에 호출·화면이 전혀 없었다(역할은 관리자 진단에만 사용).
  ② 앱 QueryClient가 `refetchOnWindowFocus: false`·`staleTime: 5s`이고 InquiryScreen에 포커스 갱신이 없어, 화면이 마운트된 채 탭을
  오가거나 위에 다른 화면을 올렸다 돌아오면 다시 읽지 않았다(재진입 시 재마운트될 때만 읽음). ③ 답변은 수정 불가인데 확인 단계를 둘 UI가
  없었다. ④ `inquiries.integration.spec.ts`는 어느 CI job 목록에도 없고 `INQUIRIES_DB_INTEGRATION`도 설정되지 않아 항상 skip이었다.
- **기능 구현 의도:**
  - **역할 탭은 표시 게이트일 뿐, 권한은 서버.** `me.role`이 operator/admin일 때만 `내 문의 | 문의 관리` 탭이 생긴다(역할 미확인 = 탭 없음,
    운영자 조회 0건). 모든 조회·답변은 기존 `OperatorGuard`(요청마다 DB의 현재 역할·상태)를 그대로 지나므로 강등·정지 즉시 403이다. 403을
    받으면 화면 데이터와 작성 중 답변을 숨기고 `['inquiries','operator',<운영자 id>]` 캐시 전체를 지운 뒤 `me`를 다시 읽는다(역할이 user가
    되면 탭이 사라짐). 거부 상태는 그 화면에서 고정(enabled=false)해 지운 캐시를 즉시 다시 읽는 반복을 막고, `권한 다시 확인`으로만 재시도한다.
  - **계정 전환 격리:** 운영자 캐시 키에 운영자 id를 넣고(기존 `mine(userId)` 방식), 두 화면 본문을 `key={userId}`로 감싸 사용자가 바뀌면 폼·탭·
    작성 중 답변이 모두 새로 시작한다. 로그아웃은 기존대로 `queryClient.clear()` + 루트 reset. 답변 응답이 세션 종료 뒤 도착하면
    (`sessionOwnership` 세대 비교) 캐시에 쓰지 않는다.
  - **답변 1건·멱등성은 서버 정책을 그대로 사용.** 본문마다 키 1개(`inquiry_answer_<uuid>`), 전송은 동기 fence로 연타 1회. 201이고 저장된
    답변 본문이 보낸 본문과 같을 때만 답변 완료 → 해당 문의·모든 문의 목록을 서버에서 다시 읽는다. 결과 불명(무응답·타임아웃·5xx·검증 불가 본문)은
    본문·키를 유지(같은 본문 재전송 = replay)하고 문의를 다시 읽어, 실제로 저장됐다면 서버 데이터로 완료가 보인다. 4xx 거절은 키를 버린다.
    409는 문의를 다시 읽어 먼저 등록된 답변(`다른 운영진이 등록한 답변`)을 보여 주고 폼을 없앤다. 로컬 상태로 완료를 만드는 경로는 없다.
  - **확인은 새 모달 없이 인라인.** `답변 등록` → 같은 자리에 "이 답변을 등록할까요?"(제목 텍스트가 버튼 자리에 오므로 연타가 확인을 통과하지
    못함) + `등록하기`/`계속 작성`. 확인 중에는 입력이 잠기고, 취소는 본문을 유지한다. RN `Alert`는 웹에서 동작하지 않고 레이아웃 검증도 안 돼
    쓰지 않았다. 등록 전 폼에 "수정·삭제 불가, 사용자에게 공식 답변으로 그대로 보임"을 항상 표시.
  - **화면 갱신:** 내 문의 목록·문의 관리 목록은 `useFocusEffect`로 포커스마다 로드된 모든 페이지를 다시 읽고(첫 방문은 초기 조회에 합류,
    `cancelRefetch:false`), 카드 머리에 `새로고침` 버튼을 둔다. 재조회 실패 시 기존 행은 남기고 "이전에 불러온 내역" 안내만 붙인다. 폴링·WebSocket 없음.
- **설계·변경 파일:**
  - `frontend/src/features/inquiry/api.ts` — 운영자 DTO 검증(`toOperatorInquiry`: 명시적 status, 작성자 id/닉네임/상태, 답변자 id),
    `getOperatorInquiries`(필터 결과가 필터와 다르면 거부)/`getOperatorInquiry`/`answerInquiry`, `canManageInquiries`, `isOperatorAccessDenied`,
    `INQUIRY_ANSWER_LIMITS`, 화면 공용 표시 함수(글자 수·유형·시각·작성자) — InquiryScreen 로컬 함수를 옮김.
  - `frontend/src/screens/my/InquiryScreen.tsx` — 역할 탭(`SegmentedControl`), 사용자별 key 래퍼, 포커스 재조회·새로고침·재조회 실패 안내,
    역할 상실 시 운영자 캐시 제거. 내 문의 블록은 탭 분기 안으로 들여쓰기만 바뀜(`git diff -w`로 보면 로직 변경만 남음).
  - `frontend/src/screens/my/OperatorInquiryList.tsx`(신규) — 답변 대기(기본·오래된 순)/답변 완료/전체, 20건씩 `문의 더 보기`, 행 = 제목·
    상태 배지·유형·작성자·접수 시각, 403 처리.
  - `frontend/src/screens/my/InquiryAnswerScreen.tsx`(신규) — `MyStack`의 `InquiryAnswer`(`{ inquiryId }`, 제목 `문의 답변`): 원문·작성자·
    유형·시각·상태, 답변 폼·확인·전송·실패/충돌/403 처리, 답변 완료 읽기 전용. 오류는 `ErrorNotice`(원본 오류 유지 → 관리자 진단 패널).
  - `frontend/src/app/navigation/{types.ts,MyStack.tsx}`, `frontend/src/constants/queryKeys.ts`(`inquiries.operator/operatorList/operatorDetail`).
  - 테스트: `InquiryScreen.test.ts`(+8: 일반·역할 미확인 무탭/무조회, operator·admin 목록·정렬·작성자·페이지·필터·이동, 복귀 재조회, 잘못된 행 거부,
    403 숨김·캐시 제거·me 재조회·탭 제거, 계정 전환, 포커스 재조회, 새로고침·실패 유지), `InquiryAnswerScreen.test.ts`(신규 12).
    브라우저 `test/browser/inquiryAnswer{Browser.cjs,Fixture.jsx,Mocks.js}`에 운영자 시나리오(아래).
  - Backend: `scripts/inquiries-integration.ts`(+4 assertions: 운영자 토큰 발급 후 DB에서 강등 → 같은 토큰 목록 403 `OPERATOR_FORBIDDEN`·답변 403·
    행 0, 정지 → 상세 403 `USER_NOT_ACTIVE`; 운영자 상세의 작성자 필드가 id/nickname/status뿐), `inquiries.integration.spec.ts`(자식 프로세스가
    타임아웃·시그널·spawn 오류로 끝나면 그 사유를 메시지에 표시).
  - CI: `.github/workflows/ci.yml` 기존 `core-account-db-integration` job(같은 spawn 방식의 푸시 통합이 이미 있는 곳, `migrate deploy`·status·drift 뒤
    `--runInBand` 순차 실행)에 `INQUIRIES_DB_INTEGRATION: "1"`과 스펙 경로 1줄. 새 job 없음. 스크립트는 고유 tag 사용자만 만들고 끝에 지우며,
    금융 4개 테이블 행 수 불변을 검사한다.
  - 문서: `backend/docs/inquiries-contract.md` §5(앱 사용, curl 절차 유지)·§6(운영자 UI 계약), `operator-api-contract.md` 한 줄, 브라우저 README.
- **검증:** frontend typecheck·`lint:accounts:check`·diagnostic gate PASS, 문의 화면 17/17·답변 화면 12/12(돌연변이 4종 — 거절 키 재사용,
  409 재조회 제거, 로컬 상태로 완료 표시, 확인 생략 — 모두 실패로 잡힘), 전체 `npm run check` 결과는 최종 보고 참조. backend `typecheck`·
  diagnostic gate PASS, inquiries·operator guard·auth 단위 10 스위트 134건 PASS. 격리 PG16(`127.0.0.1:55433`, DB `trading_app_inquiry_test`,
  UTC)에서 `migrate deploy`·`status`·`migrate diff --exit-code` 0 후 CI와 같은 jest 명령으로 통합 PASS(57 assertions, 직접 실행 확인), guard를 일부러
  깨면 실패함을 확인 후 복구. RN-Web 브라우저 검사 216 레이아웃(320/375/430 × Light/Dark × 글꼴 1/2: 기존 72 + 운영자 탭·대기 목록·2페이지·답변 완료·
  빈 폼·2000자급 답변·확인 창·전송 중·420px 높이(키보드 대용)·응답 유실·등록 완료·읽기 전용) PASS, 운영자 행 배지 겹침 탐지 자체 검증 포함.
- **NOT_RUN / 한계:** 실기기(Android/iOS) 소프트 키보드·VoiceOver/TalkBack 낭독 순서는 NOT_RUN(웹 420px 높이로 대체 확인). 웹 Chrome은 textarea
  `maxlength`에서 줄바꿈을 2자로 세어 긴 초안이 2000자보다 조금 짧게 들어간다(네이티브는 코드 포인트 기준; 서버도 코드 포인트). GitHub Actions에서의
  실제 실행은 push 후 확인 필요(로컬은 CI와 같은 명령·환경 변수로 PASS).
- **주의:** 운영자 화면에서 문의를 여는 것 자체가 기존 정책대로 감사 로그(`operator.inquiry.get`)를 남긴다. 답변 수정·삭제·다중 댓글·알림은 여전히 없다
  (사용자는 문의하기 화면을 열거나 돌아오면 본다). 답변 탭 이탈 시 작성 중 답변은 보관하지 않는다(실패 시에는 화면에 그대로 유지).

## 2026-10-18 A차 통합 개선 (내 뱃지·미국주식 한글명/로고·계정 선택 설명·총자산 정렬·랭킹 수익률 색)

- **구현 목표:** MY `내 뱃지`(정산 완료 시즌별 최종 티어·순위·수익률 카드), 미국주식 한국어 이름과 종목 원형 로고, 계정 선택 화면 설명 문구,
  홈 총자산·티어 엠블럼 좌우 고정과 글자 크기 자동 축소, 랭킹 수익률 빨강/파랑 가독성. 시작 `main`=`origin/main`=`e7ab736d`(clean).
  **frontend만 변경**(backend·DB·API·migration 없음). 커밋·push·배포·운영 DB 변경 없음.
- **기능 구현 의도:**
  - **내 뱃지는 저장하지 않고 정산 결과를 읽는다.** 정산은 한 트랜잭션에서 final `SeasonRanking` 행, 참가자 `finalRank/finalTier`,
    `Season.status=settled`를 함께 쓰고, 운영자 결과 정정은 참가자 값과 final 행 순위를 함께 고친다. 그래서 별도 성적 테이블을 만들면
    오히려 "정정 후 불일치·중복 생성·재시도 멱등성"을 새로 관리해야 한다. `GET /records/me/seasons?seasonStatus=settled`(기존 API·필터)를
    그대로 읽고 `finalRank`·`finalTier`가 확정된 시즌만 카드로 만든다(`features/record/seasonBadges.ts`). 수익률·자산은 같은 응답의
    `latestReturnRate/latestTotalAssetKrw`이며, final 행이 있으면 그것이 우선이라는 계약은 backend `records.service.spec`
    ("final ranking row wins over the daily snapshot")가 이미 고정한다. 미정산(ended 포함)·미자격(`finalQualified=false`)·제외 참가자는
    카드가 없고, 순위·티어를 만들어 내지 않는다. 카드는 랭킹 탭 내 순위 카드와 같은 컴포넌트(`screens/ranking/StandingCard.tsx`)다.
    **보상과 분리:** 뱃지는 기록 UI이고, 기존 보상 화면(`Reward`)은 그대로 두어 제목만 `보상 지급 내역`으로 바꾸고 내 뱃지 하단 링크·홈
    `보상 확인`에서 연다. `REWARD_POLICY_GATE_CLOSED`·관리자 보상은 손대지 않았다.
  - **한국어 이름은 표시 계층 표 1개.** `utils/usStockKoreanNames.ts`(98개, 네이버 증권이 보여 주는 한국어 종목명을 2026-10-18에 심볼+거래소로
    조회해 거래소가 우리 market과 모두 일치한 것만; 번역·추정 없음, 한글이 없는 AT&T·KLA와 상장폐지 WBD는 영문 유지). 키는 backend의
    unique 키와 같은 `market:symbol`이라 다른 시장의 같은 심볼에 붙지 않는다. `getAssetNameDisplay`가 이 표를 보므로 마켓·보유·주문 등
    모든 화면이 같은 규칙을 쓰고(`Asset.name`은 그대로), 마켓 행은 둘째 줄에 `(Apple Inc.) · AAPL`을 둔다. **검색:** 서버는 영문명·심볼만
    검색하므로, 한글이 들어간 검색어가 표와 맞으면 미국 종목 전체 목록(같은 정렬, 1회 조회, 30초 캐시)에서 market+symbol로 찾아 첫 페이지
    앞에 붙인다(`features/market/koreanNameSearch.ts`, `useMarketAssetSearch`). 영문·심볼 검색 경로는 바뀌지 않았다.
  - **로고는 확인된 것만.** 원형 40dp 고정, 로고가 원을 넘거나 잘리지 않게 원격 로고는 원에 내접하는 28dp 상자에 비율 유지(contain),
    없거나 로드 실패면 표시 이름 첫 글자(`features/market/AssetLogo.tsx`, 해석은 `assetLogoSource.ts`). 승인 없이 쓸 수 있는 출처는
    CC0 `cryptocurrency-icons@0.18.1`뿐이라 우리 Spot 종목과 심볼·프로젝트명이 일치하고 그림을 눈으로 확인한 24개만 번들했다(CRV는 그림이
    공식 마크와 달라 제외, `src/assets/crypto-logos/README.md`). 암호화폐 티커는 토큰 간 중복이 있어 원격 조회를 하지 않는다. 주식 로고는
    Logo.dev 공개 키(`EXPO_PUBLIC_LOGO_DEV_KEY`)가 설정될 때만 미국=티커(BRK.B=ISIN), 국내=보통주 ISIN으로 요청하고(`fallback=404`),
    키가 없으면 요청 자체가 없다. 무료 플랜 상업적 사용 시 필요한 출처 표기는 키가 있을 때만 설정 > 앱 정보에 나온다.
  - **총자산은 고정 폭 칸에서 글자를 줄인다.** 엠블럼은 항상 총자산 오른쪽에 두고, 총자산 칸 = 행 − 12 − 엠블럼 폭(금액과 무관). 기준 36에서
    측정 폭으로 크기를 정하되(`screens/home/heroTotalFit.ts`), 렌더러가 글자 폭을 글자마다 반올림해 선형이 아니므로(RN-Web 실측 36→232dp,
    33.5→220dp) 글자당 0.5dp를 더 비우고, 그래도 두 줄이 되면 0.5씩 줄이는 백스톱을 둔다. 줄임표·자르기는 없고 최소 18(라벨 크기). 엠블럼
    옆에서 18도 안 될 때(좁은 화면의 큰 글꼴, 예: 360dp·1.3배·Diamond, 2배 대부분)만 엠블럼이 기존 하단 위치로 간다. 기본 글꼴에서는
    320–430dp·6개 티어·10자리 금액까지 항상 옆에 있다. 줄 높이는 고정이라 금액이 바뀌어도 높이가 흔들리지 않는다.
  - **랭킹 수익률은 방향색 칩.** 티어 아트 위 수익률을 아트 명도에 맞춰 70% 검정/55% 흰색으로 섞던 보정 때문에 빨강·파랑이 탁하거나 파스텔로
    보였다. 이제 상승/하락은 자기 방향 표면(`financial.riseSurface/fallSurface`, 기존 buy/sell 표면과 같은 값, 4.5:1 이상 테스트됨) 위에
    원래 방향색으로 쓴다(사용자 금융 색상 설정 그대로). 목록 수익률은 굵게(700). 0%로 반올림되는 값(예: 0.001%)도 중립색이다
    (`getRecordFinancialDisplay`).
  - **계정 선택 설명:** 초보/일반/시즌 제목 바로 아래 지정 문구, 기존 초보 문구 삭제. 생성·선택은 여전히 각 카드의 명시적 버튼만.
- **설계·변경:** 새 라우트 `Badges`(MyStack, 제목 `내 뱃지`), MY 메뉴 `내 뱃지`(`my-badge-menu`), `record.seasonBadges`·
  `market.koreanNameIndex` 쿼리 키, `getMySeasonRecords({ seasonStatus })`. `test/ledgerTestHarness.cjs`의 `withNativeDefaults`가 `Image`를
  기본 호스트로 채운다(최소 RN mock을 쓰는 화면 테스트가 행 로고에서 깨지지 않게). 같은 폴더에 대소문자만 다른 파일명은 피한다
  (`AssetLogo.tsx`와 `assetLogo.ts`가 대소문자 무시 해석기에서 자기 자신으로 풀린 것을 확인해 `assetLogoSource.ts`로 이름을 바꿨다).
- **검증:** frontend `typecheck`·`lint:accounts:check`·`lint:guides:check` PASS, 전체 단위 테스트 2,980건/343 스위트 통과(실패 0; 신규:
  뱃지 매핑 5·화면 5, 한글명 3·검색 통합 4·병합 3, 로고 6·원격 1·행 3, 총자산 맞춤 8, 계정 선택 설명 1 등; 기존 고정 테스트 중 예전 정책을
  고정하던 랭킹 아트 색·홈 엠블럼 줄바꿈 소스 가드는 새 정책으로 같은 강도 이상 갱신). backend 코드 무변경, 근거 계약 확인용
  `records.service.spec` 54건 통과. RN-Web 브라우저(스크래치 픽스처, 실제 컴포넌트): 총자산 6티어×5금액×320/360/390/430×글꼴 1/1.3/2×
  Light/Dark·마켓 행·뱃지 카드 768페이지(겹침·잘림·화면 밖 글자 0, 기본 글꼴 10자리까지 엠블럼 옆·한 줄, 1.3배까지 한 줄, 뱃지 칩 대비 ≥4.5:1),
  기존 `test/browser/rankingTierBrowser.cjs`(320/390 × 1/2배, 두 팔레트) 224 레이아웃/896행 PASS, 내 순위 글자 대비 최저 4.81:1.
  `mainTabHeadersBrowser.cjs`는 헤더 목록만 갱신, 실행하지 않음(rootTabs 픽스처 기존 이슈).
- **NOT_RUN / BLOCKED:** Android/iOS 실기기·에뮬레이터 확인 NOT_RUN(웹 렌더러로만 레이아웃 측정). Logo.dev 실제 응답(국내 ISIN 지원 범위
  포함)은 키가 없어 BLOCKED(사용자 가입·약관 동의 필요).
- **주의:** 국내주식도 `Asset.name`이 영문이라 영문으로 보인다(이번 범위 밖). 내 뱃지는 레코드 API 한 페이지 100건씩 모두 읽는다.
  B차의 선물 종목 카드 크기·미국주식 종가 날짜 제거는 같은 `MarketAssetRow`를 건드린다.

---

## 2026-10-17 문의 답변 기능·푸시 알림 보완 (주문 실패 이동·권한 재요청·전면 강제청산 안내)

- **구현 목표:** 운영자·관리자가 문의를 조회하고 공식 답변 1건을 등록하며, 사용자는 MY > 문의하기에서 처리 상태와 답변을 본다.
  주문 실패·만료 알림은 실제 실패 행과 사유로 이동하고, 최초 권한 요청 실패가 이후 요청을 막지 않으며, 앱 전면 실행 중 선물 강제청산을
  알아차릴 수 있게 한다. 시작 `main`=`origin/main`=`2e0a60ae`(작업 트리 clean). 커밋·push·배포·운영 DB 변경 없음.
  계약: [backend/docs/inquiries-contract.md](backend/docs/inquiries-contract.md),
  [backend/docs/push-notifications-contract.md](backend/docs/push-notifications-contract.md) §2.3a·§7·§8, QA: [frontend/docs/push-notifications-qa.md](frontend/docs/push-notifications-qa.md) C5·D6–D8·F.
- **기능 구현 의도:**
  - **답변은 별도 행 1개, 문의 행은 불변.** `inquiry_answers.inquiry_id` UNIQUE가 "문의 1건 = 공식 답변 1건"을 DB에서 보장한다. 두 운영자의
    동시 답변·응답 유실 후 재시도는 삽입 경쟁(P2002)으로 하나만 커밋되고, 같은 운영자·같은 키·같은 본문만 replay, 나머지는 409다. 문의 행을
    UPDATE하지 않으므로 원문·접수 시각·멱등키가 구조적으로 보존된다. 상태 컬럼을 두지 않고 답변 행 존재로 파생해 "완료 표시와 답변 불일치"가
    생길 수 없다. **이후 변경 시:** 답변 수정/철회를 넣으려면 덮어쓰지 말고 새 이력 테이블로 추가하고, 사용자 응답에 운영자 id를 넣지 않는다.
  - **답변 저장과 성공 감사는 한 트랜잭션.** 감사 기록이 실패하면 답변도 없다(사용자에게 "답변 대기"로 남는다). 실패·충돌·replay는 별도 action으로
    구분하고 본문은 절대 감사에 쓰지 않는다(길이만). 운영자 읽기도 개인정보 열람이라 기존 admin 사용자 조회처럼 감사한다.
  - **실패 알림은 실패 행 자체로 이동.** 체결이 없는 실패를 체결 기록으로 보내면 사용자는 아무것도 찾지 못한다. payload에 `failureKind/failureId`
    (= 기존 source key)를 실어 같은 행을 가리키게 하고, 읽기 전용 조회(`GET /trading-accounts/:accountId/order-failures/:kind/:id`)는 푸시가
    "실패"를 정의하는 notifications 모듈에 두어 정의가 한곳에 있다(LOC unfilled/expired, 그 외 failed만 `final`). 계정+소유자 조건으로만 읽고,
    남의 행·다른 계정·사라진 행은 모두 같은 404다. 금융 모듈은 한 줄도 바꾸지 않았다. **이후 변경 시:** 새 실패 소스를 추가하면 push-sources와
    order-failures 두 곳의 kind 목록·final 조건을 함께 바꾼다.
  - **전면 강제청산 안내는 새 인프라 없이 기존 두 경로를 잇는다.** 전면 수신 푸시(확정 청산 행에서만 생성)를 기존 체결 배너 큐에 넘겨 배너가
    겹치지 않고, `liquidationId`로 같은 이벤트를 한 번만 보인다. 폴링·WebSocket은 추가하지 않았다(푸시가 꺼져 있으면 전면 안내도 없다 — 한계로 문서화).
  - **권한 표시는 "결정이 있었을 때만 요청한 것으로".** 요청 전 표시(중간 크래시 대비)는 유지하되, 요청이 throw하거나 "미결정"으로 끝나면 표시를
    지워 다음 실행에서 OS 상태를 다시 읽고 묻는다. 허용·거부는 그대로 존중한다.
- **설계·변경:**
  - Backend: 추가형 migration `20261017180000_add_inquiry_answers`(새 테이블 1, 비공백 CHECK, FK RESTRICT; 기존 행·인덱스 무변경),
    `OperatorInquiriesService`/`OperatorInquiriesController`(`/api/v1/operator/inquiries`, `OperatorGuard`), 사용자 응답에 `status`·`answer`,
    `OrderFailuresService`/`OrderFailuresController`, push payload `failureKind/failureId/liquidationId`, 공개 오류 문구 6개.
  - Frontend: 문의 내역 전체 페이지(20건씩 "이전 문의 더 보기", 사용자 id 포함 키), 행을 펼쳐 원문·답변(답변 대기 시 안내만), 상태 배지는 제목 아래
    메타 줄(320dp·2배 글꼴에서도 제목 폭 유지). 루트 `OrderFailure` 화면(저장된 상태·사유·결과·종료 시각, LOC는 거래 내역 링크).
    `pushIntent`(order_failure 별도 intent, ids 없으면 이동 안 함), `PushNotificationsHost`(OrderFailure 이동, 전면 청산 → `fillEvents`),
    `OrderFillNotifier`/`fillTracker`(청산 배너 → 선물 강제청산 기록), `pushPermission`(`clearRequested`), `features/inquiry` 린트 게이트 편입,
    `.gitignore`에 FCM 서비스 계정 키·APNs 키 패턴.
- **검증:** backend 전체 단위 342 스위트·5,544건 통과(실패 0, opt-in DB 82 스위트 skip), typecheck·변경 파일 eslint(스크립트의 기존 supertest any 패턴 제외)·
  prettier·diagnostic gate PASS. 격리 PG16에서 문의 HTTP+DB 통합 53 assertions(권한 401/403/USER_NOT_ACTIVE, 운영자 vs 관리자 동시 답변 1건,
  재시도 3중 replay, 같은 키 다른 본문 409, 감사 실패 롤백, 원문 행 불변, 감사에 본문 없음, 23건 2페이지 경계, 금융 행 불변, 마이그레이션 전 문의 보존),
  푸시 통합 49 assertions(실패 탭 조회 owner-only·다른 계정 404·retrying은 final 아님·liquidationId). HEAD 스키마 DB에 기존 문의를 넣고
  `migrate deploy` → 행 보존·답변 없음, `migrate diff` 빈 결과. frontend typecheck·`lint:accounts:check`·diagnostic gate PASS, 단위 테스트 신규
  (문의 9, 실패 화면 6, 실패 모델 3, 권한 12, 호스트·배너 36 등) 및 전체 실행(결과는 아래 보고 참조). RN-Web 브라우저 검사
  `test/browser/inquiryAnswerBrowser.cjs` 72 레이아웃(320/375/430 × Light/Dark × 글꼴 1/2, 탐지기 자체 검증 포함) 통과.
- **NOT_RUN / BLOCKED:** 실기기 푸시 수신·권한 프롬프트·키보드 가림(웹에는 소프트 키보드 없음)·Android/iOS 네이티브 빌드는 NOT_RUN.
  FCM(`google-services.json` + gradle 플러그인 + EAS FCM V1 키), 알림 아이콘 에셋, iOS bundle id·APNs는 사용자 작업이 필요해 BLOCKED
  (QA 문서 F 표). 운영 푸시·운영 DB migration·배포는 하지 않았다.
- **주의:** 기존 7종 알림 설정은 그대로이며 문의 답변 알림은 없다(앱을 다시 열면 보인다). 이 변경 이전에 만들어진 order_failure outbox 행에는 ids가
  없어 탭해도 열리지 않는다(워커가 켜진 적이 없어 실제 발송분은 없음). 문의·푸시 DB 통합 스위트는 CI에 편입되어 있지 않다(권고). → 이후 둘 다 CI `core-account-db-integration`에 편입(푸시 `56c72584`, 문의 2026-10-18).

---

## 2026-10-17 푸시 알림 7종 (Expo Push, 기본 OFF, 실기기 미검증)

- **구현 목표:** 거래 체결·선물 강제청산·주문 실패/만료·친구 요청·주요 공지·시즌 최종 순위/등급 확정·시즌 종료 24시간 전 알림을
  Android/iOS 푸시로 보내고, 설정에서 종류별로 켜고 끈다. 시작 `main`=`96c1d031`. 커밋·push·배포·운영 DB 변경 없음.
  계약·런북: [backend/docs/push-notifications-contract.md](backend/docs/push-notifications-contract.md), 기기 QA: [frontend/docs/push-notifications-qa.md](frontend/docs/push-notifications-qa.md).
- **기능 구현 의도:**
  - **확정 이벤트만 근거로 쓴다.** 알림은 이미 커밋된 최종 행(`orders.status=executed`, `futures_executions`, `futures_liquidations`,
    `failed`/`unfilled`/`expired` 행, `pending` 친구 요청, 발행된 공지, `settled` 시즌)에서만 만든다. 접수·조건 충족·재시도·잠정 순위는
    결과가 아니고, 커밋 전에 알리면 롤백된 거래를 알릴 수 있기 때문이다. 현물 체결은 두 writer, 선물 체결은 한 writer로만 생기고 청산·시즌 종료는
    별도 테이블이라 이 구분이 데이터로 보장된다.
  - **금융 트랜잭션과 푸시 전송을 분리한다.** 금융 코드는 한 줄도 바꾸지 않았다. 별도 worker(Ops lease)가 트랜잭션이 찍은 시각으로 커밋된 행을
    읽어 outbox(`push_notifications`, (user,type,source) 유일)에 넣고 Expo로 보낸다. 푸시 장애·지연이 체결을 실패시키거나 늦추지 않고,
    외부 I/O가 금융 락 안에 들어가지 않으며, 재시작·중복 실행은 DB 유일키가 막는다.
  - **권한 요청(로그인 전)과 토큰 등록(로그인 후)을 나눈다.** 권한은 기기의 것이라 최초 실행 시 한 번 묻고, 토큰은 사용자 것이라 로그인·세션 복원
    뒤에만 서버에 묶는다. 로그아웃·만료·권한 해제·재설치 때는 토큰 소지 증명(비인증 release)으로 풀 수 있어, 오프라인 로그아웃 뒤에도 다음 실행에서
    이전 사용자의 알림이 이 기기로 오지 않게 한다.
- **설계:**
  - 백엔드 `src/notifications`: 소스 스캔(커서 + 2분 lookback, 활성화 이전 이벤트 미발송) → claim(`SKIP LOCKED` + 2분 lease) →
    발송 직전 재확인(만료·소스 무효·사용자 비활성·설정 OFF·기기 없음) → Expo 100건 단위 → ticket/receipt(15분 후) → 30일 보존.
    재시도는 네트워크·429·5xx·MessageRateExceeded만(30초/2분/10분, 4회). DeviceNotRegistered는 기기 삭제.
  - 시즌 종료 이후 자동 정리(시즌 종료로 만료된 LOC 등)와 사용자 취소는 실패로 알리지 않는다. 선물 지정가 진입은 실패·만료 상태가 없다.
  - 주요 공지: 운영자 draft → `confirm: true` 발행(1회, 감사 로그) → 철회 가능. 앱 공지 목록에 "중요"로 합쳐 보이고 푸시 탭으로 열린다.
  - 앱: 루트 옆 `PushNotificationsHost`(권한·등록·탭), 설정 7개 스위치(서버 저장, 실패 시 원복), 거래 내역 `market/futuresView`·친구 `tab` 파라미터.
    전면 실행 중에는 OS 배너 없이 데이터만 갱신한다. 탭은 로그인·모드 선택 뒤, 받는 사용자 본인·본인 계정일 때만 연다.
  - 마이그레이션 2개: `20261017120000_add_push_notifications`(새 테이블 6, enum 5, Ops job 1)와
    `20261017120100_add_push_scan_indexes`(`orders/futures_executions.executed_at` 인덱스, `CONCURRENTLY` — 배포 중 주문 쓰기를 막지 않음).
- **검증:** backend 단위 340 스위트·5,507건 통과(실패 0, opt-in DB/실연동 82 스위트 skip, 신규 9 스위트 포함), typecheck·신규 파일 eslint·
  diagnostic gate PASS. PostgreSQL 16 통합 43 assertions(양·음성 이벤트, 동시 스캔/claim 중복 없음, 사용자·기기 격리, 소유권 이전, 설정 OFF,
  재시도, 발송 중 기기 해제, receipt, 보존, CHECK, 금융 행 불변) — CI core-account 목록에 추가. 마이그레이션 적용 후 schema drift 없음.
  frontend `npm run check` 2,917/2,917(lint 2종·typecheck 포함), diagnostic gate·web export·Android JS export PASS.
- **리뷰(자체 + 독립 리뷰어)로 고친 결함:**
  - 한 페이지(500)를 넘는 이벤트가 lookback 안에 몰리면 스캔이 첫 페이지만 반복해 멈춤 → (시각,id) keyset + `resume_id` 재개.
    재개 지점은 스캔 30초 이전 행으로 잡아 늦게 커밋된 행도 다시 읽는다.
  - 발송 중 기기 해제(로그아웃) 시 delivery insert가 FK로 실패해 결과 기록이 안 되고 lease 후 전체 재발송 → 결과를 먼저 기록,
    delivery는 사라진 기기 링크만 비움(실DB 회귀 테스트).
  - 요청 직전 기기 소유권 재확인, 다른 Expo 프로젝트 토큰 하나가 요청 전체를 거절시키면 개별 재발송, 알림 단위 패킹,
    lease 절반 시간 예산, 체결·청산 등을 공지 fan-out보다 먼저 claim(배치 1,000).
  - 최종 결과: 14일 이내 종료 시즌만 읽고 해당 outbox 행은 보존 삭제 대상에서 제외(정산 재실행 시 중복 방지).
  - 앱: 공지 목록이 오래된 캐시면 한 번 다시 읽은 뒤에만 "찾을 수 없음", 같은 화면 재탭도 `pushAt`으로 해당 보기 재선택.
  - 공지 생성 실패도 감사 로그, Ops 실행 기록은 분당 1회.
- **NOT_RUN / 출시 전 필수:** 실기기 수신·탭·전면 억제(QA 문서 A–E 전부), FCM v1 자격 증명·`google-services.json`(실제 빌드 패키지
  `com.leagueoftrading`), iOS bundle id·APNs 키, 새 EAS 빌드, Android 단색 알림 아이콘, 운영 DRY_RUN 검증.
- **결정 대기:** 전면 실행 중 선물 체결·청산을 앱 내 배너로도 보일지(현재는 데이터 갱신만), 조건주문 실패 탭의 목적지(현재 거래 내역).

## 2026-10-17 미국주식 100·국내주식 70 확대, 중앙 시세·캔들 수집 전환 (코드·테스트·런북, 운영 미적용)

- **구현 목표:** 기존 40종목을 그대로 두고 미국 75·국내 55를 더해 미국 100·국내 70이 기존 시세·차트·주문 경로를 똑같이 쓰게 한다.
  시작 `main`=`9c1307e5`. 커밋·push·배포·운영 DB·환경변수 변경 없음. 보고서:
  [docs/investigations/2026-10-17-stock-expansion-us100-kr70/report.md](docs/investigations/2026-10-17-stock-expansion-us100-kr70/report.md).
- **시작 시 발견:** 운영 env에 `KOSCOM_CENTRAL_CANDLES_ENABLED=true`가 이미 있어 `9c1307e5` 수동 배포 2회가 부팅 실패
  (`KrxCentralCandlesConfigError`, 코호트 없음). 이 변경의 코호트 등록이 해소한다. live는 `f9cd0813`.
- **선정(2026-01-02 ~ 10-16 누적 거래대금):**
  - 국내: 실제 KRX 거래대금 합계(KIS 시장코드 J, NXT 제외). 70 = KOSPI 54·KOSDAQ 16 → 가격 요청 4개/주기.
  - 미국: Σ(종가 × 통합 거래량) **추정치**(공개 자료에 거래소 집계 체결대금이 없음). 보통주·직접 상장 보통주식만, ADR 제외.
  - 기능 구현 의도: 순위를 한 측정 기준으로 고정하고, 추정치는 추정으로 표시한다. 예비 후보는 하루 거래대금 순위였고 확정에 쓰지 않았다.
- **설계(스키마·마이그레이션·새 스케줄러 없음):**
  - 종목: `kis-fixed-asset-universe.ts` = `FIRST_PHASE_UNIVERSE`(40, 그대로) + `EXPANSION_2026_10_17`(130). 시드·Tiingo 기본 목록이 따라간다.
    `listedOn`은 576세션 창 안 상장 종목만(점검이 상장 전 구간을 결함으로 세지 않게).
  - KIS 기본 목록은 1차 40으로 고정. 기능 구현 의도: KIS 감시 목록 41 한도 검사가 모든 공급자 설정 읽기에서 돌기 때문에, 미국 100이 기본값이 되면
    Binance·FX 설정까지 예외로 실패한다(숨은 결함, 수정).
  - KOSCOM: 기본값 5000ms·호가 수집 false(정책·70종목 예산). 코호트 2개(기존 15·신규 55, A = 2026-10-19 00:00 KST). 배포가 10-19 09:00 KST보다
    늦으면 배포 전에 A를 옮긴다.
  - Tiingo: 유동성 소켓 기본 false, 정식 REST 자체 제한 기본 300/분·12,000/시간. 기능 구현 의도: 입장 거절이 즉시 실패라 분당 한도가 sync 한 번(300회)보다
    작으면 뒤쪽 종목이 매번 실패한다.
  - 과거 캔들: 미국 4h 96세션은 저장 5m에서만 합성되므로 5m를 97세션 이상(약 150일) 백필 → `candle:long-backfill --market us --sessions 97` → 5m는
    45일 보존이 정리. 보존 기간은 늘리지 않는다. 국내 5m 계열은 KOSCOM 1분이 당일 전용이라 A부터 채워진다(4h·1d는 백필).
  - 점검: `scripts/stock-chart-history-audit.ts`(읽기 전용, 6개 차트 창 × 170종목, `complete`/`limited_by_listing`/
    `limited_by_collection_start`/`limited_by_provider`/`incomplete`). 공급자 한계는 smoke로 잰 값을 줄 때만 인정한다.
  - smoke: `smoke:tiingo-official`이 96번째 세션 5m·576번째 세션 EOD 깊이를 보고, 5m가 없으면 한 종목을 이분 탐색한다.
- **결정 대기:** ① ASML(NY Registry Shares) 포함 여부 — 포함하면 PEP 대신 신규 #18. ② WBD 상장폐지(2026-10-06 Form 25-NSE) — 유지(거래 가능 99)
  또는 비활성화 + ABT(#76) 추가. 지금은 지침대로 유지.
- **운영 적용(승인 필요):** 배포 전 `TIINGO_REST_REQUESTS_PER_MINUTE`/`_PER_HOUR`(120/3000) 제거, `TIINGO_WS_LIQUIDITY_ENABLED=false` → push →
  시드(create 130) → 미국·국내 이력 백필 → 점검 → `SCHEDULER_MARKET_CANDLE_RETENTION_ENABLED=true`. 순서·명령은 보고서 §6.
- **지켜야 할 정책:** 차트 표시 기간 불변, 보간·가짜 OHLCV 없음, 사용자 요청이 공급자를 부르지 않음, 주문·체결·원장 산식 불변,
  `CANDLE_LIVE_STREAMING_ENABLED=false` 유지(켜면 KOSCOM 1분 조회가 더해져 70종목에서 일 한도 초과).
- **검증:** 백엔드 단위 331 스위트·5,410건 통과, typecheck PASS, 부하 하네스 110, 시드 로컬 PostgreSQL(create 130·재실행 0, 1차 ID 불변),
  주문 회귀 로컬 PostgreSQL 5/6(1회 미분류 실패, 이후 4회 PASS), KOSCOM 모의 L1 5초 PASS, 이력 점검 CLI 로컬 실행.
- **NOT_RUN / BLOCKED:** Tiingo 실토큰 검증(구독·과거 5m 깊이 — 96세션 = 2026-06-01, 통합 제품 출시는 2026-07-07), 운영 DB 이력 점검(읽기 거부),
  운영 백필·배포, 프런트엔드(변경 없음).

## 2026-10-17 Tiingo 미국주식 정식 공급자·미국 LOC BUY/SELL (코드·테스트·운영 준비, 운영 미적용)

- **구현 목표:** 고정 미국 25종목의 금융 가격·캔들·등락률 원천을 Tiingo로 바꿀 수 있게 하고, 미국 LOC 매수·매도를 국내 LOC 엔진 그대로 연다.
  Tiingo 종가 증거는 EOD 원시 `close`이고, 21:10 ET 이후 5분 간격으로 같은 값을 두 번 확인해야 final, 23:00 ET에 만료한다.
  조건주문·손절가/익절가와 앱 화면도 서버 capability로 연결한다. 운영 배포·환경변수·DB는 건드리지 않았다(별도 승인).
- 시작 `main`=`a36aa524`(직전 스포트라이트 커밋). 커밋·push·배포 없음, 기본값은 모두 꺼짐.
- **기존 문제:**
  - Tiingo는 메모리 전용 체험(AAPL)이라 금융 원천이 될 수 없었다.
  - 미국 LOC·조건주문은 서버 거부와 앱의 `준비 중` 고정으로 막혀 있었다. LOC 증거 원천은 KOSCOM 하나였다.
  - 미국 캔들은 KIS 직접 조회·KIS 저장이었고, 미국 2024 달력이 없어 576세션 일봉을 쓸 수 없었다. 미국 등락률은 `null`이었다.
- **설계(구조·스키마 변경 없음, migration 없음):**
  - ① 정식 모드는 Redis lease를 가진 한 서버가 WS 참조가격을 받는다. 정규장 tick을 5초마다 `tiingo_us_reference_price`로 저장·전파한다
    (체험 표시값 `tiingo_equity_reference_price`와 이름 분리).
  - ② `US_STOCK_PRICE_PROVIDER=kis|tiingo` 한 값으로 표시·견적·체결·평가·정산·조건 감시·캔들·등락률을 함께 바꾼다.
    KIS·admin_manual 대체는 없다.
  - ③ LOC는 기존 엔진을 그대로 쓴다. 바뀐 것: 시장별 증거 원천 라우터, 뉴욕 시각 정책, 미국 BUY/SELL 플래그, 체결 직전 USD/KRW 준비,
    final 후 6–72시간 1회 재조회(정정은 진단만).
  - ④ 캔들:
    - 수집: sync `tiingo_us` feed(5m intraday, 1d EOD 원시, 1w 합성).
    - 제공: DB 전용. 현재 공급자 행·coverage만 읽는다.
    - 그 밖: 4h는 저장 5m에서 합성(long sync `us`), 진행 중 일봉은 저장 5m로 만든다. KIS 미국 live candle은 이 모드에서 비활성.
  - ⑤ 앱: 주문방식·손절가/익절가·보유 카드가 서버 `markets`의 `US`로 열린다. 공지·오류 문구를 고쳤고, 미국 차트를 세션 창으로 바꿨다.
    체험 차트 표시는 `persisted:false`일 때만 한다.
- **전체 diff 리뷰 반영(3개 영역 독립 검토 뒤 수정):**
  - 공급자 공존:
    - 공용 가격 후보 조회는 최신 10행에 자격 원천이 없으면 원천별 최근 15분 1행을 보충한다.
    - 지정가 Path B는 현재 공급자 5m만 쓴다.
    - 캔들 sync의 증분 시작점과 이어받기는 현재 공급자 행·체크포인트만 본다.
  - Tiingo writer:
    - 장외 REST 보충을 없앴다. 시간당 예산을 다 써 밤 LOC 종가 조회를 막을 수 있었다.
    - 같은 종목 쓰기를 직렬화하고, 재시작 확인 조회를 그 tick 이후 행으로 제한했다.
  - 캔들 표시:
    - 진행 중 미국 일봉은 저장된 앞부분으로 만든다. 10분 sync 사이에 사라지던 문제를 고쳤다.
    - 장기 백필 CLI는 `--market us`에 `tiingo`가 없으면 종료 코드 2로 멈춘다.
  - LOC:
    - `LOC_US_CLOSE_EVIDENCE_EARLIEST_ET`의 코드 하한을 21:10으로 올렸다.
    - final 뒤 재조회는 정산 cycle당 10초 안에서, 아직 안 한 행만 조회한다.
  - 앱:
    - 미국 대기 지정가 매수의 손절/익절 버튼을 서버 `US` 목록 기준으로 연다. 기존 계획은 롤백 뒤에도 보인다.
    - 미국 LOC 시각에 미국 현지/한국시간 표기를 붙이고, 공지 날짜를 2026-10-17로 바꿨다.
    - 미국만 보유한 경우 불필요한 4초 폴링을 멈춘다.
  - 런북:
    - 캔들 백필은 전환 직후, 미국 정규장 밖에서 한다. 전환 전 백필은 KIS 모드 차트를 비운다.
    - 앱은 백엔드 배포 뒤에 낸다. 체험 REST 예산 값은 지운다.
    - 미국 LOC는 국내 LOC가 켜진 뒤 켠다.
    - 롤백은 1d·1w repair로 한다. 과거 5m는 KIS로 복구할 수 없다.
- **미해결 제품 결정:**
  - 미국 LOC는 장 마감 뒤에도 final 전까지 취소할 수 있다. 기존 LOC 정책을 유지했지만, 5시간 넘는 시간외 정보를 보고 고를 수 있다.
  - 시즌 종료가 16:00–21:10 ET 사이이면 체결할 수 없다. 현재 주간 시즌에서는 생기지 않는다.
- **지켜야 할 정책:**
  - LOC는 해당 NY 거래일 원시 종가만 쓰고, 다른 공급자 증거는 섞지 않는다.
  - 국내 LOC의 정책·플래그·시각은 그대로다. 미국 LOC 플래그는 `US_STOCK_PRICE_PROVIDER=tiingo`가 필요하다(시작 검증).
  - 가격 원래 시각을 앞당기지 않는다. heartbeat는 연결 생존일 뿐이다. 기업행위 자동 조정은 없다(분할은 진단 로그).
- **검증(최종 트리):**
  - 단위·정적 검사:
    - backend jest 5,390 통과(실패 0). DB 통합 suite 80개는 env gate로 skip.
    - frontend `npm run check` 2,840 통과(lint 경고 0, typecheck 포함).
    - build·typecheck·diagnostic gate PASS. 변경 파일 eslint는 HEAD보다 새 문제가 없다.
  - PostgreSQL 통합:
    - 미국 LOC 26: 신규, CI 편입, Tiingo 모드 미국 시장가 BUY/SELL 포함.
    - 국내 LOC 31, 지정가 매칭(Path A/B) 13.
    - 조건 SELL 72, 조건 BUY 35, 독립 TP/SL 18: 각각 미국 Tiingo 시나리오 1개 포함.
    - candle fixture smoke 25/25, candle sync DB smoke 1/1.
  - 운영 확인 간격 300초 재현: 미국 LOC 전체 창 BUY·SELL 두 시나리오 PASS(1,888초).
  - 브라우저 `orderMethodBrowser.cjs`: 리뷰 전 전체 432화면, 최종 quick 36화면, 모두 문제 0.
- **NOT_RUN / 남은 제한:**
  - 실제 Tiingo 정식 토큰 검증(`pnpm smoke:tiingo-official`): EOD 공개·정정 시각, 25종목 메타, 5m 보관 깊이, 다중 구독.
  - 운영 DB 대상 `--dry-run --us-only`(로컬 loopback에서만 실행, 25개 계획 출력), iOS/Android 기기, `test:e2e`.
  - 미국 진행 중 5분봉 실시간 표시는 없다(참조가격 틱에 거래량이 없음).
  - 정기 지정가 매칭은 DB만 봐서 FX가 60초를 넘으면 대기한다(기존 정책).
  - 공지 화면의 브라우저 확인.

  상세·런북·롤백: [backend/docs/tiingo-us-equity-official.md](backend/docs/tiingo-us-equity-official.md).

## 2026-10-16 내 순위 티어 카드 엠블럼 스포트라이트 (빛줄기·바닥 글로우·입자·입장)

- **기능 구현 의도:** 랭킹 탭 `내 순위` 카드의 티어 엠블럼에 스포트라이트(위에서 내려오는 원뿔 빛, 발밑 바닥 글로우, 떠오르는 입자 9개),
  상위 티어의 약한 떠 있음(bob), 처음 보일 때·티어가 바뀔 때의 입장(drop-in)을 더한다. 카드의 모든 글자·위치·접근성은 그대로다.
  승급·강등 구분 연출, 티어 저장, 햅틱, 새 라이브러리는 범위 밖이다.
- 시작 `main`=`c398d8af`, clean. frontend만, 커밋·push·배포 없음.
- 구조: 순수 로직 `src/screens/home/tierStage.ts`, 효과 레이어·훅 `TierCardStage.tsx`, `TierCard`의 opt-in `spotlight`(`MyStandingCard`만 켬).
  꺼져 있으면 JSX가 이전과 같다. 엠블럼은 `TierCard` 안의 `Animated.View`로 움직인다. 이 상자가 `home-emblem-<tier>` id와 숨김 속성을 가지고,
  안쪽 `TierEmblem`은 `tier-card-emblem`이다(기존 단언 수정 없이 통과). `TierEmblem`에는 보이는 하단 계산 함수만 더했다.
  `useReducedMotion.ts`에 `useReducedMotionSettled()`를 더했다(기존 반환 불변). 공용 harness 두 곳의 저모션 mock에도 같은 export를 더했다.
- **입장 재생:** 모듈 메모리 `{ tier, context }`. 맥락 = `seasonId|rankType|seasonParticipantId`(publication의 선택 키 + 계정).
  최초 표시와 같은 맥락의 티어 변경(강등 포함)만 재생한다. 맥락 전환(다른 시즌, daily → final, 다른 계정)은 조용히 갱신만 한다.
  재포커스·리마운트·라이트/다크·글꼴·같은 티어의 숫자 변화에는 재생하지 않는다. 재생 여부는 애니메이션이 실제로 시작될 때만 소모한다.
  OS 저모션 설정 확정 전에는 엠블럼을 숨긴 채 기다리고, 저모션이면 최종 상태로 보인다.
- **판단:** 글린트(흰 tintColor 덮개)는 정점에서 검은 원판을 회색으로 띄워 납작해 보여 생략했다. screen 대신 일반 알파라서 밝은 면의 빛줄기가
  시안의 평균 87%였다. 그래서 밝은 면(Light, Whale 제외)만 시작 알파를 .78 → .88(+0.1)로 올렸다. 플래시는 시안 측정상 착지가 아니라
  0ms부터 시작한다. 바닥 글로우 높이는 프롬프트 수치(보이는 하단 − 8k)를 지켜 시안보다 5–13px 위에 있다(캡션과 겹치지 않음).
- 검증: 신규 단위 31개와 변이 11개 확인, 기존 ranking·tier 테스트 수정 없이 PASS, `npm run check` PASS(2,815/2,815), `export:web`·Android export PASS.
  신규 `rankingSpotlightBrowser.cjs`: HEAD 사본과 48개 레이아웃 차이 0, 카드 밖 픽셀 0, 대비 기준 유지, 저모션 12·입장 12·재생 안 함 PASS.
  기존 `rankingTierBrowser.cjs`는 입장 도중 측정을 피하려고 페이지를 저모션으로 열게 바꿨다(quick PASS).
- **NOT_RUN:** iOS·Android 실기기(native driver의 transformOrigin·SVG 그라디언트·둥근 자르기, 프레임 드롭), VoiceOver/TalkBack 음성,
  `rankingTierBrowser` 전체 행렬. 상세·시안 비교·수치: [내 순위 엠블럼 스포트라이트](frontend/docs/home-tier-card-spotlight-2026-10-16.md)
- **후속 수정(같은 날): 빛이 엠블럼 중심에서 비켜 있었다.** 사용자 측정(Gold 390)은 빛줄기 30px 왼쪽, 글로우 23px 아래였다.
  원인 ① 기준점을 열·엠블럼 상자의 onLayout x/y로 조립했는데 RN-Web onLayout(ResizeObserver)은 크기가 바뀔 때만 다시 재서,
  열이 옮겨지기만 하면(첫 레이아웃 뒤 minHeight·패딩 적용, 폭 변경, 늦게 온 프로필) 예전 위치가 남았다. 웹 일반 로드에서도 글로우가
  9.7–25px 위, 360→390 폭 변경 뒤 빛 29.5px 왼쪽이었다. ② 흔들림 축이 카드 윗변이라 ±3.5°에서 5–7px 비켜 갔다.
  이제 모든 레이어가 **앵커 하나**(보이는 실루엣의 cx·cy·visibleBottom)에서 나온다. 실루엣은 `preparation.json` alpha bounds +
  `EMBLEM_OPTICAL_SCALE`(`tierEmblemVisibleBox`), 슬롯 위치는 TierCard 레이아웃 규칙에 **크기만** 넣어 계산한다(`emblemSlot`).
  카드 크기는 효과 루트(패딩 없는 inset 0 레이어)의 onLayout으로 잰다. 카드 자신의 onLayout은 패딩만 커지면 RN-Web에서 다시 오지 않는다(Whale 320에서 확인).
  흔들림 축은 엠블럼 중심으로 옮겼다. 위 항목의 '글로우가 시안보다 5–13px 위'는 이 버그 상태의 관찰이었다.
  검증: 단위 39개(변이 4개 모두 실패 확인), 신규 `rankingSpotlightAnchorBrowser.cjs`(48 레이아웃 × 3각도·저모션·레이아웃 이력),
  `rankingSpotlightBrowser.cjs`의 HEAD(`153062de`) 대비 레이아웃 차이 0. 상세: 문서의 '앵커와 흔들림 축'.

## 2026-10-16 P0 보완·P1 전체 시장 DB 최적화 — 보존 DELETE 계획 고정·14일 가격 보존·Binance 조회 제거·캔들 재기록 방지·uuid(7)·경보 엔드포인트

- 시작 `main`=`origin/main`=`70f51455`(CI 1 job 실패). main 작업 트리에서 개발 → 검증 뒤 브랜치 `p1/db-optimization-20261016` 커밋·push·PR #7(CI 확인용, 전 job 통과) → 사용자 지시로 **모든 커밋을 로컬 `main`으로 fast-forward**하고 로컬 브랜치를 지웠다. **origin/main push(=Render 배포)·운영 DB 쓰기·운영 env 변경은 하지 않았다.**
- 기준 문서: [P1 보고서](docs/investigations/2026-10-16-p1-db-optimization/report.md), [운영 감시 런북](backend/docs/database-operations-monitoring.md) §3·§4·§6.

**P0-A1 CI 실패 원인**
- PG 버전 문제가 아니다. PG16·PG17 **기본 설정**에서 같은 실패를 재현했다. P0 로컬은 운영 설정(`random_page_cost=1.1`)이라 통과했다.
- 보존 DELETE가 후보 CTE와 **조인**해서, 표가 배치보다 충분히 크지 않으면(10만 행 픽스처, 또는 운영 설정에서도 배치 10,000) 표 전체 순차 스캔 + 해시를 골랐다. 운영 규모(200만 행)에서는 안전했다.
- 수정: DELETE를 `id = ANY(ARRAY(SELECT id FROM candidates))`로 바꿔 항상 pkey. 시험은 기존 계획 단언(Sort·Hash Join 전면 금지 등)을 그대로 두고 pkey DELETE 단언을 더해 두 비용 설정 × 배치 2종에서 확인한다. CI에 **PostgreSQL 17 job 추가**(기존 16 유지).

**P1 구현 (모두 기본 꺼짐이거나 의미가 같은 계획 수정)**
- 가격 스냅샷 14일 보존 워커(`ASSET_PRICE_SNAPSHOT_RETENTION_ENABLED`, 5분, Ops 잠금, 자산별 커서, 행 수·60 s 상한, 실패 기록·재개). 보호 ①–⑦ 유지, **④ 시즌 증거 10 → 20행**(정산이 소스 합산 20행을 읽음). 마이그레이션: OpsJobName 값, `futures_season_prices(asset_price_snapshot_id)` 인덱스.
- Binance 현물: 프레임당 SELECT 3회 → 0(매핑 30 s, 마지막 저장 행 메모리, INSERT 성공 뒤 갱신), 역행·미래 프레임 거부, 슬림 원문(`BINANCE_WS_RAW_SLIM_ENABLED`, −28%/행 실측).
- 캔들 upsert: 마감 뒤 확인된 확정봉의 동일값 재기록 생략(첫 확인은 기록). 캔들 보존 readiness 이유.
- uuid(7)(스냅샷 4표, 마이그레이션 없음): Mark WAL −77% 실측.
- `/readiness/alerts`(경보 시 503), 디스크 감시 WAL 여유·샘플 정지 감지, GitHub 경보 워크플로(변수 미설정 시 비활성).
- 미국주식 휴장 이월 조회 8 s 함정 수정(`source_type NOT IN`), 선물 기준가 API Mark 동률 수정.
- **호가 수집·저장 무변경.** 호가 슬림은 측정 결과 +21%(압축 임계 아래로 내려감)라 철회.

**검증**: GitHub CI(PR #7, `0865b8ba`) 전 job·Futures release fixture PASS. 로컬: typecheck·build·lint·format·진단·diff check PASS, 단위 321/5,176, E2E 409/409, DB 통합(금융 27 — 공유 실행 4건 FX 재견적은 단독 PASS·HEAD 비교, 코어 25, 캔들 job 전부, 가격 보존·가격 안전 PG16/17) PASS. 운영 규모(530만 행) 보존 시험: 210만 행 삭제, 배치 최대 194 ms, 동시 INSERT p95 0.9 ms.

**운영 관찰(P0 배포 19:06Z 뒤 1.8 h, 읽기 전용)**: DB CPU 0.15 → 0.035–0.065, 버퍼 −86%, Mark 버퍼 −96%, Mark 공백 0, 보존 0.3 s. **24 h 미달 → PRODUCTION_NOT_VERIFIED.**

**주의/남은 일**
1. origin/main push(배포)와 env 활성화는 승인 대기(보고서 §15).
2. **KOSCOM 호가 이력 보존 기간 결정이 국내 70종목 확대의 선행 조건**이다(전량 저장 시 70종목 0.64 GB/일, 약 2개월에 50 GB 초과).
3. 커버리지 조회 2,000행 상한(암호화폐 재조정 288행/자산/일) — P2 우선.
4. 운영 24 h 재측정: `docs/investigations/2026-10-16-p1-db-optimization/repro/prod-readonly-check.cjs`(TZ=UTC).

## 2026-10-16 P0 DB 운영 안정화 — 선물 Mark 신선도 병목 제거·보존 계획 안정화·장애 감지·10-12 디스크 사고 기록

- 시작 `main`=`origin/main`=`4f5c4dda`, clean. branch 없이 main 작업 트리에서 작업했다.
- **커밋·push·배포·운영 DB 쓰기·운영 env 변경은 하지 않았다(미커밋 인계).** main push는 Render 자동 배포이므로 승인이 필요하다.
- 기준 문서: [P0 보고서](docs/investigations/2026-10-16-p0-db-stabilization/report.md), [사고 기록](docs/investigations/2026-10-12-db-disk-full-incident/report.md), [운영 감시 런북](backend/docs/database-operations-monitoring.md).

**실제 원인** (격리 PG17.10, 운영 설정·크기로 재현)

- **Mark groupBy.**
  - 매초 신선도 groupBy가 PG17 IN-list 스캔에서 다음 계약의 24시간 이력 전체를 잎 단위로 훑었다.
  - 조건은 계약 경계에 REST 행이 몇 개만 있는 배치다. 운영 REST 비율 0.013%가 정확히 그 배치다.
  - 25계약 9,583 버퍼, 100계약 19,302 버퍼였다. REST가 촘촘하거나 없으면 101 버퍼다.
  - 이 쿼리와 REST 복구(2.5초 제한)를 `busy` 안에서 기다려 드레인이 멈췄다.
- **보존 실패.**
  - CHECK로 중복인 `effective_at < cutoff`와 자기조인 `EXISTS(newer)`가 행 수 추정을 수십 배 줄였다. 플래너가 정렬·해시 계획(자기조인 쪽 전체 스캔 포함)으로 바뀌었다.
  - 이전 SQL은 기본 배치 1000에서도 6분 백로그면 정렬 계획이었다. Last는 정상 상태 실행 2/2가 Sort/Hash였다. 배치 100,000 실행은 운영과 같은 57014(5초 timeout)였다.
  - 운영 실패 당시 정확한 계획은 NOT_VERIFIED다(통계 미보존).

**수정**

- **Mark 수집.**
  - DB 신선도 조회를 없앴다. 저장이 확인된 행의 시각을 계약별로 메모리에 기록한다.
  - 다중 행 INSERT를 1초에 1회 한다. 거부된 행만 단독으로 재시도한다.
  - REST 복구는 저장된 WS Mark가 3초 없는 계약만, 별도 작업 1개로, 3초에 1회 한다.
  - 중복·역행 프레임을 차단하고, 5초 stale·쓰기 실패·disk_full을 감지한다.
  - **위험·청산·평가는 계속 PostgreSQL 행을 읽는다.**
- **Mark·Last 보존.**
  - 새 SQL 빌더 `futures*RetentionBatchSql`을 쓴다. `(captured_at,id)` 순서 범위 스캔 하나에서 후보를 읽고, 최신 행은 계약·소스별 LATERAL LIMIT 1 id 배열로 보호한다.
  - 최신 행 조회는 source **범위** 조건과 `ORDER BY source, 시각`으로 쓴다. 처음 쓴 등호판은 100계약에서 ANALYZE 표본에 따라 다른 인덱스를 골라 464만 버퍼·timeout이 났다. 측정 중 발견해 고쳤다.
  - 보호 조건·24h·배치·5초 timeout은 그대로다.
  - 실패하면 `failureKind`와 진행분을 기록한다. 3회 연속 실패는 failing, 10회 연속 상한 도달은 backlog로 본다.
  - Mark 보존은 30초 늦게 시작한다.
- **감지.** `/readiness` 이유 코드(`FUTURES_MARK_STALE`, `*_RETENTION_FAILING|BACKLOG`, `DB_DISK_FULL`, `DB_STORAGE_*`)와 구조 로그를 추가했다. 디스크 감시는 `DATABASE_STORAGE_MONITOR_ENABLED`·`DATABASE_STORAGE_CAPACITY_GB`(기본 꺼짐)로 켠다.
- 마이그레이션·스키마·프런트엔드·KOSCOM·Last 수집 변경은 없다.

**검증(로컬)**

- 최종 코드 기준: typecheck·build·lint(accounts·candles)·format·진단 게이트·diff check PASS. backend 단위 320 suites / 5,148 tests PASS.
- 가격 안전 PG 통합 14/14 PASS. 운영 SQL 빌더로 10만 행 백로그의 계획 형태를 단언했다(정렬·해시·전체 스캔 없음, 최신 행 조회는 unique 인덱스).
- E2E 407/407 PASS. `.env*`를 뺀 사본에서 빈 환경으로 돌렸다.
- CI 금융 DB 목록 27/27 PASS(범위 조회 수정 전 코드).
  - 공유 실행의 8 FAIL은 모두 WSL 시계 후퇴 직후의 신선도 거부였고, 단독 재실행에서 통과했다.
  - 수정 뒤에는 보존 관련 F3.1·조건부 진입·선물 통합을 단독으로 다시 돌려 PASS.
- 성능(로컬, 25계약 60초):
  - Mark 테이블 버퍼 19,853 → 550/s, 트랜잭션 25.3 → 1.1/s, 사이클 p50 75 → 6.9 ms.
  - 보존 배치당 버퍼 −10~31%(Mark·Last, 25·100계약). 100계약 백로그는 50배치 모두 timeout 0이다. 처리량은 한 실행을 빼고 모두 늘었다.
- 로컬 ms는 운영값이 아니다. 운영 효과는 NOT_VERIFIED다.

**10-12 사고**

- 쓰기 불가 구간: 10-12 22:47:46Z – 10-13 06:46:55Z.
  - DB 중지 6시간 42분과 WAL 공간 부족으로 재기동이 실패한 약 1시간이 포함된다.
  - 디스크는 5.247 GB가 가득 찼고, 그 뒤 10 GB(10-13), 50 GB(10-15)로 확장됐다.
- 국내 10-13 세션 원천 행 98.5%, 암호화폐 현물 약 6.7시간, FX 약 7회분이 결측이다.
- 금융 기록은 0건이고 미결 선물 포지션도 0건이었다.
- 복구하지 않았다. **10-13 KRX는 결측 세션으로 다룬다**(70종목 검증 포함).

**주의/남은 일**

1. 커밋·push(배포) 승인이 필요하다.
2. 런북 §3을 설정해야 한다. 디스크 env, 외부 `/readiness` 감시, 자동 확장 결정이다. **경보 전달은 아직 비활성이다.**
3. 배포 뒤 감사 Q04·Q09·Q12·Q15로 다시 잰다.
4. KOSCOM 호가 수집 OFF 권고는 채택하지 않았다(사용자 결정).

## 2026-10-15 KOSCOM 100종목 수집 후속 감사 (보존 ③ 날짜·G4-H 4h/1d·G4-I 공집합·CI 편입·L10-B/L1 모의)

- 시작 `main`=`origin/main`=`9a11e979`(CI 7/7 success). branch 없이 작업. **commit·push·배포·운영 DB/Redis 접근·실제 KOSCOM 호출 없음(미커밋 인계, 커밋은 사용자 승인 필요).**
  기준 문서: [followup-audit-2026-10-15.md](docs/investigations/2026-10-15-koscom-100-stock-collection-design/followup-audit-2026-10-15.md), 런북 §3.1·§4.2–§4.4.
- **실제 원인(수정 전 코드로 재현):**
  - 가격 스냅샷 보존 ③: `timezone(z.tz, effective_at)::date`가 naive UTC를 현지 시각으로 읽어 날짜가 DB 세션 TimeZone을 따랐다(UTC 세션: KST 18:00·ET 16:00/14:00에 날짜가 바뀜) → 그날 마지막 행이 후보가 될 수 있었다. 삭제는 스케줄·CLI가 없고 운영 dry-run도 없어 실제 삭제 0건.
  - G4-H 4h: 세션에 행 1개만 있어도 저장으로 셈(버킷 절반만 있어도 `ready`). 1d: 체크포인트 coverage만 봄(저장 일봉 0개여도 `ready`).
  - G4-I: 코호트 레지스트리가 비면 아무것도 재지 않고 통과.
- **수정:** ③ `timezone(z.tz, timezone('UTC', effective_at))::date`. G4-H 4h는 long sync 완전성 함수를 `market-candle-krx-history.ts`로 옮겨 공유, held는 `ops_job_runs` 기록에서 읽고 `ready/held/incomplete` 구분. 1d는 coverage + 세션별 확정 일봉(`dailyCandleDefects`, 일봉 감사에서 추출, 닫힌 KIS 일봉 인정). 캘린더 공백은 fail-closed, 잠정 달력 연도(`provisionalCalendarYears`, KRX 2024 = Q14 미완료) 표시. G4-I `pass.measured`.
- **CI:** `candle-fixture-integration` job에 5단계 추가(예산 Redis, 중앙 KRX PG+Redis, L10-B 백필, L1 smoke, 보존 PG). 모두 모의 KOSCOM·`*_test` DB. push 전이라 GitHub 실행은 아직 없음.
- **모의 검증:** L10-B(1d 576/4h 97 백필·중단 재개·held·G4-H) 통과. L1 smoke 통과, 15분 성능 실측 2회(T 6 s/5 s)는 감사 문서 §3.4. L10-A 26세션 재생은 NOT_RUN(다세션 fixture 생성기 필요).
- **검증(로컬):**
  - backend 품질 미러 전부 PASS(unit 317 suites / 5,090 tests), 옵트인 6종 PASS
  - 금융 목록: core 34/35, limit 21/28, price safety 실패
  - 실패 8건은 모두 HEAD와 같은 코드다(import 그래프에 변경 파일 없음). 시계 후퇴 3건, 그 뒤 남은 USD/KRW 1400 행 오염 4건, 이 로컬 DB에 작업 1이 남긴 fixture 충돌 1건이다.
  - 새 DB 단독 재실행 8/8 통과(감사 문서 §5)
- **주의:**
  - `*_load_test`로 끝나는 DB 이름은 `LOAD_TEST_GUARD`가 거부한다(부하 시험 CLI 전용).
  - WSL에서는 Redis 벽시계 후퇴가 키 TTL을 늘려 KOSCOM 요청 입장이 수 초 멈춘다(요청 간격 키). L1 하네스가 `redisClockSteps`로 따로 보고한다.
  - 확대: 지금은 25종목도 불가(코호트 미등록, P1–P3 미승인, Q1·Q14 미완료). 런북 §4.4 참고.

## 2026-10-15 시즌 참여 자격 출시 전 보완 (선물 FX 고정·정산 순서·빈 랭킹 검증·0명 시즌·정산 쓰기 예산)

- 시작 `main`=`origin/main`=`6f732b24`(GitHub CI 7개 전부 success), clean. branch 없이 작업.
  기준 문서: [season-final-ranking-eligibility.md](backend/docs/season-final-ranking-eligibility.md) §1(보완 의도)·§3·§5·§9·§10.
- **커밋·배포(사용자 지시로 push):** `9a11e979`. GitHub CI 7/7 success(run 38724879989·38724880150). Render 자동 배포 live 2026-10-15 11:07:09Z, 빌드의 `prisma migrate deploy`가 `20261015200000_pin_futures_execution_fx_evidence`를 11:06:00Z에 적용(빌드 로그 확인). 운영 DB 직접 조회는 하지 않았다.
- **실제 원인(수정 전 HEAD를 실제 PostgreSQL로 재현):**
  - 정산이 선물 최종 청산 → 평가 → 자격 판정 순서였다. 판정이 FX 증거 누락으로 실패하면 포지션 종료·지갑(100 → 109.89 USD)·최종가 고정·원장 2건은 이미 커밋되고 시즌은 `ended`.
  - 선물 체결은 FX를 저장하지 않았다. 환율이 하나도 없던 시점의 자격 시즌 선물 체결도 그대로 확정됐고(본인 진행 API 500), 나중에 커밋된 `captured_at` 과거 행이 이미 끝난 체결의 거래대금을 바꿨다(55,000 → 75,000원). 처음 설계의 "시각 조회는 결정적" 전제가 성립하지 않았다(관리자 FX 입력도 `captured_at` 지정 가능).
  - 공개 랭킹은 판정 2/3 누락·정산 후 열린 계정도 `NO_QUALIFIED_PARTICIPANTS`로 응답했다. 적격자 행 삭제는 `RANKING_UNAVAILABLE`(대기)로 보였다.
  - 참가자 0명·전원 제외 자격 시즌은 `NO_SETTLEMENT_PARTICIPANTS`로 영원히 `ended`, 제외자의 열린 선물 포지션·계정도 남았다.
  - 성능 실측 중 추가 발견: 최종 쓰기 트랜잭션이 Prisma 기본 5 s 제한을 써서 **10,000명 시즌은 정산이 끝나지 않았다**(잠금 4,999.6 ms에서 롤백, 재시도도 동일).
- **수정:**
  - 선물: 자격 시즌 체결은 쓰기 전에 정산 FX 규칙의 스냅샷을 `futures_executions.fx_rate_snapshot_id`로 고정, 없으면 409 `FUTURES_FX_EVIDENCE_UNAVAILABLE`(롤백). 일반·초보·기준 없는 시즌은 조회도 하지 않는다. 신선도 기준 없음.
  - 판정: 고정 FX 사용(체결 시각 이후 효력·수집이면 `..._FX_EVIDENCE_MISMATCH`), 고정 없는(도입 전) 체결만 시각 조회.
  - 정산: 판정을 선물 최종 청산 **앞으로** 이동. 경합 검토 결과 `ended` 이후 판정 입력은 바뀌지 않아 잠금 안 재계산은 하지 않았다. 자격 시즌은 정상 참가자 0명이어도 선물 종료·계정 종료 후 `settled`. 최종 쓰기 트랜잭션만 10분 상한.
  - 랭킹: 자격 시즌 final 조회 전 정산과 같은 조건 검증(`season-final-result-integrity.ts`, count 6회), 어긋나면 500 `FINAL_RESULTS_INTEGRITY`.
- **DB:** 추가형 migration `20261015200000_pin_futures_execution_fx_evidence`(컬럼·FK RESTRICT·인덱스·트리거). 기존 행 NULL 유지, 백필 없음.
  운영 적용 상태: Render 빌드 로그상 `20261015120000_add_season_final_ranking_eligibility`는 2026-10-15 04:24:40Z 적용. 새 migration은 위 push 뒤 11:06:00Z 적용.
- **운영 확인(읽기 전용):** 운영 DB 직접 조회는 권한 분류기가 차단해 하지 못했다. 공개 `GET /api/v1/seasons` 기준 시즌은 `sea_2026_s1`(2000-01-01~2099-12-31, `active`) 하나 — **출시 시즌은 아직 없다**. 이 시즌의 기준은 마이그레이션(NULL 추가)+트리거(활성 후 변경 불가)로 NULL일 것이지만 DB로 확인하지 못했다. Render: plan 1c-2g, Singapore, autoDeploy main, build에 `prisma migrate deploy`.
- **검증(로컬, 격리 PG16 127.0.0.1:55611 `*_test`, Redis 56611):**
  - backend typecheck·build·lint(accounts/candles)·format(candles)·load-test 110/110·진단 게이트 PASS, `git diff --check` clean, 생성 Prisma 산출물 재생성 일치.
  - unit 316 suites·5,071 tests 통과(74 skip = DB 옵트인).
  - 자격 PG 러너 16/16(신규 5: 부분 정산 방지, 실제 선물 체결 고정, 빈 결과 vs 손상, 0명·전원 제외, 선물 종료 후 실패 재시도). TC-D01 통과.
  - 코어 계정 CI 목록 24/25 + active-admin 1/1 + 수리·감사 도구 0건. 실패 1(`general-account-trading` `ASSET_PRICE_UNAVAILABLE`)은 19:09:25 시계 후퇴 2초 뒤, 단독 재실행 2/2 통과.
  - 금융 CI 목록 25/27 + price-safety 통과. 실패 2(`orders.execute` `ASSET_PRICE_UNAVAILABLE`, `futures-f3` `FUTURES_MARK_UNAVAILABLE`): orders 단독 통과. f3는 시계 후퇴 기준 동일 조건 비교에서 work·HEAD 사본 모두 step-free 2/2 통과, step 걸침 0/2(서로 다른 신선도 코드) → 환경 기인. 정산 쓰기 수정 후 f3 재통과.
  - e2e 407/407(`.env*` 없는 사본에서 `env -i`).
  - 프런트엔드 무변경(HEAD CI success). Futures release fixture는 시계 후퇴 시 실패하도록 설계돼 WSL에서 재현 불가(HEAD CI success). Candle fixture는 관련 코드 무변경으로 미실행.
- **성능(로컬 실측, `scripts/season-final-qualification-benchmark.ts`, [결과](backend/docs/benchmarks/season-final-qualification-2026-10-15.json)):** 10,000명·111만 체결 시즌 판정 4.6 s(1,000문장, 힙 +261 MB), 본인 진행 API ≤19 ms(규모 무관), final 조회 49 ms(검증 21 ms), 정산 50.3 s/잠금 13.3 s(수정 후). 최악 배치(50명×3,000건) 힙 +247 MB — 2 GB 인스턴스 기준 병목 아님으로 판단, 배치 로직 무변경. 운영 실측 없음.
- **주의/남은 일:**
  - 배포: 새 migration은 출시 시즌이 `active`가 되기 전에 들어가야 했고, 위 push로 운영에 적용됐다(출시 시즌은 아직 없음).
  - 출시 시즌은 `upcoming`으로 만들며 기준 5/3 설정·3주 확인(SQL은 기준 문서 §9).
  - 고정 도입 전 자격 시즌 체결만 시각 조회 경로를 탄다(운영엔 없음). 과거 `captured_at` FX 입력 금지.
  - 잠정 랭킹 새로고침도 참가자당 UPDATE를 기본 5 s 트랜잭션에서 한다(이번 범위 밖, 10,000명 전 확인 필요).
  - 앱은 `FUTURES_FX_EVIDENCE_UNAVAILABLE`에 별도 문구가 없다(일반 거부 문구). 4번 UI 작업은 별도.

## 2026-10-15 Trading Class 시즌 최종 랭킹 참여 자격 도입 (백엔드 계약)

- 시작 `main`=`origin/main`=`8191f72c`, clean. main checkout에서 branch 없이 작업. commit·push·배포·운영 DB 변경 없음(미커밋 인계).
  기준 문서: [season-final-ranking-eligibility.md](backend/docs/season-final-ranking-eligibility.md). 랭킹 탭 경고 UI는 별도 4번 작업.
- **기능 구현 의도:** 최종 순위·보상은 "시즌 동안 실제로 운용한 결과"여야 한다. 한두 번 거래 후 방치하거나
  수익 직후 거래를 멈춘 계정이 끝까지 운용한 참가자보다 앞서지 않게 한다.
  - 선물은 `명목가치 ÷ 레버리지`를 인정한다. 레버리지로 부풀린 명목가치가 아니라 투입 자본 기준으로 현물과 같은 의미로 합산하기 위해서다.
  - 시즌 중 잠정 순위·티어는 그대로 둔다. 기준은 최종 확정 조건이고, 진행 중에는 동기부여 장치를 유지하며 남은 조건을 API로 보여준다.
  - 자격 미달은 제재(`excluded`)가 아니다. 참가 기록·성과·`finished` 상태를 유지하고 순위만 주지 않는다.
  - 적격자 0명이어도 금융 정산(평가·스냅샷·계정 종료)을 끝낸다. 시즌 계정이 열려 남는 것이 더 큰 무결성 문제이기 때문이다.
- **정책:** 시즌 행의 `final_ranking_min_traded_instruments`/`final_ranking_min_turnover_ratio`로 지정한다.
  - 둘 다 NULL이면 기준 없음이다. 기존 시즌·2099 개발 시즌 모두 해당하고 소급 적용하지 않는다.
  - 첫 출시 시즌 값은 5종목·300%다. 최소 거래대금은 `initialCapitalKrw × 비율`로 계산하고 절대 금액은 저장하지 않는다.
  - 기준 금액과 정확히 같으면 충족이다. 시즌이 `upcoming`을 벗어나면 기준을 바꿀 수 없다(트리거).
- **계산:** 기간은 `[startAt, endAt)`이고, 계정 ID와 참가자 관계를 함께 걸어 다른 계정·다른 시즌의 체결이 섞이지 않게 한다.
  - 종목 수: 현물 `assetId` + 선물 `instrumentId`. BTC 현물과 BTC 선물은 2종목이다.
  - 현물 인정액: `executed` 주문의 실제 `grossAmount`(매수·매도, 부분 체결은 체결분만).
  - 선물 인정액: `futures_executions`의 `notional ÷ leverage`. 강제청산과 시즌 종료 정산은 별도 테이블이라 처음부터 제외된다.
  - 수수료·환전·미체결 주문은 계산에 들어가지 않는다.
  - 합산은 원시 Decimal로 하고, 저장·판정은 8자리 half-up으로 한다.
- **환율 근거:** 현물 USD 주문은 체결 시점에 고정된 `fxRateSnapshotId`(실행 시 60초 이내 provider 환율)를 쓴다. 조사 결과 누락된 USD 체결 경로는 없지만 DB 제약은 없다.
  - 선물 체결에는 FX가 저장되지 않는다. 그래서 시즌 정산과 같은 규칙(provider 우선순위 → 승인 admin_manual)을 체결 시각에 적용하고, 그 시각까지 **수집된** 증거만 쓴다(`findUsdKrwRatesAtOrBefore`, LATERAL 인덱스 조회).
  - FX 증거가 없거나 모순이면 미달로 처리하지 않는다. `RANKING_QUALIFICATION_*`(500)로 정산을 멈추고 아무것도 쓰지 않는다.
  - 선물 체결 테이블에 FX 컬럼을 추가하는 방안은 체결 핫패스를 바꾸고 과거 체결에는 쓸모가 없어 채택하지 않았다.
- **정산:** 평가 뒤 전원을 판정하고, 적격자만 기존 정렬로 1..N 순위를 매긴다. 티어 모수는 적격자 수이고 비율(4·11·23·40·70·100%)은 그대로다.
  - 미달자도 같은 트랜잭션에서 정산 스냅샷, 확정 재무값, 판정(`final_qualified/final_traded_instrument_count/final_recognized_turnover_krw`), `finished`, 계정 종료를 받는다. `currentRank`는 NULL로 비운다.
  - 0명이면 빈 최종 랭킹으로 정상 `settled`가 된다. 재실행·티어 잡은 저장된 판정으로 정상 빈 결과임을 검증하고, 판정이 없으면 손상으로 실패한다.
  - 정산 중 참가자가 바뀌면 기존처럼 `SETTLEMENT_PARTICIPANTS_CHANGED`로 실패한다. `ended` 시즌에 최종 행이나 판정이 이미 있으면 `FINAL_RESULTS_INTEGRITY`.
- **우회 차단:** 미달자·미확정 참가자에 대해 다음 경로를 막는다.
  - 운영자 최종 결과 보정: 409 `FINAL_RANKING_QUALIFICATION_REQUIRED`. 미확정(`ended`) 시즌도 막는다.
  - 보상 지급 생성·지급: 409 `REWARD_QUALIFICATION_REQUIRED`. 지급 트랜잭션 안에서 재확인한다. 카탈로그가 없어 모든 보상 유형에 적용한다.
  - 관리자 CLI의 `--rank-type final`: 거부한다.
  - 티어 잡: 최종 행 집합이 적격자 집합과 다르면 `FINAL_RESULTS_INTEGRITY`.
  - DB: CHECK가 미달자의 순위·티어를 막는다.
  - 감사(`repair-ranking-scope`): 정상 미달자는 오탐하지 않고, `UNQUALIFIED_PARTICIPANT_HAS_FINAL_RANKING`과 `SETTLED_SEASON_FINAL_QUALIFICATION_MISSING`을 탐지한다.
- **API(`/api/v1`, 하위 호환 추가):**
  - 신규 `GET /ranking/qualification`: 본인 기준. 상태는 `provisional`/`final`이고 `remaining*`·`*RequirementMet`를 제공해 프런트가 금액을 계산하지 않게 한다.
  - `/ranking?rankType=final`: `FINAL_RANKING_NOT_QUALIFIED`(myRanking), `NO_QUALIFIED_PARTICIPANTS`(0명).
  - 정산 계정 포트폴리오: `finalResult.state: not_qualified`와 확정 재무값·자산 비중.
  - `/home`, 기록 4종: `finalQualified`를 추가하고, 미달자에게는 일별 잠정 순위로 대체하지 않는다.
  - 현재 앱은 새 값을 몰라도 깨지지 않지만, 미달자에게 "최종 결과 조회 불가/랭킹 생성 대기" 문구가 보인다. 4번 작업에서 처리한다.
- **DB:** 추가형 migration `20261015120000_add_season_final_ranking_eligibility`(컬럼 5개, NULL-safe CHECK 3개, 트리거 1개, 기존 행 변경 없음).
  - CHECK는 처음에 NULL 비교 때문에 반쪽 설정을 통과시키는 결함이 있었다. 통합 테스트로 발견해 `IS NOT NULL`을 명시하는 방식으로 수정했다.
  - 운영 DB에는 적용하지 않았다. Render는 main push 시 build 단계에서 migrate하므로 배포 승인 전 확인이 필요하다.
- **기타 변경:** TC-D01 러너(`season-settlement-exclusion-race-integration.ts`)가 호출하는 내부 정산 메서드의 인자 형태가 바뀌어 맞췄다. 의미는 그대로다.
  - 기존 테스트 기대값 보강: 랭킹·홈 select 고정값, 보상 지급 테스트의 트랜잭션 내 조회 목. 검증 의미는 바꾸지 않았다.
- **검증:**
  - backend typecheck/build/lint:accounts/candles lint·format, 진단 게이트 PASS, `git diff --check` clean.
  - unit 303 suites·4,872 tests 통과(99 skip = DB 옵트인). 신규 단위: 자격 모듈 34, 정산 4, 티어 5, 랭킹 6, 운영자 4, 보상 2, 홈 1, 스키마 계약 7.
  - e2e 407(env 없는 사본에서 `env -i`로 실행).
  - 격리 PG16(127.0.0.1:55617, `*_test`): 신규 자격 러너 11/11, TC-D01 13/13, 코어 계정 CI 목록 24/25. 실패 1개는 `general-account-fx`의 `FX_RATE_UNAVAILABLE`로, 시각이 WSL 시계 변경 시점과 일치하고 단독 재실행에서 통과했다(환경 기인).
  - 금융 CI 목록 25/27. 실패 2개(`futures-f3` `FUTURES_FINAL_SETTLEMENT_INTEGRITY`, `futures` F1 `FUTURES_INSTRUMENT_UNVERIFIED`)는 WSL 시계 후퇴 시각과 1초 이내로 일치했다.
    f3는 새 DB 단독 재실행에서 통과했다(시즌 정산 잡 경로 포함). F1은 시계 변경 직후 시작한 구간에서 통과했고, 수정 전 HEAD 사본도 실행 중 시계가 바뀌면 같은 방식으로 실패했다(환경 기인).
  - 수리·감사 도구 dry-run 0건, 빈 DB에서 migration 체인·드리프트 없음.
- **주의/미검증:**
  - 운영 규모 성능은 실측하지 않았다(정산은 계정 50개 배치, 선물 FX는 체결 시각별 인덱스 조회).
  - 실제 출시 시즌 생성과 정산은 수행하지 않았다(설정 SQL은 기준 문서 §9).
  - USD 현물 주문의 FX 고정을 강제하는 DB CHECK는 없다(코드 경로만 보장).
  - 게이트 밖 spec lint: 기존 스펙 2개에 파일 관용구(`data: expect.objectContaining`)와 같은 `no-unsafe-assignment` 2건이 늘었다.
    HEAD부터 포맷이 어긋난 `it.each` 블록 안에서 prettier 2건도 늘었다. 신규 파일과 운영 코드는 HEAD 대비 증가 0건이다.
  - 4번 UI는 미구현이고, Android/iOS 실기기는 해당 없음.

## 2026-10-14 일반·초보모드 수익률 계산 정책 변경 (TWR → 누적 투자원금 대비)

- 시작 `main`=`origin/main`=`e5110c0f`, clean. main checkout에서 branch 없이 작업. commit·push·배포·운영 DB 변경 없음(미커밋 인계).
- 정책: 일반·초보 대표 수익률 = (총자산 − 누적 투자원금) ÷ 누적 투자원금 × 100 = 투자손익 ÷ 누적 투자원금. 누적 투자원금 = 기존 외부자금 allow-list 원장(최초 지급 + granted 광고 보상). 광고 보상은 투자손익을 바꾸지 않지만 분모를 키워 수익률이 바뀔 수 있다(정상). 시즌 `initial_capital` 산식·랭킹·티어·정산 불변. 기준 문서: `backend/docs/policy-decisions.md` "일반·초보모드 대표 수익률", `general-account-and-ad-rewards-api-contract.md` "Performance model".
- 구현: 저장 데이터 무변경(스키마·migration·backfill 없음). snapshot `returnRate`·`timeWeightedReturnFactor`는 내부 TWR 기록으로 계속 쓰이고 기존 무결성 검사·audit·광고 경계 쌍 중립 검사를 그대로 받는다. API(`/trading-accounts/:id/portfolio`, `/portfolio/equity`)는 `toCumulativePrincipalReturnRatePercent`로 실시간(같은 RepeatableRead tx의 평가 총자산 + 원장 원금)·이력(각 행 자신의 총자산·원금)에서 계산해 `returnRateMethod: "cumulative_principal"`로 반환. 원금 ≤ 0은 0%가 아니라 500 `GENERAL_PERFORMANCE_INTEGRITY`.
- 프론트: DTO/capability/일별 검증기 `cumulative_principal`. 홈·지갑 히어로 제목은 모든 모드 `수익률`. 계정 시트·포트폴리오 설명 `누적 투자원금 대비 수익률`. 지갑 히어로 아래 누적 투자원금·투자 손익(일반은 최초 지급금·광고 보상금) 표시, 홈은 기존 결정대로 breakdown 없음. `전체 > 공지사항`에 `return-rate-calculation` 공지 추가.
- 주의: 구 앱은 일별 이력 응답을 `time_weighted`로 검증하므로 새 백엔드와 구 앱 조합에서는 홈/지갑 일별 추이가 계약 오류로 막힌다(반대도 동일). 백엔드·앱을 함께 배포해야 한다. Portfolio 화면은 현재 네비게이션 진입점이 없다.

## 2026-10-13 장기 4시간봉 수집·표시·보관 개편 (KRX·Spot·USDⓈ-M 선물)

- 목적: KRX 96거래일 / 암호화폐·선물 96일 4시간봉을 신뢰 가능한 출처로 제공하고, 완료 4h를 5분봉(35일)과 독립적으로 180일 보관. 기준 문서: `backend/docs/long-range-4h-candles.md`.
- 저장: KRX(KOSCOM 10분봉, 세션별 일봉 OHLC 정확 일치 검증)와 Spot(Binance 기본 4h)은 `market_candles` `interval='4h'`. 선물 계약 kline은 `futures_market_candles`(FuturesInstrument 키, 계약 심볼 식별 트리거) — Spot과 같은 기초자산을 공유해도 충돌·대체 없음. 마이그레이션 `20261013200000_add_long_range_four_hour_candles`(additive).
- 조회: `range=96d`(4h 전용, KRX·암호화폐만, 미국주식 400). 저장 완료 4h + 최근 30일 5분봉 집계(진행 봉·미저장 버킷만), 버킷당 단일 출처. 선물 차트 `GET /api/v1/futures/instruments/:id/candles`(계정 무관, DB 전용).
- 수집: 최초 백필은 `pnpm candle:long-backfill`(기본 dry-run), 지속 수집은 `market_candle_long_sync`/`futures_candle_sync` 플래그(기본 off). 저장 행이 진행 기록이라 재실행 시 누락분만 조회. KRX는 정규장 중 거부·호출 상한·관측 잔여량 예비분에서 중단.
- 불변: Futures Last(체결·TP/SL)/Mark(UPNL·청산)/Spot·국내주식 가격 기준과 Last/Mark 수집·보관은 변경 없음. 4h 종가는 금융 가격으로 쓰지 않음.
- 주의: 앱 빌드보다 백엔드를 먼저 배포(구 백엔드는 `96d`에 400). KOSCOM 날짜 귀속은 같은 공급자 일봉 교차 일치뿐(독립 증명 아님), END 라벨 의미·97거래일 이전 제공 범위·한도 적용 단위·장중 신선도는 미검증. 실측 반영: `docs/investigations/2026-10-13-koscom-10m-date-quota/report.md` §4–5.

## 2026-10-13 Trading Class 3차 현물 매도 주문 통합 (조건 매도·독립 손절/익절·KRX LOC SELL)

- **기능 구현 의도:** "설정은 독립적으로 허용하고, 실행은 실제 보유수량과 예약수량에 따라 제한한다."
  KRX·암호화폐 Spot에 조건 매도와 각자 수량을 가진 손절/익절(OCO 아님)을, KRX에 LOC SELL을 더한다.
  미국주식 신규 매도 기능은 '준비 중', Futures는 범위 밖이다.
- 시작 `main`=`origin/main`=`ffb9a515`, clean. main checkout에서 branch 없이 작업. commit·push·배포·운영 Migration 없음(미커밋 인계).
- **수량 규칙:** 새 `conditional_sell_orders`(kind condition/stop_loss/take_profit)는 수량을 예약하지 않는다.
  등록 시 각 설정 ≤ 보유(합계 100% 초과 허용), 실행 시 `min(남은 목표, 보유 − 다른 주문 예약)`
  (주식 지정가는 정수)으로 정해 기존 quote→create 코어(`conditional-sell:{id}` 멱등 키)로 주문한다.
  경쟁은 기존 원자적 Position guard와 계정 fence가 결정한다(30초 실행 창, 최대 3회).
  보유가 0이 되는 체결 transaction이 live 설정을 `position_closed`로 끝내므로 재매수는 설정을 물려받지 않는다.
- **OCO와 상호 배제:** live OCO가 있으면 새 설정은 `PROTECTION_CONFLICT`, live 설정이 있으면 OCO 등록은
  `CONDITIONAL_SELL_CONFLICT`. 기존 OCO와 보유카드 TP/SL(초보 퀘스트 증거가 OCO group을 요구)은 그대로다.
- **LOC SELL:** 일반 지정가 SELL + `limit_on_close_orders` 행(제출 시 수량 예약). 최종 KOSCOM 종가 증거와
  정산 worker는 LOC BUY를 재사용한다(종가 ≥ 지정가 → 종가 체결). 다른 예약 때문에 quote가 수량을 줄이면
  `quantityAdjustment`를 주고, create는 `requestedQuantity`를 되돌려 보내 hash·LOC 행에 남긴다(표시 전용).
- 플래그(strict true/false, 기본 false): `CONDITIONAL_SELL_ORDERS_ENABLED`, `INDEPENDENT_TP_SL_ORDERS_ENABLED`,
  `LOC_SELL_ORDERS_ENABLED`. BUY 플래그와 별개다. 꺼져도 조회·취소·수명주기 정리는 유지된다.
  API: `/api/v1/trading-accounts/:accountId/conditional-sell-orders`(목록·상세·등록·`/:id/cancel`). Worker 1초/100행 + OpsJobLock.
- 추가형 migration `20261013120000_add_conditional_sell_and_loc_sell`: enum 3개, `OpsJobName.conditional_sell_orders`,
  `limit_on_close_orders.requested_quantity`, 종가 증거 shape CHECK의 BUY 전용 조건 제거(NOT VALID → VALIDATE).
  기존 행 변환 없음. 시즌 종료·참가자 제외 정리와 정산 차단에 SELL 설정을 연결했다.
- 프론트: 주문방식 sheet(KRX 매도 시장가/조건주문/LOC/손절·익절, 암호화폐 매도 시장가/조건주문/손절·익절,
  직접 지정가 매도 없음), `SellIntentForm`, 대기/종료 목록, 설정 수량과 실행 가능 수량 구분, 학습 가이드(`allTrading`),
  실제 매도 체결 배너(중복 제거, tracker 상한 500).
- **정책 변경:** 매도 조건주문/LOC/손절·익절 행은 '준비 중' 고정에서 서버 gate 기반(기본 '이용 불가')으로 바뀌었다.
  해당 기존 테스트 기대값을 갱신했고, LOC BUY runner의 매도 거절 코드는 `LOC_SIDE_NOT_SUPPORTED` → `LOC_SELL_ORDERS_DISABLED`다.
- **주의:** `scripts/season-lifecycle-lease-integration.ts`처럼 `LimitOrderCancelService`에 부분 Prisma 객체를 주는
  fixture는 `conditionalSellOrder` delegate가 필요하다(없으면 successor 정리 run이 실패한다).
- 검증: SELL PG runner 63 시나리오(다중 매도 15종, 경쟁, LOC SELL 증거·동시 정산). CI DB 목록 3회 실행:
  core 24/24, 금융 26-suite는 fresh jest cache(CI 순서)에서 25/26이다. 남은 `futures-f3`는 WSL 시계 역행 시각(16:11:01)과
  일치하고 단독 재실행 PASS다. 이 작업이 만든 실패 2건(LOC BUY runner의 매도 거절 코드, lease fixture delegate)은 수정했다.
  price-safety·active-admin 1/1, repair/audit dry-run 0건, backend unit 276 suites/4,422 tests(93 opt-in skip), e2e 406,
  typecheck/build/lint/format/diagnostic/load-test 103, 생성물·migration drift 없음.
  frontend check 2,507/0/0, Web export, 브라우저 sellOrder 208·orderMethod 224·tradingBrowser 133·orderLayout PASS.
  `orderControlsBrowser`·`conditionalBrowser`는 시작 HEAD 사본에서도 같은 단계로 실패한다(기존 스크립트 노후, 미수정).
- **기존 문제(미수정):** `scripts/order-input-policy-integration.ts`(변경 없음)는 실행마다 USD/KRW 1400 snapshot 3건을 남긴다
  (HEAD 사본에서 동일 재현). 같은 DB에서 그 뒤에 도는 orders.execute·fx.execute·market-execution·mvp-flow가 환율 1400을 보고
  실패한다(jest가 직전 실패 suite를 먼저 돌릴 때 재현). 깨끗한 DB에서는 네 suite 모두 PASS. 후속 정리 권장.
- **NOT_RUN:** Android/iOS 실기기·IME·하드웨어 뒤로가기, hosted GitHub Actions(push 권한 없음), 실 KOSCOM·운영 활성화.
  WSL 시계 역행(약 32초마다)과 겹친 CI suite 실패는 시각 대조와 단독 재실행 PASS로 분류했다.
  상세 계약: [SELL 설정·LOC SELL](backend/docs/conditional-sell-and-loc-sell-contract.md),
  브라우저 점검: [README](frontend/test/browser/README.md).

## 2026-10-12 가이드 화면 정리·체결괴리 방지시스템 공지

- **기능 구현 의도:** 가이드를 간결하게(중복 문구 삭제, 학습 시작 CTA 명확화), 체험이 모의투자임을 분명히 하고 공지와 연결하며,
  가이드의 매수 버튼을 앱의 그라데이션 CTA로 통일한다. 거래·체결·호가·서버 API는 변경하지 않는다.
- 시작 `main`=`origin/main`=원격 `9570c499`, clean. frontend만, 커밋·push 없음.
- 카드: `LessonUi.GuideCard` 하나로 메인/상세 통일(큰 번호 26/800, '학습 시작' 보조 표면 버튼, **카드 전체가 하나의 터치 대상**).
  '기초 가이드'·소개 문구·'이용 가능' 삭제. `GuideStack` 헤더 제목은 테마 `fonts.heavy`(700).
- **공지:** API·데이터가 없어 정적 `features/notice/notices.ts`(id는 `constants/noticeIds.ts`). 전체 > 공지사항은 제자리 펼침 목록이고
  `Notices { noticeId }`가 그 공지를 펼치고 스크롤한다. 호가창과 체결의 안내 줄(전체가 `link`)이 `MyTab > Notices`(initial:false)로
  이동, 뒤로가기는 전체, 가이드 탭 상태는 유지. 공지 문구는 실제 정책(최신 실제 시세 재확인·오래된 시세 미체결·현물 변동 허용 범위)만 쓴다.
- **정책 변경:** 가이드 매수 실습 버튼 6개는 이제 Primary 그라데이션(2026-10-04의 '금융 연습 제외'를 이 범위에서 변경,
  `frontend/docs/pressed-feedback.md` 2026-10-12 절). 시장 사건 버튼과 실제 주문 화면 버튼은 그대로.
- 검증: lint 2종(새 notice 모듈 gate 추가)·typecheck PASS, `npm test` 2323/0/0, Web 렌더 18조합 + 링크 왕복. Android/iOS 실기기 NOT_RUN.
  상세: [가이드·공지 정리](frontend/docs/guide-notice-ui-2026-10-12.md)

## 2026-10-12 Trading Class UI/UX 보충 9개 (15–23)

- **기능 구현 의도:** 14개 개선 위에서 홈·랭킹·주문의 정보 구조를 정리한다. 서버 금융 값·정책·API는 그대로 두고 표시만 바꾼다.
- 시작 `main`=`origin/main`=원격 `953576fb`, clean. frontend만, 커밋·push·배포·Migration 없음.
- 홈: '평가 손익' = 서버 현물 `unrealizedPnlKrw` + 선물 `futuresUnrealizedPnlKrw`(valuation에서 서로 다른 포지션 합이라 중복 없음,
  decimal 합, 값 누락은 '알 수 없음'), 선물 Mark 줄 삭제. 계정 카드 순위 삭제(랭킹 조회·실패 안내는 티어용으로 유지).
  티어 앰블럼 112/88, 총자산 자연 폭을 실측해 옆 또는 성과 줄 옆(아래)으로 배치.
- **보유종목·포지션 단일 목록:** 현물 `positionValueKrw` vs 선물 Mark notional × USD/KRW(지갑과 같은 `/fx/rates/current` key와
  `isPreviewFxAvailable`, 혼합 보유일 때만 조회) 내림차순. 환율 없으면 USD/KRW 비교 없이 선물을 현물 뒤 + 안내, 금액 없는 행은
  맨 뒤. 두 도메인(혼합이면 환율도) 응답 전엔 순위를 그리지 않는다. notional은 정렬 전용(총자산·증거금 아님).
- 랭킹: 상위 랭커 카드 삭제(`limit: 3` publication 조회는 pin·내 순위용으로 유지), 내 티어카드 수익률 삭제, 행은
  [앰블럼][수익률/총자산] — 390px 0.8, 360px 0.75 비율(좁은 화면·큰 글꼴은 숫자 줄바꿈), 수익률은 앱 퍼센트와 같은 400 굵기.
- **주문 지정가 호가창:** 지정가 매수의 TP/SL 편집기 때문에 좁은 화면에서 주문·호가를 세로로 쌓아 호가창이 폼 아래로 밀려
  사라져 보였다. 모든 주문 유형에서 두 열 유지로 수정(TP/SL·주문·호가 정책 무변경).
- 테스트 하네스: 홈이 `features/wallet/api`를 읽으므로 `ledgerTestHarness`에 기본 환율 mock, `homeDiscoveryHarness`에 제어 가능한
  mock을 추가했다(없으면 노드가 실제 API client를 불러 120개가 실패).
- **NOT_RUN:** Android/iOS 실기기. `FuturesLimitEntry`의 간헐 실패 1건은 WSL 시계 역행(이번 프로브 −1.79s)과 같은 패턴이며
  변경 범위 밖(단독 재실행 PASS). 상세·검증: [보충 15–23](frontend/docs/ui-ux-overhaul-2026-10-12.md#보충-요구사항-9개-1523)

## 2026-10-12 Trading Class 전반 UI/UX 개선 (14개 요구사항)

- **기능 구현 의도:** 금융 정책·계산·API 계약은 그대로 두고, 터치·전환·로딩의 즉각적이고 일관된 반응,
  계정/티어/랭킹 정보 위계, 이체·주문 입력의 안전한 즉시 안내, 중복 UI 제거, 문의 접수를 더한다.
- 시작 `main`=`origin/main`=`c4fea106`, clean. 커밋·push·배포·운영 Migration 없음. 참고 영상 3개(HEVC)는
  scratchpad의 static ffmpeg로 프레임 실측했고 저장소에 복사하지 않았다(실측값·차이는 상세 문서).
- 공통: `ActionPressable` 터치 지점 잉크(`InkRipple`; 버튼은 0.97 축소 유지, 카드는 잉크만, 선택형은 정적 tint,
  매수/매도 실행은 `ripple="subtle"`), `SegmentedControl`(140ms, 매수/매도와 공유), `WhaleLoader`(미상=회전 호,
  지정=99% 상한, Reduced Motion 정지), iOS push 350ms·Web 방향 cue(`stackScreenLayout`), busy 버튼은 그라데이션 유지
  (로그인/CTA가 검게 변하던 원인: disabled 시 그라데이션 제거).
- 홈: 일반/초보/시즌 공통 컴팩트 계정박스(104px), 시즌 티어 앰블럼은 총자산 오른쪽(`HomeTierBadge`). 랭킹: 홈 티어 카드를
  `TierCard`로 분리해 '내 순위'로, 퍼센타일 UI 삭제, 앰블럼+색 있는 수익률, 사진 왼쪽 정렬 통일. 금융 텍스트 색 채도 상향(대비 4.5 유지).
- **이체 바텀시트는 RN Modal이 아니라 MainTabs `ScreenSheetHost`에 그린다**: native 모달은 퀘스트 스포트라이트를 덮어
  QUEST 02를 깨뜨린다. 퀘스트는 Wallet 라우트+이체 폼 facts를 'transfer'로 본다. 이체 금융 흐름(사전 확인·고정 키·fence·
  불확실 재시도)은 그대로, 요청 중 닫기 경로 전부 비활성. 환전/이체 완료 버튼은 `확인`/`마켓으로 가기`.
- 주문: 매수 입력 중 수수료 포함 총액 > 주문 가능(잔액−예약)이면 '잔액이 부족합니다.'+비활성(불확실하면 판단 안 함, 서버 최종).
  선물은 free collateral ≤ 0인 진입/증가만 즉시 안내. 보유종목 행 → 기존 `selectAsset`으로 같은 계정 종목 전환.
  종목 상세 보유종목 삭제, 퀘스트 holdings/TP·SL/지정가 결과 단계는 주문 화면으로 연결(10개 퀘스트 증거 규칙 불변).
- 문의: 최소 백엔드 `inquiries`(추가형 migration `20261012120000_add_user_inquiries`, 금융 테이블 무관), `POST /api/v1/inquiries`,
  `GET /api/v1/inquiries/me`, 인증·검증·본인 조회·client request id 멱등·409·10분 5건 제한. MY > 문의하기 화면.
- **검증 PASS:** frontend lint 2종+typecheck, `npm test` **2291/0 fail/0 skip**, Web·Android·iOS export; backend tsc/build,
  unit **4334 pass**(87 skip=기존 DB-gated), 격리 PG(127.0.0.1:55471)에서 빈 DB migration 체인+drift 없음, 문의 HTTP+DB
  통합 22 assertions. 실제 Web 렌더로 물결/세그먼트/push 프레임, 홈·랭킹(320×글꼴2·다크), 주문 부족 안내, 이체 시트, 문의,
  로그인 busy 확인. `beginnerBrowser` 표준·전체 8퀘스트·compact PASS.
- **NOT_RUN/제한:** Android/iOS 실기기·시뮬레이터. Android push는 플랫폼 고정 곡선. `walletBrowser`/`conditionalBrowser`는
  HEAD에서도 실패(사본 비교), 이전 디자인을 단언하는 browser 스크립트 8개는 갱신 필요(목록은 상세 문서).
  `backend/.env.local`은 Render DB — Prisma 명령은 반드시 loopback DATABASE_URL로.
- [기능별 구현·의도·판단·재사용·검증·제한](frontend/docs/ui-ux-overhaul-2026-10-12.md)

## 2026-10-10 Binance Futures Last Price 도입·선물 상품 등록 준비

- **기능 구현 의도:** 가상 선물 체결(시장가·지정가·TP/SL·시즌 최종 정산)을 Binance Spot이 아닌
  실제 USDⓈ-M 무기한 선물 Last trade 가격으로 바꾸고, Mark의 위험·청산·평가 역할과 기존 금융
  기록은 그대로 유지한다. 운영 적용(Migration/배포/등록/활성화)은 승인 대기다.
- 시작 `main`=`origin/main`=`117fdb01`, clean. UI 병행 작업 보호를 위해 branch 없이 detached
  worktree `/home/nayuta/projects/trading-app-futures-last`에서 작업. commit/push/배포 없음.
- **주의:** `backend/.env.local`의 `DATABASE_URL`/`REDIS_URL`이 Render DB다. `prisma.config.ts`와
  `loadRuntimeEnv` 스크립트(등록 스크립트 포함)는 이를 읽으므로 반드시 loopback DB를 명시해 실행한다.
- 증거는 instrument 기준 새 테이블 `futures_last_price_snapshots`. 근거: Spot 후보 조회가 sourceName
  없이 최신 10건을 읽어 같은 테이블이면 Spot 선택을 밀어낸다. `@aggTrade`(100ms) 별도 socket +
  `/fapi/v2/ticker/price`(weight 2) 조용한 종목 재확인. 수신 10초·체결 60초 이내만 유효, 최신 체결 우선,
  Spot/Mark 대체 없음. 시즌 종료는 `[endAt−10s, endAt]` 수신·체결 60초 이내.
- 추가형 migration `20261010120000_add_futures_last_price_evidence`: Execution/SeasonPrice/
  ProtectionChild에 Last FK, 기존 Spot FK NOT NULL 해제 + "정확히 1종" CHECK, guard 2분기,
  OpsJobName `futures_last_price_retention`. 기존 행 재작성 없음. Spot 시대 체결·멱등 응답·시즌 pin은
  그대로 재생/재사용됨을 실제 PG에서 검증. 코드 rollback 대신 REDUCE_ONLY/DISABLED + forward fix.
- 설정: `FUTURES_LAST_PRICE_INGESTION_ENABLED`(기본=Mark ingestion), ENABLED·REDUCE_ONLY는 필수
  (시작 검증 강화 — 배포 env 확인). `FUTURES_LAST_PRICE_RETENTION_*`. 열린 포지션이 있으면 DISABLED여도
  수집 유지. 점검: `pnpm futures:price-readiness [--require-ready]`(READ ONLY).
- 등록: 실제 exchangeInfo 기준 고정 25종 중 23종 적격, `PEPEUSDT`(1000PEPE만 존재)·`币安人生USDT`
  (앱 identity 규칙) 제외. 격리 DB에서 dry-run 23/2 → apply 23 → 재실행 0. 운영 값은 미검증
  (읽기 전용 운영 조회가 자동 권한 정책에 차단됨 — 승인 필요).
- 검증: backend unit 4,111 + 신규 spec, e2e 404, futures/conditional PG 7 runner 전부 PASS(F1 290 checks 등),
  CI 금융 22-suite 20/22(실패 2건은 WSL 시계 −1.7s/30.8s step과 시각 일치, 개별 재실행 PASS),
  core-account 22/22, migration 빈 DB 체인·drift PASS, lint/format/diagnostic gate PASS, frontend check.
- 성능(실측): live 23종목 WS 31 msg/s, Last 13.5행/s, REST 17.6회/분, CPU 약 4%; 시장가 p95 39ms(수집 중)
  vs 34ms; Matching worker benchmark HEAD와 변동 범위 내. 상세·운영 계획·승인 항목:
  [보고서](docs/investigations/2026-10-10-futures-last-price/report.md),
  [계약](backend/docs/futures-last-price-contract.md).

## 2026-10-09 홈 시즌 티어 Native 레이아웃 수정·최종 PNG 교체

- **기능 구현 의도:** Android에서 시즌 티어 카드가 비정상적으로 세로 확장되는 문제를
  해결해 기존의 컴팩트한 정보 구조를 복구하고, 사용자가 제공한 최종 배경과 앰블럼
  디자인을 원본 비율과 시각적 정체성을 유지하면서 적용한다.
- 원인: 시즌 제목이 상속한 `flex: 1`과 `flexGrow: 0`/`flexBasis: auto` 조합을
  Native Yoga는 zero basis로 해석한다. 제어된 96×27dp Text measure에서 제목 0×216,
  행 216px를 재현했고 수정 후 96×27, 행 44px를 확인했다. Web 기본값에서는 이전도
  정상이라 Web 통과가 Native 증상의 반증이 아니었다. 실기기 원인 확정은 별도 확인 필요.
- 시즌 제목의 flex 상속과 세로 앰블럼 영역의 중복 배경 높이를 제거했다. 긴 문구/확대
  글꼴은 정보→앰블럼/티어명 순서로 자연스럽게 자란다. 390px 짧은 제목에서는 기존
  가로 배치를 유지하고 카드 358×223~230px, 버튼 44×44px이다. 고정 높이/글자 잘림 없음.
- 배경 12개와 개미 PNG 5개를 새 제공본 그대로 적용했다. Diamond는 사용자가 선택한
  별도 `Diamond_Depth_Legs.png`; Whale PNG/metadata는 HEAD와 동일하다. 변경본이 기존과
  같은 Diamond/Whale 배경 4개는 Git binary diff가 없다. manifest/preparation은 실제
  PNG에 맞췄고, 원본 여백을 표시 좌표로 처리해 기존 슬롯/가시 면적/optical scale을 유지했다.
  재생성/리샘플/원형 보정 없음. 계정·시즌·랭킹·API 정책 불변.
- 밝은 패싯 위의 흰 글씨에는 작은 어두운 그림자, 변경 아이콘에는 얇은 외곽선을 적용했다.
  배경 PNG/금속 테두리 자체는 수정하지 않았다. 실제 캡처 underlay로 대비를 검증한다.
- 필수 accounts lint·typecheck PASS. 관련 Home/AccountSwitcher/tradingAccount 490 tests
  PASS, Native Yoga 12 조건 PASS. Web 588 records PASS, JavaScript 오류 0.
- 최종 전체 `npm run check` **PASS: 2,044 tests, fail/cancel/skip 0**, accounts/guides
  lint와 typecheck 포함. 첫 실행은 180초 제한 종료와 별도 Futures assertion 1건이
  있었으나 단독 58/58 및 충분한 제한 시간의 전체 최종 재실행은 통과했다.
  관련 없는 Futures 코드/테스트는 수정하지 않았다.
- Web 및 Android Metro/Hermes export PASS; 출력물에 티어 PNG 18개 원본 바이트 일치 확인.
- **Android/iOS 실기기·에뮬레이터 NOT_RUN.** Yoga는 제어된 Text measure를 쓴 엔진 재현이며
  Native 폰트/SVG/그림자/터치의 실기기 검증을 대체하지 않는다. 캡처는 실제 Web 렌더다.
- [원인·수정·매핑·전후 치수·검증·캡처](frontend/docs/home-tier-card-android-2026-10-09.md),
  [검증 요약](frontend/docs/artifacts/home-tier-card-android-2026-10-09/verification.json).
  전체 production/diff/에셋 보존/테스트 실패 출력 경로를 자체 검토했다.
  시작 HEAD `017c221a`; 기존 backend/CI 변경 보존. 커밋·push·배포 없음.

## 2026-10-09 홈 시즌 티어 최종 배경·앰블럼·계정 변경 배치

- **기능 구현 의도:** 완성 패싯 배경과 금속 테두리로 시즌 등급의 시각적 정체성과
  승급감을 강화하고, 앰블럼의 체감 크기와 정보 배치를 개선한다. 기존 계정·시즌·랭킹
  데이터 의미와 모바일 접근성은 유지한다.
- 시작 HEAD `536b81b7`, clean working tree. 제품 변경은 frontend Home 표시와
  AccountSwitcher의 Home 전용 슬롯에 한정한다. 작업 중 별도로 변경된 금융/WSL
  조사 자료는 건드리지 않았다. 커밋·push·배포 없음.
- ZIP 원본 12개를 `frontend/src/assets/home-tier-backgrounds/`에 바이트 그대로 추가했다.
  `01_Bronze`~`06_Whale`의 Light/Dark를 정적 import로 연결하고 해상도·SHA-256을
  manifest에 기록했다. canonical `master`는 기존처럼 Home에서만 Whale이다.
- 사용자의 **원본 비율 우선** 선택에 따라 artwork·모서리·금속 띠는 등방 배율로
  표시하고, 긴 카드에는 테두리 직전 색 행과 양옆 직선 부분을 연장한다. 하단 모서리와
  금속 띠는 실제 카드 bottom에 고정하여 정보가 분리되거나 테두리가 끊기지 않게 했다.
  원본 재디자인·중앙 패싯 stretch·불투명 패널·이중 border는 없다.
- 기존 완성 앰블럼 6개와 preparation.json은 HEAD와 byte-identical이다. 표시 배율만
  Bronze/Silver/Gold/Platinum/Diamond/Whale에 각각 1/1.005/1.01/1.015/.985/1.065를 적용했다.
  Light/Dark 실제 비교에서 Whale의 몸체·파도·프레임이 가장 큰 질량감으로 보이는지 검토했다.
  Diamond는 가장 넓은 실루엣을 유지한다. 면적 수치만으로 체감 크기를 판정하지 않았다.
- 390px / fontScale 1 / Season 1에서 6티어 모두 제목·버튼 중심이 같은 행이고
  변경 버튼은 44×44px이다. 작은 폭에서는 줄바꿈, 확대 글꼴·긴 제목에서는 그림 다음에
  정보를 같은 카드 안에서 표시한다. 기존 Bottom Sheet·접근성 role/label을 유지했다.
- selected account/자신의 seasonId/daily·final/provisionalTier·finalTier/query key/API는
  그대로다. 일반 계정과 loading/error/unknown/null에는 배경을 전달하지 않으며,
  과거 계정 전환과 늦은 ranking 응답, Light→Dark→Light 전환도 확인했다.
- **검증 PASS:** `npm run check` (accounts/guides lint + typecheck + 1,947 tests,
  실패·skip 0), Web export(원본 12개 포함), 티어 browser 588 records, 기존 Home
  browser 244 layouts/states + 전환·저장·navigation, ZIP/앰블럼 byte 검사, 전체 자체검토와
  `git diff --check`. 320~1280px/글꼴 1·1.5·2/긴·짧은 문구/양 테마를 검사했다.
  기존 Home 전체 검사는 1920px까지 포함한다.
- 최종 실행은 검증된 cgroup에서 순차 수행했다. 최대 관측 peak 964.2MiB,
  OOM·guard stop·잔여 자식 0. Android/iOS 실제 글꼴·SVG·터치·화면 읽기 검증은 NOT_RUN이다.
- [UI 구현·매핑·수치·캡처](frontend/docs/home-tier-card.md)와
  [최종 검증 요약](frontend/docs/artifacts/home-tier-card-2026-10-09/verification.json)에
  증거를 보존했다. 이전 앰블럼 준비/원형 측정 문서는 별도 날짜 문서로 보존했다.

## 2026-10-08 금융 PostgreSQL 간헐 실패 원인 조사

- 시작 `main` / HEAD·origin/main·원격 main `c942ddee512666c2def0477c3a97c8fcbebb9ec2`,
  clean working tree. [조사 보고서](docs/investigations/2026-10-08-financial-pg-flakiness/report.md)에
  실제 predicate·fixture 값·명령·비교·메모리 증거를 보존했다.
- **DIAGNOSED:** 로컬 WSL2 호스트 wall clock이 약 0.8초 뒤로 이동하여, 생성 당시
  유효한 증거가 다음 DB transaction에서 미래가 된다. Futures는
  `markVerifiedAt > executeNow`, Legacy Spot은 `effective_at_in_future`로 각각 거부했다.
  새 DB F1 단독 자연 실패 및 실제 clock step에 동기화한 HEAD/`2411a0c6` 양쪽
  Futures·Legacy Spot 재현으로 확인했다. 특정 시계 조정 daemon/설정까지 특정하지는 않았다.
- 평상시 단독/순차 금융 실행 13개는 12 PASS/1 FAILED; 확인된 F1 단독만 총 3회
  비교했다. 실제 PG coverage 거부/rollback·정상 수락 6 checks 및 기존 정책 unit
  5 suites/144 tests PASS. CI #209 실제 금융 job 로그도 22 suites/23 tests PASS였다.
- 제품 코드/fixture/정책/migration/운영 설정은 변경하지 않았다. 관측과 실행 시점
  동기화는 독립 archive에만 적용했다. 3GiB/swap0/heap1152MiB cgroup의 peak 최대
  1195.2MiB, OOM/guard stop/잔여 자식 0. 새 성능 benchmark 없음.
- 시계 안정화 또는 별도 검증 host 선택이 남는다. 임의 backdate나 future 허용으로
  금융 실패를 숨기지 않았다. 전체 로컬 gate는 이번에 재실행하지 않았으며 기존 최종
  20/22 기록을 유지한다. 환경 조치 후 재현 조합과 전체 gate 1회가 필요하다.
- 과거 F2/F3 개별 실패와 원본 F2 Mark metrics null 실패의 predicate 값이 없으므로
  모두 같은 원인이라고 소급 판정하지 않는다. checkout/기존 migration 보존,
  운영 DB·서비스 사용 및 commit/push/merge 없음. 문서·재현 자료만 추가했다.

## 2026-10-08 Futures 성능 측정 및 잔여 보완

- 시작 `main` / HEAD·fetch 후 origin/main `2411a0c67e5f9609f7a40ecd7ff20bd229cea49b`,
  clean working tree. 최신 코드의 기존 Diagnostic 교정을 중복 수정하지 않았다.
- [측정·검증 보고서](docs/investigations/2026-10-08-futures-performance/report.md)에
  원본/변경 수치, 환경, 실행 명령, cgroup 상한/실측 peak, UI 검증 및 한계를 기록한다.
- 격리 PostgreSQL의 기존 Worker/금융 fixture로 100/500/1,000 pending와 10%/전량
  체결, 실제 동일 담보 잠금 경합을 측정했다. 미충족 주문의 반복 금융 transaction과
  순회 간격이 병목이어서 canonical Spot negative preview + cycle 200건만 적용했다.
  후보는 원래 lifecycle/금융 transaction·잠금·재검증을 모두 유지한다.
  FuturesService.execute/가격 정책/fee/PnL/ledger/fill count는 변경하지 않았다.
- Market은 20/100/300 service-level burst와 실제 5초 staggered polling으로 측정했다.
  HTTP 성능으로 보고하지 않으며 Market 코드/selector는 변경하지 않았다.
- 지정가 대기는 Spot/Futures 양쪽 0 확인 때만 empty. TP/SL 상태는 독립 유지.
  기존 ProtectionEditor가 Attached LONG/SHORT SL/TP 관계를 Decimal로 검사하고
  구체적인 오류를 안내하며 서버 검증은 그대로 유지한다.
- 최종 정산은 해당 Season의 submitted Futures 주문을 reservation과 독립적으로
  preflight/Season lock 내부에서 검사한다. 실제 PG의 reservation 불일치, 정상
  lifecycle cleanup 후 final settlement, 다른 계정·terminal 주문 무영향을 검증한다.
- 초기 활성 계정 lifecycle transaction 생략 실험은 Season lock race 테스트가
  검출하여 폐기했다. 최종 구현의 체결 후보는 기존 fence를 그대로 유지한다.
- 실측 D(1,000 pending/10% fill): p95 27.95→9.37s, 첫 재검사 29.14→9.81s,
  app SQL 122,054→32,382. E 전량 체결 p95 37.53s로 별도 스트레스 한계다.
  Market 10상품/300명 burst p95 1.52s, 5초 polling p95 6.91ms (HTTP 제외).
- Backend unit 3,982/e2e 397, Frontend check 1,825, 실제 Limit PG 65 checks,
  브라우저 208 layouts 및 web export PASS. 브라우저 초기 memory guard 중지 후
  owned context를 시나리오마다 종료해 같은 3GiB에서 peak 466.6MiB/OOM 0으로 완료했다.
  Frontend 합성 증거 timestamp 여유를 1초로 조정했고 실제 freshness 정책은 유지했다.
- **최종 PARTIAL:** 전체 22-suite 금융 PG gate는 최종 20 PASS/2 FAILED.
  F1 기존 open의 상품 verification, Spot legacy fill의 가격 증거 실패가 남는다.
  이전 실행의 F2/F3 실패와 별도 재검증 결과도 보고서에 보존했다. 원인 미확정이며
  실행 코어/가격 정책을 완화하지 않았다. 전체 금융 회귀 없음/release-ready로 보고하지 않는다.
- 신규 queue/index/migration/schema/환경 활성화 없음. 운영 DB·환경 변경,
  commit/push/merge 없음. 1,000건 전량 동시 체결과 실제 HTTP/장시간 운영 부하는
  보고서의 별도 제한사항이며 운영 활성화 전 기존 release gate 확인이 필요하다.

## 2026-10-08 OOM 재개 — Futures Limit Entry·Market 통합 완료

- **기능 구현 의도:** 신규 지정가 진입은 기존 Futures 체결 코어 앞에 pending intent와
  담보 예약만 추가한다. Attached TP/SL은 실제 Position이 생긴 후 기존 Conditional
  엔진으로 보호한다. 거래 진입은 Market의 암호화폐 현물/선물 선택으로 모으고 Home은
  금융 집계를 유지한다. 비활성 기능도 사용자가 상태를 이해하도록 UI와 권한을 분리한다.
- 시작 branch `main`, HEAD/local origin/main/원격 main 확인값 모두
  `833afdbab58e4b2a611eca2ff8d9b89a43e15972`. Tracked 수정 38개 + untracked 12개가
  이미 있었다. 최초 요청·기존 session/OOM 기록·코드·실패 결과를 대조한 후 이어서
  작업했다. 원래 dirty 50개 중 34개는 byte-identical, 16개만 필요한 보완을 했다.
- 최초 7개 요구사항은 로컬 구현·검증 완료: (A) disabled Protection UI 노출과 서버
  capability gate, (B) LONG/SHORT·Cross/Isolated·1–100x Limit entry와 Attached/OCO,
  (C) Market Crypto 현물 기본/선물 선택, (D) 두 Home의 Futures 진입 제거,
  (E) 보유 기본 현재 종목/전체 선택 유지, (F) 보유 카드 account/asset/Position-bound
  TP/SL 관리, (G) 대기의 지정가/TP-SL 분리·child 중복/terminal history 제외.
  계정/session remount, 최신 권한 ref, malformed pagination 상한, 실제 API 응답 DTO,
  Futures-only DISABLED의 감시 중지 표시와 작은 화면 필터 overflow를 보완했다.
- v1은 flat 신규 전량 entry이며 account/instrument당 pending 하나다. 제출 시
  `ceil8(qty × limit / leverage) + 기존 fee`를 예약하고 balance/Position/UPNL/count는
  바꾸지 않는다. Fresh canonical Binance Spot으로 Long ≤ limit, Short ≥ limit을
  판단하고 기존 실행 transaction에서 담보·mode·DB 시각을 다시 검사한다. Mark는
  risk readiness에만 쓴다. Short price improvement의 추가 담보 부족은 전부 rollback이다.
- Attached는 HOLDING → parent fill transaction의 ACTIVE/Position lifetime 연결이다.
  취소/시즌 cleanup 시 예약과 HOLDING을 함께 정리한다. 실제 fill이 OCO 승자이며
  trigger만으로 sibling을 없애지 않는다. Lifecycle 취소 사유를 일반 종료/참가자 제외/
  시즌 종료로 바로잡았다. 기존 fee/PnL/liquidation/정산 정책과 금융 primitive를 재사용했다.
- OOM 위험: 18개 테스트 파일의 실제 ReactTestInstance 직접 비교를 원시값 조건으로
  교체했다. Disabled 패널을 숨기는 옛 기대는 새 정책의 노출·안내·mutation 차단
  테스트로 대체했다. 실제 패널을 일부러 실패시키는 1GiB/스왑0/20초 실험은 정상
  AssertionError, 짧은 메시지, 관측 cgroup peak 90.7MiB로 종료했다. 과거 29GiB
  전역 OOM의 종료 프로세스까지 특정한 것은 아니며 다른 메모리 문제도 배제하지 않는다.
- 지속할 테스트 안전 규칙은 Frontend README에 남겼다. npm test 파일 동시성 1,
  자식 포함 검증된 cgroup memory/swap/tasks/time 상한, 외부 감시와 그룹 전체 종료,
  Node heap은 보조 제한이다. WSL piped core handler 때문에 LimitCORE만 신뢰하지
  않고 exec 자식의 coredump_filter도 확인했다. 무거운 FE/BE 검증은 순차로 실행했다.
- 검증: Frontend `npm run check` 최종 1,799 PASS/skip0, Web/Android export PASS.
  Backend typecheck/build/accounts·candle lint/format PASS, unit 247 suites/3,959 PASS
  (unit의 DB opt-in 58 suites/63 tests는 별도 실행 범위와 구분). E2E 397 PASS,
  양쪽 diagnostic source gate PASS. 새 Market 파일은 기존 check-only lint에 포함했다.
- 폐기용 PG16.15에서 Futures Limit 45 checks, Conditional 77 checks, financial CI
  22 suites/23 tests, core/account 21 suites/22 tests PASS. 실제 lock barrier로
  fill/cancel·fill/season end 양쪽 승자, duplicate workers, 8개 rollback 지점,
  mode/endAt post-lock 재검증, fill count 1회를 확인했다. Dry-run audit 3개 findings0,
  Prisma validate/generate/67 migrations/status/drift PASS. 기존 unit/Core/E2E 실패는
  새 delegate가 없는 fixture/wrapper와 고정 오류 catalog 누락을 고쳤고 단언은 유지했다.
- Browser: 신규 Market/Futures/보유/대기 96 + Futures 112 + Conditional 80 = 288 layouts
  PASS. 320/360/390/430px, light/dark, fontScale1/2, 큰 가격/긴 이름과 glyph bounds를
  검증했다. 최종 전체 FE 관측 peak 약 1.14GiB, BE quality 1.76GiB, PG 회귀 0.97GiB,
  신규 browser 1.14GiB였다. 제한 실행에서 OOM/oom_kill은 0이었다.
- 신규 migration은 이전 작업에 이미 있던 `20261009010000_add_futures_limit_entry` 하나다.
  기존 66개와 이 파일을 포함한 SQL67개 모두 재개 시점의 bytes를 유지했다. 운영 flag,
  production DB, instrument provisioning, 실제 거래소 주문은 변경하지 않았다.
- 미실행: 실제 iOS/Android 단말·IME·접근성, 서명 앱, PG17, 실 provider soak, 운영
  활성화와 원격 CI. 운영 전 migration/Spot·Mark coverage·freshness/담보 integrity/
  worker backlog·lease/Season cleanup·release gate를 별도 확인한다.
- [A–F 상세 보고서](docs/investigations/2026-10-08-futures-limit-resume/report.md)에
  각 요구사항의 상태·검증·제약, 실패 원인, 전체 변경 파일과 메모리·브라우저 증거를 남겼다.
  Canonical Futures API/risk/F3/Limit·Conditional·Frontend 문서를 갱신했다.
  최종 전체 diff·untracked 검토와 `git diff --check` PASS. 전체 변경 108개는 수정 86개/
  삭제 1개/신규 21개이며 시작 dirty를 포함한다. commit/push/reset/stash는 없다.

## 2026-10-08 — Diagnostic Enforcement Foundation 단순화·안전성 보완

- **기능 구현 의도:** 공통 HTTP/admin·Frontend original-error·Ops 안전 경계는 유지한다.
  Source gate는 명백한 신규 bypass만 막고, 실제 failureStage/triage 품질은 production
  failure를 실행하는 domain contract test와 리뷰로 검증한다. 모든 오류 경로를 정적으로
  증명한다는 의미로 운영하거나 문서화하지 않는다.
- 시작 시 `git fetch origin main` 완료. 실제 branch `main`, HEAD/origin/main은 모두
  `6824a53fc7bae8153036ab2c9d6a0d8dd44920b9`, working tree clean이었다.
  요청에 적힌 `399b1c8f`를 고정하지 않고 실제 checkout의 foundation을 조사했다.
- Analyzer에서 import resolution/factory graph, 전체 base/current tree 로딩, Public()
  service 추적, route/test/code matching, failureStage lexical predecessor 검사를 제거했다.
  변경 production 파일의 로컬 AST finding만 비교하며 필요한 base blob을 한 번의
  `git cat-file --batch`로 읽는다. 실제 Git trace는 총 4회 호출, batch 1회였다.
  Main script 1027→431줄, fixture 306→162줄. 복잡성을 다른 파일로 옮기지 않았다.
- Unit의 실제 repository runAudit 중복을 제거했다. Backend/Frontend는 각자 in-memory
  positive/negative fixture를 실행하고, 실제 diff gate는 각 CI quality job에서 1회다.
  Bootstrap 3개 등록은 별도 작은 2-file wiring contract로 보호한다. Runtime diagnostic
  quality helper와 실제 filter/role/financial/provider failure tests는 유지했다.
- `public-error-message.ts`의 exact product-copy policy를 분리했다. `createApiError`와
  legacy 5xx filter는 diagnostic-safe catalog/기술 단어 blacklist로 public copy를 승인하지
  않는다. Service wiring/repair command/internal availability는 공개되지 않고 기존
  Futures disabled/잔액 부족/안전한 지갑 확인 실패 등 product copy는 유지한다.
- Ops generic JSON과 failed-result JSON projection을 분리했다. Success/dryRun/skipped/
  locked/metadata의 정상 message를 보존하며, failed payload와 명시적 error/failure
  subtree는 안전한 실패 문구로 projection한다. Secret/payload/DB URL/private key,
  Error classification, depth/count/string/total-byte bounds 및 허용된 Ops 숫자/ID는 유지한다.
  OpsJobRunService와 BatchService의 기존 persistence 경계에만 연결했다.
- Plain-object exception code도 Error instance와 같이 safe classifier의 allowlist만
  상속한다. 명시적 caller fallback/declared domain HTTP code는 유지한다. DB safe cause의
  숫자 code도 허용된 classifier 결과로만 보존한다. 거대한 code registry는 없다.
- 실제 wallets/wallet-transfers(/quote,/execute)/wallet-transactions route를 WALLET
  workflow로 연결하고 nextInvestigation을 실제 account wallet service로 교정했다.
  failureStage는 관측된 enrichment가 없으면 request_boundary 그대로다.
- 검증: Backend canonical typecheck/build, 변경 production 파일 check-only lint 통과.
  Unit 247 suites/3959 tests 통과(62 DB opt-in skip), release-critical E2E 2 suites/397
  tests 통과. Frontend npm run check 1742 tests 통과. 두 dedicated source gate 통과.
  기존 financial PG CI 범위는 19 suites/20 tests + 명시적 F3/F3.1 2 suites/2 tests로
  전부 확인했다(로컬 wrapper의 숫자 포함 opt-in 추출 누락으로 두 suite를 별도 실행).
  Core/account PG 21 suites/22 tests 통과. 작업 전용 PG16에 기존 66 migration 적용,
  status/drift 통과 후 PG/Redis 종료. Schema/generated/migration 변경과 운영 DB write 없음.
- 같은 로컬 환경에서 monotonic wall time으로 before/after를 측정했다. Backend unit
  23.410→16.581초, Backend gate 5.571→0.186초, Frontend tests 11.762→11.463초,
  Frontend gate 3.102→0.022초. 정밀 CI benchmark가 아니며 Frontend 전체 시간 변화는 작다.
  첫 sandbox 측정은 Git/tsx IPC EPERM으로 실패해 동일 명령을 허용된 환경에서 비교했다.
  이번 검증에는 test clock shim을 사용하지 않았다. 로그는 `/tmp/trading-diagnostic-simplification`.
- 공통 정책/Frontend README/Ops 계약에 정적 보장 한계를 명시했다. Home partial,
  Holdings/Equity, Wallet/Transfer/Cancel/History, Ranking/Records/Friends/Season/Settings의
  기존 P1 coverage는 별도 작업이다. 기존 WalletTransfer original-error 연결은 그대로다.
- 거래/가격/예약/Wallet/FX/PnL/risk/settlement, transaction/lock/idempotency/freshness/
  retry/timeout 정책은 변경하지 않았다. Diagnostic DB/Provider/Redis I/O도 추가하지 않았다.
  GitHub Actions 원격 실행, commit/push/merge/배포/운영 flag 변경은 하지 않았다.
- 최종 diff 자체 검토와 `git diff --check`, 신규 파일 whitespace 검사를 통과했다.
  변경은 기존 22개 수정 + 신규 3개이며 삭제 파일은 없다.

## 2026-10-08 — Conditional Orders v1 (Phase B, F3.1 gate 이후)

- **기능 구현 의도:** SL/TP는 사용자 exit intent이며 Mark 강제청산과 다르다.
  Futures 조건도 기존 Spot 체결 기준가를 사용한다. Trigger만으로 sibling을 버리지
  않고 실제 잔량 종료까지 보호하며, 하나의 실행 child만 기존 예약/체결 코어를 사용해
  이중 예약·이중 PnL을 막는다. Attached entry는 실제 매수 전에는 감시하지 않는다.
- Phase A의 PG/금융/core gate PASS를 확인한 뒤 Phase B를 진행했다. 확정 Season
  결과, endAt history cutoff, 사용자 Futures fill count, Mark retention은 유지한다.
- `protection_groups/legs/children/commands`와 additive migration
  `20261008200000_add_conditional_protection`을 추가했다. 한 account/product/asset에
  live group 하나, group당 pending child 하나를 DB partial unique로 보장한다.
  Trigger는 Spot snapshot FK와 가격/source/시각/identity 복사본을 보존한다.
- 기존 Market/Limit Order 및 Futures close 금융 primitive를 재사용한다. Spot Limit
  child만 reservedQuantity를 사용한다. 반대 trigger는 이전 child 취소/예약 해제/새
  intent를 원자적으로 교체한다. 실제 full exit가 group을 완료하며 ERS partial은
  실제 잔량을 계속 보호한다. Futures child는 lifetime-bound reduce-only다.
- 수동 partial/full close, liquidation, final settlement, Season cleanup hook을
  기존 account/lifecycle fence 안에 연결했다. pending child와 충돌하는 increase와
  별도 SELL Limit은 typed conflict다. 일반 주식 Limit 정수 규칙은 유지하되 내부의
  Position-bound Conditional SELL만 소수 잔량을 허용해 수동 소수 매도 후에도 보호한다.
  Worker cleanup 취소 사유도 일반 계정 종료/시즌 제외/시즌 종료로 구분해 감사 기록을 보존한다.
- Spot BUY Limit create의 `attachedProtection`만 additive하게 확장했다. Flat/no
  competing entry에서 HOLDING → 실제 parent fill 후 ACTIVE, parent cancel/expiry/
  lifecycle cleanup 시 cancel이다. 기존 unattached idempotency hash는 유지한다.
- `/api/v1/trading-accounts/:accountId/protections` GET/POST와 `/:groupId/cancel`을
  추가했다. Dedicated worker는 1초, 100 candidate, 기존 Ops lease를 사용한다.
  Provider network I/O는 금융 transaction 밖이다. Restart/중복 평가도 DB 재검증한다.
- Asset Detail/선물 Position/Spot BUY Limit 화면에 Trigger·Market/Limit·OCO·HOLDING
  UI를 추가했다. 종료된 Futures 보호 이력도 선택 상품에서 읽을 수 있다. 계정/session
  변경 후 이전 응답 차단과 불명확한 mutation의 동일 key 재시도를 유지했다.
  작은 화면에서 attached editor는 전체 폭을 사용하고 긴 입력 가격은 전체 값도
  줄바꿈으로 보여준다. Keyboard focus-scroll은 기존 hook을 재사용한다.
- 기본 `CONDITIONAL_ORDERS_ENABLED=false`, Futures mode 기본 DISABLED는 유지한다.
  ENABLED/REDUCE_ONLY exit 허용, DISABLED 조건 실행 대기; read/cancel/cleanup과
  automatic liquidation은 별도다. 운영 enable/provisioning/DB write는 수행하지 않았다.
- 최종 검증: F3.1 PG16/17 28 checks, Conditional PG16/17 77 checks. 기존 financial
  CI gate 21 suites/22 tests, core/account gate 21 suites/22 tests 통과. Backend
  canonical typecheck/build/check-only lint, unit 245 suites/3916 tests(62 opt-in
  skip), E2E 2 suites/397 tests 통과. Frontend check 1743 tests와 Web/Android export
  통과. Conditional 80/Futures 112/settled Home·Portfolio 32 browser layouts 통과.
  320/360/390/430px, light/dark, 글자 확대, 큰 가격/손익, 100x 및 상태 표시를 점검했다.
- Prisma format/validate/generate 및 fresh PG16.15/PG17.11의 전체 66 migration,
  status, schema drift 통과. 기존 64 migration bytes는 그대로다. 기존 CI workflow의
  financial gate에 F3.1/Conditional integration만 추가했다. GitHub Actions는 실행하지 않았다.
- 이전 기록의 로컬 clock 역행 제약 때문에 금융 DB와 최종 frontend freshness 검증에는
  동일 test-only monotonic epoch를 사용했다. 운영 시계/제품 freshness는 변경하지 않았다.
  실제 단말 IME/키보드·서명된 native 앱·운영 provider 실시간 soak는 미실행이다.
- 추가 raw test-inclusive tsc는 기존 test typing 오류 126건으로 실패한다. 시작 HEAD의
  격리된 /tmp 사본과 비교해 동일한 126건, 신규 오류 0건을 확인했다. Repository의
  canonical typecheck/build와 실제 unit/PG/E2E gate는 통과했다.
- 상세 결과와 변경 파일 전체: [검증 보고서](docs/investigations/2026-10-08-f31-conditional/report.md).
  현행 계약: [Conditional v1](backend/docs/conditional-orders-contract.md),
  [F3.1](backend/docs/futures-f31-contract.md).

## 2026-10-08 — F3.1 Verification & Hardening (Phase A)

- 시작 branch `main`, fetch 후 HEAD/origin/main
  `13e870fc6765fd0207459e7319a7131620928366`, working tree clean.
- **기능 구현 의도:** 실제 사용자 Futures 체결은 Spot과 같은 경쟁 체결 횟수로
  계산한다. 종료 시즌의 결과는 현재 시세가 아닌 확정 evidence로 읽고, 종료 이후
  관측은 최종 MDD/도달 시각에 넣지 않는다. 1초 Mark의 무한 누적은 막되 금융 감사
  참조와 snapshot에 복사된 증거를 보존한다. Production enable은 별도 운영 단계다.
- A: 사용자 Futures execute에 SeasonParticipant.totalFillCount 증가가 없었다.
  기존 실행 transaction에 1회 증가를 추가했다. Replay/rollback/system close는 제외.
- B: legacy Home API는 이미 final ranking을 읽었지만 실제 Expo Home이 사용하는
  account Portfolio는 settled도 live valuation이었다. `finalResult`를 추가하여 final
  ranking의 total/return/rank/tier를 읽고 matching settlement snapshot으로 allocation을
  제공한다. 과거 row에 없는 실현/미실현 breakdown을 만들지 않고 summary는 null이다.
  현재 보유종목 가격은 참고 정보로 구분한다. 누락은 unavailable, 모순은 integrity error.
- C: final Equity history와 legacy daily fallback에 endAt cutoff가 없었다.
  `capturedAt <= endAt`로 제한했다. Exact-endAt 관측을 지우던 append 로직도 수정했다.
  Settled history read는 endAt를 range 기준으로 쓰고 post-end 일반 관측을 제외한다.
- D: Mark retention이 없었다. 기존 OpsJobLock/OpsJobRun을 사용하는 60초 bounded
  worker를 추가했다. 기본 24시간, 1000행 × 최대 10 batch. 상품/source별 최신 행과
  FuturesLiquidationClose FK 참조는 보존한다. Snapshot JSON에는 원본 삭제 이후에도
  price/source/effectiveAt/capturedAt/instrument를 재현할 증거가 이미 있었고,
  symbol/product/currency를 추가해 읽기 쉽게 했다.
- 신규 additive migration `20261008190000_add_futures_mark_retention`은 Ops enum과
  capturedAt/id index만 추가한다. 설정된 persistent DB는 세션 read-only로 migration
  기록만 감사했다: 적용 64개 모두 저장소 checksum과 일치, unknown/unfinished 없음.
  Persistent write/deploy/provisioning/enable 및 git commit/push/branch 변경은 하지 않았다.
- 검증 진행 기록: 폐기용 PG16/17 전체 65 migration, status, drift 통과. 신규 F3.1
  28 checks PG17 통과. Core/account 21 suites/22 tests, Backend unit 242 suites/
  3906 tests(61 opt-in skip), E2E 2 suites/394 tests, Frontend check 1724 tests 통과.
  Backend typecheck/build/check-only lint 통과. 한글 font를 적용한 실제 Home/Portfolio
  320/360/390/430px × light/dark × font scale 1/2, 32 layouts와 screenshot 검토 완료.
- **Phase A gate PASS:** 시각을 안정화한 폐기용 PG16 financial CI 전체 20 suites /
  21 tests 통과(163.393초). 신규 F3.1 28 checks는 PG16/17 모두 통과했다. F1/F2/F2.1/F3,
  Spot/Stock/예약/Wallet/FX 및 core/account gate가 통과한 뒤 Phase B로 진행한다.
- 로컬 검증 환경: 원래 host wall clock이 약 30초 간격으로 2.46~2.55초 역행하는 것을
  monotonic clock과 비교해 5회 관측했다. 기존 fresh-price 테스트가 future evidence로
  거절되는 환경이어서 `/tmp` 전용 shim으로 폐기용 PG16/17과 테스트 프로세스의
  CLOCK_REALTIME을 공통 epoch + kernel monotonic 경과로 맞췄다. 시스템/운영 시계는
  변경하지 않았다. 실제 PG transaction/lock, 5초 Mark/10초 execution freshness 및
  future rejection 정책은 변경하지 않았다. 이 환경 조건을 최종 검증 보고에 포함한다.
- 현행 계약: [F3.1](backend/docs/futures-f31-contract.md).

## 2026-10-08 — Crypto Futures F3: Valuation / Performance / Season Final Exit / UI

- 시작 branch `main`, `git fetch origin main` 후 HEAD와 origin/main 모두
  `faea2538cce7f5902a81fd583f8b555c67760e6c` (`선물설계 2.1`), working tree clean.
  프롬프트의 a74b2c87 이후 실제 F2.1 코드/기록을 우선했다. F2.1 unconditional
  Isolated manual debit boundary, 실제 PG 112 checks/worker benchmark, 적용된 migration
  checksum/원자성 검토를 확인했다. F2.1 금융 정책을 F3에서 재설계하지 않았다.
- **기능 구현 의도:** 보유 중 Futures의 경제적 가치는 risk와 같은 Mark UPNL이어야
  Home/성과/순위가 서로 모순되지 않는다. Season 정상 종료는 상품의 기존 synthetic
  execution 의미인 Spot을 endAt 경계에서 사용한다. Margin/notional은 이미 존재하는
  cash의 사용량/거래 규모이므로 자산에 다시 더하지 않는다. 종료 가격이 없으면 결과를
  꾸미지 않고 ended로 재시도한다. 기능 구현과 production enable은 서로 다른 단계다.
- canonical 계약: [F3](backend/docs/futures-f3-contract.md),
  [Futures API](backend/docs/futures-api-contract.md), [Risk](backend/docs/futures-risk-contract.md).
  이전 F1/F2/F2.1 기록의 deferred 문구는 당시 상태이며 현행 계약을 덮어쓰지 않는다.

### 설계와 금융 경계

- 총자산 = canonical cash + Spot 가치 + signed Mark UPNL. USD cash와 같은 FX row를
  사용한다. Long `(mark-entry)×qty`, Short `(entry-mark)×qty`; 예상 종료 fee를 미리
  빼지 않고 실제 fee/realized PnL은 cash로만 반영한다. Spot cryptoValueKrw 의미 유지.
- shared PortfolioValuationService/policy와 F2 Decimal/Mark eligibility를 확장했다.
  Mark effective/captured 모두 5초 이내·미래 금지. Missing/stale은 partial/unavailable 또는
  batch generation 실패이며 Spot/0/지난 성공 값으로 대체하지 않는다. 같은 generation의
  같은 instrument는 공통 Mark evidence를 사용한다. Daily가 오래 걸리면 freshness를
  늘리지 않고 실패/재시도한다.
- Equity/Daily snapshot은 signed Futures USD/KRW UPNL과 lifetime/Mark/FX evidence JSON을
  보존한다. 과거 row는 null 유지. General stored factor TWR와 external funding boundary,
  Season initial-capital return 및 기존 ranking tie-break/fill count를 유지한다. maxDrawdown과
  history도 같은 total equity다. Futures 실행/청산은 기존 ordinary snapshot primitive를
  재사용하며 시장 증거가 없는 observation만 건너뛴다. 금융/DB 실패는 rollback한다.
- Season final: 기존 reservation cleanup/guard → 모든 instrument의 endAt Spot pin →
  모든 계정(제외 participant 포함)의 account transaction → open lifetime zero barrier →
  final valuation/ranking/tier/account close/settled. 전체 Season을 큰 transaction으로 만들지
  않았다. Spot effective/captured 모두 endAt 이하, endAt−10초 이상; WS 우선/REST 회복.
  missing/too-old/post-end만 존재하면 ended 유지. Retry는 처음 pin한 가격/fee를 그대로 쓴다.
- 신규 FuturesSeasonPrice / FuturesSeasonSettlement / FuturesSeasonClose, account 및 lifetime
  unique, typed ledger reference가 중복 settlement를 막는다. 경제적 PnL/fee, 실제 현금,
  shortfall은 분리한다. 원래 Isolated 각 allocation 및 Cross base budget을 먼저 고정하여
  처리 순서나 다른 mode의 이익이 bankruptcy 경계를 바꾸지 않는다. Negative wallet 없음.
- Lock: Season→Account→Participant→Futures wallet→sorted positions. Futures 사용자/청산
  performance writer는 participant NKU를 처음부터 획득한다. End가 먼저면 liquidator는
  lifecycle skip, 사용자 mutation은 실패하고 final exit가 한 번 처리한다. Liquidation이
  먼저면 final exit는 이미 닫힌 lifetime을 다시 정산하지 않는다.
- Exact public USDⓈ-M USDT PERPETUAL/TRADING/COIN mapping을 instrument에 보존하고
  catalog/open/increase를 검증된 상품으로 제한한다. 5분 coverage refresh, 24시간 만료,
  없는 symbol/1000-token 자동 변환 없음. Coverage refresh는 Mark drain과 독립 실행되어
  catalog network/row-lock 대기가 기존 Mark ingestion을 멈추지 않는다. Production coverage
  수/실제 provisioning은 이 작업에서 조사·실행하지 않았다.
- API `/api/v1` 유지. Instruments/positions에 server capabilities, 별도 Spot/Mark 증거,
  Mark UPNL을 추가하고 account 단일 final-settlement GET을 제공한다. Final GET은 raw
  provider payload/note를 반환하지 않으며 read-only/ownership 경계를 검증했다.
- Frontend는 route-pinned accountId + 중앙 query keys + scope epoch/session generation을
  사용한다. LONG/SHORT, Isolated/Cross, 정수 1~100, Open/Increase/Reduce/Close, 위험 및
  execution/liquidation/final history를 제공한다. Lifetime 설정은 고정, Cross 청산가/ROE를
  만들지 않는다. Mark와 Spot을 별도 표시하고 Mark stale이어도 fresh Spot의 Reduce/Close는
  허용한다. Spot UI freshness는 F1의 captured-age 정책이며 Mark의 두 timestamp age와
  혼동하지 않는다. 응답 불명 요청은 동일 command/key로 결과를 재확인한다.
- Home/Portfolio는 signed UPNL 별도 행, allocation은 cash+Spot 양수 구성이다. 기존 Wallet/
  Admin/focus-scroll/account selection 동작은 되돌리지 않았다. Leverage/quantity/price/cash
  표시 의미를 분리했고 underlying 가격 precision을 재사용한다.

### 실제 검증

| 검사 | 결과 |
| --- | --- |
| Prisma format / validate / generate | PASS; 반복 generate 54개 파일 byte equality |
| Fresh PostgreSQL 16.15 / 17.11 full chain | 각각 64 migrations / status / drift PASS |
| 기존 migration 보존 | tracked 63개 파일(62 migrations + lock) 모두 HEAD와 byte equality |
| Backend typecheck / build / accounts+candle check-only lint / candle format | PASS |
| Backend full unit | 241 suites, 3,894 tests PASS; DB opt-in 등 55 suites/60 tests skipped |
| Existing financial CI PG gate + F3 | 19 suites / 20 tests PASS |
| Existing core/account PG gate | 21 suites / 22 tests PASS |
| F1 / F2 / F2.1 consolidated PG | 187 / 83 / 112 checks; financial gate에 포함 |
| F3 actual PG16 / PG17 | 각각 48 scenarios PASS |
| Canonical backend E2E | 2 suites / 394 tests PASS |
| Frontend npm check | 1,720 tests PASS (lint + typecheck 포함) |
| Web / Android JS-assets export | PASS; native binary build 아님 |
| Futures browser | 112 layouts + mode/account/focus-resize flows PASS |
| Existing Home / Wallet Transfer browser | 244 layouts/states / 194 cases PASS |
| Candle fixture PG+Redis | development smoke PASS, cleanup remaining DB/Redis 0; gitDirty=true |

F3 PG는 General/Season×Long/Short×Isolated/Cross×1/37/100x 평가·수수료·증가·감소·종료,
Mark/Spot basis 차이, funding-neutral transfer와 FX fee, ad reward boundary의 TWR 중립,
daily와 1d/all history, liquidation 후 UPNL 제거, Season ranking/drawdown 변화와 missing
Mark generation 원자성, 8개 final 경제 fixture, mixed bankruptcy, excluded 처리, account
중간 실패/retry/pin 보존, 5개 write fault 및 3-position 두 번째 close 후 rollback,
duplicate worker, 실제 PG end-lock 대기 중 liquidation/user close/increase를 검증한다.
기존 F1/F2/F2.1 금융 gate가 transfer/liquidation/user close/증가 race를 추가로 검증한다.

F3 worker 재측정은 기존 benchmark에 정상 General origin과 FX fixture를 추가하여
liquidation performance observation이 실제 기록됨을 assert했다. PG16.15, Node24.14.1,
32 logical CPUs, 250 batch/8 lanes/1초 tick, Mark upkeep은 측정 밖이다.

| 계정 수 | 정상 sweep | 10% candidate sweep | candidate 성과 snapshot | 실패 |
| --- | --- | --- | --- | --- |
| 100 | 402.44ms | 509.13ms | 13 | 0 |
| 1,000 | 3,712.60ms | 3,903.91ms | 133 | 0 |

최대 관측 revisit는 4,042.57ms다. Production SLA가 아니며 F2.1의 10,000계정
약 40초 결과를 무효화하지 않는다. 이번 F3에서 10,000계정은 재측정하지 않았다.

### 운영 제한과 미실행

- Branch 생성/전환, commit/push, persistent/운영 DB write/deploy, 운영 env 변경,
  사용자 Futures 활성화 및 production instrument provisioning 없음. 기본 DISABLED 유지.
- 원격 GitHub Actions, clean-commit release attestation, 실제 Binance 장시간 soak/현재
  전체 상품 coverage, Android/iOS 실기기 keyboard/accessibility/native binary는 미실행.
  Web 320/360/390/430 폭, font 1/2, Light/Dark, 큰 음수/가격, 100x, loading/error/empty/stale
  bounds와 스크린샷을 확인했다. 320×300 focus/submit 검증은 native keyboard 증거가 아니다.
- Candle release smoke의 clean-tree guard는 사용자 commit 금지 때문에 충족시키지 않았고,
  명시적 SMOKE_ALLOW_DIRTY=1 development 실행 결과만 기록했다. 운영 권한 거부가 아니다.
- 검증 초기 DB timezone fixture는 전용 UTC disposable DB로 분리했다. 기존 F1/F2
  preflight price의 간헐 실패는 단독/전체 재실행에서 통과했지만 원인을 확정하지 않았다.
  Benchmark 최초 FX observation 누락을 감지하여 fixture 기준 시각을 안정화한 뒤 재측정했다.
  금융 freshness 정책을 완화하지 않았다. 기존 pg concurrent-query deprecation도 남아 있다.
- Enable 전 별도 review/CI, fresh DB Mark/Spot와 intended coverage, risk 용량/ops 진단,
  endAt evidence retention/정산 dry-run, 실기기 검토, rollback 절차가 필요하다. 긴 daily
  generation의 5초 Mark window 운영 실패율도 모니터링한다. REDUCE_ONLY로 entry를
  먼저 막고 위험 보호를 유지하며, 새 evidence가 존재하는 상태로 pre-F3 서버를 배포하지 않는다.
- SL/TP/OCO/attached entry/conditional engine은 다음 별도 작업이다. Funding/Hedge/ADL/
  insurance/partial liquidation/matching/microservice/queue는 추가하지 않았다.
- 실제 diff/schema/new migrations/generated client/API routes/query keys/CI/new files를 검토했다.
  기존 migration 수정/파일 삭제/production flag 변경 없음. `git diff --check` PASS.
  raw 실행 로그와 browser evidence는 `/tmp/trading-f3-logs`, `/tmp/trading-f3-browser`에 있다.

### 변경 파일 전체

아래는 generated Prisma 파일을 포함한 F3 working tree 변경 목록이다. 삭제 파일은 없다.

```text
.github/workflows/ci.yml
HANDOVER.md
backend/README.md
backend/docs/README.md
backend/docs/batch-job-foundation.md
backend/docs/codex-rulepack.md
backend/docs/futures-api-contract.md
backend/docs/futures-f3-contract.md
backend/docs/futures-risk-contract.md
backend/docs/home-api-contract.md
backend/docs/policy-decisions.md
backend/docs/ranking-api-contract.md
backend/docs/scheduler-ops-foundation.md
backend/docs/trading-account-finance-api-contract.md
backend/docs/trading-modes-and-accounts.md
backend/prisma/migrations/20261008175900_add_futures_season_reference/migration.sql
backend/prisma/migrations/20261008180000_integrate_futures_valuation_and_season_exit/migration.sql
backend/prisma/schema.prisma
backend/scripts/futures-f3-integration.ts
backend/scripts/futures-integration.ts
backend/scripts/futures-risk-benchmark.ts
backend/scripts/provision-futures-instruments.ts
backend/scripts/spot-wallet-transfer-integration.ts
backend/src/app.controller.spec.ts
backend/src/app.service.spec.ts
backend/src/batch/batch-admin-runner.spec.ts
backend/src/batch/batch.module.ts
backend/src/batch/daily-portfolio-snapshot-job.service.spec.ts
backend/src/batch/daily-portfolio-snapshot-job.service.ts
backend/src/batch/general-daily-snapshot-job.service.ts
backend/src/batch/season-settlement-job.service.spec.ts
backend/src/batch/season-settlement-job.service.ts
backend/src/common/admin-diagnostics.ts
backend/src/common/safe-diagnostic-message.ts
backend/src/futures/futures-diagnostics.spec.ts
backend/src/futures/futures-f3.integration.spec.ts
backend/src/futures/futures-final-diagnostics.spec.ts
backend/src/futures/futures-instrument-coverage.ts
backend/src/futures/futures-liquidation.service.ts
backend/src/futures/futures-mark-ingestion.service.ts
backend/src/futures/futures-mark-ingestion.spec.ts
backend/src/futures/futures-math.ts
backend/src/futures/futures-performance.service.ts
backend/src/futures/futures-price.ts
backend/src/futures/futures-season-settlement.service.ts
backend/src/futures/futures-settlement.ts
backend/src/futures/futures-valuation.spec.ts
backend/src/futures/futures.controller.ts
backend/src/futures/futures.module.ts
backend/src/futures/futures.presenter.ts
backend/src/futures/futures.service.ts
backend/src/fx/fx.service.ts
backend/src/generated/prisma/browser.ts
backend/src/generated/prisma/client.ts
backend/src/generated/prisma/enums.ts
backend/src/generated/prisma/internal/class.ts
backend/src/generated/prisma/internal/prismaNamespace.ts
backend/src/generated/prisma/internal/prismaNamespaceBrowser.ts
backend/src/generated/prisma/models.ts
backend/src/generated/prisma/models/AssetPriceSnapshot.ts
backend/src/generated/prisma/models/DailyPortfolioSnapshot.ts
backend/src/generated/prisma/models/EquitySnapshot.ts
backend/src/generated/prisma/models/FuturesInstrument.ts
backend/src/generated/prisma/models/FuturesPosition.ts
backend/src/generated/prisma/models/FuturesSeasonClose.ts
backend/src/generated/prisma/models/FuturesSeasonPrice.ts
backend/src/generated/prisma/models/FuturesSeasonSettlement.ts
backend/src/generated/prisma/models/Season.ts
backend/src/generated/prisma/models/TradingAccount.ts
backend/src/home/home.service.ts
backend/src/orders/orders.service.spec.ts
backend/src/orders/orders.service.ts
backend/src/portfolio/daily-portfolio-snapshot-generation.ts
backend/src/portfolio/futures-snapshot-values.ts
backend/src/portfolio/general-account-performance.service.ts
backend/src/portfolio/portfolio-valuation.policy.ts
backend/src/portfolio/portfolio-valuation.service.ts
backend/src/portfolio/portfolio.service.ts
backend/src/portfolio/trading-account-portfolio.service.spec.ts
backend/src/portfolio/trading-account-portfolio.service.ts
backend/src/ranking/ranking-refresh.service.ts
backend/src/records/records.service.ts
frontend/docs/trading-account-switching.md
frontend/package.json
frontend/src/app/navigation/HomeStack.tsx
frontend/src/app/navigation/types.ts
frontend/src/constants/queryKeys.ts
frontend/src/features/futures/api.ts
frontend/src/features/futures/policy.ts
frontend/src/features/tradingAccount/api.ts
frontend/src/features/tradingAccount/portfolioMessage.ts
frontend/src/screens/futures/FuturesEntry.tsx
frontend/src/screens/futures/FuturesScreen.test.ts
frontend/src/screens/futures/FuturesScreen.tsx
frontend/src/screens/home/GeneralAccountHome.tsx
frontend/src/screens/home/HomeAssetHero.tsx
frontend/src/screens/home/PortfolioScreen.tsx
frontend/src/screens/home/SeasonAccountHome.tsx
frontend/test/browser/README.md
frontend/test/browser/futuresBrowser.cjs
frontend/test/browser/futuresFixture.jsx
frontend/test/browser/futuresMocks.js
frontend/test/futuresFixtures.cjs
frontend/test/futuresHarness.cjs
```

---

## 2026-10-07 — Crypto Futures F2.1 Financial / Operational Hardening

- 기준: `main`, 시작 HEAD와 fetch한 `origin/main`
  `a74b2c879f031476f67fde17675a5992ab6b3809`, 시작 working tree clean.
  branch 생성/전환, commit/push, 운영 DB write/deploy, 사용자 Futures 활성화 없음.
- **기능 구현 의도:** Isolated lifetime의 손실 경계가 Cross 존재 여부나 별도
  free cash에 따라 바뀌지 않게 했다. manual Reduce/Close의 rounded
  `fee − realizedPnl <= isolatedMarginBefore − isolatedMarginAfter`를 기존 guard로
  검증한다. equality 허용, 1 cash quantum 초과는 기존
  `FUTURES_LIQUIDATION_REQUIRED`로 쓰기 전 전체 rollback한다. proportional margin,
  Decimal/fee/PnL/ledger 및 automatic bankruptcy settlement는 재설계하지 않았다.
- PostgreSQL F2.1 runner: General/Season, 1/37/100x, Cross 유무, partial/full,
  release ±`0.00000001`/equality, 큰 free cash, replay/retry, write-stage faults,
  manual/liquidation financial-fence 순서 총 112 checks. 기존 F1 excessive-loss
  fixture는 거부·rollback을 검증하고 허용되는 smaller-loss close를 별도 검증한다.
- **Worker 구현 의도:** 실제 기존 1,000 계정 sweep이 healthy 19.835초,
  10% candidate 19.869초여서 기존 구조 안에서 250-account lookahead + 최대
  8개 account lane + read-only candidate preview를 선택했다. healthy는 lock을
  피하고, 모든 candidate는 기존 transaction에서 최신 Mark/금융/lifecycle을
  다시 검증한다. account 내 scope 순서, OpsJobLock, 완료 prefix cursor, lease
  loss drain을 유지했다. 큐·분산 risk framework·DB pool 확대는 추가하지 않았다.
- 장기 PG row-lock 실험에서 Prisma callback timeout만으로 실행 중인 쿼리가
  취소되지 않음을 확인했다. liquidation transaction에 `SET LOCAL` 의미의
  `set_config('statement_timeout','15000',true)`를 추가해 DB 쿼리도 제한한다.
  기존 Prisma 15초 transaction timeout과 lock hierarchy를 유지하며, lease를
  먼저 놓고 pending 금융 작업을 방치하는 우회는 하지 않는다.
- **Migration 보존 의도:** `.env.local` persistent PG17을 driver-enforced
  READ ONLY + `BEGIN READ ONLY`로 조회했다. F1/F2 모두 정상 적용되어 현재 파일
  SHA-256과 DB checksum이 일치한다. 적용 파일은 byte 단위로 그대로 보존했다.
  별도 localhost env target은 connection refused로 상태 미확인이다.
  새 disposable PG16.15/PG17.11에서는 62개 전체 chain/status/drift 검증 통과.
- 측정 방법, 최종 100/1,000/10,000 수치·raw JSON, migration checksum/시각,
  검증 결과는 [F2.1 verification](backend/docs/futures-f21-hardening.md)에 기록한다.
  최종 isolated benchmark healthy / 10% candidate sweep: 100 계정
  `0.406 / 0.451초`, 1,000 계정 `3.678 / 3.866초`, 10,000 계정
  `39.720 / 39.784초`; 최대 revisit `40.114초`, transaction failure 0.
  수치는 이 머신의 관측값이며 production SLA가 아니다. 10,000 계정은 prompt
  revisit 운영 범위를 넘으므로 결과를 공개하고 과도한 인프라를 추가하지 않았다.
- 최종 검증: Prisma format/validate/generate, PG16/17 fresh chain/status/drift,
  Backend typecheck/build/check-only lint, unit 239 suites/3,847 tests, E2E
  2 suites/394 tests, financial CI list 18 suites/19 tests, Core account CI list
  21 suites/22 tests, 최종 F2 83 checks와 PG16 F2.1 112 checks 통과.
  Frontend `npm run check` 203 suites/1,680 tests와 Web export 통과.
  기타 candle/provider/Redis opt-in integration, Android export/실기기,
  원격 GitHub Actions/live Provider exercise는 NOT_RUN이다.
- 초기 통합 실행의 FX/General price/F2 Mark/Season-time/Ops lease assertions는
  수정 없이 후속 단독·통합 실행에서 통과했다. 간헐 실패의 원인은 확정하지
  않았으며 flaky 검증 위험을 남긴다. 제한 sandbox의 git/IPC `EPERM`은 허용된
  실행 환경에서 재검증했다. 장기 row-lock 실패는 실제 재현 후 SQL timeout으로
  수정했다. 테스트를 위해 unrelated 금융 정책을 바꾸지 않았다.
- F3 UI/활성화, open UPNL의 Home/Portfolio/TWR/Ranking/Settlement 반영,
  Season 종료 Futures 정산, conditional orders/funding/partial liquidation 등은
  이번 작업 밖이다. Spot/Stock/Wallet/FX 금융 정책·정상 API/DB evidence 불변.

## 2026-10-07 — Wallet 이체 UI: USD dropdown / 직접 실행 / focus scroll

- 시작 branch `main`, HEAD와 fetch한 `origin/main`은
  `e7d252831917804fa2e383ebf607b97e0a370243`, working tree는 clean이었다.
- 이체 화면의 AccountSwitcher/계정명/KRW 복합 환전/사전 확인 UI를 제거했다.
  USD 지갑 세 개만 inline dropdown으로 선택하고 한 번의 CTA로 실행한다.
  공유 KRW identity, FX+Transfer API/parser와 Backend/DB 금융 계약은 유지했다.
- 동일 canonical intent의 불확실한 응답은 기존 key로 재시도한다. 동기 실행
  fence, pending 편집 잠금, account/epoch 응답 차단과 요청 계정 invalidation을 유지했다.
- 선물 출금은 기존 `/futures/positions`의 account/wallet-scoped free collateral을
  표시·검증한다. unknown/error에는 cash fallback 없이 차단하며 선물 입금은 독립적이다.
- 기존 focus-scroll hook과 header offset을 연결했다. selector는 input blur와
  keyboard dismiss 후 열리고 input focus는 dropdown을 닫는다.
- 검증: frontend `npm run check`(137 test files), 관련 화면/금융/scroll tests,
  Web/Android export, browser 194 반응형·테마 케이스와 실제 navigator 회귀 통과.
  Android/iOS 실기기 keyboard, screen reader 검증은 NOT_RUN이다.
- 세부 UI 계약: [frontend account switching](frontend/docs/trading-account-switching.md#usd-wallet-transfer).
  branch 생성/전환, commit, push는 수행하지 않았다.

## 2026-10-07 — Crypto Futures F2: Cross / Mark / Maintenance / Automatic Full Liquidation

### 저장소 조사와 변경 범위

- 시작 시 `git fetch origin main`을 실행했다. branch는 `main`, HEAD와 origin/main은
  `d743e266e18fa53e29660148e13f777123b56cea` (`티어작업2`), 시작 working tree는 clean이었다.
  요청 기준 `2694c3aec96a4ddaddf276f407d9b3db19499048` 이후 실제 최신 코드/계약을 사용했다.
  branch 생성/전환, commit, push, 운영 DB 변경, 배포, 사용자 Futures 활성화는 하지 않았다.
- F1 Position/Execution/ExecuteRequest, canonical wallet/transfer/FX+Transfer, General/Season
  lifecycle/financial integrity/lock hierarchy, Binance Spot evidence/selector, scheduler/OpsJobLock,
  fee/Decimal/ledger, valuation 및 기존 PostgreSQL CI gate를 조사했다. F1 execution/PnL/margin
  primitives를 재사용하고 cash settlement/fee/ledger primitive만 공통 helper로 추출했다.
- current 계약: [Futures API](backend/docs/futures-api-contract.md),
  [F2 risk](backend/docs/futures-risk-contract.md). API는 계속 `/api/v1`이다.
  Frontend 소스, Spot/Stock selector 및 Portfolio/TWR/Ranking/Settlement 공식은 변경하지 않았다.

### Margin과 risk 계산

- `FuturesMarginMode.cross`를 additive하게 추가했다. 생략된 `marginMode`는 isolated이며
  기존 F1 request hash를 보존한다. Cross는 명시적으로 선택하며 후속 요청도 mode를 명시한다.
  One-way는 instrument별로 유지하고 mode/direction/1~100 정수 leverage는 lifetime 동안 고정한다.
- collateral은 해당 account의 `crypto_futures/USD`뿐이다. Cross의 `isolatedMargin`은 0이며
  별도 account aggregate column을 만들지 않았다. 현재 positions와 durable fresh marks로 계산한다.
- `crossBaseCollateral = balance − reservedAmount − SUM(open Isolated allocated margin)`.
  `crossEquity = crossBaseCollateral + SUM(Cross Mark UPNL)`.
  `crossInitialMarginRequirement = SUM(ceil8(quantity × mark / leverage))`.
  `crossFreeCollateral = crossEquity − crossInitialMarginRequirement`.
- fixed MMR `0.005`; maintenance는 `ceil8(quantity × mark × 0.005)`이고 예상 close fee는
  기존 execution과 같은 8자리 HALF_UP notional/fee 정책이다. General은
  `GENERAL_TRADE_FEE_RATE`, Season은 잠근 `Season.tradeFeeRate`를 사용한다.
  requirement = maintenance + normal close fee; liquidation penalty/tier/bracket은 없다.
- Isolated equity = allocation + Mark UPNL. Equity <= requirement일 때 그 lifetime만 전량청산한다.
  Long 청산가 = `(q × entry − margin) / (q × (1 − 0.005 − feeRate))`, Short는
  `(q × entry + margin) / (q × (1 + 0.005 + feeRate))`. Long 올림/Short 내림 8자리 analytic
  reference를 제공하고 cash rounding 경계에서는 Decimal equity 비교가 authoritative하다.
  양의 Long threshold가 없으면 null이다. Cross에 가짜 position별 청산가는 제공하지 않는다.
- Cross equity <= SUM(requirement)이면 account의 모든 열린 Cross를 한 transaction에서 종료한다.
  Open/increase는 fee 반영 후 isolated allocation, Cross initial/free 및 maintenance를 동시에
  검증한다. Isolated/Cross가 서로 같은 collateral을 중복 사용하는 것을 금지한다.

### Mark provider와 가격 경계

- Binance 공식 public 문서를 확인하고 REST/WS 실제 연결 smoke를 실행했다. API key/계정/주문
  API는 사용하지 않는다. Primary `wss://fstream.binance.com/market/stream`에서
  `<symbol>@markPrice@1s`, bootstrap/recovery `https://fapi.binance.com/fapi/v1/premiumIndex`다.
  WS `E`/REST `time`이 effectiveAt, 수신 시각이 capturedAt이다. WS st=2(COIN-M)는 거부한다.
- 독립 `FuturesMarkSnapshot`은 instrument/symbol/USD/USDM perpetual/source/가격/두 시각을
  PostgreSQL에 저장한다. identity checks/trigger와 source+instrument+effectiveAt uniqueness로
  잘못된 매핑/중복/변조를 거부한다. provider 시각순 선택으로 out-of-order를 처리한다.
  Fresh WS 우선, fresh REST fallback이다. Spot `AssetPriceSnapshot`에는 Mark를 저장하지 않는다.
- capturedAt와 effectiveAt 모두 미래가 아니고 age <= 5,000ms여야 한다. Redis/WS/in-memory는
  금융 판단의 owner가 아니다. transaction은 lock 후 PostgreSQL evidence를 다시 읽으며
  provider network I/O를 하지 않는다. User Market은 기존 canonical Binance Spot last trade,
  liquidation은 trigger에 사용한 Mark snapshot 가격으로 synthetic full fill한다.
- Missing/stale Mark는 open/increase 및 Cross outgoing transfer를 fail closed한다.
  Reduce/close는 Mark 부재만으로 막지 않고 기존 fresh Spot execution 규칙을 적용한다.
  Incoming transfer는 Mark 없이 가능하다. 읽기는 null risk와 명시적 freshness state를 반환한다.
  자동청산은 stale 값을 사용하지 않으며 worker는 account/scope/error code를 OpsJobRun에 남긴다.
- 같은 USDT symbol인 perpetual만 매핑한다. 없는 종목은 unavailable로 남긴다. 1000-token
  symbol을 임의 변환하지 않는다. F3 활성화 전 대상 instrument coverage를 검증해야 한다.

### Atomic liquidation, bankruptcy와 concurrency

- `FuturesLiquidation` 하나에 여러 `FuturesLiquidationClose`를 연결한다. account/mode,
  evaluation/execution time, collateral/equity/maintenance/fee requirement, wallet 전후,
  full economic PnL/fee, 실제 settled PnL/fee/cash와 bankruptcyShortfall을 저장한다.
  각 close는 lifetime/instrument/quantity/direction/Mark FK/가격/PnL/fee를 보존한다.
- Isolated의 최대 debit은 그 allocation, Cross의 최대 debit은 reserved와 모든 Isolated
  allocation을 제외한 pool이다. 경제적 PnL을 clamp하지 않는다. 현금 settlement만 그 한도에
  맞추고 차액을 explicit shortfall로 남긴다. Wallet negative/다른 mode 담보 침범은 없다.
  `settledCash = settledPnl − settledFee`,
  `bankruptcyShortfall = settledCash − economicPnl + economicFee`다. 사용자 debt로 이월하지 않는다.
  Cash quantum보다 작은 Mark notional에서도 강제 전량청산은 가능하다.
- event/모든 Position close/close evidence/Wallet PnL·fee/ledger를 같은 PostgreSQL transaction에서
  처리한다. ledger reference는 `futures_liquidation`; Cross 실제 cash settlement는 event에
  귀속하며 position별 cash를 임의 배분하지 않는다. Insurance Fund/ADL subsystem은 없다.
- General account FOR UPDATE 또는 Season→Account→Participant FOR SHARE 다음 Futures wallet
  FOR UPDATE, open Position id 오름차순 FOR UPDATE다. 기존 user execution/Transfer/FX+Transfer의
  wallet fence와 순서를 유지한다. Lock 뒤 lifecycle/current quantity/mode/latest fresh mark/risk를
  재확인하므로 기다리는 중 회복했거나 이미 닫힌 position은 청산하지 않는다.
- lifetime별 liquidation close UNIQUE가 durable idempotency다. 중복 worker/재시작/재시도는
  같은 lifetime을 다시 settlement하지 못한다. User close와 liquidation 중 첫 valid commit만
  effect를 남긴다. Redis lock이나 단순 scheduler candidate만 믿지 않는다.
- Outgoing USD Transfer와 Futures USD→KRW FX+Transfer의 기존 공통 transaction seam에
  post-debit Cross initial/maintenance 검증을 추가했다. Reserved/Isolated를 보호하며
  Cross Mark 부재 시 거부한다. Cross가 있을 때 manual Isolated reduce도 released allocation을
  넘는 손실/fee를 Cross cash로 보전하지 못한다.

### 운영·읽기·lifecycle

- `FUTURES_TRADING_MODE=ENABLED|REDUCE_ONLY|DISABLED`; mode 생략 시 기존 boolean에 대응한다.
  기본 DISABLED, REDUCE_ONLY는 reduce/close만, DISABLED는 모든 새 사용자 mutation을 차단한다.
  이미 committed된 idempotent 결과는 mode 변경 후에도 최초 결과를 replay한다.
- `FUTURES_RISK_ENGINE_ENABLED`와 `FUTURES_MARK_INGESTION_ENABLED`는 별도 기본 false flag다.
  ENABLED인데 둘 중 하나가 꺼져 있으면 startup validation 실패다. 명시적으로 risk가 켜져 있으면
  REDUCE_ONLY/DISABLED에서도 자동청산한다. Risk false는 별도 운영 비상정지다.
- 1초 interval, 50-account bounded keyset scan, 30초 OpsJobLock lease와 scope 사이 renewal을
  사용한다. local overlap도 차단한다. 정상/실패 진단은 60초마다, 청산 발생은 즉시 durable run을
  남긴다. 새 queue/event bus/conditional-order framework를 만들지 않았다.
- General/Season 모두 기존 ownership/financial integrity를 검증한다. Forced reduction은
  suspended/excluded에서도 가능하나 closed account, 미시작/종료/settled Season은 진단하고
  건너뛴다. F2가 확정 결과를 뒤집지 않으며 Season end 최종 포지션 정산은 F3 책임이다.
- GET positions는 Mark evidence, risk UPNL/MM/fee/buffer/Isolated liquidation price와
  account Cross metrics/evaluation time을 추가한다. 기존 Spot reference 필드는 별도 의미로
  유지한다. `freeCollateral`은 Cross Mark 부재 시 null이다. GET liquidations는 account ownership,
  repeatable-read, 기존 실행 내역과 같은 limit 1~100/default20, offset <=1,000,000이며 mutation 없다.

### Migration·검증·자체 검토

- 새 migration `20261007210000_add_futures_cross_risk_liquidation`만 추가했다. 기존 migration은
  전체 byte 비교에서 변경 0개다. F1 migration SHA-256은
  `f9cad2a48e69a8f04a8632241e4024fed2202420ef4a9550014ef7a5ccc7f7e0`로 HEAD와 같다.
  기존 Position/Wallet/Order 데이터를 rewrite하지 않았다. Prisma client는 schema에서 재생성했다.
- Disposable PostgreSQL 16.15와 17.11에서 62개 migration 전체 적용, migrate status 정상,
  schema diff 없음. Persistent/운영 DB에는 테스트 write를 하지 않았다. Redis도 별도 disposable
  로컬 인스턴스를 사용했다. Public REST/WS smoke는 DB를 쓰지 않고 실제 payload를 확인했다.
- Backend typecheck/build, account check-only lint, candle check-only lint/format 통과.
  전체 unit 235 suites / 3,787 tests 통과(별도 DB opt-in 58 tests skip), E2E 2 suites / 393 tests 통과.
  Financial PG gate 17 suites / 18 runner tests(F1/F2/Wallet/FX/Transfer/Orders/MVP) 통과.
  Core PG gate 21 suites / 22 tests(account/ownership/Spot/TWR/ranking/lifecycle 등) 통과.
  Frontend `npm run check`(typecheck/gated lint/137 tests)와 web export 통과; UI 변경 없음.
- F2 runner는 78개 통합 시나리오로 General/Season, Long/Short, 1/37/100x, 정확한 threshold
  위/같음/아래, 이익·손실 상쇄, 3 Cross atomic bankruptcy, mixed/reserved 보호, outgoing USD/FX,
  modes/stale/replay/history/DB identity를 검증한다. 실제 PG lock wait에서 user close/reduce/
  increase/transfer/Cross open/Isolated execution, duplicate worker, market recovery 및 역순 승자를
  검증한다. event/position 1·2·3/close evidence/PnL debit/fee debit/positive credit/ledger 후 fault를
  주입하여 전체 rollback을 확인한다. Provider disconnect/REST failure/worker lease failure는 unit과
  durable stale-worker PG 사례로 검증한다. 기존 financial DB CI job에 F2 runner만 추가했다.
- F1 lock-wait 시간 fixture는 고정 JS sleep 대신 DB clock으로 Spot freshness/Season 경계를
  확인하도록 바꿨다. 기존 General closed-account fixture도 DB openedAt와 같은 clock을 쓴다.
  테스트 중 기존 fee-pinning/input-policy 및 F2 preflight price 조회의 간헐적 실패가 있어 분리
  재실행/진단을 했다. Spot 제품 가격 정책을 완화하지 않았으며 최종 financial gate는 통과했다.
- 전체 tracked/untracked diff를 재검토했다. Spot source 분리, collateral/shortfall 보존식,
  all-or-nothing Cross close, lock 순서, replay/mode, nullable read 의미, default OFF와 migration
  보존을 확인했다. `git diff --check` 통과. 새 금융 subsystem은 Mark/risk/full-close 범위로 한정했다.
- 미실행: remote GitHub Actions(미push), 운영 migration/deploy/사용자 enable, 장시간 live provider
  soak/대규모 부하 시험. F3 TODO: UI와 Home/Portfolio/TWR/Equity/Daily/Season return/Ranking/
  Settlement UPNL 통합, 종료 Season 최종 정산, instrument Mark coverage 및 운영 준비 확인.
  Stop Loss/Take Profit/OCO/trailing/Futures limit/funding/hedge/partial liquidation/ADL/insurance는
  구현하지 않았다. **F3 완료 전 user-facing Futures 활성화 금지**다.

### 변경 파일 지도

- `backend/src/futures/`: 기존 input/math/config/collateral/service/controller/module/presenter 확장;
  새 `futures-risk.ts`, `futures-mark.ts`, `futures-settlement.ts`,
  `futures-mark-ingestion.service.ts`, `futures-liquidation.service.ts`, `futures-risk-worker.service.ts`.
- Tests: 기존 `futures-policy.spec.ts`; 새 `futures-risk.spec.ts`, `futures-mark.spec.ts`,
  `futures-mark-ingestion.spec.ts`, `futures-risk-worker.spec.ts`, `futures-risk.integration.spec.ts`;
  `backend/scripts/futures-integration.ts`, `backend/scripts/futures-risk-integration.ts`,
  `backend/src/orders/general-account-trading.integration.spec.ts`, `backend/test/app.e2e-spec.ts`.
- Schema/ops: `backend/prisma/schema.prisma`, 위 새 migration, `backend/src/generated/prisma/**`,
  `backend/src/common/env-validation.ts`, `backend/src/ops/ops-config.ts`, `.github/workflows/ci.yml`.
- Docs/config: `HANDOVER.md`, `backend/.env.example`, `backend/README.md`, `backend/docs/README.md`,
  `futures-api-contract.md`, 새 `futures-risk-contract.md`, `policy-decisions.md`, `codex-rulepack.md`,
  `wallets-api-contract.md`, `wallet-transfers-api-contract.md`, `trading-account-finance-api-contract.md`,
  `trading-modes-and-accounts.md`, `assets-api-contract.md`.

## 2026-10-07 — Crypto Futures F1: synthetic USD perpetual Market / One-way / Isolated

### 저장소 조사 및 작업 경계

- 시작에 `git fetch origin main`을 실행했다. 현재 branch `main`, HEAD와 origin/main은
  `f8e8b343ecec17b09156c8dbcb6a4f6a1bb94346` (`장애 triage 기준 공식화`)였다.
  작업 트리에는 기존 진단/오류 표시 변경이 있었다. 시작 diff와 SHA-256을 보관하여 보존했고,
  함께 편집한 `backend/README.md`와 `backend/test/app.e2e-spec.ts`는 시작 상태 대비 F1
  변경만 별도로 대조했다. 다른 기존 변경 및 frontend 파일은 시작 해시와 동일하다.
  branch 생성/전환·commit·push·운영 배포는 하지 않았다.
- Prisma Asset/Spot Position/Order/Quote/Wallet/ledger/account/season 및 migration chain,
  Binance Spot REST/WS snapshot과 source/freshness selector, General/Season order fee/context/
  idempotency/cash primitives/lifecycle locks, Transfer와 FX+Transfer의 transaction seam,
  Portfolio/General TWR/ranking/settlement, feature flag/startup validation, CI 및 현행
  triage 정책을 조사했다. 현재 코드는 Futures Wallet과 명시적 이체까지 있고 Futures 거래
  도메인은 없었다. 기존 Spot 소유/예약 모델과 새로운 Futures 금융 state를 분리했다.

### 상품·position·execution 및 API

- 새 `FuturesInstrument`는 기존 Asset을 underlying으로 참조하며 독립 ID,
  `synthetic_perpetual` product type, USD settlement identity를 가진다. symbol이나
  `AssetType.crypto`로 Futures를 추론하지 않는다. 명시적 provisioning CLI는 dry-run 기본,
  `--apply` 때 누락 instrument만 생성하며 재실행 가능하다. GET은 생성/수리하지 않는다.
- 별도 `FuturesPosition`에 account/instrument/direction/quantity/averageEntryPrice/
  integer leverage/isolatedMargin/realizedPnl/timestamps를 저장한다. 열린 account+instrument
  partial unique가 One-way를 보호한다. Closed lifetime은 qty/margin/entry basis 0과 PnL을
  보존하고 재진입은 새 lifetime이다. Spot Position·Order·Quote schema/동작은 불변이다.
- `FuturesExecution`은 operation, direction, qty, leverage, isolated mode, execution price,
  snapshot FK, source/effectiveAt/capturedAt, notional, actual fee rate/amount, realized PnL,
  실행 후 position state 및 executedAt을 저장한다. `FuturesExecuteRequest`는 account/key/hash,
  unique execution FK 및 최초 전체 response를 같은 transaction에 저장한다. 과거 의미를 현재
  position에서 재추론하지 않는다. Fee/PnL 원장의 reference는 `futures_execution`이다.
- `/api/v1/trading-accounts/:accountId/futures` 아래 `POST /execute`, `GET /instruments`,
  `GET /positions`, `GET /executions`를 추가했다. DTO·pagination·오류·운영/provisioning 계약은
  [Futures API 계약](backend/docs/futures-api-contract.md)에 있다. Money는 문자열, UTC ISO 시간,
  기존 success/data 형식이다. Spot Quote/Order lifecycle을 일반화하지 않았다.

### 거래·계산·collateral

- LONG/SHORT open, same-side increase, partial reduce, full close를 지원한다. 기존 lifetime을
  다루는 command는 positionId를 요구한다. 반대 방향 open/auto flip/초과 reduce를 금지하며,
  reduce가 전량이면 durable operation은 close다. 1~100 **모든 자연수** leverage를 허용하고
  0/음수/101/소수/NaN/Infinity/문자열/잘못된 타입을 거절한다. SQL INTEGER+CHECK와 lifetime
  immutable trigger가 저장 구조를 보호한다. 열린 leverage는 increase 포함 변경 불가다.
- 평균가는 `(oldQty*oldAvg + addedQty*price)/newQty`다. 기존 HALF_UP 8자리 금액 정책과
  로컬 Decimal precision 60을 사용해 Spot/FX 전역 설정을 바꾸지 않았다. 초기 margin은
  exact entry notional/leverage를 8자리 올림한다. 16자리 entry-notional basis는 평균가 반올림에
  따른 margin 과소 배정을 막는다. Increase는 margin을 release하지 않고, partial reduce는
  남은 비율을 올림하여 보존하며 full close는 전체 release한다. 범위 초과/rounded-zero
  notional은 write 전에 거절한다. 대표 leverage 및 cash quantum 경계를 검증했다.
- Futures USD balance는 총 소유 collateral cash다. Margin 자체는 debit하지 않고
  `SUM(open isolatedMargin)`으로 계산한다. Aggregate column/별도 margin wallet은 없다.
  `freeCollateral = balance - reservedAmount - totalMarginUsed`이며 신규 fee debit 후에도
  모든 사용 중 margin과 cash obligations를 커버해야 한다. reservedAmount 의미는 불변이다.
- LONG `(exit-entry)*qty`, SHORT `(entry-exit)*qty` PnL을 적용한다. Reduce/close는 실제
  realized PnL credit/debit 후 fee debit을 반영하고 partial 후 누적 PnL을 보존한다. General은
  GENERAL_TRADE_FEE_RATE, Season은 locked Season.tradeFeeRate를 사용한다. Fee는 실행
  notional 기준이며 leverage가 높아도 줄지 않는다. Unrealized PnL은 fresh reference가 있는
  Futures read에서만 계산하고 cash/Home/Portfolio/TWR/ranking/settlement에 추가하지 않는다.
- Loss+fee가 negative cash 또는 남은 margin 미충족을 만들면
  `FUTURES_LIQUIDATION_REQUIRED`로 전부 rollback한다. Full/partial, Long/Short에서 검증했으며
  loss clamp·silent delete·부분 금융 write가 없다. Liquidation engine은 F2다.
- 기존 `transferInTransaction`에 Futures-source free collateral guard만 추가했다. 두 public
  mutation을 새로 조합하지 않았으며 outgoing USD와 Futures→Securities KRW composite가 함께
  보호된다. Incoming은 허용하고 flag OFF여도 출금 margin 보호는 유지한다. 기존 Wallet
  availableAmount/Transfer availableAfter는 balance-reserved 계약이며 margin-aware 값은
  Futures risk read에서 제공한다. UI 변경은 없다.

### 가격·잠금·lifecycle·멱등성

- 기존 canonical Binance **Spot** AssetPriceSnapshot과 WS→REST source priority 및 Crypto
  execute freshness를 그대로 사용한다. F1 의미는 synthetic execution/reference price이며
  **Mark Price가 아니다**. Fresh DB evidence면 full fill, stale/missing/wrong asset/source면
  reject다. 별도 snapshot/ingestion/Redis financial SoT/partial fill/slippage는 없다.
- Preflight는 DB-only이며 provider/network I/O를 추가하지 않았다. Transaction 안에서 모든
  wallet/position lock 뒤 clock_timestamp()로 새 evidence와 lifecycle/flag를 재검증한다.
  General account FOR UPDATE, Season→account→participant FOR SHARE(기존 helper),
  instrument+underlying FOR SHARE, Futures USD wallet FOR UPDATE, open position FOR UPDATE
  순서다. Season lock upgrade는 없다. Futures wallet이 다른 상품 및 기존 outgoing transfer와
  collateral을 직렬화한다. 기존 transfer의 wallet ID 정렬과 상충하지 않는다.
- Ownership·General financial integrity·active account·Season active participant/excluded/status/
  start/end window를 재사용/재검증했다. Committed replay는 ownership 뒤 mutable gate보다 먼저,
  lifecycle/wallet 대기 뒤에도 재확인한다. 같은 account/key/request는 최초 response를 그대로,
  다른 request는 conflict다. 재가격 계산·fee 중복·execution 중복은 없다.
- `FUTURES_TRADING_ENABLED`는 strict startup validation을 가지며 기본 **OFF**다.
  Open/increase/reduce/close 모두 막고 읽기/기존 금융 기능은 허용한다. F2/F3 전 사용자/운영
  활성화 금지다. API 계약과 canonical policy/README/rulepack/Wallet 문서를 함께 갱신했다.

### Migration·파일·검증

- 새 migration은 `20261007180000_add_synthetic_perpetual_futures` 하나다. 새 domain enum,
  4개 table, FK/unique/index/CHECK/identity/evidence trigger 및 ledger enum만 additive하게 추가한다.
  기존 60개 migration의 내용/이름/checksum과 기존 wallet/position/order/history는 수정하지 않는다.
  Generated Prisma artifacts도 갱신했다. 운영 DB에는 이 migration/provisioning을 적용하지 않았다.
- 제품 코드: `backend/src/futures/`의 service/controller/module/input/math/collateral/price/presenter/
  config/error, `src/app.module.ts`, `src/common/env-validation.ts`,
  `src/wallets/trading-account-wallet-transfer.service.ts`, schema/migration/generated client,
  `scripts/provision-futures-instruments.ts`, `.env.example`, `package.json`, 기존 CI gate.
  테스트는 Futures policy/price unit, opt-in PG wrapper+`scripts/futures-integration.ts`,
  기존 `test/app.e2e-spec.ts`의 인증·dispatch·잘못된 leverage·scalar-query 14 cases다.
  문서는 Futures API 계약 및 docs 안내/policy/rulepack/account/wallet/transfer 계약·README·이 기록이다.
- 실제 PostgreSQL 16.15 + 별도 Redis 7.0.15, UTC, `/tmp` 일회성 서버를 사용했다.
  General/Season×Long/Short lifetime/average/PnL/fee/evidence, 1~100 대표값·DB invalid writes,
  margin+fee·cash quantum·양 출금/incoming·mode isolation·replay·모든 필수 8 race×2 mode,
  17 fault points×2 mode, post-wallet-lock price/flag/Season deadline를 검증했다. PG wrapper는
  여러 내부 금융 시나리오를 한 case에서 실행하는 기존 저장소 pattern을 따른다.
  최종 schema drift 재검증도 no difference였고, 검증 완료 후 전용 PG/Redis 서버를 종료했다.

| Gate | 최종 결과 |
| --- | --- |
| Prisma format/validate/generate | PASS |
| Fresh DB 전체 61 migration deploy/status/schema drift | PASS, up to date, no difference |
| Backend typecheck/build | PASS |
| Backend 전체 unit | 231 suites / 3,736 cases PASS; opt-in 52 suites / 57 cases SKIP |
| Core Account 실제 PG/Redis CI 목록 | 21 suites / 22 cases PASS |
| Order/Limit/FX/Wallet + Futures 실제 PG CI 목록 | 16 suites / 17 cases PASS |
| Futures PG 최종 별도 재검증 | 1 suite / 1 consolidated case PASS |
| Backend E2E (isolated DB/Redis 주소 명시) | 2 suites / 391 cases PASS |
| Accounts/Futures + candle check-only lint, candle/Futures format | PASS |
| Provision CLI dry-run→apply→rerun | PASS; Crypto instrument 1, Stock 제외, Asset 2/Wallet 0 유지 |
| 기존 repair-links/repair-ranking-scope/audit-general dry-run | PASS, 0 findings/writes |
| Frontend npm check + web export | PASS; lint/typecheck/137 tests, dist export 성공 |
| 전체 diff 자체 검토 / git diff --check | PASS; 범위/계약/기존 변경 보존 확인 |

- 최초 unit 4건은 sandbox TSX IPC 소켓 제한으로 실패하여 isolated env의 승인된 실행으로
  전체 재검증했다. 환경변수 없는 E2E 요청은 자동 승인 검토가 `.env.local`의 공유 원격 DB
  대상으로 거절했으며, 일회성 DB/Redis를 명시한 안전한 실행으로 통과했다.
- 초기 F1 실행에서 PRICE_UNAVAILABLE 1회가 관측됐다. Fixture를 기존 금융 테스트처럼
  완료된 DB clock-1s evidence로 맞추고 재검증했다; production freshness를 완화하지 않았다.
  그 거절의 세부 원인을 확정했다고 주장하지 않는다. 초기 Core 게이트는 이전 F1 실행의
  전역 FX fixture와 source selection이 충돌했다. F1 fixture의 FX snapshot 정리를 추가하고
  전용 fresh DB에서 전체 Core 및 F1 포함 금융 게이트를 통과했다. 실패를 숨기거나 guard를
  제거하지 않았다.
- NOT_RUN: 운영 DB migration/provisioning/deploy, 실제 Binance/KIS live-provider smoke,
  원격 GitHub CI 실행, PG17 별도 runtime 검증. Futures UI가 없어 실기기 Futures UI 검증은
  대상이 아니다. 이번 구현에는 exchange risk tier/bracket, queue/saga/event sourcing 또는
  별도 liquidation framework가 없고 기존 DB/finance/CI pattern을 재사용했다.
- F2 TODO: Cross, Maintenance Margin, reference/mark 정책, liquidation threshold/price 및
  automatic full liquidation. F3 TODO: Futures UI, coherent Portfolio/TWR/Ranking/Settlement
  및 Season 종료 처리. 이 두 단계 전 사용자 활성화하지 않는다.

## 2026-10-07 — 관리자 진단 Triage Sufficiency 정책 명문화 (문서만)

- 시작 전 `git fetch origin main`으로 갱신했다. 조사 HEAD = `origin/main` =
  `924d9461618607d8aa0a1c48010cf55a4debd76c` (`지갑구조변경4`), clean tree였다.
- 관리자 상세 진단은 장애 triage 도구다. 진단 하나로 **domain → operation →
  failure stage → observed evidence → failure category → next investigation**을
  따라 원인 범위를 실질적으로 좁히고 다음 조사 위치를 선택할 수 있어야 한다.
  항상 root cause를 확정할 필요는 없으며 errorCode/500/timeout만으로 완료라고
  판단하지 않는다. 최소한의 안전한 정보로 원인 후보를 좁히는 것이 합격 기준이다.
- 공통 기준은 [Backend README](backend/README.md#admin-diagnostic-policy)에 둔다.
  Provider는 candidate/source/freshness/rejection, Finance/Orders는
  existence/scope/sufficiency/invariant와 허용된 bounded failure-only read,
  Scheduler/Ops는 matcher candidate/planning/path/execution/skip을 설명한다.
  이 기록은 설계 의도이며 현행 도메인 계약을 대체하지 않는다.
- 관측되지 않은 사실은 `not_observed` 등 기존 안전한 표현으로 남긴다. timeout을
  DB pool 장애로, stale을 특정 Provider 장애로, 0-row를 특정 worker 수정으로
  단정하지 않는다. 관측된 guard 충족에 따른 conflict 분류와 writer 증명은 다르다.
  조사 후보는 NEXT에 남기며 admin-only/user·operator 비노출, redaction,
  bounded evidence와 금융·Provider·주문·retry·resync 정책 분리를 유지한다.
- 현재 Portfolio timeout client facts는 응답 미관측/클라이언트 timeout/기존 transient
  recovery 후보를 구분하지만 Backend 도착·지연 단계·DB/host 원인은 증명하지 못한다.
  실제 endpoint는 account-scoped `/api/v1` template이며 명시적 NEXT 필드는 없다.
  response가 없거나 response ID가 UUID 형태가 아니면 client requestId는
  `not_observed`일 수 있다. correlation/NEXT의 현재 한계를 숨기지 않았고 구현은
  별도 과제로 남겼다. HTTP AdminDiagnostic과 client runtime/Ops 진단은 별도 표면이다.
- drift 수정: README의 FX-only wrapper 설명을 Order/Portfolio까지 반영하고 오래된
  release 날짜를 조사일의 implementation scope로 정리했다. Finance의 옛 participant
  검사를 현재 account/walletScope 분류 순서로 바로잡고 “real concurrency” 단정을
  관측 기반 conflict로 수정했다. HTTP bound와 Provider/matcher 별도 bound를 대조했다.
- 변경은 이 기록 및 Backend 문서뿐이다. Production/test 코드, type/payload,
  API/DB/UI/request ID/CORS/logging/금융 동작은 변경하지 않았다.
- 검증: 추가 문서 링크/앵커 17개와 주요 코드 조사 경로 확인, Markdown 7개 파일만
  변경 확인, `git diff --check` 통과. 전체 diff 자체 리뷰에서 admin-only/관측·추론
  경계/redaction/bounds/도메인 I/O 예외/중복·모순을 확인했다. 코드·frontend 변경이
  없어 build/typecheck/lint/test는 실행하지 않았다.

## 2026-10-07 — 명시적 cross-currency Wallet Transfer와 Wallet 구조 개편 완료

### 저장소 조사와 transaction boundary

- 작업 시작에 `git fetch origin main`을 실행했다. `main`, HEAD, `origin/main`은 모두
  `7b61f65210b84ee40fe31068fb9e5aa51c60a577` (`지갑구성구조변경3`)이며 working tree는
  clean이었다. 이전 인수인계의 후속 FX+Transfer 제외 문구는 아래 현행 정책으로 대체한다.
- Prisma schema·전체 migration chain·canonical docs·FX quote/execute/fee/provider/
  repricing/replay/write path·Transfer mutation/ledger/idempotency·cash atomic primitives·
  Order reservation/Market/legacy provenance·General TWR/Equity/Daily snapshot·Season
  lifecycle/ranking/settlement·frontend FX/Transfer/account epoch/cache·CI suites를 조사했다.
- 기존 FX public execute는 Quote→lifecycle lock 뒤 자기 transaction에서 quote consume,
  FxExecuteRequest, ExchangeTransaction, 두 원장 leg와 성과 snapshot을 기록한다.
  기존 Transfer public execute도 lifecycle→정렬 wallet lock과 자신의 transaction/replay를
  가진다. 두 public methods를 순차 호출하면 partial commit이므로 composite에서 호출하지 않는다.
- 계산을 다시 구현하지 않고 FX의 provider 준비·eligibility·기존 quote/plan/write path를
  사용할 transaction 내부 entry와 Transfer의 기존 atomic mutation/ledger entry만 분리했다.
  orchestration은 작은 전용 service 하나이며 범용 workflow/saga/queue/Redis 금융 lock은 없다.

### 현행 제품 정책과 API

| 경로 | 사용자 작업 / 금융 의미 |
| --- | --- |
| Securities KRW↔USD | 기존 `환전하기`, Securities FX |
| Securities/Spot/Futures USD 사이 | 기존 `이체하기`, 수수료 0 same-currency Transfer |
| Securities KRW↔Crypto Spot/Futures USD | `이체하기`, 명시적 FX+Transfer composite |

- 네 cross-currency 방향 모두 General/Season에서 지원한다. 입력 amount는 언제나 원래
  source wallet 통화다. Crypto는 계속 USD-only, FX source/target은 계속 Securities다.
  중앙 Funding/Basic/Master Wallet, 주문 자동환전/자동자금사용, Futures 거래는 없다.
- 기존 `POST .../wallet-transfers`와 `.../fx/quote`, `.../fx/execute` 계약은 유지한다.
  신규 API는 `/api/v1/trading-accounts/:accountId/wallet-transfers/quote`와 `/execute`다.
  quote body는 sourceWalletId/destinationWalletId/amount, execute body는 quoteId/key뿐이다.
  client가 rate/fee/최종 금액을 제출하지 않는다. 상세 계약은
  [wallet-transfers-api-contract.md](backend/docs/wallet-transfers-api-contract.md)를 따른다.

### Quote·repricing·atomicity·멱등성

- 기존 FX Quote를 재사용하여 account/direction/currencies/source amount/quoted rate/
  pinned fee rate/gross·fee·net target/provider snapshot/expiry/maxChangeBps를 저장한다.
  기존 Quote만으로 두 wallet ID를 표현할 수 없어 typed `WalletTransferQuote` extension을
  추가했다. 중요 route provenance를 JSON에 숨기지 않는다. SQL trigger가 route 변경을 막는다.
  standalone FX는 이 linked quote를 `QUOTE_MISMATCH`로 거절한다.
- provider refresh/network work는 transaction 전에 끝난다. transaction 내부에서는 lock
  이후 DB wall clock으로 durable DB evidence를 다시 선택한다. 기존 source priority,
  freshness, pinned General/Season fee, Decimal/half-up round8, expiry, maxChangeBps,
  gross/net/fee currency 및 actual repricing writer를 그대로 사용한다. 범위 초과는 재견적이다.
- Quote row lock→General account FOR UPDATE 또는 Season→account→participant NO KEY
  UPDATE→관련 세 wallet ID 오름차순 FOR UPDATE다. 기존 주문/FX/Transfer fence와 맞춘다.
  하나의 locked lifecycle context와 post-wallet-lock DB clock을 두 leg에 공유한다.
- KRW→Crypto: Securities FX→정확한 netTargetAmount USD Transfer.
  Crypto→KRW: 정확한 source USD Transfer→같은 amount의 Securities FX.
  routing Securities USD의 기존 balance/reserved는 최종 그대로이며 새 입금만 FX에 사용된다.
  원래 source 및 각 debit의 balance-reserved 조건은 conditional atomic SQL로 보호한다.
- quote consume·FX debit/credit·Transfer debit/credit·FX execute/exchange·Transfer·
  네 원장 leg·FX snapshot·parent result가 한 Prisma PostgreSQL transaction에 속한다.
  어느 write라도 실패하면 모두 rollback한다. 두 public mutation의 별도 commit은 없다.
- `WalletTransferExecuteRequest`는 committed command만 저장하며 account/key unique,
  quote unique, canonical account+quote requestHash와 최초 response를 가진다.
  같은 account/key/quote는 최초 결과, 다른 quote는 409 conflict다. FX/Transfer leg key는
  서버가 parent UUID에서 생성한다. 사용자 retry는 하나의 parent key만 사용한다.
  ownership은 매번 확인한다. replay는 provider/mutable gate보다 먼저, lock 대기 후에도
  다시 확인하므로 committed command는 account/participant/season 변경 후에도 replay된다.

### Durable evidence·ledger·성과

- parent는 typed FK로 WalletTransferQuote, ExchangeTransaction, WalletTransfer를 각각
  unique 연결한다. ExchangeTransaction의 기존 FxExecuteRequest relation도 유지한다.
  FX source/target 원장과 USD Transfer debit/credit 원장은 각 기존 reference/type을 유지한다.
  네 `balanceAfter`는 FX→Transfer 또는 Transfer→FX의 실제 순서와 일치한다.
- USD Transfer leg는 성과 중립이고 composite의 FX fee/repricing은 standalone FX와 같다.
  총자산 항상 동일이라는 가정은 없다. 기존 `exchange_executed` valuation/snapshot/
  General TWR/Season ranking 의미를 재사용하며 external funding/cash-flow boundary를
  추가하지 않는다. Forward FX snapshot 이후 USD 이동도 총 USD 합계가 같아서 경제적 결과가 같다.

### Frontend

- 기존 account/epoch keyed form과 React Query/navigation/Decimal amount parser를 유지한다.
  selector는 증권 KRW/USD, 암호화폐 · 현물 USD, 암호화폐 · 선물 USD를 표시한다.
  Securities KRW↔USD 조합은 이체 destination에서 disable하고 환전하기를 안내한다.
- USD 이체의 입력→확인→수수료 0→성공 흐름은 유지한다. Cross route는 server quote를 받아
  적용 예정 환율·환전 수수료·예상 수령액·유효 시간을 보여준 뒤 명시적 execute 한 번만 보낸다.
  성공은 실제 보낸 금액·환율·수수료·수령액·원래 두 지갑 잔액을 표시한다.
- 확정된 expiry/rate-change rejection은 새 quote/key로 재견적한다. 불확실한 transport 또는
  응답 계약 오류는 기존 quote/key를 유지하며 local expiry 후에도 committed replay를 시도한다.
  동기 running/completed guard와 mutation retry=false가 이중 submit을 막는다.
- A→B 및 A→B→A의 늦은 quote/success/error는 현재 UI를 변경하지 않는다. 원래 A의
  wallets/ledger·portfolio/equity/performance만 invalidate하고 Season이면 ranking도 갱신한다.
  성공 여부 불확실한 FX 응답도 같은 영향 범위로 갱신한다. 현재 UI에는 별도 cached FX history
  query가 없으며 기존 ledger/서버 FX history API로 FX records를 조회한다. 전체 query clear는 없다.
- 320px·fontScale 2에서도 한 column과 wrapping을 유지한다. 내부 enum을 표시하거나
  고정폭을 늘려 overflow를 숨기지 않는다.

### Migration·persistent DB

- 새 migration은 `20261007120000_add_cross_currency_wallet_transfers` 하나다. Quote route와
  parent execute 두 table, FK/unique/index 및 route immutable/distinct CHECK만 추가한다.
  기존 row/금액/주문/예약금/원장/history를 backfill하거나 재작성하지 않는다.
- 이미 적용된 `20261006160000_pin_order_wallet_and_add_transfers`는 수정/rename/squash하지
  않았다. persistent PostgreSQL 17.11의 applied checksum과 파일 SHA-256이 모두
  `8ffa92165047915f17bfd0f93fc8757de2132acd7521605b427d38af9bc5ccb2`다.
  persistent DB는 read-only status/checksum/기존 schema drift 확인만 했고 새 migration은 pending이다.
- 별도 disposable PostgreSQL 16.15에서 전체 60 migration chain 적용, status 및 schema drift를
  확인했다. SQL은 PostgreSQL 16/17 공통 기능만 사용한다. 테스트는 UTC와 전용 Redis를 사용한다.
  배포 때 새 migration→새 financial writers→새 route 노출 순서를 지킨다. 구버전 FX writer는
  linked transfer quote를 구분하지 못하므로 새 기능과 함께 실행하지 않는다.

### 검증과 regression 평가

- 신규 실제 PG suite: General/Season×Spot/Futures×양방향 8 economic parity 시나리오.
  standalone FX+USD Transfer와 최종 source/routing/destination balance·reservation·FX rate/fee·
  total cash/totalAssetKrw/return·TWR/funding snapshot·ExchangeTransaction·원장 금액을 비교한다.
  두 leg/parent evidence와 네 balanceAfter, idempotent replay/status-change/conflict도 확인한다.
- 13 fault points×2 mode×2 direction=52 rollback 검증. FX/Transfer의 각 debit/credit,
  destination rejection, exchange/transfer/ledger/FX execute/snapshot/parent write failure 후
  모든 금액·예약금·records가 그대로이며 Quote는 active다. 같은 command의 후속 성공도 검증한다.
- 양 모드에서 replay/서로 다른 command/양방향/기존 USD Transfer/standalone FX/Limit BUY
  reservation/Market BUY와 경합한다. deadlock 없이 종료하며 reserved cash를 침범하지 않는다.
  원래 KRW 및 Crypto source의 quote/execute reservation guard, Securities USD available=0에서
  새 입금만 사용하는 reverse route, fee 변경 후 pin 유지, repricing/bps/expiry, provider stale/
  source priority/eligibility/network-before-transaction도 확인한다.
- 실제 PG barrier로 wallet lock 대기 중 Quote/Season/provider가 만료되면 새 command 전체가
  rollback됨을 확인한다. parent insert를 Season 종료 뒤까지 지연하고 동일 command의 waiter가
  committed 최초 결과를 반환하며 각 FX/Transfer/parent가 하나만 생성됨도 확인한다.
- 신규 인증/E2E dispatch 4 cases와 backend route matrix 16 cases, frontend 네 경로×양 모드,
  USD 유지·FX route 차단·quote loading/error/expiry/requote·uncertain retry·response 계약·
  A→B/A→B→A stale success/error·source available·server preview/actual result 테스트를 추가했다.
- browser fixture는 5 폭×3 fontScale×2 mode×2 crypto×2 direction×quote/success=240 layouts와
  기존 USD 12 layouts, 실제 Wallet/FX/ledger/Record navigation을 검증한다. geometry 실패/console
  errors가 없으며 작은 폭/큰 글자 screenshot도 직접 확인했다.
- 기존 Core TWR integration의 closed fixture만 DB clock을 사용하도록 보완했다. 앱/DB 시각차로
  closedAt<openedAt constraint를 위반했으며 제품 lifecycle/성과 gate는 변경하지 않았다.
  새 provider fixture도 두 clock에서 완료된 evidence를 사용한다. freshness 정책 완화는 없다.
- 금융 핵심 불변조건은 실제 DB에서 검증했다. 기존 Order/Market/Limit/General/Season/ranking/
  settlement suites를 재사용했고 자동환전·auto-funding·legacy provenance·Futures trading 변경은 없다.
  독립 PG transaction 두 개, 새 성과 공식, 범용 financial framework 없이 기존 infrastructure와
  두 typed evidence table만 확장했으므로 Trading Class 규모에 맞는 구현이다.

### 최종 gate 결과

| 명령/범위 (Backend=backend/, Frontend=frontend/) | 결과 |
| --- | --- |
| 작업 시작/마지막 `git fetch origin main`, HEAD/branch/status | main/HEAD/origin 모두 `7b61f652...`; 시작 clean, 완료 시 이번 변경만 미커밋 |
| Prisma format/validate/generate | PASS; generated TS 44개 재생성 fingerprint 동일 |
| Fresh PostgreSQL 16.15 migrate deploy/status/schema diff | PASS; 전체 60 migration, up to date, drift 없음 |
| Persistent PostgreSQL 17.11 status/checksum/기존 schema diff | READ-ONLY 확인; 기존 applied migration checksum 일치·기존 schema drift 없음, 새 migration pending |
| Backend typecheck/build/accounts check-only lint | PASS |
| Backend candle check-only lint/format | PASS |
| Backend 전체 unit | 228 suites / 3,663 cases PASS; opt-in 51 suites / 56 cases SKIP |
| CI Core 실제 PostgreSQL/Redis 목록 | 21 suites / 22 cases PASS |
| CI Limit/Market/FX/Spot Transfer + 신규 composite 실제 PostgreSQL 목록 | 15 suites / 16 cases PASS |
| Backend E2E | 2 suites / 376 cases PASS |
| CI candle fixture smoke (dirty 진단 모드) | 24 scenarios PASS, cleanup DB rows/Redis keys=0 |
| Frontend `npm run check` | account/guides check-only lint·typecheck·전체 134 test files PASS |
| Frontend `npm run export:web` | PASS |
| Wallet/FX RN Web + Playwright navigation/fontScale fixture | 이체 252 layouts PASS, navigation PASS, console/geometry errors=0 |
| 전체 `git diff`, 신규 파일, `git diff --check` | 직접 검토; whitespace 오류 없음 |

- Core closed fixture의 DB clock 보완과 신규 Prisma route spec의 기존 mock 패턴 적용 후
  전체 gates를 다시 실행했다. 기존 Order/Home parity fixture도 한 번 timing-sensitive 실패를
  관찰했으나 최종 Limit/Market/FX 전체 목록은 통과했다. 금융 제품 정책을 완화하지 않았다.
- Candle fixture artifact는 `SMOKE_ALLOW_DIRTY=1`, `gitDirty=true`의 진단 결과이며 clean
  release 인증이 아니다. 운영 migration/deploy, 원격 새 GitHub CI, 실제 iOS/Android 기기,
  credential 기반 live provider smoke는 실행하지 않았다. Persistent 설정은 원격 datasource여서
  read-only 검증만 했다. 새 migration은 배포 시 적용해야 한다.
- commit/push/branch 전환은 수행하지 않았다. Wallet 구조 개편의 구현 범위는 완료이며 이후
  Long/Short/Leverage/Isolated/Cross/Liquidation 등은 별도 Crypto Futures 프로젝트다.

### 변경 파일

아래 48개는 이번 작업의 변경/신규 파일 전체다. Generated client는 schema 재생성 결과다.

```text
.github/workflows/ci.yml
HANDOVER.md
backend/README.md
backend/docs/README.md
backend/docs/codex-rulepack.md
backend/docs/fx-api-contract.md
backend/docs/policy-decisions.md
backend/docs/trading-account-finance-api-contract.md
backend/docs/trading-modes-and-accounts.md
backend/docs/wallet-transfers-api-contract.md
backend/docs/wallets-api-contract.md
backend/prisma/migrations/20261007120000_add_cross_currency_wallet_transfers/migration.sql
backend/prisma/schema.prisma
backend/scripts/wallet-fx-transfer-integration.ts
backend/src/fx/fx.module.ts
backend/src/fx/fx.service.ts
backend/src/generated/prisma/browser.ts
backend/src/generated/prisma/client.ts
backend/src/generated/prisma/internal/class.ts
backend/src/generated/prisma/internal/prismaNamespace.ts
backend/src/generated/prisma/internal/prismaNamespaceBrowser.ts
backend/src/generated/prisma/models.ts
backend/src/generated/prisma/models/CashWallet.ts
backend/src/generated/prisma/models/ExchangeTransaction.ts
backend/src/generated/prisma/models/Quote.ts
backend/src/generated/prisma/models/TradingAccount.ts
backend/src/generated/prisma/models/WalletTransfer.ts
backend/src/generated/prisma/models/WalletTransferExecuteRequest.ts
backend/src/generated/prisma/models/WalletTransferQuote.ts
backend/src/portfolio/general-performance-hardening.integration.spec.ts
backend/src/wallets/trading-account-wallet-fx-transfer.service.spec.ts
backend/src/wallets/trading-account-wallet-fx-transfer.service.ts
backend/src/wallets/trading-account-wallet-transfer.service.ts
backend/src/wallets/trading-account-wallets.controller.ts
backend/src/wallets/wallet-fx-transfer.integration.spec.ts
backend/src/wallets/wallets.module.ts
backend/test/app.e2e-spec.ts
frontend/src/features/tradingAccount/api.ts
frontend/src/features/tradingAccount/invalidation.ts
frontend/src/features/wallet/walletIdentity.ts
frontend/src/features/wallet/walletTransfer.test.ts
frontend/src/features/wallet/walletTransfer.ts
frontend/src/screens/wallet/WalletTransferScreen.test.ts
frontend/src/screens/wallet/WalletTransferScreen.tsx
frontend/test/browser/homeMocks.js
frontend/test/browser/rootTabsMocks.js
frontend/test/browser/walletBrowser.cjs
frontend/test/walletTransferHarness.cjs
```

---

## 2026-10-07 — Crypto Spot 주문 provenance와 동일 통화 Wallet Transfer

이 항목은 이전 작업 기록이다. FX 포함 이체의 제외/후속 계획은 위 최신 항목으로 대체한다.

아래 이전 작업 2의 Securities Crypto funding/UI 설명은 **당시 과도기 기록**이다.
이 항목의 주문 provenance·same-currency 정책은 유지한다. 현행 전체 Wallet 정책은
위 최신 작업과 canonical API/finance/order 계약을 따른다.

### 조사와 결정

- 작업 시작에 `git fetch origin main` 재수행. `main`, HEAD 및 `origin/main`은 모두
  `f8ea946014b7cd5073ba791bd102e2414b87b380` (`지갑구조변경2`), working tree clean.
  기준 이후 변경은 없었다. 사용자 요청대로 현재 `main`에 미커밋 변경만 남겼으며
  branch 생성/전환, commit/push, 운영 배포는 수행하지 않았다.
- Quote/Order schema·durable hash/replay·Market Execute·Limit Quote/Create/Reservation/
  Fill/Cancel·matcher Path A/B·Season 종료/exclusion/cleanup/operator·Position 예약·
  cash atomic/guard/failure diagnosis·ledger writer·General/Season finance locks·
  Wallet API·frontend Wallet/Order/FX·navigation/query/invalidation/account epoch·
  integration scripts·현재 문서/HANDOVER를 조사했다. `walletScope: 'securities'`의
  의미를 사용처별로 판단했다. 초기 지급/광고/Securities projection/FX는 유지한다.
- 기존 Order는 wallet provenance를 저장하지 않고 quote, reserve, execute, fill,
  cancel 및 cleanup이 모두 Securities를 다시 조회했다. 자산 타입만 바꾸면 기존 BUY
  예약금이 고아가 된다. Quote도 검증한 지갑을 저장하지 않아 cutover 중 지갑이 바뀔 수 있었다.
- walletId를 별도 중복 저장하는 대신 기존 canonical unique identity
  `(tradingAccountId, cashWalletScope, currencyCode)`를 재사용한다. Quote가 scope를
  pin하고 Order가 상속하며 lifecycle은 이 durable identity만 읽는다.
  SQL CHECK와 scope 변경 금지 trigger, required Order field/no default가 잘못된
  write를 막는다. 기존 account/currency 및 order/quote 관계 guard도 유지한다.
  client request hash의 byte 계약은 바꾸지 않았다. hash는 intent/quoteId를 식별하고
  cash policy는 서버가 quote row에 pin하므로 replay가 새 scope로 재해석되지 않는다.

### 구현과 기존 데이터

- `20261006160000_pin_order_wallet_and_add_transfers` migration:
  기존 **모든 Orders 및 order Quotes**의 scope를 Securities로 backfill한다.
  active legacy Quote도 Securities로 소비하고, legacy submitted Crypto BUY/SELL은
  Securities로 terminal state까지 처리한다. FX Quote는 scope NULL이다.
  balance/reserved/Position/order status 및 기존 timestamps/ledger/성과를 이동하거나
  재작성하지 않는다. 금융 writers 중지→migration→새 server/frontend→writers 재개 순서다.
  기존 server를 migration 후 함께 실행하면 안 된다.
- 신규 Crypto는 모두 Spot: market debit/credit, limit reserve/settle/release와 cleanup이
  `crypto_spot/USD`에 귀속된다. quote wallet과 execution wallet이 같다.
  주식은 Securities KRW/USD, FX는 Securities KRW↔USD다. 기존 Crypto Position은
  account+asset 그대로이며 신규 SELL의 proceeds는 Spot이다. 자동 fallback/자동환전은 없다.
- cash primitive/guard/diagnosis는 caller의 exact expected scope를 required로 받고
  walletId/account/scope/currency 조건을 SQL에서 유지한다. 아무 USD wallet이나
  mutate하는 guard 완화는 없다. fee/gross/net/Position 및 기존 matcher 정책은 같다.
- `WalletTransfer`는 committed command 한 행만 저장한다. source/destination wallet ID,
  USD amount, account/key unique, canonical request hash, executedAt와 최초 응답을 저장한다.
  `POST /api/v1/trading-accounts/:accountId/wallet-transfers`는 동일 계정의 세 USD wallet
  사이만 허용한다. amount는 Decimal(24,8) 문자열, 양수이며 서로 다른 wallet이어야 한다.
- 기존 General account finance fence / Season lifecycle lock 뒤 wallet ID 순서로 row lock.
  post-lock DB clock과 active account/season/window/participant/excluded guard 적용.
  `balance - reserved >= amount` 조건부 source debit, exact-scope destination credit,
  command와 두 ledger leg를 한 PostgreSQL transaction에 기록한다. failed command는
  남지 않는다. 동일 account/key+동일 canonical payload는 최초 결과 replay, 다르면 409.
  ownership은 replay에서도 확인하고 committed replay는 mutable status gate보다 앞선다.
  Season의 같은 command가 wallet lock을 기다리다가 종료 시각을 넘긴 경우도,
  잠금 직후 committed replay를 먼저 읽는다. 새 이체의 종료 경계는 그대로 적용한다.
- ledger는 `wallet_transfer` tx/reference와 같은 Transfer ID로 debit/credit를 연결한다.
  amount/time/account/currency/balanceAfter는 실제 mutation과 일치한다.
  account ledger는 모든 canonical scope를 읽고 walletId/scope 및 transfer 출발·도착
  metadata를 제공한다. foreign wallet/통화/leg/reference 불일치는 fail closed한다.
  FX/adjustment type을 재사용하거나 Transfer를 external funding으로 기록하지 않는다.
- 기존 valuation 산식은 변경하지 않았다. Transfer는 총 cash/asset/PnL/return/TWR/
  ranking에 중립이며 Position·성과 snapshot·external funding boundary를 만들지 않는다.
  Futures는 현금 보관과 USD 이체만 가능하고 reservedAmount에 margin 의미를 넣지 않는다.

### Frontend

- Wallet은 증권 KRW/USD, 암호화폐 · 현물 USD, 암호화폐 · 선물 USD를 scope+currency로
  표시하고 0도 명시한다. 보유 종목은 기존 Position list를 유지한다. Quick Action은
  이체하기/환전하기/원장 보기/주문 내역이다. Crypto OrderPanel은 Spot available을 읽는다.
- Transfer 화면은 세 USD wallet, source available (=balance-reserved), 금액, 확인 요약,
  성공/실패와 같은 key 재시도를 제공한다. KRW/cross-currency/동일 wallet 선택은 실행할 수 없다.
  계정이 바뀌면 account/epoch keyed form을 초기화한다. A→B 및 A→B→A의 늦은 응답은
  현재 성공 UI를 바꾸지 않고 원래 요청 계정의 wallet/ledger cache만 갱신한다.
  응답 account/IDs/scopes/amount/balance 계약과 예약금 누락도 fail closed한다.
- USD 원장은 이체 type/filter와 Korean wallet·route를 표시한다. 내부 enum은 사용자 표시명이 아니다.
  React Query/navigation/FX scope helper와 기존 mutable finance capability를 재사용한다.

### 검증

전용 로컬 PostgreSQL 16 (`spot_wallet_test_final`, UTC)와 Redis를 사용했다.
운영 데이터나 기존 Securities 자금은 변경하지 않았다. 실제 테스트는 생성한 fixture를 정리한다.

| 명령/범위 (Backend=backend/, Frontend=frontend/) | 결과 |
| --- | --- |
| `pnpm exec prisma format`, `validate`, `generate` | PASS; 재생성 전후 42개 generated TS 파일 fingerprint 동일 |
| `pnpm exec prisma migrate deploy`, `status` | PASS; fresh DB 전체 59 migration 적용, 최종 up to date |
| `pnpm exec prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code` | PASS; drift 없음 |
| `pnpm run typecheck`, `pnpm run build`, `pnpm run lint:accounts:check` | PASS |
| `pnpm run lint:candles:check`, `pnpm run format:candles:check` | PASS |
| `pnpm exec jest --runInBand` | 227 suites / 3,647 cases PASS; opt-in 50 suites / 55 cases SKIP |
| 기존 CI Core opt-in PostgreSQL 목록 + `pnpm exec jest --runInBand` | 21 suites / 22 cases PASS |
| 기존 CI Limit/Market/FX 목록 + 신규 Spot/Transfer PG suite | 14 suites / 15 cases PASS |
| `pnpm test:e2e --runInBand` | 2 suites / 372 cases PASS; 신규 Transfer 인증·HTTP 200 dispatch 포함 |
| `CANDLE_PIPELINE_RELEASE_FIXTURE_SMOKE=1 SMOKE_ALLOW_DIRTY=1 pnpm tsx scripts/candle-release-fixture-smoke.ts` | PG/Redis 24 scenarios PASS, cleanup 잔존 DB rows/Redis keys=0; dirty tree 진단 실행 |
| `npm run check` | accounts/guides check-only lint·typecheck·1,612 tests PASS |
| `npm run export:web` | PASS |
| 기존 RN Web/Playwright `frontend/test/browser/walletBrowser.cjs` | 396 layouts + 실제 navigation/holdings/pagination/계정 전환/palettes PASS |
| 전체 `git diff`, 신규 파일 및 `git diff --check` | 직접 검토, whitespace 오류 없음 |

- 신규 `spot-wallet-transfer-integration.ts`는 이전 migration만 적용한 private schema에
  pre-cutover BUY/SELL/active Quote를 삽입하고 실제 cutover SQL을 적용한다. cash/Position/
  order/quote fingerprint가 scope 외에 그대로인 것을 비교한다. legacy BUY fill/cancel,
  SELL fill/cancel, active Quote, Securities ledger 및 orphan reservation=0을 검증한다.
- General/Season 실제 FX→Transfer→Spot Market BUY/SELL, fee/ledger/replay, Securities가
  충분해도 Spot 부족이면 실패, quote 후 Spot drain 시 rollback, limit reservation/
  cancel/replay, matcher snapshot/candle fill·중복, SELL 및 excluded/ended/settled cleanup.
  기존 Core/Limit gate는 국내/미국주식·FX·TWR·ranking·실제 settlement/replay를 포함한다.
- Transfer 양방향/Securities↔Spot/Spot↔Futures, 같은 wallet/KRW/foreign 사용자/같은 사용자
  General↔Season 거절, available/reserved 보호, 동시 8회 같은 command replay,
  다른 payload conflict, 10회 동시 이체·반대 방향 동시이체·limit reserve와 경합,
  credit ledger trigger failure의 전부 rollback 및 원장 foreign metadata 차단을 검증한다.
  Transfer 전후 실제 valuation/TWR/새 generation의 Season ranking과 snapshot 수가 같다.
  실제 PG test barrier로 첫 이체의 commit을 시즌 종료 이후까지 지연하고 두 번째 같은
  command를 wallet lock에서 대기시켰다. 수정 전 SEASON_ENDED를 재현했으며, 수정 후
  같은 결과·단 한 번의 현금 이동·두 ledger leg 및 종료 후 새 command 거절을 검증했다.
- Frontend는 USD 세 개의 서로 다른 값/순서, 0 wallet, loading/error/integrity/status,
  확인/재시도/성공, source available 및 stale A→B/A→B→A를 검증한다. Browser는 320/360/
  430px와 fontScale 1/2 양 모드에서 Transfer summary/success와 text bounds를 검사한다.
  Wallet 그룹/금액/네 action/보유 종목도 작은 폭·큰 글자 조합에서 검사하고 screenshot을 직접 확인했다.

### 한계와 후속 작업

- 원격 GitHub 새 CI, 운영 DB migration/deploy, 실제 iOS/Android 기기 및 credential 기반
  live Binance/KIS smoke는 실행하지 않았다. commit/push 금지 조건 때문에 clean-commit
  candle release artifact도 만들지 않았다. 기존 smoke의 허용된 dirty 진단 모드를 사용했고
  artifact의 `gitDirty=true`를 유지한다 (24개 시나리오 통과를 clean release 인증으로 주장하지 않는다).
- 기존 local PG의 KST 설정은 raw DB timestamp를 9시간 이동시키므로 기존 CI와 같이 UTC로 맞췄다.
  기존 lease 만료 timing test가 한 번 실패했으나 분리 및 전체 Core 재실행은 통과했다.
  기존 가격/FX fixture의 순간적인 unavailable도 관찰하여 정상 evidence를 quote 시계보다
  1초 과거에 두도록 두 fixture를 조정했다. 만료/시장 종료/participant/row-lock 경계와
  production clock/freshness 정책은 변경하지 않았다.
- 금융 잔존 위험은 배포 시 구버전 writer 동시 실행과 PostgreSQL transaction/clock 설정이다.
  이번 변경의 핵심 불변조건은 실제 DB에서 검증했다. 새로운 event bus/Redis 금융 lock/
  queue/wallet framework/Futures abstraction은 없다. 최소 provenance field+Transfer model/service를
  기존 locking/valuation/idempotency 패턴과 결합한 범위다.
- 당시 후속 계획이었던 명시적 FX+Transfer는 위 최신 작업에서 구현했다.
  자동환전과 cross-account/user 송금은 지원하지 않는다. Futures trading은 별도 프로젝트다.

### 변경 파일

아래는 이 작업의 실제 변경/신규 파일 전체다. generated client는 schema의 일관된 재생성 결과다.

```text
.github/workflows/ci.yml
HANDOVER.md
backend/README.md
backend/docs/README.md
backend/docs/codex-rulepack.md
backend/docs/fixtures/wallet-ledger.json
backend/docs/general-account-and-ad-rewards-api-contract.md
backend/docs/orders-api-contract.md
backend/docs/policy-decisions.md
backend/docs/trading-account-finance-api-contract.md
backend/docs/trading-account-orders-api-contract.md
backend/docs/trading-modes-and-accounts.md
backend/docs/wallet-transfers-api-contract.md
backend/docs/wallets-api-contract.md
backend/package.json
backend/prisma/migrations/20261006160000_pin_order_wallet_and_add_transfers/migration.sql
backend/prisma/schema.prisma
backend/scripts/limit-order-idempotent-replay-integration.ts
backend/scripts/limit-order-matching-integration.ts
backend/scripts/market-execution-integration.ts
backend/scripts/order-closed-price-parity-integration.ts
backend/scripts/order-input-policy-integration.ts
backend/scripts/season-lifecycle-lease-integration.ts
backend/scripts/spot-wallet-transfer-integration.ts
backend/scripts/trading-fee-pinning-integration.ts
backend/scripts/trading-tradability-integration.ts
backend/scripts/trading-transaction-time-integration.ts
backend/scripts/wallet-scope-integration.ts
backend/src/fx/fx.service.spec.ts
backend/src/fx/fx.service.ts
backend/src/generated/prisma/browser.ts
backend/src/generated/prisma/client.ts
backend/src/generated/prisma/commonInputTypes.ts
backend/src/generated/prisma/enums.ts
backend/src/generated/prisma/internal/class.ts
backend/src/generated/prisma/internal/prismaNamespace.ts
backend/src/generated/prisma/internal/prismaNamespaceBrowser.ts
backend/src/generated/prisma/models.ts
backend/src/generated/prisma/models/CashWallet.ts
backend/src/generated/prisma/models/Order.ts
backend/src/generated/prisma/models/Quote.ts
backend/src/generated/prisma/models/TradingAccount.ts
backend/src/generated/prisma/models/WalletTransfer.ts
backend/src/mvp-flow.integration.spec.ts
backend/src/orders/general-account-trading.integration.spec.ts
backend/src/orders/limit-order-cancel.service.spec.ts
backend/src/orders/limit-order-cancel.service.ts
backend/src/orders/limit-order-create-no-redis.integration.spec.ts
backend/src/orders/limit-order-create-race.integration.spec.ts
backend/src/orders/limit-order-create.service.spec.ts
backend/src/orders/limit-order-create.service.ts
backend/src/orders/limit-order-execution.service.ts
backend/src/orders/limit-order-matching.liveness.spec.ts
backend/src/orders/limit-order-reservation.integration.spec.ts
backend/src/orders/limit-order-transaction-time.integration.spec.ts
backend/src/orders/order-cash-wallet-policy.ts
backend/src/orders/order-replay-and-cancel-scope.integration.spec.ts
backend/src/orders/order-reservation.service.spec.ts
backend/src/orders/order-reservation.service.ts
backend/src/orders/orders.execute.integration.spec.ts
backend/src/orders/orders.service.spec.ts
backend/src/orders/orders.service.ts
backend/src/seasons/trading-account-trading-scope.integration.spec.ts
backend/src/trading-accounts/general-trading-audit.integration.spec.ts
backend/src/wallets/cash-wallet-atomic.ts
backend/src/wallets/cash-wallet-failure-diagnosis.spec.ts
backend/src/wallets/cash-wallet-failure-diagnosis.ts
backend/src/wallets/cash-wallet-scope.spec.ts
backend/src/wallets/cash-wallet-scope.ts
backend/src/wallets/spot-wallet-transfer.integration.spec.ts
backend/src/wallets/trading-account-wallet-transfer.service.ts
backend/src/wallets/trading-account-wallets.controller.ts
backend/src/wallets/trading-account-wallets.spec.ts
backend/src/wallets/wallets.module.ts
backend/src/wallets/wallets.service.ts
backend/test/app.e2e-spec.ts
frontend/src/app/navigation/WalletStack.tsx
frontend/src/app/navigation/types.ts
frontend/src/features/tradingAccount/api.ts
frontend/src/features/tradingAccount/integrityErrors.ts
frontend/src/features/tradingAccount/invalidation.test.ts
frontend/src/features/tradingAccount/invalidation.ts
frontend/src/features/wallet/api.ts
frontend/src/features/wallet/mapper.ts
frontend/src/features/wallet/transactions.test.ts
frontend/src/features/wallet/transactions.ts
frontend/src/features/wallet/walletIdentity.ts
frontend/src/features/wallet/walletTransfer.test.ts
frontend/src/features/wallet/walletTransfer.ts
frontend/src/screens/home/WalletTransactionsScreen.tsx
frontend/src/screens/home/homeIntegration.test.ts
frontend/src/screens/order/OrderPanel.tsx
frontend/src/screens/wallet/WalletScreen.test.ts
frontend/src/screens/wallet/WalletScreen.tsx
frontend/src/screens/wallet/WalletTransferScreen.test.ts
frontend/src/screens/wallet/WalletTransferScreen.tsx
frontend/src/utils/displayDecimalCoverage.test.ts
frontend/test/browser/homeMocks.js
frontend/test/browser/rootTabsFixture.jsx
frontend/test/browser/rootTabsMocks.js
frontend/test/browser/walletBrowser.cjs
frontend/test/inlineTradingHarness.cjs
frontend/test/tradingUiHarness.cjs
frontend/test/walletTransferHarness.cjs
```

---

## 2026-10-06 — canonical Crypto USD 지갑 활성화와 전체 현금 평가

- 의도: TradingAccount가 증권 KRW/USD와 암호화폐 현물/선물 USD라는 실제 현금 보관
  구조를 갖도록 하되, 기존 돈을 이동하거나 추가 지급하지 않고 모든 지갑의 소유 현금을
  총자산·성과·정산에 일관되게 포함했다. 실제 Crypto Spot 주문 funding과 지갑 UI 전환은
  다음 작업으로 남겼다.
- 시작 시 `git fetch origin main`을 다시 수행했다. 브랜치 `main`, HEAD 및
  `origin/main`은 모두 `4b69fefd0956012944d977371db6b7112f359406`이고 working tree는 clean이었다.
  Prisma/Wallet Scope migration, General/Season provisioning, Wallet/ledger API,
  frontend DTO/mapper/query/화면, integrity/audit/repair/backfill, 주문/예약/FX,
  valuation semantic parity/TWR/Home/Equity/Daily/ranking/settlement/records 및
  직접 wallet을 생성하는 fixtures/benchmark를 수정 전에 조사했다.
- 조사 결과 기존 pure valuation은 이미 USD 현금을 Decimal로 합산하고 position과 같은
  canonical FX evidence를 사용하는 구조였다. 별도 valuation 엔진이나 aggregate balance를
  만들지 않고 Securities 전용 holdings 필터와 입력 shape만 확장했다. Orders의 별도
  post-fill snapshot 입력도 포함한다. Home의 currency→단일 wallet Map은 다중 USD를
  덮어쓰므로 통화별 Decimal 합산으로 바꿨다. 수익률·PnL·ranking/settlement 산식은 같다.
- 작은 공통 helper `canonical-cash-wallets.ts`가 네 identity, zero Crypto 생성 data와
  누락/중복/잘못된 조합 검증만 공유한다. 지갑 subsystem/transfer/margin abstraction은 없다.
  DB의 기존 enum·NOT NULL·scope/currency CHECK·복합 unique도 그대로 재사용한다.
- General open/Season join/dev baseline은 기존 transaction 안에서 Securities KRW/USD +
  Crypto Spot USD + Crypto Futures USD를 생성한다. Crypto balance/reserved는 모두 0이다.
  기존 초기자금, Securities 잔액, initial-grant wallet/reference/금액과 origin snapshot은
  그대로다. General은 계정+4 wallet+grant+origin 7행 원자이며 Season도 기존 participant/
  account/grant/Equity/ranking transaction을 유지한다. #3/#4 wallet 실패 시 전체 rollback,
  중복/동시 개설 및 join/lifecycle 경쟁의 기존 결과를 실제 DB에서 검증했다.
- 기존 계정 보완은 data-only migration
  `20261006130000_provision_canonical_crypto_cash_wallets`로 일괄 수행한다. account→wallet
  table lock과 명시적 transaction 안에서 모든 계정의 Securities KRW/USD를 먼저 검증하고,
  누락된 Crypto USD만 balance/reserved 0으로 INSERT한다. closed/settled 계정도 포함한다.
  identity unique의 ON CONFLICT는 이미 존재하는 Crypto 행을 수정하지 않으며 재실행도
  새 ID/timestamp/ledger를 만들지 않는다. Securities가 손상되면 migration 전체를 중단한다.
  UPDATE/DELETE/자금 추론/분할/원장 생성/관계 재작성/과거 결과 재평가는 없다.
- 배포 경계: **계정 생성과 금융 write를 중지한 상태에서 migration → 새 서버와
  frontend 배포**를 진행한다. 구버전 서버는 두 wallet만 생성하므로 migration과 서버
  교체 사이에 provisioning을 허용하면 안 된다. 적용 시간은 table lock 및 실제 계정 수에
  따라 운영에서 확인해야 한다. GET/일반 요청에서 missing wallet을 생성하는 기능은 없다.
- Account Wallet `GET /api/v1/trading-accounts/:accountId/wallets`는 각 행에 `id`와
  `walletScope`를 추가하고 네 wallet을 반환한다. 정렬은 scope→currency, Securities부터다.
  누락/중복/잘못된 shape는 Season `FINANCIAL_SCOPE_REPAIR_REQUIRED`, General foundation
  `GENERAL_ACCOUNT_INTEGRITY`로 fail-closed한다. 계정 ownership/echo 및 child row scope
  검증은 유지한다. legacy `/wallets`, General-open/FX의 기존 Securities 두-row projection과
  현재 ledger 계약은 유지한다. 새 endpoint/version/장기 compatibility 계층은 만들지 않았다.
- Frontend account DTO는 scope/id를 명시하고 공통 통화 selector는 Securities를 선택한다.
  unscoped legacy/FX 한-row-per-currency projection만 기존 fallback을 허용하며 Crypto/
  unknown/중복 USD를 대체 지갑으로 선택하지 않는다. 계정별 query key/cache/echo 검증,
  화면 구조는 같다. Crypto 행을 먼저 반환하는 fixture로 Wallet 표시와 account switching을
  검증했다. Home total은 전체 현금을 평가하지만 현재 Wallet funding 표시는 Securities다.
- 현금의 source of truth는 PostgreSQL CashWallet이고 valuation은 네 `balanceAmount`를
  정확히 한 번 포함한다. USD 세 지갑은 먼저 합산한 뒤 같은 workflow의 단일 USD/KRW
  evidence로 position과 함께 변환한다. USD 현금이 모두 0이고 USD position이 없으면 FX가
  필요하지 않다. `reservedAmount`는 소유 현금의 예약이며 총자산에서 차감하지 않는다.
  Futures는 cash만 평가하며 position/PnL/collateral/margin/새 reservation 의미는 추가하지 않았다.
- General foundation/audit는 canonical 4개를 검사한다. 성과 origin backfill은 모든 USD
  scope를 조사하여 nonzero Crypto 현금을 무시한 0% baseline을 만들지 않는다. 관련 backfill
  주석·정책의 오래된 “일반거래 미활성” 설명도 실제 무거래/무USD eligibility에 맞췄다.
  Season wallet read 및 공통 valuation 역시 같은 shape를 검사하며 손상을 0으로 숨기지 않는다.
- 주문의 BUY debit/SELL proceeds, market/limit quote-create-reserve-fill-cancel, cash atomic
  guard와 FX는 **여전히 Securities**다. funding 관련 production 코드는 바꾸지 않았다.
  OrdersService 변경은 snapshot holdings 필터 제거 한 곳이다. 기존 submitted Crypto
  order/reservation이나 wallet ledger의 walletId를 이전하지 않았다. 새 지갑에는 정상 서비스
  경로에서 아직 자금을 넣는 writer가 없다. money lock 중 network IO와 cutoff/idempotency/
  account isolation 정책도 그대로다.

### 검증과 한계

- 검증 환경: Node 24.14.1 / pnpm 10.33.0 / PostgreSQL 16.15 UTC / Redis 7.0.15.
  localhost 전용 disposable DB `wallet_scope_activation_test`와 Redis를 사용했다.
  전체 58 migrations를 fresh DB에 적용했다. 운영 DB/실사용자 금융 상태에는 적용하지 않았다.
- 기존 Wallet Scope PostgreSQL suite를 확장했다. 모든 이전 migration으로 만든 private
  schema에서 작업 1·2 SQL을 그대로 실행하고 기존 wallet ID/금액/reserved/정밀 timestamps/
  ledger/order/quote/position/FX/request/Equity/Daily/ranking 및 FK 데이터를 fingerprint로 비교한다.
  closed/settled 이력 보존, 이미 존재하는 Crypto 행 보존, 손상 preflight의 전면 rollback,
  중복/invalid scope-currency 거부, zero-only 보완과 재실행 idempotency를 확인한다.
- 실제 General/Season 서비스로 네 wallet/초기 grant를 검증한다. Crypto=0/no FX의 기존
  결과, 세 USD 양수 balance+USD position의 단일 FX 평가, reservation이 총자산을 줄이지
  않는 것, USD 현금 위치만 변경했을 때 모든 valuation component가 같은 것을 확인했다.
  Wallet API/legacy projection/Home/Portfolio/General TWR/Equity/Daily/live 및 daily ranking/
  settlement/records에서 같은 총자산·수익률을 검증했다. settlement 재호출/cutoff와 계정 간
  mutation 거부, Crypto atomic cash mutation 거부도 포함한다.
- 실제 DB에서 Crypto wallet 삭제 손상을 주입하여 Wallet GET/valuation이 실패하고 행을
  생성하지 않는 것, audit가 이를 찾는 것과 nonzero Crypto USD를 가진 계정의 origin
  backfill 거부를 확인한다. unit parity도 live와 Orders post-fill snapshot의 다중 USD 의미를
  비교한다. 정상 계정 financial fixture에는 zero Crypto를 추가하고 funding 조회는 Securities를
  명시하여 원래의 금액/기대값을 유지했다.

| 실행 명령 (Backend는 backend/, Frontend는 frontend/) | 최종 결과 |
| --- | --- |
| `pnpm exec prisma validate`, `generate` | PASS; schema/generated client 변경 없음 |
| `pnpm exec prisma migrate deploy`, `status` | PASS; 58 migrations 완전 적용 |
| `pnpm exec prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code` | PASS; schema drift 없음 |
| `pnpm run typecheck`, `build` | PASS |
| `pnpm run lint:accounts:check`, `lint:candles:check`, `format:candles:check` | PASS |
| `pnpm exec eslint --no-fix --max-warnings=0 src/wallets/canonical-cash-wallets.ts scripts/wallet-scope-integration.ts` 및 신규 helper/spec/script Prettier check | PASS |
| `pnpm exec jest --runInBand` | 227 suites / 3,644 cases PASS; opt-in 49 suites / 54 cases SKIP |
| `pnpm exec jest --runInBand` + 기존 CI Core account suite 목록/opt-in 환경 | PostgreSQL 21 suites / 22 cases PASS |
| `pnpm exec jest --runInBand` + 기존 CI Limit/Market/FX suite 목록/opt-in 환경 | PostgreSQL 13 suites / 14 cases PASS |
| `pnpm run test:e2e --runInBand` | 2 suites / 370 cases PASS |
| `pnpm run trading-accounts:repair-links`, `repair-ranking-scope`, `audit-general`, `backfill-general-performance` | 실제 DB dry-run PASS; cleanup 후 0 findings/0 writes |
| `npm run check` | lint/typecheck 및 132 test files PASS |
| `npx expo export --platform web` | PASS; product bundle 빌드 가능 |
| `git diff --check`와 신규 파일 포함 전체 diff 직접 검토 | PASS |

- DB gate의 정확한 suite 목록/환경은 [기존 CI](.github/workflows/ci.yml)의 Core account/
  Limit order jobs를 재사용했다. Core에는 작업 1의 Wallet Scope suite와 General/Season
  open/join, 주문/FX, 성과/snapshot/ranking/settlement 경로가 이미 포함된다. 새로운 CI 구조는
  추가하지 않았다. default unit의 skip을 DB gate 생략으로 해석하면 안 된다.
- repair/audit CLI의 zero-findings 결과는 fixtures cleanup 이후의 빈 테스트 DB 결과다.
  손상 감지/정상·기존 금융 상태 검증은 앞의 실제 데이터 fixture suite에서 담당한다.
  테스트 로그는 `/tmp/wallet-scope-activation/logs/`에 남겼고 전용 DB/Redis 서버는 종료했다.
- 실행하지 않은 범위: 운영 DB 적용/실데이터 fingerprint 및 lock 시간, 원격 GitHub CI,
  Native 기기 수동 확인, 변경과 무관한 provider/live smoke 및 다른 opt-in suites,
  synthetic ranking 성능 benchmark. Backend 전체 auto-fix `lint` 대신 저장소/CI가 정의한
  check-only gate를 실행했다. 금융 영향권 Core/Limit DB suite는 생략하지 않았다.
  commit/push/deploy는 수행하지 않았다.
- 최종 diff 검토: provisioning/valuation/API 및 모든 fixture/script/doc 변경을 직접 검토했다.
  추가 index/column/generated dependency/API v2/product Wallet layout 변경은 없고
  기존 주문/FX/reservation funding selector가 Securities에 남아 있음을 확인했다.
  migration의 기존 행/관계/정산 이력 보존과 General/Season 분리를 확인했다.
  작은 identity helper 이외의 구조 확장이나 transfer/margin 엔진은 없다.
- 다음 Crypto Spot routing 작업: quote/market BUY·SELL, limit 생성/reserve/match/fill/
  cancel/reconcile/수수료/ledger의 전체 lifecycle을 crypto_spot/USD로 함께 전환하고
  Wallet UI도 그 시점에 전환해야 한다. 기존 submitted 주문의 Securities 예약금 provenance를
  보존하거나 명시적인 cutover 정책을 먼저 정해야 하며 selector 일괄 치환으로 기존 cancel/
  fill이 새 wallet을 건드리면 안 된다. 미국주식과 FX는 Securities에 남고 Transfer/FX Transfer/
  Futures 금융 의미는 이후 별도 작업이다.
- 현재 정책 기준은 [trading-modes-and-accounts.md](backend/docs/trading-modes-and-accounts.md).
  README, 정책/rulepack과 General/Wallet/account finance/Home 계약을 같은 상태로 갱신했다.
  아래 Wallet Scope foundation 기록은 당시 단계의 역사적 기록이다.

<details>
<summary>이번 작업의 전체 변경 파일 (72개)</summary>

```text
HANDOVER.md
backend/README.md
backend/docs/codex-rulepack.md
backend/docs/general-account-and-ad-rewards-api-contract.md
backend/docs/home-api-contract.md
backend/docs/policy-decisions.md
backend/docs/trading-account-finance-api-contract.md
backend/docs/trading-modes-and-accounts.md
backend/docs/wallets-api-contract.md
backend/prisma/migrations/20261006130000_provision_canonical_crypto_cash_wallets/migration.sql
backend/scripts/backfill-general-performance.ts
backend/scripts/friends-integration.ts
backend/scripts/krx-closed-price-integration.ts
backend/scripts/krx-session-close-recovery-integration.ts
backend/scripts/lib/audit-general-accounts.ts
backend/scripts/lib/backfill-general-performance.ts
backend/scripts/lib/dev-baseline.ts
backend/scripts/limit-order-idempotent-replay-integration.ts
backend/scripts/limit-order-matching-integration.ts
backend/scripts/market-execution-integration.ts
backend/scripts/order-closed-price-parity-integration.ts
backend/scripts/order-input-policy-integration.ts
backend/scripts/ranking-consistency-integration.ts
backend/scripts/ranking-refresh-benchmark.ts
backend/scripts/season-lifecycle-lease-integration.ts
backend/scripts/trading-fee-pinning-integration.ts
backend/scripts/trading-tradability-integration.ts
backend/scripts/trading-transaction-time-integration.ts
backend/scripts/wallet-scope-integration.ts
backend/src/batch/daily-portfolio-snapshot-job.service.spec.ts
backend/src/fx/fx.execute.integration.spec.ts
backend/src/home/home.service.spec.ts
backend/src/home/home.service.ts
backend/src/mvp-flow.integration.spec.ts
backend/src/orders/limit-order-create-no-redis.integration.spec.ts
backend/src/orders/limit-order-create-race.integration.spec.ts
backend/src/orders/limit-order-reservation.integration.spec.ts
backend/src/orders/limit-order-transaction-time.integration.spec.ts
backend/src/orders/order-replay-and-cancel-scope.integration.spec.ts
backend/src/orders/orders.execute.integration.spec.ts
backend/src/orders/orders.service.spec.ts
backend/src/orders/orders.service.ts
backend/src/portfolio/general-performance-hardening.integration.spec.ts
backend/src/portfolio/portfolio-valuation-source-reads.spec.ts
backend/src/portfolio/portfolio-valuation.policy.spec.ts
backend/src/portfolio/portfolio-valuation.policy.ts
backend/src/portfolio/portfolio-valuation.service.spec.ts
backend/src/portfolio/portfolio-valuation.service.ts
backend/src/portfolio/valuation-semantic-parity.spec.ts
backend/src/ranking/season-ranking-scope.integration.spec.ts
backend/src/seasons/seasons.join.integration.spec.ts
backend/src/seasons/seasons.service.ts
backend/src/seasons/trading-account-financial-scope.integration.spec.ts
backend/src/seasons/trading-account-link.integration.spec.ts
backend/src/seasons/trading-account-trading-scope.integration.spec.ts
backend/src/seasons/trading-account.integration.spec.ts
backend/src/trading-accounts/general-account-integrity.ts
backend/src/trading-accounts/general-account.integration.spec.ts
backend/src/trading-accounts/general-accounts.service.ts
backend/src/trading-accounts/general-trading-audit.integration.spec.ts
backend/src/wallets/canonical-cash-wallets.spec.ts
backend/src/wallets/canonical-cash-wallets.ts
backend/src/wallets/trading-account-wallets.spec.ts
backend/src/wallets/wallet-scope.integration.spec.ts
backend/src/wallets/wallets.service.spec.ts
backend/src/wallets/wallets.service.ts
backend/test/app.e2e-spec.ts
frontend/src/features/tradingAccount/api.ts
frontend/src/features/wallet/api.ts
frontend/src/features/wallet/mapper.test.ts
frontend/src/features/wallet/mapper.ts
frontend/src/screens/wallet/WalletScreen.test.ts
```
</details>

## 2026-10-06 — CashWallet Wallet Scope foundation, 기존 금융 동작 유지

- 의도: 향후 증권/암호화폐 현물/암호화폐 선물 자금을 독립적으로 관리할 수 있도록
  CashWallet의 금융 식별 범위를 확장하되, 이번 단계에서는 기존 KRW/USD 금융 동작을
  그대로 유지하고 실제 자금 분리·지갑 생성·이체·주문 routing은 후속 작업으로 남겼다.
- 시작 브랜치 `main`, HEAD `9a8fb765f0a14a4ae3c0cff9e51195fdf636bc9f`, clean tree를 확인했다.
  기존 schema/migrations, General/Season provisioning, wallet/ledger/API, 금융 integrity,
  주문/예약/FX, valuation/TWR/snapshot/ranking/settlement, scripts/fixtures와 canonical docs를
  조사했다. 기존 `cash-wallet-scope.ts`는 계정 소유권 guard였으며 지갑 종류를 뜻하지 않았다.
- `WalletScope`는 저장소 enum convention에 맞춘 `securities`, `crypto_spot`, `crypto_futures`다.
  식별자를 `(tradingAccountId, walletScope, currencyCode)`로 바꾸고 DB CHECK로 Securities는
  KRW/USD, Crypto Spot/Futures는 USD만 허용한다. 새 일반/시즌 계정은 Securities KRW/USD
  두 개만 생성하며 초기자금과 initial-grant 원장은 같다. 미국주식과 현재 Crypto 현물 주문도
  계속 Securities USD를 사용한다. 추가 지갑 abstraction, transfer/margin 의미는 도입하지 않았다.
- migration `20261006120000_add_cash_wallet_scope`는 명시적 transaction 안에서 enum과
  NOT NULL/default column, CHECK 및 새 복합 unique를 추가한 뒤 이전 unique를 제거한다.
  기존 행은 constant default로 Securities에 분류한다. UPDATE/DELETE/INSERT 없이 기존 ID,
  계정·통화·잔액·예약금·created/updated timestamps·원장 및 금융 FK 관계를 보존한다.
  기존 account index는 유지하고 미래를 추측한 추가 index는 만들지 않았다.
- 배포 순서는 migration → 재생성 Prisma client를 포함한 서버다. migration은 CashWallet
  table lock과 CHECK/index 검증을 수행하므로 운영 적용 시간은 실제 데이터 규모에 따라
  확인해야 한다. SQL 전용 CHECK는 Prisma drift 검사의 범위 밖이므로 실제 DB catalog와
  제약 위반 integration을 별도로 확인했다. DB 초기화도 `migrate deploy` 경로를 사용한다.
- 현재 조회·원자적 mutation·실패 진단·General integrity/audit 및 valuation 입력을 Securities에
  고정했다. `balanceAmount`는 총 현금, `reservedAmount`는 submitted limit BUY 예약금,
  available은 그 차이라는 의미와 모든 금융 산식을 유지한다. 기존 `/api/v1` request/response에
  walletScope를 노출하지 않았으며 Frontend 구현도 변경하지 않았다.
- 신규 실제 PostgreSQL 검증은 모든 이전 migration으로 만든 private schema의 General/Season
  wallet·ledger·order·quote·FX/request 데이터를 fingerprint로 비교한다. migration 성공 전후
  모든 기존 행이 같고, 늦은 DDL 실패도 transaction rollback되는 것을 확인했다. 동일 identity
  중복, null/unknown scope 및 Crypto/KRW를 거부하고 세 USD scope의 공존을 검증한다.
- 실제 General/Season 서비스 provisioning·자금 지급과, 추가 scope sentinel을 넣었을 때의
  기존 Wallet/ledger/Home/valuation/TWR를 검증했다. 기존 예약금 함수의 Crypto mutation 거부,
  잘못된 account 거부, 세 USD 중 Securities 선택도 확인한다. 관련 unit/fixture의 기존 공개
  응답과 금융 기대값은 유지했다. 새 DB suite를 기존 Core account CI gate에 포함했다.
- 검증 환경: Node 24.14.1, pnpm 10.33.0, PostgreSQL 16.15(UTC), Redis 7.0.15.
  `/tmp/wallet-scope-validation/` 아래에 도구와 localhost 전용 테스트 DB/Redis를 격리했다.
  실제 서비스 DB·사용자 자금에는 적용하지 않았다. 신규 금융 fixture script도 기존 integration
  패턴에 맞춰 localhost DB만 허용한다. test DB에 전체 57 migrations를 적용했고 검증 서버는 종료했다.
- Backend 명령/결과: `pnpm exec prisma generate`/`validate`, `migrate deploy`/`status`,
  `migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code` PASS.
  generated Prisma 41개 파일은 재생성 전후 hash가 같았다. `pnpm run typecheck`/`build`,
  `lint:accounts:check`, `lint:candles:check`, `format:candles:check` PASS. 신규 scope script/guard/spec
  별도 check-only ESLint와 format 검사도 PASS.
- `pnpm exec jest --runInBand`: 226 suites / 3,636 cases PASS, opt-in 49 suites / 54 cases SKIP.
  `.github/workflows/ci.yml`의 opt-in 환경·suite 목록으로 별도 실행한 Core account
  21 suites / 22 cases와 Market/Limit·FX 13 suites / 14 cases PASS. 이들은 실제 PostgreSQL에서
  General/Season 격리·join rollback/concurrency·주문/FX·reservation/cancel/fill·TWR·snapshot·
  ranking/settlement 금융 경로를 검증한다. 신규 Wallet Scope DB suite의 최종 단독 실행도 PASS.
- `pnpm run test:e2e --runInBand`: 2 suites / 370 cases PASS. Frontend는 변경 없이
  `node --test src/features/wallet/*.test.ts src/screens/wallet/*.test.ts`로 기존 7개 test file PASS.
  repair-links/repair-ranking-scope/audit-general/backfill-general-performance 네 도구는
  disposable DB에서 dry-run/read-only PASS. cleanup 후 계정이 0개였으므로 이 dry-run 결과를
  운영 데이터 audit 결과로 해석하지 않는다. 금융 fixture가 있는 검증은 별도 DB suite가 담당한다.
- 실행하지 않은 범위: 실제 운영 DB 적용·실데이터 fingerprint, 원격 GitHub CI 실행, Native
  기기 검증, 변경과 무관한 provider/live smoke 및 다른 opt-in suites. Backend 전체 `lint`는
  auto-fix이며 CI가 명시한 기존 범위 밖 lint debt가 있어 대신 정의된 check-only gate를 사용했다.
  금융 영향권의 기존 DB gate는 생략하지 않았다. 로그는 `/tmp/wallet-scope-validation/logs/`에
  있으며 임시 artifact다. commit/push/deploy는 수행하지 않았다.
- 최종 검토: 직접 전체 diff와 신규 파일을 검토했고 관련 없는 format 변경을 제거했다.
  기존 복합 key 사용은 과거 migration/그 검증에만 남는다. 스키마·FK·공개 API 호환성,
  General/Season 및 향후 다중 USD 표현을 확인했고 `git diff --check` PASS.
- 후속 작업 2: Crypto 지갑 provisioning/API 식별·권한·transfer 원장/idempotency 정책과
  실제 주문 routing을 구현하기 전에 전체 scope의 valuation/TWR/snapshot/ranking/settlement
  포함 정책을 정해야 한다. 현재의 Securities 전용 조회는 전체 scope 집계가 아니다.
  기존 USD 자금 분리·Futures collateral/margin/position 및 금융 의미는 이번 작업에 없다.
- 정책 기준: [trading-modes-and-accounts.md](backend/docs/trading-modes-and-accounts.md)의
  current Wallet Scope section. README, policy-decisions, account/finance/wallet 계약 및
  codex-rulepack도 같은 현재 정책을 기록한다.

<details>
<summary>이번 작업의 전체 변경 파일 (68개)</summary>

```text
.github/workflows/ci.yml
HANDOVER.md
backend/README.md
backend/docs/codex-rulepack.md
backend/docs/general-account-and-ad-rewards-api-contract.md
backend/docs/policy-decisions.md
backend/docs/trading-account-finance-api-contract.md
backend/docs/trading-modes-and-accounts.md
backend/docs/wallets-api-contract.md
backend/prisma/migrations/20261006120000_add_cash_wallet_scope/migration.sql
backend/prisma/schema.prisma
backend/scripts/lib/audit-general-accounts.ts
backend/scripts/lib/backfill-general-performance.ts
backend/scripts/lib/dev-baseline.ts
backend/scripts/market-execution-integration.ts
backend/scripts/order-closed-price-parity-integration.ts
backend/scripts/order-input-policy-integration.ts
backend/scripts/ranking-consistency-integration.ts
backend/scripts/trading-tradability-integration.ts
backend/scripts/trading-transaction-time-integration.ts
backend/scripts/wallet-scope-integration.ts
backend/src/ad-rewards/ad-reward.service.ts
backend/src/batch/daily-portfolio-snapshot-job.service.spec.ts
backend/src/fx/fx-trading-account-scope.spec.ts
backend/src/fx/fx.service.spec.ts
backend/src/fx/fx.service.ts
backend/src/fx/general-account-fx.integration.spec.ts
backend/src/generated/prisma/commonInputTypes.ts
backend/src/generated/prisma/enums.ts
backend/src/generated/prisma/internal/class.ts
backend/src/generated/prisma/internal/prismaNamespace.ts
backend/src/generated/prisma/internal/prismaNamespaceBrowser.ts
backend/src/generated/prisma/models/CashWallet.ts
backend/src/home/home.service.spec.ts
backend/src/home/home.service.ts
backend/src/orders/general-account-trading.integration.spec.ts
backend/src/orders/limit-order-cancel.service.spec.ts
backend/src/orders/limit-order-cancel.service.ts
backend/src/orders/limit-order-create.service.spec.ts
backend/src/orders/limit-order-create.service.ts
backend/src/orders/limit-order-execution.service.ts
backend/src/orders/order-reservation.service.spec.ts
backend/src/orders/order-reservation.service.ts
backend/src/orders/orders.service.spec.ts
backend/src/orders/orders.service.ts
backend/src/portfolio/portfolio-valuation-source-reads.spec.ts
backend/src/portfolio/portfolio-valuation.policy.spec.ts
backend/src/portfolio/portfolio-valuation.policy.ts
backend/src/portfolio/portfolio-valuation.service.spec.ts
backend/src/portfolio/portfolio-valuation.service.ts
backend/src/portfolio/valuation-semantic-parity.spec.ts
backend/src/records/records.service.spec.ts
backend/src/seasons/seasons.service.ts
backend/src/seasons/trading-account-schema.spec.ts
backend/src/seasons/trading-account.integration.spec.ts
backend/src/trading-accounts/general-account-integrity.ts
backend/src/trading-accounts/general-account.integration.spec.ts
backend/src/trading-accounts/general-accounts.service.ts
backend/src/wallets/cash-wallet-atomic.ts
backend/src/wallets/cash-wallet-failure-diagnosis.spec.ts
backend/src/wallets/cash-wallet-failure-diagnosis.ts
backend/src/wallets/cash-wallet-scope.spec.ts
backend/src/wallets/cash-wallet-scope.ts
backend/src/wallets/trading-account-wallets.spec.ts
backend/src/wallets/wallet-scope.integration.spec.ts
backend/src/wallets/wallets.service.spec.ts
backend/src/wallets/wallets.service.ts
backend/test/app.e2e-spec.ts
```

</details>

## 2026-10-06 — 홈 시즌 카드의 티어 엠블럼 중심 재설계

- 의도: 시즌 홈 카드의 정보 중심을 텍스트 지표에서 티어 엠블럼으로 옮겨 시즌 성취를
  즉시 인지하도록 하면서 기존 계정/랭킹 데이터 의미와 금융 앱의 정돈된 UI를 유지했다.
- 시작/종료 HEAD는 `364493707f868a41eb68de236accc2c554810aff`, 기존 브랜치는
  `codex/fix-friends-profile-image-ci`다. 원격 main은 `3acf7f7e1b09602120cc17fce8791d1a1c760bb3`.
  브랜치/워크트리 생성, checkout/reset/rebase, commit/push/merge는 수행하지 않았다.
- 제공 프레임 6개와 고래 원본을 보존하고 512px 투명 PNG 파생 자산을 사용한다.
  Bronze~Diamond는 같은 개미 SVG의 발전형으로, Platinum에 날개를 추가하고
  Diamond는 날개와 제한적인 결정 면을 유지한다. Whale은 제공 프레임+고래+낮은 보조 파도다.
- Home 전용 tierPresentation에서만 backend master를 Whale로 표시한다.
  선택 계정의 seasonId와 daily/provisional·settled/final, getRankingTier의 기존 fallback을 보존한다.
  backend/DB/API/계산/정산/보상 및 다른 화면의 master 명칭은 변경하지 않았다.
- 티어별 Light/Dark 배경/테두리, 132–160px 엠블럼, 티어명, 시즌명, 프로필과 #순위를 표시한다.
  기존 metric label은 제거하고 홈 변경 버튼을 44px 양방향 화살표로 바꿨다.
  기존 Bottom Sheet/선택 정책/상태 안내와 일반 계정의 티어 없는 구성을 유지한다.
- loading/error/null/unknown은 특정 티어를 추측하지 않는 중립 UI다. 오류에는 안내를 노출하고
  캐시가 남아 있어도 정상 티어로 표시하지 않는다. 큰 글꼴은 세로 배치로 전환한다.
- 검증: accounts/guides lint, typecheck, 관련 Home/Ranking 테스트, Web export,
  git diff --check PASS. 신규 tier browser 173 기록, 기존 Home 244, HOT 96,
  Home/Market 96, root tabs 756 layout+96 ranking flows PASS. 캡처와 전체 diff를 재검토했다.
- 전체 npm run check는 1,552개 중 1,546 PASS / **기존 TabBarButton 테스트 6 FAIL**이다.
  시작 HEAD의 임시 snapshot에서도 같은 #aaa/undefined 실패를 재현했다.
  이를 PASS로 취급하지 않으며 unrelated 탭 수정은 하지 않았다.
  Android/iOS 실제 runtime 및 기기 screen reader는 **NOT_RUN**이다.
- 상세 구조/자산 mapping/테스트/시각 증거: [frontend/docs/home-tier-card.md](frontend/docs/home-tier-card.md).

## 2026-10-06 — Core account PostgreSQL CI의 Friends PATCH 회귀 수정

- 시작/로컬 검증 HEAD: `3acf7f7e1b09602120cc17fce8791d1a1c760bb3`
  (`프로필 사진 갤러리 선택 기능`). `git fetch origin main` 후 동일 HEAD와 clean tree를 확인했다.
- 원인: `backend/scripts/friends-integration.ts`가 privacy 복구·nickname 변경 PATCH /me에
  `profileImageUrl: null`도 보내고 200을 기대했다. 새 read-only 정책에 따른 400이 정상이다.
  해당 필드 한 줄만 제거했고 기존 Friends/Privacy/Ranking 검증을 유지했다.
- AuthService의 PROFILE_IMAGE_READ_ONLY와 upload/delete API, Storage, Frontend, schema,
  migration, Friends/Ranking/금융 로직은 변경하지 않았다. 중복 read-only 테스트도 추가하지 않았다.
- repository 사용처를 다시 검색했다. 다른 production/integration legacy PATCH write는 없으며,
  응답/DTO/null fixture와 기존 URL/null 거부 테스트는 유지했다. Friends 현행 계약 문서는
  사진을 PATCH할 수 있다고 설명하지 않아 수정하지 않았다. 과거 investigation은 보존했다.
- 아래 프로필 사진 기록의 Friends 참조 조사 오류와 최종 반영 commit 메타데이터를 바로잡았다.
- PostgreSQL 16.15(UTC)·Redis 7.0.15를 /tmp/localhost에 격리해 기존 migration만 적용했다.
  Node 24.14.1·pnpm 10.33.0 사용. 수정 전 Friends 단독 1 case FAIL(200 기대/400 응답),
  수정 후 같은 DB에서 1 case PASS. CI와 같은 Core account 20 suites/21 cases PASS,
  migration status/drift 및 세 repair/audit dry-run PASS.
- 기존 Auth/Profile Image unit 7 suites/81 cases PASS. Canonical Release-critical E2E
  2 suites/370 cases PASS(기존 Profile Image 8 cases 포함). URL/null PATCH 400과
  nickname/portfolioPublic PATCH 200을 유지한다.
- 추가 범위: Backend CI gated lint/format/typecheck/build와 unit 3,603 cases PASS
  (opt-in 53 cases SKIP); Frontend lint/typecheck/tests 1,532 cases 및 Web export PASS.
  Candle fixture 24 scenarios는 기능 PASS이나 SMOKE_ALLOW_DIRTY=1/gitDirty=true이므로
  clean-commit release artifact gate PASS로 취급하지 않는다.
- 추가 Limit 전체 검사는 첫 실행에서 valuation/freshness 관련 2 cases FAIL, 다른 검사 종료 후
  새 DB의 동일 범위 재실행에서 input-policy ASSET_PRICE_UNAVAILABLE 1 case FAIL였다.
  input-policy는 실제 opt-in 플래그를 켠 단독 재실행에서 PASS였다. 해당 금융 코드/기대값은
  변경하지 않았으며, 전체 로컬 6/6 PASS를 주장하지 않는다.
- 실제 GitHub CI 기준 실행은 [37355544967](https://github.com/windowsjd/trading_app/actions/runs/37355544967):
  Core account FAIL, 나머지 5 jobs PASS. 수정 후 원격 6개 job 결과는 draft PR의 CI에서 확인한다.
- 로그: `/tmp/core-account-ci-tools/`의 friends-before/after, core-*, auth-unit,
  release-e2e, backend-*, frontend-*, limit-*, candle-* 파일. /tmp 증거는 임시 artifact이다.

## 2026-10-06 — Settings 프로필 사진 갤러리 선택·업로드·교체·삭제

의도: 기존 profileImageUrl / ProfileAvatar 표시 계약을 유지하면서,
사용자가 Settings에서 기기 갤러리의 이미지를 선택해
관리형 Object Storage에 프로필 사진을 업로드·교체·삭제할 수 있도록 하기 위함.
프로필 이미지는 Backend 인증 경계를 통해 업로드하며,
PostgreSQL의 User.profileImageUrl을 표시 상태의 Source of Truth로 유지한다.

구현과 자동화/Web 검증을 마쳤다. 운영 Storage 연결 및 Native 실기기 검증은
실행하지 않았고, Backend 전체 lint는 시작 HEAD에도 존재한 위반으로 실패한다.
이 항목들을 PASS 또는 운영 배포 완료로 취급하지 않는다.

1. **작업 시작 HEAD / 최종 반영 commit**: 시작은
   `77717511390bcc8b16c0a59c562eab6dd6a4897d`
   (`상단 아이콘 추가 및 홈 아이콘 변경`), 이후 실제 반영 commit은
   `3acf7f7e1b09602120cc17fce8791d1a1c760bb3` (`프로필 사진 갤러리 선택 기능`)이다.
   시작 working tree는 clean이었고, fetch 후 당시 origin/main과 일치함을 확인했다.
2. **기존 구조**: PostgreSQL User.profileImageUrl nullable 문자열을 GET /me,
   Ranking, Friends, UserSeasonSummary가 읽는다. Home/My는 공유 me query를 사용한다.
   기존 ProfileAvatar의 URL 검증, Image 실패 fallback, URL 변경 처리를 재사용한다.
3. **write path 조사**: 실제 서비스의 기존 write는 AuthService.updateMe의
   PATCH /me뿐이었다. Frontend UpdateMeBody에는 필드가 있었으나 사용하는 화면은
   없었다. 테스트 fixture/generated 참조 외에 Friends PostgreSQL integration이
   실제 PATCH /me body로 profileImageUrl: null을 보내는 legacy write가 남아 있었다.
   이를 단순 null fixture로 분류한 것은 조사 오류였다. 새 read-only 계약으로 400이
   발생했으며, 후속 CI 회귀 수정에서 해당 요청 필드만 제거했다.
4. **Storage architecture**: 기기 갤러리 → Expo normalization → 인증 multipart
   Backend → 메모리 검증 → S3-compatible PutObject → DB URL → 기존 Avatar.
   presigned upload, 디스크 저장, binary DB, queue/worker를 추가하지 않았다.
5. **dependency**: Frontend expo-image-picker `~55.0.24`,
   expo-image-manipulator `~55.0.21` (전이 expo-image-loader 포함);
   Backend @aws-sdk/client-s3 `^3.1146.0`. 기존 npm/pnpm lockfile을 함께 갱신했다.
6. **upload API**: `POST /api/v1/me/profile-image`, Bearer JWT, 정확히 하나의
   multipart `file`, text field 금지, 200 CurrentUserResponse. userId는 기존
   request.user.userId만 사용하며 다른 사용자를 지정할 수 없다.
7. **delete API**: `DELETE /api/v1/me/profile-image`, 동일 인증과 200 응답.
   사진 없음/반복 삭제도 null로 성공한다. Storage 미설정이면 두 변경 API만 503이다.
8. **파일 검증**: 최대 2 MiB = 2,097,152 bytes, image/jpeg, 실제 Buffer와 크기 일치,
   SOI/SOF/테이블/scan/EOI의 경계 및 정사각형 1–512 px 검사. SVG/HTML,
   가짜 MIME/signature-only/truncation/trailing bytes/과대·비정사각형을 거부한다.
   APP/COM 메타데이터를 제거한다. 완전한 서버 pixel decoder/re-encoder는 아니다.
9. **key / URL**: `profile-images/{authenticatedUserId}/{serverUUIDv4}.jpg`.
   원본 filename과 client URL을 사용하지 않는다. 설정된 public base에 key를 붙여
   image/jpeg 및 `public, max-age=31536000, immutable`로 저장한다. 변경마다 새 URL이다.
10. **교체**: active 확인 → 새 object upload → 짧은 DB transaction에서 사용자 row
    FOR UPDATE → 최신 이전 URL 확인/active 재검사/새 URL 저장 → commit → 이전 managed
    object best-effort 삭제. DB 실패와 모호한 upload 실패는 새 object cleanup을 시도한다.
    Storage 호출은 transaction 밖에 있고, cleanup 실패가 성공한 URL 변경을 되돌리지 않는다.
11. **삭제**: 같은 row lock → URL null → commit → 이전 managed object best-effort 삭제.
    DB 실패면 object를 삭제하지 않는다. cleanup 실패는 bounded event/userId/operation만
    기록한다. 업로드 total timeout 10초, cleanup 5초로 제한했다.
12. **PATCH /me**: profileImageUrl을 포함하면 string/null 모두 400
    PROFILE_IMAGE_READ_ONLY로 전체 PATCH를 거부한다. nickname/portfolioPublic 계약은 유지한다.
13. **Settings UI**: 기존 ProfileAvatar와 ActionPressable을 쓰는 프로필 사진 카드.
    현재 사진이 없으면 사진 추가, 있으면 사진 변경/사진 삭제. 편집 surface는 Settings뿐이다.
14. **gallery / permission**: 단일 이미지 library picker만 제공한다.
    iOS 사진 권한 및 limited access 처리, Android system picker, Web file chooser.
    camera/microphone 권한은 Expo plugin과 Android manifest merge에서 제외한다.
    Android 광범위 새 권한을 추가하지 않았다. Web picker는 user activation 안에서 연다.
15. **normalization**: native square editor 후 decode된 방향/크기로 다시 정사각형을
    보장한다. Web은 중앙 crop, 최대 512 px, 작은 사진 확대 없음, JPEG quality 0.85.
    원본 32 MiB 초과 또는 4천만 pixel 초과를 조작 전에 거부한다. EXIF/base64 요청 없음.
    조작 context/ImageRef와 Web blob URL을 해제한다.
16. **loading / error**: select/upload/delete 전체를 ref로 직렬화하고 action을 잠근다.
    취소 시 API 호출 없음. 권한·크기·처리·upload/delete 실패를 한국어 inline 안내로 표시한다.
    실패 시 기존 Avatar 유지. picker 중 화면을 떠나면 전송하지 않고, 이미 전송한 요청의
    성공은 같은 세션의 공유 cache에 반영한다. logout/다른 세션의 늦은 응답은 무시한다.
17. **cache**: me의 in-flight read를 취소하고 기존 cache에 profileImageUrl만 merge한다.
    nickname/privacy의 동시 저장을 덮지 않으며 ranking list와 본인 userSeasonSummary만
    invalidate한다. global clear/reset/refetch는 없다. privacy mutation도 자기 필드만 merge한다.
18. **화면 전파**: Home/My 공유 me cache는 즉시 반영, Ranking은 targeted refetch.
    Friends DTO는 viewer를 제외하므로 친구의 사진은 기존 조회로 반영된다. record list/detail에는
    Avatar가 없어서 cache를 건드리지 않는다. 다른 기기에는 다음 fetch에 반영된다.
19. **legacy URL**: 기존 외부 URL 표시를 유지한다. 교체/삭제 시 DB 값만 변경하고 외부
    URL로 DELETE 요청하지 않는다. 같은 public base + 같은 owner + 정확한 UUIDv4 key만
    삭제한다. 다른 사용자, query/fragment, encoding/alias/traversal은 삭제 대상이 아니다.
20. **변경 파일과 이유**: 아래 표. 기존 Avatar/금융 기능/DB schema 구현은 변경하지 않았다.
21. **DB migration**: 0개. 기존 nullable User.profileImageUrl만 사용한다.
22. **env / deployment**: 아래 운영 설정. credential 실제 값은 기록하지 않았다.
    모두 빈 값이면 사진 변경 기능만 503, 일부 누락/잘못된 설정은 중앙 validator에서 boot 실패.
23. **Backend 검증**: typecheck/build, 변경 운영 코드 및 신규 spec/E2E check-only lint PASS.
    focused 6 suites/83 cases, 전체 unit 226 suites/3,603 cases PASS
    (opt-in 48 suites/53 cases SKIP), 전체 HTTP E2E 2 suites/370 cases PASS.
    새 HTTP 8 cases는 실제 Nest guard/controller/multipart/error envelope를 사용하고
    DB·Storage만 mock한다. 실제 PostgreSQL에 대한 신규 row-lock 동시성 검증은 NOT_RUN.
24. **Frontend 검증**: npm run check (accounts/guides lint + typecheck + tests) PASS,
    typecheck 별도 PASS, npm run export:web PASS. Node 기본 test reporter의 126은
    test file 수이며 개별 case 수가 아니다. 관련 tests를 isolation 없이 별도 실행한
    실제 개별 결과는 10 suites/46 cases PASS이다.
25. **Web 검증**: Playwright 실제 Expo Web picker/manipulator, multipart local HTTP,
    Backend JPEG validator를 사용했다. 1600×900 PNG → 512×512 JPEG 4,304 bytes,
    EXIF orientation 6 JPEG → 올바른 회전/crop 및 메타데이터 제거(2,795 bytes),
    16×16 원본은 확대하지 않음(760 bytes). 취소/성공/교체/실패/삭제/reload,
    Home/My/Ranking 사진 반영 PASS. light/dark × 320/360/390/430 × fontScale 1/1.5/2
    24 Settings layout의 clipping 검사 및 캡처 확인 PASS. 별도로 320px/fontScale 2에서
    light/dark의 실제 upload/delete 대기 4 layouts도 문구/disabled/clipping PASS.
    기존 Avatar/설정 회귀 336 layouts PASS.
    DB/Storage 경계는 fixture이므로 실제 업로드 provider 검증은 아니다.
26. **Android**: 실행 가능한 adb/emulator/device 없음. 실제 권한/gallery/crop/orientation/
    큰 사진/cancel/upload/delete/reload는 NOT_RUN / NOT_VERIFIED. SDK mock 테스트만 PASS.
27. **iOS**: iOS runtime/project/device 없음. Photos/limited access/picker/crop/upload/delete/
    reload는 NOT_RUN / NOT_VERIFIED. SDK mock 테스트만 PASS.
28. **상태**: 자동화·Web·변경 코드 lint는 PASS. Backend 전체 lint는 FAIL:
    1,762건 = 1,716 errors + 46 warnings. HEAD archive baseline과 최종 전체 check 결과가
    동일하다. 관련 없는 기존 위반을 auto-fix하지 않았다. Native, 실제 Storage/public GET,
    새 실제 DB integration 및 production 배포는 NOT_RUN / NOT_VERIFIED.
29. **전체 diff 자체 검토**: tracked diff와 신규 source/spec/fixture/browser 파일을 검토하고
    요구한 Frontend/Backend/Security/기존 Avatar/scope와 대조했다. `git diff --check` PASS.
    금융 API/계산, access/refresh/session rotation 정책, 기존 screen layout은 그대로다.
30. **HANDOVER**: 이 기록과 backend/docs/auth-api-contract.md에 API/정규화/cleanup/cache/
    legacy/env/검증/운영 한계를 남겼다. 이전 작업 기록을 보존했다.
31. **남은 위험 / 후속**: Native binary를 rebuild하고 양 플랫폼 실기기 검증을 수행한다.
    운영 bucket/public host/credential을 provision하고 public GET과 실제 upload/delete를 확인한다.
    실제 PostgreSQL에서 동시 upload/delete row lock 동작을 검증한다. best-effort cleanup의
    orphan은 운영 후속으로 확인하며 별도 queue/worker는 없다. origin 삭제 후에도 immutable
    browser/CDN cache에 예전 사진이 남을 수 있어 필요 시 provider purge를 수행한다.
    저장소 전체 기존 lint debt와 opt-in DB/provider suite는 별도 후속이다.

변경 파일(동일 접두부의 source/spec를 묶음):

| 파일 | 이유 |
| --- | --- |
| backend/src/auth/profile-image.config.ts, profile-image.config.spec.ts | Storage 설정/disabled/secret-safe 검증 |
| backend/src/auth/profile-image.validation.ts, profile-image.validation.spec.ts | 크기/JPEG 구조/메타데이터 검증 |
| backend/src/auth/profile-image-storage.service.ts, profile-image-storage.service.spec.ts | S3-compatible upload/delete와 안전한 managed key |
| backend/src/auth/profile-image.service.ts, profile-image.service.spec.ts | DB canonical URL/row lock/보상 cleanup |
| backend/src/auth/profile-image.controller.ts, profile-image-upload.interceptor.ts | 보호된 HTTP API/memory multipart limits |
| backend/src/auth/auth.module.ts | 새 controller/provider wiring |
| backend/src/auth/auth.service.ts, auth.types.ts, auth.service.spec.ts | PATCH 직접 URL write 차단/기존 필드 회귀 |
| backend/src/common/env-validation.ts, backend/.env.example | 중앙 env validation/빈 설정 예시 |
| backend/test/profile-image.e2e-spec.ts, test/fixtures/profile-image.jpg | 실제 HTTP 경계 및 합성 JPEG fixture |
| backend/package.json, pnpm-lock.yaml | S3 SDK와 전이 dependency lock |
| backend/docs/auth-api-contract.md | API/error/lifecycle/deployment 계약 |
| frontend/src/features/me/api.ts, api.test.ts | multipart/delete API와 Web/native/session 경계 |
| frontend/src/features/me/profileImage.ts, profileImageTypes.ts, profileImage.test.ts | picker/permission/normalization/해제 |
| frontend/src/features/me/profileImageCache.ts, profileImageCache.test.ts | targeted cache/동시 mutation/session ownership |
| frontend/src/screens/my/SettingsScreen.tsx, SettingsScreen.test.ts | 사진 편집 UI와 cancel/pending/failure/cache 회귀 |
| frontend/src/features/friends/friends.test.ts | 기존 privacy fixture의 추가 Settings 의존성 대응 |
| frontend/app.json, android/app/src/main/AndroidManifest.xml | Photos 설명/불필요한 camera·microphone 권한 제거 |
| frontend/package.json, package-lock.json | Expo SDK dependency 및 새 me lint scope |
| frontend/test/browser/profileImageBrowser.cjs, profileImageMocks.js | 실제 Web normalization/HTTP/반응형 검증 |
| frontend/test/browser/nativeWeb.jsx, README.md | browser harness의 Expo process env 및 실행 안내 |
| HANDOVER.md | 이 작업의 의도/검증/제한/운영 설정 인수인계 |

운영 설정:

- `PROFILE_IMAGE_STORAGE_ENDPOINT`: Backend에서 사용할 S3-compatible HTTP(S) API endpoint.
- `PROFILE_IMAGE_STORAGE_REGION`: provider region (R2 사용 시 auto).
- `PROFILE_IMAGE_STORAGE_BUCKET`: 전용 bucket.
- `PROFILE_IMAGE_STORAGE_ACCESS_KEY_ID`, `PROFILE_IMAGE_STORAGE_SECRET_ACCESS_KEY`:
  Backend secret 환경에만 배치하고 `profile-images/*` PutObject/DeleteObject 최소 권한 부여.
- `PROFILE_IMAGE_PUBLIC_BASE_URL`: bucket root와 대응하는 public host/base path.
  production은 HTTPS, public GET은 profile-images prefix 또는 전용 public-assets host로 제한.
  임의의 기존 비공개 파일이 있는 bucket 전체를 공개하지 않는다.
- R2 public custom domain 또는 S3 CDN/한정 read 정책 등 provider 방식으로 public GET을
  구성하고 image/jpeg/immutable cache header를 확인한다. API endpoint와 public host는 별개다.
- Web upload는 기존 Backend API CORS를 사용하므로 Storage write CORS나 client credential은
  필요 없다. frontend origin은 기존 Backend CORS allowlist로 관리한다.
- 새 Expo native module 때문에 기존 development client와 배포 binary rebuild가 필요하다.
  native 생성 시 app.json image-picker plugin을 적용해 iOS Photos 설명을 포함한다.

재현 명령 및 증거:

- Backend: `npm run typecheck`, `npm run build`, `npm test -- --runInBand`,
  `npm run test:e2e -- --runInBand`.
- Backend 변경 scope: `npx eslint --no-fix --max-warnings=0 src/auth/profile-image*.ts
  src/auth/auth.service.ts src/auth/auth.types.ts src/auth/auth.module.ts
  src/common/env-validation.ts test/profile-image.e2e-spec.ts`.
- Backend 전체 check-only: `npx eslint --no-fix "{src,apps,libs,test}/**/*.ts"`.
  baseline은 시작 HEAD backend archive에 동일 node_modules/generated를 연결해서 검사했다.
- Frontend: `npm run typecheck`, `npm run check`, `npm run export:web`,
  `node --test --test-isolation=none src/features/me/*.test.ts
  src/screens/my/SettingsScreen.test.ts src/components/common/ProfileAvatar.test.ts
  src/features/friends/friends.test.ts`.
- 새 browser runner: `node test/browser/profileImageBrowser.cjs`; 기존
  `node test/browser/profileFinancialBrowser.cjs`. 준비 사항은 browser README 참조.
- 이 작업 환경 로그: `/tmp/profile-image-backend-{unit,e2e-all,focused,build,lint-all,
  lint-baseline,lint-focused}.log`, `/tmp/profile-image-frontend-{check,focused-full}.log`,
  `/tmp/profile-image-web-export.log`, `/tmp/profile-image-browser{,-regression}.log`.
  Web 상세 report/captures/JPEG는 `/tmp/profile-image-browser/`, 기존 회귀 캡처는
  `/tmp/trading-profile-financial-browser/`에 있다. /tmp artifact는 영구 저장소가 아니다.


## 2026-10-05 — USD 시장가 주문 execute FX evidence 준비

- 기준 main: `71b53850f8a5ac3b0f2dcf51d56b6b3a00d93e81`. 시작 시 origin/main fetch와
  fast-forward pull, clean working tree를 확인했다. 기존 SHA로 reset하지 않았다.
- 원인: Orders는 transaction 안의 provider DB snapshot만 읽었으므로 Korea EXIM
  capturedAt age 68초가 execute 60초를 넘으면 refresh 기회 없이 실패했다.
  FX에는 이미 transaction 전 refresh와 transaction 안 DB-only 재검증이 있었다.
- `UsdKrwRefreshService`가 기존 FX의 Korea EXIM → ExchangeRate-API refresh와
  process-local in-flight 병합을 담당한다. 같은 freshness threshold의 Orders/FX
  요청은 provider 작업만 공유한다. fresh DB row면 provider 호출·새 observation 0회다.
  EXIM 호출 성공 뒤에도 DB의 eligible evidence를 확인하고, 없으면 fallback한다.
- 시장가 create는 ownership/committed replay 뒤 owned active quote의 통화만 읽어
  USD를 preflight한다. 이 read는 gate가 아니며 quote lock 이후 replay와 모든
  mutable validation을 재수행한다. 내부 `executeOrder`도 executed replay가 우선이다.
- refresh는 금융 transaction 밖에서 완료한다. rate 객체를 실행 계획에 전달하지
  않고 transaction DB clock으로 PostgreSQL evidence를 다시 선택한다. 60초,
  provider-only, quote TTL, requote, arithmetic, lock/rollback/valuation은 유지한다.
- 관리자 selection matrix를 유지하고 안전한 `preflightRefresh` 상태/source 및
  `transactionDbRevalidation`을 추가했다. raw rate/payload/URL/exception은 넣지 않는다.
- Limit fill은 같은 60초 DB-only 공급 문제를 확인했지만 그대로 유지했다.
  fill 진입점의 추가 통화 조회 또는 matcher 대기/lease 영향 없이 넣을 수 없으므로
  FIFO/liveness를 다루는 별도 후속에서 검토한다. `fx_evidence_unavailable` skip 유지.
- 운영 기본값은 FX scheduler disabled / 3600초 / startup ingestion false,
  provider ingestion·EXIM·ExchangeRate enable false다. 설정 변경은 없고 Render
  실제 override는 확인하지 않았다. 기존 timeout/lookback이 유지되므로 느린 provider는
  quote 만료 또는 최종 stale 실패를 여전히 일으킬 수 있다.
- 검증 PASS: targeted 7 suites/284 tests, backend 전체 unit 222 suites/3,580 tests
  (opt-in 53 tests는 기본 실행에서 skip), typecheck/build, HTTP E2E 362 tests,
  frontend `npm run check` 1,498 tests, backend accounts lint gate, `git diff --check`.
  실제 PostgreSQL은 격리된 로컬 DB에 기존 migration만 적용했다. 관련 15 suites/
  16 tests와 별도 tradability 1 suite/1 test PASS; 기존 H1 closed-price parity,
  transaction-time, fee-pinning, General trading/FX, replay, limit, scope, MVP 포함.
  Market fixture에 추가한 General/Season 각 8개 케이스는 실제 ingestion/DB writes와
  mocked HTTP client로 68초 복구·fallback·전체 실패 rollback·requote·fresh/KRW
  무호출·internal execute·독립 concurrent transactions를 검증한다.
- 파일 전체 lint는 기존 위반 124건(Orders spec 50, FX spec 70, FX service 1,
  기존 script formatting 3)으로 FAIL; 시작 HEAD의 rule/message와 동일하고
  새 위반은 0건이다. 신규 service/spec 및 Orders/Providers/market fixture lint PASS.
  Limit replay integration은 한 번 `SEASON_NOT_STARTED`로 실패했으나 무변경 단독
  재실행과 최종 묶음은 PASS였다. 새 market fixture의 초기 effectiveAt 설정 실패는
  실제 daily provider evidence 형태로 바로잡았다. Live provider HTTP와 Render
  운영 환경 확인은 NOT_RUN이며 외부 실제 credential을 사용하지 않았다.
- API shape, frontend, schema/migration, Redis lock/queue는 변경하지 않았다.
  기존 integration 파일들의 작은 FxService 생성자 변경은 공유 refresh 의존성 이동에
  따른 wiring 갱신이며 fixture 금융 의미를 변경하지 않는다.


## 1. 작업 단위 기록

### 작업 단위: Dark Mode Neutral Surface 계층 정리 (2026-10-05)

의도: Dark Mode의 전체 화면 배경은 `#15171C`로 유지하면서,
카드·입력·보조 표면의 Blue 편향을 Neutral Charcoal로 줄여
Secondary Blue, Primary Blue 및 금융 방향색이 배경에 묻히지 않고
더 명확하게 강조되도록 하기 위함.

- `git fetch origin main` 성공, 시작 working tree는 clean이었다. 시작/종료 HEAD는
  `f5a873aa2db5807d172bb45a78be33722842c51a` (`H3 — standalone candle sync CLI와 서버/Ops job의 시장 캘린더 의미를 일치`),
  최신 `origin/main`과 같다. 알려진 `971883b9`보다 최신 코드를 기준으로 작업했고 커밋하지 않았다.
- 앱 구현 변경은 `frontend/src/theme/appearance.tsx`의 Dark 중립 역할 다섯 개뿐이다.

  | Role | 이전 Dark | 최종 Dark |
  | --- | --- | --- |
  | screen | `#15171C` | `#15171C` (유지) |
  | surface | `#1B2530` | `#1C1D21` |
  | raised / input | `#273543` | `#292A2F` |
  | border | `#435364` | `#3B3D43` |
  | selected | `#344657` | `#303137` |

- 기존 `semantic`과 `theme/native` 해석을 그대로 사용한다. surface는 Home/Wallet/
  Market/Ranking/Friends/Settings/Record/Order/Asset Detail/ModeSelection 카드와
  chart·sheet에, raised/input은 nested control·tooltip·검색·로그인/가입·주문·FX·설정 입력에,
  border는 기존 outline/grid에, selected는 기존 중립 선택에 전파된다.
  사용처 조사: surface 53, raised 47, input 8, border 99, selected 30개 참조;
  기존 역할 오염이나 화면별 옛 Dark literal은 발견되지 않았다.
- Light 전체, Secondary `#1C3042 / #B9DDFC`, Primary `#326FE5 → #4C32E5`,
  Bottom Tab active `#326FE5`, Strong action/candle `#D1110B / #0A5AC2`를 보존했다.
  모든 금융 text/surface와 두 금융 preference, status surface, Dark navigation `#080A0D`,
  text/secondary/muted/placeholder/cursor, pressed `#FFFFFF20`도 시작 HEAD와 동일하다.
  layout·navigation·touch·keyboard·selected semantics·Reduced Motion 구현은 변경하지 않았다.
- repository의 옛 hex 및 RGB 조사 분류: A canonical palette, B unit-test expectation,
  C browser expectation만 있었다. D historical documentation / E unrelated literal은
  조사 당시 0건. 현재 남은 옛 hex는 B의 이전 대비 비교 baseline과 이 기록의 D뿐이다.
  문자열 전체 치환 없이 해당 기대값만 갱신했다.
- 실제 Dark RN Web 캡처에서 요청한 Home/Wallet/Market/Asset Detail/Order/Ranking/
  Friends/Settings/Record/ModeSelection 10개 화면의 계층을 확인했다.
  Home 보유종목은 screen `#15171C` → card `#1C1D21` → 자세히 보기 `#1C3042`;
  HOT/Market/Friends/Ranking 선택은 기존 Secondary surface/foreground와 semantics를 유지한다.
  Wallet Quick Action 및 일반 Primary CTA는 기존 gradient, 판매/매도·하락 candle은 기존 Blue다.
  입력/raised는 card보다 한 단계 밝고, 카드 outline은 중립 회색으로 표시된다.
- 대비(PASS): text/secondary/muted on surface는 `14.17→15.38 / 9.90→10.75 / 7.93→8.61:1`;
  input text/placeholder는 `11.44→13.08 / 6.41→7.32:1`.
  Secondary fill/card는 `1.15→1.24:1`, Secondary label/fill은 기존 `9.55:1`이다.
  Primary 양 끝/card는 `3.35→3.64 / 2.14→2.32:1`, Strong Red/Blue/card는
  `2.80→3.04 / 2.40→2.61:1`이다. fill 간 비율은 text의 4.5:1 판정과 구분한다.
- Chart: surface/grid만 새 중립 색을 받으며 axis `#AEBBC8`, crosshair `#C5D0DA`,
  candle body/wick·현재가 Red/Blue, SVG/gesture/viewport geometry는 기존 정책 그대로다.
- 검증 PASS: `npm run check` (두 lint gate/typecheck/122개 테스트 파일), 별도
  `npm run typecheck`, `npm run export:web`, 관련 38개 테스트 파일, `git diff --check`.
  Browser PASS: Home 244 layouts/states, Wallet/Home 384, profile/financial 336,
  root tabs 756 + Ranking 96 flows, HOT discovery 96, Home/Market 96,
  Friends/Settings 60, Record detail/profit 192, trading/chart 138 scenarios,
  Order 입력/계층, Primary 858 checks, Brand 20 layouts, UI cleanup 24 combinations.
  320/360/390/430px와 fontScale 1/1.5/2에서 text clipping·입력·버튼·chart 회귀를 검증했다.
  UI cleanup의 오래된 활성 탭 기대값 실패는 시작 HEAD에서 동일하게 재현했다.
  테스트 기대값만 Secondary foreground에서 기존 Brand Blue로 바로잡아 재실행 PASS;
  앱의 Bottom Tab 색은 변경하지 않았다.
- 추가 before/after 비교에서 Asset Detail의 기존 Web chart 높이 측정 편차를 발견했다.
  시작 HEAD/현재 소스를 각각 Light/Dark에서 8회 반복한 `390px / fontScale 2` probe는
  모두 동일한 `362px / 439px` 두 chart 높이, 동일한 footer `[0,755,390,89]`를 보였다.
  Light palette도 완전히 동일하므로 이번 중립 색 변경으로 새로 생긴 차이가 아니다.
  chart/layout 구현은 그대로 유지했다. 큰 글자의 첫 렌더 chart 높이 결정성은 NOT_VERIFIED;
  이 기존 측정 편차는 별도 chart layout 작업에서 평가해야 한다.
  같은 chart 높이 상태로 맞춘 추가 before/after 66건(대표 10개 화면 + 검색,
  390px × Light/Dark × fontScale 1/1.5/2)은 geometry·접근성·색상 PASS였다.
  비동기 FlatList는 고정된 첫 10행과 컨트롤을 비교했고, 다른 화면은 전체 DOM을 비교했다.
  Chart surface/grid/axis/crosshair/candle 실제 색상도 PASS.
- Web은 외부 요청을 차단한 production 컴포넌트/Query/navigation + local fixture 검증이다.
  Android/iOS runtime 부재로 실제 Native 실행은 NOT_RUN;
  기기 font scaling·keyboard·TalkBack/VoiceOver·물리 touch는 NOT_VERIFIED.
  Neutral palette 구현의 미해결 문제는 없으며 실제 기기 확인과 위 기존 측정 편차가 남아 있다.
- 변경 파일 11개: 위 앱 구현 1개; `src/theme/{appearance,financialColors,native}.test.ts`와
  `src/app/navigation/{RootTheme,MainTabs}.test.ts` (팔레트·대비·역할 기대값);
  `test/browser/{appearanceAssertions,homeBrowser,brandGradientAuditBrowser,uiCleanupBrowser}.cjs`
  (실제 CSS 기대값과 기존 Brand 정책); 이 HANDOVER. 전체 diff 자체 검토 완료.
  Backend 0줄, DB 0줄, Migration 0개, API contract 변경 0개, 새 dependency 없음.
- 로그/캡처: `/tmp/neutral-surface-{check,typecheck,export,related-tests}.log`,
  `/tmp/neutral-surface-{home,wallet,profile,home-discovery,home-market,root-tabs,friends,record,trading,order,primary,brand,ui-cleanup}`.
  baseline 재현: `/tmp/neutral-surface-ui-cleanup-baseline.log`;
  팔레트/대비/사용처 audit: `/tmp/neutral-surface-palette-audit.{cjs,json}` 및
  `/tmp/neutral-surface-role-usage.txt`. Chart 반복 재현:
  `/tmp/neutral-surface-chart-geometry-probe.{cjs,json,log}`;
  동일 상태 렌더 비교: `/tmp/neutral-surface-render-audit/{results.json,*-before.png,*-after.png}`.

### 작업 단위: Dark Screen 배경 + Strong Financial Red/Blue (2026-10-05)

의도: Dark Mode의 화면 배경을 기존의 푸른 네이비 계열에서 조금 더 중성적인
`#15171C`로 조정하고, 매매 Action과 Candlestick의 방향색을 `#D1110B / #0A5AC2`로
강화해 Light/Dark 모두에서 금융 방향성을 더 선명하게 표현하기 위함.

- `git fetch origin main` 성공, clean working tree를 확인했다. 시작/종료 HEAD는
  `649b1fc175894657686d0acfe5041e72f21d3059` (`관리자용 계정 강화5`)이며 최신 `origin/main`과 같다.
  직전 확인 커밋 `2a2d2026`보다 최신 코드로 조사했고 커밋하지 않았다.
- 앱 구현은 `frontend/src/theme/{appearance.tsx,financialColors.ts}` 두 파일뿐이다.
  Dark `screen`만 `#10151C → #15171C`; Light 전체 팔레트와 Dark surface/raised/input/
  border/navigation/selected는 유지한다. 기존 screen role로 canvas, navigator content,
  StatusBar, Web document, 초기 Dark fallback에 적용된다.
- 금융 팔레트에 `candle` 역할을 추가해 text와 분리했다. Red/Blue의 action/candle은
  두 테마에서 동일한 Strong 색이다. Asset Detail 구매하기/판매하기, Order 매수/매도
  selected tab와 최종 실행 CTA, Candle body/wick·현재가 line/marker에 자동 적용된다.
  기존 candle role을 공유하는 Guide `CandleFigures`(해부도/단일 캔들)와
  `MarketLessonUi`의 학습용 캔들도 적용된다. 같은 역할의 volume bar는 발견되지 않았다.
- %/수익률/실현·미실현 손익의 rise/fall, 작은 buy/sell text와 호가 surface는 유지한다.
  Red/Blue text는 Light `#A13E3B / #315F9B`, Dark `#FF8B86 / #8CBAFF` 그대로다.
  Green/Red preference의 Green text/surface/action/candle은 기존 정책 유지;
  하락 Red action/candle만 `#D1110B`다. Primary Gradient/하단 탭/Secondary Brand,
  semantic 상태색, 흰 버튼 foreground, disabled/loading/접근성/주문 처리와 chart geometry는 유지한다.
- 지정한 옛 hex 전체 검색 결과: runtime Dark screen과 Red/Blue action을 변경하고
  text 값은 보존했다. RootTheme/native/financial contrast 테스트와 browser screen 기대값을 갱신했다.
  날짜·기준 commit이 있는 `frontend/docs/trading-{screen-task-b,ui-runtime-followup}.md`는
  historical documentation으로 보존했고, literal/pass-through·press feedback 테스트의 옛 text도 유지했다.
- `npm run check` (두 lint gate/typecheck/122개 테스트 파일), 별도 `npm run typecheck`,
  `npm run export:web`, 관련 23개 테스트 파일, `git diff --check` PASS.
  실제 RN Web: profile/financial 336 layouts, Wallet/Home 384 layouts와 실제 navigation,
  trading/chart 138 scenarios, Order layout/입력/fixture quote-create,
  Record detail/profit 192 layouts PASS. 두 테마/두 금융색/320·360·390·430px/
  fontScale 1·1.5·2에서 Strong 버튼의 흰 label·clipping, Candle body/wick/현재가,
  기존 금융 text와 호가 surface를 확인했고 Light/Dark 캡처를 시각 검토했다.
  추가 렌더 probe 18건으로 활성/비활성 최종 매수·매도 CTA, Wallet canvas/surface,
  상승/하락 현재가 line/marker 및 기존 grid/axis 색도 PASS.
- 시작 HEAD와 팔레트 audit PASS: UI 변경은 Dark screen뿐이고 금융 text/surface/cashflow,
  Green, Brand 및 role token은 모두 동일하다. 전체 diff 검토 완료.
  Backend 0줄, DB 0줄, Migration 0개, API contract 변경 0개, 새 dependency 없음.
  Web 검증은 외부 요청을 차단한 실제 컴포넌트/Query/navigation + fixture transport 기준이다.
  adb와 iOS runtime이 없어 실제 Native 실행은 NOT_RUN;
  기기 font scaling 및 TalkBack/VoiceOver는 NOT_VERIFIED.
- 변경 파일 9개: 위 앱 구현 2개, `src/theme/{appearance.test.ts,financialColors.test.ts,native.test.ts}`,
  `src/app/navigation/RootTheme.test.ts`, `test/browser/{appearanceAssertions.cjs,profileFinancialBrowser.cjs}`,
  이 문서. 테스트는 역할별 기대값·surface 보존·fallback/StatusBar·실제 렌더 회귀를 검증한다.
  결과/캡처: `/tmp/strong-financial-{profile,wallet,trading,order,record}`;
  command 로그: `/tmp/strong-financial-{related-tests,check,typecheck,export,profile,wallet,trading,order,record}.log`;
  palette 비교: `/tmp/strong-financial-palette-audit.{cjs,json}`;
  추가 probe/활성 CTA 캡처: `/tmp/strong-financial-probe`, 재현 runner `/tmp/strong-financial-render-probe.cjs`.

### 작업 단위: Primary Gradient 끝색 Blue–Indigo 보완 (2026-10-05)

의도: 기존 Primary Blue `#326FE5`의 밝기와 브랜드 인상을 유지하면서,
Gradient 끝색을 `#4C32E5`로 조정해 색 변화 폭을 줄이고 기존보다 더 일관된
Blue–Indigo 계열의 Primary Action을 만든다.

- 시작 시 clean working tree와 `git fetch origin main` 성공을 확인했다.
  시작/종료 HEAD는 `fe8155e4494346246af33295f1d3a62f38b63e62`이며 fetch한 `origin/main`과 같다. 커밋하지 않았다.
- 실제 구현은 `frontend/src/theme/tokens.ts`의 끝색 한 곳만
  `#7447D8 → #4C32E5`로 변경했다. 시작색/흰 foreground/수평 방향/두 stop/opacity 1,
  SVG 구조/geometry/press feedback, 하단 탭 `#326FE5`, Secondary/금융색은 유지한다.
  Home HOT·Portfolio의 마켓 이동, 일반 CTAButton, 로그인/회원가입/닉네임 저장,
  일반 학습 진행, 시즌/계정/FX/확인 CTA와 Wallet 세 Quick Action 표면에 자동 적용된다.
- 기존 끝색 검색 결과: 실제 앱 1곳, 테스트 기대값 7곳(6개 파일), 현재 기준 문서 1곳을 갱신했다.
  별도 디자인 색은 없었고 HANDOVER의 과거 기록 3곳은 이력으로 보존했다.
- 관련 theme/button/MainTabs/Home/Wallet 12개 테스트 파일과 `npm run check`
  (lint/typecheck/119개 테스트 파일), 별도 `npm run typecheck`, `npm run export:web`, `git diff --check` PASS.
- 실제 RN Web: `primaryButtonBrowser.cjs` 858개 렌더 검사, Gradient audit 20조합,
  하단 탭 선택 80회, Wallet 실제 navigation/FX/원장/Record/disabled Quick Action PASS.
  Light/Dark의 Home 마켓 이동·로그인·일반 CTA·Wallet Gradient 캡처를 시각 검토했다.
  실제 stop/픽셀/방향/흰 글씨·아이콘/loading/disabled/clip/radius/keyboard/중복 방지/Reduced Motion을 확인했다.
  Native 기기 실행은 미검증이다. 전체 diff를 검토했으며 의존성·backend 변경은 없다.
- 변경 파일 9개: `frontend/src/theme/{tokens.ts,native.test.ts}`,
  `frontend/test/browser/{primaryButtonBrowser,brandGradientAuditBrowser,homeDiscoveryBrowser,recordBrowser,walletBrowser}.cjs`,
  `frontend/docs/pressed-feedback.md`, 이 문서. 현재 색상 기준 문서에 새 Gradient를 반영했다.
  결과/캡처: `/tmp/primary-indigo-{browser,audit,tabs-browser,wallet}`;
  command 로그: `/tmp/primary-indigo-{related-tests,check,typecheck,export,browser,audit,tabs,wallet}.log`.

### 작업 단위: 하단 탭 선택색 Primary Blue (2026-10-05)

의도: Primary CTA Gradient의 시작색 `#326FE5`를 하단 Navigation의 선택 상태에도
사용해 앱의 브랜드 강조색을 통일한다. `MainTabs`의 active tint만 기존
`primaryGradient.colors[0]`에 연결했으며 General/Season, Light/Dark의 선택된
아이콘과 기본 label에 동일하게 적용한다. 비선택 `navigationInactive`, 다른
Secondary UI의 기존 하늘색 정책, Primary Gradient, 금융 의미색과 navigation 동작은 유지한다.

- 기존 MainTabs 테스트를 새 정책에 맞춰 갱신하고 두 계정 모드 × 두 테마에서
  모든 icon의 focused/tint 전달, label 기본색 상속, inactive 색상과 transition/Reduced Motion을 확인했다.
- 관련 MainTabs/navigation/TabBarButton 테스트, `npm run check` (lint/typecheck/119개 테스트 파일),
  별도 `npm run typecheck`, `npm run export:web`, `git diff --check` PASS.
- 기존 `walletNavigationFixture.jsx`를 사용한 실제 RN Web browser에서 두 계정 모드 ×
  두 테마 × 두 금융색 설정 × Reduced Motion on/off의 80회 탭 선택 PASS.
  icon/label의 정확한 active/inactive 색상, 탭 구성, 선택 상태와 keyboard Enter를 확인했다.
  Light/Dark 캡처를 시각 검토했고 Dark 배경 `#080A0D` 대비는 약 4.29:1이다.
  Native 기기 및 TalkBack/VoiceOver 실행은 미검증이다.
- 전체 diff 검토 완료. 변경은 `MainTabs.tsx`, `MainTabs.test.ts`, 이 문서뿐이다.
  결과/캡처: `/tmp/main-tabs-browser`; 임시 재현 runner: `/tmp/main-tabs-browser.cjs`;
  command 로그: `/tmp/main-tabs-{check,typecheck,export,browser}.log`.

### 작업 단위: UI 문구·간격·선택색·조회 UX + Wallet 자산추이·Keyboard·계정 선택 (2026-10-05)

최신 `origin/main`을 fetch하고 clean working tree, 시작 HEAD
`7664eb655ec9754c2ef9df231934b01d4bf6aebd` (`UI개편 11`)와 일치를 확인했다.
커밋하지 않았으며 종료 HEAD도 같다.

의도: 정보 밀도와 화면 간격을 정리하고, Secondary 색상 정책을 주요 선택 상태에
일관되게 적용하며, 사용 빈도가 낮은 설명/요약 UI를 제거해 핵심 정보와 행동을
더 빠르게 인지하도록 한다. 또한 모바일 금액 입력 시 키보드가 입력/실행 영역을
가리지 않도록 interaction을 개선한다.

- Market/Wallet: header와 tab navigator가 vertical safe area를 담당하고 화면은
  좌우 safe area를 유지한다. 공통 header-screen content padding/section gap 12px,
  Market header 내부 vertical padding과 Wallet Hero/quick-action 중복 padding을 정리했다.
  시작 HEAD와 실제 RN Web navigator를 비교해 네 폭 모두 header 이후 첫 콘텐츠
  28→12px, Market category→search→toolbar 12px, Wallet Hero→trend→quick→composition
  외부 간격 각 12px를 확인했다. horizontal padding, list-row spacing과 desktop max-width는 유지한다.
- Settings: 지정한 설명 3개만 제거하고 공개/알림을 동일 compact Switch로 표시한다.
  ON track/thumb은 기존 Secondary, OFF는 neutral. RN Web의 별도 `activeThumbColor`도
  같은 정책을 사용한다. 공개 `updateMe`/optimistic/rollback/중복 방지와 알림 local state는 유지한다.
- Secondary: MainTabs active icon/label에만 적용하며 global navigationActive는 그대로다.
  Friends selected tab, Home/Wallet trend text/triangle, Home holdings toggle,
  Market selected criterion text/arrow에 재사용했다. Light `#EAF4FC / #285B85`,
  Dark `#1C3042 / #B9DDFC`; Primary `#326FE5 → #7447D8`, 금융색과 motion 정책은 유지한다.
- UI 제거: Record 누적 요약과 frontend aggregate, Ranking publication metadata box와
  전용 formatter, General Home 자금 구성과 전용 formatter/style. Record 목록,
  Ranking daily/final publication·canonical TOP3·pagination consistency·snapshot recovery,
  funding/TWR/성과 DTO·계산을 유지한다. 기존 trend 안의 외부자금/TWR 안내는 카드와 별개로 유지한다.
- Friends: 기존 SVG 돋보기(20px)/44px 이상 touch target을 Input 오른쪽 sibling으로 배치한다.
  icon과 keyboard Search는 같은 trim/blank guard를 사용한다. 검색 전 empty/helper만 제거하고
  검색 결과 없음·친구/요청 empty·pagination·mutation은 유지한다.
- 총/최종 자산 제목: 공유 Hero 18px/700/lineHeight 27; 금액 36px 유지.
  Home HOT Primary는 Login과 같은 radius 12, Wallet caption은 500→600이다.
- Wallet trend: `HomeAssetTrend`/기존 equity API 재사용, Wallet accountId/range/daily query key,
  접힘/30D 기본, 7/30/90/180/360D. 기존 account-keyed AccountWallet로 계정 변경 시 초기화한다.
  펼칠 때만 조회하고 해당 equity를 scoped pull-to-refresh에 포함한다. global invalidate 없음.
  structural equity error도 기존 account integrity gate에 포함한다.
- ModeSelection: 제목 `계정 선택하기`, 정상 카드 `일반모드`/실제 상태 badge/동명 CTA,
  `시즌모드`/실제 seasonName/실제 seasonContinue만 `참가중`/동명 CTA.
  신규 시즌 `시즌 참가하기`, explicit general POST·selection·SeasonJoin·loading/error/retry·past는 유지한다.
- Keyboard 조사: Android manifest에는 이미 adjustResize가 있었고 Expo 설정은 명시되지 않았다.
  두 화면은 Android KAV height도 사용했다. Order는 iOS header offset이 있었고 FX에는 없었다.
  focused field/submit을 함께 측정해 scroll하는 처리는 없었다. 실제 Native 문제 원인은
  이 환경에서 재현하지 못했으며 Android 중복 보정 가능성은 코드에 근거한 추정이다.
- Keyboard 구현: Expo resize를 명시하고 Android는 OS resize, iOS는 measured headerHeight +
  KAV padding. 공유 `useFocusedInputScroll`은 실제 scroll viewport/input/CTA를 focus·layout·
  content-size·keyboard 이벤트 후 측정한다. 함께 들어가면 input~CTA를 표시하고 짧은 viewport는
  input을 우선하며 CTA로 직접 scroll할 수 있다. `handled` taps/`none` dismiss로 키보드를
  닫지 않고 CTA를 누를 수 있게 한다. RAF/listener/blur/unmount/late-callback 정리와 FX account reset 포함.
  문자열/Decimal/quote/validation/idempotency/submit lock/input semantics는 변경하지 않았다.

검증:

- `npm run check`: gated lint + guides lint + typecheck + 119개 테스트 파일 PASS.
  별도 `npm run typecheck`, `npm run export:web`, `git diff --check` PASS.
  export와 typecheck를 동시에 실행했을 때 ignored dist가 재생성되어 TS6053이 한 번 발생했다.
  export 완료 후 순차 typecheck/check 재실행은 PASS이며 설정 변경은 하지 않았다.
- 기존 browser: Wallet/Home 384 layouts + full holdings/account switch/실제 tab/FX·ledger·Record 이동,
  Home/Market 96 layouts + 5 ranges/tooltip/server sort/search/pagination,
  Home 244 layouts/states + stale response/storage/navigation,
  Friends 60 layouts + privacy/locked, Order Light/Dark 320/360/390 입력·caret·quote/create PASS.
- 추가 `uiCleanupBrowser.cjs`: Light/Dark × 320/360/390/430 × fontScale 1/1.5/2의
  24조합에서 Friends/Settings/ModeSelection/Wallet trend/quick labels glyph bounds PASS.
  entry 4종, baseline geometry 16건, 실제 탭 account-scoped equity 5범위·전환 초기화 PASS.
  Order amount/limit·FX amount Web viewport shrink/CTA scroll/input 문자열 유지·회전 PASS.
  Home/Market와 Wallet 기존 harness는 두 금융색과 긴 이름/금액도 포함한다.
- Web PASS는 fixture transport를 사용하는 실제 RN Web 컴포넌트/Query/navigation 검증이다.
  Android SDK/adb와 iOS runtime이 없어 두 Native 실행은 NOT_RUN.
  실제 software keyboard input visibility/CTA 접근/scroll/dismiss/Back/회전과
  TalkBack/VoiceOver 읽기는 NOT_VERIFIED. Web resize를 Native PASS로 간주하지 않는다.
- 전체 tracked diff와 신규 파일을 끝까지 검토했다. Backend 0줄, DB 0줄,
  Migration 0개, API contract 0개; `/api/v1` 유지, 새로운 package 없음.

변경 파일과 이유 (아래 파일은 `frontend/` 기준, 이 문서만 repository root):

| 파일 | 이유 |
| --- | --- |
| `app.json`, `src/hooks/useFocusedInputScroll.ts`, `src/screens/order/OrderScreen.tsx`, `OrderPanel.tsx`, `src/screens/wallet/WalletFxScreen.tsx` | OS별 keyboard policy, 실제 focused field/CTA 측정·scroll 연결 |
| `src/theme/screenLayout.ts`, `src/screens/market/MarketScreen.tsx`, `src/screens/wallet/WalletScreen.tsx` | header/section rhythm, account-scoped lazy trend·refresh |
| `src/screens/home/HomeAssetHero.tsx`, `HomeAssetTrend.tsx`, `HomeHoldings.tsx`, `HomeHotMarket.tsx`, `GeneralAccountHome.tsx` | 제목·Secondary·Primary shape와 funding UI 제거 |
| `src/screens/my/SettingsScreen.tsx`, `src/screens/friends/FriendsScreen.tsx`, `src/screens/entry/ModeSelectionScreen.tsx`, `src/app/navigation/MainTabs.tsx`, `src/features/market/MarketSortControl.tsx` | Switch/검색/선택색/계정 선택 presentation |
| `src/screens/ranking/RankingScreen.tsx`, `src/screens/record/RecordSeasonListScreen.tsx` | metadata/aggregate UI와 dead code만 제거 |
| `package.json` | 새 keyboard hook만 기존 check-only lint gate에 추가 |
| `src/hooks/useFocusedInputScroll.test.ts`, `src/screens/entry/ModeSelectionScreen.test.ts`, `src/screens/wallet/walletRefresh.test.ts`, `WalletScreen.test.ts` | scroll geometry/lifecycle, entry 필수 상태, lazy/range/refresh/stale 계정 회귀 |
| `src/app/navigation/MainTabs.test.ts`, `src/features/friends/friends.test.ts`, `src/screens/my/SettingsScreen.test.ts`, `src/screens/home/homeIntegration.test.ts`, `src/utils/displayPolicyContract.test.ts` | 변경된 UI 기대값, trim/blank search, local Switch/서버 privacy 분리 |
| `test/browser/uiCleanupBrowser.cjs`, `friendsBrowser.cjs`, `homeBrowser.cjs`, `orderLayoutBrowser.cjs` | 실제 geometry/color/glyphs/input 검사와 제거 UI 기대값 갱신 |
| `test/browser/friendsMocks.js`, `homeMocks.js`, `rootTabsFixture.jsx` | 실제 no-result/entry 시나리오, safe-area provider fixture |
| `test/homeDiscoveryHarness.cjs`, `homeTestHarness.cjs`, `inlineTradingHarness.cjs`, `interactionTestHarness.cjs`, `ledgerTestHarness.cjs`, `tradingUiHarness.cjs` | 공통 hook·Wallet trend를 실제 기존 harness에서 검증하도록 native/React stub 갱신 |
| `HANDOVER.md` | 구현 의도·전체 파일·검증 근거·Native 미검증 범위 |

결과/캡처: `/tmp/ui-cleanup-{browser,wallet,home-market,home,friends,order}`;
필수 command 로그 `/tmp/ui-cleanup-{check,typecheck,export}.log`.
Browser 재현은 `frontend/`에서 아래 환경과 해당 `test/browser/*Browser.cjs`를 사용한다.
Baseline 비교는 `/tmp/ui-cleanup-baseline/frontend` (시작 HEAD archive, local node_modules link).

```sh
NODE_PATH=/tmp/home-fx-browser-tools/node_modules \
LD_LIBRARY_PATH=/tmp/home-fx-browser-libs/usr/lib/x86_64-linux-gnu \
FONTCONFIG_FILE=/tmp/home-fx-browser-fonts.conf \
UI_CLEANUP_BROWSER_OUTPUT=/tmp/ui-cleanup-browser \
UI_CLEANUP_BASELINE=/tmp/ui-cleanup-baseline/frontend \
node test/browser/uiCleanupBrowser.cjs
```

후속: 실제 Android/iOS keyboard·header/safe-area 조건에서 주문 금액/수량/지정가와
FX 금액→CTA를 확인한다. 실제 CTA tap, keyboard dismiss/Back/rotation은 별도 Native 검증이 필요하다.

### 작업 단위: Wallet/HOT Primary 범위 + Ranking Secondary 선택 (2026-10-04)

시작 시 최신 `origin/main` fetch, clean working tree와 HEAD
`3701336489916c23dcfef9268af4cbc21d8bee5f`를 확인했다.

- Wallet 환전·원장·주문 세 quick action은 공통 `primaryGradient`와
  `PrimaryButtonBackground`를 재사용해 52×52 아이콘 표면만 수평
  `#326FE5 → #7447D8` Gradient, 아이콘 `#FFFFFF`로 통일한다.
  outer target와 caption 배경은 투명하다. icon + gap + label의 단일 터치/접근성
  버튼, 아이콘에만 표시되는 즉각적인 wash, disabled opacity와 명시적 accountId는 유지한다.
- Home HOT의 `마켓으로 이동 ›`는 기존 ActionPressable geometry에 Primary를 적용한다.
  선택 assetType navigation을 유지하며, Portfolio의 기존 Primary market CTA는 변경하지 않는다.
- Ranking 전체·친구·TOP10 중 selected만 공통 Secondary를 사용한다.
  Light `#EAF4FC / #285B85`, Dark `#1C3042 / #B9DDFC`; 비선택 neutral은 유지한다.
  role/tab selected 상태를 명시하고, Web의 큰 글꼴 TOP10 넘침은 기존 Market처럼
  텍스트 maxWidth로 줄바꿈한다. 탭 width/padding/radius/gap 설정은 유지하고,
  큰 글꼴에서 줄바꿈 시 자동 높이는 자연스럽게 확장된다.
- Ranking TOP3는 항상 canonical overall이며 friends/top10 목록 scope, publication,
  pagination/refresh/query는 변경하지 않는다. Home HOT/Market 선택, Record/Profit/Order
  내역 CTA의 Secondary도 유지한다. 공통 selected·금융색·motion·Backend/API 변경은 없다.
  Home 환전 진입점은 계속 없으며 WalletFx 기능은 유지한다.
- 검증: `npm run check`(gated lint/typecheck/116개 테스트 파일), web export와
  `git diff --check` PASS. 브라우저는 Wallet/Home 384, Home HOT 96, root 756 layout +
  Ranking 96 선택/publication 흐름, Market 48, Record detail/profit 192 layout,
  Primary/Secondary 858개 버튼 검증 PASS. 그라데이션 stop/방향과 실제 흰색 아이콘
  픽셀, 320/360/390/430px × fontScale 1/1.5/2, Light/Dark·두 금융색을 확인했다.
  캡처·결과는 `/tmp/primary-scope-*-browser`에 남겼다. Web PASS,
  Android/iOS 실기기 NOT_RUN, 실제 VoiceOver/TalkBack 읽기 NOT_VERIFIED.
  별도 Ranking 단일 파일 lint는 기존 `useMemo` 불필요 의존성 오류로 FAIL이며
  시작 HEAD에서도 동일하게 재현했다. 지정 lint 범위를 넓히거나 query 로직을 수정하지 않았다.

### 작업 단위: Secondary 조회/선택 스타일 + Wallet quick action 터치 영역 (2026-10-04)

시작 시 `git fetch origin main`, clean working tree와 HEAD
`18ea9666a4db0da201185fe7a43d398ec2b1804b`를 확인했다.

주요 행동의 브랜드 강조를 유지하면서 조회 행동과 지정된 자산군 선택에는
가벼운 보조색을 사용해 과도한 강조를 줄이고 선택 상태를 명확히 구분한다.

- `secondaryActionSurface` / `secondaryActionForeground` semantic 역할을 추가했다.
  Light는 `#EAF4FC` / `#285B85`, Dark는 `#1C3042` / `#B9DDFC` 단색이다.
  `semantic.selected`, 금융 의미색과 Primary `#326FE5 → #7447D8` 수평 Gradient는 유지한다.
- 적용: Wallet 원장·주문 내역 아이콘, 시즌 전적 상세·수익 분석의 거래 내역 CTA,
  주문 완료의 조건부 주문내역 CTA, Home HOT·Market의 선택 자산군.
  비선택 상태, 시즌 전적의 수익 분석, 홈 이동, neutral CTA 정책은 유지한다.
- Wallet 아이콘과 라벨 전체를 하나의 logical touch target으로 만들되 compact
  52×52 아이콘 visual은 유지했다. 중첩 Pressable 없이 항목당 하나의 접근성 버튼이며,
  ActionPressable의 `feedbackStyle`로 즉각적인 pressed wash를 아이콘에만 표시한다.
  환전은 전체 target에 disabled를 적용하고 기존 색·WalletFx 목적지를 유지한다.
- Wallet 주문 내역은 explicit `{ accountId }`, Record 내역은 `{ seasonId }`를 유지한다.
  주문 완료의 실제 history callback은 기존 Record 시즌 목록 목적지를 유지한다.
  Home 환전 버튼은 계속 없으며, 환전 진입점은 Wallet이다.
- Market query·pagination·sortSnapshot·ticker, Home TOP 5/서버 정렬, backend/API/금융 계산은 변경하지 않았다.
- 검증: `npm run check`(gated lint + typecheck + 116개 테스트 파일), Market/OrderSuccess
  추가 lint, `npm run export:web`, `git diff --check` PASS. 브라우저는 Wallet/Home
  384개, Home HOT 96개, Market 48개, Record detail/profit 192개 layout과 848개 버튼 검증 PASS.
  Wallet 세 액션의 icon/label/gap 목적지, 전환 후 accountId, disabled 전 영역과
  Reduced Motion의 아이콘 전용 wash를 확인했다. 320/360/390/430px, fontScale 1/1.5/2,
  Light/Dark와 두 금융색 설정을 검증하고 `/tmp/trading-*-browser`에 캡처·결과를 남겼다.
  Web PASS, Android/iOS 실기기 NOT_RUN, VoiceOver/TalkBack 실제 읽기 NOT_VERIFIED.
  전체 diff를 검토했으며 커밋하지 않아 종료 HEAD는 시작 HEAD와 동일하다.

### 작업 단위: 관리자 진단 개선 2-C — 자동 지정가 matcher Ops 원인 보존 (2026-10-03)

시작 전 clean `git status`, local HEAD, `git fetch origin main`과 origin/main을
확인했다. 기준은 `0cfc30897adf7941c33fbd9dc4430b78b9a12168`이다. 2-B 완료
`337181d5` 이후 `c2ed303e`(UI개편8-1), `0cfc3089`(UI8 navigation/browser
regression)의 34개 변경 파일은 모두 frontend였으며 보존했다.

자동 지정가 matcher의 정책을 변경하지 않고, 기존 candidate/price/candle/
execution 결과에서 이미 관측되는 판단을 bounded Ops summary로 보존해
no-plan, execution skip, execution error의 직접 원인을 운영자가 구분하도록 했다.

- 기존 summary 9필드를 유지하고 `diagnostics`를 additive하게 추가했다.
  `candidate_shape_invalid`, Path A/B 판단, per-asset snapshot selection reason /
  candle eligibility exclusions, per-order candle boundary·season end·no-touch
  exclusions, execution path attempts·skip reasons·safe error reasons/stages를
  집계한다. Snapshot selection은 기존 `selection.decision`을 직접 사용한다.
  2-A의 matrix 재평가가 필요하지 않으며 policy를 복제하지 않는다.
- `samples`는 scan 순서의 최초 실패 10건, ID는 128자 상한이다. 이후 실패는
  count에 보존하고 `samplesTruncated=true`다. 가격·잔고·예약액·수량·평균원가·
  PnL·raw provider/DB/error message/stack을 투영하지 않는다. 1,000 no-plan
  stress test와 실제 DB 저장 결과가 16 KiB 미만임을 검증했다.
- 기존 `runLockedOpsJob → recordSucceeded → sanitizeOpsJson → resultJson`을
  재사용한다. HTTP AdminDiagnostic ALS를 만들지 않는다. 1단계의 safe cause
  classifier만 request-neutral 파일로 추출했고 함수 body AST가 동일하다.
  Execution은 원래 exception을 그대로 throw하며 WeakMap에 고정 stage만
  연결한다. 2-B wallet failure-only classifier/읽기/공개 오류 매핑은 그대로다.
- 저장 경로 조사에서 발견한 추가 사항: cycle query/evidence failure도 기존
  generic Ops runner가 raw message로 저장할 수 있었다. Limit matching handler만
  고정 `OPS_JOB_FAILED` 문구와 safe cause로 projection하고, idle probe 실패 및
  post-commit ranking refresh 로그도 원문 대신 safe classification을 사용한다.
  Lease loss는 기존 `OPS_JOB_LOCK_LOST`가 최종 authority이고 부분 성공 summary를
  기록하지 않는다. Lease 검사 위치/횟수·renewal·ranking refresh semantics는 유지한다.
- AST 자기검토: matcher 1개, candle service 2개, execution 15개의 DB query/
  mutation/SQL 호출과 인자가 기준 HEAD와 동일했다. Candidate WHERE/cursor,
  config·5m boundary policy·source selector, atomic wallet/position SQL,
  Ops lock/persistence/sanitizer 및 schema/generated artifacts는 변경하지 않았다.
  Provider/Redis/history 조회 추가도 없다. Path A snapshot price 우선,
  Path B earliest eligible candle / order limit price, full-fill-only, 금융·
  reservation·cancel race·General/Season·DB clock을 보존했다.
- 검증: 전체 unit 219 suites / 3,520 tests 통과(비활성 DB integration 48 suites /
  53 tests skip), 이후 추가 boundary/ID/exception 재사용 stage 검증을 포함한
  최종 diagnostic unit 49 tests 통과. API E2E 362 tests 통과.
  실제 PostgreSQL 12 suites / 14 tests 검증 완료
  (lease evidence mock을 새 내부 반환형에 맞춘 뒤 lease suite 재실행 PASS).
  N+1·equal timestamp·removed cursor·new insertion·restart·1,001 backlog·budget·
  lease loss / committed ranking refresh를 기존 테스트 그대로 검증했다.
  실제 DB에서 rollback 중 reservation error의 `wallet_settlement` stage와
  bounded summary의 Ops 저장을 추가 검증했다.
- CI-equivalent: backend typecheck/build, candle lint/format, account lint,
  Prisma generate 및 generated diff 없음, 변경 핵심 production 6파일 lint,
  변경 TS 15파일 format, `git diff --check` 통과. Ops runner/scheduler 확장 lint
  2건은 HEAD 복사본에서도 동일한 기존 오류였다(unsafe assignment /
  unsafe member access); 필수 gate 범위는 넓히지 않았다.
- DB 검증은 기존 `/tmp` PostgreSQL 16.15 바이너리로 새 data directory와
  격리 DB `trading_diag_2c`, localhost:55433, DB/process UTC에서 기존 migrations만
  적용했다. Unit/E2E의 초기 sandbox socket EPERM은 소켓 사용이 가능한 실행에서
  동일 command로 재검증했다. 운영·개발 DB에는 연결하지 않았다.
- Intentional boundary: candidate prefilter로 제외된 임의 order, DB query에
  들어오지 않은 provider/candle row, 첫 10건 밖의 개별 실패 context, loss로
  중단된 cycle의 partial counts는 설명하지 않는다. Ingestion lag, provider/
  WebSocket connection·reconnect/backpressure·scheduler runtime causes는 3단계다.

검증 명령 (backend 기준):

```sh
pnpm exec jest --runInBand
pnpm exec jest --config ./test/jest-e2e.json --runInBand
pnpm run typecheck
pnpm run build
pnpm run lint:accounts:check
pnpm run lint:candles:check
pnpm run format:candles:check
TZ=UTC DATABASE_URL='postgresql://trading_diag@127.0.0.1:55433/trading_diag_2c?schema=public' LIMIT_ORDER_RESERVATION_DB_INTEGRATION=1 ORDER_EXECUTE_DB_INTEGRATION=1 LIMIT_ORDER_IDEMPOTENT_REPLAY_INTEGRATION=1 LIMIT_ORDER_MATCHING_DB_INTEGRATION=1 MARKET_EXECUTION_DB_INTEGRATION=1 GENERAL_TRADING_DB_INTEGRATION=1 OPS_JOB_LOCK_DB_SMOKE=1 pnpm exec jest --runInBand \
  src/orders/orders.execute.integration.spec.ts \
  src/orders/limit-order-reservation.integration.spec.ts \
  src/orders/limit-order-create-race.integration.spec.ts \
  src/orders/limit-order-transaction-time.integration.spec.ts \
  src/orders/trading-transaction-time.integration.spec.ts \
  src/orders/limit-order-idempotent-replay.integration.spec.ts \
  src/orders/limit-order-matching.integration.spec.ts \
  src/orders/limit-order-create-no-redis.integration.spec.ts \
  src/orders/market-execution.integration.spec.ts \
  src/orders/trading-fee-pinning.integration.spec.ts \
  src/orders/general-account-trading.integration.spec.ts \
  src/ops/ops-job-lock.integration.spec.ts
```

### 작업 단위: 관리자 진단 개선 2-B — 금융 guard 실패 원인 보존 (2026-10-03)

시작 전 `git status`와 `git fetch origin main`을 확인했다. HEAD = origin/main =
`b2945b949b072d4ded7f8b3ce4aaa5b1446b636d`(`관리자용 계정강화2`), clean tree였다.
시장가 주문과 지정가 quote/예약/취소에서 wallet·position atomic guard 실패를
관리자가 missing / insufficiency / 예약 invariant / scope / observed conflict로
좁히도록 기존 AdminDiagnostic에 safe evidence를 보존했다.

- `evidence.financialGuard`는 operation/guard/reason/affected와 boolean predicate만 담는다. 잔고·예약액·수량·원금·평균원가·PnL 및 foreign entity ID를 복사하지 않는다. `financialScope`/`quoteGuard`/`orderGuard`는 관련 scope·quote·idempotency 경계만 식별한다. 기존 sanitizer, admin 현재 DB role, user/operator 비노출 및 24 KiB bound를 유지했다.
- Cash classifier의 reason·공개 매핑과 기존 failure read를 그대로 재사용한다. Position preview는 기존 읽기값만 사용한다. Market SELL은 기존 실패 read 1회를 ID-only 분류로 대체했고, limit SELL reserve/release에는 rejected mutation 뒤 최대 1회의 read만 추가했다. Repair/lock/retry/write는 없다. Scope 불일치 행의 금융 predicate는 진단에 넣지 않는다.
- 기존 SELL 공개 계약에는 reserved-only 부족 시 market `CONFLICT`, limit reserve `INSUFFICIENT_QUANTITY`, limit release `ORDER_RESERVATION_INCONSISTENT`가 포함된다. 이를 유지하고 admin reason만 구분했다. Failure-read conflict는 관찰한 guard가 충족되어 추론한 분류이며 특정 concurrent writer의 증명이 아니다. Scoped wallet post-read 실패는 missing/scope-change를 단정하지 않는다.
- BUY basis는 기존 helper reason에 predicate를 추가했고 SELL은 이미 계산한 fee/gross/net 일치 여부를 보존했다. Generic market execute wrapper는 기존 safe cause allowlist와 실제 실패 step을 보존한다. 성공 query/mutation, 금융 계산/정책·ledger·quote consume·transaction/lock/rollback은 유지한다. AST 비교에서 4개 서비스의 금융 mutation 호출·인자 27개가 HEAD와 동일했고 atomic SQL/자동 limit execution/matcher 파일도 동일했다. Matcher Path A/B 진단은 2-C다.
- 검증: 전체 unit 218 suites / 3,469 tests 통과(미활성 integration 48 suites / 53 tests skip), mock API E2E 362 tests 통과. 아래 실제 PostgreSQL integration 10 suites / 11 tests 통과. Backend typecheck/build, 계정 lint, 변경 production 9파일 lint/format 및 diff whitespace 검사 통과. Frontend/schema/migration/Provider/Redis/Ops 로직 변경은 없다.
- 실제 DB 검증은 `/tmp`에 추출한 PostgreSQL 16.15와 새 격리 DB에서 기존 migration을 적용해 실행했다. 첫 timezone 오설정 실행의 fixture를 배제하고 DB/process 모두 CI와 같은 UTC로 검증했다. 운영·개발 DB에는 연결하지 않았다.

Backend 검증 명령:

```sh
pnpm exec jest --runInBand
pnpm exec jest --config ./test/jest-e2e.json --runInBand
pnpm run typecheck
pnpm run build
pnpm run lint:accounts:check
pnpm exec eslint --no-fix --max-warnings=0 src/common/admin-diagnostics.ts src/orders/{orders.service,order-reservation.service,limit-order-create.service,limit-order-cancel.service,limit-order-policy,position-failure-diagnosis}.ts src/wallets/{cash-wallet-failure-diagnosis,cash-wallet-scope}.ts
TZ=UTC DATABASE_URL='postgresql://trading_diag@127.0.0.1:55432/trading_diag_2b_utc?schema=public' LIMIT_ORDER_RESERVATION_DB_INTEGRATION=1 ORDER_EXECUTE_DB_INTEGRATION=1 LIMIT_ORDER_IDEMPOTENT_REPLAY_INTEGRATION=1 LIMIT_ORDER_MATCHING_DB_INTEGRATION=1 MARKET_EXECUTION_DB_INTEGRATION=1 pnpm exec jest --runInBand \
  src/orders/orders.execute.integration.spec.ts \
  src/orders/limit-order-reservation.integration.spec.ts \
  src/orders/limit-order-create-race.integration.spec.ts \
  src/orders/limit-order-transaction-time.integration.spec.ts \
  src/orders/trading-transaction-time.integration.spec.ts \
  src/orders/limit-order-idempotent-replay.integration.spec.ts \
  src/orders/limit-order-matching.integration.spec.ts \
  src/orders/limit-order-create-no-redis.integration.spec.ts \
  src/orders/market-execution.integration.spec.ts \
  src/orders/trading-fee-pinning.integration.spec.ts
```

### 작업 단위: 관리자 진단 개선 2단계 — Asset/FX source selection (2026-10-03)

기준은 로컬 `main`/`origin/main`/GitHub `main` 모두 `18aaf9929e500e23bfb43c586e8fc826b14fded6`(`관리자용 계정강화1`)였다.
기능 구현 의도: 가격·환율 선택 실패 시 어떤 source가 어떤 freshness/source/세션 조건에서 탈락했는지 관리자 화면에서 식별하도록, 기존 selector와 이미 읽은 후보 metadata를 안전한 evidence로 보존했다. 금융 선택 정책과 Provider 호출/DB 조회 수는 변경하지 않았다.

- source별 존재/age/탈락 사유와 실제 workflow threshold, manual 조회 필터·결과를 기존 evidence에 추가했다. raw price/rate/payload를 복사하지 않으며 upstream scheduler/ingestion 원인은 기존 Ops 조사 범위로 남긴다.
- provider 판단은 manual 조회 await 전에 지역 값으로 보존해 캘린더 상태 전환이 이미 관찰한 사유를 바꾸지 않게 했다. FX refresh 후에는 실제 최종 평가 시각을 기록하고 execute DB-only/Provider-only 정책을 유지했다.
- Assets/Portfolio/Home/Positions/Records partial은 local context를 명시적으로 전달한다. Positions/Records의 누락된 partial 전달과 기존 관리자 패널 연결만 보완했고 공통 UI/schema/권한 경계는 유지했다.
- Orders Create의 quote 소비·execute 호출 흐름, source priority/freshness/manual eligibility/closed-market/금융 계산/lock/mutation은 그대로다. selector/query helper와 migration/env/Provider ingestion 코드는 변경하지 않았다.
- 검증: backend unit 214 suites / 3,356 tests, mock API E2E 362 tests, frontend 1,430 tests 통과. Backend typecheck/build·계정 lint, frontend typecheck·계정 lint·web export, 신규 공통 helper 및 변경 핵심 5파일 lint, diff whitespace 검사 통과. 확장 lint의 기존 오류 47건(FX 1, Home 2, Portfolio valuation 42, Positions 2)은 HEAD와 대조했다. PostgreSQL 서버/Docker 실행 환경이 없어 실제 DB integration은 실행하지 않았으며 운영 DB에는 연결하지 않았다.

### 작업 단위: 관리자 진단 개선 1단계 — 안전성·원인 보존·partial 전달 (2026-10-03)

기준은 로컬/GitHub `main` 모두 `5a4523ccd3523bc7b1e1028eae4d869701b8332c`(`UI개편7-3`)였다.
기능 구현 의도: 관리자 진단을 상세화하기 전에 민감정보 유입 경로와 원인 소실 지점을 먼저 정비해,
이후 FX/주문/실시간 진단을 안전하게 확장할 수 있도록 공통 기반을 강화했다.

- key 표기 정규화와 text secret assignment redaction을 공통화했다. 관리자 진단, Nest logger, Provider credential redaction, Ops/Batch 및 operator audit가 해당 정책을 재사용한다.
- 공통 Provider HTTP/KIS 인증·시세 오류에서 raw body와 URL을 제거했다. KIS rate-limit 캐시 fallback은 본문을 로컬에서 분류한 고정 문구로 유지한다.
- 구조화된 HttpException의 안전한 domain message를 관리자 exception에 보존하고 malformed response를 방어했다. FX 공통 execute transaction의 generic wrapper에는 실패 단계와 allowlist 기반 cause 분류만 남긴다. 원본 DB message/cause는 저장하지 않는다.
- 자산 가격 partial에는 이미 계산한 local selection evidence를 명시적으로 전달한다. shared evidence 자동 상속·shared cache 진단 저장은 하지 않는다. Home/Portfolio unexpected partial message는 공개 기본 문구로 바꾸고 admin diagnostic으로 분리했다.
- admin 현재 DB role 경계, v1 공개 domain error 계약, request ID·query 제외·24 KiB 및 기존 세부 bound를 유지한다. 금융 계산/정책, Provider 호출 수, DB 조회/mutation 수, schema/frontend UI는 변경하지 않았다.
- 검증: 전체 unit 213 suites / 3,320 tests 통과(DB·외부 Provider integration 제외). Backend typecheck, 변경 핵심 소스 13개 lint, `lint:accounts:check`, `git diff --check` 통과. 기존 fixture의 tsx IPC 제한은 제한 밖 재실행으로 확인했다. FX 1건·Home 3건의 기존 lint 오류는 HEAD 원문과 대조해 유지했다.
- 다음 단계의 provider candidate matrix/FX·가격·주문 reason 확장 및 WebSocket runtime 상태 보존은 이번 범위 밖이다. 기존 DB/로그의 과거 오류 기록은 소급 변경하지 않았다.

### 작업 단위: 주문 화면 경고·중복 라벨 후속 정리 (2026-09-30)

기준 커밋은 `808c25fe`(`ui변경`)이며, 시작 전 `origin/main`과 일치하는 clean tree를 확인했다. Backend 동작은 변경하지 않았다.

- 화면 표시 가격의 존재와 주문 입력용 indicative preview 신선도를 구분했다. REST 가격이 보이지만 preview에 부적합하면 “시세 없음” 대신 “오래됨”으로 설명하고, 실제 가격이 없을 때만 “시세 없음”을 쓴다. 사용자가 유효한 값을 입력하면 기존처럼 서버 Quote를 요청하며 가격 권한·freshness 수치는 유지한다.
- 국내/미국 주식의 CLOSED 시장가에는 정규장 외 주문 불가 안내 하나만 남기고 중복 MARKET_CLOSED·preview 경고와 그 경고에 붙던 관리자 진단을 제거했다. CLOSED 지정가의 반복 대기 문구를 지웠지만 정수 지정가 Quote/Create와 submitted·예약·matcher 정책은 그대로다.
- 주문 입력과 보유/대기 영역에서만 General/Season 계정 상태 라벨을 제거했다. 계정 binding, pending Order 조회·polling, 매수/매도 색상은 유지했다.
- `backend/README.md`의 오래된 주식 장 시간·holiday 설명을 현재 market/limit 및 calendar fail-closed 계약과 맞췄다. 실제 화면 렌더 회귀와 기존 주문/대기/진단 검사를 수행했다.

### 작업 단위: 거래 화면 대기 목록·주문 side 색상 B (2026-09-29)

시작 전 `git fetch origin main` 후 HEAD = origin/main, clean tree를 확인했다. Frontend만 변경했다.

- 거래 화면의 보유 영역에 `대기 목록`을 별도 view state로 추가했다. Position과 예약 필드로 주문을 추정하지 않고, 현재 `accountId`의 `/api/v1/trading-accounts/:accountId/orders?status=submitted` Order를 조회해 `orderType=limit && status=submitted`인 BUY/SELL만 표시한다. 기존 account-scoped mapper와 주문 표시 helper를 재사용한다.
- 서버의 `nextOffset`을 따라 최대 100건씩 전 페이지를 모은 뒤 한 번에 공개한다. 페이지 중 실패·계정 불일치·중복/이동이 확인되면 부분 목록이나 거짓 empty를 보여 주지 않는다. 화면이 선택되고 앱이 활성일 때 기존 거래내역 수준인 4초 간격으로 갱신하며, 신규 주문에는 기존 계정별 invalidation을 사용한다. 체결/취소로 대기 주문이 사라지면 같은 계정의 보유·지갑·포트폴리오 캐시를 기존 함수로 갱신한다. General/Season과 계정 전환은 account ID를 query key 및 응답 경계에서 확인한다.
- OrderPanel의 매수/매도 탭과 최종 CTA, 실제 호가창과 공통 호가 카드, 대기 행에서 매수/bid=초록, 매도/ask=빨강을 적용했다. 차트 상승·하락 및 평가손익 색상은 유지하고 호가 정렬·값·체결 authority에는 손대지 않았다.
- 회귀는 실제 React Query 거래 화면, 전체 페이지·계정 전환·오류·상태 갱신, 주문 패널과 두 호가 컴포넌트의 렌더 결과를 검증한다. Backend/DB/주문 금융 로직 변경은 없다.

### 작업 단위: 주문 정책 A — 소수 주식·장외 지정가·Crypto amount·preview 분리 (2026-09-29)

시작은 `git fetch origin main` 후 HEAD = origin/main `afcf701f`, clean tree였다. General/Season 공통 OrdersService와 기존 reservation/matcher를 확장했다.

- 소수 주식은 시장가 거래를 유지하고 지정가만 Decimal 정수 판정으로 막는다. 예약 주문의 정수 계약을 제품 의도대로 명시하려는 변경이다.
- 확정 CLOSED에서도 정수 지정가를 등록하되 calendar unavailable은 fail-closed한다. 장외 거래소/NXT 체결이 아니라 다음 정규장을 기다리는 GTC-style 등록이다. 과거 종가 체결을 막기 위해 matcher A에 제출 시각 하한을 추가하고 B의 첫 전체 봉 정책, 양쪽의 미래 evidence/현재 캘린더 검증을 유지·보강했다.
- Crypto BUY는 원금 amount가 사용자 intent다. 서버 Quote에서 예상 수량, 시장가 실행 가격에서 최종 수량을 내림 계산한다. 지정가는 Quote 수량을 유지하고 가격 개선 차액은 기존 예약 해제로 반환한다. 화면 시세로 계산한 수량이 자금 이동을 결정하지 않게 하기 위한 설계다.
- `Quote.sourceAmount`를 order/crypto/buy에 한정해 원금으로 사용한다. FX 의미와 quoted 예약 필드는 보존하며 schema는 주석만 추가, migration은 없다. amount를 quote/create hash에 묶고 fee pinning·TTL·30bps·replay-first·원자적 금융 쓰기를 유지했다.
- Frontend 수동 입력은 preview가 없어도 Quote를 요청한다. 표시용 시세의 장애가 서버의 가격 확보 권한을 막지 않게 분리했다. 비율 계산만 필요한 가격/계좌 fee를 요구한다.
- 새로운 Crypto BUY Quote/Create caller는 quantity 대신 amount를 보내야 한다. 이미 commit된 주문 replay와 기존 submitted 주문 lifecycle은 보존한다. 신규 서버와 프런트 계약을 함께 배포해야 한다. B 대기목록/색상은 건드리지 않았다.
- PostgreSQL 격리 DB에서 정책/예약/실행/재시도/시간 경계와 계좌·FX 회귀를 검증했다. 최종 명령·결과·범위는 [주문 정책 기록](backend/docs/order-input-policy.md)에 기록한다. 운영/개발 DB 변경, commit/push/배포는 하지 않았다.

### 작업 단위: 일반계정 KRW↔USD FX 공통 코어 활성화 (2026-08-18, WORK-ID GENERAL-ACCOUNT-FX-V1)

**시작 SHA** `4b048f8783a9596024093d2e72d75d1d0aa6f26d` (`git fetch --prune`
후 로컬 HEAD = `origin/main`, working tree clean). 이 작업은 현재 해당
commit 위 working tree 변경이며 아직 커밋하지 않았다.

#### 목표·공통화

일반 FX 전용 API·service·screen을 만들지 않고 기존
`/api/v1/trading-accounts/:accountId/fx/*`, `FxService`, `WalletFxScreen`을
mode-aware하게 확장했다. 통화·금액 validation, provider snapshot
선택/freshness, durable quote, execute-time repricing/30bps, 수수료 계산,
available-balance 출금, 상대 지갑 입금, 두 원장, quote consumption,
멱등 replay, rollback, response mapping은 하나의 기존 코어를 재사용한다.

- season context는 기존 Season.status/startAt/endAt, participant
  status/excluded, `Season.fxFeeRate`와 v1 quote/execute hash를 그대로 유지한다.
- general context는 소유한 active account, participant-null foundation,
  KRW/USD wallet·ledger·TWR continuity만 요구하며 현재 시즌을 조회하지
  않는다. suspended/closed는 wallet/FX history 조회와 committed replay만
  허용하고 신규 quote/execute는 차단한다.
- source debit는 `balanceAmount - reservedAmount`를 원자적으로 검사하므로
  submitted limit-buy 예약금을 FX가 소비할 수 없다. 주문 중 자동
  KRW→USD 환전은 추가하지 않았다.

#### DB·수수료·hash

- DDL-only migration `20260818180000_enable_general_account_fx`은
  `ExchangeTransaction.seasonParticipantId`/
  `FxExecuteRequest.seasonParticipantId`만 nullable로 바꾸며 기존 season row를
  UPDATE/삭제/재작성하지 않는다. 기존 account history/멱등 index를
  재사용해 새 index는 없다.
- `GENERAL_FX_FEE_RATE`는 season FX·general 주문 수수료와 독립된
  단일 config다. 미설정 기본 `0.001000`, 0~1/소수 6자리를
  startup에서 엄격히 검증한다. general quote는 이 값을 기존
  `Quote.quotedFeeRate`에 pin하고 execute는 pinned fee만 쓴다. 환율은
  fresh provider로 재가격한다. null/부적합 fee quote는 현재 env로
  fallback하지 않고 409 `QUOTE_MISMATCH`로 재견적한다.
- season `fx-quote:v1`/`fx-execute:v1` serializer·field order·고정 hash
  vector를 바꾸지 않았다. general은 user+account scope를 담은 v2 hash를
  쓴다. 기존 null-account replay fallback은 season user+participant에만 남고
  general로 확장하지 않았다.

#### 원자성·TWR·무결성

- general execute는 account row `FOR UPDATE` 후 DB `clock_timestamp()`를
  사용한다. 같은 transaction에 quote consume, request, 두 wallet, exchange,
  source/target ledger, stored response, null-participant
  `exchange_executed` ordinary TWR snapshot을 기록한다. 환전 fee는 투자
  성과에 반영되지만 external-funding boundary가 아니고 cumulative funding은
  불변이다. SeasonParticipant/Ranking/settlement는 쓰지 않는다.
- general FX Quote/Request/Exchange와 두 ledger는 account non-null + participant
  null을 요구한다. request↔exchange, user↔account, ledger↔wallet↔exchange scope,
  succeeded command 1건/source debit 1건/target credit 1건을 runtime과
  `audit-general`이 같은 의미로 fail-closed/보고한다. 자동 repair는 없다.
- audit summary/finding에 participant pollution, invalid/missing account scope,
  request/exchange mismatch, quote owner mismatch, invalid pinned fee,
  exchange/ledger mismatch를 추가했다. production audit은 계속 SELECT-only다.

#### Frontend·CI·문서

- active general `canExchange=true`; suspended/closed는 false다. 기존
  WalletFxScreen, account-scoped API/query keys, route account binding,
  scopeEpoch/request-sequence stale response gate, acting-account invalidate를 그대로
  쓴다. 계정 전환 시 amount/quote/key/success를 버리며 영역·방향
  텍스트는 줄바꿈·shrink로 잘림을 줄였다.
- GitHub Actions의 기존 serial `core-account-db-integration` job에
  `GENERAL_FX_DB_INTEGRATION=1` +
  `general-account-fx.integration.spec.ts`를 명시했다. 따라서 opt-in
  spec은 CI에서 skip되지 않고 migration/drift·general trading/audit fixture와
  같은 fresh PostgreSQL lifecycle를 쓴다. 별도 job은 만들지 않았다.
- finance/FX/general/mode/policy/frontend switching 계약, backend README,
  docs guide를 현재 상태로 갱신했다. 과거 기록의 “당시 차단”은
  역사적 맥락을 남기고 후속 활성화를 명시했다. 직전 매매
  하드닝이 현재도 working tree인 것처럼 쓰인 문장은 실제
  commit `4b048f8783a9596024093d2e72d75d1d0aa6f26d`로 바로잡았다.

#### 검증·최종 자체 검토

- Prisma format/validate/generate, account lint + 변경 production FX/audit
  ESLint, typecheck, build 통과. backend unit은 185 suites / 2,592 tests
  PASS, env-gated 36 suites / 40 tests SKIP. E2E는 작업 중 126/126 PASS를
  확인했지만 최종 재실행은 managed sandbox가 Supertest listen을
  EPERM으로 막아 126건 모두 assertion 전 environment failure가 났다. frontend
  `npm run check`는 38/38 PASS, `npm run export:web` PASS.
- 실제 PostgreSQL에서 general FX 1/1과 general audit corruption 1/1이
  초기 구현 상태에서 PASS했고 audit CLI도 `No findings`/exit 0을
  확인했다. season `fx.execute.integration.spec.ts` 최종 1/1도 PASS.
  최종 review에서 user-scope·동시 replay·null fee·closed account·wallet
  corruption과 audit invalid-account/pinned-fee/ledger 손상 assertion을 추가했다.
  이 확장 spec의 최종 재실행은 managed sandbox가 내부
  `test:db:prepare`/`tsx` IPC를 EPERM으로 차단해 prepare 단계에서
  실패했다(제품 assertion 실행 전). 같은 이유로 final
  `migrate status`/`migrate diff`와 확장 audit clean-run은 재확인하지
  못했고 CI의 fresh PostgreSQL 필수 job에서 실행된다.
- 전체 diff에서 quote→execute fee source, reserved cash, account lock/TWR
  ordering, committed replay, scope writer/read, season hash/gate/ranking/settlement,
  CI env/spec path를 재추적했다. 자체 review 중 PostgreSQL `numeric`의
  고정 scale를 `scale()`로 검사하면 정상 fee를 오탐하는 audit 결함을
  발견해 `round(value, 6) <> value`로 수정했다. runtime에서
  `GENERAL_ACCOUNT_INTEGRITY`가 나는 대표 FX scope·command·ledger 손상이
  audit `No findings`로 숨지 않도록 검사 범위를 맞췄다. 문서 재검색에서
  과거 작업 섹션의 “FX 차단만 현재도 유지”와 현재 배포 체크리스트의 차단
  smoke 문구도 발견해, 과거 사실은 보존하면서 현재 lifecycle과 구분했다.
- 의도적 제외: 주문 시 자동환전, 실은행/실제 외환 주문,
  지정가/예약/partial FX·order book, KRW/USD 외 통화, 계정 간 이동,
  general ranking/reward, 실제 광고 provider, queue/event bus/분산락,
  `/api/v2`.

---

### 작업 단위: 일반계정 매매 릴리스 하드닝 (2026-08-18, WORK-ID GENERAL-TRADING-RELEASE-HARDENING-V1)

**시작 커밋** `1039eb6218971c545ebbc6821715eea70c5dc2fa`
(parent `3be4b1e68b80bd3ff178bdec567dec012bc00213`; 작업 시작 시 `git fetch`
완료, 로컬 HEAD = `origin/main`, working tree clean). 이 작업은 수행 당시
working tree 변경이었고, 이후 commit
`4b048f8783a9596024093d2e72d75d1d0aa6f26d`로 main에 반영되었다(parent
`1039eb6218971c545ebbc6821715eea70c5dc2fa`). 현재 uncommitted 작업이라는
뜻이 아니다.

#### 목표와 변경 영역

새 주문 기능이나 general 전용 엔진을 만들지 않고 직전 general market/limit 구현의
릴리스 검증·운영 탐지·fee 결정론만 보강했다.

- `.github/workflows/ci.yml`의 기존 `core-account-db-integration` job을 재사용했다.
  job-level `GENERAL_TRADING_DB_INTEGRATION=1`과
  `general-account-trading.integration.spec.ts`를 추가해 opt-in test가 skip되지 않게
  했고, 새 read-only audit 손상 주입 spec도 같은 serial PostgreSQL 명령에 넣었다.
  별도 job은 만들지 않았다. 두 suite 모두 기존 `test:db:prepare`가 migration deploy만
  수행하고 고유 fixture를 정리하므로 fresh DB에서 다른 core-account suite와 함께
  실행 가능하다.
- `audit-general`의 기존 summary/finding 구조와 SELECT-only 구현을 확장했다. general
  Order/Position/Quote의 participant pollution, durable quote 누락·order/quote account
  mismatch, Position 예약 범위와 account+asset 중복, full-fill-only limit-sell 주문의
  예약 증거, account+asset별 live sell 예약합과 `Position.reservedQuantity` 불일치를
  보고한다. INSERT/UPDATE/DELETE, 자동 repair, 예약 재계산 writer는 추가하지 않았다.
- general MARKET quote가 quote 당시 `GENERAL_TRADE_FEE_RATE`를 기존
  `Quote.quotedFeeRate`에 기록하고 create/execute가 그 값을 사용한다. 가격은 기존
  fresh provider execute-time repricing을 유지한다. rolling deploy 중 구버전이 만든
  null-fee general market quote는 현재 env를 조용히 적용하지 않고 409
  `QUOTE_MISMATCH`로 재견적한다. limit fee pinning과 season MARKET의
  `Season.tradeFeeRate` 경로는 바꾸지 않았다. 기본값 `0.001000`도 그대로다.
- Prisma migration/컬럼은 추가하지 않았다. schema의 `quotedFeeRate` 설명만 실제
  market-general 사용과 맞췄고 Prisma client를 재생성했다. 정책/API/운영 문서와
  backend 현재 상태 설명을 구현에 맞게 갱신했다.

#### PostgreSQL 손상 주입과 회귀 검증

`general-trading-audit.integration.spec.ts`는 두 정상 general account와 정상 submitted
limit-sell 예약을 만든 뒤, production audit과 분리된 test fixture writer로 다음을
하나씩 주입하고 원복한다: Order participant, Position participant, Quote participant,
Order account를 다른 general account로 이동, Quote account를 다른 general account로
이동, sell `reservedAmount` pollution, Position 예약수량 불일치. 각 손상은 대응 finding
code와 findings > 0 / exit code 1을 만들었고, audit가 row를 수정하지 않음을 확인했다.
전부 복원한 마지막 실행은 findings = 0 / exit code 0이다. 실제 개발 DB의
`pnpm trading-accounts:audit-general`도 새 count 전체 0과 `No findings`를 출력했다.

수정된 CI 두 suite 명령은 2 suites/2 tests 전부 실행·통과했다. 기존 데이터가 있는
개발 DB에서 전체 core-account 명령을 재현하면 기존 migration-backfill suite의
“general account 0개” precondition 때문에 13/14만 통과했으므로 이를 신규 회귀로
오인하지 않았다. 별도 임시 fresh PostgreSQL database에 51 migrations를 적용해
GitHub job과 동일한 환경/14-spec serial 명령을 다시 실행했고 14 suites/14 tests가
모두 통과했다. 임시 database는 결과 확인 뒤 삭제했다. account scope/replay 2/2,
matcher 1/1, reservation 1/1도 별도로 통과했다.

최종 전체 검증은 Prisma format/validate/generate, migrate status(51개 up to date),
migrate diff(no drift), account lint와 변경 production 주문/audit ESLint, typecheck,
build가 모두 통과했다. backend unit은 183 suites/2,568 tests 통과, env-gated 35
suites/39 tests skip이고 E2E는 126/126 통과했다. frontend는 코드를 변경하지 않았지만
`npm run check`(lint/typecheck/38 tests)와 `npm run export:web`을 통과했다.

#### 최종 자체 검토와 불변 범위

- quote → create → execute를 다시 추적해 general fee source는 durable quote 하나,
  execution price source는 fresh provider임을 확인했다. fee env를 0.001에서 0.002로
  바꾼 뒤 실행해 order/응답/ledger가 quote 당시 0.001을 사용하고, null legacy quote는
  재견적되는 PostgreSQL assertion을 추가했다.
- CI 재현 중 KRX 장외 시간에는 `tsx -e` runner의 module 격리로 test-only calendar
  override가 TWR valuation module까지 공유되지 않는 fixture 결함을 발견했다. 주문
  quote/execute가 provider snapshot ID를 사용함을 명시 검증하고, 동일 가격의 test-only
  admin fallback을 valuation에만 제공해 장외 실행을 결정론적으로 만들었다. 제품 가격
  정책이나 season market gate는 변경하지 않았다.
- limit buy cash / limit sell quantity 예약, cancel·matcher race, inactive general skip,
  market sell available quantity, account/quote/order/position scope, TWR ordinary snapshot,
  season matcher/ranking/settlement 입력 경로를 재검토했다. 주문·matcher·reservation
  production 코어는 fee pinning 외에 재설계하지 않았고 general row는 season ranking과
  settlement에 참여하지 않는다.
- 의도적 제외: general FX와 KRW→USD 자동환전, 광고 provider 실제 연동, general
  ranking/reward, 실제 거래소 주문, partial fill/order book/별도 matcher, 계정 간 이동.

---

### 작업 단위: 일반계정 시장가·지정가 거래 공통 코어 활성화 (2026-08-18, WORK-ID GENERAL-ACCOUNT-TRADING-CORE-V1)

**기준 커밋** `3be4b1e68b80bd3ff178bdec567dec012bc00213`
(작업 시작 시 `origin/main` = 로컬 HEAD, `git fetch` 완료, working tree clean).
이 작업은 수행 당시 working tree 변경이었고, 이후 commit
`1039eb6218971c545ebbc6821715eea70c5dc2fa`로 main에 반영되었다(parent
`3be4b1e68b80bd3ff178bdec567dec012bc00213`). 현재 uncommitted 작업이라는 뜻이
아니다.

#### 목표와 설계

일반계정 전용 주문 서비스·API·matcher를 만들지 않았다. 기존
`/api/v1/trading-accounts/:accountId/orders*`와 시즌 주문 계산·견적·체결 코어를
`TradingContext`로 일반화했다. context가 `mode`, `tradingAccountId`, 계정 상태,
nullable participant/season, `feeRate`를 확정한 뒤 공통 코어에 전달한다.

- season context는 기존 `SeasonParticipant`, effective season active/기간,
  participant 거래 상태·excluded 여부, `Season.tradeFeeRate`를 계속 요구한다.
- general context는 소유한 active general account와 KRW/USD wallet·최초 지급 ledger·
  performance origin 무결성만 요구하며 season/participant/ranking을 조회하거나
  요구하지 않는다.
- general 수수료는 현재 시즌과 독립된 단일 config
  `GENERAL_TRADE_FEE_RATE`(기본 `0.001000`, 0 이상 1 이하, 소수 6자리 이하)에서
  결정한다. 별도 canonical general 값이 없어서 저장소의 season/dev fixture가
  일관되게 사용하는 가상거래 0.1%를 독립 기본값으로 채택했고, 선택 근거와 운영
  override 지점을 policy 문서에 기록했다. season 수수료 source는 바꾸지 않았다.
- general FX는 의도적으로 열지 않았다. USD 자동환전도 추가하지 않았다.

#### DB와 account scope

- migration `20260818120000_enable_general_account_trading`은 기존 season row를
  UPDATE하지 않는 DDL-only 전환이다. `Order.seasonParticipantId`와
  `Position.seasonParticipantId`를 nullable로 바꾸고, sell-side 지정가 예약을 위한
  `Order.reservedQuantity`/`Position.reservedQuantity`, sell quote net 금액,
  candle high evidence를 additive하게 추가했다.
- season Order/Position/Quote는 participant와 `tradingAccountId`가 일치해야 하고,
  general row는 `tradingAccountId`가 필수이며 participant가 반드시 null이어야 한다.
  새 writer와 read path 모두 이 규칙을 검사하고 pollution/mismatch는
  `GENERAL_ACCOUNT_INTEGRITY` 등 구조적 오류로 fail-closed한다.
- Position lookup/update의 실제 격리 기준은 `tradingAccountId + assetId`다. 동일
  사용자의 general/season A/season B 보유분과 멱등성 key가 서로 섞이지 않는다.

#### 주문·지정가 lifecycle

- durable quote, TTL/ownership/account binding/request hash, committed replay first,
  execute-time repricing/max change, market calendar, provider freshness, settlement
  currency, wallet debit/credit, fee ledger, rollback, stored response replay를 season과
  general이 같은 경로로 사용한다.
- 시장가 buy/sell과 지정가 buy/sell을 모두 general에서 지원한다. limit buy는 cash,
  limit sell은 position quantity를 원자적으로 예약한다. cancel은 active/suspended/
  closed 소유자에게 허용하며 cash/quantity를 order side에 맞춰 반환한다.
- 기존 matcher 하나가 season/general candidate를 처리한다. buy는 가격이 limit 이하,
  sell은 limit 이상일 때만 fill하며 candle trigger는 buy low/sell high를 사용한다.
  fill transaction에서 account/quote/wallet/position scope와 account 상태를 다시
  검증한다. inactive general은 신규 fill을 skip하지만 cancel/release는 가능하다.
- general order ownership은 participant가 아니라
  `Order.tradingAccountId -> TradingAccount.userId`로 판정한다. legacy season API와
  account-scoped response shape는 유지했다.

#### 일반 성과/TWR와 동시성

- general 체결은 `SnapshotReason.order_executed`, null participant, 완전한 general
  performance 필드로 ordinary TWR advance를 기록한다. buy/sell/fee는 외부자금
  boundary가 아니며 cumulative funding을 늘리지 않는다.
- general 체결은 `SeasonParticipant.totalAssetKrw/currentRank/totalFillCount`, ranking,
  settlement input을 갱신하지 않는다. season fill의 기존 snapshot/ranking 경로는
  mode guard 안에서 그대로 유지한다.
- market/limit fill은 general TradingAccount row를 `FOR UPDATE`로 잠그고, lock을
  얻은 뒤 DB `clock_timestamp()`를 snapshot 시간으로 사용한다. 서로 다른 통화의
  동시 주문과 광고 보상 같은 external funding이 TWR snapshot 순서를 역전시키지
  않도록 한 account 단위 fence다. 기존 wallet/position/order 원자 갱신과
  committed replay 우선순위는 유지했다.

#### Frontend

- active general은 `canTrade=true`, `canQuote=true`, `canCancelOrder=true`,
  당시 `canExchange=false`였고 suspended/closed는 read와 기존 limit cancel만
  가능했다. 후속 `GENERAL-ACCOUNT-FX-V1`에서 active general FX가
  활성화됐다.
- 기존 `OrderScreen`과 account-scoped quote/create/cancel API를 general도 그대로
  사용한다. 시장가/지정가 buy/sell, sell 예약수량·예상 순수령액, 주문 목록 row의
  체결·예약 상세, position 표시를 연결했다. General Home의 `주문 내역 보기`는
  accountId를 기존 Record 목록 route에 고정하며 backend 상세 route도 같은 scope로
  유지한다. general 전용 주문 화면이나 query/state framework는 없다.
- 기존 `{accountId, scopeEpoch}` gate, 진입 account 고정, stale response 차단,
  행위 account만 invalidate하는 cache isolation은 유지했다.
- 일반 투자 문구는 당시 매매 가능/환전 준비 중을 구분했다.
  후속 FX 활성화가 이 문구를 갱신했고, ranking/tier/season reward는
  general에 여전히 노출하지 않는다.

#### 검증

- backend 정적 게이트: Prisma format/validate/generate, migration status(51개,
  up to date), account lint와 변경 주문 코어 명시 ESLint, typecheck, build 모두 통과.
- backend unit: `pnpm test --runInBand` — 183 suites/2568 tests 통과,
  env-gated 34 suites/38 tests skip. E2E `126/126` 통과.
- PostgreSQL: general trading `1/1`, account scope+replay `2/2`, matcher `1/1`,
  execute+limit replay `2/2`, reservation 재실행 `1/1` 통과. general suite가 market
  buy/sell(일반계정 KRW wallet + KRX 국내주식 시장가 buy 포함),
  idempotency/account·user isolation, limit buy/sell reserve/cancel/matcher
  fill/inactive skip, 상태 gate, market/stale/quote/reprice 오류, wallet/position/ledger,
  TWR snapshot 및 season ranking 무변경을 확인한다. wrong account, general row의
  participant pollution, quote/order scope mismatch, wallet scope mismatch도 주입해
  부분 성공 없이 `GENERAL_ACCOUNT_INTEGRITY`로 fail-closed됨을 검증했다.
- frontend: `npm run check`(lint+typecheck+38/38 test files)와
  `npm run export:web` 통과.
- `git diff --check` 및 최종 전체 검색/리뷰를 수행했다.

로컬 개발 DB 최초 적용 전 fingerprint는 캡처하지 못했으므로 그 DB 자체의 전/후
비교라고 주장하지 않는다. 대신 완전히 격리된 임시 PostgreSQL database에 직전 50개
migration만 적용하고 대표 season Order/Position을 넣은 뒤 새 migration을 실제
적용했다. ID, participant/account ID, asset, 수량, 가격·gross/fee/net, 상태,
timestamp를 포함한 fingerprint와 count가 전/후 완전히 같았다(`orders=1`,
`positions=1`). 검증용 database/schema와 `/tmp` 파일은 결과 확인 뒤 삭제했다.
DDL-only/no UPDATE·DELETE·TRUNCATE·DROP COLUMN schema contract와 기존 season
account-scope/matcher/E2E 회귀도 함께 통과했다.

#### 최종 자체 검토에서 보완한 점과 남은 범위

- 처음의 general account `FOR SHARE`가 서로 다른 wallet 통화의 동시 TWR writer를
  직렬화하지 못함을 발견해 `FOR UPDATE`로 강화했고, lock 대기 전에 만든 앱 시간을
  쓰지 않도록 post-lock DB 시간을 사용했다.
- matcher의 최종 Order/Position writer에도 account/participant 조건을 넣고,
  sell high evidence와 관련 legacy 명칭/주석을 재검토했다.
- 최종 read/UI 추적에서 Record 주문 route가 seasonId만 받아 general 주문 목록으로
  진입할 수 없음을 발견했다. 기존 route를 `seasonId | accountId` subject로
  일반화하고 General Home에서 고정 accountId로 연결했으며, 다른 계정으로 전환해도
  polling/cancel 대상이 바뀌지 않는 resolver test를 추가했다.
- 의도적 제외: general FX, 광고 provider 실제 연동, general ranking/reward,
  실제 거래소 주문, partial fill/order book/새 matching engine, 계정 간 자금 이동.

---

### 작업 단위: 투자 모드 선택 진입 + 일반계정 접근 완성 (2026-08-10, 작업 13, WORK-ID TRADING-MODE-ENTRY-AND-GENERAL-ACCOUNT-ACCESS-V1)

**기준 커밋** `bce0c52c747813a6d86366f27b6d3f523da4ed67` (= 지시받은 기준 =
`git fetch` 시점의 `origin/main` = 로컬 HEAD, working tree clean). 시작 시점
hosted CI (run 30987601401, `bce0c52c`): 6개 job 전부 성공.

**backend는 0줄 변경.** migration 없음, schema 없음, API 계약 변경 없음.
frontend 전용 작업이다.

#### 문제의 실제 원인

로그인 후 라우팅이 "계정 1개 이상 → 즉시 Home"이었고(`entry.ts`), Home에
도착하면 선택 정책이 `stored → active season → active general → most recent`
순서로 **대신 골라줬다**. 그래서:

1. 시즌계정만 가진 사용자는 로그인 즉시 시즌 Home — 일반 투자를 고를 기회 자체가
   없다.
2. general account가 없는 시즌 참가자는 일반계정을 만들 UI 경로가 없다
   (`AccountSetupPanel`은 계정 0개 상태에서만 나타나고, `AccountSwitcher`는
   이미 소유한 계정만 나열한다). backend의 idempotent
   `POST /trading-accounts/general`은 이미 있었다 — 연결된 화면이 없었을 뿐.

#### 무엇을 만들었나

- **진입 라우팅을 intent 기반으로 재설계** (`features/auth/entry.ts`).
  `resolveAuthedEntryRoute(intent, accounts, storedAccountId)`:
  `new_login`(로그인·가입) → 무조건 `mode_selection` (저장 선택은 **읽지도
  않는다**); `session_restore`(스플래시) → 저장 계정이 여전히 소유 목록에 있을
  때만 `home`, 아니면 `mode_selection`. "active season 자동 진입"은 어떤
  경로에도 없다. `account_setup` route는 제거 — 계정 0개 상태도 ModeSelection이
  같은 질문의 한 형태로 처리한다.
- **`ModeSelectionScreen`** (root route `ModeSelection`,
  `screens/entry/`). 순수 view-model `buildModeSelectionModel`이 §13 사용자
  유형별 제공 옵션을 결정: 일반 투자(기존 계정 사용 or 명시적 시작), 시즌
  계속하기(참가 중 + season active), 시즌 참가하기(effective active + 서버
  미참가 + **소유 목록에 그 시즌 계정 없음** — 목록이 더 신선할 때 stale join
  CTA 방지), 지난 시즌 계정(기록 보기 — 기본값이 되지 않는다). 시즌 조회 실패는
  시즌 column만 막고(자체 재시도), 일반 투자는 계속 가능. mount/GET로 생성되는
  것은 없다.
- **일반계정 생성 플로우 단일화**
  (`useOpenGeneralAccount` + `completeGeneralAccountOpen`). ModeSelection·
  AccountSwitcher·AccountSetupPanel 세 곳이 같은 훅을 쓴다: press에서만 POST →
  목록 refetch를 **await** → 서버가 돌려준 id 선택 → 그 다음에야 caller의
  onOpened(네비게이션/시트 닫기). refetch 전에 선택하면 provider가 못 보는 id라
  fallback이 다른 계정(= 시즌)에 착지한다 — 순서가 곧 정확성이다. `start()`는
  in-flight 중 no-op, react-query v5가 onSuccess를 await하므로 `isPending`이
  생성~선택 전 구간까지 버튼을 잠근다. 서버 idempotent(`created` 필드) 위에
  이중 방어.
- **AccountSwitcher에 "일반 투자 시작하기"** — general 미보유일 때만, 계정
  row가 아닌 **action row**(dashed, 상태 badge·선택됨 없음, synthetic id 없음).
  실패 시 시트 유지 + 전체 오류 문구 + 기존 시즌 row 계속 선택 가능.
- **SeasonJoin 성공 시 새 시즌 계정을 명시적으로 선택.** 종전에는 목록
  invalidate 후 `resetToHome`이라, stored 선택(예: general)이 이겨서 "참가
  완료" 직후 일반 Home이 그려질 수 있었다. 이제 refetch 결과에서
  `findAccountForSeason(list, joinedSeasonId)`로 찾아 선택한다.
  `SEASON_ALREADY_JOINED`도 동일 (계정이 이미 있다는 뜻이므로).
  ModeSelection→SeasonJoin은 push라 뒤로가기가 ModeSelection으로 돌아온다.
- **Splash 오류 정책** (§5 D): 계정 목록/identity 조회 실패를 로그인 화면으로
  던지지 않고 명시적 재시도 화면으로. 죽은 refresh token은 기존 session-expiry
  teardown이 알아서 로그인으로 보낸다. inactive 분기는 종전 유지.

#### 검증

- frontend: `lint:accounts:check`(scope에 `src/screens/entry` 추가) ·
  `typecheck` · `npm test` **510/510** · `export:web` 모두 통과.
- 새 테스트: `entry.test.ts`(intent별 라우팅, 저장 선택 미독), `modeSelection.test.ts`
  (§13 유형: season-only/general-only/both/none/past-only/excluded/stale-join),
  `generalAccountOpen.test.ts`(refetch→select 순서, replay, 실패 시 무선택),
  `entryScenarios.test.ts`(시나리오 A/B/C를 실제 함수 합성으로 — renderer가 없는
  프로젝트에서 E2E에 가장 가까운 실행 형태), `accountLayout.test.ts`에
  ModeSelection·switcher CTA 레이아웃 불변식 추가.
- `legacyFinancialCalls` 가드의 `getCurrentSeason` allowlist에
  `ModeSelectionScreen` 추가 — 가드가 명시적으로 허용하는 "may I join" 질문이고,
  진입 route 결정은 여전히 시즌을 참조하지 않는다.
- backend (무변경 확인 겸): `lint:accounts:check` · `lint:candles:check` ·
  `typecheck` · `build` · `pnpm test` 2551 passed (33 suite는 env-gated skip) ·
  `test:e2e` **126/126** (로컬 `.env.local`의 WebSocket streaming 플래그 2개만
  CI와 동일하게 끄고 실행 — 알려진 env-driven readiness 차이, HANDOVER 2026-08-05
  기록 참조).

#### 주의사항

- `refetchAccounts()`가 이제 refetch 결과(`{ data? }`)를 돌려준다 — join/생성
  플로우가 "지금 provider가 그리는 목록"에서 새 계정을 찾기 위함이다.
- 세션 복구의 Home 직행은 **저장 선택이 유효할 때만**이다. 저장이 없거나 무효면
  ModeSelection이며, 그 화면에서 provider의 fallback 선택값은 화면 표시에
  사용되지 않는다(금융 화면이 mount되지 않으므로 금융 query도 없다).
- 일반계정 생성 후 다른 계정 캐시는 건드리지 않는다: invalidate 대상은
  `tradingAccount.list` prefix뿐이다.

---

### 작업 단위: 릴리스 E2E 복구 + 계정 전환 stale 응답·무결성 fail-closed 보완 (2026-08-05, 작업 11 보완, WORK-ID VIRTUAL-TRADING-ACCOUNT-UX-RELEASE-HARDENING-FIX-V1)

**기준 커밋** `e8063c0e7a5148718544935dff639d47682a2f9f` (= 지시받은 기준이자
`git fetch` 시점의 `origin/main`. 로컬 HEAD와 완전히 일치했고 working tree는
clean이었다 — 직전 작업과 달리 미푸시 커밋은 없었다).

**시작 시점 hosted CI 상태 (run 30928336606, `e8063c0e`)**

| Job                                 | 결과                                                       |
| ----------------------------------- | ---------------------------------------------------------- |
| Backend quality                     | 성공                                                       |
| Frontend quality                    | 성공                                                       |
| Core account PostgreSQL integration | 성공                                                       |
| Limit order PostgreSQL integration  | 성공                                                       |
| Candle fixture integration          | 성공                                                       |
| **Release-critical E2E**            | **실패** — `Canonical e2e (no environment variables)` step |

---

#### 1. Release-critical E2E 실패 — 테스트가 한 사람의 `.env`를 계약으로 굳혔다

**원인.** `AppModule`의 `ConfigModule.forRoot({ envFilePath: ['.env.local',
'.env.development', '.env'] })`는 모듈 compile 시점에 `.env`의 내용을
`process.env`로 복사한다. readiness는 요청마다 `readRedisConfig()`로
`process.env`를 다시 읽는다. 그래서 `.env`에 `REDIS_URL`이 있는 개발자 기계에서는
mock RedisService가 `PONG`을 돌려주어 `redis: 'ok'`가 나오고, `.env`도 Redis
service도 없는 CI에서는 `redis: 'disabled'`가 나온다. 테스트는 `'ok'`를
하드코딩하고 있었다.

`test:e2e`가 "환경변수를 받지 않는다"는 것은 **suite가 자기가 읽는 값을 고정할
때만** 참이다. scheduler와 calendar는 이미 고정하고 있었고 `REDIS_URL`만
빠져 있었다.

**고친 방향 — 제품 계약이 아니라 테스트를 옮겼다.** `AppService.getReadiness()`는
이미 옳았다: 설정 없음/공백 → `disabled`(degrade 아님), 설정 있음 + ping 실패 →
`unavailable`(→ `degraded`, 절대 `ready` 아님). **backend 제품 코드는 0줄
바꾸지 않았다.** canonical E2E job에 Redis service를 추가하지도 않았다 — 그러면
릴리스가 요구하지 않는 구성을 job이 주장하게 된다.

- `withPinnedReadinessEnv()`가 readiness가 읽는 환경값을 전부 고정하고
  `finally`에서 — 테스트가 이름 붙이지 않은 키까지 포함해 — 원상복구한다.
  기본 pin: calendar 연도(2026 감사분), 모든 `SCHEDULER_`/`ENABLE_` 플래그 제거,
  `REDIS_URL` 제거.
- `expectReadinessContract()`가 **양쪽 레벨 모두 `objectContaining`**으로
  검증한다. 진단 필드가 늘어나는 것은 additive 변경이고 계약 테스트를 깨서는
  안 된다. 비밀 노출 검사(`DATABASE_URL|REDIS_URL|KIS_APP_SECRET|approval_key|
access_token|secret`)는 유지·확장했다.
- readiness 테스트 1개 → 5개: 설정 없음 → `disabled`+`ready`+`reasons: []`,
  공백 `REDIS_URL`(명시적 비활성화) → `disabled`, 설정+정상 → `ok`, 설정+연결
  실패 → `unavailable`이며 `ready`가 **아님**, 그리고 진단 필드가 존재해도
  계약이 통과함을 (그 필드들의 존재를 실제로 단언해서) 증명.

**결과: 122 → 126 tests, `.env` 있는 로컬과 `.env`를 전부 치운 CI 모사 환경에서
동일하게 126/126.**

---

#### 2. WalletFx — 계정 A의 응답이 계정 B 화면에 반영될 수 있었다

react-query mutation의 `onSuccess`/`onError`는 **응답 시점의 최신 render
options**로 호출된다. `mutationFn`은 mutate() 시점에 실행되므로 계정 A로 요청이
나가지만, 콜백은 그 사이 사용자가 옮겨간 계정 B를 closure로 읽는다. 그래서 A의
quote가 B 화면에 그려지고, A의 오류가 B 제목 아래 뜨고, A의 성공 모달이 B 위에
올라오고, **A가 움직인 돈을 두고 B의 캐시가 무효화**됐다.

- 계정을 closure가 아니라 **mutation variables**로 옮겼다:
  `{ scope, payload }`, `{ scope, seasonUi, payload }`.
- `features/wallet/fxAccountScope.ts` (순수·테스트 가능): `scope`는
  `{ accountId, scopeEpoch }`. epoch는 **A→B→A를 "A를 떠난 적 없음"과 구별**한다
  — id는 다시 같아지지만 그 사이 화면은 초기화됐고 in-flight 요청은 사용자가 더
  이상 볼 수 없는 quote를 설명한다. epoch는 render 중 ref로 조정한다(가드로
  idempotent). effect에 두면 render와 effect 사이에 도착한 콜백이 이전 계정의
  scope를 읽는다.
- quote는 scope + 입력값 일치까지(기존 latest-wins 규칙 유지), execute는 scope만.
- **캐시 무효화는 게이트하지 않는다.** A의 execute가 서버에서 성공했다면 A의 돈은
  실제로 움직였고 사용자가 보고 있든 아니든 A의 캐시는 stale이다. 다만
  `variables.scope.accountId`로 — 현재 선택이 아니라 — 무효화한다. `seasonUi`도
  발행 시점의 **행위 계정**의 값을 담아 보낸다.
- pending도 scope로 판정한다(`quoteMutation.variables.scope`). A의 "환전 실행 중"
  스피너가 B 화면에 뜨지 않는다. **mutation을 `reset()`하지는 않는다** — 서버에서
  아직 진행 중이고, 그 콜백이 A의 캐시를 무효화해야 한다.

---

#### 3. 하위 금융 query의 구조적 무결성 오류가 일반 부분 실패로 숨겨졌다

`getIntegrityErrorMessage()`는 각 화면의 **1차 query(portfolio overview)에만**
적용돼 있었다. 나머지 계정 scope query는 전부 일반 부분 실패로 떨어졌다:

    walletsQuery.isError   → "지갑 요약을 불러오지 못했습니다."
    positionsQuery.isError → "보유 종목이 없습니다."
    rankingQuery.isError   → 순위 "-" · 등급 "-"

이건 일시적 장애로 읽힌다. 그러나 지갑 query의 `TRADING_ACCOUNT_SCOPE_MISMATCH`는
"지갑에 잠깐 닿지 않는다"가 아니라 **서버가 저장된 지갑이 엉뚱한 계정에 붙어
있는 것을 발견하고 답하기를 거부했다**는 뜻이다. 그걸 자신만만한 총 자산 옆의
회색 박스로 그리면, 서버가 보증하지 못하겠다고 한 화면을 멀쩡하다고 말하는 것이다.

- `features/tradingAccount/accountIntegrityGate.ts` — 화면이 이미 들고 있는 query
  상태에 대한 순수 함수. 새 오류 프레임워크도, 전역 상태도, error boundary도
  만들지 않았다. 구조적 오류가 **하나라도** 있으면 화면 전체가 fail-closed되고,
  일시적 오류는 기존 section 알림을 그대로 유지한다. 판정은 이미 단일 소스인
  `classifyAccountError`가 한다.
- 재시도는 **실제로 실패한 query만** 다시 조회한다.
- 적용: `GeneralAccountHome`(총 자산·지갑·보유 종목), `SeasonAccountHome`(+자산
  추이·순위), `PortfolioScreen`(+보유 종목·자산 추이), `MyScreen`(순위·시즌 기록),
  `WalletFxScreen`(지갑 — 서버가 보증 못 하는 지갑으로 환전 폼을 띄우지 않도록
  폼보다 먼저 return), `WalletTransactionsScreen`(원장),
  `RecordOrderListScreen`(거래 내역).
- 문구는 "0이라는 뜻이 아닙니다"를 명시하고 실패한 section 이름을 담는다.
- `integrityErrors.ts`에 backend 실제 코드 3개를 추가했다:
  `SETTLEMENT_ACCOUNT_LINK_INTEGRITY`, `SETTLEMENT_SNAPSHOT_SCOPE_MISMATCH`,
  `SETTLEMENT_SNAPSHOT_SCOPE_REPAIR_REQUIRED`. 오늘은 정산 job만 던지므로 화면이
  볼 일은 거의 없지만, 이 집합의 의미와 정확히 같다. backend 전수 조사 결과
  HTTP로 도달 가능한 나머지 구조적 코드는 이미 전부 들어 있었다
  (`INVALID_RANKING_SCOPE`는 400 요청 검증이라 손상이 아니다 — 넣지 않았다).

---

#### 4. 세션 만료 — 알림이 유실되고, cache가 navigation 뒤에 정리됐다

**A. 유실.** `notifySessionExpired()`가 handler 등록 **전에** 불리면
`notified = true`만 세워지고 알림은 사라졌다. axios 싱글턴은 React 트리보다 먼저
존재하고 handler는 effect에서 등록되므로, **밤새 만료된 refresh 토큰으로 cold
start 하는 경우** — 이 일이 일어날 가능성이 가장 높은 바로 그 순간 — teardown이
아예 실행되지 않았다. 사용자는 모든 요청이 401인 정상처럼 보이는 앱에, 이전
세션의 캐시를 화면에 둔 채 남겨졌다.

→ `pending`을 보존하고 다음에 등록되는 handler에게 **정확히 한 번** 전달한다.
단일 handler 구조 그대로 — emitter도 bus도 subscriber 목록도 없다.
`resetSessionExpiryNotice()`는 `notified`와 `pending`을 **둘 다** 지운다.
죽은 세션의 만료가 방금 성공한 로그인을 무너뜨리면 안 된다.

**B. 순서.** bridge가 `void endSession(...)`과 `resetToLoginFromRef()`를 나란히
호출했고, `endSession`은 AsyncStorage를 await한 **뒤에야** 캐시를 지웠다. 그
사이 토큰은 없는데 이전 세션의 잔액은 캐시에서 읽히는 창이 있었다.

→ `features/auth/sessionTeardown.ts`가 순서를 소유한다: **캐시(첫 await 이전에
동기적으로) → 토큰·storage → navigation reset(마지막, `finally`에서)**.
storage 쓰기가 실패해도 사용자는 로그인 화면에 도달한다 — 공용 기기에서
인증할 수 없는 앱 안에 갇히면 안 된다. `endSession`도 캐시를 먼저 지우도록
뒤집었다. 명시적 logout(`useLogout`)의 동작과 저장된 계정 선택 유지 정책은
그대로다.

---

#### 5. RecordOrderList — 비활성 query를 재시도하는 버튼

seasonId에 대응하는 소유 계정을 못 찾으면 "이 시즌의 계정을 찾을 수 없습니다"를
띄우고 재시도를 `ordersQuery.refetch()`에 걸었다. 그 query는
`enabled: hasAccount`라 그 상태에서는 **비활성이고 refetch는 아무 일도 하지
않는다.** 버튼이 장식이었다. 게다가 "계정 목록 조회 실패"와 "목록은 멀쩡한데 이
시즌 계정이 없음"이 한 상태로 뭉쳐 있었다.

`features/record/seasonAccountLookup.ts`가 네 상태로 나눈다: `loading` ·
`account_list_error`(재시도 = `refetchAccounts()`) · `account_missing`(빈 주문
목록으로 표현하지 않는다 — 그건 그 시즌에 거래가 없었다는 주장이고, 화면은 그걸
알지 못한다. 계정 연결 문제 가능성을 설명한다) · `ready`. 캐시된 목록이 있으면
background refetch 실패보다 목록을 우선한다. 빈 `accountId`로는 절대 요청하지
않는다. foreign account와 missing account를 클라이언트가 구별하려 들지 않는
기존 정책은 그대로다.

---

#### 6. frontend lint gate (범위 한정)

frontend에는 lint가 전혀 없었다. `typecheck`·`test`·`export:web` 중 무엇도
의존성이 빠진 effect, 떠 있는 promise, 조건부 hook을 볼 수 없다 — 이번 릴리스가
손으로 잡아 온 결함이 정확히 그 부류다.

- `frontend/eslint.config.mjs` 신규 + devDependency 5개(eslint, @eslint/js,
  typescript-eslint, globals, eslint-plugin-react-hooks). `npm ci` 구조는 유지.
- `npm run lint:accounts:check` — `--no-fix --max-warnings=0`, `*.test.ts` 제외
  (node:test의 `describe()`/`it()`은 설계상 floating promise다).
  범위: `features/auth`·`features/tradingAccount`·`features/record`·
  `features/wallet`·`app/AppProviders.tsx`·`services/api/sessionExpiry.ts`·
  `screens/auth`·`screens/home`·`screens/my`·`WalletFxScreen`·`OrderScreen`·
  `AssetDetailScreen`·`RecordOrderListScreen`·`components/tradingAccount`·
  `CTAButton`. 전체 저장소 부채는 건드리지 않았다.
- 규칙은 전부 "실제 동작을 깨뜨릴 수 있는 것"만. Prettier plugin·import 정렬·
  네이밍 규약 없음. 초기 33건을 **`--fix` 없이 손으로** 고쳤다.
- **게이트가 실제로 닫히는지 확인했다**: 위반 주입 시 exit 1(2 errors), 복구 후
  exit 0.
- **`exhaustive-deps`가 살아 있는 버그를 잡았다.** `OrderScreen`의 `quoteDisplay`
  useMemo가 자기 아래에 선언된 `const asset`을 읽고 있었다. factory는 render 중
  실행되므로 `quoteData`가 처음 non-null이 되는 render에서 TDZ에 걸려
  `ReferenceError: Cannot access 'asset' before initialization` — **견적이 성공한
  바로 그 순간 주문 화면이 죽는다.** 선언을 memo 위로 올리고 dep을 채웠다.
- CI `Frontend quality` job 순서: install → **lint** → typecheck → test →
  web export.

---

#### 7. 텍스트 잘림

이번에 손댄 상태 화면 전부를 훑었다. 새 fail-closed 문구는 전부 `ErrorState`
안에서 렌더된다 — ScrollView + `flexGrow: 1` + `lineHeight`, `numberOfLines`
없음(기존 규약, 테스트로 고정돼 있다).

실제로 고친 것: `RecordOrderListScreen`의 행이 이름 column에 `flex: 1,
minWidth: 0`이 없어 **긴 한국어 종목명이 금액 column을 화면 밖으로 밀어낼 수
있었다.** 이름 column과 금액 column(`flexShrink: 0`)을 분리하고 gap을 넣었다.
`MyScreen`·`InlineEmptyState`·취소 버튼 라벨에 `lineHeight`를 채웠다.

`accountLayout.test.ts`에 규약 10건을 추가했다: 긴 종목명 wrap, 긴 닉네임/이메일
wrap, fail-closed 문구가 완결된 문장이고 "데이터가 없습니다"/"준비 중"으로 읽히지
않으며 "0이라는 뜻이 아닙니다"를 담을 것, account-list 실패와 season account 부재
문구가 서로 다를 것, 그리고 WalletFx가 캐시 무효화를 현재 선택이 아니라
`variables.scope.accountId`로 한다는 회귀 가드. **렌더러가 없는 프로젝트이므로
실제 폭·font scale 실측은 여전히 수동 검수 항목이고, 이번에도 하지 않았다.**

---

**변경 파일**

frontend 신규 5(+테스트 4): `features/wallet/fxAccountScope.ts`,
`features/tradingAccount/accountIntegrityGate.ts`,
`features/record/seasonAccountLookup.ts`, `features/auth/sessionTeardown.ts`,
`eslint.config.mjs`. frontend 수정 22 + `package.json`/`package-lock.json`.
backend 수정 1: `test/app.e2e-spec.ts` **(제품 코드 0줄)**. docs 2, CI 1.
**backend `src/` 0파일, `prisma/` 0파일, migration 0건.**

**검증 결과 (이 환경에서 실제 실행)**

| 명령                                                                 | 결과                                       |
| -------------------------------------------------------------------- | ------------------------------------------ |
| `backend: pnpm run lint:accounts:check`                              | PASS                                       |
| `backend: pnpm run lint:candles:check` / `format:candles:check`      | PASS                                       |
| `backend: pnpm run typecheck` / `pnpm run build`                     | PASS                                       |
| `backend: pnpm exec jest --runInBand` (unit)                         | PASS — 2551 pass / 37 skip                 |
| `backend: pnpm run test:e2e` (`.env` 있는 로컬)                      | PASS — **126/126** (기준 122)              |
| `backend: pnpm run test:e2e` (`.env` 3개를 치우고 `env -i`, CI 모사) | PASS — **126/126**                         |
| `frontend: npm run lint:accounts:check`                              | PASS — 0 errors (위반 주입 시 exit 1 확인) |
| `frontend: npm run typecheck`                                        | PASS                                       |
| `frontend: npm test`                                                 | PASS — **476** (기준 467)                  |
| `frontend: npm run export:web`                                       | PASS — 1.5MB 번들                          |

> `pnpm test -- --runInBand`는 pnpm이 `--`를 그대로 전달해 jest가 `--runInBand`를
> **테스트 경로 패턴**으로 해석하고 "No tests found"로 exit 1이 된다. 실제 명령은
> `pnpm exec jest --runInBand`(또는 CI가 쓰는 `pnpm test`)다.

**이 환경에서 실행하지 못한 것**

- **DB 통합 suite(core account / limit order), `migrate deploy`·`status`·
  `diff --exit-code`, repair·audit dry-run.** 이 세션에는 PostgreSQL도 Redis도
  설치돼 있지 않다(`pg_isready`·`redis-cli` 없음, 실행 중인 프로세스 없음).
  다만 이번 작업은 `backend/src`와 `backend/prisma`를 **한 글자도** 바꾸지
  않았으므로 schema drift는 구조적으로 발생할 수 없고, 해당 job들은 기준
  커밋에서 이미 green이었다. hosted CI가 확인한다.
- 실제 렌더링 기반 텍스트 잘림 실측(좁은 폭 / font scale 1.3+).

---

### 작업 단위: 가상 트레이딩 계정 UX 완성 + 릴리스 하드닝 (2026-08-05, 작업 9 잔여 + 작업 10 보완, WORK-ID VIRTUAL-TRADING-ACCOUNT-UX-AND-RELEASE-HARDENING-V1)

**기준 커밋** `0a837c8c291ec22b290e82a711c4444b25b23259` (= 지시받은 기준이자
`git fetch` 시점의 `origin/main`).
**시작 시점 로컬 HEAD** `8d855cf600e1a6ea8263a13b2b6e43432dc139dc` — 직전 작업
(WORK-ID `FRONTEND-ACCOUNT-SCOPE-COMPLETION-AND-RELEASE-HARDENING-V1`)의 커밋이
**푸시되지 않은 채** 로컬에만 있었다. 미커밋 변경은 없었다(working tree clean).
그 커밋을 초기화하거나 되돌리지 않고, 먼저 기준선으로 재검증한 뒤(backend
typecheck·build·2550 unit / frontend typecheck·414 tests 전부 통과) 그 위에
이번 작업을 쌓았다. **이 환경에는 여전히 push 자격증명이 없어 origin에 올리지
못했다. 최종 origin/main은 `0a837c8c` 그대로이며, 로컬이 2 커밋 앞선다.**

**이번 작업이 남아 있던 이유**

직전 작업은 "현재 금융 화면"을 계정 scope로 옮겼지만, 계정을 *고르기 전*과
*시즌 홈*에는 손대지 않았다. 그 두 곳에 같은 결함이 남아 있었다: 화면이 말하는
계정과 서버가 답하는 계정이 다르다.

**A. 앱 진입이 시즌에 묶여 있었다 (§3)**

Splash·Login·Signup이 각각 `getCurrentSeason()`을 호출하고 그 답으로 라우팅했다.
이건 서로 다른 두 질문을 하나로 합친 것이다 — _참가할 시즌이 있는가_(서버의
성질)와 _이 사용자가 쓸 계정이 있는가_(사용자의 성질). 일반계정을 가지고 있고
모든 시즌이 끝난 사용자는 멀쩡히 쓸 수 있는 앱을 두고 시즌 화면으로 보내졌다.

이제 진입은 **소유 계정 목록**으로 결정한다: 토큰 → `me` seed →
`tradingAccount.list(userId)` 조회 → 계정이 있으면 MainTabs, 없으면 계정 개설
화면. 판단은 순수 함수(`features/auth/entry.ts`)이고 I/O는 `useEnterApp()`
하나로 모았다. 목록 조회 **실패는 "계정 없음"으로 취급하지 않는다** — 네트워크
장애를 빈 목록으로 보고하면 사용자가 계정을 하나 더 만들게 된다.

**B. 계정이 하나도 없는 사용자에게 출구가 없었다 (§3.3)**

`POST /trading-accounts/general`은 작업 6에서 구현됐지만 UI가 없었다. 계정이
없는 사용자는 모든 금융 화면이 비어 있고 모든 경로가 시즌 화면으로 돌아왔다.
`AccountSetupPanel`이 두 입구(일반계정 개설 / 시즌 참가)를 제공한다. 개설은
**명시적 press의 POST 뿐** — 개설은 초기 자본을 지급하고 지갑과 원장 행을
쓴다. GET·화면 mount·네비게이션이 그걸 하게 두면, 돈을 만드는 읽기가 되고
재시도 한 번이면 버그와 구분되지 않는다. 서버가 멱등하므로 두 번 눌러도 하나다.

**C. 시즌 홈이 "현재 시즌"을 읽고 있었다 (§10.1·§12)**

HomeScreen은 legacy `/home`을 호출했다. 그 엔드포인트는 _현재_ 시즌의
participant를 서버에서 스스로 찾는다. 즉 선택 계정이 현재 시즌 계정일 때만
맞고, 그 외에는 한 시즌의 이름 아래 다른 시즌의 돈을 보여준다. 그리고 선택
정책 규칙 4(가장 최근 개설)가 정산된 시즌 계정에 착지할 수 있고, 사용자는
switcher에서 아무 계정이나 고를 수 있으므로 이건 도달 가능한 경로다.

신규 `SeasonAccountHome`이 계정 scope 읽기(`/portfolio`, `/portfolio/equity`,
`/wallets`, `/positions`)와 **명시적 `seasonId`를 준 랭킹**(`/ranking?seasonId=`)
으로 같은 화면을 만든다. `rankType`은 정산된 시즌이면 `final`, 아니면 `daily` —
틀리게 물으면 빈 랭킹이 오고 그건 "순위 없음"으로 읽힌다. MyScreen의 등급·순위도
같은 경로로 바꿨다. HomeScreen은 이제 선택 계정 mode로 분기하는 얇은 화면이다
(계정 없음 / general / season). `features/home/*`는 사용처가 사라져 삭제했고
`QUERY_KEYS.home.dashboard`도 함께 없앴다. **backend `/api/v1/home`은 그대로
남아 있고 계약도 바뀌지 않았다** — 클라이언트가 쓰지 않을 뿐이다.

**D. 계정 목록 캐시가 사용자별로 분리되어 있지 않았다 (§3.1)**

`['tradingAccount','list']` 하나를 두 사용자가 공유했다. 로그아웃이 캐시를
비우지만, 이 목록은 로그인 직후 **가장 먼저 읽는** 항목이기도 하다. 이전 항목이
사라지기 전에 seed·refetch하는 경로가 하나라도 있으면 B가 A의 계정 목록을 받고,
거기서 고른 계정으로 account-scoped 조회를 날린다. 이제 키가
`['tradingAccount','list',userId]`라서 B의 키는 애초에 쓰인 적이 없다.
userId 없이 무효화해야 하는 호출부(시즌 참가 등)를 위해 `listAll` prefix를
남겼다. 랭킹 키에도 `seasonId`를 넣었다 — Home은 계정의 시즌을 명시하고 공개
랭킹 탭은 "현재"를 뜻하므로, 한 항목을 공유하면 이번 시즌 순위가 지난 시즌
이름 옆에 찍힌다.

**E. legacy 호출 회귀 가드 (§12)**

`features/tradingAccount/legacyFinancialCalls.test.ts`: legacy
implicit-account 금융 함수는 **정의도 import도 금지**, 지정한 금융 화면은
account-scoped surface를 반드시 읽어야 하며, `getCurrentSeason`은 시즌 전용
4개 파일에서만 허용한다. 주석은 스캔 전에 제거한다(제거 이유를 설명한 주석이
가드를 울리면 주석을 지우게 된다). **위반을 주입해 실제로 실패하는 것을
확인했다** — 실패할 수 없는 가드는 아무것도 증명하지 않는다. 남아 있던 dead
legacy 코드(`getPositions`·`getPositionForAsset`·`getPositionQuantity`,
`toSeasonEntryRoute`)도 삭제했고 타입만 남겼다.

**F. migration drift가 실제로 존재했다 (§24)**

`prisma migrate diff --exit-code`가 **2를 반환**했다. `equity_snapshots`의
index 3개를 migration SQL은 명시적으로 이름 지었는데 `schema.prisma`가 `map:`
으로 고정하지 않아, Prisma가 자기 기본 이름(63바이트 절단본)을 계산하고 rename
으로 보고했다. 직전 기록은 이를 "이름만 다른 무해한 차이"로 남겼지만, **기존
CI의 drift gate가 바로 그 명령을 쓰고 있으므로 그 job은 오늘 main에서 실패
상태였다**(push 자격증명이 없어 hosted CI가 한 번도 돌지 않아 드러나지 않았다).
`map:`으로 3개를 고정해 drift를 0으로 만들었다. **migration은 추가하지 않았다** —
DB는 이미 옳았고 schema 선언만 DB를 따라가지 않았다. schema contract spec에
"명시적으로 이름 지은 index는 `map:`으로 고정되어야 한다"를 추가했다.

**G. candle lint gate가 닫혀 있었다 (§17 부수)**

`lint:candles:check`가 **17 errors로 실패**하고 있었다. 기준 커밋
`0a837c8c`에서도 동일하므로 이번 작업이 만든 것이 아니다. 원인은 이
gate의 glob이 `scripts/lib` 전체를 덮는데, 작업 7·8·10에서 그 디렉터리에
candle과 무관한 repair/audit 헬퍼가 들어왔기 때문이다. drift gate와 같은
이유로(hosted CI 미실행) 드러나지 않았다. **빨간 gate는 읽히지 않는다** —
17건을 모두 고쳤다: raw 쿼리 5곳을 assertion 대신 `$queryRawUnsafe<T>` 제네릭으로
(eslint `--fix`는 이 assertion을 "불필요"로 보고 지워서 더 나쁜 오류를 만들었다 —
되돌리고 손으로 했다), prettier 6건 자동 수정, `jest.requireActual`에 타입 인자
명시, 남은 jest mock 표면 4건은 사유를 적은 지역 disable. 로직 변경 없음은
통합 12 suite + repair dry-run 6종 재실행으로 확인했다.

**H. CI (§17)**

기존 4 job(backend quality / frontend quality / limit-order DB / candle
fixture)에 2개를 추가하고 2개를 보강했다.

- **Core account PostgreSQL integration (신규)** — PG16 + Redis7, `TZ=UTC`,
  migrate deploy → status → **drift gate**, 계정·소유권·링크·financial scope·
  trading scope·general account·order replay/cancel scope·general performance·
  snapshot scope·ranking scope·season join·auth·ops lock 12 suite를
  `--runInBand`로, 이어서 repair 5종 + `audit-general` dry-run.
- **Release-critical E2E (신규)** — `pnpm test:e2e`, **환경변수 없이**.
- Backend quality에 `lint:accounts:check` 추가(계정 계층 product 파일 한정).
  spec 파일은 제외한다 — 저장소의 기존 lint 부채 ~900건이 거의 전부 spec의
  `no-unsafe-*`이고, 그걸 함께 묶으면 이 규칙이 무엇도 지키기 전에 무관한 오류
  900건을 먼저 고쳐야 한다. 이 게이트를 0으로 만들기 위해 product 오류 2건을
  고쳤다(미사용 import 삭제, 의도적인 control-char 정규식에 사유 있는 disable).
- Frontend quality에 `npm run export:web` 추가 — `tsc --noEmit`은 타입을
  증명하지만 모든 모듈이 실제로 resolve되고 앱이 빌드되는지는 번들만 증명한다.

**I. 텍스트 잘림 (§20)**

렌더러가 없는 프로젝트이므로 새 화면 2개(`SeasonAccountHome`,
`AccountSetupPanel`)를 기존 `accountLayout.test.ts` 규약에 추가했다: 시즌명·
금액의 `lineHeight`/`flexShrink`, 순위·등급 2단 카드의 `minWidth: 0`,
setup 화면의 ScrollView + `flexGrow: 1`, `numberOfLines` 없음. 자동 렌더링
검수는 하지 않았다(§20의 폭·font scale 실측은 여전히 수동 검수 항목).

**변경 파일**

frontend 신규 4: `features/auth/entry.ts`·`useEnterApp.ts`,
`components/tradingAccount/AccountSetupPanel.tsx`,
`screens/home/SeasonAccountHome.tsx` (+테스트 2: `entry.test.ts`,
`legacyFinancialCalls.test.ts`). frontend 삭제 2: `features/home/api.ts`·
`mapper.ts`. frontend 수정 17. backend 수정 10: `prisma/schema.prisma`(map 3개),
`general-performance-schema.spec.ts`, `ad-reward.service.ts`(주석 1줄),
`general-account-integrity.ts`(미사용 import), `package.json`(lint script),
그리고 candle gate를 닫히게 하던 `scripts/lib` 5파일(lint 수정만).
docs 7, CI 1. **backend 제품 로직 변경 0줄, migration 0건.**

**검증 결과 (이 환경에서 실제 실행)**

| 명령                                                      | 결과                                                          |
| --------------------------------------------------------- | ------------------------------------------------------------- |
| `backend: pnpm typecheck` / `pnpm build`                  | PASS                                                          |
| `backend: pnpm test` (unit)                               | PASS — 2551 pass / 37 skip                                    |
| `backend: 통합 (PG16, --runInBand)`                       | PASS — 21 suite (신규 CI job의 12 suite 포함), 실패 0         |
| `backend: pnpm test:e2e` (환경변수 없음)                  | PASS — 122/122                                                |
| `backend: prisma format/validate/generate/migrate status` | PASS                                                          |
| `backend: prisma migrate diff --exit-code`                | **PASS(0) — 수정 전에는 2**                                   |
| `backend: repair 5종 + audit-general dry-run`             | PASS — findings 0, exit 0, 쓰기 없음                          |
| `backend: lint:accounts:check`                            | PASS — 0 errors                                               |
| `backend: lint:candles:check` / `format:candles:check`    | PASS — **수정 전에는 17 errors로 실패(기준 커밋에서도 동일)** |
| `backend: eslint 전체`                                    | 기존 부채 잔존(이번 작업 증가분 0, 감소분 17)                 |
| `frontend: tsc --noEmit`                                  | PASS                                                          |
| `frontend: npm test`                                      | PASS — 429 (기준 414)                                         |
| `frontend: npm run export:web`                            | PASS — 1.5MB 번들                                             |

**주의: dry-run은 빈 DB 위에서 실행했다.** "0 findings"는 도구가 깨끗한 DB를
깨끗하다고 말한다는 것만 증명한다. 손상이 있을 때 말하는지는 손상 주입 통합
suite(작업 10에서 6개 도구 전부 확보)가 증명하며, 그 쪽이 신뢰의 근거다.

**실행하지 않은 것**

- hosted CI: push 자격증명이 없어 GitHub Actions는 한 번도 돌지 않았다. 새 job
  2개는 YAML 파싱과 **동일 명령의 로컬 실행**으로만 검증했다.
- 실제 렌더링 기반 텍스트 잘림 검수(좁은 폭 / font scale 1.3+).
- 광고 provider 연동, 일반계정 매매·환전 backend — 게이트 그대로 유지.

---

### 작업 단위: 프런트엔드 계정 scope 완성 + 릴리스 하드닝 (2026-08-04, 작업 9 보완 + 작업 10, WORK-ID FRONTEND-ACCOUNT-SCOPE-COMPLETION-AND-RELEASE-HARDENING-V1)

**기준 커밋** `0a837c8c291ec22b290e82a711c4444b25b23259`
(`git fetch` 후 `origin/main` HEAD와 동일함을 확인. 이후 새 커밋 없음.)
**최종 커밋** 이 작업 단위 기록을 담은 커밋 자신 — `git log -1` 참조.
(로컬 커밋 1개. 이 환경에는 push 자격증명이 없어 origin에 올리지 못했다.)

**목적**

작업 9가 만든 계정 선택 계층을 **모든 현재 금융 화면과 mutation까지** 확장하고
(A), 그 위에서 backend·frontend·DB·배치·운영 도구·핵심 흐름을 최종 점검한다(B).
핵심 목표 하나: _사용자가 보고 있는 계정과 실제로 조회·주문·환전되는 계정이
달라지는 경로를 남기지 않는다._

**작업 9 보완 (A)**

- **A-2 주문 흐름을 계정에 결속.** `Order` route param에 `accountId`를
  **필수**로 추가했다. OrderScreen은 진입 시점의 route accountId를 끝까지
  쓰고 `selectedAccountId`를 다시 읽지 않는다. 다른 탭에서 계정을 바꾸면
  "선택된 계정"이 조용히 달라지고, 제출 시점에 그것을 읽으면 시즌 계정으로 받은
  견적이 일반 계정 create로 나간다. 선택이 route 계정에서 벗어나면
  (`resolveAccountBinding` → `account_changed`) 견적·idempotency key·수량·
  지정가·성공 상태를 모두 버리고 화면을 막은 뒤 재진입을 안내한다 — 새 계정으로
  자동 전환하지 **않는다**. 소유 목록에 없는 route accountId는 unknown id와
  타인 id를 구분하지 않고(백엔드가 의도적으로 같은 404) 동일하게 처리한다.
- **A-3 AssetDetail.** 시세·캔들·종목 정보는 공용 캐시 그대로. position만
  `tradingAccount.positions(accountId, …)` 키로 전환했고, 매수/매도 게이트는
  전역 `getCurrentSeason()`이 아니라 **선택 계정의** capability에서 나온다
  (그 계정의 `season.seasonStatus` 포함). 매도는 그 계정의 실제 보유 수량만
  본다. 계정이 바뀌면 키가 바뀌므로 이전 계정 수량이 남을 구조가 없다.
- **A-4 Wallet/FX.** WalletFxScreen·WalletTransactionsScreen을 account-scoped
  로 전환. 계정 변경 시 견적·idempotency key·금액·성공 결과를 초기화한다
  (`useEffect([accountId])`). 당시 일반계정은
  `GENERAL_ACCOUNT_FX_NOT_IMPLEMENTED` 준비 중 화면을 보여주고 **요청을
  보내지 않았다**. 후속 `GENERAL-ACCOUNT-FX-V1`에서 같은 화면과
  reset/gate를 그대로 재사용해 active general FX를 열었다. 공개 환율
  (`/fx/rates/current`)은 공용이므로 계정 키를 붙이지 않았다.
- **A-5 주문 목록·취소.** RecordOrderListScreen은 route `seasonId`로부터
  **그 시즌의 계정**을 찾아 account-scoped orders API를 쓴다. 전역 선택 계정을
  쓰면 이 시즌 화면에 일반계정 주문이 뜨고 취소 버튼이 엉뚱한 계정을 겨눈다.
  응답 row 모양이 다르므로(`asset` 중첩) `toRecordOrderItem`으로 한 번만
  평탄화한다. 종료된 시즌 계정도 읽기는 그대로 되고, 열린 주문이 없으니 취소는
  자연히 비활성이다.
- **A-6 Home.** 선택 계정 mode로 분기한다. season 계정은 기존 시즌 대시보드
  그대로, general 계정은 신규 `GeneralAccountHome`(TWR·총자산·최초 지급 자본·
  누적 외부자금·누적 광고보상·투자손익·지갑·보유 종목, 시즌 UI 없음). general
  계정일 때 `/home` 요청 자체를 보내지 않는다 — 그건 시즌 참가에 대한 질문이다.
  수익률 라벨은 응답의 `returnRateMethod`에서 읽고, 성과 unavailable을 0%로
  위장하지 않는다. 모든 시즌 blocked 상태에도 AccountSwitcher를 남겨서
  "시즌이 종료되었습니다"가 막다른 길이 되지 않게 했다.
- **A-7 로그인 lifecycle.** 로그인/가입 성공 시 `beginSession()`이 (1) 이전
  사용자 캐시 clear → (2) 응답의 user를 `QUERY_KEYS.me`에 seed → (3) 계정 목록
  invalidate 순으로 실행한다. Provider의 계정 query는 `enabled: !!userId`라
  seed가 없으면 로그인 전 401에 머물고 앱 재실행 전까지 switcher가 비어 있었다.
- **A-8 로그아웃·세션 만료.** 로그아웃을 `useLogout()` 하나로 통합하고
  (MyScreen·SettingsScreen에 복사본이 둘 있었다) `queryClient.clear()`로 **전체**
  캐시를 지운다. 기존 구현은 `['tradingAccount']`·`['me']`만 지워서
  `['wallet']`·`['positions']`·`['portfolio']`·`['order']`·`['home','dashboard']`
  ·`['record']`·`['ranking']`이 다음 사용자 세션으로 넘어갔다. invalidate가 아니라
  **remove**인 이유: invalidate된 항목은 refetch 중에도 읽히고, 그 창이 정확히
  다음 사용자의 첫 렌더다. refresh token 실패도 이제 같은 정리를 한다 —
  `sessionExpiry.ts`(단일 콜백, 이벤트 버스 아님)가 앱 루트에 알리고 캐시를
  비운 뒤 로그인으로 reset한다.
- **A-9 fallback 정책 결함 수정.** `isParticipatingSeasonAccount`가 계정 status만
  보고 **season status를 보지 않았다**. 정산 대기(`ended`)나 종료 처리 실패로
  active로 남은 `settled` 시즌 계정이 살아있는 general 계정을 이겼다. 이제
  `season.seasonStatus === 'active'`를 함께 요구한다. 그런 계정도 규칙 4
  (가장 최근 개설)로 여전히 도달 가능하다 — 읽을 수 있는 기록이지, 착지점이
  아닐 뿐이다.
- **A-10 응답 accountId 대조.** `assertAccountScope(endpoint, expected, payload)`
  를 account-scoped 호출 전체에 적용했다. 응답이 `tradingAccountId`를 **보냈고**
  그것이 요청과 다르면 값이 화면·캐시·mutation 성공에 도달하지 못하고 구조적
  무결성 오류가 된다. 필드가 **없는** 응답은 위반이 아니다(주문 상세·create·
  cancel·FX는 legacy row 모양이고 경로가 이미 계정을 지목했다). 로그는 endpoint와
  두 id **뿐** — 다른 계정의 payload를 로그로 옮기는 건 같은 유출이다(테스트로
  고정).
- **A-11 mutation wrapper + targeted invalidation.** 실제 backend route 기준으로
  order quote/create/cancel, FX quote/execute, ad reward claim wrapper를 추가했다
  (accountId가 **첫 인자**라 호출 시점에 대상이 정해진다). 무효화는
  `invalidation.ts`가 담당하며 **그 계정 키만** 건드린다. `tradingAccount.all`
  전체 무효화는 다른 계정의 멀쩡한 캐시를 버리는 것이고, 공용 시세·캔들·종목
  상세는 주문으로 바뀌지 않으므로 건드리지 않는다. cancel은 position을,
  FX는 position을 무효화하지 않는다(체결이 아니므로 보유가 변하지 않는다).
- **A-12 legacy 사용처 정리.** 현재 금융 화면의 legacy current-participant 호출
  **0개**. 죽은 wrapper(`getWallets`·`quoteOrder`·`createOrder`·`cancelOrder`·
  `quoteFx`·`executeFx`·`getWalletTransactions`·`getPortfolio*`)를 제거했다.
  남긴 것: 시즌 라우팅용 `getCurrentSeason`(Splash/Login/Signup/SeasonJoin/
  Ranking/RecordSeasonList), 공개 환율, 기록용 season API, 모든 타입과 mapper.
  시즌 참가 성공 시 계정 목록을 invalidate하도록 고쳤다 — 참가는 **새 계정을
  만든다**. SeasonJoin이 막다른 길이 되지 않도록, 계정을 이미 가진 사용자에게는
  "홈으로 이동"을 제공한다.

**작업 10 (B)**

- **B-3 e2e 기준선을 원인별로 정리했다.** 기준 커밋 4건 실패 → **0건**, 그리고
  이제 **환경변수 없이** 통과한다(이전에는 `JWT_ACCESS_SECRET=test-secret` 필요,
  없으면 62건 실패).
  - _토큰 62건(공통 원인 수정)._ 테스트가 하드코딩 `'test-secret'`으로 서명하고
    앱은 `.env`/`.env.development` 값으로 검증했다. 이제 앱의 ConfigService에서
    실제 secret을 읽어 서명한다. 미문서화 환경변수 의존이 사라졌다.
  - _readiness(환경 의존)._ `.env.local`의 `SCHEDULER_MARKET_CANDLE_SYNC_ENABLED=true`
    가 `scheduler.enabled`를 true로 만들어 개발 머신마다 실패했다. 캘린더 연도를
    이미 고정하던 것과 같은 방식으로 `SCHEDULER_*`/`ENABLE_*`도 고정했다
    (`getOpsSchedulerConfig()`는 요청마다 process.env를 읽는다). 추가로 prisma
    mock에 `marketSessionOverride`가 없어 override 로더 cold start가 실패,
    readiness가 늘 `degraded`였다.
  - _wallets 500(obsolete fixture)._ wallet fixture에 `reservedAmount`가 없어
    `balanceAmount.sub(undefined)`가 던졌다. 예약금 컬럼 도입 이전 fixture다.
  - _home settled 500(obsolete fixture)._ 작업 8 A-4의 전체 set preflight
    (`seasonRanking.findMany`)가 mock되지 않았다.
  - _orders cancel 401(obsolete test)._ cancel route가 **생겼는데** 테스트는
    route-level 404(무인증)를 기대하고 있었다. 실제 계약(404 `ORDER_NOT_FOUND`
    masking, 쓰기 없음)으로 고쳤다.
  - 부수 발견: e2e의 `OpsJobName` mock에 `limit_order_*` 3개가 빠져 있어 세 개의
    computed key가 모두 문자열 `"undefined"`가 되고 readiness가 가짜 job 하나를
    보고했다. **실제 enum은 정상**이라 제품 결함은 아니다.
- **B-4 동시성·멱등성.** DB 통합 20 suite 전부 통과(실패 0). 일반계정 동시 생성/
  최초 지급, 광고 claim 동일 키 동시 요청, market·limit 주문 멱등 replay,
  cancel 중복, FX 동일 키 + 동시 초과지출, ranking refresh↔settlement 직렬화,
  daily snapshot↔광고 지급 동시 실행, ops job lock을 포함한다.
- **B-5 무결성 audit.** 6개 도구 dry-run 모두 findings **0**. 다만 그 실행은 빈
  DB 위였다 — 0을 신뢰하려면 0이 아닐 때 0이 아니라고 말하는지 알아야 한다.
  coverage가 없던 두 도구(`repair-snapshot-scope`, `audit-general-accounts`)에
  손상 주입 통합 테스트를 추가했다(신규
  `src/portfolio/snapshot-scope-audit.integration.spec.ts`): 탐지 → dry-run 무기입
  → apply가 추론 가능한 행만 복구 → 추론 불가 행은 보고만 하고 **건드리지 않음**
  → 재실행 멱등 → non-null mismatch는 절대 덮어쓰지 않고 exit 1 → audit은
  read-only. 나머지 4개 도구는 기존 suite가 이미 같은 주입 검증을 한다.
- **B-6 Prisma.** format/validate/generate/migrate status 모두 정상, 미적용
  migration 없음. **이번 작업의 migration은 0건**이다. `migrate diff`가 보고하는
  `equity_snapshots` 3건은 **index 이름 차이뿐**이며(마이그레이션 SQL의 명시적
  이름 vs Prisma의 자동 명명) 구조 차이가 아니다. 기준 커밋에도 동일하게 존재한다.
- **B-7 오류 계약.** 프런트에 누락된 3종을 채웠다. `ORDER_NOT_FOUND`(취소 흐름이
  "알 수 없는 서버 오류 code=…"를 보여주고 있었다), `FINAL_TIER_ASSIGNMENT_CONFLICT`
  (무결성 집합에 추가), `AD_REWARD_PROVIDER_UNAVAILABLE`(**일시적 외부 의존**이므로
  손상과 다른 문구 — 고객센터 문의를 안내하지 않는다). 클라이언트 측
  scope mismatch도 `classifyAccountError`가 integrity로 분류하도록 고쳤다(그전엔
  generic 오류로 빠졌다).
- **B-8 레이아웃.** ErrorState/BlockedState가 `flex:1 + center`라 큰 글꼴에서
  긴 메시지(가장 긴 것이 하필 무결성 안내다)를 잘랐다 → ScrollView + `flexGrow:1`.
  CTAButton에 `paddingHorizontal`·`textAlign:center`·`lineHeight` 추가(줄바꿈은
  되지만 가장자리에 붙었다). 새 화면은 badge를 `flexShrink:0` 트랙에, 제목은
  `minWidth:0`으로 줄바꿈, 금액은 `flexShrink:1`+`lineHeight`. 렌더러가 없는
  프로젝트라 `accountLayout.test.ts`가 (1) 데이터가 미리 잘리지 않음 (2) 의존하는
  스타일이 실제로 존재함을 고정한다.
- **B-9 성능.** account switch는 전체 캐시를 비우지 않고 나가는 계정의 in-flight
  query만 취소한다(전체 clear는 로그아웃뿐). Home(general)과 Portfolio가 같은
  `tradingAccount.portfolio(accountId)` 키를 쓰므로 중복 요청이 없다.
  RecordOrderList가 유일하게 pagination 중복 제거가 없었다 — 열린 지정가가 있으면
  4초마다 폴링하고 offset 기반이라 같은 주문이 두 페이지에 나올 수 있다 →
  orderId 기준 dedupe 추가.
- **B-10 보안·격리.** 프런트 `console.*` 호출은 전부 2개뿐이고 그중 금융 관련은
  scope mismatch 로그 하나(3개 필드만, 테스트로 고정). 토큰·idempotency key·광고
  proof·이메일을 로그하지 않는다. refresh 호출은 `apiClient`가 아니라 별도
  axios라 Authorization header가 붙지 않는다. 로그아웃·세션 만료 모두 캐시를
  제거한다.
- **B-12 정리.** 중복 로그아웃 2곳 → 1곳. 죽은 legacy wrapper와 그에 딸린
  helper·타입·import 제거. `--noUnusedLocals` 기준 features/screens/services에
  미사용 심볼 **0개**.

**변경 파일**

frontend 신규 12: `features/auth/session.ts`·`sessionCache.ts`·`useLogout.ts`,
`features/tradingAccount/accountScope.ts`·`accountBinding.ts`·`invalidation.ts`,
`features/record/accountOrders.ts`, `screens/home/GeneralAccountHome.tsx`,
`services/api/sessionExpiry.ts`, `app/navigation/navigationRef.ts` (+테스트 5종).
frontend 수정 20: App providers/navigator/types, tradingAccount api·selection·
integrityErrors, wallet api·mapper, order·portfolio·position api, errorCode·
errorMapper, ErrorState·BlockedState·CTAButton, 그리고 화면 8종.
backend 수정 1: `test/app.e2e-spec.ts`(테스트만). backend 신규 1:
`src/portfolio/snapshot-scope-audit.integration.spec.ts`.
**backend 제품 코드 변경 0줄, migration 0건.**

**검증 결과 (기준 커밋 → 최종)**

| 명령                                                       | 기준                                                    | 최종                                   |
| ---------------------------------------------------------- | ------------------------------------------------------- | -------------------------------------- |
| `backend: tsc -p tsconfig.build.json`                      | 통과                                                    | 통과                                   |
| `backend: nest build`                                      | 통과                                                    | 통과 (7.3s)                            |
| `backend: jest` (unit)                                     | 2550 pass / 0 fail / 36 skip                            | 동일                                   |
| `backend: jest --testPathPatterns=integration` (DB opt-in) | 20 pass / 0 fail                                        | 20 pass / 0 fail (+1 신규 suite)       |
| `backend: test:e2e`                                        | 118 pass / **4 fail** (그리고 `JWT_ACCESS_SECRET` 필요) | **122 pass / 0 fail**, 환경변수 불필요 |
| `backend: eslint --no-fix`                                 | 934 errors / 11 warnings (기존 부채)                    | 동일 (내가 만든 증가분 0)              |
| `prisma format/validate/generate/migrate status`           | 통과 / drift 없음                                       | 동일                                   |
| `frontend: tsc --noEmit`                                   | 통과                                                    | 통과                                   |
| `frontend: npm test`                                       | 338 pass / 0 fail                                       | **414 pass / 0 fail**                  |
| `frontend: expo export --platform web`                     | 통과                                                    | 통과 (839 modules)                     |

**재현 명령**

```bash
# DB 통합 (opt-in). PostgreSQL은 UTC여야 한다.
cd backend && DATABASE_URL=... TRADING_ACCOUNT_DB_INTEGRATION=1 \
  SEASON_JOIN_DB_INTEGRATION=1 FX_EXECUTE_DB_INTEGRATION=1 \
  ORDER_EXECUTE_DB_INTEGRATION=1 LIMIT_ORDER_RESERVATION_DB_INTEGRATION=1 \
  LIMIT_ORDER_MATCHING_DB_INTEGRATION=1 LIMIT_ORDER_IDEMPOTENT_REPLAY_INTEGRATION=1 \
  MVP_FLOW_DB_SMOKE=1 OPS_JOB_LOCK_DB_SMOKE=1 AUTH_DB_SMOKE=1 \
  npx jest --runInBand --testPathPatterns=integration

# e2e — 추가 환경변수 없이 그대로 실행된다 (이번 작업에서 고침)
cd backend && pnpm test:e2e

cd frontend && npm run check   # typecheck + 414 tests
```

**기준선 실패 / 남은 부채**

- backend eslint 934 errors는 **기준 커밋에서 이미 존재**하는 부채다(대부분
  spec 파일의 `no-unsafe-*`). 이번 작업이 늘린 양은 0이며, 손댄 파일은
  기준선과 같은 수치로 되돌려 놓았다.
- candle/provider/Redis 계열 18개 opt-in 테스트는 외부 provider가 필요해
  이번에도 skip이다(기준선과 동일, 의도된 opt-in).
- `equity_snapshots` index 이름 drift는 기준선부터 존재하는 이름-only 차이다.

**운영 배포 순서**

migration이 없고 backend 제품 코드가 그대로이므로 **frontend만 배포하면 된다**.
그래도 순서는 지킨다: (1) `prisma migrate status` — 미적용 0 확인,
(2) repair 5종 + `audit-general` dry-run → findings 0 확인(0이면 apply 하지 않는다),
(3) backend 재배포는 선택(변경 없음), (4) frontend 배포,
(5) 당시 스모크: 로그인 → 계정 자동 선택 → season/general 전환 → 주문·취소·지갑 반영
→ 당시 일반계정 거래·환전 차단 → 로그아웃 후 다른 사용자 캐시 격리.
현재는 2026-08-18 후속 작업으로 active general 주문과 KRW↔USD FX가
모두 활성화됐다.

**남은 제한사항**

- 당시 일반계정 주문·환전은 backend 미구현이었다. 2026-08-18에
  주문과 KRW↔USD FX가 각각 기존 공통 코어로 활성화됐다.
- 광고 provider 어댑터 없음(기본 비활성). eligibility/claim 화면은 아직 없고,
  claim wrapper와 무효화 경로만 준비되어 있다.
- 주문 **상세** 전용 화면은 여전히 없다(백엔드 route는 있다). 목록이 상세 정보를
  같이 보여주므로 이번엔 화면을 새로 만들지 않았다.
- `SeasonRanking.tradingAccountId`는 계획대로 nullable 유지.

---

### 작업 단위: SeasonRanking·정산 무결성 잔여 결함 보완 + 프런트엔드 TradingAccount 계정 전환 (2026-08-04, 작업 8 보완 + 작업 9, WORK-ID SEASON-RANKING-HARDENING-AND-FRONTEND-ACCOUNT-SWITCH-V1)

**기준 커밋** `813e3043c0f363450ae8396ab29b174d0ca52dce`
(작업 시작 시 `origin/main` HEAD와 동일함을 `git fetch`로 확인. 이후 변경사항 없음.)

**목적**

두 범위를 함께 수행한다. ① 작업 8이 랭킹 writer/reader를 fail-closed로 만들면서
남긴 6곳의 결함 — 정산 **입력** snapshot, 기존 final ranking **재사용** 시의 결과
정합성, routine refresh의 **삭제** 경로, pagination **밖**의 손상, settled 시즌의
final ranking **부재**, final ranking에 **없는** participant의 계정 종료 — 을 모두
닫는다. ② 작업 9: 기존 account-scoped API 위에 프런트엔드 계정 전환을 구현하고,
시즌 계정과 일반 계정의 데이터·캐시·화면 상태가 섞이지 않게 한다.

**작업 8 보완 (A)**

- **A-1 정산 입력 scope.** `SeasonSettlementJobService`의 두 경로가 모두 검증된
  participant→account map(`buildRankingParticipantScopes`, eligible participant
  조회에서 **한 번** 생성, N+1 없음)을 기준으로 입력을 검사한다.
  `findEquityHistory()`와 `calculateFinalValuationsFromDailySnapshots()`가
  `tradingAccountId`·`cumulativeExternalFundingKrw`·`investmentPnlKrw`·
  `timeWeightedReturnFactor`를 select하고 `assertRankingSourceSnapshotScopes`로
  검증한다. null → `SEASON_RANKING_SOURCE_SCOPE_REPAIR_REQUIRED`, 다른 account
  또는 일반계정 성과 컬럼 → `SEASON_RANKING_SOURCE_SCOPE_MISMATCH`. 손상된 행만
  빼고 나머지로 계산하지 않는다 — 하나라도 손상되면 ranking row 0개, participant
  결과 없음, 시즌 `ended` 유지다. 제외는 중립적이지 않다: equity 저점이 빠지면
  MDD(tie-break #2)가 낮아지고 snapshot이 빠지면 그 아래 순위가 전부 올라간다.
  이 코드는 기존 503 `FINAL_VALUATION_FAILED` 재시도 경로로 **뭉개지지 않는다**
  (재시도로 고칠 수 없는 상태를 "잠시 후 다시"로 안내하면 안 되기 때문).
- **A-2 기존 final ranking 재사용 정합성.** 재사용 시 그 ranking row가 확정
  결과의 기준이다. 이전에는 `finalRank`·`finalTier`·`currentRank`만 맞춰서,
  participant가 마지막 live refresh의 `totalAssetKrw`·`totalReturnRate`·
  `maxDrawdown`·`totalFillCount`를 들고 settled 되었다 — 리더보드와 내 기록
  카드가 서로 다른 "확정" 숫자를 보여주는 상태였다. 이제 6개 값을 모두 ranking
  row에서 쓰고, `assertExistingFinalRankingSetCovers()`가 집합 정합성(중복·누락·
  비-eligible)을 먼저 보고, settled 전환 직전에
  `assertParticipantResultsMatchFinalRanking()`이 **DB에서 다시 읽어** 7개 값을
  대조한다(Decimal 값 비교). 불일치는 `FINAL_RESULTS_INTEGRITY`(409)이고
  participant 갱신·account 종료·season 전환이 전부 rollback된다.
- **A-3 손상 ranking 삭제 방지.** `replaceCurrentRankings()`가 season row lock
  이후, delete 이전에 기존 set을 scope 컬럼으로 읽고 검증한다. delete-then-recreate
  정책이 손상을 **세탁**했다: null·mismatch 행이 5분 tick마다 사라지고 정상처럼
  다시 생겨서 repair 스크립트가 고칠 것이 없다고 보고했다. 손상 시
  `deleteMany`·`create`·`participant.update`(currentRank) 중 어느 것도 실행되지
  않는다.
- **A-4 전체 set preflight.** 신규 `src/ranking/season-ranking-set-scope.ts`.
  `(seasonId, rankType, rankingDate, capturedAt)`로 식별되는 set 전체를 페이지
  조회 **전에** 검증한다(scope 컬럼만, 공개 payload 미적재). 이전에는 100행 중
  87위가 null이어도 1페이지가 200이었고 `scope=top10`은 10행만 보고 손상된 set
  기준 `total`로 percentile을 냈다. 공개 WHERE(숨김·excluded)를 적용하지 않는다 —
  숨겨진 행의 손상도 손상이고 그 주변 순위는 이 응답이 게시하는 순위다. 적용:
  `RankingService`, `HomeService`(ranking·finalResult), `RecordsService`
  (public season summary) — 즉 전체 set에서 파생된 값을 내는 모든 경로. 단일
  participant만 읽는 운영자 경로는 row 검증 유지, leaderboard 미적재.
- **A-5 settled + final ranking 부재 차단.** lock 전후 두 번, 상태를 명시적으로
  구분한다. `settled` + 없음/일부 → `FINAL_RESULTS_INTEGRITY`(409). settled에서
  현재 wallet·가격으로 재계산하지 않고, 새 settlement snapshot·final ranking을
  만들지 않는다. 이미 게시된 리더보드를 다른 것으로 조용히 갈아끼우지 않기 위함이다.
- **A-6 전체 시즌계정 종료 검증.** `FinalTierAssignmentJob`이 `seasonId` 기준
  관계 조회 1회로 **모든** participant(excluded·registered 포함)의 계정을 검사한다
  (존재·`mode=season`·userId 일치·역방향 link·`status=closed`·`closedAt != null`).
  이전에는 final ranking 행만 순회해서, excluded participant가 active 계정을 그대로
  들고 있는 settled 시즌을 통과시켰다. 이 job은 계정을 **닫지 않는다** — 종료는
  정산과 원자적이어야 하고, 안내는 정산 재실행이다.
- **A-7 재점검.** writer 5종 전원 dual-write·link 없으면 write 없음·기존
  null/mismatch 자동 수정 없음. reader 7종 전원 scope select+검증·빈 결과로
  숨기지 않음·`tradingAccountId` 미노출. `repair-ranking-scope`만 scope를 채운다.

**작업 9 (B)**

프레임워크·라우팅·서버 상태 라이브러리는 기존 그대로다(Expo + React Native,
React Navigation, `@tanstack/react-query`, axios, AsyncStorage). **신규 전역 상태
라이브러리나 query 라이브러리를 추가하지 않았고, 기존 API 주소와 응답 계약을
변경하지 않았으며, 존재하지 않는 endpoint를 만들지 않았다.**

- **단일 source of truth.** `TradingAccountProvider`. 소유 계정 목록은 server
  state로 react-query에, 선택된 id만 `useState` + AsyncStorage.
- **선택 정책**(순수 함수): 저장값(소유 중) → 참가 중 active season → active
  general → 가장 최근 개설 → 명시적 empty state. 소유 목록에 없는 저장값은
  버린다(공유 기기에서 이전 사용자 id로 404를 반복하지 않기 위해).
- **사용자별 격리.** 키는 `selectedTradingAccountId:<userId>`. 로그아웃 시
  선택값과 `['tradingAccount']`·`['me']` 캐시를 **remove**한다(invalidate가
  아니다: invalidate된 항목은 refetch 중에도 읽히므로 다음 사용자의 첫 프레임에
  이전 사용자 잔고가 뜰 수 있다). userId가 바뀌면 메모리 선택값을 먼저 버린다.
- **query key.** `QUERY_KEYS.tradingAccount.*`가 **accountId를 key에 직접**
  담는다. mode만 담으면 시즌이 다른 두 season 계정이 한 캐시 항목을 공유한다.
  accountId가 resource 바로 뒤에 오므로 A의 prefix가 A의 모든 항목을 덮으면서
  B의 항목과는 절대 prefix-match하지 않는다 — A의 mutation이 B의 정상 캐시를
  건드릴 수 없다. `normalizeFilterKey()`가 `undefined`/`null`/`''`/누락을 한
  토큰으로 정규화하고 key를 정렬한다.
- **전환 안전성.** `selectAccount()`가 이전 account의 in-flight query를 취소하고,
  key 자체가 바뀌므로 늦게 도착한 응답은 이전 key의 캐시로 들어간다 — 새 화면을
  덮어쓸 경로가 구조적으로 없다. 전체 캐시를 비우지 않는다.
- **mode 분리.** 라벨은 응답의 `returnRateMethod`에서 읽는다(선택 계정 mode에서
  추론하지 않는다). general은 `time_weighted` + `initialFundingKrw`·
  `cumulativeExternalFundingKrw`·`cumulativeAdRewardKrw`·`investmentPnlKrw`와
  "외부 자금 유입은 투자 수익이 아니다" 명시, 시즌 랭킹·등급·보상 UI 미표시.
  season은 `initial_capital`과 기존 시즌 UI 유지. 성과 unavailable을 **0%로
  위장하지 않는다**.
- **capability.** mode·status 두 사실에서 파생된 작은 레코드. status를 mode보다
  **먼저** 본다 — 종료된 general 계정은 "준비 중"이 아니라 "종료"다. 서버 게이트를
  완화하는 경로는 없다. 취소는 예약 해제이므로 suspended/closed에서도 허용(백엔드
  계약과 동일). 당시 일반계정 매매·환전은 준비 중으로 표시했다.
  2026-08-18 후속 작업으로 active general 매매와 KRW↔USD FX가 모두
  허용된다.
- **오류.** 구조적 무결성 코드 16종은 빈 데이터가 아니라 전용 오류 상태로 간다.
  `GENERAL_ACCOUNT_*_NOT_IMPLEMENTED`는 무결성 집합에 넣지 않는다(준비 중 안내이지
  손상이 아니다). 선택 계정 404는 존재를 노출하지 않고 목록 재조회 + fallback.
  일시적 가격·환율 unavailable은 기존 `sectionErrors` 계약 유지.
- **레이아웃.** 계정명·상태·모드를 한 줄 말줄임표가 아니라 **줄바꿈**으로 처리하고,
  상태 배지는 `flexShrink: 0`으로 절대 사라지지 않는다. 잘린 시즌명은 옆 계정과
  구분할 수 없고, 사라진 "종료" 배지는 종료 계정을 운영 중으로 오인하게 만든다.

**변경 파일**

백엔드 (신규 1 · 수정 6 + 스펙 5):
`src/ranking/season-ranking-set-scope.ts`(신규),
`src/batch/season-settlement-job.service.ts`,
`src/batch/final-tier-assignment-job.service.ts`,
`src/ranking/ranking-refresh.service.ts`, `src/ranking/ranking.service.ts`,
`src/home/home.service.ts`, `src/records/records.service.ts`,

- 각 `.spec.ts`와 `src/ranking/season-ranking-scope.integration.spec.ts`.

프런트엔드 (신규 10 · 수정 7):
`src/features/tradingAccount/{api,accountSelection,capabilities,accountDisplay,
selectionStorage,integrityErrors,TradingAccountContext}.ts(x)`,
`src/components/tradingAccount/AccountSwitcher.tsx`,
`src/features/tradingAccount/*.test.ts`, `src/constants/queryKeys.test.ts`,
`docs/trading-account-switching.md`(신규);
`src/constants/{queryKeys,testIds}.ts`, `src/app/AppProviders.tsx`,
`src/screens/home/PortfolioScreen.tsx`, `src/screens/my/{MyScreen,SettingsScreen}.tsx`,
`src/models/enums/errorCode.ts`, `src/services/api/errorMapper.ts`.

문서: `HANDOVER.md`, `backend/docs/trading-modes-and-accounts.md`(§8-B),
`backend/docs/ranking-api-contract.md`, `backend/docs/batch-job-foundation.md`,
`frontend/docs/trading-account-switching.md`.

**데이터 및 API 계약**

- **migration 없음.** 새 DB 컬럼이 필요하지 않았다. `prisma migrate status`는
  50개 적용 완료 + drift 없음. 기존 rank·금액·수익률·MDD·fill count·participant
  결과를 재계산하는 migration은 만들지 않았다.
- 기존 API 주소·응답 계약 변경 없음. 랭킹 pagination·near_me·top10·capturedAt
  고정 계약, 계산식·MDD·tier 비율·순위 규칙 전부 그대로다.
- 신규 오류 코드는 `FINAL_RESULTS_INTEGRITY`(409) 하나이며, 나머지는 기존
  구조화 코드를 재사용한다.
- `tradingAccountId`는 여전히 nullable(transitional)이고 공개 응답에 노출되지 않는다.

**테스트 결과**

| 명령                                                 | 결과                                                         |
| ---------------------------------------------------- | ------------------------------------------------------------ |
| `prisma format` / `validate` / `generate`            | 통과                                                         |
| `prisma migrate status`                              | 50 migrations, drift 없음                                    |
| backend `tsc --noEmit -p tsconfig.build.json`        | 통과                                                         |
| backend `nest build`                                 | 통과                                                         |
| backend `jest`                                       | 182 suites, **2550 passed** / 36 skipped (기준선 2512 → +38) |
| backend PG 통합 (`TRADING_ACCOUNT_DB_INTEGRATION=1`) | 통과 — 8개 구간 전부                                         |
| backend `jest --config test/jest-e2e.json`           | 63 fail / 59 pass — **기준선과 동일**                        |
| backend `eslint`                                     | 943 problems (기준선 937, +6은 전부 spec 파일)               |
| frontend `tsc --noEmit`                              | 통과                                                         |
| frontend `node --test`                               | **338 passed** (기준선 290 → +48)                            |
| frontend `expo export --platform web`                | 통과 (831 modules)                                           |

**기준선 실패**

- **backend e2e 63건.** 기준 커밋 `813e3043`에 worktree를 만들어 같은 명령으로
  재현했다: 63 fail / 59 pass로 **개수와 실패 테스트 이름 집합이 완전히 동일**
  (`comm -13` 결과 신규 실패 0건). 원인은 `.env.local`의 streaming/스케줄러
  플래그가 `/readiness` 페이로드를 바꾸고 JWT 설정 차이가 인증 테스트를
  연쇄 실패시키는 환경 문제이며, 이번 변경과 무관하다.
- **backend eslint.** 기준선에서 이미 937 problems(926 errors)로 clean하지 않다.
  이번 변경으로 943이 되었고 증가분 6건은 전부 spec 파일의 기존 mock `any`
  패턴이다. 프로덕션 소스 파일은 한 건도 늘지 않았고 prettier는 clean이다.
- **frontend `lint` 스크립트 없음.** `package.json`에 `typecheck`/`test`/`check`만
  있고 eslint 설정이 없다. 대신 typecheck·test·production build를 모두 돌렸다.

**배포 순서**

작업 8의 배포 순서(§8-A.16)가 그대로 유효하다. 이번 작업은 migration이 없으므로
추가 절차가 없지만, **A-3 때문에 순서가 더 중요해졌다**: 구버전 writer가 살아 있는
동안 만들어진 null-scope ranking 행이 있으면 이제 current refresh가 그 시즌에서
멈춘다(이전에는 조용히 지우고 새로 만들었다).

1. 구버전 writer를 **완전히** 종료한다.
2. `pnpm trading-accounts:repair-links --apply`
3. `pnpm trading-accounts:repair-ranking-scope --apply` (기본 dry-run 먼저)
4. 신버전 배포. routine API/job은 repair 스크립트 역할을 대신하지 않는다 — A-3이
   그 경계를 코드로 강제한다.

**남은 제한사항**

- `SeasonRanking.tradingAccountId`는 아직 nullable이다. NOT NULL 강화는 repair가
  모든 환경에서 수렴한 뒤의 별도 작업(작업 10)이다.
- A-3 이후, 손상된 ranking set이 있는 시즌은 repair 전까지 current ranking이
  갱신되지 않는다. 이것은 의도된 fail-closed이며 운영 알림이 필요하다.
- 프런트엔드는 `PortfolioScreen`을 account-scoped로 전환했다. 지갑·주문 목록·
  주문 상세·포지션 화면은 query-key factory와 account-scoped API 계층이 준비되어
  있으나 화면 전환은 아직 하지 않았다(기존 시즌 동작 그대로 유지, 회귀 없음).
- 당시 일반계정 거래·환전은 backend에서 미구현이었고 프런트는 준비 중으로만
  표시했다. 2026-08-18 후속 작업으로 주문과 KRW↔USD FX는 각각
  기존 공통 코어로 활성화됐고, 광고 provider 연동·실제 reward 지급은
  계속 닫혀 있다.
- e2e 실행 환경(`.env.local` 플래그)이 정리되지 않아 e2e는 여전히 기준선 실패를
  안고 있다.

---

### 작업 단위: 일반계정 동시성 보완 + SeasonRanking TradingAccount scope 전환 (2026-08-04, 작업 6·7 잔여 + 작업 8, WORK-ID GENERAL-PERFORMANCE-CONCURRENCY-AND-SEASON-RANKING-V1)

**기준 커밋** `16cb244d7743a96c9566bed32b01e41704def381`

**목적**

두 범위를 함께 수행한다. ① 작업 6·7이 남긴 동시성·검증 잔여 결함 5종
(일반계정 조회의 read 비일관성, 일반 daily snapshot과 광고 지급의 미직렬화,
closed 계정 경쟁, history 과거 행 미검증, keyed replay payload shape 미검증).
② 작업 8: SeasonRanking을 TradingAccount scope로 전환하고, 랭킹 writer/reader/
입력을 전부 fail-closed로 만들고, 랭킹 갱신과 정산을 season row lock으로
직렬화하고, 정산 성공 시 시즌 거래계정 lifecycle까지 원자 처리한다.

**핵심 변경**

_작업 6·7 잔여_

- 일반계정 `GET .../portfolio`·`.../portfolio/equity`를 Prisma
  `RepeatableRead` interactive transaction 하나로 감쌌다. 이전에는 한 응답을
  만드는 6개 read가 각각 별도 암묵 트랜잭션이어서 "지갑은 지급 후, 외부자금
  합계는 지급 전"인 조합이 가능했고, TWR이 그 차액 전부를
  `investmentPnlKrw`로 계산했다 — 광고 시청이 투자수익으로 표시됐다. 트랜잭션
  안에서 account를 다시 읽고(소유권·mode·status·초기자본·participant link),
  `valuationAt`/`now`/range 기준시각을 요청당 한 번만 결정한다. GET은 lock을
  잡지 않고 아무것도 쓰지 않으며 외부 호출도 하지 않는다. 시즌 경로와 legacy
  `/api/v1/portfolio*`는 손대지 않았다.
- 일반 daily snapshot job이 계정별 트랜잭션 시작 직후 광고 지급과 **동일한**
  `trading_accounts ... FOR UPDATE` 잠금을 잡고, 잠금 후 DB에서 다시 읽은 값으로
  mode·status·participant·금융 integrity·외부자금 연속성을 재검사한다. 전역
  락도 전체 계정 단일 트랜잭션도 아니다. `capturedAt`은 lock 이후 계정마다 한
  번 결정하며 scheduled EquitySnapshot과 DailyPortfolioSnapshot이 같은 값을
  공유한다. 목록 조회 후 closed된 계정은 어떤 write도 없이 건너뛰고
  `excludedClosed` + `skippedClosedDuringRun`으로 보고된다.
- 일반 history의 **반환할 모든 행**을 검증한다(신규
  `src/portfolio/general-history-integrity.ts`): account scope, participant
  null, 성과 3컬럼 non-null·비음수, PnL 항등식, returnRate↔factor, origin
  factor=1/return=0, ordinary의 외부자금 reference null, boundary pair 완전성과
  중립성. `ad_reward_claim` 경계는 요청당 **1회 batch 조회**로 claim status·
  account·금액·원장 존재를 대조한다(N+1 없음). legacy unkeyed claim에 없는
  경계를 요구하거나 만들지 않되, 경계가 실제로 있으면 불완전한 pair를 정상으로
  반환하지 않는다.
- keyed claim `responsePayloadJson`의 shape를 엄격 검증한다. 이전에는
  "null이 아니면 통과"였고, `{}`·`{data:{}}`가 이후 모든 필드 비교를 공허하게
  통과해 **증거 없는 성공 replay**를 만들었다. 이제 `success=true`,
  `data.granted`/`duplicate` boolean, claimId·grantedAt·walletBalanceAfter가
  모두 있고 claim·원장과 일치해야 한다. 저장 payload는 최초 사실이므로 항상
  `granted=true, duplicate=false`다. keyed rejected는 `refused=true`+code+
  message를 요구한다. legacy unkeyed claim에는 강제하지 않는다.

_작업 8_

- `SeasonRanking.tradingAccountId` nullable 추가(additive migration
  `20260804120000_add_season_ranking_trading_account_scope`) + FK(Restrict) +
  `@@unique([seasonId, rankType, rankingDate, tradingAccountId])` +
  `@@index([tradingAccountId, rankingDate])` + `TradingAccount.seasonRankings`
  역관계. `seasonParticipantId`는 NOT NULL 그대로이며 SeasonRanking은 시즌
  전용 모델로 유지된다. migration은 participant link에서 IS NULL guard backfill만
  하고 rank·금액·수익률·MDD·fill count·시각·participant 결과·season status·
  account status는 일절 건드리지 않는다. participant link가 null이면 ranking도
  null로 남긴다.
- 신규 공용 helper 3종: `src/ranking/season-ranking-scope.ts`(writer용 batch
  scope 해석 + reader용 fail-closed 검증 + 기존 행 update 가드),
  `src/ranking/ranking-source-scope.ts`(랭킹 입력 snapshot·order scope 검증),
  `src/ranking/season-write-lock.ts`(season row `FOR UPDATE`).
- 모든 ranking writer가 dual-write: `RankingRefreshService`,
  `SeasonRankingJobService`, `writeSeasonRankings`, settlement final ranking,
  operator 순위 정정. participant link가 null이면 **한 행도** 만들지 않는다.
  기존 행의 null scope나 non-null mismatch는 일상 write로 덮어쓰지 않고 repair
  필요 오류를 낸다.
- 랭킹 입력(DailyPortfolioSnapshot·EquitySnapshot·executed Order)의 scope
  손상은 해당 행 제외가 아니라 job 전체 fail-closed다. 제외는 중립적이지 않다:
  equity 저점이 빠지면 MDD(tie-break #2), executed order가 빠지면 fill
  count(tie-break #3)가 낮아져 손상된 계정이 위로 올라간다. participant 목록은
  account scope까지 한 번에 select한다(N+1 없음).
- 모든 ranking reader(RankingService·HomeService·RecordsService·
  FinalTierAssignmentJob·settlement 재사용 경로·ranking job skip 경로)가 scope
  컬럼을 select하고 검증한다. 손상이 하나라도 있으면 전체 set을 구조화된 500으로
  낸다 — 빈 결과로 숨기거나 해당 행만 빼거나 rank를 다시 매기지 않는다. row
  자체가 없는 것(부재)만 기존 unavailable 응답이다. `tradingAccountId`는 공개
  응답에 노출되지 않는다.
- ranking refresh·daily ranking job·settlement가 모두 같은 `seasons` row를
  `FOR UPDATE`로 잠그고 잠금 후 상태를 재확인한다. settled season에 refresh는
  write하지 않고, daily ranking job은 `SEASON_ALREADY_SETTLED`로 거부한다.
  `RankingRefreshService`의 in-memory Set은 같은 프로세스 보조 장치로만 남는다.
- season settlement가 한 트랜잭션에서 원자 처리한다: season row lock → status
  재검사 → **open limit reservation 트랜잭션 안 재검사** → 전체 participant/
  account link 검증 → settlement EquitySnapshot → final SeasonRanking(account
  dual-write) → participant final 결과 → participant 상태 전환 → **모든** 연결
  season account 종료 → `Season.status=settled`. excluded participant는 final
  ranking 대상이 아니지만 그 계정도 함께 closed된다. `closedAt =
COALESCE(기존, Season.endAt)`이고 모든 WHERE에 `mode='season'`을 고정해 general
  account는 절대 건드리지 않는다. 하나라도 실패하면 전체 rollback이다.
- `FinalTierAssignmentJob`이 final ranking account scope, settled season의
  account 종료 여부, participant final 결과 일치를 추가 검증한다. finalRank/
  finalTier가 **절반만** 설정됐거나 ranking·정책과 다른 상태는
  `FINAL_TIER_ASSIGNMENT_CONFLICT`로 중단한다(이전에는 existing으로 조용히
  건너뛰어 사용자가 리더보드가 부정하는 반쪽 결과를 영구히 가졌다).
- 신규 운영 도구 `pnpm trading-accounts:repair-ranking-scope`(기본 dry-run).
  `ranking.tradingAccountId`만 채우고 non-null mismatch·participant link null·
  general account·user/season 불일치는 보고만 한다. 같은 스크립트가 read-only
  ranking/settlement audit도 출력한다.

**하지 않은 것**

일반계정 실제 주문·환전·Position 활성화, 일반모드 랭킹, 통합 랭킹, 프런트엔드
변경, 광고 SDK·실제 provider adapter·정책값 확정, SeasonReward 지급 및
reward-grant gate 개방, 경쟁 순위(1,2,2,4), 랭킹 계산 규칙·티어 비율 변경,
시즌 수익률의 TWR 전환, SeasonParticipant 캐시 컬럼/모델 제거,
`SeasonRanking.seasonParticipantId` nullable 전환, `tradingAccountId` NOT NULL
강화, participant FK 제거, 랭킹 이벤트 로그 테이블, Redis 분산락, 메시지
브로커, 작업 큐. 당시 일반 주문·FX 차단 유지(두 차단은
2026-08-18 후속 작업에서 모두 해제).

**검증**

`prisma format/validate/generate`, `typecheck`, `build`, `test`(182 suites /
2512 passed), lint 944 → 886(파일별 증가 0, 기준 커밋이 남긴 신규 오류 8건 제거),
실제 PostgreSQL 16 통합 2종(`season-ranking-scope.integration.spec.ts`,
`general-performance-hardening.integration.spec.ts`,
`TRADING_ACCOUNT_DB_INTEGRATION=1`), `repair-ranking-scope` dry-run.

**주의사항**

- **구버전 backend를 완전히 종료한 뒤에 `repair-ranking-scope --apply`를
  실행한다.** 구버전 writer가 살아 있으면 repair 뒤에도 null scope 행이 다시
  생긴다. 배포 순서 전체는 `backend/docs/trading-modes-and-accounts.md`
  §8-A.16.
- 이번 작업으로 랭킹·성과 조회가 **fail-closed**가 됐다. 기존 환경에 손상된
  ranking/snapshot/order 행이 있으면 이전에는 조용히 통과하던 API가 500을
  낸다. 배포 전 `repair-ranking-scope` dry-run과 audit로 findings 0을 먼저
  확인해야 한다.
- `tradingAccountId`는 아직 nullable이다. NOT NULL 강화는 repair가 모든
  환경에서 수렴한 뒤의 별도 작업이다.
- 정산은 이제 시즌 계정을 닫는다. 종료된 시즌 계정으로 무언가를 조회하는 기존
  운영 절차가 있다면 closed 상태를 전제로 다시 확인해야 한다(조회 자체는 계속
  허용된다).

---

### 작업 단위: 성과 경계 순서·외부자금 연속성·광고 replay 통합 + 일반계정 일별 snapshot job (2026-08-04, 작업 6·7 보완, WORK-ID GENERAL-PERFORMANCE-AND-AD-REPLAY-HARDENING-V1)

**기준 커밋** `d2713a9dfe69b835d5d244df955233b8f2b77e08`

**목적**

작업 6·7이 남긴 결함 5종을 함께 보완한다: ① 외부자금 before/after 정렬이
UUID·createdAt에 의존해 비결정적, ② 원장 외부자금과 최신 성과 snapshot
누적자금이 어긋나도 TWR advance가 진행됨, ③ 광고 claim replay 경로마다 검증
수준이 다름, ④ eligibility가 계정 금융 손상을 검사하지 않음, ⑤ 일반계정 일별
snapshot job 미구현.

**핵심 변경**

- 보완 ①: snapshot reason에 phase rank(before 0 / 일반 1 / after 2)를 부여해
  순서를 명시한다. 이력은 `capturedAt → phase → createdAt → id` 오름차순
  (항상 before → after), 최신 상태는 최대 `capturedAt` 후보만 조회해 rank로
  확정한다. `id`는 그 외 구분 불가능한 두 행 사이의 최후 tie-break로만 남고
  경계 pair를 결정하지 않는다. 전체 이력을 메모리에 올리지 않으며 스키마
  컬럼을 추가하지 않는다. audit 스크립트도 동일한 CASE rank를 쓴다.
- 보완 ②: ordinary TWR advance 전에
  `latest.cumulativeExternalFundingKrw == 검증된 외부자금 원장 합계`를
  요구한다. 불일치면 advance 중단 + 기존 `GENERAL_PERFORMANCE_INTEGRITY`
  구조화 500(신규 코드 없음). 지급 트랜잭션 안에서는 지급 전 원장과의 일치를
  before 생성 시점에, 지급 후 원장과의 일치를 claim granted 확정 뒤 커밋
  직전에 확인한다. keyed granted claim은 replay 시 경계 pair 전체(개수·account
  scope·participant null·referenceType·amount·factor·returnRate·investment
  PnL·after 총자산/누적자금)를 검증하고, 작업 7 이전 unkeyed claim은 경계를
  기대하지도 생성하지도 않는다.
- 보완 ③: replay 5경로(사전 명령키·경쟁 명령키·provider event·명령키
  P2002·provider event P2002)를 공통 async validator로 통합했다.
  `responsePayloadJson`은 저장 전용이 아니라 실제 대조에 쓴다. 두 unique 축은
  계속 분리한다. 계약 변경 1건: 허용되지 않은 failureCode를 가진 rejected
  claim의 provider event 경로 replay가 409 → 500
  `AD_REWARD_CLAIM_INTEGRITY`.
- 보완 ④: eligibility 순서를 인증 → 소유권·general → **전체 금융 integrity**
  → feature → provider → status → 한도·cooldown으로 바꿨다.
- 보완 ⑤: `general-account-daily-snapshot` job. 기존 BatchService·dry-run·
  idempotency·admin CLI 재사용, active·suspended 포함/closed 제외, 계정당 1
  트랜잭션에서 scheduled EquitySnapshot + DailyPortfolioSnapshot 원자 생성,
  daily 행을 뒤에 써서 동시 실행 패자가 둘 다 rollback되게 한다.

**migration** 없음. 스키마를 바꾸지 않고 애플리케이션 정렬·runtime 불변식·
batch job으로 해결했다.

**API 계약** 위 1건(rejected claim 손상 시 409 → 500)을 제외하면 기존 외부
계약·HTTP status·오류코드는 유지된다. legacy portfolio API와 시즌 daily job은
손대지 않았다.

**실제 광고 provider는 여전히 미연동**이며 운영 registry는 비어 있다.

### 작업 단위: 일반모드 성과·TWR·snapshot 전환 + 작업 6 결함 3종 보완 (2026-08-03, 작업 7, WORK-ID GENERAL-PERFORMANCE-TWR-AND-AD-REPLAY-V1)

**목적**

작업 7(일반모드 포트폴리오 평가·투자손익·외부자금 경계 snapshot·시간가중
수익률·account-scoped 포트폴리오 API)과 작업 6 검토 결함 3종(① 커밋된 광고
지급이 상태·설정 변화 이후 재현되지 않음, ② 일반계정 조회/eligibility가 부분
integrity만 검사, ③ granted claim을 원장 검증 없이 성공 replay) 보완을 함께
수행.

**핵심 변경**

- 보완 ①(광고 명령 멱등성): `AdRewardClaim`에 `idempotencyKey`·`requestHash`·
  `responsePayloadJson`을 additive 추가하고 `(tradingAccountId,
idempotencyKey)` unique를 신설했다. 기존 `(provider, providerEventId)`
  unique와 **합치지 않는다** — 전자는 클라이언트 명령 재시도, 후자는 광고
  이벤트 중복 지급이라는 다른 축이며 P2002는 두 축을 각각 재조회해 판정한다.
  claim 순서는 소유권 → 파싱 → keyed claim 조회 → replay로 바뀌었고, 계정
  status·`AD_REWARD_ENABLED`·provider·registry·verifier 검사는 keyed claim이
  없을 때만 실행한다. `provider`는 요청 필수(config fallback 제거),
  `requestHash`는 `sha256({version, provider, proof fingerprint})`이고 proof
  원문은 저장·로그하지 않는다. 같은 키 다른 요청은 409
  `AD_REWARD_IDEMPOTENCY_CONFLICT`.
- 보완 ②(전체 integrity): `assertGeneralAccountFinancialIntegrity` =
  foundation(계정·지갑 2개·최초 지급 원장의 direction·balanceAfter·계정 scope
  포함) + row scope. 계정 재호출·`GET wallets`·`GET wallet-transactions`·
  eligibility·신규 claim·성과 경로 전부에 적용했다. 현재 잔액과
  `reservedAmount`는 검사하지 않는다.
- 보완 ③(claim replay 정합성): granted는 원장·지갑과의 1:1 정합성(계정·
  participant null·KRW 지갑·credit·`ad_reward`·`ad_reward_claim`·referenceId·
  금액·지갑 scope, keyed면 hash·payload·경계 snapshot 쌍)을, rejected는 ledger
  없음·한도 failureCode를 검증한다. pending/verified/failed는 성공 replay하지
  않는다. 위반은 500 `AD_REWARD_CLAIM_INTEGRITY`.
- 작업 7 schema/migration 2건
  (`…210000_add_general_performance_snapshot_enums` = enum 전용,
  `…211000_add_general_performance_snapshot_foundation`):
  `SnapshotReason`에 `general_account_open`·`performance_baseline`·
  `external_funding_before`·`external_funding_after` 추가, Equity·Daily
  snapshot의 `seasonParticipantId` DROP NOT NULL + nullable
  `tradingAccountId` + Restrict FK + 일반 성과 3열(+Equity는 외부자금 참조
  3열), 외부자금 경계 partial unique, daily `(account, date)` unique,
  CHECK 7종, `wallet_transactions(account, txType, occurredAt)` 인덱스.
  기존 시즌 snapshot은 IS NULL 가드 backfill만 하고 금액·수익률·시각·reason·
  ID는 불변이며, participant 링크가 없는 행은 null 유지.
- snapshot dual-write: 시즌 참가·시장가 체결·지정가 체결·FX 실행·scheduled·
  정산·daily job·admin script 전부 participant + 검증된 accountId를 기록하고,
  링크가 null이면 `TRADING_ACCOUNT_LINK_INTEGRITY`로 중단한다. 계정 ID는 이미
  검증된 값을 인자로 전달(재조회 없음).
- 성과 계층: `general-performance.policy.ts`(순수 TWR — origin/ordinary/
  external-funding boundary/state 검증), `general-external-funding.service.ts`
  (외부자금 allow-list 집계 + claim·원장 교차검증),
  `general-account-performance.service.ts`(무결성 + valuation + live TWR +
  origin/boundary snapshot 생성), `portfolio-valuation.service.ts`에
  `calculateTradingAccountValuation` 추가(시즌 경로와 동일한 공통 core).
- 일반계정 생성 트랜잭션이 계정·KRW 지갑·USD 지갑·최초 지급 원장·
  `general_account_open` origin snapshot 5행을 원자 처리한다. 광고 지급
  트랜잭션은 before snapshot → 지갑 credit → `ad_reward` 원장 → claim granted
  (+response payload) → after snapshot을 원자 처리한다.
- account-scoped `GET /api/v1/trading-accounts/:accountId/portfolio`와
  `.../portfolio/equity` 추가. 응답은 항상 `returnRateMethod`
  (`time_weighted`/`initial_capital`)를 포함하고 시즌 계정의 외부자금 필드는
  null이다. 가격·환율 부재는 기존 sectionErrors, 정합성 손상은 구조화된 500.
  legacy `/api/v1/portfolio`·`/portfolio/equity`는 계약 불변.
- 운영 스크립트: `trading-accounts:repair-snapshot-scope`(기본 dry-run,
  참가자 링크에서만 backfill, mismatch·general 행은 보고만),
  `trading-accounts:backfill-general-performance`(총자산 = 외부자금이
  증명되는 계정에만 0% baseline, `--force` 없음), `audit-general` 성과 검사
  15종 확장.

**검증**(로컬 실행, hosted CI 없음)

- prisma format/validate/generate PASS, typecheck PASS, build PASS.
- unit `pnpm test` PASS — 175 suite / 2,369 test(신규 +54: TWR 정책 28,
  성과 schema contract 26).
- migration 비파괴: dev DB에 시즌 snapshot(equity 9·daily 3·ranking 3, 그 중
  한 참가자는 링크 null) 심고 전후 fingerprint 비교 — snapshotReason별 수,
  총자산·수익률·현금·자산군 합계, 전체 ID·capturedAt·seasonParticipantId,
  daily·ranking fingerprint, 지갑·원장 합계 모두 동일. 유일한 변화는 링크가
  있는 시즌 행 6/3건에 `tradingAccountId`가 채워진 것이고, 링크 없는 행은
  null 유지.
- opt-in DB 통합 16종 `--runInBand` 직렬 PASS.
- 운영 CLI 실측: repair-snapshot-scope dry-run이 링크 없는 4행을 fail-closed
  보고(exit 1) → repair-links --apply → repair-snapshot-scope --apply로 4행
  backfill, 잔여 null/mismatch 0, exit 0. audit-general findings 0.
- e2e 119/122 pass. 실패 3건(readiness/wallets/orders-cancel)은 기준 커밋
  bf6d568e에서 동일 명령·환경으로 재현 확인한 **BASELINE_FAIL**.
- 실제 광고 provider 연동은 여전히 **PROVIDER_NOT_CONFIGURED**.

**주의사항**

- **일반계정 일별 snapshot job(작업 7 §21)은 이번 작업에서 구현하지
  않았다.** 일반계정 DailyPortfolioSnapshot을 주기 생성하는 배치가 없으므로
  7d/30d/all 이력은 EquitySnapshot fallback으로 서빙된다. 스키마·unique·
  성과 계층은 모두 준비되어 있어 job만 추가하면 된다.
- 광고 claim API가 **파괴적으로 변경**되었다: `idempotencyKey`와 `provider`가
  필수다. 프런트 연동 전이라 호환 계층은 두지 않았다.
- 구조적으로 불완전한 general 계정(지갑·최초 지급 누락)의 지갑/원장 조회는
  이제 200 빈 결과가 아니라 500 `GENERAL_ACCOUNT_INTEGRITY`다. 기존
  trading-scope 통합 테스트의 해당 단언을 이 계약에 맞게 갱신했다.
- 작업 7 이전에 만들어진 general 계정은 origin이 없어 포트폴리오·이력이 500
  `GENERAL_PERFORMANCE_NOT_INITIALIZED`다. 배포 시
  `backfill-general-performance --apply`가 선행되어야 한다(현재 운영 general
  계정 수는 0).

### 작업 단위: 일반모드 계정·최초 지급·광고 보상 기반 + 작업 5 결함 3종 보완 (2026-08-03, 작업 6)

**목적**

작업 6(일반모드 계정 생성, 최초 10,000,000 KRW 1회 지급, 보상형 광고 자금
지급 백엔드 기반)과 작업 5 검토에서 발견된 세 결함(① account-scoped 주문
취소가 자기 주문의 손상된 scope를 타인 주문과 같은 404로 은폐, ② 이미 커밋된
시장가 주문의 멱등 재시도가 현재 상태 gate에 막힘, ③ 원자 지갑 변경 0행 실패를
일반 CONFLICT/not-found로 뭉뚱그려 scope 손상을 은폐) 보완을 함께 수행.

**이번 작업에서 하지 않은 것**(계속 비활성): 일반계정 실제 주문·환전·Position,
일반모드 포트폴리오 평가·EquitySnapshot·DailyPortfolioSnapshot, 시간가중
수익률, 일반모드 투자손익 표시, 모드 선택·모드 전환 프런트엔드, 광고 SDK,
실제 광고 네트워크 provider adapter, 광고 시청 화면, 시즌 lifecycle 개편,
seasonParticipantId 제거, tradingAccountId NOT NULL 일괄 강화.

**핵심 변경**

- 보완 ①(취소 scope 분류, `src/orders/limit-order-cancel.service.ts`):
  account-scoped 취소의 행 잠금 SQL에서 `o.trading_account_id` 조건을 제거하고
  orderId + 사용자 소유권으로만 잠근 뒤 `assertRequestedAccountScope`가 분류한다.
  참가자 링크=요청 계정 & order scope null → 500
  `TRADING_SCOPE_REPAIR_REQUIRED`, 불일치 → 500
  `TRADING_ACCOUNT_SCOPE_MISMATCH`, 참가자 링크가 달라도 order scope가 요청
  계정을 가리키면 500 mismatch, 둘 다 다르면 404 `ORDER_NOT_FOUND`. 분류는
  시장가 410보다 먼저 실행되고 어떤 오류 경로에서도 주문 상태·예약금이
  변하지 않는다. legacy 취소는 계약(타인 404) 유지 + 자기 주문 scope 손상 시
  기존 fail-closed 유지.
- 보완 ②(시장가 committed replay first, `src/orders/orders.service.ts`):
  account-scoped 경로는 소유권 확인 → `(tradingAccountId, idempotencyKey)`
  조회(+participant·user 고정 legacy null fallback) → replay 순으로 진행하고,
  기존 주문이 없을 때만 general 차단·account active·시즌·참가자·시장·quote·
  지갑·잔액·freshness gate를 실행한다. legacy 경로는 고유 `Order.quoteId` +
  사용자 소유권 기준 replay-first(넓은 `userId+key` 조회 금지). 시장가
  `responsePayloadJson`은 생성·체결 트랜잭션 안에서 저장되며 저장 실패 시
  전체 rollback. 지정가의 quote-scoped replay·예약금·feature flag 정책은
  그대로.
- 보완 ③(지갑 실패 진단, `src/wallets/cash-wallet-failure-diagnosis.ts` 신규):
  0행 UPDATE를 wallet id 단독 재조회로 분류한다(행 없음 → 기존 오류,
  participant/account null/account 불일치/통화 불일치 → 구조화된 500,
  금액 조건 미달 → 기존 잔액·예약금 오류, 전부 정상 → CONFLICT). scope를 금액
  보다 먼저 검사하고 읽기 전용이다. 시장가 debit/credit, 지정가
  reserve/settle/release(취소·만료·운영자 제외 cleanup 공용), FX source
  debit/target credit 전 경로 적용.
- 작업 6 schema/migration 2건
  (`…180000_add_general_account_and_ad_reward_enums` = enum 전용,
  `…181000_add_general_account_and_ad_reward_foundation`): CashWallet·
  WalletTransaction `seasonParticipantId` DROP NOT NULL + 관계 optional,
  `WalletTransactionType.ad_reward`,
  `WalletTransactionReferenceType.general_account_open`·`ad_reward_claim`,
  `AdRewardClaimStatus`, `ad_reward_claims` 테이블(FK 3종 Restrict,
  `(provider, providerEventId)` unique, `walletTransactionId` unique, 인덱스
  3종), partial unique 2종(`general_account_open`/`ad_reward_claim` reference
  단일 행). enum을 별도 migration으로 분리한 이유는 PostgreSQL이 같은
  트랜잭션에서 새 enum 값을 사용하지 못하기 때문이다. Order·Position·
  ExchangeTransaction·FxExecuteRequest는 변경하지 않았다.
- 일반계정 생성(`src/trading-accounts/general-accounts.service.ts`,
  `POST /api/v1/trading-accounts/general`, 200 고정 + `created` boolean):
  계정 + KRW 지갑(1,000만) + USD 지갑(0) + initial grant 원장을 하나의
  트랜잭션으로 생성. 멱등 근거는 기존 partial unique
  `trading_accounts_general_owner_unique`이며 unique 충돌은 승자 재조회 후
  replay. 손상 계정은 `general-account-integrity.ts`의 구조 검사 실패 →
  500 `GENERAL_ACCOUNT_INTEGRITY`(현재 잔액으로 판정하지 않음, 자동 재지급
  없음). suspended/closed 계정은 재활성화·재생성·재지급 없이 그대로 반환.
- account-scoped `wallets`·`wallet-transactions`가 일반계정을 지원한다.
  general은 참가자가 없으므로 시즌 probe 대신 역방향 검사(계정의 지갑·원장에
  seasonParticipantId 존재 금지, 원장의 wallet이 타 계정 금지)를 수행하고
  위반 시 500 `GENERAL_ACCOUNT_INTEGRITY`.
- 광고 보상(`src/ad-rewards/`): provider-neutral `AdRewardVerifier` +
  registry + SHA-256 proof fingerprint, 운영 설정 파서
  `readAdRewardConfig`(기본 disabled, enabled 시 전 항목 필수·엄격 검증,
  일일 경계는 설정 IANA timezone), eligibility/claim/claims 3개 endpoint.
  claim은 외부 verifier 호출을 트랜잭션 밖에서 수행하고, 트랜잭션 안에서
  계정 행 `FOR UPDATE` → 구조 무결성 → 중복 이벤트 → 일일 횟수·금액·cooldown
  재검증 → KRW 지갑 증액(계정+participant null+통화 조건 포함) → `ad_reward`
  원장 → claim granted를 원자적으로 처리한다. 한도에 걸린 검증 완료 이벤트는
  rejected claim으로 commit 후 429(이후 영구 미지급). **운영 registry는
  비어 있어 실제 claim은 503 `AD_REWARD_PROVIDER_UNAVAILABLE`이며 fake
  verifier는 테스트에서만 DI로 주입한다.**
- 운영 점검 `pnpm trading-accounts:audit-general` 추가(read-only 전용,
  `--apply` 없음, findings 발생 시 exit 1).

**검증**(로컬 실행, hosted CI 없음)

- prisma format/validate/generate PASS, typecheck PASS, build PASS.
- unit `pnpm test` PASS — 173 suite / 2,315 test(신규 +72).
- migration 비파괴: dev DB에 시즌 데이터(계정 3·지갑 6·원장 15) 심고 전후
  fingerprint 비교 — 통화별 balance/reserved 합계, txType별 amount,
  referenceType별 건수, 전체 ID·seasonParticipantId 전부 동일. 유일한 차이는
  빈 `ad_reward_claims` 테이블. general 계정 0건 유지.
- opt-in DB 통합 16종 `--runInBand` 직렬 PASS(기존 14종 + 신규
  `general-account.integration.spec.ts`,
  `order-replay-and-cancel-scope.integration.spec.ts`).
- e2e 119/122 pass(신규 4건 포함). 실패 3건(readiness/wallets/orders-cancel)은
  기준 커밋 c08ddc70에서 git stash로 동일 명령·환경 재현 확인한
  **BASELINE_FAIL**.
- `pnpm trading-accounts:audit-general` findings 0, exit 0.
- 실제 광고 provider 연동은 **PROVIDER_NOT_CONFIGURED** — provider 미확정,
  운영 registry 비어 있음. backend 검증은 테스트 전용 fake verifier 기반이며
  실제 provider end-to-end 검증이 아니다.

**주의사항**

- 광고 기능을 켜기 전에 provider adapter 등록이 선행되어야 한다.
  `AD_REWARD_ENABLED=true`만으로는 지급되지 않고 503이 계속 반환된다(부팅 시
  경고 로그로도 알린다).
- 일반계정은 POST 호출로만 생성된다. migration·GET·거래·광고 claim 어디서도
  계정·지갑·자금을 만들지 않으며, 손상 계정에 POST를 다시 호출해도 복구되지
  않는다(500 유지). 복구는 `audit-general` 보고 후 수동 판단이다.
- CashWallet·WalletTransaction의 `seasonParticipantId`가 nullable이 되었으므로
  이 두 모델을 읽는 신규 코드는 null을 시즌 경로 불일치로 취급해야 한다
  (기존 시즌 경로는 `assertCashWalletTradingAccountScope`가 이미 그렇게
  동작한다).
- `limit-order-transaction-time.integration.spec.ts`의 market-close 케이스가
  전체 스위트 직후 1회 flaky 실패했으나, 기준 커밋과 이번 변경 모두에서
  단독 실행·재실행 시 PASS했다(회귀 아님, 타이밍 의존).
- eslint는 HEAD에서도 클린이 아니며(기존 `trading-accounts.service.spec.ts`
  3건) 이번 작업에서도 전체 lint를 통과 조건으로 삼지 않았다. 신규 파일은
  lint 클린이다.

### 작업 단위: 주문·포지션·Quote TradingAccount 전환 + 직전 작업 결함 3종 보완 (2026-08-03, 작업 5)

**목적**

작업 5(Order·Position·Quote의 TradingAccount 기준 전환 + account-scoped
주문·포지션 API 기반)와 직전 작업 4에서 발견된 세 결함(① 지갑 scope
null/불일치 상태에서도 거래 허용, ② account-scoped 금융 조회가 null scope
행을 정상 빈 결과로 은폐, ③ 같은 사용자의 다른 계정 간 FX idempotency key
재사용 차단) 보완을 함께 수행. 일반모드 계정/지갑/지급·광고·시간가중수익률·
프런트 연결·스냅샷 3모델 전환·NOT NULL 강화·seasonParticipantId 제거는
범위가 아니다.

**핵심 변경**

- 보완 ①: 공통 guard `assertCashWalletTradingAccountScope`
  (`src/wallets/cash-wallet-scope.ts`) — 지갑 변경·지갑 잔액 기반 quote 생성
  전에 participant+account scope를 검증(null → 500
  `FINANCIAL_SCOPE_REPAIR_REQUIRED`, 불일치 → 500
  `FINANCIAL_TRADING_ACCOUNT_SCOPE_MISMATCH`; 자동 backfill·덮어쓰기 금지,
  400류 금지). FX quote/execute·시장가 매수/매도·지정가
  quote/생성/체결/취소/cleanup·운영자 제외 등 balanceAmount/reservedAmount를
  만지는 전 경로 적용. `cash-wallet-atomic.ts`의 4개 원자 UPDATE WHERE에
  `trading_account_id` 추가(검증-업데이트 사이 race도 0행 fail-closed).
- 보완 ②: `trading-account-financial-integrity.ts` — account-scoped
  지갑/원장/환전(그리고 주문/포지션) 조회 전에 참가자 행의 null·불일치
  scope를 findFirst 존재 쿼리로 검사, 발견 시 부분/빈 결과 대신 repair-
  required/mismatch 500. general 계정(참가자 없음)은 스킵되어 정상 빈 결과.
- 보완 ③: FX 전역 `UNIQUE(user_id, idempotency_key)`를 partial unique
  (`… WHERE trading_account_id IS NULL`)로 교체(같은 사용자의 계정 간 키
  재사용 허용; partial 생성 → 전역 DROP 순서, null 중복 발견 시 RAISE로
  fail-closed). 서비스 조회는 legacy endpoint 포함 계정 우선 + legacy null
  행 fallback(user+participant 고정), unique 충돌 후 재조회도 동일 규칙.
- 작업 5 schema/migration
  (`20260803150000_add_trading_scope_and_fx_legacy_partial_unique`):
  Order·Position·Quote에 nullable tradingAccountId + Restrict FK, Order
  `(account, idempotencyKey)` unique + submittedAt/status 인덱스, Position
  `(account, assetId)` unique, Quote 계정 인덱스 2종, TradingAccount 역관계
  3종. additive backfill(IS NULL 가드, 멱등, participant 없는 quote는 null
  유지, 값·상태·hash 불변 — fingerprint로 검증). 스냅샷 3모델·
  LimitOrderCandleEvidence 비변경.
- 신규 writer dual-write + 계정 격리: 시장가/지정가 Order, 주문/FX Quote,
  Position 생성·증가·감소 전부 participant+account 기록(링크 null이면
  `TRADING_ACCOUNT_LINK_INTEGRITY` 중단). 기존 Position update는 scope
  검증(null → `TRADING_SCOPE_REPAIR_REQUIRED`, 불일치 →
  `TRADING_ACCOUNT_SCOPE_MISMATCH`) + updateMany WHERE에 계정 포함(타 계정
  포지션 감소 불가). Quote는 non-null 계정 불일치 시 `QUOTE_MISMATCH`,
  소비는 `id+status+participant+(계정 OR null)` 조건 updateMany(타 계정
  quote 소비 불가), requestHash 계산식 비변경. Order 멱등성은 계정 우선 +
  legacy null fallback(같은 계정 같은 키 replay/conflict, 다른 계정 키
  재사용 허용). 지정가 create는 잠근 참가자 행의 링크 재검증, 자동 체결은
  체결 트랜잭션 안에서 order/participant/quote/wallet/position 계정 일치
  재검증 + 계정 suspended/closed는 skip(주문 유지).
- account-scoped API: `/api/v1/trading-accounts/:accountId/orders`(목록/상세/
  quote/생성/취소 — execute는 legacy에도 없어 미노출)·`/positions`(목록).
  조회는 status 무관 소유자 허용, 타인/미존재 계정·타 계정 orderId 동일 404,
  당시 general 신규 주문은 미구현 409, suspended/
  closed 신규 quote/주문 409 `TRADING_ACCOUNT_NOT_ACTIVE`. 취소는 보호
  동작이라 status gate 없음(scope 손상 시 repair-required 중단 + rollback).
  legacy 주문/포지션 API 계약 불변, 같은 서비스 코어 공유(수수료·체결가·지갑/
  원장/포지션 변화·멱등성 동일 — DB 통합으로 실측). 계약 문서 신규
  `docs/trading-account-orders-api-contract.md`.
- 운영 스크립트 `trading-accounts:repair-trading-scope`(기본 dry-run) 추가:
  Order·Position·Quote null scope만 참가자 링크로 backfill, mismatch·
  order↔quote 불일치·participant 없는 quote는 보고만(각각
  `TRADING_ACCOUNT_SCOPE_MISMATCH`/`ORDER_QUOTE_ACCOUNT_SCOPE_MISMATCH`/
  `QUOTE_PARTICIPANT_SCOPE_MISSING`), apply 후 잔여 시 exit 1. 역할 3단:
  repair-links → repair-financial-scope → repair-trading-scope.

**검증 (로컬 실행 — hosted CI 없음)**

- prisma format/validate/generate·`migrate diff`(DB↔schema 차이 없음)·
  typecheck·build·unit `pnpm test` 2,243 pass.
- dev DB에서 migration 전후 read-only fingerprint 불변(주문·포지션·quote·FX
  값 해시), opt-in PostgreSQL 14스위트 직렬(--runInBand) PASS — 기존 12종
  (join/FX/시장가/지정가 5종/matching/MVP flow/trading-account 3종) + 신규
  `trading-account-trading-scope.integration.spec.ts` 6블록(인덱스/partial
  unique·insert-level unique 의미·repair 스크립트·지정가 lifecycle scope
  fail-closed와 rollback·account 조회 동등성/404/probe·FX 동일 사용자 계정 간
  키 재사용+legacy replay 참가자 고정). 기존 통합 러너들의 fixture를
  dual-write로 갱신.
- e2e 115/118 pass. 실패 3건(readiness/wallets/orders-cancel)은 기준 커밋
  e91921aa에서 git stash로 동일 재현 확인한 env 기인 **BASELINE_FAIL**.
- 운영 CLI 시나리오(dev DB): old-writer null scope 3행(주문·포지션·quote)
  심기 → repair-trading-scope dry-run(보고만) → --apply(3행 backfill, 잔여
  0/0, exit 0) → 값 불변 확인 → 재실행 멱등 exit 0. §20 완료 기준 쿼리
  전부 0(null·mismatch·order-quote 불일치·계정별 중복·legacy partial 위반·
  orphan/general 자동 생성).

**주의사항**

- Order·Position·Quote tradingAccountId는 nullable 유지. NOT NULL 전제와
  통합 배포 순서(migration → 신버전 → 구버전 종료 → repair-links →
  repair-financial-scope → repair-trading-scope → 0건 확인)는
  `docs/trading-modes-and-accounts.md` §3.7.9.
- FX·주문 모두 같은 사용자의 계정 간 idempotency key 재사용이 이제
  허용된다(직전 문서의 "작업 10에서 해소" 주의는 이 작업으로 해소됨).
- 지갑/주문/포지션/quote의 scope 손상 상태에서는 거래·취소·체결·account
  조회가 구조화된 500으로 막힌다 — 복구 스크립트 실행이 선행 조건이다.
- eslint는 HEAD에서도 클린이 아니며 이번 작업에서 전체 lint를 통과 조건으로
  삼지 않았다(기존 관례 유지).

### 작업 단위: 금융(지갑·원장·환전) TradingAccount 전환 + 직전 작업 결함 3종 보완 (2026-08-03)

**목적**

작업 4(지갑·원장·환전의 TradingAccount 기준 전환)와 직전 작업에서 발견된 세
결함(① 과거 excluded 참가자의 active 계정 방치, ② ON CONFLICT 후 저장 계정
미검증, ③ 복구 CLI가 null 잔여에도 성공 종료) 보완을 함께 수행. 주문·포지션
전환, 일반모드 계정/지갑/지급, 광고, NOT NULL 강화, seasonParticipantId 제거는
범위가 아니다.

**핵심 변경**

- 보완 ②: `ensureSeasonTradingAccountLink`가 ON CONFLICT DO NOTHING 이후
  저장된 계정을 **반드시 재조회**해 id/userId/mode/초기자금/openedAt/타 참가자
  연결을 검증한 뒤에만 링크한다($executeRaw 반환값으로 created/linked 구분).
  불일치·미존재는 `TRADING_ACCOUNT_LINK_INTEGRITY` fail-closed. status는 자동
  하향/상향 없음. 실제 PostgreSQL race interleaving(첫 조회 null → 타 트랜잭션
  불일치 삽입 → conflict 무시 → 재조회가 거부) 테스트 포함.
- 보완 ①: `trading-accounts:repair-links`가 excluded 참가자 + active season
  계정 불일치를 함께 점검·보정한다(active→suspended guarded update만;
  suspended/closed/general/userId 불일치는 불변, userId 불일치는 fail-closed
  보고). 제외 API 재호출은 기존 409 계약 유지(자동 보정 없음).
- 보완 ③: CLI 종료 코드 계약 — `--apply`는 실패 ≥1, null link 잔여 ≥1,
  excluded-active 잔여 ≥1, 검증 미조회 중 하나라도 있으면 exit 1 + 원인/재실행
  안내(`resolveRepairLinksExitCode`). dry-run은 분석 완료 시 0(정합성 실패
  발견 시 1).
- 작업 4 schema/migration
  (`20260803120000_add_financial_trading_account_scope`): CashWallet·
  WalletTransaction·ExchangeTransaction·FxExecuteRequest에 nullable
  `tradingAccountId` + Restrict FK, `cash_wallets(trading_account_id,
currency_code)` unique, `fx_execute_requests(trading_account_id,
idempotency_key)` unique(legacy (userId,key) unique는 유지 — 같은 사용자의
  계정 간 키 재사용은 작업 10까지 차단됨), 조회 인덱스 3종, TradingAccount
  역관계 4종(캐시 컬럼 금지 유지). backfill은 참가자 링크 복사만(IS NULL 가드,
  멱등, 계정 생성 없음, null 링크 행은 null 유지). dev DB fingerprint 전후
  비교로 행 수·금액·ID 불변 확인.
- dual-write: 시즌 참가(지갑 2 + initial_grant), dev baseline, FX 실행
  (FxExecuteRequest·ExchangeTransaction·출금/입금 원장 — 단일 트랜잭션 유지),
  시장가 매수/매도 원장, 지정가 체결 원장이 모두 participant의
  tradingAccountId를 함께 기록. 참가자 링크 null이면 금융 쓰기를
  `TRADING_ACCOUNT_LINK_INTEGRITY`(500)로 중단(조용한 null 기록 금지).
  Order/Position/Quote/스냅샷 모델은 불변. settlement/adjustment 원장 writer는
  아직 존재하지 않음(enum만).
- 신규 `trading-accounts:repair-financial-scope`
  (`scripts/repair-financial-trading-account-scope.ts` + lib):
  금융 4모델 null scope backfill 전용, 기본 dry-run, 500행 배치, missing
  participant link 행은 보고만(repair-links 먼저 안내), 저장 scope 불일치는
  `FINANCIAL_TRADING_ACCOUNT_SCOPE_MISMATCH` 보고·덮어쓰기 금지(wallet↔ledger
  불일치 포함), apply 후 null·mismatch 0 재검증, 잔여 시 exit 1, 멱등.
- account-scoped 금융 API: `GET /api/v1/trading-accounts/:accountId/wallets`·
  `wallet-transactions`(조회 — active/suspended/closed 허용, GET은 아무것도
  생성 안 함), `POST .../fx/quote`·`execute`, `GET .../fx/transactions`.
  controller는 wallets/fx 모듈에 두고 TradingAccountsModule의 access service를
  재사용(소유권 404 통일). 당시 FX 변경 게이트: mode=season(general은 409
  `GENERAL_ACCOUNT_FX_NOT_IMPLEMENTED`) + status=active(아니면 409
  TRADING_ACCOUNT_NOT_ACTIVE) + 기존 시즌/참가자/quote 정책 전부. FxService·
  WalletsService의 같은 계산 코드를 legacy와 공유(수수료·환율·원장·멱등·오류
  코드·원자성 동일 — DB 통합으로 실측). idempotency는 계정 unique로 조회
  (같은 계정 replay 동일 응답, 다른 사용자 계정은 같은 키 허용). source/target
  지갑의 account scope 불일치는 fail-closed. legacy wallets/fx 계약 불변.
  후속 `GENERAL-ACCOUNT-FX-V1`은 이 account-scoped 코어에 general context를
  추가했으며 legacy season 게이트는 그대로 유지했다.
- 계약 문서 신규 `docs/trading-account-finance-api-contract.md`.

**검증 (로컬 실행 — hosted CI 없음)**

- prisma format/validate/generate·typecheck·build·unit `pnpm test` 전체 pass
  (신규: link 재검증, repair-links 확장/exit, financial-scope lib, wallets/fx
  account-scoped gating, dual-write 단언, schema/migration 계약).
- opt-in PostgreSQL 12스위트 직렬(--runInBand) PASS: 기존 join/FX/시장가/
  지정가 5종/MVP flow/trading-account 2종 + 신규
  `trading-account-financial-scope.integration.spec.ts` 8케이스(backfill
  비파괴·멱등, financial-scope repair, join dual-write + legacy/scoped 지갑·
  원장 동등성, FX legacy/scoped dual-write·동등성·계정 멱등성·cross-user 키
  재사용, suspended/excluded/foreign/general 게이트, excluded-active 보정
  수렴, ON CONFLICT race fail-closed).
- e2e 115/118 pass(신규 6건 포함). 실패 3건(readiness/wallets/orders-cancel)은
  기준 커밋에서 동일 재현되는 BASELINE_FAIL(env 기인).
- 운영 CLI 시나리오(격리 dev DB): financial-scope dry-run이 missing link 차단
  안내 → repair-links --apply(link 1 복구 + excluded-active 1 suspended,
  잔여 0/0, exit 0) → financial-scope --apply(지갑·원장 backfill, 잔액 불변,
  잔여 0, exit 0) → 재실행 멱등.

**주의사항**

- 금융 4모델 tradingAccountId는 nullable 유지. NOT NULL 전제 9가지와 배포
  순서(migration → 신버전 → 구버전 종료 → repair-links → financial-scope →
  0건 확인)는 `docs/trading-modes-and-accounts.md` §3.6.5.
- 전환 기간 동안 같은 사용자의 계정 간 idempotency key 재사용은 legacy
  (userId,key) unique 때문에 계속 차단된다(작업 10에서 해소).
- DB 스위트는 공유 DB라 반드시 `pnpm test --runInBand --runTestsByPath ...`
  직렬 실행(`--` 삽입 금지). e2e는 `JWT_ACCESS_SECRET=test-secret` 필요.
- 통합 러너들이 repair를 DB 전역으로 apply하므로 dev DB에 의도적으로 남겨 둔
  legacy fixture는 러너 실행 후 복구된 상태일 수 있다.

### 작업 단위: TradingAccount null link 복구 + 제외 동기화 + 거래계정 조회 API (2026-08-03)

**목적**

직전 TradingAccount foundation의 배포 경계 보완과 작업 3(거래계정
조회·소유권 검증)을 함께 수행한다. ① 배포 전환 중 구버전 writer가 만들 수
있는 `tradingAccountId=null` 시즌 참가자를 안전하게 복구하고, ② 운영자 참가자
제외 시 연결 계정을 같은 트랜잭션에서 suspended로 동기화하며, ③ 로그인
사용자가 자신의 거래계정 목록/상세를 조회하는 API와 향후 금융 API가 재사용할
소유권 검증 계층을 만든다. 일반모드 계정 생성·최초 지급·광고·거래 API의
accountId 전환·NOT NULL 강화는 이번 범위가 아니다.

**핵심 변경**

- `src/seasons/season-trading-account-link.ts` (신규, 복구 규칙 단일 구현):
  `deriveSeasonTradingAccountId`(migration의 `md5(...)::uuid`와 바이트 동일,
  보안 용도 아님 명시), backfill과 같은 status 매핑, 트랜잭션 내
  `ensureSeasonTradingAccountLink`(raw `INSERT ... ON CONFLICT DO NOTHING` +
  null 가드 `updateMany`로 동시 복구에서도 계정 1개·orphan 0), 읽기 전용
  `preview...`, 불일치 fail-closed 오류 `TRADING_ACCOUNT_LINK_INTEGRITY`.
  Prisma upsert는 이 경로에서 native ON CONFLICT로 내려가지 않아 race에서
  P2002로 트랜잭션이 abort되므로 raw insert를 쓴다(통합 테스트로 실측).
- `joinSeason`: 기존 참가자 조회 select 확장, null link면 같은 트랜잭션에서
  링크만 복구(지갑·원장·스냅샷 불변) 후 **commit 뒤** 기존 409
  `SEASON_ALREADY_JOINED` 반환(트랜잭션 결과를 sentinel로 돌려 409를 밖에서
  던지는 구조로 변경). 복구 실패는 409로 감추지 않고 500 구조화 오류.
- 운영자 제외(`operator-season-moderation.service.ts`): 같은 트랜잭션에서
  링크 복구(필요 시) → 계정 active→suspended(이미 suspended면 idempotent,
  closed는 불변) → 참가자 제외 → 지정가 취소·예약금 반환 → 감사 로그
  (metadata에 tradingAccountId·before/after status·linkRepaired 추가).
- dev baseline(`scripts/lib/dev-baseline.ts`): 기존 참가자의 null link를
  apply에서 링크만 복구(공통 helper 사용), dry-run은 예정만 보고, notes와
  `accountLinkRepaired` 반환 필드에 기록.
- 운영 스크립트 `scripts/repair-missing-trading-account-links.ts` + package
  script `trading-accounts:repair-links`: 기본 dry-run/`--apply` 명시,
  참가자별 독립 트랜잭션·부분 실패 보고·apply 후 null 재검증·멱등.
- 신규 `src/trading-accounts/` 모듈: `GET /api/v1/trading-accounts`(목록,
  openedAt desc 결정적 정렬)·`GET .../:accountId`(상세). 미존재와 타인 소유는
  동일 404 `TRADING_ACCOUNT_NOT_FOUND`, suspended/closed도 소유자는 조회 가능,
  season↔participant 구조 위반은 500 `TRADING_ACCOUNT_INTEGRITY`.
  `TradingAccountAccessService`(listOwnedAccounts/getOwnedAccountOrThrow)를
  export해 향후 wallet/order/position API가 재사용. 서버는 현재 선택
  계정/모드를 어디에도 저장하지 않는다. 계약: `docs/trading-accounts-api-contract.md`.
- 기존 API(시즌/지갑/주문/FX/포트폴리오/records) 경로·응답 계약 불변. 시즌
  참가 응답에 tradingAccountId를 추가하지 않았다.
- 테스트 인프라 수정: `seasons.join.integration.spec.ts`의 cleanup이
  joinSeason이 만드는 TradingAccount를 지우지 않아 HEAD(39aee655)에서도 FK
  오류로 실패하던 것을 수정(테스트만, 제품 코드 아님).

**검증 (로컬 실행 — hosted CI 없음)**

- prisma format/validate/generate·typecheck·build 통과, unit `pnpm test`
  2,189 pass(신규 +50).
- opt-in PostgreSQL 통합: 기존 `trading-account.integration.spec.ts` + 신규
  `trading-account-link.integration.spec.ts`(결정적 ID를 Postgres
  `md5(...)::uuid` cast와 대조, 5개 status 복구 매핑·금융 행 불변·replay,
  동시 복구 race, join 복구+409, 제외 suspended/null 복구/rollback 3종/closed
  유지, 소유권 404, 스크립트 dry-run→apply→멱등 재실행 12 케이스) PASS.
  시즌 참가/FX/시장가·지정가 주문 DB 통합 5종 `--runInBand` 직렬 PASS
  (병렬 실행은 공유 DB 간섭으로 실패하므로 직렬 필수).
- e2e: 신규 trading-accounts 3건 포함 109/112 pass. 나머지 3건
  (readiness/wallets/orders-cancel)은 `.env.local` env 기인으로 HEAD와 동일
  (stash로 HEAD 재실행해 동일 실패 확인). `JWT_ACCESS_SECRET=test-secret`
  필요.
- 운영 시나리오 A를 실제 CLI로 검증: null 참가자 fixture → dry-run(무변경
  확인) → `--apply`(계정 생성·연결, 지갑 잔액·원장 불변) → 재실행(추가 계정
  없음, null 0건).

**주의사항**

- `trading_account_id`는 여전히 nullable. NOT NULL은 "모든 writer 기록 +
  복구 apply + null 0건 + 구버전 종료 + 배포 순서 확정" 확인 후 별도 작업
  (`docs/trading-modes-and-accounts.md` §3.5.5).
- finished/rewarded/settled 전환 시 계정 closed 동기화·suspended 재활성화·
  일반계정 정지 API는 미구현(시즌 lifecycle 격리 작업).
- DB 통합 스위트들은 같은 DB를 공유하므로 반드시 `--runInBand`로 직렬 실행.
  또한 `pnpm test -- --runInBand`처럼 `--`를 넣으면 jest가 플래그를 경로
  패턴으로 취급하니 `pnpm test --runInBand ...`로 실행할 것.
- QA 문서(§7)는 영구 체크리스트([ ] 유지)와 커밋별 실행 결과 표를 분리하는
  방식(방식 A)으로 정리했다.

### 작업 단위: 시즌·일반모드 규칙 확정 + TradingAccount DB foundation (2026-08-01)

**목적**

시즌모드와 일반모드(무기한 가상투자)의 규칙·계산 기준·상태·API 방향을 확정해
문서화하고, 두 모드가 공유할 공통 거래계정(`trading_accounts`)의 DB 기반을
additive migration으로 추가한 뒤 기존 시즌 참가자를 season 계정으로 backfill한다.
일반모드 전체 구현이 아니다 — 일반계정 생성 API·지갑·최초 지급·광고 기능은
이번 범위에서 만들지 않았다.

**확정한 규칙 (상세: `backend/docs/trading-modes-and-accounts.md`, 정책 요약:
`backend/docs/policy-decisions.md`의 Investment Modes 섹션)**

- 두 모드는 사용자 계정만 공유하고 지갑·주문·포지션·손익·스냅샷·수익률을 완전
  분리한다. 계정 간 자금 이전 없음.
- 일반모드 최초 가상자금은 계정 최초 생성 시 10,000,000 KRW **1회** 지급뿐이다.
  기존 문서·프롬프트의 "가입일 기준 매월 1,000만 원, 말일 보정, grantAnchorDay,
  nextGrantAt, 월 지급 스케줄러, 소급 지급" 규칙은 전부 폐기했고 관련 DB 필드도
  추가 금지로 못박았다.
- 추가 가상자금은 향후 **보상형 광고**로만 획득한다. 광고 보상금은 현금이 아닌
  내부 가상자금이며, 투자수익이 아니라 **외부 가상자금 유입**으로 취급해 누적
  투자손익(= 총자산 − 누적 외부자금)과 대표 수익률에서 제외한다. 보상 유입
  자체로 수익률이 변하면 안 되므로 대표 수익률은 단순 비율 대신 유입 시점을
  구간 경계로 하는 **시간가중수익률(향후 구현)** 을 쓴다. 1회 지급액·일일
  한도·제공자는 미정(운영 설정값). 광고 SDK·시청 UI·검증/지급 API·이력
  테이블·`ad_reward` WalletTransactionType은 전부 미구현이며 이번에 추가하지
  않았다.
- 자금 고갈 시 자동 초기화·자동 재지급 없음.

**DB 변경 (migration `20260801120000_add_trading_account_foundation`, additive)**

- enum `TradingAccountMode(season|general)`, `TradingAccountStatus(active|
suspended|closed)` + `trading_accounts` 테이블(id uuid, userId FK RESTRICT,
  mode, status, initialCapitalKrw Decimal(24,8) `>0` CHECK, openedAt,
  closedAt nullable `>= openedAt` CHECK). 월 지급 필드 없음, 광고 누적 컬럼 없음
  (누적 보상금은 향후 원장 집계로 계산).
- `season_participants.trading_account_id` nullable TEXT + `@unique` + FK
  RESTRICT (1:1). 배포 호환용 transitional nullable이며 **후속 작업에서 NOT
  NULL 강화 예정**(schema comment에 기록).
- partial unique index `trading_accounts_general_owner_unique`
  (`ON (user_id) WHERE mode='general'`): 사용자당 general 1개 강제, 시즌 다계정
  허용. Prisma가 표현 못해 raw SQL 관리(schema 주석 참조).
  `@@unique([userId, mode])`는 시즌 다계정을 막으므로 사용 금지.
- backfill: 기존 참가자 전건에 season 계정 1:1 생성. userId·initialCapitalKrw
  복사, openedAt=joinedAt, closedAt=NULL(종료 시각 날조 금지), status 매핑
  registered/active→active, excluded→suspended, finished/rewarded→closed.
  계정 id는 `md5('trading-account:season-participant:'||id)::uuid` 결정적
  유도(내장 함수만, extension 없음), `IS NULL` 가드로 멱등. **general 계정·
  일반 지갑·광고 데이터는 일절 생성하지 않는다(0건이 정상).** 기존 금융
  데이터(지갑·원장·주문·포지션·환전·스냅샷·랭킹)와 seasonParticipantId FK는
  불변.

**코드 변경**

- `SeasonsService.joinSeason`: 같은 트랜잭션 안에서 TradingAccount 생성 →
  참가자 생성(+link) → KRW/USD 지갑 → initial_grant 원장 → equity snapshot.
  중간 실패 시 계정까지 rollback, 중복 참가는 기존 409(P2002 race 포함) 유지,
  **응답 계약 불변**(tradingAccountId 미노출 — 프런트 미사용).
- `scripts/lib/dev-baseline.ts`(seed/dev:open-season/dev:recover-local-data
  공유): `ta_dev_001` 계정을 참가자와 원자적으로 생성. replay 멱등 확인.
- SeasonParticipant를 직접 만드는 통합 fixture 8곳(fx execute, orders execute,
  limit-order reservation/race/transaction-time/no-redis 스펙, matching·replay
  스크립트)이 실제 TradingAccount 행을 만들어 연결하도록 갱신했고, cleanup은
  participant 삭제 후·user 삭제 전에 계정을 지운다(user FK RESTRICT 때문).
  mvp-flow 스모크 cleanup도 동일 처리.

**테스트·검증 (전부 로컬 user-space PG16, UTC)**

- 신규 `src/seasons/trading-account-schema.spec.ts`(schema·migration 텍스트
  계약: enum 값, 금지 필드 부재, partial index·CHECK·매핑 존재, 거래 테이블이
  아직 participant 기준임, 파괴 구문 부재) — 기본 `pnpm test`에 포함.
- 신규 `src/seasons/trading-account.integration.spec.ts`
  (`TRADING_ACCOUNT_DB_INTEGRATION=1` opt-in): migration 파일에서 backfill SQL을
  그대로 읽어 실행해 상태 매핑·복사·1:1·멱등·비파괴를 검증, partial unique·
  계정 공유 금지·CHECK 위반, join 원자성·replay 409·rollback 주입(cashWallet/
  walletTransaction 실패 시 계정까지 rollback), 동시 join race 1계정을 실제
  PostgreSQL에서 검증. PG를 내리면 실패함을 확인(가짜 통과 아님).
- prisma format/validate·typecheck·build 통과, unit 2,139 pass. 빈 DB 전체
  migration 적용, "직전 migration 상태 + 5개 status 참가자·지갑·원장 fixture"
  DB에 신규 migration 적용 후 검증 쿼리 전 항목 0건(§19 완료 기준 전부 충족).
  FX/orders/limit-order DB 스위트, matching·replay 통합 스크립트, MVP flow
  스모크 통과.
- e2e(app.e2e-spec)는 generated-client jest.mock에 TradingAccount enum을
  추가해야 했다(누락 시 join 500). JWT secret을 맞춘 환경에서 HEAD와 동일한
  3개 env 실패만 남고 join 포함 106 pass — 회귀 없음.

**주의/미구현**

- `limit-order-transaction-time` 스펙의 market-close 케이스는 KRX 개장 시간에만
  통과하는 기존 환경 의존 케이스(주말 실행 시 MARKET_CLOSED로 실패, 이번 변경과
  무관). 또한 이 스펙은 nickname 40자 절단 때문에 실패 후 잔여 행이 남으면
  재실행이 P2002로 막힌다 — 잔여 user/계정 수동 정리 필요.
- 일반모드 계정 생성·최초 지급·모드 선택 UI·광고 전 기능·시간가중수익률 계산·
  거래 테이블의 accountId 전환은 미구현. 후속 순서는
  `trading-modes-and-accounts.md` §8.
- 01~05 v3 Word 문서는 저장소에 없어 수정하지 않았다. Markdown이 원본이며 Word
  재생성은 별도 필요.

### 작업 단위: 캔들 차트 미표시 장애 수정(coverage 판정 모델·부분 서빙·KIS 스윕) (2026-07-29)

**목적**

직전 작업(`71529b5c`) 이후 실제 개발 환경에서 5m/15m/30m/1h/4h 차트가 전부
표시되지 않던 장애를 재현·원인 확정하고, 5분봉부터 4시간봉까지 실제로 표시되게
만든다.

**A. 실제 재현 결과(수정 전, 로컬 백엔드 :3000, 2026-07-29 22:10 KST)**

| 자산    | interval/range          | HTTP | 코드                               |
| ------- | ----------------------- | ---- | ---------------------------------- |
| 005930  | 5m/prev_open            | 503  | ASSET_CANDLES_PROVIDER_UNAVAILABLE |
| 005930  | 15m/prev_open           | 503  | ASSET_CANDLES_PROVIDER_UNAVAILABLE |
| 005930  | 30m/14d, 1h/14d, 4h/30d | 503  | ASSET_CANDLES_BASELINE_NOT_READY   |
| 005930  | 1d/1y                   | 200  | candles=243                        |
| BTCUSDT | 5m/prev_open            | 200  | candles=447                        |
| BTCUSDT | 30m/14d, 4h/30d         | 503  | ASSET_CANDLES_BASELINE_NOT_READY   |
| TSLA    | 5m/prev_open            | 503  | ASSET_CANDLES_PROVIDER_UNAVAILABLE |

체크포인트 테이블(`market_candle_sync_states`)에서 확정한 원인:

1. **5분봉 baseline 미시딩** — 전 자산 coverage 없음(`--report` 전부 MISSING).
2. **KIS 도메스틱 repair가 항상 `data_incomplete`** — 6페이지/720행 중 701행
   accepted, 19행 rejected → 일부 5분 버킷이 불완전 → 런이 coverage를 전혀
   claim하지 못한다(`covered=[-,-)`). 그런데 DB에는 137개의 정상 캔들이 있었고
   서빙은 그럼에도 503을 냈다.
3. **coverage 판정이 boolean** — 요청 시각까지 정확히 연속 커버되어야 해서 sync
   완료 1분 뒤면 다시 미준비로 판정된다.
4. KIS 레이트리밋(`EGW00201` 초당 거래건수, `EGW00133` 토큰 1분당 1회)이 반복
   repair로 자주 발생 → `PROVIDER_CALL_FAILED`.
5. 프런트가 baseline 이외의 캔들 오류를 skeleton으로 감춰 원인이 안 보였다.

**B. coverage 판정 모델 교체**

- `findCompletedCoverageUnion(): boolean` → **`findCandleCoverage()`**:
  `{ startsAtRequestedFrom, contiguousCoveredTo, newestCompletedAt,
hasInteriorGap }`.
- 로더가 3단계로 분류한다(`CandleCoverageStatus`).
  - `complete`: 요청 시작~요청 시각까지 확인됨.
  - `stale_tail`: 과거는 확인됐고 최신 tail만 미확인(기본 1일 이내,
    `CANDLE_SERVING_COVERAGE_TAIL_TOLERANCE_MS`) → **정상 서빙**하고 tail은
    기존 bounded sync가 갱신한다.
  - `insufficient`: 시작점 미달·중간 구멍·tail이 허용치 초과.
- **중간 구멍(hasInteriorGap)은 아무리 최근이어도 절대 허용하지 않는다.**

**C. 미확인 coverage ≠ 빈 화면 (`database_partial`)**

- 저장된 캔들이 하나라도 있으면 그것으로 응답한다. 반환 캔들은 전부 개별 검증된
  저장 캔들이고 불완전 버킷은 계속 제외된다. 창이 짧아질 뿐이다.
- 로그 reason: `cold_baseline_partial_window`, `coverage_unconfirmed`,
  `incomplete_buckets_dropped`.
- `ASSET_CANDLES_BASELINE_NOT_READY`는 **보여줄 캔들이 아예 없을 때만** 낸다.

**D. KIS `data_incomplete` 스윕 중단 제거**

- 도메스틱 5분봉 세그먼트가 불완전해도 **더 오래된 세그먼트 수집을 계속**한다.
  대신 그 시점에 run의 coverage claim을 **봉인**(`coverageSealed`)해 이후
  페이지가 `[coveredFrom, coveredTo)`를 구멍 너머로 확장하지 못하게 했다.
  min/max 병합이 구멍을 잇는 일은 여전히 불가능하고 `coverageComplete`는 false다.
- 효과(실측): 005930 14일 initial sync가 137행 → **669행**(9거래일)으로 늘고,
  30분봉 차트가 31개 → 103개, 1시간봉이 15개 → 51개가 됐다.

**E. 프런트 오류 표시**

- `describeCandleError()` 추가: baseline 오류만 "차트 데이터를 준비 중입니다.",
  그 외에는 "차트를 불러오지 못했습니다." + 백엔드 오류 코드(또는 HTTP 상태·
  네트워크 안내)를 보여준다. 더 이상 skeleton으로 감추지 않는다.

**F. baseline 스크립트 수정**

- `scripts/candle-baseline-sync.ts`의 sync 경로가 Nest 애플리케이션 컨텍스트를
  부팅하다 조용히 종료되던 문제를 고쳤다(라이브 파이프라인·소켓까지 뜨는 것도
  운영 명령으로 부적절). 릴리스 스모크 하네스처럼 sync 의존성만 명시적으로
  조립한다. `--report`는 여전히 PostgreSQL만 필요하다.

**검증(실제 실행)**

- baseline 시딩: crypto 14일 2자산 `coverageComplete=2`(각 4032행),
  005930 14일 669행(coverage는 정직하게 미claim).
- 수정 후 실제 HTTP 응답(자체 인스턴스 :3010, 괄호는 캔들 수):

| 자산    | 5m        | 15m       | 30m/14d   | 1h/14d    | 4h/30d   | 1d/1y     |
| ------- | --------- | --------- | --------- | --------- | -------- | --------- |
| 005930  | 200 (137) | 200 (43)  | 200 (103) | 200 (51)  | 200 (7)  | 200 (243) |
| BTCUSDT | 200 (453) | 200 (151) | 200 (672) | 200 (336) | 200 (84) | 200 (365) |

- backend jest 2097 pass, typecheck·build·lint·format 통과, frontend typecheck·
  test 통과, expo export web/android 성공.

**주의사항 / 남은 한계**

- **KRX 15:20~15:30은 종가 단일가 매매 구간이라 분봉이 없다.** 그래서 매 세션의
  15:20·15:25 5분 버킷이 항상 비고, 오후 4시간봉(13:00~15:30)은 불완전으로
  판정돼 제외된다(005930 30일 4시간봉이 7개인 이유). 캔들 전용 "연속매매 종료
  시각" 개념을 넣으면 해결되지만 세션 정책은 주문 경로와 공유하므로 이번에는
  건드리지 않았다.
- KIS는 앱키 단위 호출 제한이 있다. 백엔드와 baseline 스크립트를 동시에 돌리면
  `EGW00201`/`EGW00133`이 난다. 시딩은 부하가 적을 때 하거나 자산을 나눠 실행한다.
- 로컬에서 백엔드를 두 개 띄우면 KIS WebSocket 구독이 서로 충돌한다.

### 작업 단위: 30분·1시간봉 14일 확대와 4시간봉 DB 집계 경로 정상화 (2026-07-29)

**목적**

30분·1시간봉을 최근 14일, 4시간봉을 최근 30일로 표시하고, 15분~4시간봉이
저장된 5분봉 집계(관리형 DB 경로)로만 제공되게 한다. KIS 단일 호출(120행)
레거시 경로가 정상 차트 경로에 개입하지 못하게 막는다. DB 스키마·주문·포지션·
지갑·원장은 변경하지 않는다.

**A. 원인**

- `CANDLE_SERVING_MODE` 기본값이 `legacy`였고 로컬 `.env*`에도 값이 없어
  모든 캔들 요청이 provider-direct 경로를 탔다.
- 그 경로에서 4시간봉은 KIS 분봉 1페이지(최대 120행)를 받아
  `bucketStockCandles()`로 묶기 때문에 30일 요청이 사실상 캔들 1개가 됐다
  (`candles=1 · req=120 · ret=1 · 30d/4h`). 미국주식도 한 페이지(120행)라
  약 6일치만 나왔다.
- `database` 모드로 바꿔도 남는 문제가 두 가지 있었다.
  1. cold baseline 분기가 관리형 요청을 조용히 `legacyLoader()`로 폴백시켜
     같은 잘린 응답을 "정상 차트"로 돌려줬다.
  2. coverage 증거를 **단일 체크포인트**로만 판정했다. 35일 baseline 1회
     실행은 `[now-35d, 실행시각)`만 확인하므로, 최신 구간까지 필요한 14일·30일
     요청은 baseline 직후부터 영구히 "커버리지 없음"이 된다.
- `rangeDurationMs()`가 `1d/7d/30d` 외 값을 모두 365일로 처리해서, `14d`를
  분기 없이 추가하면 1년 창이 될 구조였다.

**B. `14d` 범위 정식 추가**

- `CandleRange`, `CANDLE_RANGES`, `RANGE_INTERVALS`,
  `DEFAULT_INTERVAL_BY_RANGE`(`14d` → `1h`), 오류 메시지,
  캐시 검증 집합(`asset-candles-cache.service.ts`), 프런트
  `AssetCandleRange`에 모두 추가.
- 범위 길이 계산을 if-chain에서 **exhaustive map**
  (`ROLLING_RANGE_DURATION_MS`)으로 교체했다. 이제 range를 추가하고 길이를
  빠뜨리면 365일로 흘러가는 대신 컴파일 에러가 난다. `14d`는 정확히
  14 × 24h rolling window다.
- 캐시 키는 range 문자열을 그대로 쓰므로 `14d`가 자동 반영된다(충돌 테스트 추가).

**C. 프런트 타임프레임**

- 30m: `14d` / limit 672, 1h: `14d` / limit 336, 4h: `30d` / limit 200.
  672 = 14일 × 48, 336 = 14일 × 24 (암호화폐 24시간 기준 상한). 주식은 정규장만
  거래하므로 더 적게 오는 것이 정상이다.
- 5m/15m/1d/1w 정책은 그대로.

**D. 관리형 경로에서 레거시 폴백 차단**

- cold baseline(커버리지 없음 + 요청 범위가 on-demand repair 예산 초과) 분기를
  **집계 인터벌(15m/30m/1h/4h)** 에서는 `legacyLoader()` 대신
  `ASSET_CANDLES_BASELINE_NOT_READY`(503) 오류로 바꿨다. 잘린 KIS 페이지를
  정상 캔들처럼 반환하지 않는다.
- 비집계 요청(5m/1d/1w)과 `managedByPersistence=false`(1m 등), 그리고 명시적
  `CANDLE_SERVING_MODE=legacy` 전체 롤백은 기존 동작을 유지한다. 그래야
  baseline이 없는 환경에서도 앱 전체가 빈 화면이 되지 않는다.
- 커버리지는 확인됐는데 과거 일부 버킷에 5분봉 구멍이 있으면, 불완전 버킷은
  계속 **버리고** 완전한 버킷만 제공한다
  (`database_fallback` / `incomplete_buckets_dropped`). 구멍 하나로 30일 차트
  전체가 503이 되지 않게 하되, 불완전 캔들을 정상 캔들로 승격하지는 않는다.

**E. coverage 증거를 체크포인트 합집합으로**

- `MarketCandleSyncStateRepository.findCompletedCoverageUnion()` 추가.
  개별 행은 여전히 `status=completed` + `coverageComplete=true` +
  well-formed `[coveredFrom, coveredTo)` 여야 하고, 그 확인 구간들을 병합해
  요청 범위를 덮는지 본다. 중간에 구멍이 하나라도 있으면 "커버 안 됨"이다.
  행 수는 상한(2000)으로 막았다.
- 이로써 "35일 baseline 1회 + 이후 incremental tail" 조합이 14일 창을 현재까지
  커버할 수 있다. `CandleDatabaseLoader`가 이 판정을 쓴다.

**F. 기본 serving 모드**

- `readCandleServingConfig()` 기본값을 `database`로 바꾸고 빈 문자열도 기본값
  취급(`.env`의 빈 줄이 앱을 죽이지 않게). `.env.example`도 `database`로 바꾸고
  주석에 baseline 시딩 명령을 적었다. `legacy`는 명시적 긴급 롤백 전용이다.

**G. baseline 준비/확인 경로**

- `backend/scripts/candle-baseline-sync.ts` (+ `pnpm candle:baseline`) 추가.
  기존 `MarketCandleSyncService.syncAssets`(Ops `market_candle_sync` 잡과 같은
  코드 경로)를 감싸기만 하며 동기화 로직을 복제하지 않는다.
  - `--report`: PostgreSQL만으로 자산별 `READY`/`MISSING` + 최신 커버리지 완료
    시각 출력(서빙 경로와 동일한 판정 함수 사용).
  - `--dry-run` / `--apply` / `--mode incremental` / `--days` /
    `--asset-type` / `--asset-id` / `--max-assets` / `--no-resume`.
  - `--apply`는 실제 provider 자격증명과 Redis(백필 락)가 필요하다.
- 최신 5분봉 유지 경로(live candle pipeline, reconciliation)는 캔들만 쓰고
  커버리지 체크포인트를 남기지 않으므로, 장기창 차트를 계속 DB로 서빙하려면
  `--mode incremental`을 주기적으로 돌려야 한다(문서화).

**H. 프런트 준비중 상태**

- `features/asset/candleErrors.ts`(순수): API 오류 코드 추출 +
  `isCandleBaselineNotReadyError()`.
- `AssetDetailScreen`은 baseline 오류일 때만 "차트 데이터를 준비 중입니다."
  안내를 보여주고 기존 "차트 다시 시도" 버튼을 그대로 쓴다. 실제 provider
  장애는 기존 오류 표시 그대로다.

**I. 진단 정보**

- `candle_delivery` / `candle_delivery_failed` 로그에 delivery state,
  target/source interval, range, limit, requested·source 범위, 커버리지 여부,
  fallback reason을 담았다. HTTP 응답 형태는 그대로이며 내부 정보는 노출하지
  않는다. DB 응답의 `source.requestedCount`는 프런트가 보낸 limit(672/336/200)을
  그대로 반영하므로, 개발용 표시에 `req=120`이 보이면 아직 레거시 경로다.

**검증**

- backend: `npx jest` 2080 passed / 0 failed (159 suites, 24 skipped = DB·실
  provider 필요 스위트), `npm run typecheck`, `npm run build`, `npm run lint` 통과.
- frontend: `npm run typecheck`, `npm test` 통과, expo export web/android 성공.
- `pnpm candle:baseline -- --report`를 로컬 DB에 실제 실행 → 활성 자산 전부
  `MISSING`(로컬에 5분봉 커버리지 체크포인트가 없음)으로 확인.
- 실제 KIS/Binance 자격증명이 필요한 baseline `--apply`와 실기기 차트 확인은
  이 환경에서 실행하지 못했다(NOT_RUN).

**주의사항**

- 15m~4h용 별도 테이블을 만들지 말 것. canonical source는 `market_candles`의
  5분봉이고 상위 봉은 조회 시 집계다.
- `database` 모드에서 15m~4h 차트가 "준비 중"이면 장애가 아니라 baseline 미시딩
  이다. `pnpm candle:baseline -- --report`로 확인하고 `--apply`로 시딩한다.
- coverage 판정을 다시 단일 행으로 되돌리면 baseline 직후부터 장기창 차트가
  전부 "준비 중"이 된다.

### 작업 단위: 가로 휴대전화 차트 높이 오분류·웹 drag 중 wheel 충돌 수정 (2026-07-29)

**목적**

직전 작업(`ccda963e`)의 결함 2건만 고치는 소규모 보완. 신규 기능 없음.
백엔드·DB·캔들 API·주문·체결·포지션·지갑·원장 불변.

**A. 가로 방향 휴대전화가 태블릿·웹 레이아웃으로 분류되던 문제**

- 문제: `getCandlestickChartHeight(windowWidth, windowHeight)`가 **너비만**으로
  판정했다. 같은 기기가 세로 390 × 844일 때는 휴대전화, 가로 844 × 390이 되면
  844 ≥ 768이라 wide로 바뀌어 `clamp(390*0.6, 500, 680)` = **500px** 차트를
  390px 화면에 그리려 했다.
- `candlestickChartHeight.ts`(순수 유지)에 layout class를 추가:
  `getCandlestickChartLayoutClass({windowWidth, windowHeight, platform})`
  → `phone | tablet | webNarrow | webWide`.
  - **네이티브(ios/android/그 외)**: 짧은 변 `Math.min(w, h)` 기준.
    `< 600` → phone, `>= 600` → tablet. 회전해도 짧은 변은 그대로라 layout
    class가 바뀌지 않는다.
  - **웹**: 기존대로 창 너비 기준. `< 768` → webNarrow, `>= 768` → webWide
    (브라우저 창 844px는 실제로 wide 레이아웃이 맞다).
- 높이 정책 자체는 불변: phone·webNarrow = `clamp(h*0.52, 380, 480)`,
  tablet·webWide = `clamp(h*0.60, 500, 680)`.
- 결과: 네이티브 844 × 390 → phone → **380px**(500px 아님).
  768 × 1024와 1024 × 768은 둘 다 tablet, 웹 844 × 390은 그대로 wide.
- `Platform.OS`는 `toChartLayoutPlatform()`(순수)로 매핑해
  `CandlestickChart`에서 넘긴다. User-Agent 검사·device-info 라이브러리·
  반응형 프레임워크는 도입하지 않았다. macOS/Windows 등은 `unknown`으로
  네이티브(짧은 변) 규칙을 쓴다.
- 기존 계약 유지: `height` prop override 우선, `useWindowDimensions()`로 회전·
  브라우저 resize 재계산, 비정상 dimension은 더 작은 class의 최소값
  (짧은 변이 이상값이어도 phone → tablet으로 승격되지 않는다),
  `AssetDetailScreen`은 height 미전달, 전역 상태 추가 없음.

**B. 웹 마우스 드래그 중 wheel 입력 충돌**

- 문제: `onWheel()`이 `dragRef.current.active`를 보지 않아 드래그 중 wheel이
  새 wheel session을 열 수 있었다. drag pan과 wheel zoom이 동시에 viewport를
  바꾸고, `onGestureStart()`가 드래그 도중 다시 호출돼 snapshot이 교체되며,
  종료도 mouseup과 wheel idle timer에서 따로 발생했다.
- 정책: **드래그 중 wheel은 무시하되 소비한다.**
  `resolveWheelHandling(event, {dragActive})`(순수) 신규:
  - `dragActive` → `'consume'` (preventDefault만 하고 즉시 return)
  - deltaX·deltaY 둘 다 0 → `'skip'` (아무것도 하지 않음)
  - 그 외 → 기존 `classifyWheelIntent()` 결과(`zoom` | `pan`)
- 어댑터는 `skip`이면 return, 아니면 `preventDefault()`, `consume`이면 return.
  즉 드래그 중 wheel은 zoom·pan·`onGestureStart`·`onGestureEnd`·wheel session
  시작이 전부 없고, 페이지 스크롤·브라우저 확대도 발생하지 않는다.
- wheel로 활성 drag를 강제 종료하지 않는다. mouseup 이후에는
  `dragRef.current.active = false`가 되어 wheel zoom/pan·burst 누적·idle
  timer가 원래대로 동작한다. mousedown 시 기존 `wheelSession.end()` 호출과
  unmount 시 `dispose()`도 그대로다.
- 새 통합 pointer state machine은 만들지 않았다(작은 순수 함수 1개 + 어댑터
  분기 3줄).

**검증**

- `npm run typecheck` 통과, `npm test` **277 pass / 0 fail**
  (신규 layout class·회전 불변·가로 휴대전화 380px·drag-wheel 충돌 테스트 포함).
- `npx expo export --platform web` / `--platform android` 성공.
- 웹 브라우저·네이티브 실기기 수동 검증은 환경 부재로 **NOT_RUN**.
- 백엔드 코드 변경 없음(문서만), DB migration 없음, 주문·체결·포지션·지갑·
  원장 불변.

**주의사항**

- 네이티브 layout class를 다시 너비만으로 판정하지 말 것(가로 휴대전화 회귀).
  웹만 너비 기준이다.
- 드래그 중 wheel을 `skip`으로 바꾸면 페이지가 드래그 도중 스크롤된다.
  반드시 `preventDefault` 후 return하는 `consume`이어야 한다.

### 작업 단위: 캔들 차트 조작 정리·세로 공간 확대 (2026-07-29)

**목적**

차트 조작 방식을 "모바일=제스처, 웹=휠/드래그" 한 가지로 정리하고 차트 세로
공간을 전문 거래 앱 수준으로 키운다. 프런트 전용 보완이며 백엔드·DB·캔들 API·
주문·포지션·지갑·원장은 건드리지 않는다. 기존 viewport/gesture 구조를 재사용하고
외부 차트 라이브러리·거래소급 차트 엔진·애니메이션은 추가하지 않는다.

**A. 확대·축소 UI와 캔들 개수 문구 제거**

- `CandlestickChart` 하단 control bar 전체 제거: `−`/`＋` 버튼, `초기화` 버튼,
  `N개 · 과거 구간` 문구, 접근성 label(`차트 확대`/`차트 축소`),
  `styles.controls`/`controlButton`/`controlText`/`controlHint`,
  `zoomIn`/`zoomOut` callback.
- 접근성 label에서도 `N개 표시 중`을 뺐다(사용자에게 캔들 개수를 노출하지
  않는다). label은 `캔들 차트, 최신/과거 구간, 현재가 …`만 남는다.
- 버튼 전용이던 `zoomViewportByStep()`/`ZOOM_STEP_SCALE`을
  `candlestickViewport.ts`에서 삭제(다른 사용처 없음을 검색으로 확인).
  단위 테스트도 "step 헬퍼가 존재하지 않는다"는 회귀 테스트로 교체했다.
- **내부 `visibleCount`는 그대로 유지한다.** `MIN 20 / DEFAULT 60 / MAX 180`,
  `zoomViewportAtFocalPoint`, pinch·wheel → visibleCount 환산, 슬롯 계산은
  전부 유지된다. 사용자가 개수를 고르지 않을 뿐, 확대 상태는 여전히
  visibleCount로 표현된다.
- 사용자가 캔들 개수를 선택하는 UI는 어디에도 없다(`AssetDetailScreen`도
  `visibleCount`를 모른다).

**B. 최신 구간 복귀 버튼**

- 차트 위 좌상단에 작은 `최신` 오버레이 버튼 하나만 남겼다(접근성 label
  `차트를 최신 구간으로 초기화`). 동작: `rightOffset = 0`,
  `visibleCount = DEFAULT_VISIBLE_CANDLES`, `crosshair = null`.
- `isDefaultViewport(viewport, total)`(신규, 순수 함수)가 false일 때만 렌더된다
  — 기본 상태 차트에는 버튼조차 보이지 않는다.
- `accessible` 차트 박스의 **형제**로 두어 스크린리더에서 버튼이 가려지지
  않게 했다(자식으로 두면 iOS에서 접근 불가).

**C. 모바일 조작 정책**

- 두 손가락 pinch = 확대·축소, 한 손가락 가로 drag = 좌우 이동,
  한 손가락 세로 swipe = 부모 ScrollView, long press = 크로스헤어,
  long press 후 drag = 크로스헤어 이동. 모바일에 확대·축소 버튼은 없다.
- long press가 차트 밖으로 나가면 크로스헤어 종료:
  `shouldCancelWhenOutside(false)` → `(true)`(longPress + crosshairPan),
  추가로 scrub 좌표를 `isWithinChartBounds(point, {width, height})`로 검사해
  차트 밖이면 `session.end('crosshair')`. 손가락이 다시 들어와도 끝난 session은
  되살아나지 않고, 새 long press는 정상 동작한다.

**D. gesture lifecycle 중복 종료 방지**

- `createCrosshairSession`을 `createChartGestureSession`으로 확장
  (`candlestickGesturePolicy.ts`, React Native import 없는 순수 함수).
  상태: `none | pan | pinch | crosshair`.
  - `begin(type)`: 활성 gesture가 없을 때만 시작 + `onGestureStart` 1회
  - `end(type)`: 현재 owner와 일치할 때만 종료 + `onGestureEnd` 1회
    (crosshair면 `onCrosshair(null)`도 1회)
  - `takeOver(type)`: 명시적 전환(crosshair→pinch: 종료 1회 후 시작 1회)
  - owner가 아닌 recognizer의 finalize는 상태를 바꾸지 않는다.
- native adapter의 네 recognizer(longPress/crosshairPan/chartPan/pinch)가 모두
  이 session만 호출한다. `onGestureStart()`/`onGestureEnd()` 직접 호출 없음.
- chartPan은 **활성화 시점**(`onStart`)에 session을 잡는다. touch-down에 잡으면
  long press가 crosshair를 시작할 수 없다. translation도 활성화 지점 기준으로
  보정(`event.translationX - panOriginX`)해 slop만큼 튀지 않는다.

**E. 웹 wheel 정책**

- `classifyWheelIntent()`: ① Shift+wheel → pan, ② |deltaX| > |deltaY| → pan,
  ③ 그 외 세로 wheel → zoom. Ctrl/Cmd 여부와 무관하게 세로 wheel은 zoom이다
  (trackpad pinch 포함). `'page-scroll'` 분기는 제거했다.
- 차트 위 wheel은 전부 `preventDefault()`(listener는 `passive: false` 유지)
  하므로 차트 위에서 페이지 스크롤·브라우저 확대가 일어나지 않는다. 차트 밖
  wheel은 애초에 이 listener에 오지 않으므로 페이지가 정상 스크롤된다.
- 마우스 왼쪽 drag 좌우 이동, hover 크로스헤어는 그대로다.

**F. 연속 wheel 세션**

- 이벤트마다 start/end를 내면 React 리렌더보다 wheel 버스트가 빨라 매번 같은
  (오래된) viewport snapshot을 다시 확대하게 되고 한 단계만 적용된다.
  `createWheelGestureSession()`(순수, timer 주입 가능)으로 버스트를 한 gesture로
  묶었다: 첫 이벤트에서 `onGestureStart` 1회 → 이후 **누적** scale/pan을 같은
  snapshot에 적용 → 약 120ms 무입력이면 `onGestureEnd`.
- zoom↔pan 전환은 세션을 닫고 새로 연다. mousedown/mouseleave도 세션을 닫고,
  unmount 시 `dispose()`가 대기 중인 timer를 정리한다(콜백 미발생).

**G. 반응형 차트 높이**

- `candlestickChartHeight.ts`(순수) 신규:
  `getCandlestickChartHeight(windowWidth, windowHeight)`
  - width < 768: `clamp(height * 0.52, 380, 480)`
  - width ≥ 768: `clamp(height * 0.60, 500, 680)`
  - 비정상 dimension은 해당 클래스 최소값으로 fallback.
  - (→ 같은 날 후속 작업에서 이 **너비 단독 판정**이 가로 방향 휴대전화를
    태블릿으로 오분류하는 문제로 수정됐다. 현재는 네이티브=짧은 변 600px,
    웹=창 너비 768px 기준이며 입력도 `{windowWidth, windowHeight, platform}`
    객체다.)
- `CandlestickChart`가 `useWindowDimensions()`로 값을 받아 회전·브라우저 resize
  때 자동 재계산한다. 기존 고정 `height = 240`은 제거.
- `height` prop은 override로 유지:
  `heightOverride ?? getCandlestickChartHeight(windowWidth, windowHeight)`
  (변수명 `windowHeight`/`chartHeight`/`heightOverride`로 분리).
  `AssetDetailScreen`은 height를 넘기지 않는다. 다른 화면의 차트 사용처는 없다.

**H. 상세 화면 레이아웃**

- `AssetDetailScreen`의 기존 단일 세로 ScrollView를 그대로 쓴다. 중첩
  ScrollView·가로 ScrollView를 추가하지 않았고, 차트를 줄여 한 화면에 넣지도
  않는다. 차트가 커진 만큼 매수·매도 버튼 등은 아래로 내려가고 스크롤로 본다.
- 차트 위 한 손가락 세로 swipe는 여전히 부모 ScrollView로 간다
  (`activeOffsetX` + `failOffsetY` 유지).
- 시간봉 chip(5m~1w)과 `viewportResetKey = assetId:interval`은 그대로라
  시간봉을 바꾸면 60슬롯·rightOffset 0·크로스헤어 해제로 초기화된다.

**검증**

- `npm run typecheck` 통과, `npm test` 266 pass / 0 fail.
- `npx expo export --platform web` / `--platform android` 성공. 번들 문자열
  검사: `차트를 최신 구간으로 초기화` 존재, `차트 확대`/`차트 축소`/`개 표시 중`
  부재(web 번들 unicode-escape 디코딩, android hbc UTF-16 스캔).
- Android 실기기/에뮬레이터와 웹 브라우저 수동 검증은 환경 부재로 **NOT_RUN**.
- 백엔드 코드 변경 없음(문서만), DB migration 없음, 주문·체결·포지션·지갑·원장
  불변.

**주의사항**

- `visibleCount`를 "사용자에게 보이는 개수"로 되돌리지 말 것. 내부 확대 상태
  표현이며 UI로 노출하지 않는다.
- 새 recognizer를 추가하면 반드시 `createChartGestureSession`을 통해서만
  start/end를 내야 한다. 직접 `onGestureStart/End`를 부르면 중복 종료가 다시
  생긴다.
- 컴포넌트 렌더 테스트 러너가 없어 "버튼이 없다" 류는
  `candlestickChartControls.test.ts`의 소스 문자열 검사로 지킨다. 문구를 바꾸면
  이 테스트도 함께 고쳐야 한다.

### 작업 단위: 차트 표시 정밀도·슬롯 정렬·clip 보완 + Reanimated 제거 (2026-07-29)

**목적**

직전(2026-07-26) 작업의 잔여 결함 보완. 신규 기능 확장이 아니며 거래소급 차트
엔진·애니메이션 구조를 추가하지 않는다. viewport/pan/pinch/web drag/stale/
실시간 가격 보완 기능은 그대로 유지한다.

**A. 차트 가격 표시 정밀도**

- 문제: 상세 헤더 가격은 `displayPriceDecimals`를 쓰는데 차트는 USD 2자리
  포맷(`formatCurrency`/`formatMoney`)이라 DOGE 0.24560이 축·라벨에서 $0.25로
  잘렸다.
- `CandlestickChartProps`/`CandlestickChartRendererProps`에
  `displayPriceDecimals?: number | null` 추가. `AssetDetailScreen`이
  `displayPriceDecimals={displayPriceDecimals}`(= `displayPrice.displayPriceDecimals`,
  헤더 가격과 동일한 값)를 넘긴다.
- 차트 가격 표시는 전부 신규 `candlestickPriceFormat.ts`의 `formatChartPrice`
  (= `formatAssetPrice(value, currency, decimals)`) 한 곳을 통과한다:
  Y축 라벨, 현재가선 라벨, 크로스헤어 가격 라벨, 접근성 label의 현재가.
- 지갑 잔액·평가금액·주문 총액·수수료·KRW/USD 총액은 기존 `formatMoney`/
  `formatCurrency` 정책 유지. 포맷 문자열은 표시 전용이며 가격 계산·주문
  요청에 들어가지 않는다.

**B. 60개 미만 데이터의 기본 캔들 폭**

- `viewport.visibleCount`는 이제 **화면 슬롯 수**이며 실제 데이터 개수와
  무관하다. `clampVisibleCount`는 MIN 20 / MAX 180으로만 clamp하고 데이터
  개수로 줄이지 않는다(데이터 0개일 때만 0).
- `createDefaultViewport(600|60|40|12)` → `{visibleCount: 60, rightOffset: 0}`,
  `createDefaultViewport(0)` → `{0, 0}`.
- `getVisibleIndexRange()`는 실제 데이터 인덱스만 반환한다(40개면 0~40).
- `candlestickLayout.ts`에 `computeLeadingEmptySlots(visibleCount, actual)`
  추가 → 부족분은 **왼쪽 빈 슬롯**, 캔들은 오른쪽 정렬. x는
  `paddingLeft + (leadingEmptySlots + index - startIndex + 0.5) * slotWidth`,
  `slotWidth = innerWidth / viewport.visibleCount`.
- 결과: 12개든 600개든 기본 캔들 폭이 같고, 확대/축소도 빈 슬롯 포함 슬롯 수
  기준으로 동작한다(12개 데이터를 20슬롯까지 확대해도 오른쪽 정렬 유지).
- pan: `totalCount <= visibleCount`이면 rightOffset이 0으로 고정되어 좌우
  이동 불가. live append: 59→60→61에서 슬롯 수 60 불변, 61에서 최신 60개만
  표시, 과거 구간에서는 rightOffset이 append 수만큼 늙어 화면이 고정된다.

**C. 빈 슬롯 크로스헤어**

- `originalCandleIndexForX({x, paddingLeft, slotWidth, viewportVisibleCount,
startIndex, endIndex, leadingEmptySlots})` 추가. 빈 슬롯 위 포인터는 **첫
  실제 캔들로 snap**하고, 결과는 항상 `[startIndex, endIndex-1]` 안이라
  음수·미존재 인덱스가 생기지 않는다. `CandlestickChart`가 크로스헤어 인덱스를
  이 함수로 계산한다(기존 `visibleOffsetForX`는 슬롯 계산용으로 남는다).

**D. render buffer SVG clipping**

- `CandlestickChartRenderer`에 `<Defs><ClipPath>` + plot `<Rect>`
  (x=padding.left, y=padding.top, w=innerWidth, h=innerHeight)를 추가하고
  캔들 layer(wick+body)를 `<G clipPath="url(#…)">`로 감쌌다. 좌우 buffer
  캔들이 가격축·차트 바깥으로 새지 않는다.
- clip id는 `useId()`를 id-safe 문자로 정리해 인스턴스별로 만든다(고정 id 금지
  — 한 화면에 차트가 여럿이어도 충돌하지 않는다).
- 가격축 텍스트·현재가 라벨·크로스헤어 라벨·시간 라벨은 clip 바깥이라 그대로
  보인다.

**E. 상세 등락률 basis 통일**

- `AssetDetailScreen`의 `getDisplayChangeRate()`(ticker → REST fallback) 제거.
  다른 화면 사용처 없음을 검색으로 확인 후 삭제.
- `const displayChangeRate = displayPrice.changeRate;` — realtime ticker가
  있으면 ticker의 changeRate만 쓰고, 그것이 null이면 등락률도 표시하지 않는다
  (과거 REST 값으로 채우지 않음). ticker가 없을 때만 REST changeRate 사용.

**F. Reanimated·Worklets 제거**

- 저장소 전체 검색 결과 `react-native-reanimated`/`react-native-worklets`를
  실제로 import하는 코드 없음(문서·package.json·babel.config.js·proguard
  주석뿐). gesture callback은 전부 `runOnJS(true)`라 worklet이 없다.
- `frontend/package.json`에서 두 패키지 제거 + `npm install`로
  `package-lock.json` 갱신(11 packages removed). 남은 lock 언급은
  `expo-modules-core`의 **optional** peerDependency 한 줄뿐이다.
- `babel.config.js`는 `react-native-worklets/plugin`을 빼고 Expo 기본
  preset만 남겼다(파일 자체는 유지 — Expo 기본 설정 지점).
- `react-native-gesture-handler`와 `App.tsx`의 `GestureHandlerRootView`는
  **유지**. Reanimated 기반 차트 애니메이션은 새로 만들지 않았다.
- 남은 흔적 1건: `frontend/android/app/proguard-rules.pro`의
  `# react-native-reanimated` keep 규칙(존재하지 않는 클래스 keep이라 무해).
  네이티브 빌드 파일이라 이번 표시 보완 작업에서는 건드리지 않았다. 다음
  `expo prebuild`/release 정리 때 함께 제거하면 된다.

**G. long press 종료 보강**

- (→ 2026-07-29 "캔들 차트 조작 정리" 작업에서 이 session은
  `createChartGestureSession()`(none/pan/pinch/crosshair)으로 확장됐다.)
- 크로스헤어 상태를 `candlestickGesturePolicy.ts`의
  `createCrosshairSession()`(순수 상태 머신, 단위 테스트 가능)으로 옮기고
  `longPress.onFinalize(endCrosshair)`를 추가했다. 움직이지 않고 손을 뗀 경우
  `crosshairPan`은 activate된 적이 없어 종료 이벤트가 없었는데, 이제 long
  press finalize가 반드시 정리한다(취소/실패/차트 바깥 이동 포함).
- `end()`는 idempotent라 long press + crosshair pan이 함께 finalize돼도
  `onCrosshair(null)`/`onGestureEnd`는 각각 1회만 발생하고 viewport snapshot이
  어긋나지 않는다. pinch `onBegin`은 기존대로 크로스헤어를 먼저 정리한다.
  일반 가로 pan·세로 scroll은 `start()`를 부르지 않으므로 크로스헤어가 뜨지
  않는다(gesture composition 자체는 그대로).

**검증**

- frontend `npm run typecheck` 통과, `npm test` **224 pass / 0 fail**
  (viewport·layout·crosshair·gesture policy·차트 가격 포맷·displayPrice basis).
- `npx expo export --platform web` / `--platform android` 모두 성공
  (reanimated/worklets 없이, babel plugin 없이 번들됨). 웹 번들에 clipPath와
  `candle-plot-` id 생성 코드 포함 확인.
- **Android 실기기/에뮬레이터 수동 검증 NOT_RUN**, **웹 브라우저 수동 검증
  NOT_RUN** — 이 환경에 adb·emulator·JDK·브라우저가 없다(설치된 것 없음 확인).
  대체 검증은 순수 모듈 단위 테스트 + 두 플랫폼 번들 export + 번들 내 코드
  포함 확인뿐이다. 제스처·clip 렌더 결과는 다음 담당자가 실기기/브라우저에서
  확인해야 한다.
- 백엔드 코드 변경 없음(문서만 수정) → backend 테스트 미실행.
- DB migration 없음. 주문·체결·포지션·지갑·원장·캔들 API/스키마 불변.

### 작업 단위: 실시간 표시 일관성 마무리 + 캔들 차트 gesture/viewport 재구성 (2026-07-26)

**목적**

직전(2026-07-25 2차) 작업의 잔여 결함을 마무리하고, 캔들 차트를 요구된 구조
(순수 viewport 모듈 + 공통 renderer + 플랫폼별 얇은 gesture adapter)로 재구성한다.

**A. 실시간 표시 일관성**

- 상세 화면이 표시하는 가격 블록 전체가 **하나의 기준**을 쓴다
  (`features/asset/displayPricePolicy.ts`의 `selectDisplayPrice`). realtime
  ticker가 있으면 local price·`priceKrwState`·`priceKrwReason`·`priceKrwMessage`·
  `priceSource`·`fxRateSource`·capturedAt/effectiveAt·freshness·decimals를 모두
  그 ticker에서 가져오고, ticker가 없을 때만 REST 세트를 쓴다. REST/realtime
  metadata 혼합 불가. 화면에 `환율 소스` 행과 KRW 사용 불가 사유 표시를 추가.
- MarketScreen 행 리렌더: 병합 캐시를 걷어내고 요구된 구조로 변경 —
  `item`(REST baseline)과 `ticker`를 **별도 prop**으로 넘기고
  `MarketAssetRow` 내부에서 `mergeMarketAssetTicker`로 병합, `React.memo`
  comparator가 item/ticker/isStale/onPress identity를 비교한다.
- stale: `getTickerAgeMs(ticker, nowMs)` / `isTickerStaleAt(ticker, nowMs)`
  (임계값은 기존 60초 상수 재사용, 중복 상수 없음) + `useStaleRecheck` 훅이
  5초 주기로 재판정. ticker를 보유한 화면에서만 timer가 돌고, unmount·
  백그라운드 전환 시 정지하며 foreground 복귀 시 즉시 1회 재판정한다.
- ticker backpressure 보강: 클라이언트별 pending 큐를 자산 키 기준 + 64개
  상한(가장 오래된 자산부터 제거)으로 제한하고, unsubscribe/disconnect 시
  정리, 카운터를 `GET /readiness`의 `data.assetTicker`로 노출
  (`TICKER_FANOUT_METRICS` 토큰 주입 — readiness가 gateway 클래스를 직접
  import하지 않는다).

**B. 캔들 차트 재구성**

- viewport 모델을 요구 사양대로 `{visibleCount, rightOffset}`으로 변경하고
  `candlestickViewport.ts`(+test)로 이전: `createDefaultViewport`,
  `clampVisibleCount`, `clampRightOffset`, `getVisibleIndexRange`,
  `panViewportByPixels`, `zoomViewportAtFocalPoint`, `resetViewport`,
  `isViewingLatest` 등. 상수는 MIN 20 / DEFAULT 60 / MAX 180, buffer 2.
- `candlestickLayout.ts`(+test) 복원: slot/body 픽셀 폭과 x ↔ visible offset
  매핑만 담당(zoom은 visibleCount 변경이지 scaleX가 아님).
- `candlestickGesturePolicy.ts`(+test): 수평 pan 의도 판정, 웹 wheel 의도
  분류(zoom / pan / page-scroll), wheel·pinch scale 범위 — 양 플랫폼 공유.
  (→ 2026-07-29 "캔들 차트 조작 정리" 작업에서 `page-scroll` 분기 제거,
  gesture lifecycle·wheel session 상태 머신 추가.)
- `CandlestickChartRenderer.tsx`: 공통 SVG renderer(모바일·웹 공용, 복제 없음).
- `CandlestickGestures.native.tsx`(RNGH pinch/pan/long-press) /
  `.web.tsx`(mouse drag/hover/ctrl+wheel). `CandlestickGestures.tsx`는 props
  계약 + gesture 없는 fallback이며 Metro가 플랫폼별로 해석한다.
- `CandlestickChart.tsx`는 viewport 상태·geometry·visible slice·컨트롤
  (`+`/`−`/`초기화`, 접근성 label)만 담당한다. (→ 2026-07-29 "캔들 차트 조작
  정리" 작업에서 확대·축소 버튼과 개수 문구를 제거하고 `최신` 버튼 하나만
  남겼다. 반응형 높이도 이때 추가.)
- 패키지: `npx expo install react-native-gesture-handler react-native-reanimated
react-native-worklets`, `babel.config.js`에 `react-native-worklets/plugin`,
  `App.tsx`에 `GestureHandlerRootView` 1회 wrapping.
  → **2026-07-29 정정**: reanimated/worklets는 실제로 쓰이지 않아 제거했다.
  현재는 gesture-handler + `GestureHandlerRootView`만 남았고 babel plugin도 없다.

**주의사항**

- **네이티브 재빌드 필요**: gesture-handler는 네이티브 모듈이라 기존 dev
  client로는 실행되지 않는다(`npx expo run:android` 또는 새 EAS dev build).
  Expo web은 추가 설정 없이 동작한다.
  (2026-07-29에 reanimated/worklets를 제거했으므로 네이티브 모듈은
  gesture-handler뿐이다.)
- 차트는 로드된 캔들 범위 안에서만 이동한다(무한 과거 로딩·cursor pagination·
  candle API 변경 없음). 확장 지점은 `CandlestickChart`가 받는 candle 배열이며
  viewport 계산과 slice는 이미 분리되어 있다.
- 실시간 payload는 여전히 `assetPriceSnapshotId: null`(timestamp로 정렬).
- DB migration 없음. 주문·체결·지정가·지갑·원장 불변.

**검증**

- backend typecheck/build/test 2048 pass, frontend typecheck/test 218 pass,
  `expo export` web·android 성공(웹 번들에만 DOM adapter 포함 확인).
- 모바일 실기기/에뮬레이터 제스처 수동 검증과 웹 브라우저 수동 검증은
  환경 부재로 NOT_RUN(순수 모듈 테스트 + 번들 검증으로 대체).

### 작업 단위: 실시간 fanout 경량화·표시 결함 보완 + 캔들 차트 viewport 인터랙션 (2026-07-25)

**목적**

직전 "암호화폐 시세 실시간성·표시 정밀도 개선" 작업에서 남은 결함 8건을 보완하고,
캔들 차트를 모바일 중심의 확대·축소·좌우 이동(viewport) 차트로 개선한다.
가상 트레이딩 앱 수준 유지: 거래소급 차트 엔진·무한 과거 로딩·지표 시스템 없음.

**A. 실시간 보완 변경 요약**

- (백엔드) 실시간 ticker 한 건마다 돌던 DB 조회 제거.
  `AssetTickerGateway`가 `buildSnapshotTickerMessage()`(구독 ack + 3초 poll 전용,
  기존 `buildTickerMessage` 개명)와 분리된 `buildRealtimeTickerMessageFromEvent()`로
  event + 캐시만으로 payload를 만든다.
  - `RealtimeAssetMetadataCacheService`(신규, realtime/): assetId→자산 identity,
    5분 TTL, unknown/inactive 30초 negative cache, DB 실패 시 마지막 값 유지.
    `displayPriceDecimals`는 읽기 시점마다 Binance tickSize 메모리 캐시에서 해석.
  - `AssetsService.convertRealtimePriceToKrw` 내부 2초 TTL USD/KRW selection
    캐시(가용/불가 결과 모두 캐시, 동시 miss 1회 조회 병합). REST 경로는 불변.
  - 실시간 event는 `assetPriceSnapshotId: null`로 나간다(저장 스냅샷을 주장하지
    않음). 정렬/dedup은 `priceCapturedAt`/`priceEffectiveAt` 기준. 3초 poller가
    같은 가격의 스냅샷 메시지를 한 번 더 보낼 수 있으나 프런트 수락 정책이 걸러낸다.
- (백엔드) ticker backpressure + 최신값 coalescing: 클라이언트 소켓 buffered
  bytes가 임계값(캔들과 동일 knob, 기본 1MB) 초과 시 자산별 최신 1건만 보관,
  100ms flush 타이머가 소켓이 비면 전송. 해제된 구독의 잔여 큐는 폐기.
- (프런트) 상세 화면 KRW fallback 결함 수정: `displayPricePolicy.ts`의
  `selectDisplayPriceKrw/State/Source` — 최신 ticker가 있으면 local price·KRW
  상태·priceSource를 한 세트로 사용, ticker KRW unavailable이면 과거 REST KRW를
  절대 조합하지 않음. 가격 소스 표기도 실제 표시 가격의 소스를 따라간다.
- (프런트) 목록 리렌더 격리: `mergeMarketAssetTickersCached`(자산별 identity
  캐시)로 틱이 온 행만 새 객체가 되어 `React.memo` 행이 그 행만 리렌더.
- (프런트) 시간 경과 stale: `isTickerStaleAt(state, nowMs)` + 10초 재판정
  (`useAssetTicker` interval, `MarketTickerStore` 타이머·`recomputeStaleness`).
  ticker가 끊겨도 60초 지나면 stale로 전환된다.
- (프런트) ticker의 `displayPriceDecimals`가 목록 행 병합에 반영된다.

**B. 캔들 차트 viewport 변경 요약**

- `frontend/src/components/charts/chartViewport.ts`(신규, 순수 모듈): offset/size
  viewport, 기본 최신 60개(모든 타임프레임 동일 밀도, 데이터가 적으면 오른쪽
  정렬 + 왼쪽 여백), pan/zoom 클램프(12~240개, 로드된 범위 내), 보이는 구간 +
  버퍼 4개만 렌더, y축은 보이는 캔들 기준, 우측 끝 고정 시 신규 캔들 follow,
  wheel/pinch/수평 의도 판정 등 gesture 수학 포함. `node --test` 25케이스.
- `CandlestickChart.tsx` 재작성: PanResponder 기반 —
  두 손가락 pinch 확대·축소(손가락 중점 anchor), 한 손가락 수평 드래그 pan,
  세로 드래그는 클레임하지 않아 부모 ScrollView가 스크롤, ~300ms 길게 누르면
  크로스헤어(이동 추적, 뗄 때 해제). 웹(react-native-web): 마우스 드래그 pan
  (동일 responder), non-passive DOM wheel 리스너로 커서 anchor 줌, hover
  크로스헤어. 현재가 라인은 최신 캔들이 보일 때만. 타임프레임 전환 시
  `viewportResetKey`(assetId:interval)로 최신 60개로 초기화.
- 기존 `candlestickLayout.ts`(+test)는 viewport 모듈이 대체하여 삭제
  (오른쪽 정렬·밀도 정책은 chartViewport 테스트가 커버).

**주의사항**

- 실시간 payload 계약 변화: `assetPriceSnapshotId`가 실시간 event에서 항상 null.
  스냅샷 기반 메시지(구독 ack·poll)는 기존 그대로. 클라이언트는 timestamp로 정렬.
- gateway 생성자에 `RealtimeAssetMetadataCacheService`가 필수 param으로 추가됨
  (spec/스크립트에서 직접 생성 시 mock 필요 — candle-release-fixture-smoke 포함 수정).
- 차트는 로드된 캔들 범위 안에서만 이동한다. 과거 무한 로딩은 의도적으로 제외.
- DB migration 없음. 주문·체결·지정가·지갑·원장 불변.

**검증**

- backend: typecheck/build/test 2045 pass (신규: metadata cache 8, FX 캐시 3,
  gateway 이벤트 빌더·backpressure 15, 기타).
- frontend: typecheck/test 168 pass (신규: displayPricePolicy 5, 정책 stale 2,
  store stale 1, merge decimals·identity 4, chartViewport 25), expo export
  android/web 성공.
- 실기기 pinch/long-press 제스처는 에뮬레이터 부재로 미실행(NOT_RUN) — gesture
  수학은 순수 모듈 테스트로 검증, 컴포넌트는 typecheck + 번들로 확인.

### 작업 단위: 암호화폐 시세 실시간성·표시 정밀도 개선 (2026-07-25)

**목적**

거래소(Binance) 화면과 앱 화면의 가격 차이를 줄인다. 세 가지 원인을 해결한다.

1. 시장 목록 화면(MarketScreen)이 REST 조회 시점 가격만 표시하고 실시간 ticker를 구독하지 않음.
2. live candle 모드에서 Binance `@ticker`가 DB 저장(종목별 5초 throttle)을 거쳐
   gateway의 3초 DB polling으로만 앱에 도달 → 최대 수초 지연.
3. 프런트엔드가 모든 USD 가격을 소수점 2자리로 반올림 → XRP/TRX/DOGE 등 저가 코인의
   표시값이 거래소와 달라짐.

**가격 기준(고정)**

- `Binance Spot USDT 마켓 최근 체결가` = `24hrTicker` 이벤트의 `c`.
- `b`(최우선 매수호가)/`a`(최우선 매도호가)는 이벤트에 포함되지만 화면에 쓰지 않는다.
- Futures / Mark Price / Index Price / bid·ask 중간값 / 타 거래소·평균가는 사용하지 않는다.
- 신규 stream(`@trade`, `@aggTrade`, `@bookTicker`) 없음. `@ticker`만 사용.
- USDT는 MVP 정책상 USD 등가로 취급한다(`CurrencyCode.USDT` 없음).

**변경 요약**

- 백엔드
  - `LiveCandleStreamSupervisorService.handleBinanceTickerFrame`이 ticker 수신 즉시
    공용 `ProviderPricePubSubService`로 fanout하고, DB snapshot 저장은 **별개의**
    background 작업으로 수행. DB 저장 실패는 fanout을 막지 않고 provider health의
    `lastErrorCode`에 기록된다. 기존 종목별 snapshot throttle
    (`BINANCE_WS_SNAPSHOT_THROTTLE_MS`, 기본 5000)과 dedup은 그대로다.
  - `AssetTickerGateway`가 실시간 이벤트의 KRW 환산을 스냅샷 값 재사용 대신
    `AssetsService.convertRealtimePriceToKrw`로 재계산한다. FX가 없거나 stale이면
    local price는 유지하고 `priceKrwState=unavailable`로 보낸다.
  - `BinanceSymbolMetadataService`(신규)가 공개 `GET /api/v3/exchangeInfo`의
    `PRICE_FILTER.tickSize`에서 종목별 표시 자릿수를 뽑아 메모리 캐시(6h TTL,
    백그라운드 갱신, 실패 시 마지막 성공값 유지)로 제공한다. 캐시가 없으면
    `binance-fixed-asset-universe.ts`의 검토된 상수를 fallback으로 쓴다.
  - 자산 목록/상세/`:assetId/price` 응답과 `asset_ticker` WebSocket payload에
    `displayPriceDecimals`(additive, nullable) 추가. `/api/v1` 유지.
- 프런트엔드
  - `useMarketTickers` + `MarketTickerStore`가 현재 로드된 assetId를 **기존 공용
    소켓**(`getRealtimeSocketManager`, `/api/v1/ws`, `asset_ticker` 채널)에 구독한다.
    종목별 새 연결 없음, 신규 채널 없음.
  - `mergeMarketAssetTicker`가 REST baseline 위에 실시간 가격만 overlay한다.
  - `MarketAssetRow`(React.memo)로 행 분리 → 틱이 온 종목만 리렌더.
  - `assetTickerPolicy`가 목록/상세 공통 수락 규칙(스냅샷 중복, timestamp 역행,
    timestamp 없는 이벤트, unavailable, stale)을 담당한다.
  - `formatAssetPrice(value, currencyCode, displayPriceDecimals)`가 자산 **단가** 표시를
    담당한다. 지갑 잔액·주문 총액·수수료는 기존 `formatMoney`/`formatCurrency`
    (USD 2자리) 정책 그대로다.

**주의사항 / 다음 사람이 알아야 할 것**

- DB migration 없음. 스키마 변경 없음. 주문·체결·지정가 matcher·지갑·포지션·원장
  계산은 건드리지 않았다. 화면 표시 최신성 개선일 뿐이며, 주문 체결 가격은 여전히
  서버 quote/execute가 최종 결정한다.
- 일반 ticker 모드와 live candle 모드는 상호 배타적이다.
  `BinanceWebSocketStreamingService.start()`가 live candle Binance 모드에서 스스로
  `state=disabled`가 되므로 같은 ticker가 두 번 fanout되지 않는다. 모드 전환 후에는
  backend를 재시작해야 한다.
- 고정 universe의 `priceTickSize`/`displayPriceDecimals` 상수는 fallback이다. 실제
  값은 런타임에 exchangeInfo에서 갱신되고, `pnpm smoke:binance-fixed-universe`가
  상수와 실제 tickSize 일치를 검증한다(현재 10/10 일치).
- 자릿수를 프런트엔드에 하드코딩하지 말 것. 백엔드 `displayPriceDecimals`만 쓴다.

**운영 환경변수 / 실행 명령**

```env
# 일반 ticker 모드
BINANCE_WEBSOCKET_STREAMING_ENABLED=true
CANDLE_LIVE_STREAMING_ENABLED=false
CANDLE_LIVE_BINANCE_ENABLED=false
BINANCE_WS_SNAPSHOT_THROTTLE_MS=5000

# live candle 모드(ticker 즉시 fanout + kline)
CANDLE_LIVE_STREAMING_ENABLED=true
CANDLE_LIVE_BINANCE_ENABLED=true
BINANCE_WS_SNAPSHOT_THROTTLE_MS=5000
```

```bash
cd backend && pnpm install && pnpm exec prisma generate
pnpm exec prisma migrate status      # 새 migration 없음
pnpm run typecheck && pnpm run build && pnpm test
BINANCE_MARKET_DATA_SMOKE=1 pnpm smoke:binance-fixed-universe   # 실제 provider, opt-in

cd frontend && npm run typecheck && npm test
```

---

## 2. 최신 작업 시간순 기록

### 2026-10-05 — UI 문구·간격·선택색·조회 UX + Wallet 자산추이·Keyboard·계정 선택

Market/Wallet header 이후 간격 28→12px와 section rhythm, Settings compact Secondary
Switch, active tabs/조회 action/sort 색상을 정리했다. Record 요약·Ranking metadata·
General funding UI를 제거하고 Friends 검색과 ModeSelection 정상 presentation을 단순화했다.
Wallet은 기존 Home trend/equity를 lazy account scope로 재사용하고 expanded refresh를 포함한다.
Order/FX는 OS resize/padding + focused field/CTA 실측 scroll을 적용했다.
금융/계정/서버/API 정책은 유지한다. check(119 files)/typecheck/export/diff와 Web 회귀 PASS,
Android/iOS NOT_RUN·실제 Native keyboard NOT_VERIFIED. 상세 변경·재현·후속은 위 작업 단위 참조.
시작/종료 HEAD `7664eb655ec9754c2ef9df231934b01d4bf6aebd`, 미커밋.

### 2026-08-18 — 일반계정 KRW↔USD FX 공통 코어 활성화 (GENERAL-ACCOUNT-FX-V1)

- 시작 SHA `4b048f8783a9596024093d2e72d75d1d0aa6f26d`(`git fetch --prune`
  후 HEAD = origin/main, clean). 기존 account-scoped `/api/v1` FX,
  `FxService`, `WalletFxScreen`을 재사용했고 general 전용 service/API/UI는
  만들지 않았다. active general은 KRW↔USD quote/execute, suspended/
  closed는 read/committed replay만 허용한다. season status/기간/participant/
  excluded/`Season.fxFeeRate`는 약화하지 않았다.
- DDL-only migration으로 ExchangeTransaction/FxExecuteRequest participant를
  nullable화했다. season writer는 participant+account, general writer는
  participant null+account를 기록하며 기존 season row DML은 없다.
  `GENERAL_FX_FEE_RATE`(기본 `0.001000`, startup strict validation)는
  `Season.fxFeeRate`/`GENERAL_TRADE_FEE_RATE`와 독립이다. fee는 durable
  quote `quotedFeeRate`에 pin하고 환율만 execute-time fresh provider로 30bps
  안에서 재가격한다. null/부적합 pinned fee는 `QUOTE_MISMATCH`다.
- season v1 quote/execute hash 고정 vector를 보존하고 general에만
  user+account v2 hash를 추가했다. 멱등성은 `(tradingAccountId,
idempotencyKey)`이며 committed replay first, legacy null fallback은 season
  user+participant로만 제한한다.
- source 지갑은 available balance로 차감해 order cash reservation을 보호한다.
  general execute는 account `FOR UPDATE` 후 DB clock을 쓰고 request/exchange/
  두 wallet/두 ledger/stored response/`exchange_executed` ordinary TWR snapshot을
  한 transaction에 쓴다. FX는 external funding이 아니며 season participant/
  ranking/settlement를 변경하지 않는다.
- runtime과 SELECT-only `audit-general`에 general FX participant/account/user,
  request↔exchange, quote owner/pinned fee, exchange↔ledger↔wallet scope를 추가했다.
  손상 fixture가 각 finding/exit 1, 원복 후 findings 0/exit 0을 검증하며
  audit는 자동 복구하지 않는다. final review에서 numeric 고정 scale를
  단순 `scale()`로 보면 정상 0.001을 오탐하는 결함을 발견해
  값을 6자리로 round한 결과와 비교하도록 수정했다. 같은 재검색에서 남아
  있던 과거 FX 차단 문구가 현재 상태처럼 읽히는 부분도 역사와 현재를
  구분하도록 정정했다.
- frontend active general `canExchange=true`, 기존 account binding/scopeEpoch/
  stale response/cache invalidation을 유지했고 환전 문구·줄바꿈을 갱신했다.
  CI는 기존 `core-account-db-integration` job에
  `GENERAL_FX_DB_INTEGRATION=1` + spec 경로를 모두 넣어 skip될 수 없다.
- 검증: Prisma format/validate/generate, account/production ESLint, typecheck,
  build PASS; backend 185 suites/2,592 tests PASS, env opt-in 36 suites/40 tests
  SKIP; E2E는 작업 중 126/126 PASS(최종 재실행은 sandbox listen
  EPERM으로 126건 모두 assertion 전 실패); season FX PostgreSQL 1/1;
  frontend check 38/38 + web export PASS. general FX/audit PostgreSQL는 초기
  구현에서 각 1/1 PASS와 audit
  `No findings`를 확인했다. 최종 review로 추가한 concurrency/user/null-fee/
  closed/wallet·invalid-account/pinned-fee/ledger assertion의 재실행은 managed
  sandbox의 내부 DB prepare/tsx IPC EPERM으로 assertion 실행 전 막혔다.
  같은 제한으로 final migrate status/diff·audit clean-run은 재확인하지
  못했으며 fresh PostgreSQL CI 필수 job에서 실행된다.
- 제외: 주문 자동환전, 실제 은행/외환 주문, FX 지정가/예약/
  partial/order book, 추가 통화/USDT, 계정 간 이동, general ranking/
  reward, 실제 광고 provider, queue/event bus/분산락, `/api/v2`.

### 2026-08-18 — 일반계정 매매 릴리스 하드닝 (GENERAL-TRADING-RELEASE-HARDENING-V1)

- 시작 SHA `1039eb6218971c545ebbc6821715eea70c5dc2fa`(parent `3be4b1e...`,
  fetch 후 HEAD = origin/main, clean). 직전 general 거래 구현을 재설계하지 않고 CI,
  read-only 운영 audit, market fee 결정론, 문서 정합성만 보완했다.
- 기존 `core-account-db-integration` job에
  `GENERAL_TRADING_DB_INTEGRATION=1`, general trading lifecycle spec, general trading
  audit corruption spec을 추가했다. job-level env + 명시적 spec 경로이므로 둘 다 실제
  실행되며, serial/fresh PostgreSQL 구조와 기존 migration drift gate를 재사용한다.
  별도 CI job은 없다.
- `audit-general`이 general Order/Position/Quote participant/account scope, durable
  quote, Position reservation bounds/duplicate account+asset, submitted/terminal
  full-fill-only sell reservation evidence, Position 예약합을 finding code와 row detail로
  보고한다. test가 participant pollution 3종, order/quote account mismatch, sell
  reservation pollution/mismatch를 직접 주입해 exit 1을 확인하고, 원복 후 findings 0 /
  exit 0을 확인했다. production audit은 계속 SELECT-only이며 repair 기능이 없다.
- general MARKET durable quote는 기본/설정 fee(`GENERAL_TRADE_FEE_RATE`, 기본
  `0.001000`)를 `quotedFeeRate`에 pin한다. quote 뒤 env를 0.002로 바꿔도 실제
  order/ledger/응답은 0.001을 쓰며 provider price는 execute-time reprice한다. 구버전
  null-fee quote는 409 `QUOTE_MISMATCH` 재견적이다. season MARKET은 계속
  `Season.tradeFeeRate`, limit은 기존 pinned reservation fee를 사용한다.
- 수정 CI 두 spec은 2/2 통과했고, fresh 임시 PostgreSQL에 51 migrations 적용 후
  전체 core-account CI 명령 14 suites/14 tests 통과했다(기존 데이터가 있는 개발 DB의
  최초 13/14 결과는 migration-backfill suite의 global general-count precondition 때문).
  account scope/replay 2/2, matcher 1/1, reservation 1/1, backend unit 2568 pass/39
  skip, E2E 126/126도 확인했다. Prisma/account lint/production ESLint/typecheck/build와
  migration status/drift도 통과했고, frontend check 38/38 및 export:web도 통과했다.
  실제 audit CLI는 새 count 전체 0과 `No findings`였다.
- 최종 review에서 장외 KRX 통합 fixture가 `tsx -e` module 격리 때문에 TWR 쪽
  test-only override를 보지 못하는 문제를 발견했다. order의 provider snapshot 사용을
  assertion으로 고정하고 valuation에 동일 가격 test fallback만 추가해 결정론화했다.
  제품 market/season 정책은 바꾸지 않았다. general FX/자동환전, 광고 provider,
  general ranking/reward, 실제 주문, partial fill/order book은 계속 제외한다.

### 2026-08-18 — 일반계정 시장가·지정가 거래 공통 코어 활성화

- 기준 `3be4b1e68b80bd3ff178bdec567dec012bc00213`(fetch한 `origin/main`, 시작
  working tree clean). 별도 general 주문 API/서비스/matcher 없이 기존 account-scoped
  `/api/v1` 주문 코어를 nullable season/participant와 확정 fee를 가진
  `TradingContext`로 일반화했다. season gate와 `Season.tradeFeeRate`는 유지하고,
  general은 season과 독립된 active account/foundation/wallet integrity 및 단일
  `GENERAL_TRADE_FEE_RATE`(기본 0.001000)를 사용한다.
- DDL-only migration으로 Order/Position participant를 nullable화하고 sell-side
  cash가 아닌 quantity reservation, quote net amount, candle high evidence를
  additive하게 추가했다. season row는 participant/account 일치, general row는
  account 필수/participant null을 모든 writer와 reader에서 fail-closed 검증한다.
- 시장가 buy/sell, 지정가 buy/sell quote/create, cash·position reservation,
  matcher fill, active/suspended/closed cancel/release, account-scoped list/detail/
  positions, durable quote·execute repricing·market/provider policy·idempotent replay를
  동일 코어로 제공한다. general matcher는 season/participant를 요구하지 않고
  inactive account fill을 skip한다.
- general fill은 account `FOR UPDATE` + post-lock DB clock으로 snapshot ordering을
  직렬화하고, null participant의 `order_executed` ordinary TWR snapshot을 남긴다.
  거래·수수료는 external funding이 아니며 ranking/participant/settlement를 전혀
  갱신하지 않는다. season의 기존 snapshot/ranking 동작은 mode guard 안에 유지했다.
- frontend active general capability를 trade/quote/cancel 가능, exchange 불가로
  열었다. 기존 OrderScreen/accountId endpoint와 scopeEpoch stale-response 방어를
  재사용하고 limit sell/예약·주문기록 UI 및 당시의
  “매매 가능, 환전 준비 중” 문구를 반영했다. 후속 FX 작업이
  환전 문구와 capability를 갱신했다. 최종 read-path review에서 seasonId 전용이던 Record 주문 route를
  발견해 General Home의 고정 accountId 진입도 처리하도록 일반화했다.
- Prisma format/validate/generate/status(51 migrations up to date), backend lint/
  typecheck/build, unit 2568 passed, E2E 126/126, general/account-scope/replay/matcher/
  reservation PostgreSQL suites, frontend check 38/38 test files, export:web,
  diff check가 통과했다. general PostgreSQL suite에는 KRW wallet + KRX 국내주식
  시장가 buy와 participant/account/quote/wallet 오염 fail-closed 주입도 포함했다.
  로컬 개발 DB의 최초 적용 전 fingerprint는 캡처하지 못했지만, 별도 임시
  PostgreSQL database를 직전 50 migrations 상태로 만들고 대표 season
  Order/Position을 seed한 뒤 새 migration을 실제 적용해 count/ID/participant·account/
  수량/금액/상태/timestamp fingerprint 불변을 확인했다. migration no-DML contract와
  기존 season PostgreSQL/E2E 회귀도 함께 통과했다.
- 최종 review에서 general account lock을 `FOR SHARE`에서 `FOR UPDATE`로 강화하고
  post-lock DB timestamp, 최종 writer account 조건을 보완했다. general FX/자동환전,
  실제 광고 provider, general ranking/reward, 실제 거래소 주문, partial fill/order
  book은 계속 범위 밖이다.

### 2026-08-10 — 투자 모드 선택 진입 + 일반계정 접근 완성 (작업 13)

- **새 로그인이 더 이상 계정을 대신 골라주지 않는다.** "계정 있음 → 즉시 Home"
  - "fallback이 active season 우선"의 합성으로, 시즌계정만 가진 사용자는 항상
    시즌 Home에 떨어졌고 일반 투자로 가는 문이 없었다. 이제 새 로그인은 무조건
    `ModeSelection`(일반 투자 / 시즌 투자 선택 화면)에 착지하고, 저장된 선택은
    읽지도 않는다. 세션 복구만 — 저장 계정이 여전히 소유 목록에 있을 때 — Home
    직행이 가능하다.
- **general account가 없어도 일반 투자가 항상 선택지다.** ModeSelection·
  AccountSwitcher 시트("일반 투자 시작하기" action row)·AccountSetupPanel 세
  곳이 하나의 훅(`useOpenGeneralAccount`)으로 기존 idempotent
  `POST /trading-accounts/general`을 쓴다: press에서만 POST → 목록 refetch
  await → **서버가 돌려준 id** 선택 → 그 다음 네비게이션. 신규 endpoint 없음,
  GET side effect 없음, mount 생성 없음.
- **SeasonJoin 성공이 새 시즌 계정을 선택한다.** 종전에는 stored 선택이 이겨서
  참가 직후 일반 Home이 그려질 수 있었다. `SEASON_ALREADY_JOINED`도 동일하게
  그 시즌 계정을 선택하고 Home으로 간다.
- **Splash의 목록 조회 실패가 재시도 화면이 됐다** — 로그인으로 내쫓지도,
  "계정 없음"으로 오판하지도 않는다.
- frontend 전용 (backend 0줄, migration 없음). frontend
  lint(+`src/screens/entry` scope)/typecheck/**510** tests/export:web 통과;
  backend 게이트·2551 unit·e2e 126/126 재확인. 기준 `bce0c52c`의 hosted CI는
  6 job 전부 성공 상태였고, push 자격증명이 이 환경에 없으면 새 커밋의 hosted
  CI는 push 이후 확인해야 한다.

### 2026-08-05 (2차) — 릴리스 E2E 복구 + 계정 전환 stale 응답·무결성 fail-closed 보완 (작업 11 보완)

- **Release-critical E2E가 실패하던 이유는 제품이 아니라 테스트였다.**
  `ConfigModule`이 `.env`를 `process.env`로 복사하고 readiness가 요청마다 그걸
  다시 읽는다 — 그래서 로컬에서는 `redis: 'ok'`, `.env`도 Redis도 없는 CI에서는
  `disabled`. 테스트가 한 사람의 `.env`를 계약으로 굳히고 있었다. suite가 읽는
  환경값을 전부 고정하고 `finally`에서 복구하게 고쳤고, **backend 제품 코드는
  0줄 바꾸지 않았다.** canonical job에 Redis service도 추가하지 않았다 —
  Redis는 선택적 의존성이고, 설정 없음(`disabled`, `ready` 가능)과 설정했는데
  연결 실패(`unavailable`, 절대 `ready` 아님)는 다른 상태다. 122 → **126/126**.
- **계정 A의 FX 응답이 계정 B 화면에 반영될 수 있었다.** mutation 콜백은 응답
  시점의 최신 render를 읽으므로, 전환 후 도착한 A의 quote·오류·성공 모달이 B에
  그려지고 **B의 캐시가 무효화**됐다. 계정을 mutation variables로 옮기고
  `{accountId, scopeEpoch}` scope로 게이트했다. epoch가 A→B→A를 구별한다.
  캐시 무효화만은 게이트하지 않되 **행위 계정** 기준으로 한다 — A의 돈은 실제로
  움직였다.
- **하위 금융 query의 구조적 오류가 일반 부분 실패로 숨겨졌다.** 지갑 query의
  scope mismatch는 "잠깐 안 됨"이 아니라 "서버가 답하기를 거부했다"인데, 자신만만한
  총 자산 옆 회색 박스로 그려졌다. 순수 helper 하나로 화면 전체를 fail-closed
  시킨다(일시적 오류는 기존 section 알림 유지, 재시도는 실패한 query만).
  순위가 "-", 보유가 "없음", 잔액이 0으로 대체되지 않는다.
- **밤새 만료된 토큰으로 cold start 하면 세션 teardown이 아예 실행되지 않았다.**
  handler 등록 전 알림이 유실됐다. pending을 보존해 정확히 한 번 전달한다.
  teardown 순서도 고정했다: **캐시(첫 await 이전) → 토큰·storage → navigation
  (마지막, `finally`)**.
- **RecordOrderList의 재시도 버튼이 비활성 query를 재시도했다** — 장식이었다.
  계정 목록 조회 실패와 season account 부재를 나누고, 전자는 `refetchAccounts()`,
  후자는 빈 주문 목록으로 표현하지 않는다.
- **frontend에 범위 한정 lint gate를 넣었고, 그게 즉시 살아 있는 버그를 잡았다.**
  `OrderScreen`의 useMemo가 자기 아래에 선언된 `const asset`을 읽고 있었다 —
  견적이 성공하는 순간 TDZ `ReferenceError`로 주문 화면이 죽는다. 위반을 주입해
  게이트가 exit 1로 닫히는 것도 확인했다.
- **긴 한국어 종목명이 금액 column을 화면 밖으로 밀어낼 수 있었다**
  (RecordOrderList 행). 이름/금액 column을 분리했다.
- 이 환경에는 PostgreSQL·Redis가 없어 DB 통합 suite는 돌리지 못했다. 다만
  `backend/src`·`backend/prisma`를 한 글자도 바꾸지 않았으므로 drift는 구조적으로
  불가능하다.

### 2026-08-05 — 가상 트레이딩 계정 UX 완성 + 릴리스 하드닝 (작업 9 잔여 + 작업 10 보완)

- **앱 진입이 더 이상 시즌을 묻지 않는다.** 소유 계정 목록으로 라우팅한다. 일반
  계정만 가진 사용자가 시즌이 없다는 이유로 시즌 화면에 갇히던 경로가 사라졌다.
  목록 조회 실패는 "계정 없음"이 아니다 — 그렇게 취급하면 사용자가 계정을 하나
  더 만든다.
- **계정이 없는 사용자에게 출구가 생겼다.** `POST /trading-accounts/general`을
  누르는 화면. 명시적 press에서만 호출한다 — 개설은 자본을 지급하고 원장을 쓴다.
- **시즌 홈이 선택 계정을 읽는다.** legacy `/home`(현재 시즌 participant를
  서버가 스스로 찾는다)을 걷어내고, 계정 scope 조회 + `seasonId`를 명시한 랭킹
  으로 다시 만들었다. 정산된 시즌 계정을 골라도 이번 시즌 숫자가 그 이름 아래
  찍히지 않는다.
- **계정 목록 캐시를 사용자별로 분리했다.** 로그인 직후 가장 먼저 읽는 항목이라
  clear 타이밍에 의존하는 격리는 충분하지 않았다.
- **legacy 호출 회귀 가드를 넣었고, 위반을 주입해 실패하는 것을 확인했다.**
- **migration drift가 실제로 있었다.** `migrate diff --exit-code`가 2였고, 그
  명령을 쓰는 기존 CI job은 오늘 main에서 실패 상태였다(hosted CI가 한 번도
  돌지 않아 드러나지 않았다). index 이름 3개를 `map:`으로 고정해 0으로 만들었다.
  migration은 추가하지 않았다 — DB가 아니라 schema 선언이 틀렸다.
- **CI에 core account DB integration과 canonical e2e job을 추가했다.** 계정 계층
  lint 게이트와 frontend web export도 추가. canonical 환경과 명령은
  `backend/docs/release-verification.md`에 하나로 고정했다.
- 여전히 push 자격증명이 없다. origin/main은 `0a837c8c` 그대로이고 로컬이 2 커밋
  앞서 있다.

### 2026-08-04 — 프런트엔드 계정 scope 완성 + 릴리스 하드닝 (작업 9 보완 + 작업 10)

- **주문 화면이 "선택된 계정"을 다시 읽지 않는다.** `Order` route에 `accountId`를
  필수로 넣고, 진입 시점의 그 값만 쓴다. 다른 탭에서 계정을 바꾸면 선택이 조용히
  달라지는데, 제출 시점에 그걸 읽으면 시즌 계정으로 받은 견적이 일반 계정 create로
  나간다. 선택이 벗어나면 견적·idempotency key·입력·성공 상태를 버리고 화면을 막은
  뒤 재진입을 안내한다 — 자동으로 새 계정을 따라가지 않는다.
- **거래 가능 여부가 전역 시즌이 아니라 그 계정에서 나온다.** AssetDetail·Order가
  `getCurrentSeason()` 대신 선택 계정의 capability(그 계정의 `season.seasonStatus`
  포함)를 본다. 앱에 활성 시즌이 있는 것과, 지금 보고 있는 계정이 거래 가능한
  것은 다른 질문이다.
- **fallback이 죽은 시즌을 살아있는 일반계정보다 우선하던 결함.**
  `isParticipatingSeasonAccount`가 계정 status만 보고 season status를 보지 않아서,
  정산 대기(`ended`)나 종료 처리 실패로 active로 남은 `settled` 계정이 이겼다.
  사용자는 거래도 못 하는 얼어붙은 순위에 착지하고, 정작 쓸 수 있는 계정은 한 탭
  건너에 있었다.
- **로그아웃이 다른 사용자의 금융 캐시를 남기고 있었다.** 기존 구현은
  `['tradingAccount']`·`['me']`만 지웠고 `['wallet']`·`['positions']`·
  `['portfolio']`·`['order']`·`['home','dashboard']`·`['record']`·`['ranking']`이
  살아남았다. 이제 `queryClient.clear()`로 전부 지운다. 열거식 allowlist는 다음에
  키가 하나 늘 때 조용히 불완전해진다. invalidate가 아니라 remove인 이유는
  invalidate된 항목이 refetch 중에도 읽히고, 그 창이 정확히 다음 사용자의 첫
  렌더이기 때문이다. refresh token 실패도 같은 정리를 하도록 연결했다.
- **로그인 직후 계정 목록이 뜨지 않던 문제.** Provider의 계정 query는
  `enabled: !!userId`인데 `me`가 로그인 전 401에 머물러 있었다. 로그인 응답의
  user를 `me`에 seed하고 목록을 invalidate한다.
- **e2e 4건 실패 → 0건, 그리고 환경변수 없이 통과.** 62건을 401로 만들던
  `JWT_ACCESS_SECRET` 의존이 원인이었다(테스트는 하드코딩 secret으로 서명,
  앱은 `.env` 값으로 검증). 앱의 ConfigService에서 실제 secret을 읽어 서명하도록
  공통 원인을 고쳤다. 나머지는 obsolete fixture 3건(예약금 컬럼 이전 wallet,
  작업 8 set preflight 미mock, 생기기 전의 cancel route)과 개발 머신의
  `.env.local` 스케줄러 설정에 의존하던 readiness 1건.
- **audit 도구가 "0 findings"라고 말할 자격.** 6개 도구 dry-run은 모두 0이었지만
  빈 DB 위였다. coverage가 없던 두 도구에 손상 주입 테스트를 추가했다 — 탐지,
  dry-run 무기입, 추론 가능한 행만 복구, 추론 불가 행은 보고만, 재실행 멱등,
  non-null mismatch는 절대 덮어쓰지 않음, audit은 read-only.
- backend 제품 코드 변경 0줄, migration 0건. frontend 414 tests(기준 338).

### 2026-08-04 — SeasonRanking·정산 무결성 잔여 결함 보완 + 프런트엔드 계정 전환 (작업 8 보완 + 작업 9)

- **정산이 손상된 입력으로 final ranking을 만들지 않는다.** 정산의 두 valuation
  경로(live equity history, daily snapshot fallback)가 이제 랭킹 job과 같은
  participant→account map으로 입력 scope를 검증한다. 손상된 행만 빼고 계산하지
  않는다 — 빠진 equity 저점은 MDD를 낮추고(tie-break #2), 빠진 snapshot은 그 아래
  순위를 전부 한 칸씩 올린다. scope 오류는 재시도로 고칠 수 없으므로 503
  `FINAL_VALUATION_FAILED`로 뭉개지 않고 구조화 코드로 통과시킨다.
- **재사용된 final ranking이 확정 결과의 기준이 되었다.** 이전에는 rank·tier만
  맞춰서 participant가 마지막 live refresh의 금액·수익률·MDD·체결수를 들고
  settled 되었다 — 리더보드와 내 기록 카드가 서로 다른 "확정" 숫자를 보여줬다.
  이제 6개 값을 ranking row에서 쓰고, settled 직전에 DB에서 다시 읽어 대조하며,
  불일치는 전체 rollback이다. 집합 정합성(중복·누락)도 개수 비교가 아니라
  실제 집합으로 검사한다.
- **routine refresh가 손상 랭킹을 지워 숨기지 않는다.** delete-then-recreate
  정책이 null·mismatch 행을 5분마다 세탁해서 repair 스크립트가 고칠 것이 없다고
  보고하고 있었다. 이제 삭제 전에 기존 set을 검증하고, 손상 시 delete·create·
  currentRank 갱신 중 어느 것도 실행하지 않는다.
- **pagination 밖의 손상이 감지된다.** 100행 중 87위가 null scope여도 1페이지는
  200이었고 top10은 10행만 보고 손상된 set 기준으로 percentile을 냈다. 이제
  `(seasonId, rankType, rankingDate, capturedAt)` set 전체를 scope 컬럼만으로
  preflight한다. 공개 WHERE를 적용하지 않는다 — 숨겨진 행의 손상도 손상이고
  그 주변 순위는 이 응답이 게시하는 순위다.
- **settled 시즌이 새 final ranking을 받지 않는다.** settled + 부재/일부는
  `FINAL_RESULTS_INTEGRITY`다. 이미 게시된 리더보드를 현재 지갑·가격으로 다시
  계산한 다른 리더보드로 조용히 갈아끼우지 않는다.
- **excluded/registered participant의 계정 종료도 검사한다.** final tier job이
  final ranking 행만 순회해서, excluded participant가 active 계정을 그대로 들고
  있는 settled 시즌을 통과시켰다. 이제 seasonId 기준 1회 조회로 전원을 본다.
  이 job은 계정을 닫지 않는다 — 종료는 정산과 원자적이어야 한다.
- **프런트엔드 계정 전환(작업 9).** 기존 스택(Expo·react-query·AsyncStorage)에
  얹은 작은 context 하나가 단일 source of truth다. 신규 상태 라이브러리 없음,
  기존 API 주소 변경 없음. 모든 금융 query key에 accountId가 직접 들어가고
  (mode만 넣으면 시즌이 다른 두 계정이 캐시를 공유한다), key가 바뀌는 구조 덕에
  느린 이전 응답이 새 계정 화면을 덮어쓸 경로가 없다. 선택값은 userId로 격리하고
  로그아웃 시 캐시를 invalidate가 아니라 remove한다. general/season 수익률 의미를
  응답의 `returnRateMethod`로 구분하고, 성과 unavailable을 0%로 위장하지 않으며,
  구조적 무결성 500을 빈 포트폴리오로 숨기지 않는다.
- **검증.** backend 2550 unit(+38) 통과, PG 통합 8구간 통과, frontend 338(+48)
  통과 + production build 통과. e2e 63건 실패는 기준 커밋 worktree에서 같은
  명령으로 재현했고 실패 테스트 이름 집합이 완전히 동일하다(신규 실패 0건).
- **migration 없음.**

### 2026-08-04 — 일반계정 동시성 보완 + SeasonRanking TradingAccount scope 전환 (작업 6·7 잔여 + 작업 8)

- **일반계정 조회 read 비일관성 수정.** 한 응답을 만드는 6개 read(성과
  snapshot·외부자금 원장·KRW/USD 지갑·Position·가격·환율)가 각각 별도 암묵
  트랜잭션이었다. 요청 도중 광고 지급이 커밋되면 "지갑은 지급 후, 외부자금
  합계는 지급 전"인 조합이 가능했고 TWR이 그 차액 전부를 투자수익으로
  계산했다 — 광고를 보면 수익률이 오르는 것처럼 보였다. 일반계정 경로만
  `RepeatableRead` 트랜잭션 하나로 감싸고 그 안에서 account를 다시 읽는다.
  GET은 여전히 lock도 write도 외부 호출도 하지 않는다.
- **일반 daily snapshot과 광고 지급 직렬화.** daily job이 계정별 트랜잭션
  시작 직후 지급과 동일한 `trading_accounts ... FOR UPDATE`를 잡고, 잠금 후 DB
  값으로 mode·status·integrity를 재검사한다. 이제 가능한 결과는
  "daily 선점 → 지급 전 상태 기록" 또는 "지급 선점 → 지급 후 상태 기록" 둘
  뿐이며, 혼합 상태가 영구 기록으로 남지 않는다. `capturedAt`은 lock 이후
  계정마다 결정하고 두 행이 공유한다.
- **closed 경쟁 차단.** 목록 조회 후 closed된 계정은 잠금 시점 재검사에서
  걸러져 daily·scheduled equity 어느 것도 만들어지지 않고
  `excludedClosed`/`skippedClosedDuringRun`으로 보고된다.
- **history 전체 무결성.** 이전에는 최신 상태만 검사하고 과거 행은 그대로
  직렬화해서, 손상된 컬럼이 `"investmentPnlKrw": null`로 200에 실리고 짝 잃은
  `after` 경계가 차트에서 거래 수익과 구분되지 않는 수직 상승으로 그려졌다.
  이제 반환할 모든 행의 scope·성과 컬럼·PnL 항등식·returnRate↔factor·origin·
  boundary pair를 검증하고, claim 대조는 요청당 1회 batch 조회다.
- **keyed replay payload 엄격 검증.** `{}`나 `{data:{}}`가 모든 필드 비교를
  공허하게 통과해 증거 없는 지급을 성공으로 replay하던 문제를 막았다.
- **SeasonRanking TradingAccount scope 전환(작업 8).** nullable
  `tradingAccountId` + FK + account unique + index를 additive migration으로
  추가하고 기존 행을 비파괴 backfill했다. 모든 writer가 dual-write하고, 모든
  reader가 fail-closed로 검증하고, 랭킹 계산 입력(snapshot·order)의 scope
  손상은 조용한 제외가 아니라 job 전체 실패다 — 제외는 MDD와 fill count를
  낮춰 손상된 계정을 위로 올리기 때문이다.
- **랭킹 갱신 vs 정산 경쟁 차단.** 세 writer가 모두 같은 `seasons` row
  `FOR UPDATE`로 직렬화된다. in-memory Set은 두 instance 사이에서는 아무것도
  보장하지 못했고, settled season의 확정 결과를 live refresh가 지우고 다시 쓸
  수 있었다.
- **정산 시 시즌 계정 종료.** final ranking·participant 결과·상태 전환·
  **모든** 연결 season account closed·`Season.status=settled`가 한 트랜잭션
  원자 처리이며, open limit reservation을 트랜잭션 **안에서** 재검사한다.
  `closedAt = COALESCE(기존, Season.endAt)`이고 general account는 건드리지
  않는다. 일부만 닫힌 채 settled가 되는 상태는 없다.
- **FinalTierAssignmentJob 보완.** finalRank/finalTier가 절반만 설정됐거나
  ranking·정책과 다른 상태를 `FINAL_TIER_ASSIGNMENT_CONFLICT`로 중단한다.
- **신규 운영 도구** `pnpm trading-accounts:repair-ranking-scope`(기본 dry-run,
  read-only ranking/settlement audit 동반).
- 검증: prisma format/validate/generate, typecheck, build, test(2512 passed),
  lint 944 → 886(파일별 증가 0), 실제 PostgreSQL 통합 2종.
- 주의: 배포 시 **구버전 backend 종료 후** repair를 실행한다. 랭킹·성과 조회가
  fail-closed가 됐으므로 기존 손상 데이터가 있으면 500이 난다 — 배포 전 audit
  findings 0을 먼저 확인한다.

### 2026-08-04 — 성과 경계 순서·외부자금 연속성·광고 replay 통합 + 일반계정 일별 snapshot job (작업 6·7 보완)

- **외부자금 before/after 정렬 결함 수정.** 지급 트랜잭션이 두 행을 같은
  `capturedAt`·같은 `createdAt`으로 쓰기 때문에 `capturedAt, createdAt, id`
  정렬은 사실상 UUID 동전던지기였고, 절반 정도의 계정에서 `before`가 최신
  상태로 뽑혀 정상 커밋된 지급이 500 `GENERAL_PERFORMANCE_INTEGRITY`가 되고
  이력이 `after → before`로 나왔다. 이제 snapshot reason에 phase rank
  (before 0 / 일반 1 / after 2)를 부여해 순서를 **명시**한다. 이력은
  `capturedAt → phase → createdAt → id` 오름차순, 최신 상태는 최대
  `capturedAt` 후보만 조회해 rank로 확정(전체 이력 미적재, 한 시점에 32행을
  넘으면 잘린 후보를 추측하지 않고 fail-closed). 일반 snapshot끼리의 기존
  정렬은 rank 1을 공유하므로 그대로다. **스키마 컬럼 추가 없음.**
- **외부자금 원장 ↔ 최신 성과 snapshot 연속성 불변식.** ordinary TWR advance
  전에 `latest.cumulativeExternalFundingKrw == 검증된 원장 합계`를 요구하고,
  불일치면 advance를 중단한 뒤 기존 `GENERAL_PERFORMANCE_INTEGRITY`로 500을
  반환한다(신규 오류코드 없음). 이것이 없으면 원장·지갑은 커밋됐는데 after
  경계만 유실된 계정에서 광고 지급액이 **투자수익으로** 계산됐다. 적용:
  portfolio·equity 조회, ordinary snapshot 생성, 지급 직전 before snapshot,
  일반 daily job. 지급 트랜잭션 안에서는 claim을 granted로 확정한 **뒤**
  커밋 직전에 after 경계 == 원장을 한 번 더 확인하고, 어긋나면 credit·원장·
  claim·경계 2행이 함께 rollback된다.
- **광고 claim replay 5경로 통합.** 사전 명령키 / 경쟁 명령키 / provider
  event / 명령키 P2002 / provider event P2002가 서로 다른 수준으로 검사하고
  있었고(특히 provider event 경로는 `walletBalanceAfter: null`인 성공 응답을
  만들 수 있었다), 어떤 검증을 받는지가 요청이 어떻게 경쟁했는지에 달려
  있었다. 이제 공통 async validator 하나를 통과한다: 소유권 → terminal 상태
  → keyed 명령 상태 → 거절이면 원장 미연결·허용 limit code·저장된 거절
  payload → 지급이면 계정 전체 금융 구조·원장 전 필드·keyed claim의 경계
  pair·`responsePayloadJson` 대조. `responsePayloadJson`은 저장만 하지 않고
  실제 대조에 쓴다. 두 unique 축(명령 멱등 / provider event 중복)은 계속
  분리 유지한다. **계약 변경 1건:** 허용되지 않은 failureCode를 가진
  rejected claim이 provider event 경로에서 409로 replay되던 것이 500
  `AD_REWARD_CLAIM_INTEGRITY`가 됐다(손상을 409로 감추지 않기 위함).
- **eligibility가 config보다 먼저 계정 구조를 본다.** disabled / provider
  미등록 / not-active 응답이 먼저 return되던 탓에 USD 지갑이나 최초 지급
  원장이 사라진 계정도 정상적인 `eligible=false`로 보였다. 이제 소유권 확인
  직후 일반계정 전체 금융 integrity를 검사하고, 손상은 광고 기능이 꺼져
  있어도·provider가 없어도·suspended/closed여도 500으로 드러난다. 지갑이나
  원장을 자동 생성하지 않는다.
- **일반계정 일별 snapshot job 구현**(`general-account-daily-snapshot`).
  신규 스케줄러를 만들지 않고 기존 BatchService·`batch_job_runs`·
  `(jobName, idempotencyKey)` unique·dry-run·admin CLI를 그대로 쓴다. 날짜
  파싱과 timezone 의미는 시즌 daily job과 동일. active·suspended 포함,
  closed 제외(어떤 write도 없음). 계정당 1 트랜잭션에서 scheduled
  EquitySnapshot → DailyPortfolioSnapshot 순으로 쓰고, 후자가
  `(tradingAccountId, snapshotDate)` unique를 들고 있으므로 동시 실행의
  패자는 EquitySnapshot까지 함께 rollback된다. 전역 분산 락 없음.
  dry-run은 무변경으로 wouldCreate·excludedClosed·integrityFailed·
  valuationFailed·existing을 보고하고, 손상 계정에는 부분/0원 snapshot을
  만들지 않는다. 휴장일·주말에도 생성한다.
- `audit-general`에 경계 순서(latest가 before), 원장↔snapshot 자금 불일치,
  before/after 누락 분리 보고, 경계 세부 불변식 5종, 일반 daily 행의
  participant 오염·성과 컬럼 null, closed 계정 daily 행 검사를 추가했다.
  여전히 read-only이며 `--apply`는 없다.
- **migration 없음**(`git diff prisma/` 빈 결과). 이번 결함은 전부 애플리케이션
  정렬·runtime 불변식·batch job으로 해결했다.
- 검증(로컬): typecheck·build PASS, unit 178 suite / 2,413 pass,
  opt-in DB 통합 15종 중 14종 PASS(`limit-order-transaction-time`은 기준
  커밋에서도 재현되는 flaky), 신규 `general-performance-hardening` DB 통합
  PASS, e2e 119/122(실패 3건은 기준 커밋 동일 재현 BASELINE_FAIL),
  운영 CLI 4종(audit-general / repair-snapshot-scope dry-run /
  backfill-general-performance dry-run / 일반 daily job dry-run + 실제 실행)
  PASS. 상세 표는 `backend/docs/trading-modes-and-accounts.md` §7.
- hosted CI(`.github/workflows/ci.yml`)는 존재하지만 이번 커밋은 push
  자격증명이 없어 **NOT_RUN**. 기준 커밋 `d2713a9d`의 hosted run은 이미
  failure이며(candle lint gate, schema drift gate) 두 실패 모두 로컬에서
  변경 전후 동일하게 재현된다.
- **실제 광고 provider는 여전히 미연동**이다. 운영 registry는 비어 있고 모든
  검증은 테스트 전용 fake verifier 기반이다.
- 남은 미구현: 일반계정 주문·환전·Position·실제 거래 활성화, SeasonRanking
  TradingAccount 전환, 실제 광고 provider adapter, 프런트엔드 모드 선택.

### 2026-08-03 — 일반모드 성과·TWR·snapshot 전환 + 작업 6 결함 3종 보완 (작업 7)

- 작업 6 결함 보완: ① 광고 claim에 계정 단위 명령 멱등성 추가
  (`idempotencyKey`+`requestHash`+`responsePayloadJson`,
  `(account, key)` unique를 provider event unique와 **분리** 유지). 커밋된
  지급은 계정 suspended/closed·기능 비활성·provider 미등록 이후에도 verifier
  재호출 없이 최초 결과를 replay하고, 같은 키 다른 요청은 409
  `AD_REWARD_IDEMPOTENCY_CONFLICT`. ② 일반계정 조회·eligibility·claim이
  부분 검사 대신 전체 금융 구조(지갑 2개·최초 지급 원장 전 필드 포함)를
  검사한다. ③ granted/rejected claim은 원장·지갑 1:1 정합성 검증 후에만
  replay하며 위반은 500 `AD_REWARD_CLAIM_INTEGRITY`.
- 작업 7: Equity·Daily snapshot을 TradingAccount 기준으로 전환(additive
  migration 2건, 시즌 행 IS NULL 가드 backfill, 신규 writer 전부 dual-write,
  링크 null이면 `TRADING_ACCOUNT_LINK_INTEGRITY`로 중단). 기존 금액·수익률·
  시각·reason·ID는 fingerprint로 불변 확인.
- 일반모드 성과: 외부자금 allow-list 집계(`initial_grant`+
  `general_account_open`, `ad_reward`+`ad_reward_claim`만), 투자손익 =
  총자산 − 외부자금, 대표 수익률은 TWR. 광고 유입은 before/after 경계로
  처리해 총자산·누적 외부자금만 늘리고 투자손익·factor·returnRate는 불변
  (28개 순수 정책 테스트로 고정). 완전 손실 후 -100% 유지, 0에서의 무경계
  회복은 `GENERAL_PERFORMANCE_DISCONTINUITY`.
- 일반계정 생성은 계정·지갑 2개·최초 지급 원장·origin snapshot 5행 원자 처리,
  광고 지급은 before·credit·ledger·claim granted·after 원자 처리.
  origin 없는 기존 계정은 자동 생성하지 않고 500
  `GENERAL_PERFORMANCE_NOT_INITIALIZED`.
- account-scoped `GET .../portfolio`·`.../portfolio/equity` 추가
  (`returnRateMethod`로 TWR/초기자본 구분, 시즌 외부자금 필드는 null,
  정합성 손상은 성공 envelope로 감추지 않음). legacy portfolio API 불변.
- 운영: `repair-snapshot-scope`, `backfill-general-performance`(증명 가능한
  계정에만 0% baseline, `--force` 없음), `audit-general` 성과 검사 확장.
- **미구현(다음 작업)**: 일반계정 일별 snapshot job. 7d/30d/all 이력은 현재
  EquitySnapshot fallback으로 서빙된다.
- 검증: unit 2,369 pass, opt-in DB 통합 16종 직렬 PASS, e2e 119/122(실패 3건은
  기준 커밋 bf6d568e에서 동일 재현한 BASELINE_FAIL), migration 전후 fingerprint
  불변 + 복구 CLI 실측(dry-run fail-closed → repair-links → apply 4행 backfill,
  잔여 0, exit 0), audit-general findings 0. 실제 광고 provider는
  PROVIDER_NOT_CONFIGURED.

### 2026-08-03 — 일반모드 계정·최초 지급·광고 보상 기반 + 작업 5 결함 3종 보완 (작업 6)

- 작업 5 결함 보완: ① account-scoped 주문 취소의 잠금 SQL에서 계정 조건을
  제거하고 자기 주문의 null/불일치 scope를 404가 아닌 500
  `TRADING_SCOPE_REPAIR_REQUIRED`/`TRADING_ACCOUNT_SCOPE_MISMATCH`로 노출
  (다른 계정의 정상 주문은 404 유지, 오류 시 상태·예약금 불변),
  ② 시장가 주문 committed replay first — 소유권 확인 후 계정 기준 멱등 조회를
  먼저 수행하고 기존 주문이 없을 때만 신규 거래 gate 실행(계정 suspended·
  closed, 시즌 종료, 참가자 제외, 자산 비활성 이후에도 저장된 최초 응답 재생),
  ③ 원자 지갑 UPDATE 0행을 wallet id 단독 재조회로 분류해 scope 손상·잔액
  부족·실제 동시성 충돌을 구분(시장가 debit/credit, 지정가 reserve/settle/
  release, 운영자 제외 cleanup, FX source/target 전 경로).
- 작업 6: additive migration 2건(enum 전용 + foundation)으로 CashWallet·
  WalletTransaction `seasonParticipantId` nullable 전환, `ad_reward`·
  `general_account_open`·`ad_reward_claim` enum, `AdRewardClaimStatus`,
  `ad_reward_claims` 테이블, 단일 행 reference용 partial unique 2종 추가.
  기존 지갑·원장 행 수와 금액은 불변(fingerprint 실측).
- `POST /api/v1/trading-accounts/general`: 계정 + KRW/USD 지갑 + 최초
  10,000,000 KRW initial grant를 하나의 트랜잭션으로 생성. partial unique
  기반 멱등으로 재호출·동시 호출에서도 계정 1개·통화별 지갑 1개·지급 1건.
  월별/정기 지급·스케줄러·자동 초기화 없음. 손상 계정은 500
  `GENERAL_ACCOUNT_INTEGRITY`로 fail-closed(자동 재지급 금지),
  suspended/closed는 재활성화하지 않는다.
- 광고 보상 기반: provider-neutral 검증 인터페이스·registry, 운영 설정
  전용 config(기본 disabled, enabled 시 필수값 엄격 검증, 일일 경계는 설정
  timezone), eligibility/claim/claims endpoint, 계정 행 FOR UPDATE 직렬화,
  동일 provider 이벤트 중복 차단, 일일 횟수·금액·cooldown 재검증, KRW 지갑
  지급 + `ad_reward` 원장 + claim granted 원자 처리, rejected 이벤트 영구
  미지급. 시즌계정 지급 차단, USD 미지급, initialCapitalKrw 불변.
  **실제 광고 provider 미확정 — 운영 registry 비어 있어 503
  `AD_REWARD_PROVIDER_UNAVAILABLE`, fake verifier는 테스트 전용.**
- 당시 일반모드 주문·환전은 모두 차단됐고 TWR·투자손익·프런트엔드도 미구현이었다.
  2026-08-18 후속 작업으로 주문·TWR·프런트엔드·KRW↔USD FX가 모두
  구현됐다.
  read-only 운영 점검 `pnpm trading-accounts:audit-general` 추가.
- 검증: unit 2,315 pass, opt-in DB 통합 16종 직렬 PASS(신규 general-account·
  order-replay-and-cancel-scope 포함), e2e 119/122(실패 3건은 기준 커밋
  c08ddc70에서 동일 재현 확인한 BASELINE_FAIL), migration 전후 fingerprint
  불변, audit-general findings 0. 실제 광고 provider 연동은
  PROVIDER_NOT_CONFIGURED.

### 2026-08-03 — 주문·포지션·Quote TradingAccount 전환 + 복구 결함 3종 보완 (작업 5)

- 직전 작업 4 결함 보완: ① 지갑 변경·지갑 잔액 기반 quote 생성 전 공통
  scope guard(null → `FINANCIAL_SCOPE_REPAIR_REQUIRED` 500, 불일치 →
  `FINANCIAL_TRADING_ACCOUNT_SCOPE_MISMATCH` 500)를 시장가/지정가/FX 전
  경로에 적용하고 원자 UPDATE WHERE에 `trading_account_id` 추가,
  ② account-scoped 금융 조회가 참가자의 null/불일치 scope 행 존재 시 빈
  결과 대신 repair-required 500으로 fail-closed(general 계정은 정상 빈 결과),
  ③ FX 전역 per-user unique를 legacy null 행 전용 partial unique로 교체해
  같은 사용자의 계정 간 idempotency key 재사용 허용(신규 요청 멱등성은
  legacy endpoint 포함 전부 계정 기준, legacy replay는 user+participant
  고정 fallback).
- additive migration으로 Order·Position·Quote에 nullable tradingAccountId +
  Restrict FK + 계정 unique(주문 idempotency, 포지션 asset)·조회 인덱스를
  추가하고 참가자 링크에서 backfill(멱등, participant 없는 quote는 null
  유지, 값·상태·hash 불변). 신규 writer 전부 dual-write(링크 null이면
  fail-closed), 기존 Position/Quote는 계정 검증 후에만 update/소비(타 계정
  포지션 감소·quote 소비 불가), 지정가 자동 체결은 트랜잭션 내 계정 일치
  재검증 + suspended/closed 계정 skip.
- account-scoped 주문·포지션 API 추가(`…/:accountId/orders` 목록/상세/quote/
  생성/취소, `…/positions` 목록; 타인·미존재·타 계정 orderId 동일 404,
  당시 general 미구현 409, suspended/closed 신규 주문 409·조회 허용·취소 허용).
  일반 주문 차단은 2026-08-18 공통 코어 활성화로 대체됐다. legacy
  주문·포지션 API 계약 불변, 같은 서비스 코어 공유. 운영 스크립트
  `trading-accounts:repair-trading-scope`(기본 dry-run, mismatch 보고만,
  apply 후 잔여 시 exit 1) 추가. 계약 문서
  `docs/trading-account-orders-api-contract.md` 신규.
- 검증: unit 2,243 pass, opt-in DB 통합 14종 직렬 PASS(신규 trading-scope
  6블록 포함, 기존 러너 fixture dual-write 갱신), e2e 115/118(실패 3건은
  기준 커밋 e91921aa에서 동일 재현 확인한 BASELINE_FAIL), dev DB migration
  전후 fingerprint 불변 + repair-trading-scope dry→apply→멱등 재실행 실측 +
  §20 완료 기준 쿼리 전부 0.

### 2026-08-03 — 금융(지갑·원장·환전) TradingAccount 전환 + 복구 결함 3종 보완

- 직전 작업 결함 보완: ① 링크 복구가 ON CONFLICT 이후 저장 계정을 재조회·
  검증한 뒤에만 참가자를 연결(불일치 fail-closed, 실제 PG race로 검증),
  ② repair-links가 과거 excluded 참가자의 active 계정을 탐지해
  suspended로 보정(closed/general/타인 계정 불변), ③ 복구 CLI가 null·
  mismatch 잔여 시 exit 1로 종료(NOT NULL 전제는 exit 0 + 잔여 0).
- additive migration으로 금융 4모델(지갑·원장·환전거래·환전요청)에 nullable
  tradingAccountId + Restrict FK + 계정 unique(지갑 통화, FX idempotency)·
  인덱스를 추가하고 참가자 링크에서 backfill(IS NULL 가드, 멱등, 금액·ID
  불변, null 링크는 null 유지). 신규 writer 전부(시즌 참가, dev baseline,
  환전, 시장가/지정가 원장)가 seasonParticipantId + tradingAccountId를
  dual-write하고, 링크 null이면 금융 쓰기를 중단한다.
- 운영 스크립트 `trading-accounts:repair-financial-scope`(기본 dry-run) 추가:
  null scope만 참가자 링크로 backfill, 불일치는 보고만·덮어쓰기 금지, apply
  후 null·mismatch 0 재검증(잔여 시 exit 1).
- account-scoped 금융 API 추가: `/api/v1/trading-accounts/:accountId/`
  아래 wallets·wallet-transactions(조회, suspended/closed 허용)·fx quote/
  execute/transactions(시즌 정책 + account active 요구, general 미구현 409,
  타인/미존재 동일 404). legacy wallets/fx 계약 불변, 같은 서비스 계산 공유,
  계정 기준 idempotency. 계약 문서 `trading-account-finance-api-contract.md`.
- 검증: unit 전체 pass, DB 통합 12종 직렬 PASS(신규 financial-scope 8케이스
  포함), e2e 115/118(3건은 기준 커밋 동일 BASELINE_FAIL), dev DB에서
  migration 전후 fingerprint 불변 + 운영 CLI 시나리오(dry→apply→멱등 재실행,
  exit 0) 실측.

### 2026-08-03 — TradingAccount null link 복구 + 제외 suspended 동기화 + 거래계정 조회 API

- 배포 경계에서 구버전 writer가 만드는 `tradingAccountId=null` 참가자를
  복구하는 공통 계층을 추가했다: migration과 바이트 동일한 결정적 계정
  ID(md5→uuid), backfill과 같은 status 매핑, raw ON CONFLICT insert + null
  가드 updateMany로 동시 복구에서도 계정 1개·orphan 0, 불일치는 덮어쓰지 않고
  `TRADING_ACCOUNT_LINK_INTEGRITY` fail-closed. 지갑·원장·주문·포지션·스냅샷은
  절대 수정하지 않는다.
- joinSeason 기존 참가자 경로가 null link를 같은 트랜잭션에서 복구한 뒤 기존
  409 계약을 유지한다(복구 commit 후 409). dev baseline도 링크만 복구한다.
  운영용 `pnpm trading-accounts:repair-links`(기본 dry-run, `--apply` 명시)를
  추가했다.
- 운영자 참가자 제외가 같은 트랜잭션에서 연결 계정을 suspended로 동기화한다
  (null link면 먼저 복구, closed는 되돌리지 않음, 감사 로그에 계정 상태
  전후 기록). settled/rewarded/finished 시점의 closed 동기화는 후속 작업.
- `GET /api/v1/trading-accounts`·`/:accountId` 조회 API와
  `TradingAccountAccessService` 소유권 계층을 추가했다. 타인/미존재 계정은
  동일 404, suspended/closed 조회 허용, 서버측 현재 선택 계정 저장 없음.
  계약 문서 `docs/trading-accounts-api-contract.md` 신규.
- 검증: typecheck·build·unit 2,189 pass, 신규 링크 DB 통합 12케이스(결정적 ID
  Postgres 대조·race·rollback 포함)와 기존 DB 스위트 직렬 PASS, e2e 109/112
  (실패 3건은 HEAD와 동일한 env 기인, stash로 대조 확인), 운영 시나리오 A를
  실제 CLI dry-run→apply→재실행으로 검증. HEAD에서 깨져 있던 join DB 스위트
  cleanup(FK)을 수정했다.

### 2026-08-01 — 시즌·일반모드 규칙 확정 + TradingAccount DB foundation

- 시즌/일반 두 투자 모드의 자산 완전 분리, 일반모드 최초 1,000만 원 1회 지급
  (월 자동 지급 전면 폐기), 보상형 광고 기반 추가 자금, 광고 보상금의 투자손익·
  수익률 제외와 시간가중수익률 방향을 확정하고
  `backend/docs/trading-modes-and-accounts.md`(신규)와 `policy-decisions.md`에
  문서화했다. 광고 기능·일반모드 API는 전부 미구현임을 명시했다.
- additive migration `20260801120000_add_trading_account_foundation`으로
  `TradingAccountMode/Status` enum과 `trading_accounts` 테이블(양수 자본·종료
  시각 CHECK, user FK RESTRICT), general 계정 사용자당 1개 partial unique
  index를 추가하고, 기존 SeasonParticipant 전건에 season 계정을 결정적 id로
  backfill해 nullable unique `trading_account_id`로 연결했다(후속 NOT NULL
  예정). general 계정·일반 지갑·광고 데이터는 생성하지 않았고 기존 금융
  데이터는 불변이다.
- 시즌 참가 트랜잭션이 계정→참가자→지갑→원장→스냅샷을 한 트랜잭션으로 만들고
  중간 실패 시 계정까지 rollback된다(응답 계약 불변). dev-baseline과 통합
  fixture 8곳, mvp-flow cleanup도 계정 생성/정리를 반영했다.
- 검증: prisma format/validate·typecheck·build·unit 2,139 pass, 신규 schema
  계약 스펙 + opt-in PostgreSQL 통합 스펙(backfill SQL 실측·partial unique·
  CHECK·rollback·race), 빈 DB/직전 상태 DB migration 적용, 검증 쿼리 전 항목
  0건, FX/orders/limit-order/MVP flow DB 스위트 통과. e2e는 mock enum 추가로
  join 500을 수정, JWT env를 맞추면 HEAD와 동일한 3개 env 실패만 남는다.

### 2026-07-29 — 캔들 차트 미표시 장애 수정(coverage 판정·부분 서빙·KIS 스윕)

- 실제 백엔드에 요청을 보내 장애를 재현했다: 5m/15m는 503
  `ASSET_CANDLES_PROVIDER_UNAVAILABLE`, 30m/1h/4h는 503
  `ASSET_CANDLES_BASELINE_NOT_READY`, 1d만 200. 체크포인트 테이블에서 원인을
  확정했다(baseline 미시딩, KIS repair의 `data_incomplete`, boolean coverage
  판정, KIS 레이트리밋, 프런트의 skeleton 은폐).
- coverage 판정을 boolean에서 `{startsAtRequestedFrom, contiguousCoveredTo,
hasInteriorGap, newestCompletedAt}`로 바꾸고 `complete / stale_tail /
insufficient` 3단계로 분류했다. sync 직후 tail 몇 분이 미확인이어도(기본 1일
  허용) 차트는 정상 서빙되고, 중간 구멍은 여전히 절대 허용하지 않는다.
- coverage가 미확인이어도 저장된 캔들이 있으면 그것으로 응답한다
  (`database_partial`). 반환 캔들은 전부 검증된 저장 캔들이며 불완전 버킷은
  계속 제외된다. `BASELINE_NOT_READY`는 보여줄 캔들이 전혀 없을 때만 낸다.
- KIS 도메스틱 스윕이 `data_incomplete` 세그먼트에서 run 전체를 멈추던 동작을
  제거했다. 더 오래된 세그먼트까지 계속 수집하되 coverage claim은 구멍에서
  봉인해 min/max 병합이 구멍을 잇지 못하게 했다. 005930 14일 sync가 137행 →
  669행(9거래일)으로 늘었다.
- 프런트가 baseline 이외의 캔들 오류를 skeleton으로 감추던 것을 고쳤다
  (`describeCandleError`: 제목 + 백엔드 오류 코드/HTTP 상태/네트워크 안내).
- baseline 스크립트의 sync 경로가 앱 컨텍스트 부팅에서 조용히 죽던 문제를 고쳐
  실제 시딩을 수행했다: crypto 2자산 coverage 완료, 005930 669행.
- 실측 결과 5m·15m·30m·1h·4h·1d가 KRX/암호화폐 모두 200으로 표시된다. KRX 오후
  4시간봉이 빠지는 건 15:20~15:30 종가 단일가 구간에 분봉이 없기 때문이며
  한계로 문서화했다.
- 검증: backend jest 2097 pass, typecheck·build·lint 통과, frontend typecheck·
  test 통과, expo export web/android 성공. DB migration 없음, 주문·체결·포지션·
  지갑·원장 불변.

### 2026-07-29 — 30분·1시간봉 14일 확대와 4시간봉 DB 집계 경로 정상화

- 백엔드에 `14d` 캔들 범위를 정식 추가했다(타입·허용 집합·기본 interval·오류
  메시지·캐시 검증·프런트 타입). 범위 길이 계산은 if-chain에서 exhaustive map
  으로 바꿔, 새 범위를 빠뜨리면 365일로 새지 않고 컴파일 에러가 나게 했다.
- 프런트 타임프레임: 30분봉 `14d`/672, 1시간봉 `14d`/336, 4시간봉 `30d`/200.
  5m·15m·1d·1w는 기존 정책 유지.
- `CANDLE_SERVING_MODE` 기본값을 `legacy` → **`database`** 로 바꿨다(.env.example
  포함). `legacy`는 명시적 긴급 롤백 전용으로 남는다.
- 15m/30m/1h/4h는 저장된 5분봉 집계로만 제공한다. baseline이 없을 때 잘린 KIS
  120행 응답으로 폴백하던 분기를 `ASSET_CANDLES_BASELINE_NOT_READY`(503)로
  바꿨고, 프런트는 이를 "차트 데이터를 준비 중입니다." 상태 + 재시도로 표시한다
  (5m/1d/1w와 1m 등 비집계 요청의 기존 호환 경로는 유지).
- serving coverage 판정을 단일 체크포인트에서 **coverage-audited 체크포인트
  합집합**으로 확장했다(`findCompletedCoverageUnion`). 35일 baseline 1회 +
  이후 incremental tail이 14일·30일 창을 현재 시점까지 커버할 수 있다. 개별
  행의 완전성 요건은 그대로이며 중간 구멍은 여전히 "커버 안 됨"이다.
- 커버리지는 있는데 과거 버킷에 5분봉 구멍이 있으면 불완전 버킷은 버리고 완전한
  버킷만 제공한다(`incomplete_buckets_dropped`). 불완전 캔들을 정상 캔들로
  올리지는 않는다.
- baseline 시딩/확인용 `pnpm candle:baseline`(`scripts/candle-baseline-sync.ts`)
  추가 — 기존 `MarketCandleSyncService.syncAssets`를 감싼 얇은 래퍼이고 동기화
  로직 복제는 없다. `--report`는 DB만으로 자산별 준비 상태를 출력한다.
- `candle_delivery` 로그에 delivery state·source interval·range·요청 범위·
  커버리지·fallback reason을 추가했다(응답 형태 불변). DB 응답의
  `requestedCount`는 672/336/200을 그대로 반영한다.
- 검증: backend jest 2080 pass, typecheck·build·lint 통과, frontend typecheck·
  test 통과, expo export web/android 성공, 로컬 DB에 `--report` 실제 실행.
  실제 provider 자격증명이 필요한 baseline `--apply`와 실기기 차트 확인은
  NOT_RUN. DB migration 없음, 주문·체결·포지션·지갑·원장 불변.

### 2026-07-29 — 가로 휴대전화 차트 높이 오분류·웹 drag 중 wheel 충돌 수정

- 차트 높이 layout 판정이 **너비만** 보던 문제 수정. 가로 방향 휴대전화
  (예: 390 × 844 기기가 회전한 844 × 390)가 844 ≥ 768이라 wide로 오분류되어
  390px 화면에 500px 차트를 요구했다.
- 새 판정: 네이티브는 **짧은 변**(`min(width, height)`) 기준으로
  `< 600` phone / `>= 600` tablet — 회전해도 class가 바뀌지 않는다. 웹은 기존
  창 너비 기준 `< 768` narrow / `>= 768` wide를 유지한다
  (`getCandlestickChartLayoutClass` → `phone | tablet | webNarrow | webWide`).
- 결과: 네이티브 844 × 390 → phone → 380px(500px 아님), 768 × 1024·1024 × 768
  → tablet, 웹 844 × 390 → wide 유지. 높이 범위(휴대전화 52%/380~480,
  태블릿·wide web 60%/500~680)와 height prop override, 회전·resize 재계산,
  비정상 dimension fallback은 그대로다.
- `Platform.OS`를 `toChartLayoutPlatform()`으로 순수 함수에 넘긴다.
  User-Agent 판정·device-info 라이브러리·responsive 프레임워크 추가 없음.
- 웹에서 **마우스 드래그 중 들어온 wheel은 무시하되 소비**한다
  (`resolveWheelHandling(event, {dragActive})` → `consume`):
  `preventDefault()`는 유지해 페이지 스크롤·브라우저 확대가 없고, zoom·pan·
  `onGestureStart`/`onGestureEnd`·wheel session 시작은 전부 하지 않는다.
  wheel로 drag를 강제 종료하지 않으며, mouseup 이후 wheel zoom/pan과 burst
  누적·idle timer는 원래대로 동작한다.
- 검증: typecheck 통과, 277 pass, expo export web/android 성공. 웹 브라우저·
  네이티브 실기기 수동 검증은 환경 부재로 NOT_RUN. 백엔드 코드 변경 없음
  (문서만), DB migration 없음, 주문·체결·포지션·지갑·원장 불변.

### 2026-07-29 — 캔들 차트 조작 정리·세로 공간 확대

- 차트 하단 `−`/`＋` 확대·축소 버튼과 `N개` 표시 캔들 개수 문구, `초기화`
  버튼, 관련 접근성 label·스타일·callback을 제거했다. 접근성 label에서도 캔들
  개수 문구를 뺐다. 버튼 전용 `zoomViewportByStep()`/`ZOOM_STEP_SCALE`도 삭제.
- **내부 `visibleCount` viewport 상태는 유지한다**(MIN 20 / DEFAULT 60 /
  MAX 180, `zoomViewportAtFocalPoint`, 슬롯 계산). 사용자가 캔들 개수를 고르는
  UI만 사라졌고 확대 상태는 계속 visibleCount로 계산한다.
- 모바일: 두 손가락 pinch만으로 확대·축소, 한 손가락 가로 drag 이동, 세로
  swipe는 부모 ScrollView, long press 크로스헤어 — 확대·축소 버튼 없음.
- 웹: 차트 위 **일반 세로 마우스 휠로 확대·축소**(Ctrl/Cmd+wheel·트랙패드
  pinch 포함), Shift+wheel과 가로 트랙패드 입력은 좌우 이동, 마우스 drag 좌우
  이동·hover 크로스헤어 유지. 차트가 처리한 wheel은 모두 `preventDefault()`
  (`passive: false`)라 차트 위에서 페이지 스크롤·브라우저 확대가 없고, 차트
  밖 wheel은 그대로 페이지 스크롤이다.
- 연속 wheel은 `createWheelGestureSession()`으로 한 gesture로 묶어 누적 확대가
  정확하다(첫 이벤트 start 1회 → 누적 scale 적용 → 약 120ms 무입력 시 end,
  unmount 시 timer 정리).
- 최신 구간 복귀는 차트 위 작은 `최신` 버튼 하나만 남겼다(기본 viewport일
  때는 숨김, `rightOffset 0` + 60슬롯 + 크로스헤어 해제).
- long press 중 손가락이 차트 밖으로 나가면 크로스헤어를 종료한다
  (`shouldCancelWhenOutside(true)` + `isWithinChartBounds` 검사).
- `createChartGestureSession()`(none/pan/pinch/crosshair 순수 상태 머신)으로
  long press·crosshairPan·chartPan·pinch의 중복 finalize를 흡수해
  `onGestureStart`/`onGestureEnd`가 실제 gesture당 정확히 1회씩 호출된다.
- 차트 기본 높이를 반응형으로 확대: 모바일 `clamp(화면높이*0.52, 380, 480)`,
  넓은 웹·태블릿 `clamp(화면높이*0.60, 500, 680)`. `useWindowDimensions()`로
  회전·브라우저 resize에 재계산되고, `height` prop을 넘기면 그 값이 우선한다.
- 상세 화면은 기존 단일 세로 ScrollView를 그대로 쓴다(중첩 스크롤 추가 없음).
  차트가 커진 만큼 아래 콘텐츠는 스크롤로 확인한다. 시간봉 변경 시 60슬롯·
  rightOffset 0으로 초기화되는 동작도 그대로다.
- 검증: frontend typecheck 통과, 266 pass, expo export web/android 성공(번들
  문자열로 최신 버튼 존재·확대/축소 label 부재 확인). Android 실기기와 웹
  브라우저 수동 검증은 환경 부재로 NOT_RUN. 백엔드 코드 변경 없음(문서만),
  DB migration 없음, 주문·포지션·지갑·원장 불변.

### 2026-07-29 — 차트 표시 정밀도·슬롯 정렬·clip 보완 + Reanimated 제거

- 차트 가격축·현재가 라벨·크로스헤어·접근성 문구가 종목별
  `displayPriceDecimals`를 쓴다(`AssetDetailScreen` → `CandlestickChart` →
  renderer, 공통 `formatChartPrice`). DOGE 등 저가 코인이 더 이상 2자리로
  잘리지 않는다. 지갑·평가금액·주문 총액·수수료 포맷 정책은 불변.
- viewport의 `visibleCount`를 **화면 슬롯 수**로 재정의: 데이터가 60개보다
  적어도 기본 60슬롯을 유지하고 부족분은 왼쪽 빈 슬롯, 캔들은 오른쪽 정렬.
  40개·12개 차트의 캔들 폭이 600개와 같아졌다. 데이터 0개일 때만 빈 viewport.
- `originalCandleIndexForX()`로 빈 슬롯 위 크로스헤어를 첫 실제 캔들에 snap
  (미존재/음수 인덱스 불가).
- render buffer 캔들에 plot 영역 SVG clipPath 적용(`useId` 기반 인스턴스별
  id). 가격축·현재가/크로스헤어 라벨은 clip 바깥이라 그대로 표시된다.
- 상세 등락률을 `displayPrice.changeRate` 단일 basis로 통일하고
  `getDisplayChangeRate()` 제거 — realtime 가격 + 과거 REST 등락률 혼합 불가.
- 실사용처가 없던 `react-native-reanimated`/`react-native-worklets` 제거
  (package.json + lock 갱신, babel worklets plugin 제거). gesture-handler와
  `GestureHandlerRootView`는 유지.
- 모바일 long press 종료 보강: 크로스헤어를 `createCrosshairSession()`
  상태 머신으로 옮기고 `longPress.onFinalize`를 추가(움직이지 않고 손을 떼도
  종료, 중복 호출 안전).
- 검증: frontend typecheck 통과, 224 pass, expo export web/android 성공.
  Android 실기기·에뮬레이터와 웹 브라우저 수동 검증은 환경 부재로 NOT_RUN.
  백엔드 코드 변경 없음(문서만), DB migration 없음, 금융 데이터 불변.

### 2026-07-26 — 실시간 표시 일관성 마무리 + 캔들 차트 gesture/viewport 재구성

- 상세 화면 가격 블록을 단일 기준(selectDisplayPrice)으로 통일: KRW 상태·사유·
  메시지·가격 source·FX source·시각·정밀도가 모두 같은 데이터에서 나온다.
- MarketScreen을 item/ticker 별도 prop + 행 내부 병합 구조로 변경(리렌더 격리).
- stale 판정을 `getTickerAgeMs`/`isTickerStaleAt(ticker, now)` + 5초 재판정
  훅으로 정리(백그라운드에서는 timer 정지).
- ticker backpressure에 큐 상한·정리·readiness 메트릭(`data.assetTicker`) 추가.
- 캔들 차트를 `{visibleCount, rightOffset}` viewport + 공통 renderer + 플랫폼별
  gesture adapter 구조로 재구성(기본 60개, MIN 20/MAX 180, focal point zoom,
  visible 기준 Y축, 과거 구간 현재가선 숨김, visible+buffer만 렌더,
  timeframe reset, +/−/초기화 버튼).
- gesture-handler/reanimated/worklets 도입 → **네이티브 dev client 재빌드 필요**.
  (2026-07-29에 reanimated/worklets 제거 — 현재 네이티브 모듈은 gesture-handler뿐.)
- 검증: backend 2048 pass, frontend 218 pass, expo export web/android 성공.
  실기기·브라우저 수동 검증은 NOT_RUN.

### 2026-07-25 (2차) — 실시간 fanout 경량화·표시 결함 보완 + 캔들 차트 viewport

- 실시간 ticker fanout에서 이벤트당 DB 조회 제거(자산 metadata 5분 캐시 + FX 2초
  캐시), snapshot 기반 빌더와 분리, `assetPriceSnapshotId: null` 계약.
- WebSocket ticker backpressure(자산별 최신값 coalescing) 추가.
- 상세 화면 최신 ticker local price ↔ 과거 REST KRW 혼합 차단, 가격 소스 일치.
- 목록 행 identity 캐시로 틱이 온 행만 리렌더, ticker displayPriceDecimals 반영.
- 시간 경과 기반 stale 재판정(10초 주기, 상세+목록).
- 캔들 차트: viewport 기반 pinch 줌 / 수평 드래그 pan / 길게 눌러 크로스헤어 /
  웹 wheel·드래그, 기본 최신 60개 동일 밀도, 보이는 캔들 기준 y축, 보이는
  구간+버퍼만 SVG 렌더, 타임프레임 전환 시 초기화, 로드된 범위 내 이동만.
- 검증: backend 2045 pass, frontend 168 pass, expo export android/web 성공.
- DB migration 없음, 기존 금융 데이터 변경 없음.

### 2026-07-25 — 암호화폐 시세 실시간성·표시 정밀도 개선

- MarketScreen 실시간 구독(기존 공용 WebSocket 재사용, REST baseline + live overlay).
- live candle `@ticker` 즉시 fanout / DB snapshot 저장 분리(throttle 유지).
- 실시간 KRW 환산 일관성(과거 snapshot KRW 재사용 금지).
- exchangeInfo `PRICE_FILTER.tickSize` 기반 `displayPriceDecimals` 도입 및 목록·상세·
  주문 화면 자산 단가 포맷 통일.
- 검증: backend typecheck/build/test(2027 pass), frontend typecheck/test(142 pass 이후 추가),
  `BINANCE_MARKET_DATA_SMOKE=1 pnpm smoke:binance-fixed-universe` PASS(10/10, tickSize 10/10).
- DB migration 없음, 기존 금융 데이터 변경 없음.

### 그 이전 작업

이 문서 도입(2026-07-25) 이전 이력은 `git log`와 `backend/docs/*.md`를 참고한다.
