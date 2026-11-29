// Odd Pixel Sound Engine — Loop editor: parts, drum grid, piano roll, breakbeat, ideas, patterns A/B, automation, inspector.
(() => {
  const A = App, $ = A.$, esc = A.esc;
  const KIND = { drums: "Drums", notes: "Instrument", line: "Bass line", break: "Breakbeat", audio: "Audio" };
  const RH = 22;               // piano-roll row height
  const ideaN = {};            // idea counters (each press = a new idea)
  let clip = null;             // copied notes: [{dt, len, midi, vel, slide}]

  // ================================================================ helpers
  const scaleSet = () => { const iv = A.cat && A.cat.scales[A.song.key.mode] ? A.cat.scales[A.song.key.mode] : [0, 2, 3, 5, 7, 8, 10]; return new Set(iv.map((x) => ((x % 12) + 12) % 12)); };
  const isRoot = (m) => (((m - A.song.key.root) % 12) + 12) % 12 === 0;
  const viewBars = (p) => (p.kind === "drums" ? 1 : Math.min(A.ui.zoom, A.ctxBars()));
  const pages = (p) => Math.max(1, Math.ceil(A.ctxBars() / viewBars(p)));
  const viewStart = (p) => A.ui.page * viewBars(p) * A.spb();
  function voiceLabel(p) {
    if (p.kind === "drums") return (p.rows || []).length + " sounds";
    if (p.kind === "break") return "Breakbeat engine";
    if (p.kind === "audio") return p.media_name || "No recording";
    if (!A.cat) return p.voice || "";
    const v = (p.kind === "line" ? A.cat.lines : A.cat.voices).find((x) => x.id === p.voice); return v ? v.label : p.voice;
  }
  function rollRows(p) {
    if (A.ui.lowOct[p.id] == null) {
      const ns = (A.cur(p).notes || []).map((n) => n[2]).sort((a, b) => a - b);
      const center = ns.length ? ns[Math.floor(ns.length / 2)] : (p.kind === "line" || p.layer === "bass" ? 40 : p.layer === "lead" ? 72 : 60);
      A.ui.lowOct[p.id] = Math.floor((center - 12) / 12);
    }
    const lo = A.ui.lowOct[p.id] * 12 + (A.song.key.root % 12), sc = scaleSet(), rows = [];
    for (let m = lo + 24; m >= lo; m--) if (A.ui.chromatic || sc.has((((m - A.song.key.root) % 12) + 12) % 12)) rows.push(m);
    return rows;
  }
  const nearestRow = (rows, m) => rows.reduce((b, r, i) => (Math.abs(r - m) < Math.abs(rows[b] - m) ? i : b), 0);

  // ================================================================ render
  A.renderStudio = () => {
    const root = $("#v-studio"); if (!A.song || !root.classList.contains("on")) return;
    const parts = A.ctxParts();
    if (!A.part() && parts[0]) A.ui.part = parts[0].id;
    const p = A.part();
    if (p && A.ui.page >= pages(p)) A.ui.page = 0;
    // context bar
    const cues = A.song.cues;
    $("#ctxSel").innerHTML = '<option value="loop">Main loop</option>' + cues.map((c) => '<option value="' + esc(c.id) + '">Cue: ' + esc(c.name) + "</option>").join("");
    $("#ctxSel").value = A.cue() ? A.ui.ctx : "loop";
    $("#ctxNote").textContent = A.cue() ? "Cues play once, in the song's key and tempo. Bars: " + A.cue().bars : "";
    // parts
    $("#partList").innerHTML = parts.map((q) =>
      '<div class="part' + (q.id === A.ui.part ? " sel" : "") + '" data-part="' + esc(q.id) + '" role="button" tabindex="0" aria-pressed="' + (q.id === A.ui.part) + '">' +
      '<span class="nm"><span>' + esc(q.name) + (q.alt && !A.cue() ? ' <small class="pill">A/B</small>' : "") + "</span><small>" + esc(voiceLabel(q)) + '</small>' + (A.cue() ? "" : '<span class="pmeter" aria-hidden="true"><i data-pm="' + esc(q.id) + '"></i></span>') + "</span>" +
      '<button class="ms' + (q.mute ? " on" : "") + '" data-mute="' + esc(q.id) + '" aria-label="Mute ' + esc(q.name) + '" aria-pressed="' + !!q.mute + '">M</button>' +
      '<button class="ms' + (q.solo ? " on" : "") + '" data-solo="' + esc(q.id) + '" aria-label="Solo ' + esc(q.name) + '" aria-pressed="' + !!q.solo + '">S</button></div>').join("") ||
      '<div class="empty">No parts yet.</div>';
    const ed = $("#editor");
    if (!p) { ed.innerHTML = '<div class="empty">Add a part on the left to start.</div>'; $("#insp").innerHTML = ""; return; }
    ed.innerHTML = editorHead(p) + (p.kind === "drums" ? drumGrid(p) : p.kind === "break" ? breakEditor(p) : p.kind === "audio" ? audioEditor(p) : rollEditor(p)) +
      (A.cue() ? "" : autoSection(p)) +
      '<div class="render"><div class="wave"><canvas id="loopWave"></canvas></div><div class="stats" id="loopStats"></div>' +
      (A.cue() ? '<button class="btn ink" data-playcue>Play cue</button>' : "") + "</div>";
    renderStats(); drawWave(); mountLanes(p); renderInspector(p); if (p.kind === "audio") drawClip(p);
  };
  function editorHead(p) {
    let h = '<div class="ehead"><h2>' + esc(p.name) + "</h2><div class=\"tools\">";
    if (!A.cue() && p.kind !== "audio") {
      const w = A.which(p);
      h += '<div class="seg" role="group" aria-label="Pattern"><button class="' + (w === "A" ? "on" : "") + '" data-pat="A">A</button>' +
        (p.alt ? '<button class="' + (w === "B" ? "on" : "") + '" data-pat="B">B</button>' : '<button data-newb title="Make pattern B from A">+ B</button>') + "</div>";
    }
    const ideas = p.kind === "drums" ? [["beat", "Suggest a beat"]] : p.kind === "break" || p.kind === "audio" ? [] :
      [["chords", "Suggest chords"], ["bass", "Suggest a bassline"], ["melody", "Suggest a melody"]];
    if (ideas.length) h += '<div class="menu"><button class="btn" data-menu="ideaPop" aria-haspopup="true">Ideas</button><div class="pop" id="ideaPop">' +
      ideas.map(([k, l]) => '<button data-idea="' + k + '">' + l + "</button>").join("") + "</div></div>";
    if (p.kind === "notes" || p.kind === "line") {
      h += '<label class="lab mini">Length<select id="noteLen">' + [[1, "1/16"], [2, "1/8"], [4, "1/4"], [8, "1/2"], [A.spb(), "1 bar"]].map(([v, l]) => "<option value=" + v + (A.ui.noteLen === v ? " selected" : "") + ">" + l + "</option>").join("") + "</select></label>";
      if (A.ctxBars() > 1) h += '<label class="lab mini">View<select id="zoomSel">' + [1, 2, 4, 8].filter((z) => z <= A.ctxBars()).map((z) => "<option value=" + z + (A.ui.zoom === z ? " selected" : "") + ">" + z + " bar" + (z > 1 ? "s" : "") + "</option>").join("") + "</select></label>";
    }
    if (p.kind !== "break" && p.kind !== "audio" && pages(p) > 1) h += '<div class="pager"><button class="btn ghost" data-page="-1" aria-label="Previous">‹</button><span class="lab">' +
      (viewBars(p) > 1 ? "Bars " + (A.ui.page * viewBars(p) + 1) + "–" + Math.min(A.ctxBars(), (A.ui.page + 1) * viewBars(p)) : "Bar " + (A.ui.page + 1)) + " of " + A.ctxBars() +
      '</span><button class="btn ghost" data-page="1" aria-label="Next">›</button></div>';
    if (p.kind !== "break" && p.kind !== "audio" && A.ctxBars() > 1) h += '<button class="btn ghost" data-copybar title="Copy what you see to the whole loop">Copy to all bars</button>';
    return h + "</div></div>";
  }

  // ---------------------------------------------------------------- drums
  function drumGrid(p) {
    const c = A.cur(p), st0 = viewStart(p);
    const spb = A.spb(), beat = new Set(A.beatsAt());
    let h = '<div class="scroll" style="padding-top:4px;--spb:' + spb + '"><div class="dgrid heads"><span></span>' + Array.from({ length: spb }, (_, i) =>
      '<span style="height:' + (beat.has(i) ? 4 : 2) + 'px;background:var(--' + (beat.has(i) ? "grid" : "line") + ')"></span>').join("") + '<span class="odd" id="odd" style="display:none"></span></div>';
    h += '<div id="dgrid" style="display:flex;flex-direction:column;gap:4px;margin-top:4px">';
    (c.rows || []).forEach((r, ri) => {
      h += '<div class="dgrid"><div class="rowh"><select data-rowsound="' + ri + '" aria-label="Sound for row ' + (ri + 1) + '">' +
        (r.media ? '<option value="__cur" selected>● ' + esc(r.media_name || "Recording") + "</option>" : "") +
        (A.cat ? A.cat.drums : [{ id: r.sound, label: r.sound }]).map((d) => "<option value=" + d.id + (!r.media && d.id === r.sound ? " selected" : "") + ">" + esc(d.label) + "</option>").join("") +
        '<option value="__rec">Your recording…</option></select>' + (r.media ? '<button class="x" data-recset="' + ri + '" aria-label="Recording settings" title="Start, length, pitch">⚙</button>' : "") + '<input type="range" class="rowvol" data-rowgain="' + ri + '" min="0" max="1.5" step="0.01" value="' + (r.gain ?? 1) + '" aria-label="Row level"><button class="x" data-rowdel="' + ri + '" aria-label="Remove row">✕</button></div>';
      for (let i = 0; i < spb; i++) { const ch = r.pattern[st0 + i] || "."; const cls = ch === "X" ? " X" : ch === "x" ? " x" : "";
        h += '<button class="cell' + (beat.has(i) ? " beat" : "") + cls + '" data-s="' + i + '" data-r="' + ri + '" aria-label="' + esc(r.sound) + " step " + (i + 1) + '" aria-pressed="' + (ch !== ".") + '"></button>'; }
      h += "</div>";
    });
    return h + '</div></div><div class="hint"><button class="btn dash" style="width:auto" data-rowadd>+ Add sound</button><span class="lab">Click: soft › accent › off. Drag across steps to paint.</span></div>';
  }

  // ---------------------------------------------------------------- piano roll
  function rollEditor(p) {
    const rows = rollRows(p), c = A.cur(p), st0 = viewStart(p), cols = viewBars(p) * A.spb();
    let h = '<div class="scroll"><div class="roll" style="min-width:' + Math.max(680, cols * 18 + 64) + 'px"><div class="keys">' +
      rows.map((m) => '<span class="' + (isRoot(m) ? "root" : "") + '" data-key="' + m + '">' + A.nn(m) + "</span>").join("") + "</div>";
    h += '<div class="lane" id="lane" style="height:' + rows.length * RH + 'px" data-rows="' + rows.join(",") + '" data-cols="' + cols + '" tabindex="0" aria-label="Piano roll. Click to add notes, drag to move, drag the right edge to resize, drag on empty space to select.">';
    rows.forEach((m, i) => { h += '<div class="row' + (isRoot(m) ? " root" : "") + '" style="top:' + i * RH + 'px"></div>'; });
    const spb = A.spb(), beat = new Set(A.beatsAt());
    for (let i = 0; i <= cols; i++) h += '<div class="vl' + (i % spb === 0 ? " bar" : beat.has(i % spb) ? " beat" : "") + '" style="left:' + (i / cols * 100) + '%"></div>';
    (c.notes || []).forEach((n, ni) => {
      const r = rows.indexOf(n[2]); const s = n[0] - st0; if (s + n[1] <= 0 || s >= cols) return;
      const a = Math.max(0, s), b = Math.min(cols, s + n[1]);
      h += '<button class="note' + (A.ui.sel.has(ni) ? " sel" : "") + (n[4] ? " slide" : "") + (r < 0 ? " out" : "") + '" data-ni="' + ni + '" aria-label="' + A.nn(n[2]) + " at step " + (n[0] + 1) +
        '" style="top:' + ((r < 0 ? (n[2] > rows[0] ? 0 : rows.length - 1) : r) * RH + 2) + "px;left:calc(" + (a / cols * 100) + "% + 1px);width:calc(" + ((b - a) / cols * 100) + "% - 2px);opacity:" + (0.5 + 0.5 * (n[3] ?? 0.8)) + '"><i class="grip"></i></button>';
    });
    h += '<div class="ph" id="ph" style="display:none"></div><div class="box" id="selbox" style="display:none"></div></div></div>';
    // velocity lane
    h += '<div class="vrow"><span class="lab">Velocity</span><div class="vlane" id="vlane">' + (c.notes || []).map((n, ni) => {
      const s = n[0] - st0; if (s < 0 || s >= cols) return "";
      return '<i data-vi="' + ni + '" class="' + (A.ui.sel.has(ni) ? "sel" : "") + '" style="left:calc(' + (s / cols * 100) + '% + 1px);height:' + Math.round((n[3] ?? 0.8) * 100) + '%"></i>';
    }).join("") + "</div></div></div>";
    const nsel = A.ui.sel.size;
    h += '<div class="hint">' + (nsel ? '<span class="lab">' + nsel + " selected</span>" +
      (p.kind === "line" ? '<button class="btn ghost" data-slide>Toggle slide</button>' : "") +
      '<button class="btn ghost" data-dup>Duplicate</button><button class="btn ghost" data-delsel>Delete</button>' :
      '<button class="btn ghost" data-oct="1">Octave up</button><button class="btn ghost" data-oct="-1">Octave down</button><button class="btn ghost" data-clear>Clear view</button>') +
      '<label class="lab mini"><input type="checkbox" id="chromatic"' + (A.ui.chromatic ? " checked" : "") + "> All notes</label>" +
      '<span class="lab">' + (A.ui.chromatic ? "Showing every note" : "Locked to " + esc(A.NOTE[A.song.key.root % 12] + " " + A.song.key.mode.replace(/_/g, " "))) + "</span></div>";
    return h;
  }

  // ---------------------------------------------------------------- breakbeat
  // ---------------------------------------------------------------- audio (your recording as a loop)
  const FITS = [["stretch", "Stretch to the tempo (keeps the pitch)"], ["speed", "Speed up / slow down (like tape)"], ["off", "Off: plays as recorded"]];
  function clipInfo(p, buf) { // how the recording fits: [bars, speed ratio]
    const c = p.clip || {}, bar = A.barSec(); if (!buf) return null;
    const secs = Math.max(0.01, buf.duration - (+c.trim || 0)), b = c.bars;
    const bars = /^\d+$/.test(String(b)) && +b > 0 ? +b : c.fit === "off" ? Math.max(1, Math.ceil(secs / bar - 0.02)) :
      [1, 2, 4, 8, 16, 32].reduce((best, k) => (Math.abs(Math.log(secs / (k * bar))) < Math.abs(Math.log(secs / (best * bar))) ? k : best), 1);
    return [bars, secs / (bars * bar), secs];
  }
  function audioEditor(p) {
    return '<div class="clipbox"><canvas id="clipWave" aria-label="Your recording, with the bars it plays over"></canvas></div>' +
      '<div class="hint"><button class="btn dash" style="width:auto" data-clipfile>' + (p.media ? "Replace recording…" : "Choose a recording…") + '</button><span class="lab" id="clipInfo">' +
      (p.media ? "Loading the recording…" : "WAV, FLAC, OGG, MP3 or AIFF, up to 90 s.") + "</span></div>";
  }
  async function drawClip(p) {
    const cv = $("#clipWave"); if (!cv || !p.media) return;
    const buf = await A.recordingBuffer(p.media).catch(() => null), info = $("#clipInfo");
    if (!buf) { if (info) info.textContent = "This recording isn't stored here any more. Choose it again."; return; }
    const W = cv.clientWidth, H = cv.clientHeight, dpr = window.devicePixelRatio || 1; if (!W) return;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const css = getComputedStyle(document.documentElement), C = (k) => css.getPropertyValue(k);
    const c = p.clip || {}, [bars, ratio, secs] = clipInfo(p, buf), trim = +c.trim || 0, d = buf.duration;
    g.fillStyle = C("--raise"); g.fillRect(0, 0, W, H);
    const pk = A.peaks(buf.numberOfChannels > 1 ? buf : (() => { const b2 = A.ctx().createBuffer(2, buf.length, buf.sampleRate); b2.copyToChannel(buf.getChannelData(0), 0); b2.copyToChannel(buf.getChannelData(0), 1); return b2; })(), Math.floor(W / 2));
    for (let i = 0; i < pk.length; i++) { const t = (i / pk.length) * d, h = Math.max(1, Math.min(1, pk[i]) * (H - 20));
      g.fillStyle = t < trim ? C("--dim") : C("--ink"); g.fillRect(i * 2, (H - 20 - h) / 2 + 16, 1.5, h); }
    // the bars it plays over (in the recording's own time)
    const barRec = (secs / bars); g.font = "10px 'JetBrains Mono', monospace"; g.textBaseline = "top";
    for (let b = 0; b <= bars; b++) { const x = ((trim + b * barRec) / d) * W; if (x > W + 1) break;
      g.fillStyle = b === 0 || b === bars ? C("--signal") : C("--grid"); g.fillRect(Math.min(W - 1, x), 0, 1, H); if (b < bars) { g.fillStyle = C("--muted"); g.fillText(String(b + 1), x + 4, 2); } }
    if (info) info.textContent = esc(p.media_name || "Recording") + " · " + d.toFixed(2) + " s · plays as " + bars + " bar" + (bars > 1 ? "s" : "") +
      (c.fit === "off" ? " (as recorded)" : Math.abs(ratio - 1) < 0.005 ? " (already in time)" : c.fit === "speed" ? " (" + (ratio > 1 ? "sped up " : "slowed down ") + Math.abs((ratio - 1) * 100).toFixed(0) + "%)" :
        " (stretched " + Math.abs((1 / ratio - 1) * 100).toFixed(0) + "% " + (ratio > 1 ? "shorter" : "longer") + ")");
  }
  A.pickAudio = (max) => new Promise((resolve) => {
    const inp = document.createElement("input"); inp.type = "file"; inp.accept = "audio/*,.wav,.flac,.ogg,.mp3,.aif,.aiff,.m4a";
    inp.onchange = async () => { const f = inp.files[0]; if (!f) return resolve(null);
      try { A.status("Reading the recording", true); const r = await A.decodeRecording(f, max); const mid = await A.saveRecording(r.bytes);
        if (r.trimmed) A.toast("Only the first " + max + " seconds are used.", 5000); A.status("Recording added");
        resolve({ media: mid, media_name: f.name.replace(/\.[^.]+$/, "") }); }
      catch (e) { A.toast(e.message); A.status(""); resolve(null); } };
    inp.click();
  });
  async function addAudioPart() {
    const r = await A.pickAudio(90); if (!r) return;
    const p = Object.assign({ id: A.uid(), kind: "audio", name: r.media_name.slice(0, 40), layer: "harmony", gain: 0.8, send: { verb: 0 }, fx: [], auto: [],
      clip: { bars: "auto", fit: "stretch", trim: 0, pitch: 0 } }, r);
    A.edit(() => { A.ctxParts().push(p); }); A.ui.part = p.id; A.ui.page = 0; A.renderStudio();
  }
  // drum rows that play a recording: its settings
  async function recRowSettings(p, ri) {
    const row = A.cur(p).rows[ri], r = row.rec || {};
    const f = (id, l, v, lo, hi, st) => '<label class="prm"><span class="t"><span>' + l + '</span><b id="' + id + 'V">' + v + '</b></span><input type="range" id="' + id + '" min="' + lo + '" max="' + hi + '" step="' + st + '" value="' + v + '" oninput="document.getElementById(\'' + id + 'V\').textContent=this.value"></label>';
    const v = await A.modal("Recording: " + (row.media_name || "row " + (ri + 1)),
      f("rcTrim", "Start (s)", +r.trim || 0, 0, 10, 0.005) + f("rcLen", "Length (s, 0 = all)", +r.length || 0, 0, 4, 0.01) + f("rcPitch", "Pitch (semitones)", +r.pitch || 0, -24, 24, 1) +
      '<label style="display:flex;gap:8px;align-items:center;margin-top:8px"><input type="checkbox" id="rcRev"' + (r.reverse ? " checked" : "") + "> Reverse</label>",
      [{ label: "Cancel", value: null }, { label: "Replace recording…", value: "file" }, { label: "Apply", value: "ok", cls: "ink" }]);
    if (v === "file") { const x = await A.pickAudio(30); if (x) A.edit(() => { Object.assign(A.cur(p).rows[ri], x); }); A.renderStudio(); return; }
    if (v !== "ok") return;
    const rec = { trim: +$("#rcTrim").value, length: +$("#rcLen").value, pitch: +$("#rcPitch").value, reverse: $("#rcRev").checked };
    A.edit(() => { A.cur(p).rows[ri].rec = rec; }); A.audition(p, 60, ri, A.which(p));
  }

  function breakEditor(p) {
    const modes = ["straight", "chop", "halftime", "off"], c = A.cur(p), bars = A.ctxBars();
    let h = '<div class="scroll"><div style="display:grid;grid-template-columns:repeat(' + Math.min(bars, 8) + ',minmax(120px,1fr));gap:8px">';
    for (let b = 0; b < bars; b++) {
      const m = (c.bars_mode || [])[b] || "straight";
      h += '<div class="card" style="padding:12px;gap:8px"><span class="lab">Bar ' + (b + 1) + "</span>" + modes.map((x) =>
        '<button class="btn' + (x === m ? " ink" : " ghost") + '" data-bm="' + b + '" data-mode="' + x + '" style="min-height:40px">' + x[0].toUpperCase() + x.slice(1) + "</button>").join("") + "</div>";
    }
    return h + '</div></div><p class="lab">The break is synthesized, then cut into 16ths. Chop re-orders slices with this project&#39;s seed.</p>';
  }

  // ---------------------------------------------------------------- loop automation
  function autoSection(p) {
    const lanes = p.auto || [];
    return '<div class="autos"><div class="ehead"><span class="lab">Automation (repeats every loop)</span>' +
      (A.cat ? '<select id="autoAdd" aria-label="Add automation"><option value="">+ Add automation</option>' + A.cat.auto.filter((a) => !lanes.some((l) => l.param === a.id))
        .map((a) => "<option value=" + a.id + ">" + esc(a.label) + "</option>").join("") + "</select>" : "") + "</div>" +
      lanes.map((l, i) => '<div class="autorow"><span>' + esc((A.cat ? (A.cat.auto.find((a) => a.id === l.param) || {}).label : l.param) || l.param) +
        '</span><div class="lanewrap" id="lane-' + i + '"></div><button class="x" data-autodel="' + i + '" aria-label="Remove automation">✕</button></div>').join("") + "</div>";
  }
  A.autoLabel = (param, v) => {
    const a = A.cat && A.cat.auto.find((x) => x.id === param); if (!a) return Math.round(v * 100) + "%";
    const val = a.scale === "exp" ? a.lo * Math.pow(a.hi / a.lo, v) : a.lo + (a.hi - a.lo) * v;
    if (param === "volume") return val.toFixed(1) + " dB"; if (param === "lowpass" || param === "highpass") return Math.round(val) + " Hz";
    if (param === "pan") return val < -0.05 ? "L " + Math.round(-val * 100) : val > 0.05 ? "R " + Math.round(val * 100) : "Centre";
    return Math.round(val * 100) + "%";
  };
  function mountLanes(p) {
    (p.auto || []).forEach((l, i) => {
      const el = $("#lane-" + i); if (!el) return;
      const def = A.cat ? (A.cat.auto.find((a) => a.id === l.param) || {}).default : 0.5;
      A.lane(el, { points: l.points, xMax: A.ctxBars() * A.spb() - 0.25, snap: 1, from: 0, to: A.ctxBars() * A.spb(), empty: def, name: l.param,
        label: (v) => A.autoLabel(l.param, v), onChange: (pts) => A.edit(() => { p.auto[i].points = pts; }, { keepView: true }) });
    });
  }

  // ---------------------------------------------------------------- inspector
  const prm = (label, key, val, min, max, step, fmt) =>
    '<label class="prm"><span class="t"><span>' + esc(label) + "</span><b>" + esc(fmt ? fmt(val) : (+val).toFixed(step >= 1 ? 0 : 2)) +
    '</b></span><input type="range" data-prm="' + key + '" min="' + min + '" max="' + max + '" step="' + step + '" value="' + val + '"></label>';
  // the compressor's full settings (all values the engine reads from fx.params)
  const COMP = [["thresh", "Threshold", -60, 0, 0.5, (v) => v + " dB"], ["ratio", "Ratio", 1, 20, 0.1, (v) => (+v).toFixed(1) + ":1"], ["attack", "Attack", 0.1, 100, 0.1, (v) => v + " ms"],
    ["release", "Release", 10, 1000, 5, (v) => v + " ms"], ["knee", "Knee", 0, 12, 0.5, (v) => v + " dB"], ["makeup", "Makeup", 0, 24, 0.5, (v) => "+" + v + " dB"]];
  A.compFromAmount = (a) => ({ thresh: Math.round((-6 - 24 * a) * 2) / 2, ratio: Math.round((2 + 6 * a) * 10) / 10, attack: 5, release: 120, knee: 6, makeup: Math.round(6 * a * 2) / 2 });
  function compHTML(f, i, p) {
    let st = A.cue() ? null : A.au.stats; if (typeof st === "string") try { st = JSON.parse(st); } catch (e) { st = null; }
    const g = st && st.gr && st.gr[p.id];
    return '<div class="compset">' + COMP.map(([k, l, lo, hi, step, fmt]) => { const v = f.params[k] ?? A.compFromAmount(0.5)[k];
      return '<label class="prm"><span class="t"><span>' + l + "</span><b>" + fmt(v) + '</b></span><input type="range" data-fxp="' + i + ":" + k + '" min="' + lo + '" max="' + hi + '" step="' + step + '" value="' + v + '"></label>'; }).join("") +
      '<small class="mono" style="color:var(--muted)">' + (g ? "Most gain reduction: " + g.max.toFixed(1) + " dB" : "Gain reduction shows after the next render") + "</small></div>";
  }
  A.compFmt = (k, v) => (COMP.find((c) => c[0] === k) || [0, 0, 0, 0, 0, String])[5](v);
  function renderInspector(p) {
    let h = '<div class="ig"><span class="lab">' + KIND[p.kind] + '</span><input type="text" id="partName" value="' + esc(p.name) + '" aria-label="Part name"></div>';
    if (p.kind === "audio") {
      const c = p.clip || {};
      h += '<label class="ig"><span class="lab">Length</span><select id="clipBars">' + [["auto", "Automatic"], ["1", "1 bar"], ["2", "2 bars"], ["4", "4 bars"], ["8", "8 bars"], ["16", "16 bars"]]
        .map(([v, l]) => '<option value="' + v + '"' + (String(c.bars ?? "auto") === v ? " selected" : "") + ">" + l + "</option>").join("") + "</select></label>" +
        '<label class="ig"><span class="lab">Fit to the tempo</span><select id="clipFit">' + FITS.map(([v, l]) => '<option value="' + v + '"' + ((c.fit || "stretch") === v ? " selected" : "") + ">" + l + "</option>").join("") + "</select></label>" +
        '<div class="ig"><label class="prm"><span class="t"><span>Start in the recording</span><b>' + (+c.trim || 0).toFixed(2) + ' s</b></span><input type="range" id="clipTrim" min="0" max="30" step="0.005" value="' + (+c.trim || 0) + '"></label>' +
        '<label class="prm"><span class="t"><span>Pitch</span><b>' + ((+c.pitch || 0) > 0 ? "+" : "") + (+c.pitch || 0) + ' st</b></span><input type="range" id="clipPitch" min="-12" max="12" step="1" value="' + (+c.pitch || 0) + '"' + (c.fit === "speed" ? " disabled" : "") + "></label>" +
        '<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="clipRev"' + (c.reverse ? " checked" : "") + "> Reverse</label></div>";
    }
    if ((p.kind === "notes" || p.kind === "line") && A.cat) {
      const list = p.kind === "line" ? A.cat.lines : A.cat.voices; const groups = {};
      list.forEach((v) => { (groups[v.group || "Lines"] = groups[v.group || "Lines"] || []).push(v); });
      h += '<label class="ig"><span class="lab">Sound</span><select id="voiceSel">' + Object.entries(groups).map(([g, vs]) =>
        '<optgroup label="' + esc(g) + '">' + vs.map((v) => "<option value=" + v.id + (v.id === p.voice ? " selected" : "") + ">" + esc(v.label) + (v.poly ? " · chords" : "") + "</option>").join("") + "</optgroup>").join("") + "</select></label>";
      const v = list.find((x) => x.id === p.voice);
      if (v && Object.keys(v.params).length) h += '<div class="ig">' + Object.entries(v.params).map(([k, s]) => prm(s.label, "params." + k, (p.params || {})[k] ?? s.default, s.min, s.max, s.step)).join("") + "</div>";
    }
    if (p.kind === "break") h += '<label class="ig"><span class="lab">Flavour</span><select id="flavour">' + [0, 1, 2].map((f) => "<option value=" + f + ((p.flavour || 0) === f ? " selected" : "") + ">Break " + (f + 1) + "</option>").join("") + "</select></label>" +
      prm("Tune", "tune", p.tune ?? 1, 0.7, 1.4, 0.01, (x) => (+x).toFixed(2) + "×");
    h += '<div class="ig"><span class="lab">Mix</span>' + prm("Level", "gain", p.gain ?? 0.8, 0, 1.5, 0.01) + prm("Pan", "pan", p.pan ?? 0, -1, 1, 0.01) +
      prm("Reverb", "send.verb", (p.send || {}).verb ?? 0, 0, 1, 0.01) + prm("Echo", "send.echo", (p.send || {}).echo ?? 0, 0, 0.8, 0.01) +
      prm("Duck under kick", "duck", p.duck ?? 0, 0, 0.8, 0.01) + "</div>";
    h += '<div class="ig"><span class="lab">EQ' + (p.eq && p.eq.on === false ? " · bypassed" : "") + '</span><button class="eqthumb" id="openEq" aria-label="Edit the EQ of ' + esc(p.name) + '" title="Edit EQ"><canvas id="eqMini"></canvas><span>' + (A.eqActive(p) ? "Edit EQ" : "+ Add EQ") + "</span></button></div>";
    h += '<div class="ig"><span class="lab">Effects</span>' + (p.fx || []).map((f, i) => {
      const comp = f.type === "compress", full = comp && f.params;
      return '<div class="fxrow"><span>' + esc((A.cat ? A.cat.fx.find((x) => x.id === f.type) || {} : {}).label || f.type) + "</span>" +
        (full ? '<span class="grwrap" title="Gain reduction while it plays"><i class="grbar" data-gr="' + esc(p.id) + '"></i></span>' : '<input type="range" data-fx="' + i + '" min="0" max="1" step="0.01" value="' + (f.amount ?? 0.5) + '" aria-label="Amount">') +
        (comp ? '<button class="x' + (full ? " on" : "") + '" data-fxset="' + i + '" aria-pressed="' + !!full + '" aria-label="' + (full ? "Back to the one-knob compressor" : "Show all compressor settings") + '" title="' + (full ? "One knob" : "All settings") + '">⚙</button>' : "") +
        '<button class="x" data-fxdel="' + i + '" aria-label="Remove effect">✕</button></div>' + (full ? compHTML(f, i, p) : "");
    }).join("") +
      (A.cat ? '<select id="fxAdd" aria-label="Add effect"><option value="">+ Add effect</option>' + A.cat.fx.map((f) => "<option value=" + f.id + ">" + esc(f.label) + "</option>").join("") + "</select>" : "") + "</div>";
    if (!A.cue()) h += '<label class="ig"><span class="lab">Game layer</span><select id="layerSel">' + ["harmony", "bass", "rhythm", "lead", "fx"].map((l) => "<option" + ((p.layer || "harmony") === l ? " selected" : "") + ">" + l + "</option>").join("") + "</select></label>";
    h += '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn ghost" id="savePartPreset" title="Keep this instrument to reuse in any project">Save as preset</button><button class="btn ghost" id="delPart">Delete part</button></div>';
    $("#insp").innerHTML = h;
    A.drawEq($("#eqMini"), p.eq);
  }
  function renderStats() {
    const e = $("#loopStats"); if (!e) return;
    const s = A.cue() ? (A.au.cueFor === A.ui.ctx ? A.au.cueStats : null) : A.au.stats;
    e.innerHTML = A.statsHTML(s, !!A.cue());
  }
  function drawWave() { A.drawWave($("#loopWave"), A.cue() ? (A.au.cueFor === A.ui.ctx ? A.au.cueBuf : null) : A.au.loopBuf, -1); }
  A.statsHTML = (s, oneShot) => {
    if (!s) return '<div><span class="lab">Status</span><b>' + (A.engineReady ? "Rendering…" : "Engine loading") + "</b></div>";
    if (s.empty) return '<div><span class="lab">Status</span><b>Silent: add some notes</b></div>';
    return [["Loudness", s.lufs != null ? s.lufs.toFixed(1) + " LUFS" : "–"], ["Peak", s.true_peak.toFixed(1) + " dBTP"],
      oneShot ? ["Type", "One-shot"] : ["Loop seam", s.seam_ok ? "Clean" : "Check"], ["Length", s.seconds.toFixed(2) + " s"]]
      .map(([a, b]) => '<div><span class="lab">' + a + "</span><b>" + esc(b) + "</b></div>").join("");
  };
  A.on("rendered", () => { if (A.ui.view === "studio") { renderStats(); drawWave(); } });

  // ================================================================ actions
  function addPart(kind) {
    const n = A.ctxBars() * A.spb();
    const base = { id: A.uid(), kind, gain: 0.8, send: { verb: 0.2 }, fx: [], auto: [] };
    const p = kind === "drums" ? Object.assign(base, { name: "Percussion", layer: "rhythm", rows: [{ sound: "hat909", pattern: ".".repeat(n), gain: 0.6 }] })
      : kind === "line" ? Object.assign(base, { name: "Bass line", layer: "bass", voice: "sub", notes: [], params: {} })
      : kind === "break" ? Object.assign(base, { name: "Break", layer: "rhythm", flavour: 0, tune: 1, bars_mode: Array(A.ctxBars()).fill("straight") })
      : Object.assign(base, { name: "Instrument", layer: "harmony", voice: "pluck", notes: [], params: {} });
    A.edit(() => { A.ctxParts().push(p); }); A.ui.part = p.id; A.ui.page = 0; A.renderStudio();
  }
  async function idea(kind) {
    const p = A.part(); if (!p) return;
    if (!A.engineReady) { A.toast("The engine is still loading."); return; }
    const k = p.id + kind; ideaN[k] = (ideaN[k] || 0) + 1;
    const which = A.which(p);
    try {
      const song = A.ctxSong(); if (which === "B" && p.alt) { const sp = song.parts.find((x) => x.id === p.id); Object.assign(sp, A.clone(p.alt)); }
      const r = JSON.parse((await A.call("suggest", song, p.id, kind, ideaN[k] + (A.song.seed % 97))).text);
      A.edit(() => { const c = A.cur(p); if (r.rows) c.rows = r.rows.map((x) => Object.assign({}, x, { pattern: (x.pattern + ".".repeat(A.ctxBars() * A.spb())).slice(0, A.ctxBars() * A.spb()) })); else c.notes = r.notes; });
      if (r.notes) { A.ui.lowOct[p.id] = null; }
      A.renderStudio(); A.onboard("notes");
      A.toast(r.idea + ". Press again for another idea, or Ctrl+Z to undo.", 5000);
    } catch (e) { A.toast("No idea this time: " + e.message.slice(0, 120)); }
  }
  async function importMidi(file) {
    try {
      const m = A.parseMidi(await file.arrayBuffer());
      let bars = A.ctxBars(); const probe = A.midiToParts(m, 16, A.spb());
      if (!A.cue() && probe.neededBars > bars) {
        const fit = [4, 8, 16].find((b) => b >= probe.neededBars) || 16;
        if (fit > bars && await A.confirm("Longer than your loop", "The MIDI file is " + probe.neededBars + " bars long; your loop is " + bars + ". Make the loop " + fit + " bars?", "Make it " + fit + " bars")) {
          A.setBars(fit); bars = fit;
        }
      }
      const { parts } = A.midiToParts(m, bars);
      if (!parts.length) { A.toast("No notes found in that MIDI file."); return; }
      A.edit(() => { parts.forEach((q) => A.ctxParts().push(q)); }); A.ui.part = parts[0].id; A.renderStudio();
      A.toast("Imported " + parts.length + " part" + (parts.length > 1 ? "s" : "") + " from " + file.name + (m.bpm ? " (file tempo " + m.bpm + " BPM; yours is unchanged)" : ""), 6000);
    } catch (e) { A.toast("Couldn't read that MIDI file: " + e.message); }
  }

  // ---------------------------------------------------------------- note editing (selection, move, resize, box select)
  const notesOf = (p) => A.cur(p).notes;
  function laneGeom() { const lane = $("#lane"); const r = lane.getBoundingClientRect(); return { lane, r, rows: lane.dataset.rows.split(",").map(Number), cols: +lane.dataset.cols, cw: r.width / +lane.dataset.cols }; }
  let gesture = null;
  function onLaneDown(e) {
    const p = A.part(); if (!p || e.button > 0) return;
    const g = laneGeom(); const noteEl = e.target.closest(".note");
    e.preventDefault(); g.lane.focus({ preventScroll: true }); g.lane.setPointerCapture(e.pointerId);
    if (noteEl) {
      const ni = +noteEl.dataset.ni; const nr = noteEl.getBoundingClientRect();
      const multi = e.shiftKey || e.ctrlKey || e.metaKey;
      if (multi) { A.ui.sel.has(ni) ? A.ui.sel.delete(ni) : A.ui.sel.add(ni); }
      else if (!A.ui.sel.has(ni)) { A.ui.sel.clear(); A.ui.sel.add(ni); }
      if (e.altKey && p.kind === "line") { A.edit(() => { const n = notesOf(p)[ni]; n[4] = n[4] ? 0 : 1; }, { sel: true }); return; }
      const n = notesOf(p)[ni];
      gesture = { type: e.clientX > nr.right - 8 ? "resize" : "move", x0: e.clientX, y0: e.clientY, g, p, moved: false,
        orig: [...A.ui.sel].map((i) => ({ i, n: notesOf(p)[i].slice() })) };
      A.audition(p, n[2], 0, A.which(p)); A.renderStudio(); return;
    }
    gesture = { type: "empty", x0: e.clientX, y0: e.clientY, g, p, moved: false, add: !(e.shiftKey || e.ctrlKey || e.metaKey) };
  }
  function onLaneMove(e) {
    if (!gesture) return; const G = gesture, g = $("#lane") ? laneGeom() : G.g;
    const dx = e.clientX - G.x0, dy = e.clientY - G.y0; if (Math.abs(dx) + Math.abs(dy) > 4) G.moved = true; if (!G.moved) return;
    const snap = A.ui.snap;
    if (G.type === "move") {
      const ds = Math.round(dx / g.cw / snap) * snap, dr = Math.round(dy / RH);
      G.ds = ds; G.dr = dr;
      G.orig.forEach(({ i }) => { const el = g.lane.querySelector('.note[data-ni="' + i + '"]'); if (el) el.style.transform = "translate(" + ds * g.cw + "px," + dr * RH + "px)"; });
    } else if (G.type === "resize") {
      const ds = Math.round(dx / g.cw / snap) * snap; G.ds = ds;
      G.orig.forEach(({ i, n }) => { const el = g.lane.querySelector('.note[data-ni="' + i + '"]'); if (el) el.style.width = "calc(" + (Math.max(snap, n[1] + ds) / g.cols * 100) + "% - 2px)"; });
    } else if (G.type === "empty") {
      const box = $("#selbox"); const r = g.r;
      const x1 = Math.min(G.x0, e.clientX) - r.left, x2 = Math.max(G.x0, e.clientX) - r.left, y1 = Math.min(G.y0, e.clientY) - r.top, y2 = Math.max(G.y0, e.clientY) - r.top;
      Object.assign(box.style, { display: "block", left: x1 + "px", top: y1 + "px", width: x2 - x1 + "px", height: y2 - y1 + "px" });
      G.box = { x1, x2, y1, y2 };
    }
  }
  function onLaneUp(e) {
    if (!gesture) return; const G = gesture; gesture = null; const p = G.p, g = G.g, st0 = viewStart(p);
    if (G.type === "move" && G.moved && (G.ds || G.dr)) {
      const steps = A.ctxBars() * A.spb();
      A.edit(() => { G.orig.forEach(({ i, n }) => {
        const cur = notesOf(p)[i]; const r0 = g.rows.indexOf(n[2]);
        cur[0] = A.clamp(n[0] + (G.ds || 0), 0, steps - Math.min(n[1], steps));
        if (G.dr && r0 >= 0) cur[2] = g.rows[A.clamp(r0 + G.dr, 0, g.rows.length - 1)];
        else if (G.dr) cur[2] = n[2] - G.dr;
      }); }, { sel: true });
      if (G.dr) { const n = notesOf(p)[G.orig[0].i]; A.audition(p, n[2], 0, A.which(p)); }
      A.renderStudio(); return;
    }
    if (G.type === "resize" && G.moved && G.ds) {
      const steps = A.ctxBars() * A.spb();
      A.edit(() => { G.orig.forEach(({ i, n }) => { notesOf(p)[i][1] = A.clamp(n[1] + G.ds, A.ui.snap, steps - n[0]); }); }, { sel: true });
      A.renderStudio(); return;
    }
    if (G.type === "empty") {
      if (G.moved && G.box) {
        const b = G.box; if (!(e.shiftKey || e.ctrlKey || e.metaKey)) A.ui.sel.clear();
        notesOf(p).forEach((n, i) => { const r = g.rows.indexOf(n[2]); if (r < 0) return;
          const x1 = (n[0] - st0) * g.cw, x2 = (n[0] - st0 + n[1]) * g.cw, y1 = r * RH, y2 = y1 + RH;
          if (x2 > b.x1 && x1 < b.x2 && y2 > b.y1 && y1 < b.y2) A.ui.sel.add(i); });
        A.renderStudio(); return;
      }
      if (!G.add) { A.ui.sel.clear(); A.renderStudio(); return; }
      const row = Math.floor((G.y0 - g.r.top) / RH), col = Math.floor((G.x0 - g.r.left) / g.cw / A.ui.snap) * A.ui.snap;
      if (row < 0 || row >= g.rows.length || col < 0 || col >= g.cols) return;
      const steps = A.ctxBars() * A.spb(), st = st0 + col;
      if (A.ui.sel.size) { A.ui.sel.clear(); A.renderStudio(); return; }   // first click on empty space just deselects
      let idx = -1;
      A.edit(() => { const n = [st, Math.min(A.ui.noteLen, steps - st), g.rows[row], 0.8]; if (p.kind === "line") n.push(0); notesOf(p).push(n); idx = notesOf(p).length - 1; });
      A.ui.sel.clear(); A.ui.sel.add(idx); A.audition(p, g.rows[row], 0, A.which(p)); A.renderStudio(); A.onboard("notes");
    } else A.renderStudio();
  }
  // velocity lane drag
  let vdrag = null;
  function onVelDown(e) {
    const p = A.part(); const bar = e.target.closest("[data-vi]"); const lane = $("#vlane"); if (!p || !lane) return;
    let ni = bar ? +bar.dataset.vi : -1;
    if (ni < 0) { const r = lane.getBoundingClientRect(); const cols = viewBars(p) * A.spb(); const st = viewStart(p) + Math.floor((e.clientX - r.left) / r.width * cols);
      ni = notesOf(p).findIndex((n) => Math.floor(n[0]) === st); }
    if (ni < 0) return;
    e.preventDefault(); lane.setPointerCapture(e.pointerId);
    const targets = A.ui.sel.has(ni) ? [...A.ui.sel] : [ni];
    vdrag = { p, targets, lane }; setVel(e);
  }
  function setVel(e) {
    const r = vdrag.lane.getBoundingClientRect(); const v = Math.round(A.clamp(1 - (e.clientY - r.top) / r.height, 0.05, 1) * 100) / 100;
    vdrag.v = v; vdrag.targets.forEach((i) => { const el = vdrag.lane.querySelector('[data-vi="' + i + '"]'); if (el) el.style.height = v * 100 + "%"; });
  }
  function onVelUp() { if (!vdrag) return; const d = vdrag; vdrag = null; A.edit(() => { d.targets.forEach((i) => { notesOf(d.p)[i][3] = d.v; }); }, { sel: true }); A.renderStudio(); }
  // drum painting
  let paint = null;
  function onCellDown(e) {
    const cell = e.target.closest(".cell"); const p = A.part(); if (!cell || !p) return;
    e.preventDefault(); const ri = +cell.dataset.r, s = +cell.dataset.s, row = A.cur(p).rows[ri];
    const ch = row.pattern[viewStart(p) + s] || "."; const val = ch === "." ? "x" : ch === "x" ? "X" : ".";
    paint = { p, val, cells: new Map([[ri + ":" + s, [ri, s]]]) }; setCell(cell, val);
    if (val !== ".") A.audition(p, 60, ri, A.which(p));
    $("#dgrid").setPointerCapture(e.pointerId);
  }
  function setCell(cell, val) { cell.classList.toggle("x", val === "x"); cell.classList.toggle("X", val === "X"); cell.setAttribute("aria-pressed", String(val !== ".")); }
  function onCellMove(e) {
    if (!paint) return; const el = document.elementFromPoint(e.clientX, e.clientY); const cell = el && el.closest && el.closest(".cell");
    if (!cell || !$("#dgrid").contains(cell)) return; const k = cell.dataset.r + ":" + cell.dataset.s;
    if (!paint.cells.has(k)) { paint.cells.set(k, [+cell.dataset.r, +cell.dataset.s]); setCell(cell, paint.val); }
  }
  function onCellUp() {
    if (!paint) return; const P = paint; paint = null; const st0 = viewStart(P.p), n = A.ctxBars() * A.spb();
    A.edit(() => { P.cells.forEach(([ri, s]) => { const r = A.cur(P.p).rows[ri]; const a = r.pattern.padEnd(n, ".").split(""); a[st0 + s] = P.val; r.pattern = a.join(""); }); });
  }

  // ---------------------------------------------------------------- keyboard shortcuts for the editor
  A.studioKey = (e) => {
    const p = A.part(); if (!p) return false; const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    const notes = p.kind === "notes" || p.kind === "line" ? notesOf(p) : null;
    if (!notes) return false;
    const steps = A.ctxBars() * A.spb();
    if (mod && k === "a") { notes.forEach((_, i) => A.ui.sel.add(i)); A.renderStudio(); return true; }
    if (k === "escape") { A.ui.sel.clear(); A.renderStudio(); return true; }
    if (mod && (k === "c" || k === "x") && A.ui.sel.size) {
      const sel = [...A.ui.sel].map((i) => notes[i]); const t0 = Math.min(...sel.map((n) => n[0]));
      clip = sel.map((n) => [n[0] - t0, n[1], n[2], n[3] ?? 0.8, n[4] || 0]);
      if (k === "x") { A.edit(() => { A.cur(p).notes = notes.filter((_, i) => !A.ui.sel.has(i)); }); A.renderStudio(); }
      A.toast(clip.length + " note" + (clip.length > 1 ? "s" : "") + (k === "x" ? " cut" : " copied")); return true;
    }
    if (mod && k === "v" && clip) {
      const at = viewStart(p); const added = [];
      A.edit(() => { clip.forEach((c) => { const st = at + c[0]; if (st < steps) { const n = [st, Math.min(c[1], steps - st), c[2], c[3]]; if (p.kind === "line") n.push(c[4]); A.cur(p).notes.push(n); added.push(A.cur(p).notes.length - 1); } }); });
      added.forEach((i) => A.ui.sel.add(i)); A.renderStudio(); return true;
    }
    if (mod && k === "d" && A.ui.sel.size) { duplicateSel(p); return true; }
    if ((k === "delete" || k === "backspace") && A.ui.sel.size) { A.edit(() => { A.cur(p).notes = notes.filter((_, i) => !A.ui.sel.has(i)); }); A.renderStudio(); return true; }
    if (A.ui.sel.size && ["arrowleft", "arrowright", "arrowup", "arrowdown"].includes(k)) {
      const rows = rollRows(p);
      A.edit(() => { [...A.ui.sel].forEach((i) => { const n = A.cur(p).notes[i];
        if (k === "arrowleft") n[0] = Math.max(0, n[0] - (e.shiftKey ? A.spb() : A.ui.snap));
        if (k === "arrowright") n[0] = Math.min(steps - n[1], n[0] + (e.shiftKey ? A.spb() : A.ui.snap));
        if (k === "arrowup" || k === "arrowdown") {
          const dir = k === "arrowup" ? 1 : -1;
          if (e.shiftKey) n[2] += 12 * dir;
          else { const sc = scaleSet(); let m = n[2] + dir; while (!A.ui.chromatic && !sc.has((((m - A.song.key.root) % 12) + 12) % 12)) m += dir; n[2] = m; }
        } }); }, { sel: true });
      if (k === "arrowup" || k === "arrowdown") A.audition(p, A.cur(p).notes[[...A.ui.sel][0]][2], 0, A.which(p));
      A.renderStudio(); return true;
    }
    return false;
  };
  function duplicateSel(p) {
    const notes = notesOf(p), sel = [...A.ui.sel].map((i) => notes[i]); const steps = A.ctxBars() * A.spb();
    const t0 = Math.min(...sel.map((n) => n[0])), t1 = Math.max(...sel.map((n) => n[0] + n[1])), span = Math.ceil((t1 - t0) / 4) * 4 || 4;
    const added = [];
    A.edit(() => { sel.forEach((n) => { const st = n[0] + span; if (st < steps) { const c = n.slice(); c[0] = st; c[1] = Math.min(c[1], steps - st); A.cur(p).notes.push(c); added.push(A.cur(p).notes.length - 1); } }); });
    A.ui.sel.clear(); added.forEach((i) => A.ui.sel.add(i)); A.renderStudio();
  }

  // ================================================================ events (bound once)
  A.bindStudio = () => {
    const root = $("#v-studio");
    root.addEventListener("pointerdown", (e) => {
      if (e.target.closest("#lane")) onLaneDown(e);
      else if (e.target.closest("#vlane")) onVelDown(e);
      else if (e.target.closest("#dgrid .cell")) onCellDown(e);
    });
    root.addEventListener("pointermove", (e) => { if (gesture) onLaneMove(e); else if (vdrag) setVel(e); else if (paint) onCellMove(e); });
    root.addEventListener("pointerup", (e) => { if (gesture) onLaneUp(e); else if (vdrag) onVelUp(e); else if (paint) onCellUp(e); });
    root.addEventListener("pointercancel", () => { gesture = null; vdrag = null; if (paint) onCellUp(); });
    root.addEventListener("click", async (e) => {
      const t = e.target;
      const ms = t.closest("[data-mute],[data-solo]");
      if (ms) { e.stopPropagation(); const id = ms.dataset.mute || ms.dataset.solo; A.edit(() => { const q = A.ctxParts().find((x) => x.id === id); if (ms.dataset.mute) q.mute = !q.mute; else q.solo = !q.solo; }); A.mixChanged(); A.renderStudio(); return; }
      const pt = t.closest("[data-part]"); if (pt) { A.ui.part = pt.dataset.part; A.ui.page = 0; A.ui.sel.clear(); A.renderStudio(); return; }
      if (t.closest("[data-menu]")) return;
      const ad = t.closest("[data-add]"); if (ad) { $("#addPartPop").classList.remove("on"); if (ad.dataset.add === "midi") $("#midiFile").click(); else if (ad.dataset.add === "audio") addAudioPart(); else if (ad.dataset.add === "preset") { const np = await A.usePartPreset(); if (np) { A.ui.part = np.id; A.ui.page = 0; A.renderStudio(); } } else addPart(ad.dataset.add); return; }
      const id_ = t.closest("[data-idea]"); if (id_) { $("#ideaPop").classList.remove("on"); idea(id_.dataset.idea); return; }
      const pg = t.closest("[data-page]"); const p = A.part();
      if (pg && p) { A.ui.page = (A.ui.page + +pg.dataset.page + pages(p)) % pages(p); A.renderStudio(); return; }
      if (!p) return;
      const pb = t.closest("[data-pat]"); if (pb) { A.ui.pat[p.id] = pb.dataset.pat; A.ui.sel.clear(); A.renderStudio(); A.scheduleRender(0); return; }
      if (t.closest("[data-newb]")) { A.edit(() => { const src = A.content(p, "A"); p.alt = A.clone({ notes: src.notes, rows: src.rows, bars_mode: src.bars_mode }); }); A.ui.pat[p.id] = "B"; A.renderStudio(); A.toast("Pattern B is a copy of A. Change it, then choose A or B per section in the Song tab.", 6000); return; }
      if (t.closest("[data-rowadd]")) { A.edit(() => { A.cur(p).rows.push({ sound: "clap", pattern: ".".repeat(A.ctxBars() * A.spb()), gain: 0.8 }); }); A.renderStudio(); return; }
      const rd = t.closest("[data-rowdel]"); if (rd) { A.edit(() => { A.cur(p).rows.splice(+rd.dataset.rowdel, 1); }); A.renderStudio(); return; }
      if (t.closest("[data-copybar]")) {
        const a = viewStart(p), w = viewBars(p) * A.spb(), steps = A.ctxBars() * A.spb();
        A.edit(() => { const c = A.cur(p);
          (c.rows || []).forEach((r) => { r.pattern = r.pattern.padEnd(steps, ".").slice(a, a + w).repeat(Math.ceil(steps / w)).slice(0, steps); });
          if (c.notes) { const keep = c.notes.filter((n) => n[0] >= a && n[0] < a + w); c.notes = []; for (let o = 0; o < steps; o += w) keep.forEach((n) => { const d = n.slice(); d[0] = n[0] - a + o; if (d[0] < steps) c.notes.push(d); }); }
        }); A.renderStudio(); A.toast("Copied to the whole loop"); return;
      }
      const oc = t.closest("[data-oct]"); if (oc) { A.ui.lowOct[p.id] += +oc.dataset.oct; A.renderStudio(); return; }
      if (t.closest("[data-clear]")) { const a = viewStart(p), w = viewBars(p) * A.spb(); A.edit(() => { A.cur(p).notes = A.cur(p).notes.filter((n) => n[0] < a || n[0] >= a + w); }); A.renderStudio(); return; }
      if (t.closest("[data-delsel]")) { A.studioKey({ key: "Delete" }); return; }
      if (t.closest("[data-dup]")) { duplicateSel(p); return; }
      if (t.closest("[data-slide]")) { A.edit(() => { [...A.ui.sel].forEach((i) => { const n = A.cur(p).notes[i]; n[4] = n[4] ? 0 : 1; }); }, { sel: true }); A.renderStudio(); return; }
      const bm = t.closest("[data-bm]"); if (bm) { A.edit(() => { const c = A.cur(p); c.bars_mode = c.bars_mode || []; while (c.bars_mode.length < A.ctxBars()) c.bars_mode.push("straight"); c.bars_mode[+bm.dataset.bm] = bm.dataset.mode; }); A.renderStudio(); return; }
      const fs = t.closest("[data-fxset]"); if (fs) { const f = p.fx[+fs.dataset.fxset]; A.edit(() => { if (f.params) delete f.params; else f.params = A.compFromAmount(f.amount ?? 0.5); }); A.renderStudio(); return; }
      const fd = t.closest("[data-fxdel]"); if (fd) { A.edit(() => { p.fx.splice(+fd.dataset.fxdel, 1); }); A.renderStudio(); return; }
      const adl = t.closest("[data-autodel]"); if (adl) { A.edit(() => { p.auto.splice(+adl.dataset.autodel, 1); }); A.renderStudio(); return; }
      if (t.closest("[data-playcue]")) { A.playContext(); return; }
      if (t.closest("#openEq")) { A.openEq(p.id); return; }
      const rs = t.closest("[data-recset]"); if (rs) { recRowSettings(p, +rs.dataset.recset); return; }
      if (t.closest("[data-clipfile]")) { const x = await A.pickAudio(90); if (x) { A.edit(() => { Object.assign(p, x); }); A.renderStudio(); } return; }
      if (t.closest("#savePartPreset")) { A.savePartPreset(p); return; }
      if (t.closest("#delPart")) { if (await A.confirm("Delete part", "Delete “" + p.name + "”? You can undo this.", "Delete")) { A.edit(() => { const arr = A.ctxParts(); arr.splice(arr.indexOf(p), 1); }); A.ui.part = null; A.renderStudio(); } return; }
    });
    root.addEventListener("keydown", (e) => { const pt = e.target.closest("[data-part]"); if (pt && (e.key === "Enter" || e.key === " ") && e.target === pt) { e.preventDefault(); pt.click(); } });
    root.addEventListener("input", (e) => {
      const t = e.target; if (t.dataset.prm) { const b = t.previousElementSibling && t.previousElementSibling.querySelector("b"); if (b) b.textContent = (+t.value).toFixed(+t.step >= 1 ? 0 : 2); }
      if (t.dataset.fxp) { const b = t.previousElementSibling && t.previousElementSibling.querySelector("b"); if (b) b.textContent = A.compFmt(t.dataset.fxp.split(":")[1], t.value); }
    });
    root.addEventListener("change", async (e) => {
      const t = e.target; const p = A.part();
      if (t.id === "ctxSel") { A.ui.ctx = t.value; A.ui.part = null; A.ui.page = 0; A.ui.sel.clear(); A.stop(); A.renderStudio(); A.scheduleRender(0); return; }
      if (t.id === "midiFile") { if (t.files[0]) importMidi(t.files[0]); t.value = ""; return; }
      if (!p) return;
      if (t.id === "noteLen") { A.ui.noteLen = +t.value; return; }
      if (t.id === "zoomSel") { A.ui.zoom = +t.value; A.ui.page = 0; A.renderStudio(); return; }
      if (t.id === "chromatic") { A.ui.chromatic = t.checked; A.renderStudio(); return; }
      if (t.dataset.prm) { A.edit(() => { const k = t.dataset.prm.split("."); let o = p; for (let i = 0; i < k.length - 1; i++) { o[k[i]] = o[k[i]] || {}; o = o[k[i]]; } o[k[k.length - 1]] = +t.value; }); return; }
      if (t.dataset.fx) { A.edit(() => { p.fx[+t.dataset.fx].amount = +t.value; }); return; }
      if (t.dataset.fxp) { const [i, k] = t.dataset.fxp.split(":"); A.edit(() => { p.fx[+i].params[k] = +t.value; }); return; }
      if (t.dataset.rowsound) { const ri = +t.dataset.rowsound;
        if (t.value === "__cur") return;
        if (t.value === "__rec") { const x = await A.pickAudio(30); if (x) { A.edit(() => { Object.assign(A.cur(p).rows[ri], x, { sound: "rec", rec: {} }); }); A.audition(p, 60, ri, A.which(p)); } A.renderStudio(); return; }
        A.edit(() => { const r = A.cur(p).rows[ri]; r.sound = t.value; delete r.media; delete r.media_name; delete r.rec; }); A.audition(p, 60, ri, A.which(p)); A.renderStudio(); return; }
      if (t.id === "clipBars" || t.id === "clipFit" || t.id === "clipTrim" || t.id === "clipPitch" || t.id === "clipRev") {
        A.edit(() => { const c = p.clip = p.clip || {};
          if (t.id === "clipBars") c.bars = t.value === "auto" ? "auto" : +t.value; if (t.id === "clipFit") c.fit = t.value;
          if (t.id === "clipTrim") c.trim = +t.value; if (t.id === "clipPitch") c.pitch = +t.value; if (t.id === "clipRev") c.reverse = t.checked; });
        A.renderStudio(); return; }
      if (t.dataset.rowgain) { A.edit(() => { A.cur(p).rows[+t.dataset.rowgain].gain = +t.value; }); return; }
      if (t.id === "partName") { A.edit(() => { p.name = t.value.trim() || KIND[p.kind]; }, { render: false }); A.renderStudio(); return; }
      if (t.id === "voiceSel") { A.edit(() => { p.voice = t.value; p.params = {}; }); A.renderStudio(); const n = (A.cur(p).notes || [])[0]; A.audition(p, n ? n[2] : 60, 0, A.which(p)); return; }
      if (t.id === "flavour") { A.edit(() => { p.flavour = +t.value; }); return; }
      if (t.id === "fxAdd" && t.value) { A.edit(() => { p.fx.push({ type: t.value, amount: 0.5 }); }); A.renderStudio(); return; }
      if (t.id === "autoAdd" && t.value) { const def = (A.cat.auto.find((a) => a.id === t.value) || {}).default ?? 0.5; A.edit(() => { p.auto.push({ param: t.value, points: [[0, def], [A.ctxBars() * A.spb() - 1, def]] }); }); A.renderStudio(); return; }
      if (t.id === "layerSel") { A.edit(() => { p.layer = t.value; }, { render: false }); return; }
    });
  };

  // set the loop length, stretching patterns / notes to fit
  A.setBars = (nb) => {
    A.edit((s) => {
      const ns = nb * A.spb(), os = s.bars * A.spb();
      const fit = (c) => {
        (c.rows || []).forEach((r) => { let q = r.pattern; while (q.length < ns) q += r.pattern.slice(0, os); r.pattern = q.slice(0, ns); });
        if (c.notes) { const out = []; for (let o = 0; o < ns; o += os) c.notes.forEach((n) => { if (n[0] + o < ns) { const d = n.slice(); d[0] += o; out.push(d); } }); c.notes = out.filter((n) => n[0] < ns); }
        if (c.bars_mode) { const m = []; for (let i = 0; i < nb; i++) m.push(c.bars_mode[i % c.bars_mode.length]); c.bars_mode = m; }
      };
      s.parts.forEach((p) => { fit(p); if (p.alt) fit(p.alt); (p.auto || []).forEach((l) => { const pts = []; for (let o = 0; o < ns; o += os) l.points.forEach((q) => { if (q[0] + o < ns) pts.push([q[0] + o, q[1]]); }); l.points = pts; }); });
      s.bars = nb;
    });
    A.ui.page = 0;
  };
})();
