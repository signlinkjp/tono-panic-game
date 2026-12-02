/* TONO PANIC!! — audio engine.
 * Everything is synthesised with Web Audio (koto/taiko/shakuhachi-flavoured cues and a
 * pentatonic loop) except the lord's voice, which uses the bundled VOICEVOX MP3 clips.
 *
 * iOS Safari: an AudioContext only starts from a real user gesture, and <audio> clips
 * drop out or play silently. So:
 *   - the context is created inside the very first touchstart/pointerdown and resumed
 *     synchronously, with a one-sample silent buffer played in the same gesture;
 *   - every voice clip is fetched and decoded into an AudioBuffer and played through an
 *     AudioBufferSourceNode, so there is no <audio> element involved at all;
 *   - visibilitychange / pageshow / focus / any tap re-checks the context state and
 *     resumes it when the phone has interrupted it (lock screen, call, app switch).
 */
window.Audio = (function () {
  let ctx = null, master, bgmBus, seBus, voiceBus, silentBuf;
  let bgmOn = true, seOn = true, voiceOn = true;
  let unlocked = false, primed = false;
  let timer = null, nextStepTime = 0, step = 0, tension = 0;
  const voices = new Map();
  const durations = new Map();
  const STEP = 0.135;              // seconds per 16th note
  const PENTA = [0, 3, 5, 7, 10];  // minor pentatonic

  function ensure() {
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = 0.9; master.connect(ctx.destination);
    bgmBus = ctx.createGain(); bgmBus.gain.value = 0.30; bgmBus.connect(master);
    seBus = ctx.createGain(); seBus.gain.value = 0.7; seBus.connect(master);
    voiceBus = ctx.createGain(); voiceBus.gain.value = 1.0; voiceBus.connect(master);
    silentBuf = ctx.createBuffer(1, 1, ctx.sampleRate);
    return ctx;
  }

  /** Call synchronously from a user gesture (iOS). Never awaited. */
  function kick() {
    ensure();
    if (!ctx) return false;
    if (ctx.state !== 'running' && ctx.resume) { try { ctx.resume(); } catch (e) { /* ignore */ } }
    if (!primed) {
      try {
        const s = ctx.createBufferSource();
        s.buffer = silentBuf; s.connect(ctx.destination); s.start(0);
        primed = true;
      } catch (e) { /* ignore */ }
    }
    if (ctx.state === 'running') {
      unlocked = true;
      if (bgmOn) startBGM();
    }
    return unlocked;
  }

  async function unlock() {
    kick();
    if (!ctx) return false;
    if (ctx.state === 'suspended') { try { await ctx.resume(); } catch (e) { /* ignore */ } }
    unlocked = ctx.state === 'running';
    if (unlocked && bgmOn) startBGM();
    return unlocked;
  }

  function suspend() { if (ctx && ctx.state === 'running') ctx.suspend(); }
  function resume() { if (!ctx) return; if (ctx.state !== 'running') ctx.resume(); if (bgmOn) startBGM(); }

  /** Resume an already created context without creating one (focus / pageshow). */
  function nudge() {
    if (!ctx) return;
    if (ctx.state !== 'running' && ctx.resume) { try { ctx.resume(); } catch (e) { /* ignore */ } }
    if (ctx.state === 'running' && bgmOn) startBGM();
  }

  // Any gesture on the page keeps the audio graph alive; a locked phone or a call can
  // leave it "interrupted", and the next tap puts it back on its feet.
  ['pointerdown', 'touchstart', 'keydown', 'click'].forEach((ev) => {
    document.addEventListener(ev, kick, { capture: true, passive: true });
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) nudge(); });
  window.addEventListener('pageshow', () => { nudge(); });
  window.addEventListener('focus', () => { nudge(); });

  // ---------- helpers ----------
  function now() { return ctx ? ctx.currentTime : 0; }
  function envGain(t0, peak, attack, decay) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);
    return g;
  }
  function noiseBuffer(seconds) {
    const len = Math.floor(ctx.sampleRate * seconds);
    const b = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }
  let noiseBuf = null;
  function noise() { if (!noiseBuf) noiseBuf = noiseBuffer(1.2); return noiseBuf; }

  function koto(freq, t, dur, gain, bus) {
    const o1 = ctx.createOscillator(), o2 = ctx.createOscillator(), g = envGain(t, gain, 0.008, dur);
    o1.type = 'triangle'; o1.frequency.value = freq;
    o2.type = 'sine'; o2.frequency.value = freq * 2.01;
    const mix = ctx.createGain(); mix.gain.value = 0.32;
    o1.connect(g); o2.connect(mix); mix.connect(g); g.connect(bus || seBus);
    o1.start(t); o2.start(t); o1.stop(t + dur + 0.1); o2.stop(t + dur + 0.1);
  }
  function taiko(t, gain, bus) {
    const o = ctx.createOscillator(), g = envGain(t, gain, 0.004, 0.26);
    o.type = 'sine'; o.frequency.setValueAtTime(120, t); o.frequency.exponentialRampToValueAtTime(46, t + 0.22);
    o.connect(g); g.connect(bus || seBus); o.start(t); o.stop(t + 0.3);
    const s = ctx.createBufferSource(), ng = ctx.createGain(), bp = ctx.createBiquadFilter();
    s.buffer = noise(); bp.type = 'bandpass'; bp.frequency.value = 320; ng.gain.value = gain * 0.25;
    s.connect(bp); bp.connect(ng); ng.connect(bus || seBus); s.start(t); s.stop(t + 0.06);
  }
  function mokugyo(t, gain, bus, accent) {
    // a hollow wooden 'pok': a click of noise plus a short resonant body
    const s = ctx.createBufferSource(), ng = envGain(t, gain * 0.5, 0.002, 0.09), bp = ctx.createBiquadFilter();
    s.buffer = noise(); bp.type = 'bandpass'; bp.frequency.value = accent ? 1050 : 1500; bp.Q.value = 3.2;
    s.connect(bp); bp.connect(ng); ng.connect(bus || seBus); s.start(t); s.stop(t + 0.12);
    const o = ctx.createOscillator(), g = envGain(t, gain * 0.55, 0.003, 0.13);
    o.type = 'sine'; o.frequency.setValueAtTime(accent ? 520 : 680, t);
    o.frequency.exponentialRampToValueAtTime(accent ? 300 : 430, t + 0.1);
    o.connect(g); g.connect(bus || seBus); o.start(t); o.stop(t + 0.16);
  }
  function bell(t, gain, bus) {
    // temple bell: a low fundamental with two inharmonic partials, long tail
    [[196, 1], [392, 0.4], [523, 0.22]].forEach(([f, a]) => {
      const o = ctx.createOscillator(), g = envGain(t, gain * a, 0.01, 1.6);
      o.type = 'sine'; o.frequency.value = f;
      o.connect(g); g.connect(bus || seBus); o.start(t); o.stop(t + 1.7);
    });
  }
  function shaker(t, gain) {
    const s = ctx.createBufferSource(), g = envGain(t, gain, 0.004, 0.06), hp = ctx.createBiquadFilter();
    s.buffer = noise(); hp.type = 'highpass'; hp.frequency.value = 5200;
    s.connect(hp); hp.connect(g); g.connect(bgmBus); s.start(t); s.stop(t + 0.09);
  }

  // ---------- BGM ----------
  // Two-bar pentatonic loop: koto melody, taiko pulse, shaker. Slightly faster when the
  // lord is on high alert, so the room "tightens" as bigger treasures are carried.
  const MELODY = [
    [0, 62], [2, 65], [4, 67], [6, 69], [8, 72], [10, 69], [12, 67], [14, 65],
    [16, 67], [18, 69], [20, 72], [22, 74], [24, 72], [26, 69], [28, 67], [30, 65],
    [32, 62], [34, 65], [36, 67], [38, 69], [40, 72], [42, 74], [44, 76], [46, 74],
    [48, 72], [50, 69], [52, 67], [54, 65], [56, 62], [58, 65], [60, 62], [62, 60]
  ];
  const BASS = [0, 16, 32, 40, 48, 56];

  // Each stage gets its own two-bar loop so the room changes with the stage card.
  //   morning-dojo: bright major pentatonic, quick shaker — a training morning
  //   noon-temple : slow, wooden fish on the beat, a bell at the top of the phrase
  //   night-castle: the original minor pentatonic with taiko
  const PATTERNS = {
    'morning-dojo': {
      step: 0.126,
      melody: [[0, 67], [2, 69], [4, 71], [6, 74], [8, 76], [10, 74], [12, 71], [14, 69],
               [16, 71], [18, 74], [20, 76], [22, 79], [24, 76], [26, 74], [28, 71], [30, 69],
               [32, 67], [34, 71], [36, 74], [38, 76], [40, 79], [42, 81], [44, 79], [46, 76],
               [48, 74], [50, 71], [52, 69], [54, 71], [56, 67], [58, 69], [60, 67], [62, 64]],
      bass: [0, 16, 32, 48],
      perc: 'shaker'
    },
    'noon-temple': {
      step: 0.152,
      melody: [[0, 62], [4, 65], [8, 69], [12, 65], [16, 67], [20, 69], [24, 72], [28, 69],
               [32, 65], [36, 67], [40, 69], [44, 65], [48, 62], [52, 65], [56, 60], [60, 62]],
      bass: [0, 32],
      perc: 'mokugyo'
    },
    'night-castle': {
      step: 0.135,
      melody: MELODY,
      bass: BASS,
      perc: 'taiko'
    }
  };
  let stageId = 'night-castle';
  function setStage(id) { stageId = PATTERNS[id] ? id : 'night-castle'; }

  function midiFreq(m) { return 440 * Math.pow(2, (m - 69) / 12); }

  function scheduler() {
    if (!ctx) return;
    const pat = PATTERNS[stageId];
    const ahead = 0.25;
    while (nextStepTime < ctx.currentTime + ahead) {
      const t = nextStepTime;
      const s = step % 64;
      const onBeat = pat.bass.includes(s);
      if (onBeat) {
        if (pat.perc === 'taiko') taiko(t, 0.5, bgmBus);
        else if (pat.perc === 'mokugyo') mokugyo(t, 0.42, bgmBus, true);
        else taiko(t, 0.26, bgmBus);
      }
      if (pat.perc === 'shaker' && s % 4 === 2) shaker(t, 0.16);
      if (pat.perc === 'taiko' && s % 4 === 2) shaker(t, 0.16);
      if (s % 8 === 6) shaker(t, 0.1);
      if (pat.perc === 'mokugyo' && s % 16 === 8) mokugyo(t, 0.22, bgmBus, false);
      if (pat.perc === 'mokugyo' && (s === 0 || s === 32)) bell(t, 0.16, bgmBus);
      const note = pat.melody.find((n) => n[0] === s);
      if (note) koto(midiFreq(note[1]), t, 0.34, 0.28, bgmBus);
      if (s === 0 || s === 32) koto(midiFreq(pat.perc === 'mokugyo' ? 43 : 50), t, 0.6, 0.2, bgmBus);
      nextStepTime += pat.step / (1 + tension * 0.05);
      step++;
    }
  }

  function startBGM() {
    ensure();
    if (!ctx || !bgmOn || ctx.state !== 'running') return;
    if (timer) return;
    nextStepTime = ctx.currentTime + 0.12;
    timer = setInterval(scheduler, 60);
  }
  function stopBGM() { if (timer) { clearInterval(timer); timer = null; } }

  function setBgm(on) { bgmOn = on; if (on) { if (unlocked) startBGM(); } else stopBGM(); }
  function setSe(on) { seOn = on; }
  function setVoice(on) { voiceOn = on; }

  // ---------- SFX ----------
  const sfx = {
    ui() { if (!ok()) return; const t = now(); koto(midiFreq(76), t, 0.12, 0.25, seBus); },
    step() {
      if (!ok()) return;
      const t = now();
      const s = ctx.createBufferSource(), g = envGain(t, 0.12, 0.004, 0.05), lp = ctx.createBiquadFilter();
      s.buffer = noise(); lp.type = 'lowpass'; lp.frequency.value = 900 + Math.random() * 500;
      s.connect(lp); lp.connect(g); g.connect(seBus); s.start(t); s.stop(t + 0.08);
    },
    whoosh() {
      if (!ok()) return;
      const t = now();
      const s = ctx.createBufferSource(), g = envGain(t, 0.16, 0.02, 0.24), bp = ctx.createBiquadFilter();
      s.buffer = noise(); bp.type = 'bandpass'; bp.Q.value = 1.4;
      bp.frequency.setValueAtTime(320, t); bp.frequency.exponentialRampToValueAtTime(2400, t + 0.18);
      s.connect(bp); bp.connect(g); g.connect(seBus); s.start(t); s.stop(t + 0.3);
    },
    coin() {
      if (!ok()) return;
      const t = now();
      [84, 88, 91].forEach((m, i) => koto(midiFreq(m), t + i * 0.055, 0.22, 0.3, seBus));
    },
    rustle() {
      // a futon rustles: low band-passed noise burst
      if (!ok()) return;
      const t = now();
      const s = ctx.createBufferSource(), g = envGain(t, 0.14, 0.03, 0.35), lp = ctx.createBiquadFilter();
      s.buffer = noise(); lp.type = 'bandpass'; lp.frequency.value = 700; lp.Q.value = 0.7;
      s.connect(lp); lp.connect(g); g.connect(seBus); s.start(t); s.stop(t + 0.45);
    },
    turn() {
      if (!ok()) return;
      const t = now();
      const o = ctx.createOscillator(), g = envGain(t, 0.32, 0.002, 0.16);
      o.type = 'square'; o.frequency.setValueAtTime(900, t); o.frequency.exponentialRampToValueAtTime(420, t + 0.1);
      o.connect(g); g.connect(seBus); o.start(t); o.stop(t + 0.2);
      taiko(t + 0.02, 0.4, seBus);
    },
    caught() {
      if (!ok()) return;
      const t = now();
      taiko(t, 0.8, seBus);
      const o = ctx.createOscillator(), g = envGain(t, 0.22, 0.01, 0.4);
      o.type = 'sawtooth'; o.frequency.setValueAtTime(420, t); o.frequency.exponentialRampToValueAtTime(110, t + 0.38);
      o.connect(g); g.connect(seBus); o.start(t); o.stop(t + 0.45);
    },
    escape() {
      if (!ok()) return;
      const t = now();
      [62, 65, 67, 69, 74].forEach((m, i) => koto(midiFreq(m), t + i * 0.075, 0.26, 0.28, seBus));
    },
    poof() {
      if (!ok()) return;
      const t = now();
      const s = ctx.createBufferSource(), g = envGain(t, 0.4, 0.006, 0.5), lp = ctx.createBiquadFilter();
      s.buffer = noise(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(2600, t); lp.frequency.exponentialRampToValueAtTime(240, t + 0.5);
      s.connect(lp); lp.connect(g); g.connect(seBus); s.start(t); s.stop(t + 0.6);
    },
    hack() {
      // 「ハッ！」 — the warden's sharp intake of breath that starts the telegraph
      if (!ok()) return;
      const t = now();
      const s = ctx.createBufferSource(), g = envGain(t, 0.3, 0.004, 0.16), bp = ctx.createBiquadFilter();
      s.buffer = noise(); bp.type = 'bandpass'; bp.frequency.setValueAtTime(1800, t);
      bp.frequency.exponentialRampToValueAtTime(700, t + 0.13); bp.Q.value = 1.1;
      s.connect(bp); bp.connect(g); g.connect(seBus); s.start(t); s.stop(t + 0.2);
      taiko(t + 0.01, 0.22, seBus);
    },
    mokugyo(accent) { if (ok()) mokugyo(now(), 0.5, seBus, !!accent); },
    bell() { if (ok()) bell(now(), 0.3, seBus); },
    paper() {
      if (!ok()) return;
      const t = now();
      const s = ctx.createBufferSource(), g = envGain(t, 0.13, 0.01, 0.22), hp = ctx.createBiquadFilter();
      s.buffer = noise(); hp.type = 'highpass'; hp.frequency.value = 2600;
      s.connect(hp); hp.connect(g); g.connect(seBus); s.start(t); s.stop(t + 0.26);
    },
    alert() {
      if (!ok()) return;
      const t = now();
      const o = ctx.createOscillator(), g = envGain(t, 0.16, 0.01, 0.2);
      o.type = 'triangle'; o.frequency.setValueAtTime(660, t); o.frequency.linearRampToValueAtTime(990, t + 0.16);
      o.connect(g); g.connect(seBus); o.start(t); o.stop(t + 0.3);
    },
    result() {
      if (!ok()) return;
      const t = now();
      [62, 67, 69, 74, 79].forEach((m, i) => koto(midiFreq(m), t + i * 0.12, 0.5, 0.3, seBus));
      taiko(t + 0.6, 0.5, seBus);
    }
  };
  function ok() { return seOn && ctx && ctx.state === 'running'; }

  // ---------- voice ----------
  const VOICE_URL = 'assets/audio/voice/ja/';
  const CLIPS = ['start', 'turn', 'caught', 'escaped', 'angry', 'laugh', 'found-treasure', 'suspicious',
    'come-again', 'defeat', 'snore-a', 'snore-b', 'yawn', 'wake', 'chase'];

  function loadVoice(key) {
    if (!ctx) return Promise.resolve(null);
    if (voices.has(key)) return voices.get(key);
    const p = fetch(VOICE_URL + key + '.mp3')
      .then((r) => { if (!r.ok) throw new Error('voice ' + key + ' ' + r.status); return r.arrayBuffer(); })
      .then((buf) => new Promise((res, rej) => ctx.decodeAudioData(buf, res, rej)))
      .then((b) => { durations.set(key, b.duration); return b; })
      .catch(() => null);
    voices.set(key, p);
    return p;
  }
  function durationOf(key) { return durations.get(key) || 0; }
  function preloadVoices(list) { list = list || CLIPS; list.forEach((k) => loadVoice(k)); }

  let currentVoice = null;
  function stopVoice() {
    if (currentVoice) { try { currentVoice.stop(); } catch (e) {} currentVoice = null; }
  }
  /** Play a voice clip as a decoded AudioBufferSourceNode. Resolves with {duration} or null. */
  async function say(key) {
    if (!voiceOn || !ctx || ctx.state !== 'running') return null;
    stopVoice();
    const buf = await loadVoice(key);
    if (!buf) return null;
    if (ctx.state !== 'running') { kick(); }
    const src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = buf; g.gain.value = 1.0; src.connect(g); g.connect(voiceBus);
    src.start();
    currentVoice = src;
    src.onended = () => { if (currentVoice === src) currentVoice = null; };
    return { duration: buf.duration };
  }

  return {
    kick, unlock, suspend, resume, startBGM, stopBGM, setStage,
    setBgm, setSe, setVoice, setTension: (v) => { tension = v; },
    sfx, say, stopVoice, loadVoice, preloadVoices, durationOf,
    get state() { return ctx ? ctx.state : 'none'; },
    get unlocked() { return unlocked; }
  };
})();
