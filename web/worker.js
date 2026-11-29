// Odd Pixel Sound Engine — engine worker (browser). Loads Pyodide + the Python engine, then runs web.py
// functions off the main thread. Protocol (same for the desktop app's native engine, see serve.py):
//   in:  {id, cmd: "<web.py function>", args: [...]}      (dicts / lists are sent as JSON strings)
//   out: {id, ok, kind: "audio", L, R, stats} | {id, ok, kind: "bytes", data} | {id, ok, kind: "text", text}
//        {type: "progress", text, pct}
// When the page starts this worker from a blob (see js/engine.js), it prepends `const BASE = "<page folder>";`
// so the worker can still find the artifact's own files; a worker loaded from worker.js resolves them itself.
const OWN = typeof BASE === "string" ? BASE : new URL(".", self.location.href).href;
// Pyodide 0.26.4 (runtime, numpy, scipy, openblas) is hosted inside this artifact, in pyodide/ — no outside CDN.
const PYODIDE = OWN + "pyodide/";
// An artifact can't serve .zip / .whl files, and scipy's is larger than one file may be, so these four are
// stored as base64 text (scipy in four parts); the worker decodes them back to the original bytes and checks
// each package against the sha256 sum Pyodide takes from pyodide-lock.json.
const PACKED = {
  "python_stdlib.zip": ["stdlib.b64.0.txt"],
  "numpy-1.26.4-cp312-cp312-pyodide_2024_0_wasm32.whl": ["numpy.b64.0.txt"],
  "openblas-0.3.26.zip": ["openblas.b64.0.txt"],
  "scipy-1.12.0-cp312-cp312-pyodide_2024_0_wasm32.whl": ["scipy.b64.0.txt", "scipy.b64.1.txt", "scipy.b64.2.txt", "scipy.b64.3.txt"],
};
function fromBase64(s) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(s);
  const bin = atob(s), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const ENGINE_FILES = ["core.py", "instruments.py", "fx.py", "theory.py", "expressive.py", "toolkit.py",
  "studio.py", "longform.py", "sfxkit.py", "web.py", "OddPixelMusic.gd", "OddPixelMusic.cs"];
const ALLOWED = new Set(["catalog", "render", "audition", "suggest", "render_cue", "render_sfx", "export", "clear_cache",
  "media_put", "media_list", "export_as"]);

// FLAC, OGG and MP3 for exports (the desktop app encodes natively): loaded the first time they're needed
let encodersLoaded = false;
async function encoders(fmt) {
  if (!encodersLoaded) {
    importScripts(OWN + "encoders/WasmMediaEncoder.min.js", OWN + "encoders/flac.js", OWN + "encoders/encode.js");
    encodersLoaded = true;
  }
  await step("loading the " + fmt.toUpperCase() + " encoder", 60, self.OPSEncoders.load(fmt, OWN + "encoders/"));
}
let py = null, web = null, ready = null;

function progress(text, pct) { self.postMessage({ type: "progress", text, pct }); }

// Pyodide downloads its files with the global fetch; a packed file is fetched part by part, decoded, and handed
// back as the original bytes.
const rawFetch = self.fetch.bind(self);
self.fetch = async (input, init) => {
  const url = String(input && input.url ? input.url : input);
  const name = url.split("?")[0].split("/").pop();
  if (!PACKED[name] || !url.startsWith(PYODIDE)) return rawFetch(input, init);
  const parts = [];
  for (const p of PACKED[name]) {
    const r = await rawFetch(PYODIDE + p);
    if (!r.ok) return new Response(null, { status: r.status, statusText: "missing part " + p });
    parts.push(fromBase64((await r.text()).trim()));
  }
  const blob = new Blob(parts);
  // Pyodide asks for its packages with an integrity hash; a decoded file skips the browser's own check, so do it here.
  const want = init && init.integrity;
  if (want && want.startsWith("sha256-")) {
    const got = new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()));
    if ("sha256-" + btoa(String.fromCharCode(...got)) !== want) return new Response(null, { status: 500, statusText: "checksum mismatch for " + name });
  }
  return new Response(blob, { status: 200, headers: { "Content-Type": "application/zip" } });
};

