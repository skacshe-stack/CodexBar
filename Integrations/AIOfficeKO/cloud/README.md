# Linux 서버에서 AI 사용량 자동 수집

systemd를 사용하는 상시 가동 Linux 서버에서 Python 3.10 이상으로 수집기를 실행합니다. Windows PC와 브라우저가 꺼져 있어도 약 5분마다 측정하고, 사용량과 초기화 시각을 기존 AI 오피스에 전송합니다. 서비스 로그인 정보는 클라우드 서버에 보관합니다.

| 연결 대상 | 수집 방법 |
| --- | --- |
| GPT | 서버의 공식 [Codex CLI](https://github.com/openai/codex)에 ChatGPT 계정으로 로그인합니다. App Server에서 계정에 제공되는 사용 한도를 조회합니다. |
| 뮤즈AI 1~4 | 서버에 [CodexBar CLI](https://github.com/steipete/CodexBar/tree/main/Integrations/Linux)를 설치합니다. [뮤즈AI 공급자 문서](https://github.com/steipete/CodexBar/blob/main/docs/museai.md)에 따라 연결한 설정 파일을 계정당 하나씩 둡니다. 세션이 만료되면 해당 계정 설정을 갱신합니다. |
| 피클 | [내 피클](https://www.pickle.com/help/credits/usage-credits)에서 주간 사용률을 확인하고 대시보드에 입력합니다. |

## 서버에서 설치

1. Linux 서버에 Codex CLI를 설치합니다. 수집에 사용할 Linux 사용자로 [기기 코드 로그인](https://learn.chatgpt.com/docs/auth)을 완료합니다. 연결 계정과 구독이 맞는지 `codex login status`와 ChatGPT 사용량 화면에서 확인합니다.

   ```sh
   codex login --device-auth
   codex login status
   ```

2. 기존 대시보드의 **사용량 연결 → PC 연결 파일 받기**에서 이름을 ‘클라우드 서버’로 지정해 새 연결 파일을 발급받습니다. 서버의 개인 홈 디렉터리로 SSH를 통해 옮겨 해당 Linux 사용자만 읽을 수 있게 저장합니다.
3. 이 프로젝트의 `Integrations/AIOfficeKO` 디렉터리에서 설치합니다.

   ```sh
   app_dir="$HOME/.local/share/ai-office"
   config_dir="${XDG_CONFIG_HOME:-$HOME/.config}"
   install -d -m 700 "$app_dir/cloud" "$app_dir/public" "$config_dir/ai-office" "$config_dir/systemd/user"
   install -m 600 public/ai_monitor_sync.py "$app_dir/public/"
   install -m 700 cloud/run-collector.sh "$app_dir/cloud/"
   install -m 644 cloud/ai-office-collector.service "$config_dir/systemd/user/"
   install -m 600 "$HOME/AI_MONITOR_PC.json" "$config_dir/ai-office/AI_MONITOR_PC.json"
   ```

   `server.env` 파일을 `$config_dir/ai-office/`에 만들고 `AI_OFFICE_URL=https://대시보드주소`를 실제 HTTPS 주소로 설정합니다. Codex나 CodexBar를 다른 경로에 설치한 경우 이 파일에 서버의 `PATH`를 함께 지정합니다. 연결 파일은 수집기 전용 비밀 파일이므로 개인 디렉터리에서 작업하고 저장소에 포함하지 않습니다.

   뮤즈AI를 연결할 때는 같은 디렉터리에 `muse1.json`부터 `muse4.json`까지 실제 인증한 계정 번호별로 저장합니다. 설정 파일의 권한은 `600`으로 설정합니다. 각 파일에는 계정 하나만 지정합니다.

4. 서버에서 수집기를 시작합니다. `loginctl enable-linger`는 SSH 로그아웃 후에도 서비스가 실행되고 서버가 재부팅될 때 자동 시작하게 합니다.

   ```sh
   loginctl enable-linger
   systemctl --user daemon-reload
   systemctl --user enable --now ai-office-collector.service
   journalctl --user -u ai-office-collector.service -n 20
   ```

5. 대시보드의 **사용량 연결**에서 ‘클라우드 서버’의 첫 수신 시각과 계정별 갱신 시간을 확인합니다. 평소 사용 과정에는 JSON 파일 업로드가 필요 없습니다.

수집을 중단할 때는 `systemctl --user disable --now ai-office-collector.service`를 실행하고 대시보드에서 ‘클라우드 서버’ 연결을 해제합니다.
