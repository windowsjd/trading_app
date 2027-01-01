# Trading UI browser regression

2027-01-01 친구 리그: `friendLeagueBrowser.cjs` (출력 `FRIEND_LEAGUE_OUTPUT`, 전송은 `friendLeagueMocks.js`)가 전체 앱 픽스처로 리그 탭과 01~23(16 제외),
시안에 없는 화면(리그 목록, 지난 리그 결과, 채팅 메뉴·사진·확인 창, 관리자 신고)을 시안과 같은 이름·숫자로 검사한다. 화면마다 여섯 조합(320·390px, 글꼴 1·1.3·2배, Light/Dark, 긴 이름·큰 수)이다.
글자가 화면이나 자기 상자를 벗어나지 않는지, 가로로 밀리지 않는지, 버튼이 온전하고 44 이상인지 본다. 우승자 화면의 네 순간(`19-moments`)은 시계를 멈춰 놓고 찍는다.
- `FRIEND_LEAGUE_ONLY=01,05`는 이름이 그렇게 시작하는 화면만, `FRIEND_LEAGUE_WIDTHS=390`은 폭만, `FRIEND_LEAGUE_LANES=8`은 동시에 여는 페이지 수,
  `FRIEND_LEAGUE_SHOTS=0`은 스크린샷 없이 돌린다.
- 11(내보내기 확인)은 `10`이 함께 찍는다. 초대 링크 페이지(`/l/:token`)는 서버가 그려서 여기서 보지 않는다. 16(선물 종료 완료)은 `futuresCloseSheetBrowser.cjs`, 수익 공유 시트의 긴 값은 `tradeShareBrowser.cjs`,
  주문 완료 시트는 `marketExecutionBrowser.cjs`가 본다.
- 움직임의 부드러움, 키보드, 시스템 공유 창, 사진 고르기는 웹에서 확인할 수 없다.

2026-12-25 일반모드 시즌: `generalSeasonBrowser.cjs` (출력 `GENERAL_SEASON_OUTPUT`, 전송은 `generalSeasonMocks.js`)가 전체 앱 픽스처로 홈 시즌 줄·
다음 시즌 안내·초기화 시트, **새 시즌 참여**(위에서 아래까지 한 화면씩, 이어가기 선택, 취소될 주문, 초기화 확인 시트), 리그(진행 중·집계 중), 지난 시즌 결과,
전적의 모드 전환을 320/360/390/430px × 글꼴 1/1.3/2배 × Light/Dark에서 검사한다(강제 넘침 음성 대조 포함, 전체 348화면). 이어지는 흐름: 무료 초기화 1회,
이어가기(자동으로 한 번만 열림 → 닫기 → 지갑의 안내 → 선택 → 두 번 눌러도 요청 1건 → 재시작 없이 거래 가능), 초기화(별도 확인, 유실된 요청 재확인),
서버는 처리했지만 응답만 유실된 경우, 지난 시즌 결과가 화면을 켜 둔 채 확정되는 경우, 앱을 켜 둔 채 시즌이 시작·종료되는 경우.
`GENERAL_SEASON_QUICK=1`은 320/2배와 390/1배만, `GENERAL_SEASON_ONLY=<이름,이름>`은 그 화면·흐름만(예: `320/2/dark/true/entry,carryOver`; 폭별로 나눠 동시에
돌리면 약 10초), `GENERAL_SEASON_SHOTS=0`은 스크린샷 없이 돌린다.
- 2026-12-28 새 참여 흐름(시작 화면 → 시작 방법 또는 1,000만 원 안내 → 완료)에 맞춰 스크립트를 고쳤다. **고친 뒤 아직 실행하지 않았다.** 위의 348화면은 이전
  흐름의 기록이다. `<폭>/<글꼴>/<테마>/<긴 값>/start`와 `entryStart`는 1,000만 원만 있는 계정(`?untouched=1`)의 화면과 흐름이다.

2026-12-25 주문 확인 시트·탭 배치에 맞춘 갱신. 주문·마켓·보유 스크립트는 이제 주문/보유(포지션)/대기 탭, 비율 칩, 고정 하단, 확인 시트를 전제로 한다.
- 긴 스크립트는 나눠서 동시에 돌릴 수 있다(출력 폴더를 각각 지정). 폭: `HOME_MARKET_WIDTHS`(+ `--home-only`/`--market-only`),
  `FUTURES_BROWSER_WIDTHS`, `FUTURES_LAYOUT_WIDTHS`, `FUTURES_INTEGRATION_WIDTHS`, `TRADING_BROWSER_WIDTHS`(+ `TRADING_BROWSER_PART=layouts|flows`),
  `ORDER_METHOD_WIDTHS`, `SELL_ORDER_WIDTHS`, `ORDER_FLOWS_WIDTHS`, `ORDER_REVAMP_WIDTHS`, `HOLDINGS_BROWSER_WIDTHS`(빈 값 = 흐름만).
  부분: `BEGINNER_PARTS=A,B,R,V,C,D,E,F,G`, `BEGINNER_CASES=0,1,2`(B만).
- `orderFlowsBrowser.cjs` 9번 흐름은 주문 11경로(국내 시장가·지정가·조건·매도 지정가, 암호화폐 시장가·지정가·조건·조건 매도, 선물 시장가·지정가·조건)마다
  첫 누름 = 확인 시트만, 확인 전 요청 0건, 취소하면 입력 유지, 확인 버튼 두 번 연속 누름 = 주문 1건을 확인한다.
- 마켓 행을 누를 때는 로고 쪽(`{ x: 24, y: 24 }`)을 누른다. 행 가운데에는 관심종목 별이 올 수 있다.
- WSL처럼 시스템 시계가 뒤로 가는 환경에서는 `Animated.spring`이 `Date`를 써서 시트가 화면 밖(y ≈ 3×10⁷)에 남을 수 있다. 제품 결함이 아니다.
- 12-22 이전 소스에서도 이미 멈추던 스크립트는 갱신하지 않았다(HANDOVER 2026-12-25 (2)의 목록).

2026-12-24 주문 화면 통합 개편: `orderScreenRevampBrowser.cjs` (`ORDER_REVAMP_QUICK=1`, 출력 `ORDER_REVAMP_OUTPUT`)가
`tradingFixture.jsx`(국내 주식·긴 값·미국 주식·암호화폐 현물·긴 이름)와 `futuresFixture.jsx`(포지션 없음·격리·교차)를 320/360/390/430px ×
Light/Dark × 글꼴 1/2배 464화면으로 검사한다 — 헤더·밑줄 탭·고정 하단, 호가 38%/폼 62%와 접기, 주문 외 탭에서 하단 숨김·본문 전체 폭,
탭 이동 후 입력 유지, 글자 잘림·겹침·가로 스크롤·숫자 중간 줄바꿈 없음(강제 넘침·줄바꿈 음성 대조). `ORDER_REVAMP_WIDTHS=320`으로 폭을 나눈다.

