// Motion webtoon player: camera follows panels in reading order; characters are warped live in WebGL.
(async () => {
  const W = 2688, H = 1512, MAXC = 96;
  const $ = (s) => document.querySelector(s);
  const view = $("#view"), stage = $("#stage"), glc = $("#gl"), fxc = $("#fx"), dimPath = $("#dimpath"), bubLayer = $("#bubbles");
  const DATA = await (await fetch("data.json")).json();
  const PAGES = DATA.pages;

  // ---------------- WebGL renderer ----------------
  glc.width = W; glc.height = H;
  const gl = glc.getContext("webgl2", { premultipliedAlpha: false, antialias: false });
  const VS = `#version 300 es
  in vec2 p; out vec2 vUv;
  void main(){ vUv = vec2(p.x*0.5+0.5, 0.5-p.y*0.5); gl_Position = vec4(p,0.0,1.0); }`;
  const FS = `#version 300 es
  precision highp float;
  uniform sampler2D tBg, tChar, tIds, tBlink, tMouth;
  uniform vec2 uSize; uniform float uT;
  uniform vec4 U0[${MAXC}], U1[${MAXC}], U2[${MAXC}], U3[${MAXC}];
  uniform int uN; uniform float uPanelAmp[8];
  uniform vec3 uSpeak[2]; uniform float uMouth;
  in vec2 vUv; out vec4 o;
  float hash(float n){ return fract(sin(n*12.9898+4.1)*43758.5453); }
  void main(){
    vec2 p = vUv*uSize;
    float id = floor(texture(tIds, vUv).r*255.0+0.5);
    vec2 dc = vec2(0.0), db = vec2(0.0);
    for(int i=0;i<${MAXC};i++){
      if(i>=uN) break;
      vec4 a=U0[i], b=U1[i], c=U2[i];
      float comp=a.y; bool isBg = comp < -0.5;
      if(!isBg && comp>0.5 && abs(comp-id)>0.5) continue;
      vec2 q=p-a.zw; float r=b.z; float w=exp(-dot(q,q)/(r*r));
      if(w<0.004) continue;
      float amp=b.w*uPanelAmp[int(U3[i].x)];
      float ph=6.2831853*c.x*uT+c.y;
      float s=sin(ph);
      int ty=int(a.x+0.5); vec2 d=vec2(0.0);
      if(ty==1){ float ang=radians(amp*s); vec2 v=p-b.xy; d=vec2(cos(ang)*v.x-sin(ang)*v.y, sin(ang)*v.x+cos(ang)*v.y)-v; }
      else if(ty==2){ d=c.zw*amp*s; }
      else if(ty==3){ d=vec2(0.0,(p.y-b.y)*amp*s); }
      else if(ty==4){ d=vec2(0.0,-abs(s)*amp); }
      else if(ty==5){ d=vec2(clamp((p.y-b.y)/r,0.0,2.0)*amp*s,0.0); }
      else if(ty==6){ float s2=sin(ph*2.0); d=c.zw*amp*(s>0.0?s:0.0)+vec2(0.0,-abs(s2)*amp*0.25); }
      if(isBg) db+=d*w; else dc+=d*w;
    }
    vec2 uc=(p-dc)/uSize, ub=(p-db)/uSize;
    vec3 bg=texture(tBg,ub).rgb;
    vec4 ch=texture(tChar,uc);
    float sid=floor(texture(tIds,uc).r*255.0+0.5);
    float per=3.4+hash(sid)*2.6, bt=mod(uT+hash(sid+7.0)*per, per);
    float blink=(bt<0.13 || (hash(sid+2.0)>0.6 && bt>0.32 && bt<0.43))?1.0:0.0;
    vec4 bl=texture(tBlink,uc);
    ch.rgb=mix(ch.rgb, bl.rgb, clamp(bl.a,0.0,1.0)*blink);
    float speaking=0.0; vec2 sp=uc*uSize;
    for(int k=0;k<2;k++){ if(uSpeak[k].z>0.0 && distance(sp,uSpeak[k].xy)<uSpeak[k].z) speaking=1.0; }
    vec4 mo=texture(tMouth,uc);
    ch.rgb=mix(ch.rgb, mo.rgb, clamp(mo.a,0.0,1.0)*speaking*uMouth);
    o=vec4(mix(bg,ch.rgb,ch.a),1.0);
  }`;
  function sh(t, src) { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; }
  const prog = gl.createProgram(); gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  gl.useProgram(prog);
  const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, "p"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const U = (n) => gl.getUniformLocation(prog, n);
  ["tBg", "tChar", "tIds", "tBlink", "tMouth"].forEach((n, i) => gl.uniform1i(U(n), i));
  gl.uniform2f(U("uSize"), W, H);
  gl.viewport(0, 0, W, H);

  const imgCache = {};
  function loadImg(src) {
    if (!imgCache[src]) imgCache[src] = new Promise((res, rej) => {
      let n = 0;
      const go = () => { const im = new Image(); im.decoding = "async"; im.onload = () => res(im); im.onerror = () => (++n < 4 ? setTimeout(go, 300 * n) : (delete imgCache[src], rej(new Error("image " + src)))); im.src = n ? src + "?r=" + n : src; };
      go();
    });
    imgCache[src].catch(() => {});
    return imgCache[src];
  }
  let texs = [];
  let boundPage = -1;
  async function bindPage(pg) {
    boundPage = -1;
    const names = ["bg", "char", "ids", "blink", "mouth"];
    const ims = await Promise.all(names.map((k) => loadImg(pg.assets[k])));
    texs.forEach((t) => gl.deleteTexture(t)); texs = [];
    ims.forEach((im, i) => {
      const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, im);
      const f = names[i] === "ids" ? gl.NEAREST : gl.LINEAR;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      texs.push(t);
    });
    const c = pg.ctrls.slice(0, MAXC), n = c.length;
    const a0 = new Float32Array(MAXC * 4), a1 = new Float32Array(MAXC * 4), a2 = new Float32Array(MAXC * 4), a3 = new Float32Array(MAXC * 4);
    c.forEach((k, i) => { a0.set([k[0], k[1], k[2], k[3]], i * 4); a1.set([k[4], k[5], k[6], k[7]], i * 4); a2.set([k[8], k[9], k[10], k[11]], i * 4); a3.set([k[12], 0, 0, 0], i * 4); });
    gl.uniform4fv(U("U0"), a0); gl.uniform4fv(U("U1"), a1); gl.uniform4fv(U("U2"), a2); gl.uniform4fv(U("U3"), a3); gl.uniform1i(U("uN"), n);
  }
  function preload(i) { const pg = PAGES[i]; if (!pg) return; ["bg", "char", "ids", "blink", "mouth"].forEach((k) => loadImg(pg.assets[k])); pg.bubbles.forEach((b) => { loadImg(b.text); if (b.base) loadImg(b.base); }); }

  // ---------------- clock (pausable) ----------------
  let paused = false, tPrev = performance.now(), T = 0;
  const waits = [];
  function wait(ms, tok) { return new Promise((res) => waits.push({ until: T + ms / 1000, res, tok })); }

  // ---------------- camera ----------------
  const cam = { x: W / 2, y: H / 2, s: 1, from: null, to: null, t0: 0, dur: 1 };
  function fitRect(r, pad = 0.05) {
    const vw = view.clientWidth, vh = view.clientHeight;
    const w = r[2] * (1 + pad * 2), h = r[3] * (1 + pad * 2);
    return { x: r[0] + r[2] / 2, y: r[1] + r[3] / 2, s: Math.min(vw / w, vh / h) };
  }
  function camTo(rect, dur = 1.1, pad = 0.05) { cam.rect = rect; cam.pad = pad; cam.from = { x: cam.x, y: cam.y, s: cam.s }; cam.to = fitRect(rect, pad); cam.t0 = T; cam.dur = dur; }
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  function camUpdate() {
    if (cam.to) {
      const k = Math.min(1, (T - cam.t0) / cam.dur), e = ease(k);
      cam.x = cam.from.x + (cam.to.x - cam.from.x) * e; cam.y = cam.from.y + (cam.to.y - cam.from.y) * e;
      cam.s = Math.exp(Math.log(cam.from.s) + (Math.log(cam.to.s) - Math.log(cam.from.s)) * e);
      if (k >= 1) { cam.from = null; cam.to = null; }
    }
    const drift = 1 + 0.012 * Math.sin(T * 0.21);
    const s = cam.s * drift, vw = view.clientWidth, vh = view.clientHeight;
    stage.style.transform = `translate(${vw / 2 - cam.x * s}px, ${vh / 2 - cam.y * s}px) scale(${s})`;
  }
  const bboxOf = (poly) => { const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]); const x0 = Math.min(...xs), y0 = Math.min(...ys); return [x0, y0, Math.max(...xs) - x0, Math.max(...ys) - y0]; };
  function setDim(poly) {
    if (!poly) { dimPath.style.opacity = 0; return; }
    dimPath.setAttribute("d", `M0 0H${W}V${H}H0Z M${poly.map((p) => p.join(" ")).join("L")}Z`);
    dimPath.style.opacity = 0.55;
  }

  // ---------------- particles (fx canvas) ----------------
  fxc.width = W / 2; fxc.height = H / 2;
  const fx = fxc.getContext("2d"); let parts = [], partKind = null, partRect = null;
  function setParticles(kind, rect) { partKind = kind; partRect = rect; parts = []; }
  function stepParticles(dt) {
    fx.clearRect(0, 0, fxc.width, fxc.height);
    if (!partKind || !partRect) return;
    const [x, y, w, h] = partRect.map((v) => v / 2);
    const want = { petals: 26, leaves: 18, dust: 40, sparkle: 22, speed: 26, hearts: 14 }[partKind] || 0;
    while (parts.length < want) parts.push({ x: x + Math.random() * w, y: y + Math.random() * h, v: Math.random(), a: Math.random() * 6.28, life: Math.random() });
    fx.save(); fx.beginPath(); fx.rect(x, y, w, h); fx.clip();
    for (const p of parts) {
      p.life += dt * 0.25; p.a += dt * (0.8 + p.v);
      if (partKind === "petals" || partKind === "leaves") {
        p.x += dt * (18 + 30 * p.v); p.y += dt * (14 + 22 * p.v) + Math.sin(p.a) * 0.4;
        if (p.y > y + h || p.x > x + w) { p.x = x + Math.random() * w * 0.7; p.y = y - 10; }
        fx.save(); fx.translate(p.x, p.y); fx.rotate(p.a); fx.globalAlpha = 0.85;
        fx.fillStyle = partKind === "petals" ? "#f7c6cf" : (p.v > 0.5 ? "#8cc56b" : "#a9d67f");
        fx.beginPath(); fx.ellipse(0, 0, partKind === "petals" ? 5 : 7, partKind === "petals" ? 3 : 3.4, 0, 0, 6.28); fx.fill(); fx.restore();
      } else if (partKind === "dust") {
        p.y -= dt * (4 + 6 * p.v); p.x += Math.sin(p.a * 0.5) * 0.2; if (p.y < y) p.y = y + h;
        fx.globalAlpha = 0.25 + 0.35 * Math.abs(Math.sin(p.a)); fx.fillStyle = "#fff6dc"; fx.beginPath(); fx.arc(p.x, p.y, 1.2 + p.v * 1.6, 0, 6.28); fx.fill();
      } else if (partKind === "sparkle") {
        const s = Math.max(0, Math.sin(p.a * 1.3)); if (p.life > 1) { p.life = 0; p.x = x + Math.random() * w; p.y = y + Math.random() * h; }
        fx.globalAlpha = s * 0.9; fx.fillStyle = "#fff2b3"; fx.save(); fx.translate(p.x, p.y); fx.rotate(0.785);
        const r = 2 + 5 * s; fx.fillRect(-r, -0.8, r * 2, 1.6); fx.fillRect(-0.8, -r, 1.6, r * 2); fx.restore();
      } else if (partKind === "speed") {
        p.x -= dt * (380 + 300 * p.v); if (p.x < x - 80) { p.x = x + w + Math.random() * 60; p.y = y + Math.random() * h; }
        fx.globalAlpha = 0.25; fx.strokeStyle = "#ffffff"; fx.lineWidth = 1.4; fx.beginPath(); fx.moveTo(p.x, p.y); fx.lineTo(p.x + 40 + 60 * p.v, p.y); fx.stroke();
      }
    }
    fx.restore(); fx.globalAlpha = 1;
  }

  // ---------------- bubbles ----------------
  let bubEls = {};
  function buildBubbles(pg) {
    bubLayer.innerHTML = ""; bubEls = {};
    for (const b of pg.bubbles) {
      const [x, y, w, h] = b.bbox, el = document.createElement("div");
      el.className = "bub" + (b.kind === "caption" ? " cap" : "");
      Object.assign(el.style, { left: x + "px", top: y + "px", width: w + "px", height: h + "px", transformOrigin: b.origin || "50% 50%" });
      if (b.base) { const im = document.createElement("img"); im.alt = ""; el.appendChild(im); loadImg(b.base).then((x) => (im.src = x.src), () => im.remove()); }
      const lines = b.lines.length ? b.lines : [[0, h, 0, w]];
      const lnEls = lines.map((L) => { const d = document.createElement("div"); d.className = "ln"; el.appendChild(d); return { d, L }; });
      loadImg(b.text).then((x) => lnEls.forEach((o) => (o.d.style.backgroundImage = `url(${x.src})`)), () => {});
      bubLayer.appendChild(el);
      bubEls[b.id] = { el, lnEls, w, h, b };
      setReveal(b.id, 0);
    }
  }
  function setReveal(id, k) { // k = 0..1 of total text width
    const B = bubEls[id]; if (!B) return;
    const tot = B.lnEls.reduce((s, o) => s + (o.L[3] - o.L[2]), 0) || 1; let acc = k * tot;
    for (const o of B.lnEls) {
      const [y0, y1, x0, x1] = o.L, lw = x1 - x0, show = Math.max(0, Math.min(lw, acc)); acc -= lw;
      const top = Math.max(0, y0 - 6), bot = Math.max(0, B.h - y1 - 6), right = B.w - (x0 + show) - (show >= lw ? 0 : 0);
      o.d.style.clipPath = show <= 0 ? "inset(0 100% 100% 0)" : `inset(${top}px ${Math.max(0, right)}px ${bot}px ${Math.max(0, x0 - 6)}px)`;
    }
  }
  function showBubble(id, on) { const B = bubEls[id]; if (B) B.el.classList.toggle("on", on); }

  // ---------------- voices ----------------
  let voiceSrc = null, analyser = null, abuf = new Float32Array(1024);
  const voiceCache = {};
  async function voiceBuf(url) {
    if (!AU.ctx) return null;
    if (!voiceCache[url]) voiceCache[url] = fetch(url).then((r) => r.arrayBuffer()).then((b) => AU.ctx.decodeAudioData(b)).catch(() => null);
    return voiceCache[url];
  }

  // ---------------- director ----------------
  let pageIdx = 0, beatIdx = 0, token = 0, speakIds = [0, 0, 0, 0, 0, 0], mouthOpen = 0, panelAmp = new Float32Array(8).fill(0.35);
  const total = PAGES.reduce((s, p) => s + p.beats.length, 0);
  function progress() {
    let k = 0; for (let i = 0; i < pageIdx; i++) k += PAGES[i].beats.length; k += beatIdx;
    $("#progIn").style.width = (100 * k / total) + "%"; $("#where").textContent = `${pageIdx + 1} / ${PAGES.length}`;
  }
  async function enterPage(i, tok, fromBeat = 0) {
    const pg = PAGES[i];
    $("#flash").classList.add("on"); AU.play("page"); await wait(380, tok); if (tok !== token) return false;
    try { await bindPage(pg); boundPage = i; } catch (e) { console.error(e); $("#flash").classList.remove("on"); return false; }
    buildBubbles(pg); setDim(null); setParticles(null);
    // bubbles of earlier beats are already on the page
    for (let b = 0; b < fromBeat; b++) for (const it of pg.beats[b].items) { showBubble(it.bubble, true); setReveal(it.bubble, 1); }
    const full = fitRect([0, 0, W, H], 0.02); Object.assign(cam, full, { from: null, to: null });
    $("#flash").classList.remove("on"); preload(i + 1);
    return true;
  }
  async function playBeat(pg, bt, tok) {
    const poly = pg.panels[bt.panel], rect = bboxOf(poly);
    panelAmp.fill(0.3); panelAmp[bt.panel] = 1;
    camTo(rect, bt.camDur || 1.15, bt.pad ?? 0.06); AU.play("whoosh"); setDim(poly);
    AU.stopLoops(); (bt.loops || []).forEach((l) => AU.loop(l, true));
    setParticles(bt.particles || null, rect);
    await wait((bt.camDur || 1.15) * 1000 + 250, tok); if (tok !== token) return;
    for (const s of bt.sfx || []) setTimeout(() => tok === token && !paused && AU.play(s[1]), s[0] * 1000);
    for (const it of bt.items) {
      if (tok !== token) return;
      showBubble(it.bubble, true); AU.play(it.kind === "caption" ? "tick" : "pop");
      await wait(it.kind === "caption" ? 380 : 260, tok); if (tok !== token) return;
      const buf = it.audio ? await voiceBuf(it.audio) : null;
      const dur = buf ? buf.duration : it.dur || Math.max(1.2, (it.chars || 20) / 9);
      let src = null;
      if (buf && !AU.muted) {
        src = AU.ctx.createBufferSource(); src.buffer = buf;
        analyser = AU.ctx.createAnalyser(); analyser.fftSize = 1024;
        const g = AU.ctx.createGain(); g.gain.value = 1.0; src.connect(analyser); analyser.connect(g); g.connect(AU.voiceBus());
        src.start(); voiceSrc = src; AU.duck(true);
      }
      speakIds = (it.speak || []).flat().concat([0, 0, 0, 0, 0, 0]).slice(0, 6);
      const t0 = T;
      while (T - t0 < dur) {
        if (tok !== token) { if (src) try { src.stop(); } catch (e) {} return; }
        setReveal(it.bubble, Math.min(1, (T - t0) / (dur * 0.92)));
        await wait(30, tok);
      }
      setReveal(it.bubble, 1); speakIds = [0, 0, 0, 0, 0, 0]; analyser = null; voiceSrc = null; AU.duck(false);
      await wait(it.gap ?? 450, tok);
    }
    await wait((bt.hold ?? 1.0) * 1000, tok);
  }
  async function run(tok) {
    while (tok === token && pageIdx < PAGES.length) {
      const pg = PAGES[pageIdx];
      while (tok === token && beatIdx < pg.beats.length) {
        progress(); await playBeat(pg, pg.beats[beatIdx], tok); if (tok !== token) return;
        beatIdx++;
      }
      if (tok !== token) return;
      // outro of the page: whole page view
      setDim(null); setParticles(null); AU.stopLoops(); panelAmp.fill(0.6);
      camTo([0, 0, W, H], 1.4, 0.02); await wait(3200, tok); if (tok !== token) return;
      if (pageIdx === PAGES.length - 1) { AU.play("chime"); progress(); $("#progIn").style.width = "100%"; return; }
      pageIdx++; beatIdx = 0;
      if (!(await enterPage(pageIdx, tok))) return;
      await wait(900, tok);
    }
  }
  async function jump(pi, bi) {
    token++; const tok = token; AU.stopLoops(); if (voiceSrc) try { voiceSrc.stop(); } catch (e) {}
    speakIds = [0, 0, 0, 0, 0, 0]; waits.length = 0;
    const samePage = pi === boundPage;
    pageIdx = pi; beatIdx = bi;
    if (samePage) { buildBubbles(PAGES[pi]); for (let b = 0; b < bi; b++) for (const it of PAGES[pi].beats[b].items) { showBubble(it.bubble, true); setReveal(it.bubble, 1); } }
    else if (!(await enterPage(pi, tok, bi))) return;
    run(tok);
  }
  function next() { const pg = PAGES[pageIdx]; if (beatIdx + 1 < pg.beats.length) jump(pageIdx, beatIdx + 1); else if (pageIdx + 1 < PAGES.length) jump(pageIdx + 1, 0); }
  function prev() { if (beatIdx > 0) jump(pageIdx, beatIdx - 1); else if (pageIdx > 0) jump(pageIdx - 1, PAGES[pageIdx - 1].beats.length - 1); }
  function setPaused(p) { paused = p; document.body.classList.toggle("paused", p); $("#bPause").textContent = p ? "▶" : "⏸"; AU.pause(p); }

  // ---------------- frame loop ----------------
  function frame(now) {
    const dt = Math.min(0.05, (now - tPrev) / 1000); tPrev = now;
    if (!paused) {
      T += dt;
      for (let i = waits.length - 1; i >= 0; i--) if (T >= waits[i].until) { const w = waits[i]; waits.splice(i, 1); w.res(); }
      camUpdate(); stepParticles(dt);
      if (analyser) { analyser.getFloatTimeDomainData(abuf); let s = 0; for (let i = 0; i < abuf.length; i++) s += abuf[i] * abuf[i]; const rms = Math.sqrt(s / abuf.length); mouthOpen = rms > 0.035 ? 1 : 0; }
      else if (speakIds[2]) mouthOpen = Math.sin(T * 22) > 0 ? 1 : 0; else mouthOpen = 0;
      gl.uniform1f(U("uT"), T); gl.uniform1fv(U("uPanelAmp"), panelAmp); gl.uniform3fv(U("uSpeak"), new Float32Array(speakIds)); gl.uniform1f(U("uMouth"), mouthOpen);
      if (texs.length) gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  window.addEventListener("resize", () => { if (cam.rect) Object.assign(cam, fitRect(cam.rect, cam.pad)); });

  // ---------------- UI ----------------
  preload(0); preload(1);
  Promise.all(["bg", "char", "ids", "blink", "mouth"].map((k) => loadImg(PAGES[0].assets[k]))).then(() => { $("#loading").textContent = ""; $("#play").disabled = false; });
  $("#play").disabled = true;
  $("#play").onclick = async () => {
    AU.init(); AU.startBgm(DATA.bgm); $("#start").style.display = "none";
    PAGES.forEach((pg) => pg.beats.forEach((b) => b.items.forEach((it) => it.audio && voiceBuf(it.audio))));
    token++; const tok = token; pageIdx = 0; beatIdx = 0;
    if (await enterPage(0, tok)) { await wait(1200, tok); run(tok); }
  };
  $("#bNext").onclick = next; $("#bPrev").onclick = prev;
  $("#bPause").onclick = () => setPaused(!paused);
  $("#bSound").onclick = () => { AU.setMuted(!AU.muted); $("#bSound").textContent = AU.muted ? "🔇" : "🔊"; };
  $("#bFull").onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen().catch(() => {}));
  window.addEventListener("keydown", (e) => {
    if ($("#start").style.display !== "none") return;
    if (e.key === "ArrowRight") next(); else if (e.key === "ArrowLeft") prev();
    else if (e.key === " ") { e.preventDefault(); setPaused(!paused); }
    else if (e.key === "m" || e.key === "M") $("#bSound").click(); else if (e.key === "f" || e.key === "F") $("#bFull").click();
  });
  window.__wt = { jump, cam, get T() { return T; } };
})();
