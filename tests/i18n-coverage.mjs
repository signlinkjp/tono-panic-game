import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

/* Load the classic i18n script the way the page does, without a browser. */
const context = { window: {} };
vm.createContext(context);
vm.runInContext(fs.readFileSync(new URL('../js/i18n.js', import.meta.url), 'utf8'), context);
const I18N = context.window.I18N;
assert(I18N && Array.isArray(I18N.langs) && I18N.langs.length === 12, '12 languages expected');

const online = [
  'onlineTitle', 'onlineFreeNote', 'onlineQr', 'onlineQrJoin', 'onlineProNote', 'onlineQuick',
  'onlineRoomCreate', 'onlineRoomJoin', 'onlinePlayers', 'onlineCodeHint', 'onlineCopy',
  'onlineStart', 'onlineCancel', 'proLock', 'proOwnedTag', 'netConnecting', 'netWaiting',
  'netAllReady', 'netHostWait', 'netChecking', 'netInvalidCode', 'netCopied', 'netConnLost',
  'netHostLeft', 'netOppLeft', 'netTimeout', 'netStartFail', 'netInvalidMatch', 'netJoinInvite',
  'netRoomCode', 'netRoomFull'
];
const pro = ['proTitle', 'proNote', 'f1', 'f2', 'f3', 'f4', 'proBuy', 'proRestore', 'proOnce',
  'proOwnedNote', 'proWebOnly', 'proPurchasing', 'proBought', 'proPending', 'proFailed',
  'proRestoring', 'proRestored', 'proRestoreNone'];

const missing = [];
for (const lang of I18N.langs) {
  for (const key of [...online, ...pro]) {
    const value = I18N.t[lang.code] && I18N.t[lang.code][key];
    if (typeof value !== 'string' || value.trim() === '') missing.push(`${lang.code}:${key}`);
  }
}
assert.deepEqual(missing, [], 'missing translations: ' + missing.join(', '));
/* A stray {placeholder} that no call supplies would show braces to the player. */
for (const lang of I18N.langs) {
  const room = I18N.t[lang.code].netRoomCode;
  assert(room.includes('{code}'), `${lang.code}: netRoomCode lost its {code} placeholder`);
}
console.log(`PASS i18n ${I18N.langs.length} languages x ${online.length + pro.length} online/PRO keys`);
