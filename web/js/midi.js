// Odd Pixel Sound Engine — MIDI: import Standard MIDI Files, and play / record from a MIDI keyboard.
(() => {
  const A = App;

  // ---------------------------------------------------------------- Standard MIDI File parser (types 0 and 1)
  A.parseMidi = (buf) => {
    const d = new DataView(buf); let p = 0;
    const str = (n) => { let s = ""; for (let i = 0; i < n; i++) s += String.fromCharCode(d.getUint8(p + i)); p += n; return s; };
    const u32 = () => { const v = d.getUint32(p); p += 4; return v; }, u16 = () => { const v = d.getUint16(p); p += 2; return v; };
    const vlq = () => { let v = 0, b; do { b = d.getUint8(p++); v = (v << 7) | (b & 0x7f); } while (b & 0x80); return v; };
    if (d.byteLength < 14 || str(4) !== "MThd") throw new Error("not a MIDI file");
    const hl = u32(); const fmt = u16(), ntr = u16(), div = u16(); p += hl - 6;
    if (div & 0x8000) throw new Error("SMPTE-timed MIDI files aren't supported");
    let tempo = 500000, meter = null; const tracks = [];
    try {
    for (let t = 0; t < ntr && p < d.byteLength; t++) {
      if (str(4) !== "MTrk") break; const len = u32(); const end = p + len;
      let tick = 0, status = 0, name = ""; const on = {}; const notes = [];
      while (p < end) {
        tick += vlq(); const b = d.getUint8(p);
        if (b === 0xff) { p++; const mt = d.getUint8(p++); const ml = vlq();   // meta events leave running status alone
          if (mt === 0x51 && ml === 3) tempo = (d.getUint8(p) << 16) | (d.getUint8(p + 1) << 8) | d.getUint8(p + 2);
          if (mt === 0x58 && ml >= 2 && meter === null) meter = d.getUint8(p) + "/" + Math.pow(2, d.getUint8(p + 1));
          if (mt === 0x03) { name = ""; for (let i = 0; i < ml; i++) name += String.fromCharCode(d.getUint8(p + i)); }
          p += ml; continue; }
        if (b === 0xf0 || b === 0xf7) { p++; p += vlq(); continue; }
        if (b & 0x80) { status = b; p++; } else if (!status) { p = end; break; }
        const type = status & 0xf0, ch = status & 0x0f;
        const a = d.getUint8(p++); const b2 = (type === 0xc0 || type === 0xd0) ? 0 : d.getUint8(p++);
        if (type === 0x90 && b2 > 0) { on[ch + ":" + a] = { tick, vel: b2 / 127 }; }
        else if (type === 0x80 || (type === 0x90 && b2 === 0)) {
          const k = ch + ":" + a; const o = on[k]; if (o) { notes.push({ ch, midi: a, start: o.tick, len: Math.max(1, tick - o.tick), vel: o.vel }); delete on[k]; }
        }
      }
      p = end; if (notes.length) tracks.push({ name: name.trim(), notes });
    }
    } catch (e) {
      if (!(e instanceof RangeError)) throw e;
      if (!tracks.length) throw new Error("the file is damaged or cut short");   // keep whatever tracks did read
    }
    return { format: fmt, division: div, bpm: Math.round(60000000 / tempo), meter, tracks };
  };

  const GM_DRUMS = { 35: "kick", 36: "kick", 37: "rim", 38: "snare", 40: "snare", 39: "clap", 42: "hat", 44: "hat", 46: "ohat",
    49: "crash", 57: "crash", 51: "ride", 59: "ride", 41: "tom", 43: "tom", 45: "tom", 47: "tom", 48: "tom", 50: "tom", 56: "metal", 70: "shaker", 62: "conga_hi", 63: "conga_hi", 64: "conga_lo" };

  // Turn a parsed MIDI file into new parts (16th-note grid, wrapped into the loop length). spb: steps in a bar.
  A.midiToParts = (m, bars, spb = 16) => {
    const steps = bars * spb, per = m.division / 4, parts = [];
    let longest = 0;
    m.tracks.forEach((t, ti) => {
      const drums = t.notes.every((n) => n.ch === 9);
      t.notes.forEach((n) => { longest = Math.max(longest, (n.start + n.len) / per); });
      if (drums) {
        const rows = {};
        t.notes.forEach((n) => { const s = GM_DRUMS[n.midi]; if (!s) return; const st = Math.round(n.start / per);
          if (st >= steps) return; const r = rows[s] || (rows[s] = Array(steps).fill(".")); r[st] = n.vel > 0.75 ? "X" : "x"; });
        if (Object.keys(rows).length) parts.push({ id: A.uid(), name: t.name || "MIDI drums", kind: "drums", gain: 0.9, layer: "rhythm",
          rows: Object.entries(rows).map(([sound, r]) => ({ sound, pattern: r.join(""), gain: 0.9 })) });
        return;
      }
      const notes = t.notes.map((n) => [Math.round(n.start / per), Math.max(1, Math.round(n.len / per)), n.midi, Math.round(n.vel * 100) / 100])
        .filter((n) => n[0] < steps).map((n) => [n[0], Math.min(n[1], steps - n[0]), n[2], n[3]]);
      if (!notes.length) return;
      const avg = notes.reduce((a, n) => a + n[2], 0) / notes.length;
      const poly = new Set(notes.map((n) => n[0])).size < notes.length * 0.7;
      parts.push({ id: A.uid(), name: t.name || "MIDI " + (ti + 1), kind: "notes", gain: 0.75,
        voice: avg < 50 ? "fm_bass" : poly ? "warm_pad" : "pluck", layer: avg < 50 ? "bass" : poly ? "harmony" : "lead", params: {}, notes });
    });
    return { parts, neededBars: Math.ceil(longest / spb) };
  };

  // ---------------------------------------------------------------- MIDI keyboard (Web MIDI, where the browser allows it)
  A.midiIn = { on: false, rec: false, held: {} };
  A.midiSupported = () => typeof navigator.requestMIDIAccess === "function";
  A.enableMidi = async () => {
    if (!A.midiSupported()) { A.toast("This browser can't use MIDI keyboards. Chrome and Edge can; Safari can't."); return false; }
    try {
      const acc = await navigator.requestMIDIAccess();
      const hook = () => acc.inputs.forEach((inp) => { inp.onmidimessage = A.midiIn.on ? onMsg : null; });
      A.midiIn.on = true; A.midiIn.acc = acc; hook(); acc.onstatechange = hook;
      const n = Array.from(acc.inputs.values()).length;
      A.toast(n ? "MIDI keyboard connected (" + n + " input" + (n > 1 ? "s" : "") + ")." : "MIDI is on. Plug in a keyboard to play.");
      return true;
    } catch (e) { A.toast("MIDI access was refused or isn't allowed in this view."); return false; }
  };
  A.disableMidi = () => {
    const m = A.midiIn; m.on = false; m.rec = false; m.held = {};
    if (m.acc) { m.acc.onstatechange = null; m.acc.inputs.forEach((inp) => { inp.onmidimessage = null; }); }
  };
  function onMsg(e) {
    const [st, note, vel] = e.data; const type = st & 0xf0;
    const p = A.part(); if (!p || (p.kind !== "notes" && p.kind !== "line")) return;
    if (type === 0x90 && vel > 0) {
      A.audition(p, note, 0, A.which(p));
      if (A.midiIn.rec && A.au.playing === "loop") { const steps = A.ctxBars() * A.spb(); A.midiIn.held[note] = { step: Math.round(A.pos() * steps) % steps, vel: vel / 127 }; }
    } else if (type === 0x80 || (type === 0x90 && vel === 0)) {
      const h = A.midiIn.held[note]; if (!h) return; delete A.midiIn.held[note];
      const steps = A.ctxBars() * A.spb(); let end = Math.round(A.pos() * steps) % steps; let len = end - h.step; if (len <= 0) len += steps;
      A.edit(() => { const n = [h.step, Math.max(1, Math.min(len, A.spb())), note, Math.round(h.vel * 100) / 100]; if (p.kind === "line") n.push(0); A.cur(p).notes.push(n); });
    }
  }
})();
