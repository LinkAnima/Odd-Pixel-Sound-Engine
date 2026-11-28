// Odd Pixel Sound Engine — help: keyboard shortcuts, version history, diagnostics, and the getting-started checklist.
(() => {
  const A = App, $ = A.$, esc = A.esc;
  const KEYS = [
    ["Everywhere", [["Space", "Play / stop"], ["Ctrl Z", "Undo"], ["Ctrl Shift Z  ·  Ctrl Y", "Redo"], ["1 – 7", "Projects, Loop, Song, Mix, Cues, SFX, Export"], ["K", "Metronome on / off"], ["R", "Reference track: switch between your mix (A) and the reference (B)"], ["?", "This sheet"]]],
    ["Piano roll", [["Click", "Add a note (and hear it)"], ["Drag a note", "Move it"], ["Drag its right edge", "Change its length"], ["Drag on empty space", "Select a box of notes"],
      ["Shift / Ctrl click", "Add to the selection"], ["Ctrl A", "Select every note"], ["Ctrl C · X · V", "Copy, cut, paste (at the start of the view)"], ["Ctrl D", "Duplicate the selection after itself"],
      ["Delete", "Delete the selection"], ["← →", "Nudge (Shift: a whole bar)"], ["↑ ↓", "Up / down the scale (Shift: an octave)"], ["Alt click", "Slide on / off (bass lines)"], ["Esc", "Clear the selection"]]],
    ["Drums", [["Click a step", "Soft › accent › off"], ["Drag across steps", "Paint"]]],
    ["Automation lanes", [["Click", "Add a point"], ["Drag", "Move it"], ["Double-click", "Remove it"], ["↑ ↓ · Delete", "Change or remove the selected point"]]],
    ["Mixer", [["Double-click a fader", "Back to 0 dB"]]],
    ["EQ", [["Drag a numbered point", "Frequency (left / right) and gain (up / down)"], ["Scroll on the graph", "Width (Q) of the selected band"], ["Double-click the graph", "Add a bell band there"],
      ["← → (Shift: finer)", "Move the selected band"], ["↑ ↓", "Its gain"], ["+ −", "Its width (Q)"], ["1 – 6", "Pick a band"]]],
  ];
  A.showShortcuts = () => A.modal("Keyboard shortcuts", '<div class="keys2">' + KEYS.map(([g, rows]) => '<section><span class="lab">' + g + "</span>" +
    rows.map(([k, d]) => '<div><kbd>' + esc(k) + "</kbd><span>" + esc(d) + "</span></div>").join("") + "</section>").join("") + '</div><p class="lab" style="margin:14px 0 0">On a Mac, Ctrl is Cmd.</p>');

  A.showHistory = async () => {
    if (!A.song) return; A.snapshot(true);
    let list = []; try { list = await A.history(); } catch (e) { A.toast("Couldn't read the history: " + e.message); return; }
    const body = list.length ? '<p style="margin:0 0 12px;color:var(--muted)">A snapshot is kept every few minutes while you work (the last 25' + (A.DESK ? ", in the project's history folder" : " in this browser") + "). Restoring is undoable.</p>" +
      '<div class="hist">' + list.map((h, i) => '<div class="hrow"><span><b>' + esc(A.ago(h.t)) + "</b><small>" + h.song.parts.length + " parts · " + h.song.bpm + " BPM · " + (h.song.song.sections || []).length + " sections" + (i === 0 ? " · latest" : "") +
        '</small></span><button class="btn" data-hrestore="' + i + '">Restore</button></div>').join("") + "</div>"
      : '<p style="margin:0">No snapshots yet. They are taken every few minutes while you edit.</p>';
    const p = A.modal("Version history · " + A.song.name, body, [{ label: "Close", value: null }]);
    $("#modalBody").onclick = (e) => { const b = e.target.closest("[data-hrestore]"); if (!b) return; A.restore(list[+b.dataset.hrestore].song); $("#modalClose").click(); };
    await p; $("#modalBody").onclick = null;
  };

  A.showDiagnostics = () => {
    const st = A.au.stats || {}; const lines = [
      "Odd Pixel Sound Engine " + (A.DESK ? "desktop " + A.DESK.version + " (native engine)" : "web (Pyodide in the browser)"),
      "Engine: " + (A.engineReady ? "ready" : "not ready") + (A.cat ? " · catalog v" + A.cat.version : "") + (A.engineError ? " · " + A.engineError : ""),
      "Render cache: " + (st.cache ? st.cache.hits + " hits / " + st.cache.misses + " misses" : "–") + " · last render " + (st.render_ms != null ? st.render_ms + " ms" : "–"),
      "Browser: " + navigator.userAgent, "MIDI: " + (A.midiSupported() ? (A.midiIn.on ? "on" : "available") : "not supported"),
      A.DESK ? "Log file: " + A.DESK.log : "Storage: " + (() => { try { return Math.round(JSON.stringify(localStorage).length / 1024) + " KB used"; } catch (e) { return "unavailable"; } })(),
      "", "Recent errors:", ...(A.errors.length ? A.errors.slice(-30) : ["(none)"])];
    const text = lines.join("\n");
    const btns = [{ label: "Copy", value: "copy" }]; if (A.DESK) btns.push({ label: "Open log folder", value: "logs" }); btns.push({ label: "Close", value: null, cls: "ink" });
    A.modal("Diagnostics", '<p style="margin:0 0 10px;color:var(--muted)">If something goes wrong, copy this and include it when you report it.</p><textarea id="diagText" readonly rows="14" style="width:100%;font:12px/1.5 \'JetBrains Mono\',monospace;padding:10px">' + esc(text) + "</textarea>", btns)
      .then(async (v) => {
        if (v === "logs") A.api("api/reveal", { logs: true }).catch((e) => A.toast(e.message));
        if (v === "copy") { try { await navigator.clipboard.writeText(text); A.toast("Copied"); } catch (e) { A.toast("Copy isn't allowed here: select the text and copy it."); A.showDiagnostics(); setTimeout(() => $("#diagText").select(), 50); } }
      });
  };

  // ---------------------------------------------------------------- getting started (shown until done or dismissed)
  const STEPS = [["open", "Start a project, or open an example"], ["notes", "Add notes, or press Ideas for a suggestion"], ["play", "Press Space to hear the loop"],
    ["song", "Arrange it in the Song tab"], ["export", "Export it for your game"]];
  A.renderGuide = () => {
    const el = $("#guide"); const o = A.store.get("ops.onboard", {}); const done = STEPS.filter(([k]) => o[k]).length;
    if (o.dismissed || done === STEPS.length) { el.hidden = true; document.body.classList.remove("guided"); return; }
    // open by default only on the Projects page; elsewhere a small chip, so it never sits over the work
    el.hidden = false; document.body.classList.add("guided"); const open = o.collapsed === undefined ? A.ui.view === "projects" && window.innerWidth > 900 : !o.collapsed;
    el.classList.toggle("min", !open);
    el.innerHTML = '<button class="ghead" id="guideToggle" aria-expanded="' + open + '"><span class="lab">Getting started · ' + done + "/" + STEPS.length + '</span><span aria-hidden="true">' + (open ? "–" : "+") + "</span></button>" +
      (open ? '<ol>' + STEPS.map(([k, t]) => '<li class="' + (o[k] ? "done" : "") + '"><i aria-hidden="true"></i>' + esc(t) + (o[k] ? '<span class="sr"> (done)</span>' : "") + "</li>").join("") +
        '</ol><div class="gfoot"><button class="btn ghost" id="guideKeys">Shortcuts</button><button class="btn ghost" id="guideHide">Hide this</button></div>' : "");
  };
  A.on("onboard", () => A.renderGuide());
  const el = () => $("#guide");
  A.bindHelp = () => {
    $("#guide").addEventListener("click", (e) => {
      const o = A.store.get("ops.onboard", {});
      if (e.target.closest("#guideToggle")) { const wasOpen = !el().classList.contains("min"); o.collapsed = wasOpen; A.store.set("ops.onboard", o); A.renderGuide(); }
      if (e.target.closest("#guideHide")) { o.dismissed = Date.now(); A.store.set("ops.onboard", o); A.renderGuide(); A.toast("Press ? any time for the shortcut sheet."); }
      if (e.target.closest("#guideKeys")) A.showShortcuts();
    });
    A.renderGuide();
  };
})();
