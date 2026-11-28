#!/usr/bin/env python3
"""CodexBar 사용량과 선택한 Codex 상태를 AI 사용 현황에 동기화합니다."""

import argparse
import datetime as dt
import getpass
import hashlib
import ipaddress
import json
import math
import os
import re
from pathlib import Path, PurePosixPath
import shutil
import subprocess
import sys
import tempfile
import time
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener


def time_string(seconds=None):
    return dt.datetime.fromtimestamp(
        time.time() if seconds is None else seconds, dt.timezone.utc,
    ).isoformat(timespec="seconds").replace("+00:00", "Z")


def from_codex():
    executable = shutil.which("codex")
    if not executable:
        raise RuntimeError("Codex CLI를 찾을 수 없습니다.")
    calls = [
        {"id": 1, "method": "initialize", "params": {
            "clientInfo": {"name": "ai_monitor_kr", "title": "AI 사용 현황", "version": "1.0"},
        }},
        {"method": "initialized"},
        {"id": 2, "method": "account/read", "params": {"refreshToken": False}},
        {"id": 3, "method": "account/rateLimits/read"},
    ]
    # The RPC pair uses the same read-only app-server path as CodexBar's CLI source.
    # Keep stdin open until the response arrives so the server does not exit early.
    process = subprocess.Popen(
        [executable, "-s", "read-only", "-a", "never", "app-server"],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        text=True, encoding="utf-8",
    )
    from queue import Empty, Queue
    from threading import Thread
    messages = Queue()

    def read_lines():
        for line in process.stdout:
            messages.put(line)
        messages.put(None)

    Thread(target=read_lines, daemon=True).start()
    deadline = time.monotonic() + 30

    def send(messages):
        process.stdin.write("".join(json.dumps(msg) + "\n" for msg in messages))
        process.stdin.flush()

    def response(request_id):
        while True:
            try:
                line = messages.get(timeout=max(0.01, deadline - time.monotonic()))
            except Empty as error:
                raise RuntimeError("Codex 사용량 응답 시간이 초과됐습니다.") from error
            if line is None:
                raise RuntimeError("Codex App Server 연결이 종료됐습니다.")
            try:
                message = json.loads(line)
            except json.JSONDecodeError:
                continue
            if isinstance(message, dict) and message.get("id") == request_id:
                if "error" in message:
                    raise RuntimeError("Codex CLI에서 ChatGPT 계정 로그인을 확인해주세요.")
                return message.get("result", {})
            if time.monotonic() >= deadline:
                raise RuntimeError("Codex 사용량 응답 시간이 초과됐습니다.")

    try:
        send(calls[:1])
        response(1)
        send(calls[1:])
        data = response(3)
    finally:
        process.terminate()
        try:
            process.wait(timeout=3)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()
        process.stdin.close()
        process.stdout.close()
    groups = data.get("rateLimitsByLimitId") or {}
    selected = groups.get("codex") or data.get("rateLimits") or {}
    windows = []
    for field, fallback in (("primary", "session"), ("secondary", "weekly")):
        raw = selected.get(field)
        if not isinstance(raw, dict):
            continue
        used = raw.get("usedPercent")
        if not valid_percent(used):
            continue
        duration = raw.get("windowDurationMins")
        kind = ("weekly" if duration == 10080 else "session" if duration == 300 else
                "other" if isinstance(duration, (int, float)) else fallback)
        reset = raw.get("resetsAt")
        windows.append({"kind": kind, "usedPercent": used, "resetAt": time_string(reset) if valid_epoch(reset) else None})
    if not windows:
        raise RuntimeError("Codex CLI가 표시할 사용량을 반환하지 않았습니다.")
    generated = time_string()
    return {"schemaVersion": 1, "generatedAt": generated, "providers": [
        {"id": "codex", "updatedAt": generated, "windows": windows},
    ]}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, request, response, code, message, headers, url):
        return None


def local_api_url(value):
    address = urlsplit(value)
    try:
        loopback = ipaddress.ip_address(address.hostname or "").is_loopback
    except ValueError:
        loopback = address.hostname == "localhost"
    if (
        address.scheme != "http" or not loopback or address.username or address.password
        or address.path not in ("", "/") or address.query or address.fragment
    ):
        raise ValueError("CodexBar 주소는 http://127.0.0.1:포트 형식으로 입력해주세요.")
    return value.rstrip("/")


