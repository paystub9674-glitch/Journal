#!/usr/bin/env python3
"""내가 만든 프로그램의 알림을 Journal의 Inbox에 고정한 메모로 보낸다. 파이썬 3.8 이상, 따로 설치할 것 없음.

    python journal_alert.py connect                          처음 한 번, 드롭박스 연결
    python journal_alert.py "백업 실패" "디스크가 가득 참" --source 백업
    python journal_alert.py "백업 실패" - --source 백업 < 기록.txt      내용을 -로 적으면 입력에서 읽음
    python journal_alert.py run --source 백업 -- python backup.py
                                                            오류로 끝났을 때만 마지막 출력을 보냄

    from journal_alert import send, install
    send("백업 실패", "디스크가 가득 참", source="백업")
    install("백업")      # 이 프로그램이 예외로 죽으면 그 내용을 보낸다

드롭박스에는 '쓰기' 권한만 받는다. 이 연결로는 메모를 읽을 수 없다.
인터넷이 끊겨 보내지 못한 알림은 이 컴퓨터에 두었다가 다음에 보낼 때 함께 보낸다.
"""
from __future__ import annotations

import base64
import collections
import hashlib
import json
import os
import secrets
import subprocess
import sys
import threading
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from datetime import datetime, timezone
from pathlib import Path
from types import TracebackType
from typing import Any

API = "https://api.dropboxapi.com"
CONTENT = "https://content.dropboxapi.com"
FOLDER = "/Journal/alerts"
WINDOWS = sys.platform == "win32"
HOME = Path(os.environ["LOCALAPPDATA"]) / "JournalAlert" if WINDOWS and os.environ.get("LOCALAPPDATA") else Path.home() / ".journal-alert"
CONNECTION = HOME / "connection.json"
OUTBOX = HOME / "outbox"
OUTBOX_MAX = 200
BODY_MAX = 20_000
TIMEOUT = 20
# 잠깐 끊겼거나 서버가 바쁠 때 이만큼(초) 쉬고 다시 보낸다
WAITS = (0.5, 2.0)


class AlertError(Exception):
    pass


# ---------- 연결 정보 ----------
def _dpapi(data: bytes, protect: bool) -> bytes:
    """윈도우가 이 컴퓨터의 이 사용자만 풀 수 있게 암호화한다"""
    if sys.platform != "win32":
        raise AlertError("윈도우에서만 쓰는 연결 정보입니다. 다시 연결해 주세요")
    import ctypes  # noqa: PLC0415 - 윈도우에서만 쓴다
    from ctypes import wintypes  # noqa: PLC0415

    class Blob(ctypes.Structure):
        _fields_ = [("size", wintypes.DWORD), ("data", ctypes.POINTER(ctypes.c_char))]

    crypt = ctypes.windll.crypt32.CryptProtectData if protect else ctypes.windll.crypt32.CryptUnprotectData
    buf = ctypes.create_string_buffer(data, len(data))
    src, out = Blob(len(data), buf), Blob()
    if not crypt(ctypes.byref(src), None, None, None, None, 1, ctypes.byref(out)):
        raise AlertError("연결 정보를 풀 수 없습니다. 연결할 때와 같은 윈도우 사용자로 실행하거나 다시 연결해 주세요")
    try:
        return ctypes.string_at(out.data, out.size)
    finally:
        ctypes.windll.kernel32.LocalFree(ctypes.cast(out.data, ctypes.c_void_p))


def _save_connection(app_key: str, refresh: str) -> None:
    HOME.mkdir(parents=True, exist_ok=True)
    token = base64.b64encode(_dpapi(refresh.encode(), True)).decode() if WINDOWS else refresh
    CONNECTION.touch(mode=0o600)
    CONNECTION.write_text(json.dumps({"app_key": app_key, "token": token}), "utf-8")


def _connection() -> tuple[str, str] | None:
    """(앱 키, 갱신 토큰). 연결하지 않았으면 None"""
    env = os.environ.get("JOURNAL_ALERT_KEY", "").strip()
    if env:
        app_key, _, refresh = env.partition(":")
        if not refresh:
            raise AlertError("JOURNAL_ALERT_KEY는 '앱키:토큰' 모양이어야 합니다")
        return app_key, refresh
    if not CONNECTION.exists():
        return None
    # PowerShell 판이 저장한 파일은 앞에 BOM이 붙어 있을 수 있다
    try:
        c = json.loads(CONNECTION.read_text("utf-8-sig"))
        app_key, token = str(c["app_key"]), str(c["token"])
        return app_key, _dpapi(base64.b64decode(token), False).decode() if WINDOWS else token
    except (ValueError, KeyError, TypeError) as e:
        raise AlertError("저장해 둔 연결 정보가 깨졌습니다. connect로 다시 연결해 주세요") from e


