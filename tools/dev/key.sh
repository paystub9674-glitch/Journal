#!/usr/bin/env bash
# 서명 열쇠를 제자리에 둔다: tools/dev/key.sh 열쇠.zip
#
# zip에는 journal.keystore와 keystore.properties가 들어 있다. 저장소에는 없고 만든 사람이 따로 보관한다.
# 두 파일 모두 .gitignore에 있어 올라가지 않는다. 안에 든 비밀번호는 화면에 찍지 않는다.
set -euo pipefail
zip=$(realpath "$1")
cd "$(dirname "$0")/../../android"
for f in app/journal.keystore keystore.properties; do
  git check-ignore -q "$f" || { echo "$f가 저장소에 올라갈 수 있는 자리입니다. 두지 않았습니다"; exit 1; }
done
umask 077
unzip -p "$zip" journal.keystore > app/journal.keystore
unzip -p "$zip" keystore.properties > keystore.properties
echo '서명 열쇠를 두었습니다. tools/dev/apk.sh가 예전 앱과 같은 열쇠인지 확인합니다'
