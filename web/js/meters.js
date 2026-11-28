// Odd Pixel Sound Engine — meters: spectrum analyser, peak meters and loudness while sound plays.
// Taps the master output (everything the app plays goes through it). Loudness uses the BS.1770 K-weighting
// (a 38 Hz high-pass and a +4 dB high shelf), the same weighting as the export's pre-flight loudness.
(() => {
  const A = App, $ = A.$;
  let nodes = null, raf = 0, open = false;
  const hold = { peak: [-Infinity, -Infinity], peakT: [0, 0], clip: [false, false], maxPeak: -Infinity };
  const energies = []; // recent momentary loudness energies, for the 3 s short-term value

  function build() {
    if (nodes) return nodes;
    const c = A.ctx(), m = A.master();
    const spec = c.createAnalyser(); spec.fftSize = 8192; spec.smoothingTimeConstant = 0.75; spec.minDecibels = -96; spec.maxDecibels = 0;
    const split = c.createChannelSplitter(2), pk = [c.createAnalyser(), c.createAnalyser()];
    pk.forEach((a, i) => { a.fftSize = 2048; split.connect(a, i); });
    // (Web Audio takes a high-pass filter's Q in decibels: BS.1770's Q of 0.5 is -6 dB here)
    const hp = c.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 38.135; hp.Q.value = 20 * Math.log10(0.50033);
    const sh = c.createBiquadFilter(); sh.type = "highshelf"; sh.frequency.value = 1500; sh.gain.value = 4;
    const ksplit = c.createChannelSplitter(2), kw = [c.createAnalyser(), c.createAnalyser()];
    kw.forEach((a, i) => { a.fftSize = 16384; ksplit.connect(a, i); }); // ~0.37 s: close to the 0.4 s momentary window
    m.connect(spec); m.connect(split); m.connect(hp); hp.connect(sh); sh.connect(ksplit);
    nodes = { spec, pk, kw, fbuf: new Float32Array(spec.frequencyBinCount), tbuf: new Float32Array(2048), kbuf: new Float32Array(16384) };
    return nodes;
  }

  const db = (v) => (v > 0 ? 20 * Math.log10(v) : -Infinity);
  const fmt = (v, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : "–∞");

  function frame() {
    raf = 0; if (!open) return;
    const n = build(), playing = !!A.au.playing, now = performance.now();
    // peaks (sample peak), with a 1.5 s hold and a clip light
    const peaks = [0, 1].map((i) => { if (!playing) return -Infinity; n.pk[i].getFloatTimeDomainData(n.tbuf); let m = 0; for (const v of n.tbuf) { const a = Math.abs(v); if (a > m) m = a; } return db(m); });
    peaks.forEach((p, i) => { if (p >= hold.peak[i] || now - hold.peakT[i] > 1500) { hold.peak[i] = p; hold.peakT[i] = now; } if (p >= -0.1) hold.clip[i] = true; if (p > hold.maxPeak) hold.maxPeak = p; });
    // loudness: momentary, and short-term from the last 3 s of momentary energies
    let mom = -Infinity, st = -Infinity;
    if (playing) {
      let e = 0; for (const a of n.kw) { a.getFloatTimeDomainData(n.kbuf); let s = 0; for (const v of n.kbuf) s += v * v; e += s / n.kbuf.length; }
      energies.push([now, e]); while (energies.length && now - energies[0][0] > 3000) energies.shift();
      mom = e > 0 ? -0.691 + 10 * Math.log10(e) : -Infinity;
      const avg = energies.reduce((a, x) => a + x[1], 0) / energies.length; st = avg > 0 ? -0.691 + 10 * Math.log10(avg) : -Infinity;
    } else energies.length = 0;
    draw(peaks, mom, st, playing);
    raf = requestAnimationFrame(frame);
  }

  function draw(peaks, mom, st, playing) {
    const n = nodes, cv = $("#mtSpec"); if (!cv) return;
    const W = cv.clientWidth, H = cv.clientHeight, dpr = window.devicePixelRatio || 1;
    if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const css = getComputedStyle(document.documentElement), ink = css.getPropertyValue("--ink"), dim = css.getPropertyValue("--dim"), line = css.getPropertyValue("--line"), sig = css.getPropertyValue("--signal");
    const fx = (f) => (Math.log10(f / 20) / Math.log10(20000 / 20)) * W, labH = 14, h = H - labH;
    g.font = "10px 'JetBrains Mono', monospace"; g.fillStyle = dim; g.textBaseline = "bottom";
    for (const [f, t] of [[50, "50"], [100, "100"], [200, "200"], [500, "500"], [1000, "1k"], [2000, "2k"], [5000, "5k"], [10000, "10k"]]) {
      const x = fx(f); g.fillStyle = line; g.fillRect(Math.round(x), 0, 1, h); g.fillStyle = dim; g.fillText(t, x + 3, H);
    }
    for (const d of [-24, -48, -72]) { const y = (-d / 96) * h; g.fillStyle = line; g.fillRect(0, Math.round(y), W, 1); }
    if (playing) { // 1/12-octave bands, peak level in each
      n.spec.getFloatFrequencyData(n.fbuf);
      const sr = A.ctx().sampleRate, bin = sr / n.spec.fftSize, step = Math.pow(2, 1 / 12);
      for (let f = 20; f < 20000; f *= step) {
        const lo = Math.max(1, Math.floor(f / bin)), hi = Math.max(lo, Math.ceil((f * step) / bin)); let m = -96;
        for (let b = lo; b <= hi && b < n.fbuf.length; b++) if (n.fbuf[b] > m) m = n.fbuf[b];
        const y = Math.min(h, (-m / 96) * h), x0 = fx(f), x1 = fx(f * step);
        g.fillStyle = m > -6 ? sig : ink; g.fillRect(x0, y, Math.max(1, x1 - x0 - 1), h - y);
      }
    }
    // peak meters
    [0, 1].forEach((i) => {
      const bar = $("#mtBar" + i), holdEl = $("#mtHold" + i), clip = $("#mtClip" + i); if (!bar) return;
      const pct = (v) => (Number.isFinite(v) ? Math.max(0, Math.min(100, ((v + 60) / 60) * 100)) : 0);
      bar.style.height = pct(peaks[i]) + "%"; bar.style.background = peaks[i] > -6 ? "var(--signal)" : "var(--ink)";
      holdEl.style.bottom = pct(hold.peak[i]) + "%"; clip.classList.toggle("on", hold.clip[i]);
    });
    $("#mtMom").textContent = fmt(mom); $("#mtSt").textContent = fmt(st); $("#mtPeak").textContent = fmt(hold.maxPeak);
    const target = A.song && A.song.mix ? +(A.song.mix.lufs ?? -16) : -16;
    $("#mtTarget").textContent = "target " + target + " LUFS";
  }

  A.toggleMeters = (on) => {
    open = on === undefined ? !open : on;
    $("#meters").classList.toggle("on", open); $("#metersBtn").classList.toggle("on", open); $("#metersBtn").setAttribute("aria-pressed", String(open));
    A.store.set("ops.meters", open);
    if (open) { A.ctx(); build(); if (!raf) raf = requestAnimationFrame(frame); }
  };

  A.bindMeters = () => {
    $("#metersBtn").addEventListener("click", () => A.toggleMeters());
    $("#mtClose").addEventListener("click", () => A.toggleMeters(false));
    $("#mtReset").addEventListener("click", () => { hold.clip = [false, false]; hold.maxPeak = -Infinity; hold.peak = [-Infinity, -Infinity]; energies.length = 0; });
    A.on && A.on("playstate", () => { if (open && !raf) raf = requestAnimationFrame(frame); });
    if (A.store.get("ops.meters", false)) A.toggleMeters(true);
  };
})();
