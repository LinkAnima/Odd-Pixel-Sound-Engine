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
        '<input type="range" class="fader" orient="vertical" data-fader="' + esc(p.id) + '" min="' + MIN_DB + '" max="' + MAX_DB + '" step="0.5" value="' + db + '" aria-label="' + esc(p.name) + ' level in dB"></div>' +
        '<output class="mono" data-db="' + esc(p.id) + '">' + fmtDb(p.gain ?? 0.8) + " dB</output>" +
        knob("Pan", p.id, "pan", p.pan ?? 0, -1, 1) + knob("Reverb", p.id, "send.verb", (p.send || {}).verb ?? 0, 0, 1) + knob("Echo", p.id, "send.echo", (p.send || {}).echo ?? 0, 0, 0.8) +
        '<div class="r"><button class="ms' + (p.mute ? " on" : "") + '" data-mmute="' + esc(p.id) + '" aria-pressed="' + !!p.mute + '" aria-label="Mute ' + esc(p.name) + '">M</button>' +
        '<button class="ms' + (p.solo ? " on" : "") + '" data-msolo="' + esc(p.id) + '" aria-pressed="' + !!p.solo + '" aria-label="Solo ' + esc(p.name) + '">S</button></div></div>';
    }).join("") || '<div class="empty">No parts yet.</div>';
    const m = A.song.mix;
    $("#mixMaster").innerHTML = '<div class="strip master"><b>Master</b><span class="lab">' + esc(m.master || "game") + '</span>' +
      '<div class="fadewrap"><canvas class="meter" data-meter="__master" aria-hidden="true"></canvas></div><output class="mono" id="masterDb">–</output>' +
      '<label class="lab mini">Mastering<select id="mixMasterStyle"><option value="game">Game</option><option value="album">Album</option><option value="gentle">Gentle</option><option value="off">Off</option></select></label>' +
      '<label class="lab mini">Loudness<select id="mixLufs"><option value="-16">−16 LUFS</option><option value="-14">−14 LUFS</option><option value="-18">−18 LUFS</option></select></label>' +
      knob("Reverb size", "__mix", "verb", m.verb ?? 2.2, 0.5, 6) + "</div>";
    $("#mixMasterStyle").value = m.master || "game"; $("#mixLufs").value = String(m.lufs ?? -16);
    renderStats();
  };
  function knob(label, pid, key, v, lo, hi) {
    return '<label class="prm"><span class="t"><span>' + label + "</span><b>" + (key === "pan" ? (v < -0.05 ? "L" + Math.round(-v * 100) : v > 0.05 ? "R" + Math.round(v * 100) : "C") : (+v).toFixed(2)) +
      '</b></span><input type="range" data-mk="' + key + '" data-pid="' + esc(pid) + '" min="' + lo + '" max="' + hi + '" step="0.01" value="' + v + '"></label>';
  }
  function renderStats() { const s = A.au.playing === "song" ? A.au.songStats : A.au.stats; const e = $("#mixStats"); if (e) e.innerHTML = A.statsHTML(s, false); }
  A.on("rendered", () => { if (A.ui.view === "mix") renderStats(); });

  // ---------------------------------------------------------------- live meters (called from the main animation loop)
  function drawMeter(cv, v, pk) {
    const W = cv.clientWidth, H = cv.clientHeight; if (!W || !H) return;
    const dpr = window.devicePixelRatio || 1; if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const css = getComputedStyle(document.documentElement);
    g.fillStyle = css.getPropertyValue("--line"); g.fillRect(0, 0, W, H);
    // tick marks at -6, -12, -24 dB
    g.fillStyle = css.getPropertyValue("--grid"); [-6, -12, -24].forEach((d) => g.fillRect(0, H * (-d / 48), W, 1));
    const h = v * H; g.fillStyle = css.getPropertyValue("--ink"); g.fillRect(0, H - h, W, h);
    if (pk > 0.02) { g.fillStyle = pk > 0.97 ? css.getPropertyValue("--signal") : css.getPropertyValue("--muted"); g.fillRect(0, H - pk * H, W, 2); }
  }
  const level = (id, v, now) => { const hd = hold[id] || (hold[id] = { v: 0, t: 0 }); if (v >= hd.v || now - hd.t > 1200) { hd.v = v; hd.t = now; } return hd.v; };
  A.tickMixer = () => {
    if (A.ui.view !== "mix" || !A.song) return;
    const now = performance.now(); const playing = A.au.playing === "loop" || A.au.playing === "song";
    const st = A.au.playing === "song" ? A.au.songStats : A.au.stats; const f = A.pos();
    A.$$("#v-mix canvas[data-meter]").forEach((cv) => {
      const id = cv.dataset.meter; let v = 0;
      if (playing && f >= 0) {
        if (id === "__master") {
          const b = A.au.buf; if (b) { const L = b.getChannelData(0), R = b.getChannelData(1); const i0 = Math.floor(f * L.length); let m = 0;
            for (let i = i0; i < Math.min(L.length, i0 + 2205); i += 2) { const a = Math.max(Math.abs(L[i]), Math.abs(R[i])); if (a > m) m = a; }
            const db = A.gainToDb(m); v = A.clamp((db + 48) / 48, 0, 1); const o = $("#masterDb"); if (o) o.textContent = (db <= -59 ? "−∞" : db.toFixed(1)) + " dB"; }
        } else if (st && st.meters && st.meters[id]) {
          const arr = st.meters[id]; v = arr[Math.min(arr.length - 1, Math.floor(f * arr.length))] / 255;
          const p = A.song.parts.find((x) => x.id === id); if (p && (p.mute || (A.song.parts.some((x) => x.solo) && !p.solo))) v = 0;
        }
      }
      const pk = level(id, v, now); drawMeter(cv, v, pk);
    });
  };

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
    });
    root.addEventListener("click", (e) => {
      const b = e.target.closest("[data-mmute],[data-msolo]"); if (!b) return;
      const id = b.dataset.mmute || b.dataset.msolo; const p = A.song.parts.find((x) => x.id === id);
      A.edit(() => { if (b.dataset.mmute) p.mute = !p.mute; else p.solo = !p.solo; }); A.renderMixer();
    });
    root.addEventListener("dblclick", (e) => {   // double-click a fader to reset it to 0 dB
      const t = e.target.closest("[data-fader]"); if (!t) return; const p = A.song.parts.find((x) => x.id === t.dataset.fader);
      A.edit(() => { p.gain = 1; }); A.renderMixer();
    });
  };
})();
