`docs/design/season-entry/SPEC.md`에 확정된 일반모드 시즌 참여 화면을 구현해줘. 서버와 앱을 이번 작업에서 모두 끝내줘.

먼저 읽을 것:
1. 루트 `AGENTS.md` (저장소 규칙. 이번 작업은 frontend와 backend를 모두 수정하는 것을 허락한다)
2. `docs/design/season-entry/SPEC.md` 전체
3. `backend/docs/general-season-contract.md`
4. `docs/design/season-entry/screens/`의 이미지 11장을 하나씩 직접 열어서 볼 것. 크기와 색은 `html/`에서 확인

진행 순서:
1. 관련 코드를 읽고, 바꿀 파일과 방법을 짧게 정리해서 보여줘. SPEC이 코드나 시즌 정책과 어긋나는 곳이 있으면 그때 알려줘. 내가 확인하면 구현을 시작해줘.
2. 서버: 시즌 중에 만든 일반계정을 바로 참여 처리 (SPEC 4절)
3. 앱: 기존 회원 화면 (SPEC 2절)
4. 앱: 신규 회원 화면과 문구 수정 (SPEC 3, 4, 5절)
5. 검증. 중간에 멈추지 말고 2~5를 이어서 진행해줘.

지킬 것:
- 확정 요청, 중복 방지, 실패 처리, 캐시 갱신은 지금 코드를 그대로 살려. 바꾸는 것은 화면과 흐름이다.
- 기존 테스트가 화면 구조 때문에 깨지면 같은 것을 확인하도록 고쳐줘. 지우거나 건너뛰지 마.
- 새 라이브러리를 추가하지 마.
- SPEC 7절의 "하지 않을 것"을 지켜.

검증:
- frontend: `npm run check`
- backend: `typecheck`, `build`, `lint:accounts:check`, 관련 jest, 가능하면 `integration:general-season`
- 새로 추가한 동작마다 테스트를 만들어. SPEC 8절 목록을 하나씩 확인해.
- 앱을 실행해 화면 11장을 캡처하고 `screens/`와 비교해. 다른 곳은 고쳐. 실행하지 못한 확인은 통과했다고 쓰지 말고 못 했다고 알려줘. 로컬 시즌은 `backend/docs/local-season-test.md`를 따르고 운영 DB에는 절대 연결하지 마.

끝나면 `general-season-contract.md`(3, 11, 12절)와 `HANDOVER.md`를 새 동작에 맞게 고치고, 무엇을 바꿨는지, 확인한 것과 못 한 것, 내가 배포 전에 할 일을 쉬운 말로 정리해줘. 커밋, 푸시, 배포는 하지 마.
