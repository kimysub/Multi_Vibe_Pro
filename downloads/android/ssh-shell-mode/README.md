# 기본 SSH 셸 지원 APK

[ARM64 Release APK 다운로드](MultiVibePro-ssh-shell-arm64-release.apk?raw=true)

Windows OpenSSH와 Git Bash의 PTY+exec 호환성 문제를 피할 수 있도록 연결별 `SSH session` 설정을 추가한 빌드입니다. `기본 SSH 셸`은 SSH shell 요청을 사용하고, 기존 `tmux 세션 유지`도 선택할 수 있습니다.

`0.1.0-ssh-shell.2`는 이전 `.1` APK의 실행 직후 종료 오류를 수정합니다. 릴리스 빌드에 Tauri의 JNI 보존 규칙이 빠져 `getPluginManager`가 제거되는 문제였습니다. Android 연결 설정은 앱 전용 저장 폴더에 기록하도록 수정했으며, 읽을 수 있는 이전 카탈로그가 있으면 원본을 남기고 복사합니다. 이전 버전에서 디스크에 저장하지 못한 설정은 복구할 수 없어 다시 입력해야 합니다.

## 설치와 연결

1. APK 파일을 휴대폰에서 다운로드해 기존 앱을 삭제하지 않고 업데이트 설치합니다.
2. 기존 연결의 `⋯ → Edit…`에서 `SSH session → 기본 SSH 셸`을 선택합니다. Host, Port, Username, Auth는 본인의 SSH 서버 설정을 사용합니다.
3. 필요한 비밀번호를 입력하고 `Save`를 누른 다음 `New pane`을 엽니다. 편집 전에 만들어진 pane은 기존 모드를 유지합니다.
4. 터미널에서 `echo MVP_MOBILE_OK`를 입력해 출력과 프롬프트 복귀를 확인합니다.

일반 셸은 서버 홈에서 시작하며 연결이 끝나면 작업을 복원하지 않습니다. Working dir은 이 모드에서 파일 패널 경로에만 적용됩니다. 연결 설정과 pane 배치는 보존되지만 비밀번호는 기존 정책대로 저장하지 않습니다.

## 빌드 정보

| 항목 | 값 |
|---|---|
| 앱 ID | `com.youngkim.multivibepro` |
| 버전 | `0.1.0-ssh-shell.2` / versionCode `1002` |
| 아키텍처 | ARM64 (`arm64-v8a`) |
| 최소 Android | API 24 |
| 빌드 | 서명된 Release, `tauri/custom-protocol` 활성화 |
| 기준 커밋 | `2da684806530bab7b742dd6a53d45691cb489251` |
| 크기 | 26,968,752 bytes |
| APK SHA256 | `3ccbe2db95c88d146d2d6f6f442a0821a8e591b25234f2445031b827a2d045ff` |
| 서명 인증서 SHA256 | `b88312b39079365ca4c401c940a82ea0a727c9f595b48d6da6e4b003568bba38` |

기존에 보관된 0.1.0 ARM64 릴리스 두 개와 같은 서명입니다. 같은 서명의 설치본은 업데이트로 데이터를 유지할 수 있습니다. 휴대폰 설치본의 서명은 직접 확인하지 못했으므로, 서명 불일치 오류가 나오면 데이터 보존을 위해 기존 앱을 삭제하지 마세요.

## 검증 범위

- TypeScript 검사, 프런트엔드 빌드, 단위 테스트 통과.
- 관련 Rust 테스트 40개 통과, 기존 실제 sshd 수동 테스트 1개 ignored.
- 한 SSH 연결에서 일반 셸 pane 두 개의 독립 입출력, resize 호출, 한 pane 종료 후 다른 pane 유지 확인.
- 설정 직렬화, 구버전 설정의 tmux 기본값, 일반 셸의 tmux 정리 명령 차단 확인.
- APK 서명 검증 통과. 패키지의 프런트엔드 12개 파일이 최종 빌드와 일치.
- `.2` APK: Android 14 임시 에뮬레이터에서 ARM64 번역 실행, 시작 화면 및 SSH 설정 선택, 반복 cold start 통과. `.1`에서 재현한 `NoSuchMethodError`가 해소됨.
- Android 저장 경로 수정 후 카탈로그 관련 Rust 테스트 19개 통과. 실제 UI에서 저장한 ToDo와 GPU 설정이 삭제 없는 APK 재설치 및 cold start 후 유지되는 것을 확인.
- 실제 휴대폰 설치 및 Windows 서버 접속은 최종 사용자 확인이 필요합니다.

## 재빌드

`scripts/build-android-release.sh`는 WRY 및 Tauri의 Android 생성 환경을 설정합니다. 생성 파일이 없으면 Tauri 빌드 캐시를 갱신해 Kotlin 코드와 `proguard-tauri.pro`를 함께 만들며, JNI 보존 규칙이 없으면 패키징을 중단합니다. JDK 17, Android SDK/NDK, 기존 서명 설정을 준비한 뒤 실행합니다. 서명 비밀값은 저장소에 포함하지 않습니다.
