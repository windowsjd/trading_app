# 로컬 개발시즌 테스트 환경

일반모드 시즌([계약](general-season-contract.md))을 내 컴퓨터에서 끝까지 돌려 보기 위한 실행 도구다. 제품 기능이 아니며 배포된 서버는 이 코드를 부르지 않는다. 코드: `scripts/local-season-test.ts`, `scripts/lib/local-season-env.ts`.

## 의도

- `backend/.env.local`은 운영(Render) DB를 가리킬 수 있고, 셸에서 `export`를 하나만 빠뜨려도 백엔드가 그 값을 채워 쓴다. 이 도구는 서버 주소를 **`.env.development`에서만** 읽고, env 파일에 있는 나머지 키는 유지 목록(JWT, 환율 API 키)만 남기고 모두 비우거나 고정한다. 나중에 `.env.local`에 새 공급사 설정이 추가돼도 새어 들어오지 않는다.
- `localhost`라는 이름만 믿지 않는다. 접속한 서버의 식별자(PostgreSQL `system_identifier`, Redis `run_id`)를 `trading-app-postgres`·`trading-app-redis` 컨테이너 안에서 읽은 값과 비교하고, 다르면 멈춘다. 다른 DB로 넘어가지 않는다.
- 자산과 시즌 참여는 DB에 직접 쓰지 않는다. 테스트 계정으로 로그인해 앱과 같은 API(환전·이체, 시장가 매수, `season-entry`)를 부른다.

## 명령

`backend/`에서 실행한다. `export`는 필요 없다.

| 명령 | 하는 일 |
|---|---|
| `pnpm local:season check` | 로컬 DB·Redis가 Docker 컨테이너인지 확인 |
| `pnpm local:season backend` | 백엔드 실행(포트 3000). 바이낸스 현물 10종목 WebSocket과 USD/KRW만 받는다 |
| `pnpm local:season web` | `localhost:3000`에 붙는 Expo 웹 실행 |
| `pnpm local:season prepare` | 종목 10개, `SeasonTest01`~`09`, 보유 자산 준비. 다시 실행하면 빠진 것만 채운다 |
| `pnpm local:season start` | 개발시즌 예약(20분 × 3, 2분 뒤 시작)과 자동 참여. `--minutes --seasons --lead`로 바꾼다 |
| `pnpm local:season join` | 자동 참여만 이어서 실행 |
| `pnpm local:season status` | 시즌, 참여자, 순위, 시즌 수익률 |
| `pnpm local:season cleanup` | 개발시즌 정리 |

새 DB라면 `prepare`가 종목만 등록하고 백엔드 재시작을 요청한다. 호가 구독 대상은 백엔드가 접속할 때 정해지기 때문이다. 재시작한 뒤 `prepare`를 한 번 더 실행한다.

## 테스트 계정

- 이메일은 `seasontest01@season-test.invalid`~`seasontest09@…`(실제로 존재할 수 없는 도메인), 비밀번호는 공용이며 Git에서 제외되는 `backend/.env.season-test`에만 있다.
- 가입은 제품의 `AuthService.signup`을 쓰고 인증번호는 메모리로만 전달한다. 메일은 나가지 않는다.
- 최초 지급은 계정당 1회(DB 유일 제약), 환전과 매수는 고정된 멱등키로 1회다. 중간에 멈추면 다시 실행해 이어 간다.
- 정산 전 시즌이 있으면 `prepare`는 거절한다. 시즌이 진행 중이면 참여를 확정하기 전의 계정은 새로 만든 계정까지 모두 환전·이체·매수가 거절되어(`GENERAL_SEASON_ENTRY_REQUIRED`) 보유 자산을 준비할 수 없다.

## 테스트 계정의 자동 참여

이 도구가 테스트 계정 대신 참여 요청을 보내는 것이다. 제품에는 자동 참여가 없다(2026-12-28부터 시즌 중에 만든 계정도 직접 확정한다).

`start`·`join`이 5초마다 확인해 진행 중인 `dev_gs_` 시즌에 빠진 테스트 계정을 **이어가기**로 참여시킨다. 기준금은 서버가 확정 순간의 총자산으로 정한다. 마지막 시즌이 끝나면 스스로 끝난다.

- 대상은 위 9개 이메일·닉네임·일반 사용자 권한이 모두 맞는 계정뿐이다. 다른 계정은 비밀번호를 모르므로 로그인할 수도 없다. 직접 만든 계정은 앱에서 참여한다.
- 창을 닫으면 멈춘다. `join`으로 이어 간다. 이미 참여한 계정은 건너뛰므로 기준금이 바뀌지 않는다.
- 테스트 계정으로 참여 화면을 직접 시험하려면 `start`로 예약한 뒤 시즌이 시작되기 전에 Ctrl+C로 멈춘다. 예약된 시즌은 그대로 시작된다. 앱에서 참여를 마친 뒤 `join`을 실행하면 나머지 계정만 참여한다.
- 1,000만 원만 있는 새 계정의 화면(시작 자산과 티어 → 시작 인트로)은 테스트 계정으로 볼 수 없다. 모두 자산을 가지고 있기 때문이다. 앱에서 계정을 새로 만들고, 시즌이 시작된 뒤 일반모드에 들어가면 나온다.

## 주의

- **`cleanup`은 되돌리기가 아니다.** `dev_gs_` 시즌과 그 참여·순위·종료 가격만 지운다. 시즌 중 거래, 바뀐 잔액, 자산 초기화 결과는 그대로 남는다. 초기화 기록이 걸린 시즌은 `canceled`로 남긴다.
- 백엔드가 꺼져 있으면 시세가 끊겨 시즌 시작·정산이 늦어진다. 시즌이 끝나고 정산될 때까지 켜 둔다.
- 국내·미국 주식은 시세를 받지 않는다. 주식을 가진 계정은 이어가기를 확정할 수 없고(`VALUATION_UNAVAILABLE`) 자산 초기화는 할 수 있다.
- 지정가·조건주문·선물은 꺼져 있다. 시장가만 시험할 수 있다.
- 운영 환경(`NODE_ENV=production`, `RENDER`, `CI`)에서는 모든 명령이 거절된다.