2026-11-13 추가(공통: `NODE_PATH=<playwright@1.56·esbuild@0.25 설치 위치>/node_modules BROWSER_EXECUTABLE_PATH=<chrome-headless-shell>`;
한글 글꼴은 `fonts-nanum`의 `NanumBarunGothic.ttf` — 이 Chromium 1243의 글꼴 검사기는 `NanumGothic.ttf`를 거부한다):
- `signupConsentBrowser.cjs` (`SIGNUP_CONSENT_FONT`, 출력 `SIGNUP_CONSENT_OUTPUT`): 실제 SignupScreen·LegalDocumentScreen을
  `signupConsentFixture.jsx`(전송은 `authEmailMocks.js`)로 320/375/430px × 글꼴 1/2배 × Light/Dark 36화면 — 글자 잘림·가로 스크롤
  없음(강제 넘침 음성 대조), 세 체크박스 미체크·자세히 보기 터치 가능, 약관/방침의 요약→전문 순서·조항 제목·표 28행·돌아가기, 그리고 각
  체크박스는 자기만 바뀜, 자세히 보기는 이동만 하고 체크하지 않음, 빠진 동의 이름 안내·요청 없음, 세 개 체크 후 인증번호 요청.
- `chartMovesBrowser.cjs` (출력 `CHART_MOVES_OUTPUT`): `chartPriceLinesFixture.jsx`의 실제 CandlestickChart를 실제 마우스로 —
  hover/leave, 클릭 고정·hover와 leave에 유지·다음 클릭 해제·클릭은 차트를 움직이지 않음, 세로 드래그 60px → 넘겨받기 12px 뒤 48px
  이동·가격선 3개가 캔들과 같은 거리, 가로 80px = 고정 십자선이 정확히 80px 이동·가격 유지, 가격축 드래그는 가격만, `최신` 복원,
  휠 줌, 가로 스크롤 없음.
- `adminNoticeBrowser.cjs` (`ADMIN_NOTICE_FONT`, 출력 `ADMIN_NOTICE_OUTPUT`): `adminNoticeFixture.jsx`(전송 `adminNoticeMocks.js`)로
  공지 팝업·공지사항 관리 목록·공지 작성(긴 제목·요약·6문단+소제목, 팝업 선택, 미리보기, 게시 확인)·관리자 콘솔을 320/375/430px ×
  글꼴 1/2배 × Light/Dark 48화면 — 글자 잘림 없음(음성 대조), 팝업 카드가 화면 안(2배 글꼴은 568px 높이)·두 버튼 터치 가능·뒤 화면
  터치 차단, 확인 → 확인 기록 요청 후 닫힘.
- 참고: `authEmailBrowser.cjs`는 HEAD에서도 시작하지 못한다(LoginScreen의 `useBrowseAsGuest`가 navigation context를 요구, 2026-11-13
  확인). `authEmailMocks.js`에는 이번에 sessionOwnership의 나머지 내보내기만 더했다.


퀘스트 강조 영역(2026-11-10; 2026-12-25 안전영역·포인터 클릭 검증 보강)은 `NODE_PATH=/path/to/browser-tools/node_modules BROWSER_EXECUTABLE_PATH=…
node test/browser/questSpotlightBrowser.cjs` (`QUEST_SPOTLIGHT_CONFIGS=base,nav3,compact,mid,small,wide,large`, 기본 전부; 선택 `QUEST_SPOTLIGHT_THEME=light|dark`; 출력
`QUEST_SPOTLIGHT_OUTPUT`; 저장된 결과만 다시 판정은 `QUEST_SPOTLIGHT_REPORT=<quest-spotlight.json>`). 전체 앱 fixture(`mainTabHeadersFixture.jsx` + `beginnerMocks.js`)로 10개 퀘스트를 모든 단계까지 실제
화면·버튼으로 진행한다(390×844 · 390×844 상단 24/하단 48 inset · 320×740 글꼴 2배 Dark Reduced Motion · 360×780 글꼴 1.3배
inset 24 · 2026-11-11 추가: 320×640 inset 24/48 · 430×932 inset 24/48 · 390×844 글꼴 1.5배 inset 24/48). 스크립트는 단계마다 그 단계가 멈춰 표본이 찍힐 때까지 기다리고, 0.5초 이상 보인 단계가 표본 없이 지나가면 실패다.
표본마다 링이 보이는 대상 전체(상자와 그 안에 그려진 내용, 스크롤 뷰·시트로 잘린 만큼)를 감싸는지, 링이 화면 안인지, 카드가
화면과 시스템 안전 영역 안이고 대상과 겹치지 않는지를 확인한다(`cardInSafeArea`). 예외는 하나: 화면보다 큰 대상 옆에 가장 작은 카드조차 들어갈 자리가 없을 때(화면
기준으로 따로 계산) 그 카드가 여유가 큰 쪽 가장자리에 놓이는 것 — `↘ last resort`로 출력한다. 2026-11-11부터 여러 대상을
함께 둘 자리가 없는 단계는 한 번에 하나씩 가리키므로(`↘ one at a time`), 스크립트가 카드의 `다른 항목 보기`를 끝까지 눌러 대상마다
표본을 찍고, 한 번도 링을 받지 못한 대상이 있으면 실패다(`✗ never ringed`). 나뉘기 전 함께 있던 동안(카드가 자리를 기다리며
숨은 상태)은 `·`로만 출력한다. 현재 단계가 1초 이상 아무것도 그리지 않은 경우(`◌ blank while current`, 예: 입력 포커스 스크롤로
대상이 화면 밖)도 출력한다(부하가 큰 동시 실행에서 늘어나므로 단독 재실행으로 확인). 빌드 때만 esbuild onLoad로 overlay의 현재 view와 bridge의 대상 조회를 `globalThis`에 노출한다. 웹 fixture에서만
홈 헤더 퀘스트 배지(HEAD에서도 화면 밖 8px)에 포커스가 가면 가로 스크롤이 생길 수 있어 퀘스트마다 되돌린다. 키보드는 웹에서 재현할
수 없다.

