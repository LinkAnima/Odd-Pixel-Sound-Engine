// Odd Pixel Sound Engine — Projects: new project, genre examples, your projects, import.
(() => {
  const A = App, $ = A.$, esc = A.esc;
  const exBufs = {}; let listening = null;

  A.renderProjects = () => {
    const keyLab = (k) => esc(A.NOTE[k.root % 12] + " " + k.mode.replace(/_/g, " "));
    $("#exCards").innerHTML = A.examples.map((x, i) =>
      '<article class="card ex"><span class="lab">' + esc(x.genre) + " · " + x.bpm + " BPM · " + keyLab(x.key) + "</span><h3>" + esc(x.name) + "</h3><p>" + esc(x.blurb) + '</p><div class="acts">' +
      '<button class="btn ink" data-listen="' + i + '">' + (listening === i ? (A.au.playing === "example" ? "Stop" : "Rendering…") : "Listen") + '</button><button class="btn" data-openex="' + i + '">Open as project</button></div></article>').join("") ||
      '<div class="empty">Examples load with the page.</div>';
    const list = Object.values(A.projects).sort((a, b) => (b.updated || 0) - (a.updated || 0));
    $("#projCards").innerHTML = list.length ? list.map((p) =>
      '<article class="card"><div style="display:flex;justify-content:space-between;gap:8px"><b style="font-size:20px">' + esc(p.name) + "</b>" + (A.song && A.song.id === p.id ? '<span class="lab">Open</span>' : "") +
      '</div><span class="lab">' + p.parts.length + " parts · " + p.bpm + " BPM · " + keyLab(p.key) + (p.updated ? " · " + A.ago(p.updated) : "") + "</span>" +
      '<div class="acts"><button class="btn ink" data-open="' + esc(p.id) + '">Open</button><button class="btn" data-dupp="' + esc(p.id) + '">Duplicate</button>' +
      (A.DESK ? '<button class="btn ghost" data-folder="' + esc(p.id) + '">Show folder</button>' : "") + '<button class="btn ghost" data-delp="' + esc(p.id) + '">Delete</button></div></article>').join("")
      : '<div class="empty">Projects you make show up here.</div>';
    $("#storeNote").textContent = A.DESK ? "Projects are folders in " + A.DESK.data_dir + "/projects, with autosaved history." : "Projects are kept in this browser, with autosaved history. Use Export › Save project file to keep a copy elsewhere.";
  };
  const persist = (p) => { A.projects[p.id] = p; if (A.DESK) A.api("api/project/save", { song: p }).catch((e) => A.toast(e.message)); else A.store.set("ops.projects", A.projects); };
  A.stopExample = () => { if (listening != null) { listening = null; if (A.au.playing === "example") A.stop(); } };

  A.bindProjects = () => {
    $("#newForm").addEventListener("submit", (e) => {
      e.preventDefault(); const name = $("#newName").value.trim() || "Untitled project"; A.stopExample();
      A.openSong(A.blankSong(name)); $("#newName").value = ""; A.go("studio");
      A.toast("New project, new seed. Try Ideas › Suggest a beat to get going.", 5000);
    });
    $("#importFile").addEventListener("change", async (e) => {
      const f = e.target.files[0]; e.target.value = ""; if (!f) return;
      if (/\.midi?$/i.test(f.name)) {   // a MIDI file on the projects page becomes a new project
        try { const m = A.parseMidi(await f.arrayBuffer()); const s = A.blankSong(f.name.replace(/\.midi?$/i, "")); s.parts = [];
          if (m.bpm) s.bpm = A.clamp(m.bpm, 40, 220); if (m.meter && A.METERS[m.meter]) s.meter = m.meter; const spb = A.METERS[s.meter || "4/4"][0];
          const probe = A.midiToParts(m, 16, spb); s.bars = [1, 2, 4, 8, 16].find((b) => b >= probe.neededBars) || 16;
          s.parts = A.midiToParts(m, s.bars, spb).parts; A.normalize(s); A.openSong(s); A.go("studio"); A.toast("Imported " + s.parts.length + " parts from " + f.name, 5000); }
        catch (err) { A.toast("Couldn't read that MIDI file: " + err.message); } return;
      }
      try { const s = JSON.parse(await f.text()); if (!s.parts || !s.bpm) throw new Error("not a project file");
        const media = s.media; delete s.media;  // recordings travel inside the project file
        if (A.projects[s.id]) s.id = A.uid(); s.updated = Date.now(); A.normalize(s);
        const n = media ? await A.unpackMedia(s, media) : 0;
        persist(s); A.renderProjects(); A.toast("Imported " + s.name + (n ? " with " + n + " recording" + (n === 1 ? "" : "s") : "")); }
      catch (err) { A.toast("Couldn't import: " + err.message); }
    });
    $("#v-projects").addEventListener("click", async (e) => {
      const b = e.target.closest("button"); if (!b) return;
      if (b.dataset.listen !== undefined) {
        const i = +b.dataset.listen;
        if (listening === i) { A.stopExample(); A.renderProjects(); return; }
        if (!A.engineReady) { A.toast("The engine is still loading. One moment."); return; }
        listening = i; A.renderProjects(); A.ctx().resume();
        try { if (!exBufs[i]) exBufs[i] = A.toBuffer(await A.call("render", A.examples[i], "loop"));
          if (listening === i) A.play("example", exBufs[i], true); }
        catch (err) { A.toast("Render failed: " + err.message.slice(0, 120)); listening = null; }
        A.renderProjects(); return;
      }
      if (b.dataset.openex !== undefined) { const x = A.clone(A.examples[+b.dataset.openex]); x.id = A.uid(); x.name += " (copy)"; delete x.blurb; delete x.genre; x.updated = Date.now();
        A.stopExample(); A.openSong(x); A.go("studio"); return; }
      if (b.dataset.open) { A.stopExample(); A.openSong(A.projects[b.dataset.open]); A.go("studio"); return; }
      if (b.dataset.dupp) { const x = A.clone(A.projects[b.dataset.dupp]); x.id = A.uid(); x.name += " (copy)"; x.seed = A.rseed(); x.updated = Date.now(); persist(x); A.renderProjects();
        A.toast("Duplicated with a new seed: the same notes will humanise and ghost differently."); return; }
      if (b.dataset.folder) { A.api("api/reveal", { id: b.dataset.folder }).catch((er) => A.toast(er.message)); return; }
      if (b.dataset.delp) {
        const p = A.projects[b.dataset.delp];
        if (!(await A.confirm("Delete project", "Delete “" + p.name + "”" + (A.DESK ? "? Its folder moves to the deleted folder inside the app's data folder." : " and its history from this browser? This can't be undone."), "Delete"))) return;
        delete A.projects[p.id];
        if (A.DESK) A.api("api/project/delete", { id: p.id }).catch((er) => A.toast(er.message)); else { A.store.set("ops.projects", A.projects); A.store.del("ops.hist." + p.id); }
        if (A.song && A.song.id === p.id) { A.stop(); A.song = null; A.emit("opened"); }
        A.renderProjects(); return;
      }
    });
    A.on("playstate", () => { if (A.au.playing !== "example" && listening != null && A.ui.view === "projects") { listening = null; A.renderProjects(); } });
  };
})();
