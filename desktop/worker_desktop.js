// Odd Pixel Sound Engine — desktop worker. The desktop app serves this in place of the browser's worker.js:
// the same messages as the Pyodide worker, but every engine call goes to the native engine in desktop/serve.py.
//   in:  {id, cmd, args}
//   out: {id, ok, kind: "audio", L, R, stats} | {id, ok, kind: "bytes", data} | {id, ok, kind: "text", text}
// Reply from /api/engine: 4-byte little-endian header length, the JSON header, then the raw data
// (audio: n float32 samples of L, then n of R).
const post = (path, body) => fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

// tells the app the window is still open (it quits a while after the last one closes)
setInterval(() => { post("api/ping", {}).catch(() => {}); }, 5000);
post("api/ping", {}).catch(() => {});

self.onmessage = async (e) => {
  const msg = e.data;
  try {
    const r = await post("api/engine", { cmd: msg.cmd, args: msg.args || [] });
    const buf = await r.arrayBuffer();
    if (!r.ok) {
      let text = new TextDecoder().decode(buf);
      try { text = JSON.parse(text).error || text; } catch (err) {}
      throw new Error(text || "HTTP " + r.status);
    }
    const n = new DataView(buf).getUint32(0, true);
    const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)));
    const off = 4 + n;
    if (head.kind === "audio") {
      const L = new Float32Array(buf.slice(off, off + head.n * 4));
      const R = new Float32Array(buf.slice(off + head.n * 4, off + head.n * 8));
      const P = head.np ? new Int16Array(buf.slice(off + head.n * 8, off + head.n * 8 + head.np * 2)) : null;
      self.postMessage({ id: msg.id, ok: true, kind: "audio", L, R, P, stats: head.stats }, P ? [L.buffer, R.buffer, P.buffer] : [L.buffer, R.buffer]);
    } else if (head.kind === "bytes") {
      const data = new Uint8Array(buf.slice(off));
      self.postMessage({ id: msg.id, ok: true, kind: "bytes", data }, [data.buffer]);
    } else {
      self.postMessage({ id: msg.id, ok: true, kind: "text", text: head.text || "" });
    }
  } catch (err) {
    self.postMessage({ id: msg.id, ok: false, error: String((err && err.message) || err).slice(0, 900) });
  }
};
