/**
 * NIN×2 v0.5.1 — online match.
 *
 * v0.5.1 adds the two lag fixes from notes/multiplayer-architecture-audit.md:
 * the guest moves its own ninja from the local input at once (the host's
 * snapshot only corrects a real drift), and the host gives a remote player a
 * short RTT-sized grace after the eyes open so a release already on its way
 * ends in a duck instead of an unfair catch (js/net/lag.js).
 *
 * The host runs the real game engine (the same one a local match uses) and
 * broadcasts a small, validated snapshot ~6 times a second. A guest never
 * simulates: it sends only its own hold/tap input and draws the host's
 * snapshots, gliding between them.
 *
 *   FREE  QR match   2 players, beginner/intermediate, code or QR link
 *   PRO   Quick      2 players, paired by presence on the stage topic
 *   PRO   Room       2–4 players, 6-character code or link
 *
 * Transport: the same public Supabase Realtime project as SHOOTOUT 4
 * (js/net/config.js), with NIN×2-only topic names. No database, no accounts.
 */
import { RealtimeClient } from './net/realtime.js';
import { renderQrSvg } from './net/qr.js';
import { idOK, codeOK, newCode, rosterOK, inputOK, newId, pairFor } from './net/policy.js';
import { CONFIG } from './net/config.js';
import { wakeGraceMs, wakeAction, settleWakeGrace, predictedStep, reconcileP, holdConfirmed, smoothedRtt } from './net/lag.js';

/* js/game.js is a classic script and cannot import; it reads this at run time. */
window.NIN2Lag = Object.freeze({ wakeGraceMs, wakeAction, settleWakeGrace, predictedStep, reconcileP, holdConfirmed });

const $ = (s) => document.querySelector(s);
const game = () => window.TONO;
const access = () => window.NIN2Access;
const T = (key, vars) => {
  let s = key;
  try { s = game() && game().t ? game().t(key) : key; } catch (e) { s = key; }
  if (vars) for (const k of Object.keys(vars)) s = s.replace('{' + k + '}', String(vars[k]));
  return s;
};

let statusKey = '';
let statusVars = null;
function say(key, vars) {
  statusKey = key || '';
  statusVars = vars || null;
  const el = $('#netStatus');
  if (el) el.textContent = statusKey ? T(statusKey, statusVars) : '';
}
function repaintStatus() {
  if (statusKey) say(statusKey, statusVars);
}

const show = (id) => $(id) && $(id).classList.add('show');
const hide = (id) => $(id) && $(id).classList.remove('show');
const openPro = () => { access()?.syncUI?.(); show('#proModal'); };

let s = null;
let interval = null;
let seq = 0;
let held = false;
let lastSend = 0;
let lastPulse = 0;
let netCount = 2;
let pendingInvite = null;
const FREE = ['morning-dojo','noon-temple'];

const stage = () => game().UI.stageId;
const seconds = (id) => {
  const st = game().DATA.stages.find((x) => x.id === id);
  if (!st) return 90;
  return st.seconds.includes(game().UI.seconds) ? game().UI.seconds : st.defaultSeconds;
};

function send(event, body = {}) {
  if (s && s.client.joined(s.topic)) {
    s.client.broadcast(s.topic, event, Object.assign({}, body, { from: s.id, session: s.session }));
  }
}

function paintCount() {
  document.querySelectorAll('#netCount button').forEach((b) => {
    b.classList.toggle('on', Number(b.dataset.n) === netCount);
  });
}

function view(lobby, info = '') {
  $('#netMenu').hidden = lobby;
  $('#netLobby').hidden = !lobby;
  $('#netLobbyInfo').textContent = info;
  const card = $('#onlineModal .net-card');
  if (card) card.scrollTop = 0;
}
function roster() {
  const el = $('#netRoster');
  el.hidden = !s;
  if (s) el.textContent = T('netPlayersReady', { n: s.role === 'host' ? 1 + s.roster.slice(1).filter(id=>s.readyIds[id]).length : s.roster.length, total: s.count });
}
function showCode(code) {
  const el = $('#netLobbyCode');
  el.textContent = code ? String(code).toUpperCase() : '';
  el.hidden = !code;
}
function reset(bye = true) {
  const old = s;
  if (old && bye) send('bye');
  pendingInvite = null;
  const joinInvite = $('#netJoinInvite'); if (joinInvite) joinInvite.hidden = true;
  s = null;
  clearInterval(interval);
  interval = null;
  held = false;
  seq = 0;
  if (old?.lobbyTimer) clearInterval(old.lobbyTimer);
  old?.client.close();
  showCode(''); roster(); view(false);
  const qr = $('#netQr');
  if (qr) qr.replaceChildren();
  const invite = $('#netInvite');
  if (invite) { invite.value = ''; invite.hidden = true; }
  const copy = $('#netCopy');
  if (copy) copy.hidden = true;
  const start = $('#netStart');
  if (start) { start.disabled = true; start.hidden = true; }
  const qrBox = $('#netQr');
  if (qrBox) qrBox.hidden = true;
}

