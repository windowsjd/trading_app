# 친구 리그 계약

2027-01-01. 친구끼리 2주 동안 수익률로 겨루고, 전용 채팅방에서 이야기하고, 매매 결과를 공유하는 기능의 서버 계약이다. 화면 규칙과 그림은 `docs/friend-leauge/friend-league/friend-league/SPEC.md`, 정한 것과 그 이유는 `docs/design/friend-league/PROGRESS.md`에 있다.

앱 경로는 모두 `/api/v1` 아래다(`/api/v2` 없음). 예외는 초대 링크의 네 주소(§9.3)뿐이다. 숫자는 `src/friend-leagues/league.limits.ts`와 `chat.policy.ts` 두 파일에만 있고, 값을 바꾸려면 그 파일만 고친다.

## 1. 원칙

- **돈이 움직이지 않는다.** 리그는 기존 거래와 평가를 읽고 자기 표에만 쓴다. 보상, 뱃지, 시즌 순위, 티어와 관계없다.
- **수익률은 새 계산식이 아니다.** 계좌의 기존 시간가중 지수(`timeWeightedReturnFactor`, `advanceGeneralPerformance`)를 두 시각에서 읽어 나눈 값이다. 초기화해도 그 전 손실이 이어진다(§4).
- **리그가 실패하거나 느려도 주문, 시세, 시즌, 초기화는 그대로다.** 금융 트랜잭션에 들어가는 리그 코드는 지수 이월 하나뿐이고(§4), 리그 작업은 남의 계좌를 잠그지 않으며 기다려야 하면 스스로 물러난다(§12).
- **멤버가 아니면 리그가 있는지도 알 수 없다.** 없는 리그와 같은 `404 FRIEND_LEAGUE_NOT_FOUND`다. HTTP와 WebSocket 양쪽에서 매번 확인한다.
- **앱이 보낸 숫자를 쓰지 않는다.** 공유하는 매매의 종목, 행동, 수익률은 서버가 체결 기록에서 읽는다(§8.3).
- 다른 멤버에게 보이는 것은 닉네임, 사진, 계좌 종류(일반·초보자), 순위, 수익률뿐이다(§13.3).

| 값 | 크기 |
| --- | --- |
| 이름 | 1~20자 (앞뒤 공백 제거, 제어 문자·방향 바꾸는 문자 불가) |
| 멤버 | 리그마다 50명까지 |
| 참가 | 한 사람이 3개까지 |
| 회차 | 시작한 날을 포함해 KST 14일, 항상 KST 0시에 끝난다 |
| 쉬기 | 아무도 거래하지 않은 회차가 2번 이어지면 멈춘다 |
| 순위 갱신 | 5분 |

## 2. 표

마이그레이션 `20261231120000_add_friend_league_enums`, `20261231120100_add_friend_leagues`. 기존 표에서 바뀐 것은 `notification_preferences.friend_league`(기본 켜짐)와 `community_photo_cleanups`의 키 검사(`league-images/` 허용), 알림 종류·작업 이름의 enum 값 추가뿐이다.

| 표 | 한 줄 |
| --- | --- |
| `friend_leagues` | 이름, 상태(`active`·`paused`·`closed`), 방장, 현재 회차 번호, 연속 무거래 회차 수 |
| `friend_league_members` | (리그, 회원) 한 줄. 상태 `active`·`left`·`kicked`, 참가 계좌, 읽은 위치, 알림 선택, 알림 묶기 기록. 나가도 줄은 남는다 |
| `friend_league_rounds` | 회차. 상태 `running`·`closing`·`finalized`·`canceled`. 리그마다 `running`은 하나(부분 unique) |
| `friend_league_entries` | (회차, 회원) 성적 한 줄: 계좌, 기준 지수, 이월 지수, 초기화 순번, 현재 지수, 수익률, 순위, 첫 거래 시각, 나간 시각, 마감 지수, 확정 순위·수익률, 결과를 본 시각 |
| `friend_league_daily_records` | 멤버마다 KST 하루 한 줄: 순위, 순위 대상자 수, 수익률 |
| `friend_league_chats` | 리그마다 한 줄: 마지막 메시지 번호와 시각 |
| `friend_league_messages` | 메시지. (리그, 번호) unique, (보낸 사람, 요청 번호) unique, (리그, 거래 번호) unique |
| `friend_league_message_photos` | 사진 1~4장 |
| `friend_league_invite_links` | 링크와 코드 한 쌍 |
| `friend_league_invites` | 앱 친구에게 직접 보낸 초대 |
| `friend_league_code_attempts` | 틀린 코드 수 |
| `friend_league_reports` | 신고와 그때의 내용 |
| `user_blocks` | 회원 간 차단. 커뮤니티와 함께 쓴다(§11.2) |

