// Odd Pixel Sound Engine — a small FLAC encoder (lossless: decodes back to exactly the same samples).
// Fixed linear predictors (orders 0-4), Rice-coded residuals, mid/side stereo when it is smaller, Vorbis comment tags.
// Works in the page, a worker or Node: OPSFlac.encode(channels, rate, bits, tags) -> Uint8Array
//   channels: array of Int32Array (one per channel, 1 or 2), samples as whole numbers for `bits` (16 or 24)
//   tags: { TITLE, ARTIST, ALBUM, COMMENT, ... } (optional)
(function (root) {
  "use strict";
  const BLOCK = 4096;

  // ---------------------------------------------------------------- bit writer (most significant bit first)
  class Bits {
    constructor(size) { this.buf = new Uint8Array(size || 1 << 20); this.pos = 0; this.acc = 0; this.n = 0; }
    grow(extra) {
      if (this.pos + extra <= this.buf.length) return;
      const b = new Uint8Array(Math.max(this.buf.length * 2, this.pos + extra)); b.set(this.buf.subarray(0, this.pos)); this.buf = b;
    }
    put(v, n) { // n <= 16
      this.acc = (this.acc << n) | (v & ((1 << n) - 1)); this.n += n;
      while (this.n >= 8) { this.n -= 8; this.buf[this.pos++] = (this.acc >>> this.n) & 0xff; }
      this.acc &= (1 << this.n) - 1;
    }
    write(v, n) { // n <= 32; v may be negative (two's complement of n bits)
      this.grow(8);
      if (n > 16) { this.put(Math.floor(v / 65536) & ((1 << (n - 16)) - 1), n - 16); this.put(v & 0xffff, 16); } else this.put(v, n);
    }
    zeros(q) { this.grow((q >> 3) + 8); while (q >= 16) { this.put(0, 16); q -= 16; } if (q) this.put(0, q); }
    align() { if (this.n) this.put(0, 8 - this.n); }
    bytes() { return this.buf.subarray(0, this.pos); }
  }

  // ---------------------------------------------------------------- CRCs used by FLAC frames
  const CRC8 = new Uint8Array(256), CRC16 = new Uint16Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i; for (let j = 0; j < 8; j++) c = c & 0x80 ? ((c << 1) ^ 0x07) & 0xff : (c << 1) & 0xff; CRC8[i] = c;
    let d = i << 8; for (let j = 0; j < 8; j++) d = d & 0x8000 ? ((d << 1) ^ 0x8005) & 0xffff : (d << 1) & 0xffff; CRC16[i] = d;
  }
  const crc8 = (b, s, e) => { let c = 0; for (let i = s; i < e; i++) c = CRC8[c ^ b[i]]; return c; };
  const crc16 = (b, s, e) => { let c = 0; for (let i = s; i < e; i++) c = ((c << 8) ^ CRC16[(c >> 8) ^ b[i]]) & 0xffff; return c; };

  // ---------------------------------------------------------------- residuals
  const zig = (r) => (r >= 0 ? r * 2 : -r * 2 - 1);

  function fixedResidual(x, k, out) { // out[i] for i >= k
    const n = x.length;
    if (k === 0) for (let i = 0; i < n; i++) out[i] = x[i];
    else if (k === 1) for (let i = 1; i < n; i++) out[i] = x[i] - x[i - 1];
    else if (k === 2) for (let i = 2; i < n; i++) out[i] = x[i] - 2 * x[i - 1] + x[i - 2];
    else if (k === 3) for (let i = 3; i < n; i++) out[i] = x[i] - 3 * x[i - 1] + 3 * x[i - 2] - x[i - 3];
    else for (let i = 4; i < n; i++) out[i] = x[i] - 4 * x[i - 1] + 6 * x[i - 2] - 4 * x[i - 3] + x[i - 4];
  }

  // estimated size of res[s..e) with the best Rice parameter, from the sum of the zigzagged values
  function riceEstimate(sum, cnt) {
    if (cnt <= 0) return { p: 0, bits: 0 };
    let best = null;
    for (let p = 0; p <= 30; p++) {
      const bits = cnt * (p + 1) + Math.floor(sum / 2 ** p);
      if (!best || bits < best.bits) best = { p, bits }; else break; // the estimate is convex in p
    }
    return best;
  }

  // choose the partition order with the fewest (estimated) bits; prefix[i] = sum of zig(res[0..i))
  function planResidual(prefix, n, k) {
    let best = null;
    for (let order = 0; order <= 8; order++) {
      if (n % (1 << order)) break;
      const part = n >> order; if (part <= k) break;
      const params = []; let bits = 0;
      for (let i = 0; i < 1 << order; i++) {
        const s = i === 0 ? k : i * part, e = (i + 1) * part, c = riceEstimate(prefix[e] - prefix[s], e - s);
        params.push(c.p); bits += c.bits;
      }
      const wide = params.some((p) => p > 14), pbits = wide ? 5 : 4;
      bits += 2 + 4 + (1 << order) * pbits;
      if (!best || bits < best.bits) best = { order, params, bits, wide };
    }
    return best;
  }

  function writeResidual(w, res, n, k, plan) {
    w.write(plan.wide ? 1 : 0, 2); w.write(plan.order, 4);
    const part = n >> plan.order, pbits = plan.wide ? 5 : 4;
    for (let i = 0; i < 1 << plan.order; i++) {
      const p = plan.params[i]; w.write(p, pbits);
      const s = i === 0 ? k : i * part, e = (i + 1) * part, mask = p ? 2 ** p : 1;
      for (let j = s; j < e; j++) {
        const u = zig(res[j]), q = Math.floor(u / mask);
        w.zeros(q); w.put(1, 1); if (p) w.write(u % mask, p);
      }
    }
  }

  // a subframe: constant, the best fixed predictor, or verbatim; returns { bits, emit(w) }
  function planSubframe(x, bps) {
    const n = x.length; let same = true;
    for (let i = 1; i < n; i++) if (x[i] !== x[0]) { same = false; break; }
    if (same) return { bits: 8 + bps, emit: (w) => { w.write(0, 8); w.write(x[0], bps); } };
    const res = new Float64Array(n), prefix = new Float64Array(n + 1); let best = null;
    for (let k = 0; k <= Math.min(4, n - 1); k++) {
      fixedResidual(x, k, res);
      for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + (i < k ? 0 : zig(res[i]));
      const plan = planResidual(prefix, n, k); if (!plan) continue;
      const bits = 8 + k * bps + plan.bits;
      if (!best || bits < best.bits) best = { k, plan, bits, res: Float64Array.from(res) };
    }
    const verbatim = 8 + n * bps;
    if (!best || best.bits >= verbatim) return { bits: verbatim, emit: (w) => { w.write(2, 8); for (let i = 0; i < n; i++) w.write(x[i], bps); } };
    return { bits: best.bits, emit: (w) => {
      w.write((8 | best.k) << 1, 8); for (let i = 0; i < best.k; i++) w.write(x[i], bps);
      writeResidual(w, best.res, n, best.k, best.plan);
    } };
  }

  function utf8Num(w, v) { // FLAC's UTF-8-style frame number
    if (v < 0x80) { w.write(v, 8); return; }
    let bytes = 2; while (v >= 2 ** (5 * bytes + 1)) bytes++;
    w.write(((0xff00 >> bytes) & 0xff) | Math.floor(v / 2 ** (6 * (bytes - 1))), 8);
    for (let i = bytes - 2; i >= 0; i--) w.write(0x80 | (Math.floor(v / 2 ** (6 * i)) & 0x3f), 8);
  }

  function encode(channels, rate, bits, tags) {
    const nch = channels.length, total = channels[0].length;
    if (nch < 1 || nch > 2) throw new Error("FLAC: 1 or 2 channels");
    if (bits !== 16 && bits !== 24) throw new Error("FLAC: 16 or 24 bit");
    const w = new Bits(Math.max(1 << 16, Math.ceil(total * nch * bits / 8 * 0.75) + 4096));
    // stream header
    w.write(0x664c6143, 32); // "fLaC"
    w.write(0, 1); w.write(0, 7); w.write(34, 24); // STREAMINFO
    w.write(BLOCK, 16); w.write(BLOCK, 16); w.write(0, 24); w.write(0, 24);
    w.write(rate, 20); w.write(nch - 1, 3); w.write(bits - 1, 5);
    w.write(Math.floor(total / 2 ** 32), 4); w.write(total % 2 ** 32, 32);
    for (let i = 0; i < 4; i++) w.write(0, 32); // MD5 not computed (allowed: "unknown")
    const enc = new TextEncoder(), vendor = enc.encode("Odd Pixel Sound Engine");
    const comments = Object.entries(tags || {}).filter(([, v]) => v != null && v !== "").map(([k, v]) => enc.encode(k.toUpperCase() + "=" + v));
    const le32 = (v) => { for (let i = 0; i < 4; i++) w.write((v >>> (8 * i)) & 0xff, 8); };
    w.write(1, 1); w.write(4, 7); // last metadata block: VORBIS_COMMENT
    w.write(4 + vendor.length + 4 + comments.reduce((a, c) => a + 4 + c.length, 0), 24);
    le32(vendor.length); for (const b of vendor) w.write(b, 8);
    le32(comments.length); for (const c of comments) { le32(c.length); for (const b of c) w.write(b, 8); }

    const srCode = { 88200: 1, 176400: 2, 192000: 3, 8000: 4, 16000: 5, 22050: 6, 24000: 7, 32000: 8, 44100: 9, 48000: 10, 96000: 11 }[rate] || 0;
    const bpsCode = bits === 16 ? 4 : 6;
    for (let f = 0, start = 0; start < total; f++, start += BLOCK) {
      const n = Math.min(BLOCK, total - start);
      const blk = channels.map((c) => c.subarray(start, start + n));
      let assign = nch - 1, subs;
      if (nch === 2) { // independent vs mid/side: keep the smaller
        const ind = [planSubframe(blk[0], bits), planSubframe(blk[1], bits)];
        const mid = new Int32Array(n), side = new Int32Array(n);
        for (let i = 0; i < n; i++) { const l = blk[0][i], r = blk[1][i]; side[i] = l - r; mid[i] = (l + r) >> 1; }
        const ms = [planSubframe(mid, bits), planSubframe(side, bits + 1)];
        if (ms[0].bits + ms[1].bits < ind[0].bits + ind[1].bits) { assign = 10; subs = ms; } else subs = ind;
      } else subs = [planSubframe(blk[0], bits)];
      const s0 = w.pos;
      w.write(0xfff8, 16); w.write(7, 4); w.write(srCode, 4); w.write(assign, 4); w.write(bpsCode, 3); w.write(0, 1);
      utf8Num(w, f); w.write(n - 1, 16);
      if (srCode === 0) throw new Error("FLAC: unsupported sample rate " + rate);
      w.write(crc8(w.buf, s0, w.pos), 8);
      for (const s of subs) s.emit(w);
      w.align(); w.grow(2); w.write(crc16(w.buf, s0, w.pos), 16);
    }
    return w.bytes().slice();
  }

  root.OPSFlac = { encode };
})(typeof self !== "undefined" ? self : globalThis);
