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
  const beatLen = () => 60 / (+A.song.bpm || 120);

  function schedule() {
    const p = A.au.playing; if (!on || !A.song || !p || !(p === "loop" || p === "song" || p.startsWith("cue:"))) return;
    const c = A.ctx(), now = c.currentTime, pos = A.posSec(); if (pos < 0) return;
    const bl = beatLen(), d = A.au.buf.duration, reg = A.au.region;
    if (now < countUntil) return; // the count-in is still clicking
    let k = Math.ceil(pos / bl - 1e-6), tNext = k * bl;
    const end = reg ? reg[1] : A.au.loopPlay ? d : Infinity;
    if (tNext >= end - 1e-4) { tNext = end; k = Math.round((reg ? reg[0] : 0) / bl); } // wraps to the loop's start
    const at = now + (tNext - pos);
    if (at - now > LOOK || at <= last + bl * 0.5) return;
    last = at; tick(at, ((k % 4) + 4) % 4 === 0);
  }
  function run() { clearInterval(timer); timer = on ? setInterval(schedule, 25) : 0; }
  function render() { const b = $("#clickBtn"); if (!b) return; b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); }

  A.toggleClick = (v) => { on = v === undefined ? !on : v; A.store.set("ops.click", on); last = -1; clicks(); run(); render(); };
  // count in one bar, then start the loop exactly on the next downbeat (used when recording from stop)
  A.countIn = async () => {
    const c = A.ctx(); await c.resume(); clicks(); const bl = beatLen(), t = c.currentTime + 0.1;
    for (let i = 0; i < 4; i++) tick(t + i * bl, i === 0);
    countUntil = t + 4 * bl - 0.01; last = t + 3 * bl;
    if (!A.au.loopBuf) { A.status("Rendering", true); if (!A.renderBusy()) A.renderNow(); await A.whenRendered(); }
    if (A.au.loopBuf) A.play("loop", A.au.loopBuf, true, { when: t + 4 * bl });
  };

  A.bindMetronome = () => {
    $("#clickBtn").addEventListener("click", () => A.toggleClick());
    A.on("playstate", () => { last = -1; });
    if (A.store.get("ops.click", false)) A.toggleClick(true); else render();
  };
})();
