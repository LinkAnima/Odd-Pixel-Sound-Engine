// Odd Pixel Sound Engine — recordings: your own audio files as sound-effect layers.
// A recording is decoded once when imported (WAV, FLAC, OGG, MP3, AIFF: whatever the browser can decode),
// mixed to mono at the engine's 44.1 kHz and kept outside the project, so the project stays small:
//   desktop app: projects/<project>/media/<id>.wav (the engine loads it from there by itself)
//   browser:     this browser's own storage (IndexedDB), handed to the engine before a render needs it
(() => {
  const A = App;
  const MAX_SECONDS = 30;
  const loaded = new Set(); // recordings the browser engine already has (it starts empty with every page load)
  let listed = false;

  // ---------------------------------------------------------------- browser storage
  let dbp = null;
  const db = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open("oddpixel-media", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("media");
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error || new Error("storage unavailable"));
  }));
  const tx = async (mode, fn) => { const d = await db(); return new Promise((res, rej) => {
    const t = d.transaction("media", mode), req = fn(t.objectStore("media"));
    t.oncomplete = () => res(req && req.result); t.onerror = () => rej(t.error || new Error("storage failed")); }); };
  // where storage is unavailable (some embedded views), recordings are kept in memory for this session only
  const memory = new Map(); let warned = false;
  const idbPut = (key, buf) => tx("readwrite", (s) => s.put(buf, key)).catch(() => {
    memory.set(key, buf); if (!warned) { warned = true; A.toast("This browser view can't store recordings, so they last until you reload. The desktop app keeps them.", 7000); } });
  const idbGet = (key) => (memory.has(key) ? Promise.resolve(memory.get(key)) : tx("readonly", (s) => s.get(key)));

  // ---------------------------------------------------------------- decoding
  function wavFloatMono(samples, rate) { // 32-bit float WAV, mono
    const n = samples.length, buf = new ArrayBuffer(44 + n * 4), v = new DataView(buf);
    const str = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
    str(0, "RIFF"); v.setUint32(4, 36 + n * 4, true); str(8, "WAVE"); str(12, "fmt "); v.setUint32(16, 16, true);
    v.setUint16(20, 3, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 4, true);
    v.setUint16(32, 4, true); v.setUint16(34, 32, true); str(36, "data"); v.setUint32(40, n * 4, true);
    new Float32Array(buf, 44).set(samples);
    return new Uint8Array(buf);
  }

  // File -> { bytes (WAV), seconds, trimmed }
  A.decodeRecording = async (file, maxSeconds = MAX_SECONDS) => {
    if (file.size > 200 * 1024 * 1024) throw new Error("That file is over 200 MB.");
    let audio;
    try { audio = await A.ctx().decodeAudioData(await file.arrayBuffer()); } // decoded straight to 44.1 kHz
    catch (e) { throw new Error("Couldn't read “" + file.name + "” as audio. Try WAV, FLAC, OGG or MP3."); }
    const n = Math.min(audio.length, Math.round(maxSeconds * audio.sampleRate)), out = new Float32Array(n);
    for (let c = 0; c < audio.numberOfChannels; c++) { const d = audio.getChannelData(c); for (let i = 0; i < n; i++) out[i] += d[i] / audio.numberOfChannels; }
    return { bytes: wavFloatMono(out, audio.sampleRate), seconds: n / audio.sampleRate, trimmed: audio.length > n };
  };

  // A recording of this project as an AudioBuffer (for drawing it), or null
  const bufCache = new Map();
  A.recordingBuffer = async (mid) => {
    const key = A.song.id + "/" + mid; if (bufCache.has(key)) return bufCache.get(key);
    let ab = null;
    if (A.DESK) { const r = await fetch("api/media?project=" + encodeURIComponent(A.song.id) + "&id=" + encodeURIComponent(mid)); if (r.ok) ab = await r.arrayBuffer(); }
    else { const b = await idbGet(key).catch(() => null); if (b) ab = b.slice(0); }
    const buf = ab ? await A.ctx().decodeAudioData(ab).catch(() => null) : null; bufCache.set(key, buf); return buf;
  };

  // Store a recording for the current project and give it to the engine. Returns its id.
  A.saveRecording = async (bytes) => {
    const mid = A.uid(), pid = A.song.id;
    if (A.DESK) {
      const r = await fetch("api/media?project=" + encodeURIComponent(pid) + "&id=" + encodeURIComponent(mid),
        { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: bytes });
      if (!r.ok) { let m = "HTTP " + r.status; try { m = (await r.json()).error || m; } catch (e) {} throw new Error(m); }
    } else {
      await idbPut(pid + "/" + mid, bytes.buffer.slice(0));
      await A.call("media_put", mid, bytes); loaded.add(mid);
    }
    return mid;
  };

  // ---------------------------------------------------------------- project files that carry their recordings
  const toB64 = (u8) => { let s = ""; for (let i = 0; i < u8.length; i += 32768) s += String.fromCharCode.apply(null, u8.subarray(i, i + 32768)); return btoa(s); };
  const fromB64 = (b64) => { const s = atob(b64), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; };
  // every recording something uses: sound-effect layers, audio parts, drum rows (in the loop, B patterns and cues)
  const usedMedia = (obj) => { const m = new Map();
    const walk = (o) => { if (Array.isArray(o)) o.forEach(walk); else if (o && typeof o === "object") { if (typeof o.media === "string" && o.media) m.set(o.media, o.media_name || "recording"); Object.values(o).forEach(walk); } };
    walk(obj); return m; };
  A.usedMedia = usedMedia;

  // { id: { name, wav: base64 } } for the recordings a project uses (browser; the desktop server packs its own)
  A.packMedia = async (song) => {
    const out = {};
    for (const [mid, name] of usedMedia(song)) {
      const buf = await idbGet(song.id + "/" + mid).catch(() => null);
      if (!buf) throw new Error("The recording “" + name + "” isn't stored in this browser, so it can't go in the project file.");
      out[mid] = { name, wav: toB64(new Uint8Array(buf)) };
    }
    return out;
  };

  // after importing a project file: store its recordings for this project
  A.unpackMedia = async (song, media) => {
    let n = 0;
    for (const [mid, m] of Object.entries(media || {})) {
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(mid) || !m || typeof m.wav !== "string") continue;
      const bytes = fromB64(m.wav);
      if (A.DESK) {
        const r = await fetch("api/media?project=" + encodeURIComponent(song.id) + "&id=" + encodeURIComponent(mid),
          { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: bytes });
        if (!r.ok) throw new Error("couldn't save the recording “" + (m.name || mid) + "”");
      } else await idbPut(song.id + "/" + mid, bytes.buffer);
      n++;
    }
    return n;
  };

  // Before the engine renders sound effects: make sure it has every recording they use.
  // (The desktop engine loads them from the project folder itself.)
  A.ensureMedia = async (song) => {
    if (A.DESK || !song) return;
    const used = usedMedia({ sfx: song.sfx, parts: song.parts, cues: song.cues });
    if (!used.size) return;
    if (!listed) { try { JSON.parse((await A.call("media_list")).text).forEach((m) => loaded.add(m)); } catch (e) {} listed = true; }
    for (const [mid, name] of used) {
      if (loaded.has(mid)) continue;
      const buf = await idbGet(song.id + "/" + mid).catch(() => null);
      if (!buf) throw new Error("The recording “" + name + "” isn't stored in this browser. Import it again.");
      await A.call("media_put", mid, new Uint8Array(buf)); loaded.add(mid);
    }
  };
})();
