#!/usr/bin/env python3
"""만들어 둔 APK에 서명하고, 설치된 앱과 같은 열쇠인지 확인한 뒤 드롭박스 /Journal/app에 넣는다. .github/workflows/apk.yml이 부른다.

    python3 tools/apk/put_apk.py 만든.apk

비밀값은 환경 변수로만 받고 화면에 찍지 않는다. 열쇠는 잠깐 쓰는 폴더에 풀었다가 지운다.
    JOURNAL_KEY_ZIP   서명 열쇠 zip을 base64로 적은 것 (journal.keystore, keystore.properties)
    JOURNAL_DROPBOX   Journal의 설정에서 만든 연결 값 (앱키:토큰, 쓰기만 할 수 있음)
"""
from __future__ import annotations

import base64
import binascii
import hashlib
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools/alert"))
import journal_alert as box  # noqa: E402

FOLDER = "/Journal/app"
PACKAGE = "app.journal.personal"
SIGNER = ROOT / "tools/apk/signer.txt"
BLOCK = 4 * 1024 * 1024


class PutError(Exception):
    pass


def _tool(name: str) -> str:
    found = sorted(Path(os.environ["ANDROID_HOME"], "build-tools").glob(f"*/{name}"), key=lambda p: [int(x) for x in re.findall(r"\d+", p.parent.name)])
    if not found:
        raise PutError(f"{name}이 없습니다")
    return str(found[-1])


def _run(args: list[str], extra: dict[str, str] | None = None) -> str:
    # 드롭박스 연결 값과 열쇠 zip은 다른 프로그램에 넘기지 않는다
    env = {k: v for k, v in os.environ.items() if not k.startswith("JOURNAL_")}
    r = subprocess.run(args, capture_output=True, text=True, env={**env, **(extra or {})}, check=False)  # noqa: S603
    if r.returncode:
        raise PutError(f"{Path(args[0]).name}이 끝내지 못했습니다\n{r.stderr[-1500:]}")
    return r.stdout


def _secret(name: str) -> str:
    v = os.environ.get(name, "").strip()
    if not v:
        raise PutError(f"{name}이 비어 있습니다. 저장소의 Settings > Environments > apk에 넣어 주세요")
    return v


def _key(text: str) -> tuple[bytes, dict[str, str]]:
    try:
        with zipfile.ZipFile(io.BytesIO(base64.b64decode(text, validate=True))) as z:
            store, lines = z.read("journal.keystore"), z.read("keystore.properties").decode()
    except (binascii.Error, zipfile.BadZipFile, KeyError, UnicodeDecodeError):
        # 안의 글자가 기록에 남지 않게 까닭은 붙이지 않는다
        raise PutError("JOURNAL_KEY_ZIP을 읽지 못했습니다. 서명 열쇠 zip을 다시 바꿔 넣어 주세요") from None
    p = {k.strip(): v.strip() for k, sep, v in (x.partition("=") for x in lines.splitlines()) if sep}
    if not all(p.get(k) for k in ("storePassword", "keyAlias", "keyPassword")):
        raise PutError("서명 열쇠 zip의 keystore.properties에 빠진 것이 있습니다")
    return store, p


def version(apk: Path) -> str:
    """설치 파일이 Journal의 것이고 저장소의 버전과 같은지 본다."""
    about = _run([_tool("aapt2"), "dump", "badging", str(apk)])
    m = re.match(r"package: name='([^']+)' versionCode='\d+' versionName='(\d+\.\d+\.\d+)'", about)
    want = json.loads((ROOT / "package.json").read_text("utf-8"))["version"]
    if not m or m[1] != PACKAGE or m[2] != want or "application-debuggable" in about:
        raise PutError(f"Journal {want}의 설치 파일이 아닙니다")
    return m[2]


def sign(apk: Path, out: Path, key: tuple[bytes, dict[str, str]]) -> None:
    store, p = key
    ks = out.parent / "k"
    ks.touch(0o600)
    try:
        ks.write_bytes(store)
        # 비밀번호를 명령에 적으면 프로그램 목록에 보인다. 예전 앱과 같은 방식(v2)으로 서명한다
        _run([_tool("apksigner"), "sign", "--ks", str(ks), "--ks-key-alias", p["keyAlias"], "--ks-pass", "env:KS", "--key-pass", "env:KP",
              "--v1-signing-enabled", "false", "--v3-signing-enabled", "false", "--v4-signing-enabled", "false", "--out", str(out), str(apk)], {"KS": p["storePassword"], "KP": p["keyPassword"]})
    finally:
        ks.unlink()
    got = re.findall(r"SHA-1 digest: ([0-9a-f]{40})", _run([_tool("apksigner"), "verify", "--print-certs", str(out)]))
    if got != [SIGNER.read_text("utf-8").strip()]:
        raise PutError("서명이 설치된 앱과 다릅니다. 지금 앱 위에 설치할 수 없으므로 넣지 않았습니다")


def put(data: bytes, name: str, connection: str) -> None:
    app_key, _, refresh = connection.partition(":")
    if not app_key or not refresh:
        raise PutError("JOURNAL_DROPBOX의 모양이 다릅니다. 설정에서 '연결 값 복사'로 나온 것을 그대로 넣어 주세요")
    box.TIMEOUT = 180
    try:
        access = box._token(grant_type="refresh_token", refresh_token=refresh, client_id=app_key)["access_token"]
        arg = {"path": f"{FOLDER}/{name}", "mode": "overwrite", "autorename": False, "mute": True}
        got = box._post(f"{box.CONTENT}/2/files/upload", data, {"Authorization": f"Bearer {access}", "Dropbox-API-Arg": json.dumps(arg), "Content-Type": "application/octet-stream"})
    except (box.AlertError, OSError, KeyError) as e:
        raise PutError(f"드롭박스에 넣지 못했습니다. 연결이 끊겼으면 설정에서 연결 값을 새로 만들어 JOURNAL_DROPBOX를 바꿔 주세요\n{e}") from None
    blocks = b"".join(hashlib.sha256(data[i:i + BLOCK]).digest() for i in range(0, len(data), BLOCK))
    if got.get("size") != len(data) or got.get("content_hash") != hashlib.sha256(blocks).hexdigest():
        raise PutError("드롭박스에 올라간 파일이 만든 것과 다릅니다. 다시 돌려 주세요")


def main(argv: list[str]) -> int:
    try:
        if len(argv) != 1:
            raise PutError("APK 하나를 적어 주세요")
        apk, key, connection = Path(argv[0]), _key(_secret("JOURNAL_KEY_ZIP")), _secret("JOURNAL_DROPBOX")
        name = f"journal-{version(apk)}.apk"
        with tempfile.TemporaryDirectory() as d:
            out = Path(d) / name
            sign(apk, out, key)
            data = out.read_bytes()
        put(data, name, connection)
    except PutError as e:
        print(f"::error::{str(e).splitlines()[0]}", e, sep="\n")
        return 1
    print(f"{name}을 드롭박스 {FOLDER}에 넣었습니다 ({len(data):,}바이트, {hashlib.sha256(data).hexdigest()[:16]})")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
