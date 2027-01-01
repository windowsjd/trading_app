# 실제 폰에서 확인할 것

컴퓨터에서는 확인할 수 없는 네 가지입니다: 카카오톡에서 링크로 앱 열기, 알림, 사진 보내기, 우승자 화면의 부드러움. 위에서부터 순서대로 하면 됩니다.

## 1. 먼저 넣을 값 세 가지

Render › 서버 서비스 › **Environment**에 넣습니다.

| 이름 | 무엇인가 | 어디서 찾나 |
| --- | --- | --- |
| `APP_LINK_BASE_URL` | 서버 주소 | Render 서비스 화면 맨 위의 `https://….onrender.com`. 지금 주소(`https://trading-app-qtsw.onrender.com`) 그대로면 **넣지 않아도 된다** |
| `APP_LINK_APPLE_TEAM_ID` | Apple Team ID (영문과 숫자 10자) | developer.apple.com › Account › **Membership details** › Team ID |
| `APP_LINK_ANDROID_SHA256` | Android 서명 지문 (콜론으로 이어진 긴 글자) | Play Console › 앱 선택 › **앱 무결성** › 앱 서명 › **앱 서명 키 인증서**의 SHA-256 |

- Android 지문은 "업로드 키"가 아니라 **"앱 서명 키"** 것이어야 합니다. 둘이 나란히 있어서 헷갈리기 쉽습니다.
- 스토어가 아니라 EAS에서 받은 APK로 시험하면 그 APK는 업로드 키로 서명되어 있습니다. 그때는 두 지문을 쉼표로 이어서 넣습니다.
- 서버 주소를 바꾸면 앱에도 그 주소를 넣고(`frontend/app.json`의 `associatedDomains`와 `intentFilters`, `AndroidManifest.xml`) 새로 빌드해야 합니다.
- 뒤의 두 값이 없어도 나머지 기능은 모두 됩니다. 링크를 누르면 앱이 바로 열리는 대신 안내 페이지의 "앱에서 열기"를 거칩니다.

## 2. 준비

1. 서버를 먼저 배포합니다(DB 마이그레이션 포함). 앱은 그다음입니다.
2. 컴퓨터 브라우저로 아래 두 주소를 엽니다. 글자가 나오면 됩니다. **404면 1번의 값이 없거나 모양이 틀린 것**입니다.
   - `https://trading-app-qtsw.onrender.com/.well-known/apple-app-site-association`
   - `https://trading-app-qtsw.onrender.com/.well-known/assetlinks.json`
3. 앱을 새로 빌드합니다. iPhone은 빌드할 때 Associated Domains 권한을 추가하라고 나오면 허락합니다.
4. 폰 두 대(iPhone과 Android 하나씩이면 가장 좋다)에 새 앱을 설치하고 서로 다른 계정으로 로그인합니다. 아래에서 A와 B라고 부릅니다.
   - 폰은 앱을 **설치할 때** 2번의 두 파일을 확인합니다. 값을 넣기 전에 깔아둔 앱은 지우고 다시 설치합니다.

## 3. 카카오톡 링크로 앱 열기

1. A: **리그 › 친구 리그 › 리그 만들기**에서 리그를 만들고 **친구 초대 › 초대 링크 보내기**로 B에게 카카오톡을 보냅니다.
2. B: 카카오톡에서 링크를 누릅니다.
   - 앱이 바로 열리거나, 안내 페이지가 먼저 뜨고 **앱에서 열기**를 누르면 앱이 열립니다. **둘 다 정상입니다.** 카카오톡은 링크를 자기 안의 브라우저로 여는 경우가 많습니다.
   - 앱에 "초대 확인" 화면과 리그 이름이 나옵니다. **참가하기를 누르기 전에는 참가되지 않아야 합니다.**
3. B로 아래 경우도 한 번씩 해봅니다.

| 상황 | 이렇게 되어야 한다 |
| --- | --- |
| 앱을 완전히 닫고 링크를 누름 | 앱이 켜지면서 초대 확인 화면이 나온다 |
| 로그아웃하고 링크를 누름 | "친구 리그 초대를 받았어요" 안내가 뜨고, 로그인하면 초대 확인 화면이 나온다 |
| 앱을 지우고 링크를 누름 | 안내 페이지의 "설치하기"가 스토어를 연다. 설치한 뒤에는 링크를 다시 눌러야 한다 |
| 만든 지 24시간이 지난 링크를 누름 | 초대가 끝났다고 나온다 |

## 4. 알림

준비: Render의 `PUSH_NOTIFICATIONS_ENABLED`가 켜져 있고, B가 **MY › 설정**의 알림에서 "친구 리그"를 켜고 폰의 알림도 허락한 상태.

