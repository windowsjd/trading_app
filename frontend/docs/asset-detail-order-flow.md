# 종목 상세와 주문 화면

현재 마켓 흐름은 `Market` → `AssetDetail` → `Order`다. 마켓에서 종목을 선택하면 상세 화면에 기존 종목명/pair 정책의 제목, 기존 `selectDisplayPrice` 현재가와 전일대비, `CandlestickChart`, `ChartTimeframeSelector`가 표시된다. 하단 매도하기/매수하기(2026-10-20 이전 문구 판매하기/구매하기)는 각각 빨강/초록이고 선택된 계정이 있을 때만 주문 화면을 연다. 계정이 없으면 안내와 비활성 버튼을 표시한다.

`AssetDetailScreen`과 전체화면 `AssetChartScreen`은 `AssetMarketChart`의 같은 종목 상세 쿼리, candle REST/live 병합, timeframe, 오류/관리자 진단, viewport reset 경로를 사용한다. 종목별 key와 assetId/interval 검사로 이전 종목·시간봉의 ticker/live candle을 표시하지 않는다. 실시간 구독은 기존 앱의 shared WebSocket manager를 사용한다.

`OrderScreen`은 기존 상세 화면의 거래 구성인 `OrderPanel`, KRW 현재가 전환, 실시간 호가/주식 현재가, `AccountHoldings`(대기 주문 포함), 관리자 진단을 담는다. 상세 CTA는 `Order` route에 현재 `assetId`, 선택된 `accountId`, 초기 `side`를 명시한다. 주문 화면은 그 route의 계정 ID를 보유·주문에 사용하고 `OrderPanel`의 계정 binding이 선택 계정 변경을 검사한다. 검색에서 종목을 바꾸면 기존 `MarketSearch`의 `popTo('AssetDetail')` 흐름으로 돌아간다.

이 분리는 화면 역할만 바꾼다. 가격·캔들·호가의 source와 표시 정책, 시장가/지정가, Quote/Create, Crypto BUY amount, Stock CLOSED 지정가, 예약금·대기 주문 및 체결 정책은 기존 구현을 사용한다. Backend API/DB 계약은 변경하지 않는다.


## Terminal partial market result (B2-1)

The additive server `order.marketExecution` determines partial/full results.
The result sheet says “일부 체결되었습니다” and shows requested, executed and
immediately auto-canceled quantities, actual gross/fee/net and average price.
Crypto amount BUY shows requested principal and unused principal, not an
invented unfilled quantity. VWAP retains its fractional digits because an
average need not be on the display tick. History uses
“부분체결 · 잔량 자동취소”; it neither polls nor offers cancel for the remainder.
The machine reason is mapped to Korean text, never shown raw. Existing account
scope, invalidation and stored result replay are unchanged. Old/full results
and submitted/canceled limits keep their existing behavior.

The result body scrolls with a viewport height bound while actions remain
outside it. Browser verification is `test/browser/marketExecutionBrowser.cjs`:
320/360/390/430px, default/1.5 font scale, quantity/amount/large-number partials,
full fills, submitted limits and the real account history screen. This is RN
Web verification; device accessibility/gesture checks remain separate.

Production partial fills will not occur until a separately validated execution
adapter is activated on the server; the existing display book is not one.

## 2026-10-15 — detail bottom bar inset, SELL 손절가/익절가 설정

**Detail bottom bar.** `MainTabs` hides the tab bar while `AssetDetail` is
focused, so 매도하기/매수하기 is the only bottom-anchored bar in the app that
must clear the system navigation area itself (every other screen ends at the
tab bar, which pads itself with `useSafeAreaInsets().bottom`). It relied on
the native `SafeAreaView` bottom edge (Fabric state update inside an animated
native-stack push), which left the buttons under Android's navigation bar.
The bar now pads itself by `8 + insets.bottom` from the same insets context as
the tab bar; the screen's `SafeAreaView` keeps only the left/right edges, so
the inset is applied exactly once. Real-device checks (Android gesture /
3-button, iOS home indicator) are still to be done; harness and RN-Web checks
cannot reproduce a non-zero native inset.

