// Odd Pixel Sound Engine — parametric EQ for every part: up to 6 bands (high-pass, low shelf, bell, notch,
// high shelf, low-pass), drawn as a curve over the live spectrum. The engine applies the same filters
// (RBJ biquads, run circularly so loops stay seamless); this file only draws and edits them.
(() => {
  const A = App, $ = A.$, esc = A.esc, SR = 44100;
  const TYPES = [["hp", "High-pass"], ["lowshelf", "Low shelf"], ["peak", "Bell"], ["notch", "Notch"], ["highshelf", "High shelf"], ["lp", "Low-pass"]];
  const GAIN = { peak: 1, lowshelf: 1, highshelf: 1 }, MAXB = 6, RANGE = 18;
  const DEFAULTS = { hp: { f: 80, q: 0.707, slope: 12 }, lowshelf: { f: 120, g: 0, q: 0.707 }, peak: { f: 1000, g: 0, q: 1 }, notch: { f: 1000, q: 4 },
    highshelf: { f: 8000, g: 0, q: 0.707 }, lp: { f: 16000, q: 0.707, slope: 12 } };

  // ---------------------------------------------------------------- the filters (same maths as the engine)
  function rbj(kind, f, g, q) {
    const Av = Math.pow(10, g / 40), w0 = 2 * Math.PI * Math.min(Math.max(f, 10), SR / 2 - 100) / SR, c = Math.cos(w0), s = Math.sin(w0), al = s / (2 * Math.max(q, 1e-4));
    let b, a;
    if (kind === "peak") { b = [1 + al * Av, -2 * c, 1 - al * Av]; a = [1 + al / Av, -2 * c, 1 - al / Av]; }
    else if (kind === "lowshelf" || kind === "highshelf") { const sq = 2 * Math.sqrt(Av) * al;
      if (kind === "lowshelf") { b = [Av * ((Av + 1) - (Av - 1) * c + sq), 2 * Av * ((Av - 1) - (Av + 1) * c), Av * ((Av + 1) - (Av - 1) * c - sq)]; a = [(Av + 1) + (Av - 1) * c + sq, -2 * ((Av - 1) + (Av + 1) * c), (Av + 1) + (Av - 1) * c - sq]; }
      else { b = [Av * ((Av + 1) + (Av - 1) * c + sq), -2 * Av * ((Av - 1) + (Av + 1) * c), Av * ((Av + 1) + (Av - 1) * c - sq)]; a = [(Av + 1) - (Av - 1) * c + sq, 2 * ((Av - 1) - (Av + 1) * c), (Av + 1) - (Av - 1) * c - sq]; } }
    else if (kind === "notch") { b = [1, -2 * c, 1]; a = [1 + al, -2 * c, 1 - al]; }
    else if (kind === "lp") { b = [(1 - c) / 2, 1 - c, (1 - c) / 2]; a = [1 + al, -2 * c, 1 - al]; }
    else { b = [(1 + c) / 2, -(1 + c), (1 + c) / 2]; a = [1 + al, -2 * c, 1 - al]; }
    return [b, a];
  }
  function stages(eq) {
    const out = []; if (!eq || eq.on === false) return out;
    for (const b of eq.bands || []) { if (b.on === false) continue; const g = GAIN[b.type] ? +b.g || 0 : 0; if (GAIN[b.type] && Math.abs(g) < 0.05) continue;
      const n = (b.type === "hp" || b.type === "lp") && +b.slope === 24 ? 2 : 1; for (let i = 0; i < n; i++) out.push(rbj(b.type, +b.f, g, +b.q || 0.707)); }
    return out;
  }
  function magDb(st, f) { // |H| in dB at frequency f
    const w = (2 * Math.PI * f) / SR, cr = Math.cos(w), ci = -Math.sin(w), c2r = Math.cos(2 * w), c2i = -Math.sin(2 * w); let m = 1;
    for (const [b, a] of st) { const nr = b[0] + b[1] * cr + b[2] * c2r, ni = b[1] * ci + b[2] * c2i, dr = a[0] + a[1] * cr + a[2] * c2r, di = a[1] * ci + a[2] * c2i;
      m *= Math.sqrt((nr * nr + ni * ni) / (dr * dr + di * di)); }
    return 20 * Math.log10(Math.max(m, 1e-9));
  }
  A.eqResponse = (eq, freqs) => { const st = stages(eq); return freqs.map((f) => (st.length ? magDb(st, f) : 0)); };
  A.eqActive = (p) => !!(p && p.eq && p.eq.on !== false && stages(p.eq).length);

  // ---------------------------------------------------------------- drawing
  const fx = (f, W) => (Math.log10(f / 20) / 3) * W, xf = (x, W) => 20 * Math.pow(1000, x / W);
  const gy = (g, H) => H / 2 - (g / RANGE) * (H / 2 - 6), yg = (y, H) => ((H / 2 - y) / (H / 2 - 6)) * RANGE;
  function nodePos(b, W, H) { return [fx(+b.f, W), GAIN[b.type] ? gy(+b.g || 0, H) : b.type === "notch" ? gy(-RANGE * 0.6, H) : H / 2]; }
  A.drawEq = (cv, eq, opts = {}) => {
    if (!cv) return; const W = cv.clientWidth, H = cv.clientHeight; if (!W || !H) return;
    const dpr = window.devicePixelRatio || 1; if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const css = getComputedStyle(document.documentElement), C = (k) => css.getPropertyValue(k);
    g.fillStyle = C("--raise"); g.fillRect(0, 0, W, H);
    // live spectrum behind the curve (the whole mix, while something plays)
    const sp = opts.spectrum && A.masterSpectrum && A.masterSpectrum();
    if (sp) { g.fillStyle = C("--line"); const [data, bin] = sp;
      for (let x = 0; x < W; x += 2) { const f0 = xf(x, W), f1 = xf(x + 2, W); let m = -100; for (let k = Math.floor(f0 / bin); k <= Math.ceil(f1 / bin) && k < data.length; k++) if (data[k] > m) m = data[k];
        const h = Math.max(0, (m + 100) / 100) * H; g.fillRect(x, H - h, 2, h); } }
    g.fillStyle = C("--grid"); g.font = "10px 'JetBrains Mono', monospace"; g.textBaseline = "bottom";
    for (const [f, t] of [[50, "50"], [100, "100"], [200, "200"], [500, "500"], [1000, "1k"], [2000, "2k"], [5000, "5k"], [10000, "10k"]]) { const x = Math.round(fx(f, W)); g.fillRect(x, 0, 1, H); if (opts.labels) { g.fillStyle = C("--dim"); g.fillText(t, x + 3, H - 2); g.fillStyle = C("--grid"); } }
    for (const d of [-12, -6, 0, 6, 12]) { const y = Math.round(gy(d, H)); g.fillStyle = d === 0 ? C("--dim") : C("--grid"); g.fillRect(0, y, W, 1); if (opts.labels && d) { g.fillStyle = C("--dim"); g.textBaseline = "middle"; g.fillText((d > 0 ? "+" : "") + d, W - 22, y); g.textBaseline = "bottom"; } }
    const on = eq && eq.on !== false, st = stages(eq);
    g.strokeStyle = on && st.length ? C("--ink") : C("--muted"); g.lineWidth = opts.labels ? 2 : 1.5; g.beginPath();
    for (let x = 0; x <= W; x += 1) { const y = Math.max(1, Math.min(H - 1, gy(st.length ? magDb(st, xf(x, W)) : 0, H))); x ? g.lineTo(x, y) : g.moveTo(x, y); }
    g.stroke();
    if (opts.nodes && eq) (eq.bands || []).forEach((b, i) => {
      const [x, y] = nodePos(b, W, H), sel = i === opts.sel;
      g.beginPath(); g.arc(x, y, sel ? 9 : 7, 0, Math.PI * 2); g.fillStyle = b.on === false || !on ? C("--surface") : sel ? C("--signal") : C("--ink"); g.fill();
      g.strokeStyle = sel ? C("--signal") : C("--ink"); g.lineWidth = 1.5; g.stroke();
      g.fillStyle = b.on === false || !on ? C("--ink") : C("--ground"); g.font = "600 10px 'JetBrains Mono', monospace"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(String(i + 1), x, y + 0.5); g.textAlign = "start";
    });
  };

  // ---------------------------------------------------------------- the editor panel
  let partId = null, sel = 0, draft = null, raf = 0, drag = null;
  const part = () => (partId ? A.ctxParts().find((x) => x.id === partId) || (A.song && A.song.parts.find((x) => x.id === partId)) : null);
  const fmtF = (f) => (f >= 1000 ? (f / 1000).toFixed(f >= 10000 ? 1 : 2).replace(/\.?0+$/, "") + " kHz" : Math.round(f) + " Hz");
  function commit() { const p = part(); if (!p) return; const eq = A.clone(draft); A.edit(() => { p.eq = eq; }, { sel: true }); thumbs(p); }
  function thumbs(p) { // the small curves in the inspector and the mixer
    if (A.ui.part === p.id && $("#eqMini")) { A.drawEq($("#eqMini"), p.eq); const sp = $("#openEq span"); if (sp) sp.textContent = A.eqActive(p) ? "Edit EQ" : "+ Add EQ";
      const lab = $("#openEq") && $("#openEq").parentElement.querySelector(".lab"); if (lab) lab.textContent = "EQ" + (p.eq && p.eq.on === false ? " · bypassed" : ""); }
    A.$$('[data-eqc="' + p.id + '"]').forEach((c) => A.drawEq(c, p.eq));
  }

  function rows() {
    $("#eqBands").innerHTML = (draft.bands || []).map((b, i) =>
      '<div class="eqrow' + (i === sel ? " sel" : "") + '" data-eqi="' + i + '"><b class="mono">' + (i + 1) + '</b>' +
      '<input type="checkbox" data-eqk="on" aria-label="Band ' + (i + 1) + ' on"' + (b.on !== false ? " checked" : "") + ">" +
      '<select data-eqk="type" aria-label="Band ' + (i + 1) + ' type">' + TYPES.map(([k, l]) => '<option value="' + k + '"' + (k === b.type ? " selected" : "") + ">" + l + "</option>").join("") + "</select>" +
      '<label>Freq<input type="number" data-eqk="f" min="20" max="20000" step="1" value="' + Math.round(b.f) + '"></label>' +
      (GAIN[b.type] ? '<label>Gain<input type="number" data-eqk="g" min="-24" max="24" step="0.1" value="' + (+b.g || 0).toFixed(1) + '"></label>' : (b.type === "hp" || b.type === "lp") ? '<label>Slope<select data-eqk="slope"><option value="12"' + (+b.slope !== 24 ? " selected" : "") + '>12 dB/oct</option><option value="24"' + (+b.slope === 24 ? " selected" : "") + ">24 dB/oct</option></select></label>" : "<label></label>") +
      '<label>Q<input type="number" data-eqk="q" min="0.1" max="18" step="0.05" value="' + (+b.q || 0.707).toFixed(2) + '"></label>' +
      '<button class="x" data-eqdel="' + i + '" aria-label="Remove band ' + (i + 1) + '">✕</button></div>').join("") ||
      '<div class="empty" style="padding:12px">No bands. Double-click the graph to add one, or use “+ Band”.</div>';
    $("#eqAdd").disabled = (draft.bands || []).length >= MAXB;
    $("#eqOn").checked = draft.on !== false; $("#eqTitle").textContent = "EQ · " + (part() ? part().name : "");
  }
  function frame() { raf = 0; if (!partId) return; A.drawEq($("#eqCanvas"), draft, { nodes: true, labels: true, sel, spectrum: !!A.au.playing });
    const b = draft.bands[sel], r = $("#eqReadout"); if (r) r.textContent = b ? (sel + 1) + " · " + TYPES.find((t) => t[0] === b.type)[1] + " · " + fmtF(+b.f) + (GAIN[b.type] ? " · " + ((+b.g || 0) > 0 ? "+" : "") + (+b.g || 0).toFixed(1) + " dB" : "") + " · Q " + (+b.q || 0.707).toFixed(2) : "";
    if (A.au.playing) raf = requestAnimationFrame(frame); }
  const redraw = () => { if (!raf) raf = requestAnimationFrame(frame); };

  A.openEq = (id) => {
    partId = id; const p = part(); if (!p) return;
    draft = A.clone(p.eq || { on: true, bands: [] }); if (!draft.bands) draft.bands = []; sel = Math.min(sel, Math.max(0, draft.bands.length - 1));
    $("#eqPanel").classList.add("on"); rows(); redraw(); setTimeout(() => $("#eqClose").focus(), 0);
  };
  A.closeEq = () => { partId = null; $("#eqPanel").classList.remove("on"); };
  function addBand(type, f) {
    if (draft.bands.length >= MAXB) { A.toast("Six bands is the most."); return; }
    const used = new Set(draft.bands.map((b) => b.type));
    type = type || (!used.has("hp") ? "hp" : !used.has("peak") ? "peak" : !used.has("highshelf") ? "highshelf" : "peak");
    draft.bands.push(Object.assign({ type, on: true }, A.clone(DEFAULTS[type]), f ? { f } : {})); sel = draft.bands.length - 1; rows(); redraw(); commit();
  }

  A.bindEq = () => {
    const panel = $("#eqPanel"), cv = $("#eqCanvas");
    $("#eqClose").addEventListener("click", A.closeEq);
    panel.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); A.closeEq(); } });
    $("#eqAdd").addEventListener("click", () => addBand());
    $("#eqReset").addEventListener("click", () => { draft = { on: true, bands: [] }; sel = 0; rows(); redraw(); commit(); });
    $("#eqOn").addEventListener("change", (e) => { draft.on = e.target.checked; redraw(); commit(); });
    $("#eqBands").addEventListener("click", (e) => {
      const d = e.target.closest("[data-eqdel]"); if (d) { draft.bands.splice(+d.dataset.eqdel, 1); sel = Math.max(0, Math.min(sel, draft.bands.length - 1)); rows(); redraw(); commit(); return; }
      const r = e.target.closest("[data-eqi]"); if (r && +r.dataset.eqi !== sel) { sel = +r.dataset.eqi; A.$$("#eqBands .eqrow").forEach((x) => x.classList.toggle("sel", +x.dataset.eqi === sel)); redraw(); }
    });
    $("#eqBands").addEventListener("change", (e) => {
      const r = e.target.closest("[data-eqi]"), k = e.target.dataset.eqk; if (!r || !k) return; const b = draft.bands[+r.dataset.eqi];
      if (k === "on") b.on = e.target.checked;
      else if (k === "type") { const keep = { f: b.f, on: b.on }; Object.keys(b).forEach((x) => delete b[x]); Object.assign(b, A.clone(DEFAULTS[e.target.value]), { type: e.target.value }, keep); rows(); }
      else { const lim = { f: [20, 20000], g: [-24, 24], q: [0.1, 18], slope: [12, 24] }[k]; b[k] = A.clamp(+e.target.value || 0, lim[0], lim[1]); e.target.value = k === "f" ? Math.round(b[k]) : b[k]; }
      redraw(); commit();
    });
    // dragging a node: left/right = frequency, up/down = gain; the mouse wheel (or two fingers) = Q
    const at = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top, r.width, r.height]; };
    cv.addEventListener("pointerdown", (e) => {
      const [x, y, W, H] = at(e); let best = -1, bd = 400;
      draft.bands.forEach((b, i) => { const [nx, ny] = nodePos(b, W, H), d = (nx - x) ** 2 + (ny - y) ** 2; if (d < bd) { bd = d; best = i; } });
      if (best < 0) return; sel = best; drag = { i: best, moved: false }; cv.setPointerCapture(e.pointerId);
      A.$$("#eqBands .eqrow").forEach((r) => r.classList.toggle("sel", +r.dataset.eqi === sel)); redraw();
    });
    cv.addEventListener("pointermove", (e) => {
      if (!drag) return; const [x, y, W, H] = at(e), b = draft.bands[drag.i]; drag.moved = true;
      b.f = Math.round(A.clamp(xf(x, W), 20, 20000)); if (GAIN[b.type]) b.g = Math.round(A.clamp(yg(y, H), -RANGE, RANGE) * 10) / 10; redraw();
    });
    const end = () => { if (!drag) return; const moved = drag.moved; drag = null; if (moved) { rows(); commit(); } };
    cv.addEventListener("pointerup", end); cv.addEventListener("pointercancel", end);
    cv.addEventListener("dblclick", (e) => { const [x, , W] = at(e); addBand("peak", Math.round(A.clamp(xf(x, W), 20, 20000))); });
    cv.addEventListener("wheel", (e) => { const b = draft.bands[sel]; if (!b) return; e.preventDefault();
      b.q = Math.round(A.clamp((+b.q || 0.707) * Math.pow(1.1, e.deltaY < 0 ? 1 : -1), 0.1, 18) * 100) / 100; redraw(); clearTimeout(cv._wt); cv._wt = setTimeout(() => { rows(); commit(); }, 350); }, { passive: false });
    cv.addEventListener("keydown", (e) => { // keyboard: arrows move the selected band, +/- change Q
      const b = draft.bands[sel]; if (!b) return; let hit = true;
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") b.f = Math.round(A.clamp(+b.f * Math.pow(2, (e.key === "ArrowRight" ? 1 : -1) / (e.shiftKey ? 12 : 3)), 20, 20000));
      else if ((e.key === "ArrowUp" || e.key === "ArrowDown") && GAIN[b.type]) b.g = Math.round(A.clamp((+b.g || 0) + (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 0.1 : 1), -24, 24) * 10) / 10;
      else if (e.key === "+" || e.key === "=" || e.key === "-") b.q = Math.round(A.clamp((+b.q || 0.707) * (e.key === "-" ? 1 / 1.1 : 1.1), 0.1, 18) * 100) / 100;
      else if (e.key === "Tab" || !draft.bands.length) hit = false;
      else if (/^[1-6]$/.test(e.key) && +e.key <= draft.bands.length) sel = +e.key - 1; else hit = false;
      if (hit) { e.preventDefault(); e.stopPropagation(); rows(); redraw(); clearTimeout(cv._kt); cv._kt = setTimeout(commit, 400); }
    });
    A.on("playstate", () => { if (partId) redraw(); });
    A.on("changed", (o) => { if (partId && o && o.history) { const p = part(); if (!p) return A.closeEq(); draft = A.clone(p.eq || { on: true, bands: [] }); if (!draft.bands) draft.bands = []; rows(); redraw(); } });
  };
})();