DB가 직접 지키는 것: 확정된 성적과 끝난 회차는 trigger가 수정을 막는다. 예외는 결과를 본 시각과, 탈퇴한 회원의 연결을 끊는 것뿐이다(그때 계산에 쓴 지수도 함께 비운다, §15). 끝난 리그에는 방장이 없고, 나간 멤버에는 나간 시각이 있고, 처리한 신고에는 처리한 사람이 있다(CHECK).

## 3. 만들기, 참가, 나가기

- **계좌**: 자기 일반 계좌나 초보자 계좌(`active`)만. 시즌 계좌는 안 된다. 총자산이 0이면 `FRIEND_LEAGUE_ACCOUNT_EMPTY`, 지금 평가할 수 없으면 `FRIEND_LEAGUE_ACCOUNT_NOT_VALUED`(503). 참가할 때의 평가는 내 포트폴리오와 같은 전체 검사(`resolveLivePerformance`)다.
- **0%에서 시작한다.** 만들거나 참가한 순간의 지수가 기준이다. 중간에 들어온 사람도 자기 시작 시각부터 겨룬다. 가지고 있던 주식은 그대로 두고 그 뒤의 변화만 센다.
- **순위는 첫 체결 뒤부터다.** 참가한 뒤 현물 매수·매도나 선물 체결이 하나도 없으면 "거래 없음"이고 순위와 수익률이 없다.
- 이미 멤버면 참가 요청은 아무것도 바꾸지 않는다(`joined: false`). 만들기는 (회원, `clientRequestId`)로 한 번만 되고, 같은 번호에 다른 이름이면 `409 FRIEND_LEAGUE_IDEMPOTENCY_CONFLICT`다.
- **나가기**: 그 순간의 값으로 평가해 보고, 안 되면 마지막 저장값으로 남는다. 나간 뒤에도 그 회차 순위표에 "나감"으로 남는다(거래가 없었으면 빠진다). 방장이 나가면 가장 먼저 참가한 사람이 이어받는다. 마지막 사람이 나가면 리그가 닫히고 회차는 `canceled`다.
- **같은 회차에 다시 들어오면** 처음 기준과 계좌 그대로다. 다른 계좌면 `409 FRIEND_LEAGUE_ACCOUNT_FIXED`(응답 `details.tradingAccountId`에 쓸 계좌). 나가 있던 동안의 거래도 같은 수익률에 들어간다. 나갔다 들어와서 손실을 지울 수 없다.
- **계좌 바꾸기**(`PUT /:id/account`): 지난 회차의 계좌를 그대로 이어받은 회차(자동으로 이어진 회차, 방장이 다시 시작한 회차)에서 첫 거래 전에만. 바꾼 순간이 새 기준이다. 그 회차에 직접 계좌를 골라 들어온 사람은 회차가 끝날 때까지 바꿀 수 없다.
- 회차가 바뀌는 자정 직후 약 1분은 참가와 계좌 변경이 `409 FRIEND_LEAGUE_ROUND_CHANGING`이다.

## 4. 수익률과 초기화

```
수익률(%) = (이월 지수 × 현재 지수 ÷ 기준 지수 − 1) × 100
```

지수는 계좌의 초기화 순번(epoch) 안에서만 비교한다. 성적 줄에는 지수가 어느 순번의 것인지 함께 저장한다.

- **초기화할 때**: `이월 = 이월 × 마감 지수 ÷ 기준 지수`, `기준 = 현재 = 1`, 순번 + 1. −40%에서 초기화하고 +10%가 되면 0.6 × 1.1 − 1 = −34%다.
- 세 초기화(광고 보상, 시즌 참여, 시즌 무료)가 모두 지나는 `applyGeneralAccountReset` 한 곳에서 `carryLeagueReturnsOverReset`을 부른다. 자기 SAVEPOINT 안에서 돌고, 잠긴 줄은 0.5초만 기다리며, 오류가 나면 이 부분만 되돌린다. **초기화는 어떤 경우에도 그대로 끝난다.**
- 놓친 이월은 잃지 않는다. 초기화 기록(`general_account_resets`)의 마감 총자산과 스냅샷으로 리그 작업이 같은 값을 나중에 다시 만든다(`LeagueEpochRepairService`). 순번이 다른 평가값은 쓰지 않는다.
- 광고 보상처럼 밖에서 들어온 돈은 기존 지수가 이미 빼고 계산한다. 리그 수익률에 더해지지 않는다.

## 5. 5분 집계

