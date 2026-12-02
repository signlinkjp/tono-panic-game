/* TONO PANIC!! v0.2.0 — game logic.
 * The match state is kept in one plain object (G) and rendered by a single rAF loop,
 * so an online mode can later share the same state without touching the DOM code.
 *
 * v0.2.0: night bedchamber. The lord snores and wakes at random; ninjas creep from the
 * exit past his futon to the treasure shelf, tap a treasure while he sleeps, and carry
 * it back. A one-player match uses the single-device layout (one big pad + big score)
 * that future online / quick / QR modes will reuse via isSingleDevicePlayer(). */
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
  const STORE_BEST = 'tono_best_v1';

  const DEFAULTS = { lang: 'ja', text: 's', bgm: true, se: true, voice: true, vibrate: true, reduceMotion: false };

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
  const best = Object.assign({ 1: 0, 2: 0, 3: 0, 4: 0 }, JSON.parse(localStorage.getItem(STORE_BEST) || '{}'));
  const saveSettings = () => localStorage.setItem(STORE_SETTINGS, JSON.stringify(S));
  const saveBest = () => localStorage.setItem(STORE_BEST, JSON.stringify(best));
  const T = (k, vars) => {
    let s = (I18N.t[S.lang] && I18N.t[S.lang][k]) || I18N.t.en[k] || k;
    if (vars) for (const kk in vars) s = s.replace('{' + kk + '}', vars[kk]);
    return s;
  };
  const treasureName = (id) => (I18N.treasure[S.lang] && I18N.treasure[S.lang][id]) || (I18N.treasure.en[id] || id);
  const treasureDef = (id) => DATA.treasures.find((t) => t.id === id);

  // ---------------------------------------------------------------- modes
  // Single-device player mode: one person on this phone (solo now, online / quick
  // match / QR rooms later). It gets the big pad and the big score, and the would-be
  // opponents' scores stay small in the top bar.
  function isSingleDevicePlayer(mode) { return mode === 1; }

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
    if (document.hidden) { Audio.suspend(); G.pausedAt = now(); }
    else {
      Audio.resume();
      if (G.pausedAt) { shiftClocks(now() - G.pausedAt); G.pausedAt = 0; }
    }
  });
  window.addEventListener('pageshow', () => { Audio.resume(); });
  window.addEventListener('focus', () => { Audio.resume(); });
  function shiftClocks(d) {
    if (!d) return;
    if (G.lord && G.lord.until) G.lord.until += d;
    if (G.endAt) G.endAt += d;
    if (G.startAt) G.startAt += d;
    G.players.forEach((p) => { if (p.stunnedUntil) p.stunnedUntil += d; });
  }

  // ---------------------------------------------------------------- i18n
  function applyI18n() {
    document.documentElement.lang = S.lang;
    $$('[data-i18n]').forEach((el) => { el.textContent = T(el.dataset.i18n); });
    const sel = $('#langSelect');
    if (!sel.options.length) I18N.langs.forEach((l) => { const o = document.createElement('option'); o.value = l.code; o.textContent = l.label; sel.appendChild(o); });
    sel.value = S.lang;
    $('#bestScore').textContent = best[1] || 0;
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
    mode: 1, single: true, running: false, phase: 'idle', startAt: 0, now: 0, endAt: 0,
    timeLeft: DATA.roundSeconds, players: [], spots: [], stage: null, laneX: [],
    geo: null, alert: 0, pausedAt: 0, lastStep: 0, lastFrame: 0, resultShown: false,
    lord: { phase: 'sleep', until: 0, pose: 'sleep', nextWake: 0 },
    grabGuideOn: false
  };
  window.TONO = { G, DATA, S, startMatch, endMatch, showResult, press, release, tapShelf: (i) => onShelfTap(i),
    wakeNow: () => wakeUp(), stirNow: () => startStir(),
    setLang: (code) => { S.lang = code; saveSettings(); applyI18n(); layoutHud(); updateHud(); } };

  const stageEl = $('#stage'), laneEl = $('#lanes'), lordEl = $('#lord'), lordImg = $('#lordImg');
  const fxEl = $('#fxLayer'), toastEl = $('#toast'), flashEl = $('#turnFlash');
  const shelfEl = $('#shelf'), zzzEl = $('#zzz'), grabGuideEl = $('#grabGuide');

  // ---------------------------------------------------------------- sprites
  const POSES = {
    idle: 'idle', sneak: 'sneak', stop: 'stop', flat: 'flat', hang: 'hang', peek: 'peek',
    carry: 'carry', panic: 'panic', poof: 'poof', victory: 'victory', tumble: 'tumble', bow: 'bow'
  };
  const sprite = (color, pose) => `assets/img/ninja-${color}-${pose}.webp`;

  function preload() {
    const urls = [];
    DATA.players.forEach((pl) => Object.values(POSES).forEach((p) => urls.push(sprite(pl.color, p))));
    ['lord-sleep', 'lord-stir', 'lord-wake'].forEach((n) => urls.push(`assets/img/${n}.webp`));
    DATA.treasures.forEach((t) => urls.push(`assets/img/treasure-${t.id}.webp`));
    urls.push('assets/img/bg-night-tall.webp');
    urls.forEach((u) => { const i = new Image(); i.src = u; });
  }

  // ---------------------------------------------------------------- build
  function buildMatch(mode) {
    G.mode = mode;
    G.single = isSingleDevicePlayer(mode);
    G.stage = DATA.stages.find((s) => s.id === DATA.defaultStage);
    G.laneX = G.stage.lanes[mode];
    G.alert = 0; G.resultShown = false; G.grabGuideOn = false;
    $$('.pbtn').forEach((b) => b.classList.remove('dead', 'held', 'at-shelf'));
    laneEl.innerHTML = ''; shelfEl.innerHTML = '';
    grabGuideEl.classList.remove('on');
    G.players = []; G.spots = [];

    buildShelf();

    for (let i = 0; i < mode; i++) {
      const def = DATA.players[i];
      const el = document.createElement('div');
      el.className = 'ninja';
      const nimg = document.createElement('img');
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
      badge.textContent = T('safe');
      el.append(carry, badge, nimg, tag);
      laneEl.appendChild(el);
      G.players.push({
        idx: i, def, el, img: nimg, carryEl: carry, carryImg: carry.querySelector('img'), badge,
        p: 0, held: false, carrying: null, score: 0, caught: 0, dead: false, treasures: [],
        pose: null, poseUntil: 0, stunnedUntil: 0, hidden: false, shelfShown: false
      });
    }
    layoutControls();
    layoutHud();
    resetLord();
    resize();
    refreshSprites(true);
    updateHud();
  }

  function buildShelf() {
    DATA.shelfOrder.forEach((tid, i) => {
      const def = treasureDef(tid);
      const el = document.createElement('button');
      el.className = 'slot';
      el.type = 'button';
      el.dataset.tid = tid;
      el.dataset.idx = String(i);
      el.setAttribute('aria-label', treasureName(tid) + ' ' + def.points);
      const img = document.createElement('img');
      img.alt = '';
      img.src = `assets/img/treasure-${tid}.webp`;
      const pts = document.createElement('span');
      pts.className = 'slot__pts';
      pts.textContent = String(def.points);
      el.append(img, pts);
      el.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); onShelfTap(i); });
      shelfEl.appendChild(el);
      const spot = { id: tid, el, img, pts, state: 'ready', idx: i, x: 0.5, y: 0.25 };
      G.spots.push(spot);
      paintSpot(spot);
    });
  }

  function spotOf(id) { return G.spots.find((s) => s.id === id); }
  function paintSpot(s) {
    const def = treasureDef(s.id);
    s.img.src = `assets/img/treasure-${s.id}.webp`;
    s.el.classList.toggle('rare', def.tier >= 2);
    s.el.classList.toggle('taken', s.state !== 'ready');
    s.el.disabled = s.state !== 'ready';
  }

  // ---------------------------------------------------------------- layout
  function layoutControls() {
    const c = $('#controls');
    if (G.single) {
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
      const on = i < G.mode;
      b.style.display = on ? '' : 'none';
      if (on) b.style.setProperty('--c', DATA.players[i].hex);
    });
  }

  function layoutHud() {
    const box = $('#hudScores');
    box.innerHTML = '';
    if (G.single) {
      // solo: your score lives big above the pad; the rival slots (online / quick match
      // / QR room placeholders) stay small and quiet up here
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

  function updateHud() {
    G.players.forEach((p) => {
      const c = document.querySelector(`.score-chip[data-p="${p.idx}"]`);
      if (c) {
        const b = c.querySelector('b');
        if (b.textContent !== String(p.score)) { b.textContent = p.score; c.classList.remove('pulse'); void c.offsetWidth; c.classList.add('pulse'); }
        c.classList.toggle('dead', p.dead);
      }
    });
    if (G.single && G.players[0]) {
      const big = $('#soloScore');
      if (big.textContent !== String(G.players[0].score)) big.textContent = G.players[0].score;
      $('#soloPanel').classList.toggle('dead', G.players[0].dead);
    }
    $('#timeValue').textContent = Math.max(0, Math.ceil(G.timeLeft));
    $('.hud-time').classList.toggle('warn', G.timeLeft <= 10);
    const dots = $('#alertDots').children;
    for (let i = 0; i < dots.length; i++) dots[i].classList.toggle('on', i < G.alert && G.alert > 0);
  }

  function geo() {
    const L = G.stage.layout.portrait;
    return { exitY: L.exitY, shelfY: L.shelfY, rows: L.shelfRows, cols: L.shelfCols, lordX: L.lordX, lordY: L.lordY, lordH: L.lordH };
  }

  function resize() {
    const h = stageEl.clientHeight, w = stageEl.clientWidth;
    document.documentElement.style.setProperty('--stage-h', h + 'px');
    document.documentElement.classList.toggle('narrow-hud', w < 400);
    if (!G.stage) return;
    const g = geo();
    G.geo = g;
    $('#stageBg').style.backgroundImage = `url(${G.stage.bg.tall})`;
    lordEl.style.left = (g.lordX * 100) + '%';
    lordEl.style.top = (g.lordY * 100) + '%';
    lordEl.style.setProperty('--lord-h', (h * g.lordH).toFixed(1) + 'px');
    const cols = g.cols, rows = g.rows;
    G.spots.forEach((s) => {
      const col = s.idx % 5, row = Math.floor(s.idx / 5);
      s.x = cols[col]; s.y = rows[row];
      s.el.style.left = (s.x * 100) + '%';
      s.el.style.top = (s.y * 100) + '%';
      s.el.style.setProperty('--slot-h', (h * 0.062).toFixed(1) + 'px');
    });
    if (G.players.length) refreshSprites(false);
  }
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', () => setTimeout(resize, 350));

  // ---------------------------------------------------------------- sprites
  function poseFor(p) {
    if (p.pose && G.now < p.poseUntil) return p.pose;
    if (p.dead) return 'poof';
    if (p.hidden) return p.p > 0.6 ? 'flat' : 'peek';
    if (p.carrying) return 'carry';
    if (p.p >= DATA.shelfArrive) return 'peek';
    return p.held ? 'sneak' : 'idle';
  }

  function refreshSprites(force) {
    if (!G.geo || !G.players.length) return;
    const w = stageEl.clientWidth, h = stageEl.clientHeight;
    for (const p of G.players) {
      const y = lerp(G.geo.exitY, G.geo.shelfY, p.p);
      const scale = lerp(1.0, 0.74, p.p);
      const px = G.laneX[p.idx] * w, py = y * h;
      p.el.style.transform = `translate(-50%, -100%) translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`;
      const pose = poseFor(p);
      const src = sprite(p.def.color, POSES[pose] || 'idle');
      if (force || p.img.getAttribute('src') !== src) p.img.src = src;
      p.el.classList.toggle('moving', !!p.held && !p.hidden && !p.dead && G.lord.phase !== 'awake');
      p.el.classList.toggle('hiding', p.hidden);
      p.el.classList.toggle('dead', p.dead);
      p.badge.textContent = T('safe');
      if (p.carrying) {
        p.carryEl.style.display = '';
        const src2 = `assets/img/treasure-${p.carrying}.webp`;
        if (p.carryImg.getAttribute('src') !== src2) p.carryImg.src = src2;
      } else p.carryEl.style.display = 'none';
    }
  }

  // ---------------------------------------------------------------- fx
  function puffAt(xPct, yPct) {
    for (let i = 0; i < 3; i++) {
      const d = document.createElement('div');
      d.className = 'puff';
      d.style.left = (xPct + rand(-4, 4)) + '%';
      d.style.top = (yPct + rand(-4, 4)) + '%';
      d.style.animationDelay = (i * 0.07) + 's';
      fxEl.appendChild(d);
      setTimeout(() => d.remove(), 1100);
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
  function flash() { flashEl.classList.remove('on'); void flashEl.offsetWidth; flashEl.classList.add('on'); }

  function lordCry(text) {
    const c = $('#lordCry');
    c.textContent = text;
    c.classList.remove('show'); void c.offsetWidth; c.classList.add('show');
    clearTimeout(c._t);
    c._t = setTimeout(() => c.classList.remove('show'), 1100);
  }

  function setLordPose(name) {
    if (G.lord.pose === name) return;
    G.lord.pose = name;
    lordImg.src = `assets/img/lord-${name}.webp`;
  }

  // ---------------------------------------------------------------- lord
  function resetLord() {
    G.lord = { phase: 'sleep', until: 0, pose: 'sleep', nextWake: 0 };
    setLordPose('sleep');
    lordEl.classList.remove('stir', 'awake');
    zzzEl.classList.add('on');
  }

  function sleepGap() {
    const a = G.alert;
    const lo = Math.max(900, DATA.sleepMin - a * DATA.sleepStep);
    const hi = Math.max(lo + 600, DATA.sleepMax - a * DATA.sleepStep * 1.6);
    return rand(lo, hi);
  }
  function stirMs() { return Math.max(DATA.stirMin, DATA.stirBase - G.alert * DATA.stirStep); }

  function startStir() {
    if (!G.running || G.lord.phase !== 'sleep') return;
    G.lord.phase = 'stir';
    G.lord.until = now() + stirMs();
    setLordPose('stir');
    lordEl.classList.add('stir');
    zzzEl.classList.remove('on');
    lordCry(T('stirCry'));
    if (audioReady) { Audio.sfx.rustle(); Audio.say('yawn'); }
    vibrate(10);
  }

  function wakeUp() {
    if (!G.running || G.lord.phase === 'awake') return;
    G.lord.phase = 'awake';
    G.lord.until = now() + rand(DATA.awakeMin, DATA.awakeMax);
    setLordPose('wake');
    lordEl.classList.remove('stir');
    lordEl.classList.add('awake');
    zzzEl.classList.remove('on');
    lordCry(T('wakeCry'));
    flash();
    vibrate(14);
    if (audioReady) { Audio.sfx.turn(); Audio.say('wake'); }
    let any = false;
    for (const p of G.players) {
      if (p.dead) continue;
      // caught if the ninja is moving at the instant the lord's eyes open
      if (p.held && !p.hidden) { catchPlayer(p, 'wake'); any = true; }
    }
    if (any) {
      setTimeout(() => { if (audioReady) Audio.say('chase'); }, 420);
    } else if (G.players.some((p) => !p.dead && p.hidden)) {
      toast(T('safe'), 700);
    }
  }

  function backToSleep() {
    G.lord.phase = 'sleep';
    G.lord.nextWake = now() + sleepGap();
    setLordPose('sleep');
    lordEl.classList.remove('awake', 'stir');
    zzzEl.classList.add('on');
    G.players.forEach((p) => { p.hidden = false; });
    if (audioReady && Math.random() < 0.85) Audio.say(pick(['snore-a', 'snore-b']));
  }

  function catchPlayer(p, cause) {
    if (p.dead) return;
    p.caught++;
    p.held = false;
    const btn = $$('.pbtn')[p.idx]; if (btn) btn.classList.remove('held');
    p.stunnedUntil = now() + DATA.wakeCatchStun;
    p.pose = 'panic'; p.poseUntil = G.now + 900;
    p.hidden = false;
    vibrate(80);
    const y = lerp(G.geo.exitY, G.geo.shelfY, p.p);
    if (p.carrying) {
      const spot = spotOf(p.carrying);
      if (spot) { spot.state = 'gone'; paintSpot(spot); setTimeout(() => { spot.state = 'ready'; paintSpot(spot); }, DATA.restockMs); }
      p.carrying = null;
      toast(T('confiscated'), 1000);
    }
    if (audioReady) Audio.sfx.caught();
    popAt(G.laneX[p.idx] * 100, y * 100, cause === 'tap' ? T('caughtWake') : T('caught'), '#ff8a7a');
    if (p.caught >= DATA.catchesToEliminate) {
      p.dead = true; p.hidden = false;
      p.pose = 'poof'; p.poseUntil = G.now + 700;
      puffAt(G.laneX[p.idx] * 100, y * 100);
      setTimeout(() => { p.el.classList.add('dead'); }, 350);
      toast(T('eliminated'), 1400);
      if (audioReady) Audio.sfx.poof();
      vibrate([40, 60, 80]);
      const dbtn = $$('.pbtn')[p.idx]; if (dbtn) dbtn.classList.add('dead');
    } else {
      toast(T('caught'), 900);
    }
    p.el.classList.add('caught');
    setTimeout(() => p.el.classList.remove('caught'), 450);
    updateHud();
  }

  // ---------------------------------------------------------------- shelf
  function shelfPlayers() {
    return G.players.filter((p) => !p.dead && !p.hidden && p.p >= DATA.shelfArrive - 0.004);
  }

  function onShelfTap(idx) {
    const spot = G.spots[idx];
    if (!G.running || G.phase !== 'play' || !spot || spot.state !== 'ready') return;
    const cands = shelfPlayers().filter((p) => !p.carrying);
    let target = null;
    if (cands.length) {
      target = cands.reduce((a, b) => (Math.abs(G.laneX[a.idx] - spot.x) <= Math.abs(G.laneX[b.idx] - spot.x) ? a : b));
    }
    if (G.lord.phase !== 'sleep') {
      if (target) { toast(T('caughtWake'), 900); catchPlayer(target, 'tap'); }
      else toast(T('grabNeed'), 800);
      return;
    }
    if (!target) { toast(T('grabNeed'), 900); return; }
    grab(target, spot);
  }

  function grab(p, spot) {
    spot.state = 'carried'; paintSpot(spot);
    p.carrying = spot.id;
    if (audioReady) Audio.sfx.coin();
    vibrate(15);
    const def = treasureDef(spot.id);
    toast(treasureName(spot.id) + ' +' + def.points, 900);
    popAt(spot.x * 100, spot.y * 100, T('grabbed'), '#ffe066');
    if (audioReady && Math.random() < 0.35) Audio.say('suspicious');
    updateHud();
  }

  function deposit(p) {
    const def = treasureDef(p.carrying);
    p.score += def.points;
    p.treasures.push(p.carrying);
    const spot = spotOf(p.carrying);
    p.carrying = null;
    p.pose = 'victory'; p.poseUntil = G.now + 900;
    if (spot) {
      spot.state = 'gone'; paintSpot(spot);
      setTimeout(() => { spot.state = 'ready'; paintSpot(spot); }, DATA.restockMs);
    }
    if (audioReady) { Audio.sfx.escape(); Audio.say(pick(['escaped', 'suspicious'])); }
    popAt(G.laneX[p.idx] * 100, G.geo.exitY * 100, '+' + def.points, '#ffe066');
    vibrate(25);
    updateHud();
  }

  // ---------------------------------------------------------------- input
  function canAct(p) { return p && !p.dead && now() >= p.stunnedUntil; }

  function press(idx) {
    if (!G.running || G.phase === 'countdown' || G.phase === 'over') return;
    const p = G.players[idx];
    if (!canAct(p)) return;
    if (G.lord.phase === 'awake') return;   // frozen while the lord glares
    p.held = true;
    p.heldAt = now();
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
    // letting go while the lord is sitting up (or as he opens his eyes) = hide
    if ((G.lord.phase === 'stir' || G.lord.phase === 'awake') && !p.hidden) {
      p.hidden = true;
      if (audioReady) Audio.sfx.whoosh();
    }
  }

  function bindControls() {
    $$('.pbtn').forEach((btn, idx) => {
      const down = (e) => {
        e.preventDefault();
        if (!audioReady) initAudio();
        try { btn.setPointerCapture && btn.setPointerCapture(e.pointerId); } catch (_) {}
        press(idx);
      };
      const up = (e) => { e.preventDefault(); release(idx); };
      btn.addEventListener('pointerdown', down);
      btn.addEventListener('pointerup', up);
      btn.addEventListener('pointercancel', up);
      btn.addEventListener('lostpointercapture', up);
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
    });
    document.addEventListener('contextmenu', (e) => { if (e.target.closest('.pbtn')) e.preventDefault(); });
    document.addEventListener('gesturestart', (e) => e.preventDefault());
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space' || e.key === ' ') { e.preventDefault(); if (!e.repeat) press(0); }
      if (e.key === 'Enter' && !G.running) { const t = $('#titleScreen'); if (t.classList.contains('active')) startMatch(G.mode || 1); }
    });
    window.addEventListener('keyup', (e) => { if (e.code === 'Space' || e.key === ' ') { e.preventDefault(); release(0); } });
  }

  // ---------------------------------------------------------------- match flow
  function startMatch(mode) {
    initAudio();
    closeModals();
    showScreen('gameScreen');
    buildMatch(mode);
    G.running = true; G.resultShown = false; G.phase = 'countdown';
    G.timeLeft = DATA.roundSeconds;
    G.startAt = now();
    G.endAt = G.startAt + DATA.roundSeconds * 1000;
    G.now = now(); G.lastFrame = G.now;
    G.lord = { phase: 'sleep', until: 0, pose: 'sleep', nextWake: 0 };
    G.players.forEach((p) => { p.p = 0; });
    Audio.preloadVoices(['start', 'turn', 'caught', 'escaped', 'angry', 'laugh', 'found-treasure',
      'suspicious', 'come-again', 'defeat', 'snore-a', 'snore-b', 'yawn', 'wake', 'chase']);
    countdown();
    requestAnimationFrame(loop);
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
        if (audioReady) Audio.say('start');
        G.phase = 'play';
        G.endAt = now() + DATA.roundSeconds * 1000;
        G.lord.phase = 'sleep'; G.lord.nextWake = now() + 1600;
        zzzEl.classList.add('on');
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
    if (!G.pausedAt && G.phase === 'play') G.timeLeft = Math.max(0, (G.endAt - ts) / 1000);

    // alert level: the most dangerous treasure on the move sets it for everyone
    let alert = 0;
    G.players.forEach((p) => { if (p.carrying) alert = Math.max(alert, treasureDef(p.carrying).tier); });
    if (alert !== G.alert) { G.alert = alert; Audio.setTension(alert); if (alert > 0 && audioReady) Audio.sfx.alert(); }

    if (G.phase === 'play') {
      // movement (only possible while he sleeps or is just stirring)
      for (const p of G.players) {
        if (p.dead || !p.held || now() < p.stunnedUntil) continue;
        if (G.lord.phase === 'awake') continue;
        const speed = DATA.moveSpeed * dt;
        if (p.carrying) {
          p.p = Math.max(0, p.p - speed);
          if (p.p <= 0.0001) { p.p = 0; deposit(p); }
        } else {
          p.p = Math.min(1, p.p + speed);
          if (!p.shelfShown && p.p >= DATA.shelfArrive) {
            p.shelfShown = true;
            if (audioReady) Audio.sfx.ui();
          }
        }
        if (G.now - G.lastStep > 320) { G.lastStep = G.now; audioReady && Audio.sfx.step(); }
      }

      // the lord's sleep / stir / awake cycle
      const L = G.lord;
      if (L.phase === 'sleep' && L.nextWake && now() >= L.nextWake) startStir();
      else if (L.phase === 'stir' && now() >= L.until) wakeUp();
      else if (L.phase === 'awake' && now() >= L.until) backToSleep();

      // grab guide: visible while somebody stands at the shelf and the lord is asleep
      const show = G.lord.phase === 'sleep' && shelfPlayers().some((p) => !p.carrying);
      if (show !== G.grabGuideOn) {
        G.grabGuideOn = show;
        grabGuideEl.classList.toggle('on', show);
      }
      // button hints
      G.players.forEach((p) => {
        const btn = $$('.pbtn')[p.idx];
        if (!btn) return;
        const st = btn.querySelector('.pbtn__state');
        let txt = '';
        if (p.hidden) txt = T('safe');
        else if (p.p >= DATA.shelfArrive && !p.carrying) txt = T('grab');
        if (st.textContent !== txt) st.textContent = txt;
        btn.classList.toggle('at-shelf', p.p >= DATA.shelfArrive && !p.carrying);
      });
    }

    refreshSprites(false);
    updateHud();

    if (G.timeLeft <= 0 && G.phase === 'play' && !G.resultShown) endMatch();
    if (G.players.every((p) => p.dead) && !G.resultShown) endMatch(true);
    requestAnimationFrame(loop);
  }

  function endMatch(allDead) {
    G.resultShown = true;
    G.phase = 'over';
    G.running = false;
    G.players.forEach((p) => { p.held = false; });
    $$('.pbtn').forEach((b) => b.classList.remove('held'));
    Audio.stopVoice();
    if (audioReady) Audio.sfx.result();
    if (!allDead) toast(T('timeUp'), 1200);
    setTimeout(showResult, 900);
  }

  function showResult() {
    showScreen('resultScreen');
    const rows = G.players.slice().sort((a, b) => b.score - a.score || (b.treasures?.length || 0) - (a.treasures?.length || 0) || a.caught - b.caught);
    const table = $('#resultTable');
    table.innerHTML = '';
    rows.forEach((p, i) => {
      const row = document.createElement('div');
      row.className = 'res-row' + (i === 0 && p.score > 0 ? ' winner' : '');
      const list = (p.treasures || []).map((id) => `<img src="assets/img/treasure-${id}.webp" alt="${treasureName(id)}" title="${treasureName(id)}">`).join('');
      row.innerHTML = `
        <div class="res-rank">${i + 1}</div>
        <div class="res-main">
          <div class="res-name"><i style="background:${p.def.hex}"></i>${p.idx + 1}P</div>
          <div class="res-sub">${list || '<span style="opacity:.5">—</span>'}
            <span class="res-badge ${p.dead ? '' : 'alive'}">${p.dead ? T('out') : T('alive')}</span>
          </div>
        </div>
        <div class="res-score">${p.score}<small>${T('score')}</small></div>`;
      table.appendChild(row);
    });
    const top = rows[0] ? rows[0].score : 0;
    if (top > (best[G.mode] || 0)) {
      best[G.mode] = top; saveBest();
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

  // ---------------------------------------------------------------- wiring
  function boot() {
    applyI18n(); applySettings();
    preload();
    bindControls();
    $$('.mode-btn').forEach((b) => b.addEventListener('click', () => { initAudio(); startMatch(parseInt(b.dataset.mode, 10)); }));
    $('#btnAgain').addEventListener('click', () => { startMatch(G.mode); });
    $('#btnChangeMode').addEventListener('click', () => { showScreen('titleScreen'); $('#bestScore').textContent = best[1] || 0; });
    $('#btnHowto').addEventListener('click', () => { initAudio(); audioReady && Audio.sfx.ui(); openModal('howtoModal'); });
    $('#btnSettings').addEventListener('click', () => { initAudio(); openModal('settingsModal'); });
    $('#btnPro').addEventListener('click', () => openModal('proModal'));
    $$('.modal-close').forEach((b) => b.addEventListener('click', closeModals));
    $$('.modal').forEach((m) => m.addEventListener('click', (e) => { if (e.target === m) closeModals(); }));
    $$('.switch').forEach((sw) => sw.addEventListener('click', () => { initAudio(); setSetting(sw.dataset.set, !S[sw.dataset.set]); audioReady && Audio.sfx.ui(); }));
    $$('#textSeg button').forEach((b) => b.addEventListener('click', () => { setSetting('text', b.dataset.size); }));
    $('#langSelect').addEventListener('change', (e) => { S.lang = e.target.value; saveSettings(); applyI18n(); refreshSprites(true); layoutHud(); updateHud(); });
    $('#btnQuit').addEventListener('click', () => {
      G.running = false; G.phase = 'idle'; G.resultShown = true;
      Audio.stopVoice(); Audio.stopBGM();
      $$('.pbtn').forEach((b) => b.classList.remove('held', 'dead', 'at-shelf'));
      showScreen('titleScreen');
      $('#bestScore').textContent = best[1] || 0;
    });
    resize();
    showScreen('titleScreen');
    playOpening();
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
