/** 드롭박스와 맞추는 일. 하는 일마다 sync/ 안의 파일로 나누어 두었고, 다른 곳에서는 여기에서만 가져다 쓴다. 폴더 구조는 sync/paths.ts에 적어 두었다. */
export { ROOT, notePath, filePath, feedPath, noteIdOf } from './sync/paths';
export { loadMeta, editMeta, queueDelete, remapMeta } from './sync/meta';
export { loadBad, parseNote, type Bad } from './sync/bad';
export { leaveCopy, fetchNote, markSent } from './sync/notes';
export { letGo } from './sync/gone';
export { loadHeld, answerHeld, type Held } from './sync/held';
export { waitingEdits, queueEdit, onEdits, type Waiting } from './sync/events';
export { type Follow } from './sync/pull';
export { MovedError, MovingError } from './sync/moved';
export { syncOnce, moveIn, forgetRemote } from './sync/round';
