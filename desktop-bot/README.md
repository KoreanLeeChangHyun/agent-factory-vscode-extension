# Agent Factory 데스크톱 봇

Agent Factory 채팅의 Factory Bot을 채팅창 밖 데스크톱에 띄우는 보조 앱입니다. 프로젝트·채팅·VS Code 창·모니터가 몇 개이든 사용자 데스크톱 전체에 봇 하나만 표시합니다.

## 동작 방식

- **실행 위치**: VS Code 화면이 보이는 사용자 PC에서 실행합니다. Remote-SSH·WSL·Dev Container처럼 확장 호스트가 원격에 있어도 채팅 화면(웹뷰)은 사용자 PC에서 실행되므로, 채팅이 `127.0.0.1:47631`의 이 앱에 직접 연결됩니다. 원격 서버의 확장은 이 앱을 실행하지 않습니다.
- **봇 하나**: Electron의 단일 인스턴스 잠금으로 같은 사용자 데스크톱에서 앱이 두 번 실행되지 않습니다. 다시 실행하면 기존 봇이 다시 표시됩니다.
- **채팅 내부 봇**: 데스크톱 봇에 연결된 채팅은 채팅 안의 봇을 숨깁니다. 연결이 끊기면 채팅 안의 봇이 돌아옵니다.
- **상태 표시**: 연결된 모든 채팅 중 가장 급한 상태를 표시합니다. 우선순위는 확인 요청 → 확인 필요 → 작업 중 → 완료 → 대기입니다. 완료 표시는 해당 채팅을 보거나 봇으로 열 때까지 유지되며, 최대 10분 후 사라집니다.
- **보안 범위**: 루프백 주소에서만 수신하고 VS Code 웹뷰 출처(`vscode-webview://`)와 전용 하위 프로토콜만 받습니다. 메시지는 상태 보고·표시·숨기기만 허용하며 명령 실행 기능은 없습니다. 채팅을 앞으로 가져올 때는 해당 채팅이 만든 이 확장의 VS Code 콜백 URI(`vscode://agent-factory.agent-factory-main-chat/desktop-bot/open`)만 엽니다.

## 조작

| 동작 | 방법 |
|---|---|
| 이동 | 봇을 끌어서 놓기. 위치는 저장되며, 모니터가 빠지면 주 모니터 안으로 옮깁니다. |
| 채팅 열기 | 봇 클릭 또는 포커스 후 Enter. 가장 급한 채팅을 그 VS Code 창에서 엽니다. |
| 채팅 선택·숨기기·종료 | 봇을 오른쪽 클릭해 메뉴를 엽니다. |
| 다시 표시 | 트레이 아이콘 메뉴, 앱 재실행, 또는 VS Code 명령 `Agent Factory: Show Desktop Bot` |

## 설치와 실행

Node.js 18 이상이 필요합니다. 이 디렉터리는 `templates/chat.html`과 `static/css/`의 봇 그림·스타일을 그대로 읽으므로, 익스텐션 저장소 안의 위치를 유지해야 합니다.

```sh
cd extension/desktop-bot
npm install
npm start
```

- 로그인 자동 시작은 등록하지 않습니다. 필요할 때 직접 실행합니다.
- 로컬 VS Code(원격 아님)에서 개발 호스트로 이 저장소를 연 경우, `npm install` 후 `Agent Factory: Show Desktop Bot` 명령으로도 시작할 수 있습니다.
- `AGENT_FACTORY_DESKTOP_BOT_PORT`로 포트를 바꾸는 것은 시험용입니다. 채팅은 기본 포트 47631에 연결합니다.
- 진단 로그는 표준 출력에 JSON 줄로 남습니다. `AGENT_FACTORY_DESKTOP_BOT_LOG=<파일>`을 지정하면 파일에도 추가합니다.

## 운영체제별 지원 범위

| OS | 상태 | 비고 |
|---|---|---|
| Windows 10/11 | 지원 대상, 실기기 미확인 | 투명 창·항상 위·작업 표시줄 숨김을 사용합니다. |
| macOS | 지원 대상, 실기기 미확인 | 처음 실행할 때 보안 확인이 나타날 수 있습니다. |
| Linux X11 | 지원 대상 | 투명 창에는 컴포지터가 필요합니다. |
| Linux Wayland | XWayland로 실행 | Electron은 Wayland에서 항상 위 표시와 전역 위치를 지원하지 않으므로 앱이 `--ozone-platform=x11`로 시작합니다. GNOME 기본 설정에서는 트레이 아이콘이 표시되지 않을 수 있습니다. 이 경우 앱을 다시 실행해 봇을 다시 표시합니다. |

Ubuntu 23.10 이상에서는 AppArmor가 Chromium 샌드박스를 막아 `chrome-sandbox` 오류로 시작하지 못할 수 있습니다. 관리자가 Electron용 AppArmor 프로필을 추가하는 방법을 권장합니다. 시험할 때만 `npm start -- --no-sandbox`를 사용할 수 있습니다.

## 검사

```sh
cd extension
node --test tests/unit/desktop-bot.test.mjs tests/unit/desktop-bot-host.test.mjs
node tests/browser/chat-rendering.cjs --desktop-bot-webview-only
```

단위 테스트는 앱 진입점(`main.js`)을 모의 Electron 창 API로 실행하고, 브라우저 검사는 실제 채팅 화면을 이 앱의 연결 코드에 연결합니다. 실제 데스크톱 창과 실제 VS Code 창의 동작은 별도로 확인해야 합니다.