수익 공유 카드·시트(2026-11-06)는 `NODE_PATH=/path/to/browser-tools/node_modules BROWSER_EXECUTABLE_PATH=…
node test/browser/tradeShareBrowser.cjs` (`TRADE_SHARE_QUICK=1`: 카드 3개·시트 320/390px만). 실제 TradeShareCard를
`tradeShareFixture.jsx`로 공유 이미지와 같은 1080×1920 격자(DPR 1)에 9개 시나리오(시안, 수익률, 대규모 손실·Short·125x·소수 가격,
수익률 대규모 손실, 원화 현물, 0 손익·긴 닉네임, 초대형 원화, 가격 근거 없음, 프로필 사진)로 그려 글자가 카드 안·잘림 없음(극단
닉네임의 2줄 말줄임만 note), 인스타그램 상하단 250px 밖, 블록 겹침 없음, 큰 숫자 색(수익 #14FA2A·손실 #FF3B4A·0 중립),
브랜드 문구, 분류 문구 없음을 확인하고, 실제 TradeShareSheet를 320/360/390/430px × 글꼴 1/1.5/2배 × Light/Dark에서 가로 스크롤·
라벨 잘림·화면 밖 없음, 시트가 화면 안(올라오는 동작이 멈춘 뒤 측정), 미리보기 9:16을 확인한다. 출력 `TRADE_SHARE_OUTPUT`.

차트 거래 가격선(2026-11-04)은 `NODE_PATH=/path/to/browser-tools/node_modules BROWSER_EXECUTABLE_PATH=…
node test/browser/chartPriceLinesBrowser.cjs` (`CHART_LINES_WIDTHS=320` for one width, `CHART_LINES_FONTS=1` for one font
scale). 실제 CandlestickChart를 `chartPriceLinesFixture.jsx`로 렌더링해 320/360/390px × Light/Dark × 글꼴 1x/2x × 시나리오 5개(떨어진
선·한 가격대 7개·범위 밖·수익률 없음·현재가와 같은 평단가) × USD/원화(120개)에서 왼쪽 라벨이 상자·플롯 안, 라벨끼리 겹침 없음, 선 수
(범위 밖은 선 없이 ▲/▼), 평단가는 왼쪽 = 부호 있는 수익률만(없으면 라벨 없음)·오른쪽 축 = 제목(`평단가`/`롱·숏 진입가`) 바로
아래 가격의 두 줄(가격 줄이 평단가 선 위, 현재가 상자를 비켜날 때 제외), 둘 다 빨강, 축 상자가 차트 안·두 줄 글자가 상자 안·현재가
상자와 눈금 글자와 겹치지 않음, P&L 문구 없음, 접근성 이름에 선 목록, 드래그 후 `최신` 버튼 아래
라벨을 확인하고 왼쪽 라벨·축 가격·축 제목의 최소 글자 크기를 출력한다. 출력 `CHART_LINES_BROWSER_OUTPUT`.

환전 시트(2026-11-04)는 `… node test/browser/fxSheetBrowser.cjs` (`FX_SHEET_QUICK=1`: 320px/2x only). 전체 앱
fixture(`beginnerMocks.js`, 일반 계정 `holdings=1`)에서 KRW 카드·화살표·USD 카드·비율·견적·환전하기 순서, 글자 없는 44dp 화살표와
선택 표시, 글자 넘침 없음, 받을 금액 입력 중 포커스·커서 유지와 보낼 금액 계산, 50% 비율(사용 가능 잔액 기준), 방향 전환 후 칸
유지·재계산·잔액 부족, 받을 금액 기준 실행의 quote `sourceAmount` = 화면의 보낼 금액을 확인한다. 출력 `FX_SHEET_BROWSER_OUTPUT`.

호가 고정 색상 회귀(2026-10-18)는 `orderBookColorsBrowser.cjs`를 사용한다.
기존 trading/futures fixture로 실제 화면을 렌더링하고, 320px × 글꼴 1/2배 ×
Light/Dark × 금융 색상 2설정의 16개 화면에서 Ask 빨강·Bid 파랑, 행 배경,
설정 변경 후 호가 값 유지를 확인한다. 기존 외부 esbuild/Playwright 환경과
`BROWSER_EXECUTABLE_PATH`를 재사용한다. `ORDER_BOOK_BROWSER_OUTPUT`으로 결과 위치를 지정한다.

문의 답변·주문 실패 화면 (2026-10-17; 운영진 문의 관리 2026-10-18) use `NODE_PATH=/path/to/browser-tools/node_modules
BROWSER_EXECUTABLE_PATH=… node test/browser/inquiryAnswerBrowser.cjs` (`INQUIRY_BROWSER_WIDTHS=320` for one width).
The production InquiryScreen (long answered/pending rows, all pages, a filled long form;
with `role=operator` the 내 문의 | 문의 관리 tabs, the 답변 대기 queue with long
titles/nicknames, its second page and 답변 완료), InquiryAnswerScreen (2000-character
original, a long draft, the confirmation, sending, a lost response, posted, read-only,
and a 420px-high "keyboard" viewport) and OrderFailureScreen (LOC with its 거래 내역 link,
Futures TP/SL) run on fixture transport at 320/375/430px × Light/Dark × font scale 1/2
(216 layouts): every glyph inside its card and the viewport, no overflow:hidden cut,
the status badge never on the title (user and operator rows), buttons hit-testable;
the detectors are self-tested first. Chrome counts a textarea newline as two characters
for `maxlength`, so the long web draft stops a little short of 2000 (native counts code points).

비회원 둘러보기(2026-10-30)는 `NODE_PATH=/path/to/browser-tools/node_modules BROWSER_EXECUTABLE_PATH=…
node test/browser/guestBrowsingBrowser.cjs` (`GUEST_BROWSER_QUICK=1`: 320px only). It starts at the production
Login screen and presses 「로그인 없이 둘러보기」: real RootNavigator, guest tabs, headers, sheets and React
Query over `guestBrowsingMocks.js`, which answers like the server's `GUEST_MARKET_DATA_ASSET_TYPES`
(`?guestTypes=crypto`, default none = every market 401). Bottom tab labels are measured at 320/360/390/430px ×
font scale 1/1.5/2 (no ellipsis), and every guest screen (Login, Home + HOT, Market sign-in or crypto list,
asset detail sign-in sheet, 선물, Guide, Wallet, 투자모드 and its sheet) at Light/Dark × 320/390px × 1/2x ×
both scopes: no word off-screen, clipped by an overflow box or ellipsized (the detector self-tests first), no
`비회원` banner, no account read in the transport log, and 회원가입 from a sheet ends browsing. RN Web only;
physical Android/iOS rendering is a separate check. Output defaults to `/tmp/trading-guest-browser`
(`GUEST_BROWSER_OUTPUT`).

The ranking tab uses `NODE_PATH=/path/to/browser-tools/node_modules node
test/browser/rankingTierBrowser.cjs`. The production RankingScreen (내 순위 on its
tier card art, plain list rows, the 순위 안내 slot), theme, React Query, formatters
and shared touch ink run with local HTTP fixtures. It checks 672 layouts (2,688
rows): six tiers plus unknown, Light/Dark, 320/360/390/430px, font scales
1/1.5/2, normal/long nicknames and 16-digit assets, both financial palettes, and
positive/negative/zero/unavailable returns. Rows: one plain card for every tier
(surface, border, radius, no artwork), raster glyph contrast >=4.5:1, text
bounds/overlap, full values, the small emblem inside the card and clear of text,
no figures plate. 내 순위: profile, 내 순위, rank, 수익률, 총자산 top to bottom on
the left edge, the emblem beside it (above it with large text) and clear of every
glyph, nothing clipped, full values, and figure contrast >=4.5:1 in every layout
and on all six arts for both palettes and directions. The slot (320-430px, 1/2x)
has no card, a steady height and its glyph on the list's edge; header blocks and
rows never overlap. My row (나 chip,
ring), negative controls for the row and 내 순위 detectors, final tier,
friends/TOP10, user navigation and touch ink with Reduced Motion are also
exercised. Screenshots place 내 순위 beside a ranking row.
`RANKING_TIER_OUTPUT` selects artifacts; `RANKING_TIER_QUICK=1` selects the 14
normal 390px layouts. `RANKING_TIER_BASELINE_SOURCE=/path/to/baseline/frontend`
captures the same screen before the change (plate, contrast, plain-card and 내 순위
checks apply only to the current source). `RANKING_TIER_MODES`, `RANKING_TIER_WIDTHS` and
`RANKING_TIER_FONTS` accept comma-separated subsets for focused checks.
`BROWSER_EXECUTABLE_PATH`, `FONTCONFIG_FILE` and
`LD_LIBRARY_PATH` can select an installed browser and Korean font/libraries.
These are RN Web observations; physical Android/iOS text and rendering are
separate device checks. No application dependency or data contract changes.

Holdings and positions uses `NODE_PATH=/path/to/browser-tools/node_modules node
test/browser/holdingsBrowser.cjs`. Production Home (General/Season/Beginner),
Wallet, Portfolio, market AccountHoldings, Futures detail and friend/ranking user
detail run with fixture HTTP and navigation. It checks 128 layouts at
320/360/390/430px, Light/Dark, font scales 1/2, long names, large signed financial
values and tiny quantities, including glyph and container bounds. Additional
flows cover separate empty/failure/delayed reads, stale/missing valuation, domain
navigation and in-flight privacy revocation (DOM and query cache). Artifacts
default to `/tmp/trading-holdings-browser` (`HOLDINGS_BROWSER_OUTPUT` overrides).
`conditionalBrowser.cjs` tests the single TP/SL entrance, editor/management,
existing registration request count and viewport resize with the actual market
detail and order screens. `HoldingCardsLayout.test.ts` adds Android/iOS host
contracts; these checks do not substitute for physical-device rendering or IME
verification. No production database or trading flag is used by browser tests.

Admin diagnostics uses `NODE_PATH=/path/to/browser-tools/node_modules node
test/browser/adminDiagnosticBrowser.cjs` with the same external esbuild/Playwright
setup. Production ErrorState/ErrorNotice/AdminDiagnosticPanel and React Query
cover 21 scenarios: 320/390px, font scales 1/2, Light/Dark, long text and module
paths, scrolling, expand/collapse, retry, role lookup failure, cache removal and
another admin login. Output defaults to `/tmp/trading-admin-diagnostic-browser`;
`ADMIN_DIAGNOSTIC_BROWSER_OUTPUT` and `ADMIN_DIAGNOSTIC_CHROMIUM` override the
artifact directory and browser executable. These are Web checks; physical
Android/iOS rendering remains a separate check.

Futures uses `NODE_PATH=/path/to/browser-tools/node_modules node
test/browser/futuresBrowser.cjs`. It mounts the production Futures screen/API/query
and themed components with fixture transport only. It checks 112 layouts across
320/360/390/430px, font scale 1/2, actual Light/Dark preference, open/isolated/cross/
stale/empty/loading/error states, server trading modes, account binding, 100x,
long prices/signed PnL and glyph bounds. Additional checks cover a 320×300 focused
input/submit viewport and a desktop capture. Output defaults to
`/tmp/trading-f3-browser` (`FUTURES_BROWSER_OUTPUT` overrides). The viewport resize
is Web evidence, not a physical Android/iOS keyboard test. Execution and
liquidation history left the Futures screen on 2026-10-16 (거래내역 → 선물, see
`recordBrowser.cjs` `futures`); the screen's lists are 포지션 | 대기 주문.

Login/Home recovery uses `NODE_PATH=/path/to/browser-tools/node_modules node
test/browser/portfolioRecoveryBrowser.cjs`. Production AppProviders, login,
token storage, Axios interceptors, session ownership, mode selection, account
provider and navigators run unchanged; only Axios transport uses local fixtures.
It checks bounded timeout/network/gateway retries, persistent failures and
manual retry without navigation, structural/ownership/generic-500 exclusions,
retained Home focus versus Wallet observer recovery, cache reuse, and safe admin
diagnostics. User error layouts cover Light/Dark, 320/360/390/430px and font
scales 1/2. Artifacts default to `/tmp/trading-portfolio-recovery`.
This is controlled Web evidence, not a production incident or native reproduction.

`uiPolishBrowser.cjs` additionally checks actual screenshot pixels for 25%
pressed darkening on Primary/Secondary/Buy/Sell/Logout/Home-more surfaces,
stable hit targets/layout, release/cancel and Reduced Motion. Its artifacts
default to `/tmp/trading-ui-polish` (`UI_POLISH_OUTPUT` overrides).

Home tier cards use the same external esbuild/Playwright runtime:

```sh
NODE_PATH=/path/to/browser-tools/node_modules node test/browser/homeTierBrowser.cjs
```

This renders production Home, AccountSwitcher and the six complete PNG emblems
with fixture HTTP. It covers six tiers plus neutral at 320/360/390/430/768/1280px,
font scales 1/1.5/2, normal/long names and Light/Dark (504 layouts), followed by
ranking loading/error/unavailable, unknown tier and active → past settled →
general → active switching. It checks text bounds, emblem overlap, text contrast,
44px targets, title/nickname emphasis, the selected season's request, and actual
PNG alpha area / intrinsic ratio against rendered dimensions. The area-equivalent
size increases about 1% per tier and remains uniform across appearances.
`HOME_TIER_BASELINE_RESULTS=/path/to/baseline/results.json` optionally checks that
normal mobile card heights are at least 10% lower under the same browser/font.
Reports and contact sheets default to `/tmp/trading-home-tiers`
(`HOME_TIER_BROWSER_OUTPUT` overrides). Native rendering and device screen readers
require separate device verification.

The Home total assets beside the tier emblem (HomeAssetHero/heroTotalFit) use
`homeHeroBrowser.cjs` on the same Home fixture (`?total=` sets the amount;
`window.__heroTotal` changes it in place; `BROWSER_EXECUTABLE_PATH`,
`HOME_HERO_QUICK=1`). It checks 320/360/390/430px × font scales 1/1.3/2 × six
tiers × 7/8/9/10/16-digit totals × Light/Dark (720 layouts): every hero text
inside the card and off the emblem, the total never below the 총 자산 label size,
on one line unless even the whole row is too narrow at that minimum (then the
emblem is below). It records where the emblem goes, bounds the frames a long
total takes to settle when it first appears, and checks that an in-place amount
update (same digits, a digit more, 16 digits and back) never moves the emblem or
draws the total on two lines in any frame (2026-10-18).

US stock names (2026-10-18) use `usStockNameBrowser.cjs` on the trading fixture
(`usSymbol`/`usMarket`/`usName` swap the AAPL fixture's listing, e.g. BRK.B on
NYS; `otherHolding=us` adds a Microsoft holding): the Korean name with
`(English) · SYMBOL` under it on the asset detail header, the 애플 market search
row and the holding row, at 320/360/390/430px × Light/Dark × font scales
1/1.5/2 (120 screens), with no line outside its row or over another text.

The asset detail search sheet uses `assetSearchSheetBrowser.cjs` on the trading
fixture (`BROWSER_EXECUTABLE_PATH`; `ASSET_SHEET_QUICK=1` = 320 only): from a
crypto, KRX and US detail, the name ▼ opens the order screen's sheet (since
2026-10-28: titled 종목 선택, the market choice on 전체, every market read and
listed, no row marked), closes on picking the asset on screen and swaps the
detail for another one, whose 매수하기 orders it; 매도하기/매수하기 on the spot
and futures details stay one line, at 320/360/390/430px × Light/Dark × font
scales 1/2, with no text outside its root or over another text.