# ---------- 드롭박스 ----------
def _post(url: str, data: bytes, headers: dict[str, str] | None = None) -> dict[str, Any]:
    for wait in (*WAITS, None):
        try:
            # 주소는 위에 적은 드롭박스뿐이다
            with urllib.request.urlopen(urllib.request.Request(url, data, headers or {}), timeout=TIMEOUT) as r:  # noqa: S310
                got = json.loads(r.read() or b"{}")
        except urllib.error.HTTPError as e:
            text = e.read().decode("utf-8", "replace")
            if e.code in (400, 401):
                raise AlertError(f"드롭박스 연결이 끊겼습니다. connect로 다시 연결해 주세요 ({e.code} {text[:200]})") from e
            if wait is None or (e.code != 429 and e.code < 500):
                raise AlertError(f"드롭박스가 받지 않았습니다 ({e.code} {text[:200]})") from e
        except OSError:  # 인터넷이 끊겼거나 답이 없다
            if wait is None:
                raise
        except ValueError as e:  # 회사망의 안내 화면처럼 드롭박스가 아닌 곳이 답했다
            raise AlertError("드롭박스가 아닌 곳에서 답이 왔습니다. 인터넷 연결을 확인해 주세요") from e
        else:
            if not isinstance(got, dict):
                raise AlertError("드롭박스의 답을 알아보지 못했습니다")
            return got
        time.sleep(wait)
    raise AssertionError("닿지 않는 곳")


def _token(**form: str) -> dict[str, Any]:
    return _post(f"{API}/oauth2/token", urllib.parse.urlencode(form).encode())


def _upload(access: str, name: str, data: bytes) -> None:
    # 이름이 겹칠 일이 없으므로, 답을 받지 못해 다시 보내도 드롭박스는 같은 파일로 본다
    arg = {"path": f"{FOLDER}/{name}", "mode": "add", "autorename": False, "mute": True}
    _post(f"{CONTENT}/2/files/upload", data, {"Authorization": f"Bearer {access}", "Dropbox-API-Arg": json.dumps(arg), "Content-Type": "application/octet-stream"})


def _desktop_folder() -> Path | None:
    """연결하지 않았어도 드롭박스 프로그램이 Journal 폴더를 이 컴퓨터에 맞춰 두고 있으면 거기에 적으면 된다"""
    for base in (os.environ.get("LOCALAPPDATA"), os.environ.get("APPDATA"), str(Path.home() / ".dropbox")):
        info = Path(base or "", "info.json") if (base or "").endswith(".dropbox") else Path(base or "", "Dropbox", "info.json")
        if not base or not info.exists():
            continue
        try:
            for account in json.loads(info.read_text("utf-8")).values():
                folder = Path(account["path"], "Journal")
                if folder.is_dir():
                    return folder / "alerts"
        except (ValueError, KeyError, TypeError, AttributeError, OSError):
            continue
    return None


def _flush() -> None:
    """쌓아 둔 알림을 오래된 것부터 보낸다"""
    waiting = sorted(OUTBOX.glob("*.json"))
    for extra in waiting[:-OUTBOX_MAX]:
        extra.unlink(missing_ok=True)
    waiting = waiting[-OUTBOX_MAX:]
    connection = _connection()
    if connection:
        app_key, refresh = connection
        access = _token(grant_type="refresh_token", refresh_token=refresh, client_id=app_key)["access_token"]

        def put(f: Path) -> None:
            _upload(access, f.name, f.read_bytes())
    else:
        folder = _desktop_folder()
        if not folder:
            raise AlertError("아직 연결하지 않았습니다. 먼저 connect를 실행해 주세요")
        folder.mkdir(exist_ok=True)

        def put(f: Path) -> None:
            # 다 적은 다음에 이름을 바꿔야 반만 적힌 파일이 올라가지 않는다
            part = folder / f"{f.name}.tmp"
            part.write_bytes(f.read_bytes())
            os.replace(part, folder / f.name)

    for f in waiting:
        try:
            put(f)
        except FileNotFoundError:
            continue  # 동시에 실행된 다른 프로그램이 먼저 보냈다
        f.unlink(missing_ok=True)


def _shorten(text: str) -> str:
    """오류는 대개 끝에 원인이 있으므로 앞을 줄인다"""
    return text if len(text) <= BODY_MAX else "(앞은 줄임)\n" + text[-(BODY_MAX - 20):]


def send(title: str, body: str = "", source: str = "") -> bool:
    """알림을 보낸다. 보내지 못해도 부른 프로그램을 멈추지 않는다. 보냈으면 True"""
    try:
        now = datetime.now(timezone.utc)
        alert = {"source": str(source), "title": str(title), "body": _shorten(str(body)), "time": now.isoformat()}
        OUTBOX.mkdir(parents=True, exist_ok=True)
        name = f"{now:%Y%m%dT%H%M%S%f}-{secrets.token_hex(4)}.json"
        part = OUTBOX / f"{name}.tmp"
        part.write_text(json.dumps(alert, ensure_ascii=False), "utf-8")
        os.replace(part, OUTBOX / name)
        _flush()
        return True
    except AlertError as e:
        print(f"Journal 알림: {e}", file=sys.stderr)
    except Exception as e:  # 알림 때문에 원래 하던 일이 멈추면 안 된다
        print(f"Journal 알림을 보내지 못해 다음에 다시 보냅니다: {e}", file=sys.stderr)
    return False


