# Round 2 재검증 — 커밋 c010e08 기준

**검증자:** 실행 세션(단일). 이전 라운드의 5개 독립 리뷰 레인을 서브에이전트로 재실행하려 했으나
첫 레인이 adapter_eof로 중단되어(이전 세션과 동일한 증상) 위임을 포기하고 직접 재검증했다.
따라서 이것은 **독립 리뷰가 아니라 실행자 자체 검증**이다. 진정한 독립 리뷰는 여전히 미실행이다.

**검증 대상 SHA:** `c010e08e7d2f6811d6c86aef67b03c77ecfe45f1`
**round 1 기준 SHA:** `73d357f7f8b51a0946130c3545c334f18e07015f` (커밋 전 더티 트리)

## round 1 블로커 재검증

### code-quality 블로커 2 — 프로젝트 삭제 시 실패 유실 (해결됨, 코드+테스트 확인)

round 1은 `src/workstation.ts`가 `void pane.dispose({reap:true})`로 실패를 관측하지 않는다고 지적했다.
현재 `deleteProject`는 각 페인에 `pane.close({ reap: true })`를 호출해 `Promise.allSettled`로 모으고,
거부된 결과가 있으면 그 에러를 다시 throw한다. 호출자인 `Sidebar.confirmDelete`는 이를 catch해
`projectDeleteErrors`에 기록하고 "Retry delete" 타일을 렌더한다. 현재 남아 있는 `void pane.dispose()`는
`src/workstation.ts:1071` 하나뿐이며, 이는 종료(quit) 경로의 detach로 `reap` 없이 호출된다.
즉 지적된 삭제 경로가 아니다.

브라우저 검증: `tests/ui/project-delete.spec.ts` 3건이 chromium/webkit 양쪽에서 통과한다
("retains the exact project on reap failure and retries the observed operation" 포함).

### code-quality 블로커 1 — SSH close 재시도 (코드상 수정됨, 실행 미검증)

round 1은 owner 태스크가 close 실패 시 종료하며 터미널 에러를 영구 저장해, 재시도가 항상 같은
과거 에러만 돌려준다고 지적했다. 현재 `src-tauri/src/session/ssh_session.rs`의 owner 루프는
`Cmd::Close` 실패 시 `reply.send(Err(...))`만 하고 `break`하지 않아 루프가 살아남는다. 따라서
다음 `close()`는 새 `Cmd::Close`를 보내 새로운 시도를 수행한다. `close_attempt`는 owner가 이미
터미널 결과를 가진 경우에만 그 결과를 반환한다.

`src-tauri/src/session/ssh_close_tests.rs`의
`close_failure_is_shared_then_retry_starts_a_new_owner_operation`이 정확히 이 계약을 주장한다.
**그러나 이 머신에 Rust/cargo/MSVC/Windows SDK가 없어 한 번도 실행된 적이 없다.**
코드 읽기로 확인한 사실이며, 실행으로 검증된 사실이 아니다.

### security S1 — known_hosts 실제 사용자 경로 (해결됨, 코드 확인)

round 1은 카탈로그만 환경변수로 격리되고 호스트키 저장소는 실제
`dirs::config_dir()/TerminalApp/known_hosts.json`을 그대로 연다고 지적했다.
현재 `src-tauri/src/state.rs`의 `known_hosts_path`는 `MULTI_VIBE_PRO_KNOWN_HOSTS_PATH`
오버라이드를 읽는다. 두 네이티브 체크리스트
(`tests/manual/windows-ui-regression/README.md`, `tests/manual/macos-ui-regression/README.md`)도
일회용 프로파일에 카탈로그와 호스트키 경로를 함께 설정하고 정리 단계에서 해제한다.
Rust 테스트 미실행이므로 런타임 동작은 미검증이다.

### code-quality 블로커 3 — 증거/매니페스트 드리프트 (해결됨)

round 1 시점에는 커밋이 없어 더티 트리가 구현 증거였다. 현재 구현은 커밋됐고 이 문서는
정확한 SHA `c010e08`에 바인딩된다.

## 이번 커밋(c010e08) 신규 변경의 회귀 검증

`src/ui/dialog.ts`의 mousedown `preventDefault`와 `src/ui/sidebar.ts`의 id 기반 포커스 복원이
정상 상호작용을 깨지 않는지 임시 스펙으로 직접 확인했다(확인 후 스펙 삭제, 커밋하지 않음):

- prompt 다이얼로그 입력 클릭 포커스, 타이핑, 전체 텍스트 선택 정상 (chromium+webkit)
- `CSS.escape`가 두 엔진 모두에 존재
- Rename 확정 후 새 이름의 트리거로 포커스 이동
- Delete 취소 후 트리거 포커스 복원 + `aria-expanded="false"`

전체 스위트: Playwright 86/86 (chromium+webkit), 유닛 189/189, `npm run build` exit 0.

## 미실행으로 남은 것

- 진정한 독립 리뷰 5개 레인 (서브에이전트 인프라 장애)
- Rust `cargo test` / `cargo build` — 툴체인 부재
- Windows 네이티브 (WebView2/ConPTY/SSH/DPI/IME)
- macOS 네이티브 (WKWebView/PTY/Retina/IME/VoiceOver) — Mac 부재

`.github/workflows/ui-compatibility.yml`이 windows-latest/macos-latest에서 unit/Rust/build/브라우저를
돌리므로 push 시 Rust와 macOS 경로가 CI에서 처음 실행된다. push는 승인되지 않았다.
