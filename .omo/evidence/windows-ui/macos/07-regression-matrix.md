# Task 7 macOS regression matrix

Status: native macOS environment unavailable. Missing rows are explicitly `UNEXECUTED`.

| Axis | Status | Notes |
| --- | --- | --- |
| Playwright WebKit browser suite | UNEXECUTED | installed locally on Windows; final two-browser suite waits for stable integration and is not WKWebView evidence |
| macOS unit/frontend/Rust build | UNEXECUTED | no Mac runner in this session; CI workflow prepared but not observed |
| WKWebView `.app` | UNEXECUTED | no Mac environment |
| zsh/bash Unix PTY and owned PID close | UNEXECUTED | no Mac environment |
| SSH/tmux detach/reap | UNEXECUTED | no approved test host/credentials |
| Retina/external display/full screen | UNEXECUTED | no Mac environment |
| Cmd/Option/Ctrl/Dead key and real Korean IME | UNEXECUTED | browser synthetic events cannot substitute |
| VoiceOver/focus | UNEXECUTED | no Mac environment |
| package targets and existing Intel support | UNEXECUTED | workflow does not change support targets; native artifacts not produced |

Procedure and required metadata are in `tests/manual/macos-ui-regression/README.md`.