`LeagueWorker`(30초마다 확인, Ops lease `friend_league_cycle:current`, 한 서버만)가 다음을 한다.

1. 끝난 회차를 마감한다(§6).
2. 5분이 지났으면 진행 중인 모든 회차의 순위를 새로 쓴다.
3. 한 시간에 한 번 보존 기간이 지난 것을 지운다(§14).

- 한 계좌가 여러 리그에 있어도 한 번만 평가한다. 시세 읽기를 나눠 쓰고, 동시에 평가하는 것은 4개까지다. 이번 회차에 거래하지 않은 멤버는 평가하지 않는다.
- 평가하지 못한 멤버는 마지막 값을 유지한다. 평가하는 사이에 돈이 들어오거나 초기화된 계좌의 값은 버린다.
- 순위와 차이는 **소수 둘째 자리까지 반올림한 수익률**로 비교한다. 같으면 같은 순위다(1, 1, 3).
- KST 자정이 지난 첫 갱신이 어제의 하루 기록을 남긴다. 어제까지 거래한 사람만, 그 사람들끼리의 순위다. 나간 멤버도 나갈 때의 값으로 들어간다.
- **1위 교체 안내**(채팅): 혼자 1위가 두 번 이어서 확인되면 한 번. 공동 1위와 회차의 첫 1위는 안내하지 않는다.
- 조회 API는 평가하지 않는다. 저장된 값만 읽는다.
- 마감이 있었거나 실패가 있으면 `ops_job_runs`에 남기고, 평범한 갱신은 한 시간에 한 번만 남긴다. 마감이나 갱신에 실패한 리그는 다음 번(30초 뒤)에 다시 한다.

## 6. 마감과 결과

### 6.1 순서

1. **넘기기**: KST 0시에서 1분이 지나면(늦게 저장되는 체결을 위해) 회차가 `closing`이 되고, 같은 트랜잭션에서 다음 회차가 만들어진다. 다음 회차의 시작 시각은 실행한 시각이 아니라 정확히 0시다. 무거래 회차가 2번째면 다음 회차 대신 리그가 `paused`가 된다.
2. **마감값**: 멤버마다 한 번 평가한다. 그 지수를 지난 회차의 마감값과 다음 회차의 기준값으로 **한 트랜잭션에** 쓴다. 그래서 빠지거나 두 번 세는 구간이 없다. 마감 뒤의 가격과 초기화는 지난 회차에 영향을 주지 않는다.
3. **확정**: 모두 마감되거나, 30분이 지나면 평가하지 못한 멤버는 마지막 저장값으로 확정한다. 마지막 날의 하루 기록, 확정 순위·수익률, 우승 문구를 저장하고 `finalized`가 된다.

각 단계는 할 일을 DB에서 찾으므로 여러 번, 늦게, 중간에 끊겨도 결과가 같다. `paused` 리그는 방장이 `POST /:id/restart`로 다시 시작한다(그 순간이 0%).

### 6.2 우승 문구 (`winner_text`, 확정할 때 한 번 정한다)

순위에 든 사람이 1명 이하면 없다. 위에서부터 처음 맞는 것 하나다. 닉네임은 들어가지 않는다.

1. 공동 1위 → 수익률까지 똑같은 공동 우승이에요
2. 같은 리그에서 2번 이상 이어서 우승 → N번 연속 우승했어요
3. 우승자의 수익률이 0% 미만 → 모두 힘들었던 2주, 가장 잘 버텼어요
4. 마지막 날 전날 1위가 아니었음 → 마지막 날 역전으로 1위에 올랐어요
5. 첫날 뒤 어느 날 꼴찌였음(그날 3명 이상) → 꼴찌에서 1위까지 올라왔어요
6. 첫날 참가했고 기록된 모든 날 1위 → 2주 내내 1위를 지켰어요
7. 2위와 0.5%p 이하 → 단 X%p 차이로 이겼어요 / 10%p 이상 → 2위를 X%p 차이로 따돌렸어요
8. 끝까지 이어진 1위가 2일째 이후에 시작 → N일째부터 1위를 놓치지 않았어요
9. 그 밖 → 가장 높은 수익률로 우승했어요

### 6.3 결과를 보는 것

- `unseenResults`는 끝까지 참가한 멤버에게 리그마다 가장 최근 하나만 준다. `POST /:id/rounds/:roundId/seen`이 그 회차와 그 전 회차를 모두 본 것으로 표시한다.
- 나간 멤버도 자기가 참가했던 끝난 회차는 계속 볼 수 있다. 진행 중인 회차와 채팅은 볼 수 없다.

## 7. 방장

방장만 할 수 있고, 아니면 `403 FRIEND_LEAGUE_OWNER_ONLY`다.

