// Odd Pixel Sound Engine — meters: spectrum or spectrogram, stereo scope and correlation, peak meters, loudness
// (momentary, short-term, integrated and loudness range while sound plays) and a delivery check of the render
// against a loudness target. Taps the master output (everything the app plays goes through it).
// Loudness uses the BS.1770 K-weighting (a 38 Hz high-pass and a +4 dB high shelf), the same as the engine.
(() => {
  const A = App, $ = A.$, esc = A.esc;
  let nodes = null, raf = 0, open = false, view = "spectrum";
  const hold = { peak: [-Infinity, -Infinity], peakT: [0, 0], clip: [false, false], maxPeak: -Infinity };
  const energies = [];            // recent momentary energies [time, energy], for the 3 s short-term value
  const run = { mom: [], st: [], last: 0, corr: 1 }; // since playback started: 100 ms blocks for integrated and LRA

  // Loudness targets for the delivery check: integrated loudness, tolerance, and the true-peak ceiling
  const TARGETS = {
    mix:     { label: "This project's loudness (Mix tab)", tol: 1, tp: -1 },
    stream:  { label: "Streaming: Spotify, YouTube (−14)", lufs: -14, tol: 1, tp: -1 },
    apple:   { label: "Apple Music (−16)", lufs: -16, tol: 1, tp: -1 },
    mobile:  { label: "Handheld & mobile games, ASWG (−18)", lufs: -18, tol: 2, tp: -1 },
    ebu:     { label: "Broadcast, EBU R128 (−23)", lufs: -23, tol: 0.5, tp: -1 },
    console: { label: "Console & PC games, ASWG (−24)", lufs: -24, tol: 2, tp: -1 },
  };
  const target = () => { const k = A.store.get("ops.target", "mix"), t = Object.assign({ key: k }, TARGETS[k] || TARGETS.mix);
    if (t.lufs == null) t.lufs = A.song && A.song.mix ? +(A.song.mix.lufs ?? -16) : -16; return t; };

  function build() {
    if (nodes) return nodes;
    const c = A.ctx(), m = A.master();
    const spec = c.createAnalyser(); spec.fftSize = 8192; spec.smoothingTimeConstant = 0.75; spec.minDecibels = -96; spec.maxDecibels = 0;
    const raw = c.createAnalyser(); raw.fftSize = 4096; raw.smoothingTimeConstant = 0; raw.minDecibels = -110; raw.maxDecibels = -10; // spectrogram: unsmoothed
    const split = c.createChannelSplitter(2), pk = [c.createAnalyser(), c.createAnalyser()];
    pk.forEach((a, i) => { a.fftSize = 2048; split.connect(a, i); });
    // (Web Audio takes a high-pass filter's Q in decibels: BS.1770's Q of 0.5 is -6 dB here)
    const hp = c.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 38.135; hp.Q.value = 20 * Math.log10(0.50033);
    const sh = c.createBiquadFilter(); sh.type = "highshelf"; sh.frequency.value = 1500; sh.gain.value = 4;
    const ksplit = c.createChannelSplitter(2), kw = [c.createAnalyser(), c.createAnalyser()];
    kw.forEach((a, i) => { a.fftSize = 16384; ksplit.connect(a, i); }); // ~0.37 s: close to the 0.4 s momentary window
    m.connect(spec); m.connect(raw); m.connect(split); m.connect(hp); hp.connect(sh); sh.connect(ksplit);
    nodes = { spec, raw, pk, kw, fbuf: new Float32Array(spec.frequencyBinCount), rbuf: new Float32Array(raw.frequencyBinCount),
      tb: [new Float32Array(2048), new Float32Array(2048)], kbuf: new Float32Array(16384) };
    return nodes;
  }

  // the mix's spectrum right now (dB per FFT bin, and the bin width in Hz), for the EQ editor's backdrop
  A.masterSpectrum = () => { if (!A.au.playing) return null; const n = build(); n.spec.getFloatFrequencyData(n.fbuf); return [n.fbuf, A.ctx().sampleRate / n.spec.fftSize]; };
  const db = (v) => (v > 0 ? 20 * Math.log10(v) : -Infinity);
  const fmt = (v, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : "–∞");
  const lufsOf = (e) => (e > 0 ? -0.691 + 10 * Math.log10(e) : -Infinity);
  const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
  function integrated(es) { // BS.1770 gating: absolute -70 LUFS, then relative -10 LU
    const g = es.filter((e) => lufsOf(e) > -70); if (!g.length) return -Infinity;
    const rel = lufsOf(mean(g)) - 10, g2 = g.filter((e) => lufsOf(e) > rel); return g2.length ? lufsOf(mean(g2)) : -Infinity;
  }
  function lra(es) { // EBU Tech 3342: short-term values, gates -70 absolute and -20 relative, 10th to 95th percentile
    const g = es.filter((e) => lufsOf(e) > -70); if (g.length < 10) return null;
    const rel = lufsOf(mean(g)) - 20, v = g.filter((e) => lufsOf(e) > rel).map(lufsOf).sort((a, b) => a - b); if (v.length < 10) return null;
    const pc = (p) => v[Math.min(v.length - 1, Math.max(0, Math.round((p / 100) * (v.length - 1))))]; return pc(95) - pc(10);
  }
  const resetRun = () => { run.mom.length = 0; run.st.length = 0; run.last = 0; energies.length = 0; };

  function frame() {
    raf = 0; if (!open) return;
    const n = build(), playing = !!A.au.playing, now = performance.now();
    if (playing) [0, 1].forEach((i) => n.pk[i].getFloatTimeDomainData(n.tb[i]));
    // peaks (sample peak), with a 1.5 s hold and a clip light
    const peaks = [0, 1].map((i) => { if (!playing) return -Infinity; let m = 0; for (const v of n.tb[i]) { const a = Math.abs(v); if (a > m) m = a; } return db(m); });
    peaks.forEach((p, i) => { if (p >= hold.peak[i] || now - hold.peakT[i] > 1500) { hold.peak[i] = p; hold.peakT[i] = now; } if (p >= -0.1) hold.clip[i] = true; if (p > hold.maxPeak) hold.maxPeak = p; });
    // loudness: momentary; short-term from the last 3 s of momentary energies; integrated and LRA since play started
    let mom = -Infinity, st = -Infinity;
    if (playing) {
      let e = 0; for (const a of n.kw) { a.getFloatTimeDomainData(n.kbuf); let s = 0; for (const v of n.kbuf) s += v * v; e += s / n.kbuf.length; }
      energies.push([now, e]); while (energies.length && now - energies[0][0] > 3000) energies.shift();
      mom = lufsOf(e); const avg = mean(energies.map((x) => x[1])); st = lufsOf(avg);
      if (now - run.last >= 100) { run.last = now; run.mom.push(e); if (energies.length && now - energies[0][0] > 2800) run.st.push(avg); }
      // correlation of the two channels, smoothed
      let lr = 0, ll = 0, rr = 0; const L = n.tb[0], R = n.tb[1]; for (let i = 0; i < L.length; i++) { lr += L[i] * R[i]; ll += L[i] * L[i]; rr += R[i] * R[i]; }
      if (ll > 1e-9 && rr > 1e-9) run.corr = run.corr * 0.85 + (lr / Math.sqrt(ll * rr)) * 0.15;
    } else energies.length = 0;
    const css = getComputedStyle(document.documentElement);
    const pal = { ink: css.getPropertyValue("--ink"), dim: css.getPropertyValue("--dim"), line: css.getPropertyValue("--line"), sig: css.getPropertyValue("--signal"), muted: css.getPropertyValue("--muted") };
    if (view === "spectrum") drawSpectrum(pal, playing); else drawSpectrogram(pal, playing);
    drawScope(pal, playing);
    drawPeaks(peaks);
    $("#mtMom").textContent = fmt(mom); $("#mtSt").textContent = fmt(st);
    $("#mtInt").textContent = fmt(integrated(run.mom)); const r = lra(run.st); $("#mtLra").textContent = r == null ? "–" : r.toFixed(1);
    $("#mtPeak").textContent = fmt(hold.maxPeak);
    raf = requestAnimationFrame(frame);
  }

  function sizeCanvas(cv) {
    const W = cv.clientWidth, H = cv.clientHeight, dpr = window.devicePixelRatio || 1;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); cv._fresh = true; }
    const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); return [g, W, H, dpr];
  }
  const LABELS = [[50, "50"], [100, "100"], [200, "200"], [500, "500"], [1000, "1k"], [2000, "2k"], [5000, "5k"], [10000, "10k"]];
  const logPos = (f) => Math.log10(f / 20) / Math.log10(20000 / 20);

  function drawSpectrum(pal, playing) {
    const n = nodes, cv = $("#mtSpec"); if (!cv || !cv.clientWidth) return;
    const [g, W, H] = sizeCanvas(cv); g.clearRect(0, 0, W, H);
    const fx = (f) => logPos(f) * W, labH = 14, h = H - labH;
    g.font = "10px 'JetBrains Mono', monospace"; g.textBaseline = "bottom";
    for (const [f, t] of LABELS) { const x = fx(f); g.fillStyle = pal.line; g.fillRect(Math.round(x), 0, 1, h); g.fillStyle = pal.dim; g.fillText(t, x + 3, H); }
    for (const d of [-24, -48, -72]) { const y = (-d / 96) * h; g.fillStyle = pal.line; g.fillRect(0, Math.round(y), W, 1); }
    if (!playing) return;
    n.spec.getFloatFrequencyData(n.fbuf); // 1/12-octave bands, peak level in each
    const sr = A.ctx().sampleRate, bin = sr / n.spec.fftSize, step = Math.pow(2, 1 / 12);
    for (let f = 20; f < 20000; f *= step) {
      const lo = Math.max(1, Math.floor(f / bin)), hi = Math.max(lo, Math.ceil((f * step) / bin)); let m = -96;
      for (let b = lo; b <= hi && b < n.fbuf.length; b++) if (n.fbuf[b] > m) m = n.fbuf[b];
      const y = Math.min(h, (-m / 96) * h), x0 = fx(f), x1 = fx(f * step);
      g.fillStyle = m > -6 ? pal.sig : pal.ink; g.fillRect(x0, y, Math.max(1, x1 - x0 - 1), h - y);
    }
  }

  // spectrogram: time runs right to left, frequency up (log scale), brightness = level over a 72 dB range
  let lastCol = 0;
  function drawSpectrogram(pal, playing) {
    const n = nodes, cv = $("#mtSpec"); if (!cv || !cv.clientWidth) return;
    const [g, W, H, dpr] = sizeCanvas(cv), labW = 28, w = W - labW;
    if (cv._fresh) { cv._fresh = false; g.fillStyle = pal.line; g.fillRect(0, 0, W, H); }
    const now = performance.now();
    if (playing && now - lastCol >= 30) { // ~33 columns a second: about 13 s across a 440 px canvas
      lastCol = now;
      g.setTransform(1, 0, 0, 1, 0, 0); // scroll the picture one column left (in device pixels)
      g.drawImage(cv, Math.round(1 * dpr), 0, Math.round(w * dpr) - Math.round(dpr), cv.height, 0, 0, Math.round(w * dpr) - Math.round(dpr), cv.height);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      n.raw.getFloatFrequencyData(n.rbuf);
      const sr = A.ctx().sampleRate, bin = sr / n.raw.fftSize, x = w - 1;
      const rgbInk = toRgb(pal.ink), rgbSig = toRgb(pal.sig), rgbBg = toRgb(pal.line);
      for (let y = 0; y < H; y++) {
        const f0 = 20 * Math.pow(1000, 1 - (y + 1) / H), f1 = 20 * Math.pow(1000, 1 - y / H);
        const lo = Math.max(1, Math.floor(f0 / bin)), hi = Math.max(lo, Math.ceil(f1 / bin)); let m = -110;
        for (let b = lo; b <= hi && b < n.rbuf.length; b++) if (n.rbuf[b] > m) m = n.rbuf[b];
        const t = Math.max(0, Math.min(1, (m + 82) / 72)); // -82 dB → dark, -10 dB → full
        const c = t > 0.88 ? rgbSig : rgbInk, k = t > 0.88 ? 1 : Math.pow(t, 1.4);
        g.fillStyle = "rgb(" + [0, 1, 2].map((i) => Math.round(rgbBg[i] + (c[i] - rgbBg[i]) * k)).join(",") + ")";
        g.fillRect(x, y, 1, 1);
      }
    }
    // frequency labels in their own strip on the right
    g.fillStyle = pal.line; g.fillRect(w, 0, labW, H); g.font = "10px 'JetBrains Mono', monospace"; g.fillStyle = pal.dim; g.textBaseline = "middle";
    for (const [f, t] of [[50, "50"], [200, "200"], [1000, "1k"], [5000, "5k"], [15000, "15k"]]) g.fillText(t, w + 3, H * (1 - logPos(f)));
  }
  const rgbCache = {};
  function toRgb(c) {
    c = c.trim(); if (rgbCache[c]) return rgbCache[c];
    const e = document.createElement("canvas").getContext("2d"); e.fillStyle = c; const h = e.fillStyle; // normalised to #rrggbb
    const v = /^#/.test(h) ? [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) : (h.match(/\d+/g) || [0, 0, 0]).slice(0, 3).map(Number);
    return (rgbCache[c] = v);
  }

  // stereo scope (goniometer): mono sits on the vertical line, wide sound spreads sideways, out-of-phase sound
  // lies flat; with the correlation meter under it (+1 mono, 0 wide, below 0 cancels out in mono)
  function drawScope(pal, playing) {
    const cv = $("#mtScope"); if (!cv || !cv.clientWidth) return;
    const [g, W, H] = sizeCanvas(cv); g.clearRect(0, 0, W, H);
    const cx = W / 2, cy = H / 2, R = Math.min(W, H) / 2 - 2;
    g.strokeStyle = pal.line; g.lineWidth = 1; g.beginPath(); g.moveTo(cx, cy - R); g.lineTo(cx, cy + R); g.moveTo(cx - R, cy); g.lineTo(cx + R, cy);
    g.moveTo(cx - R * 0.707, cy - R * 0.707); g.lineTo(cx + R * 0.707, cy + R * 0.707); g.moveTo(cx + R * 0.707, cy - R * 0.707); g.lineTo(cx - R * 0.707, cy + R * 0.707); g.stroke();
    g.fillStyle = pal.dim; g.font = "9px 'JetBrains Mono', monospace"; g.textBaseline = "top"; g.fillText("M", cx + 3, 1); g.fillText("L", 2, 1); g.fillText("R", W - 8, 1);
    const bar = $("#mtCorr"), val = $("#mtCorrV");
    if (!playing) { if (bar) bar.style.left = "50%"; if (val) val.textContent = "–"; return; }
    const L = nodes.tb[0], Rr = nodes.tb[1]; let top = 1e-4; for (let i = 0; i < L.length; i++) top = Math.max(top, Math.abs(L[i]), Math.abs(Rr[i]));
    const k = (R * 0.9) / Math.max(top, 0.25); // auto-zoom for quiet sound, but never more than 4x
    g.fillStyle = pal.ink; g.globalAlpha = 0.5;
    for (let i = 0; i < L.length; i += 2) { const x = cx + (Rr[i] - L[i]) * 0.7071 * k, y = cy - (L[i] + Rr[i]) * 0.7071 * k; g.fillRect(x, y, 1.2, 1.2); }
    g.globalAlpha = 1;
    if (bar) { bar.style.left = ((run.corr + 1) / 2 * 100).toFixed(1) + "%"; bar.classList.toggle("bad", run.corr < 0); }
    if (val) val.textContent = (run.corr >= 0 ? "+" : "") + run.corr.toFixed(2);
  }

  function drawPeaks(peaks) {
    [0, 1].forEach((i) => {
      const bar = $("#mtBar" + i), holdEl = $("#mtHold" + i), clip = $("#mtClip" + i); if (!bar) return;
      const pct = (v) => (Number.isFinite(v) ? Math.max(0, Math.min(100, ((v + 60) / 60) * 100)) : 0);
      bar.style.height = pct(peaks[i]) + "%"; bar.style.background = peaks[i] > -6 ? "var(--signal)" : "var(--ink)";
      holdEl.style.bottom = pct(hold.peak[i]) + "%"; clip.classList.toggle("on", hold.clip[i]);
    });
  }

  // ---------------------------------------------------------------- delivery check: the whole render vs the target
  function renderStats() {
    const p = A.au.playing || A.meterLast || "";
    if (p === "song") return [A.au.songStats, "Song"];
    if (p.startsWith("cue:")) return [A.au.cueStats, "Cue"];
    if (p.startsWith("sfx:")) return [A.au.sfxStats, "Sound effect"];
    return [A.au.stats, A.cue() ? "Cue" : "Loop"];
  }
  function check() {
    const el = $("#mtCheck"); if (!el || !open) return;
    if (A.au.playing) A.meterLast = A.au.playing;
    let [s, what] = renderStats(); if (typeof s === "string") try { s = JSON.parse(s); } catch (e) { s = null; }
    const t = target();
    if (!s || s.lufs == null) { el.innerHTML = '<span class="lab">Check</span><span style="color:var(--muted)">Play something to check it against the target.</span>'; return; }
    const sfx = what === "Sound effect"; // one-shots aren't held to a programme loudness: shown, not judged
    const okL = Math.abs(s.lufs - t.lufs) <= t.tol + 1e-9, okP = s.true_peak <= t.tp + 1e-9, okC = s.correlation == null || s.correlation >= -0.2;
    const item = (ok, label, value, hint) => '<span class="mt-ck ' + (ok ? "ok" : "no") + '" title="' + esc(hint) + '"><i>' + (ok ? "✓" : "✕") + "</i>" + label + " <b>" + value + "</b></span>";
    el.innerHTML = '<span class="lab">' + esc(what) + " vs target</span>" +
      (sfx ? '<span class="mt-ck"><i>·</i>Loudness <b>' + s.lufs.toFixed(1) + " LUFS</b></span>"
        : item(okL, "Integrated", s.lufs.toFixed(1) + " LUFS", "Target " + t.lufs + " LUFS ±" + t.tol + (okL ? "" : ". Set Loudness in the Mix tab to match."))) +
      item(okP, "True peak", s.true_peak.toFixed(1) + " dBTP", "Ceiling " + t.tp + " dBTP") +
      (s.lra != null ? '<span class="mt-ck"><i>·</i>Range <b>' + s.lra.toFixed(1) + " LU</b></span>" : "") +
      (s.correlation != null ? item(okC, "Mono", s.correlation >= 0.3 ? "safe" : okC ? "wide" : "cancels", "Correlation " + s.correlation.toFixed(2) + ": well below 0, parts cancel out on mono speakers") : "");
  }

  A.toggleMeters = (on) => {
    open = on === undefined ? !open : on;
    $("#meters").classList.toggle("on", open); $("#metersBtn").classList.toggle("on", open); $("#metersBtn").setAttribute("aria-pressed", String(open));
    A.store.set("ops.meters", open);
    if (open) { A.ctx(); build(); check(); if (!raf) raf = requestAnimationFrame(frame); }
  };
  function setView(v) {
    view = v === "spectrogram" ? "spectrogram" : "spectrum"; A.store.set("ops.meterView", view);
    A.$$("#meters [data-mview]").forEach((b) => { const on = b.dataset.mview === view; b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); });
    const cv = $("#mtSpec"); if (cv) { cv._fresh = true; cv.width = 0; cv.setAttribute("aria-label", view === "spectrum" ? "Spectrum analyser" : "Spectrogram"); }
  }

  A.bindMeters = () => {
    $("#metersBtn").addEventListener("click", () => A.toggleMeters());
    $("#mtClose").addEventListener("click", () => A.toggleMeters(false));
    $("#mtReset").addEventListener("click", () => { hold.clip = [false, false]; hold.maxPeak = -Infinity; hold.peak = [-Infinity, -Infinity]; resetRun(); });
    A.$$("#meters [data-mview]").forEach((b) => b.addEventListener("click", () => setView(b.dataset.mview)));
    const sel = $("#mtTargetSel");
    sel.innerHTML = Object.entries(TARGETS).map(([k, t]) => '<option value="' + k + '">' + esc(t.label) + "</option>").join("");
    sel.value = A.store.get("ops.target", "mix"); sel.addEventListener("change", () => { A.store.set("ops.target", sel.value); check(); });
    setView(A.store.get("ops.meterView", "spectrum"));
    let was = null;
    A.on("playstate", () => { const p = A.au.playing; if (p && p !== was) resetRun(); was = p; check(); if (open && !raf) raf = requestAnimationFrame(frame); });
    A.on("rendered", check); A.on("changed", () => setTimeout(check, 50));
    if (A.store.get("ops.meters", false)) A.toggleMeters(true);
  };
})();
