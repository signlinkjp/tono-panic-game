/**
 * NIN×2 — what FREE and PRO may do, in one place.
 *
 * FREE : 初級（朝の道場）・中級（お昼のお寺）のひとり／同一端末1〜4人、
 *        および QR 通信対戦（2人・初級／中級）
 * PRO  : 無料のすべて＋上級（夜のお城）／クイック対戦（2人）／
 *        ルーム作成・参加（2〜4人）
 *
 * `pro` is the verified entitlement from StoreKit 2 (js/pro.js). Every caller
 * passes it explicitly, so a stale or hand-written localStorage value cannot
 * open a paid mode by itself.
 */

export const FREE_STAGES = Object.freeze(['morning-dojo', 'noon-temple']);
export const STAGES = Object.freeze(['morning-dojo', 'noon-temple', 'night-castle']);
export const MODES = Object.freeze(['local', 'qr', 'quick', 'room']);

export function allowed(mode, stage, count, pro = false) {
  if (!STAGES.includes(stage) || !Number.isInteger(count) || count < 1 || count > 4) return false;
  const paid = pro === true;
  if (mode === 'local') return FREE_STAGES.includes(stage) || paid;
  if (mode === 'qr') return FREE_STAGES.includes(stage) && count === 2;
  if (mode === 'quick') return paid && count === 2;
  if (mode === 'room') return paid && count >= 2 && count <= 4;
  return false;
}

/** Player slot ids are 24 hex characters (96 random bits). */
export const idOK = (id) => typeof id === 'string' && /^[a-f0-9]{24}$/.test(id);

/** Human-typed room / QR codes: 6 characters, no 0/o/1/l/i confusion. */
export const CODE_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz';
export const codeOK = (code) => typeof code === 'string' && /^[a-z0-9]{6}$/.test(code) && !/[01loi]/.test(code);
export const newCode = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
};

export const rosterOK = (ids, max) =>
  Array.isArray(ids) && ids.length >= 2 && ids.length <= max && ids.every(idOK) && new Set(ids).size === ids.length;

export const inputOK = (p, n) =>
  p && Number.isSafeInteger(p.seq) && p.seq >= 0 &&
  ((p.action === 'hold' && typeof p.value === 'boolean') ||
   (p.action === 'tap' && Number.isInteger(p.value) && p.value >= 0 && p.value < n));

export const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');

export function pairFor(ids, id) {
  const a = [...new Set(ids.filter(idOK))].sort();
  const i = a.indexOf(id);
  if (i < 0) return null;
  const p = a.slice(i - (i % 2), i - (i % 2) + 2);
  return p.length === 2 ? p : null;
}
