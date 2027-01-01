# Journal 작업 안내

혼자 쓰는 메모 앱. PC 웹과 안드로이드, 드롭박스로 동기화한다. 가장 중요한 것은 신뢰성과 안정성이다.
이 파일은 대화마다 저절로 읽힌다. 짧게 유지하고, 자세한 것은 코드와 `docs/`에 둔다.

## 시작할 때

1. `docs/plan-9.md`에서 이번 버전 부분만 읽는다.
2. 개인적인 약속(기기, 계정, 하지 말 것)은 여기 없다. 사용자가 서명 열쇠와 함께 새 대화에 첨부하는 `Journal_인계_개인.md`에 있다. 첨부가 없으면 달라고 한다.
3. `node_modules`나 안드로이드 도구가 없으면 `tools/dev/setup.sh`(15초쯤). 이어서 `tools/dev/setup.sh warm`을 배경에서 돌려 두면 나중에 APK를 만들 때 기다리지 않는다.
4. 결과물을 바로 만들지 않는다. 코드와 자료를 살핀 뒤 카드로 여러 가지를 묻고 답을 받아 만든다. 이미 `docs/`에 적힌 답은 다시 묻지 않는다.
5. 답은 한국어로, 쉬운 말로 한다. GitHub, 구글, Firebase 설정은 개념을 먼저 말하고 주소와 누를 단추를 차례로 적는다.

버전 하나에 대화 하나. 게시가 끝나면 이 파일과 `docs/`를 고쳐 올리고 다음 버전은 새 대화에서 하자고 말한다.

## 토큰과 시간 아끼기

- 큰 파일을 통째로 읽지 않는다: `README.md`(69KB), `src/sheet/board.ts`, `src/sheet/SheetView.tsx`, `src/ui/app/Journal.tsx`, `src/styles.css`. `grep -n`으로 찾고 그 줄만 본다. 줄이 길면 `cut -c1-200`.
- 만드는 동안은 고친 곳의 시험만, 모두 돌리는 것은 게시 직전 한 번, 게시한 웹에서는 핵심 열 묶음.
- 화면 그림은 글로 확인할 수 없을 때만 보고, 여러 장은 하나로 이어 붙여 한 번에 본다.
- 오래 걸리는 명령은 배경에서 돌리고 끝났다는 알림을 기다린다. 기록은 파일에 두고 실패한 줄만 본다.

## 명령

```
npx tsc --noEmit -p .              타입 (시험은 -p test)
npx vitest run test/이름.test.ts    단위 시험 하나
npm run lint                       ESLint
tools/dev/e2e.sh list keys         화면 시험 (이름은 tools/dev/e2e.txt, 설명은 README의 '명령')
tools/dev/e2e.sh all               모두, 배경에서. 먼저 npm run build와 build:single
tools/dev/key.sh 열쇠.zip           사용자가 대화에 올린 서명 열쇠를 제자리에
tools/dev/apk.sh                   웹판 둘, 서명한 APK, 자바 시험, 만든 것 확인. 열쇠가 없으면 `plain`을 붙인다
```

- 화면 시험은 가짜 드롭박스와 가짜 구글로만 한다. `LIVE`일 때도 드롭박스는 가짜다.
- 시험이 도는 동안 `src/`와 `package.json`을 고치지 않는다. 같은 시험을 동시에 두 번 돌리지 않는다.
- 화면에 새로 넣은 것은 `test/e2e-*.mjs`에, 셈은 `test/*.test.ts`에 시험을 더하고 `tools/dev/e2e.txt`에 적는다.

## 꼭 지킬 것

