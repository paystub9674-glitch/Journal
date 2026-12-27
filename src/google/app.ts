/*
 * 구글 드라이브로 백업할 때 쓰는 값. vite.config.ts도 이 파일을 읽으므로 화면에서만 되는 것은 쓰지 않는다.
 */
/** 구글 클라우드에서 만든 웹용 클라이언트 ID. 비밀값이 아니다. 비어 있으면 백업을 시작할 수 없다(README의 준비 순서). */
const BUILT = '';
export const GOOGLE_ID: string = import.meta.env?.VITE_GOOGLE_ID ?? BUILT;
/** Journal이 만든 파일만 보고 고칠 수 있는 권한. 드라이브의 다른 파일은 이름도 볼 수 없다. */
export const SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const API: string = import.meta.env?.VITE_GOOGLE_API ?? 'https://www.googleapis.com';
/** 이 프로그램이 구글로 연결할 수 있는 주소는 이것으로 시작하는 것뿐이다 */
export const driveUrls = (id = GOOGLE_ID, api = API): string[] => (id ? [`${api}/drive/v3/`, `${api}/upload/drive/v3/`] : []);
