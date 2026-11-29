// Odd Pixel Sound Engine — playback: looping renders, one-shots (cues, SFX, examples) and instant note previews.
(() => {
  const A = App;
  let actx = null, src = null, t0 = 0;
  A.au = { playing: null, buf: null, loopBuf: null, songBuf: null, oneBuf: null, stats: null, songStats: null };

  A.ctx = () => { if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 44100 }); return actx; };
  A.toBuffer = (r) => { const c = A.ctx(); const b = c.createBuffer(2, r.L.length, 44100); b.copyToChannel(r.L, 0); b.copyToChannel(r.R, 1); return b; };

  // Every source that is playing or scheduled is tracked, so Stop silences all of them: a loop swap leaves the old
  // render playing until the loop's end, and a count-in schedules the loop ahead of time.
  const live = new Set();
  let pending = null; // a fresh loop render waiting for the loop's end: { s, buf, when, timer }
  A.playGen = 0;      // goes up on every play / stop: lets delayed starts (count-in) see they were cancelled
  function start(buf, when, offset, loop) {
    const c = A.ctx(); const s = c.createBufferSource(); s.buffer = buf; s.loop = loop;
    s._g = c.createGain(); s.connect(s._g); s._g.connect(A.appOut()); // its own level, for crossfades
    s.start(when, (offset || 0) % buf.duration); live.add(s);
    s.addEventListener("ended", () => { live.delete(s); try { s.disconnect(); s._g.disconnect(); } catch (e) {} });
    return s;
  }
  function killAll() {
    if (pending) { clearTimeout(pending.timer); pending = null; }
    for (const s of live) { try { s.onended = null; s.stop(); s.disconnect(); } catch (e) {} }
    live.clear(); src = null;
  }
  function promote() { // the swap's moment has come: the fresh render is now the one playing
    if (!pending) return; clearTimeout(pending.timer);
    src = pending.s; t0 = pending.when; off = 0; A.au.buf = pending.buf; pending = null;
  }
  let gain = null;
  A.master = () => { if (!gain) { gain = A.ctx().createGain(); gain.connect(A.ctx().destination); } return gain; };
  // your music goes through this on its way to the master, so the reference track (A/B) can take its place
  let app = null;
  A.appOut = () => { if (!app) { app = A.ctx().createGain(); app.connect(A.master()); } return app; };

  // which: "loop" | "song" | "one" (one-shot: cue / sfx / example preview)
  // opts (song): { at: start position in seconds, region: [start, end] seconds to loop instead of the whole buffer }
  let off = 0, region = null;
  A.play = (which, buf, loop = true, opts = {}) => {
    buf = buf || (which === "song" ? A.au.songBuf : A.au.loopBuf);
    if (!buf) return false;
    const c = A.ctx(); c.resume(); A.stop(true); const gen = ++A.playGen;
    region = loop && opts.region ? [Math.max(0, opts.region[0]), Math.min(buf.duration, opts.region[1])] : null;
    off = Math.max(0, Math.min(buf.duration - 0.01, opts.at != null ? opts.at : region ? region[0] : 0));
    t0 = opts.when && opts.when > c.currentTime ? opts.when : c.currentTime + 0.03; src = start(buf, t0, off, loop);
    if (region) { src.loopStart = region[0]; src.loopEnd = region[1]; }
    A.au.buf = buf; A.au.playing = which; A.au.loopPlay = loop; A.au.region = region;
    if (!loop) src.onended = () => { if (gen === A.playGen && A.au.playing === which) { A.au.playing = null; A.emit("playstate"); } };
    A.emit("playstate"); return true;
  };
  A.stop = (silent) => { A.playGen++; killAll(); const was = A.au.playing; A.au.playing = null; if (!silent && was) A.emit("playstate"); };
  // where playback is, in seconds of the playing buffer (-1 when stopped)
  A.posSec = () => {
    if (pending && A.ctx().currentTime >= pending.when) promote();
    if (!A.au.playing || !A.au.buf) return -1; const d = A.au.buf.duration; let p = off + Math.max(0, A.ctx().currentTime - t0);
    if (!A.au.loopPlay) return Math.min(p, d);
    if (region) { const [a, b] = region; if (p >= b) p = a + ((p - a) % (b - a)); return p; }
    return p % d;
  };

  // swap in a fresh loop render on the next loop boundary, so editing never interrupts the groove
  // (several edits before the loop ends: the newest render takes the waiting one's place, at the same moment)
  A.swapLoop = (buf) => {
    if (A.au.playing !== "loop" || !src) return;
    const c = A.ctx();
    if (pending && c.currentTime >= pending.when) promote();
    if (t0 > c.currentTime + 0.005) { // not started yet (a count-in): start the fresh render instead, at the same moment
      const old = src; live.delete(old); try { old.stop(); old.disconnect(); } catch (e) {}
      src = start(buf, t0, off, true); A.au.buf = buf; return; }
    if (pending) { const old = pending.s; live.delete(old); try { old.stop(); old.disconnect(); } catch (e) {}
      pending.s = start(buf, pending.when, 0, true); pending.buf = buf; return; }
    const d = A.au.buf.duration, pos = ((((c.currentTime - t0) % d) + d) % d);
    const when = c.currentTime + Math.max(d - pos, 0.02);
    src.stop(when);
    pending = { s: start(buf, when, 0, true), buf, when };
    pending.timer = setTimeout(promote, Math.max(0, (when - c.currentTime) * 1000));
  };
  // swap in a new loop render right now, at the same point in the loop, with a short crossfade
  // (mute and solo: you hear the change at once instead of at the loop's end)
  // fade: seconds of crossfade. Both versions play the same point of the loop, so a straight (linear) crossfade
  // keeps the level steady through it.
  A.swapLoopNow = (buf, fade = 0.08) => {
    if (A.au.playing !== "loop" || !src) return false;
    const c = A.ctx();
    if (pending) { const p = pending; clearTimeout(p.timer); pending = null; live.delete(p.s); try { p.s.stop(); p.s.disconnect(); } catch (e) {} }
    if (t0 > c.currentTime + 0.005) { A.swapLoop(buf); return true; } // not started yet (count-in)
    const when = c.currentTime + 0.01, d = buf.duration, at = (((A.posSec() + 0.01) % d) + d) % d;
    const old = src; // (it may itself still be fading in: carry on from wherever its level is)
    try { const g = old._g.gain, v = g.value; g.cancelScheduledValues(c.currentTime); g.setValueAtTime(v, when); g.linearRampToValueAtTime(0, when + fade); old.stop(when + fade + 0.01); } catch (e) {}
    src = start(buf, when, at, true); src._g.gain.setValueAtTime(0, when); src._g.gain.linearRampToValueAtTime(1, when + fade);
    t0 = when; off = at; A.au.buf = buf; return true;
  };
  // 0..1 position in the playing buffer (-1 when stopped)
  A.pos = () => { const p = A.posSec(); return p < 0 ? -1 : p / A.au.buf.duration; };

  // ---- waveform peaks (cached per buffer)
  const peaks = new WeakMap();
  A.peaks = (buf, n) => {
    let pk = peaks.get(buf); if (pk && pk.length === n) return pk;
    const L = buf.getChannelData(0), R = buf.getChannelData(1); pk = new Float32Array(n); const k = Math.max(1, Math.floor(L.length / n));
    for (let i = 0; i < n; i++) { let m = 0; for (let j = i * k; j < Math.min((i + 1) * k, L.length); j += 8) { const v = Math.max(Math.abs(L[j]), Math.abs(R[j])); if (v > m) m = v; } pk[i] = m; }
    peaks.set(buf, pk); return pk;
  };
  A.drawWave = (cv, buf, f) => {
    if (!cv) return; const W = cv.clientWidth, H = cv.clientHeight; if (!W) return;
    const dpr = window.devicePixelRatio || 1; if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const css = getComputedStyle(document.documentElement);
    if (!buf) { g.fillStyle = css.getPropertyValue("--line"); g.fillRect(0, H / 2, W, 1); return; }
    const n = Math.max(32, Math.floor(W / 3)); const pk = A.peaks(buf, n);
    const ink = css.getPropertyValue("--ink"), dim = css.getPropertyValue("--dim");
    for (let i = 0; i < n; i++) { const h = Math.max(1, Math.min(1, pk[i]) * H); g.fillStyle = f >= 0 && i / n <= f ? ink : dim; g.fillRect(i * (W / n), (H - h) / 2, Math.max(1, W / n - 1), h); }
  };

  // ---- spectrogram of a rendered sound (sound effects): time left to right, frequency up on a log scale,
  // brightness = level over a 78 dB range; clicks show as thin vertical lines, hum as steady horizontal ones
  const spectroCache = new WeakMap();
  function fft(re, im) { // in place, radix 2
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
    for (let len = 2; len <= n; len <<= 1) { const a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a);
      for (let i = 0; i < n; i += len) { let cr = 1, ci = 0;
        for (let k = 0; k < len / 2; k++) { const ur = re[i + k], ui = im[i + k], xr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci, xi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
          re[i + k] = ur + xr; im[i + k] = ui + xi; re[i + k + len / 2] = ur - xr; im[i + k + len / 2] = ui - xi; const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t; } } }
  }
  function spectro(buf, cols, rows) {
    const key = cols + "x" + rows, c = spectroCache.get(buf) || {}; if (c[key]) return c[key];
    const N = 2048, L = buf.getChannelData(0), R = buf.getChannelData(Math.min(1, buf.numberOfChannels - 1)), sr = buf.sampleRate;
    const win = new Float32Array(N).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1)));
    const out = new Float32Array(cols * rows), re = new Float32Array(N), im = new Float32Array(N), mag = new Float32Array(N / 2), norm = 4 / N;
    const binLo = new Int32Array(rows), binHi = new Int32Array(rows);
    for (let y = 0; y < rows; y++) { const f0 = 20 * Math.pow(1000, 1 - (y + 1) / rows), f1 = 20 * Math.pow(1000, 1 - y / rows);
      binLo[y] = Math.max(1, Math.floor((f0 * N) / sr)); binHi[y] = Math.min(N / 2 - 1, Math.max(binLo[y], Math.ceil((f1 * N) / sr))); }
    for (let x = 0; x < cols; x++) {
      const c0 = Math.floor(((x + 0.5) / cols) * L.length) - N / 2;
      for (let i = 0; i < N; i++) { const j = c0 + i, v = j >= 0 && j < L.length ? (L[j] + R[j]) * 0.5 : 0; re[i] = v * win[i]; im[i] = 0; }
      fft(re, im); for (let k = 0; k < N / 2; k++) mag[k] = Math.hypot(re[k], im[k]) * norm;
      for (let y = 0; y < rows; y++) { let m = 0; for (let k = binLo[y]; k <= binHi[y]; k++) if (mag[k] > m) m = mag[k]; out[y * cols + x] = m > 0 ? 20 * Math.log10(m) : -200; }
    }
    c[key] = out; spectroCache.set(buf, c); return out;
  }
  const rgb = (c) => { const e = document.createElement("canvas").getContext("2d"); e.fillStyle = c.trim(); const h = e.fillStyle; return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)); };
  A.drawSpectro = (cv, buf, f) => {
    if (!cv) return; const W = cv.clientWidth, H = cv.clientHeight; if (!W) return;
    const dpr = window.devicePixelRatio || 1; if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const g = cv.getContext("2d"), css = getComputedStyle(document.documentElement);
    if (!buf) { g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H); g.fillStyle = css.getPropertyValue("--line"); g.fillRect(0, H / 2, W, 1); return; }
    const cols = Math.min(1200, Math.max(64, Math.round(W))), rows = Math.min(400, Math.max(48, Math.round(H)));
    const sp = spectro(buf, cols, rows), bg = rgb(css.getPropertyValue("--surface")), ink = rgb(css.getPropertyValue("--ink")), sig = rgb(css.getPropertyValue("--signal"));
    const ck = cols + "x" + rows + bg + ink + sig, cache = spectroCache.get(buf);
    let off = cache.img && cache.img.key === ck ? cache.img.canvas : null;
    if (!off) {
      const img = new ImageData(cols, rows);
      for (let i = 0; i < sp.length; i++) { const t = Math.max(0, Math.min(1, (sp[i] + 84) / 78)), c = ink, k = Math.pow(t, 1.5);
        img.data[i * 4] = bg[0] + (c[0] - bg[0]) * k; img.data[i * 4 + 1] = bg[1] + (c[1] - bg[1]) * k; img.data[i * 4 + 2] = bg[2] + (c[2] - bg[2]) * k; img.data[i * 4 + 3] = 255; }
      off = document.createElement("canvas"); off.width = cols; off.height = rows; off.getContext("2d").putImageData(img, 0, 0);
      cache.img = { key: ck, canvas: off };
    }
    g.setTransform(1, 0, 0, 1, 0, 0); g.imageSmoothingEnabled = true; g.drawImage(off, 0, 0, cv.width, cv.height);
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.font = "10px 'JetBrains Mono', monospace"; g.textBaseline = "middle"; g.fillStyle = css.getPropertyValue("--muted");
    for (const [fq, t] of [[100, "100"], [1000, "1k"], [10000, "10k"]]) { const y = H * (1 - Math.log10(fq / 20) / 3); g.fillRect(0, y, 4, 1); g.fillText(t, 6, y); }
    if (f >= 0) { g.fillStyle = css.getPropertyValue("--signal"); g.fillRect(Math.round(f * W), 0, 1, H); }
  };

  // ---- instant previews: one note / hit, rendered by the engine once and cached
  const prevCache = new Map();
  let prevSrc = null;
  A.audition = async (part, midi, row, which) => {
    if (!A.engineReady || !A.song || !part) return;
    const sig = JSON.stringify([part.kind, part.voice, part.params, part.kind === "drums" ? (A.content(part, which).rows[row] || {}).sound : null,
      part.flavour, part.tune, part.pan, midi, row, A.song.bpm, A.song.key.root]);
    let buf = prevCache.get(sig);
    if (!buf) {
      try {
        const song = A.ctxSong();
        const r = await A.call("audition", song, part.id, midi || 60, row || 0, 0.9, which || "A", 2);
        buf = A.toBuffer(r); prevCache.set(sig, buf); if (prevCache.size > 300) prevCache.delete(prevCache.keys().next().value);
      } catch (e) { return; }
    }
    const c = A.ctx(); c.resume();
    if (prevSrc) { try { prevSrc.stop(); } catch (e) {} }
    const s = c.createBufferSource(); s.buffer = buf; const g = c.createGain(); g.gain.value = A.au.playing ? 0.6 : 0.9;
    s.connect(g); g.connect(A.master()); s.start(); prevSrc = s;
  };
})();
