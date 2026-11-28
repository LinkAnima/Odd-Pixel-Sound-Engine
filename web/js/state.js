// Odd Pixel Sound Engine — project state: the open song, undo/redo, saving, version history, rendering.
(() => {
  const A = App;
  A.song = null;
  A.projects = {};
  A.examples = [];
  // ui.ctx: "loop" (the main loop) or a cue id — the Loop editor edits whichever is selected
  A.ui = { view: "projects", ctx: "loop", part: null, page: 0, zoom: 1, noteLen: 2, lowOct: {}, pat: {}, sel: new Set(), snap: 1 };
  const undo = [], redo = [];

  // ---------------------------------------------------------------- song format (older projects are upgraded here)
  A.normalize = (s) => {
    if (!A.METERS[s.meter]) s.meter = "4/4";
    s.parts = s.parts || []; s.mix = s.mix || { verb: 2.2, master: "game", lufs: -16 };
    s.song = s.song || { sections: [], transitions: true };
    s.song.sections = s.song.sections || []; s.song.automation = s.song.automation || [];
    s.song.sections.forEach((sec) => { sec.parts = sec.parts || {}; Object.keys(sec.parts).forEach((k) => { if (sec.parts[k] === true) sec.parts[k] = "A"; }); });
    s.cues = s.cues || []; s.sfx = s.sfx || [];
    const fixPart = (p) => { p.auto = p.auto || []; p.fx = p.fx || []; p.send = p.send || {};
      if (p.kind === "drums") p.rows = p.rows || []; if (p.kind === "notes" || p.kind === "line") p.notes = p.notes || []; };
    s.parts.forEach(fixPart); s.cues.forEach((c) => (c.parts || (c.parts = [])).forEach(fixPart));
    return s;
  };
  A.blankSong = (name) => A.normalize({
    id: A.uid(), name: name || "Untitled project", bpm: 120, bars: 4, swing: 0, seed: A.rseed(), key: { root: 57, mode: "minor" },
    parts: [{ id: A.uid(), name: "Drums", kind: "drums", gain: 0.9, layer: "rhythm", rows: [
      { sound: "kick", pattern: ".".repeat(64), gain: 1 }, { sound: "snare", pattern: ".".repeat(64), gain: 0.9 },
      { sound: "hat", pattern: ".".repeat(64), gain: 0.5 }] }],
    song: { sections: [{ name: "Intro", bars: 4, type: "intro", parts: {} }, { name: "Main", bars: 8, type: "drop", parts: {} }], transitions: true, automation: [] },
  });

  // ---------------------------------------------------------------- context: the main loop or a cue
  A.cue = () => (A.ui.ctx === "loop" || !A.song ? null : A.song.cues.find((c) => c.id === A.ui.ctx) || null);
  // time signatures: steps (16th notes) per bar, and where each counted beat starts (x/8: groups of eighths)
  A.METERS = { "4/4": [16, [0, 4, 8, 12]], "3/4": [12, [0, 4, 8]], "2/4": [8, [0, 4]], "5/4": [20, [0, 4, 8, 12, 16]],
    "6/8": [12, [0, 6]], "7/8": [14, [0, 4, 8]], "12/8": [24, [0, 6, 12, 18]] };
  A.meter = () => (A.song && A.METERS[A.song.meter] ? A.song.meter : "4/4");
  A.spb = () => A.METERS[A.meter()][0];
  A.beatsAt = () => A.METERS[A.meter()][1];
  A.barSec = () => (A.spb() * 15) / (A.song ? +A.song.bpm : 120);
  // notes / drum patterns from bars of `src` steps into bars of `dst` steps (what changing the time signature does):
  // a note that starts past the end of a shorter bar goes, one that rings past it is cut at the bar line
  A.fitSteps = (notes, src, dst) => { if (src === dst) return notes; const out = [];
    for (const n of notes) { const b = Math.floor(n[0] / src), l = n[0] - b * src; if (l >= dst) continue; const m = n.slice();
      m[0] = b * dst + l; m[1] = Math.abs(l + n[1] - src) < 1e-6 ? dst - l : Math.min(n[1], dst - l); out.push(m); } return out; };
  A.fitPattern = (pat, src, dst, bars) => { if (src === dst) return pat; let o = "";
    for (let b = 0; b < bars; b++) { const bar = ((pat || "").slice(b * src, (b + 1) * src) + ".".repeat(src)).slice(0, src); o += dst <= src ? bar.slice(0, dst) : bar + ".".repeat(dst - src); } return o; };
  A.setMeter = (m) => {
    if (!A.METERS[m] || m === A.meter()) return;
    const src = A.spb(), dst = A.METERS[m][0]; let lost = 0;
    A.edit((s) => {
      const fitC = (c, bars) => { if (!c) return; if (c.notes) { const k = A.fitSteps(c.notes, src, dst); lost += c.notes.length - k.length; c.notes = k; }
        (c.rows || []).forEach((r) => { r.pattern = A.fitPattern(r.pattern, src, dst, bars); }); };
      const fitPart = (p, bars) => { fitC(p, bars); fitC(p.alt, bars);
        (p.auto || []).forEach((l) => { l.points = l.points.map((q) => { const b = Math.floor(q[0] / src), x = q[0] - b * src; return [b * dst + Math.min(x, dst - 0.25), q[1]]; }); }); };
      s.parts.forEach((p) => fitPart(p, s.bars));
      (s.cues || []).forEach((c) => (c.parts || []).forEach((p) => fitPart(p, Math.ceil(c.bars || 1))));
      s.meter = m;
    });
    A.ui.page = 0;
    if (lost) A.toast(lost + " note" + (lost > 1 ? "s" : "") + " past the end of the shorter bar " + (lost > 1 ? "were" : "was") + " removed. Undo brings " + (lost > 1 ? "them" : "it") + " back.", 6000);
  };
  A.ctxParts = () => { const c = A.cue(); return c ? c.parts : (A.song ? A.song.parts : []); };
  A.ctxBars = () => { const c = A.cue(); return c ? Math.max(1, Math.ceil(c.bars)) : (A.song ? A.song.bars : 4); };
  A.part = () => A.ctxParts().find((p) => p.id === A.ui.part) || null;
  A.which = (p) => (A.cue() ? "A" : (A.ui.pat[p.id] === "B" && p.alt ? "B" : "A"));
  A.content = (p, which) => (which === "B" && p.alt ? p.alt : p);
  A.cur = (p) => A.content(p, A.which(p));   // the pattern being edited
  A.renderSong = () => { const s = A.clone(A.song); s.view_patterns = A.clone(A.ui.pat); return s; };
  A.ctxSong = () => { const c = A.cue(); if (!c) return A.renderSong(); const s = A.clone(A.song); s.parts = A.clone(c.parts); s.bars = A.ctxBars(); return s; };

  // ---------------------------------------------------------------- editing
  A.edit = (fn, opts = {}) => {
    if (!A.song) return;
    undo.push(JSON.stringify(A.song)); if (undo.length > 120) undo.shift(); redo.length = 0;
    fn(A.song); A.save(); A.dirtyHistory = true;
    if (opts.sel !== true) A.ui.sel.clear();
    if (opts.render !== false) A.scheduleRender();
    A.emit("changed", opts);
  };
  A.undo = () => { if (!undo.length) { A.toast("Nothing to undo"); return; } redo.push(JSON.stringify(A.song)); A.song = A.normalize(JSON.parse(undo.pop())); A.ui.sel.clear(); A.save(); A.scheduleRender(); A.emit("changed", { history: true }); };
  A.redo = () => { if (!redo.length) { A.toast("Nothing to redo"); return; } undo.push(JSON.stringify(A.song)); A.song = A.normalize(JSON.parse(redo.pop())); A.ui.sel.clear(); A.save(); A.scheduleRender(); A.emit("changed", { history: true }); };

  // ---------------------------------------------------------------- saving
  let diskTimer = null;
  A.save = () => {
    if (!A.song) return; A.song.updated = Date.now(); A.projects[A.song.id] = A.song;
    if (A.DESK) { const s = A.song; clearTimeout(diskTimer); diskTimer = setTimeout(() => A.api("api/project/save", { song: s }).catch((e) => A.toast("Couldn't save to disk: " + e.message)), 400); return; }
    if (!A.store.set("ops.projects", A.projects)) A.toast("This browser's storage is full: export a project file to keep your work.", 6000);
    A.store.set("ops.current", A.song.id);
  };
  A.openSong = (s) => {
    A.ui.songLoop = null;
    A.song = A.normalize(s); A.ui.ctx = "loop"; A.ui.part = s.parts[0] ? s.parts[0].id : null; A.ui.page = 0; A.ui.pat = {}; A.ui.sel.clear();
    undo.length = 0; redo.length = 0; A.stop(); A.au.loopBuf = null; A.au.songBuf = null; A.au.stats = null; A.au.songStats = null;
    A.save(); A.snapshot(true); A.scheduleRender(0); A.emit("opened"); A.onboard("open");
  };

  // ---------------------------------------------------------------- version history (autosaved snapshots)
  const HKEEP = 25, HEVERY = 3 * 60 * 1000;
  A.snapshot = (force) => {
    if (!A.song || (!force && !A.dirtyHistory)) return;
    A.dirtyHistory = false; const s = A.clone(A.song);
    if (A.DESK) { A.api("api/history/save", { song: s }).catch(() => {}); return; }
    const key = "ops.hist." + s.id; const h = A.store.get(key, []);
    if (h.length && JSON.stringify(h[0].song.parts) === JSON.stringify(s.parts) && h[0].song.bpm === s.bpm) return;
    h.unshift({ stamp: Date.now(), song: s }); while (h.length > HKEEP) h.pop();
    while (!A.store.set(key, h) && h.length > 3) h.pop();
  };
  setInterval(() => A.snapshot(false), HEVERY);
  window.addEventListener("beforeunload", () => A.snapshot(false));
  A.history = async () => {
    if (!A.song) return [];
    if (A.DESK) { const list = await A.api("api/history/list", { id: A.song.id }); return list.map((h) => ({ stamp: h.stamp, song: h.song, t: Date.parse(h.stamp.replace(/(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)/, "$1-$2-$3T$4:$5:$6")) })); }
    return A.store.get("ops.hist." + A.song.id, []).map((h) => ({ stamp: h.stamp, song: h.song, t: h.stamp }));
  };
  A.restore = (s) => { A.snapshot(true); A.edit((song) => { const keep = song.id; Object.keys(song).forEach((k) => delete song[k]); Object.assign(song, A.clone(s)); song.id = keep; A.normalize(song); }, { history: true }); A.toast("Restored. Undo (Ctrl+Z) brings back what you had."); };

  // ---------------------------------------------------------------- rendering (latest request wins)
  let timer = null, rendering = false, again = false, pending = false;
  A.scheduleRender = (delay = 350) => { clearTimeout(timer); pending = true; timer = setTimeout(A.renderNow, delay); };
  A.renderBusy = () => pending || rendering;
  // resolves after the render that reflects every edit so far
  A.whenRendered = () => (A.renderBusy() ? new Promise((res) => { const f = () => { if (!A.renderBusy()) { A.off("rendered", f); A.off("renderFailed", f); res(); } }; A.on("rendered", f); A.on("renderFailed", f); }) : Promise.resolve());
  A.renderNow = async () => {
    clearTimeout(timer); pending = false;
    if (!A.engineReady || !A.song) return;
    if (rendering) { again = true; return; }
    rendering = true; again = false;
    const cue = A.cue();
    A.status(cue ? "Rendering cue" : "Rendering", true);
    try {
      const r = cue ? await A.call("render_cue", A.renderSong(), cue.id) : await A.call("render", A.renderSong(), "loop");
      const buf = A.toBuffer(r);
      if (cue) { A.au.cueBuf = buf; A.au.cueStats = r.stats; A.au.cueFor = cue.id; }
      else { if (A.au.playing === "loop") A.swapLoop(buf); A.au.loopBuf = buf; A.au.stats = r.stats; }
      A.status("Rendered in " + (r.stats.render_ms / 1000).toFixed(1) + " s");
      rendering = false; if (again) A.renderNow(); else A.emit("rendered", { cue: !!cue });
    } catch (e) { rendering = false; A.status("Render failed"); A.toast(e.message.slice(0, 220), 6000); if (again) A.renderNow(); else A.emit("renderFailed"); }
  };

  // ---------------------------------------------------------------- getting started checklist
  A.onboard = (step) => { const o = A.store.get("ops.onboard", {}); if (o[step]) return; o[step] = Date.now(); A.store.set("ops.onboard", o); A.emit("onboard", step); };
})();
