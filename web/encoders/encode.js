// Odd Pixel Sound Engine — audio encoders for the browser version (the desktop app encodes natively).
//   FLAC: flac.js (lossless)   MP3 and OGG Vorbis: LAME and libvorbis compiled to WebAssembly (wasm-media-encoders)
// Settings match the desktop app: MP3 320 kbps CBR, OGG Vorbis quality 7, FLAC 16 or 24 bit.
//   await OPSEncoders.load(fmt, baseUrl)      before encoding (MP3 and OGG load their WebAssembly once)
//   OPSEncoders.encode(fmt, planar, channels, rate, bits, tags) -> Uint8Array
//     planar: Uint8Array holding Int32 samples, channel after channel; whole numbers for `bits` (16 or 24)
//     tags: { title, artist, album, comment }
(function (root) {
  "use strict";
  const encoders = {};

  async function load(fmt, base) {
    if (fmt === "flac" || encoders[fmt]) return;
    if (fmt !== "mp3" && fmt !== "ogg") throw new Error("unknown format " + fmt);
    const W = root.WasmMediaEncoder; if (!W) throw new Error("encoder library not loaded");
    encoders[fmt] = await W.createEncoder(fmt === "mp3" ? "audio/mpeg" : "audio/ogg", (base || "") + fmt + ".wasm");
  }

  function channelsOf(planar, channels) {
    const all = new Int32Array(planar.buffer.slice(planar.byteOffset, planar.byteOffset + planar.byteLength));
    const n = all.length / channels;
    return Array.from({ length: channels }, (_, c) => all.subarray(c * n, (c + 1) * n));
  }

  // ID3v2.3 tag (UTF-16 text, so accents survive), placed before the MP3 frames
  function id3(tags) {
    const frames = [];
    const text = (s) => { const b = new Uint8Array(3 + s.length * 2); b[0] = 1; b[1] = 0xff; b[2] = 0xfe; for (let i = 0; i < s.length; i++) { b[3 + i * 2] = s.charCodeAt(i) & 0xff; b[4 + i * 2] = s.charCodeAt(i) >> 8; } return b; };
    const frame = (id, body) => { const h = new Uint8Array(10 + body.length); for (let i = 0; i < 4; i++) h[i] = id.charCodeAt(i);
      const n = body.length; h[4] = (n >>> 24) & 255; h[5] = (n >>> 16) & 255; h[6] = (n >>> 8) & 255; h[7] = n & 255; h.set(body, 10); frames.push(h); };
    if (tags.title) frame("TIT2", text(tags.title));
    if (tags.artist) frame("TPE1", text(tags.artist));
    if (tags.album) frame("TALB", text(tags.album));
    if (tags.comment) { // encoding, language, empty description (UTF-16 BOM + terminator), text
      const t = text(tags.comment).subarray(1), b = new Uint8Array(1 + 3 + 4 + t.length);
      b[0] = 1; b[1] = 0x65; b[2] = 0x6e; b[3] = 0x67; b[4] = 0xff; b[5] = 0xfe; b[6] = 0; b[7] = 0; b.set(t, 8); frame("COMM", b);
    }
    const size = frames.reduce((a, f) => a + f.length, 0), out = new Uint8Array(10 + size);
    out.set([0x49, 0x44, 0x33, 3, 0, 0, (size >> 21) & 127, (size >> 14) & 127, (size >> 7) & 127, size & 127]);
    let o = 10; for (const f of frames) { out.set(f, o); o += f.length; }
    return out;
  }

  function lossy(fmt, chans, rate, bits, tags) {
    const enc = encoders[fmt]; if (!enc) throw new Error(fmt.toUpperCase() + " encoder not loaded");
    const scale = 1 / 2 ** (bits - 1), n = chans[0].length, CH = 1152 * 64, parts = [];
    enc.configure(fmt === "mp3" ? { channels: chans.length, sampleRate: rate, bitrate: 320 } : { channels: chans.length, sampleRate: rate, vbrQuality: 7 });
    for (let s = 0; s < n; s += CH) {
      const e = Math.min(n, s + CH);
      const pcm = chans.map((c) => { const f = new Float32Array(e - s); for (let i = s; i < e; i++) f[i - s] = c[i] * scale; return f; });
      parts.push(enc.encode(pcm).slice()); // the encoder owns its output buffer: copy it
    }
    parts.push(enc.finalize().slice());
    if (fmt === "mp3") parts.unshift(id3(tags));
    const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0)); let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  }

  function encode(fmt, planar, channels, rate, bits, tags) {
    const chans = channelsOf(planar, channels); tags = typeof tags === "string" ? JSON.parse(tags) : tags || {};
    if (fmt === "flac") return root.OPSFlac.encode(chans, rate, bits, { TITLE: tags.title, ARTIST: tags.artist, ALBUM: tags.album, COMMENT: tags.comment });
    return lossy(fmt, chans, rate, bits, tags);
  }

  root.OPSEncoders = { load, encode };
})(typeof self !== "undefined" ? self : globalThis);