A futures position card and its sheets (2026-10-28) use
`futuresCloseSheetBrowser.cjs` on the trading fixture (`?screen=futures&futuresPosition=1`;
`BROWSER_EXECUTABLE_PATH`; `FUTURES_CLOSE_QUICK=1` = 320 dark 2x and 390 light
1x): the L box, 예상 종료 수수료 where 보유 수량 was, 손절가/익절가 설정 | 포지션
종료 side by side (stacked below 300 dp per font scale) with their labels inside
the buttons, the 포지션 종료 sheet's structure at 100% and 50% with its confirm
reachable inside the viewport, and the 손절가/익절가 sheet's position block, at
320/360/390/430px × Light/Dark × font scales 1/2, with no clipped text or
sideways scroll.

Reproduce the provided-source preparation with:

```sh
node scripts/prepare-home-tier-assets.cjs /path/to/provided-images
```

This uses Expo's installed pngjs, preserves the six original files, measures the
main inner rim, and applies the user-approved small ratio correction before
cropping/resampling. `scripts/home-tier-geometry.cjs` measures the same rim again
in the prepared PNG. The script rejects >2% correction on either axis or a fitted
rim diameter difference >=0.1 display px. It records source/output hashes, alpha
bounds/area/centroid, correction and measurements in
`src/assets/home-tiers/preparation.json`. This is raster measurement with a
subpixel tolerance, not proof that every decorative curve has mathematical e=0.
No application dependency is added. See `docs/home-tier-card.md` for evidence and
remaining physical-device checks.

