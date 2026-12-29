#!/usr/bin/env bash
# 새 컴퓨터(리눅스)에 Journal을 만드는 도구를 마련한다. 이미 있는 것은 건너뛴다.
#
#   tools/dev/setup.sh        꾸러미와 안드로이드 도구
#   tools/dev/setup.sh warm   안드로이드 빌드까지 한 번 해서 Gradle이 받을 것을 미리 받아 둔다
#
# 화면 시험은 Playwright와 Chromium이 따로 있어야 한다.
set -euo pipefail
cd "$(dirname "$0")/../.."
export ANDROID_HOME="${ANDROID_HOME:-/opt/android-sdk}"
for d in . tools/lint; do
  [ -d "$d/node_modules" ] || npm ci --ignore-scripts --no-audit --no-fund --prefix "$d"
done
if [ ! -d "$ANDROID_HOME/platforms/android-36" ] || [ ! -d "$ANDROID_HOME/build-tools/36.0.0" ]; then
  T=$(mktemp -d)
  Z=$(curl -fsS https://dl.google.com/android/repository/repository2-3.xml | grep -oE 'commandlinetools-linux-[0-9]+_latest.zip' | sort -t- -k3 -n | tail -1)
  curl -fsSo "$T/tools.zip" "https://dl.google.com/android/repository/$Z"
  unzip -q "$T/tools.zip" -d "$T"
  # 사용 조건에 동의하고 받는다. 동의한 기록은 $ANDROID_HOME/licenses에 남는다
  (yes || true) | "$T/cmdline-tools/bin/sdkmanager" --sdk_root="$ANDROID_HOME" platform-tools platforms/android-36 build-tools/36.0.0 > "$T/log.txt" 2>&1 || { tail -20 "$T/log.txt"; exit 1; }
fi
[ -f android/local.properties ] || echo "sdk.dir=$ANDROID_HOME" > android/local.properties
[ "${1:-}" != warm ] || tools/dev/apk.sh warm
echo "준비됐습니다"