def from_codexbar(args, token, config_path=None):
    if args.local_api and config_path is None:
        base = local_api_url(args.local_api)
        request = Request(base + "/dashboard/v1/snapshot", headers={"Authorization": "Bearer " + token})
        opener = build_opener(ProxyHandler({}), NoRedirect())
        with opener.open(request, timeout=45) as response:
            raw = response.read(4_194_305)
    else:
        command = ["codexbar", "dashboard", "--identity", "redacted"]
        settings = None
        if config_path is not None and not args.wsl:
            settings = {**os.environ, "CODEXBAR_CONFIG": config_path}
        if args.wsl:
            prefix = ["wsl.exe", "--exec"]
            if config_path is not None:
                prefix.extend(["env", f"CODEXBAR_CONFIG={config_path}"])
            command[:0] = prefix
        result = subprocess.run(command, env=settings, capture_output=True, timeout=45, check=False)
        if result.returncode:
            raise RuntimeError("CodexBar Dashboard 명령을 실행하지 못했습니다. 설치와 공급자 설정을 확인해주세요.")
        raw = result.stdout
    if len(raw) > 4_194_304:
        raise RuntimeError("CodexBar 응답 크기가 4MB를 초과했습니다.")
    return json.loads(raw)


def valid_percent(value):
    return (isinstance(value, (int, float)) and not isinstance(value, bool)
            and math.isfinite(value) and 0 <= value <= 100)


def valid_epoch(value):
    return (isinstance(value, (int, float)) and not isinstance(value, bool)
            and math.isfinite(value) and 1_500_000_000 <= value <= 4_102_444_800)


def safe_date(value):
    return value if isinstance(value, str) and len(value) <= 34 else None


def clean_row(row):
    if not isinstance(row, dict) or row.get("error") or not isinstance(row.get("windows"), list):
        return None
    windows = []
    for window in row["windows"][:16]:
        if not isinstance(window, dict) or window.get("idle") is True:
            continue
        used = window.get("usedPercent")
        remaining = window.get("remainingPercent")
        if valid_percent(used) or valid_percent(remaining):
            windows.append({
                "kind": window["kind"] if window.get("kind") in ("session", "weekly") else "other",
                "usedPercent": used if valid_percent(used) else 100 - remaining,
                "resetAt": safe_date(window.get("resetAt")),
            })
    if not windows:
        return None
    return {"updatedAt": safe_date(row.get("updatedAt") or row.get("usageUpdatedAt")), "windows": windows}


def clean_snapshot(snapshot, muse_slot):
    if not isinstance(snapshot, dict) or snapshot.get("schemaVersion") != 1 or not isinstance(snapshot.get("providers"), list):
        raise RuntimeError("CodexBar Dashboard v1 응답을 확인해주세요.")
    generated = safe_date(snapshot.get("generatedAt"))
    if not generated:
        raise RuntimeError("스냅샷 생성 시간이 없습니다.")
    providers = []
    for provider in snapshot["providers"][:100]:
        if not isinstance(provider, dict) or provider.get("id") not in ("codex", "museai"):
            continue
        row = clean_row(provider) or {"windows": []}
        row["id"] = provider["id"]
        accounts = provider.get("accounts")
        if muse_slot is not None and row["id"] == "museai":
            if isinstance(accounts, list) and len(accounts) > 1:
                continue
            account = clean_row(accounts[0]) if isinstance(accounts, list) and accounts else clean_row(provider)
            if account:
                providers.append({"id": "museai", "accounts": [{**account, "id": f"local-muse-{muse_slot}"}]})
            continue
        if isinstance(accounts, list) and accounts:
            valid = []
            for account in accounts[:24]:
                if not isinstance(account, dict) or not isinstance(account.get("id"), str):
                    continue
                # Keep a neutral stable correlation handle. Never export aliases, emails or errors.
                if provider["id"] == "museai":
                    upstream = account["id"]
                    if re.fullmatch(r"monitor-muse-[0-9a-f]{24}", upstream) or re.fullmatch(r"local-muse-[1-4]", upstream):
                        key = upstream
                    else:
                        digest = hashlib.sha256(f"museai:{upstream}".encode()).hexdigest()[:24]
                        key = f"monitor-muse-{digest}"
                else:
                    key = hashlib.sha256(account["id"].encode()).hexdigest()[:24]
                cleaned = clean_row(account) or {"windows": [], "error": True}
                valid.append({**cleaned, "id": key, "active": account.get("active") is True})
            if valid:
                row["accounts"] = valid
        if row["id"] == "museai" and not row.get("accounts"):
            continue
        if row["windows"] or any(account["windows"] for account in row.get("accounts", [])):
            providers.append(row)
    if not providers:
        raise RuntimeError("연결된 GPT·뮤즈 AI의 확인 가능한 사용량이 없습니다.")
    return {"schemaVersion": 1, "generatedAt": generated, "providers": providers}


