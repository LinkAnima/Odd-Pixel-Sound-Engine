// Odd Pixel Sound Engine — Cues: short one-shot music (stingers, victory, game over) in the song's key and tempo.
// Cues are edited in the Loop editor (its context switch); this screen lists, previews and organises them.
(() => {
  const A = App, $ = A.$, esc = A.esc;
  const bufs = {};   // cue id -> {sig, buf, stats}

  const sig = (c) => JSON.stringify([c, A.song.bpm, A.song.key, A.song.seed, A.song.mix]);
  A.renderCues = () => {
    const root = $("#v-cues"); if (!A.song || !root.classList.contains("on")) return;
    const cues = A.song.cues;
    $("#cueCards").innerHTML = cues.map((c) => {
      const b = bufs[c.id]; const fresh = b && b.sig === sig(c);
      return '<article class="card"><div style="display:flex;justify-content:space-between;gap:8px;align-items:center"><input type="text" value="' + esc(c.name) + '" data-cname="' + esc(c.id) + '" aria-label="Cue name" style="flex:1">' +
        '<button class="x" data-cdel="' + esc(c.id) + '" aria-label="Delete cue">✕</button></div>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap"><label class="lab mini">Bars<select data-cbars="' + esc(c.id) + '">' + [0.5, 1, 2, 3, 4, 8].map((x) => "<option value=" + x + (+c.bars === x ? " selected" : "") + ">" + x + "</option>").join("") + "</select></label>" +
        '<label class="lab mini" title="When the game should start the cue">Starts on<select data-cq="' + esc(c.id) + '">' + [["beat", "next beat"], ["bar", "next bar"], ["none", "immediately"]].map(([v, l]) => "<option value=" + v + ((c.quantize || "beat") === v ? " selected" : "") + ">" + l + "</option>").join("") + "</select></label></div>" +
        '<span class="lab">' + c.parts.length + " part" + (c.parts.length === 1 ? "" : "s") + (fresh ? " · " + b.stats.seconds.toFixed(2) + " s" : "") + "</span>" +
        '<div class="wave" style="flex:none;height:44px"><canvas data-cwave="' + esc(c.id) + '"></canvas></div>' +
        '<div class="acts" style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn ink" data-cplay="' + esc(c.id) + '">' + (A.au.playing === "cue:" + c.id ? "Stop" : "Play") + '</button>' +
        '<button class="btn" data-cedit="' + esc(c.id) + '">Edit notes</button><button class="btn ghost" data-cdup="' + esc(c.id) + '">Duplicate</button></div></article>';
    }).join("") || '<div class="empty">No cues yet. A cue is a short piece of music the game plays once: a level-up sting, a victory fanfare, a game-over.</div>';
    cues.forEach((c) => { const b = bufs[c.id]; A.drawWave(root.querySelector('[data-cwave="' + c.id + '"]'), b && b.sig === sig(c) ? b.buf : null, A.au.playing === "cue:" + c.id ? A.pos() : -1); });
  };

  function newCue(kind) {
    const n = A.song.cues.length + 1; let c;
    const names = { sting: "Sting", win: "Victory", lose: "Game over", empty: "Cue " + n };
    if (kind === "empty") c = { id: A.uid(), name: names.empty, bars: 1, quantize: "beat", parts: [] };
    else {
      // start from the main loop's own sounds so the cue belongs to this track, cut to the cue length
      const bars = kind === "sting" ? 1 : 2, steps = bars * A.spb(), src = A.song.parts.filter((p) => !p.mute && (kind !== "sting" || p.layer !== "rhythm" || p.kind === "drums"));
      const parts = src.map((p) => {
        const q = A.clone(p); q.id = A.uid(); delete q.alt; q.auto = []; q.solo = false;
        if (q.rows) q.rows.forEach((r) => { r.pattern = (r.pattern.slice(0, steps) + ".".repeat(steps)).slice(0, steps); });
        if (q.notes) q.notes = q.notes.filter((x) => x[0] < steps).map((x) => { const y = x.slice(); y[1] = Math.min(y[1], steps - y[0]); return y; });
        if (q.bars_mode) q.bars_mode = q.bars_mode.slice(0, bars);
        if (kind === "lose" && q.notes) q.notes = q.notes.map((x) => { const y = x.slice(); y[2] -= 1; return y; });   // a semitone down: deflated
        if (kind === "win" && q.notes) q.notes = q.notes.map((x) => { const y = x.slice(); y[2] += x[0] >= A.spb() ? 12 : 0; return y; }); // lifts on the second bar
        return q;
      });
      c = { id: A.uid(), name: names[kind], bars, quantize: kind === "sting" ? "beat" : "bar", parts };
    }
    A.edit(() => { A.song.cues.push(c); }, { render: false }); A.renderCues();
    A.toast(kind === "empty" ? "Cue added. Press Edit notes to write it." : "Cue made from your loop's parts. Press Edit notes to shape it.", 5000);
    A.onboard("cue");
  }

  A.playCue = async (id) => {
    if (A.au.playing === "cue:" + id) { A.stop(); A.renderCues(); return; }
    if (!A.engineReady) { A.toast("The engine is still loading."); return; }
    const c = A.song.cues.find((x) => x.id === id); if (!c) return;
    if (!c.parts.length) { A.toast("This cue is empty. Press Edit notes to write it."); return; }
    let b = bufs[id];
    if (!b || b.sig !== sig(c)) {
      A.status("Rendering cue", true);
      try { const r = await A.call("render_cue", A.renderSong(), id); b = bufs[id] = { sig: sig(c), buf: A.toBuffer(r), stats: r.stats }; A.status("Cue rendered"); }
      catch (e) { A.toast("Cue render failed: " + e.message.slice(0, 140)); A.status("Render failed"); return; }
    }
    A.play("cue:" + id, b.buf, false); A.renderCues();
  };

  A.bindCues = () => {
    const root = $("#v-cues");
    root.addEventListener("click", async (e) => {
      const t = e.target;
      const nk = t.closest("[data-newcue]"); if (nk) { newCue(nk.dataset.newcue); return; }
      const pl = t.closest("[data-cplay]"); if (pl) { A.playCue(pl.dataset.cplay); return; }
      const ed = t.closest("[data-cedit]"); if (ed) { A.stop(); A.ui.ctx = ed.dataset.cedit; A.ui.part = null; A.ui.page = 0; A.go("studio"); A.scheduleRender(0); return; }
      const du = t.closest("[data-cdup]"); if (du) { A.edit(() => { const c = A.clone(A.song.cues.find((x) => x.id === du.dataset.cdup)); c.id = A.uid(); c.name += " 2"; c.parts.forEach((p) => { p.id = A.uid(); }); A.song.cues.push(c); }, { render: false }); A.renderCues(); return; }
      const dl = t.closest("[data-cdel]"); if (dl) { const c = A.song.cues.find((x) => x.id === dl.dataset.cdel);
        if (await A.confirm("Delete cue", "Delete “" + c.name + "”? You can undo this.", "Delete")) { A.edit(() => { A.song.cues = A.song.cues.filter((x) => x !== c); }, { render: false }); if (A.ui.ctx === c.id) A.ui.ctx = "loop"; A.renderCues(); } return; }
    });
    root.addEventListener("change", (e) => {
      const t = e.target; const id = t.dataset.cname || t.dataset.cbars || t.dataset.cq; if (!id) return; const c = A.song.cues.find((x) => x.id === id);
      A.edit(() => { if (t.dataset.cname) c.name = t.value.trim() || "Cue"; if (t.dataset.cbars) c.bars = +t.value; if (t.dataset.cq) c.quantize = t.value; }, { render: false }); A.renderCues();
    });
  };
})();
