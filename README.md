# 리메모

보관한 메모도 알림 시각이 되면 보관함에서 나와 다시 보이는 개인용 메모 앱. PC(웹)와 안드로이드에서 쓰고 드롭박스로 동기화한다.

## 구조

- `src/core/reminders.ts` 알림과 보관함 규칙 (`settle`)
- `src/core/sync.ts`, `merge.ts` 드롭박스 동기화와 기기 간 병합
- `src/core/vault.ts` 메모 잠금 (AES-GCM)
- `src/core/keepImport.ts` 구글 킵(테이크아웃 zip) 가져오기
- `src/editor`, `src/ui` 화면
- `android/app/src/main/java/com/rememo/app` 휴대폰 알람, 알림창, 15분마다 드롭박스 확인

드롭박스에는 `/notes/{id}.json`, `/meta.json`, `/files/{첨부}`로 저장된다.

## 명령

```bash
npm install
npm run dev                  # 개발용 실행
npm run build                # 웹 배포용 (dist)
npm run build:single         # HTML 파일 하나로 (dist-single)
npx cap sync android && cd android && ./gradlew :app:assembleRelease   # APK
```

시험:

```bash
npx vitest run
node test/e2e.mjs
node test/e2e-keep.mjs
cd android && ./gradlew :app:testDebugUnitTest
```

`test/e2e*.mjs`는 Playwright가 있어야 한다. APK를 새로 만들 때는 `android/app/build.gradle`의 `versionCode`를 올린다. 서명 열쇠(`android/app/rememo.keystore`)와 비밀번호(`android/keystore.properties`)는 저장소에 없으며, 따로 보관한 것을 그 자리에 두어야 설치된 앱 위에 업데이트된다.
