#!/usr/bin/env bash
# 화면 시험을 나란히 돌리고 결과만 짧게 보여 준다.
#
#   tools/dev/e2e.sh list keys      이름을 적은 것만 (이름은 tools/dev/e2e.txt)
#   tools/dev/e2e.sh all            모두. 게시하기 직전에 한 번만, 배경에서 돌린다
#   tools/dev/e2e.sh live           게시한 웹에서 핵심 열 묶음
#   tools/dev/e2e.sh live-all       게시한 웹에서 돌릴 수 있는 것 모두
#
# 자세한 기록은 $OUT/logs/이름.txt에 남는다. DWG에 도면 파일의 경로를 주면 도면 시험이 그 파일도 쓴다.
# 같은 이름을 동시에 두 번 돌리지 않는다. 포트를 나눠 쓰므로 서로 막는다.
set -uo pipefail
cd "$(dirname "$0")/../.."
export OUT="${OUT:-test-shots}" DWG="${DWG:-}"
LIST=tools/dev/e2e.txt
jobs=4
case "${1:-}" in
  '') sed -n '2,11p' "$0"; exit 2 ;;
  all) set -- $(cut -d'|' -f1 "$LIST") ;;
  live) export LIVE=https://paystub9674-glitch.github.io/Journal/; set -- e2e room87 safe inbox organize write list cal drive ink; jobs=2 ;;
  live-all) export LIVE=https://paystub9674-glitch.github.io/Journal/; set -- $(cat tools/dev/live.txt); jobs=3 ;;
esac
# 모의 드롭박스는 이 컴퓨터 안에 있다. 게시한 웹을 볼 때만 프록시로 나간다
[ -n "${LIVE:-}" ] || unset HTTPS_PROXY https_proxy
export LOGS="$OUT/logs${LIVE:+-live}"
mkdir -p "$LOGS"
one() {
  local cmd log="$LOGS/$1.txt" code
  cmd=$(grep "^$1|" tools/dev/e2e.txt | cut -d'|' -f2-)
  [ -n "$cmd" ] || { echo "없는 이름: $1"; return 1; }
  timeout "${LIMIT:-280}" bash -c "$cmd" > "$log" 2>&1
  code=$?
  [ $code = 0 ] && { echo "통과 $1 ($(grep -c '^ok' "$log"))"; return 0; }
  echo "실패 $1 (끝난 값 $code)"
  grep -E '^FAIL|Error|EADDRINUSE' "$log" | head -8 | cut -c1-300 | sed 's/^/    /'
  return 1
}
export -f one
printf '%s\n' "$@" | xargs -P "$jobs" -I{} bash -c 'one "$1"' _ {}
code=$?
[ $code = 0 ] && echo "모두 통과: $#묶음" || echo "실패한 묶음이 있습니다"
exit $code