/** A network problem while playing: stop the match, then explain in the sheet. */
function fail(key) {
  const g = game();
  if (g && g.G.network && g.G.running) g.abortNet();
  reset(false);
  show('#onlineModal');
  say(key);
}

function topicFor(mode, code) {
  return mode === 'quick' ? 'nin2-quick:' + stage() : 'nin2-' + mode + ':' + code;
}

function open(role, mode, id, session, st, count, topic) {
  reset();
  const client = new RealtimeClient({ url: CONFIG.url, key: CONFIG.key, clientId: id });
  const state = {
    client, id, role, mode, session, stage: st, count, topic,
    host: role === 'host' ? id : null,
    roster: role === 'host' ? [id] : [],
    started: Date.now(), lastSeen: Date.now(), last: {}, readyIds: {}, inputSeq: {},
    stateSeq: 0, received: -1, playing: false, ready: false, finishing: 0,
    rtt: {}, pingAt: 0
  };
  s = state;
  seq = 0; held = false; lastSend = 0; lastPulse = 0;
  const start = $('#netStart');
  if (start) { start.disabled = true; start.hidden = role !== 'host'; }
  show('#onlineModal');
  view(true, T(mode === 'qr' ? (role === 'host' ? 'netQrHostHelp' : 'netQrGuestHelp') : 'onlineTitle'));
  showCode(mode === 'quick' ? '' : session); roster();
  say('netConnecting');
  client.subscribe(topic, {
    onStatus: (x) => {
      if (s !== state) return;
      if (x === 'joined') {
        client.track(topic, { kind: mode, id, role, stage: st });
        if (role === 'guest') { send('hello'); if(state.ready) send('ready'); }
        else if (mode === 'room') say('netRoomCode', { code: session });
        else say('netWaiting');
      } else if (x === 'error' || x === 'closed' || x === 'reconnecting') {
        say('netChecking');
      }
    },
    onBroadcast: (event, m) => { if (s === state) receive(event, m); }
  });
  interval = setInterval(tick, 100);
}

function create(mode) {
  try { game().initAudio(); } catch (e) { /* no audio yet */ }
  const count = mode === 'qr' ? 2 : netCount;
  const st = mode === 'qr' ? $('#netQrStage').value : stage();
  if (!access()?.canMode(mode, st, count)) { openPro(); return; }
  const code = newCode();
  open('host', mode, newId(), code, st, count, topicFor(mode, code));
  const u = new URL(CONFIG.base);
  if (mode === 'qr') u.searchParams.set('nin2qr', code); else u.searchParams.set('nin2room', code);
  u.searchParams.set('s', st);
  const link = u.href;
  const invite = $('#netInvite');
  if (invite) { invite.value = link; invite.hidden = false; }
  const copy = $('#netCopy');
  if (copy) copy.hidden = false;
  if (mode === 'qr') {
    const qr = $('#netQr');
    if (qr) { try { qr.innerHTML = renderQrSvg(link, { sizePx: 196 }); qr.hidden = false; } catch(e) { qr.hidden = true; } }
  }
  say('netConnecting');
}

function join(mode, code, invitedStage) {
  try { game().initAudio(); } catch (e) { /* no audio yet */ }
  const clean = String(code || '').trim().toLowerCase();
  if (!codeOK(clean)) { say('netInvalidCode'); return; }
  const st = mode === 'qr' ? (FREE.includes(invitedStage) ? invitedStage : $('#netQrStage').value) : stage();
  const count = 2;
  if (!access()?.canMode(mode, st, mode === 'qr' ? 2 : 4)) { openPro(); return; }
  open('guest', mode, newId(), clean, st, count, topicFor(mode, clean));
}

