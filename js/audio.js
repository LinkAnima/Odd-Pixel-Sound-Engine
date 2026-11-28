// Odd Pixel Sound Engine — playback: looping renders, one-shots (cues, SFX, examples) and instant note previews.
(() => {
  const A = App;
  let actx = null, src = null, t0 = 0;
  A.au = { playing: null, buf: null, loopBuf: null, songBuf: null, oneBuf: null, stats: null, songStats: null };

  A.ctx = () => { if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 44100 }); return actx; };
  A.toBuffer = (r) => { const c = A.ctx(); const b = c.createBuffer(2, r.L.length, 44100); b.copyToChannel(r.L, 0); b.copyToChannel(r.R, 1); return b; };

  function start(buf, when, offset, loop) {
    const c = A.ctx(); const s = c.createBufferSource(); s.buffer = buf; s.loop = loop; s.connect(A.master());
    s.start(when, (offset || 0) % buf.duration); return s;
  }
  let gain = null;
  A.master = () => { if (!gain) { gain = A.ctx().createGain(); gain.connect(A.ctx().destination); } return gain; };

  // which: "loop" | "song" | "one" (one-shot: cue / sfx / example preview)
  A.play = (which, buf, loop = true) => {
    buf = buf || (which === "song" ? A.au.songBuf : A.au.loopBuf);
    if (!buf) return false;
    const c = A.ctx(); c.resume(); A.stop(true);
    t0 = c.currentTime + 0.03; src = start(buf, t0, 0, loop); A.au.buf = buf; A.au.playing = which; A.au.loopPlay = loop;
    if (!loop) src.onended = () => { if (A.au.buf === buf && A.au.playing === which) { A.au.playing = null; A.emit("playstate"); } };
    A.emit("playstate"); return true;
  };
  A.stop = (silent) => { if (src) { try { src.onended = null; src.stop(); } catch (e) {} src = null; } const was = A.au.playing; A.au.playing = null; if (!silent && was) A.emit("playstate"); };

  // swap in a fresh loop render on the next loop boundary, so editing never interrupts the groove
  A.swapLoop = (buf) => {
    if (A.au.playing !== "loop" || !src) return;
    const c = A.ctx(); const old = A.au.buf; const pos = (c.currentTime - t0) % old.duration;
    const left = old.duration - pos; const when = c.currentTime + Math.max(left, 0.02);
    const prev = src; prev.stop(when); src = start(buf, when, 0, true); t0 = when;
    setTimeout(() => { if (A.au.playing === "loop") A.au.buf = buf; }, Math.max(0, left * 1000));
  };
  // 0..1 position in the playing buffer (-1 when stopped)
  A.pos = () => { if (!A.au.playing || !A.au.buf) return -1; const p = A.ctx().currentTime - t0; if (p < 0) return 0; const f = p / A.au.buf.duration; return A.au.loopPlay ? f % 1 : Math.min(f, 1); };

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
