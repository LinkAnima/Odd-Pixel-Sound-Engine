// Odd Pixel Sound Engine — Sound effects: layered, seeded designs (laser, explosion, pickup, UI...) per project.
(() => {
  const A = App, $ = A.$, esc = A.esc;
  let selId = null; const bufs = {};
  const L = (type, extra) => Object.assign({ type, params: {}, start: 0, gain: 0.8, pitch: 0 }, extra || {});
  const RECIPES = {
    empty: ["Empty", () => []],
    laser: ["Laser shot", () => [L("laser"), L("zap", { gain: 0.5, params: { length: 0.08 } })]],
    explosion: ["Explosion", () => [L("impact", { gain: 0.9 }), L("noise_burst", { gain: 0.7, params: { length: 1.2, lo: 80, hi: 5000 } }), L("sub_drop", { gain: 0.8, params: { length: 1.2 } })]],
    pickup: ["Pickup", () => [L("tone", { voice: "bell", params: { midi: 79, length: 0.15 } }), L("tone", { voice: "bell", start: 70, params: { midi: 86, length: 0.3 } })]],
    powerup: ["Power-up", () => [L("sweep_up", { gain: 0.6, params: { length: 0.8 } }), L("tone", { voice: "arp_pluck", start: 600, params: { midi: 84, length: 0.4 } })]],
    hit: ["Hit / punch", () => [L("drum", { sound: "kick" }), L("noise_burst", { gain: 0.5, params: { length: 0.1, lo: 800, hi: 9000 } })]],
    whoosh: ["Whoosh", () => [L("whoosh")]],
    ui: ["UI click", () => [L("tone", { voice: "mallet", gain: 0.6, params: { midi: 84, length: 0.06 } })]],
  };
  const sx = () => A.song.sfx.find((s) => s.id === selId) || null;
  const sig = (s) => JSON.stringify([s, A.song.seed, A.song.key.root]);

  A.renderSfx = () => {
    const root = $("#v-sfx"); if (!A.song || !root.classList.contains("on")) return;
    if (!sx() && A.song.sfx[0]) selId = A.song.sfx[0].id;
    $("#sfxList").innerHTML = A.song.sfx.map((s) => '<div class="part' + (s.id === selId ? " sel" : "") + '" data-sfx="' + esc(s.id) + '" role="button" tabindex="0"><span class="nm"><span>' + esc(s.name) +
      "</span><small>" + s.layers.length + " layer" + (s.layers.length === 1 ? "" : "s") + '</small></span><button class="ms" data-sfxplay="' + esc(s.id) + '" aria-label="Play ' + esc(s.name) + '">▶</button></div>').join("") ||
      '<div class="empty" style="padding:16px">No sounds yet.</div>';
    const s = sx(); const ed = $("#sfxEd");
    if (!s) { ed.innerHTML = '<div class="empty">Pick a starting recipe on the left. Every sound is generated from this project&#39;s seed, so another project gets different results from the same recipe.</div>'; return; }
    const cat = A.cat ? A.cat.sfx_layers : [];
    let h = '<div class="ehead"><input type="text" id="sfxName" value="' + esc(s.name) + '" aria-label="Sound name" style="font-size:22px;max-width:360px">' +
      '<div class="tools"><button class="btn ink" data-sfxplay="' + esc(s.id) + '">' + (A.au.playing === "sfx:" + s.id ? "Stop" : "Play") + '</button>' +
      '<button class="btn" id="sfxVary" title="Same design, new random detail">New variation</button><button class="btn ghost" id="sfxDup">Duplicate</button><button class="btn ghost" id="sfxDel">Delete</button></div></div>';
    h += '<div class="render"><div class="wave"><canvas id="sfxWave"></canvas></div><div class="stats" id="sfxStats"></div></div>';
    h += '<div class="cards" style="grid-template-columns:repeat(auto-fill,minmax(300px,1fr))">' + s.layers.map((l, i) => {
      const spec = (cat.find((c) => c.id === l.type) || { params: {} }).params;
      let c = '<div class="card" style="padding:16px;gap:10px"><div style="display:flex;gap:8px;align-items:center"><select data-ltype="' + i + '" aria-label="Layer type" style="flex:1">' +
        cat.map((c2) => "<option value=" + c2.id + (c2.id === l.type ? " selected" : "") + ">" + esc(c2.label) + "</option>").join("") + '</select><button class="x" data-ldel="' + i + '" aria-label="Remove layer">✕</button></div>';
      if (l.type === "drum" && A.cat) c += '<select data-lsound="' + i + '" aria-label="Drum sound">' + A.cat.drums.map((d) => "<option value=" + d.id + (d.id === (l.sound || "kick") ? " selected" : "") + ">" + esc(d.label) + "</option>").join("") + "</select>";
      if (l.type === "tone" && A.cat) c += '<select data-lvoice="' + i + '" aria-label="Instrument">' + A.cat.voices.map((v) => "<option value=" + v.id + (v.id === (l.voice || "pluck") ? " selected" : "") + ">" + esc(v.label) + "</option>").join("") + "</select>";
      c += Object.entries(spec).map(([k, p]) => sl(p.label + (k === "midi" ? "" : ""), "p:" + k, i, (l.params || {})[k] ?? p.default, p.min, p.max, p.step, k === "midi" ? (v) => A.nn(+v) : null)).join("");
      c += sl("Start (ms)", "start", i, l.start || 0, 0, 2000, 5) + sl("Level", "gain", i, l.gain ?? 0.8, 0, 1.5, 0.01) + sl("Pitch (semitones)", "pitch", i, l.pitch || 0, -24, 24, 1);
      return c + "</div>";
    }).join("") + '<button class="btn dash" id="sfxAddLayer" style="min-height:120px">+ Add layer</button></div>';
    h += '<div class="card" style="padding:16px;gap:10px;max-width:520px"><span class="lab">Finish</span>' + sl("Reverb", "reverb", -1, s.reverb || 0, 0, 1, 0.01) + sl("Bitcrush", "crush", -1, s.crush || 0, 0, 1, 0.01) + sl("Stereo width", "width", -1, s.width ?? 0.3, 0, 1, 0.01) + "</div>";
    ed.innerHTML = h; draw();
  };
  function sl(label, key, i, v, min, max, step, fmt) {
    return '<label class="prm"><span class="t"><span>' + esc(label) + "</span><b>" + esc(fmt ? fmt(v) : (+v).toFixed(step >= 1 ? 0 : 2)) + '</b></span><input type="range" data-sk="' + key + '" data-li="' + i + '" min="' + min + '" max="' + max + '" step="' + step + '" value="' + v + '"' + (fmt ? ' data-note="1"' : "") + "></label>";
  }
  function draw() { const s = sx(); if (!s) return; const b = bufs[s.id]; const ok = b && b.sig === sig(s);
    A.drawWave($("#sfxWave"), ok ? b.buf : null, A.au.playing === "sfx:" + s.id ? A.pos() : -1);
    const st = $("#sfxStats"); if (st) st.innerHTML = '<div><span class="lab">Length</span><b>' + (ok ? b.stats.seconds.toFixed(2) + " s" : "–") + '</b></div><div><span class="lab">Variation</span><b>' + (s.variation || 0) + "</b></div>"; }
  A.drawSfx = draw;

  A.playSfx = async (id, force) => {
    if (!force && A.au.playing === "sfx:" + id) { A.stop(); A.renderSfx(); return; }
    if (!A.engineReady) { A.toast("The engine is still loading."); return; }
    const s = A.song.sfx.find((x) => x.id === id); if (!s) return; if (!s.layers.length) { A.toast("Add a layer first."); return; }
    let b = bufs[id];
    if (!b || b.sig !== sig(s)) {
      A.status("Rendering sound", true); const st = $("#sfxStats"); if (st && selId === id) st.innerHTML = '<div><span class="lab">Status</span><b>Rendering…</b></div>';
      try { const r = await A.call("render_sfx", A.renderSong(), id); b = bufs[id] = { sig: sig(s), buf: A.toBuffer(r), stats: r.stats }; A.status("Sound rendered"); }
      catch (e) { A.toast("Sound render failed: " + e.message.slice(0, 140)); A.status("Render failed"); return; }
    }
    A.play("sfx:" + id, b.buf, false); A.renderSfx();
  };
  const changed = () => { A.renderSfx(); clearTimeout(changed.t); changed.t = setTimeout(() => { const s = sx(); if (s && s.layers.length) A.playSfx(s.id, true); }, 250); };

  A.bindSfx = () => {
    const root = $("#v-sfx");
    $("#sfxRecipes").innerHTML = Object.entries(RECIPES).map(([k, [l]]) => '<button data-recipe="' + k + '">' + esc(l) + "</button>").join("");
    root.addEventListener("click", async (e) => {
      const t = e.target;
      const rc = t.closest("[data-recipe]"); if (rc) { $("#sfxRecipes").classList.remove("on"); const [label, make] = RECIPES[rc.dataset.recipe];
        const s = { id: A.uid(), name: rc.dataset.recipe === "empty" ? "Sound " + (A.song.sfx.length + 1) : label, layers: make(), reverb: rc.dataset.recipe === "explosion" ? 0.35 : 0.15, crush: 0, width: 0.3, variation: 0 };
        A.edit(() => { A.song.sfx.push(s); }, { render: false }); selId = s.id; A.renderSfx(); if (s.layers.length) A.playSfx(s.id, true); A.onboard("sfx"); return; }
      const pl = t.closest("[data-sfxplay]"); if (pl) { e.stopPropagation(); A.playSfx(pl.dataset.sfxplay); return; }
      const it = t.closest("[data-sfx]"); if (it) { selId = it.dataset.sfx; A.renderSfx(); return; }
      const s = sx(); if (!s) return;
      if (t.closest("#sfxVary")) { A.edit(() => { s.variation = (s.variation || 0) + 1; }, { render: false }); changed(); return; }
      if (t.closest("#sfxDup")) { const c = A.clone(s); c.id = A.uid(); c.name += " 2"; A.edit(() => { A.song.sfx.push(c); }, { render: false }); selId = c.id; A.renderSfx(); return; }
      if (t.closest("#sfxDel")) { if (await A.confirm("Delete sound", "Delete “" + s.name + "”? You can undo this.", "Delete")) { A.edit(() => { A.song.sfx = A.song.sfx.filter((x) => x !== s); }, { render: false }); selId = null; A.renderSfx(); } return; }
      if (t.closest("#sfxAddLayer")) { A.edit(() => { s.layers.push(L("noise_burst", { gain: 0.6 })); }, { render: false }); changed(); return; }
      const ld = t.closest("[data-ldel]"); if (ld) { A.edit(() => { s.layers.splice(+ld.dataset.ldel, 1); }, { render: false }); changed(); return; }
    });
    root.addEventListener("keydown", (e) => { const it = e.target.closest("[data-sfx]"); if (it && e.target === it && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); it.click(); } });
    root.addEventListener("input", (e) => { const t = e.target; if (!t.dataset.sk) return; const b = t.previousElementSibling.querySelector("b");
      b.textContent = t.dataset.note ? A.nn(+t.value) : (+t.value).toFixed(+t.step >= 1 ? 0 : 2); });
    root.addEventListener("change", (e) => {
      const t = e.target; const s = sx(); if (!s) return;
      if (t.id === "sfxName") { A.edit(() => { s.name = t.value.trim() || "Sound"; }, { render: false }); A.renderSfx(); return; }
      const i = +t.dataset.li;
      if (t.dataset.sk) { const k = t.dataset.sk, v = +t.value;
        A.edit(() => { if (i < 0) s[k] = v; else if (k.startsWith("p:")) { s.layers[i].params = s.layers[i].params || {}; s.layers[i].params[k.slice(2)] = v; } else s.layers[i][k] = v; }, { render: false }); changed(); return; }
      if (t.dataset.ltype) { A.edit(() => { const l = s.layers[+t.dataset.ltype]; l.type = t.value; l.params = {}; }, { render: false }); changed(); return; }
      if (t.dataset.lsound) { A.edit(() => { s.layers[+t.dataset.lsound].sound = t.value; }, { render: false }); changed(); return; }
      if (t.dataset.lvoice) { A.edit(() => { s.layers[+t.dataset.lvoice].voice = t.value; }, { render: false }); changed(); return; }
    });
  };
})();
