#!/usr/bin/env bash
# 웹판 둘과 서명한 APK를 만들고, 만든 것이 맞는지 살핀 뒤 release/journal-버전.apk로 둔다.
#
#   tools/dev/apk.sh          모두 만들고 자바 시험까지 한다
#   tools/dev/apk.sh warm     서명 열쇠 없이 한 번 만들어 Gradle이 받을 것을 받아 둔다
#
# 자세한 기록은 release/logs에 남는다.
set -uo pipefail
cd "$(dirname "$0")/../.."
export ANDROID_HOME="${ANDROID_HOME:-/opt/android-sdk}"
# 설치된 앱 위에 덮어 설치하려면 언제나 이 열쇠여야 한다. 열쇠의 지문일 뿐 비밀이 아니다
SIGN=c17c3e2ccee0f732d532e33f8f61e28e39f1b311
V=$(node -p "require('./package.json').version")
L=release/logs; mkdir -p "$L"
run() { local n=$1; shift; "$@" > "$L/$n.txt" 2>&1 && echo "됨   $n" || { echo "실패 $n ($L/$n.txt)"; grep -iE 'error|FAILED|what went wrong' -A3 "$L/$n.txt" | head -20; exit 1; }; }
run web npm run build
[ "${1:-}" = warm ] || run single npm run build:single
run cap npx cap sync android
run apk android/gradlew -p android -q --parallel --build-cache -I "$PWD/tools/dev/maven.gradle" :app:assembleRelease
run java android/gradlew -p android -q --parallel --build-cache -I "$PWD/tools/dev/maven.gradle" -Probo.repo=https://maven-central.storage-download.googleapis.com/maven2 :app:testDebugUnitTest
A=android/app/build/outputs/apk/release/app-release.apk
[ "${1:-}" != warm ] || exit 0
B=$(ls -d "$ANDROID_HOME"/build-tools/* | tail -1)
S=$("$B/apksigner" verify --print-certs "$A" 2>/dev/null | sed -n 's/.*SHA-1 digest: //p' | head -1)
[ "$S" = "$SIGN" ] || { echo "서명이 예전 앱과 다릅니다. tools/dev/key.sh로 열쇠를 먼저 두세요. 이 APK는 전달하지 않습니다"; exit 1; }
"$B/aapt2" dump badging "$A" | sed -n '1p' | grep -q "versionName='$V'" || { echo "APK의 버전이 package.json($V)과 다릅니다"; exit 1; }
T=$(mktemp -d); unzip -q "$A" 'assets/public/*' -d "$T"
for f in $(cd dist && find . -type f -name '*.html' -o -type f -name '*.js'); do cmp -s "dist/$f" "$T/assets/public/$f" || { echo "APK 안의 $f가 웹판과 다릅니다"; exit 1; }; done
cp "$A" "release/journal-$V.apk"
"$B/aapt2" dump badging "$A" | sed -n "1s/ platform.*//p"
echo "release/journal-$V.apk $(sha256sum "release/journal-$V.apk" | cut -c1-16) $(stat -c %s "release/journal-$V.apk")바이트"