- **내보내기**: 이번 회차 성적과 하루 기록이 지워지고, 남은 사람끼리 오늘과 지난 날의 순위를 다시 매긴다. 방장이 다시 허락하기 전에는 어떤 초대로도 못 들어온다(`403 FRIEND_LEAGUE_REMOVED`). 허락하면 새 멤버처럼 0%에서 시작한다. 끝난 회차의 결과는 그대로다.
- **방장 넘기기**, 멈춘 리그 **다시 시작하기**.
- 나가거나 내보내진 사람이 만든 링크, 코드, 직접 초대는 그 순간 끝난다.

## 8. 채팅

### 8.1 메시지

- 글은 500자까지, 사진은 1~4장(커뮤니티 사진과 같은 검사와 다시 저장), 공유한 매매, 서버가 쓰는 안내 줄. 링크는 커뮤니티와 같은 규칙으로 막는다(`COMMUNITY_LINK_NOT_ALLOWED`). 전송 횟수 제한은 없다.
- 커뮤니티 이용 규칙에 동의한 사람만 쓴다. 커뮤니티 이용 제한은 채팅 쓰기도 막는다(읽기는 된다).
- 같은 `clientRequestId`는 언제나 한 메시지다. 다시 보내면 처음 만든 메시지를 `replayed: true`로 돌려준다. 내용이 다르면 `409`.
- 메시지 번호(`seq`)는 리그마다 1씩 커진다. 참가하기 전의 메시지는 보이지 않는다(`visible_after_seq`). 60일이 지난 메시지는 지우기 전이라도 읽을 때 뺀다.
- 지운 메시지는 자리만 남고 글, 사진, 매매가 바로 비워진다. 신고가 열려 있으면 사진은 처리될 때까지 남는다.
- 읽지 않은 수는 남이 보낸 메시지만 100까지 센다(안내 줄, 지운 것, 차단한 사람 제외).

메시지 모양:

```
{ messageId, seq, kind: text|photo|trade|system, sentAt, state: shown|deleted|blocked,
  sender: { memberId, nickname, profileImageUrl, isMe, … } | null, clientRequestId | null,
  body | null, photos: [{ url, width, height }], trade | null,
  system: { event, subject, object, endDate } | null }
```

`blocked`면 보낸 사람과 내용이 비어 있다. 안내 줄의 사건은 `round_started`, `round_ended`, `paused`, `joined`, `left`, `removed`, `owner_changed`, `leader_changed`다. 닉네임은 저장하지 않고 읽을 때 붙인다(탈퇴했으면 "탈퇴한 회원").

### 8.2 읽기

`GET messages`는 `before`(이전)나 `after`(이후) 하나만 받는다. 30개씩, 최대 50개. `GET media`는 사진과 공유한 매매만 최신순이다.

### 8.3 공유한 매매

`POST messages/trades { clientRequestId, tradeKey, body? }`. 앱은 어떤 거래인지만 말한다. 서버가 **그 리그에 참가한 계좌**의 체결을 다시 읽어([거래 완료 계약](completed-trades-share-contract.md)) 종목, 행동(`매도`·`일부 매도`·`롱 종료`·`숏 일부 종료`·`롱 강제청산` 등), 수익률만 저장한다. 금액, 수량, 가격은 채팅에 남지 않는다.

- 그 계좌의 끝난 거래가 아니거나 수익률이 없으면 `409 FRIEND_LEAGUE_TRADE_NOT_SHAREABLE`.
- 같은 거래는 한 방에 한 번(`409 FRIEND_LEAGUE_TRADE_ALREADY_SHARED`). 메시지를 지우면 다시 올릴 수 있다. "같은 거래"는 서버가 정한 번호로 가린다: 다 판 보유는 마지막 매도 주문, 선물은 포지션 또는 그 종료 체결.

### 8.4 실시간

앱의 WebSocket 하나(`/api/v1/ws`)에 채널 `friend_league`를 더했다. 시세 채널과는 소켓만 같이 쓴다.

| 보내기 | 받기 |
| --- | --- |
| `{type:'subscribe', channel:'friend_league', leagueId}` | `subscribed {lastSeq}` 또는 `subscription_error {code}` |
| `{type:'unsubscribe', …}` | `unsubscribed` |

| 서버가 보내는 것 | 뜻 |
| --- | --- |
| `friend_league_messages {after, upTo, messages}` | 새 메시지. 앱이 `after`까지 읽지 않았으면 HTTP로 채운다 |
| `friend_league_sync` | 방을 HTTP로 다시 읽는다(20개 넘게 밀렸거나, 연결이 끊겼거나, 한꺼번에 지워졌을 때) |
| `friend_league_message_deleted {messageId}` | 한 메시지가 지워졌다 |
| `friend_league_updated` | 순위, 멤버, 회차가 바뀌었다 |
| `unsubscribed {reason:'not_member'}` | 더는 멤버가 아니다 |

