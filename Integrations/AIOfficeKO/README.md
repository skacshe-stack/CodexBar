# CodexBar 한국어 AI 오피스

이 디렉터리는 CodexBar 웹 대시보드의 사용량 표시를 이식한 개인용 웹앱입니다. 루트에 있는 CodexBar의 데스크톱 앱과 CLI는 사용량 수집에 이용할 수 있습니다.

GPT의 Work·Codex 한도, 피클, 뮤즈 AI 네 계정의 주간 사용량과 진행 중인 업무를 보여주는 한국어 개인 대시보드입니다. 각 계정의 별칭과 직접 기록한 사용량, 업무, 동기화한 사용량은 로그인 계정별로 저장됩니다.

## 클라우드 자동 수집

Windows PC를 끈 상태에서도 [Linux 서버 수집기](cloud/README.md)로 GPT와 연결된 뮤즈AI 계정을 약 5분마다 갱신할 수 있습니다. 수집기는 측정값을 기존 대시보드에 전송합니다.

## 연결

- GPT — [Codex App Server](https://developers.openai.com/codex/app-server) 또는 CodexBar 사용량 파일을 사용합니다.
- 뮤즈 AI — CodexBar Dashboard v1의 `museai` 계정 레코드를 읽고, 주간 한도가 `session`으로 들어와도 표시합니다. 한 계정만 담긴 JSON은 고정 계정 번호로 가져오거나 같은 번호로 파일을 계속 갱신할 수 있습니다. PC에서 네 계정 설정을 각각 사용하려면 수집기의 `--muse-profile`을 지정합니다. Windows에서는 `--codex --wsl` 조합으로 Windows Codex CLI와 WSL CodexBar를 한 번에 수집합니다.
- 피클 — 사용률을 입력하면 미국 태평양 시간 월요일 04:00 기준 리셋 예정 시각을 한국 시간으로 계산합니다.
- 진행 중인 업무 — 각 AI 카드에서 바로 등록하고, 업무 목록에서 계정별로 필터링합니다. 수집기가 연결된 로컬 Codex App Server에서 진행 중인 업무와 승인 대기 상태를 읽을 수 있습니다.

사용량 연결 화면에서 PC 연결 파일을 등록하고 수집기와 상세 안내를 열 수 있습니다. 수집기가 실행되면 브라우저를 닫아도 사용량이 갱신됩니다. PC 연결은 대시보드에서 해제할 수 있습니다. 사용량에는 공급자 로그인 정보가 포함되지 않습니다.

서버는 사이트 서비스 접근값을 `AI_MONITOR_DEVICE_GATE` 비밀 설정에서 읽습니다. PC 연결 파일은 로그인한 사용자에게만 직접 내려가며, 별도 기기 키는 기기 데이터 쓰기에만 사용됩니다. 기기 키의 해시만 저장합니다.

## 빌드

Node.js 22.13 이상에서 이 디렉터리의 `npm ci`와 `npm run build`를 실행합니다. 웹앱은 ChatGPT 로그인 헤더를 검증하는 Sites 게이트웨이 뒤에서 운영하고 D1의 `DB` 바인딩을 연결합니다. `drizzle/`의 SQL 마이그레이션을 순서대로 적용합니다. 새 Sites 프로젝트에 배포하려면 `.openai/hosting.json`에 그 프로젝트의 ID를 추가합니다. GitHub Pages는 서버 저장과 로그인에 필요한 실행 환경을 제공하지 않습니다.

`public/ai_monitor_sync.py`는 Python 3.10 이상에서 독립 실행할 수 있습니다. `--pair`를 쓸 때는 `--site`에 연결 파일을 발급한 대시보드의 HTTPS 주소를 지정하세요. Windows에서 JSON만 생성하는 명령 예시입니다.

```powershell
py public/ai_monitor_sync.py --codex --wsl --muse-profile "1=/home/me/muse1.json" --muse-profile "2=/home/me/muse2.json" --muse-profile "3=/home/me/muse3.json" --muse-profile "4=/home/me/muse4.json"
```

`node --experimental-strip-types --test tests/monitor-quota.test.mjs`로 가져오기와 피클 리셋 시각 계산을 검증합니다.

## 원본과 라이선스

CodexBar의 [Dashboard v1](https://github.com/steipete/CodexBar/blob/a26ca57b518667a659d69524c473af2735069612/docs/dashboard-api.md)을 사용하며, 웹 UI의 사용량 표시와 경고 기준을 한국어 대시보드로 이식했습니다. 포팅한 원본은 `CLIServeWebUI+HTML.swift` (blob `0daa065b6dc7da9456a4753f4cfee679d3cb9bfe`)입니다. 원본 MIT 라이선스와 저작권 문구는 `vendor/CodexBar/LICENSE`에 있습니다.