function quick() {
  try { game().initAudio(); } catch (e) { /* no audio yet */ }
  if (!access()?.canMode('quick', stage(), 2)) { openPro(); return; }
  reset();
  const id = newId();
  const st = stage();
  const topic = 'nin2-quick:' + st;
  const client = new RealtimeClient({ url: CONFIG.url, key: CONFIG.key, clientId: id });
  const state = {
    client, id, role: 'quick', mode: 'quick', session: 'quick', stage: st, count: 2, topic,
    host: null, roster: [], started: Date.now(), lastSeen: Date.now(), last: {}, readyIds: {},
    inputSeq: {}, stateSeq: 0, received: -1, playing: false, ready: false, finishing: 0,
    rtt: {}, pingAt: 0, seen: new Map(), lobbyTimer: null
  };
  s = state;
  show('#onlineModal');
  view(true, T('onlineQuick')); roster();
  say('netWaiting');

  /* Presence alone keeps a ghost for a while after a socket dies. A 1 s lobby
     ping makes the partner we actually pair with someone who is still there:
     pair only when a ping arrived in the last 3 s. */
  const ping = () => {
    if (s !== state) return;
    client.broadcast(topic, 'lobby', { from: id, stage: st });
  };
  const tryPair = () => {
    if (s !== state || state.awaitingPair) return;
    const now = Date.now();
    const live = [...state.seen.entries()].filter(([who, at]) => who !== id && now - at < 3000).map(([who]) => who);
    if (!live.length) return;
    const pair = pairFor([id, ...live], id);
    if (!pair) return;
    state.awaitingPair = true;
    clearInterval(state.lobbyTimer);
    setTimeout(() => {
      if (s !== state) return;
      open(id === pair[0] ? 'host' : 'guest', 'quick', id, pair.join('-'), st, 2, 'nin2-match:' + pair.join('-'));
    }, 300);
  };
  client.subscribe(topic, {
    onStatus: (x) => {
      if (s !== state) return;
      if (x === 'joined') {
        client.track(topic, { kind: 'quick', id, role: 'quick', stage: st });
        ping();
        state.lobbyTimer = setInterval(ping, 1000);
      } else if (x === 'error' || x === 'closed') {
        say('netChecking');
      }
    },
    onBroadcast: (event, m) => {
      if (s !== state) return;
      if (event === 'lobby' && m && m.from !== id && m.stage === st) {
        state.seen.set(m.from, Date.now());
        ping();
        tryPair();
      }
    },
    onPresence: ({ members }) => {
      if (s !== state) return;
      const now = Date.now();
      members.filter((m) => m.kind === 'quick' && m.id && m.stage === st && m.id !== id)
        .forEach((m) => { if (!state.seen.has(m.id)) state.seen.set(m.id, now); });
      tryPair();
    }
  });
  interval = setInterval(tick, 100);
}

function receive(event, m) {
  if (!s || !m || !idOK(m.from) || m.from === s.id || m.session !== s.session) return;
  const t = Date.now();
  if (s.role === 'host') {
    if (event === 'hello' && s.playing && !s.roster.includes(m.from)) { send('full', {to:m.from}); return; }
    if (event === 'hello' && !s.playing) {
      if (!s.roster.includes(m.from) && s.roster.length < s.count) s.roster.push(m.from);
      if (s.roster.includes(m.from)) {
        s.last[m.from] = t; roster();
        send('accept', { to: m.from, roster: s.roster, stage: s.stage, count: s.count });
      } else {
        send('full', { to: m.from });
      }
      return;
    }
    if (!s.roster.includes(m.from)) return;
    s.last[m.from] = t;
    /* Round-trip probe answered by the guest: only the newest trips size the
       wake grace, so a stale sample cannot stretch it. */
    if (event === 'pong' && m.to === s.id && Number.isFinite(m.t)) {
      const rtt = t - m.t;
      if (rtt >= 0 && rtt < 5000) s.rtt[m.from] = smoothedRtt(s.rtt[m.from], rtt);
      return;
    }
    if (event === 'ready' && !s.playing) {
      s.readyIds[m.from] = true;
      s.ready = s.roster.length === s.count && s.roster.slice(1).every((x) => s.readyIds[x]);
      const start = $('#netStart');
      if (start) start.disabled = !s.ready;
      roster(); say(s.ready ? 'netAllReady' : 'netWaiting');
    }
    if (event === 'input' && s.playing && !s.finishing && inputOK(m, game().G.aims.length) && m.seq > (s.inputSeq[m.from] ?? -1)) {
      s.inputSeq[m.from] = m.seq;
      const idx = s.roster.indexOf(m.from);
      if (m.action === 'hold') game().netHold(idx, m.value);
      else game().netTap(idx, m.value);
      publish();
    }
    if (event === 'bye') {
      if (s.playing && !s.finishing) fail('netOppLeft');
      else if (!s.playing) {
        s.roster = s.roster.filter((x) => x !== m.from);
        delete s.readyIds[m.from];
        s.ready = false;
        const start = $('#netStart');
        if (start) start.disabled = true;
        roster(); say('netWaiting');
      }
    }
  } else if (s.role === 'guest') {
    if (event === 'full' && m.to === s.id) { fail('netRoomFull'); return; }
    if (event === 'accept' && !s.playing && m.to === s.id && Number.isInteger(m.count) && m.count >= 2 && m.count <= 4 &&
        rosterOK(m.roster, m.count) && m.roster.includes(s.id) && m.roster[0] === m.from &&
        access()?.canMode(s.mode, m.stage, m.count)) {
      if (s.host && s.host !== m.from) return;
      s.host = m.from;
      s.roster = m.roster;
      s.stage = m.stage;
      s.count = m.count;
      s.ready = true;
      s.lastSeen = t;
      send('ready'); roster();
      say('netHostWait');
    }
    if (m.from !== s.host) return;
    s.lastSeen = t;
    if (event === 'ping' && Number.isFinite(m.t)) { send('pong', { to: m.from, t: m.t }); return; }
    if (event === 'snapshot' && s.ready && Number.isSafeInteger(m.n) && m.n > s.received &&
        rosterOK(m.roster, s.count) && m.roster[0] === s.host && m.roster.includes(s.id) &&
        m.roster.length === s.count && m.stage === s.stage && access()?.canMode(s.mode, m.stage, m.roster.length)) {
      if (!s.playing) {
        if (!game().startRemote(m.stage, m.roster.length, m.seconds, { mode: s.mode, guest: true, idx: m.roster.indexOf(s.id) })) {
          fail('netInvalidMatch');
          return;
        }
        s.playing = true;
        hide('#onlineModal');
      }
      if (!game().applyRemote(m.state, { ack: Number.isSafeInteger(m.acks?.[s.id]) ? m.acks[s.id] : -1 })) return;
      s.received = m.n;
      if (m.state.phase === 'over') reset(false);
    }
    if (event === 'bye') fail('netHostLeft');
  }
}

