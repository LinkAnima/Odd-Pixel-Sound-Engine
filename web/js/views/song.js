// Odd Pixel Sound Engine — Song: sections (A / B / off per part), section types, song-length automation.
(() => {
  const A = App, $ = A.$, esc = A.esc;
  const TYPES = ["intro", "verse", "build", "drop", "break", "outro"];
  const totalBars = () => A.song.song.sections.reduce((a, s) => a + (+s.bars || 0), 0);
  const cellState = (sec, p) => { const v = sec.parts[p.id]; return v === false ? "off" : v === "B" && p.alt ? "B" : "A"; };

  A.renderSongView = () => {
    const root = $("#v-song"); if (!A.song || !root.classList.contains("on")) return;
    const secs = A.song.song.sections, parts = A.song.parts;
    $("#transitions").checked = A.song.song.transitions !== false;
    const cols = "200px " + secs.map((s) => "minmax(" + Math.max(96, Math.min(220, s.bars * 18)) + "px," + s.bars + "fr)").join(" ");
    let h = '<div class="songgrid" style="grid-template-columns:' + cols + '"><div class="shead"><span class="lab">Part</span><small class="lab" style="font-size:10px">' + totalBars() + " bars · " +
      A.fmtTime(totalBars() * 240 / A.song.bpm) + "</small></div>";
    secs.forEach((s, i) => {
      h += '<div class="shead"><input type="text" value="' + esc(s.name) + '" data-sname="' + i + '" aria-label="Section name">' +
        '<div class="r"><select data-sbars="' + i + '" aria-label="Bars">' + [1, 2, 4, 8, 12, 16, 24, 32].map((b) => "<option" + (b === +s.bars ? " selected" : "") + ">" + b + "</option>").join("") +
        '</select><select data-stype="' + i + '" aria-label="Section type">' + TYPES.map((t) => "<option" + (t === s.type ? " selected" : "") + ">" + t + "</option>").join("") + "</select></div>" +
        '<div class="r"><button class="x" data-smove="' + i + ':-1" aria-label="Move left"' + (i ? "" : " disabled") + '>‹</button><button class="x" data-sdup="' + i + '" aria-label="Duplicate section" title="Duplicate">⧉</button>' +
        '<button class="x" data-smove="' + i + ':1" aria-label="Move right"' + (i < secs.length - 1 ? "" : " disabled") + '>›</button><button class="x" data-sdel="' + i + '" aria-label="Delete section">✕</button></div></div>';
    });
    parts.forEach((p) => {
      h += '<div class="lname">' + esc(p.name) + "<small>" + esc(p.layer || "") + (p.alt ? " · A/B" : "") + "</small></div>";
      secs.forEach((s, i) => { const st = cellState(s, p);
        h += '<button class="tog ' + (st === "off" ? "off" : "") + '" data-cell="' + i + '" data-pid="' + esc(p.id) + '" aria-label="' + esc(p.name) + " in " + esc(s.name) + ": " +
          (st === "off" ? "off" : "pattern " + st) + '"><i>' + (st === "B" ? "<b>B</b>" : st === "A" && p.alt ? "<b>A</b>" : "") + "</i></button>"; });
    });
    h += "</div>";
    $("#songGrid").innerHTML = secs.length ? h : '<div class="empty">Add a section to start an arrangement.</div>';
    // song automation
    const lanes = A.song.song.automation;
    $("#songAuto").innerHTML = lanes.map((l, i) => {
      const p = parts.find((x) => x.id === l.part); const a = A.cat && A.cat.auto.find((x) => x.id === l.param);
      return '<div class="autorow"><span>' + esc(p ? p.name : "(deleted part)") + "<small>" + esc(a ? a.label : l.param) + '</small></span><div class="lanewrap" id="slane-' + i + '"></div><button class="x" data-sautodel="' + i + '" aria-label="Remove automation">✕</button></div>';
    }).join("") || '<p class="lab" style="margin:0">Nothing automated across the song yet.</p>';
    $("#sautoPart").innerHTML = parts.map((p) => "<option value=" + esc(p.id) + ">" + esc(p.name) + "</option>").join("");
    $("#sautoParam").innerHTML = (A.cat ? A.cat.auto : []).map((a) => "<option value=" + a.id + ">" + esc(a.label) + "</option>").join("");
    const tb = Math.max(1, totalBars());
    lanes.forEach((l, i) => {
      const el = $("#slane-" + i); if (!el) return; const def = A.cat ? (A.cat.auto.find((a) => a.id === l.param) || {}).default : 0.5;
      A.lane(el, { points: l.points, xMax: tb, snap: 0.25, from: 0, to: tb, empty: def, name: l.param, label: (v) => A.autoLabel(l.param, v),
        onChange: (pts) => A.edit(() => { A.song.song.automation[i].points = pts; }, { render: false }) });
    });
    drawSong();
  };
  A.fmtTime = (s) => Math.floor(s / 60) + ":" + String(Math.round(s % 60)).padStart(2, "0");
  function drawSong() {
    A.drawWave($("#songWave"), A.au.songBuf, A.au.playing === "song" ? A.pos() : -1);
    $("#songStats").innerHTML = A.au.songStats ? A.statsHTML(A.au.songStats, false) + (A.au.songStale ? '<div><span class="lab">Note</span><b>Edited since render</b></div>' : "")
      : '<div><span class="lab">Song</span><b>' + (A.engineReady ? "Not rendered yet" : "Engine loading") + "</b></div>";
    // section markers above the waveform
    const m = $("#songMarks"); if (!m) return; const tb = totalBars(); let acc = 0;
    m.innerHTML = tb ? A.song.song.sections.map((s) => { const l = acc / tb * 100; acc += +s.bars; return '<span style="left:' + l + '%">' + esc(s.name) + "</span>"; }).join("") : "";
  }
  A.drawSongWave = drawSong;

  A.renderSongAudio = async (play = true) => {
    if (!A.engineReady) { A.toast("The engine is still loading."); return; }
    if (!A.song.song.sections.length) { A.toast("Add a section first."); return; }
    const b = $("#songPlay"); b.disabled = true; b.textContent = "Rendering song…"; A.status("Rendering song", true);
    try {
      const r = await A.call("render", A.renderSong(), "song");
      A.au.songBuf = A.toBuffer(r); A.au.songStats = r.stats; A.au.songStale = false;
      A.status("Song rendered in " + (r.stats.render_ms / 1000).toFixed(1) + " s"); if (play) A.play("song", A.au.songBuf, true);
    } catch (e) { A.toast("Song render failed: " + e.message.slice(0, 160)); A.status("Render failed"); }
    b.disabled = false; b.textContent = "Render & play song"; drawSong(); A.onboard("song");
  };
  A.on("changed", () => { if (A.au.songBuf) A.au.songStale = true; });

  A.bindSong = () => {
    const root = $("#v-song");
    root.addEventListener("click", async (e) => {
      const t = e.target;
      const c = t.closest("[data-cell]");
      if (c) {
        const i = +c.dataset.cell, pid = c.dataset.pid, p = A.song.parts.find((x) => x.id === pid);
        A.edit(() => { const sec = A.song.song.sections[i]; const st = cellState(sec, p);
          sec.parts[pid] = st === "A" ? (p.alt ? "B" : false) : st === "B" ? false : "A"; }, { render: false });
        A.renderSongView(); return;
      }
      const mv = t.closest("[data-smove]"); if (mv) { const [i, d] = mv.dataset.smove.split(":").map(Number); A.edit(() => { const s = A.song.song.sections; [s[i], s[i + d]] = [s[i + d], s[i]]; }, { render: false }); A.renderSongView(); return; }
      const du = t.closest("[data-sdup]"); if (du) { const i = +du.dataset.sdup; A.edit(() => { const s = A.song.song.sections; const c2 = A.clone(s[i]); c2.name += " 2"; s.splice(i + 1, 0, c2); }, { render: false }); A.renderSongView(); return; }
      const dl = t.closest("[data-sdel]"); if (dl) { A.edit(() => { A.song.song.sections.splice(+dl.dataset.sdel, 1); }, { render: false }); A.renderSongView(); return; }
      const ad = t.closest("[data-sautodel]"); if (ad) { A.edit(() => { A.song.song.automation.splice(+ad.dataset.sautodel, 1); }, { render: false }); A.renderSongView(); return; }
      if (t.closest("#addSec")) { A.edit(() => { const s = A.song.song.sections; const last = s[s.length - 1]; s.push({ name: "Section " + (s.length + 1), bars: last ? last.bars : 8, type: "verse", parts: last ? A.clone(last.parts) : {} }); }, { render: false }); A.renderSongView(); return; }
      if (t.closest("#sautoAdd")) {
        const pid = $("#sautoPart").value, param = $("#sautoParam").value; if (!pid || !param) return;
        const def = (A.cat.auto.find((a) => a.id === param) || {}).default ?? 0.5; const tb = Math.max(1, totalBars());
        A.edit(() => { A.song.song.automation.push({ id: A.uid(), part: pid, param, points: [[0, def], [tb, def]] }); }, { render: false });
        A.renderSongView(); A.toast("Click the lane to add points; drag to shape the change across the song.", 5000); return;
      }
      if (t.closest("#songPlay")) { if (A.au.playing === "song" && !A.au.songStale) { A.stop(); return; } A.renderSongAudio(true); return; }
    });
    root.addEventListener("change", (e) => {
      const t = e.target;
      if (t.id === "transitions") { A.edit(() => { A.song.song.transitions = t.checked; }, { render: false }); return; }
      if (t.dataset.sname !== undefined) A.edit(() => { A.song.song.sections[+t.dataset.sname].name = t.value.trim() || "Section"; }, { render: false });
      if (t.dataset.sbars !== undefined) { A.edit(() => { A.song.song.sections[+t.dataset.sbars].bars = +t.value; }, { render: false }); A.renderSongView(); }
      if (t.dataset.stype !== undefined) A.edit(() => { A.song.song.sections[+t.dataset.stype].type = t.value; }, { render: false });
    });
    window.addEventListener("resize", () => { if (A.ui.view === "song") drawSong(); });
  };
})();
