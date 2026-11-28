// Odd Pixel Sound Engine — app shell: routing, header and transport, shortcuts, playheads, boot.
(() => {
  const A = App, $ = A.$;
  const VIEWS = ["projects", "studio", "song", "mix", "cues", "sfx", "export"];
  const RENDER = { projects: () => A.renderProjects(), studio: () => A.renderStudio(), song: () => A.renderSongView(), mix: () => A.renderMixer(),
    cues: () => A.renderCues(), sfx: () => A.renderSfx(), export: () => A.renderExport() };

  // ---------------------------------------------------------------- routing
  A.go = (v) => { if (location.hash === "#" + v) route(); else location.hash = v; };
  function route() {
    let v = (location.hash || "#projects").slice(1); if (!VIEWS.includes(v)) v = "projects";
    if (v !== "projects" && !A.song) v = "projects";
    if (A.ui.view === "projects" && v !== "projects") A.stopExample();
    A.ui.view = v;
    VIEWS.forEach((x) => { $("#v-" + x).classList.toggle("on", x === v); });
    A.$$("nav.tabs a").forEach((a) => { if (a.dataset.view === v) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); a.classList.toggle("dis", a.dataset.view !== "projects" && !A.song); });
    renderHeader(); RENDER[v](); A.renderGuide();
  }
  window.addEventListener("hashchange", route);
  A.renderView = () => { renderHeader(); RENDER[A.ui.view](); };

  // ---------------------------------------------------------------- header
  const setVal = (el, v) => { if (document.activeElement !== el) el.value = v; };
  function renderHeader() {
    const has = !!A.song;
    $("#projBox").style.display = has ? "" : "none"; $("#transport").style.display = has ? "" : "none";
    if (!has) return;
    setVal($("#projName"), A.song.name); setVal($("#bpm"), A.song.bpm); setVal($("#keyRoot"), A.song.key.root % 12); setVal($("#bars"), A.song.bars); setVal($("#meter"), A.meter());
    setVal($("#swing"), A.song.swing || 0); $("#swingLab").textContent = "Swing " + Math.round((A.song.swing || 0) * 100) + "%";
    if (A.cat) { if ($("#keyMode").options.length !== A.cat.modes.length) $("#keyMode").innerHTML = A.cat.modes.map((m) => "<option value=" + m + ">" + m.replace(/_/g, " ") + "</option>").join(""); setVal($("#keyMode"), A.song.key.mode); }
    $("#seedBtn").textContent = "SEED " + String(A.song.seed).slice(-4);
    const p = A.au.playing; const on = !!p && p !== "example";
    $("#playBtn").setAttribute("aria-label", on ? "Stop" : "Play"); $("#playIco").innerHTML = on ? '<rect x="3" y="3" width="10" height="10" fill="currentColor"/>' : '<path d="M4 2 L14 8 L4 14 Z" fill="currentColor"/>';
    // while playing: what is playing; when stopped: what Space would play here
    const kind = on ? (p === "song" ? "song" : p === "loop" ? "loop" : p.startsWith("cue:") ? "cue" : "sound") : (A.ui.view === "song" ? "song" : A.ui.view === "sfx" ? "sound" : A.cue() && A.ui.view === "studio" ? "cue" : "loop");
    $("#playWhat").textContent = kind;
    // MIDI turns the keyboard on and off; REC (shown while MIDI is on) records into the selected part
    const m = A.midiIn; $("#midiBtn").textContent = m.on ? "MIDI ON" : "MIDI"; $("#midiBtn").classList.toggle("on", m.on); $("#midiBtn").setAttribute("aria-pressed", String(m.on));
    $("#midiBtn").title = m.on ? "MIDI keyboard on: click to turn it off" : "Use a MIDI keyboard";
    const rb = $("#recBtn"); rb.hidden = !m.on; rb.textContent = m.rec ? "● REC" : "REC"; rb.classList.toggle("rec", m.rec); rb.setAttribute("aria-pressed", String(m.rec));
    rb.title = m.rec ? "Recording into the selected part while the loop plays. Click to stop recording." : "Record from the MIDI keyboard into the selected part";
  }
  function fillRoots() { $("#keyRoot").innerHTML = A.NOTE.map((n, i) => "<option value=" + i + ">" + n + "</option>").join(""); }

  function bindHeader() {
    $("#projName").addEventListener("change", (e) => { A.edit((s) => { s.name = e.target.value.trim() || "Untitled project"; }, { render: false }); });
    $("#bpm").addEventListener("change", (e) => { const v = A.clamp(Math.round(+e.target.value || 120), 40, 220); A.edit((s) => { s.bpm = v; }); renderHeader(); });
    $("#keyRoot").addEventListener("change", (e) => {
      const r = +e.target.value; A.edit((s) => { const d = ((r - (s.key.root % 12)) + 18) % 12 - 6; s.key.root += d;
        // move every note with the key, so the music stays the same, just transposed
        const shift = (c) => { (c.notes || []).forEach((n) => { n[2] += d; }); };
        s.parts.forEach((p) => { shift(p); if (p.alt) shift(p.alt); }); s.cues.forEach((c) => c.parts.forEach(shift)); });
      A.ui.lowOct = {}; A.renderView();
    });
    $("#keyMode").addEventListener("change", (e) => { A.edit((s) => { s.key.mode = e.target.value; }); A.renderView(); });
    $("#bars").addEventListener("change", (e) => { A.setBars(+e.target.value); A.renderView(); });
    $("#meter").addEventListener("change", (e) => { A.setMeter(e.target.value); A.renderView(); });
    $("#swing").addEventListener("input", (e) => { $("#swingLab").textContent = "Swing " + Math.round(+e.target.value * 100) + "%"; });
    $("#swing").addEventListener("change", (e) => { A.edit((s) => { s.swing = +e.target.value; }); });
    $("#seedBtn").addEventListener("click", () => { A.edit((s) => { s.seed = A.rseed(); }); renderHeader(); A.toast("New seed: humanising, ghost notes, chops, reverb and sound effects all re-roll. Undo to go back."); });
    $("#playBtn").addEventListener("click", () => A.playContext());
    $("#undoBtn").addEventListener("click", () => A.undo()); $("#redoBtn").addEventListener("click", () => A.redo());
    $("#histBtn").addEventListener("click", () => A.showHistory());
    $("#helpMenu").addEventListener("click", (e) => { const b = e.target.closest("[data-help]"); if (!b) return; $("#helpPop").classList.remove("on");
      ({ keys: A.showShortcuts, history: A.showHistory, diag: A.showDiagnostics, guide: () => { const o = A.store.get("ops.onboard", {}); delete o.dismissed; delete o.collapsed; A.store.set("ops.onboard", o); A.renderGuide(); } })[b.dataset.help](); });
    $("#midiBtn").addEventListener("click", async () => {
      if (!A.midiIn.on) await A.enableMidi(); else { A.disableMidi(); A.toast("MIDI keyboard off."); }
      renderHeader();
    });
    $("#recBtn").addEventListener("click", async () => {
      if (A.midiIn.on) { A.midiIn.rec = !A.midiIn.rec; A.midiIn.held = {};
        if (A.midiIn.rec) { const p = A.part(); A.toast(p && (p.kind === "notes" || p.kind === "line") ? "Recording into “" + p.name + "” while the loop plays" + (A.au.playing === "loop" ? "" : ", after a one-bar count-in") + ". Each take adds notes; undo removes them." : "Select an instrument or bass-line part to record into.", 5000);
          if (A.au.playing !== "loop") { if (A.ui.view === "studio" && !A.cue()) { A.stop(); A.countIn(); } else A.playContext(); } } }
      renderHeader();
    });
  }

  // ---------------------------------------------------------------- play / stop for whatever is on screen
  A.playContext = async () => {
    if (!A.song) return; A.ctx().resume();
    const p = A.au.playing;
    if (p && p !== "example") { A.stop(); renderHeader(); A.emit("playstate"); return; }
    if (A.ui.view === "song") { await A.songPlay(); renderHeader(); return; }
    if (A.ui.view === "sfx") { const s = A.$("#sfxList .part.sel"); if (s) A.playSfx(s.dataset.sfx); return; }
    if (A.ui.view === "cues") { A.toast("Press Play on a cue, or Edit notes to work on one."); return; }
    if (!A.engineReady) { A.toast("The engine is still loading."); return; }
    const cue = A.ui.view === "studio" ? A.cue() : null;
    if (!cue && A.ui.ctx !== "loop") { A.ui.ctx = "loop"; A.scheduleRender(0); }
    if (A.renderBusy() || (cue ? A.au.cueFor !== cue.id : !A.au.loopBuf)) { A.status("Rendering", true); if (!A.renderBusy()) A.renderNow(); await A.whenRendered(); }
    if (cue) { if (A.au.cueFor === cue.id && A.au.cueBuf) A.play("cue:" + cue.id, A.au.cueBuf, false); }
    else if (A.au.loopBuf) { A.play("loop", A.au.loopBuf, true); A.onboard("play"); }
    renderHeader();
  };
  A.on("playstate", () => { renderHeader(); if (A.ui.view === "cues") A.renderCues(); if (A.ui.view === "sfx") A.renderSfx(); if (A.ui.view === "song") A.drawSongWave(); });

  // ---------------------------------------------------------------- keyboard
  function onKey(e) {
    if (A._modalOpen) return;
    const k = e.key, mod = e.ctrlKey || e.metaKey;
    if (A.isTyping()) { if (k === "Escape") document.activeElement.blur(); return; }
    if (mod && k.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? A.redo() : A.undo(); A.renderView(); return; }
    if (mod && k.toLowerCase() === "y") { e.preventDefault(); A.redo(); A.renderView(); return; }
    if (k === " " && !mod) { if (e.target.closest && e.target.closest(".lanebox")) return; e.preventDefault(); A.playContext(); return; }
    if (k === "?") { e.preventDefault(); A.showShortcuts(); return; }
    if ((k === "k" || k === "K") && !mod && !e.altKey) { e.preventDefault(); A.toggleClick(); return; }
    if ((k === "r" || k === "R") && !mod && !e.altKey && A.toggleRef && A.toggleRef()) { e.preventDefault(); return; }
    if (!mod && !e.altKey && /^[1-7]$/.test(k)) { const v = VIEWS[+k - 1]; if (v === "projects" || A.song) { e.preventDefault(); A.go(v); } return; }
    if (A.ui.view === "studio" && A.studioKey(e)) e.preventDefault();
  }

  // ---------------------------------------------------------------- playheads and meters, every frame
  let lastStep = -1;
  function frame() {
    requestAnimationFrame(frame);
    const v = A.ui.view, f = A.pos(), p = A.au.playing;
    if (v === "studio" && A.song) {
      const part = A.part(); const looping = p === "loop" && !A.cue(); const cueing = A.cue() && p === "cue:" + A.ui.ctx;
      if (looping || cueing) {
        const spb = A.spb(), steps = A.ctxBars() * spb; const st = f * steps;
        const vb = part && part.kind === "drums" ? 1 : Math.min(A.ui.zoom, A.ctxBars()); const a = A.ui.page * vb * spb, w = vb * spb;
        const ph = $("#ph"); if (ph) { const inView = st >= a && st < a + w; ph.style.display = inView ? "block" : "none"; if (inView) ph.style.left = ((st - a) / w * 100) + "%"; }
        const s = Math.floor(st);
        if (s !== lastStep) { lastStep = s; A.$$("#dgrid .cell.now").forEach((c) => c.classList.remove("now"));
          const odd = $("#odd"); const local = s - a;
          if (local >= 0 && local < spb) { A.$$('#dgrid .cell[data-s="' + local + '"]').forEach((c) => c.classList.add("now")); if (odd) { odd.style.display = "block"; odd.style.gridColumn = String(local + 2); } }
          else if (odd) odd.style.display = "none"; }
        A.drawWave($("#loopWave"), A.au.buf, f);
        if (looping) A.$$("#insp [data-gr]").forEach((e) => { e.style.width = (A.grLevel(A.au.stats, e.dataset.gr, f) * 100).toFixed(1) + "%"; });
        if (looping) A.$$("#partList [data-pm]").forEach((e) => { const v = (A.refSide && A.refSide() === "B" ? null : A.partLevel(A.au.stats, e.dataset.pm, f)) || [0, 0], m = Math.max(v[0], v[1]);
          e.style.width = (m * 100).toFixed(1) + "%"; e.classList.toggle("hot", m > 54 / 60); });
      } else if (lastStep !== -1) { lastStep = -1; const ph = $("#ph"); if (ph) ph.style.display = "none"; A.$$("#dgrid .cell.now").forEach((c) => c.classList.remove("now")); const odd = $("#odd"); if (odd) odd.style.display = "none";
        A.drawWave($("#loopWave"), A.cue() ? (A.au.cueFor === A.ui.ctx ? A.au.cueBuf : null) : A.au.loopBuf, -1);
        A.$$("#partList [data-pm]").forEach((e) => { e.style.width = "0"; }); }
    }
    if (v === "song" && p === "song") A.drawSongWave();
    if (v === "cues" && p && p.startsWith("cue:")) { const id = p.slice(4); A.drawWave(A.$('[data-cwave="' + id + '"]'), A.au.buf, f); }
    if (v === "sfx" && p && p.startsWith("sfx:")) A.drawSfx();
    A.tickMixer();
  }

  // ---------------------------------------------------------------- boot
  async function boot() {
    // the desktop app always serves the page from this computer; anywhere else there is no desktop API to ask
    const local = /^(127\.0\.0\.1|localhost|\[::1\])$/.test(location.hostname);
    if (local) try { const r = await fetch("api/env"); if (r.ok) { const env = await r.json(); if (env && env.desktop) A.DESK = env; } } catch (e) {}
    let current = null;
    if (A.DESK) {
      document.documentElement.dataset.desk = "1";
      try { const list = await A.api("api/projects"); A.projects = {}; list.forEach((p) => { A.projects[p.id] = A.normalize(p); }); } catch (e) { A.projects = {}; A.toast("Couldn't read the projects folder: " + e.message, 6000); }
      const last = Object.values(A.projects).sort((a, b) => (b.updated || 0) - (a.updated || 0))[0]; current = last ? last.id : null;
    } else {
      A.projects = A.store.get("ops.projects", {}); Object.values(A.projects).forEach(A.normalize); current = A.store.get("ops.current", null);
    }
    fillRoots(); bindHeader();
    A.bindProjects(); A.bindStudio(); A.bindSong(); A.bindMixer(); A.bindCues(); A.bindSfx(); A.bindExport(); A.bindHelp(); A.bindMeters(); A.bindEq(); A.bindReference(); A.bindMetronome();
    document.addEventListener("keydown", onKey);
    document.addEventListener("click", (e) => {
      const mb = e.target.closest("[data-menu]");
      if (mb) { const pop = $("#" + mb.dataset.menu); A.$$(".pop.on").forEach((x) => { if (x !== pop) x.classList.remove("on"); }); pop.classList.toggle("on"); return; }
      if (!e.target.closest(".menu")) A.$$(".pop.on").forEach((x) => x.classList.remove("on"));
    }, true);
    A.on("changed", (o) => { renderHeader(); if (o && o.history) RENDER[A.ui.view](); });
    A.on("opened", () => { A.ui.lowOct = {}; route(); });
    A.on("engineReady", () => { A.renderView(); A.scheduleRender(0); });

    fetch("examples.json").then((r) => r.json()).then((x) => { A.examples = x; if (A.ui.view === "projects") A.renderProjects(); }).catch(() => A.logError("examples.json failed to load"));
    if (current && A.projects[current]) { A.song = A.projects[current]; A.ui.part = A.song.parts[0] ? A.song.parts[0].id : null; A.snapshot(true); }
    route(); A.startEngine(); requestAnimationFrame(frame);
    window.addEventListener("resize", () => { if (A.ui.view === "studio") A.renderStudio(); });
    window.addEventListener("pagehide", () => { if (A.DESK && A.song && navigator.sendBeacon) navigator.sendBeacon("api/project/save", new Blob([JSON.stringify({ song: A.song })], { type: "application/json" })); });
  }
  boot();
})();
