# History — Multi Vibe Pro

> Dated changelog, newest first.

## 2026-12-11 — 사이드바 배지 [WIN] + 전환 깜빡임 수정 + 업데이트 설치 전 확인 + 버전 0.2.1

**What:** (1) 프로젝트 이름 앞 위치 배지의 `Windows`를 `WIN`으로 줄였습니다(`ROOT_LABELS`). (2) 프로젝트를
전환할 때 일부 행이 깜빡이던 것을 고쳤습니다. 한 번 확인한 위치 종류를 기억해 두고(`knownRootKind`), 행을 다시
그릴 때 그 값으로 바로 표시합니다. 호스트에는 계속 다시 묻고, 답이 달라졌을 때만 배지를 바꿉니다.
(3) 업데이트가 발견되면 바로 설치하지 않고 먼저 묻습니다(`UpdaterDeps.confirmInstall`). **Install now**를
눌러야 내려받아 설치하고 재시작하며, **Later**를 누르면 아무것도 내려받지 않고 다음 확인 때 다시 묻습니다.
기준 버전을 0.2.0에서 0.2.1로 올렸습니다.

**Why:** 설치하면 앱이 닫혀 실행 중인 터미널이 끝나는데, 지금까지는 확인 버튼을 누르거나 하루 첫 실행의
자동 확인에서 새 빌드가 발견되면 묻지 않고 바로 설치했습니다. 사이드바는 렌더할 때마다 모든 행을 새로 만드는데, 배지는 매번 `…`로 시작해서 호스트의
`classify_local_root` 응답이 온 뒤에야 글자가 들어갔습니다. 그 사이 한 프레임 동안 배지 폭이 달라져 행이
깜빡였습니다. 셸이 WSL이고 경로가 POSIX인 프로젝트는 호스트에 묻지 않아 깜빡이지 않았고, Windows 드라이브나
`\\wsl.localhost\…` 경로처럼 호스트에 물어야 하는 프로젝트만 깜빡였습니다.

**Evidence:** 신규 UI 테스트(`tests/ui/project-root-kind.spec.ts`)가 수정 전에는 전환할 때마다 `…`를 관찰해
실패했고 수정 후 통과합니다. 업데이트 확인 단계는 `tests/updater.test.ts`와 신규
`tests/ui/update-confirm.spec.ts`로 확인했습니다. 실제 Windows 앱에서의 눈 확인은 이 작업 환경에서 하지 못했습니다.

## 2026-12-11 — 터미널 잔상 위험 줄이기 + 버전 0.2.0

**What:** 터미널에 지워지지 않은 글자가 남는다는 제보를 조사해 두 가지를 고쳤습니다.
(1) `@xterm/addon-unicode11`을 넣어 셀 폭을 Unicode 11 표로 계산합니다. xterm 기본 표(Unicode 6)는 이모지를 1칸으로
세는데 ConPTY, tmux, 에이전트 CLI는 2칸으로 배치합니다. 그래서 이모지가 있는 줄을 다시 그릴 때 한 칸씩 어긋나
예전 글자가 남았습니다. (2) Windows의 로컬 패널에 xterm `windowsPty` 힌트를 줍니다(`src/term/windowsPty.ts`).
Windows 세대는 WebView2의 User-Agent Client Hints(`platformVersion`)로 읽고, 알 수 없는 호스트와 SSH 패널은
xterm 기본값 그대로 둡니다. ⇅ 진단 덤프에 `unicode`, `windowsPty` 항목을 추가했습니다.
기준 버전을 0.1.0에서 0.2.0으로 올렸습니다.

**Why:** (1)은 xterm 6.0.0 단독 환경에서 재현했습니다(`ab✅✅✅ done!` 위에 `ok`를 덮어쓰면 `don`이 남음).
(2)는 재현하지 못했지만 xterm 문서가 ConPTY 뒤에서는 이 힌트를 주도록 안내하고, Windows 11에서는 동작이 달라지지
않습니다. Windows 10에서는 로컬 패널의 줄 재배치를 xterm이 하지 않고 ConPTY에 맡깁니다.

**Evidence:** `test:unit` 260 통과(신규 `tests/windowsPty.test.ts` 7개), Playwright Chromium 92/92(신규
`tests/ui/emoji-width.spec.ts` 5개, 수정 전에는 이모지 4개가 실패), `npm run build` 통과. WebKit UI 테스트와
Windows 실기 확인은 이 작업 환경에서 하지 못했습니다. 실제 앱에서 힌트가 적용됐는지는 ⇅ 덤프의 `windowsPty`로 확인합니다.

## 2026-12-10 — PR #6 병합 + 업데이트 서명 키 설정 (issue #7)

**What:** 앱 내 업데이트(#6)가 동작하도록 서명 키 쌍을 새로 만들었습니다. 비밀키는 저장소 밖
`~/.tauri/multi_vibe_pro.key`(권한 600)에 두고 GitHub secret `TAURI_SIGNING_PRIVATE_KEY`로 등록했고(비밀번호 없음),
공개키로 `src-tauri/tauri.conf.json`의 `plugins.updater.pubkey`를 교체했습니다. main과 충돌하던 #6을 합쳤습니다.
충돌 정리: 터미널 검색은 #6 설명대로 하나만 남겼습니다(main의 `findBar.ts` 유지, #6의 `src/term/search.ts`와
`tests/ui/terminal-search.spec.ts`, 관련 CSS 제거). `lib.rs`에는 notification 플러그인과 updater/process setup을 둘 다,
`main.ts`의 more 메뉴에는 Notify와 Check for updates를 둘 다 넣었습니다. #6이 올린 Tauri 2.13을 따르고
`@tauri-apps/api`를 `~2.13.0`으로 맞췄습니다(크레이트 tauri 2.13과 minor 일치 필요).

**Why:** issue #7. 서명 키가 없으면 CI가 서명되지 않은 빌드만 만들고 `latest.json`을 올리지 않습니다.

**Evidence:** `test:unit` 254/254, Playwright Chromium 87/87, `cargo +1.92.0 test` 205 통과, `npx tauri info`에서
npm·크레이트 버전 일치 확인. Tauri 2.13은 rustc 1.92 이상이 필요해 로컬에 1.92.0 툴체인을 추가했습니다(기본 툴체인은 그대로 1.88).

## 2026-12-10 — Windows CI: SFTP 위험 이름 테스트 실패 원인 수정 (테스트 fixture)

**What:** `hostile_remote_names_never_leave_the_destination_folder`가 Windows에서만 실패(`skipped` 0, 기대 2)하던 문제를
고쳤습니다. 테스트용 SFTP 서버(`FsSftp`)가 원격 이름을 로컬 디스크에 그대로 저장했는데, Windows에서 `\`는 경로 구분자이고
`:`는 NTFS 스트림 표시라서 `..\evil.txt`, `C:evil.txt` 파일이 가짜 서버에 아예 생기지 않았습니다. 그래서 건너뛸 대상이
없었던 것입니다. 이제 fixture가 `%`, `\`, `:`를 디스크에서 이스케이프해 저장하고(`sftp_disk_name`/`sftp_remote_name`),
테스트는 먼저 서버가 두 이름을 실제로 나열하는지 확인합니다(파일이 없어서 그냥 통과하는 일을 막음).

**Why:** 전송 엔진의 이름 검사(`safe_entry_name`)는 모든 OS에서 두 이름을 거부하고 단위 테스트로도 확인됩니다.
문제는 Windows에서 테스트가 위험 이름을 재현하지 못한 것이었습니다.

**Evidence:** macOS `cargo test` 201 통과(신규 이름 왕복 테스트 1개). UI compatibility 워크플로(run 48503238952)가 windows-latest·macos-latest 모두 통과했습니다.

## 2026-12-10 — 터미널에 찍힌 파일 경로를 Ctrl/⌘+클릭해서 Files 패널에서 열기 (doriterm 채용 D)

**What:** 에이전트·컴파일러가 출력한 `src/a.ts:12`, `./x.rs:4:2`, `C:\work\x.py(12,5)` 같은 경로에 마우스를
올리면 밑줄이 생기고, Ctrl(⌘)+클릭하면 Files 패널이 열리면서 그 파일을 해당 줄에 맞춰 보여줍니다(줄 강조).
셸이 OSC 7 / OSC 9;9로 알려준 현재 폴더를 기준으로, 없으면 프로젝트 폴더를 기준으로 상대 경로를 풉니다.
일반 클릭은 아무것도 열지 않습니다(선택·포커스 동작 유지).

**Why:** `.omc/plans/doriterm-adoption.md` P2-D. 에이전트가 고친 파일을 확인하려면 경로를 복사해 Files 패널에서
찾아가야 했습니다.

**Evidence:** `test:unit` 246/246(신규 `fileLinks` 9: 경로 패턴, URL·버전 제외, 한글 이름, 넓은 글자 열 매핑,
POSIX/Windows 해석, OSC 7/9;9), Playwright Chromium 85/85(신규 1: OSC 7 → 경로 출력 → 일반 클릭 무반응 →
Ctrl+클릭 → `C:\work\app\src\a.ts:2`와 강조된 2번째 줄 확인). 테스트를 만들다 xterm이 링크 결과를 행 단위로
캐시한다는 것을 확인했습니다(출력 도착 전에 hover하면 그 행을 벗어날 때까지 링크가 안 보임). 실사용 영향은 작아서 문서에만 남겼습니다.

## 2026-12-10 — 에이전트 "needs you" 표시 + OS 알림 + 터미널 검색 (doriterm 아이디어 채용)

**What:** (A) 다른 pane의 프로그램이 터미널 알림(OSC 9 / 777 / 99)이나 BEL을 보내면 그 pane에 주황 테두리와
메시지가 뜨고, 사이드바 프로젝트 행에 개수 배지, 상태바에 "● N waiting"이 표시됩니다. `Ctrl+Alt+J` 또는 상태바
클릭으로 가장 오래 기다린 pane으로 이동합니다(다른 프로젝트면 프로젝트도 전환). 보면 표시가 사라집니다.
(B) 창이 비활성일 때만 OS 알림을 보냅니다(`tauri-plugin-notification`, 툴바 more 메뉴의 Notify로 끔).
(C) `Ctrl+Shift+F` 터미널 검색(`@xterm/addon-search`, smart case, Enter/Shift+Enter, 개수 표시).

**Why:** `.omc/plans/doriterm-adoption.md`의 P1 항목. 여러 pane에서 에이전트를 돌릴 때 어느 pane이 입력을
기다리는지 돌아다니며 찾아야 했습니다. doriterm은 AGPL-3.0이라 코드는 가져오지 않고 동작만 참고해 새로 구현했습니다.

**Review:** 별도 code-reviewer 검토에서 HIGH 1건을 고쳤습니다. pane을 닫을 때 router가 포커스를 잠깐 다른
(숨은 프로젝트의) pane에 넘기면서 그 pane의 표시를 지우던 문제입니다. 이제 실제로 보이는 pane만 지웁니다. 함께 고친 것:
이미 포커스된 pane은 클릭/입력/창 복귀(visibilitychange)로 표시를 지우고, OSC 99 미완성 청크는 16개로 제한하며,
재생성 후 검색 하이라이트를 다시 계산합니다.

**Evidence:** `tsc` clean, `test:unit` 237/237(신규 21: `attention` 13, `attentionNotify` 5, `findBar` 3),
Playwright Chromium 84/84(신규 `tests/ui/attention-find.spec.ts` 4), `cargo test` 200 통과, `cargo build` OK.
로컬 rustc 1.88 때문에 crate는 `~2.4`, `notify-rust`는 4.11.7로 고정했습니다. Cargo.lock에서 기존 crate 몇 개의
`windows-sys`/`getrandom` 의존이 이미 그래프에 있는 버전(허용 범위 안)으로 통일됐습니다.
`cargo check --target x86_64-pc-windows-msvc`에서 알림 crate들과 windows-sys는 컴파일됐고, 실패는 C 툴체인이 필요한
`ring`과 우리 crate의 빌드 스크립트뿐입니다(main도 동일). 실제 Windows 빌드는 CI에서 확인해야 합니다. 실기기(Windows WebView2, 실제
Claude Code/Codex, tmux 경유 SSH)는 TODO의 on-device gate로 남겼습니다.

## 2026-11-24 — SSH 파일 복사·붙여넣기 (Transfer 팝업)

**What:** SSH pane이 포커스일 때 툴바 **Transfer**(`Ctrl+Alt+U` / `Cmd+Option+U`)로 2-pane 팝업을 엽니다.
왼쪽은 로컬, 오른쪽은 그 SSH 호스트입니다. 한쪽에서 선택한 파일·폴더를 반대쪽 폴더로 복사합니다.
`Ctrl/⌘+C` → 반대쪽에서 `Ctrl/⌘+V`, `Upload →` / `← Download` 버튼, 드래그 앤 드롭 모두 됩니다.
폴더는 재귀로 복사합니다. 진행률(바이트·파일 수·현재 파일)이 보이고 취소할 수 있습니다.
같은 이름이 있으면 Overwrite / Skip existing / Cancel을 묻습니다. 새 폴더도 만들 수 있습니다.
백엔드는 `remote/sftp_transfer.rs`와 `transfer_*` 명령 4개, UI는 `src/transfer/`입니다.

**Why:** 사용자 요청입니다(팝업 또는 오른쪽 사이드바 중 2-pane 팝업을 선택). 기존 Files 패널은 원격 파일을
읽기만 했고 로컬 ↔ 원격 복사 수단이 없었습니다. 전송은 pane이 쓰는 풀링된 russh 연결 위에 SFTP 채널을 하나 더
열어서 하므로 다시 로그인하지 않습니다.

**Evidence:** 테스트 SSH 서버에 파일시스템 기반 SFTP 서브시스템(`FsSftp`)을 붙였습니다. 그 위에서 실제 엔진으로
업로드→다운로드 왕복(중첩 폴더, 한글 이름, 여러 청크 크기 파일), skip/overwrite, 양방향 파일 중간 취소와 부분 파일
삭제, 경로 탈출 이름(`..\evil`) 차단, 없는 소스 오류를 확인합니다(cargo 11개, IPC 모양 고정 1개 추가).
단위 테스트 12개(`tests/transferModel.test.ts` 11개 + 단축키 1개), Playwright 14개(`tests/ui/transfer.spec.ts`:
열기/폴백, 탐색, 선택, 복사-붙여넣기, 버튼, 드래그, 충돌 3가지, 진행·취소, 오류, 전송 중 닫기, 새 폴더)를 추가했습니다.
실제 서버·대용량·Windows 빌드는 TODO의 on-device gate로 남겼습니다.

## 2026-11-23 — 한글 입력이 어느 순간 씹히는 문제(마지막 글자만 남음) 수정

**What:** 커밋된 IME 음절을 이제 `compositionend.data`에서 동기적으로, 이벤트 순서대로 보냅니다.
이전에는 xterm 6.0이 타이머 기반 textarea diff로 음절을 다시 계산했습니다. 구현은 `src/term/imeCommit.ts`이고,
`pane.ts buildTerminal`에서 Terminal을 만들 때마다(재생성 포함) 적용합니다.

**Why (root cause):** xterm `CompositionHelper`는 커밋된 음절을 `setTimeout(0)` 안에서
`textarea.value` 오프셋으로 추출합니다. 조합 end 오프셋도 별도 타이머로 기록합니다. 입력 이벤트가 타이머보다
빨리 쌓이면 오프셋이 낡습니다. 빠르게 칠 때나 터미널 출력으로 메인 스레드가 바쁠 때가 그렇습니다(그래서 "어느 순간" 발생).
결과적으로 음절이 빠지거나 중복되거나 순서가 바뀝니다. 마지막 음절만 Enter keydown의 동기 경로
(`_finalizeComposition(false)`)로 보내지기 때문에 사용자가 본 "마지막 글자 빼고 다 빠짐"이 됩니다.
IME가 켜진 상태에서 조합이 아닌 키(keyCode 229: Space, 문장부호)를 치면 xterm은 textarea를 타이머 뒤에
diff해서 보내는데, 이 diff에 이미 보낸 음절이 섞여 다시 전송됩니다. 이 경로도 `input` 이벤트
(`insertText`/`deleteContentBackward`, `isComposing=false`) 기반으로 바꿨습니다. 커밋된 음절은
`insertCompositionText`로 오기 때문에 두 경로는 겹치지 않습니다. xterm private 멤버의 shape이 다르면
patch를 적용하지 않고 xterm 기본 동작을 유지합니다.

**Evidence:** Chromium(WebView2와 같은 엔진)에서 CDP `Input.imeSetComposition`/`insertText`로 실제 IME 이벤트를
재현했습니다. 같은 실행에서 `compositionend.data`는 매번 정확했고 textarea 최종 값도 정확했는데, xterm이 보낸
문자열만 깨졌습니다(간격 0~5ms). `tests/ui/ime-korean.spec.ts`에 시나리오 6개를 넣었습니다. 패치 없이는
"연속 음절"과 "메인 스레드 바쁨" 2개가 실패하고, 패치 후 6/6 통과합니다. `tests/imeCommit.test.ts` 7개도 통과합니다.
실제 Windows MS-IME 확인은 TODO의 on-device gate로 남겼습니다.

## 2026-11-23 — SSH 프로젝트 삭제 실패 / SSH pane이 잘 안 닫히는 회귀 수정

**What:** SSH pane close와 프로젝트 delete가 반복해서 실패하던 문제를 고쳤습니다. 원인은 956f96e/1158a7a
리팩터("report real close outcomes")가 이전의 best-effort reap/close를 *엄격하게 확인되는* 작업으로
바꾸면서 생긴 두 개의 결함입니다. 해당 커밋은 `cargo test`를 실행하지 않고 반영됐습니다.
- **(A) reap이 멱등하지 않았음.** `remote::reaper`가 이제 exit 0을 요구하는데(`run_checked`),
  `launcher::kill_command`는 `tmux kill-session`의 exit status를 그대로 반환했습니다. 세션이 없거나
  tmux 서버가 없으면 exit 1이 됩니다(셸 `exit`, 원격 재부팅, 이미 성공한 reap의 재시도 등).
  결과적으로 pane은 계속 close-error 상태로 남았고, 그 pane이 속한 프로젝트는 삭제할 수 없었습니다.
  doc comment에는 "a missing session is not an error"라고 적혀 있어 실제 동작과 달랐습니다.
  **Fix:** 이제 명령은 kill 후 `! tmux has-session`의 결과를 반환합니다. 세션이 사라졌으면 0, 남아 있을 때만
  non-zero입니다.
- **(B) SSH close가 owner 종료 에러를 다시 보고했음.** owner 태스크가 이미 끝났으면(전송 끊김) 채널은
  이미 사라진 상태입니다. 그런데 `close_attempt`는 owner의 종료 `Err`를 close 결과로 돌려줬고,
  `AppState`는 세션을 재시도 가능한 상태로 유지했습니다. 그래서 모든 재시도가 실패했습니다.
  **Fix:** owner가 어떤 결과로든 확정되면 close는 `Ok`입니다(owner가 결과 없이 사라진 경우는 계속 에러).
- **(C) 탈출구가 없었음.** 호스트에 도달할 수 없거나 인증이 거부되면 reap이 실패할 수밖에 없는데,
  pane과 프로젝트를 치울 방법이 없었습니다. **Fix:** close-error 타일에 **Close anyway**를,
  프로젝트 삭제 실패 알림에 **Delete anyway**를 추가했습니다. 둘 다 reap 없이 best-effort detach만 하고
  로컬에서 제거합니다. 대응하는 API는 `Workstation.forceClosePane`과 `deleteProject(..., { force })`입니다.

**Evidence:** 실제 tmux(격리된 `-L` 소켓)에서 이전 명령은 세션이 없을 때 exit 1, 새 명령은 exit 0을
반환했고 다른 세션은 그대로 남았습니다. `launcher.rs`에 가짜 tmux를 쓰는 `sh` 테스트 4개를 추가했습니다.
SSH close 테스트 3개는 이전 코드에서 FAILED, 새 코드에서 통과합니다. Playwright 테스트 3개
(Close anyway ×2, Delete anyway)도 추가했습니다. 전체 결과는 TODO.md의 on-device gate에 기록했습니다.

## 2026-08-15 — Four user-reported bugs: instrumentation-first, with two plan hypotheses challenged

**Scope:** sidebar-collapse blackout (A), right-click paste misfire (B), SSH copy/paste (C),
Korean IME (D). Plan: `.omc/plans/2026-08-15-four-bug-fixes.md`. Executed as a 3-worker team
split by FILE OWNERSHIP (not by bug), because `src/term/pane.ts` is touched by three of the
four phases and a per-bug split would have meant 4-way write contention on it.

### Why this entry does NOT claim the bugs are fixed
The user reported bug A as still broken after TWO previous fixes (2026-07-28 ResizeObserver,
2026-08-03 grid-column). Both passed architect review and unit tests. Both were verified only
in headless Chromium — and the bug only manifests in the **Windows WebView2** app, which the
user confirmed is their environment. GPU compositing, IME ordering, and clipboard timing are
all classes of failure that Chromium headless cannot reproduce.

So this change ships **instrumentation plus hypothesis-driven mitigation**, and every fix stays
unchecked in `TODO.md` until a Windows dump confirms it. Gate 1 (tests+build, reachable here)
is met; Gate 2 (on-device) is not.

### Bug A — whole-window blackout on sidebar collapse
- **Decisive new fact (user):** the toolbar and status bar go black too, not just the terminal.
  Those are plain DOM with no canvas. No DOM-layout state can explain them going black, and
  measurement confirmed it: with the old `display:none` collapse, `#toolbar`/`#status-bar` still
  measure at full width and correct position. **That exhausts the layout explanation** — i.e. it
  shows the previous two fixes were aimed at the wrong layer. It does NOT confirm the compositor
  hypothesis, and the code no longer claims it does.
