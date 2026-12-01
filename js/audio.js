/* TONO PANIC!! — audio engine.
 * Everything is synthesised with Web Audio (koto/taiko/shakuhachi-flavoured cues and a
 * pentatonic loop) except the lord's voice, which uses the bundled VOICEVOX MP3 clips.
 * AudioContext is created/resumed on the first user gesture and resumed again whenever
 * the page returns to the foreground, which is what iOS Safari needs. */
window.Audio = (function () {
  let ctx = null, master, bgmBus, seBus, voiceBus;
  let playing = true, bgmOn = true, seOn = true, voiceOn = true;
  let unlocked = false;
  let timer = null, nextStepTime = 0, step = 0, tension = 0;
  const buffers = new Map();
  const voices = new Map();
  const STEP = 0.135;              // seconds per 16th note
  const PENTA = [0, 3, 5, 7, 10];  // minor pentatonic

  function ensure() {
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = 0.9; master.connect(ctx.destination);
    bgmBus = ctx.createGain(); bgmBus.gain.value = 0.32; bgmBus.connect(master);
    seBus = ctx.createGain(); seBus.gain.value = 0.7; seBus.connect(master);
    voiceBus = ctx.createGain(); voiceBus.gain.value = 1.0; voiceBus.connect(master);
    return ctx;
  }

  async function unlock() {
    ensure();
    if (!ctx) return false;
    if (ctx.state === 'suspended') { try { await ctx.resume(); } catch (e) { /* ignore */ } }
    unlocked = ctx.state === 'running';
    if (unlocked && bgmOn) startBGM();
    return unlocked;
  }

  function suspend() { if (ctx && ctx.state === 'running') ctx.suspend(); }
  function resume() { if (!ctx) return; if (ctx.state === 'suspended') ctx.resume(); if (bgmOn) startBGM(); }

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
    // skin noise
    const s = ctx.createBufferSource(), ng = ctx.createGain(), bp = ctx.createBiquadFilter();
    s.buffer = noise(); bp.type = 'bandpass'; bp.frequency.value = 320; ng.gain.value = gain * 0.25;
    s.connect(bp); bp.connect(ng); ng.connect(bus || seBus); s.start(t); s.stop(t + 0.06);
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

  function midiFreq(m) { return 440 * Math.pow(2, (m - 69) / 12); }

  function scheduler() {
    if (!ctx) return;
    const ahead = 0.25;
    while (nextStepTime < ctx.currentTime + ahead) {
      const t = nextStepTime;
      const s = step % 64;
      const bass = BASS.includes(s);
      if (bass) taiko(t, 0.5, bgmBus);
      if (s % 4 === 2) shaker(t, 0.16);
      if (s % 8 === 6) shaker(t, 0.1);
      const note = MELODY.find((n) => n[0] === s);
      if (note) koto(midiFreq(note[1]), t, 0.34, 0.3, bgmBus);
      if (s === 0 || s === 32) { koto(midiFreq(50), t, 0.6, 0.22, bgmBus); }
      nextStepTime += STEP / (1 + tension * 0.05);
      step++;
    }
  }

  function startBGM() {
    ensure();
    if (!ctx || !bgmOn) return;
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
    step(pan) {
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
  const CLIPS = ['start', 'chant-full', 'syl-da', 'syl-ru', 'syl-ma', 'syl-sa', 'syl-n', 'syl-ga', 'syl-ko', 'syl-ro',
    'turn', 'caught', 'escaped', 'angry', 'laugh', 'found-treasure', 'suspicious', 'come-again', 'defeat'];

  const durations = new Map();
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
  /** Play a voice clip. Resolves with {duration} (or null when muted/unavailable). */
  async function say(key) {
    if (!voiceOn || !ctx || ctx.state !== 'running') { return null; }
    stopVoice();
    const buf = await loadVoice(key);
    if (!buf) return null;
    const src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = buf; g.gain.value = 1.0; src.connect(g); g.connect(voiceBus);
    src.start();
    currentVoice = src;
    src.onended = () => { if (currentVoice === src) currentVoice = null; };
    return { duration: buf.duration };
  }

  return {
    unlock, suspend, resume, startBGM, stopBGM,
    setBgm, setSe, setVoice, setTension: (v) => { tension = v; },
    sfx, say, stopVoice, loadVoice, preloadVoices, durationOf,
    get state() { return ctx ? ctx.state : 'none'; },
    get unlocked() { return unlocked; }
  };
})();
