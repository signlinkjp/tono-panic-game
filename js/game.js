/* TONO PANIC!! — game logic.
 * The match state is kept in one plain object (G) and rendered by a single rAF loop,
 * so an online mode can later share the same state without touching the DOM code. */
(function () {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

  const STORE_SETTINGS = 'tono_settings_v1';
  const STORE_BEST = 'tono_best_v1';
  const PHRASE = ['syl-da', 'syl-ru', 'syl-ma', 'syl-sa', 'syl-n', 'syl-ga', 'syl-ko', 'syl-ro', 'syl-n', 'syl-da'];

  const DEFAULTS = { lang: 'ja', text: 'm', bgm: true, se: true, voice: true, vibrate: true, reduceMotion: false };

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

  // ---------------------------------------------------------------- audio
  const vibrate = (ms) => { if (S.vibrate && navigator.vibrate) { try { navigator.vibrate(ms); } catch (e) {} } };
  let audioReady = false;
  function initAudio() {
    Audio.setBgm(S.bgm); Audio.setSe(S.se); Audio.setVoice(S.voice);
    Audio.unlock().then((ok) => {
      if (ok) { audioReady = true; $('#soundHint').classList.remove('show'); if (G.running && S.bgm) Audio.startBGM(); }
    });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { Audio.suspend(); G.pausedAt = performance.now(); }
    else {
      Audio.resume();
      if (G.pausedAt) { const d = performance.now() - G.pausedAt; G.lord.nextAt += d; G.judgeAt += d; G.graceAt += d; G.endAt += d; if (G.lord.faceEndAt) G.lord.faceEndAt += d; G.pausedAt = 0; }
    }
  });
  window.addEventListener('pageshow', () => { Audio.resume(); });
  window.addEventListener('focus', () => { if (Audio.state === 'suspended') Audio.resume(); });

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
    mode: 1, running: false, phase: 'idle', startAt: 0, now: 0, endAt: 0,
    timeLeft: DATA.roundSeconds, players: [], spots: [], stage: null, laneX: [],
    lord: { phase: 'back', nextAt: 0, index: 0, turnAtSyllable: 5, faceEndAt: 0, pose: 'back' },
    judgeAt: 0, graceAt: 0, alert: 0, pausedAt: 0, lastStep: 0, lastFrame: 0,
    resultShown: false
  };
  const stageEl = $('#stage'), laneEl = $('#lanes'), lordEl = $('#lord'), lordImg = $('#lordImg');
  const fxEl = $('#fxLayer'), toastEl = $('#toast'), flashEl = $('#turnFlash');

  // ---------------------------------------------------------------- sprites
  const POSES = {
    idle: 'idle', sneak: 'sneak', stop: 'stop', flat: 'flat', hang: 'hang', peek: 'peek',
    carry: 'carry', panic: 'panic', poof: 'poof', victory: 'victory', tumble: 'tumble', bow: 'bow'
  };
  const sprite = (color, pose) => `assets/img/ninja-${color}-${pose}.webp`;

  function preload() {
    const urls = [];
    DATA.players.forEach((pl) => Object.values(POSES).forEach((p) => urls.push(sprite(pl.color, p))));
    ['lord-back', 'lord-half', 'lord-point', 'lord-surprise', 'lord-angry', 'lord-fury',
      'lord-laugh', 'lord-scan', 'lord-squint', 'lord-clap', 'lord-slump', 'lord-fan']
      .forEach((n) => urls.push(`assets/img/${n}.webp`));
    DATA.treasures.forEach((t) => urls.push(`assets/img/treasure-${t.id}.webp`));
    urls.forEach((u) => { const i = new Image(); i.src = u; });
  }

  // ---------------------------------------------------------------- build
  function buildMatch(mode) {
    G.mode = mode;
    $$('.pbtn').forEach((b) => b.classList.remove('dead', 'held'));
    G.stage = DATA.stages.find((s) => s.id === DATA.defaultStage);
    G.laneX = G.stage.lanes[mode];
    G.geo = { treasureY: G.stage.treasureY, exitY: G.stage.exit.y, lordY: G.stage.lord.y };
    G.players = [];
    G.spots = [];
    laneEl.innerHTML = '';
    const n = mode;

    // treasure spots: a different treasure per lane, cycling high-value ones in later lanes
    const pool = DATA.treasures.slice();
    for (let i = 0; i < n; i++) {
      const def = DATA.players[i];
      const tId = pool[Math.floor(Math.random() * pool.length)].id;
      const tel = document.createElement('div');
      tel.className = 'treasure';
      tel.style.left = (G.laneX[i] * 100) + '%';
      tel.style.top = (G.geo.treasureY * 100) + '%';
      const img = document.createElement('img');
      img.alt = '';
      tel.appendChild(img);
      laneEl.appendChild(tel);
      G.spots.push({ id: tId, el: tel, img, state: 'ready', lane: i });

      const el = document.createElement('div');
      el.className = 'ninja';
      el.style.left = '0'; el.style.top = '0';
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
        pose: null, poseUntil: 0, stunnedUntil: 0, hidden: false, pointerId: null
      });
      paintSpot(G.spots[i]);
    }
    layoutControls();
    layoutHud();
    refreshSprites(true);
  }

  function paintSpot(s) {
    const def = treasureDef(s.id);
    s.img.src = `assets/img/treasure-${s.id}.webp`;
    s.el.classList.toggle('rare', def.tier >= 2);
    s.el.classList.toggle('empty', s.state !== 'ready');
  }

  function layoutControls() {
    const c = $('#controls');
    // portrait dock: 1-3 players sit in one row, 4 players use a 2x2 block so each
    // pad stays thumb-sized and every pad stays at the bottom of the screen
    const cols = G.mode === 4 ? 2 : G.mode;
    c.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
    c.dataset.mode = String(G.mode);
    $$('.pbtn').forEach((b, i) => {
      const on = i < G.mode;
      b.style.display = on ? '' : 'none';
      if (on) b.style.setProperty('--c', DATA.players[i].hex);
    });
  }

  function layoutHud() {
    const box = $('#hudScores');
    box.innerHTML = '';
    G.players.forEach((p) => {
      const d = document.createElement('div');
      d.className = 'score-chip';
      d.dataset.p = p.idx;
      d.innerHTML = `<i style="background:${p.def.hex}"></i><b>0</b>`;
      box.appendChild(d);
    });
  }

  function updateHud() {
    G.players.forEach((p) => {
      const c = document.querySelector(`.score-chip[data-p="${p.idx}"]`);
      if (!c) return;
      const b = c.querySelector('b');
      if (b.textContent !== String(p.score)) { b.textContent = p.score; c.classList.remove('pulse'); void c.offsetWidth; c.classList.add('pulse'); }
      c.classList.toggle('dead', p.dead);
    });
    $('#timeValue').textContent = Math.max(0, Math.ceil(G.timeLeft));
    $('.hud-time').classList.toggle('warn', G.timeLeft <= 10);
    const dots = $('#alertDots').children;
    for (let i = 0; i < dots.length; i++) dots[i].classList.toggle('on', i < G.alert && G.alert > 0);
  }

  // ---------------------------------------------------------------- sprites
  function poseFor(p) {
    if (p.pose && G.now < p.poseUntil) return p.pose;
    if (p.dead) return 'poof';
    if (p.hidden) return p.p > 0.72 ? 'hang' : p.p > 0.42 ? 'peek' : p.p > 0.18 ? 'flat' : 'peek';
    if (p.held && (G.phase === 'chant' || G.phase === 'resume')) return 'sneak';
    if (p.carrying) return 'carry';
    return p.held ? 'sneak' : 'idle';
  }

  function refreshSprites(force) {
    if (!G.geo || !G.players.length) return;
    // position with a composited transform instead of left/top so the browser never
    // re-lays-out the stage while a ninja moves (matters on phones in Safari)
    const w = stageEl.clientWidth, h = stageEl.clientHeight;
    for (const p of G.players) {
      const y = lerp(G.geo.exitY, G.geo.treasureY, p.p);
      const scale = lerp(1.0, 0.68, p.p);
      const px = G.laneX[p.idx] * w, py = y * h;
      p.el.style.transform = `translate(-50%, -100%) translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`;
      const pose = poseFor(p);
      const src = sprite(p.def.color, POSES[pose] || 'idle');
      if (force || p.img.getAttribute('src') !== src) p.img.src = src;
      p.el.classList.toggle('moving', p.held && !p.hidden && !p.dead && G.phase !== 'turning' && G.phase !== 'facing');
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
    c.classList.add('show');
    setTimeout(() => c.classList.remove('show'), 1100);
  }
  function lordPose(name) {
    if (G.lord.pose === name) return;
    G.lord.pose = name;
    lordImg.src = `assets/img/lord-${name}.webp`;
  }

  // ---------------------------------------------------------------- match flow
  function startMatch(mode) {
    initAudio();
    showScreen('gameScreen');
    buildMatch(mode);
    resize();
    G.running = true; G.resultShown = false; G.phase = 'countdown';
    G.timeLeft = DATA.roundSeconds;
    G.startAt = performance.now();
    G.endAt = G.startAt + DATA.roundSeconds * 1000 + 2400;
    G.now = performance.now();
    G.lastFrame = G.now;
    G.alert = 0;
    lordPose('back');
    G.lord = { phase: 'idle', nextAt: G.now + 2400, index: 0, turnAtSyllable: 5, faceEndAt: 0, pose: 'back' };
    Audio.preloadVoices(['start', 'turn', 'caught', 'escaped', 'angry', 'laugh', 'found-treasure', 'suspicious', 'come-again', 'defeat', 'chant-full', ...PHRASE]);
    countdown();
    requestAnimationFrame(loop);
  }

  function countdown() {
    let n = 3;
    toast(T('getReady'), 700);
    const tick = () => {
      if (!G.running) return;
      if (n > 0) {
        toast(String(n), 600); audioReady && Audio.sfx.ui(); vibrate(20);
        n--; setTimeout(tick, 620);
      } else {
        toast(T('go'), 700); audioReady && Audio.sfx.coin();
        Audio.say('start');
        G.phase = 'resume'; G.lord.nextAt = performance.now() + 600;
      }
    };
    setTimeout(tick, 200);
  }

  function startChant() {
    G.phase = 'chant';
    G.lord.index = 0;
    G.lord.turnAtSyllable = Math.round(rand(DATA.turnAfterMin, DATA.turnAfterMax));
    G.lord.nextAt = G.now + rand(DATA.resumeGapMin, DATA.resumeGapMax) * 0.4;
    lordPose('back');
    lordEl.classList.remove('facing', 'turning');
  }

  function chantStep() {
    const key = PHRASE[G.lord.index % PHRASE.length];
    G.lord.index++;
    const gap = rand(DATA.chantGapMin, DATA.chantGapMax) * (1 - G.alert * 0.05);
    let dur = 0.42;
    if (audioReady) {
      Audio.say(key);
      const d = Audio.durationOf(key);
      if (d) dur = d;
    }
    const wait = dur * 1000 + gap;
    G.lord.nextAt = G.now + wait;
    if (G.lord.index >= G.lord.turnAtSyllable) {
      // the lord cuts his own chant short and spins around when the word would end
      G.lord.turnScheduledAt = G.now + wait;
      G.phase = 'chant-end';
    }
  }

  function beginTurn() {
    G.phase = 'turning';
    G.graceResolved = false;
    G.lord.faceEndAt = 0;
    // real clock, not the last rendered frame: the judgement must not depend on frame rate
    const t = performance.now();
    G.lord.turnStart = t;
    G.judgeAt = t + DATA.turnFaceMs;
    G.graceAt = G.judgeAt + Math.max(DATA.graceMin, DATA.graceBase - G.alert * DATA.graceStep);
    lordPose('half');
    lordEl.classList.add('turning');
    flash(); vibrate(12);
    audioReady && Audio.sfx.turn();
    if (audioReady) Audio.say('turn').then(() => {});
    lordCry(T('turnCry'));
    // a moving ninja is the one in danger: flag them now
    G.players.forEach((p) => {
      if (!p.dead && p.held) {
        const ring = document.createElement('div');
        ring.className = 'alert-ring';
        ring.style.left = (G.laneX[p.idx] * 100) + '%';
        ring.style.top = (lerp(G.geo.exitY, G.geo.treasureY, p.p) * 100) + '%';
        fxEl.appendChild(ring);
        p.alertRing = ring;
      }
    });
  }

  function facePlayers() {
    G.phase = 'facing';
    lordPose('point');
    lordEl.classList.add('facing');
    G.players.forEach((p) => { if (p.alertRing) { p.alertRing.remove(); p.alertRing = null; } });
  }

  function resolveGrace() {
    let anyCaught = false;
    for (const p of G.players) {
      if (p.dead) continue;
      // only a ninja who was already moving when the lord turned is in danger;
      // pressing after the turn never counts against the player
      if (p.held && p.heldAt <= G.judgeAt + 20) {
        anyCaught = true;
        catchPlayer(p);
      }
    }
    if (anyCaught) {
      lordPose('fury');
      audioReady && Audio.say('caught');
      setTimeout(() => { if (G.phase !== 'chant') lordPose('angry'); }, 900);
    } else {
      const anyHidden = G.players.some((p) => !p.dead && p.hidden);
      if (anyHidden) { toast(T('safe'), 700); }
    }
    G.phase = 'facing';
    G.lord.faceEndAt = performance.now() + rand(DATA.faceMin, DATA.faceMax);
  }

  function catchPlayer(p) {
    p.caught++;
    p.held = false;
    const btn = $$('.pbtn')[p.idx]; if (btn) btn.classList.remove('held');
    p.stunnedUntil = performance.now() + 900;
    p.pose = 'panic'; p.poseUntil = G.now + 900;
    vibrate(80);
    const y = lerp(G.geo.exitY, G.geo.treasureY, p.p);
    if (p.carrying) {
      const spot = G.spots[p.idx];
      spot.state = 'gone';
      paintSpot(spot);
      setTimeout(() => { spot.state = 'ready'; paintSpot(spot); }, DATA.restockMs);
      p.carrying = null;
      toast(T('confiscated'), 1000);
    }
    audioReady && Audio.sfx.caught();
    popAt(G.laneX[p.idx] * 100, y * 100, T('caught'), '#ff8a7a');
    if (p.caught >= DATA.catchesToEliminate) {
      p.dead = true; p.hidden = false;
      p.pose = 'poof'; p.poseUntil = G.now + 700;
      puffAt(G.laneX[p.idx] * 100, y * 100);
      setTimeout(() => { p.el.classList.add('dead'); }, 350);
      toast(T('eliminated'), 1400);
      audioReady && Audio.sfx.poof();
      vibrate([40, 60, 80]);
      const btn = $$('.pbtn')[p.idx]; if (btn) btn.classList.add('dead');
    } else {
      toast(T('caught'), 900);
    }
    p.el.classList.add('caught');
    setTimeout(() => p.el.classList.remove('caught'), 450);
  }

  function deposit(p) {
    const def = treasureDef(p.carrying);
    p.score += def.points;
    p.treasures = p.treasures || [];
    p.treasures.push(p.carrying);
    p.carrying = null;
    p.pose = 'victory'; p.poseUntil = G.now + 900;
    const spot = G.spots[p.idx];
    spot.state = 'gone'; paintSpot(spot);
    setTimeout(() => {
      if (DATA.restockMode === 'rotate') {
        spot.id = pick(DATA.treasures.filter((t) => t.id !== spot.id)).id;
      }
      spot.state = 'ready'; paintSpot(spot);
    }, DATA.restockMs);
    audioReady && Audio.sfx.escape();
    audioReady && Audio.say(pick(['escaped', 'suspicious']));
    popAt(G.laneX[p.idx] * 100, G.geo.exitY * 100, '+' + def.points, '#ffe066');
    lordPose('surprise');
    setTimeout(() => { if (G.phase !== 'turning' && G.phase !== 'facing') lordPose('back'); }, 700);
    vibrate(25);
    updateHud();
  }

  // ---------------------------------------------------------------- input
  function press(idx) {
    if (!G.running) return;
    const p = G.players[idx];
    if (!p || p.dead || performance.now() < p.stunnedUntil) return;
    if (G.phase === 'countdown' || G.phase === 'over') return;
    p.held = true;
    p.heldAt = performance.now();
    const btn = $$('.pbtn')[idx]; if (btn) btn.classList.add('held');
    vibrate(8);
  }
  function release(idx) {
    const p = G.players[idx];
    if (!p) return;
    p.held = false;
    const btn = $$('.pbtn')[idx]; if (btn) btn.classList.remove('held');
    if (!G.running || p.dead) return;
    // releasing while the lord is turning/facing: hide
    if ((G.phase === 'turning' || G.phase === 'facing') && G.now <= G.graceAt) {
      hidePlayer(p);
    }
  }
  function hidePlayer(p) {
    if (p.hidden) return;
    p.hidden = true;
    audioReady && Audio.sfx.whoosh();
    setTimeout(() => { if (G.phase === 'chant' || G.phase === 'resume') p.hidden = false; }, DATA.hideForMs);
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

  // ---------------------------------------------------------------- loop
  function loop(ts) {
    if (!G.running) return;
    G.now = ts;
    const dt = Math.min(0.09, (ts - G.lastFrame) / 1000 || 0);
    G.lastFrame = ts;
    if (!G.pausedAt && G.phase !== 'countdown' && G.phase !== 'over') G.timeLeft = Math.max(0, (G.endAt - 2400 - ts) / 1000);

    // treasure carried -> alert level (the hardest treasure sets it for everyone)
    let alert = 0;
    G.players.forEach((p) => { if (p.carrying) alert = Math.max(alert, treasureDef(p.carrying).tier); });
    if (alert !== G.alert) { G.alert = alert; Audio.setTension(alert); if (alert > 0) audioReady && Audio.sfx.alert(); }

    // movement
    for (const p of G.players) {
      if (p.dead || !p.held || performance.now() < p.stunnedUntil) continue;
      if (G.phase !== 'chant' && G.phase !== 'resume') continue;
      const speed = DATA.moveSpeed * dt;
      if (p.carrying) {
        p.p = Math.max(0, p.p - speed);
        if (p.p <= 0.0001) { p.p = 0; deposit(p); }
      } else {
        p.p = Math.min(1, p.p + speed);
        const spot = G.spots[p.idx];
        if (p.p >= 1 && spot.state === 'ready') {
          p.carrying = spot.id;
          spot.state = 'carried'; paintSpot(spot);
          audioReady && Audio.sfx.coin();
          toast(treasureName(spot.id) + ' ' + treasureDef(spot.id).points, 800);
        }
      }
      // footsteps
      if (G.now - G.lastStep > 300) { G.lastStep = G.now; audioReady && Audio.sfx.step(); }
    }

    // lord state machine
    if (G.phase === 'chant' && G.now >= G.lord.nextAt) chantStep();
    if (G.phase === 'chant-end' && G.now >= G.lord.turnScheduledAt) beginTurn();
    if (G.phase === 'turning' && G.now >= G.judgeAt) facePlayers();
    if (G.phase === 'facing') {
      if (G.now >= G.graceAt && !G.graceResolved) { G.graceResolved = true; resolveGrace(); }
      if (G.now >= (G.lord.faceEndAt || 0) && G.lord.faceEndAt) {
        G.phase = 'resume';
        lordPose('back');
        lordEl.classList.remove('facing', 'turning');
        G.graceResolved = false;
        G.lord.nextAt = G.now + rand(DATA.resumeGapMin, DATA.resumeGapMax);
        G.players.forEach((p) => { p.hidden = false; });
      }
    }
    if (G.phase === 'resume' && G.now >= G.lord.nextAt) startChant();

    refreshSprites(false);
    updateHud();

    if (G.timeLeft <= 0 && !G.resultShown) endMatch();
    if (G.players.every((p) => p.dead) && !G.resultShown) endMatch(true);
    requestAnimationFrame(loop);
  }

  function endMatch(allDead) {
    G.resultShown = true;
    G.phase = 'over';
    G.running = false;
    Audio.stopVoice();
    audioReady && Audio.sfx.result();
    if (!allDead) toast(T('timeUp'), 1200);
    setTimeout(showResult, 900);
  }

  function showResult() {
    showScreen('resultScreen');
    const rows = G.players.slice().sort((a, b) => b.score - a.score || b.treasures?.length - a.treasures?.length || a.caught - b.caught);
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

  // ---------------------------------------------------------------- resize
  function resize() {
    const h = stageEl.clientHeight;
    document.documentElement.style.setProperty('--stage-h', h + 'px');
    // the HUD shrinks when the portrait column is narrow (small phone or a landscape window)
    document.documentElement.classList.toggle('narrow-hud', stageEl.clientWidth < 400);
    if (!G.stage) return;
    // portrait only: the tall background and the portrait geometry are used whichever
    // way the device is held, because the whole play area is a portrait frame
    $('#stageBg').style.backgroundImage = `url(${G.stage.bg.tall})`;
    const L = G.stage.layout.portrait;
    G.geo = { treasureY: L.treasureY, exitY: L.exitY, lordY: L.lordY };
    lordEl.style.top = (L.lordY * 100) + '%';
    $('#stageBg').style.backgroundPosition = 'center bottom';
    if (G.spots) G.spots.forEach((s) => { s.el.style.top = (L.treasureY * 100) + '%'; });
    if (G.players.length) refreshSprites(false);
  }
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', () => setTimeout(resize, 350));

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
      $$('.pbtn').forEach((b) => b.classList.remove('held', 'dead'));
      showScreen('titleScreen');
      $('#bestScore').textContent = best[1] || 0;
    });
    // opening: once per session, tap to enter the title
    const op = $('#opening');
    op.classList.add('active');
    const enter = () => {
      initAudio();
      op.classList.remove('active');
      showScreen('titleScreen');
      op.removeEventListener('pointerdown', enter);
    };
    op.addEventListener('pointerdown', enter);
    resize();
    showScreen('titleScreen');
    document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
    showScreen('titleScreen');
  }

  document.addEventListener('DOMContentLoaded', boot);

  // small hook for automated checks and debugging
  window.TONO = { G, DATA, S, startMatch, beginTurn, endMatch, showResult, press, release };
})();