- 이 저장소는 공개다. 메모 내용, 이름, 이메일, 직장, 계정, 비공개 주소, 토큰, 예약 작업 id, 다른 비공개 저장소의 이름을 코드, 시험, 커밋, 문서에 넣지 않는다. 시험에는 `example.com`과 지어낸 값만 쓴다.
- 서명 열쇠(`android/app/journal.keystore`, `android/keystore.properties`)는 올리지 않고, 내용을 화면에 찍지 않는다. 열쇠가 바뀌면 지금 앱 위에 설치할 수 없다. `apk.sh`가 지문을 확인한다.
- 서명 열쇠는 사용자가 직접 GitHub의 `apk` 환경에도 넣어 둔다(2027-01-01에 정함). 그 값을 읽거나 옮기는 단계를 더하지 않고, `apk.yml`에서 꾸러미의 코드가 도는 `make`에는 비밀값을 주지 않는다.
- APK는 대화로 전달하고, 드롭박스 `/Journal/app`에도 `journal-버전.apk`로 두어야 앱의 '새 버전 확인'이 찾는다. GitHub 릴리스에는 올리지 않는다.
- 저장된 자료는 사용자만 볼 수 있어야 한다. 드롭박스 말고 다른 곳으로 보내지 않는다. 오류 기록과 `/Journal/claude` 사본에 제목, 토큰, 주소, 캘린더 계정, 필기 표본이 새지 않게 한다.
- 돈이 드는 기능(Claude API 등)을 넣지 않는다.
- AI가 있던 메모를 바꾸는 일은 모두 Proposal에서 확인받는다. 바로 하는 것은 새 메모 만들기뿐이다.
- `tools/mail/journal-mail.gs`의 `COMPANY`와 `DROPBOX`는 늘 비워 둔다. 설정의 '스크립트 복사'가 채운다. 이미 붙여 넣은 스크립트는 저절로 바뀌지 않으므로, 놓는 자리와 `mail.json`의 모양을 바꾸면 예전 것도 읽어야 한다.
- 기기의 자료를 바꾸는 일은 되돌릴 수 있게 한다. 삭제는 견주어 확인한 다음에 한다.
- 커밋, 코드, 문서에 AI 모델의 이름이나 번호를 적지 않는다(대화의 안내가 시키는 커밋 끝 줄은 예외).

## 화면의 약속

- 무채색 위주(순수한 회색). 리마인더와 즐겨찾기만 노랑, 토요일 파랑, 일요일 빨강. 켜진 아이콘은 `--lit`으로 빈틈없이 채운다. 글꼴은 나눔스퀘어 네오.
- '노트'가 아니라 '메모', '잠근'이 아니라 '잠겨진', 사본은 '…의 복사본'.
- 카드형과 목록형은 카드, 계층형의 줄은 직각. 카드 높이는 너비의 130%. 검색 칸은 자리를 다툴 때 가장 먼저 줄인다.
- 1차 로그인 전과 1차 화면에는 무슨 프로그램인지 짐작할 말을 넣지 않는다. 1차에서는 아무것도 저장하지 않는다.
- 할 일(To do) 기능, 터미널 테마, 띄어쓰기 자동 고침, 필기를 글자로 바꾸기는 없앴거나 넣지 않기로 한 것이다. 되살리지 않는다.
- 원래 있던 펜의 느낌은 바꾸지 않는다. `v`가 없는 예전 필기는 예전 방법으로 그린다.
- 단축키는 `src/ui/keys.ts` 한곳에서 정하고 설정의 단축키 탭과 README의 표도 함께 고친다. 브라우저가 가로채는 것(Ctrl+T, W, N, Tab, PgUp, PgDn, Ctrl+Shift+N, T)은 탭에서 오지 않는다.

## 코드 지도

