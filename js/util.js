// Odd Pixel Sound Engine — shared helpers. Everything hangs off one global: App.
window.App = window.App || {};
(() => {
  const A = App;
  A.$ = (s, r = document) => r.querySelector(s);
  A.$$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  A.esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  A.NOTE = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  A.nn = (m) => A.NOTE[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
  A.uid = () => Math.random().toString(36).slice(2, 9);
  A.rseed = () => Math.floor(Math.random() * 1e9);
  A.clone = (o) => JSON.parse(JSON.stringify(o));
  A.clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  A.slug = (s) => (s || "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "project";
  A.isTyping = () => { const t = document.activeElement; return !!t && (/INPUT|TEXTAREA|SELECT/.test(t.tagName) || t.isContentEditable); };
  A.ago = (t) => {
    const s = Math.round((Date.now() - t) / 1000);
    if (s < 60) return "just now"; if (s < 3600) return Math.round(s / 60) + " min ago";
    if (s < 86400) return Math.round(s / 3600) + " h ago"; return new Date(t).toLocaleString();
  };
  A.dbToGain = (db) => Math.pow(10, db / 20);
  A.gainToDb = (g) => (g <= 0.0001 ? -60 : 20 * Math.log10(g));

  // ---- storage (browser only; the desktop app keeps projects on disk)
  A.store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
    del(k) { try { localStorage.removeItem(k); } catch (e) {} },
  };

  // ---- toast + status
  A.toast = (t, ms = 3600) => { const e = A.$("#toast"); e.textContent = t; e.classList.add("on"); clearTimeout(A.toast.t); A.toast.t = setTimeout(() => e.classList.remove("on"), ms); };
  A.status = (text, busy, pct) => {
    const s = A.$("#status"); s.classList.toggle("busy", !!busy); A.$("#statusText").textContent = text;
    const bar = A.$("#progress"); if (pct == null || pct >= 100) { bar.style.display = "none"; } else { bar.style.display = "block"; bar.firstElementChild.style.width = pct + "%"; }
  };

  // ---- modal dialog (built into the page; alert/confirm are blocked in the viewer)
  A.modal = (title, bodyHTML, buttons) => new Promise((resolve) => {
    const m = A.$("#modal"); A.$("#modalTitle").textContent = title; A.$("#modalBody").innerHTML = bodyHTML;
    const f = A.$("#modalFoot"); f.innerHTML = "";
    (buttons || [{ label: "Close", value: null, cls: "ink" }]).forEach((b) => {
      const el = document.createElement("button"); el.className = "btn " + (b.cls || ""); el.textContent = b.label;
      el.addEventListener("click", () => { close(); resolve(b.value); }); f.appendChild(el);
    });
    const close = () => { m.classList.remove("on"); m.removeEventListener("keydown", onKey); A._modalOpen = false; if (A._lastFocus) A._lastFocus.focus(); };
    const onKey = (e) => { if (e.key === "Escape") { close(); resolve(null); } };
    A._lastFocus = document.activeElement; A._modalOpen = true;
    m.classList.add("on"); m.addEventListener("keydown", onKey);
    A.$("#modalClose").onclick = () => { close(); resolve(null); };
    setTimeout(() => (f.querySelector("button") || A.$("#modalClose")).focus(), 0);
  });
  A.confirm = (title, text, okLabel = "OK") => A.modal(title, "<p>" + A.esc(text) + "</p>", [{ label: "Cancel", value: false }, { label: okLabel, value: true, cls: "ink" }]);

  // ---- error capture (shown in Help › Diagnostics; written to the log file on desktop)
  A.errors = [];
  A.logError = (msg) => {
    A.errors.push(new Date().toISOString().slice(11, 19) + " " + msg); if (A.errors.length > 60) A.errors.shift();
    if (A.DESK) A.api("api/log", { message: msg }).catch(() => {});
  };
  window.addEventListener("error", (e) => A.logError((e.message || "error") + " @ " + (e.filename || "").split("/").pop() + ":" + e.lineno));
  window.addEventListener("unhandledrejection", (e) => A.logError("promise: " + ((e.reason && e.reason.message) || e.reason)));

  // ---- desktop backend calls
  A.DESK = null;
  A.api = (path, body) => fetch(path, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    .then(async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || ("HTTP " + r.status)); return j; });

  // ---- tiny event bus
  const subs = {};
  A.on = (ev, fn) => { (subs[ev] = subs[ev] || []).push(fn); };
  A.off = (ev, fn) => { subs[ev] = (subs[ev] || []).filter((f) => f !== fn); };
  A.emit = (ev, data) => { (subs[ev] || []).slice().forEach((fn) => { try { fn(data); } catch (e) { A.logError(ev + ": " + e.message); console.error(e); } }); };
})();
