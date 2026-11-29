// Odd Pixel Sound Engine — Mixer: every part's level, pan, sends, mute / solo and a live meter, plus the master.
(() => {
  const A = App, $ = A.$, esc = A.esc;
  const hold = {};              // peak hold per meter: {v, t}
  const fmtDb = (g) => { const d = A.gainToDb(g); return d <= -59 ? "−∞" : (d > 0 ? "+" : "") + d.toFixed(1); };
  const MIN_DB = -40, MAX_DB = 3.5;

  A.renderMixer = () => {
    const root = $("#v-mix"); if (!A.song || !root.classList.contains("on")) return;
    const parts = A.song.parts;
    $("#mixStrips").innerHTML = parts.map((p) => {
      const db = A.clamp(A.gainToDb(p.gain ?? 0.8), MIN_DB, MAX_DB);
      return '<div class="strip' + (p.mute ? " muted" : "") + '" data-pid="' + esc(p.id) + '">' +
        '<b title="' + esc(p.name) + '">' + esc(p.name) + '</b><span class="lab">' + esc(p.layer || "") + "</span>" +
        '<div class="fadewrap"><canvas class="meter" data-meter="' + esc(p.id) + '" aria-hidden="true"></canvas>' +
        ((p.fx || []).some((f) => f.type === "compress") ? '<span class="grcol" title="Compressor gain reduction"><i data-grm="' + esc(p.id) + '"></i></span>' : "") +
        '<input type="range" class="fader" orient="vertical" data-fader="' + esc(p.id) + '" min="' + MIN_DB + '" max="' + MAX_DB + '" step="0.5" value="' + db + '" aria-label="' + esc(p.name) + ' level in dB"></div>' +
        '<output class="mono" data-db="' + esc(p.id) + '">' + fmtDb(p.gain ?? 0.8) + ' dB</output><small class="ppk mono" data-ppk="' + esc(p.id) + '" title="The highest peak of this part in the last render">peak –</small>' +
        '<button class="eqthumb sm" data-meq="' + esc(p.id) + '" aria-label="EQ of ' + esc(p.name) + '" title="Edit EQ"><canvas data-eqc="' + esc(p.id) + '"></canvas><span>EQ</span></button>' +
        knob("Pan", p.id, "pan", p.pan ?? 0, -1, 1) + knob("Reverb", p.id, "send.verb", (p.send || {}).verb ?? 0, 0, 1) + knob("Echo", p.id, "send.echo", (p.send || {}).echo ?? 0, 0, 0.8) +
        '<div class="r"><button class="ms' + (p.mute ? " on" : "") + '" data-mmute="' + esc(p.id) + '" aria-pressed="' + !!p.mute + '" aria-label="Mute ' + esc(p.name) + '">M</button>' +
        '<button class="ms' + (p.solo ? " on" : "") + '" data-msolo="' + esc(p.id) + '" aria-pressed="' + !!p.solo + '" aria-label="Solo ' + esc(p.name) + '">S</button></div></div>';
    }).join("") || '<div class="empty">No parts yet.</div>';
    const m = A.song.mix;
    $("#mixMaster").innerHTML = '<div class="strip master"><b>Master</b><span class="lab">' + esc(m.master || "game") + '</span>' +
      '<div class="fadewrap"><canvas class="meter" data-meter="__master" aria-hidden="true"></canvas><span class="grcol" title="Limiter gain reduction"><i data-grm="__master"></i></span></div><output class="mono" id="masterDb">–</output>' +
      '<small class="ppk mono" id="masterGr">limiter –</small>' +
      '<label class="lab mini">Ceiling<select id="mixCeil">' + [-0.1, -0.3, -0.5, -1, -2, -3].map((c) => '<option value="' + c + '">' + String(c).replace("-", "−") + " dBTP</option>").join("") + "</select></label>" +
      '<label class="lab mini">Mastering<select id="mixMasterStyle"><option value="game">Game</option><option value="album">Album</option><option value="gentle">Gentle</option><option value="off">Off</option></select></label>' +
      '<label class="lab mini">Loudness<select id="mixLufs"><option value="-16">−16 LUFS</option><option value="-14">−14 LUFS</option><option value="-18">−18 LUFS</option><option value="-23">−23 LUFS</option><option value="-24">−24 LUFS</option></select></label>' +
      knob("Reverb size", "__mix", "verb", m.verb ?? 2.2, 0.5, 6) + "</div>";
    $("#mixMasterStyle").value = m.master || "game"; $("#mixLufs").value = String(m.lufs ?? -16); $("#mixCeil").value = String(m.ceiling ?? -1);
    renderStats(); tickMixer.st = undefined;
    A.$$("#mixStrips [data-eqc]").forEach((c) => A.drawEq(c, (A.song.parts.find((x) => x.id === c.dataset.eqc) || {}).eq));
  };
  function knob(label, pid, key, v, lo, hi) {
    return '<label class="prm"><span class="t"><span>' + label + "</span><b>" + (key === "pan" ? (v < -0.05 ? "L" + Math.round(-v * 100) : v > 0.05 ? "R" + Math.round(v * 100) : "C") : (+v).toFixed(2)) +
      '</b></span><input type="range" data-mk="' + key + '" data-pid="' + esc(pid) + '" min="' + lo + '" max="' + hi + '" step="0.01" value="' + v + '"></label>';
  }
  function renderStats() { const s = A.au.playing === "song" ? A.au.songStats : A.au.stats; const e = $("#mixStats"); if (e) e.innerHTML = A.statsHTML(s, false); }
  A.on("rendered", () => { if (A.ui.view === "mix") renderStats(); });

  // ---------------------------------------------------------------- live meters (called from the main animation loop)
  // Each part: left and right, sample peak on a -60..0 dB scale, a 1.2 s peak hold, and its highest peak in this render
  // (the number under the fader; it turns orange above -1 dBFS). The master reads the playing buffer itself.
  const MDB = 60, frac = (db) => A.clamp((db + MDB) / MDB, 0, 1);
  function drawMeter(cv, lv, pk) {
    const W = cv.clientWidth, H = cv.clientHeight; if (!W || !H) return;
    const dpr = window.devicePixelRatio || 1; if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const css = getComputedStyle(document.documentElement), sig = css.getPropertyValue("--signal");
    const bw = Math.floor((W - 2) / 2);
    [0, 1].forEach((c) => {
      const x = c * (bw + 2); g.fillStyle = css.getPropertyValue("--line"); g.fillRect(x, 0, bw, H);
      g.fillStyle = css.getPropertyValue("--grid"); [-6, -12, -24, -48].forEach((d) => g.fillRect(x, Math.round(H * (1 - frac(d))), bw, 1));
      const h = lv[c] * H; g.fillStyle = lv[c] > frac(-6) ? sig : css.getPropertyValue("--ink"); g.fillRect(x, H - h, bw, h);
      if (pk[c] > 0.02) { g.fillStyle = pk[c] > frac(-1) ? sig : css.getPropertyValue("--muted"); g.fillRect(x, Math.round(H - pk[c] * H), bw, 2); }
    });
  }
  const level = (id, v, now) => { const hd = hold[id] || (hold[id] = { v: 0, t: 0 }); if (v >= hd.v || now - hd.t > 1200) { hd.v = v; hd.t = now; } return hd.v; };
  const peakText = (db) => (db == null || db <= -59 ? "peak −∞" : "peak " + (db > 0 ? "+" : "") + db.toFixed(1));
  // [left, right] level 0..1 of a part at position f (0..1) of the playing render, or null
  A.partLevel = (st, id, f) => {
    const m = st && st.meters && st.meters[id]; if (!m || f < 0) return null;
    const p = A.song.parts.find((x) => x.id === id); if (p && (p.mute || (A.song.parts.some((x) => x.solo) && !p.solo))) return [0, 0];
    const at = (arr) => arr[Math.min(arr.length - 1, Math.floor(f * arr.length))] / 255;
    return Array.isArray(m) ? [at(m), at(m)] : [at(m.L), at(m.R)];
  };
  // gain reduction (0..1 of 24 dB) of a part's compressor, or "__master" for the limiter, at position f
  A.grLevel = (st, id, f) => { const g = st && st.gr && st.gr[id]; if (!g || f < 0) return 0; return g.env[Math.min(g.env.length - 1, Math.floor(f * g.env.length))] / 255; };
  A.tickMixer = () => {
    if (A.ui.view !== "mix" || !A.song) return;
    const now = performance.now(); const playing = A.au.playing === "loop" || A.au.playing === "song";
    const st = A.au.playing === "song" ? A.au.songStats : A.au.stats; const f = A.pos();
    A.$$("#v-mix canvas[data-meter]").forEach((cv) => {
      const id = cv.dataset.meter; let v = [0, 0];
      if (playing && f >= 0) {
        if (id === "__master") {
          const b = A.au.buf; if (b) { const i0 = Math.floor(f * b.length), top = [0, 0];
            [0, 1].forEach((c) => { const d = b.getChannelData(Math.min(c, b.numberOfChannels - 1)); for (let i = i0; i < Math.min(d.length, i0 + 1470); i++) { const a = Math.abs(d[i]); if (a > top[c]) top[c] = a; } });
            const db = top.map((x) => A.gainToDb(x)); v = db.map(frac);
            const o = $("#masterDb"); if (o) { const m = Math.max(db[0], db[1]); o.textContent = (m <= -59 ? "−∞" : m.toFixed(1)) + " dB"; } }
        } else if (A.refSide && A.refSide() === "B") v = [0, 0]; // the reference is playing, not your parts
        else v = A.partLevel(st, id, f) || v;
      }
      drawMeter(cv, v, [level(id + "L", v[0], now), level(id + "R", v[1], now)]);
    });
    A.$$("#v-mix [data-grm]").forEach((e) => { const on = playing && !(A.refSide && A.refSide() === "B"); e.style.height = (on ? A.grLevel(st, e.dataset.grm, f) * 100 : 0).toFixed(1) + "%"; });
    if (st !== tickMixer.st) { tickMixer.st = st; // the highest peak of each part in this render
      const mg = $("#masterGr"), g = st && st.gr && st.gr.__master; if (mg) mg.textContent = g ? "limiter −" + g.max.toFixed(1) + " dB" : "limiter idle";
      A.$$("#v-mix [data-ppk]").forEach((e) => { const m = st && st.meters && st.meters[e.dataset.ppk]; const db = m && !Array.isArray(m) ? m.peak : null;
        e.textContent = peakText(db); e.classList.toggle("hot", db != null && db > -1); }); }
  };
  const tickMixer = A.tickMixer;

  A.bindMixer = () => {
    const root = $("#v-mix");
    root.addEventListener("input", (e) => {
      const t = e.target;
      if (t.dataset.fader) { const o = root.querySelector('[data-db="' + t.dataset.fader + '"]'); if (o) o.textContent = fmtDb(A.dbToGain(+t.value)) + " dB"; }
      if (t.dataset.mk) { const b = t.previousElementSibling.querySelector("b"); const v = +t.value;
        b.textContent = t.dataset.mk === "pan" ? (v < -0.05 ? "L" + Math.round(-v * 100) : v > 0.05 ? "R" + Math.round(v * 100) : "C") : v.toFixed(2); }
    });
    root.addEventListener("change", (e) => {
      const t = e.target;
      if (t.dataset.fader) { const p = A.song.parts.find((x) => x.id === t.dataset.fader); const db = +t.value; A.edit(() => { p.gain = db <= MIN_DB ? 0 : Math.round(A.dbToGain(db) * 1000) / 1000; }); return; }
      if (t.dataset.mk) {
        if (t.dataset.pid === "__mix") { A.edit(() => { A.song.mix[t.dataset.mk] = +t.value; }); return; }
        const p = A.song.parts.find((x) => x.id === t.dataset.pid); const k = t.dataset.mk.split(".");
        A.edit(() => { if (k.length > 1) { p[k[0]] = p[k[0]] || {}; p[k[0]][k[1]] = +t.value; } else p[k[0]] = +t.value; }); return;
      }
      if (t.id === "mixMasterStyle") { A.edit(() => { A.song.mix.master = t.value; }); A.renderMixer(); return; }
      if (t.id === "mixLufs") { A.edit(() => { A.song.mix.lufs = +t.value; }); return; }
      if (t.id === "mixCeil") { A.edit(() => { A.song.mix.ceiling = +t.value; }); return; }
    });
    root.addEventListener("click", (e) => {
      const q = e.target.closest("[data-meq]"); if (q) { A.openEq(q.dataset.meq); return; }
      const b = e.target.closest("[data-mmute],[data-msolo]"); if (!b) return;
      const id = b.dataset.mmute || b.dataset.msolo; const p = A.song.parts.find((x) => x.id === id);
      A.edit(() => { if (b.dataset.mmute) p.mute = !p.mute; else p.solo = !p.solo; }); A.mixChanged(); A.renderMixer();
    });
    root.addEventListener("dblclick", (e) => {   // double-click a fader to reset it to 0 dB
      const t = e.target.closest("[data-fader]"); if (!t) return; const p = A.song.parts.find((x) => x.id === t.dataset.fader);
      A.edit(() => { p.gain = 1; }); A.renderMixer();
    });
  };
})();