구독할 때 멤버인지 확인하고, **메시지를 보낼 때마다 다시 확인한다.** 나가거나 내보내지면 모든 서버에서 바로 끊는다. 서버끼리는 Redis pub/sub `friend-league:events`로 번호만 주고받고 내용은 각 서버가 DB에서 읽는다. Redis가 없으면 같은 서버의 소켓에만 바로 가고, 나머지는 앱이 HTTP로 읽는다. 한 소켓이 여는 방은 5개까지다.

## 9. 초대

초대는 "어떤 계좌로 참가할까요"까지만 데려간다. 참가는 따로 누른다. 어느 방법이든 정원, 3개 제한, 내보낸 기록을 다시 확인한다.

### 9.1 링크와 코드

- 멤버마다 한 쌍, 24시간. 남은 시간이 있으면 같은 것을 준다. 토큰은 32바이트 난수, 코드는 헷갈리는 글자(0, O, 1, I, L)를 뺀 6자다.
- 틀린 코드는 첫 오류부터 10분에 10번까지. 그 뒤에는 맞는 코드도 `429 FRIEND_LEAGUE_TOO_MANY_CODES`다. 이미 끝난 코드(`410 FRIEND_LEAGUE_INVITE_EXPIRED`)는 세지 않는다.

### 9.2 앱 친구에게 직접

서로 수락한 친구에게만, 7일. 어느 쪽이든 닉네임으로 차단했으면 친구가 아닌 것과 같은 답(`FRIEND_LEAGUE_NOT_FRIEND`)이다. 거절하면 그 리그에서 온 초대가 모두 거절되고, 보낸 사람에게는 7일 동안 "초대함"으로 보인다.

### 9.3 `/api/v1` 밖의 네 주소 (로그인 없이 열린다)

| 주소 | 답 |
| --- | --- |
| `GET /l/:token` | 앱을 여는 페이지. 살아 있는 링크면 리그 이름을 보여준다(200), 끝난 링크면 410. DB를 못 읽으면 이름 없이 200 |
| `GET /l/logo.jpg` | 미리보기 그림 |
| `GET /.well-known/assetlinks.json` | Android App Links |
| `GET /.well-known/apple-app-site-association` | iOS Universal Links |

- 페이지는 저장되지 않고(`no-store`) 주소를 밖으로 넘기지 않는다(`no-referrer`). 외부 스크립트와 그림을 쓰지 않는다(CSP nonce).
- 아래 두 파일은 운영자가 값을 넣어야만 나온다. **없거나 모양이 틀리면 404다.**

| 환경변수 | 값 | 어디서 찾나 |
| --- | --- | --- |
| `APP_LINK_BASE_URL` | 링크의 앞부분. 없으면 `https://trading-app-qtsw.onrender.com` | 배포한 서버 주소. 앱의 `associatedDomains`·`intentFilters`와 같아야 한다 |
| `APP_LINK_APPLE_TEAM_ID` | 10자 | developer.apple.com › Account › Membership details |
| `APP_LINK_ANDROID_SHA256` | 콜론으로 나눈 32바이트. 쉼표로 여러 개 | Play Console › 앱 무결성 › 앱 서명 › 앱 서명 키 인증서의 SHA-256 |

## 10. 알림

알림 설정의 "친구 리그" 하나(`friendLeague`)와, 리그마다 "새 메시지"·"순위 변동" 스위치가 있다. 새 메시지의 처음 값은 10명 이하 리그는 켜짐, 11명 이상은 꺼짐이다. 순위 변동은 켜짐이다.

| 종류 | 언제 | 문구 (제목 / 내용) |
| --- | --- | --- |
| `friend_league_message` | 읽지 않은 새 메시지. 리그마다 3분에 한 번 | 리그 이름 / `OO님의 새 메시지`, `새 메시지 N개` |
| `friend_league_rank` | 다른 멤버가 나를 제쳤을 때. 리그마다 3시간에 한 번, KST 22~8시 제외 | 리그 이름 / `OO님이 나를 제쳤어요. 지금 N위예요.` |
| `friend_league_invite` | 직접 초대를 받았을 때 | 친구 리그 초대 / `OO님이 '리그'에 초대했어요.` |
| `friend_league_result` | 결과가 확정됐을 때, 끝까지 참가한 멤버 | 리그 이름 / `2주 리그 결과가 나왔어요.` |
| `friend_league_removed` | 방장이 내보냈을 때 | 친구 리그 / `방장이 '리그'에서 나를 내보냈어요.` |

