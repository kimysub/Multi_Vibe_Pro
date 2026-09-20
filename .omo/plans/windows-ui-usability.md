# Windows·macOS UI·사용성 개선 목록과 실행 계획

## TL;DR (For humans)

**먼저 고칠 것은 닫기 동작의 신뢰성과 좁은 창의 조작 불능 문제다.** 사이드바 표시·숨김은 현재 저장소에 이미 있으므로, 기존 기능을 찾기 쉽고 안정적으로 만드는 방향으로 개선한다.

**macOS 호환성 유지는 모든 작업의 필수 조건이다.** Windows 오류를 고치면서 macOS의 빌드·로컬 PTY·SSH·단축키·렌더링·설정 복원을 퇴행시키지 않는다. 완료 판정에는 두 OS의 실앱 검증이 필요하다. 기존 문서 링크 유지를 위해 파일명은 `windows-ui-usability.md`로 유지한다.

| 순서 | 결과물 | 예상 작업량* |
| --- | --- | --- |
| 1 | 패널 종료 경합·실패 처리, 마지막 패널 안내, 일관된 닫기 UI | 2–3일 |
| 2 | 항상 접근 가능한 좌우 패널 토글, 좁은 창 레이아웃, 크기·상태 복원 | 1.5–2.5일 |
| 3 | 키보드·한국어 IME·포커스·접근성 개선, 오류 피드백 | 1.5–2.5일 |
| 4 | Windows·macOS 실앱 회귀 검증과 결과 기록 | 2–3일 |

*1인 개발 및 두 OS 시험 환경 확보 기준 추정치이며 Windows 간헐 오류 재현과 macOS 회귀 수정에 따라 달라진다. 단계는 적용 순서이며 요청 범위를 줄이는 구분이 아니다.

조사일: 2026-09-19. 기준 커밋: `362f2e2406619973e7b153cad297d22dd5d57a1d`.
의도: `clear` — 최초 요청은 저장소 기반 개선 목록과 계획 작성이다. 후속 요청으로 이 계획과 전달 프롬프트의 별도 브랜치 커밋 및 새 세션에서의 구현 실행이 승인됐다. 현재 계획 작성 세션은 문서 커밋과 실행 세션 전달까지 수행한다. 별도 고정밀 검토 요청은 없었다.

### 이번에 확인한 것

- 브라우저 미리보기의 **800×600에서 Files를 열면 중앙 작업 영역이 59px로 축소**된다. 툴바 실제 폭은 약 552px여서 Close pane·Files 등의 버튼이 중앙 컨테이너 밖에서 잘린다. 파일 패널 내부에도 전용 닫기 버튼이 없다.
- **왼쪽 사이드바 토글은 이미 동작한다.** 경계 중앙의 `‹ / ›` 버튼이며 숨김 여부도 카탈로그에 저장한다. 요청은 신규 토글 구현보다 노출·단축키·복원 품질 개선으로 해결하는 것이 적절하다.
- **마지막 터미널 한 개는 닫기를 무시하도록 구현되어 있다.** 버튼은 활성 상태이고 이유를 표시하지 않는다. Windows 오류와 별개로 “닫기가 안 된다”는 경험을 만든다.
- 프런트엔드 검사: `npm run test:unit`은 160개 중 **159 통과 / 1 건너뜀 / 0 실패**, `npm run build` 성공. 번들 500kB 초과 경고는 존재한다.
- 실제 Windows Tauri 세션 종료·ConPTY·SSH·DPI·IME는 이번에 재현하지 않았다. 브라우저 미리보기는 백엔드가 없는 모드다. 따라서 사용자께서 겪은 간헐적 닫기 오류의 단일 원인을 확정하지 않는다.
- macOS 호환성 요구를 추가 반영했다. `src/shortcuts.ts:129–135`에는 Ctrl/Cmd 처리, `src-tauri/src/session/mod.rs:52–59`에는 Unix `$SHELL` 경로, `src-tauri/src/session/local_session.rs:191–197`에는 Unix 실제 PTY 테스트가 있다. 이는 보존할 코드 근거이며, 이번에 macOS에서 실행해 통과했다는 뜻은 아니다.

## Scope

### 개선 목록

분류: **재현** = 이번 UI 조작으로 관찰, **코드 확인** = 소스의 실제 동작/누락 확인, **가설** = 특정 런타임 조건이 필요하고 아직 재현하지 않음, **제안** = 제품 사용성 개선.

| ID | 우선순위·분류 | 문제와 사용자 영향 | 개선 내용 | 코드 근거 |
| --- | --- | --- | --- | --- |
| U01 | P0 · 재현 | 800×600에서 Files를 열면 중앙이 59px로 줄어 닫기·토글 버튼 접근이 어려움 | 공통 상단 조작 영역을 중앙 칼럼 밖으로 이동, 최소 작업 폭 보장, 좁은 창에서는 파일 패널을 drawer로 표시하고 내부 닫기 제공 | `src/styles.css:41,63,72,526`, `src/main.ts:224`, `src/filepanel/filePanel.ts:258`, `src-tauri/tauri.conf.json:17` |
| U02 | P0 · 코드 확인 | 마지막 패널 닫기 요청이 조용히 무시됨 | 현재 최소 한 패널 정책을 유지하되 ×/툴바 비활성 상태와 이유 표시. 단축키에는 간단한 안내. 종료된 세션에도 정책 설명 | `src/workstation.ts:452–462`, `src/ui/toolbar.ts:27–37` |
| U03 | P0 · 코드 확인, 런타임 영향 미검증 | `spawn` 응답 전 닫으면 `backendId`가 없어 close를 보내지 못하고, 늦은 응답이 폐기된 Pane에 ID를 기록함. 늦은 이벤트도 `disposed` 확인 없이 처리 | 세션 생성 세대·종료 의도를 관리하고, 늦게 생성된 세션을 즉시 회수. 폐기된 Pane의 이벤트·재연결·렌더링 차단 | `src/workstation.ts:223`, `src/term/pane.ts:931–971,1266–1279,1427–1460` |
| U04 | P0 · 코드 확인, 예외 발생은 가설 | 레이아웃부터 바꾼 후 `dispose()`를 호출. WebGL/xterm 정리에서 동기 예외가 나면 DOM·router·카탈로그 정리가 건너뛰어짐 | UI 정리는 예외와 무관하게 끝내고 backend 정리는 별도 결과로 관찰. 반복 닫기를 멱등 처리 | `src/workstation.ts:465–485`, `src/term/pane.ts:1458–1460` |
| U05 | P1 · 코드 확인 / Windows 지연은 가설 | backend close/reap 오류는 프런트에서 무시. 로컬 close는 동기 kill/wait를 async 경로에서 실행하고 오류도 버림 | 소유한 세션의 종료 결과·지연을 노출하고 blocking 종료를 분리. 종료가 확인되지 않으면 성공처럼 숨기지 않음 | `src/term/pane.ts:1444–1450`, `src-tauri/src/commands.rs:160–164`, `src-tauri/src/session/local_session.rs:157–169` |
| U06 | P1 · 코드 확인·제안 | ×는 즉시 종료, 툴바/단축키는 `window.confirm`. 같은 닫기의 결과와 확인 방식이 다름. ×는 18×18px | 모든 진입점에 같은 정책 적용. 실행/연결 중은 앱 내부 확인창, 이미 종료된 세션은 직접 닫기. 28×28px 조작 영역과 명확한 이름 | `src/workstation.ts:199–210,452–462`, `src/styles.css:603–628` |
| U07 | P1 · 재현·코드 확인 | 사이드바 토글이 경계의 20×40px 화살표에만 있어 발견하기 어려움. 펼침 상태 ARIA와 단축키 없음 | 항상 보이는 `Sidebar` 토글과 Windows `Ctrl+Alt+B` / macOS `Cmd+Option+B`, OS별 툴팁. 기존 경계 버튼도 같은 상태를 사용 | `index.html:16`, `src/main.ts:305–326`, `src/styles.css:188–199`, `src/shortcuts.ts:79–99` |
| U08 | P1 · 코드 확인·제안 | 좌우 폭은 재시작 때 초기화. 파일 패널 drag는 `pointercancel` 처리 없음. 창보다 넓게 늘릴 수 있음 | 양쪽 폭·우측 표시 상태 저장, 창 폭에 맞춘 제한, 포인터 취소·capture 해제 처리, 최종 repaint 통합 | `src/main.ts:301–305,378–398`, `src/filepanel/filePanel.ts:1175–1191`, `src/ui/catalogStore.ts:80–100` |
| U09 | P1 · 코드 확인 / IME 현상은 가설 | 전역 캡처 단축키가 일반 입력/모달 여부를 보지 않음. 파일 패널은 Tab을 섹션 이동에 소비하고 Esc는 blur만 함. 입력 폼의 IME Enter 방어가 불균일 | 모달→입력→영역 명령 순으로 키 처리. Tab으로 패널을 빠져나갈 수 있게 하고 Esc의 초점을 복원. 한국어 조합 중 제출·명령 차단 | `src/shortcuts.ts:182–202`, `src/filepanel/filePanel.ts:215–221,755–828,1080–1135` |
| U10 | P2 · 코드 확인 | `New pane` 툴팁은 `Ctrl+Alt+D`지만 실제 키는 수평 분할이고 버튼은 자동 방향 분할 | 실제 동일 명령에만 단축키 표기. 분할 방향과 최대화/복원 상태를 분명히 표시 | `src/ui/toolbar.ts:15–20`, `src/shortcuts.ts:86`, `src/workstation.ts:500–509` |
| U11 | P2 · 코드 확인·제안 | 프로젝트 메뉴·ToDo 컨트롤·폼의 이름/상태/초점 복원이 불완전. I/O 진단은 클릭 가능한 span. Sidebar 전체 재렌더로 초점이 사라질 여지 | 토글·폼 라벨 연결, 메뉴 열림/닫힘과 초점 복원, ToDo 이름 연결, 진단을 키보드 가능한 버튼으로 전환 | `src/ui/sidebar.ts:117–123,480–537,737–761`, `src/ui/statusBar.ts:30–41` |
| U12 | P2 · 코드 확인 | 설정 저장 실패가 콘솔 경고에만 남아 사용자는 성공으로 인식. 카탈로그 읽기 실패/손상도 빈 목록으로 축약 | 저장 실패 배너·재시도, 마지막 성공 상태 구분. 손상 파일 보존·복구 안내와 안전한 저장을 추가 | `src/ui/catalogStore.ts:147–150`, `src/ipc.ts:157–168`, `src-tauri/src/catalog/mod.rs:38–52` |