**TP/SL.** The holdings card no longer has the TP/SL 설정·관리 button or its
inline OCO editor. New spot TP/SL is the SELL 주문방식 「손절가/익절가 설정」
(`SellProtectionForm`): 익절가 설정 then 손절가 설정, each optional (at least
one), a trigger price and a whole-percent share of today's holding (slider and
25/50/75/100%) shown as the fixed order quantity (6-decimal floor), market
execution only, and the 확인 button in the SELL color. Live settings of the
same family and their remaining room come from the order form's live
SELL-settings list; the server enforces the per-family total, duplicate price
and OCO exclusion again. Existing OCO groups stay listed/cancelable under
대기 목록 › TP/SL, with ended groups behind 종료된 TP/SL 이력 보기.
QUEST 04 guides through this method (order-type → `order-method-protection`
→ `protection-editor` → `protection-submit`) on the SELL order screen.
Browser checks: `test/browser/sellOrderBrowser.cjs` (224 screens at
320–430px, light/dark, 1x/2x) and `beginnerBrowser.cjs` with
`FULL_QUEST_BROWSER=1`.

## 2026-10-17 — 주식 주문 카드 (A-2), Android 키보드

> 2026-12-24: 주식 카드의 두 열 배치·시세 접기·내 보유 위치는 아래 「주문 화면 통합 개편」으로 대체됐다. 키보드·예상 주문 배지 규칙은 그대로다.

**Stock order card.** Domestic and US stocks show one card with two columns
at every width (no single-column fallback): the inputs on the left
(매수/매도, 주문방식, 가격, 수량 with 주, 수량 비율 in the side color, 25–100%,
주문 가능/최대 수량 or 매도 가능, 매수 주문/매도 주문) and 시세 (접기 folds the
price only), 내 보유 and 예상 주문 on the right. Crypto keeps its form beside the
live order book. 내 보유 and 예상 주문 belong to other components: AccountHoldings
(its read, 손절가/익절가 sheet and guide target) and the keyed order form (its
inputs and preview) draw them into named slots (`OrderAside`); the list under
the card then holds only the account's other holdings, so nothing shows twice.
A slot is emptied whenever its owner unmounts (side, method, asset, account).

예상 주문 reuses the existing preview/quote amounts. Its badge is the expected
handling under the known session, never a fill: 정규장 대기 (limit while
closed), 주문 불가 (market/LOC while closed), 체결 대기 (limit), 종가 대기 (LOC),
즉시 체결 (market); unknown market status shows none. A limit BUY total is 예상
예약금액; 주문 후 사용 가능 is the available cash minus that total (매도: 주문 후
매도 가능 in shares). Entered prices and quantities are shown exactly as sent.
The price contract carries only the change rate, so the card shows 전일대비
▲/▼ with the rate; no change amount or day low/high is derived.

**Keyboard on Android.** The app is edge to edge (`edgeToEdgeEnabled=true`,
`setDecorFitsSystemWindows(false)`), so `adjustResize` no longer shrinks the
window: the keyboard covers the screen. Screens pad with KeyboardAvoidingView on
both platforms (`behavior="padding"`, header height offset): order, FX, inquiry,
futures and market search. Login and sign-up scroll inside one that runs on
Android only while the keyboard is up (Android's hide event reports the visible
area's height, which would leave status/navigation bar padding behind on a
full-window screen). Bottom sheets and the order asset sheet rise by
`useKeyboardCover`: the event's height plus, on Android, the navigation bar
inset it leaves out. Nothing is measured against the keyboard's `screenY`:
Fabric's `measureInWindow` is offset by the status bar on Android, `screenY` is
not. Device checks (3-button/gesture navigation, iOS) remain to be done.

**Beginner guide targets (stock quests).** 금액과 수수료 points at the card's fee
and total rows (`order-summary-amounts`), 보유종목과 수익률 at the 내 보유
figures (`order-holding-figures`): small enough for the guide card to sit beside
them at 320px with 2x text.

## 2026-10-20 — device check for the bottom bar

The bar's code is unchanged: no defect was found in `8 + insets.bottom` (the
root provider's `navigationBars()` inset under edge-to-edge), and `content`
(`flex: 1`, `minHeight: 0`) cannot push the bar down. What was missing is a way
to tell which build a device runs (every preview APK is 1.0 / 1) and to measure
the bar against the system navigation bar on the device:

- EAS builds are stamped (`app.config.js` → `extra.build`): MY › 설정 › 앱 정보
  shows `빌드 <commit> · <profile>`; anything else shows `개발 빌드`.
- With the screen open on a USB-debugging device:
  `node scripts/android-layout-check.cjs --adb <adb or adb.exe> --screenshot out.png`
  prints the navigation bar frame (`dumpsys window`), each action's clickable
  bounds (`uiautomator`), the gap in px/dp, and — from the bar's padding under
  the actions — the bottom inset the app applied, with a diagnosis (clear /
  no inset / inset smaller than the bar / screen past the display). Exit 0
  clear, 1 overlap, 2 nothing to compare. Run it in 3-button and gesture mode.