- **메시지 내용과 금액은 어떤 알림에도 넣지 않는다.** 닉네임으로 차단한 사람의 메시지와 초대는 알리지 않는다. 나를 제친 사람 중 차단한 사람은 이름을 쓰지 않고 사람 수에만 넣는다(모두 차단한 사람이면 `순위가 바뀌었어요. 지금 N위예요.`).
- 보내기 직전에 멤버인지, 초대가 살아 있는지 다시 확인한다(`invalidLeagueSources`).
- 한 번에 보낼 자리는 체결·청산 → 리그 → 공지 순서로 쓴다. 대화가 많아도 거래 알림이 늦어지지 않는다.

## 11. 신고와 차단

### 11.1 채팅 신고

- 메시지(`messageId`)나 멤버(`memberId`) 하나, 이유는 커뮤니티와 같은 7가지, 메모 200자, 한 시간에 10번. 규칙에 동의하지 않았거나 이용이 제한된 사람도 할 수 있다. 신고와 함께 차단할 수 있다(`block: true`).
- **그때 보이던 내용을 신고에 함께 저장한다.** 글쓴이가 바로 지워도 남는다. 멤버를 신고하면 신고한 사람이 볼 수 있는 최근 글 5개까지(사진 제외).
- 관리자: `GET /operator/friend-leagues/reports`, `GET …/:id`, `POST …/:id/remove-message`(모두에게서 삭제), `POST …/:id/resolve`(처리 완료). 같은 메시지의 신고는 함께 처리된다. **누가 신고했는지는 관리자에게도 주지 않는다.** 이용 제한은 기존 커뮤니티 제한을 쓴다.

### 11.2 회원 간 차단 (커뮤니티와 채팅이 함께 쓴다)

- 앱은 글, 댓글, 멤버 중 하나를 가리키기만 하고 종류는 서버가 정한다: 닉네임으로 쓴 글과 멤버는 `member`, 익명 글은 `anonymous`.
- **익명 차단은 그 사람의 익명 글과 댓글만 숨긴다.** 채팅, 친구, 닉네임으로 쓴 글에는 아무 변화가 없고, 차단 목록에도 "익명 작성자"와 날짜뿐이다. 두 종류를 이어서 볼 수 있는 답은 어디에도 없다. 자세한 것은 [커뮤니티 계약](community-api-contract.md) §3.7.
- 닉네임 차단은 서로의 친구 관계와 대기 중인 친구 요청·리그 초대를 끝낸다. 채팅에서는 그 사람의 메시지가 가려진다. **순위표와 그래프에는 그대로 나온다**(함께 겨루는 결과이므로).
- 상대에게 알리지 않는다. 상대가 친구를 요청하면 "지금은 보낼 수 없어요"(`FRIEND_REQUEST_UNAVAILABLE`)뿐이다.

## 12. 잠금과 동시 실행

어디서나 같은 순서다.

```
users → (두 회원 advisory) → trading_accounts → friend_leagues → 회차 → 성적·멤버 → friend_league_chats
```

- 리그 줄은 `FOR NO KEY UPDATE`로 잠근다. 리그를 가리키기만 하는 것(메시지, 신고)은 기다리지 않는다. `FOR UPDATE`면 메시지를 보내는 쪽(채팅 줄을 잡고 리그를 확인)과 마감(리그를 잡고 채팅 줄을 기다림)이 서로 기다린다.
- **새 회차**는 리그를 잡은 채 멤버들의 계좌를 가리키는 줄을 만든다. 누군가의 주문이나 초기화가 길어지면 0.5초 안에 그만두고 다음 번에 다시 한다(`startNextRound`). 그래서 한 사람의 긴 주문이 리그를 거쳐 다른 멤버의 주문을 늦추지 않는다.
- **회원탈퇴만 순서가 다르다**: 그 회원이 참가했던 리그를 계좌보다 먼저 잠근다. 새 회차가 그 계좌를 확인하는 동안 서로 기다리지 않게 하려는 것이다. 같은 회원의 참가·계좌 변경과는 `users` 잠금이 먼저 줄을 세운다.
- 계좌 평가는 항상 리그를 잠그기 전에 한다.
- 주문, 체결, 청산, 환전, 시즌 코드는 리그 표를 읽거나 잠그지 않는다. 초기화만 §4의 이월을 한다.

## 13. HTTP

모두 `/api/v1`, Bearer 인증, `{ success, data }` / `{ success: false, error: { code, message } }`.

### 13.1 경로