def install(source: str = "") -> None:
    """이 프로그램이 잡지 못한 예외로 죽거나 스레드가 죽으면 그 내용을 보낸다"""
    source = source or Path(sys.argv[0]).stem
    before, before_thread = sys.excepthook, threading.excepthook

    def report(kind: type[BaseException], value: BaseException | None, tb: TracebackType | None) -> None:
        if not issubclass(kind, KeyboardInterrupt):
            send(f"오류로 멈춤: {kind.__name__}", "".join(traceback.format_exception(kind, value, tb)), source)

    def hook(kind: type[BaseException], value: BaseException, tb: TracebackType | None) -> None:
        before(kind, value, tb)
        report(kind, value, tb)

    def thread_hook(args: threading.ExceptHookArgs) -> None:
        before_thread(args)
        if args.exc_type is not SystemExit:
            report(args.exc_type, args.exc_value, args.exc_traceback)

    sys.excepthook, threading.excepthook = hook, thread_hook


# ---------- 명령 ----------
def connect(show: bool) -> int:
    print("Journal 설정의 '프로그램 알림 받기'에서 앱 키를 복사해 붙여 넣으세요.")
    app_key = input("앱 키: ").strip()
    verifier = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    url = "https://www.dropbox.com/oauth2/authorize?" + urllib.parse.urlencode({
        "client_id": app_key, "response_type": "code", "code_challenge": challenge, "code_challenge_method": "S256",
        "token_access_type": "offline", "scope": "files.content.write"})
    print(f"\n브라우저에서 '허용'을 누르고, 나온 코드를 붙여 넣으세요.\n열리지 않으면 이 주소를 여세요: {url}\n")
    webbrowser.open(url)
    got = _token(grant_type="authorization_code", code=input("코드: ").strip(), client_id=app_key, code_verifier=verifier)
    if "files.content.read" in got.get("scope", "").split():
        print("주의: 읽기 권한까지 함께 받았습니다. 이 연결을 다른 사람과 나누지 마세요.")
    if show:
        print(f"\n아래 한 줄이 비밀값입니다. 다른 컴퓨터의 환경 변수 JOURNAL_ALERT_KEY에 넣으세요. 이 컴퓨터에는 저장하지 않았습니다.\n{app_key}:{got['refresh_token']}")
        return 0
    _save_connection(app_key, got["refresh_token"])
    print("연결했습니다. 시험 알림을 보냅니다…")
    return 0 if send("알림 연결됨", "이 컴퓨터의 프로그램이 이제 Journal로 알림을 보낼 수 있습니다.", "Journal 알림") else 1


def run(source: str, command: list[str]) -> int:
    """명령을 그대로 실행하고, 오류로 끝났을 때만 마지막 출력을 보낸다"""
    tail: collections.deque[bytes] = collections.deque(maxlen=200)
    source = source or Path(command[0]).stem
    try:
        p = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)  # noqa: S603 - 사용자가 적은 명령을 그대로 실행하는 것이 하는 일이다
    except OSError as e:
        send("실행하지 못함", f"{subprocess.list2cmdline(command)}\n{e}", source)
        print(e, file=sys.stderr)
        return 127
    for line in p.stdout or ():
        sys.stdout.buffer.write(line)
        sys.stdout.buffer.flush()
        tail.append(line)
    code = p.wait()
    if code:
        # 코드는 제목에 넣어 같은 오류끼리 한 메모에 모이게 한다
        send(f"오류로 끝남 (코드 {code})", f"{subprocess.list2cmdline(command)}\n\n{_decode(b''.join(tail))}".strip(), source)
    return code


def _decode(raw: bytes) -> str:
    for encoding in ("utf-8", "cp949"):
        try:
            return raw.decode(encoding)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", "replace")


def main(argv: list[str]) -> int:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(errors="replace")
    source = ""
    rest: list[str] = []
    command: list[str] = []
    i = 0
    while i < len(argv):
        if argv[i] == "--":
            command = argv[i + 1:]
            break
        if argv[i] == "--source" and i + 1 < len(argv):
            source = argv[i + 1]
            i += 1
        else:
            rest.append(argv[i])
        i += 1
    if not rest or rest[0] in ("-h", "--help"):
        print(__doc__)
        return 0 if rest else 2
    if rest == ["run"]:
        if not command:
            print("실행할 명령을 -- 뒤에 적어 주세요", file=sys.stderr)
            return 2
        return run(source, command)
    if rest[0] == "connect" and rest[1:] in ([], ["--show"]):
        try:
            return connect("--show" in rest)
        except (AlertError, OSError, KeyError) as e:
            print(f"연결하지 못했습니다: {e}", file=sys.stderr)
            return 1
    body = " ".join(rest[1:])
    if body == "-":
        body = _decode(sys.stdin.buffer.read())
    return 0 if send(rest[0], body, source) else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