1. B가 앱을 닫습니다. A가 채팅에 메시지를 보냅니다 → 5~15초쯤 뒤 B에게 `OO님의 새 메시지`가 옵니다. 알림에 **메시지 내용이 보이면 안 됩니다.**
2. A가 바로 몇 개 더 보냅니다 → 알림이 계속 울리지 않고, 3분에 한 번 `새 메시지 N개`로 묶여 옵니다.
3. B가 알림을 누릅니다 → 그 리그의 채팅방이 열립니다.
4. B가 채팅방 설정에서 "새 메시지"를 끕니다 → A가 보내도 오지 않습니다.
5. 순위 알림: 두 사람 모두 거래한 상태에서 A가 B를 제치면 다음 집계(최대 5분) 뒤에 옵니다. 리그마다 3시간에 한 번이고 **밤 10시부터 아침 8시까지는 오지 않는 것이 정상**입니다.

## 5. 사진

1. A가 채팅의 **+**로 사진을 한 장, 이어서 여러 장 보냅니다 → B에게 보이고, 누르면 크게 열립니다.
2. iPhone에서는 처음에 권한을 묻는 문구가 자연스러운지 봅니다.

## 6. 우승자 화면

**거래한 사람이 2명 이상인 회차가 끝난 뒤** 친구 리그를 처음 열 때 한 번 나옵니다. 회차는 2주 뒤 밤 12시에 끝나고, 결과는 몇 분 안에 나옵니다(시세가 끊겨 있으면 최대 30분).

볼 것:

- 왕관이 위에서 떨어져 살짝 튕기고, 이름과 수익률이 뒤따라 올라온다.
- 폭죽 열 발이 터지는 5초 남짓 동안 화면이 끊기지 않는다. 오래된 Android 폰에서 특히 본다.
- 폭죽이 터지는 중에도 버튼과 ✕가 바로 눌린다.
- 다른 앱에 갔다 돌아와도 멈추거나 폭죽이 몰려 터지지 않는다.
- 폰 설정에서 "동작 줄이기"를 켜면 움직임 없이 폭죽 두 발이 터진 그림만 보인다.
- 닫고 다시 들어가면 이 화면은 다시 나오지 않는다. 결과는 "지난 리그 결과 보기"에서 볼 수 있다.

가장 쉬운 방법은 폰 두 대로 테스트 리그를 만들어 한 번씩 거래해 두고, 2주 뒤에 보는 것입니다.

### 2주를 기다리지 않고 보기 (내 컴퓨터의 개발용 DB에서만)

> **운영 DB에서는 절대 실행하지 않습니다.** 실제 회원의 리그가 끝나버리고, 확정된 성적은 되돌릴 수 없습니다.

1. 개발용 DB에 이번 마이그레이션을 적용합니다. `backend/`에서 **주소를 반드시 앞에 적습니다.** 적지 않으면 `backend/.env.local`에 있는 **운영 DB에 적용됩니다.**

   ```bash
   DATABASE_URL="<backend/.env.development에 있는 localhost 주소>" pnpm exec prisma migrate deploy
   ```

2. 서버와 앱을 켭니다. 이 도구는 내 컴퓨터의 DB만 씁니다(`backend/docs/local-season-test.md`).

   ```bash
   pnpm local:season backend
   pnpm local:season web
   ```

3. 두 계정으로 같은 리그에 참가하고 코인을 한 번씩 시장가로 삽니다.
4. 개발용 DB에서 아래의 `리그 이름`을 바꿔 실행합니다. 1분쯤 뒤 회차가 끝나고 다음 회차가 시작됩니다. 이름이 같은 리그가 여러 개면 모두 끝납니다.

```sql
WITH target AS (
  SELECT r.id, r.end_at - ((now() AT TIME ZONE 'UTC') - interval '61 seconds') AS back
  FROM friend_league_rounds r JOIN friend_leagues l ON l.id = r.league_id
  WHERE l.name = '리그 이름' AND r.status = 'running'
), entries AS (
  UPDATE friend_league_entries e
  SET started_at = e.started_at - t.back, first_traded_at = e.first_traded_at - t.back
  FROM target t WHERE e.round_id = t.id
)
UPDATE friend_league_rounds r
SET start_at = r.start_at - t.back, end_at = r.end_at - t.back,
    ranking_captured_at = r.ranking_captured_at - t.back
FROM target t WHERE r.id = t.id;
```

브라우저에서는 순서와 모양만 확인할 수 있습니다. 부드러움은 폰에서 봐야 하고, 개발용 앱은 실제 앱보다 느리니 끊겨 보이면 실제 앱에서 다시 봅니다.

## 안 될 때

| 증상 | 먼저 볼 곳 |
| --- | --- |
| 링크를 눌러도 항상 페이지만 나온다 | 2번의 두 주소가 404인지, 앱을 값을 넣은 **뒤에** 설치했는지. iPhone은 Apple이 파일을 늦게 읽어 하루까지 걸리기도 한다 |
| "앱에서 열기"도 반응이 없다 | 설치된 앱이 이번 빌드가 맞는지 |
| 알림이 아예 안 온다 | 거래 체결 알림은 오는지. 그것도 안 오면 친구 리그가 아니라 알림 전체의 문제다 |
| 결과가 안 나온다 | 거래한 사람이 있는지, 서버의 시세가 들어오고 있는지 |
