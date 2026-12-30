/* 드롭박스 안의 자리와 이름 */

/*
 * 드롭박스 폴더 구조
 *   /Journal/notes/{메모 id}.json   메모 하나에 파일 하나
 *   /Journal/meta.json             폴더, 태그, 잠금 정보
 *   /Journal/resident.json         9.2까지 있던 상주 기기의 소식. 이제 쓰지 않고 한 번 치운다(store/backup.ts)
 *   /Journal/pack/…                새 기기가 먼저 받는 글 묶음. pack.ts에서 다룬다
 *   /Journal/hand.json             고쳐 준 필기에서 배운 것. hand.ts에서 다룬다
 *   /Journal/symbols.json          스케치의 블록 서랍. symbols.ts에서 다룬다
 *   /Journal/gone.json             완전히 지운 메모의 기록. gone.ts에서 다룬다
 *   /Journal/log/{기기}.json       언제 왜 바꾸거나 지웠는지. log.ts에서 다룬다
 *   /Journal/files/{첨부 id}       사진, 도면, 필기, 첨부 파일
 *   /Journal/calendar/{id}.ics   구독하는 달력에서 받은 일정과 휴대폰의 캘린더
 *   /Journal/calendar/edits/{id}.json   휴대폰의 캘린더에 옮길 고친 일정. 맡은 휴대폰이 지운다
 *   /Journal/history/…             이전 버전. history.ts에서 다룬다
 *   /Journal/alerts/…              내가 만든 프로그램이 보낸 알림. alerts.ts에서 다룬다
 *   /Journal/claude/…              AI가 읽을 자료, AI가 넣은 새 메모와 시킨 일. claude.ts에서 다룬다
 *   /Journal/heard/…               휴대폰이 받은 알림을 어느 기기가 맡았는지. 안드로이드의 Heard.java에서 다룬다
 *   /업무위키/…                    wiki.ts에서 다룬다
 *   /Apps/{메일용 앱의 폴더}/…       구글 스크립트가 놓은 메일과 PDF. mail.ts에서 다룬다
 *   /Journal/where.json            암호화했으면 어디에 있는지. keys.ts
 * 암호화한 뒤에는 alerts와 claude, 메일, 업무위키를 뺀 것이 모두 암호화한 폴더에 있다. 경로는 여기 적은 대로 쓰고 safe.ts가 바꾼다.
 */
export const FOLDER = '/Journal';
/** 드롭박스는 대소문자를 가리지 않고, 목록에는 소문자 경로(path_lower)로 알려 준다 */
export const ROOT = FOLDER.toLowerCase();
/** 앱 이름이 리메모이던 3.0까지 쓰던 폴더 */
export const OLD = '/리메모';
const NOTES = `${ROOT}/notes/`;
export const notePath = (id: string) => `${NOTES}${id}.json`;
export const META = `${ROOT}/meta.json`;
export const GONE = `${ROOT}/gone.json`;
export const FILES = `${ROOT}/files/`;
export const filePath = (id: string) => FILES + id;
export const feedPath = (id: string) => `${ROOT}/calendar/${id}.ics`;
export const EDITS = `${ROOT}/calendar/edits/`;
export const feedIdOf = (path: string) => /\/calendar\/([^/]+)\.ics$/.exec(path)?.[1] ?? null;
export const noteIdOf = (path: string) => (path.startsWith(NOTES) && path.endsWith('.json') ? path.slice(NOTES.length, -5) : null);
