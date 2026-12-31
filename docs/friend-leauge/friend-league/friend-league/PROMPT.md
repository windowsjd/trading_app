친구 리그 기능을 새로 만들어줘. `docs/design/friend-league/`에 필요한 자료가 다 있어. `SPEC.md`를 처음부터 끝까지 읽고, `screens/`의 이미지를 전부 직접 열어본 다음 바로 작업을 시작해. `html/`은 글자 크기와 색, 간격을 확인할 때 보고, 왕관 그림은 `assets/`에 있는 것을 써.

친구끼리 2주 동안 수익률로 겨루고, 전용 채팅방에서 이야기하고, 매매 결과를 공유하는 기능이야. 신고와 차단, 초대 링크, 우승자 화면, 초기화 경고까지 이번에 한 번에 끝낼 거야. 이번 작업은 frontend와 backend를 모두 수정하는 것과 DB 마이그레이션 파일을 추가하는 것을 허락해.

**진행 방식**
- 계획을 먼저 보고하거나 확인을 기다리지 마. 바로 시작해서 끝까지 이어서 해.
- 시작할 때 `AGENTS.md`, `backend/AGENTS.md`, `HANDOVER.md`의 최근 항목과 SPEC에 나온 계약 문서를 읽고, SPEC에 적힌 파일과 동작이 지금 코드와 맞는지 확인해. SPEC은 `ee08e23` 기준이야.
- SPEC과 코드가 다르거나 정해지지 않은 것이 나오면 멈추지 말고 정해. SPEC의 규칙, 기존 코드의 방식, 더 안전하고 되돌리기 쉬운 쪽 순서로 골라. ★ 표시가 있는 기본값은 코드와 맞지 않으면 바꿔도 돼.
- 그렇게 정한 것은 이유와 함께 `PROGRESS.md`에 적고 마지막에 한꺼번에 알려줘.

**순서** (한 단계가 끝날 때마다 그 단계의 테스트를 돌리고 통과한 다음 넘어가)
1. 리그 서버: 표, 만들기, 참가, 수익률, 5분 집계, 하루 기록, 마감과 다음 회차, 방장 기능, 세 초기화 경로의 지수 이월
2. 리그 화면: 탭 구성, 01~05, 홈 카드
3. 채팅: 메시지, 실시간, 사진, 60일 정리, 08, 알림
4. 신고와 차단: 커뮤니티와 채팅, 관리자 콘솔, 13
5. 초대: 링크, 코드, 직접 초대, 앱이 열리는 처리
6. 매매 공유: 일부 매도, 선물 종료 화면, 채팅방에 공유
7. 결과: 우승 문구, 우승자 화면, 내 결과, 결과 공유
8. 초기화 경고, 회원탈퇴, 문서

작업이 길어서 대화가 정리될 수 있으니 `docs/design/friend-league/PROGRESS.md`에 끝낸 것, 남은 것, 정한 것을 단계마다 적어. 이어서 할 때는 그 파일과 SPEC을 다시 읽고 남은 것부터 계속해.

**특히 조심할 것**
- 수익률은 새 계산식을 만들지 말고 기존 시간가중 지수를 써. 초기화해도 이전 손실이 이어져야 해.
- 매매 공유의 숫자는 서버가 직접 읽어. 앱이 보낸 값을 믿지 마.
- 채팅은 HTTP와 WebSocket 양쪽에서 멤버인지 확인해.
- 커뮤니티의 익명 글이 차단 기능 때문에 누구 것인지 드러나면 안 돼. SPEC 7절을 꼭 지켜.
- 리그 작업이 실패하거나 느려져도 주문, 시세, 시즌, 초기화는 영향을 받으면 안 돼.
- 기존 테스트를 지우거나 건너뛰지 마. 정책이 바뀐 테스트(탭 이름, 지난 시즌 버튼, 친구 필터, 일부 매도 공유)는 새 정책을 확인하도록 고쳐.
- 우승자 화면의 움직임은 SPEC 9절의 표와 시간을 따르고 `html/19-winner.html`을 브라우저로 열어서 봐.

**하지 말 것**
- 운영 DB 연결, 배포, 커밋, 푸시, 앱 버전 변경, 새 라이브러리 추가
- SPEC 14절에 있는 것

**검증**
- frontend: `npm run check`
- backend: `npm run typecheck`, `npm run build`, `npm run lint:accounts:check`, 바꾼 파일 lint, 관련 jest, `npm run test:e2e`
- 저장소 루트: `node scripts/diagnostic-enforcement.cjs backend`, `node scripts/diagnostic-enforcement.cjs frontend`
- 로컬 PostgreSQL로 새 통합 테스트와 기존 `integration:general-season`, `integration:general-season-reset`, 그리고 `scripts/`의 community, friends, push-notifications, account-deletion 통합 테스트. 빈 DB와 기존 데이터가 있는 DB 양쪽에 마이그레이션이 적용되는지도 확인해.
- SPEC 15절을 하나씩 확인하고, 앱 화면을 캡처해서 `screens/`와 비교해.
- 새 화면과 기능 파일을 `lint:accounts:check` 범위에 넣어.

실행하지 못한 확인은 통과했다고 하지 말고 못 했다고 알려줘. 카카오톡에서 링크를 눌러 앱이 열리는지, 알림, 우승자 화면의 부드러움은 실제 폰에서 봐야 하니까 내가 따라 할 수 있는 확인 순서를 적어줘.

**끝나면**
- `backend/docs/friend-league-contract.md`를 새로 쓰고, 바뀐 계약 문서(community, friends, push-notifications, completed-trades-share, account-deletion, data-retention, general-season)와 `frontend/docs/trade-share.md`, `HANDOVER.md`를 고쳐.
- 앱 안의 이용약관과 개인정보 문서(`legalDocuments.ts`)에서 채팅, 사진, 신고, 차단, 60일 보관 때문에 바꿔야 할 문장을 찾아 수정안을 보여줘. 내가 확인하기 전에는 문서를 바꾸지 마.
- 마지막에 바꾼 것, 확인한 것과 못 한 것, 내가 직접 넣어야 할 값(서버 주소, Apple Team ID, Android 서명 지문)을 어디서 찾는지까지 쉬운 말로 정리해줘.
