// Odd Pixel Sound Engine — reference track: load a finished track you like and flip between it (B) and your
// mix (A) while it plays. With "Match loudness" (on by default) the reference is turned down or up to your
// mix's loudness, so you compare tone and balance, not volume: louder always sounds "better" at first.
// The reference runs alongside your music, so each keeps its place when you switch. Key: R.
// It's kept for this session only; it never goes into the project or an export.
(() => {
  const A = App, $ = A.$, esc = A.esc;
  let ref = null, src = null, gain = null, side = "A", match = true;

  // integrated loudness of a buffer (BS.1770: K-weighting, 400 ms blocks every 100 ms, gated)
  async function loudness(buf) {
    const oc = new OfflineAudioContext(2, buf.length, buf.sampleRate), s = oc.createBufferSource(); s.buffer = buf;
    const hp = oc.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 38.135; hp.Q.value = 20 * Math.log10(0.50033);
    const sh = oc.createBiquadFilter(); sh.type = "highshelf"; sh.frequency.value = 1500; sh.gain.value = 4;
    s.connect(hp); hp.connect(sh); sh.connect(oc.destination); s.start();
    const k = await oc.startRendering(), L = k.getChannelData(0), R = k.getChannelData(Math.min(1, k.numberOfChannels - 1));
    const blk = Math.round(0.4 * buf.sampleRate), hop = Math.round(0.1 * buf.sampleRate), cL = new Float64Array(L.length + 1);
    for (let i = 0; i < L.length; i++) cL[i + 1] = cL[i] + L[i] * L[i] + (buf.numberOfChannels > 1 ? R[i] * R[i] : L[i] * L[i]);
    const ms = []; for (let i = 0; i + blk <= L.length; i += hop) ms.push((cL[i + blk] - cL[i]) / blk);
    const lu = (e) => -0.691 + 10 * Math.log10(Math.max(e, 1e-12)), mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
    const g = ms.filter((e) => lu(e) > -70); if (!g.length) return -Infinity;
    const rel = lu(mean(g)) - 10, g2 = g.filter((e) => lu(e) > rel); return g2.length ? lu(mean(g2)) : -Infinity;
  }

  function mixLufs() {
    let s = A.au.playing === "song" ? A.au.songStats : A.au.stats; if (typeof s === "string") try { s = JSON.parse(s); } catch (e) { s = null; }
    return s && s.lufs != null ? s.lufs : A.song && A.song.mix ? +(A.song.mix.lufs ?? -16) : -16;
  }
  const refGain = () => (match && ref && Number.isFinite(ref.lufs) ? Math.min(Math.pow(10, (mixLufs() - ref.lufs) / 20), 4) : 1);
  function apply() { // crossfade the two in 30 ms
    const c = A.ctx(), t = c.currentTime;
    A.appOut().gain.setTargetAtTime(side === "B" && ref ? 0 : 1, t, 0.01);
    if (gain) gain.gain.setTargetAtTime(side === "B" ? refGain() : 0, t, 0.01);
    const mb = $("#metersBtn"); if (mb) { mb.textContent = side === "B" && ref ? "METERS · REF" : "METERS"; mb.classList.toggle("refon", side === "B" && !!ref); }
    render();
  }
  function startRef() {
    if (!ref || src) return; const c = A.ctx();
    gain = gain || (() => { const g = c.createGain(); g.gain.value = 0; g.connect(A.master()); return g; })();
    src = c.createBufferSource(); src.buffer = ref.buf; src.loop = true; src.connect(gain);
    src.start(c.currentTime + 0.03, ref.pos % ref.buf.duration); ref.t0 = c.currentTime + 0.03 - ref.pos;
  }
  function stopRef() { if (!src) return; const c = A.ctx(); ref.pos = (c.currentTime - ref.t0) % ref.buf.duration; try { src.stop(); } catch (e) {} src.disconnect(); src = null; }

  function render() {
    const box = $("#refBox"); if (!box) return;
    if (!ref) { box.innerHTML = '<span class="lab">Reference</span><button class="chip" id="refLoad">LOAD A TRACK…</button><small style="color:var(--muted)">Compare your mix with a track you like (A/B).</small>'; return; }
    const diff = Number.isFinite(ref.lufs) ? (mixLufs() - ref.lufs) : 0;
    box.innerHTML = '<span class="lab">Reference</span>' +
      '<div class="mt-seg ab" role="group" aria-label="Listen to"><button class="chip' + (side === "A" ? " on" : "") + '" data-ab="A" aria-pressed="' + (side === "A") + '" title="Your mix">A · MIX</button>' +
      '<button class="chip' + (side === "B" ? " on" : "") + '" data-ab="B" aria-pressed="' + (side === "B") + '" title="The reference track (key R)">B · REF</button></div>' +
      '<span class="refname" title="' + esc(ref.name) + '">' + esc(ref.name) + '</span><small class="mono" style="color:var(--muted)">' + (Number.isFinite(ref.lufs) ? ref.lufs.toFixed(1) + " LUFS" : "") +
      (match && Number.isFinite(ref.lufs) ? " · played at " + (diff > 0 ? "+" : "") + Math.min(diff, 12).toFixed(1) + " dB" : "") + "</small>" +
      '<label class="eqon"><input type="checkbox" id="refMatch"' + (match ? " checked" : "") + "> Match loudness</label>" +
      '<button class="x" id="refRemove" aria-label="Remove the reference track">✕</button>';
  }

  async function load(file) {
    try {
      A.toast("Loading the reference…", 2000);
      const buf = await A.ctx().decodeAudioData(await file.arrayBuffer());
      stopRef(); ref = { name: file.name.replace(/\.[^.]+$/, ""), buf, lufs: await loudness(buf), pos: 0, t0: 0 };
      if (A.au.playing) startRef(); side = "A"; apply();
    } catch (e) { A.toast("Couldn't open that file as audio. Try WAV, FLAC, MP3 or OGG."); }
  }
  A.toggleRef = (to) => {
    if (!ref) return false;
    side = to || (side === "A" ? "B" : "A");
    if (side === "B" && !A.au.playing) A.playContext();
    apply(); return true;
  };
  A.refSide = () => (ref ? side : null);

  A.bindReference = () => {
    const panel = $("#meters"), file = $("#refFile");
    file.addEventListener("change", () => { if (file.files[0]) load(file.files[0]); file.value = ""; });
    panel.addEventListener("click", (e) => {
      if (e.target.closest("#refLoad")) { file.click(); return; }
      const ab = e.target.closest("[data-ab]"); if (ab) { A.toggleRef(ab.dataset.ab); return; }
      if (e.target.closest("#refRemove")) { stopRef(); ref = null; side = "A"; apply(); }
    });
    panel.addEventListener("change", (e) => { if (e.target.id === "refMatch") { match = e.target.checked; apply(); } });
    A.on("playstate", () => { if (!ref) return; if (A.au.playing) startRef(); else stopRef(); apply(); });
    A.on("rendered", () => { if (ref && side === "B") apply(); else render(); });
    render();
  };
})();