def write_snapshot(destination, snapshot):
    parent = destination.parent
    parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=parent, delete=False) as file:
            temporary = Path(file.name)
            json.dump(snapshot, file, ensure_ascii=False)
            file.write("\n")
        os.replace(temporary, destination)
    finally:
        if temporary is not None and temporary.exists():
            temporary.unlink()


MONITOR_ORIGIN = ""


def pairing_origin(value):
    address = urlsplit(value)
    if (address.scheme != "https" or not address.hostname or address.username or address.password
            or address.path not in ("", "/") or address.query or address.fragment
            or not re.fullmatch(r"https://[a-zA-Z0-9.-]+(?::[0-9]+)?/?", value)):
        raise ValueError("대시보드의 HTTPS 사이트 주소를 입력해주세요.")
    return value.rstrip("/")


def read_pairing(path, origin):
    if path.stat().st_size > 8192:
        raise RuntimeError("대시보드에서 발급한 PC 연결 파일을 선택해주세요.")
    with path.open(encoding="utf-8") as file:
        data = json.load(file)
    if (not isinstance(data, dict) or data.get("version") != 1 or data.get("origin") != origin
            or not isinstance(data.get("transport"), str) or not re.fullmatch(r"[!-~]{10,2048}", data["transport"])
            or not isinstance(data.get("key"), str) or not re.fullmatch(r"[0-9a-f-]{36}\.[0-9a-f]{64}", data["key"])):
        raise RuntimeError("대시보드에서 발급한 PC 연결 파일을 선택해주세요.")
    return data


def push_pairing(pairing, sample, tasks):
    payload = {}
    if sample is not None:
        payload["snapshot"] = sample
    if tasks is not None:
        payload["tasks"] = tasks
    request = Request(
        pairing["origin"] + "/api/monitor/device", method="POST",
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "OAI-Sites-Authorization": "Bearer " + pairing["transport"],
            "Authorization": "Bearer " + pairing["key"],
        },
    )
    try:
        with build_opener(NoRedirect()).open(request, timeout=20) as response:
            result = json.loads(response.read(8192))
    except HTTPError as error:
        if error.code in (301, 302, 303, 307, 308, 401, 403):
            raise PermissionError("대시보드에서 발급한 PC 연결 파일을 확인해주세요.") from error
        raise RuntimeError(f"웹 동기화가 실패했습니다 (HTTP {error.code}).") from error
    if not isinstance(result, dict) or not isinstance(result.get("received"), int):
        raise RuntimeError("웹 동기화의 저장 결과를 확인하지 못했습니다.")
    print(f"웹 동기화 완료: 사용량 {result.get('sources', 0)}건 · Codex 업무 {result.get('tasks') if tasks is not None else '미수집'}", flush=True)


def local_runtime_url(value):
    address = urlsplit(value)
    if (address.scheme != "ws" or address.hostname != "127.0.0.1" or not address.port
            or address.username or address.password or address.path not in ("", "/")
            or address.query or address.fragment):
        raise ValueError("Codex 업무 연결에는 ws://127.0.0.1:포트 주소를 사용해주세요.")
    return value


def runtime_tasks(value, include_titles=False):
    if not isinstance(value, dict) or not isinstance(value.get("data"), list):
        raise RuntimeError("Codex 업무 응답을 확인하지 못했습니다.")
    found = []
    for thread in value["data"]:
        if not isinstance(thread, dict) or not isinstance(thread.get("id"), str):
            continue
        status = thread.get("status")
        if not isinstance(status, dict) or status.get("type") != "active":
            continue
        thread_key = hashlib.sha256(thread["id"].encode()).hexdigest()[:24]
        name = thread.get("name")
        label = name.strip()[:100] if include_titles and isinstance(name, str) else ""
        flags = status.get("activeFlags")
        waiting = isinstance(flags, list) and "waitingOnApproval" in flags
        found.append({"id": thread_key, "title": label or f"Codex 업무 · {thread_key[-6:]}", "state": "approval" if waiting else "doing"})
        if len(found) == 30:
            break
    return found


