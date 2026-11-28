// Odd Pixel Sound Engine — engine connection. One worker runs every engine call in order.
(() => {
  const A = App;
  let worker = null, seq = 0;
  const pending = new Map();
  A.cat = null;
  A.engineReady = false;
  A.engineBusy = 0;

  // renders that may play your recordings: the browser's engine gets them from this browser's storage first
  const MEDIA_CMDS = new Set(["render", "render_cue", "render_sfx", "audition", "export", "export_as"]);
  A.call = async (cmd, ...args) => {
    if (!A.DESK && MEDIA_CMDS.has(cmd) && args[0] && A.ensureMedia) await A.ensureMedia(typeof args[0] === "string" ? JSON.parse(args[0]) : args[0]);
    return callRaw(cmd, ...args);
  };
  const callRaw = (cmd, ...args) => new Promise((resolve, reject) => {
    if (!worker) { reject(new Error("engine not started")); return; }
    const id = ++seq;
    pending.set(id, { resolve, reject, cmd });
    A.engineBusy++;
    worker.postMessage({ id, cmd, args: args.map((a) => (typeof a === "object" && a !== null && !ArrayBuffer.isView(a) ? JSON.stringify(a) : a)) });
  });

  // Published, the worker starts from a blob: a blob worker runs under the page's own security rules, while a
  // worker loaded from a file can get stricter ones. The Python runtime is bundled in pyodide/, so no outside
  // download is needed either way. Locally (and in the desktop app, whose worker.js is a shim that calls the
  // native engine) it loads as a file.
  async function makeWorker() {
    const local = /^(127\.0\.0\.1|localhost|\[::1\])$/.test(location.hostname);
    if (local && !A.store.get("ops.blobWorker", false)) return new Worker("worker.js");
    const base = new URL(".", location.href).href;
    const r = await fetch("worker.js"); if (!r.ok) throw new Error("worker.js: HTTP " + r.status);
    const blob = new Blob(["const BASE = " + JSON.stringify(base) + ";\n" + await r.text()], { type: "text/javascript" });
    return new Worker(URL.createObjectURL(blob));
  }
  // for the error message: can the page itself reach the bundled runtime?
  const pageCanReach = () => fetch("pyodide/pyodide-lock.json", { cache: "no-store" })
    .then((r) => (r.ok ? "yes" : "HTTP " + r.status)).catch((e) => "no (" + e.message + ")");

  A.startEngine = async () => {
    try { worker = await makeWorker(); } catch (e) { A.status("Engine unavailable in this view"); A.logError("worker: " + e.message); return; }
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.type === "progress") { A.status(m.text, m.pct < 100, m.pct); A.emit("progress", m); return; }
      const p = pending.get(m.id); if (!p) return; pending.delete(m.id); A.engineBusy--;
      if (m.ok) p.resolve(m); else { A.logError(p.cmd + ": " + m.error); p.reject(new Error(m.error)); }
    };
    worker.onerror = (e) => { A.status("Engine failed to start"); A.logError("worker: " + (e.message || "failed")); A.emit("engineFailed"); };
    A.status(A.DESK ? "Starting the engine" : "Loading the engine (first visit takes about 30 s)", true, 2);
    A.call("catalog").then((r) => {
      A.cat = JSON.parse(r.text); A.engineReady = true;
      A.status(A.DESK ? "Native engine ready" : "Engine ready"); A.emit("engineReady");
    }).catch(async (err) => {
      A.status("Engine failed to load", false); A.engineError = err.message; A.emit("engineFailed");
      if (!A.DESK && /Python runtime|pyodide/.test(err.message)) { const v = await pageCanReach(); A.engineError += " · Page can reach the bundled runtime: " + v; A.logError("page can reach runtime: " + v); }
      A.modal("The engine didn't load", "<p>" + A.esc(A.engineError) + "</p><p style=\"color:var(--muted)\">Help › Diagnostics has the details to copy. The desktop app runs the engine without this download.</p>",
        [{ label: "Close", value: null }, { label: "Reload", value: "r", cls: "ink" }]).then((v) => { if (v === "r") location.reload(); });
    });
  };
})();