| 경로 | 답 |
| --- | --- |
| `GET /friend-leagues` | `{ leagues[], maxLeagues, maxMembers, invites[], unseenResults[], hasFormerResults }`. 리그 줄: `leagueId, tradingAccountId, name, status, isOwner, memberCount, daysLeft, rank, returnRate` |
| `POST /friend-leagues` | `{ name, tradingAccountId, clientRequestId }` → `{ leagueId, created }` |
| `GET /friend-leagues/accounts` | 고를 수 있는 계좌와, 시즌 참여가 먼저 필요한지 |
| `GET /friend-leagues/home` | 홈 카드 하나 `{ result, league }` |
| `GET /friend-leagues/results` | 끝난 회차 전부(나간 리그 포함) |
| `GET /friend-leagues/:id` | `{ league, round, headline, standings[], large, graph, me, hasPastRounds, chat }` |
| `POST /:id/viewed` · `DELETE /:id/membership` · `PUT /:id/account` · `POST /:id/restart` | 마지막으로 본 리그 · 나가기 · 계좌 바꾸기 · 다시 시작 |
| `GET /:id/members` · `POST /:id/members/:memberId/remove`·`allow`·`owner` | 멤버(내보낸 멤버는 방장에게만) · 내보내기 · 다시 허락 · 방장 넘기기 |
| `GET /:id/rounds` · `GET /:id/rounds/:roundId` · `POST …/seen` | 끝난 회차 · 결과 · 봤음 |
| `GET /:id/messages` · `GET /:id/media` · `POST /:id/messages` · `…/photos` · `…/trades` · `DELETE /:id/messages/:messageId` | §8 |
| `POST /:id/read { seq }` · `PUT /:id/notifications { messages?, rank? }` · `POST /:id/reports` | 읽음 · 알림 · 신고 |
| `POST /friend-leagues/join/preview` · `POST /friend-leagues/join` | `code`·`token`·`inviteId` 중 하나 |
| `POST /friend-leagues/invites/:inviteId/decline` · `POST /:id/invite-link` · `GET /:id/friends` · `POST /:id/invites { userId }` | §9 |
| `GET /blocks` · `POST /blocks` · `DELETE /blocks/:blockId` | §11.2 |

### 13.2 오류

| HTTP | code |
| --- | --- |
| 400 | `INVALID_FRIEND_LEAGUE_NAME` · `INVALID_FRIEND_LEAGUE_REQUEST` · `INVALID_FRIEND_LEAGUE_MESSAGE` · `INVALID_FRIEND_LEAGUE_REPORT` · `INVALID_USER_BLOCK` |
| 403 | `FRIEND_LEAGUE_OWNER_ONLY` · `FRIEND_LEAGUE_REMOVED` |
| 404 | `FRIEND_LEAGUE_NOT_FOUND`(멤버가 아닐 때도) · `…_MEMBER_NOT_FOUND` · `…_ROUND_NOT_FOUND` · `…_MESSAGE_NOT_FOUND` · `…_REPORT_NOT_FOUND` · `…_CODE_NOT_FOUND` · `USER_BLOCK_NOT_FOUND` · `USER_BLOCK_TARGET_NOT_FOUND` · `APP_LINK_NOT_SET`(§9.3의 두 파일) |
| 409 | `…_ACCOUNT_NOT_ALLOWED` · `…_ACCOUNT_EMPTY` · `…_ACCOUNT_FIXED` · `…_FULL` · `…_LIMIT_REACHED` · `…_ALREADY_MEMBER` · `…_ROUND_CHANGING` · `…_NOT_PAUSED` · `…_IDEMPOTENCY_CONFLICT` · `…_NOT_FRIEND` · `…_TRADE_NOT_SHAREABLE` · `…_TRADE_ALREADY_SHARED` · `…_SELF_REPORT` · `USER_BLOCK_SELF` |
| 410 | `FRIEND_LEAGUE_INVITE_EXPIRED` |
| 429 | `FRIEND_LEAGUE_TOO_MANY_CODES` |
| 503 | `FRIEND_LEAGUE_ACCOUNT_NOT_VALUED` |

글과 사진의 검사, 규칙 동의, 이용 제한, 신고 횟수는 커뮤니티의 오류 코드를 그대로 쓴다(`COMMUNITY_*`).

### 13.3 멤버에게 보이는 것

닉네임, 사진, 계좌 종류, 순위, 수익률(소수 둘째 자리), 하루마다의 수익률 점, 나갔는지. **금액, 보유 종목, 주문, 이메일, 회원 ID는 주지 않는다.** 멤버를 가리킬 때는 `memberId`를 쓴다. 직접 초대 목록만 앱 친구의 `userId`를 쓴다(친구 목록에 이미 있는 값).

