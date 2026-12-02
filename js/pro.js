/**
 * NIN×2 — PRO entitlement (iOS StoreKit 2, one non-consumable).
 *
 * Product: jp.signlink.nin2.pro (NON_CONSUMABLE, ¥300)
 *
 * The only thing that can turn PRO on is a verified StoreKit transaction
 * (`Transaction.currentEntitlements` inside NIN2ProPlugin.swift) or a
 * verified purchase/restore answer. The last good answer is cached so the
 * title screen unlocks instantly on the next launch, and is revoked as soon
 * as StoreKit reports no entitlement.
 *
 * On the web there is no purchase path: the PRO sheet explains that the
 * unlock is bought in the iOS app. (The purchase is tied to the Apple ID,
 * and this build has no server receipt store to carry it across.)
 */
import { allowed, FREE_STAGES, STAGES } from './net/policy.js';

const PRODUCT_ID = 'jp.signlink.nin2.pro';
const STORE_KEY = 'nin2_pro_v1';

const state = {
  pro: false,
  source: 'none',
  native: false,
  price: '',
  priceLoaded: false,
  busy: false,
  message: '',
  messageKey: '',
  lastError: ''
};

const $ = (sel) => document.querySelector(sel);

function nativePlatform() {
  const cap = window.Capacitor;
  return Boolean(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());
}

function plugin() {
  const cap = window.Capacitor;
  const p = cap && cap.Plugins && cap.Plugins.NIN2Pro;
  return p && typeof p.purchase === 'function' ? p : null;
}

function t(key) {
  try {
    return (window.TONO && typeof window.TONO.t === 'function' && window.TONO.t(key)) || key;
  } catch (e) {
    return key;
  }
}

function setMessage(key, extra) {
  state.messageKey = key || '';
  state.message = key ? t(key) : '';
  if (extra) state.message += ' ' + extra;
  syncUI();
}

function announce() {
  window.dispatchEvent(new CustomEvent('nin2pro:change', { detail: { pro: state.pro, source: state.source } }));
}

function grant(on, source) {
  const was = state.pro;
  state.pro = Boolean(on);
  state.source = on ? source || 'appstore' : 'none';
  try {
    if (state.pro) localStorage.setItem(STORE_KEY, '1');
    else localStorage.removeItem(STORE_KEY);
  } catch (e) { /* private mode */ }
  if (was !== state.pro) announce();
  syncUI();
}

/** Ask StoreKit for the current, verified entitlement. */
async function refresh() {
  state.native = nativePlatform();
  if (!state.native || !plugin()) {
    state.native = state.native && Boolean(plugin());
    grant(false, 'none');
    return false;
  }
  try {
    const answer = await plugin().entitlement({ productId: PRODUCT_ID });
    grant(answer && answer.purchased === true, answer && answer.source);
    state.lastError = answer && answer.diag ? String(answer.diag) : '';
    if (!answer || answer.purchased !== true) setMessage('');
    return state.pro;
  } catch (error) {
    state.lastError = String((error && error.message) || error || '');
    return state.pro; /* keep the cached answer if StoreKit cannot answer now */
  }
}

async function loadPrice() {
  if (!state.native || !plugin()) return '';
  try {
    const answer = await plugin().getProducts({ ids: [PRODUCT_ID] });
    const product = answer && Array.isArray(answer.products) ? answer.products[0] : null;
    if (product && product.displayPrice) {
      state.price = product.displayPrice;
      state.priceLoaded = true;
      if (!state.lastError && answer.diag) state.lastError = String(answer.diag);
      syncUI();
      return state.price;
    }
    if (answer && answer.diag) state.lastError = String(answer.diag);
  } catch (error) {
    state.lastError = String((error && error.message) || error || '');
  }
  return '';
}

async function purchase() {
  if (state.busy) return false;
  if (!state.native || !plugin()) {
    setMessage('proWebOnly');
    return false;
  }
  state.busy = true;
  setMessage('proPurchasing');
  try {
    const answer = await plugin().purchase({ productId: PRODUCT_ID });
    if (answer && answer.purchased === true) {
      grant(true, 'appstore');
      setMessage('proBought');
      return true;
    }
    if (answer && answer.pending === true) setMessage('proPending');
    else if (answer && answer.reason === 'cancelled') setMessage('');
    else setMessage('proFailed', answer && answer.reason ? String(answer.reason) : '');
    return false;
  } catch (error) {
    setMessage('proFailed', String((error && error.message) || error || ''));
    return false;
  } finally {
    state.busy = false;
    syncUI();
  }
}

async function restore() {
  if (state.busy) return false;
  if (!state.native || !plugin()) {
    setMessage('proWebOnly');
    return false;
  }
  state.busy = true;
  setMessage('proRestoring');
  try {
    const answer = await plugin().restore({ productId: PRODUCT_ID });
    if (answer && answer.purchased === true) {
      grant(true, 'appstore');
      setMessage('proRestored');
      return true;
    }
    grant(false, 'none');
    setMessage('proRestoreNone');
    return false;
  } catch (error) {
    setMessage('proFailed', String((error && error.message) || error || ''));
    return false;
  } finally {
    state.busy = false;
    syncUI();
  }
}

function syncUI() {
  if (!document || !document.body) return;
  const buy = $('#proBuy');
  const restoreBtn = $('#proRestore');
  const price = $('#proPrice');
  const web = $('#proWeb');
  const owned = $('#proOwned');
  const status = $('#proStatus');
  if (price) price.textContent = state.price || '¥300';
  if (buy) {
    buy.hidden = !state.native || state.pro;
    buy.disabled = state.busy;
    buy.textContent = t('proBuy');
  }
  if (restoreBtn) {
    restoreBtn.hidden = !state.native || state.pro;
    restoreBtn.disabled = state.busy;
    restoreBtn.textContent = t('proRestore');
  }
  if (web) web.hidden = state.native;
  if (owned) owned.hidden = !state.pro;
  if (status) status.textContent = state.message || '';
}

window.NIN2Access = Object.freeze({
  canStage: (id) => allowed('local', id, 1, state.pro),
  canMode: (mode, stage, count) => allowed(mode, stage, count, state.pro),
  verifiedPro: () => state.pro === true,
  state,
  refresh,
  loadPrice,
  purchase,
  restore,
  syncUI,
  productId: PRODUCT_ID,
  freeStages: FREE_STAGES,
  stages: STAGES
});

window.NIN2Pro = window.NIN2Access;

function boot() {
  state.native = nativePlatform();
  if (state.native) {
    try {
      if (localStorage.getItem(STORE_KEY) === '1') {
        state.pro = true;
        state.source = 'cache';
      }
    } catch (e) { /* ignore */ }
  }
  syncUI();
  if (state.pro) announce();
  const buy = $('#proBuy');
  const restoreBtn = $('#proRestore');
  if (buy) buy.addEventListener('click', () => { purchase(); });
  if (restoreBtn) restoreBtn.addEventListener('click', () => { restore(); });
  if (state.native) {
    refresh().then(() => loadPrice());
  } else {
    syncUI();
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.native) refresh();
  });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
