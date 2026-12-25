Journal 알림 보내기

직접 만든 프로그램에서 오류가 나면 Journal의 Inbox 맨 위에 고정된 메모로 알립니다.
이 폴더를 지우지 않을 곳에 두세요. 예: C:\Tools\journal-alert

1. 처음 한 번 연결하기
   폴더의 주소창에 cmd를 입력해 명령 창을 열고 아래를 실행합니다.

     journal-alert -Connect

   앱 키는 Journal 설정의 '프로그램 알림 받기'에서 복사합니다.

2. 보내기 (배치 파일, 작업 스케줄러 등)

     C:\Tools\journal-alert\journal-alert "백업 실패" "디스크가 가득 참" -Source 백업
     C:\Tools\journal-alert\journal-alert "백업 실패" -Log C:\backup\log.txt -Source 백업

   앞 명령이 실패했을 때만 보내려면 배치 파일에 이렇게 적습니다.

     backup.exe
     if errorlevel 1 call C:\Tools\journal-alert\journal-alert "백업 실패" "코드 %errorlevel%" -Source 백업

   배치 파일에 한글이 있으면 파일을 UTF-8로 저장하고 맨 위에 chcp 65001 >nul 을 적습니다.

3. 파이썬 프로그램
   journal_alert.py를 프로그램 옆에 복사하고 맨 앞에 두 줄을 넣으면, 오류로 멈췄을 때 저절로 보냅니다.

     import journal_alert
     journal_alert.install("백업")

   원하는 때에 보내려면:

     from journal_alert import send
     send("백업 실패", "디스크가 가득 참", source="백업")

   프로그램을 고치지 않고 감싸서 실행할 수도 있습니다. 오류로 끝났을 때만 마지막 출력을 보냅니다.

     python journal_alert.py run --source 백업 -- python backup.py

4. GitHub Actions처럼 이 컴퓨터가 아닌 곳에서 보내기
   아래를 실행하면 마지막에 나오는 한 줄이 연결 값입니다. 그곳의 비밀값(Secrets) JOURNAL_ALERT_KEY에 넣습니다.

     journal-alert -Connect -Show

   비밀번호처럼 다루고 채팅이나 코드에 적지 마세요.

알아 둘 것
- 연결할 때와 같은 윈도우 사용자로 실행해야 합니다. 작업 스케줄러에서 SYSTEM으로 돌리면 연결 정보를 풀지 못합니다.
- 이 연결은 드롭박스에 쓰기만 할 수 있고 메모를 읽지 못합니다. 필요 없어지면 드롭박스의 '연결된 앱'에서 끊습니다.
  (같은 앱 이름을 쓰는 Journal의 연결도 함께 끊기므로 Journal을 다시 연결해야 합니다.)
- 보내지 못한 알림은 이 컴퓨터에 두었다가 다음 알림을 보낼 때 함께 보냅니다.