## 14. 보존 기간

리그 작업이 한 시간마다 작은 묶음(500개)으로 지운다. `DATA_RETENTION_CLEANUP_ENABLED=false`면 함께 멈춘다.

| 무엇 | 언제 |
| --- | --- |
| 메시지, 사진, 공유한 매매 | 보낸 지 60일. 열린 신고가 있으면 처리될 때까지. 사진 파일은 `community_photo_cleanups`가 지운다 |
| 신고에 저장한 내용 | 처리된 신고는 메시지와 같은 60일 |
| 처리된 신고 | 신고한 지 1년 |
| 끝난 링크와 초대 | 만료된 지 30일 |
| 틀린 코드 기록 | 1일 |
| 메시지 알림 기록 | 7일(다른 알림은 30일) |
| 닫힌 리그 | 참가했던 사람이 모두 탈퇴하면 통째로 |

순위와 결과는 리그가 있는 동안 남는다.

## 15. 회원탈퇴

한 트랜잭션 안에서 `prepareLeagueAccountDeletion` 뒤에 행을 지운다([계정 삭제 계약](account-deletion-contract.md) §5.3).

- **지운다**: 메시지, 사진(파일은 영수증에 연결), 공유한 매매, 초대, 링크, 읽음·알림 기록, 멤버 줄, 자기가 한 차단과 닉네임으로 당한 차단, 처리된 신고.
- **진행 중·마감 중인 회차**: 성적을 지우고 남은 사람끼리 다시 순위를 매긴다. 참가는 "나가기"처럼 끝난다(§3).
- **끝난 회차**: 다른 멤버의 결과이므로 순위와 수익률은 남기고 이름은 "탈퇴한 회원"이다. 회원·계좌 연결과 계산에 쓴 지수는 비운다. 순위가 없던 줄은 지운다.
- **열린 신고**: 신고한 사람이든 신고당한 사람이든 연결만 끊고 남긴다. 그 메시지는 채팅방에서 자리도 보이지 않는다. 처리하면 글, 사진, 메모가 지워진다.
- **남의 익명 차단 줄**은 연결만 끊고 목록에 남긴다. 사라지면 그 익명 글을 쓴 사람이 탈퇴했다는 것이 드러난다.
- 그 회원의 이름이 들어 있을 수 있는 알림 기록(그 회원의 메시지·초대, 그 리그들의 순위 변동)을 지운다.
- 커밋한 뒤 열려 있는 방에 `friend_league_sync`를 보내 화면에서도 사라지게 한다.

## 16. 앱

- 탭: 가운데 탭이 모든 모드에서 "리그"(`랭킹`·`친구 리그`·`커뮤니티`, 초보자 계좌는 `친구 리그`·`커뮤니티`)다. 전에는 시즌이 없거나 초보모드면 "커뮤니티"였다. 기존 화면 이름과 알림·링크는 그대로 열린다. 예전 앱도 이 서버에서 그대로 돈다(응답 필드를 지우거나 바꾸지 않았다).
- 초기화 확인 창은 `GET /friend-leagues`에서 그 계좌로 참가 중인 리그를 찾아 "초기화해도 리그 수익률은 이어진다"고 알려준다. 읽지 못해도 초기화는 된다.
- 링크로 앱이 열리게 한 설정(`app.json`의 `associatedDomains`·`intentFilters`, Android 매니페스트와 `MainActivity.kt`)과 사진 권한 문구는 **새 앱 빌드부터** 적용된다.

## 17. 운영과 검증

- **순서**: 서버(마이그레이션 포함)를 먼저 배포하고 앱을 올린다. 마이그레이션은 더하기만 한다. 큰 표(`push_notifications`, `orders`)의 인덱스는 새로 만들지 않는다.
- **끄기**: 리그가 하나도 없으면 30초마다 짧은 조회 두 번뿐이다. 알림은 기존 `PUSH_NOTIFICATIONS_ENABLED`를 따른다.
- **볼 것**: `ops_job_runs`의 `friend_league_cycle`(실패 코드 `FRIEND_LEAGUE_ROUNDS_FAILED`, `FRIEND_LEAGUE_CYCLE_FAILED`), 로그 `friend_league_roll_failed`·`friend_league_close_failed`·`friend_league_publish_failed`·`friend_league_accounts_not_valued`·`friend_league_reset_carry_deferred`.
- **통합 테스트**(로컬 `*_test` DB만): `integration:friend-league`(수익률, 세 초기화, 마감, 동시 참가, 주문에 양보), `-chat`, `-safety`, `-invite`, `-trade`, `-deletion`. 모두 CI에서 돈다.
