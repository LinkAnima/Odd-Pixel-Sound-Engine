// Odd Pixel Sound Engine — metronome and count-in. The click follows whatever is playing (loop, song, cue),
// accents the first beat of each bar, and goes straight to the speakers: never into the meters or an export.
// Starting a MIDI recording from stop counts in one bar first. Key: K.
(() => {
  const A = App, $ = A.$;
  let on = false, timer = 0, out = null, bufs = null, last = -1, countUntil = 0;
  const LOOK = 0.15;

  function clicks() {
    if (bufs) return bufs; const c = A.ctx();
    const make = (hz, lvl) => { const n = Math.round(0.035 * c.sampleRate), b = c.createBuffer(1, n, c.sampleRate), d = b.getChannelData(0);
      for (let i = 0; i < n; i++) { const t = i / c.sampleRate; d[i] = Math.sin(2 * Math.PI * hz * t) * Math.exp(-t * 90) * lvl; } return b; };
    out = c.createGain(); out.gain.value = A.store.get("ops.clickVol", 0.6); out.connect(c.destination);
    return (bufs = { hi: make(1760, 0.9), lo: make(1320, 0.6) });
  }
  function tick(at, accent) { const c = A.ctx(), s = c.createBufferSource(); s.buffer = clicks()[accent ? "hi" : "lo"]; s.connect(out); s.start(at); }
  // clicks fall on the counted beats of the time signature: quarter notes in x/4, the groups of eighths in x/8
  // (6/8: two, 7/8: 2+2+3), with the first beat of each bar accented
  function schedule() {
    const p = A.au.playing; if (!on || !A.song || !p || !(p === "loop" || p === "song" || p.startsWith("cue:"))) return;
    const c = A.ctx(), now = c.currentTime, pos = A.posSec(); if (pos < 0) return;
    if (now < countUntil) return; // the count-in is still clicking
    const step = 15 / (+A.song.bpm || 120), barLen = A.spb() * step, groups = A.beatsAt(), d = A.au.buf.duration, reg = A.au.region;
    const end = reg ? reg[1] : A.au.loopPlay ? d : Infinity;
    let tNext = Infinity, accent = false;
    for (let kb = Math.floor(pos / barLen); kb <= Math.floor(pos / barLen) + 1 && tNext === Infinity; kb++)
      for (const g of groups) { const t = kb * barLen + g * step; if (t >= pos - 1e-4) { tNext = t; accent = g === 0; break; } }
    if (tNext >= end - 1e-4) { tNext = end; accent = true; } // wraps to the loop's start: a bar line
    const at = now + (tNext - pos);
    if (at - now > LOOK || at <= last + step) return;
    last = at; tick(at, accent);
  }
  function run() { clearInterval(timer); timer = on ? setInterval(schedule, 25) : 0; }
  function render() { const b = $("#clickBtn"); if (!b) return; b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); }

  A.toggleClick = (v) => { on = v === undefined ? !on : v; A.store.set("ops.click", on); last = -1; clicks(); run(); render(); };
  // count in one bar, then start the loop exactly on the next downbeat (used when recording from stop)
  A.countIn = async () => {
    const gen = A.playGen, c = A.ctx(); await c.resume(); clicks(); const step = 15 / (+A.song.bpm || 120), t = c.currentTime + 0.1, bar = A.spb() * step;
    A.beatsAt().forEach((g, i) => tick(t + g * step, i === 0));
    countUntil = t + bar - 0.01; last = t + A.beatsAt().slice(-1)[0] * step;
    if (!A.au.loopBuf) { A.status("Rendering", true); if (!A.renderBusy()) A.renderNow(); await A.whenRendered(); }
    if (gen !== A.playGen) return; // stopped (or something else started) during the count-in
    if (A.au.loopBuf) A.play("loop", A.au.loopBuf, true, { when: Math.max(t + bar, c.currentTime + 0.03) });
  };

  A.bindMetronome = () => {
    $("#clickBtn").addEventListener("click", () => A.toggleClick());
    A.on("playstate", () => { last = -1; });
    if (A.store.get("ops.click", false)) A.toggleClick(true); else render();
  };
})();
