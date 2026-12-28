/* QR 로그인 전달함의 주소. vite.config.ts도 이 파일을 읽으므로 다른 파일을 끌어오지 않고, 화면에서만 되는 것도 쓰지 않는다. */
/** Firebase 프로젝트의 ID. 비밀값이 아니다. 비어 있으면 코드를 옮겨 적어 로그인한다. */
const BUILT = 'journal-2e192';
export const PROJECT: string = import.meta.env?.VITE_RELAY ?? BUILT;
/** 이 프로그램이 전달함으로 연결할 수 있는 주소는 이것으로 시작하는 것뿐이다 */
export const relayUrl = (project = PROJECT, api: string = import.meta.env?.VITE_RELAY_API ?? 'https://firestore.googleapis.com') =>
  project && `${api}/v1/projects/${project}/databases/`;
