#!/bin/sh
set -eu

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
config_dir="${XDG_CONFIG_HOME:-$HOME/.config}/ai-office"
: "${AI_OFFICE_URL:?AI_OFFICE_URL에 대시보드의 HTTPS 주소를 지정하세요.}"

set -- --site "$AI_OFFICE_URL" --pair "$config_dir/AI_MONITOR_PC.json" --codex --watch --no-local-file
for number in 1 2 3 4; do
    profile="$config_dir/muse$number.json"
    if [ -f "$profile" ]; then
        set -- "$@" --muse-profile "$number=$profile"
    fi
done

exec python3 "$script_dir/../public/ai_monitor_sync.py" "$@"