Android native verification is still NOT_RUN (no device or emulator here).

## 2026-12-24 — 주문 화면 통합 개편 (국내·미국 주식, 암호화폐 현물, 선물)

**Frame.** `Order`와 `Futures` route는 하단 탭바를 숨기고(`MainTabs` `FULL_SCREEN_MARKET_ROUTES`) 스택 헤더 없이 `TradingFrame`의 공통 조각을 쓴다: `TradingHeader`(뒤로, 종목명 ▾ = 종목 변경, 현재가·전일대비, 도구: KRW 전환·차트·호가 접기), `TradingTabs`(밑줄 3탭, 배지 없음), `TradingFooter`/`FooterFigures`(주문 탭 전용 고정 하단). 현물과 선물의 주문 로직은 합치지 않았다.

- 탭: 주식·현물 `주문|보유|대기`, 선물 `주문|포지션|대기`. 주문 폼은 탭을 옮겨도 마운트된 채 숨겨지므로 입력이 유지된다. 보유·대기는 처음 열 때 마운트된다. 종목·계정·방향이 바뀌면 화면이 다시 키잉돼 주문 탭으로 돌아온다(기존 초기화 정책).
- 호가(현물·선물): 왼쪽 38% / 폼 62%. 접기 또는 다른 탭·화면 이탈 시 구독을 끈다(`enabled=false`). 주식에는 호가를 새로 만들지 않았다(단일 열 100%).
- 호가 행 탭 = 가격 입력 편의만: 지정가 → 지정가, 조건 → 포커스한 칸(기본 감시가격, 발동 시 지정가격), 시장가 → 없음. 원본 가격 문자열(`orderBookInputPrice`)을 그대로 넣고, 다른 종목의 호가는 그리지 않으며, 오래된 호가는 눌리지 않는다.
- 선물 헤더 가격은 Futures Last, 전일대비는 상세와 같은 `futuresPreviousDayChange`(직전 UTC 1d 종가 기준)다.

**Form.** 방향 버튼 → 주문 유형 드롭다운 순서. 비율 슬라이더는 주문 폼에서 없앴다(레버리지·TP/SL·포지션 종료 시트의 슬라이더는 유지). 직접 입력 + −/+ (`orderStepper`: 주식 1주, USD 금액 10 USD, 수량은 입력한 마지막 소수 자리 1단위; 0 이하로 내려가지 않음) + 25/50/75/100% 칩 한 줄. 칩이 4개 들어가지 않으면(큰 글씨·호가 옆) 2×2로 바뀐다. 비율·수수료 버퍼·예약·반올림·검증 경로는 그대로이며, 비율을 쓸 수 없는 이유는 칩의 접근성 힌트와 누를 때의 안내로 전한다.

- 선물: 증거금 모드와 레버리지를 한 시트(`FuturesLeverageSelect`)에서 바꾸고, 트리거 행은 `[격리 · 25x ▾] [주문 유형 ▾]` 한 줄(좁으면 두 줄)이다.
- 조건 주문: 이상/이하 도달 2열 칩. 일반 안내(정규장 외 감시, 자금·담보 미예약)는 감시가격/매도 기준가 옆 ⓘ 시트에 두고, 등록할 수 없는 이유 같은 긴급 사유는 본문에 남긴다. 선물 감시가격 ⓘ는 현물 문구 대신 선물 전용 설명(`FUTURES_TRIGGER_PRICE_HELP`)을 쓴다.
- 고정 하단: 주식·현물은 주문 가능 금액(매도: 매도 가능 수량), 예상 예약금액/예상 수령액/예상 결제금액, 주 버튼. 선물은 가용 증거금, 예상 증거금, 예상 청산가(교차는 `해당 없음`), 주 버튼. 금액은 칸에 맞게 줄어들고, 바닥 크기로도 안 들어가면 라벨·값 행으로 쌓인다(숫자 중간 줄바꿈 없음).

**Tabs.** 보유: 현재 종목 고정(미보유 상태 포함, `익절/손절 설정`) + 다른 보유 종목을 매입금액(평균단가×수량) 내림차순으로(`holdingsOrder`; 통화가 다르면 유효 환율이 있을 때만 섞어 비교). 다른 종목을 누르면 같은 계정으로 그 종목의 주문 탭을 연다. 포지션: 열린 행, 3×2 지표, `익절/손절 설정`·`포지션 종료`, 현재 종목 먼저, 교차 공동 담보 안내 유지. 대기: `PendingOrders scope`로 주식·현물 화면은 주식+현물만, 선물 화면은 선물만 보여 준다(취소 확인·수정·이력 유지).

