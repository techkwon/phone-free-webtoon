// All effects are synthesized with WebAudio (no third-party sound files). BGM is a Flow Music track.
const AU = (() => {
  let ctx = null, master, sfxBus, voiceBus, bgmGain, bgmEl = null, verb, muted = false;
  const loops = {};
  function init() {
    if (ctx) return;
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain(); master.gain.value = 0.9; master.connect(ctx.destination);
    sfxBus = ctx.createGain(); sfxBus.gain.value = 0.8; sfxBus.connect(master);
    // small room reverb
    verb = ctx.createConvolver();
    const len = ctx.sampleRate * 1.2, ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3); }
    verb.buffer = ir; const vg = ctx.createGain(); vg.gain.value = 0.18; verb.connect(vg); vg.connect(master);
    bgmGain = ctx.createGain(); bgmGain.gain.value = 0.2; bgmGain.connect(master);
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -20; comp.ratio.value = 3; comp.connect(master);
    voiceBus = ctx.createGain(); voiceBus.gain.value = 1.15; voiceBus.connect(comp);
  }
  function startBgm(url) {
    if (!ctx || bgmEl) return;
    bgmEl = new Audio(url); bgmEl.loop = true; bgmEl.crossOrigin = "anonymous";
    ctx.createMediaElementSource(bgmEl).connect(bgmGain);
    bgmEl.play().catch(() => {});
  }
  function duck(on) { if (bgmGain) bgmGain.gain.setTargetAtTime(on ? 0.11 : 0.2, ctx.currentTime, 0.25); }
  function setMuted(m) { muted = m; if (master) master.gain.setTargetAtTime(m ? 0 : 0.9, ctx.currentTime, 0.05); }
  function pause(p) { if (!ctx) return; if (p) ctx.suspend(); else ctx.resume(); }
  const now = () => ctx.currentTime;
  function noiseBuf(sec) {
    const b = ctx.createBuffer(1, Math.max(1, ctx.sampleRate * sec), ctx.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; return b;
  }
  function out(node, wet = 0.3) { node.connect(sfxBus); if (wet > 0) { const g = ctx.createGain(); g.gain.value = wet; node.connect(g); g.connect(verb); } }
  function env(g, t, a, peak, d) { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d); }
  function tone(type, f, t, dur, peak, f2, wet = 0.2) {
    const o = ctx.createOscillator(), g = ctx.createGain(); o.type = type; o.frequency.setValueAtTime(f, t);
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + dur);
    env(g, t, 0.005, peak, dur); o.connect(g); out(g, wet); o.start(t); o.stop(t + dur + 0.05);
  }
  function noise(t, dur, peak, type, f, q = 1, f2, wet = 0.2) {
    const s = ctx.createBufferSource(); s.buffer = noiseBuf(dur + 0.05);
    const bq = ctx.createBiquadFilter(); bq.type = type; bq.frequency.setValueAtTime(f, t); bq.Q.value = q;
    if (f2) bq.frequency.exponentialRampToValueAtTime(f2, t + dur);
    const g = ctx.createGain(); env(g, t, 0.004, peak, dur); s.connect(bq); bq.connect(g); out(g, wet); s.start(t); s.stop(t + dur + 0.05);
  }
  // ---- voices: one blip per syllable, pitch and timbre per character
  const VOICES = {
    jiwoo:   { f: 560, type: "triangle", q: 5, form: 1900, g: 0.16 },
    junho:   { f: 300, type: "square", q: 4, form: 1100, g: 0.09 },
    teacher: { f: 190, type: "sawtooth", q: 3, form: 800, g: 0.08 },
    girl:    { f: 640, type: "triangle", q: 5, form: 2200, g: 0.15 },
    boy:     { f: 360, type: "square", q: 4, form: 1300, g: 0.08 },
  };
  const STEPS = [0, 0.06, -0.05, 0.12, 0.2, -0.1, 0.03];
  function blip(voice, k) {
    if (!ctx) return;
    const v = VOICES[voice] || VOICES.boy, t = now();
    if (voice === "narr") { noise(t, 0.03, 0.12, "highpass", 2600, 0.7, null, 0.05); tone("square", 1800, t, 0.012, 0.03, null, 0); return; }
    const o = ctx.createOscillator(), bq = ctx.createBiquadFilter(), g = ctx.createGain();
    o.type = v.type; const f = v.f * (1 + STEPS[(k * 5 + (Math.random() * 3 | 0)) % STEPS.length]);
    o.frequency.setValueAtTime(f, t); o.frequency.linearRampToValueAtTime(f * (0.94 + Math.random() * 0.1), t + 0.06);
    bq.type = "bandpass"; bq.frequency.value = v.form; bq.Q.value = v.q * 0.3;
    env(g, t, 0.006, v.g, 0.065); o.connect(bq); bq.connect(g); out(g, 0.15); o.start(t); o.stop(t + 0.1);
  }
  // ---- effects
  const FX = {
    pop() { const t = now(); tone("sine", 320, t, 0.09, 0.25, 980, 0.1); },
    whoosh() { const t = now(); noise(t, 0.5, 0.18, "bandpass", 400, 1.2, 2400, 0.25); },
    page() { const t = now(); noise(t, 0.7, 0.22, "bandpass", 300, 0.8, 3000, 0.3); noise(t + 0.15, 0.25, 0.08, "highpass", 4000, 0.5, null, 0.1); },
    tap() { const t = now(); tone("sine", 1400, t, 0.03, 0.06, 900, 0.05); },
    swipe() { const t = now(); noise(t, 0.18, 0.08, "bandpass", 1500, 2, 3500, 0.05); },
    ding() { const t = now(); tone("sine", 1318, t, 0.5, 0.12, null, 0.3); tone("sine", 1975, t + 0.09, 0.6, 0.09, null, 0.3); },
    buzz() { const t = now(); for (let i = 0; i < 2; i++) tone("square", 150, t + i * 0.22, 0.14, 0.05, null, 0); },
    tick() { const t = now(); noise(t, 0.02, 0.18, "highpass", 3000, 1, null, 0.05); },
    tock() { const t = now(); noise(t, 0.03, 0.14, "bandpass", 1500, 3, null, 0.05); },
    sweat() { const t = now(); tone("sine", 900, t, 0.14, 0.12, 420, 0.1); },
    sparkle() { const t = now(); [2093, 2637, 3136, 4186].forEach((f, i) => tone("sine", f, t + i * 0.06, 0.35, 0.05, null, 0.5)); },
    shimmer() { const t = now(); for (let i = 0; i < 10; i++) tone("sine", 1800 + Math.random() * 2600, t + i * 0.07, 0.4, 0.025, null, 0.6); },
    crumble() { const t = now(); noise(t, 0.35, 0.3, "lowpass", 600, 1, 150, 0.3); for (let i = 0; i < 14; i++) noise(t + 0.1 + Math.random() * 0.7, 0.04, 0.12, "bandpass", 900 + Math.random() * 1800, 3, null, 0.2); },
    gear() { const t = now(); for (let i = 0; i < 8; i++) { tone("square", 2400, t + i * 0.25, 0.02, 0.04, null, 0.1); noise(t + i * 0.25, 0.03, 0.06, "bandpass", 3500, 4, null, 0.1); } },
    scribble() { const t = now(); for (let i = 0; i < 12; i++) noise(t + i * 0.11 + Math.random() * 0.03, 0.08, 0.05, "bandpass", 2500 + Math.random() * 2000, 2, null, 0.05); },
    paper() { const t = now(); for (let i = 0; i < 6; i++) noise(t + i * 0.05, 0.07, 0.06, "highpass", 3000 + Math.random() * 2000, 0.7, null, 0.05); },
    pin() { const t = now(); tone("triangle", 700, t, 0.05, 0.12, 300, 0.1); noise(t, 0.03, 0.1, "bandpass", 2000, 2, null, 0.1); },
    bell() { const t = now(); for (let r = 0; r < 5; r++) [1, 2.76, 5.4].forEach((m, i) => tone("sine", 880 * m, t + r * 0.32, 1.6 - i * 0.4, [0.1, 0.05, 0.025][i], null, 0.45)); },
    cheer() { const t = now(); noise(t, 1.4, 0.12, "bandpass", 900, 0.6, 1400, 0.4); for (let i = 0; i < 8; i++) tone("triangle", 500 + Math.random() * 500, t + Math.random() * 0.8, 0.25, 0.03, 700 + Math.random() * 600, 0.3); },
    clap() { const t = now(); noise(t, 0.09, 0.45, "bandpass", 1600, 1.2, null, 0.4); noise(t + 0.012, 0.06, 0.25, "highpass", 2500, 1, null, 0.3); },
    chime() { const t = now(); [659, 784, 988, 1319].forEach((f, i) => tone("sine", f, t + i * 0.18, 1.2, 0.07, null, 0.6)); },
    laugh() { const t = now(); for (let i = 0; i < 5; i++) tone("triangle", 620 - i * 25, t + i * 0.11, 0.08, 0.05, 520 - i * 25, 0.2); },
  };
  // ---- loops (ambience) start/stop by name
  const LOOP = {
    steps: (on) => setInterval(() => { const t = now(); noise(t, 0.07, 0.16, "lowpass", 260, 1, null, 0.1); noise(t, 0.04, 0.04, "bandpass", 1800, 1, null, 0.05); }, 370),
    clock: () => { let k = 0; return setInterval(() => (k++ % 2 ? FX.tock() : FX.tick()), 1000); },
    birds: () => setInterval(() => { if (Math.random() < 0.55) { const t = now(), f = 2600 + Math.random() * 1400; for (let i = 0; i < 2 + (Math.random() * 3 | 0); i++) tone("sine", f, t + i * 0.09, 0.06, 0.03, f * 1.35, 0.3); } }, 900),
    murmur: () => setInterval(() => { const t = now(); noise(t, 0.5, 0.025 + Math.random() * 0.03, "bandpass", 500 + Math.random() * 500, 1.5, null, 0.4); }, 260),
    taps: () => setInterval(() => { if (Math.random() < 0.6) FX.tap(); }, 520),
    scribble: () => setInterval(() => FX.scribble(), 1500),
    gear: () => setInterval(() => FX.gear(), 2100),
  };
  function play(name) { if (ctx && FX[name]) FX[name](); }
  function loop(name, on) {
    if (!ctx) return;
    if (on && !loops[name] && LOOP[name]) loops[name] = LOOP[name]();
    if (!on && loops[name]) { clearInterval(loops[name]); delete loops[name]; }
  }
  function stopLoops() { Object.keys(loops).forEach((k) => loop(k, false)); }
  return { get ctx() { return ctx; }, voiceBus: () => voiceBus, init, startBgm, duck, setMuted, pause, blip, play, loop, stopLoops, get muted() { return muted; } };
})();
