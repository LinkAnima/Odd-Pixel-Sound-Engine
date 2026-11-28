// Odd Pixel Sound Engine — Export: loop, song, long / album versions, layers, stems, MIDI, cues, SFX, Godot package.
(() => {
  const A = App, $ = A.$, esc = A.esc;
  let downloads = null, readyZip = null, lastPath = null;
  const OPTS = [
    ["loop", "Seamless loop", "The mix, cut exactly to the loop length.", true],
    ["song", "Full song", "The arrangement from the Song tab.", false],
    ["long", "Long loop", "A longer loop that varies itself over several minutes: less repetitive in-game. Loops seamlessly.", false],
    ["album", "Album version", "A finished track with an ending: for a soundtrack release.", false],
    ["layers", "Game layers", "Harmony, bass, rhythm, lead and fx, sample-locked, so the game can add and remove them.", true],
    ["cues", "Cues", "Every cue from the Cues tab, with when-to-start info for the game.", true],
    ["sfx", "Sound effects", "Every sound from the SFX tab.", true],
    ["godot", "Godot package", "Manifest + OddPixelMusic.gd autoload, ready for res://music/.", true],
    ["unity", "Unity package", "OddPixelMusic.cs + the audio in Resources, ready for Assets/.", false],
    ["unreal", "Unreal package", "The audio + DataTable lists, with notes for Quartz timing.", false],
    ["stems", "Stems", "One file per part, sums back to the mix.", false],
    ["midi", "MIDI", "Every melodic part as a .mid track.", false],
  ];
  if (window.claude && window.claude.use) window.claude.use("downloads").then((d) => { downloads = d; }).catch(() => {});

  A.saveFile = async (filename, data) => {
    if (!downloads) { A.toast("Saving files isn't available in this view. Open the page on claude.ai, or use the desktop app."); return false; }
    try { await downloads.save({ filename, data }); return true; }
    catch (err) { const c = err && err.code; A.toast(c === "declined" ? "Save cancelled." : c === "rate_limited" ? "A save is already open. Try again in a moment." : "Couldn't save: " + ((err && err.message) || c || "unavailable")); return false; }
  };

  const opts = () => A.store.get("ops.exportOpts", Object.fromEntries(OPTS.map(([k, , , d]) => [k, d])));
  A.renderExport = () => {
    const root = $("#v-export"); if (!A.song || !root.classList.contains("on")) return;
    const o = opts();
    $("#exLabel").textContent = "Export · " + A.song.name;
    $("#exOpts").innerHTML = OPTS.map(([k, t, d]) => {
      const n = k === "cues" ? A.song.cues.length : k === "sfx" ? A.song.sfx.length : null;
      const off = (k === "song" && !A.song.song.sections.length) || n === 0;
      return '<label class="opt' + (off ? " dis" : "") + '"><input type="checkbox" data-o="' + k + '"' + (o[k] && !off ? " checked" : "") + (off ? " disabled" : "") + '><span><b>' + t + (n ? " (" + n + ")" : "") + "</b><small>" +
        (off ? (k === "song" ? "Add sections in the Song tab first." : "None in this project yet.") : d) + "</small></span></label>";
    }).join("");
    $("#o-bits").value = o.bits === "float" ? "float" : String(o.bits) === "24" ? "24" : "16";
    $("#o-dither").value = o.dither === false ? "off" : "on"; $("#o-dither").disabled = $("#o-bits").value === "float";
    $("#o-rate").value = String(o.rate) === "48000" ? "48000" : "44100";
    $("#o-sfxch").value = o.mono_sfx ? "mono" : "stereo";
    $("#o-ucs").value = o.ucs ? "ucs" : "simple";
    const lib = A.song.library || {}; $("#o-creator").value = lib.creator || ""; $("#o-library").value = lib.name || "";
    $("#o-master").value = A.song.mix.master || "game"; $("#o-lufs").value = String(A.song.mix.lufs ?? -16);
    if ($("#o-fmt")) { const have = [...$("#o-fmt").options].map((x) => x.value); $("#o-fmt").value = have.includes(o.fmt) ? o.fmt : have.includes("ogg") ? "ogg" : "wav"; fmtNote(); }
    preflight();
  };
  function preflight() {
    const s = A.au.stats;
    const rows = s && !s.empty ? [["Loudness", s.lufs.toFixed(1) + " LUFS"], ["True peak", s.true_peak.toFixed(1) + " dBTP"], ["Loop seam", s.seam_ok ? "Clean" : "Check the loop end"],
      ["Loop length", s.seconds.toFixed(3) + " s · " + s.samples.toLocaleString() + " smp"], ["Stereo", s.correlation > 0.3 ? "Mono-safe" : "Wide (check in mono)"],
      ["Cues · sounds", A.song.cues.length + " · " + A.song.sfx.length]]
      : [["Loop", A.engineReady ? (s && s.empty ? "Silent: add some notes" : "Not rendered yet") : "Engine loading"]];
    $("#preflight").innerHTML = rows.map(([a, b]) => '<div class="pf"><span>' + a + '</span><span class="mono">' + esc(b) + "</span></div>").join("");
    $("#exportBtn").disabled = !A.engineReady;
    heavyNote();
  }
  // the browser engine has far less memory than the desktop one: flag the combinations that can run out
  function heavyNote() {
    if (A.DESK) return; const o = collect(); const long = ["song", "long", "album"].filter((k) => o[k]).length;
    $("#exNote").textContent = o.stems && long >= 1 || long >= 3
      ? "That is a big export for a browser tab (stems with long versions). If it fails, export in two goes, or use the desktop app."
      : "Renders run in your browser. Nothing is uploaded.";
  }
  A.on("rendered", () => { if (A.ui.view === "export") preflight(); });
  A.on("changed", () => { if (readyZip) { readyZip = null; const b = $("#exportBtn"); if (b) b.textContent = A.DESK ? "Export to project folder" : "Export .zip"; } });

  // desktop app formats: label, and what the choice means for the Godot pack (Godot imports WAV, OGG and MP3, not FLAC;
  // MP3's encoder padding leaves a gap at the loop point, so the pack stays WAV for FLAC and MP3)
  const FORMATS = {
    wav: ["WAV", "Lossless and uncompressed: the largest files."],
    flac: ["FLAC", "Lossless: the same sound as WAV in about half the space. 32-bit float exports become 24-bit. The Godot pack stays WAV, because Godot can't import FLAC."],
    ogg: ["OGG Vorbis", "For games: small files that loop seamlessly in Godot. The Godot pack uses OGG too."],
    mp3: ["MP3", "For sharing: 320 kbps, plays everywhere. MP3 adds a tiny gap at the loop point, so the Godot pack stays WAV: use OGG for game loops."],
  };
  function fmtNote() { const n = $("#fmtNote"), f = $("#o-fmt"); if (n && f && FORMATS[f.value]) n.textContent = FORMATS[f.value][1]; }
  const collect = () => { const o = {}; A.$$("#exOpts [data-o]").forEach((c) => { o[c.dataset.o] = c.checked && !c.disabled; }); o.bits = $("#o-bits").value === "float" ? "float" : $("#o-bits").value === "24" ? 24 : 16;
    o.dither = $("#o-dither").value !== "off";
    o.rate = $("#o-rate").value === "48000" ? 48000 : 44100; o.mono_sfx = $("#o-sfxch").value === "mono"; o.ucs = $("#o-ucs").value === "ucs"; return o; };
  async function doExport() {
    const b = $("#exportBtn");
    if (!A.DESK && readyZip) { if (await A.saveFile(readyZip.name, readyZip.data.slice(0))) { A.toast("Saved."); readyZip = null; b.textContent = "Export .zip"; } return; }
    if (!A.engineReady || !A.song) return;
    const opt = collect(); if (!Object.entries(opt).some(([k, v]) => !["bits", "dither", "rate", "mono_sfx", "ucs"].includes(k) && v)) { A.toast("Pick at least one thing to export."); return; }
    b.disabled = true; b.textContent = "Rendering export…"; A.status("Exporting (long versions take a while)", true); const t0 = performance.now();
    try {
      if (A.DESK) {
        const r = await A.api("api/export_to_disk", { song: A.renderSong(), options: opt, fmt: $("#o-fmt").value }); lastPath = r.path;
        A.status("Exported " + r.files + " files"); $("#exNote").textContent = "Saved to " + r.path; $("#revealBtn").style.display = "";
        A.toast("Exported " + r.files + " files in " + Math.round((performance.now() - t0) / 1000) + " s."); b.textContent = "Export to project folder";
      } else {
        const song = A.renderSong(); if (opt.sfx) await A.ensureMedia(song); const f = $("#o-fmt").value;
        const r = f === "wav" ? await A.call("export", song, opt) : await A.call("export_as", song, opt, f); const mb = (r.data.length / 1048576).toFixed(1);
        readyZip = { name: A.slug(A.song.name) + ".zip", data: r.data }; A.status("Export ready (" + mb + " MB)");
        b.textContent = "Save .zip (" + mb + " MB)"; A.toast("Export rendered. Press Save .zip to download it.");
      }
      A.onboard("export");
    } catch (e) { A.toast("Export failed: " + e.message.slice(0, 160), 6000); A.status("Export failed"); b.textContent = A.DESK ? "Export to project folder" : "Export .zip"; }
    b.disabled = false;
  }

  A.bindExport = () => {
    // audio format: the desktop app encodes natively; the browser version with encoders/ (FLAC, OGG, MP3)
    const have = A.DESK ? A.DESK.formats || (A.DESK.ffmpeg ? ["wav", "ogg"] : ["wav"]) : ["wav", "flac", "ogg", "mp3"];
    const fmt = document.createElement("label"); fmt.className = "lab col";
    fmt.innerHTML = 'Audio format<select id="o-fmt">' + Object.keys(FORMATS).filter((f) => have.includes(f)).map((f) => '<option value="' + f + '">' + FORMATS[f][0] + "</option>").join("") +
      '</select><small id="fmtNote" style="display:block;margin-top:6px;color:var(--muted);font:400 13px/1.45 \'Space Grotesk\',system-ui,sans-serif;text-transform:none;letter-spacing:0;max-width:36ch"></small>';
    $("#exFormats").prepend(fmt);
    if (A.DESK) {
      $("#exportBtn").textContent = "Export to project folder"; $("#exLegend").textContent = "What to export"; $("#saveProj").textContent = "Show project folder";
      $("#exNote").textContent = "Files go into the project's exports folder, one dated folder per export.";
      const rv = document.createElement("button"); rv.className = "btn"; rv.id = "revealBtn"; rv.textContent = "Show export in folder"; rv.style.display = "none";
      rv.addEventListener("click", () => A.api("api/reveal", { path: lastPath }).catch((e) => A.toast(e.message))); $("#saveProj").after(rv);
    }
    const root = $("#v-export");
    root.addEventListener("change", (e) => {
      const t = e.target;
      if (t.id === "o-creator" || t.id === "o-library") { A.edit(() => { A.song.library = Object.assign({}, A.song.library, { [t.id === "o-creator" ? "creator" : "name"]: t.value.trim() }); }, { render: false }); return; }
      if (t.dataset.o || t.id === "o-bits" || t.id === "o-dither" || t.id === "o-rate" || t.id === "o-sfxch" || t.id === "o-ucs" || t.id === "o-fmt") { heavyNote(); $("#o-dither").disabled = $("#o-bits").value === "float"; const o = Object.assign(opts(), collect()); if ($("#o-fmt")) { o.fmt = $("#o-fmt").value; fmtNote(); } A.store.set("ops.exportOpts", o); readyZip = null; if (!A.DESK) $("#exportBtn").textContent = "Export .zip"; return; }
      if (t.id === "o-master") { A.edit(() => { A.song.mix.master = t.value; }); return; }
      if (t.id === "o-lufs") { A.edit(() => { A.song.mix.lufs = +t.value; }); return; }
    });
    $("#exportBtn").addEventListener("click", doExport);
    $("#saveProj").addEventListener("click", async () => {
      if (!A.song) return;
      if (A.DESK) { A.api("api/project/save", { song: A.song }).then(() => A.api("api/reveal", { id: A.song.id })).catch((e) => A.toast(e.message)); return; }
      try { // one file with the recordings inside, so the project can move to another computer or browser
        const media = await A.packMedia(A.song), n = Object.keys(media).length;
        const text = JSON.stringify(n ? Object.assign({}, A.song, { media }) : A.song, null, 1);
        if (await A.saveFile(A.slug(A.song.name) + ".ops.json", text)) A.toast("Saved" + (n ? " with " + n + " recording" + (n === 1 ? "" : "s") : "") + ".");
      } catch (e) { A.toast(String(e.message || e).slice(0, 180), 6000); }
    });
    if (A.DESK) { // the desktop app's projects are folders; this makes the single file that moves to another computer
      const pf = document.createElement("button"); pf.className = "btn"; pf.id = "saveProjFile"; pf.textContent = "Save project file";
      pf.title = "One .ops.json file with the recordings inside: open it on another computer with Import project";
      pf.addEventListener("click", async () => { if (!A.song) return;
        try { const r = await A.api("api/project/export_file", { song: A.song }); A.toast("Saved " + r.name + (r.recordings ? " with " + r.recordings + " recording" + (r.recordings === 1 ? "" : "s") : ""));
          A.api("api/reveal", { path: r.folder }).catch(() => {}); }
        catch (e) { A.toast(e.message); } });
      $("#saveProj").after(pf);
    }
  };
})();