function start() {
  if (!s || s.role !== 'host' || !s.ready || s.roster.length !== s.count ||
      !access()?.canMode(s.mode, s.stage, s.count)) return;
  s.playing = true;
  s.roster.slice(1).forEach((id) => { s.last[id] = Date.now(); });
  hide('#onlineModal');
  if (!game().startMatch(s.stage, s.count, seconds(s.stage), { mode: s.mode, guest: false, idx: 0 })) {
    fail('netStartFail');
    return;
  }
  publish(true);
}

function publish(force = false) {
  if (!s || !s.playing || s.role !== 'host') return;
  const t = Date.now();
  if (!force && t - lastSend < 160) return;
  lastSend = t;
  send('snapshot', { n: ++s.stateSeq, roster: s.roster, stage: s.stage, seconds: game().G.seconds,
    acks: Object.assign({}, s.inputSeq), state: game().netSnapshot() });
}

function tick() {
  if (!s) return;
  const t = Date.now();
  s.client.checkAlive(t);
  if (!s.playing) {
    if (t - s.started > 120000) { fail('netTimeout'); return; }
    if (s.role === 'guest' && t - lastPulse >= 1500) { lastPulse = t; send('hello'); if(s.ready)send('ready'); }
    if (s.role === 'host') {
      const stale = s.roster.slice(1).filter(id=>t-(s.last[id]||s.started)>12000);
      if(stale.length){s.roster=s.roster.filter(id=>!stale.includes(id));stale.forEach(id=>delete s.readyIds[id]);s.ready=false;$('#netStart').disabled=true;roster();say('netWaiting');}
    }
    return;
  }
  if (s.finishing) { if (t >= s.finishing) { reset(false); } else publish(); return; }
  if (s.role === 'host') {
    for (const id of s.roster.slice(1)) {
      const delta = t - (s.last[id] || s.started);
      if (delta > 1200) game().netHold(s.roster.indexOf(id), false);
      if (delta > 12000) { fail('netConnLost'); return; }
    }
    if (t - s.pingAt >= 4000) { s.pingAt = t; send('ping', { t }); }
    publish();
  } else {
    if (t - s.lastSeen > 12000) { fail('netConnLost'); return; }
    if (t - lastPulse >= 500) { lastPulse = t; send('input', { seq: ++seq, action: 'hold', value: held }); }
  }
}

function input(idx, action, value) {
  if (!s || !s.playing || s.finishing || idx !== game().G.network?.idx) return;
  if (action === 'hold') held = value;
  if (s.role === 'host') {
    if (action === 'hold') game().netHold(idx, value);
    else game().netTap(idx, value);
    publish();
  } else {
    const n = ++seq;
    send('input', { seq: n, action, value });
    /* Move our own ninja now; the host's answer follows a round trip later. */
    game().netLocal?.(idx, action, value, n);
  }
}

