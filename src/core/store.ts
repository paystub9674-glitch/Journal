/**
 * 화면이 보는 상태와, 그것을 바꾸는 모든 일. 하는 일마다 store/ 안의 파일로 나누어 두었고, 화면은 여기에서만 가져다 쓴다.
 * 고치는 일은 모두 store/disk.ts의 mutate를 거친다. 저장소에 먼저 적고, 적힌 것을 화면에 보인다.
 */
export {
  getState, useStore, useNotes, onToast, toast, undoLast, setSettings, type ViewMode, type CalView, type Theme, type Settings, type SyncState, type SafeState,
  type State, type Toast
} from './store/state';
export { bring, complete } from './store/disk';
export { beginEditing, listVersions, readVersion, restoreVersion, allLogs, setDeviceName, searchLost, bringBack, lookMissing, peekLost } from './store/history';
export {
  addNote, addNotes, keepTagged, keepTagsToFolders, patchNotes, setTitle, setContent, setReadOnly, forkCopy, placeNotes, setColor, setPinned, placeIn, moveToFolder, isAway,
  awayFolder, putAway, takeOut, setFav, setUnseen, setNoWeb, setTrashed, deleteForever, holdNote, finishEditing, openDiary, putLedger
} from './store/notes';
export { setReminder, remindNotes, clearReminder, acknowledge, snooze, moveBell, setFiredHandler } from './store/bells';
export { setFinder, setOpenHandler, setSearchHandler, setGoHandler, setPairHandler } from './store/phone';
export { setSort, addFolder, ensureFolder, labelFolder, renameFolder, canNest, nestFolder, nestFolders, orderFolder, removeFolders, mergeFolders, keptIn, allowFolders, setKeep, addTag, renameTag, removeTag, tagNotes } from './store/folders';
export { putFeed, editPresets, removeFeed, saveFeed, readPhone, connectPhone, showAccount, changeEvent, setTidy } from './store/feeds';
export { attach, addPaper, giveAttachment, saveInk, rescueInk, readInk, setDerived, learnHand, clearHand, saveSymbols, removeSymbols, saveTune, dropUnused, readAttachment } from './store/files';
export { setWeb, savePage, dropPage, readPage, hideWeb, showWeb, unlinked, dropUnlinked, addKeywords, removeKeyword, addAutoKeywords, linkNotes, unlinkNotes, tieEvent, untieEvent, healTie, moveTies, answer, mergeNotes } from './store/links';
export { clearAsked, acceptAsked, denyAsked, undoAsked, askedList, isLight } from './store/asked';
export { lockNow, touchVault, setupVault, unlockVault, keepFinger, openFinger, changeVaultPassword, readSecret, duplicate, setLocked } from './store/vault';
export { syncNow, online, outside, safeRoot } from './store/session';
export { openSafe, prepareSafe, startSafe, stopSafe, startUndo, stopUndo, renewSafe, safeDevices } from './store/safe';
export { shutRoom, unsentNow } from './store/room';
export { AGAIN, enter, handedToMe, letIn, taken, takeBack, relink, logoutAll, logout, connect, disconnect } from './store/enter';
export { setAlertHandler, testAlert, setSyncedHandler, settleHeld } from './store/sync';
export { saveBackup, applyBackup, backedUp, sweepResident } from './store/backup';
export { fetchMail, holdMail, linkMail } from './store/mail';
export { openWiki, editWiki } from './store/wiki';
export { settleFork, sideOf, type Settle } from './store/forks';
export { reviveNote, init } from './store/start';
export { rulesAt, setRule, resetRules, resting, toFetch, keepUp, setFetchedHandler, fetchOpened, opens, lists, hovers, sendNow, usage, clearSlot, SLOTS, type Slot, type Use, type Rest } from './store/keep';
export { useWhere, useCount } from './store/have';
/** 이 첨부를 인터넷 없이 바로 읽을 수 있는지 */
export { hasFile } from './db';