def collect_runtime(endpoint, include_titles):
    try:
        from websocket import create_connection
    except ImportError as error:
        raise RuntimeError("Codex 업무를 연결하려면 Python 패키지 websocket-client를 설치해주세요.") from error
    connection = None
    try:
        connection = create_connection(endpoint, timeout=8, suppress_origin=True, http_no_proxy=["127.0.0.1"])
        deadline = time.monotonic() + 12

        def send(message):
            connection.send(json.dumps(message))

        def receive(request_id):
            while time.monotonic() < deadline:
                connection.settimeout(max(0.1, deadline - time.monotonic()))
                message = json.loads(connection.recv())
                if isinstance(message, dict) and message.get("id") == request_id:
                    if "error" in message:
                        raise RuntimeError("Codex 업무 목록을 읽을 수 없습니다.")
                    return message.get("result")
            raise RuntimeError("Codex 업무 응답 시간이 초과됐습니다.")

        send({"id": 1, "method": "initialize", "params": {
            "clientInfo": {"name": "ai_monitor_kr", "title": "AI 사용 현황", "version": "2.0"},
        }})
        receive(1)
        send({"method": "initialized"})
        send({"id": 2, "method": "thread/list", "params": {"limit": 100, "sortKey": "updated_at", "archived": False}})
        return runtime_tasks(receive(2), include_titles)
    except Exception as error:
        raise RuntimeError("연결된 Codex App Server에서 업무 상태를 가져오지 못했습니다.") from error
    finally:
        if connection is not None:
            connection.close(timeout=1)


def profile_options(values, wsl):
    profiles = {}
    path_type = PurePosixPath if wsl else Path
    for value in values:
        number, separator, raw_path = value.partition("=")
        if number not in {"1", "2", "3", "4"} or not separator or number in profiles:
            raise ValueError("뮤즈 설정은 --muse-profile 1=설정파일 형식으로 번호별 한 개를 지정해주세요.")
        path = path_type(raw_path).expanduser().resolve() if not wsl else path_type(raw_path)
        if not raw_path.strip() or not path.is_absolute():
            raise ValueError("뮤즈 설정은 절대 경로를 사용해주세요.")
        if not wsl and not path.is_file():
            raise ValueError("뮤즈 설정 파일을 찾을 수 없습니다.")
        profiles[number] = str(path)
    if len(set(profiles.values())) != len(profiles):
        raise ValueError("뮤즈 계정마다 다른 설정 파일을 지정해주세요.")
    return profiles


