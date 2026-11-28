// Odd Pixel Sound Engine — your preset library: sound effects and part instruments saved to reuse in any project.
// Opt-in by design: presets never appear in a project on their own (every project still starts from a clean
// slate); they are only used when you pick one. A sound effect's recordings travel inside its preset.
//   desktop app: Documents/Odd Pixel Sound Engine/presets/<id>.json (plain files: back them up, share them)
//   browser:     this browser's own storage
(() => {
  const A = App, $ = A.$, esc = A.esc;

  // ---------------------------------------------------------------- storage
  let dbp = null; const memory = new Map(); let noDb = false;
  const db = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open("oddpixel-presets", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("presets");
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error || new Error("storage unavailable"));
  }));
  const tx = async (mode, fn) => { const d = await db(); return new Promise((res, rej) => {
    const t = d.transaction("presets", mode), req = fn(t.objectStore("presets"));
    t.oncomplete = () => res(req && req.result); t.onerror = () => rej(t.error || new Error("storage failed")); }); };
  const fallback = () => { if (!noDb) { noDb = true; A.toast("This browser view can't store presets, so they last until you reload. The desktop app keeps them.", 7000); } };
  async function list() {
    if (A.DESK) return (await A.api("api/presets")).presets || [];
    let all = [...memory.values()];
    if (!noDb) try { all = all.concat((await tx("readonly", (s) => s.getAll())) || []); } catch (e) { fallback(); }
    return all.sort((a, b) => (b.created || 0) - (a.created || 0));
  }
  async function save(p) {
    if (A.DESK) return A.api("api/presets/save", { preset: p, project: A.song.id });
    if (!noDb) try { return await tx("readwrite", (s) => s.put(p, p.id)); } catch (e) { fallback(); }
    memory.set(p.id, p);
  }
  async function remove(id) {
    if (A.DESK) return A.api("api/presets/delete", { id });
    memory.delete(id);
    if (!noDb) try { await tx("readwrite", (s) => s.delete(id)); } catch (e) {}
  }

  // ---------------------------------------------------------------- what goes in a preset
  function partData(p, withContent) {
    const d = A.clone(p); delete d.id; delete d.alt; delete d.auto;
    if (!withContent) {
      if (d.notes) d.notes = [];
      if (d.rows) d.rows = d.rows.map((r) => Object.assign({}, r, { pattern: "" }));
    }
    return d;
  }
  function fitPart(d, srcSpb) { // a part preset into this project's loop length and time signature
    const p = A.clone(d); p.id = A.uid(); p.auto = [];
    const spb = A.spb(), src = srcSpb || 16;
    if (src !== spb) { if (p.notes) p.notes = A.fitSteps(p.notes, src, spb);
      if (p.rows) p.rows = p.rows.map((r) => Object.assign({}, r, { pattern: r.pattern ? A.fitPattern(r.pattern, src, spb, Math.ceil(r.pattern.length / src)) : "" })); }
    const n = A.ctxBars() * A.spb();
    if (p.rows) p.rows = p.rows.map((r) => { let pat = r.pattern || ""; if (!pat) pat = ".".repeat(n); else while (pat.length < n) pat += pat; return Object.assign({}, r, { pattern: pat.slice(0, n) }); });
    if (p.notes) p.notes = p.notes.filter((x) => x[0] < n);
    if (p.bars_mode) p.bars_mode = Array.from({ length: A.ctxBars() }, (_, i) => p.bars_mode[i % p.bars_mode.length] || "straight");
    return p;
  }

  async function askName(title, def, extraHTML) {
    const v = await A.modal(title, '<label class="prm" style="gap:6px"><span class="t"><span>Preset name</span></span><input type="text" id="presetName" maxlength="60" value="' + esc(def) + '"></label>' + (extraHTML || "") +
      '<p style="color:var(--muted);margin:10px 0 0;font-size:14px">Presets are yours to reuse: they only go into a project when you pick one.</p>',
      [{ label: "Cancel", value: null }, { label: "Save preset", value: "ok", cls: "ink" }]);
    if (v !== "ok") return null;
    const name = ($("#presetName").value || "").trim() || def;
    return { name, withContent: !!($("#presetContent") && $("#presetContent").checked) };
  }

  A.savePartPreset = async (p) => {
    const hasContent = (p.notes && p.notes.length) || (p.rows && p.rows.some((r) => /[^.]/.test(r.pattern || "")));
    const r = await askName("Save “" + p.name + "” as a preset", p.name, hasContent ? '<label style="display:flex;gap:8px;align-items:center;margin-top:10px"><input type="checkbox" id="presetContent"> Include the notes / pattern (otherwise just the instrument)</label>' : "");
    if (!r) return;
    try { const pr = { id: A.uid(), kind: "part", name: r.name, created: Date.now(), spb: A.spb(), info: p.kind + (p.voice ? " · " + p.voice : ""), data: partData(p, r.withContent) };
      if (!A.DESK) { const m = await A.packMedia({ id: A.song.id, parts: [pr.data] }); if (Object.keys(m).length) pr.media = m; } // desktop: the app adds them
      await save(pr); A.toast("Saved preset “" + r.name + "”."); }
    catch (e) { A.toast("Couldn't save the preset: " + String(e.message || e).slice(0, 160)); }
  };

  A.saveSfxPreset = async (s) => {
    const r = await askName("Save “" + s.name + "” as a preset", s.name); if (!r) return;
    try {
      const d = A.clone(s); delete d.id;
      const p = { id: A.uid(), kind: "sfx", name: r.name, created: Date.now(), info: s.layers.length + " layer" + (s.layers.length === 1 ? "" : "s"), data: d };
      if (!A.DESK) { const m = await A.packMedia({ id: A.song.id, sfx: [s] }); if (Object.keys(m).length) p.media = m; } // desktop: the app adds them
      await save(p); A.toast("Saved preset “" + r.name + "”.");
    } catch (e) { A.toast("Couldn't save the preset: " + String(e.message || e).slice(0, 160)); }
  };

  // the picker: resolves with the chosen preset (or null)
  A.pickPreset = async (kind) => {
    let items;
    try { items = (await list()).filter((p) => p.kind === kind); } catch (e) { A.toast("Couldn't read your presets: " + e.message); return null; }
    if (!items.length) { await A.modal("Your presets", "<p>No " + (kind === "sfx" ? "sound effect" : "part") + " presets yet. Use “Save as preset” on one you like, and it appears here for every project.</p>"); return null; }
    const rows = items.map((p) => '<div style="display:flex;gap:8px;align-items:center;padding:8px 0;border-bottom:1px solid var(--line)"><span style="flex:1;min-width:0"><b>' + esc(p.name) + "</b><br><small style=\"color:var(--muted)\">" + esc(p.info || "") + (p.media ? " · with recordings" : "") +
      '</small></span><button class="btn ink" data-use="' + esc(p.id) + '">Use</button><button class="btn ghost" data-delp="' + esc(p.id) + '" aria-label="Delete preset ' + esc(p.name) + '">Delete</button></div>').join("");
    return new Promise((resolve) => {
      let picked = null;
      const body = '<div id="presetList" style="max-height:60vh;overflow:auto">' + rows + "</div>";
      A.modal("Your presets", body, [{ label: "Close", value: null }]).then(() => resolve(picked));
      $("#presetList").addEventListener("click", async (e) => {
        const u = e.target.closest("[data-use]"), d = e.target.closest("[data-delp]");
        if (u) { picked = items.find((p) => p.id === u.dataset.use); $("#modalFoot button").click(); }
        if (d) { // two presses: the first asks, the second deletes
          if (d.dataset.armed !== "1") { d.dataset.armed = "1"; d.textContent = "Delete?"; d.classList.add("ink"); setTimeout(() => { if (d.isConnected) { d.dataset.armed = ""; d.textContent = "Delete"; d.classList.remove("ink"); } }, 3000); return; }
          try { await remove(d.dataset.delp); d.parentElement.remove(); A.toast("Preset deleted."); } catch (err) { A.toast(err.message); } }
      });
    });
  };

  A.usePartPreset = async () => {
    const p = await A.pickPreset("part"); if (!p) return null;
    if (p.media) { try { await A.unpackMedia(A.song, p.media); } catch (e) { A.toast("Couldn't add the preset's recordings: " + e.message); return null; } }
    const part = fitPart(p.data, p.spb); A.edit(() => { A.ctxParts().push(part); }); A.toast("Added “" + p.name + "”."); return part;
  };

  A.useSfxPreset = async () => {
    const p = await A.pickPreset("sfx"); if (!p) return null;
    const s = A.clone(p.data); s.id = A.uid();
    if (p.media) { try { await A.unpackMedia(A.song, p.media); } catch (e) { A.toast("Couldn't add the preset's recordings: " + e.message); return null; } }
    A.edit(() => { A.song.sfx.push(s); }, { render: false }); A.toast("Added “" + p.name + "”."); return s;
  };
})();