**Copy.** 주문 화면·보유·포지션의 TP/SL 버튼과 안내는 `익절/손절 설정`(`TP_SL_TITLE`)으로 통일했다. 학습 가이드는 단계가 다른 탭에 있으면 먼저 그 탭을 가리킨다(`guideStepTab`).

Checks: unit/harness tests (`orderBookPriceFill`, `orderStepper`, `holdingsOrder`, `stockOrderCard`, `accountHoldings`, `quantityRatio`, `FuturesScreen`, `FuturesOrderForm` …). The RN-Web render check (464 screens: 320/360/390/430 × light/dark × 1x/2x, stock KRX/long/US, crypto/long, futures open/isolated/cross, all three tabs, book folded) was a scratch script. The older `test/browser/stockOrderBrowser.cjs`, `futuresOrderLayoutBrowser.cjs` and related scripts still assume the previous layout and need updating. Devices (iOS/Android) are not verified.

## 2026-12-25 — 주문 확인 시트와 완료 시트의 통화 단위

**Why.** 주문 버튼 한 번으로 바로 주문이 나가면 방향·수량을 잘못 넣은 것을 되돌릴 수 없다. 그래서 주문 버튼은 "물어보기"만 하고, 기존 제출 함수는 확인 버튼이 부른다. 제출 경로(견적 → 실행, 요청 잠금, 멱등성 키, 불확실 응답 재확인, 재견적)는 그대로 두었고 별도 주문 처리 계층은 만들지 않았다.

**One sheet, six forms.** `OrderConfirmSheet`(+ `useOrderConfirm`)를 시장가·지정가·LOC(`OrderPanel`), 조건 매수(`ConditionalBuyForm`), 조건 매도(`SellIntentForm`), 선물 시장가(`FuturesScreen`)·지정가(`FuturesLimitEntryForm`)·조건(`FuturesConditionalEntryForm`)이 함께 쓴다. 포지션 종료와 익절/손절 설정은 이미 자체 확인 단계가 있어 제외했다.

- 주문 버튼(`request…`) → 폼의 기존 검사(`…Ready`) → `confirm.ask(signature)`. 이때까지 견적·주문·예약 요청은 없다. 확인 버튼 → 같은 검사를 다시 하고 기존 제출 함수.
- `signature`는 계정·종목·방향·주문 유형·수량/금액·가격·레버리지·증거금 모드·익절/손절 초안을 담은 문자열이다. 시트는 지금 폼의 signature가 물어본 것과 같을 때만 열려 있다. 달라지거나 화면을 떠나거나 폼이 언마운트되면 닫히고, 새 주문은 다시 묻는다.
- 시트의 줄은 전송할 값과 같은 렌더에서 읽는다. 시세가 움직이면 예상 금액도 따라 바뀐다. 선물의 예상 수량은 Last를 따라 바뀌며 보이는 값이 전송된다. 확인할 수 없게 되면(잔액 부족, 장 마감, 시세 만료) 이유를 보여 주고 확인 버튼을 막는다.
- 확인은 한 번만 통한다. 첫 탭이 시트를 닫힌 것으로 표시하므로 닫히는 동안의 두 번째 탭은 아무것도 보내지 않는다.
- 결과가 불확실한 요청(응답 없음, 5xx, 계약 불일치)을 다시 누르면 시트 없이 같은 요청을 같은 견적·멱등성 키로 재확인한다. 새 주문으로 묻지 않는다.
- 문구: 시장가는 "현재 화면 시세로 계산한 예상"이며 체결로 표현하지 않는다. 지정가·LOC는 "등록/접수는 체결이 아니다"와 예약을, 조건주문은 발동 시 예상과 "등록 시 예약 없음"을 나눠 적는다. 교차 증거금 진입에는 청산가 줄이 없다.
- 학습 가이드는 시트가 열려 있는 동안(`confirmOpen`) 카드를 비켜 준다.

**Success sheet.** `mapper.ts`의 가격·금액은 `formatMoney`로 서버 응답의 통화에 따라 `원`/`$`를 붙인다. 응답에 통화가 없으면 단위를 추정하지 않고 숫자만 쓴다. 수량·수익률·가격 변동에는 붙이지 않고, 자릿수 정책은 그대로다. `홈으로 가기`의 모서리(12)는 이 시트의 스타일로만 바꿨고 공용 `CTAButton`은 그대로다.

Checks: `orderConfirm.test.ts`, `limitOrder.test.ts`와 기존 주문·선물 테스트(하네스의 `submit()`이 주문 버튼과 확인을 차례로 누른다).