def collect_quota(args, token, profiles):
    samples = []
    if args.codex:
        try:
            samples.append(clean_snapshot(from_codex(), None))
        except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
            detail = str(error) if type(error) is RuntimeError else "Codex CLI 실행을 확인해주세요."
            print(detail, file=sys.stderr, flush=True)
    if args.local_api or args.muse_slot or (not args.codex and not profiles):
        try:
            values = clean_snapshot(from_codexbar(args, token), args.muse_slot)
            if args.codex:
                values["providers"] = [row for row in values["providers"] if row["id"] == "museai"]
            if values["providers"]:
                samples.append(values)
        except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
            detail = str(error) if type(error) is RuntimeError else "CodexBar 연결 또는 명령 실행을 확인해주세요."
            print(detail, file=sys.stderr, flush=True)
    for number, file in sorted(profiles.items()):
        try:
            raw = from_codexbar(args, token, config_path=file)
            values = clean_snapshot(raw, int(number))
            muse = [row for row in values["providers"] if row["id"] == "museai"]
            if not muse:
                raise RuntimeError("해당 설정에 뮤즈 사용량이 없습니다.")
            samples.append({**values, "providers": muse})
        except (OSError, ValueError, RuntimeError, subprocess.SubprocessError):
            print(f"뮤즈 계정 {number} 수집 실패. 마지막 저장값을 유지합니다.", file=sys.stderr, flush=True)
    if not samples:
        return None
    rows = []
    for snapshot in samples:
        for provider in snapshot["providers"]:
            # Preserve each account's observation time when files collected at
            # different times are combined into one upload.
            provider["updatedAt"] = provider.get("updatedAt") or snapshot["generatedAt"]
            for account in provider.get("accounts", []):
                account["updatedAt"] = account.get("updatedAt") or snapshot["generatedAt"]
            rows.append(provider)
    return {"schemaVersion": 1, "generatedAt": time_string(), "providers": rows}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--codex", action="store_true", help="공식 Codex CLI로 GPT 가져오기")
    parser.add_argument("--local-api", help="PC 내 CodexBar serve 주소 (다중 계정)")
    parser.add_argument("--wsl", action="store_true", help="Windows에서 WSL에 설치된 CodexBar 사용")
    parser.add_argument("--muse-slot", type=int, choices=range(1, 5), help="선택된 뮤즈 계정의 고정 번호")
    parser.add_argument("--muse-profile", action="append", default=[], metavar="번호=경로", help="계정별 CodexBar 설정 파일")
    parser.add_argument("--site", default=MONITOR_ORIGIN, help="PC 연결 파일을 발급한 대시보드의 HTTPS 주소")
    parser.add_argument("--pair", type=Path, help="웹 대시보드에서 받은 PC 연결 파일")
    parser.add_argument("--codex-runtime", help="사용 중인 로컬 Codex App Server 주소")
    parser.add_argument("--include-task-titles", action="store_true", help="사용자가 지정한 Codex 제목도 대시보드에 저장")
    parser.add_argument("--watch", action="store_true", help="5분 간격으로 반복 갱신")
    output = parser.add_mutually_exclusive_group()
    output.add_argument("--out", type=Path, default=Path("AI_USAGE.json"))
    output.add_argument("--no-local-file", action="store_true", help="사용량을 대시보드에만 전송하고 파일로 저장하지 않음")
    args = parser.parse_args()
    token = ""
    try:
        if args.muse_slot and args.muse_profile:
            raise ValueError("--muse-slot과 --muse-profile 중 한 가지 방식을 선택해주세요.")
        if args.no_local_file and not args.pair:
            raise ValueError("--no-local-file에는 --pair 연결 파일이 필요합니다.")
        if args.codex_runtime and not args.pair:
            raise ValueError("Codex 업무 연동에는 --pair 연결 파일도 필요합니다.")
        profiles = profile_options(args.muse_profile, args.wsl)
        pairing = read_pairing(args.pair, pairing_origin(args.site)) if args.pair else None
        runtime = local_runtime_url(args.codex_runtime) if args.codex_runtime else None
        if args.local_api:
            local_api_url(args.local_api)
            token = os.environ.get("CODEXBAR_DASHBOARD_TOKEN") or getpass.getpass("로컬 CodexBar 토큰: ")
            if not token.strip():
                raise ValueError("로컬 CodexBar 인증 토큰을 입력해주세요.")
    except (OSError, ValueError, RuntimeError) as error:
        parser.error(str(error) if type(error) in (ValueError, RuntimeError) else "설정 파일을 확인해주세요.")

    next_quota_at = 0
    try:
        while True:
            success = False
            try:
                snapshot = None
                if time.monotonic() >= next_quota_at:
                    next_quota_at = time.monotonic() + 300
                    snapshot = collect_quota(args, token, profiles)
                active = None
                if runtime:
                    try:
                        active = collect_runtime(runtime, args.include_task_titles)
                    except RuntimeError as error:
                        print(error, file=sys.stderr, flush=True)
                if pairing and (snapshot is not None or active is not None):
                    push_pairing(pairing, snapshot, active)
                    success = True
                if snapshot is not None and not args.no_local_file:
                    write_snapshot(args.out, snapshot)
                    print(f"갱신 완료: {args.out.name}", flush=True)
                    success = True
            except PermissionError as error:
                print(error, file=sys.stderr, flush=True)
                return 1
            except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
                detail = str(error) if type(error) is RuntimeError else "연결, 명령 실행 또는 파일 쓰기를 확인해주세요."
                print(detail, file=sys.stderr, flush=True)
            if not args.watch:
                return 0 if success else 1
            time.sleep(60 if runtime else 300)
    except KeyboardInterrupt:
        return 0


if __name__ == "__main__":
    sys.exit(main())