| 곳 | 하는 일 |
|---|---|
| `src/core/model.ts`, `db.ts`, `shape.ts` | 자료의 모양, 기기 저장소, 받은 자료의 모양 검사 |
| `src/core/sync/`, `dropbox.ts`, `safe.ts`, `move.ts` | 동기화, 드롭박스, 암호화 폴더. 까닭 없이 없어진 메모를 묻고 되살리는 것은 `sync/held.ts`, 최근에 사라진 메모를 모아 보이는 것은 `missing.ts` |
| `src/core/store/` | 화면이 부르는 일(메모, 폴더, 파일, 설정, 시작) |
| `src/core/keep.ts`, `line.ts`, `store/keep.ts`, `store/have.ts` | 첨부를 언제 받고 올릴지의 셈, 지금의 통신과 절전 모드, 받기와 비우기, 파일이 이 기기에 있는지 |
| `src/core/claude.ts`, `alerts.ts`, `routine.ts` | AI용 글 사본, 새 메모와 지시, 프로그램 알림, 예약 정리. 시킨 일을 하는 것은 `store/asked.ts` |
| `src/core/mail.ts`, `store/mail.ts`, `tools/mail/` | 메일의 PDF. 구글 스크립트가 드롭박스에 놓고 `mail.ts`가 메모로 만든다 |
| `src/core/room/`, `relay*.ts`, `pair.ts` | QR 1차 로그인 |
| `src/ui/app/Journal.tsx`, `NoteList.tsx`, `SelectionBar.tsx` | 주 화면, 목록, 여러 개 고른 때의 막대 |
| `src/ui/HoverTools.tsx`, `Sidebar.tsx`, `Popover.tsx`, `Wide.tsx`, `ScrollThumb.tsx` | 메모의 단추와 더보기, 폴더 메뉴, 작은 창, 넓은 창, 굴림 막대 |
| `src/ui/keys.ts`, `spot.tsx`, `clip.ts`, `app/NoteSpot.tsx`, `app/FolderItems.tsx` | 단축키, 우클릭 메뉴, 메모 잘라 내기와 복사 |
| `src/editor/` | 메모 편집기(TipTap), 메모 메뉴, 서식 도구. 표는 `table.tsx`(화면)와 `rows.ts`(셈), 받은 글로 바꾸면서 고른 자리를 지키는 것은 `renew.ts` |
| `src/web/` | 주소의 썸네일, 페이지 저장 |
| `src/sheet/` | 스케치, 필기, 제도, PDF, DWG. `board.ts`가 중심이고 나누지 않는다. 원은 `circle.ts`, 제도의 명령은 `keys.ts`, 두 곳에서 고친 필기를 합치는 것은 `over.ts`의 `meld`, 두 창을 바로 맞추는 것은 `twin.ts` |
| `src/ui/Calendar*.tsx`, `Months.tsx`, `RangePop.tsx`, `EventSheet.tsx` | 캘린더, 여러 날의 일정을 모은 창 |
| `android/app/src/main/java/` | 동기화 일꾼, 위젯, 알림, 캘린더. 통신과 전원은 `Line.java`, 새 창은 `WindowActivity.java` |
| `src/styles.css` | 모든 모양 |
| `tools/font/` | 앱과 PDF의 글꼴 만들기 |

드롭박스 안의 자리는 `src/core/sync/paths.ts` 맨 위에 모두 적혀 있다.

## 게시

1. 버전: `package.json`, `package-lock.json`의 맨 위 두 곳, `android/app/build.gradle`의 `versionCode`(하나 올림)와 `versionName`.
2. `CHANGELOG.md`에 바뀐 점, README의 '하는 일'과 단축키 표.
3. 타입 둘, lint, `npm run safe`, `e2e.sh all`, `apk.sh`.
4. 새 루트 파일이나 시험이 읽는 안드로이드 파일을 더했으면 `.dockerignore`에 `!`로 적는다. GitHub는 거기 적은 것만 가지고 만든다.
5. 비밀값이 섞이지 않았는지 `git diff origin/main`을 훑고 `main`에 바로 푸시한다. 다른 가지와 태그는 올리지 않는다(태그는 403).
6. `gh api repos/paystub9674-glitch/Journal/actions/runs`로 pages가 끝난 것을 보고 `e2e.sh live`.
7. APK를 대화로 보낸다. 드롭박스 `/Journal/app`에는 `build.gradle`이 바뀐 푸시마다 `.github/workflows/apk.yml`이 만들고 서명해 넣는다. 끝났는지 `actions/runs`에서 보고, 비밀값이 없어 실패했으면 README의 'GitHub가 설치 파일을 넣게 하기'를 안내한다. 급하면 손으로 넣는다: 클라우드 대화의 드롭박스 커넥터는 글 파일만 만들 수 있어 APK를 올리지 못하므로(-32021), 그때는 사용자에게 PC 웹의 설정 > 일반에 있는 '설치 파일 넣기' 칸에 끌어 놓게 안내한다. 그 폴더의 `second.json`은 건드리지 않는다. GitHub에서 릴리스를 만드는 링크를 안내한다.

## 겪은 실수