window.NIN2Net = Object.freeze({
  input,
  publish,
  state: () => (s ? { role: s.role, mode: s.mode, count: s.count, roster: s.roster.slice(), ready: s.ready, playing: s.playing, rtt: Object.assign({}, s.rtt || {}), seen: s.seen ? [...s.seen.keys()] : [] } : null),
  rttMs: (idx) => {
    if (!s || s.role !== 'host') return null;
    const id = s.roster[idx];
    const rtt = id && s.rtt ? s.rtt[id] : null;
    return Number.isFinite(rtt) ? rtt : null;
  },
  end: () => { if (s && s.role === 'host') { publish(true); s.finishing = Date.now() + 1800; } },
  leave: () => reset()
});

function whenTitle(fn) {
  const title = $('#titleScreen');
  const opening = $('#opening');
  const busy = (opening && opening.classList.contains('active')) || !(title && title.classList.contains('active'));
  if (!busy) { fn(); return; }
  setTimeout(() => whenTitle(fn), 300);
}

function readInvite() {
  const u = new URL(location.href);
  const qr = u.searchParams.get('nin2qr');
  const room = u.searchParams.get('nin2room');
  const st = u.searchParams.get('s');
  if (qr && codeOK(qr.toLowerCase())) {
    whenTitle(() => {
      const btn = $('#netJoinInvite');
      pendingInvite = {code: qr.toLowerCase(), stage: FREE.includes(st) ? st : FREE[0]};
      $('#netQrStage').value = pendingInvite.stage;
      show('#onlineModal'); view(true, T('netQrGuestHelp')); showCode(pendingInvite.code);
      if (btn) {
        btn.hidden = false;
        btn.onclick = () => {
          if (!pendingInvite) return;
          const {code, stage} = pendingInvite;
          join('qr', code, stage);
        };
      }
      say('netJoinInvite');
    });
    return;
  }
  if (st && game().DATA.stages.some((x) => x.id === st)) game().selectStage(st);
  if (room && codeOK(room)) {
    const field = $('#netCode');
    if (field) field.value = room;
    whenTitle(() => {
      show('#onlineModal');
      say('netRoomCode', { code: room });
    });
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const online = $('#btnOnline');
  if (online) online.onclick = () => {
    try { game().initAudio(); } catch (e) { /* no audio yet */ }
    show('#onlineModal');
    if (!s && !pendingInvite) { $('#netQrStage').value = FREE.includes(stage()) ? stage() : FREE[0]; view(false); say(''); }
    access()?.syncUI?.();
  };
  const qr = $('#netQrCreate'); if (qr) qr.onclick = () => create('qr');
  $('#netQrJoin').onclick = () => join('qr', $('#netQrCode').value);
  $('#netQrCode').addEventListener('keydown', e=>{if(e.key==='Enter'){e.preventDefault();e.stopPropagation();join('qr',e.currentTarget.value);}});
  $('#onlineModal').addEventListener('click',e=>{if(e.target===$('#onlineModal')){reset();say('');}});
  const room = $('#netRoomCreate'); if (room) room.onclick = () => create('room');
  const quickBtn = $('#netQuick'); if (quickBtn) quickBtn.onclick = () => quick();
  const joinBtn = $('#netRoomJoin');
  if (joinBtn) joinBtn.onclick = () => join('room', $('#netCode') ? $('#netCode').value : '');
  const startBtn = $('#netStart'); if (startBtn) startBtn.onclick = () => start();
  const cancel = $('#netCancel'); if (cancel) cancel.onclick = () => { reset(); hide('#onlineModal'); say(''); };
  const copy = $('#netCopy');
  if (copy) copy.onclick = async () => {
    const field = $('#netInvite');
    if (!field || !field.value) return;
    try { await navigator.clipboard.writeText(field.value); say('netCopied'); }
    catch (e) { try { field.select(); } catch (_) {} }
  };
  document.querySelectorAll('#netCount button').forEach((b) => {
    b.onclick = () => { netCount = Number(b.dataset.n); paintCount(); };
  });
  paintCount();
  const lang = $('#langSelect');
  if (lang) lang.addEventListener('change', () => setTimeout(()=>{repaintStatus();roster();}, 0));
  window.addEventListener('pagehide', () => reset());
  window.addEventListener('pageshow', e=>{if(e.persisted&&!s)readInvite();});
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && s && s.playing && game().G.network) input(game().G.network.idx, 'hold', false);
  });
  readInvite();
});
