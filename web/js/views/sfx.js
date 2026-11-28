// Odd Pixel Sound Engine — Sound effects: layered, seeded designs (laser, explosion, pickup, UI...) per project.
(() => {
  const A = App, $ = A.$, esc = A.esc;
  let selId = null; const bufs = {};
  const SET_KEYS = ["set", "pitch_range", "vol_range"]; // export settings: changing them doesn't change the sound above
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
  const setSize = (s) => Math.max(1, Math.min(16, Math.round(+s.set || 1)));
  let lastVar = 0;
  // what the sound above depends on: the variation-set settings only shape the other export files
  const sig = (s) => JSON.stringify([s, A.song.seed, A.song.key.root], (k, v) => (SET_KEYS.includes(k) || k === "ucs" ? undefined : v));
  const sigVar = (s) => JSON.stringify([s, A.song.seed, A.song.key.root], (k, v) => (k === "ucs" ? undefined : v)); // the other files also depend on the ranges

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
      '<button class="btn" id="sfxVary" title="Same design, new random detail">New variation</button><button class="btn ghost" id="sfxDup">Duplicate</button><button class="btn ghost" id="sfxPreset" title="Keep this sound to reuse in any project">Save as preset</button><button class="btn ghost" id="sfxDel">Delete</button></div></div>';
    h += '<div class="render"><div class="wave' + (A.store.get("ops.sfxView", "wave") === "spectro" ? " tall" : "") + '"><canvas id="sfxWave" aria-label="' + (A.store.get("ops.sfxView", "wave") === "spectro" ? "Spectrogram" : "Waveform") + '"></canvas>' +
      '<div class="mt-seg sfxview" role="group" aria-label="Display"><button class="chip' + (A.store.get("ops.sfxView", "wave") === "wave" ? " on" : "") + '" data-sfxview="wave">WAVE</button><button class="chip' + (A.store.get("ops.sfxView", "wave") === "spectro" ? " on" : "") + '" data-sfxview="spectro">SPECTROGRAM</button></div></div><div class="stats" id="sfxStats"></div></div>';
    h += '<div class="cards" style="grid-template-columns:repeat(auto-fill,minmax(300px,1fr))">' + s.layers.map((l, i) => {
      const spec = (cat.find((c) => c.id === l.type) || { params: {} }).params;
      let c = '<div class="card" style="padding:16px;gap:10px"><div style="display:flex;gap:8px;align-items:center"><select data-ltype="' + i + '" aria-label="Layer type" style="flex:1">' +
        cat.map((c2) => "<option value=" + c2.id + (c2.id === l.type ? " selected" : "") + ">" + esc(c2.label) + "</option>").join("") + '</select><button class="x" data-ldel="' + i + '" aria-label="Remove layer">✕</button></div>';
      if (l.type === "sample") c += '<div style="display:flex;gap:8px;align-items:center;justify-content:space-between"><small style="color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' +
        (l.media ? esc(l.media_name || "Recording") + (l.media_seconds ? " · " + (+l.media_seconds).toFixed(1) + " s" : "") : "No file yet") +
        '</small><button class="btn ghost" data-lrep="' + i + '" style="flex:none">' + (l.media ? "Replace…" : "Choose file…") + "</button></div>";
      if (l.type === "drum" && A.cat) c += '<select data-lsound="' + i + '" aria-label="Drum sound">' + A.cat.drums.map((d) => "<option value=" + d.id + (d.id === (l.sound || "kick") ? " selected" : "") + ">" + esc(d.label) + "</option>").join("") + "</select>";
      if (l.type === "tone" && A.cat) c += '<select data-lvoice="' + i + '" aria-label="Instrument">' + A.cat.voices.map((v) => "<option value=" + v.id + (v.id === (l.voice || "pluck") ? " selected" : "") + ">" + esc(v.label) + "</option>").join("") + "</select>";
      c += Object.entries(spec).map(([k, p]) => sl(p.label, "p:" + k, i, (l.params || {})[k] ?? p.default, p.min, p.max, p.step, k === "midi" ? (v) => A.nn(+v) : k === "reverse" ? onoff : null)).join("");
      c += sl("Start (ms)", "start", i, l.start || 0, 0, 2000, 5) + sl("Level", "gain", i, l.gain ?? 0.8, 0, 1.5, 0.01) + sl("Pitch (semitones)", "pitch", i, l.pitch || 0, -24, 24, 1);
      return c + "</div>";
    }).join("") + '<div style="display:grid;gap:12px"><button class="btn dash" id="sfxAddLayer" style="min-height:54px">+ Add layer</button>' +
      '<button class="btn dash" id="sfxAddRec" style="min-height:54px" title="WAV, FLAC, OGG, MP3 or AIFF, up to 30 s">+ Add recording</button></div></div>';
    h += '<div style="display:flex;flex-wrap:wrap;gap:16px;align-items:flex-start">';
    h += '<div class="card" style="padding:16px;gap:10px;flex:1 1 300px;max-width:520px"><span class="lab">Finish</span>' + sl("Reverb", "reverb", -1, s.reverb || 0, 0, 1, 0.01) + sl("Bitcrush", "crush", -1, s.crush || 0, 0, 1, 0.01) + sl("Stereo width", "width", -1, s.width ?? 0.3, 0, 1, 0.01) + "</div>";
    const n = setSize(s);
    h += '<div class="card" style="padding:16px;gap:10px;flex:1 1 300px;max-width:520px"><span class="lab">Variation set</span>' +
      '<small style="color:var(--muted);line-height:1.45">Games play a random one each time, so repeated sounds (footsteps, hits) never sound copy-pasted. File 1 is the sound above.</small>' +
      sl("Files in export", "set", -1, n, 1, 16, 1) + sl("Pitch range (± semitones)", "pitch_range", -1, s.pitch_range || 0, 0, 3, 0.1) + sl("Volume range (dB quieter)", "vol_range", -1, s.vol_range || 0, 0, 6, 0.5) +
      '<button class="btn" id="sfxRandom"' + (n > 1 ? "" : " disabled") + '>Play a random variation</button><small id="sfxVarInfo" style="color:var(--muted)"></small></div>';
    h += ucsCard(s) + "</div>";
    ed.innerHTML = h; draw(); fillUcsList();
  };
  const onoff = (v) => (+v ? "On" : "Off");
  function sl(label, key, i, v, min, max, step, fmt) {
    return '<label class="prm"><span class="t"><span>' + esc(label) + "</span><b>" + esc(fmt ? fmt(v) : (+v).toFixed(step >= 1 ? 0 : 2)) + '</b></span><input type="range" data-sk="' + key + '" data-li="' + i + '" min="' + min + '" max="' + max + '" step="' + step + '" value="' + v + '"' + (fmt === onoff ? ' data-onoff="1"' : fmt ? ' data-note="1"' : "") + "></label>";
  }

  // ---------------------------------------------------------------- library info (UCS: the industry's sound-effect categories)
  let ucs = null, ucsLoading = null;
  const loadUcs = () => ucsLoading || (ucsLoading = fetch("ucs.json").then((r) => r.json()).then((d) => { ucs = d; A.renderSfx(); }).catch(() => {}));
  const ucsRow = (id) => (ucs ? ucs.rows.find((r) => r[0] === id) : null);
  const ucsSafe = (t) => String(t || "").replace(/[_\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim();
  function ucsCard(s) {
    loadUcs(); const u = s.ucs || {}, row = ucsRow(u.catid), lib = A.song.library || {};
    const fx = ucsSafe(u.fxname || s.name), n = setSize(s);
    const file = u.catid ? u.catid + "_" + fx + (n > 1 ? " 01" : "") + "_" + (ucsSafe(lib.creator) || "ODDP") + "_" + (ucsSafe(lib.name || A.song.name) || "Odd Pixel") + ".wav" : null;
    const inp = (k, label, ph) => '<label class="prm" style="gap:4px"><span class="t"><span>' + label + '</span></span><input type="text" data-ucs="' + k + '" value="' + esc(u[k] || "") + '" placeholder="' + esc(ph) + '"></label>';
    return '<div class="card" style="padding:16px;gap:10px;flex:1 1 300px;max-width:520px"><span class="lab">Library info (UCS)</span>' +
      '<small style="color:var(--muted);line-height:1.45">For sound libraries: the industry-standard category, embedded in every exported file. Turn on UCS names in Export to name files by it.</small>' +
      '<div style="display:flex;gap:8px;align-items:flex-end"><label class="prm" style="flex:1;gap:4px"><span class="t"><span>Category</span></span><input type="text" list="ucsList" data-ucs="catid" value="' + esc(u.catid || "") + '" placeholder="' + (ucs ? "Type to search, e.g. door, laser" : "Loading categories…") + '" autocomplete="off"></label>' +
      '<button class="btn" id="ucsSuggest" title="Pick a category from the sound\'s name">Suggest</button></div>' +
      (row ? '<small style="color:var(--muted)">' + esc(row[1] + " › " + row[2] + ": " + row[3]) + "</small>" : u.catid ? '<small style="color:var(--signal)">Not a UCS category</small>' : "") +
      inp("fxname", "FX name", s.name) + inp("description", "Description", "What it sounds like, how it was made") + inp("keywords", "Keywords", "door wood creak hinge") +
      (file ? '<small style="color:var(--muted);word-break:break-all">UCS file name: ' + esc(file) + "</small>" : "") + "</div>";
  }
  function fillUcsList() {
    if (!ucs || $("#ucsList")) return;
    const dl = document.createElement("datalist"); dl.id = "ucsList";
    dl.innerHTML = ucs.rows.map((r) => '<option value="' + esc(r[0]) + '" label="' + esc(r[1] + " › " + r[2]) + '"></option>').join("");
    document.body.appendChild(dl);
  }
  // best category for a sound, from the words in its name and layers
  function suggestUcs(s) {
    if (!ucs) return null;
    const words = (s.name + " " + s.layers.map((l) => l.type + " " + (l.sound || "") + " " + (l.voice || "") + " " + (l.media_name || "")).join(" "))
      .toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length > 2 && !["sound", "layer", "the", "and", "wav", "mp3", "flac", "ogg", "burst", "tone"].includes(w));
    let best = null;
    for (const r of ucs.rows) {
      const syn = (" " + r[4] + " ").toLowerCase(), sub = r[2].toLowerCase(), cat = r[1].toLowerCase(); let sc = 0;
      for (const w of words) { if (sub === w) sc += 5; if (syn.includes(" " + w + " ")) sc += 3; if (cat.includes(w)) sc += 1; }
      if (sc > 0 && (!best || sc > best[0])) best = [sc, r];
    }
    return best && best[1];
  }
  function setUcs(s, row) { A.edit(() => { s.ucs = Object.assign({}, s.ucs, row ? { catid: row[0], category: row[1], subcategory: row[2] } : { catid: "", category: "", subcategory: "" }); }, { render: false }); A.renderSfx(); }

  // ---------------------------------------------------------------- recordings
  // Opens the file picker; resolves with a decoded, stored recording ({ media, media_name, media_seconds }) or null.
  function pickRecording() {
    return new Promise((resolve) => {
      const inp = document.createElement("input"); inp.type = "file";
      inp.accept = "audio/*,.wav,.flac,.ogg,.oga,.mp3,.aif,.aiff,.m4a";
      inp.addEventListener("change", async () => {
        const f = inp.files && inp.files[0]; if (!f) { resolve(null); return; }
        A.status("Importing " + f.name, true);
        try {
          const d = await A.decodeRecording(f); const mid = await A.saveRecording(d.bytes);
          A.status("Recording imported"); if (d.trimmed) A.toast("Only the first 30 seconds of “" + f.name + "” are used.");
          resolve({ media: mid, media_name: f.name, media_seconds: Math.round(d.seconds * 100) / 100 });
        } catch (e) { A.toast("Import failed: " + String(e.message || e).slice(0, 160), 6000); A.status("Import failed"); resolve(null); }
      });
      inp.click();
    });
  }
  function draw() { const s = sx(); if (!s) return; const b = bufs[s.id]; const ok = b && b.sig === sig(s);
    (A.store.get("ops.sfxView", "wave") === "spectro" ? A.drawSpectro : A.drawWave)($("#sfxWave"), ok ? b.buf : null, A.au.playing === "sfx:" + s.id ? A.pos() : -1);
    const st = $("#sfxStats"); if (st) st.innerHTML = '<div><span class="lab">Length</span><b>' + (ok ? b.stats.seconds.toFixed(2) + " s" : "–") + '</b></div><div><span class="lab">Variation</span><b>' + (s.variation || 0) + "</b></div>"; }
  A.drawSfx = draw;

  A.playSfx = async (id, force) => {
    if (!force && A.au.playing === "sfx:" + id) { A.stop(); A.renderSfx(); return; }
    if (!A.engineReady) { A.toast("The engine is still loading."); return; }
    const s = A.song.sfx.find((x) => x.id === id); if (!s) return; if (!s.layers.length) { A.toast("Add a layer first."); return; }
    let b = bufs[id];
    if (!b || b.sig !== sig(s)) {
      A.status("Rendering sound", true); const st = $("#sfxStats"); if (st && selId === id) st.innerHTML = '<div><span class="lab">Status</span><b>Rendering…</b></div>';
      try { const song = A.renderSong(); await A.ensureMedia(song); const r = await A.call("render_sfx", song, id); b = bufs[id] = { sig: sig(s), buf: A.toBuffer(r), stats: r.stats }; A.status("Sound rendered"); }
      catch (e) { A.toast("Sound render failed: " + e.message.slice(0, 140)); A.status("Render failed"); return; }
    }
    A.au.sfxStats = b.stats; A.play("sfx:" + id, b.buf, false); A.renderSfx();
  };
  // another member of the variation set (index 1..n-1), never the one played just before
  async function playVariation() {
    const s = sx(); if (!s || !A.engineReady) return; const n = setSize(s); if (n < 2) return;
    let i = 1 + Math.floor(Math.random() * (n - 1)); if (n > 2 && i === lastVar) i = 1 + (i % (n - 1)); lastVar = i;
    const key = s.id + ":" + i; let b = bufs[key];
    if (!b || b.sig !== sigVar(s)) {
      A.status("Rendering variation", true);
      try { const song = A.renderSong(); await A.ensureMedia(song); const r = await A.call("render_sfx", song, s.id, i); b = bufs[key] = { sig: sigVar(s), buf: A.toBuffer(r), stats: r.stats }; A.status("Variation rendered"); }
      catch (e) { A.toast("Render failed: " + e.message.slice(0, 140)); A.status("Render failed"); return; }
    }
    A.au.sfxStats = b.stats; A.play("sfx:" + key, b.buf, false);
    const st = typeof b.stats === "string" ? JSON.parse(b.stats) : b.stats, info = $("#sfxVarInfo");
    if (info) info.textContent = "File " + (i + 1) + " of " + n + " · " + (st.pitch >= 0 ? "+" : "") + st.pitch + " semitones · " + st.gain_db + " dB";
  }
  const changed = () => { A.renderSfx(); clearTimeout(changed.t); changed.t = setTimeout(() => { const s = sx(); if (s && s.layers.length) A.playSfx(s.id, true); }, 250); };

  A.bindSfx = () => {
    const root = $("#v-sfx");
    $("#sfxRecipes").innerHTML = Object.entries(RECIPES).map(([k, [l]]) => '<button data-recipe="' + k + '">' + esc(l) + "</button>").join("") + '<button data-sfxpreset>From your presets…</button>';
    root.addEventListener("click", async (e) => {
      const t = e.target;
      const rc = t.closest("[data-recipe]"); if (rc) { $("#sfxRecipes").classList.remove("on"); const [label, make] = RECIPES[rc.dataset.recipe];
        const s = { id: A.uid(), name: rc.dataset.recipe === "empty" ? "Sound " + (A.song.sfx.length + 1) : label, layers: make(), reverb: rc.dataset.recipe === "explosion" ? 0.35 : 0.15, crush: 0, width: 0.3, variation: 0 };
        A.edit(() => { A.song.sfx.push(s); }, { render: false }); selId = s.id; A.renderSfx(); if (s.layers.length) A.playSfx(s.id, true); A.onboard("sfx"); return; }
      const sv = t.closest("[data-sfxview]"); if (sv) { A.store.set("ops.sfxView", sv.dataset.sfxview); A.renderSfx(); return; }
      if (t.closest("[data-sfxpreset]")) { $("#sfxRecipes").classList.remove("on"); const ns = await A.useSfxPreset(); if (ns) { selId = ns.id; A.renderSfx(); if (ns.layers.length) A.playSfx(ns.id, true); } return; }
      const pl = t.closest("[data-sfxplay]"); if (pl) { e.stopPropagation(); A.playSfx(pl.dataset.sfxplay); return; }
      const it = t.closest("[data-sfx]"); if (it) { selId = it.dataset.sfx; A.renderSfx(); return; }
      const s = sx(); if (!s) return;
      if (t.closest("#sfxRandom")) { playVariation(); return; }
      if (t.closest("#ucsSuggest")) { const r = suggestUcs(s); if (r) { setUcs(s, r); A.toast("Suggested " + r[0] + " (" + r[1] + " › " + r[2] + "). Change it if it's not right."); } else A.toast("No match from the name: type a word like “door” in Category."); return; }
      if (t.closest("#sfxVary")) { A.edit(() => { s.variation = (s.variation || 0) + 1; }, { render: false }); changed(); return; }
      if (t.closest("#sfxPreset")) { A.saveSfxPreset(s); return; }
      if (t.closest("#sfxDup")) { const c = A.clone(s); c.id = A.uid(); c.name += " 2"; A.edit(() => { A.song.sfx.push(c); }, { render: false }); selId = c.id; A.renderSfx(); return; }
      if (t.closest("#sfxDel")) { if (await A.confirm("Delete sound", "Delete “" + s.name + "”? You can undo this.", "Delete")) { A.edit(() => { A.song.sfx = A.song.sfx.filter((x) => x !== s); }, { render: false }); selId = null; A.renderSfx(); } return; }
      if (t.closest("#sfxAddRec")) { const r = await pickRecording(); if (!r) return;
        A.edit(() => { s.layers.push(L("sample", Object.assign({ gain: 0.8 }, r))); }, { render: false }); changed(); return; }
      const rp = t.closest("[data-lrep]"); if (rp) { const i = +rp.dataset.lrep, r = await pickRecording(); if (!r) return;
        A.edit(() => { Object.assign(s.layers[i], r); }, { render: false }); changed(); return; }
      if (t.closest("#sfxAddLayer")) { A.edit(() => { s.layers.push(L("noise_burst", { gain: 0.6 })); }, { render: false }); changed(); return; }
      const ld = t.closest("[data-ldel]"); if (ld) { A.edit(() => { s.layers.splice(+ld.dataset.ldel, 1); }, { render: false }); changed(); return; }
    });
    root.addEventListener("keydown", (e) => { const it = e.target.closest("[data-sfx]"); if (it && e.target === it && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); it.click(); } });
    root.addEventListener("input", (e) => { const t = e.target; if (!t.dataset.sk) return; const b = t.previousElementSibling.querySelector("b");
      b.textContent = t.dataset.onoff ? onoff(t.value) : t.dataset.note ? A.nn(+t.value) : (+t.value).toFixed(+t.step >= 1 ? 0 : 2); });
    root.addEventListener("change", async (e) => {
      const t = e.target; const s = sx(); if (!s) return;
      if (t.dataset.ucs) { const k = t.dataset.ucs, v = t.value.trim();
        if (k === "catid") { const row = ucsRow(v) || (ucs && ucs.rows.find((r) => r[0].toLowerCase() === v.toLowerCase()));
          if (v && !row) { A.toast("“" + v + "” isn't a UCS category: pick one from the list."); }
          setUcs(s, row || null); return; }
        A.edit(() => { s.ucs = Object.assign({}, s.ucs, { [k]: v }); }, { render: false }); A.renderSfx(); return; }
      if (t.id === "sfxName") { A.edit(() => { s.name = t.value.trim() || "Sound"; }, { render: false }); A.renderSfx(); return; }
      const i = +t.dataset.li;
      if (t.dataset.sk) { const k = t.dataset.sk, v = +t.value;
        A.edit(() => { if (i < 0) s[k] = v; else if (k.startsWith("p:")) { s.layers[i].params = s.layers[i].params || {}; s.layers[i].params[k.slice(2)] = v; } else s.layers[i][k] = v; }, { render: false });
        if (i < 0 && SET_KEYS.includes(k)) { A.renderSfx(); return; } changed(); return; }
      if (t.dataset.ltype) { const i = +t.dataset.ltype, l = s.layers[i];
        if (t.value === "sample" && !l.media) { const r = await pickRecording(); if (!r) { A.renderSfx(); return; }
          A.edit(() => { l.type = "sample"; l.params = {}; Object.assign(l, r); }, { render: false }); changed(); return; }
        A.edit(() => { l.type = t.value; l.params = {}; }, { render: false }); changed(); return; }
      if (t.dataset.lsound) { A.edit(() => { s.layers[+t.dataset.lsound].sound = t.value; }, { render: false }); changed(); return; }
      if (t.dataset.lvoice) { A.edit(() => { s.layers[+t.dataset.lvoice].voice = t.value; }, { render: false }); changed(); return; }
    });
  };
})();