### 제품 동작의 기본안

1. **마지막 패널**: 기존 한 개 유지 정책을 보존하고 닫을 수 없는 이유를 표시한다. 마지막 패널도 제거하는 빈 워크스페이스 설계는 별도 선택 사항이다. 단순히 제한을 제거하면 `PaneLayout`·복원·프로젝트 전환의 전제가 바뀌므로 이번 안정화에 몰래 포함하지 않는다.
2. **패널 닫기**: 실행 중 또는 연결 중인 세션은 ×/툴바/단축키 모두 같은 비동기 확인창을 사용한다. 설명에는 local 프로세스 종료 또는 원격 tmux 세션 종료라는 결과를 보여준다. 실제 foreground job 여부는 현재 API로 확인할 수 없으므로 추측하지 않는다.
3. **숨기기와 종료 구분**: Sidebar/Files 토글은 UI 표시만 바꾼다. Pane 닫기만 해당 세션 종료를 요청한다. 앱 종료의 SSH detach 의미와 기존 프로젝트 전환 시 live pane 보존을 유지한다.
4. **좌우 토글**: Windows는 `Ctrl+Alt+B/E`, macOS는 `Cmd+Option+B/E`를 각각 Sidebar/Files에 배정한다. 툴팁·도움말은 현재 OS의 실제 키를 표시한다. `Ctrl+B`, `Ctrl+G`, `Ctrl+\`, `Ctrl+[` 및 macOS의 bare Option 문자/Meta 입력을 새 토글이 가로채지 않는다. 기존 terminal/tmux 제어 입력과 기존 Cmd 단축키를 보존한다. IME 조합 중에는 새 단축키도 처리하지 않는다.
5. **반응형 기본안**: 공통 툴바는 창 전체 폭을 사용한다. 창 폭이 `sidebarVisibleWidth + preferredFileWidth + 400px` 미만이면 Files를 우측 drawer로 전환한다. drawer에는 닫기 버튼·배경·Esc·포커스 복원이 있다. 좌측만으로 중앙 400px 확보가 불가능하면 좌측은 일시적으로 접는다. 이 자동 접힘을 사용자의 저장된 선호값에 덮어쓰지 않는다. 800×600부터 검증하며 파일 내용에 최소 300px을 보장한다.
6. **설정 저장**: 기존 `sidebar_collapsed`를 재사용한다. `sidebar_width`, `file_panel_width`, `file_panel_visible`를 선택 필드로 추가하고 이전 카탈로그에는 각각 280, 460, false를 적용한다. 좌측 200–560, 우측 300–1000 범위와 현재 창 제약을 함께 적용한다. 사용자 선호 폭과 실제 임시 적용 폭은 구분한다.
7. **시각 방향**: 기존 어두운 작업용 UI를 유지하고 조작 위치·이름·클릭 영역·포커스 대비를 개선한다. 전면 리브랜딩, 프레임워크 전환, 전체 한국어 번역, 신규 SSH 기능은 포함하지 않는다. 두 OS의 한국어 IME 안정성과 기존 macOS 기능 보존은 포함한다.

### Windows·macOS 호환성 계약 — 작업 1–7 공통

| 영역 | 반드시 유지할 동작 | 구현 제약 및 확인 방법 |
| --- | --- | --- |
| 공통 UI | 같은 닫기 정책·좌우 토글·좁은 창·설정 복원 | 동작과 상태는 공유한다. OS 감지는 한 경계에 모으고 UI 컴포넌트마다 플랫폼 분기를 복제하지 않는다 |
| 세션 엔진 | Windows ConPTY와 macOS Unix PTY, 로컬 shell/SSH/tmux 수명 | `portable-pty`와 기존 `$SHELL` 선택을 보존한다. Windows 전용 종료 API·COM·프로세스 처리와 의존성은 `cfg(windows)`/target dependency로 격리하고 macOS에 적용하지 않는다. Unix child reap·reader EOF·출력 중 close도 검증한다 |
| WebView·GPU | WebView2와 macOS WKWebView 모두 정상 렌더·포커스·dialog | Windows 검은 화면 대응이나 GPU latch 정책을 macOS 전체에 새 기본값으로 강제하지 않는다. 공통 renderer 정리는 두 OS에 적용하되 Windows 전용 우회는 조건부로 둔다. macOS는 WKWebView 실앱에서 검사한다 |
| 키보드·클립보드 | 기존 Cmd 계열과 Ctrl 터미널 제어 입력, Option 입력, 복사/붙여넣기 | 새 토글만 OS별 modifier를 명시한다. 기존 Ctrl/Cmd alias를 일괄 삭제하거나 재매핑하지 않는다. 폼의 Cmd+C/V/A와 기존 터미널 복사/붙여넣기 동작을 baseline과 비교한다 |
| 입력·접근성 | 한국어 조합·Enter 확정·Esc·포커스 복원 | Windows의 keyCode 229만으로 조합을 판단하지 않는다. macOS composition 이벤트·Cmd+Tab 복귀·VoiceOver의 버튼 이름/상태와 dialog 탐색도 확인한다 |
| 크기·글꼴 | Windows DPI와 macOS Retina/외부 모니터, 번들 글꼴·폴백 | CSS pixel과 devicePixelRatio를 구분하고 고정 Windows 배율을 가정하지 않는다. 트랙패드 드래그 취소·모니터 이동·최대화/전체 화면 이후 refit과 hit-test를 확인한다 |
| 설정·파일 경로 | OS별 기존 데이터 위치, 프로젝트 경로, legacy JSON | `dirs::data_dir()` 기반 경로를 유지한다. `%APPDATA%`, 드라이브 문자, 역슬래시를 공통 로직에 하드코딩하지 않는다. macOS POSIX 경로의 공백·한글·대소문자와 안전한 파일 교체를 검사한다 |
| 빌드·지원 범위 | 기존 macOS 최소 버전·CPU 대상·의존성 호환성 | 구현 착수 때 현재 배포/CI 기준을 기록하고 지원 범위를 줄이지 않는다. Apple Silicon native를 검증하고 기존 Intel 배포 대상이 있으면 x86_64 빌드·실행도 필수로 검증한다. 현재 기준이 불명확하면 미확인으로 남기고 임의의 OS 지원 범위를 발표하지 않는다 |

Tauri는 Windows에서 WebView2, macOS에서 WKWebView를 사용한다. 따라서 Chromium 미리보기의 통과만으로 macOS 렌더링 호환성을 보증할 수 없다. [Tauri 공식 WebView 문서](https://v2.tauri.app/reference/webview-versions/)

### 실행 시 해석이 갈리지 않도록 확정한 세부 동작

- **종료 진행/실패 표시:** 확인 후 타일을 즉시 없애지 않고 입력을 막은 `Closing…` 상태로 남긴다. backend 종료 및 필요한 SSH reap이 성공한 뒤 DOM·router·layout을 제거한다. 5초 동안 완료되지 않으면 `종료 확인 지연` 상태와 세부 정보를 보여주며 다른 패널은 계속 사용할 수 있다. 실패 타일은 `종료 실패 / 재시도`로 남는다. 재시도는 아직 진행 중인 close 작업을 중복 실행하지 않고 동일 종료 작업을 확인하거나 종료된 실패 작업만 다시 시도한다. 시간 초과는 종료 성공이나 강제 취소를 뜻하지 않는다. 렌더러 dispose 예외는 backend 성공 이후 UI 정리를 막지 않는다.
- **명령 상태 소유자:** `Workstation`이 프로젝트별로 `canClose`, `disabledReason`, `focusedId`, `isZoomed`, 각 pane의 `connecting/open/closing/close-error/exited`를 소유하고 구독 API로 툴바와 × 상태를 갱신한다. split/close/restore/project switch/focus/reconnect/exit 및 close 결과 때 갱신한다. 마지막 패널 판정은 해당 프로젝트의 closing이 아닌 잔존 패널 수를 사용해 연속 클릭으로 전부 닫히지 않게 한다.
- **테스트 경계:** `src/term/lifecycle.ts` 추출은 필수다. 이 모듈은 DOM/xterm/Tauri를 직접 import하지 않고 spawn/close/reap/상태 통지 함수를 주입받는다. Node 테스트는 deferred Promise와 가짜 adapter로 순서를 제어한다. 실제 Pane은 이 모듈을 사용하고 렌더러 dispose 예외는 브라우저 component fixture에서 주입해 검증한다.
- **새 단축키 소유권:** IME 조합·`getModifierState("AltGraph")`·모달·일반 텍스트 입력에서는 새 토글을 처리하지 않는다. xterm 또는 비입력 작업 영역에서 Windows는 Ctrl+Alt+B/E, macOS는 Cmd+Option+B/E만 새 앱 명령으로 예약한다. macOS에서 Ctrl를 새 토글의 Cmd 대체로 허용하지 않는다. Option에 따른 `event.key` 차이는 실제 이벤트로 검증하고, 문자키 식별에 `event.code`가 필요하면 명시적 OS별 modifier를 먼저 만족한 새 토글 두 개에만 적용한다. bare Option·Dead key·조합 키와 기존 terminal 입력은 통과시킨다. 예약 조합의 원격 전달 제한은 도움말에 명시하고 기존 앱 단축키 계약은 별도로 유지한다.

| 이벤트 | 저장하는 선호값 | 현재 화면에 적용하는 상태 |
| --- | --- | --- |
| 넓은 창 → 좁은 창 | 변경 없음 | Files는 drawer, sidebar는 400px 작업 폭 확보가 불가능할 때 일시 접힘 |
| 좁은 창 → 넓은 창 | 변경 없음 | 저장된 sidebar 표시 및 좌우 선호 폭으로 grid 복원 |
| 충분한 폭에서 Sidebar 클릭 | 사용자가 선택한 표시 여부 | grid 표시/숨김 |
| 좁아서 자동으로 접힌 Sidebar를 사용자가 열기 | 표시=true | 일시 sidebar drawer로 열기. Files drawer가 열려 있으면 그것을 닫고 표시 선호도 false로 저장 |
| Sidebar를 명시적으로 닫기 | 표시=false | grid/drawer 모두 닫기. 창을 늘려도 자동으로 다시 열지 않음 |
| Files 열기/닫기 | 우측 표시=true/false | 가능한 폭에서는 grid, 부족하면 drawer. sidebar drawer와 동시에 열지 않음 |
| drawer의 ×/배경/Esc로 닫기 | 해당 표시=false | 닫고 원래 호출 컨트롤 또는 살아 있는 terminal로 포커스 복원 |
| 재시작 | 변경 없음 | 저장된 선호값을 현재 창 크기에 다시 적용. 일시적 자동 접힘은 저장하지 않음 |

### 원인으로 확정하지 않은 사항

- 외부 영역을 클릭했다는 이유만으로 router 포커스 ID가 null이 된다는 근거는 없다. `router.ts:48–62`는 unregister 때 대체 ID를 선택한다.
- reconnect 배너가 ×를 가린다고 단정하지 않는다. 기본 배너는 하단, ×는 상단이고 ToDo pin은 pointer-events를 차단하지 않도록 설계됐다. 겹침은 작은 타일에서 실제 hit-test로 확인해야 한다.
- 파일 패널 resize 후 터미널 refit이 전혀 없다는 주장은 부정확하다. `workstation.ts:154–155`에 ResizeObserver가 이미 있다. 개선 대상은 취소 처리·폭 제한·최종 compositor repaint의 일관성이다.
- ConPTY wait가 현재 실제로 멈춘다는 증거는 없다. 동기 대기 구조와 오류 무시는 확인했으나 이것만으로 사용자 증상을 설명할 수 없다. UI DOM 제거는 backend close 완료를 기다리지 않으므로 양쪽 증상을 구분해야 한다.
- 한국어 모드의 단일 키 명령과 Enter 제출은 Windows IME 조합 이벤트 기록을 먼저 확보한다. 물리 키로 일괄 변경해 파괴적 Git 명령이 조합 중 실행되는 새 문제를 만들지 않는다.
- 설치된 앱이 현재 체크아웃과 같은 빌드인지는 확인하지 못했다. 구현 착수 시 배포본 버전/빌드와 WebView2 버전을 먼저 기록한다.

## Verification strategy

### 조사에서 실행한 검증과 한계

| 검사 | 결과 | 의미 |
| --- | --- | --- |
| `npm ci --ignore-scripts --no-audit --no-fund` | 성공 | lockfile 기준 미리보기/검사 의존성 설치, manifest 수정 없음 |
| `npm run test:unit` | 159 pass, 1 skipped, 0 fail | 순수 함수 중심 기존 테스트 통과. 닫기 E2E 성공의 증거는 아님 |
| `npm run build` | exit 0, 752.68kB JS chunk 경고 | TS·Vite 빌드 가능. 성능 점수는 측정하지 않음 |
| 1280×720 브라우저 미리보기 | UI 렌더·Files 표시·사이드바 접힘·새 패널 생성 확인 | 백엔드 없는 UI 동작만 확인 |
| 800×600, 좌우 패널 열림 | sidebar 280px, Files 461px(테두리 포함), center 59px, toolbar 약 552px | U01 재현 및 DOM 측정 |
| toolbar Close pane, 2개 테스트 패널 | 클릭 이후 browser automation timeout | 확인창 경로 자동화 검증 중단. Windows 앱 닫기 실패 재현으로 집계하지 않음 |
| Tauri/ConPTY/SSH/125–200% DPI/Windows IME | 미실행 | 구현 완료 판정 전에 반드시 수행 |
| macOS Tauri/WKWebView/Unix PTY/Retina/IME | 미실행 | 호환성 보존의 필수 검증이며 Windows 결과로 대체할 수 없음 |

테스트 전략은 **동작 경계 중심 실패 재현 → 최소 수정 → 회귀 검증**이다. 단순 문구 변경마다 테스트를 늘리지 않는다. lifecycle·단축키 범위·설정 직렬화에는 단위 테스트, DOM hit-test·포커스·좁은 창에는 브라우저 통합 테스트, 실제 종료와 플랫폼 호환성에는 Windows·macOS Tauri 검증을 사용한다. 같은 변경 커밋에 대해 두 OS의 결과를 기록한다.

향후 테스트 파일과 명령은 아래 작업에서 새로 추가할 계획이며, 현재 저장소에 존재하거나 통과한 것으로 해석하지 않는다. 실제 앱 검증은 테스트용 카탈로그·임시 local 세션·승인된 SSH 테스트 세션에만 수행한다. 실제 사용자 작업 세션은 종료하지 않는다.

접근성 설계는 [WAI 모달 패턴](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/)의 초기 초점·Tab 범위·Escape·호출 위치로의 초점 복원을 따른다. 작은 조작 대상은 [WCAG 2.2 대상 크기 기준](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum)을 참고해 이 앱에서는 28×28px 이상을 기본안으로 한다. 현재 18px 버튼을 크기만으로 WCAG 위반이라고 단정하지는 않는다.

## Execution strategy

| 작업 | 선행 작업 | 병행 가능 범위 |
| --- | --- | --- |
| 1. close lifecycle | 없음 | 3과 분리된 모듈에서 병행 가능 |
| 2. close UX | 1 | 4의 저장 모듈 작업과 가능 |
| 3. shell·토글·좁은 창 | 없음 | 1과 가능, `main.ts` 소유권은 한 작업자 |
| 4. 폭·상태 저장·resize | 3 | frontend 계약 확정 후 Rust catalog 별도 가능 |
| 5. 키보드·IME·dialog | 2, 3 | 6과 파일 소유권 조정 필요 |
| 6. 사용성·오류 피드백 | 2, 4, 5 | 작은 UI 수정 단위로 순차 통합 |
| 7. Windows·macOS 회귀 검증 | 1–6 | 구현 완료 후 같은 커밋을 두 OS에서 병행 검증 가능 |

사용자 보고의 “panel”은 터미널 pane과 Files 영역 모두를 포괄해 조사했다. 실제 오류 접수 시에는 ×/Close pane/Files/단축키 중 진입점, 남은 패널 수, 로컬/SSH, 연결 중 여부를 구분한다.

## Todos

- [ ] 1. 세션 생성·종료 경합과 정리 예외를 안전하게 처리한다.

  **미체크 사유(2026-09-20, SHA `30f2777`):** TS 측 lifecycle은 검증됐다 — `tests/paneLifecycle.test.ts` 포함
  유닛 189/189, 브라우저 `tests/ui/lifecycle.spec.ts`·`close-lifecycle.spec.ts`가 chromium+webkit에서 통과.
  Rust도 이제 로컬에서 실행된다(Rust 1.98.1 + MSVC Build Tools 설치 완료): `cargo test --lib` 166/166 통과.
  SSH 종료 경로의 실제 결함 하나를 이 실행이 잡아냈다 — 클라이언트가 EOF 없이 CHANNEL_CLOSE만 보내
  20초 타임아웃까지 대기했다. `30f2777`에서 EOF→CLOSE 순서로 고쳤고 SSH 스위트가 85초에서 5.3초로 줄었다.
  남은 미실행은 실제 Windows PID 회수 확인과 macOS 완료 조건 전체다.

  **근거/파일:** `src/term/pane.ts:920–971,1266–1299,1427–1460`, `src/workstation.ts:465–485`, `src-tauri/src/session/{mod,local_session,ssh_session}.rs`, `src-tauri/src/{commands,state}.rs`. 주입 가능한 lifecycle 경계를 `src/term/lifecycle.ts`에 추출한다.

  **변경:** async spawn/reconnect 세대와 종료 의도를 관리한다. dispose 중/후 응답은 UI를 되살리지 않고 응답 ID를 회수한다. SSH는 spawn 완료와 reap 순서를 보장해 reap 이후 tmux가 재생성되지 않게 한다. 동일 ID close는 한 번만 진행한다. 이벤트 핸들러도 세대/폐기 상태를 확인한다. 렌더러 dispose 실패가 DOM·router·layout 저장을 중단하지 않도록 예외 경계를 분리한다. backend 결과는 사용자 알림 경로로 전달한다. 로컬 blocking close를 async worker에서 분리하고 실제 종료 오류를 반환한다. backend registry는 닫힘 진행/실패를 추적해 재시도할 세션 참조가 사라지지 않게 한다.

  **완료 기준:** 늦은 spawn 응답 이후 남은 세션 0, 제거된 Pane에 output/closed/reconnect 처리 0, renderer 예외를 주입해도 DOM·router·layout 일치. local/SSH close는 명령 큐 접수와 실제 종료 완료를 구분하며 실패는 오류로 관찰한다. 위 `Closing…/종료 실패` 타일 정책을 따른다. 타임아웃을 걸었다는 이유만으로 blocking wait가 취소됐다고 간주하지 않는다.

  **검증:** 신규 `tests/paneLifecycle.test.ts`에서 지연 spawn→close→응답, close→output, renderer dispose 예외, 중복 close 순서를 제어한다. `npm run test:unit`; Windows 통합 검사에서 자신이 생성한 PowerShell/cmd 세션의 PID 종료와 재시도 결과를 확인한다. 정상/실패 증거: `.omo/evidence/windows-ui/01-close-lifecycle.md`.

  **macOS 완료 조건:** Unix `$SHELL`/zsh 및 bash 시험 세션의 spawn/write/resize/close·PID 종료·출력 EOF와 기존 `local_pty_echoes_command_output` 테스트를 통과한다. Windows 전용 API가 Unix 빌드에 섞이지 않아야 한다. 공통 Session trait 변경 시 local/SSH 양쪽의 macOS 컴파일과 동작을 확인한다.

  **커밋 단위:** `fix: make pane teardown safe across spawn and dispose races` (자동 커밋은 하지 않음).

- [ ] 2. 모든 패널 닫기 진입점의 UX와 마지막 패널 상태를 통일한다.

  **미체크 사유(2026-09-19, SHA `c010e08`):** 브라우저 완료 기준은 전부 통과했다 — 세 진입점 동일 정책,
  취소 시 불변, 마지막 패널 비활성+사유, 좁은 타일·ToDo 핀·재연결 배너 hit-test, double click까지
  `tests/ui/close.spec.ts` 7건이 두 엔진에서 통과(double click 시 Cancel 포커스 상실은 `c010e08`에서 수정).
  미실행은 "실제 Windows 확인창/Alt+Tab 포커스"와 macOS 완료 조건(WKWebView, Cmd+Tab, Quit detach 구분)이다.

  **근거/파일:** `src/workstation.ts:199–210,452–514`, `src/ui/toolbar.ts`, `src/styles.css:603–628`; 앱 내부 공통 dialog는 `src/ui/dialog.ts`로 추가한다.

  **변경:** ×/툴바/단축키가 같은 close command를 호출한다. live/connecting 상태는 비동기 확인, exited/failed 상태는 즉시 닫기, 마지막 한 개는 비활성 및 사유 안내. dialog는 기본 초점을 취소에 놓고 모달 동안 배경의 terminal 명령을 차단한다. 패널 닫기는 사용자가 선택한 세션 ID를 고정해 포커스 변화로 대상이 바뀌지 않게 한다. 클릭 영역 28×28px, `aria-label`, 키보드 초점 표시를 적용한다. 성공 후 인접 surviving pane으로 포커스를 이동한다.

  **완료 기준:** 세 진입점에서 같은 대상·같은 확인 정책. 취소 시 세션과 레이아웃 불변. 마지막 패널에서는 클릭 가능한 듯 보이는 무반응 UI가 없어야 한다. 좁은 타일·ToDo 핀·재연결 배너에서도 닫기 hit-test 통과.

  **검증:** 작업 7의 브라우저 통합 명령으로 1개/2개/4개, active/inactive, zoom/unzoom, confirm/cancel, double click을 검증한다. IPC mock으로 backend 종료 호출 수를 검증한다. 실제 Windows 확인창/Alt+Tab 포커스 검증 포함. 증거: `.omo/evidence/windows-ui/02-close-ui.md`.

  **macOS 완료 조건:** WKWebView의 동일 dialog·×·툴바·기존 Cmd 닫기 조합과 Cmd+Tab 복귀를 검증한다. pane close, OS 창 닫기, 앱 Quit을 구분하고 기존 Quit 시 SSH detach 의미를 보존한다. 전역 Cmd+W/Q를 새 pane 명령으로 임의 재할당하지 않는다.

  **커밋 단위:** `fix: make pane close controls consistent and explain last-pane state`.

- [ ] 3. 좌우 표시·숨김을 공통 조작 영역에 배치하고 좁은 창을 지원한다.

  **미체크 사유(2026-09-19, SHA `c010e08`):** 브라우저 완료 기준 통과 — 800×600/1024×768/1280×720 세 폭과
  20회 토글 시 pane identity 보존을 `tests/ui/layout.spec.ts`가 두 엔진에서 확인. 미실행은 macOS 완료 조건
  (WKWebView, Retina/외부 모니터, 전체 화면 진입·복귀)이다.

  **근거/파일:** `index.html:14–23`, `src/main.ts:224–242,285–326`, `src/ui/toolbar.ts`, `src/styles.css:41–83,188–225,526`, `src/filepanel/filePanel.ts` header. 상태·폭 계산은 `src/ui/shellLayout.ts`에 추출한다.

  **변경:** toolbar를 shell 전체 폭의 첫 행으로 옮기고 중앙과 좌우 패널을 다음 행, 상태줄을 마지막 행에 명시적으로 배치한다. 기존 터미널 DOM identity를 유지한다. 좌측에 `Sidebar`, 우측에 `Files` 토글을 표시하고 경계 버튼과 같은 상태 함수에 연결한다. `aria-expanded`/`aria-controls`를 동기화한다. 반응형은 Scope의 400px 규칙을 적용한다. Files drawer 내부에 항상 보이는 닫기 버튼을 둔다. 좁은 툴바의 덜 쓰는 글꼴/GPU는 More 메뉴로 옮기되 Sidebar/Files/Close 조작은 남긴다.

  **완료 기준:** 800×600, 1024×768, 1280×720에서 좌우 모든 표시 조합의 열기/닫기가 마우스와 키보드로 가능. 좁은 창 Files 표시 후 닫기와 터미널 복귀 가능. 토글 20회에 pane/session ID 불변, SSH 재연결 0. 기존 zero-width sidebar collapse와 명시적 grid 배치를 불필요하게 제거하지 않는다.

  **검증:** 신규 `tests/shellLayout.test.ts`로 임계 폭 계산을 확인하고 브라우저에서 버튼 bounding box와 hit-test, drawer Escape·배경·포커스를 확인한다. 정상/경계 폭 증거: `.omo/evidence/windows-ui/03-shell-layout.md`.

  **macOS 완료 조건:** WKWebView와 Retina/외부 모니터에서 같은 창 크기·drawer·20회 토글을 검증한다. macOS 창 컨트롤과 전체 화면 진입/복귀를 방해하지 않고 기존 터미널·WebGL 상태를 불필요하게 재생성하지 않는다.

  **커밋 단위:** `feat: expose panel toggles and preserve controls in compact windows`.

- [ ] 4. 패널 폭·표시 상태 저장과 드래그 종료 처리를 통합한다.

  **미체크 사유(2026-09-19, SHA `c010e08`):** TS 측은 검증됐다 — `tests/catalogStore.test.ts`와
  `tests/shellLayout.test.ts` 유닛 통과, 브라우저에서 pointercancel·lost capture 취소와 compact/wide
  선호 폭 분리 통과. 그러나 이 항목의 검증 절차가 명시한
  `cargo test --manifest-path src-tauri/Cargo.toml`(Rust catalog round-trip/default)이 미실행이다.
  macOS 트랙패드/Retina 검증도 미실행.

  **근거/파일:** `src/main.ts:301–305,378–398`, `src/filepanel/filePanel.ts:1175–1191`, `src/ui/catalogStore.ts`, `src/ipc.ts` Catalog, `src-tauri/src/catalog/mod.rs`, `src/ui/repaint.ts`.

  **변경:** Scope의 optional preference 필드를 TS/Rust 양쪽에 추가하고 기존 JSON과 호환한다. 드래그 종료 시 선호 폭을 한 번 저장한다. 좌우 resizer에 pointer capture, `pointerup`/`pointercancel`/lost capture 정리, 키보드 조절, 역할/현재값/최소최대 속성을 제공한다. 프레임 단위 움직임은 기존 observer로 처리하고 마지막 geometry repaint는 기존 scheduler로 합친다.

  **완료 기준:** resize→hide→show→restart 후 선호 폭과 명시적 표시 상태 복원. 작은 창에서 clamp된 값이 큰 창의 선호 폭을 덮어쓰지 않음. 취소 이후 포인터를 움직여도 패널 크기는 변하지 않음. 저장 실패는 작업 6 알림으로 연결.

  **검증:** `tests/catalogStore.test.ts`, 신규 `tests/shellLayout.test.ts`, Rust catalog round-trip/default 테스트; `npm run test:unit`와 `cargo test --manifest-path src-tauri/Cargo.toml`. legacy/missing/out-of-range JSON과 pointercancel 실패 경로를 포함. 증거: `.omo/evidence/windows-ui/04-layout-persistence.md`.

  **macOS 완료 조건:** 트랙패드/마우스 resize와 취소, Retina 간 창 이동, OS별 기존 카탈로그 위치에서 재실행 복원을 검증한다. 공통 설정 스키마는 유지하고 Windows 절대 경로를 새 설정에 생성하지 않는다.

  **커밋 단위:** `feat: persist panel geometry and finish resize gestures safely`.

- [ ] 5. 단축키 범위·IME·모달 포커스를 일관되게 만든다.

  **미체크 사유(2026-09-19, SHA `c010e08`):** 합성 이벤트 수준은 통과했다 — `tests/shortcuts.test.ts` 유닛,
  `tests/ui/input-accessibility.spec.ts`의 모달 차단·composition guard·메뉴 Esc 포커스 복원이 두 엔진에서 통과.
  그러나 macOS 완료 조건이 "합성 키 이벤트만으로 실제 IME 검증을 대신하지 않는다"를 명시하며,
  실제 한/영 IME와 Option/Dead key 검증이 미실행이다.

  **근거/파일:** `src/shortcuts.ts:79–99,182–202`, `src/workstation.ts` handleChord, `src/filepanel/filePanel.ts:215–221,755–872,1080–1169`, `src/ui/sidebar.ts:561–568,596`, `src/ui/dialog.ts`.

  **변경:** 새 panel-toggle 명령을 앱 UI 상태 소유자에 연결하고 terminal 명령과 구분한다. 모달/입력/편집기에서 pane 파괴·분할 명령을 가로채지 않는다. 한국어 조합(`isComposing`, 229, composition lifecycle) 동안 Enter 제출과 명령을 차단한다. 조합이 끝난 입력을 정상 제출할 수 있어야 한다. 파일 패널 Tab은 DOM 탐색에 돌려주고 섹션 이동은 숫자/명시된 별도 조합으로 제공한다. Esc는 overlay→filter→drawer→terminal 순서로 처리하며 터미널에서의 ESC는 가로채지 않는다. 프로젝트 이름 변경·삭제도 공통 비동기 dialog를 사용한다.

  **완료 기준:** terminal의 Ctrl+B/G/[/]/\\/C/V는 유지. 입력/모달에 Ctrl+Alt+W를 눌러도 뒤의 세션이 종료되지 않음. 한국어 조합 확정 Enter가 commit/rename 제출로 이어지지 않음. 파일 패널에서 Tab으로 빠져나오고 Esc로 의도된 영역에 초점 복귀.

  **검증:** `tests/shortcuts.test.ts`에 target 범위·새 단축키·composition 경계 추가, 브라우저 focus sequence, Windows 한/영 IME 실제 이벤트 순서와 commit prompt 검증. Git 쓰기 시험은 임시 저장소에서 수행한다. 증거: `.omo/evidence/windows-ui/05-keyboard-ime.md`.

  **macOS 완료 조건:** 새 Cmd+Option+B/E, 기존 Cmd 계열, Ctrl 제어 입력, Option/Dead key, 한국어 조합, 폼의 Cmd+C/V/A와 기존 terminal 클립보드 동작을 검증한다. 단위 테스트에 OS별 modifier 양성·음성 케이스를 추가하고 툴팁도 해당 OS 매핑에서 생성한다. 합성 키 이벤트만으로 실제 IME 검증을 대신하지 않는다.

  **커밋 단위:** `fix: scope shortcuts and protect composing input across panels`.

- [ ] 6. 잘못된 안내·접근성·저장 실패 피드백을 정리한다.

  **미체크 사유(2026-09-19, SHA `c010e08`):** 브라우저 접근성·저장 실패 경로는 통과했다 —
  `tests/ui/accessibility.spec.ts`와 `tests/ui/persistence.spec.ts`가 두 엔진에서 통과하고,
  메뉴 트리거 포커스 복원 결함(Delete 취소 경로)은 `c010e08`에서 수정됐다. 미실행은 카탈로그 원자적 교체·
  손상 원본 보존의 Rust 경로(`cargo test`)와 실제 보조공학(Narrator/VoiceOver) 검증이다.

  **근거/파일:** `src/ui/toolbar.ts:15–20`, `src/ui/sidebar.ts:117–123,480–537,737–761`, `src/ui/statusBar.ts:30–41`, `src/ui/catalogStore.ts:147–150`, `src-tauri/src/catalog/mod.rs:38–52`, `src/ipc.ts`.

  **변경:** New pane의 부정확한 shortcut 표기를 제거한다. Zoom/Restore와 분할 방향을 명확히 표시한다. 폼 라벨과 입력을 연결하고, 메뉴의 이름·열림 상태·Esc·클릭 밖 닫힘·호출 버튼 포커스 복원을 추가한다. Sidebar 재렌더 후 입력값과 합리적인 초점을 복원한다. ToDo checkbox의 accessible name을 텍스트와 연결하고 I/O 진단을 버튼화한다. 저장 실패 상태와 재시도를 화면에 제공한다. 카탈로그 저장은 직렬화된 최신 스냅샷을 안전하게 교체하고, 손상 원본을 자동 덮어쓰지 않은 채 복구 안내를 표시한다.

  **완료 기준:** 키보드만으로 연결 편집·메뉴 취소·ToDo 체크·진단 실행 가능. DOM 라벨과 실제 키 동작 일치. 저장 실패를 주입했을 때 실패와 재시도 결과가 구분됨. 카탈로그 손상 시험 뒤 원본을 보존하고 정상 카탈로그는 round-trip 보존.

  **검증:** 기존 `tests/catalogStore.test.ts` 및 Rust catalog 테스트로 실패/복구/동시 저장, 브라우저 AX tree·Tab·Esc 검사. 문구 자체만 확인하는 중복 테스트는 추가하지 않는다. 증거: `.omo/evidence/windows-ui/06-usability-feedback.md`.

  **macOS 완료 조건:** VoiceOver 및 키보드 탐색으로 dialog·토글·진단의 이름/상태를 확인한다. 임시 macOS 카탈로그에서 저장 실패·손상·복구·파일 교체를 검증하고 실제 사용자 카탈로그는 변경하지 않는다.

  **커밋 단위:** `fix: clarify controls and surface recoverable UI persistence failures`.

- [ ] 7. Windows·macOS UI 회귀 검증 경로와 재현 기록을 만든다.

  **미체크 사유(2026-09-19, SHA `c010e08`):** 검증 경로 자체는 만들어졌고 동작한다 —
  Playwright 86/86(chromium+webkit), 두 OS 수동 체크리스트
  (`tests/manual/windows-ui-regression/README.md`, `tests/manual/macos-ui-regression/README.md`)와
  `.github/workflows/ui-compatibility.yml`이 존재하고 일회용 프로파일로 카탈로그·known_hosts를 격리한다.
  그러나 이 항목의 목적인 두 OS 실앱 회귀 검증이 한 번도 실행되지 않았다. CI는 push 시 최초 실행되며 push는 미승인.

  **근거/파일:** `tests/`의 기존 순수 테스트, `tests/manual/`, `RUNNING_ON_WINDOWS.md`, `README.md`, `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`. CI가 없으면 `.github/workflows/ui-compatibility.yml`을 새로 계획하고, 기존 workflow가 있으면 중복 없이 확장한다.

  **변경:** `tests/ui/`에 브라우저 UI 테스트를 추가하고 package script `test:ui`를 연결한다. 개발 의존성은 실행 단계에서 lockfile에 고정한 Playwright test runner를 사용한다. 별도 catalog/IPC fixture로 real 사용자 데이터와 격리한다. 테스트 문서 `tests/manual/windows-ui-regression/README.md`에 native 실행 명령·테스트 전용 세션·증거 수집 절차를 적는다. 앱 build 정보·OS/WebView2 버전·GPU/DPI·close 진입점·세션 상태·결과를 재현 기록의 필수 필드로 한다. 터미널 내용/인증정보는 자동 수집하지 않는다.

  **macOS 확장:** `tests/manual/macos-ui-regression/README.md`에 아래 macOS 절차를 추가한다. 공통 시나리오와 OS별 adapter를 공유하고 환경 메타데이터에는 macOS 버전·CPU 아키텍처·WebKit·Retina 배율을 기록한다. Windows와 macOS native runner에서 같은 lockfile·커밋의 unit/Rust/build 및 브라우저 검사를 실행하도록 CI를 구성한다. 브라우저 검사는 Chromium과 WebKit을 포함하되 Playwright WebKit 통과를 WKWebView 실앱 통과로 간주하지 않는다. 배포 build는 기존 지원 target을 유지하며 최소 지원 macOS 버전을 임의 상향하지 않는다.

  **완료 기준:** 두 OS 매트릭스의 필수 시나리오가 자동 테스트 또는 native 실행 증거로 연결되고, 미실행 항목이 성공으로 표기되지 않음. 간헐 문제는 시작/종료 개수와 반복 횟수로 기록. 각 OS의 native 실행 수단으로 검증한다. Mac 환경이 없으면 코드 작업과 Windows 검증을 진행할 수 있으나 macOS 호환성 검증과 전체 완료/출시 판정은 보류한다.

  **검증 명령:** 두 OS에서 `npm run test:unit`, `npm run test:ui`, `npm run build`, `cargo test --manifest-path src-tauri/Cargo.toml`, `npm run tauri dev`; 배포 차이는 각 OS의 `npm run tauri build` 산출물로 확인. 기존 증거 경로 `.omo/evidence/windows-ui/`는 유지하고 Windows 결과는 `07-regression-matrix.md`, macOS 작업 1–7 결과는 `macos/07-regression-matrix.md`, 커밋·지원 target·OS별 CI 결과는 `compatibility-summary.md`에 기록한다.

  **커밋 단위:** `test: cover Windows and macOS panel lifecycle and workspace flows`.

### Windows 필수 검증 매트릭스

| 축 | 필수 시나리오 | 통과 기준 |
| --- | --- | --- |
| 창·배율 | 800×600 / 1024×768 / 1280×720, 실제 Windows 100/125/150/200% DPI | 닫기/토글 접근 가능, 타일·한글 글리프와 클릭 영역 어긋남 없음. 브라우저 viewport는 DPI 검증을 대체하지 않음 |
| 패널 상태 | 1/2/4개, 줌 전후, 비활성 패널, ToDo 핀, 연결 종료 배너 | 설명 없는 no-op 0, 잘못된 세션 종료 0, 닫기 hit-test 통과 |
| 종료 경합 | 연결 중 close, reconnect 중 close, 출력 중 close, 중복 클릭, close IPC 실패 | late 세션 회수, closed 이후 UI 부활 없음, 실패 관찰·재시도 가능 |
| 세션 종류 | Windows PowerShell, 설치된 pwsh, cmd, WSL, 테스트 SSH/tmux | 닫은 테스트 세션만 종료. 프로젝트 전환 시 유지, 앱 quit 시 SSH detach 보존 |
| 레이아웃 | 좌우 4조합, 토글 20회, resize 취소, 창 축소·확대, 재시작 | terminal ID 유지, 조작 접근성 유지, 저장된 선호 폭 복원 |
| 반복 | 생성→종료 50회, 연결/재연결 중 취소 20회 | 테스트가 만든 backend 세션·child process·DOM 누적 없음 |
| 키보드·IME | 입력/모달에서 앱 단축키, 한글 조합 Enter, Tab 탈출, Esc 복귀 | 글자 유실/조기 제출/배경 명령 실행 0 |
| 저장 | 이전 JSON, 선택 필드 누락, out-of-range 폭, 쓰기 실패, 손상 JSON | 기존 설정 보존, 복구 가능한 안내, 손상 원본 보존 |

### Windows 실앱 실행 절차

작업 7에서는 아래 절차를 `tests/manual/windows-ui-regression/README.md`와 실행 결과에 그대로 옮긴다. `npm run tauri dev`만 성공한 것은 실앱 검증 통과가 아니다.

1. **격리와 환경 기록:** 테스트 전용 카탈로그 경로를 지원하는 dev/test 실행 설정을 준비하고 실제 `%APPDATA%/MultiVibePro/catalog.json`을 변경하지 않는다. 커밋·빌드 종류·Windows/WebView2 버전·디스플레이 배율·GPU 모드를 기록한다. Windows UI 자동화로 해당 시험 창을 선택한다. 사용할 수 없으면 native 검증을 미실행으로 명시한다.
2. **ConPTY 종료:** 시험 PowerShell에 `$PID`, cmd에는 해당 시험 세션에서 시작한 자식 식별값을 기록한다. 두 pane을 열어 ×/툴바/단축키로 각각 하나를 닫는다. 확인 취소 시 PID 생존, 확인 시 해당 PID 종료, 나머지 시험 세션의 입력·출력이 계속되는지 검사한다. 종료 지연/실패는 주입된 test adapter로 재현해 5초 뒤 상태·재시도·작업 중복 방지를 확인한다. 앱이 생성한 시험 PID만 조회·종료한다.
3. **SSH/tmux 수명:** 승인된 시험 호스트의 고유 시험 세션 이름을 기록하고 `tmux has-session -t <시험 ID>`로 확인한다. 프로젝트 A→B→A와 앱 quit/relaunch 뒤에는 세션이 존재하고 재연결돼야 한다. 명시적 pane close 후에는 해당 tmux 세션이 없어야 하며 다른 시험 세션은 남아야 한다. 자격 증명이 없으면 이 항목은 미실행이다.
4. **DPI와 화면 조작:** 준비된 Windows 100/125/150/200% 시험 환경마다 800×600·1024×768·1280×720으로 창을 조절한다. 좌우 4조합에서 닫기 hit-test, 툴바 clipping, 모서리 드래그·창 밖 놓기·취소, 20회 토글을 수행한다. 조작 전후 screenshot과 pane ID 목록을 남긴다. 사용자 시스템의 전역 DPI를 무단 변경하지 않는다.
5. **IME·포커스:** Windows 한국어 IME로 시험 프로젝트 이름과 임시 Git 저장소 commit prompt에 `한글 입력 테스트`를 조합한다. 음절 확정 Enter에는 제출 0, 조합 종료 후 별도 제출에는 1회여야 한다. Tab/Shift+Tab·Esc·Alt+Tab 복귀 및 모달 중 Ctrl+Alt+W를 검사한다. terminal 입력 기록 자체가 아니라 composition/key 이벤트 종류·순서와 제출 횟수만 남긴다.
6. **정리:** 시험 세션/프로세스/임시 저장소만 정리하고, baseline 대비 남은 backend session·child PID·DOM 수를 기록한다. 자동화 한계나 사용할 수 없는 shell/host는 미실행으로 표시한다. 정상 결과와 실패 주입 결과를 `.omo/evidence/windows-ui/07-regression-matrix.md`에 나란히 기록한다.

### macOS 필수 검증 매트릭스와 실행 절차

| 축 | 필수 시나리오 | 통과 기준 |
| --- | --- | --- |
| 빌드·패키지 | 기록한 기존 지원 macOS/CPU target, Apple Silicon native, 기존 Intel 배포가 있으면 x86_64 | unit/Rust/build 통과, 해당 .app 실행, Windows 전용 API 유입 없음. Rosetta 실행과 Intel 실기기 검증은 구분 기록 |
| 세션 | 기본 `$SHELL`, zsh/bash, SSH/tmux, 출력 중 close·지연 spawn·reconnect 취소 | 자신의 시험 PID만 종료, reader 종료, 남은 pane 입력 정상, 앱 Quit 시 SSH detach 보존 |
| WebKit·표시 | WKWebView, 800×600/1024×768/1280×720, Retina·외부 화면, 전체 화면 복귀 | 툴바 clipping·검은 화면·글리프 어긋남 없음, 토글 20회에 session ID 유지 |
| 입력 | Cmd+Option+B/E, 기존 Cmd shortcuts, Ctrl 제어 입력, Option 문자/Dead key, 한글 조합 Enter | OS별 툴팁과 실제 동작 일치, 잘못된 명령 실행·조기 제출·IME 유실 없음 |
| 포커스·접근성 | dialog 확인/취소, Cmd+Tab 복귀, Tab/Shift+Tab/Esc, VoiceOver | 초점 유실/갇힘 없음, 토글 상태·이름을 인지 가능, 모달 뒤 pane이 종료되지 않음 |
| 저장·경로 | 기존 Mac 카탈로그, 공백/한글 POSIX 경로, legacy JSON, 실패·손상 복구 | 기존 위치·설정 보존, Windows 경로 강제 없음, 재시작 시 폭·표시 복원 |

1. **기준과 격리:** 현재 macOS 지원 버전·배포 아키텍처를 README/설정/기존 배포 자료에서 확인해 기록한다. 실제 설치가 가능한 Mac 또는 macOS CI에서 시험 전용 카탈로그로 시작하고 기존 `dirs::data_dir()`가 반환하는 사용자 데이터는 건드리지 않는다. 기존 단축키·클립보드·창 닫기/Quit 동작을 변경 전 baseline으로 남긴다.
2. **자동 검사:** 해당 Mac에서 작업 7의 명령을 실행한다. Unix 실제 PTY 테스트가 실행됐는지 확인하고 skip을 통과로 합산하지 않는다. Windows cross-build나 브라우저의 Mac user-agent 설정을 native macOS 검사로 대체하지 않는다.
3. **실제 프로세스:** 기본 shell과 zsh/bash 시험 pane에서 `echo $$`로 자신의 shell PID를 기록한다. 취소/확인/연결 중 close/출력 중 close와 50회 생성·종료를 수행하고 해당 PID·reader·세션의 잔존 여부를 검사한다. SSH/tmux는 위 Windows 절차와 같은 시험 호스트/고유 ID 정책을 적용한다.
4. **WebView와 입력:** WKWebView 실앱에서 매트릭스의 창 크기·모니터·전체 화면·트랙패드 및 키보드/IME·VoiceOver 시나리오를 수행한다. 입력 오류는 조합 이벤트 순서와 제출 횟수로 남기고 개인 터미널 내용은 수집하지 않는다. 화면 크기·키보드 접근 설정은 시험 환경 내에서 조정하고 원복한다.
5. **패키지·정리:** 해당 target의 빌드 .app에서도 열기→분할→토글→닫기→재시작을 확인한다. 시험 세션/카탈로그만 정리하고 결과를 `.omo/evidence/windows-ui/macos/07-regression-matrix.md`에 남긴다. Windows와 같은 커밋인지 확인해 `compatibility-summary.md`에 연결한다. 환경이 없어 수행하지 못한 지원 target은 미검증이며 호환성 완료 조건을 충족하지 못한다.

계획 검토에서 발견한 종료 실패 표시, 단축키 소유권, 반응형 상태 전이, native QA 절차, lifecycle 테스트 경계, 명령 상태 전파의 6개 공백과 후속 macOS 호환성 요구를 위 세부 계약에 반영했다. 구현 완료 검토나 두 OS 실행 검증을 대신하는 검토는 아니다.

## Final verification wave

> **2026-09-19, SHA `7a74997` 기준:** F1–F3 모두 미체크로 둔다. round 1 리뷰는 BLOCK이었다.
> round 2는 서브에이전트 5개 레인으로 위임하지 못했다. 이 환경에서 서브에이전트가 실제로
> 동작하지 않는다는 점을 도구 없이 답만 하는 최소 과제로 3회(상속 모델, `gpt-5.6-sol`,
> `gpt-5.6-terra`) 검증했고 모두 출력 전에 `adapter_eof`로 종료했다. 대신 코드를 작성하지 않은
> 조율 세션이 diff를 직접 읽어 리뷰했다: `.omo/evidence/windows-ui/review-round2-independent.md`.
> round 1 블로커는 모두 해소됐고 그 과정에서 `dialog.ts`의 중복 mousedown 가드를 발견해 제거했다.
> 프런트엔드는 실행된 증거가 있으나(유닛 189/189, 브라우저 86/86, build exit 0) Rust와 두 OS
> 네이티브는 여전히 미실행이므로 완료 판정을 하지 않는다.
> 상세 상태는 `.omo/start-work/windows-ui-review-status.json`.

- [ ] F1. 요구사항·변경 범위 검토: U01–U12와 작업 1–7, 공통 macOS 호환성 계약을 대조하고 기능 중복·누락·불필요한 제품 변경·기존 지원 범위 축소를 확인한다. 근거: `.omo/evidence/windows-ui/f1-scope.md`.
- [ ] F2. 자동 검사 검토: 같은 커밋의 Windows·macOS TS/브라우저/Rust/build 결과와 기존 skip·경고를 분리 기록하고 close 오류를 숨기는 경로가 남지 않았는지 확인한다. 근거: `.omo/evidence/windows-ui/f2-automated.md`.
- [ ] F3. Windows·macOS 실앱 검토: 두 매트릭스, WebView별 화면 증거, 종료 PID/세션 결과, OS별 단축키·IME 이벤트 기록을 확인한다. 어느 한 OS라도 필수 검사가 미실행이면 전체 완료/호환성 보존으로 판정하지 않는다. 근거: `.omo/evidence/windows-ui/f3-native.md`, `.omo/evidence/windows-ui/compatibility-summary.md`.

## Commit strategy

최초 계획 단계에서는 제품 코드·테스트·카탈로그를 수정하지 않았다. 후속 사용자 요청에 따라 `codex/windows-macos-ui-improvements` 브랜치에 이 계획과 `.omo/handoffs/windows-macos-ui-implementation.md`를 함께 커밋한다. 새 구현 세션은 이 문서 커밋에서 시작하는 독립 worktree를 사용한다. 이 문서 커밋 권한을 이후 제품 코드의 자동 커밋·push·PR·merge 권한으로 확장하지 않는다. 위 커밋 문구는 리뷰 가능한 분할 단위의 제안이다. 기존 `.codegraph/` 미추적 데이터는 작업 범위가 아니며 그대로 둔다.

## Success criteria

- 사용자에게 보이는 닫기 버튼은 동작하거나 비활성 이유를 설명한다.
- 연결 중/실패/반복 종료에서도 UI와 backend 수명주기가 서로 모순되지 않는다.
- Sidebar/Files 토글을 처음 보는 사용자도 찾을 수 있고, 좁은 창에서도 열기와 닫기를 되돌릴 수 있다.
- 표시·크기·포커스·키보드·IME 동작이 일관되며 토글이 세션을 재시작하지 않는다.
- 단위 테스트와 build뿐 아니라 같은 변경 커밋의 Windows Tauri/WebView2와 macOS Tauri/WKWebView 실앱 결과가 남는다.
- 기존 macOS 지원 범위·Unix PTY·Cmd/Option 입력·클립보드·설정 저장·렌더링에 회귀가 없고, Windows 전용 수정은 해당 플랫폼에 격리된다.
- macOS 필수 검증을 수행하지 못하면 그 사실을 명시하고 호환성 유지 완료나 전체 구현 완료로 발표하지 않는다.

이 문서는 개선 계획이다. 체크되지 않은 항목과 미래 증거 경로는 아직 구현하거나 검증한 결과가 아니다.