- **Changes:** sidebar collapse moved from `hidden`/`display:none` to a width-0 `.collapsed`
  class (the element never leaves layout); a debounced global repaint after any shell-geometry
  change (`src/ui/repaint.ts`, pure + 7 tests) running `workstation.relayout()` plus a
  one-frame compositor nudge; app-wide WebGL-loss escalation with a 2-cascade latch; and a
  user-facing **GPU toggle** (persisted, `catalog.gpu_rendering`) that is the actual falsifier.
- **Open counter-argument (worker-1, recorded not resolved):** a WebGL context loss blanks a
  *canvas*, not sibling compositor layers. For the whole window to blank you need a WebView2
  GPU-process failure, in which mode the JS `webglcontextlost` event may never fire at all — so
  `gpu.contextLossCount` would read 0 and the escalation would never run. The decisive test is
  therefore the **toggle**, not the dump field: if the window still blanks with WebGL off
  app-wide, the GPU hypothesis is dead.

### Bug B — right-click paste pasted the wrong thing
- **Root cause (confirmed in code, not hypothesised):** copy-on-select wrote ANY non-empty
  selection to the clipboard on `mouseup` with no drag-distance threshold, so an accidental
  1–2px drag silently overwrote the clipboard — and the next right-click pasted that. Second
  cause: `hasSelection()` was read at `contextmenu` time, so with tmux `set -g mouse on` the
  right-press itself could create a selection and flip an intended PASTE into a COPY.
- **Fix:** a 4px drag threshold; the copy/paste decision now reads a snapshot taken at
  button-2 `mousedown`; capture-phase suppression so xterm's SelectionService never sees the
  right button; window-level gesture reset so a release outside the pane cannot leave a stale
  origin. Semantics deliberately unchanged (user's explicit choice).

### Bug C — no keyboard copy/paste existed at all
`CHORDS` had no copy or paste binding, and xterm's selection is not a DOM selection, so the
mouse was the only way to copy. Added `Ctrl+Shift+C` / `Ctrl+Shift+V` (bare `Ctrl+C`/`Ctrl+V`
still reach the PTY as SIGINT/0x16 — asserted in tests), with CRLF normalisation on paste.

### Bug D — Korean IME: partially addressed, and honestly so
- **Landed:** an `isComposing`/keyCode-229 guard in the shortcut handler (it could
  `preventDefault()` mid-composition and abort it); deferral of terminal rebuilds while a
  composition is in flight, **bounded** (`src/term/rebuildDefer.ts`, pure + 6 tests) so a
  composition abandoned without `compositionend` cannot postpone parser-wedge recovery forever;
  a per-pane IME/keyboard/data trace ring surfaced in the ⇅ dump.
- **NOT landed — declared deferral:** the plan's own leading D1 hypothesis (a keydown queue
  flushing `isComposing` keys after `compositionend`). Deferred deliberately: worker-1 showed
  the resurrect-destroys-textarea mechanism requires a *simultaneous unreported parser wedge*
  (the user reports characters DO go in, i.e. no freeze), and proposed a competing mechanism
  that does not involve IME internals at all (below). Shipping a third speculative change to
  the keystroke hot path, unverifiable from macOS, is the pattern that already failed twice.
- **Free falsifier for the landed fix:** `resurrections` is already in the dump and predates
  this work. A field dump showing `resurrections: 0` right after the symptom kills that
  hypothesis outright.

### Newly identified, NOT in the plan: a write-ordering race (verified by inspection)
`Pane.writeBytes` fires `invoke("write", …)` with no await and no queue. `write` is
`#[tauri::command] pub async fn` (`commands.rs:143`), so each call is an independently spawned
task that then does `tx.send(Cmd::Write(..))` onto an mpsc (`ssh_session.rs:262`). The channel
is FIFO, but **which task reaches `send()` first is a race**. A committed Hangul syllable
followed immediately by Enter is exactly two writes from one JS turn. This explains
"last character lost or duplicated" with no IME internals, and explains why it is worse over
SSH. Not fixed — it is outside the approved plan and sits on the hottest path in the app. The
new IME trace makes it decidable: if the `data` entries are correctly ordered and the remote
still shows a swap, the fault is in transport and every Phase-4 fix is aimed at the wrong layer.

### Review findings fixed after the fact
An independent review lane (separate from the authors) found, and this change fixes: a WebGL
loss counter that multiplied by pane count (the 2-loss latch would fire on the FIRST loss with
2 panes, and `contextLossCount` — the one field that says whether a blackout correlates with
context loss — was inflated); an unbounded composition deferral; `refit()` and the
ResizeObserver still keyed on the overloaded `closed` flag so a disconnected pane stopped
tracking its container (a black band on collapse, from a *different* cause); GPU context churn
at boot; a GPU toggle that lied after the latch fired; a clipboard dedupe that could skip an
explicit `Ctrl+Shift+C`; and stale gesture snapshots.

### Evidence
`npx tsc --noEmit` clean · `npm run test:unit` **160/160** (was 105) · `npm run build` clean ·
`cargo test` 139 passed. Boot smoke test run against the real app (`npm run dev` + Playwright):
0 pageerrors, 0 console errors, sidebar collapse round-trips `280px 1000px 0px` →
`0px 1280px 0px` → back, `#center` collapsed width == viewport. **No Windows verification.**

### Lesson (extending 2026-08-03's)
That entry concluded "measure the live DOM, don't just read the code". It was right and still
insufficient, because it did not say **in which engine**. Measuring in Chromium is what let two
fixes pass review and fail in the field. The rule now: a fix for an engine-specific symptom is
not verified until it is measured in that engine — and until then the code, the docs, and the
TODO must all say so.

## 2026-08-03 — Fix the ACTUAL cause of the sidebar-collapse layout bug (CSS grid auto-placement)
- **Symptom (user):** after the 2026-07-28 `ResizeObserver` fix shipped, the user reported the
  problem was still not resolved. Rather than guessing again, this time the app was actually
  launched (`npm run dev` + headless Playwright) and measured — which showed the prior fix,
  while a genuine and necessary improvement, was NOT sufficient: `#center`'s rendered width
  after collapsing the sidebar was ~512px, not the ~1280px it should have been.
- **Root cause (code):** `#shell`'s CSS grid (`grid-template-columns: var(--sidebar-width,
  280px) minmax(0, 1fr) auto;`) has three region children — `#sidebar`, `#center`,
  `#file-panel` — and NONE of them had an explicit `grid-column`. They relied entirely on
  auto-placement, which assigns columns by DOCUMENT ORDER counting only PARTICIPATING
  (non-`display:none`) items. Collapsing the sidebar sets `#sidebar` to `display:none` — since
  it's the FIRST child, removing it from the count shifts every later item back one slot, so
  `#center` (meant for column 2, the `1fr` track) got auto-placed into column 1 (the sidebar's
  now-empty 0px track) instead. `getComputedStyle(#shell).gridTemplateColumns` correctly showed
  `0px 1280px 0px` — the TRACK was sized right — but `#center` itself wasn't placed in it
  anymore. Only `#status-bar` was already immune, because it alone had a pre-existing explicit
  `grid-column: 1 / -1`. The prior `ResizeObserver` fix (2026-07-28) was necessary but could
  never have fixed THIS — no amount of re-observing a cell's size change corrects which cell an
  element is placed into.
- **Fix:** added explicit `grid-column: 1/2/3` to `#sidebar`/`#center`/`#file-panel`
  (`src/styles.css`) — placement is now immune to any sibling's `display:none` state, matching
  `#status-bar`'s existing pattern.
- **Evidence:** Playwright-measured before/after (headless, `npm run dev`): collapsed `#center`
  width now 1280px (full viewport) instead of ~512px; file-panel position/width unaffected when
  combined with sidebar collapse/expand in either order; drag-resize + collapse/expand still
  preserves the dragged width. `cargo test` 138/138, `npm run test:unit` 105/105, `npm run
  build` clean. Architect-reviewed and approved (including independently re-running the same
  Playwright measurements).
- **Lesson:** the 2026-07-28 fix was verified by architect code review + unit tests, but never
  actually run in a browser — the acceptance criteria said "confirm via code review" instead of
  "confirm by measuring the live DOM," which is exactly why this survived one full review round.
  Any future layout-affecting fix should include an actual before/after `getBoundingClientRect()`
  measurement, not just a reading of the code that's supposed to produce it.