Primary button colors and role exclusions use the same external browser tools:

```sh
NODE_PATH=/path/to/browser-tools/node_modules node test/browser/primaryButtonBrowser.cjs
```

`PRIMARY_BROWSER_OUTPUT` selects the artifacts (default `/tmp/trading-primary-browser`).
The suite checks the actual SVG rendering and screenshot pixels, two appearance
modes, both financial palettes, 320/360/390/430/768px widths and font scales 1/1.5/2,
resize without remounting, white text, clipping, exclusions, loading/duplicate
clicks, keyboard input and Reduced Motion. It also visits the real SeasonJoin,
FX, Record, Login and Signup screens with local transport fixtures. External
requests are blocked; no financial mutations are submitted.
Secondary probes verify exact Light/Dark solid colors, disabled/blocked/loading
states and the actual OrderSuccessBottomSheet for submitted limit, partial and
legacy full execution. History stays secondary, home stays primary and the
fallback asset action stays neutral; callback destinations and label bounds are checked.
Wallet's three compact surfaces, the HOT market action and the existing Portfolio
market CTA also have exact horizontal stops and raster checks. White foreground
pixels must be visible above the gradient, including Wallet SVG icons.

Use a host font with Korean coverage for visual checks. If the host needs local
Chromium libraries or fonts, pass `LD_LIBRARY_PATH`/`FONTCONFIG_FILE`; these are
test-environment inputs and do not change app typography. Our temporary font came
from [Noto CJK's Korean fonts](https://github.com/notofonts/noto-cjk/tree/main/Sans/OTF/Korean).
An optional `PRIMARY_BASELINE_SOURCE` points to the **frontend directory** of
a read-only extracted baseline (`git archive HEAD frontend/src` from the repo
root). With `PRIMARY_BASELINE_HEAD`, this records provenance and compares sizes
and excluded colors against that source. Without it, baseline checks are omitted.
These are web observations; Android/iOS execution remains separate. The current
handover records the existing AssetDetail arrival shift reproduced under the
same Korean font on the baseline as well as the changed source.

Interaction motion diagnostics use the same external tools:

```sh
NODE_PATH=/path/to/browser-tools/node_modules node test/browser/motionBrowser.cjs
```

`MOTION_BROWSER_OUTPUT` selects the artifact directory (default
`/tmp/trading-motion-browser`). It runs real navigators/screens/React Query with
immediate fixture responses, 600 ms delayed responses and a fresh cached revisit,
plus the season Ranking tab and live Reduced Motion changes. Mutations and
external network requests are blocked. Production React profiling and test-bundle
instrumentation record pointer-down, handler/click, route state, visible shell/data
markers, request start/response, commits, RAF intervals and layout-shift sources.
The 35 ms simulated hold is intentional; these are **web observations, not native
T1/T3/T4, physical touch latency or native FPS**. Order's input and Profit's summary
markers can appear before other section data; request timestamps remain separate.
`MOTION_CONDITIONS=delayed` narrows diagnosis. `MOTION_REUSE_BUNDLE=1` reruns a
previously preserved `motion.js` in the output directory for a before comparison;
omit it for current-source validation. Baseline bundle provenance must be recorded.
Run timing comparisons after builds and other browser suites finish; shared host
CPU contention changes the observed latency. These samples have no FPS pass gate.

`MOTION_WIDTH=320` and `MOTION_FONT_SCALE=2` use the existing RN Web scale
adapter for arrival checks (also run 360/390/430 and scale 1). Geometry snapshots
record the observed major section positions and heights on RAF, separately from
the layout-shift observer. The original AssetDetail/Profit reservation assertion
applies to its measured 390px/default-font case; large-font text/axis wrapping is
recorded, not hidden by an arbitrary fixed height. `MOTION_FX_STATE=available`
adds a valid read-only FX fixture and checks that delayed rate arrival retains
the direction/input/CTA positions. Default FX remains unavailable, history empty.
The probe also saves held-press screenshots and computed colors for light/dark,
red/blue and green/red palettes. Its ScrollView recognizer observation window
does not define a production animation duration. Immediate press/release behavior
is covered by the component tests. `MOTION_REUSE_BUNDLE` skips current-source
geometry assertions and is only for a documented baseline comparison.

The existing `recordBrowser.cjs` can target the changed chart screens with
`RECORD_BROWSER_SCREENS=detail,profit`; its default still checks history as well.
Since 2026-11-06 `history` also checks the SELL rows: no 총액·수령액, the stored
`실현손익` signed and in the rise/fall color (the `long` row is a 16-digit loss),
an exact 0 neutral, and a sell without the figure `실현손익 확인 불가` (never 0).
It checks the secondary history CTAs and primary profit CTA at font scales 1/1.5/2
in both appearances and financial palettes.
The motion handover records the pre-existing 320px/2×-font history amount overflow
found by that broader run, including reproduction against the starting HEAD.
Since 2026-10-16 the default also runs `futures` (거래내역 → 선물: 체결 and 강제청산
records from the existing futures history API, 다음/이전 paging, labels without the
실제 prefix, back to 현물) and `ledger` (지갑 원장: the header names the account
without its status; each figure shares its line's baseline with the text it
belongs to or wraps under it right-aligned; short titles never break; glyphs stay
inside the card), 96 layouts each (`futures`/`ledger` select them alone; the spot
list the `futures` pass returns to is measured by `history`). `history` still
reports that overflow: 320/360px × 2× × the 16-digit `long` amounts, 8 layouts,
identical at 7fe9bd3a with the old 실제 labels (the right-aligned amount column
cannot shrink an unbreakable number below its web min-content).

`tradingBrowser.cjs` bundles the current chart-first detail and separate Order route, React Query cache,
account-bound API wrappers, quote/create flow, shared SVG renderer and web
pointer adapter. Only transport, authentication/account inputs and navigation
are fixture boundaries. Outbound requests are blocked except the local server.
No credentials, production requests or real financial orders are used.

Run from `frontend/` with **esbuild and Playwright installed externally** and a
Chromium browser available to Playwright:

```sh
NODE_PATH=/path/to/browser-tools/node_modules node test/browser/tradingBrowser.cjs
NODE_PATH=/path/to/browser-tools/node_modules node test/browser/orderLayoutBrowser.cjs
```

Set `PLAYWRIGHT_BROWSERS_PATH` if Chromium uses a non-default installation path.
`TRADING_BROWSER_OUTPUT` overrides the default `/tmp/trading-ui-followup/browser`
artifact directory. System Chromium libraries/fonts must be installed separately.
No browser dependencies are added to the app's runtime bundle or lockfile.

Coverage: 320/360/390/430px × font scale 1/1.5 × BTC/BNB/PEPE/SUI/币安人生,
market/limit controls with the old flag explicitly false, ratio explanation and
valid fill, single quote/create CTA on both sides, admin/unknown/failed role
lookup, shared `/me` query, Han list/search/navigation/encoding, five asset
charts, pointer release/cancel/blur/capture/visibility/buttons=0, X pan/zoom,
Y range/center/clamp and shared candle/current-price/crosshair mapping,
latest/timeframe reset and active gesture unmount.

The focused `orderLayoutBrowser.cjs` checks 320/360/390px in light and dark mode: two simultaneous columns, visible native value/placeholder/caret colors, long-decimal caret scrolling, buy amount, limit price, sell quantity, ratios, and a quote/create action. Screenshots go to `/tmp/trading-order-browser` (override with `ORDER_BROWSER_OUTPUT`).

`orderControlsBrowser.cjs` checks the Order screen's buy/sell segment, market/limit dropdown and asset sheet at 320/360/390/430px, Light/Dark and font scale 1/2, plus Reduced Motion: one track with equal halves and the existing BUY/SELL action colors on the sliding thumb, a full-width dropdown about 2/3 of the former 44px tabs with a 44px touch band, an onscreen anchored menu (outside tap/Escape close), and a sheet that rises from the bottom, lists assets without a search text, searches, keeps inputs on close and changes only the asset (keeping the account and side) on selection. Output defaults to `/tmp/trading-order-controls-browser` (`ORDER_CONTROLS_BROWSER_OUTPUT`); `ORDER_CONTROLS_CHROMIUM` overrides the browser executable. Physical keyboard/IME and native back remain device checks.

Quantity controls additionally cover 320/390/768px × font scale 1/1.5/2:
one-row presets at the default scale, selected styling, keyboard arrows/Home/End,
track clicks and dragging beyond both ends, immediate quantity updates, and
manual-input synchronization. The larger-font drag also checks that changing
percentage digits does not move the track. The unit suite exercises both order
screens, both account modes and the installed native gesture event receiver.

Font scaling is simulated in RN Web Text/TextInput and useWindowDimensions;
this is not an Android/iOS accessibility or physical gesture test. The normal
`npm run check` separately runs component tests and installed RNGH event-receiver
integration tests. Device testing remains a separate release check.


Friend screens use the same external tools and `nativeWeb.jsx` font-scale
adapter. Run `NODE_PATH=/path/to/browser-tools/node_modules node
test/browser/friendsBrowser.cjs` from frontend. It checks 320/390/768px × font
scale 1/2, long nicknames/holdings, overall/friends/notices/settings/portfolio,
server-returned toggle state, and private/non-friend sections. Reports and
screenshots go to `/tmp/trading-friends-browser` (override with
`FRIENDS_BROWSER_OUTPUT`). Fixtures are test-only and all external requests are
blocked. Native Android text measurement, keyboard and screen-reader checks
remain manual.

The focused runner also verifies the actual computed light/dark canvas, card,
and inset backgrounds on Home, Market, AssetDetail and the timeframe sheet.
It rejects unresolved semantic sentinels in CSS/SVG and saves comparison screenshots.
The friends runner checks both modes (60 layouts), Settings persistence after reload,
and system theme changes. Install a Korean font in the browser environment (or set
`FONTCONFIG_FILE` to a local fontconfig file) so Korean text widths are meaningful.

Home uses the same browser tools and font-scale adapter:

```sh
NODE_PATH=/path/to/browser-tools/node_modules node test/browser/homeBrowser.cjs
```

The Home runner executes the actual General/Season screens, AccountSwitcher,
TradingAccountProvider, React Query, selection storage and appearance provider.
Only transport and navigation are fixture boundaries; external requests are
blocked. It checks 320/360/390/430/768/1024/1280/1440/1920px × light/dark × font scale 1/1.5/2 ×
both modes × normal/long content (216 layouts), plus 28 exception states. Text
range measurements detect clipping of Korean, long nicknames/tier names, large
rank numbers and 16-digit assets. It also checks the context's padding/height,
asset hierarchy, delayed outgoing responses, account/appearance restoration,
system theme changes, no Home FX entry or empty CTA space, and reward navigation.
Reports and screenshots go to `/tmp/trading-home-browser` (override `HOME_BROWSER_OUTPUT`).
This validates RN Web rendering; Android/iOS font measurement, safe areas,
touch and screen-reader behavior still require device verification.

Run `NODE_PATH=/path/to/browser-tools/node_modules node test/browser/rootTabsBrowser.cjs`
to compare Home, Market, Market with a search typed (`screen=search`, the inline
search since 2026-12-17), Ranking, RecordSeasonList, Overall and Guide.
The 756 layouts use the same widths, appearances, font scales and normal/long
strings. Ranking tabs also check selected/neutral palettes and tab semantics.
An additional 96 Ranking flows cover 320/360/390/430px, font scales 1/1.5/2,
Light/Dark and both financial palettes, for Active/Settled publications. Keyboard
and touch selection preserve canonical overall TOP3, friends/top10 scope and
pagination publication tokens. Each root must share a centered 1120px content cap with 16px horizontal
padding and a full screen scroll viewport. The runner also exercises actual
Market/Ranking/Record pagination and navigation, and the Market tab's inline
search (no screen opens; 지우기 brings the list back). Reports and screenshots go to
`/tmp/trading-root-tabs-browser` (override `ROOT_TABS_BROWSER_OUTPUT`).


Run `NODE_PATH=/path/to/browser-tools/node_modules node test/browser/profileFinancialBrowser.cjs`
for Home/Ranking/MY avatars, Market and its inline search and the device financial preference.
It reuses the root-tab and trading fixtures, actual AppearanceProvider, Settings,
order/quote UI and SVG candle renderer. The 304 layouts cover 320/360/390/430px,
Light/Dark × Red/Blue/Green/Red, and font scales 1/1.5/2 for identity/market/settings.
It also checks image success/failure with a local image response, large ranks/prices,
closed/open/unknown/crypto sessions, missing change rates, Settings restore and OS changes,
and instant repaint of memoized rows/candles, order sides and bid/ask accents.
Artifacts go to `/tmp/trading-profile-financial-browser` (override
`PROFILE_FINANCIAL_BROWSER_OUTPUT`). External requests remain blocked.

Run `NODE_PATH=/path/to/browser-tools/node_modules node test/browser/walletBrowser.cjs`
for the Wallet tab and the shared Home holdings. It checks 384 layouts:
320/360/390/430px × Light/Dark × Red/Blue/Green/Red × font scale 1/1.5/2 ×
General/Season × normal/long text × Home/Wallet. Visible glyph measurements
cover long asset names, large local KRW/USD values, +123.45% and -99.12%.
Holdings fixtures include 삼성전자 / Berkshire Hathaway Class B / Bitcoin and
stock/crypto quantities rounded only for display to six decimal places, without
trailing zeros. Rendered boxes and glyph edges verify the left identity and the
right value → secondary quantity → return column, its typography, and equal
compact Wallet icon geometry and whole-item touch targets.
Each 52x52 surface must contain one horizontal brand gradient and a white icon;
the outer target and neutral caption stay transparent.
Names wrap fully with the complete accessible label; all numeric values remain
untruncated. It also checks known quantities in stale/unavailable rows, live palette changes, all 207 positions
across three API pages, and delayed outgoing responses on account switching.
The navigation fixture uses installed React Navigation and production MainTabs,
WalletStack, MyStack and RecordStack to exercise both five-tab modes, no Home
exchange entry, Wallet FX entry, ledger, Wallet orders, back paths, Overall → Record
and every Record detail destination. Only transport and the root-navigation adapter are mocked.
Icon, label and the intervening gap each navigate through the same target;
history receives the Wallet accountId after switching, and disabled exchange cannot
navigate from any area. Held label presses verify that
the static wash covers only the icon surface, including under Reduced Motion.
Use `--navigation-only` to debug those routes without repeating layouts.
Artifacts go to `/tmp/trading-wallet-browser` (override `WALLET_BROWSER_OUTPUT`).
All external requests are blocked; Android/iOS device checks remain separate.

`homeDiscoveryBrowser.cjs` verifies Home HOT selected/unselected palettes and tab
semantics at 320/360/390/430px and font scales 1/1.5/2, alongside unchanged TOP 5
queries and real Home → Market category intent. The HOT market button stays in
its original geometry with a horizontal Primary gradient and white text.
`homeMarketBrowser.cjs --market-only`
checks the same Market selection policy with server sorting and pagination.

Run `NODE_PATH=/path/to/browser-tools/node_modules node test/browser/homeMarketBrowser.cjs`
for the Home disclosure and Market sorting. It checks 320/360/390/430px × Light/Dark,
Home at font scales 1/2 in both account modes, all five daily ranges, 16-digit KRW
tooltips at first/middle/last points, glyph clipping, delayed account switches,
Market turnover/changeRate criteria and ASC/DESC arrows, both financial palettes,
search and server snapshot pagination. Fixtures contain only
explicit actual-date test observations; they do not replace production data.
Artifacts go to `/tmp/trading-home-market-browser` (`HOME_MARKET_BROWSER_OUTPUT`).
Set `LD_LIBRARY_PATH` and `FONTCONFIG_FILE` when browser libraries/fonts live outside
the system paths. Native-device screen readers and touch recognition remain a
separate device check.


Market partial-fill result/history verification:
`NODE_PATH=/path/to/browser-tools/node_modules node test/browser/marketExecutionBrowser.cjs`.
The 48 cases cover 320/360/390/430px × font scale 1/1.5 × quantity, amount, long
numeric intent, legacy full fill, limit submitted, and history. It asserts
horizontal text bounds, visible/clickable CTA, authoritative partial labels,
and automatic-cancel copy. Artifacts default to `/tmp/b21-market-browser`.

Runtime diagnostics use the actual shared socket manager, channel hooks, screens
and `/me` cache with local REST/auth and WebSocket fixtures:

```sh
NODE_PATH=/path/to/browser-tools/node_modules node test/browser/realtimeBrowser.cjs
```

`REALTIME_BROWSER_OUTPUT` defaults to `/tmp/trading-realtime-browser`. The 72 cases
cover Market, Chart, Order and FX; admin/user/operator/unresolved/failed role
lookups; Light/Dark, 320/390/768px and font scales 1/2. Text range measurements
check expanded diagnostic glyph bounds, and frame assertions reject duplicate
subscriptions or extra sockets. Four clock-driven flows also cover OrderBook
ACK/timeout/recovery/stale, candle server control and delayed receipt freshness,
FX ACK/update REST resync, and a different market row’s subscription error.
External requests are blocked. Optional
`LD_LIBRARY_PATH`/`FONTCONFIG_FILE` supply local Chromium libraries/Korean fonts.
iOS/Android component tests cover the role gate, unrestricted line wrapping and
font scaling; physical-device text measurement is a separate check.

`profileImageBrowser.cjs` runs the actual Expo Web image picker/manipulator,
MY's profile editor, multipart FormData and ProfileAvatar against a local HTTP
fixture. Run with esbuild/Playwright on NODE_PATH as above. It verifies file
chooser and cancel, nonsquare PNG → 512px JPEG, small-image no-upscale,
add/replace/delete, failed-upload preservation, reload persistence,
Home/My/Ranking propagation, that Settings has no profile editor, the MY
nickname edit (empty refused, trimmed save, long nickname), and MY button,
field and screen glyph bounds at 320/360/390/430px × font scale 1/1.5/2 ×
Light/Dark. Separate held HTTP responses verify upload/delete pending labels and
disabled neighboring buttons at 320px/font scale 2 in both themes. EXIF rotation
and metadata removal are checked with an oriented JPEG. The backend JPEG validator
also checks the actual uploaded bytes.
Reports, normalized images and screenshots default to `/tmp/profile-image-browser`
(`PROFILE_IMAGE_BROWSER_OUTPUT` overrides). Real S3/R2, native permission/crop,
and physical-device checks are separate; no external request is permitted.

UI appearance, button motion and logout presentation regression:

```sh
NODE_PATH=/path/to/browser-tools/node_modules node test/browser/uiPolishBrowser.cjs
```

This reuses production components and the existing root-tabs/friends/motion
transport fixtures. It checks 144 layouts at 320/360/390/430px, font scales
1/1.5/2 and Light/Dark: Home holdings disclosure, MY/Settings logout,
Market/Ranking/Friends selected Secondary. It compares both logout buttons,
checks text bounds and gradient stops, measures stationary hit targets and
neighbors separately from scaled visual surfaces, and exercises cancellation,
keyboard activation, loading guards and live Reduced Motion. Appearance cases
include missing/empty/invalid storage, failed reads, stored light/dark/system,
reload persistence and OS changes. `UI_POLISH_OUTPUT` selects artifacts
(default `/tmp/trading-ui-polish`); `UI_POLISH_FEEDBACK_ONLY=1` narrows debugging.
The harness makes `Date.now` advance with `performance.now` because RN Web
Animated uses the wall clock, which can be corrected backwards on the test VM.
Production scale/overlay interpolation is clamped to the intended bounds.
These are RN Web observations; native frame pacing and back gestures require devices.

The motion runner also covers Overall → MY → Back and Overall → Settings → Back.
MY and Settings are sibling routes in the current navigator. For a reproducible
before comparison, `MOTION_BASELINE_SOURCE=/path/to/extracted/frontend` builds
production source from an extracted Git revision while retaining the same test
instrumentation, dependencies and fonts. The output folder should be separate
from the current-source run; the existing geometry assertions are kept active.


Futures integration uses `futuresIntegrationBrowser.cjs`, alongside the existing
`futuresBrowser.cjs` and `conditionalBrowser.cjs`. Use the memory containment
policy in the frontend README; esbuild/Playwright remain external test tools on
`NODE_PATH`. `BROWSER_EXECUTABLE_PATH` may select an existing Chromium, and
`LD_LIBRARY_PATH`/`FONTCONFIG_FILE` may point to temporary libraries/Korean fonts.
The integration runner checks 96 actual RN Web layouts: 320/360/390/430px ×
Light/Dark × font scales 1/2 × Market selection/navigation, Long and Short Limit
entry with attached prices, holding-card protection, mixed pending entries and
pending protection. It checks box/glyph bounds, large prices, long names and
Conditional-child deduplication; external HTTP requests are blocked.
`FUTURES_INTEGRATION_BROWSER_OUTPUT` selects screenshots/report.json (default
`/tmp/trading-futures-integration-browser`). Native iOS/Android keyboard, device
text rendering and full live-server execution are separate acceptance checks.

Beginner foundation uses `beginnerBrowser.cjs` and `beginnerMocks.js`, reusing
the production account provider, root/tab/guide navigation and financial
screens. Run with external esbuild/Playwright on `NODE_PATH` under the same
memory containment policy. `BEGINNER_CHROMIUM` optionally selects Chromium;
`BEGINNER_BROWSER_OUTPUT` defaults to `/tmp/trading-beginner-browser`.
It checks 16 layouts (320/360/390/430px, font scale 1/2, light/dark), Korean
segment/tab glyph bounds and hit areas, QUEST 01 list/detail text and button
fit (`quest=0|1|2|error` selects the fixture progress), practice navigation to
the existing Wallet FX/Transfer screens and back, unknown-progress states, a
late quest response after switching accounts, guide round trips, three-mode
selection, explicit creation, hidden disabled entry and delayed portfolio/
holdings responses during account switching. All external HTTP is blocked.
These RN Web checks do not replace Android/iOS device acceptance.

Order methods (order UI 2nd phase) use `orderMethodBrowser.cjs` on the trading
fixture with `?viewport=1` (a device-sized root, so bottom sheets anchor to the
visible edge) inside the same `ScreenSheetHost` layer MainTabs provides. It
checks 360 screens: 320/360/390/430px × Light/Dark × font scales 1/1.5/2 × the
unselected 주문방식 field, crypto/KRX BUY and KRX SELL sheets (every row
reachable inside the sheet; on the KRX sheet each method's own line icon —
시장가 bolt, 지정가 target, 조건주문 bell, LOC clock — stroked in the palette
tone, never a StyleSheet sentinel, inside its circle and left of the name), Conditional BUY entry and registration, same-key
replay answers (`conditionalResult=<state>`), KRX LOC entry, the account's
conditional list (`conditionalRows=1` every state; `conditionalRows=many` old
open rows behind 35 ended rows, 더 보기 and a lost cancel with
`conditionalCancel=fail` + `alertConfirm=1`, which presses an Alert's destructive
button) and the real-fill banner (`fillBanner=1`; `fillHistory=held|unavailable`
answers 내역 보기 as a held/unready move). Fixture switches:
`conditional=enabled`, `loc=enabled`, `conditionalLimit=off`, `krx=1`,
`longName=1`. Text cut by its box or a
clipping ancestor and sideways page scroll fail the run; the order-book ladder
is excluded because its quantity column already overflows at 320px / 2x at
HEAD. `BEGINNER_CHROMIUM` selects Chromium, `ORDER_METHOD_BROWSER_OUTPUT` the
screenshots/report.json (default `/tmp/trading-order-method-browser`),
`ORDER_METHOD_QUICK=1` two combinations only.

SELL order methods (3rd order phase) use `sellOrderBrowser.cjs` on the same
trading fixture and `?viewport=1` root. It checks 208 screens: 320/360/390/430px
× Light/Dark × font scales 1/2 × the KRX SELL sheet (시장가 plus the
server-gated 조건주문/LOC/손절·익절 rows, never a direct 지정가), the SELL
condition form and its registration, crypto stop-loss/take-profit with their
own quantities and tiny decimals, LOC SELL accepted at the unreserved quantity
(10 asked, 6 reserved elsewhere → 4) with its success sheet, a market SELL with
part of the holding reserved, the SELL condition/TP·SL pending lists and
history, and a stop-loss fill banner. Besides the clipped-text and sideways-
scroll detector it requires 31.5px touch targets, an accessible name on every
control and the checkbox state of the TP/SL toggles. Fixture switches:
`sell=enabled`, `locSell=enabled`, `sellRows=1`, `holding=<qty>`,
`reserved=<qty>`, `fillBanner=sell`. `BEGINNER_CHROMIUM` selects Chromium,
`SELL_ORDER_BROWSER_OUTPUT` the screenshots/report.json (default
`/tmp/trading-sell-order-browser`), `SELL_ORDER_QUICK=1` two combinations only.

The stock order card (A-2: inputs left; 시세, 내 보유 and 예상 주문 right) uses
`stockOrderBrowser.cjs` on the same trading fixture and `?viewport=1` root. It
checks 112 screens: 320/360/390/430px × Light/Dark × font scales 1/1.5 × a KRX
limit BUY, a closed-market limit (정규장 대기, with another holding listed below
and the current one not listed twice), a market SELL, no holding, long names
and 12-digit amounts, and a US market BUY in USD, plus 접기 and the crypto
order book left unchanged. Every screen requires two side-by-side columns,
the three right-column parts inside the right column, the card's figures for
the typed order and the 주 unit clear of the typed value; glyph runs cut by a
clipping ancestor (per axis; a scroll container's own axis is not a cut),
overlapping glyph runs and sideways page scroll fail the run. Two forced
negative controls (a clipped total, an overlapping row) must fire first.
Fixture switches: `krx=1`, `krxClosed=1`, `krxPrice=<n>`, `us=1`, `stock=1`
(securities wallets; the holding in its own currency with a live valuation),
`holding=<qty>`, `otherHolding=1`, `krwBalance=<n>`, `usdBalance=<n>`,
`longName=1`. `BEGINNER_CHROMIUM` or `BROWSER_EXECUTABLE_PATH` selects Chromium,
`STOCK_ORDER_BROWSER_OUTPUT` the screenshots/report.json (default
`/tmp/trading-stock-order-browser`), `STOCK_ORDER_QUICK=1` two combinations only.


이메일 인증 UI·운영 보완(2026-10-19)은 `authEmailBrowser.cjs`를 사용한다.
기존 외부 esbuild/Playwright 도구를 `NODE_PATH`, Chromium을
`BROWSER_EXECUTABLE_PATH`, 필요한 공유 라이브러리를 `LD_LIBRARY_PATH`로
지정한다. `AUTH_EMAIL_FONT`는 로컬 한글 TTF 경로이며,
`AUTH_EMAIL_BROWSER_OUTPUT`은 결과 디렉터리(기본 `/tmp/trading-auth-email-ui`)다.
실제 Login/Signup/PasswordReset·이메일 Hook·버튼·테마와 모의 transport를
사용한다. 320/375/430px × Light/Dark × 1/2배에서 228 사례를 확인한다.
최초·코드·인증 완료·만료·발송/재발송 대기·응답 유실·긴 오류·420px 모의
키보드 높이, 동일 보조 버튼 크기·정렬, 대기 중 높이 불변을 검증한다.
모든 외부 요청은 차단한다. OS FontScale/실기기 IME는 별도 QA다.