// ---------------------------------------------------------------- diagnostics: never hang silently
// Pyodide can wait forever when its download is blocked (it prints the error and never rejects), so every step
// has a time limit, blocked requests are reported by the browser's security-policy event, and Python's own
// error output is kept for the message.
const blocked = [], pyErr = [];
self.addEventListener("securitypolicyviolation", (e) => { blocked.push((e.effectiveDirective || e.violatedDirective) + " blocked " + e.blockedURI); });
const why = () => (blocked.length ? " Blocked by the page's security rules: " + blocked.slice(-2).join("; ") + "." : "") + (pyErr.length ? " Python said: " + pyErr.slice(-2).join(" | ") : "");
function step(label, seconds, promise) {
  let t; const limit = new Promise((_, rej) => { t = setTimeout(() => rej(new Error("Stuck at “" + label + "” for " + seconds + " s." + why())), seconds * 1000); });
  return Promise.race([promise, limit]).finally(() => clearTimeout(t));
}

async function boot() {
  progress("Checking the Python runtime", 3);
  let probe;
  try { probe = await step("checking the runtime", 25, rawFetch(PYODIDE + "pyodide-lock.json")); }
  catch (e) { throw new Error("Couldn't reach the bundled Python runtime (" + e.message + ")." + why()); }
  if (!probe.ok) throw new Error("The bundled Python runtime answered HTTP " + probe.status + ".");
  progress("Loading the Python runtime", 5);
  try { importScripts(PYODIDE + "pyodide.js"); }
  catch (e) { throw new Error("Couldn't load pyodide.js (" + e.message + ")." + why()); }
  py = await step("loading the Python runtime", 120, loadPyodide({ indexURL: PYODIDE, stderr: (t) => { pyErr.push(String(t).slice(0, 200)); if (pyErr.length > 20) pyErr.shift(); } }));
  progress("Loading numpy and scipy (first visit only)", 35);
  await step("loading numpy and scipy", 180, py.loadPackage(["numpy", "scipy"], { errorCallback: (t) => pyErr.push(String(t).slice(0, 200)) }));
  progress("Loading the engine", 85);
  py.FS.mkdirTree("/engine");
  for (const f of ENGINE_FILES) {
    const r = await step("loading engine file " + f, 30, rawFetch(OWN + "engine/" + f + ".txt"));
    if (!r.ok) throw new Error("missing engine file " + f);
    py.FS.writeFile("/engine/" + f, await r.text());
  }
  try { py.runPython("import sys; sys.path.insert(0, '/engine'); import web"); }
  catch (e) { throw new Error("The engine didn't start: " + String(e.message).split("\n").filter(Boolean).slice(-1)[0] + why()); }
  web = py.globals.get("web");
  progress("Engine ready", 100);
}

function convert(res) {
  if (typeof res === "string") return { kind: "text", text: res };
  if (res && res.type === "dict") {
    const take = (name) => { const a = res.get(name); const b = a.getBuffer("f32"); const out = b.data.slice(); b.release(); a.destroy(); return out; };
    const L = take("L"), R = take("R"); const stats = JSON.parse(res.get("stats"));
    let P = null; if (res.has("P")) { const a = res.get("P"), b = a.getBuffer("i16"); P = b.data.slice(); b.release(); a.destroy(); }
    res.destroy();
    return { kind: "audio", L, R, P, stats, transfer: P ? [L.buffer, R.buffer, P.buffer] : [L.buffer, R.buffer] };
  }
  if (res && (res.type === "bytes" || res.type === "bytearray")) {
    const b = res.getBuffer("u8"); const data = b.data.slice(); b.release(); res.destroy();
    return { kind: "bytes", data, transfer: [data.buffer] };
  }
  if (res === undefined || res === null) return { kind: "text", text: "" };
  return { kind: "text", text: String(res) };
}

self.onmessage = async (e) => {
  const msg = e.data;
  try {
    if (!ready) ready = boot().catch((e) => { ready = null; throw e; });
    await ready;
    if (!ALLOWED.has(msg.cmd)) throw new Error("unknown command " + msg.cmd);
    const t0 = performance.now();
    let res;
    if (msg.cmd === "export_as") {  // (song, options, format): the export with its audio encoded
      const [song, options, fmt] = msg.args || [];
      if (fmt !== "wav") await encoders(fmt);
      res = web.export_as(song, options, fmt, self.OPSEncoders ? self.OPSEncoders.encode : null);
    } else res = web[msg.cmd](...(msg.args || []));
    const out = convert(res);
    if (out.kind === "audio") out.stats.render_ms = Math.round(performance.now() - t0);
    const transfer = out.transfer || []; delete out.transfer;
    self.postMessage(Object.assign({ id: msg.id, ok: true }, out), transfer);
  } catch (err) {
    self.postMessage({ id: msg.id, ok: false, error: String((err && err.message) || err).split("\n").slice(-3).join(" ").slice(0, 900) });
  }
};