- 두 대화가 같은 버전을 함께 고친 적이 있다(9.4.1). 고치기 시작할 때와 푸시하기 전에 `git fetch`로 `origin/main`을 본다.
- 고르던 손가락이 본문 밖으로 나가면 웹 엔진도 스스로 화면을 넘긴다. 브라우저 시험에는 나타나지 않으므로 빠르기가 이상하면 휴대폰에서 먼저 본다.
- 드롭박스 `/Journal`에 파일을 직접 두지 않는다. 9.0까지는 암호화한 뒤 앱이 모르는 파일을 지웠고, 인계 문서가 그렇게 사라졌다. 9.1에서 고쳤지만 9.0을 쓰는 기기가 하나라도 남아 있으면 지워진다. `app`, `claude`, `alerts` 폴더만 괜찮다.
- 지속 시간을 잴 때는 `performance.now()`를 쓴다.
- 줄바꿈이 CRLF인 파일이 있다. 파이썬으로 고칠 때 `open(newline='')`.
- `rm -rf $변수/…`는 막힌다. 내가 만든 것만 구체적인 경로로 지운다.
- 되돌리기는 0.5초 안의 일을 한 묶음으로 본다. 표를 고치는 일처럼 하나씩 되돌려야 하면 앞뒤를 `closeHistory`로 나눈다.
- 한 트랜잭션에서 표의 행과 열을 여러 번 고치면 자리를 두 번 옮겨 셈한다. `rows.ts`의 `once`를 쓴다.
- 스케치 화면은 메모 창(`.modal`) 안에 그려진다. 글쇠를 받을지 가릴 때 `.modal`로 막지 않는다.
- 앱을 닫아 둔 동안 화면 없는 웹 페이지를 돌리는 방식(상주 기기)은 9.2.1에서 없앴다. 화면이 꺼지면 안드로이드가 페이지를 얼려 원인을 알기 어려운 오류가 이어졌다. 다시 만들지 않는다. 앱을 닫아 둔 동안의 일은 `SyncWorker.java`에서만 한다.
- 기기 저장소의 메모는 감싸여 있어 시험에서 바로 읽을 수 없다. 가짜 드롭박스의 `mock.json`으로 보고, 경로는 소문자로 묻는다.
- `test/many.test.ts`가 가끔 떨어지면 다시 돌려 넘기지 않는다. `SEED=그 번호 SAME=1 MANY=59 TRACE=1`로 되풀이해 까닭을 찾는다. 2027-01-01에는 가짜 드롭박스가 목록의 쪽을 잘못 나눈 것이었다.
- `e2e web`은 여럿이 함께 돌 때 첫 화면이 늦어 떨어질 수 있다. 혼자 다시 돌려 본다.
- 창(탭)이 둘일 수 있다. 창마다 들고 있는 것(`openHere`, 모듈 변수)만 보고 지우거나 덮어쓰지 않는다. 필기는 바탕(`was`)을 대고 저장하고, 메모를 다른 창이 열어 두었는지는 `store/notes.ts`의 `elsewhere`로 본다. 안드로이드의 정적 변수도 두 화면이 함께 쓴다.
- 받은 자료의 모양 검사(`shape.ts`)를 조이면 멀쩡한 자료가 소리 없이 버려진다. 9.3까지 이름에 빗금이 든 블록이 그렇게 사라졌다. id의 규칙은 만드는 쪽을 먼저 보고 정한다.
- Robolectric에서 멈춘 화면은 `restart()`로 되돌린다. `start()`로 되돌리면 다음 `stop()`에 `onStop`이 오지 않는다.
- 글꼴이나 글자 크기를 바꾸면 휴대폰(360, 384, 393)에서 짧은 이름표가 꺾이지 않는지 본다. 나눔스퀘어 네오는 예전 글꼴보다 한글이 4%, 숫자가 11% 넓다.
- `styles.css`는 한 파일이라 `.wide`, `.held`처럼 흔한 이름은 다른 화면의 모양과 겹친다(9.5에서 두 번). 새 이름은 먼저 `grep -n`으로 있는지 보고, 시험이 통과해도 그림으로 자리를 한 번 본다.
- 열린 메모의 글을 받은 글로 바꿀 때 `setContent`를 바로 쓰면 고른 자리가 풀린다. `renew.ts`를 쓴다.
