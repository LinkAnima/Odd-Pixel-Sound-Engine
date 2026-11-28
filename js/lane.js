// Odd Pixel Sound Engine — automation lane editor (used by the Loop and Song screens).
// Click to add a point, drag to move it, double-click (or select + Delete) to remove it.
(() => {
  const A = App;
  A.lane = (el, o) => {
    // o: {points: [[x, v]], xMax, snap, height, label(v) -> text, onChange(points), from (x of left edge), to}
    const H = o.height || 72, from = o.from || 0, to = o.to || o.xMax;
    let pts = (o.points || []).map((p) => [p[0], p[1]]).sort((a, b) => a[0] - b[0]);
    let drag = null, sel = -1;
    el.classList.add("lanebox"); el.tabIndex = 0; el.setAttribute("role", "application");
    el.setAttribute("aria-label", (o.name || "Automation") + " lane. Click to add a point, drag to move, double-click to remove.");
    const draw = () => {
      const W = el.clientWidth || 600;
      const X = (x) => ((x - from) / (to - from)) * W, Y = (v) => (1 - v) * (H - 12) + 6;
      let d = "";
      if (pts.length) {
        const first = pts[0], last = pts[pts.length - 1];
        d = "M0," + Y(first[1]) + pts.map((p) => " L" + X(p[0]) + "," + Y(p[1])).join("") + " L" + W + "," + Y(last[1]);
      } else d = "M0," + Y(o.empty ?? 0.5) + " L" + W + "," + Y(o.empty ?? 0.5);
      el.innerHTML = '<svg width="' + W + '" height="' + H + '" aria-hidden="true">' +
        '<path d="' + d + '" fill="none" stroke="' + (pts.length ? "var(--ink)" : "var(--grid)") + '" stroke-width="2" ' + (pts.length ? "" : 'stroke-dasharray="4 4"') + "/>" +
        pts.map((p, i) => '<rect x="' + (X(p[0]) - 5) + '" y="' + (Y(p[1]) - 5) + '" width="10" height="10" fill="' + (i === sel ? "var(--signal)" : "var(--ink)") + '"/>').join("") +
        "</svg>" + (sel >= 0 && pts[sel] ? '<span class="lanetip">' + A.esc(o.label ? o.label(pts[sel][1]) : Math.round(pts[sel][1] * 100) + "%") + "</span>" : "");
    };
    const toXY = (e) => {
      const r = el.getBoundingClientRect(); const W = r.width;
      let x = from + ((e.clientX - r.left) / W) * (to - from); const s = o.snap || 1; x = A.clamp(Math.round(x / s) * s, 0, o.xMax);
      const v = A.clamp(1 - (e.clientY - r.top - 6) / (H - 12), 0, 1); return [x, Math.round(v * 1000) / 1000];
    };
    const hit = (e) => {
      const r = el.getBoundingClientRect(); const W = r.width;
      return pts.findIndex((p) => Math.abs(((p[0] - from) / (to - from)) * W - (e.clientX - r.left)) < 8 && Math.abs((1 - p[1]) * (H - 12) + 6 - (e.clientY - r.top)) < 8);
    };
    const commit = () => { pts.sort((a, b) => a[0] - b[0]); o.onChange(pts.map((p) => [p[0], p[1]])); };
    el.addEventListener("pointerdown", (e) => {
      e.preventDefault(); el.focus(); const i = hit(e);
      if (i >= 0) { sel = i; drag = i; } else { pts.push(toXY(e)); pts.sort((a, b) => a[0] - b[0]); sel = pts.findIndex((p) => p[0] === toXY(e)[0]); drag = sel; }
      el.setPointerCapture(e.pointerId); draw();
    });
    el.addEventListener("pointermove", (e) => { if (drag == null) return; pts[drag] = toXY(e); draw(); });
    el.addEventListener("pointerup", () => { if (drag == null) return; drag = null; commit(); });
    el.addEventListener("dblclick", (e) => { const i = hit(e); if (i >= 0) { pts.splice(i, 1); sel = -1; draw(); commit(); } });
    el.addEventListener("keydown", (e) => {
      if ((e.key === "Delete" || e.key === "Backspace") && sel >= 0) { e.preventDefault(); e.stopPropagation(); pts.splice(sel, 1); sel = -1; draw(); commit(); }
      if (sel >= 0 && (e.key === "ArrowUp" || e.key === "ArrowDown")) { e.preventDefault(); e.stopPropagation(); pts[sel][1] = A.clamp(pts[sel][1] + (e.key === "ArrowUp" ? 0.05 : -0.05), 0, 1); draw(); commit(); }
    });
    new ResizeObserver(draw).observe(el); draw();
    return { redraw: draw };
  };
})();