## 2026-07-28 — Fix black-screen-on-sidebar-collapse; add sidebar drag-resize
- **Symptom (user):** collapsing the left sidebar (previous entry, same day) made
  the terminal area flash to a solid dark void; expanding it fixed the view again.
- **Root cause (code):** `Workstation.relayout()` (`src/workstation.ts`) positions
  every pane as an absolutely-positioned `#terminal` child from
  `this.root.clientWidth/clientHeight`, but was only ever invoked by explicit pane
  actions (split/close/zoom/restore) or a `window "resize"` listener. The sidebar
  toggle changes `#terminal`'s box purely via a CSS custom property
  (`--sidebar-width` on `#shell`'s grid columns) — no window resize event fires, so
  every pane kept its stale pixel rect, exposing `#shell`'s background (`#141414`)
  in the newly (un)covered area. The identical gap was latent in the pre-existing
  file-panel toggle/resize too.
- **Fix (general, not sidebar-specific):** added a `ResizeObserver` in the
  `Workstation` constructor, observing `this.root` (`#terminal`) and calling
  `relayout()` on any actual box-size change, for any cause — a single fix at the
  source instead of manual `relayout()` calls sprinkled at every toggle/resize call
  site. Disconnected in `dispose()` for symmetry. The existing `window "resize"`
  listener is left in place as harmless redundancy.
- **Feature (requested alongside the fix):** drag-to-resize for the left sidebar —
  `#sidebar-resizer`, a full-height handle living as an independent `#shell`
  sibling (not nested inside `<aside id="sidebar">`, since `Sidebar` fully
  `replaceChildren()`s its own root on every state change). Mirrors the file
  panel's `installResizer`/`.lg-resizer` pattern, mirrored for direction (sidebar
  is the left-most column, grows as the pointer moves right) and target (writes
  `--sidebar-width` on `#shell`, not an inline width on `#sidebar`, since that's
  what actually drives the grid column). Clamped to 200–560px. `pointercancel` is
  handled alongside `pointerup` (mirroring `Workstation.attachDividerDrag`'s and
  `Sidebar.beginTodoDrag`'s existing "divider-drag lesson"), so a drag interrupted
  by the pointer leaving the window doesn't leave a dangling `pointermove`
  listener. The collapse/expand toggle now tracks the dragged width
  (`expandedSidebarWidth`) instead of hardcoding 280px, so a collapse→expand cycle
  preserves it; the width itself is session-only (not persisted to the catalog),
  matching the file panel's own un-persisted width.
- **Evidence:** `cargo test` 138/138; `npm run build` (tsc+vite) clean; `npm run
  test:unit` 105/105. Architect-reviewed (rejected once for a missing
  `pointercancel` handler, fixed and re-approved).

## 2026-07-28 — Add collapsible left sidebar (chevron toggle)
- **What:** the left `#sidebar` can now be collapsed/expanded via a chevron
  button pinned to its edge, reclaiming horizontal space for the terminal. The
  collapsed/expanded state persists across app restarts (app-wide, not
  per-project).
- **Design note:** the right file/git panel already had an equivalent-looking
  toggle (`main.ts` flips `filePanelEl.hidden`, `#file-panel[hidden]{display:none}`
  collapses its `auto`-sized grid track) — but the sidebar's track is a FIXED
  length (`grid-template-columns: var(--sidebar-width, 280px) ...`), so hiding
  the aside alone would not reclaim the space (the track would stay 280px wide
  and empty). This adds `#sidebar[hidden]{display:none}` (needed because
  `.sidebar{display:flex}` otherwise wins over the browser's default `[hidden]`
  styling) AND flips `--sidebar-width` between `0px`/`280px` from `main.ts`.
  The new `.sidebar-toggle` chevron reads `left: var(--sidebar-width)`, so it
  always sits right on the live sidebar/terminal boundary with no separate
  positioning math.
- **Persistence:** `Catalog.sidebar_collapsed` (optional bool, `None`/absent =
  expanded) added on both sides of the IPC contract — `src-tauri/src/catalog/mod.rs`
  (`#[serde(default)]`, mirrors `terminal_font`) and `src/ipc.ts` +
  `CatalogStore.sidebarCollapsed`/`setSidebarCollapsed` (`src/ui/catalogStore.ts`,
  mirrors `terminalFont`/`setTerminalFont`). A pre-existing catalog.json without
  the key still loads, defaulting to expanded.
- **Scope:** click-only — no keyboard shortcut and no sidebar resizing (it
  wasn't resizable before this change either). The toggle wiring touches only
  `#shell`'s CSS variable, `#sidebar.hidden`, and the `CatalogStore` — it never
  calls into `Workstation`/`Sidebar`, so toggling never disturbs pane identity
  or triggers a reconnect.
- **Evidence:** `cargo test` 138/138 (+1 new: `sidebar_collapsed_round_trips_and_defaults`);
  `npm run build` (tsc + vite) clean.

## 2026-07-22 — Fix ssh+tmux drag-to-copy: modifier-forced selection + copy-on-select
- **Symptom (user):** once tmux manages the ssh session, dragging to select/copy fails —
  "the block selection is released the instant I drag." Text can't be selected, so nothing copies.
- **Root cause (code):** tmux turns on mouse tracking (SGR mouse mode), so xterm.js reports a bare
  drag to the app (tmux) instead of making a local selection → the nascent selection is cleared.
  xterm v6's override rule is `shouldForceSelection(e) = isMac ? (e.altKey &&
  macOptionClickForcesSelection) : e.shiftKey`, and `macOptionClickForcesSelection` defaults to
  `false`. The pane never set it (`buildTerminal()` used an inline options literal), so on **macOS**
  — the dev/use platform — there was NO modifier that could force a local selection over tmux mouse
  mode. (On the Windows target `shiftKey` already works, flag-independent, which is why it only bit
  on the Mac.)
- **Fix (frontend only, terminal-scoped):**
  - `src/term/terminalOptions.ts` (new, pure): `buildTerminalOptions(fontFamily, fontSize)` returns
    the xterm option set with `macOptionClickForcesSelection: true` (plus the existing cursorBlink /
    allowProposedApi / #1e1e1e·#e6e6e6 theme). `pane.ts buildTerminal()` now calls it instead of an
    inline literal, so the flag is re-applied on every terminal resurrection.
  - `src/term/selectionCopy.ts` (new, pure): `handleSelectionCopy(term, clip)` copies a non-empty
    selection to the clipboard WITHOUT clearing it (highlight persists) → PuTTY / X11-primary model,
    consistent with the existing right-click copy/paste. `pane.ts` wires it on a container `mouseup`
    (left button only), late-bound `this.term` so it survives a resurrection, fire-and-forget with
    the same rejection-swallow as the contextmenu handler.
- **Usage:** hold a modifier and drag — **macOS ⌥(Option)+drag, Windows/Linux Shift+drag** — to
  select over tmux; release copies it automatically. Right-click still pastes. A bare (no-modifier)
  drag intentionally still goes to tmux (pane select / scroll / resize).
- **Evidence:** `npm run build` clean; `npm run test:unit` 105/105 (+6: `tests/terminalOptions.test.ts`
  ×3, `tests/selectionCopy.test.ts` ×3). Right-click copy/paste and local-shell selection unaffected.
- **On-device gate:** confirm on a real ssh+tmux remote that ⌥/Shift+drag selects and copies, and
  that a bare drag still drives tmux mouse mode.

## 2026-07-14 — Activate transparent tmux persistence (the unwired last mile)
- **Symptom (user):** unlike the original (Swift) app, sessions weren't saved to tmux and revived on
  the next launch. Root cause found in code: the whole persistence ENGINE is built + tested in Rust
  (launcher W5, provisioner W6, `reap_session`, reconnect-by-id W4), but the **frontend never turned
  it on** — `sidebar.ts spawnFor()` sent `ssh: { host, port, username, auth }` with no
  `persistent`/`tmux_id`, so the backend defaulted `persistent:false` (`commands.rs`) → a plain shell
  every time, no `tmux new-session -A` wrapper, nothing to re-attach. (`ssh/tests.rs` even pinned the
  "production shape sends no persistent/tmux_id" contract.) The reaper was likewise unwired — close
  only detached; docstrings *claimed* a reap that never fired.
- **Fix (frontend only, SSH-scoped):**
  - `src/term/persistence.ts` (new, pure): `withSshPersistence(spawn, sessionId)` → sets
    `persistent:true` + `tmux_id = sessionId` for SSH configs (the frontend session id is persisted in
    `pane_layout`, so it's STABLE across a restart → `tmux new-session -A -s <id>` re-attaches instead
    of re-creating); `reapParamsFor(spawn)` → the `reap_session` payload for a persisted SSH pane.
  - `workstation.ts adoptPane()` enriches via `withSshPersistence` at the SINGLE spawn choke point, so
    restore/split/switch panes AND reconnect (reuses the stored config) all carry persistence.
  - Lifecycle (detach-on-quit, kill-on-close — Arch §4.10): `Pane.dispose({reap})` fires
    `reap_session` best-effort only on explicit close; `removePane` (pane X/close) + `deleteProject`
    pass `{reap:true}`; `workstation.dispose()` (quit/full teardown) stays plain detach. Corrected the
    stale "reaps via invoke(close)" docstrings.
- **Evidence:** `npm run build` clean; `npm run test:unit` 99/99 (+7 new `tests/persistence.test.ts`);
  `reap_session` registration (`lib.rs:45`) + `ReapParams` field/serde contract verified against the
  frontend payload. Local shells untouched (no tmux). **On-device gate:** verify on a real SSH remote
  that a session survives an app restart and re-attaches, and that an explicit close kills it.
- **Deferred (P1):** wiring `TmuxProvisioner` into the connect path so tmux-LESS remotes auto-install
  the bundled static tmux (binaries already ship via `tauri.conf.json`). Not needed for remotes that
  have tmux — the launcher already falls back to a plain shell when tmux is absent, so this is purely
  additive. See TODO.md.

## 2026-07-14 — vim freeze TRUE ROOT FIX: xterm DECRQM handler crashed by a minify bug
- **The field dump named it.** `diagnosticDump().recentErrors` from a frozen pane:
  `Uncaught ReferenceError: t is not defined at om.requestMode … at hm._innerWrite` — xterm's DECRQM
  (Request Mode) handler throws, wedging the WriteBuffer. That's the parser-wedge behind every
  round of the ssh+vim freeze/delay/flash.
- **Root cause = a PRODUCTION-ONLY minify bug (not xterm source, not our code).** xterm's
  `InputHandler.requestMode` (src) is correct, but the app's minify pass compiles its `const enum`
  self-init `V || (V = {})` to `void 0 || (t = {})` with the `var t` DECLARATION dropped — so in
  strict-mode ESM the bare `t = {}` throws `ReferenceError: t is not defined` on the first DECRQM
  (`CSI ? Ps $ p`, which nvim/vim emit at startup). Proven: the UNMINIFIED UMD lib does NOT throw on
  DECRQM; the broken `void 0||(X={})` pattern occurs EXACTLY ONCE in the whole dist (this function),
  so DECRQM is the sole affected sequence. This is also why dev (`npm run dev`, unminified) and every
  browser Playwright run never reproduced it — only the built app minifies xterm.
- **Fix** (`src/term/decrqm.ts` pure + `pane.ts` buildTerminal): register our own DECRQM handlers
  (ANSI `$p` and DEC-private `?…$p`, matching xterm's own two registrations) that RETURN TRUE, so
  xterm's minify-broken built-in `requestMode` never runs, and reply DECRPM `CSI [?]mode;0$y`
  ("not recognized" — spec-valid, always safe; the app can't read xterm's internal mode state to
  report exact values, and nvim degrades gracefully). registerCsiHandler is xterm's public extension
  API; the handler is re-registered per `buildTerminal` so it survives a resurrection.
- **Proof** (`tests/manual/xterm-decrqm-minify/`): xterm's built-in replies `\x1b[?25;1$y` to `?25$p`;
  with our handler installed the reply is `\x1b[?25;0$y` and the built-in is NOT called
  (`BYPASS WORKS: True`) — confirming registerCsiHandler precedence (latest-registered runs first,
  true stops the chain). With the throw gone, the parser no longer wedges → no resurrection → no
  delay, no flash. The resurrection + error-fast-recovery + diagnostics stay as the safety net for
  any other cause.
- **Evidence**: build clean; unit 91/91 (3 new decrqm cases); Playwright app suite 14/14; dist scan
  = 1 broken enum-init (now bypassed).

## 2026-07-13 — vim recovery latency: error-driven fast resurrection (~4s → ~80ms)
- **User report**: after the parser-wedge fix, launching vim over SSH shows "a slight delay, then the
  screen flashes, then input works." **Diagnosis**: that IS the terminal-resurrection safety net firing
  — the xterm 6.0 parser STILL wedges on a specific sequence in the remote's vim-startup output; the
  watchdog was just noticing it 2–4s late (up to PARSER_STALL 2s + the 2s poll), and the rebuild's
  SIGWINCH redraw is the "flash." So it's the recovery working, NOT the intended end state.
- **This change (mitigation, not root fix)**: recovery now keys off the uncaught error the wedging throw
  already produces. Panes register a `checkWedgeAfterError`; the global error/unhandledrejection capture
  runs those checks `ERROR_WEDGE_CONFIRM_MS` (80ms) after any uncaught error, and a pane whose parser is
  still behind its last write (`>ERROR_WEDGE_STALL_MS` 50ms, output recent) resurrects immediately —
  collapsing the visible delay from ~4s to ~80ms. The 2s poll stays as a backstop for wedges that don't
  surface an error. False-positive-safe: a healthy flood fires `onWriteParsed` every ~12ms so it never
  crosses the 50ms stall, and the check is gated on closed/resurrecting/gaveUp.
- **Root fix still pending (needs one field datum)**: to make the flash disappear ENTIRELY the parser
  must not throw in the first place. The exact throwing sequence is now captured in the diagnostic dump's
  `recentErrors` (message + stack) on the running build — clicking the ⇅ status segment during/after a
  frozen vim copies it. With that sequence, a targeted handler/neutralization removes the wedge (and thus
  the delay+flash) at the source; resurrection remains the floor.
- **Evidence**: build clean; unit 88/88; Playwright 14/14 (no false resurrection in normal operation).

## 2026-07-13 — Feature: right-click copy/paste in a terminal pane (PuTTY-style)
- **Request**: right-click a session → auto copy-or-paste — a selection copies immediately, no
  selection pastes at the cursor.
- **What · why**: a `contextmenu` listener on the stable pane container (`pane.ts`, ctor-bound once so
  it survives a terminal resurrection, reads `this.term` late-bound) `preventDefault`s the browser
  menu and calls a new PURE `handleRightClick(term, clip)` (`src/term/contextMenu.ts`): selection →
  `clipboardWriteText(getSelection())` + `clearSelection()` (PuTTY clears after copy so a second
  right-click pastes); no selection → `clipboardReadText()` → `term.paste(text)`. `term.paste` (not a
  manual encode) is deliberate — it wraps the text in bracketed-paste markers when the app enabled
  them, and paste is verbatim (multi-line preserved), unlike the newline-stripped ToDo insert.
- **Clipboard read wiring**: new `ipc.clipboardReadText()` (Tauri clipboard-manager `readText` →
  `navigator.clipboard.readText` fallback → null; never throws) + capability
  `clipboard-manager:allow-read-text`. The decision logic is injected (TerminalSurface + ClipboardIO),
  so it's unit-tested without a browser.
- **Evidence**: build clean; unit tests 88/88 (5 new contextMenu cases); Playwright 14/14 (new check:
  a dispatched `contextmenu` is `preventDefault`'d — no browser menu); `cargo check` validates the new
  capability id at compile time (tauri-build).

## 2026-07-13 — vim freeze ROOT-CAUSED & fixed: xterm WriteBuffer parser wedge → terminal resurrection
- **The dump cracked it.** A forensic dump from the frozen ssh+vim pane decoded to a COMPLETELY VALID
  byte stream — vim redraw, `:q` echoed, vim's alt-screen-exit (`?1049l`), and the bash prompt all
  arrived — yet xterm sat at `buffer:"alternate"`, cursor frozen `0:0`, the exit sequence
  received-but-unparsed 4s later, and `webglLost:true` (a renderer swap had already happened and did
  NOT help). So bytes reached `term.write()` and the PARSER stopped, not the renderer.
- **Root cause (proven, not guessed).** Decompiling the bundled xterm 6.0.0 `WriteBuffer`: `_innerWrite`
  runs the parser (`_action`) from a `setTimeout` callback; a **synchronous throw in a parse handler**
  escapes that callback before the drain re-schedules itself, and since every later `write()` sees a
  non-empty buffer it only pushes — `_innerWrite` is never called again. Permanent wedge; bytes pile up
  unparsed; `onWriteParsed` stops. `CoreTerminal.reset()` does NOT recreate the WriteBuffer, so only a
  fresh `Terminal` recovers. Reproduced against the real bundled xterm 6.0.0 in
  `tests/manual/xterm-wedge-repro/`: CSI/OSC/DCS handler throws all give `wedged=True recovered=True`,
  and the throw surfaces as an uncaught `window` error.
- **Why WSL was fine, SSH froze**: same as the flood asymmetry — the poison is a sequence in the remote
  (DGX/nvidia) output that xterm 6.0's parser throws on; the local path never carried it.
- **Fix** (`src/term/pane.ts`): (1) a **parser watchdog** — `onWriteParsed` is the liveness signal;
  writes running >2s ahead of the last parse (while output flows) = wedge. (2) **`resurrectTerminal`** —
  rebuild the xterm `Terminal` in place (fresh WriteBuffer, no poison chunk), keeping the backend
  session / container / observers / pins; NO replay of the poisoned bytes; nudge the remote to repaint
  with a resize wobble (two SIGWINCHs). Anti-loop cap (3 rebuilds / 30s) then a notice. (3) **global
  uncaught-error capture** surfaced in the diagnostic dump, so the next occurrence carries the exact
  throwing sequence + stack for an upstream-targeted fix. `buildTerminal()` was factored out so the
  constructor and resurrection share one wiring path; container-scoped wiring stays late-bound and
  follows the rebuilt terminal.
- **Evidence**: `tests/manual/xterm-wedge-repro` wedged=True recovered=True (CSI/OSC/DCS) against real
  xterm 6.0.0; build clean; unit 83/83; Playwright app suite 13/13.
- **Follow-up**: the capture yields the exact throwing sequence on the next field freeze → report/patch
  the specific xterm 6.0 parser bug (the durable upstream fix); resurrection is the resilience floor.

## 2026-07-13 — vim freeze cornered: render watchdog + cursor readout + one-click byte forensics
- **Field result (decisive)**: with the I/O counters live, the user reports BOTH numbers grow while
  the frozen ssh+vim pane stays stuck — and the pointer-rewritten ToDo drag now works. So bytes
  reach `term.write()` and never PAINT: Rust/russh/IPC/input are all exonerated by observation; the
  failure is inside xterm.js — either a parser wedge (string-mode swallow) or, far more likely given
  this codebase already patched two silent WebGL failures (atlas desync, context loss), a **silent
  WebGL renderer death that never dispatches `webglcontextlost`** (xterm 6.0.0 + addon-webgl 0.19).
- **Render watchdog** (`pane.ts`): every 2s, on a visible pane in a foreground tab, (a) poll the
  canvas context directly — `isContextLost()` catches resets that skipped the event; (b) if parsed
  writes run ≥3s ahead of the last `onRender` while output is flowing (<6s old), treat the renderer
  as wedged. Both funnel into the existing proven `recoverFromWebglLoss` DOM-renderer fallback.
  Guards: `document.hidden` (rAF throttling) and `offsetParent === null` (hidden panes legitimately
  skip renders) prevent false positives.
- **Cursor readout**: the status segment now shows `⌖ row:col` — a buffer-liveness signal. If it
  MOVES while the screen looks frozen, parsing is fine and the failure is pure rendering (watchdog
  territory); if it freezes too, the parser is wedged (different fix).
- **One-click forensics**: clicking ⇅ force-repaints the focused pane (fit + atlas rebuild + full
  refresh — unfreezes a wedged renderer if that's the failure, a live probe AND a workaround) and
  copies a diagnostic JSON to the clipboard: counters, cursor/buffer state, renderer state, and the
  **base64 tail of the last 16KB of raw received bytes** — the exact stream that produced the frozen
  screen, ready to be pasted for offline sequence analysis.
- Also: `router.focused` getter + boot seeding (mount focuses the restored pane before main.ts
  subscribes — the segment now shows from the first tick, not the first click).
- **Evidence**: build clean; 83/83 unit tests; Playwright 13/13 (segment shows `⇅ 0/0 ⌖ 0:0` at
  boot, click takes the copy path gracefully sans clipboard permission; all prior checks green).

## 2026-07-13 — ToDo drag → pointer-based (webview DnD dropped) · status-bar I/O counters
- **Report on 0.1.0-22**: ssh+vim still frozen (`:q⏎` shows no effect — though with a dead OUTPUT
  path vim exiting is also invisible, so this stays ambiguous), and ToDo→pane drag STILL dead in
  the app (browser-verified twice; `dragDropEnabled:false` is correctly placed per the Tauri 2
  schema). Conclusion: the webview's native HTML5-DnD pipeline itself is unreliable in the packaged
  app — stop depending on it.
- **ToDo drag rewritten pointer-based** (`sidebar.ts` `beginTodoDrag`, `workstation.ts`
  `dropTodoAt`/`highlightPaneAt`): pointerdown + 5px threshold (clicks stay clicks; checkbox/delete
  guarded) → cursor-following ghost chip + live pane highlight → release hit-tests
  `elementFromPoint → .pane` and types + pins exactly like the old drop handler. Window-bound
  listeners (the divider-drag lesson) so mid-drag re-renders can't kill the gesture. The per-pane
  HTML5 drop handlers and the MIME/encode/parse helpers are deleted (`todoDrag.ts` keeps only
  `insertTextForTodo`); zero webview-DnD dependency remains in the app.
- **Status-bar I/O counters** (`pane.ts` counters + `statusBar.ts` segment + `main.ts` 1s wiring):
  the focused pane now shows `⇅ typed→backend / backend→screen ⚠failed-writes`. This makes the
  vim-freeze class DIAGNOSABLE in the field: type into the frozen pane — if the left number grows,
  input is alive and the problem is output-side rendering; if it doesn't, input is dying app-side.
  (The write-failure notice from the previous round complements this.)
- **Evidence**: build clean; unit tests 83/83 (encode/parse tests removed with the code);
  **Playwright 11/11** — pointer drag pins the todo (chips 0→1), ghost + pane highlight live during
  the drag, ghost/body state cleaned after; all prior checks (divider, fonts, reorder, picker) green.
- **On-device gate**: next Windows build — ① ToDo drag must now work (it no longer touches the
  webview DnD path at all); ② in a frozen ssh+vim, read the `⇅` counter while typing and report
  which side moves — that single observation pins the remaining bug's layer.

## 2026-07-13 — Diagnosis round 2: SSH+vim input — Rust layer PROVEN good against a real sshd
- **Report**: "여전히 ssh에서 vim 입력이 안 됨; local WSL은 정상" — after the coalescing fix landed.
- **Decisive experiment**: stood up a REAL loopback sshd (non-root, ephemeral keys) and added
  `real_sshd_vim_input_round_trips` (`ssh/tests.rs`, `#[ignore]`, self-contained setup recipe in the
  doc comment) driving the EXACT production spawn shape (russh, `xterm-256color` + empty pty modes,
  `request_shell`, no tmux — confirmed: `persistent` defaults false and the frontend never sets it)
  against REAL vim: insert-mode typing → ESC → `:wq` → file content read back with computed markers
  (a first version matched the shell's echo of the typed command — markers must be computed, e.g.
  `$((1300+37))`, so only executed output can match). **PASS** — typed bytes incl. ESC reach raw-mode
  vim and the file writes. The Rust/russh input path is exonerated with direct evidence.
- **The WSL-vs-SSH asymmetry CONFIRMS the flood diagnosis** rather than refuting it: local panes
  coalesce at ConPTY + the 32KB `READ_BUF`; only the SSH path emitted per-packet IPC events. vim's
  redraw is the flood source; the shell isn't.
- **Build timeline**: the first Windows build containing the coalescing fix is the rolling `latest`
  **0.1.0-22** (published 2026-07-13 08:29 KST, run for `8f4c04e`). The re-test almost certainly ran
  on ≤0.1.0-21, which contains no vim fix. Action: install ≥0.1.0-22 and re-test.
- **Hardening while here** (`pane.ts` `writeBytes`): `invoke("write")` rejections were
  `void`-swallowed — dead input with zero evidence. Failures now surface via `showNotice`
  (guarded by a captured backend id so stale/reconnect rejections stay quiet).
- **If -22 still fails, the discriminator**: drag a pane divider (forces refit + full redraw +
  atlas rebuild) — if the vim screen catches up, the output path is wedging (renderer/parser);
  if typing `:q⏎` blindly exits vim, input was alive all along.
- **Evidence**: loopback test PASS; cargo 137/137 (+1 ignored diagnostic); npm build + 89/89.

## 2026-07-13 — Fix: SSH pane "froze" in vim — per-packet IPC flood on the SSH output path
- **Report**: ssh 접속 후 vim을 열면 먹통 — "키 입력이 전달이 안 되는 느낌".
- **Root cause** (`session/ssh_session.rs` `drive()`): every russh `ChannelMsg::Data` was forwarded
  as its OWN base64 IPC event. The local PTY path coalesces reads into 32KB batches
  (`local_session.rs` `READ_BUF`) — and the ssh module's own header comment claimed "coalesced" —
  but the SSH loop never did. A full-screen redraw (vim through the transparent-tmux wrapper)
  arrives as hundreds-to-thousands of tiny Data packets; each became a webview IPC message plus a
  `term.write()` call, starving the bridge/renderer. The pane LOOKS dead — including "keys do
  nothing" — because in raw-mode vim every visible reaction is remote-rendered output (unlike the
  shell prompt, whose echo is light), so a drowned output path reads as dead input.
- **Hypotheses cleared with evidence** (not the cause): russh 0.61.2 auto-replenishes the client
  receive window (`client/encrypted.rs:460-462` — flow-control stall ruled out); the write path is
  sound (`Vec<u8>` JSON array → `commands::write` → `channel.data`); the app's key handlers only
  `preventDefault` mapped Ctrl+Alt chords (`shortcuts.ts`); pty-req/resize are correct
  (`xterm-256color`, unconditional post-spawn resync `pane.ts:291-306`); the tmux wrapper is sane.
- **Fix**: micro-batching in `drive()` — on the first Data/ExtendedData, drain follow-up packets
  via `timeout(BATCH_QUIET=1ms, channel.wait())` up to `BATCH_MAX=32KB` (the local READ_BUF
  mirror), emit ONE Output event; non-data messages seen mid-drain are deferred and handled after
  the flush (ExitStatus records, Eof/Close break). `recv()` is cancel-safe, so an elapsed timeout
  loses nothing; stderr (ExtendedData) batches into the same buffer preserving order. Interactive
  echo latency cost: ≤~1ms; a redraw flood now costs ≤ ~1k events/s, each ≤32KB.
- **Evidence**: new in-process fixture test `session_output_flood_is_coalesced_and_intact` —
  200 tiny echoed packets must arrive complete AND in order with fewer than N/2 Output events
  (pre-fix the count was exactly N, one per packet). `cargo test` 137/137 green.
- **On-device gate**: 실 서버 SSH + vim 재현 확인은 이 환경에서 불가 — 사용자 확인 필요.

## 2026-07-13 — Feedback round: font picker · reorder → buttons · ToDo→pane drag restored
- **User feedback on the previous patch**: resize works; the bundled D2Coding isn't to their taste →
  wants a font CHOICE; and **in-app dragging regressed** — the ToDo→pane drag stopped working after
  project rows became draggable. Direction: reorder by buttons, restore the ToDo drag.
- **Reorder DnD rolled back → ⋯ menu buttons** (`sidebar.ts`, `styles.css`): all project-row DnD
  removed (draggable/5 handlers/MIME/drag state/markers). The ⋯ popover gains **Move up / Move down**
  (disabled at the edges; the menu stays open for repeated nudges), reusing the same pure
  `moveProject` + store path (tests kept). A comment in `renderProjectRow` records WHY rows must stay
  inert: with draggable rows the in-app (Tauri webview) drag path regressed; the ToDo→pane drag is
  deliberately the ONE drag source. Root cause in the webview is unconfirmed (browser DnD passed) —
  the fix removes the sole DnD change of that patch and restores the exact previously-working setup.
- **Terminal font picker** (`main.ts`, `pane.ts`, `workstation.ts`, `ipc.ts`, `catalogStore.ts`,
  `catalog/mod.rs`, `styles.css`): a toolbar `<select>` offering curated monospace families filtered
  by `document.fonts.check` (D2Coding always, as it's bundled) + **Custom…** prompt. Selection applies
  live to every pane — `pane.setFontFamily` PREPENDS the family to the default stack (fallbacks kept),
  re-measures + rebuilds the glyph atlas via `refit()`, and mirrors the stack as
  `data-terminal-font` (xterm draws on canvas, so it's otherwise uninspectable) — and persists
  app-wide as `catalog.terminal_font` (Rust `#[serde(default)] Option<String>`, legacy catalogs load;
  D2Coding = default stored as null). Restored on boot after mount.
- **Bug caught during the round**: the pure catalog transforms returned `{ projects }` literals,
  silently DROPPING catalog-level fields — a project add/move/delete would erase the saved font.
  All transforms now spread `...catalog`; regression test added.
- **Evidence**: build clean; TS unit tests 89/89 (incl. catalog-field preservation) + Rust
  `terminal_font` round-trip/legacy tests; **Playwright 9/9** — todo→pane drag pins again (chips 0→1), rows report
  `draggable=false`, Move up reorders + disables at the top, picker defaults to D2Coding, Menlo
  override lands as the FIRST family and reverts cleanly.

## 2026-07-10 — Four UX fixes: pane-resize bug · project reorder · project Edit · font smudging
- **Request**: (1) drag-reorder the Project list; (2) add a full "Edit" beyond rename/duplicate/delete;
  (3) panes couldn't be resized by dragging; (4) occasional smudged/blurry terminal glyphs.
- **(3) Divider drag was a real bug, root-caused** — `attachDividerDrag` bound `pointermove`/`pointerup`
  to the divider ELEMENT, but the first move's `relayout()` → `renderDividers()` removes/recreates every
  divider, killing the listeners after one tick (drag looked inert). Fix (`workstation.ts`): listeners on
  `window` (the file-panel resizer pattern) + `pointercancel`, and a `body.divider-dragging-{axis}` class
  pinning the resize cursor and disabling text selection mid-drag; `styles.css` adds `touch-action:none`
  and a ±2px `::after` grab extension. Fraction model/persistence were already correct and unchanged.
- **(4) Font smudging — closed all three known vectors** (`pane.ts`, `main.ts`, `styles.css`):
  bundled D2Coding regular+bold (OFL, `public/fonts/` + `@font-face`; was OS-install-dependent —
  a post-open fallback→D2Coding swap smudged glyphs); `fontsReadyGate()` in `main.ts` awaits the faces
  (2s-capped race, in parallel with catalog load) before the first `term.open()`; per-pane `watchDpr()`
  (re-armed `matchMedia` resolution listener) calls `refit()` → `clearTextureAtlas()` on display/zoom DPR
  changes. Existing WebGL-loss recovery + post-fit atlas rebuild untouched.
- **(1) Project reorder** — pure `moveProject(catalog,id,toIndex)` (final-index semantics, clamped) in
  `projectMutations.ts` + `CatalogStore.moveProject`; HTML5 DnD on project rows (`sidebar.ts`, custom MIME
  `application/x-mvp-project`, before/after by pointer half, `box-shadow` insertion markers). Order = the
  persisted `catalog.projects[]` array (also the launch-default project), so no backend change.
- **(2) Project Edit** — pure `editProject(project, edits)` preserves the workspace
  (id/kind/sessions/todos/pane_layout/focus) while retuning connection fields; "Edit…" in the ⋯ menu
  reopens the creation forms pre-filled (`existing` param): SSH form edits name/host/port/username/dir
  (blank credentials = keep the in-memory auth), local form adds a shell `<select>`. Applies via
  `store.mutateProject`; live panes are never torn down — new config reaches NEW panes through
  `spawnFor`'s live store lookup.
- **Evidence**: `npm run build` clean; `npm run test:unit` 88/88 (10 new for move/edit); **Playwright
  browser run 9/9** — divider drag `[40, 80] → 120px` deltas prove CONTINUOUS resize (the old bug died
  after tick 1), D2Coding `document.fonts.check` true, reorder `['Local','Second']→['Second','Local']`
  with markers cleared, Edit pre-fill + in-place save verified.

## 2026-07-10 — Feature: Files & Git panel "copy absolute path" (`y`)
- **Request**: it'd be useful to copy a path from the Files panel.
- **Decisions** (via `/plan`): copy the **absolute path only**, bound to **`y`** (vim yank; the key was
  free); write through the **Tauri `clipboard-manager` plugin** with a `navigator.clipboard` fallback for the
  plain-browser (`npm run dev`, no backend) mode.
- **What · why**:
  - `src/filepanel/filePanel.ts`: new `case "y"` in the root keydown switch → `copySelectedPath()`, which
    resolves the selected row's absolute path via `resolveRowPath()` — `joinPath(cwd, name)` for Files
    rows (file/dir), `resolveAgainstCwd(entry.path)` for Status rows (git gives repo-relative). Rows with no
    filesystem path (`..`, branch, commit, stash) are a graceful no-op logging `no path for this item`.
    Feedback reuses the existing footer command-log (`copied <path>` / `clipboard unavailable`); added a
    `HELP` entry and a footer-hint token — no new UI.
  - `src/ipc.ts`: new `clipboardWriteText(text): Promise<boolean>` — uses the plugin `writeText` when
    `isTauriAvailable()`, else `navigator.clipboard`, else returns false. Never throws (mirrors the existing
    backend-optional wrapper pattern), so callers surface the boolean as user feedback.
  - Plugin wiring: `@tauri-apps/plugin-clipboard-manager` (npm) + `tauri-plugin-clipboard-manager = "2"`
    (Cargo) + `.plugin(tauri_plugin_clipboard_manager::init())` (`lib.rs`) + `clipboard-manager:allow-write-text`
    (`capabilities/default.json`). First clipboard use in the app.
- **Evidence**: `npm run build` (tsc typecheck + vite) clean; `npm run test:unit` 78/78 green;
  `cd src-tauri && cargo check` exit 0 (`arboard` clipboard backend + the plugin compiled, `lib.rs`
  registration valid). Runtime clipboard write per transport is browser-verifiable for the fallback path;
  the plugin path is exercised in the packaged app.

## 2026-07-09 — CI: publish a rolling "latest" GitHub pre-release on every main push
- **Request**: the Windows build workflow already produced installers but only as a 14-day workflow
  artifact. Extend it so that after the build it also uploads the version to GitHub Releases.
- **Decisions** (via `/plan` interview): release on **every push to main**, version **auto-synced from
  config** (no manual editing), materialized as a **rolling `latest` pre-release** — one release+tag,
  overwritten each push, always the newest build.
- **What · why — `.github/workflows/build-windows.yml`**:
  - Added `permissions: contents: write` so the built-in `GITHUB_TOKEN` can create/replace the release+tag.
  - New **Compute rolling version** step: `VERSION=<base>-<run_number>` where `<base>` is read from
    `tauri.conf.json` and `<run_number>` is the monotonic `github.run_number` (e.g. `0.1.0-42`).
  - New **Sync version into config** step: patches `tauri.conf.json` + `package.json` to `$VERSION` on the
    runner (ephemeral, never committed) so the installer filenames carry the build version.
  - New **Publish rolling "latest" pre-release** step (`gh release delete latest --cleanup-tag` →
    `gh release create latest --prerelease --target $SHA <nsis exe> <msi>`); guarded by
    `if: github.ref == 'refs/heads/main'` so only main ever publishes (a `workflow_dispatch` run on main
    still publishes; the build always runs regardless).
  - Kept the existing 14-day artifact upload (per-run history) alongside the rolling release.
- **Why `-<run_number>` and not `-build.N`**: the Windows MSI (WiX) bundler accepts only a **single
  numeric** semver pre-release identifier (Tauri docs); `build.42` (non-numeric, two identifiers) would
  break the `.msi` build, so the build number is a bare numeric pre-release (`0.1.0-42`).
- **Evidence**: YAML parses; all `bash` blocks pass `bash -n`; version-patch dry-run against the real
  config files preserves all fields and yields a numeric-only-prerelease version. **Live run `29000625210`
  went green** and published the `latest` pre-release with both `Multi.Vibe.Pro_0.1.0-17_x64-setup.exe`
  and `..._en-US.msi` attached (the MSI proving the numeric-only prerelease version is WiX-valid).
- **Hardening (architect review, APPROVED-WITH-NITS)**: added a workflow-level `concurrency` group with
  `cancel-in-progress: true` so rapid successive pushes can't interleave the release delete/recreate and
  pin `latest` to a stale commit; added `git push origin :refs/tags/latest || true` before create so a
  cancelled run can't orphan the tag. Second run then also exercised the rolling-overwrite path.

## 2026-06-24 — Feature: lazygit-style Files & Git panel (multi-panel, keyboard-driven, full write actions)
- **Request**: checking git status / file tree / file content / diff in the old panel was slow and
  inconvenient (four tabs, one view at a time, all mouse-driven). Make it feel like **lazygit**, and (chosen
  scope) go all the way to **full lazygit**: staging/commit/discard, branches, stash, commit log, push/pull.
- **What · why**: the old tab panel forced a click-through round-trip for every check (Status tab → click file
  → Diff tab → back). The new panel is ONE keyboard-driven screen — a navigable LIST + a LIVE main view that
  updates as the selection moves (no tab switches) — across five sections (Status / Files / Branches /
  Commits / Stash, keys 1–5 / Tab).
- **How — backend (`src-tauri`)**:
  - `fsops/mod.rs`: new PURE `git -C <cwd> …` argv builders — `git_add_args` / `git_reset_args` (stage/unstage,
    path or `-A`), `git_checkout_path_args` + `git_clean_args` (discard), `git_commit_args`,
    `git_branch_list_args` (TAB-separated `--format`), `git_checkout_args` / `git_create_branch_args`,
    `git_stash_list/push/op_args`, `git_log_args` (0x1f-separated `--pretty`), `git_show_args`,
    `git_push/pull_args`; `git_diff_args` gained a `staged` flag (`--cached`). TAB / `%x1f` are used as field
    separators because both are illegal in a refname / one-line subject.
  - `remote/git.rs`: the SSH mirror — one `cd <cwd> && LANG=C git … 2>&1 | head -c <cap>` string per op via a
    `git_in` helper; EVERY user value (path/branch/message/rev) is `shell_single_quoted` (injection-safe).
  - `commands.rs`: 14 new `#[tauri::command]`s (`vcs_git_stage/unstage/discard/commit/branches/checkout/
    create_branch/stash_list/stash_push/stash_op/log/show/push/pull`) dispatching on the `FileTarget` exactly
    like the read commands (native argv → no shell; `wsl.exe --` argv; re-quoted SSH string) via a small
    `dispatch_git` helper; `vcs_git_diff` extended with `staged`. All registered in `lib.rs`.
  - New Rust unit tests for the argv shapes, the staged/pathspec ordering, and SSH single-quote injection
    safety of every mutating builder.
- **How — frontend (`src`)**:
  - `filepanel/gitStatus.ts`: each entry now exposes the porcelain X/Y columns + `staged` / `unstaged` booleans
    (a file can be both), so the panel groups changes like lazygit.
  - `filepanel/gitRefs.ts` (new): PURE `parseBranches` / `parseLog` / `parseStash` for the new listings
    (TAB / 0x1f / `stash@{N}:` formats); error/blank lines are skipped → empty list, never a throw.
  - `ipc.ts`: typed wrappers for every new command (graceful null without the Tauri runtime).
  - `filepanel/filePanel.ts`: rewritten as the lazygit panel — sections, a live main view (reuses the CM6
    diff/file editors), debounced selection→preview, and keybindings (j/k ↑↓ move · Tab/1-5 sections · ⏎
    open/checkout/apply · space stage · a stage-all · c commit · d discard/drop · o pop · b branch · s stash ·
    p/P pull/push · r refresh · / filter · ? help · Esc back). Keydown is bound to the panel ROOT (never
    `window`) so a focused terminal keeps every key; a footer command-log shows each git op's output. Panel is
    wider (460px default) and drag-resizable.
  - `styles.css`: new `.lg-*` styles for the sections / list / XY badge / main view / overlays / resizer.
- **Adversarial review**: a 4-lens review (shell-injection / git-semantics / frontend-logic / focus-keyboard)
  with each high finding independently verified. Real issues fixed: (1) flag-injection guard on
  checkout/create-branch — a ref/name starting with `-` is rejected (`reject_flaglike`); the SSH path was
  already single-quoted, and a `--` separator was NOT used because it would change `checkout <branch>` into
  the file-restore form; (2) the panel now loads status + the active section BEFORE the first render on a
  context change (no stale/empty flash); (3) Esc on an overlay restores keyboard focus to the panel (parity
  with the button paths); (4) filter Esc/Enter `stopPropagation`. Refuted (left as-is): the `` escape is
  correct; the `mainSeq` checks already guard stale async responses; `clampSelection` already bounds the
  selection. Known minor edge (graceful, documented): unstaging on an unborn branch surfaces git's "ambiguous
  argument 'HEAD'" in the command-log like any other folded git error.
- **Verification**: `cargo test` **135 passed / 0 failed / 0 warnings**, `npm run test:unit` **78 / 0**,
  `npm run build` (tsc strict + vite) clean. The LIVE per-transport git WRITE runtime (pwsh/WSL/SSH) remains
  the on-device Windows gate, as for every fsops op.

## 2026-06-24 — Change: dropped ToDos are now PINNED at the pane top (persistent) and cleared on done/delete
- **Request**: the dropped-ToDo badge faded after ~3s; instead, a dropped ToDo should stay pinned at the top
  of the pane (showing which ToDos run in that session), and a pin should disappear when the ToDo is marked
  done or deleted in the sidebar.
- **How**:
  - `src/term/pane.ts`: replaced the auto-fading `.pane-drop-badge` (and its timer) with a persistent
    pinned-ToDo strip — `pinnedTodos: Map<id,text>` + `pinTodo(id,text)` (re-drop reorders, no dup),
    `unpinTodo(id)`, and `renderPins()` (a `.pane-pins` strip of `.pane-pin-chip`, removed when empty).
    In-memory per live Pane (survives reconnect/project-switch, cleared on close); dispose clears it.
  - `src/workstation.ts`: the drop handler now `pinTodo`s instead of `flashDropped`; new public
    `unpinTodoEverywhere(todoId)` iterates all panes and unpins.
  - `src/ui/sidebar.ts`: `SidebarWorkstation` gains `unpinTodoEverywhere`; the ToDo checkbox (when newly
    completed) and the delete button call it, so the pin clears wherever the ToDo was dropped.
  - `src/styles.css`: `.pane-drop-badge` → `.pane-pins` (top strip, wrap, pointer-events:none, z-index below
    the close button) + `.pane-pin-chip`.
- **Verification**: tsc + vite build clean; npm 70 tests unaffected (pure `todoDrag` logic unchanged). The
  pin UI + done/delete-clears-pin are browser-verifiable (`npm run dev`); typed-text-into-a-live-session
  remains the Windows on-device gate.

## 2026-06-24 — Fix: ToDo drop did nothing on the real Windows app (Tauri swallowed HTML5 drag-drop)
- **Symptom (on-device)**: dragging a ToDo started fine (grab cursor) but dropping it on a pane never pasted.
- **Root cause**: Tauri registers a native OS drag-drop handler on the WebView2 window by default
  (`app.windows[].dragDropEnabled` defaults to `true`), which intercepts/swallows the webview's HTML5
  `dragover`/`drop` events — so our page-level drop listener never fired. Confirmed against the Tauri 2 docs:
  *"Disabling [dragDropEnabled] is required to use HTML5 drag and drop on the frontend on Windows."*
- **Fix**: set `"dragDropEnabled": false` on the window in `src-tauri/tauri.conf.json`. Safe here — the app
  has zero `tauri://drag-drop` / native file-drop listeners (grep-verified), so nothing else depended on it.
  No frontend code change needed (the capture-phase drop handlers were already correct; they just never
  received events).
- **Verification**: `tauri.conf.json` is well-formed and `dragDropEnabled` is a valid Tauri-2 key — validated
  at compile time via `tauri::generate_context!()` (cargo build green, schema would reject an unknown key).
  Live drop behavior is the on-device Windows retest.

## 2026-06-23 — Feature: drag a ToDo from the sidebar onto a pane (type-only) + a badge showing what was dropped
- **What · why**: ToDos could only be checked/deleted; there was no way to push one into a terminal. Now each
  sidebar ToDo row is draggable onto a pane, which types the ToDo's text at that pane's prompt and shows a small
  overlay naming it.
- **How**:
  - New pure `src/ui/todoDrag.ts` — `TODO_DND_MIME` + `encodeTodoDrag`/`parseTodoDrag` (custom MIME with a
    `text/plain` fallback, never throws) + `insertTextForTodo` (collapses newlines → guarantees the inserted
    text has NO `\n`, so a dropped ToDo is **typed, never executed** — the chosen type-only behavior).
  - `src/ui/sidebar.ts` `renderTodos`: `li.todo-row` is `draggable`; `dragstart` sets the custom MIME (`{id,text}`)
    + `text/plain`. Checkbox/delete clicks unaffected.
  - `src/term/pane.ts`: `insertText(text):boolean` (writes UTF-8 of `insertTextForTodo`, no newline; returns
    false when there is no live backend) + `flashDropped(text,sent)` (auto-fading `.pane-drop-badge` overlay,
    timer reset per drop, cleared in `dispose`).
  - `src/workstation.ts` `adoptPane`: capture-phase `dragenter/dragover/dragleave/drop` on the leaf `.pane` div.
    Drop targets THIS pane (closure-bound, not the focused one), then `pane.insertText` + `pane.flashDropped` +
    `router.focus`. Capture phase + `preventDefault` stops xterm's hidden `<textarea>` from swallowing the drop.
  - `src/styles.css`: `.todo-row` grab cursor, `.pane.drag-over` outline, `.pane-drop-badge` overlay.
- **Decision**: type-only (no auto-Enter) so a dropped ToDo can never auto-run a destructive command.
- **Verification (off-device)**: 7 new `tests/todoDrag.test.ts` (round-trip, malformed/fallback, no-newline) —
  **npm 70 tests / 0 failed**; `tsc` + `vite build` clean. DnD/badge/highlight are browser-verifiable
  (`npm run dev`); "typed text reaches a live session" is the Windows on-device gate.

## 2026-06-23 — Feature: Files & Git panel now works on PowerShell, WSL, and SSH (was SSH-only; file listing was missing)
- **Symptom**: the right "Files & Git" panel did nothing for PowerShell/WSL panes, and there was no
  directory/file listing anywhere. **Root cause**: the panel was built SSH-only — `src/main.ts`
  `resolveContext` hard-returned `null` for any non-ssh pane (`spawn.kind !== "ssh"`), and the three backend
  commands (`git_status`/`git_diff`/`read_remote_file`) only accepted `SshSpawnParams` and ran over
  `RemoteCommandRunner`/SFTP. No `list_dir` command or browser UI existed; the "File" tab only opened a
  hand-typed path.
- **What · why · how**:
  - **Transport-agnostic `FileTarget`** (`commands::FileTarget` ≙ `src/filepanel/target.ts`): `Local{cwd}` |
    `Wsl{cwd}` | `Ssh{ssh,cwd}`. Four unified commands dispatch on it — `fs_list_dir`, `fs_read_file`,
    `vcs_git_status`, `vcs_git_diff` — replacing the SSH-only trio (removed from `commands.rs` + `lib.rs`).
  - **New `src-tauri/src/fsops/`**: pure builders/parsers (`git -C <cwd>` argv, `ls -Ap1` argv + parser,
    dir-first entry sort, byte-cap/CR-strip) + `local` (native `std::fs` / `std::process::Command`) and `wsl`
    (`wsl.exe -- <prog>`, argv = injection-safe) runtime adapters. SSH arm reuses `remote::{git,
    command_runner,file_transfer}` verbatim (no behavior change to its command strings).
  - **In-panel Files browser** (new first tab): seeded at the pane's launch dir, click a folder to descend /
    file to open, with an Up button. Chosen over OSC 7 live-follow (no shell-prompt injection, works on every
    transport immediately). `git -C <cwd>` is used everywhere so no `cd &&` shell prefix is needed.
  - `resolveContext` now maps ssh / wsl (`shell==='wsl'`) / local-native and returns `null` only when there is
    no focused pane; empty-state copy updated.
- **Verification (off-device)**: 14 new Rust `fsops` tests (argv/`ls` parser/sort/cap, real-temp-dir
  `std::fs` list+read) — **cargo 121 tests green**; 8 new TS `target.ts` path-helper tests (POSIX/Windows
  join+parent round-trip) — **npm 63 tests green**; `tsc` + `vite build` clean. The pure logic is CI-tested
  cross-platform; **live pwsh/wsl/ssh runtime is an on-device Windows manual gate** (Architecture §4.12,
  tracked as the W9 on-device TODO).

## 2026-06-23 — Fix: project-switch pane overlap (stale arrangement.leafIds not resynced on switch-away)
- **Symptom**: switching projects garbled the screen — the PREVIOUS project's panes overlapped the new
  project's. **Root cause (empirically confirmed via Playwright before+after)**: in `src/workstation.ts`
  `switchToProject` step 2, the outgoing arrangement was snapshotted (`layout`/`focusedId`/`zoomedId`) but its
  cached `leafIds` was NOT resynced. `leafIds` is only recomputed for the INCOMING project (step 5) / at
  creation — never for a project while it's active. So when the user split / opened a pane (mutating
  `this.layout` but not the cached `leafIds`), the step-3 hide loop (`for id of outgoing.leafIds →
  display:none`) iterated the STALE set and missed the split-added panes; `relayout()` only ever shows the
  ACTIVE layout's tiles (never hides foreign leaves), so the missed panes stayed `display:block` and overlapped.
- **Fix** (1 statement): in step 2, after `outgoing.layout = this.layout`, add
  `outgoing.leafIds = new Set(leaves(this.layout))` so the hide loop covers ALL of the outgoing project's
  current leaves. View-identity preserved (hide via display:none, never dispose/recreate on switch). This also
  closes a latent `deleteProject` leak (it disposes `arr.leafIds`, which previously missed split-added panes).
- **Empirical proof (Playwright, off-device — this is a DOM/layout bug, reproducible in the browser)**: default
  'Local' → Split | + Split — (3 panes) → create+switch new project → BEFORE: 4 `.pane` divs, **3 visible**
  (overlap); AFTER: **1 visible** (only the new pane), the 3 'Local' panes all `display:none`. Round-trip:
  back to 'Local' → 3 panes re-shown (same live panes, no reconnect).
- **Architect THOROUGH review: APPROVED** (no P0/P1; resync correctly placed while `this.layout` is still the
  outgoing tree; provably sufficient — no remaining stale-`leafIds` read; zoom/re-click/mount/view-identity all
  verified). Deslop: file already clean (no edits).
- **Follow-up (deferred P2, tracked)**: `leafIds` is a redundant cache of `leaves(layout)` and was the source
  of this bug class. A future change could delete the field and derive `leaves(arr.layout)` on demand at the 2
  read sites (hide loop + deleteProject) to make the stale-cache failure mode structurally impossible — left as
  a separate reviewed change (the architect rejected the relayout-authoritative alternative as hot-path
  over-engineering).
- **Gates**: `npx tsc --noEmit` 0 · `npm run build` green · `npm run test:unit` 55/0 · cargo unaffected ·
  Playwright repro 3→1 + round-trip 1→3. (Live PTY/SSH survival across A→B→A is the on-device gate.)

## 2026-06-23 — Fix: bottom-row clip clearance + INSTANT WebGL-loss recovery (raw webglcontextlost)
- **Follow-up to the prior WebGL fix**: the user reported the bottom row was ~half CLIPPED, and that at the
  bottom row the INSTANT they press SPACE the screen freezes + goes black — i.e. the prior fix (which hooked
  only the addon's `onContextLoss`) didn't fully solve it. An architect reading the installed
  `@xterm/addon-webgl@0.19` confirmed `onContextLoss` fires **3 seconds** after the raw `webglcontextlost`
  canvas event — so an *instant* black bypasses it; the app never listened to the raw event. The architect
  also DISPROVED the naive clip-overflow theory (FitAddon floors rows, xterm floors device.cell.height → a
  fitted grid can't overflow); the clip is a Windows-only DPR/measurement artifact.
- **C1 — bottom clearance** (`src/styles.css`): `.pane .xterm { box-sizing: border-box; padding-bottom: 4px }`.
  FitAddon subtracts the `.xterm` ELEMENT's vertical padding from the available height, so
  `rows = floor((paneContentHeight - 4)/cellHeight)` → the last row always has ≥4px clearance and is never on
  the `overflow:hidden` clip boundary. (Padding MUST be on `.xterm`, not `.pane` — FitAddon reads `.pane`'s
  height, so `.pane` padding wouldn't change the row count.)
- **C2 — instant WebGL recovery** (`src/term/pane.ts`): a single idempotent `recoverFromWebglLoss(label)`
  (guard `if (this.closed || this.webglLost) return`) disposes the addon → xterm reinstalls the DOM renderer
  → refit + refresh. BOTH the addon `onContextLoss` (3s fallback) AND a NEW raw `webglcontextlost` canvas
  listener (attached one frame after open, recovery deferred another frame to avoid mid-event disposal) funnel
  through it — whichever fires FIRST (the raw event, instantly) recovers, closing the 3s gap. The `label`
  ('raw …' vs 'addon onContextLoss (3s)') is logged so the next on-device report is unambiguous. No re-acquire
  (permanent DOM renderer after a loss); texture-atlas guard + view-identity rule untouched.
- **Architect THOROUGH review: APPROVED** (no P0/P1; dispose-exactly-once verified; the refresh-after-dispose
  path traced safe against xterm 6.0.0 internals). Deslop applied the architect's P2: made the post-dispose
  safety EXPLICIT — `dispose()` now sets `this.closed = true` (it didn't before; `closed` was only a
  session-state flag) so the deferred `recoverFromWebglLoss`/`refit` reliably no-op after disposal instead of
  relying on undocumented xterm internals.
- **Gates**: `npx tsc --noEmit` 0 · `npm run build` green · `npm run test:unit` 55/0 · cargo unaffected ·
  Playwright smoke (app + pane render intact, no breakage). The actual clip-removal + instant-black recovery
  is the ON-DEVICE gate (WebView2, fractional DPR). If it recurs, the user should report which `console.warn`
  label fires in WebView2 devtools — 'raw webglcontextlost' confirms the GPU path (now recovered instantly);
  no label would point to a non-WebGL cause (render exception / compositor) for the next iteration.

## 2026-06-23 — Fix: terminal goes black + frozen when output reaches the bottom (WebGL context-loss repaint)
- **Symptom (Windows/WebView2)**: working down to the very bottom of the screen made the pane go
  pitch-black (#000, not the #1e1e1e terminal bg) and feel frozen. Root cause (tracer reading the actual
  installed `@xterm/addon-webgl@0.19.0` + xterm docs): the WebGL `onContextLoss` handler in
  `src/term/pane.ts` only called `webgl.dispose()`. `dispose()` reinstalls the built-in DOM renderer but
  NEVER repaints, so the canvas stayed a dead-black surface until an incidental resize/split happened to
  call `fit()`. "Reaching the bottom" = the heaviest full-viewport redraw = the most likely WebView2 GPU
  context-loss moment. (The status-bar-overlap hypothesis was disconfirmed by the CSS grid math.)
- **Fix** (`src/term/pane.ts`, frontend-only, no new dep — DOM is xterm's built-in fallback): store the
  WebGL addon in a field; on context loss → log, dispose, then force a repaint (`refit()` +
  `term.refresh(0, rows-1)`) so the DOM renderer paints the live buffer instead of black. Do NOT re-acquire
  WebGL (the same GPU pressure re-loses it → black/flicker loop; matches VS Code's precedent — permanent DOM
  renderer for that pane after a loss). Also added a `repaintAfterFit()` guard (`clearTextureAtlas()` while
  WebGL is live + `term.refresh`) called after every `fit()` (refit + ResizeObserver) to kill the separate
  texture-atlas-desync "black at the bottom after scroll/resize" artifact. `dispose()` now disposes the addon
  (null-guarded). View-identity rule + connect-time resize-resync untouched.
- **Architect THOROUGH review: APPROVED** (no P0/P1; double-dispose verified safe against xterm's actual
  AddonManager internals — manual dispose splices the addon out so `term.dispose()` won't re-dispose; the
  `clearTextureAtlas` guard, no re-entrancy, and the 0-size-container repaint fallback all verified). Deslop:
  file already clean; added a clarifying comment on the explicit repaint fallback.
- **Gates**: `npx tsc --noEmit` 0 · `npm run build` green · `npm run test:unit` 55/0 · cargo unaffected
  (no Rust change) · Playwright smoke (app + pane render normally). The actual WebView2 black-screen recovery
  is the on-device gate — a `console.warn("[pane …] WebGL context lost …")` was added so the user can confirm
  in WebView2 devtools whether a real context loss precedes any future black-out.

## 2026-06-23 — Fix: WSL working directory (`wsl.exe --cd`) + UI working-dir change reaches NEW sessions
- **G1 — WSL never cd'd to the working directory** (`src-tauri/src/session/{shell.rs,mod.rs,local_session.rs}`):
  the working dir was applied ONLY via the Windows process cwd (`CommandBuilder.cwd(dir)`), but `wsl.exe`
  IGNORES the process cwd — it starts in the Linux `$HOME` unless launched as `wsl.exe --cd <dir>`
  (PowerShell/pwsh/cmd DO honor the process cwd, so the bug was WSL-specific). Fix: `resolve_windows_shell`
  now takes the cwd and, for WSL with a non-empty dir, returns `program "wsl.exe"` + `args ["--cd", <dir>]`
  (the dir is passed VERBATIM as a single argv element via `CommandBuilder.arg` — portable-pty builds argv,
  not a shell line, so a dir with spaces/`;`/`$(...)` cannot inject); new `local_shell_choice(shell, cwd)`
  returns program+args; `local_session` launches the args and SKIPS the process cwd for WSL (a Linux path as
  a Windows process cwd would fail to spawn). +4 pure shell.rs tests (cd-arg / no-arg / literal-space /
  non-WSL-ignores-cwd).
- **G2 — a UI working-directory edit didn't reach NEW sessions** (`src/ui/sidebar.ts`, `src/main.ts`,
  `src/workstation.ts`): SSH cd'd correctly on first open but not after editing the dir. Three interacting
  causes fixed: (a) the WORKING DIRECTORY commit handler persisted but never `render()`ed, so the sidebar's
  project-row click closures kept a STALE project (old `root_directory`) → now it `render()`s after the
  mutate; (b) `spawnFor` read the captured (stale) param → now re-reads the LIVE project via
  `store.project(id) ?? project` for ALL fields, so even pre-render closures (switchToProject / delete
  fallbacks) get the fresh dir; (c) `makeSpawnConfig` was a bare `{kind:'local'}` (split / "New pane" ignored
  the project's dir AND kind) and split inherited the focused pane's FROZEN config → `makeSpawnConfig` is now
  PROJECT-AWARE (`Sidebar.spawnConfigFor(activeProjectId)`, late-bound; main.ts tracks the active project via
  `onActiveProjectChange`), and `split()` uses `spawn ?? makeSpawnConfig()` so a split opens in the project's
  CURRENT dir and keeps its connection kind (F2 intent preserved via the project-aware config).
- **Contract**: re-clicking the already-active project still only refocuses (never kills/respawns a running
  shell — can't retroactively cd a live shell); only NEW panes pick up the edited dir. SSH stays NON-persistent
  (architect-verified: no tmux re-attach today, so a fresh SSH spawn always bakes the new cwd — no tmux_id/
  persistent added, which would have reintroduced a `-A` re-attach hazard). SSH secrets remain in-memory only.
- **Architect THOROUGH review: APPROVED** (no P0/P1; WSL argv injection-safe; the late-bound makeSpawnConfig
  provably can't crash since `mount()` runs after the sidebar is assigned; all 8 correctness/security checks
  pass). **Deslop**: fixed two stale `local_shell_program` → `local_shell_choice` doc references.
- **Gates**: `cargo test` 107/0 (+4 WSL tests) · `npm run build` green · `npm run test:unit` 55/0 ·
  Playwright smoke: editing the working dir retains the value after commit+render and a split goes 1→2 panes
  (new pane built from the project-aware config). Live WSL/SSH cd behavior is the on-device gate (Windows).

## 2026-06-23 — Feature: project DELETE (Mac parity; was missing) + confirm + project-aware teardown
- **Project delete was NOT implemented** — the per-project "⋯" menu had only Rename/Duplicate, and there was
  no removeProject/teardown anywhere. Added a proper delete that mirrors the Mac app (Terminal_app
  ProjectListView.swift).
- **Pure + store layer** (`src/ui/projectMutations.ts`, `src/ui/catalogStore.ts`): pure
  `removeProject(catalog, id)` (filters, no mutation) + `CatalogStore.deleteProject(id)` (persists via
  save_catalog, fixes a dangling selection). Unit-tested.
- **Project-aware Workstation teardown** (`src/workstation.ts` `deleteProject(projectId, fallback)`): disposes
  EVERY pane the project owns — `pane.dispose()` already reaps the backend via `invoke("close")`, so no
  separate SSH reap — removing each leaf div, unregistering from the router, clearing zoom, and dropping the
  arrangement. Under Approach B even a hidden/non-active project's panes are live, so they're torn down too
  (no leaked tmux/PTY/DOM). **Deleting the ACTIVE project switches to the fallback project FIRST** (mounts a
  valid layout) THEN disposes the deleted panes (switch-first-then-dispose) — the survivor's panes are never
  touched (leaf ids are unique per arrangement → view-identity rule holds).
- **Last-project = Policy B** (architect-chosen over a nullable-empty-state): deleting the only project makes
  the sidebar create a fresh default local project (`freshLocalProject()`) and `switchToProject` it, so the
  app shows a clean local shell instead of an empty void and the non-null `layout` invariant is preserved.
- **Sidebar** (`src/ui/sidebar.ts`, `src/styles.css`): "Delete" item (danger-red) in the "⋯" menu, with a
  `window.confirm` matching the close-pane pattern. Wiring order: confirm → compute fallback from PRE-delete
  state → `workstation.deleteProject(id, fallback)` → `authByProject.delete(id)` (drop the in-memory SSH
  secret) → `store.deleteProject(id)` → (last project: create+switch fresh | else: re-select fallback) →
  render. Secrets never persist; a recreated project gets a fresh uuid so it can't inherit a stale secret.
- **Architect THOROUGH review: APPROVED** (no P0/P1; switch-first ordering, view-identity, backend-reap
  completeness, and in-memory secret cleanup all verified). **Deslop**: relocated the pure `freshLocalProject`
  out of workstation.ts into projectMutations.ts (delegating to `makeLocalProject` — kills a duplicated
  literal, fixes port 0→22) so the sidebar no longer imports a factory from the heavy workstation module.
- **Side fix**: `freshLocalProject` now carries `kind:"local"`, so the default project's status bar correctly
  reads "Local" (not "SSH").
- **Gates**: `npm run build` green · `npm run test:unit` 55/0 (+1 removeProject test) · `src-tauri` untouched
  (cargo 103/103) · Playwright screenshot confirms the ⋯ menu shows Rename/Duplicate/Delete. Live
  delete/reap/last-project recreation is the on-device gate (Windows).

## 2026-06-22 — Fix: project = saved sessions (restore on click) · split inherits project config · fullscreen clip + status bar
- **F1 — clicking a project RESTORES its saved sessions/layout, not a new session every time**
  (`src/workstation.ts`, `src/layout/paneLayout.ts`, `src/ui/{sidebar,projectMutations,catalogStore}.ts`,
  `src/main.ts`): the Workstation was single-layout — `openProject` only checked `focused_session_id`
  then fell back to `openSession()`, which APPENDED a brand-new pane every click. Made the Workstation
  **project-aware (Approach B — keep each project's panes mounted, swap which set is visible)**: new
  `switchToProject(project, spawnFor)` snapshots+persists the outgoing project, hides its tiles
  (`display:none`, **never disposed** → live local PTYs + SSH/tmux survive A→B→A, the view-identity
  rule), then mounts the target's saved `pane_layout` (or one fresh leaf if none) reusing already-mounted
  panes (no reconnect). Re-clicking the active project just refocuses (no duplicate pane). Restored/new
  panes spawn with the **project's** connection config (ssh kind+cwd(+auth) / local shell+cwd). Pure,
  unit-tested `arrangementForProject(project,newId)` decides the layout to mount. **Also collapsed the
  dual-catalog hazard**: `main.ts` no longer keeps a `currentCatalog`/`currentProject` mirror beside the
  sidebar's `CatalogStore` (they diverged → last-writer-wins dropped edits); ONE `CatalogStore` is now
  the single source of truth, and persistence routes through the pure `reconcileArrangementIntoProject`.
- **F2 — split inherits the focused pane's spawn config** (`src/workstation.ts` `split`): was
  `spawn ?? makeSpawnConfig()` (bare `{kind:'local'}` → Rust `default_shell()` → **always PowerShell** on
  Windows); now `spawn ?? this.panes.get(focused)?.config ?? makeSpawnConfig()` so an SSH split stays SSH
  in the same cwd and a local split keeps its chosen shell. Uses the existing `Pane.config`; no IPC/Rust change.
- **F3 — fullscreen bottom clipping fixed + bottom status bar** (`index.html`, `src/styles.css`,
  `src/ui/statusBar.ts` new, `src/main.ts`): `#shell` went from `grid-template-rows:100%` (single row,
  no footer → clipped) to `minmax(0,1fr) auto`; a full-width 24px status bar (toolbar styling) spans all
  columns showing **project · connection kind · pane count**, updated on project switch
  (`onActiveProjectChange`), focus change, and split/close. `textContent`-only (no XSS via user project
  names); `displayKind` mirrors the sidebar's local/ssh rule (a local project no longer mislabels "SSH").
- **Architect THOROUGH review: APPROVED** (no P0/P1; view-identity + zero-size-on-hide defended; dual-catalog
  fix deemed necessary for durability, not scope creep). **Deslop**: deleted now-dead `persistCatalog`
  (44 lines) + its orphaned imports; added the reconcile invariant comment.
- **Gates**: `npm run build` green · `npm run test:unit` 54/0 (+6 arrangement tests) · `src-tauri` untouched
  (cargo 103/103) · Playwright screenshot confirms the status bar pinned at the bottom, no clip, correct kind.
  Live session-restore / split-shell / fullscreen are the on-device gates (Windows).

## 2026-06-22 — UX: per-pane close X (no confirm) + project working-dir / rename / duplicate
- **Per-pane ✕ (no-confirm close)** (`src/workstation.ts`): the close path was refactored to one
  funnel `closePaneById(id, {confirm})`; the toolbar/chord "Close pane" passes `confirm:true`
  (unchanged), the new per-pane ✕ passes `confirm:false` → closes immediately. The ✕ is created
  ONCE on the stable leaf container in `adoptPane` (never recreated on relayout → live xterm
  untouched), `stopPropagation`s so it doesn't trip focus, and the last-pane guard + sibling
  survival are intact. (Explicit-close tmux reap unchanged — only the prompt is skipped.)
- **Working-directory edit** (`src/ui/sidebar.ts` `renderWorkingDir`, ≙ Mac WorkingDirectoryPanel):
  an editable field bound to the selected project's `root_directory`; blur/Enter commits via the
  pure `setWorkingDir` + persists. `spawnFor` now seeds NEW sessions with it — local `cwd`, and ssh
  top-level `cwd` (→ backend `SshConfig.root_directory`) via a `SpawnConfig & SshSpawnExtras`
  widening (pane.ts unedited).
- **Project rename** (pure `renameProject` — trim, empty=no-op) + **duplicate** (pure
  `duplicateProject` ≙ Mac ProjectDuplicator: new uuid, name "<name> copy", copies
  kind/host/port/username/root_directory/shell, EMPTY sessions/todos + null layout/focus; secrets
  don't travel — in-memory auth is keyed by id so the clone re-prompts). Surfaced via a per-project
  "⋯" menu (Rename / Duplicate).
- **Architect STANDARD review: APPROVED** (no defects; single-funnel close clean; spawn-wiring
  correct; pane.ts + src-tauri untouched). Live close/reap is the on-device gate.
- **Gates**: `npm run build` green · `npm run test:unit` 48/0 (+4 pure-helper tests) · `src-tauri`
  untouched (cargo 103 stands) · Playwright screenshot of the ✕ + working-dir field + ⋯ menu.

## 2026-06-22 — Fix: SSH shell typing/newline bug + sidebar rework (connection types, drop Sessions)
- **BUG — broken typing + weird newlines over SSH (root-caused + fixed)**: connect-time
  PTY-size desync. A pane's `.pane` container is `position:absolute` with NO size until
  `relayout()` runs, but `Pane` was constructed + `fit()`-ed on that zero-size container
  → xterm fell back to its 80×24 default → that wrong size was sent to `request_pty`, and
  the corrective resize was dropped (`onResize` is guarded on `backendId!==null`, which is
  null until `spawn()`'s await resolves, and `onResize` only fires on a size CHANGE). So the
  remote PTY stayed at the wrong cols → wrapping at the wrong column + cursor/echo desync.
  FIX (`src/term/pane.ts` spawn, after `backendId` is set): re-fit (container is now sized,
  since `relayout()` runs synchronously before the await resumes) + send an UNCONDITIONAL
  `resize`, so the remote PTY always matches the displayed terminal at connect time. Covers
  reconnect too (re-uses `spawn()`); pane view-identity preserved. (≙ the Mac app's P3 fix.)
- **Sidebar rework** (`src/ui/sidebar.ts` + `ipc.ts`/`projectMutations.ts`/`catalogStore.ts`/
  `styles.css`): removed the unnecessary SESSIONS section (a project IS its connection →
  selecting it opens/focuses its terminal directly). Replaced the bottom-anchored "New
  connection" with a prominent TOP **"+ New"** button → a connection-TYPE picker: **SSH /
  Local PowerShell / Local PowerShell 7 / Local WSL / Local Command Prompt**.
- **Local shell kinds** (`commands.rs` `SpawnConfig.shell` → `local_session.rs` →
  `session::local_shell_program` → `shell::parse_shell_kind`/`resolve_windows_shell`): Local
  WSL launches `wsl.exe`, Local PowerShell `powershell.exe`, pwsh `pwsh.exe`, cmd `%COMSPEC%`;
  absent/unknown → `default_shell()` (so non-Windows still uses `$SHELL`). The chosen kind is
  persisted on the local `Project` (`kind`/`shell`, serde-defaulted for old-catalog compat).
- **Note**: the TS `SpawnConfig` lives in the bug-fix-owned `pane.ts`, so the local `shell`
  field rides a `SpawnConfig & LocalSpawnExtras` intersection (in `ipc.ts`) without editing
  `pane.ts`; it spreads through to the Rust `SpawnConfig.shell`. SSH secrets stay in-memory only.
- **Architect THOROUGH review: APPROVED** (the typing fix's timing is correct; both transports
  covered; baseline intact). The LIVE SSH-typing retest + live ConPTY shell launch are the
  on-device gates (the user retests on Windows).
- **Gates**: `cargo test` 103/0 · `cargo build` 0 warnings · pure-Rust · `npm run build` green ·
  `npm run test:unit` 44/0 · Playwright screenshot of the new top "+ New" type picker.

## 2026-06-22 — W9: workstation UI chrome (left sidebar + pane toolbar + right file/git panel)
- **Why**: the Windows app previously rendered ONLY a bare pane-tiling area (single
  `#terminal` div) — no sidebar, no toolbar, no file panel — so it looked nothing like
  the Mac NavigationSplitView workstation. W0–W7 built the ENGINE; W9 builds the chrome.
- **Shell** (`index.html`/`main.ts`/`styles.css`): a 3-region CSS grid — LEFT `#sidebar` |
  CENTER (`#toolbar` + the existing `#terminal` tiling) | RIGHT collapsible `#file-panel`.
  The W7 tiling is unchanged inside CENTER (panes keyed by session id; re-layout/toggle
  never recreates a live pane → no reconnect).
- **Left sidebar** (`src/ui/{sidebar,catalogStore,projectMutations}.ts`): project list →
  per-project sessions + ToDos; "+ Local shell"; a "New connection" form (host/port/user/
  working-dir + auth password|key-PEM) that creates a project, persists via `save_catalog`,
  opens a `kind=ssh` session. SSH secrets stay IN-MEMORY only (never persisted).
- **Toolbar** (`src/ui/toolbar.ts`): visible Split │ / Split — / New / Close / Zoom / Files
  buttons driving the SAME `WorkstationCommands` the Ctrl+Alt chords use — fixes the
  keyboard-only discoverability of multi-pane.
- **Right file/git panel** (`src/filepanel/*`): Status/Diff/File tabs for the focused SSH
  session via `git_status`/`git_diff`/`read_remote_file`; CodeMirror 6 read-only viewer
  (over Monaco — avoids Vite worker-bundling breakage; grammars lazy-loaded); focus-tracked;
  degrades to an empty state for local/no-focus.
- **Graceful degradation**: every Tauri touchpoint guarded by `isTauriAvailable()`, so the
  full shell renders in a plain browser — Playwright-verified (sidebar+toolbar+panel, 0 errors).
- **P0 fix (architect-caught + re-approved)**: the W9-4 commands first took a single
  wrapper-struct arg, which Tauri binds as `{ params: {...} }` while the frontend sent
  `{ ssh, cwd }` top-level → live calls would have rejected at runtime. Fixed to NAMED args
  (`ssh`/`cwd`/`path`) matching the frontend + the `spawn`/`save_catalog` convention.
- **Deliberate non-goal**: multiple OS windows (single-window tiling stays). Editor is
  read-only; live remote git/SFTP is the on-device gate.
- **Gates**: `cargo test` 99/0 · `cargo build` 0 warnings · pure-Rust · `npm run build` green ·
  `npm run test:unit` 42/42 · Playwright screenshots `scratchpad/w9-shell.png` + `w9-filepanel.png`.

## 2026-06-22 — W9-3: workstation backend (catalog ToDos + git/file commands)
- **`model/mod.rs`**: new `ToDoItem { id: String, text: String, done: bool }`
  (serde) and `Project.todos: Vec<ToDoItem>` with `#[serde(default)]` so pre-W9
  catalogs (no `todos` key) still load as an empty list. Frontend persists ToDos
  via the existing `load_catalog`/`save_catalog` — no new command.
- **`catalog/mod.rs`**: extended the contract round-trip test to carry/assert
  `todos` (`{ id, text, done }` field names survive both ways); added a
  `pre_w9_catalog_without_todos_loads_with_empty_list` backward-compat test.
- **`remote/git.rs`** (NEW, PURE): `status_command(cwd)` →
  `cd '<cwd>' && LANG=C git --no-pager status --porcelain=v2 --branch | head -c 200000`;
  `diff_command(cwd, path?)` →
  `cd '<cwd>' && LANG=C git -c color.ui=false --no-pager diff [-- '<path>'] | head -c 200000`.
  PAGER-DEFEAT invariant (from the Mac `GitParsers`): git over a PTY must use
  `--no-pager` AND pipe through `head` (non-tty stdout) or it launches `less` and
  hangs/garbles. cwd/path single-quoted (`'\''` escaping) against injection. The
  command strings + quoting + cap are unit-tested (5 tests); the live exec is the
  on-device gate.
- **`remote/file_transfer.rs`**: added `read(path, max_bytes) -> Vec<u8>` — opens
  the SFTP subsystem on a throwaway pooled channel, `sftp.open(path)` (read-only),
  then `file.take(max_bytes).read_to_end(..)` so an oversized file is truncated to
  a bounded prefix rather than fully buffered. NOT a shell `cat` — russh-sftp.
- **`commands.rs`** + **`lib.rs`**: three new Tauri commands, registered in the
  invoke handler. `git_status({ ssh, cwd })` / `git_diff({ ssh, cwd, path? })` run
  the pure builders over the W6 `RemoteCommandRunner` (one-shot exec on the pool —
  NO persistent shell). `read_remote_file({ ssh, path })` reads via
  `RemoteFileTransfer::read` (512 KB cap) and returns UTF-8-lossy `String`. The
  `ssh` object reuses the `SshSpawnParams`/`SshAuth` shape
  (host/port/username/auth: password|key) — the SHARED IPC contract for the
  later frontend agent. A `resolve_auth` helper shares the PEM-import path.
- **Verify**: `cargo test` 99 passed / 0 failed (93 baseline + 6 new). `cargo build`
  0 warnings. `cargo tree` has no openssl-sys/aws-lc/libssh2-sys. Touched only
  `src-tauri/`; `npm run build` errors are entirely in the parallel agent's
  in-flight `src/` edits, unrelated to this backend work.

## 2026-06-22 — W6: tmux SFTP provisioner (Mac parity)
- **`remote/command_runner.rs`** (≙ Swift `RemoteCommandRunner`): one-shot exec
  over a THROWAWAY session channel on the shared W3 pool — `channel.exec` then
  collect `Data`+`ExtendedData` (PTY-merged stdout+stderr) to EOF/Close,
  CR-stripped. 20s wall-clock watchdog. No PTY, no shell, no interactive loop.
- **`remote/file_transfer.rs`** (≙ Swift `RemoteFileTransfer.sftpWriteFile`): SFTP
  write via `russh-sftp`. Opens the subsystem with
  `channel.request_subsystem(true, "sftp")` then `SftpSession::new(channel.into_stream())`,
  writes with `open_with_flags_and_attributes(CREATE|TRUNCATE|WRITE, perms=0o100755)`,
  `write_all` + `shutdown`, then a belt-and-suspenders `set_metadata` chmod (some
  servers apply open-time attrs through the umask).
- **`remote/reaper.rs`** (≙ Swift `SessionReaper`): `tmux kill-session` via
  `launcher::kill_command` over the command runner, in a detached `tokio::spawn` —
  best-effort, non-blocking, errors swallowed (a failed reap never breaks the UI
  close path). Wired into a new `reap_session` Tauri command (registered in
  `lib.rs`); no-op for local shells (the frontend doesn't call it for them).
- **`tmux/binary_catalog.rs`** (≙ Swift `TmuxBinaryCatalog`): loads
  `resources/tmux/tmux-manifest.json` + the bundled musl statics; `payload(host)`
  re-verifies the bundled bytes' SHA-256 against the manifest pin BEFORE they leave
  the device (corrupt bundle / git-lfs pointer → typed `CorruptPayload`). Tests
  read the real `src-tauri/resources/tmux/`; runtime resolves via Tauri's resource
  path. `should_offer_install` ports the honest absent+covered decision.
- **`tmux/provisioner.rs`** (≙ Swift `TmuxProvisioner`): `uname -sm` parse
  (Linux x86_64/aarch64 covered; Darwin parses-but-uncovered → honest "persistence
  unavailable"; unknown OS/arch → None). Provision = `mkdir -p` → SFTP write
  (0755) → **DUAL-HASH GATE**: re-hash on the remote (`sha256sum || shasum -a 256`;
  the pin is NEVER in the command — a PTY echo would false-match — guarded by a
  test asserting `parse_sha256(command) == None`), remove-on-mismatch, then a
  STRICT `tmux -V` gate (`prints_tmux_version` requires a `tmux <ver>` line, so the
  "…/tmux: cannot execute binary file" error path does NOT false-pass). The
  provisioned path `$HOME/.local/terminalapp/bin/tmux` already matches
  `launcher`'s fallback chain.
- **`tauri.conf.json`**: `bundle.resources` ships the two binaries + manifest.
- **Tests (hermetic, macOS)**: 18 new pure-logic tests — uname covered/uncovered
  table, all provisioner command strings, the no-pin-in-hash-command safety
  property, the kill-session command, the strict `-V` gate, sha256-from-PTY-noise,
  and **the asset-integrity test** (`bundled_binaries_match_manifest_pins`:
  computes sha2 over the real `resources/tmux/` files, asserts == the manifest
  pins — proves the shipped bytes are exactly the pinned ones).
- **DEFERRED to the on-device Windows gate (manual)**: a LIVE SFTP upload to a real
  tmux-less Linux remote (verify upload + remote re-hash + `-V`). An in-process
  `russh-sftp` round-trip in the test fixture was assessed and SKIPPED — the
  server side needs a ~200-line stateful SFTP protocol handler wired into the
  fixture's subsystem request; that balloons test-only machinery for little added
  confidence over the pure tests, so per the W6 plan it rides the on-device gate.
- **Gates**: `cargo test` **93 passed / 0 failed** (75 baseline + 18 W6) · `cargo build`
  **0 warnings** · `cargo tree` clean (no openssl-sys/aws-lc-sys/libssh2-sys; ring +
  russh-sftp present) · `npm run build` green · `npm run test:unit` **20/20** (src/
  untouched).

## 2026-06-22 — W2: local Windows shell hardening (pure-logic slice)
- **`session/shell.rs`** (new, fully unit-tested on macOS): `resolve_windows_shell`
  (pwsh.exe → powershell.exe → %COMSPEC%/cmd.exe; WSL opt-in only, never auto),
  `conpty_available(build)` (Win10 1809 / build ≥ 17763 gate), the
  `essential_windows_env_keys` policy (SystemRoot/COMSPEC/PATH/USERPROFILE/TEMP —
  guards a future strip regression; PowerShell without SystemRoot fails 0x8009001d),
  and `exe_on_path` (OS-agnostic PATH probe). 9 new tests.
- **`default_shell()`** now routes the Windows path through the resolver via a
  runtime `cfg!(windows)` branch (NOT `#[cfg]`), so the Windows selection logic is
  built from OS-agnostic helpers and **type-checked on macOS** even though a
  Windows cross-build is blocked here. `LocalSession` env passthrough already
  preserves the full parent env (W0); the policy list now documents the invariant.
- **FINDING:** a Windows cross-check from macOS is blocked — `ring` compiles C
  (curve25519.c via cc-rs) needing the MSVC/Windows headers, so
  `cargo check --target x86_64-pc-windows-msvc` can't type-check here. (On a real
  Windows/MSVC box ring builds fine — the no-OpenSSL/libssh2 claim holds.)
- **On-device manual gates (not CI here):** the LIVE ConPTY runtime — actual
  pwsh/cmd spawn, `ResizePseudoConsole` repaint quirk, slave-then-master teardown —
  AND the OS-build-number retrieval feeding `conpty_available` (Windows-only
  RtlGetVersion FFI) are deferred to a Windows build/CI rather than shipped as
  unverifiable FFI. The gate's decision logic ships + is tested.
- **Gates**: `cargo test` (50 baseline + 9 new) green · `cargo build` 0 warnings ·
  `npm run build` unaffected (no frontend change).

## 2026-06-22 — W1: a real SSH terminal (russh connect + TOFU + auth + key import)
- **SSH engine** (`ssh/`): `handler.rs` implements russh `client::Handler::check_server_key`
  delegating to the ported `hostkey::HostKeyVerifier` against the shared
  `KnownHostsStore` — host-key mismatch HARD-fails the connect (records nothing).
  Fingerprint = `base64(SHA-256(PublicKey::to_bytes()))`, key type = `algorithm().as_str()`.
  `auth.rs` is the typed auth ladder (publickey via `authenticate_publickey` +
  `PrivateKeyWithHashAlg`, password, multi-round keyboard-interactive — no panic
  on rejection). `connection.rs` builds `client::Config` with
  `keepalive_interval: 15s`, connects, runs auth, returns the live `Handle`.
- **SSH session** (`session/ssh_session.rs`): `SshSession` impls the new async
  `Session` trait; ONE owning tokio task drives the russh channel (pty + shell,
  or exec a launch command) and `select!`s between inbound `Cmd`s (write/resize/
  close over a bounded mpsc — no shared mutable `Handle`) and outbound `ChannelMsg`,
  streaming coalesced base64 → `SessionEvent::Output` (same sink as the local PTY).
- **Transport seam unified**: `Session` is now an object-safe async trait; both
  `LocalSession` (delegates to its sync inherent methods — local path unchanged)
  and `SshSession` implement it. `AppState` holds `Arc<dyn Session + Send + Sync>`
  and a shared `Arc<Mutex<KnownHostsStore>>` (`<config_dir>/TerminalApp/known_hosts.json`).
- **`spawn` dispatch**: `commands::SpawnConfig` gains `kind` (local|ssh, default
  local) + ssh params (host/port/username/auth: password|key) + `launch_command`.
- **Key import** (`secrets/key_store.rs`): parse/decrypt an OpenSSH private key
  (incl. passphrase-encrypted) into the russh-native `PrivateKey` for publickey auth.
- **In-process russh test fixture** (`ssh/test_fixture.rs`, modeled on the russh
  `echoserver.rs`): ephemeral 127.0.0.1:0, generated host key, authorizes one key
  + one password (+ keyboard-interactive), pty/shell/exec echo. Hermetic — no
  external sshd, no network beyond loopback, temp `KnownHostsStore`.
- **Tests** (13 new, **50 total green**, 37 baseline preserved): TOFU
  first-use/same-key-reconnect/changed-key-HARD-reject; auth publickey/password/
  keyboard-interactive succeed + unauthorized-key/wrong-password fail cleanly;
  exec marker round-trips through the event sink; interactive echo + resize +
  idempotent close; OpenSSH ed25519 import (plain + passphrase).
- **Dependency note**: bumped `rand 0.9 → 0.10` so `rand::rng()` (`ThreadRng`)
  satisfies ssh-key's rand_core-0.10 `CryptoRng` bound for `PrivateKey::random`
  (russh itself pins rand 0.10). `rand 0.10` moved sampling helpers to `RngExt`
  (updated `tmux/launcher.rs`). Added `bytes` dev-dep for the fixture's
  unambiguous `Session::data` calls.
- **Gates**: `cargo test` 50 passed / 0 failed · `cargo build` 0 warnings ·
  `npm run build` green · `cargo tree` has no openssl-sys / aws-lc-sys / libssh2-sys.
- **Manual gate (not CI):** keepalive AC5 — a killed-mid-session TCP connection
  surfacing `Closed{error}` within `keepalive_interval` — is an on-device/manual
  verification item; the hermetic in-process fixture doesn't simulate a dead socket.

## 2026-06-22 — Bootstrap (W0 foundation)
- **Scaffolded** the Windows app as an independent Tauri 2 (Rust + xterm.js,
  Vanilla-TS + Vite) repo, per `docs/windows-port-plan.md`. Separate from the
  Mac/iOS repo (design reuse only).
- **Dependency set** resolved + compiled: `russh` (`default-features=false,
  features=["ring"]` — pure-Rust, no OpenSSL/libssh2/NASM on Windows MSVC),
  `portable-pty`, `russh-sftp`, `tokio`, `serde`, `uuid`, `rand`, `base64`,
  `sha2`, `dirs`, `anyhow`, `async-trait`. (keyring deferred to W1 — its v4
  platform-feature flags are selected per-target then.)
- **Rust core skeleton**: the `Session` seam (`session/`), `AppState` registry
  (`state.rs`, AtomicU32 ids), the IPC command surface (`commands.rs`:
  spawn/write/resize/close), and W1/W6 stubs (`ssh/`, `remote/`, `secrets/`).
- **Local-shell terminal data path** works end-to-end: `LocalSession`
  (`portable-pty`) streams coalesced base64 batches over a per-session
  `tauri::ipc::Channel` to an xterm.js pane (`src/term/pane.ts`, WebGL + DOM
  fallback, `onData`/`onBinary`/`onResize` wired). Drop-slave-then-master + kill
  teardown ordering applied.
- **Ported pure logic with tests** (from the Mac Swift sources, 1:1 where pure):
  - `model/pane_layout.rs` — the `PaneLayout` split-tree algebra (splitting/
    removing/updating_fraction/tiles/neighbor/reconciled) + serde.
  - `tmux/launcher.rs` — transparent-tmux command builders (`persistent_command`/
    `kill_command`/`size_probe_command`/`cd_prefix`) **byte-exact** to the Swift,
    plus `tmux_name_slug`/`make_tmux_id`.
  - `hostkey/{known_hosts,verifier}.rs` — host-key Trust-On-First-Use + hard
    MITM block.
- **Evidence:** `cargo test` → **37 passed, 0 failed** (incl. a headless
  `portable-pty` echo test proving the PTY read/write loop). `npm run build`
  (`tsc && vite build`) → clean (`dist/` produced, xterm bundle). Verified on
  macOS; Windows-only paths (ConPTY runtime, signing) are gated behind `cfg` /
  deferred to W2/W8.
- Pushed to `git@github.com:kimysub/Multi_Vibe_Pro.git`.
