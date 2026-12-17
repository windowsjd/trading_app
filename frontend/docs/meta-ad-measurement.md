# Meta 광고 성과 측정과 회원가입 완료 · 2026-12-15

트레이딩 클래스는 Facebook·Instagram 광고가 앱 설치와 실행, 실제 회원가입 완료로 이어지는지 측정한다. 가입 완료는 캠페인별 전환 성과 비교와 Meta 앱 광고 최적화에 쓰인다. 서비스 이용 분석, 금융 행동 수집, 보상형 광고 및 AdMob UMP는 이 동의와 별개다.

## 앱 동작

- 기존 `InlineBottomSheet`의 인셋 카드, 스크롤 영역과 고정 버튼을 사용한다. 기본 화면에 수신자, 목적, 제공 항목 요약, 국외 이전·보유 안내와 거부 방법을 표시한다. 상세 안내에서 전체 항목, Meta 개인정보 문의 경로, 제공 제외 데이터와 플랫폼별 내용을 확인할 수 있다.
- 첫 실행 또는 고지 개정 후 **설정 변경**과 **동의**를 같은 모양으로 제공한다. 설정 변경에서 스위치를 끈 상태로 저장하면 비동의로 기록한다. MY 설정과 둘러보기의 투자모드 탭에서도 같은 설정을 연다. 스위치 초기값은 해당 버전에 저장된 동의 상태다. 조작만으로는 저장하거나 SDK를 시작하지 않으며, 뒤로 가면 미저장 변경을 폐기한다.
- iOS는 법정 개인정보 제공·국외 이전 선택 동의를 저장하고 시트를 닫은 뒤, ATT가 미결정이고 요청 가능한 활성 앱에서 시스템 알림을 연다. 이미 허용했다면 곧바로 측정 시작을 시도한다. 비동의, 저장 실패, 거부·제한 상태에서는 요청하지 않는다. 시스템 알림을 받지 못한 사용자는 MY 설정이나 둘러보기의 투자모드에서 별도로 요청할 수 있다. ATT와 관계없이 가입과 앱 이용이 가능하다.
- 일반적인 ATT 사전 안내는 시스템 창을 여는 단일 버튼을 사용한다. Apple HIG는 법정 동의에 필요한 조작에 별도 여지를 두고, Apple 개인정보 안내는 현지 규제에 따른 동의 뒤 ATT를 표시하는 흐름을 설명한다. 앱은 먼저 개인정보 제공 여부를 독립적으로 기록하고 시스템 ATT의 결과를 별도로 적용한다. [Apple Privacy HIG](https://developer.apple.com/design/human-interface-guidelines/privacy/), [Apple 사용자 개인정보 및 데이터 사용](https://developer.apple.com/support/user-privacy-and-data-use/), [App Review 5.1.1·5.1.2](https://developer.apple.com/app-store/review/guidelines/#privacy)
- 동의 기록은 기기 단위로 AsyncStorage의 `trading-app:ad-measurement-consent`에 저장한다. 로그아웃과 계정 전환을 거쳐 유지된다. 버전 불일치, 손상, 읽기 실패, 미결정, 거부 상태에서는 시작하지 않는다. 저장 실패 시 화면에 오류를 알리고 선택을 다시 시도할 수 있다. 철회는 SDK 중단부터 시도하고, 확인하지 못하면 이를 안내한다.
- 웹, Expo Go 및 세 네이티브 메서드가 빠진 이전 바이너리에서는 광고 성과 측정 UI와 호출을 비활성화한다. 새 브리지가 포함된 앱 바이너리가 필요하다.

## 가입 이벤트와 데이터 경계

- `frontend/src/features/auth/api.ts`의 `POST /api/v1/auth/signup` 성공 경로에서 HTTP `201`, 성공 응답, 신규 활성 회원을 확인한다. 백엔드는 단일 트랜잭션에서 이메일 인증 증명을 소비하고 신규 사용자와 갱신 세션을 만든 뒤 응답한다. 이메일 코드 인증, 로그인과 세션 복구, 화면 재진입과 재렌더링은 이 경로를 타지 않는다.
- 서버의 단회 인증 증명과 고유 키 충돌 처리로 처리된 요청의 재시도는 다시 성공할 수 없다. 앱은 같은 프로세스에서 성공 응답의 내부 회원 ID를 메모리에 보관해 응답 재생도 무시한다. 이 ID는 인증 모듈 밖으로 전달되지 않으며 저장소에 쓰이지 않는다. 동의 전 가입이나 SDK 준비 중 가입은 그 시점에 버린다. 동의 후 과거 이벤트를 보내는 앱 큐와 재시도는 없다.
- `controller.ts`는 현재 버전 동의, 실제로 확인된 SDK 시작, iOS ATT 및 진행 중인 저장·철회·재확인 작업을 검사한다. `metaSdk.native.ts`는 `NativeModules.FBSettings`의 전용 메서드만 호출한다. 각 네이티브 구현에서 시작·이벤트·중단은 같은 메인 큐를 쓰고, 실행 상태를 다시 검증한다. iOS는 호출 시점의 OS ATT와 활성 상태도 확인한다.
- Android는 `AppEventsConstants.EVENT_NAME_COMPLETED_REGISTRATION`, iOS는 `FBSDKAppEventNameCompletedRegistration`을 사용한다. 두 상수는 `fb_mobile_complete_registration`이다. 앱에서 제공하는 이벤트 값·파라미터·인증 토큰·이메일·전화번호·이름·회원/계정 ID·금융 관련 정보는 없다. SDK에서 기존 광고·기기·앱 컨텍스트를 붙일 수 있으며 고지문과 방침 2항이 그 범위를 공유한다. 가입 처리는 SDK 응답을 기다리지 않는다. [Meta Android App Events](https://developers.facebook.com/docs/app-events/getting-started-app-events-android/), [Meta iOS App Events](https://developers.facebook.com/docs/app-events/getting-started-app-events-ios/), [표준 이벤트 이름](https://developers.facebook.com/docs/marketing-api/app-event-api/v2.8)
- `nativeConfig.test.ts`가 라이브러리 JS의 직접 import, 일반 이벤트 로거, 사용자 식별 정보, 부가 인자와 명시적 flush 호출을 제한한다. Meta 서버의 자동 고급 매칭과 코드리스 이벤트는 운영자가 꺼진 상태를 확인해야 한다.

## 네이티브 SDK 안전장치

`react-native-fbsdk-next 13.4.3`과 기존 Android Meta SDK 18.3.0을 유지한다. npm `postinstall`에서 패치가 적용된다.

- **시작 차단.** Android 매니페스트의 `FacebookInitProvider` 제거와 기본 플래그 세 개 false를 유지한다. 옛 provider는 JS보다 먼저 SDK를 초기화하고 미전송 이벤트를 읽으며 캐시된 서버 설정을 적용할 수 있었다. iOS는 `expo-module.config.json`의 Expo `FacebookAppDelegate` 구독 제거를 유지한다. 이 훅은 Info.plist 설정과 별도로 시작 시 SDK 초기화와 서버 설정 요청을 할 수 있다. 두 플랫폼 모두 현재 동의가 확인된 뒤에만 패치의 `startMeasurement`를 호출한다.
- **설치·실행.** Android의 초기화 및 `activateApp` 호출, 초기화 전에 시작된 현재 Activity 콜백 재생, 18.3.0 `activityReferences` 보정과 ProGuard 보호를 유지한다. iOS는 허용 후 `initializeSDK`를 호출한다. SDK 초기 설정 이후 활성 앱의 실행 이벤트 처리와 네트워크 전송은 SDK가 이어서 수행한다. [Meta iOS ApplicationDelegate 소스](https://github.com/facebook/facebook-ios-sdk/blob/v18.1.1/FBSDKCoreKit/FBSDKCoreKit/ApplicationDelegate.swift)
- **철회 및 재동의.** 중단 요청이 접수되면 JS는 바로 새 가입 이벤트를 차단한다. 네이티브는 실행 표시를 끄고 자동 전송을 `EXPLICIT_ONLY`로 바꾸고 자동 이벤트·광고 ID 수집을 내린다. Android는 기존 기기 내 처리 제한도 유지한다. 두 플랫폼에서 마지막 중단 동의를 따로 보관하고, 이미 구동하다 중단한 프로세스의 재동의는 새 실행부터 반영한다. 철회 기록 또는 동의 ID 변경을 발견하면 새 시작 전에 SDK 미전송 디스크 이벤트 및 이전 세션 파일을 폐기한다. iOS는 백그라운드에서 자동 전송을 잠그고 복귀 시 네이티브 ATT를 확인한다. `decidedAt`은 시작·중단을 잇는 기기 내 키로 SDK 이벤트에 넣지 않는다. [Android AppEventsLogger 소스](https://github.com/facebook/facebook-android-sdk/blob/sdk-version-18.3.0/facebook-core/src/main/java/com/facebook/appevents/AppEventsLogger.kt), [iOS 이벤트 저장소 소스](https://github.com/facebook/facebook-ios-sdk/blob/v18.1.1/FBSDKCoreKit/FBSDKCoreKit/AppEvents/Internal/FBSDKAppEventsStateManager.m)
- **iOS 부분 초기화.** 버전 범위가 18.x인 기존 podspec을 사용하며, 소스 조사는 v18.1.1을 기준으로 했다. SDK는 초기화 호출 여부를 먼저 기록하고 의존성 구성, 캐시 로딩, 이벤트 저장 관찰자 등록을 진행한다. 일부 초기 설정과 요청은 나중에 처리된다. 브리지는 시작 전에 실패·중단 표식을 기록하고 SDK가 Info.plist보다 먼저 읽을 수 있는 저장된 자동 로깅·광고 ID 플래그를 끈다. 초기화를 호출하기 직전 시도를 표시하고, 설정 의존성이 준비된 뒤 광고 측정을 설정한다. 마지막 단계가 성공해야 가입 이벤트 호출이 가능하다. 초기화가 도중에 예외로 끝나면 같은 프로세스의 재시작을 차단하고 `EXPLICIT_ONLY` 적용을 시도한다. 설정 의존성이 확인된 경우에만 두 설정을 끄며, 한 조치가 예외를 내도 다음 조치는 시도한다. 초기화 확인이 지연되거나 응답이 없으면 JS도 시간 제한 후 중단을 요청한다. 다음 프로세스는 중단 표식을 읽어 기존 SDK 이벤트와 세션 파일을 먼저 폐기한다. [ApplicationDelegate](https://github.com/facebook/facebook-ios-sdk/blob/v18.1.1/FBSDKCoreKit/FBSDKCoreKit/ApplicationDelegate.swift), [AppEvents](https://github.com/facebook/facebook-ios-sdk/blob/v18.1.1/FBSDKCoreKit/FBSDKCoreKit/AppEvents/FBSDKAppEvents.m), [설정값 저장·검증](https://github.com/facebook/facebook-ios-sdk/blob/v18.1.1/FBSDKCoreKit/FBSDKCoreKit/Settings%2BPersistedProperties.swift)
- **SDK 한계.** 앱이 제공하는 이벤트 호출의 중복 방지와 SDK 네트워크 전달은 구분한다. 이미 전송 중인 요청은 철회로 회수할 수 없다. SDK 내부 콜백과 일부 설정 조회는 초기화 후 남을 수 있다. 철회가 네이티브 또는 앱 저장소에 기록되기 전 프로세스가 종료되거나 둘 다 기록에 실패한 경우 철회 지속을 보장할 수 없다. iOS CocoaPods가 실제로 해석한 18.x SDK의 저장 경로와 초기화·전송 동작은 배포 전 확인한다.
- **AdMob.** 각 SDK의 시작 경로 및 UMP 동의는 별도다. Android `AD_ID`와 iOS ATT는 기기/앱 단위로 적용되므로, iOS ATT 허용 시 AdMob도 광고 식별자를 사용할 수 있다. 기존 AdServices 권한 차단과 비개인화 광고 요청은 유지한다. ATT 거부 시 Meta AEM을 별도로 사용하는 경로는 추가하지 않았다.

## 방침·동의 및 출시 전 확인

- 앱 개인정보처리방침과 선택 Meta 동의 고지는 `2026-12-15.2`다. 같은 날의 이전 문구와 구별하는 개정 번호이며 시행일 표기가 아니다. 상세 고지와 앱 방침에 Meta 공식 개인정보 문의센터를 연결하고 개인정보처리방침 링크도 유지한다. 문의센터는 Meta 로그인을 요구할 수 있다. 실제 수신자·이용 목적·항목·전송 방식과 데이터 수집 범위에는 추가 사항이 없다. 이전 선택 동의는 이번 고지 동의로 간주하지 않는다. 가입 API는 이전 방침 `2026-12-15`, `2026-11-21`, `2026-10-20`도 받는다. 이용약관 버전은 `2026-10-20`이다. [Meta 개인정보 문의센터](https://help.meta.com/support/privacy/), [Meta 개인정보처리방침](https://www.facebook.com/privacy/policy/)
- **출시 전 해결 사항.** 개인정보 보호법 제17조·제22조·제28조의8과 시행령에 따라 수신자 정보, 이전 국가, 시기·방법, 목적 및 보유·이용 기간을 동의 전에 명확히 안내해야 한다. 공개 Meta 규정 페이지로 이 앱에 적용되는 사업자 약관과 국외 이전 조건의 원문을 열람하지 못했다. 공식 광고 데이터 처리 안내는 일반 처리 조건을 설명하며 계약상 수신 법인·필수 연락처·실제 이전 국가 전체·이벤트 유형별 보유 및 이용 기간을 확정하기에는 부족하다. 운영자는 앱에 적용되는 약관·처리 조건으로 이를 확인하고, 법무는 상세 고지 및 별도 동의 표시를 검토한다. 기존 문구와 공식 문의 링크만으로 필수 고지를 충족했다고 처리하지 않는다. 검토가 끝나면 앱 고지와 [웹 개인정보처리방침](https://nanghwa.com/tradingclass/privacy/)을 맞춰 공지하고, 새 가입 방침 버전을 수용하는 백엔드를 앱보다 먼저 배포한다. [Meta Business Tools Terms](https://www.facebook.com/legal/technology_terms), [Meta 광고 데이터 처리·준수 안내](https://eventsmanager.facebook.com/business/data-privacy/compliance), [개인정보 보호법 제17조](https://www.law.go.kr/법령/개인정보보호법/제17조), [제22조](https://www.law.go.kr/lsLinkCommonInfo.do?chrClsCd=010202&lsJoLnkSeq=1034512973), [제28조의8](https://www.law.go.kr/LSW/lsLinkCommonInfo.do?chrClsCd=010202&lsJoLnkSeq=1029334957), [중요 내용 표시 기준](https://www.law.go.kr/admRulLsInfoP.do?admRulSeq=2100000284146&chrClsCd=010202), [Google Play 명시적 고지·동의](https://support.google.com/googleplay/android-developer/answer/11150561)

## 콘솔 및 실기기 확인

1. **Meta 개발자센터**에서 기존 앱 ID `1450675133819583`, Android `com.nanghwa.tradingclass`, iOS `com.leagueoftrading`, App Store·Google Play 연결, 방침 URL, 라이브 모드와 광고 계정 권한을 확인한다. 운영 App Secret은 기기 앱에 넣지 않는다.
2. **이벤트 관리자**에서 앱 데이터 소스와 금융 서비스 관련 업종·지역별 제한, 표준 CompleteRegistration 수신 및 사용 가능 여부를 확인한다. 제한이 있는 경우 허용 범위를 따르고 대체 이벤트로 전송하지 않는다. 자동 고급 매칭, 코드리스/추천 행동 이벤트, 자동 인앱결제 및 추가 이벤트 상세 기능은 꺼진 상태를 확인하고, 기본 설치·실행 로그는 확인한다. [데이터 소스 분류](https://www.facebook.com/business/help/1402913027039332), [데이터 공유 제한](https://www.facebook.com/business/help/511197658391698)
3. **광고 관리자**의 앱 홍보 캠페인에서 앱·데이터 소스를 연결한다. 이벤트 관리자에서 실제 수신하고 최적화 대상으로 선택 가능한 경우에만 가입 완료를 목표로 설정한다. 캠페인별 가입하기·획득당 비용과 귀속을 확인한다. 이번 저장소 작업에서 이벤트 사용 가능 여부나 캠페인 귀속은 확인하지 않았다. [Meta 앱 이벤트 최적화](https://www.facebook.com/business/news/beyond-mobile-app-install/)
4. **App Store Connect와 Play Console**에서 회원가입 완료를 포함한 제품 상호작용/앱 활동, 광고·기기 식별자, 진단·SDK 부가정보와 광고 목적·추적·수집·공유 항목을 실제 수집에 맞게 대조한다. Play 광고 ID 선언과 App Store의 추적 공개, 심사 메모의 별도 ATT 경로를 갱신한다. AdMob UMP에 별도 iOS IDFA 메시지가 게시되어 있는지도 확인한다. [Apple 앱 개인정보 세부사항](https://developer.apple.com/app-store/app-privacy-details/), [Google Play 데이터 보안](https://support.google.com/googleplay/android-developer/answer/10787469)
5. **신규 네이티브 내부 빌드**에서 콜드 스타트·거부·이전 동의·손상 기록·iOS ATT 미허용·철회 이후의 Meta 연결/이벤트를 네트워크와 이벤트 관리자에서 확인한다. iOS 초기 화면에서 앱 동의를 저장한 뒤 ATT를 허용·거부하는 두 흐름을 확인한다. 허용 시 설치·실행 이벤트와 실제 신규 가입 한 건당 표준 이벤트 한 건을 확인한다. 거부 상태 또는 가입 실패·인증만 완료·기존 로그인·복구에서는 이벤트가 없어야 한다. 오프라인에서 큐를 만든 뒤 철회·재동의하여 이전 이벤트가 올라오지 않는지 확인한다. 실기기 다크모드, 글꼴 확대, 안전 영역, AdMob 배너 및 보상 지급도 확인한다.

## 로컬 검증 기록 · 2026-12-15.2

- 프론트엔드 `npm run typecheck`, `npm run lint:accounts:check`, Meta·인증·문서·MY·둘러보기·AdMob 관련 테스트 326개 통과. 모의 테스트에서 저장과 시트 닫힘 이후 ATT 요청, 거부·권한 불명·저장 실패, 철회 경쟁, 지연된 SDK 시작 응답과 이벤트 차단을 확인했다. 네이티브 코드 계약으로 사전 차단, 플래그 초기화, 부분 중단 및 큐 폐기 순서를 검사했다.
- 백엔드 `npm run typecheck`, `npm test -- --runInBand auth.service.spec.ts email-verification.service.spec.ts auth.integration.spec.ts` 75개 통과. PostgreSQL 스모크는 `AUTH_DB_SMOKE=1` 미설정으로 미실행이다.
- 웹·Android·iOS Expo 번들, iOS `expo prebuild --platform ios --no-install`과 Expo 자동 링크 검사, npm 13.4.3 원본에 패치 적용 검사 통과. 실제 iOS 컴파일, SDK 실행·네트워크 요청·Meta 수신은 실기기 내부 빌드로 확인한다.

관련 프론트엔드 테스트는 `frontend/`에서 실행했다.

```sh
node --test --test-isolation=none --test-concurrency=1 \
  src/features/adMeasurement/*.test.ts src/features/auth/*.test.ts src/screens/auth/*.test.ts \
  src/constants/legalDocuments.test.ts src/features/friends/friends.test.ts \
  src/screens/my/SettingsScreen.test.ts src/screens/home/guestScreens.test.ts \
  src/features/appRelease/api.test.ts src/features/ads/*.test.ts \
  src/components/ads/*.test.ts src/features/adRewards/*.test.ts
```

## 기존 MY와 동의 화면 검증 · 2026-12-15

- 프론트엔드 `npm run typecheck`와 `npm run lint:accounts:check`, Meta·인증·문서·MY·둘러보기·AdMob 관련 Node 테스트 317개 통과. 전체 `npm test`는 시간 제한에 도달했다. 그 실행에서 확인된 작업 범위 밖의 실패 5개 파일은 변경 전 HEAD `6f66a82d`에서도 재현됐다. 인증 하네스가 새 네이티브 경계를 웹 환경으로 로드하도록 수정하고 방침 화면의 새 링크 검증을 추가한 뒤 관련 테스트를 다시 통과했다.
- 백엔드 `npm run typecheck`, `npm test -- --runInBand auth.service.spec.ts email-verification.service.spec.ts auth.integration.spec.ts` 74개 통과. PostgreSQL 통합 스모크는 `AUTH_DB_SMOKE=1` 미설정으로 실행 대상에서 제외됐다.
- Expo 웹·Android·iOS JS 번들 내보내기, 임시 디렉터리의 iOS `expo prebuild --platform ios --no-install`, iOS Expo 자동 링크 설정에서 `FacebookAppDelegate` 미등록, npm 13.4.3 원본에 네이티브 패치 적용 검사 통과. Android `:app:assembleDebug`는 샌드박스에서 Gradle 9.0 다운로드가 차단됐다. iOS 컴파일·실기기·Meta 이벤트 수신은 미검증이다.
- React Native Web에서 실제 변경 화면을 렌더링하고 친구 요청과 동의 저장은 모의 처리했다. Chromium에서 메뉴 높이·순서·스크롤, 상세 펼침 후 스크롤, 두 버튼의 동일 크기, 설정에서 뒤로 가기와 비동의 저장, 2배 글꼴과 화면 양옆 안전 영역을 확인했다. [스크린샷 및 측정값](artifacts/meta-measurement-2026-12-15/verification.json)
