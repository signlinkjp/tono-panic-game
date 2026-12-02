/* NIN×2 v0.4.3 — game logic.
 * The match state lives in one plain object (G) and is drawn by a single rAF loop, so an
 * online mode can later share the same state without touching the DOM code.
 *
 * v0.3.0: three stages chosen on the title screen — 🌅 dawn dojo (kunoichi), ☀️ noon
 * temple (monk + dango), 🌙 night castle (sleeping lord + treasures) — plus a bigger
 * warden, routes that go round his left/right side, a loud 0.45–0.75 s telegraph
 * (❗ then 👀💢) and a sleep window of 1.2–8.0 s.
 *
 * v0.4.0 is the visual/UI fusion with the reference build. Nothing about the rules,
 * timings, stages, voices or the portrait dock changed: the ninjas now use the
 * reference's four-colour pose set (two-frame sneak / carry, brake on release, smoke
 * out, win, and the fusuma / pillar / tatami / cling hide poses), and the title screen
 * shows the treasure book. Every pose change is chosen in poseFor().
 *
 * Coordinates are fractions of the stage box: x across, y down. A ninja's `p` is his
 * progress along his own route (0 = start bar, 1 = the target zone at the back).
 */
(function () {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const now = () => performance.now();

  const STORE_SETTINGS = 'tono_settings_v1';
  const STORE_BEST = 'tono_best_v3';
  const STORE_LAST = 'tono_last_v3';

  const DEFAULTS = { lang: 'ja', text: 's', textScaleVersion: 0, bgm: true, se: true, voice: true, vibrate: true, reduceMotion: false };

  function detectLang() {
    const n = (navigator.language || 'ja').toLowerCase();
    if (n.startsWith('ja')) return 'ja';
    if (n.startsWith('zh-tw') || n.startsWith('zh-hk') || n.startsWith('zh-hant')) return 'zh-TW';
    if (n.startsWith('zh')) return 'zh-CN';
    for (const c of ['ko', 'fr', 'de', 'es', 'it', 'pt', 'th', 'id']) if (n.startsWith(c)) return c;
    return 'en';
  }

  const S = Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem(STORE_SETTINGS) || '{}'));
  if (!I18N.t[S.lang]) S.lang = detectLang();
  // The old XL (26px) is now Standard; preserve every non-text setting.
  if (S.textScaleVersion !== 2 || !['s','m','l'].includes(S.text)) {
    S.text = 's'; S.textScaleVersion = 2;
    localStorage.setItem(STORE_SETTINGS, JSON.stringify(S));
  }

  // best records are kept per stage+time limit: { 'noon-temple/60': 12, ... }
  const best = JSON.parse(localStorage.getItem(STORE_BEST) || '{}');
  (function migrate() {
    const v1 = JSON.parse(localStorage.getItem('tono_best_v1') || 'null');
    if (v1 && v1['1'] && !best['night-castle/90']) {
      best['night-castle/90'] = v1['1'];
      localStorage.setItem(STORE_BEST, JSON.stringify(best));
    }
  })();
  const saveBest = () => localStorage.setItem(STORE_BEST, JSON.stringify(best));
  const saveSettings = () => localStorage.setItem(STORE_SETTINGS, JSON.stringify(S));

  // ---- title selection (remembered between visits) ----
  const UI = Object.assign(
    { stageId: DATA.defaultStage, players: 1, seconds: 0 },
    JSON.parse(localStorage.getItem(STORE_LAST) || '{}')
  );
  const stageById = (id) => DATA.stages.find((s) => s.id === id) || DATA.stages[0];
  if (!DATA.stages.some((s) => s.id === UI.stageId)) UI.stageId = DATA.defaultStage;
  const saveUI = () => localStorage.setItem(STORE_LAST, JSON.stringify(UI));
  const stageSeconds = (st) => (st.seconds.includes(UI.seconds) ? UI.seconds : st.defaultSeconds);
  const bestKey = (st, sec) => `${st.id}/${sec}`;
  const bestOf = (st, sec) => best[bestKey(st, sec)] || 0;

  const T = (k, vars) => {
    let s = (I18N.t[S.lang] && I18N.t[S.lang][k]) || I18N.t.en[k] || k;
    if (vars) for (const kk in vars) s = s.replace('{' + kk + '}', vars[kk]);
    return s;
  };
  const treasureName = (id) => (I18N.treasure[S.lang] && I18N.treasure[S.lang][id]) || (I18N.treasure.en[id] || id);
  const treasureDef = (id) => DATA.treasures.find((t) => t.id === id);

  // ---------------------------------------------------------------- audio
  const vibrate = (ms) => { if (S.vibrate && navigator.vibrate) { try { navigator.vibrate(ms); } catch (e) {} } };
  let audioReady = false;
  function initAudio() {
    Audio.setBgm(S.bgm); Audio.setSe(S.se); Audio.setVoice(S.voice);
    Audio.kick();
    Audio.unlock().then((ok) => {
      if (ok) { audioReady = true; $('#soundHint').classList.remove('show'); if (G.running && S.bgm) Audio.startBGM(); }
    });
  }
  document.addEventListener('visibilitychange', () => {
    /* A network match belongs to the wall clock: the host must not freeze the
       room while the app is in the background, and a guest must not shift a
       clock it does not own. Only a local match pauses. */
    if (document.hidden) { Audio.suspend(); if (!G.network) G.pausedAt = now(); }
    else {
      Audio.resume();
      if (G.pausedAt) { shiftClocks(now() - G.pausedAt); G.pausedAt = 0; }
    }
  });
  window.addEventListener('pageshow', () => { Audio.resume(); });
  window.addEventListener('focus', () => { Audio.resume(); });
  function shiftClocks(d) {
    if (!d) return;
    if (G.warden.until) G.warden.until += d;
    if (G.warden.nextAt) G.warden.nextAt += d;
    if (G.endAt) G.endAt += d;
    if (G.startAt) G.startAt += d;
    G.players.forEach((p) => { if (p.stunnedUntil) p.stunnedUntil += d; });
  }

  // ---------------------------------------------------------------- i18n
  function applyI18n() {
    document.documentElement.lang = S.lang;
    $$('[data-i18n]').forEach((el) => { el.textContent = T(el.dataset.i18n); });
    $$('[data-i18n-placeholder]').forEach((el) => { el.placeholder = T(el.dataset.i18nPlaceholder); });
    const sel = $('#langSelect');
    if (!sel.options.length) I18N.langs.forEach((l) => { const o = document.createElement('option'); o.value = l.code; o.textContent = l.label; sel.appendChild(o); });
    sel.value = S.lang;
    paintTitle();
    if (G.stage) { paintWarden(true); refreshAimsText(); updateHud(); }
  }
  function applySettings() {
    document.documentElement.dataset.text = S.text;
    document.documentElement.classList.toggle('reduce-motion', !!S.reduceMotion);
    $$('.switch').forEach((sw) => sw.classList.toggle('on', !!S[sw.dataset.set]));
    $$('#textSeg button').forEach((b) => b.classList.toggle('on', b.dataset.size === S.text));
  }
  function setSetting(key, val) {
    S[key] = val; saveSettings(); applySettings();
    if (key === 'bgm') { Audio.setBgm(val); if (val && G.running) Audio.startBGM(); }
    if (key === 'se') Audio.setSe(val);
    if (key === 'voice') { Audio.setVoice(val); if (!val) Audio.stopVoice(); }
  }

  // ---------------------------------------------------------------- screens
  function showScreen(id) {
    $$('.screen').forEach((s) => s.classList.toggle('active', s.id === id));
  }
  function openModal(id) { $('#' + id).classList.add('show'); }
  function closeModals() { $$('.modal').forEach((m) => m.classList.remove('show')); }

  // ---------------------------------------------------------------- state
  const G = {
    stage: null, stageId: '', mode: 1, single: true,
    running: false, phase: 'idle', startAt: 0, now: 0, endAt: 0,
    seconds: 90, timeLeft: 0, players: [], aims: [], routes: [],
    geo: null, alert: 0, pausedAt: 0, lastStep: 0, lastFrame: 0, resultShown: false,
    warden: { state: 'away', until: 0, dur: 0, nextAt: 0, cycles: 0, seeded: false },
    grabGuideOn: false, hiddenAt: 0
  };

  const stageEl = $('#stage'), laneEl = $('#lanes'), watcherEl = $('#watcher'), watcherImg = $('#watcherImg');
  const fxEl = $('#fxLayer'), toastEl = $('#toast'), flashEl = $('#turnFlash'), warnEl = $('#stageWarn');
  const aimsEl = $('#aims'), grabGuideEl = $('#grabGuide'), badgeEl = $('#wBadge');
  const badgeEmoji = $('#wEmoji'), badgeLabel = $('#wLabel'), badgeRing = $('#wRing');

  window.TONO = {
    G, DATA, S, UI, t: T, initAudio,
    startMatch, endMatch, showResult, startSelected, selectStage, setPlayers, setSeconds, paintTitle,
    startRemote, applyRemote, netSnapshot, abortNet, netHold, netLocal, settleWakeGraces, netTap:(p,a)=>onAimTap(a,p),
    press, release, tapAim: (i) => onAimTap(i),
    sleepGap, stirMs, forceStir, forceAlert, backToAway, wardenBox, setP, render,
    setLang: (code) => { S.lang = code; saveSettings(); applyI18n(); }
  };

  // ---------------------------------------------------------------- sprites
  // The reference's four-colour ninja sheet: stand, two-frame sneak, two-frame carry,
  // brake, two-frame escape, the four hide poses, smoke, panic and two-frame win.
  const POSES = {
    idle: 'idle', sneak: 'sneak', sneak2: 'sneak2', carry: 'carry', carry2: 'carry2',
    brake: 'brake', escape: 'escape', escape2: 'escape2', cling: 'cling',
    fusuma: 'fusuma', pillar: 'pillar', tatami: 'tatami',
    smoke: 'smoke', panic: 'panic', win: 'win', win2: 'win2'
  };
  const sprite = (color, pose) => `assets/img/ninja-${color}-${pose}.webp`;

  function preload() {
    const urls = [];
    DATA.players.forEach((pl) => Object.values(POSES).forEach((p) => urls.push(sprite(pl.color, p))));
    ['title-art', 'bg-hall-opening'].forEach((n) => urls.push(`assets/img/${n}.webp`));
    DATA.stages.forEach((st) => {
      urls.push(st.bg);
      Object.values(st.warden.poses).forEach((n) => urls.push(`assets/img/${n}.webp`));
    });
    DATA.treasures.forEach((t) => urls.push(`assets/img/treasure-${t.id}.webp`));
    urls.forEach((u) => { const i = new Image(); i.src = u; });
  }

  // ---------------------------------------------------------------- title
  function paintTitle() {
    const access = window.NIN2Access;
    if(UI.stageId==='night-castle'&&!(access?.canStage(UI.stageId))){UI.stageId=DATA.defaultStage;saveUI();}
    const st = stageById(UI.stageId);
    const pro = access ? access.verifiedPro() : false;
    document.documentElement.classList.toggle('pro-owned', pro);
    $$('.stage-card').forEach((c) => {
      const on = c.dataset.stage === st.id;
      const locked = c.dataset.stage === 'night-castle' && !pro;
      c.classList.toggle('on', on);
      c.classList.toggle('locked', locked);
      c.setAttribute('aria-pressed', on ? 'true' : 'false');
      if (locked) c.setAttribute('aria-label', T('stageNight') + ' — ' + T('proLock'));
      else c.removeAttribute('aria-label');
    });
    const lock = $('#nightLock');
    if (lock) { lock.textContent = pro ? T('proOwnedTag') : T('proLock'); lock.classList.toggle('owned', pro); }
    $$('#playerSeg button').forEach((b) => b.classList.toggle('on', Number(b.dataset.p) === UI.players));
    const sec = stageSeconds(st);
    $('#timeRow').style.display = st.seconds.length > 1 ? '' : 'none';
    $$('#timeSeg button').forEach((b) => {
      const v = Number(b.dataset.sec);
      b.style.display = st.seconds.includes(v) ? '' : 'none';
      b.classList.toggle('on', v === sec);
    });
    document.documentElement.dataset.stage = st.id;
    $('#heroStage').textContent = `${st.emoji} ${T(st.nameKey)}`;
    $('#bestScore').textContent = bestOf(st, sec);
    paintCollection();
  }

  // the treasure book under the stage picker: the reference's item art + our points
  function paintCollection() {
    const box = $('#collection');
    if (!box) return;
    if (box.childElementCount !== DATA.treasures.length) {
      box.innerHTML = '';
      DATA.treasures.forEach((t) => {
        const d = document.createElement('div');
        d.className = 'itemTile';
        d.dataset.treasure = t.id;
        d.innerHTML = `<img src="assets/img/treasure-${t.id}.webp" alt=""><b></b><small></small>`;
        box.appendChild(d);
      });
    }
    Array.from(box.children).forEach((el) => {
      const def = treasureDef(el.dataset.treasure);
      el.querySelector('b').textContent = treasureName(el.dataset.treasure);
      el.querySelector('small').textContent = (def ? def.points : 0).toLocaleString() + ' pt';
      el.querySelector('img').alt = treasureName(el.dataset.treasure);
    });
  }

  function selectStage(id) {
    if(id==='night-castle'&&!window.NIN2Access?.canStage(id)){openPro();return;}
    UI.stageId = id; saveUI(); paintTitle();
    if (audioReady) Audio.sfx.ui();
  }
  function openPro() {
    window.NIN2Access?.syncUI?.();
    openModal('proModal');
  }
  function setPlayers(n) { UI.players = clamp(n, 1, DATA.maxPlayers); saveUI(); paintTitle(); }
  function setSeconds(s) { UI.seconds = s; saveUI(); paintTitle(); }

  // ---------------------------------------------------------------- build
  function buildMatch(stageId, mode, seconds) {
    const st = stageById(stageId);
    G.stage = st; G.stageId = st.id;
    G.mode = clamp(mode, 1, DATA.maxPlayers);
    G.single = G.mode === 1;
    G.seconds = seconds;
    G.alert = st.aim.kind === 'shelf' ? 1 : 0; G.resultShown = false; G.grabGuideOn = false;
    G.players = []; G.aims = []; G.routes = [];
    $$('.pbtn').forEach((b) => b.classList.remove('dead', 'held', 'at-shelf'));
    laneEl.innerHTML = ''; aimsEl.innerHTML = '';
    grabGuideEl.classList.remove('on');
    warnEl.classList.remove('stir', 'alert');
    document.documentElement.dataset.stage = st.id;
    $('#stageEmoji').textContent = st.emoji;
    $('#stageName').textContent = T(st.nameKey);

    buildAims();
    for (let i = 0; i < G.mode; i++) {
      const def = DATA.players[i];
      const el = document.createElement('div');
      el.className = 'ninja';
      const nimg = document.createElement('img');
      nimg.className = 'ninja__sprite';
      nimg.alt = '';
      nimg.src = sprite(def.color, 'idle');
      const tag = document.createElement('span');
      tag.className = 'ninja__tag';
      tag.textContent = (i + 1) + 'P';
      const carry = document.createElement('div');
      carry.className = 'ninja__carry';
      carry.innerHTML = '<img alt="">';
      const badge = document.createElement('span');
      badge.className = 'ninja__hiddenbadge';
      el.append(carry, badge, nimg, tag);
      laneEl.appendChild(el);
      G.players.push({
        idx: i, def, el, img: nimg, carryEl: carry, carryImg: carry.querySelector('img'), badge,
        p: 0, held: false, carrying: null, score: 0, caught: 0, dead: false, items: [],
        pose: null, poseUntil: 0, stunnedUntil: 0, hidden: false, route: null,
        /* network only: last hold seq the guest sent, host position, wake grace */
        holdSeq: -1, hostP: undefined, wakeGraceUntil: 0, localStepAt: 0
      });
    }
    layoutControls();
    layoutHud();
    resetWarden(true);
    layoutStage();
    refreshSprites(true);
    updateHud();
  }

  function buildAims() {
    const st = G.stage, aim = st.aim;
    if (aim.kind === 'shelf') {
      aim.order.forEach((tid, i) => {
        const def = treasureDef(tid);
        addAim({ id: tid, label: String(def.points), x: aim.cols[i % 5], y: aim.rows[Math.floor(i / 5)],
                 img: `assets/img/treasure-${tid}.webp`, kind: 'treasure', points: def.points, tier: def.tier, rare: def.tier === 3 });
      });
    } else if (aim.kind === 'dango') {
      for (let i = 0; i < G.mode; i++) {
        const x = 0.5 + (i - (G.mode - 1) / 2) * 0.20;
        addAim({ id: 'dango' + i, label: '', x, y: aim.itemY,
                 img: 'assets/img/treasure-dango.webp', kind: 'dango', points: 1 });
      }
    } else {
      aim.items.forEach((it, i) => {
        addAim({ id: 'scroll' + i, label: '', x: it.x, y: it.y,
                 img: 'assets/img/treasure-scroll.webp', kind: 'scroll', points: 1 });
      });
    }
  }

  function addAim(o) {
    const idx = G.aims.length;
    const el = document.createElement('button');
    el.className = 'slot slot--' + o.kind + (o.rare ? ' rare' : '');
    el.type = 'button';
    el.dataset.aim = o.id;
    if (o.tier) el.dataset.tier = String(o.tier);
    const img = document.createElement('img');
    img.alt = '';
    img.src = o.img;
    const pts = document.createElement('span');
    pts.className = 'slot__pts';
    pts.textContent = o.label;
    el.append(img, pts);
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); if(G.network)window.NIN2Net?.input(G.network.idx,'tap',idx);else onAimTap(idx); });
    aimsEl.appendChild(el);
    const spot = Object.assign({}, o, { idx, el, img, pts, state: 'ready' });
    G.aims.push(spot);
    paintAim(spot);
    return spot;
  }

  function paintAim(a) {
    a.el.classList.toggle('taken', a.state !== 'ready');
    a.el.disabled = a.state !== 'ready';
    a.el.style.left = (a.x * 100) + '%';
    a.el.style.top = (a.y * 100) + '%';
  }

  function refreshAimsText() {
    G.aims.forEach((a) => {
      if (a.kind === 'treasure') a.el.setAttribute('aria-label', treasureName(a.id) + ' ' + a.points);
      else if (a.kind === 'dango') a.el.setAttribute('aria-label', T('dangoName'));
      else a.el.setAttribute('aria-label', treasureName('scroll'));
    });
  }

  // ---------------------------------------------------------------- layout
  function layoutControls() {
    const c = $('#controls');
    if (G.single || G.network) {
      c.dataset.mode = 'solo';
      c.classList.add('solo');
      c.style.gridTemplateColumns = '1fr';
      $('#soloPanel').style.display = '';
    } else {
      c.classList.remove('solo');
      $('#soloPanel').style.display = 'none';
      const cols = G.mode === 4 ? 2 : G.mode;
      c.dataset.mode = String(G.mode);
      c.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
    }
    $$('.pbtn').forEach((b, i) => {
      const on = G.network ? i === G.network.idx : i < G.mode;
      b.style.display = on ? '' : 'none';
      if (on) b.style.setProperty('--c', DATA.players[i].hex);
    });
  }

  function layoutHud() {
    const box = $('#hudScores');
    box.innerHTML = '';
    if (G.single) {
      for (let i = 1; i < 4; i++) {
        const d = document.createElement('div');
        d.className = 'score-chip rival';
        d.dataset.p = i;
        d.innerHTML = `<i style="background:${DATA.players[i].hex}"></i><b>–</b>`;
        d.title = T('rival');
        box.appendChild(d);
      }
    } else {
      G.players.forEach((p) => {
        const d = document.createElement('div');
        d.className = 'score-chip';
        d.dataset.p = p.idx;
        d.innerHTML = `<i style="background:${p.def.hex}"></i><b>0</b>`;
        box.appendChild(d);
      });
    }
  }

  // Maximize the guard within the real stage, including its alert animation.
  // Keep a small upper shelf and room for side passages and lower-floor curves.
  function wardenBox() {
    if (!G.stage) return { left: 0.39, right: 0.61, top: 0.2, bottom: 0.6, cx: 0.5, halfW: 0.11, h: 0.4 };
    const W = stageEl.clientWidth || 390, H = stageEl.clientHeight || 560;
    const w = G.stage.warden;
    const ninjaHalf = H * DATA.ninjaH * DATA.ninjaAspect / (2 * W);
    const reserve = G.mode >= 3 ? 0.035 : 0;
    const maxHalf = Math.max(0.01, 0.5 - 2 * ninjaHalf - 0.022 - reserve - 0.012) / 1.16;
    const maxVertical = (0.68 - w.topReserve) / 1.16;
    const h = Math.min(w.h, maxVertical, maxHalf * 2 * W / (H * w.aspect));
    const halfW = H * h * w.aspect / (2 * W);
    const top = w.topReserve + h * 0.16;
    return { left: w.x - halfW, right: w.x + halfW, top, bottom: top + h, cx: w.x, halfW, h };
  }

  function arriveY() { return Math.max(0.18, wardenBox().top + 0.025); }

  function computeLanes(n) {
    const W = stageEl.clientWidth || 390, H = stageEl.clientHeight || 560;
    const b = wardenBox();
    const ninjaHalf = H * DATA.ninjaH * DATA.ninjaAspect / (2 * W);
    const innerR = b.cx + b.halfW * 1.16 + ninjaHalf + 0.022;
    const outerR = Math.min(1 - ninjaHalf - 0.012, innerR + 0.115);
    return [innerR, 1 - innerR, outerR, 1 - outerR].slice(0, n);
  }

  // Distinct lower-floor paths fan out, then follow the safe side passages.
  // Carrying loot takes a different curve home, with identical endpoints.
  function makeRoute(startY, laneX, index, arrY, returning = false) {
    const W = stageEl.clientWidth || 390, H = stageEl.clientHeight || 560;
    const b = wardenBox();
    const side = index % 2 === 0 ? 1 : -1;
    const outer = index >= 2;
    const nh = H * DATA.ninjaH * DATA.ninjaAspect / (2 * W);
    const fit = x => clamp(x, nh + 0.012, 1 - nh - 0.012);
    const startX = fit(0.5 + side * (outer ? 0.31 : 0.105));
    const safeY = Math.min(startY, b.bottom + DATA.ninjaH + 0.025);
    const bendY = (startY + safeY) / 2;
    const variant = G.stage.aim.kind === 'shelf' ? 0.12 : G.stage.aim.kind === 'dango' ? 0.07 : 0.035;
    const bendX = fit(returning ? laneX + side * variant : startX - side * (outer ? variant * .35 : variant));
    const goalY = arrY + (outer ? DATA.ninjaH * 0.9 : 0);
    const first = { x: startX, y: startY };
    const mid = { x: laneX, y: safeY };
    const pts = [first];
    for (let i = 1; i <= 32; i++) {
      const t = i / 32, u = 1 - t;
      pts.push({ x: u*u*first.x + 2*u*t*bendX + t*t*mid.x,
                 y: u*u*first.y + 2*u*t*bendY + t*t*mid.y });
    }
    for (let i = 1; i <= 32; i++) pts.push({ x: laneX, y: lerp(safeY, goalY, i / 32) });
    const cum = [0];
    for (let i = 1; i < pts.length; i++) {
      const dx = (pts[i].x - pts[i-1].x) * W, dy = (pts[i].y - pts[i-1].y) * H;
      cum.push(cum[i-1] + Math.hypot(dx,dy));
    }
    return { pts, cum, total: cum[cum.length-1] || 1 };
  }

  function pointAt(route, p) {
    const d = clamp(p, 0, 1) * route.total;
    let lo = 0, hi = route.cum.length - 1;
    while (lo < hi - 1) { const mid = (lo + hi) >> 1; if (route.cum[mid] <= d) lo = mid; else hi = mid; }
    const span = route.cum[hi] - route.cum[lo] || 1;
    const t = (d - route.cum[lo]) / span;
    return { x: lerp(route.pts[lo].x, route.pts[hi].x, t), y: lerp(route.pts[lo].y, route.pts[hi].y, t) };
  }

  function layoutStage() {
    if (!G.stage) return;
    const W = stageEl.clientWidth, H = stageEl.clientHeight;
    document.documentElement.style.setProperty('--stage-h', H + 'px');
    document.documentElement.classList.toggle('narrow-hud', W < 400);
    document.documentElement.classList.toggle('tiny-hud', W < 300);
    $('#stageBg').style.backgroundImage = `url(${G.stage.bg})`;

    const w = G.stage.warden;
    const b = wardenBox();
    watcherEl.style.left = (w.x * 100) + '%';
    watcherEl.style.top = (b.bottom * 100) + '%';
    watcherEl.style.setProperty('--warden-h', (H * b.h).toFixed(1) + 'px');
    watcherEl.style.setProperty('--warden-w', (W * b.halfW * 2).toFixed(1) + 'px');
    // Keep the warning below the enlarged watcher, clear of the collectible shelf.
    badgeEl.style.left = (w.x * 100) + '%';
    badgeEl.style.top = ((b.bottom + 0.016) * 100) + '%';
    $('#watcherCry').style.top = (Math.min(0.84, b.bottom + 0.18) * 100) + '%';

    G.aims.forEach((a) => {
      a.el.style.left = (a.x * 100) + '%';
      a.el.style.top = (a.y * 100) + '%';
      const shelf = G.stage.aim.kind === 'shelf';
      const slotH = shelf ? Math.min(H * 0.049, W * 0.10) : Math.min(H * 0.066, W * 0.14);
      a.el.style.setProperty('--slot-h', slotH.toFixed(1) + 'px');
      a.el.style.setProperty('--slot-w', (W * (shelf ? 0.14 : 0.18)).toFixed(1) + 'px');
    });

    // routes: one lane per player, all of them outside the warden's body
    const lanes = computeLanes(G.mode);
    const arrY = arriveY();
    G.geo = { W, H, arriveY: arrY, lanes, box: b };
    const ns = 'http://www.w3.org/2000/svg', guides = $('#routeGuides');
    guides.replaceChildren();
    G.players.forEach((p, i) => {
      p.laneX = lanes[i];
      const sy = G.stage.exitY - i * 0.018;
      p.outRoute = makeRoute(sy, lanes[i], i, arrY, false);
      p.returnRoute = makeRoute(sy, lanes[i], i, arrY, true);
      p.route = p.carrying ? p.returnRoute : p.outRoute;
      G.routes[i] = p.route;
      const guide = document.createElementNS(ns, 'polyline');
      guide.setAttribute('points', p.outRoute.pts.map(q => (q.x*100).toFixed(2)+','+(q.y*100).toFixed(2)).join(' '));
      guide.setAttribute('stroke', p.def.accent);
      guide.setAttribute('fill', 'none');
      guide.setAttribute('vector-effect', 'non-scaling-stroke');
      guides.appendChild(guide);
    });
    // Keep the grab cue below the guardian, off the item row.
    grabGuideEl.style.top = (Math.min(0.88, b.bottom + 0.23) * 100) + '%';
    refreshSprites(false);
  }
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', () => setTimeout(resize, 350));
  function resize() {
    if (!G.stage) return;
    layoutStage();
  }

  // ---------------------------------------------------------------- sprites
  function atAim(p) { return p.p >= DATA.arrive - 0.004; }

  // two frames at ~5 fps, like the reference's stepping animation
  function animFrame() { return Math.floor(G.now / 190) % 2 === 1; }

  // Which prop the ninja ducks behind when the warden's eyes open. The reference
  // offers fusuma, pillar, tatami and clinging to the ceiling; we pick by how far into
  // the room the ninja got, and give the outermost 4P lane the ceiling for variety.
  function hidePose(p) {
    if (p.idx === 3 && p.p < 0.42) return 'cling';
    return p.p > 0.66 ? 'tatami' : p.p > 0.33 ? 'pillar' : 'fusuma';
  }

  function poseFor(p) {
    if (p.dead) return 'smoke';
    if (p.pose && G.now < p.poseUntil) {
      if (p.pose === 'win') return animFrame() ? 'win2' : 'win';
      return p.pose;
    }
    if (p.hidden) return hidePose(p);
    if (p.carrying) return animFrame() ? 'carry2' : 'carry';
    if (atAim(p)) return 'idle';
    if (p.held) return animFrame() ? 'sneak2' : 'sneak';
    return 'idle';
  }

  function refreshSprites(force) {
    if (!G.geo || !G.players.length) return;
    const W = G.geo.W, H = G.geo.H;
    for (const p of G.players) {
      const pt = p.route ? pointAt(p.route, p.p) : { x: p.laneX || 0.5, y: G.stage.exitY };
      const x = pt.x * W, y = pt.y * H;
      const scale = lerp(1.0, 0.9, p.p);
      p.el.style.transform = `translate(-50%, -100%) translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`;
      p.el.style.zIndex = String(10 + Math.round(pt.y * 100));
      // right-side lanes look inwards (left), left-side lanes look inwards (right)
      const face = (p.laneX || 0.5) > 0.5 ? -1 : 1;
      p.el.style.setProperty('--face', face);
      p.el.style.setProperty('--dir', face);
      const pose = poseFor(p);
      const src = sprite(p.def.color, POSES[pose] || 'idle');
      if (force || p.img.getAttribute('src') !== src) p.img.src = src;
      p.el.classList.toggle('moving', !!p.held && !p.hidden && !p.dead && G.warden.state === 'away');
      p.el.classList.toggle('hiding', p.hidden);
      p.el.classList.toggle('at-aim', atAim(p));
      p.el.classList.toggle('dead', p.dead);
      p.badge.textContent = T('hiddenNow');
      if (p.carrying && !p.hidden) {
        p.carryEl.style.display = '';
        const id = p.carrying.startsWith('dango') ? 'dango' : p.carrying.startsWith('scroll') ? 'scroll' : p.carrying;
        const src2 = `assets/img/treasure-${id}.webp`;
        if (p.carryImg.getAttribute('src') !== src2) p.carryImg.src = src2;
      } else p.carryEl.style.display = 'none';
    }
  }

  // ---------------------------------------------------------------- fx
  function puffAt(xPct, yPct, smoke) {
    for (let i = 0; i < (smoke ? 7 : 3); i++) {
      const d = document.createElement('div');
      d.className = 'puff' + (smoke ? ' puff--smoke' : '');
      d.style.left = (xPct + rand(-5, 5)) + '%';
      d.style.top = (yPct + rand(-5, 5)) + '%';
      d.style.animationDelay = (i * 0.06) + 's';
      fxEl.appendChild(d);
      setTimeout(() => d.remove(), 1300);
    }
  }
  function popAt(xPct, yPct, text, color) {
    const d = document.createElement('div');
    d.className = 'pop-score';
    d.textContent = text;
    if (color) d.style.color = color;
    d.style.left = xPct + '%';
    d.style.top = yPct + '%';
    fxEl.appendChild(d);
    setTimeout(() => d.remove(), 1100);
  }
  let toastTimer = null;
  function toast(msg, ms) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), ms || 900);
  }
  function flash(kind) {
    flashEl.classList.remove('on', 'soft');
    if (kind === 'soft') flashEl.classList.add('soft');
    void flashEl.offsetWidth;
    flashEl.classList.add('on');
  }
  function cry(text) {
    const c = $('#watcherCry');
    c.textContent = text;
    c.classList.remove('show'); void c.offsetWidth; c.classList.add('show');
    clearTimeout(c._t);
    c._t = setTimeout(() => c.classList.remove('show'), 1200);
  }

  // ---------------------------------------------------------------- warden
  function castleLevel() {
    let level = 1;
    for (const p of G.players) {
      if (p.dead || !p.carrying) continue;
      const d = treasureDef(p.carrying);
      if (d) level = Math.max(level, d.tier);
    }
    return level;
  }
  function castleProfile() {
    return G.stage && G.stage.aim.kind === 'shelf' ? DATA.castleAlert[castleLevel()] : null;
  }
  function sleepGap() {
    const profile = castleProfile();
    return profile ? rand(...profile.sleep) : rand(DATA.sleepMin, DATA.sleepMax);
  }
  function stirMs() {
    const profile = castleProfile();
    return profile ? rand(...profile.stir) : rand(...G.stage.warden.stir);
  }
  function syncAlert() {
    if (!G.stage) return;
    const castle = G.stage.aim.kind === 'shelf';
    const level = castle ? castleLevel() : (G.players.some(p => !p.dead && p.carrying) ? 1 : 0);
    const prev = G.alert;
    if (level === prev) return;
    G.alert = level;
    Audio.setTension(level);
    if (level > prev && audioReady) Audio.sfx.alert();
    // Never interrupt a cue or open the eyes without warning.
    // A new high-tier grab immediately brings the next cue closer, even if
    // the previous sleep deadline was many seconds away.
    if (castle && G.warden.state === 'away' && G.phase === 'play') {
      const t = now(), profile = DATA.castleAlert[level];
      if (level > prev) {
        const next = t + (profile.firstWake ? rand(...profile.firstWake) : rand(...profile.sleep));
        G.warden.nextAt = G.warden.nextAt ? Math.min(G.warden.nextAt, next) : next;
      } else {
        G.warden.nextAt = t + sleepGap();
      }
    }
    updateHud();
  }
  function alertMs() { return rand(G.stage.warden.alert[0], G.stage.warden.alert[1]); }

  function paintWarden(force) {
    if (!G.stage) return;
    const w = G.stage.warden, st = G.warden.state;
    const pose = st === 'stir' ? w.poses.stir : st === 'alert' ? w.poses.alert : w.poses.away;
    const src = `assets/img/${pose}.webp`;
    if (force || watcherImg.getAttribute('src') !== src) watcherImg.src = src;
    badgeEmoji.textContent = w.badge[st === 'stir' ? 'stir' : st === 'alert' ? 'alert' : 'away'];
    badgeLabel.textContent = T(w.label[st === 'stir' ? 'stir' : st === 'alert' ? 'alert' : 'away']);
    badgeEl.dataset.state = st;
    watcherEl.classList.toggle('stir', st === 'stir');
    watcherEl.classList.toggle('alert', st === 'alert');
    warnEl.classList.toggle('stir', st === 'stir');
    warnEl.classList.toggle('alert', st === 'alert');
    if (st === 'alert') {
      badgeRing.style.setProperty('--p', '1');
    }
  }

  function resetWarden(initial) {
    G.warden = { state: 'away', until: 0, dur: 0, nextAt: now() + (G.stage.aim.kind !== 'scroll' ? sleepGap() : rand(1600, 2600)), cycles: 0, seeded: !!initial };
    Audio.setTension(G.alert);
    paintWarden(true);
    stopMokugyo();
    if (!initial) startMokugyo();
  }

  function forceStir() {
    if (!G.running || G.warden.state !== 'away') return false;
    startStir();
    return true;
  }
  function forceAlert() {
    if (!G.running) return false;
    if (G.warden.state === 'away') startStir();
    if (G.warden.state === 'stir') { openEyes(); return true; }
    return false;
  }
  function backToAway() { if (G.running) goBackToAway(); }

  function startStir() {
    if (!G.running || G.warden.state !== 'away') return;
    const dur = stirMs();
    G.warden.state = 'stir';
    G.warden.dur = dur;
    G.warden.until = now() + dur;
    paintWarden(true);
    cry(T(G.stage.warden.label.stir));
    if (audioReady) {
      if (G.stage.warden.se === 'mokugyo') { stopMokugyo(); Audio.sfx.hack(); }
      else if (G.stage.warden.se === 'rustle') { Audio.sfx.rustle(); Audio.sfx.hack(); }
      Audio.say(G.stage.warden.voice.stir);
    }
    vibrate(12);
  }

  function openEyes() {
    if (!G.running || G.warden.state === 'alert') return;
    G.warden.state = 'alert';
    G.warden.dur = alertMs();
    G.warden.until = now() + G.warden.dur;
    G.warden.cycles++;
    paintWarden(true);
    cry(T(G.stage.warden.label.alert));
    flash('hard');
    vibrate(18);
    if (audioReady) {
      Audio.sfx.turn();
      Audio.say(G.stage.warden.voice.alert);
    }
    let caughtAny = false, hidAny = false;
    /* A guest's "let go" arrives one round trip late. If he was still held at
       the instant the eyes opened, keep the judgement open for a short, RTT-sized
       grace so a release that was already on its way turns into a duck instead
       of an unfair catch. Local and same-device play (no G.network, or the host's
       own seat) is judged at once, exactly as before. */
    const wakeAt = now();
    const L = window.NIN2Lag || null;
    G.players.forEach((p, i) => {
      p.wakeGraceUntil = 0;
      const remote = !!(G.network && i !== (G.network.idx ?? 0));
      const grace = remote ? (L ? L.wakeGraceMs(window.NIN2Net?.rttMs?.(i)) : WAKE_FALLBACK_GRACE_MS) : 0;
      const action = L
        ? L.wakeAction({ dead: p.dead, hidden: p.hidden, held: p.held, remote, graceMs: grace })
        : (p.dead || p.hidden ? 'ignore' : !p.held ? 'hide' : remote ? 'wait' : 'catch');
      if (action === 'ignore') return;
      if (action === 'hide') { p.hidden = true; hidAny = true; return; }
      if (action === 'wait') { p.wakeGraceUntil = wakeAt + grace; return; }
      catchPlayer(p, 'wake'); caughtAny = true;
    });
    if (!caughtAny && hidAny) toast(T('hiddenNow'), 750);
  }

  function goBackToAway() {
    G.warden.state = 'away';
    G.warden.dur = 0;
    G.warden.nextAt = now() + sleepGap();
    G.warden.until = 0;
    paintWarden(true);
    G.players.forEach((p) => { p.hidden = false; });
    startMokugyo();
    if (audioReady && G.stage.warden.kind === 'lord' && Math.random() < 0.7) Audio.say(pick(['snore-a', 'snore-b']));
  }

  // the temple's wooden fish, which stops dead the moment the monk looks up
  let mokugyoTimer = null, mokugyoBeat = 0;
  function startMokugyo() {
    stopMokugyo();
    if (!G.stage || G.stage.warden.se !== 'mokugyo' || !audioReady || !S.se) return;
    mokugyoTimer = setInterval(() => {
      if (!G.running || G.warden.state !== 'away') return;
      Audio.sfx.mokugyo(mokugyoBeat++ % 4 === 0);
    }, 560);
  }
  function stopMokugyo() { if (mokugyoTimer) { clearInterval(mokugyoTimer); mokugyoTimer = null; } }

  // ---------------------------------------------------------------- catching
  function catchPlayer(p, cause) {
    if (p.dead) return;
    p.caught++;
    p.held = false;
    const btn = $$('.pbtn')[p.idx]; if (btn) btn.classList.remove('held');
    p.stunnedUntil = now() + DATA.wakeCatchStun;
    p.pose = 'panic'; p.poseUntil = G.now + 900;
    p.hidden = false;
    const pt = p.route ? pointAt(p.route, p.p) : { x: p.laneX || 0.5, y: G.stage.exitY };
    if (p.carrying) {
      const aim = G.aims.find((a) => a.id === p.carrying);
      if (aim) { aim.state = 'gone'; paintAim(aim); setTimeout(() => { aim.state = 'ready'; paintAim(aim); }, G.stage.aim.restock); }
      p.carrying = null;
      p.route = p.outRoute; G.routes[p.idx] = p.route;
      syncAlert();
      toast(T('confiscated'), 1000);
    }
    if (audioReady) Audio.sfx.caught();
    popAt(pt.x * 100, pt.y * 100, cause === 'tap' ? T('caughtWake') : T('caught'), '#ff8a7a');
    vibrate(70);
    p.el.classList.add('caught');
    setTimeout(() => p.el.classList.remove('caught'), 450);

    if (G.stage.catchRule === 'eliminate' && p.caught >= DATA.catchesToEliminate) {
      p.dead = true;
      p.pose = 'smoke'; p.poseUntil = G.now + 700;
      puffAt(pt.x * 100, pt.y * 100, true);
      setTimeout(() => p.el.classList.add('dead'), 300);
      toast(T('eliminated'), 1500);
      if (audioReady) Audio.sfx.poof();
      vibrate([40, 60, 90]);
      const dbtn = $$('.pbtn')[p.idx]; if (dbtn) dbtn.classList.add('dead');
    } else {
      // no elimination: straight back to the start bar
      puffAt(pt.x * 100, pt.y * 100);
      p.p = 0;
      toast(G.stage.catchRule === 'eliminate' ? T('caught') : T('backToStart'), 1000);
    }
    updateHud();
  }

  // ---------------------------------------------------------------- aims
  function aimReadyFor(p) { return !p.dead && !p.hidden && canAct(p) && atAim(p) && !p.carrying; }

  function onAimTap(idx, owner = null) {
    const aim = G.aims[idx];
    if (!G.running || G.phase !== 'play' || !aim || aim.state !== 'ready') return;
    const cands = G.players.filter((p) => (owner===null||p.idx===owner)&&aimReadyFor(p));
    let target = null;
    if (cands.length) {
      target = cands.reduce((a, b) => (Math.abs((pointAt(a.route, a.p).x) - aim.x) <= Math.abs((pointAt(b.route, b.p).x) - aim.x) ? a : b));
    }
    if (G.warden.state !== 'away') {
      if (target) { toast(T('caughtWake'), 900); catchPlayer(target, 'tap'); }
      else toast(T('grabNeed'), 800);
      return;
    }
    if (!target) { toast(T('grabNeed'), 800); return; }
    grab(target, aim);
  }

  function grab(p, aim) {
    aim.state = 'carried'; paintAim(aim);
    p.carrying = aim.id;
    p.route = p.returnRoute; G.routes[p.idx] = p.route;
    syncAlert();
    if (audioReady) Audio.sfx.coin();
    vibrate(15);
    const label = aim.kind === 'treasure' ? treasureName(aim.id) + ' +' + aim.points
      : aim.kind === 'dango' ? T('dangoGet') : T('scrollGet');
    toast(label, 900);
    popAt(aim.x * 100, aim.y * 100, aim.kind === 'dango' ? '🍡' : T('grabbed'), '#ffe066');
    updateHud();
  }

  function deposit(p) {
    const aim = G.aims.find((a) => a.id === p.carrying);
    let gain = 1, label = '🍡';
    if (aim) {
      gain = aim.points;
      label = aim.kind === 'dango' ? '🍡' : '+' + gain;
      aim.state = 'gone'; paintAim(aim);
      setTimeout(() => { aim.state = 'ready'; paintAim(aim); }, G.stage.aim.restock);
    }
    p.score += gain;
    p.items.push(p.carrying);
    const carried = p.carrying;
    p.carrying = null;
    p.route = p.outRoute; G.routes[p.idx] = p.route;
    syncAlert();
    p.pose = 'win'; p.poseUntil = G.now + 900;
    if (audioReady) { Audio.sfx.escape(); Audio.say(G.stage.warden.voice.clear); }
    const pt = pointAt(p.route, 0);
    popAt(pt.x * 100, pt.y * 95, label, '#ffe066');
    if (carried && carried.startsWith('scroll')) toast(T('clearRun'), 1100);
    vibrate(25);
    updateHud();
  }

  // Host simulates the existing engine; a guest predicts its own ninja and is
  // corrected against validated host snapshots.
  const WAKE_FALLBACK_GRACE_MS = 300;

  function netHold(i, held) {
    const p = G.players[i];
    if (!p || p.held === held) return;
    if (held) press(i); else release(i);
    /* The release arrived inside the wake grace: the guest had already let go
       (or was letting go) when the eyes opened, so he ducks instead of being
       caught. A release after an actual catch does nothing here. */
    if (!held && p.wakeGraceUntil) {
      p.wakeGraceUntil = 0;
      if (!p.dead) { p.hidden = true; p.pose = null; p.poseUntil = 0; if (audioReady) Audio.sfx.whoosh(); }
    }
  }

  /** Deferred wake judgements: a release makes him duck, staying held gets him caught. */
  function settleWakeGraces() {
    if (!G.players.some((p) => p.wakeGraceUntil)) return;
    const t = now();
    const L = window.NIN2Lag || null;
    G.players.forEach((p) => {
      if (!p.wakeGraceUntil) return;
      const action = L
        ? L.settleWakeGrace({ dead: p.dead, hidden: p.hidden, held: p.held, expired: t >= p.wakeGraceUntil })
        : (p.dead || p.hidden || !p.held ? 'safe' : t >= p.wakeGraceUntil ? 'catch' : 'wait');
      if (action === 'wait') return;
      p.wakeGraceUntil = 0;
      if (action === 'catch') { catchPlayer(p, 'wake'); return; }
      if (!p.dead && !p.hidden) { p.hidden = true; p.pose = null; p.poseUntil = 0; }
    });
  }

  /* Guest only: react to the player's own finger before the host answers. The
     same input is sent by js/online.js at that moment; `seq` is that message's
     number, so an older snapshot cannot undo a newer press or release. */
  function netLocal(idx, action, value, seq) {
    if (!G.running || !G.network?.guest || idx !== G.network.idx) return;
    const p = G.players[idx];
    if (!p || p.dead || now() < p.stunnedUntil) return;
    if (action === 'hold') {
      const want = !!value;
      if (Number.isSafeInteger(seq)) p.holdSeq = Math.max(p.holdSeq, seq);
      if (p.held === want) return;
      p.held = want;
      const btn = $$('.pbtn')[idx];
      if (btn) btn.classList.toggle('held', want);
      if (want) {
        if (G.phase === 'play' && G.warden.state !== 'alert') { p.hidden = false; vibrate(8); }
      } else {
        p.localStepAt = 0;
        if (G.warden.state === 'stir' || G.warden.state === 'alert') {
          p.hidden = true;
          if (audioReady) Audio.sfx.whoosh();
        } else if (!p.hidden) {
          p.pose = 'brake'; p.poseUntil = now() + 150;
        }
      }
    } else if (action === 'tap') {
      if (audioReady) Audio.sfx.ui();
    }
  }

  function netSnapshot(){
    return {phase:G.phase,time:G.timeLeft,alert:G.alert,warden:G.warden.state,ring:G.warden.state==='stir'?clamp((G.warden.until-now())/Math.max(1,G.warden.dur),0,1):1,
      players:G.players.map(p=>({p:p.p,held:p.held,carrying:p.carrying,score:p.score,caught:p.caught,dead:p.dead,hidden:p.hidden,pose:p.pose,poseMs:Math.max(0,p.poseUntil-now()),items:p.items.slice(-10)})),
      aims:G.aims.map(a=>a.state)};
  }
  function startRemote(id,count,seconds,network){
    const st=DATA.stages.find(x=>x.id===id);
    if(!st||!st.seconds.includes(seconds)||!window.NIN2Access?.canMode(network.mode,id,count))return false;
    G.network=network;initAudio();closeModals();showScreen('gameScreen');buildMatch(id,count,seconds);
    G.running=true;G.phase='countdown';G.timeLeft=seconds;G.now=now();G.lastFrame=G.now;G.resultShown=false;G.pausedAt=0;
    Audio.setStage(id);toast(T('getReady'),700);refreshSprites(true);updateHud();requestAnimationFrame(loop);return true;
  }
  function applyRemote(s, meta = {}) {
    if(!G.network?.guest||!G.running||!s||!['countdown','play','over'].includes(s.phase)||!['away','stir','alert'].includes(s.warden)||!Number.isFinite(s.time)||s.time<0||s.time>G.seconds||!Number.isInteger(s.alert)||s.alert<0||s.alert>3||!Number.isFinite(s.ring)||s.ring<0||s.ring>1||!Array.isArray(s.players)||s.players.length!==G.mode||!Array.isArray(s.aims)||s.aims.length!==G.aims.length||s.aims.some(x=>!['ready','carried','gone'].includes(x)))return false;
    const ids=new Set(G.aims.map(a=>a.id));
    for(const p of s.players){if(!p||!Number.isFinite(p.p)||p.p<0||p.p>1||!Number.isSafeInteger(p.score)||p.score<0||p.score>1000000||!Number.isSafeInteger(p.caught)||p.caught<0||!['held','dead','hidden'].every(k=>typeof p[k]==='boolean')||p.carrying!==null&&!ids.has(p.carrying)||p.pose!==null&&!Object.hasOwn(POSES,p.pose)||!Number.isFinite(p.poseMs)||p.poseMs<0||p.poseMs>5000||!Array.isArray(p.items)||p.items.length>10||p.items.some(x=>!ids.has(x)))return false;}
    G.now=now();G.timeLeft=s.time;
    const wasPhase=G.phase;G.phase=s.phase;G.alert=s.alert;
    if(wasPhase!=='play'&&s.phase==='play'){toast(T('go'),700);if(audioReady)Audio.sfx.coin();}
    const prev=G.warden.state;G.warden.state=s.warden;
    if(prev!==s.warden){paintWarden(true);if(s.warden!=='away'){cry(T(G.stage.warden.label[s.warden==='stir'?'stir':'alert']));if(audioReady)Audio.say(G.stage.warden.voice[s.warden==='stir'?'stir':'alert']);}}
    badgeRing.style.setProperty('--p',String(s.ring));Audio.setTension(G.alert);
    /* Our own ninja keeps the local guess (movement, sneak pose, hidden) until the
       host acknowledges that input; the host's answer wins as soon as it does. */
    const ack=Number.isSafeInteger(meta.ack)?meta.ack:-1;
    const L=window.NIN2Lag||null;
    s.players.forEach((v,i)=>{
      const p=G.players[i];const own=i===G.network.idx;const confirmed=!own||(L?L.holdConfirmed(ack,p.holdSeq):ack>=p.holdSeq);
      for(const k of ['carrying','score','caught','dead','items'])p[k]=v[k];
      if(!own||confirmed||v.dead||v.pose==='panic'){
        p.held=v.held;p.hidden=v.hidden;p.pose=v.pose;p.poseUntil=G.now+v.poseMs;
      }
      if(own){p.hostP=v.p;if(!p.held||Math.abs(v.p-p.p)>0.25)p.p=L?L.reconcileP(v.p,p.p):v.p;}
      else{if(!Number.isFinite(p.p))p.p=v.p;p.targetP=v.p;}
      p.route=p.carrying?p.returnRoute:p.outRoute;G.routes[i]=p.route;const btn=$$('.pbtn')[i];if(!btn)return;btn.classList.toggle('held',p.held);btn.classList.toggle('dead',p.dead);btn.classList.toggle('at-shelf',atAim(p)&&!p.carrying);btn.querySelector('.pbtn__state').textContent=p.hidden?T('hiddenNow'):atAim(p)&&!p.carrying?T('grab'):'';
    });
    s.aims.forEach((v,i)=>{if(G.aims[i].state!==v){G.aims[i].state=v;paintAim(G.aims[i]);}});
    const guide=G.phase==='play'&&G.warden.state==='away'&&aimReadyFor(G.players[G.network.idx]);grabGuideEl.classList.toggle('on',guide);grabGuideEl.firstElementChild.textContent=guideText();
    refreshSprites(false);updateHud();if(s.phase==='over')endMatch();return true;
  }
  function abortNet(){G.running=false;G.phase='idle';G.resultShown=true;G.network=null;stopMokugyo();Audio.stopVoice();Audio.stopBGM();showScreen('titleScreen');paintTitle();}

  // ---------------------------------------------------------------- input
  function canAct(p) { return p && !p.dead && now() >= p.stunnedUntil; }

  function press(idx) {
    if (!G.running || G.phase !== 'play') return;
    const p = G.players[idx];
    if (!canAct(p)) return;
    if (G.warden.state === 'alert') return;          // eyes open: frozen
    G.heldAt = now();
    p.held = true;
    p.hidden = false;
    const btn = $$('.pbtn')[idx]; if (btn) btn.classList.add('held');
    vibrate(8);
  }

  function release(idx) {
    const p = G.players[idx];
    if (!p) return;
    p.held = false;
    const btn = $$('.pbtn')[idx]; if (btn) btn.classList.remove('held');
    if (!G.running || p.dead) return;
    if (now() < p.stunnedUntil) return;   // just caught: keep the panic pose
    // letting go while he is stirring = duck into the shadows
    if (G.warden.state === 'stir' && !p.hidden) {
      p.hidden = true;
      if (audioReady) Audio.sfx.whoosh();
    } else if (!p.hidden && !p.dead) {
      p.pose = 'brake'; p.poseUntil = now() + 150;
    }
  }

  function bindControls() {
    $$('.pbtn').forEach((btn, idx) => {
      const down = (e) => {
        e.preventDefault();
        if (!audioReady) initAudio();
        try { btn.setPointerCapture && btn.setPointerCapture(e.pointerId); } catch (_) {}
        if(G.network)window.NIN2Net?.input(idx,'hold',true);else press(idx);
      };
      const up = (e) => { e.preventDefault(); if(G.network)window.NIN2Net?.input(idx,'hold',false);else release(idx); };
      btn.addEventListener('pointerdown', down);
      btn.addEventListener('pointerup', up);
      btn.addEventListener('pointercancel', up);
      btn.addEventListener('lostpointercapture', up);
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
    });
    document.addEventListener('contextmenu', (e) => { if (e.target.closest('.pbtn')) e.preventDefault(); });
    document.addEventListener('gesturestart', (e) => e.preventDefault());
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space' || e.key === ' ') { e.preventDefault(); if(!e.repeat){if(G.network)window.NIN2Net?.input(G.network.idx,'hold',true);else press(0);} }
      if (e.key === 'Enter' && !G.running) { const t = $('#titleScreen'); if (t.classList.contains('active')) startSelected(); }
    });
    window.addEventListener('keyup', (e) => { if (e.code === 'Space' || e.key === ' ') { e.preventDefault(); if(G.network)window.NIN2Net?.input(G.network.idx,'hold',false);else release(0); } });
  }

  // ---------------------------------------------------------------- match flow
  function startSelected() {
    startMatch(UI.stageId, UI.players, stageSeconds(stageById(UI.stageId)));
  }

  function startMatch(stageId, mode, seconds, network=null) {
    if(stageId==='night-castle'&&!window.NIN2Access?.canStage(stageId)){openPro();return false;}
    if(network&&!window.NIN2Access?.canMode(network.mode,stageId,mode))return false;
    if(!network)window.NIN2Net?.leave();
    G.network=network;
    mode = clamp(mode || 1, 1, DATA.maxPlayers);
    const st = stageById(stageId);
    seconds = st.seconds.includes(seconds) ? seconds : st.defaultSeconds;
    initAudio();
    closeModals();
    showScreen('gameScreen');
    buildMatch(st.id, mode, seconds);
    G.running = true; G.resultShown = false; G.phase = 'countdown';
    G.timeLeft = seconds;
    G.startAt = now();
    G.endAt = G.startAt + seconds * 1000;
    G.now = now(); G.lastFrame = G.now;
    Audio.setStage(st.id);
    Audio.preloadVoices(['start', 'turn', 'caught', 'escaped', 'angry', 'laugh', 'found-treasure',
      'suspicious', 'come-again', 'defeat', 'snore-a', 'snore-b', 'yawn', 'wake', 'chase',
      st.warden.voice.stir, st.warden.voice.alert, st.warden.voice.clear, st.warden.voice.start]);
    countdown();
    requestAnimationFrame(loop);
    return true;
  }

  let countdownTimers = [];
  function countdown() {
    countdownTimers.forEach(clearTimeout); countdownTimers = [];
    let n = 3;
    toast(T('getReady'), 700);
    const tick = () => {
      if (!G.running) return;
      if (n > 0) {
        toast(String(n), 600); audioReady && Audio.sfx.ui(); vibrate(20);
        n--; countdownTimers.push(setTimeout(tick, 620));
      } else {
        toast(T('go'), 700); audioReady && Audio.sfx.coin();
        if (audioReady) Audio.say(G.stage.warden.voice.start);
        G.phase = 'play';
        G.endAt = now() + G.seconds * 1000;
        resetWarden(false);
        setTimeout(() => { if (audioReady && G.running) Audio.say(pick(['snore-a', 'snore-b'])); }, 300);
      }
    };
    countdownTimers.push(setTimeout(tick, 220));
  }

  // ---------------------------------------------------------------- loop
  function loop(ts) {
    if (!G.running) return;
    G.now = ts;
    const dt = Math.min(0.1, (ts - G.lastFrame) / 1000 || 0);
    G.lastFrame = ts;

    /* Guest: the host owns the simulation and the clock. The player's own ninja
       moves from the local input at once; the others glide towards the newest
       snapshot so 6 Hz updates look like 60 fps. */
    if (G.network && G.network.guest) {
      const own = G.players[G.network.idx];
      const L = window.NIN2Lag || null;
      for (const p of G.players) {
        if (p === own || typeof p.targetP !== 'number') continue;
        p.p += (p.targetP - p.p) * Math.min(1, dt * 12);
        if (Math.abs(p.targetP - p.p) < 0.001) p.p = p.targetP;
      }
      if (own) {
        const hostP = Number.isFinite(own.hostP) ? own.hostP : own.p;
        const moving = own.held && !own.dead && G.phase === 'play' && G.warden.state !== 'alert' && G.now >= own.stunnedUntil;
        if (moving) {
          own.p = L ? L.predictedStep({ p: own.p, dt, speed: DATA.moveSpeed, carrying: !!own.carrying }) : own.p;
          if (Math.abs(hostP - own.p) > 0.25) own.p = hostP;
          if (G.now - own.localStepAt > 320) { own.localStepAt = G.now; if (audioReady) Audio.sfx.step(); }
        } else {
          const gap = hostP - own.p;
          if (Math.abs(gap) > 0.25) own.p = hostP;
          else { own.p += gap * Math.min(1, dt * 8); if (Math.abs(gap) < 0.001) own.p = hostP; }
        }
      }
      refreshSprites(false);
      updateHud();
      requestAnimationFrame(loop);
      return;
    }

    if (!G.pausedAt && G.phase === 'play') G.timeLeft = Math.max(0, (G.endAt - ts) / 1000);

    syncAlert();

    if (G.phase === 'play') {
      for (const p of G.players) {
        if (p.dead || !p.held || now() < p.stunnedUntil || G.warden.state === 'alert') continue;
        const step = DATA.moveSpeed * dt;
        if (p.carrying) {
          p.p = Math.max(0, p.p - step);
          if (p.p <= 0.0001) { p.p = 0; deposit(p); }
        } else {
          p.p = Math.min(1, p.p + step);
        }
        if (G.now - G.lastStep > 320) { G.lastStep = G.now; audioReady && Audio.sfx.step(); }
      }

      const W = G.warden;
      if (W.state === 'away' && W.nextAt && now() >= W.nextAt) startStir();
      else if (W.state === 'stir' && now() >= W.until) openEyes();
      else if (W.state === 'alert' && now() >= W.until) goBackToAway();
      settleWakeGraces();
      if (W.state === 'stir') {
        const left = clamp((W.until - now()) / W.dur, 0, 1);
        badgeRing.style.setProperty('--p', left.toFixed(3));
      }

      // the "tap it!" guide, only while he is safely away and somebody is at the back
      const show = G.warden.state === 'away' && G.players.some((p) => aimReadyFor(p));
      if (show !== G.grabGuideOn) {
        G.grabGuideOn = show;
        grabGuideEl.classList.toggle('on', show);
        grabGuideEl.firstElementChild.textContent = guideText();
      }
      G.players.forEach((p) => {
        const btn = $$('.pbtn')[p.idx];
        if (!btn) return;
        const st = btn.querySelector('.pbtn__state');
        let txt = '';
        if (p.hidden) txt = T('hiddenNow');
        else if (atAim(p) && !p.carrying) txt = T('grab');
        if (st.textContent !== txt) st.textContent = txt;
        btn.classList.toggle('at-shelf', atAim(p) && !p.carrying);
      });
    }

    refreshSprites(false);
    updateHud();

    if (G.timeLeft <= 0 && G.phase === 'play' && !G.resultShown) endMatch();
    if (G.players.every((p) => p.dead) && !G.resultShown) endMatch(true);
    requestAnimationFrame(loop);
  }

  function guideText() {
    const k = G.stage.aim.kind;
    return k === 'dango' ? T('tapAimDango') : k === 'scroll' ? T('tapAimScroll') : T('grab');
  }

  function updateHud() {
    G.players.forEach((p) => {
      const c = document.querySelector(`.score-chip[data-p="${p.idx}"]`);
      if (c) {
        const b = c.querySelector('b');
        if (b.textContent !== String(p.score)) { b.textContent = p.score; c.classList.remove('pulse'); void c.offsetWidth; c.classList.add('pulse'); }
        c.classList.toggle('dead', p.dead);
      }
    });
    if ((G.single||G.network) && G.players[G.network?.idx??0]) {
      const p=G.players[G.network?.idx??0],big=$('#soloScore');
      if(big.textContent!==String(p.score))big.textContent=p.score;
      $('#soloPanel').classList.toggle('dead',p.dead);
    }
    $('#timeValue').textContent = Math.max(0, Math.ceil(G.timeLeft));
    $('.hud-time').classList.toggle('warn', G.timeLeft <= 10);
    const dots = $('#alertDots').children;
    $('#alertDots').setAttribute('aria-label', T('alert') + ' ' + G.alert);
    for (let i = 0; i < dots.length; i++) dots[i].classList.toggle('on', i < G.alert && G.alert > 0);
  }

  function endMatch(allDead) {
    G.resultShown = true;
    G.phase = 'over';
    G.running = false;
    G.players.forEach((p) => { p.held = false; });
    $$('.pbtn').forEach((b) => b.classList.remove('held'));
    stopMokugyo();
    Audio.stopVoice();
    if (audioReady) Audio.sfx.result();
    if (!allDead) toast(T('timeUp'), 1200);
    if(G.network&&!G.network.guest)window.NIN2Net?.end();
    setTimeout(()=>{if(G.phase==='over')showResult();},900);
  }

  function showResult() {
    showScreen('resultScreen');
    const st = G.stage;
    $('#resultStage').textContent = `${st.emoji} ${T(st.nameKey)} · ${G.seconds}s`;
    const rows = G.players.slice().sort((a, b) => b.score - a.score || a.caught - b.caught || a.idx - b.idx);
    if (rows[0]) $('#resultNinja').src = sprite(rows[0].def.color, 'win');
    const table = $('#resultTable');
    table.innerHTML = '';
    const unit = st.unit === 'dango' ? T('unitDango') : st.unit === 'clear' ? T('unitClear') : T('unitPoints');
    rows.forEach((p, i) => {
      const row = document.createElement('div');
      row.className = 'res-row' + (i === 0 && p.score > 0 ? ' winner' : '');
      const list = (p.items || []).slice(-10).map((id) => {
        const key = id.startsWith('dango') ? 'dango' : id.startsWith('scroll') ? 'scroll' : id;
        return `<img src="assets/img/treasure-${key}.webp" alt="">`;
      }).join('');
      row.innerHTML = `
        <div class="res-rank">${i + 1}</div>
        <div class="res-main">
          <div class="res-name"><i style="background:${p.def.hex}"></i>${p.idx + 1}P</div>
          <div class="res-sub">${list || '<span style="opacity:.5">—</span>'}
            <span class="res-badge ${p.dead ? '' : 'alive'}">${p.dead ? T('out') : T('alive')}</span>
          </div>
        </div>
        <div class="res-score">${p.score}<small>${unit}</small></div>`;
      table.appendChild(row);
    });
    const top = rows[0] ? rows[0].score : 0;
    const key = bestKey(st, G.seconds);
    if (!G.network && top > (best[key] || 0)) {
      best[key] = top; saveBest();
      const n = document.createElement('p');
      n.className = 'best-line';
      n.style.textAlign = 'center';
      n.textContent = T('newRecord');
      table.appendChild(n);
    }
  }

  // ---------------------------------------------------------------- opening
  let openingTimer = null, openingDone = false;
  function playOpening() {
    const op = $('#opening');
    op.classList.add('active');
    openingDone = false;
    clearTimeout(openingTimer);
    openingTimer = setTimeout(endOpening, 5200);
    const skip = (e) => { if (e) e.preventDefault(); endOpening(); };
    $('#btnSkipOpening').addEventListener('click', skip);
    op.addEventListener('pointerdown', (e) => { if (!e.target.closest('#btnSkipOpening')) skip(e); });
  }
  function endOpening() {
    if (openingDone) return;
    openingDone = true;
    clearTimeout(openingTimer);
    const op = $('#opening');
    op.classList.add('closing');
    setTimeout(() => { op.classList.remove('active', 'closing'); showScreen('titleScreen'); }, 320);
    initAudio();
  }

  // ---------------------------------------------------------------- test hooks
  function setP(i, v) { if (G.players[i]) { G.players[i].p = clamp(v, 0, 1); refreshSprites(false); } }
  function render() { refreshSprites(true); }

  // ---------------------------------------------------------------- wiring
  function boot() {
    applyI18n(); applySettings();
    preload();
    bindControls();
    paintTitle();
    $$('.stage-card').forEach((b) => b.addEventListener('click', () => { initAudio(); selectStage(b.dataset.stage); }));
    $$('#playerSeg button').forEach((b) => b.addEventListener('click', () => { initAudio(); Audio.sfx.ui(); setPlayers(Number(b.dataset.p)); }));
    $$('#timeSeg button').forEach((b) => b.addEventListener('click', () => { initAudio(); Audio.sfx.ui(); setSeconds(Number(b.dataset.sec)); }));
    $('#btnStart').addEventListener('click', () => { initAudio(); startSelected(); });
    $('#btnAgain').addEventListener('click', () => { if(G.network){window.NIN2Net?.leave();G.network=null;showScreen('titleScreen');paintTitle();}else startMatch(G.stageId,G.mode,G.seconds); });
    $('#btnChangeMode').addEventListener('click', () => { window.NIN2Net?.leave();G.network=null;showScreen('titleScreen');paintTitle(); });
    $('#btnHowto').addEventListener('click', () => { initAudio(); audioReady && Audio.sfx.ui(); openModal('howtoModal'); });
    $('#btnSettings').addEventListener('click', () => { initAudio(); openModal('settingsModal'); });
    $('#btnPro').addEventListener('click', () => openPro());
    window.addEventListener('nin2pro:change', () => { paintTitle(); window.NIN2Access?.syncUI?.(); });
    $$('.modal-close').forEach((b) => b.addEventListener('click', closeModals));
    $$('.modal').forEach((m) => m.addEventListener('click', (e) => { if (e.target === m) closeModals(); }));
    $$('.switch').forEach((sw) => sw.addEventListener('click', () => { initAudio(); setSetting(sw.dataset.set, !S[sw.dataset.set]); audioReady && Audio.sfx.ui(); }));
    $$('#textSeg button').forEach((b) => b.addEventListener('click', () => { setSetting('text', b.dataset.size); }));
    $('#langSelect').addEventListener('change', (e) => { S.lang = e.target.value; saveSettings(); applyI18n(); });
    $('#btnQuit').addEventListener('click', () => {
      window.NIN2Net?.leave();G.network=null;
      G.running = false; G.phase = 'idle'; G.resultShown = true;
      stopMokugyo();
      Audio.stopVoice(); Audio.stopBGM();
      $$('.pbtn').forEach((b) => b.classList.remove('held', 'dead', 'at-shelf'));
      showScreen('titleScreen');
      paintTitle();
    });
    showScreen('titleScreen');
    /* pro.js normally boots on its own DOMContentLoaded listener; repaint once
       it has had a chance to read the cached entitlement. */
    setTimeout(() => { paintTitle(); window.NIN2Access?.syncUI?.(); }, 0);
    playOpening();
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
