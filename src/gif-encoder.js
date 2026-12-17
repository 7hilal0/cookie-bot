// مشفّر GIF بسيط بدون مكتبات: لوحة ألوان (median cut) + LZW + فروقات الإطارات

// rgb: Uint8Array مسطّحة [r,g,b,r,g,b,...] → لوحة بحد أقصى maxColors لون (Uint8Array)
export function buildPalette(rgb, maxColors = 255) {
  const n = Math.floor(rgb.length / 3);
  const idx = new Uint32Array(n);
  for (let i = 0; i < n; i++) idx[i] = i;
  const info = (s, e) => {
    const mn = [255, 255, 255], mx = [0, 0, 0];
    for (let i = s; i < e; i++) {
      const p = idx[i] * 3;
      for (let c = 0; c < 3; c++) {
        const v = rgb[p + c];
        if (v < mn[c]) mn[c] = v;
        if (v > mx[c]) mx[c] = v;
      }
    }
    let ch = 0, range = mx[0] - mn[0];
    for (let c = 1; c < 3; c++) if (mx[c] - mn[c] > range) { range = mx[c] - mn[c]; ch = c; }
    return { s, e, ch, range, score: range * Math.sqrt(e - s) };
  };
  const boxes = n ? [info(0, n)] : [];
  while (boxes.length < maxColors) {
    let bi = -1;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      if (b.e - b.s > 1 && b.range > 0 && (bi < 0 || b.score > boxes[bi].score)) bi = i;
    }
    if (bi < 0) break;
    const b = boxes[bi];
    const ch = b.ch;
    idx.subarray(b.s, b.e).sort((a, c) => rgb[a * 3 + ch] - rgb[c * 3 + ch]);
    const mid = (b.s + b.e) >> 1;
    boxes.splice(bi, 1, info(b.s, mid), info(mid, b.e));
  }
  const pal = new Uint8Array(Math.max(1, boxes.length) * 3);
  boxes.forEach((b, k) => {
    let r = 0, g = 0, bl = 0;
    for (let i = b.s; i < b.e; i++) { const p = idx[i] * 3; r += rgb[p]; g += rgb[p + 1]; bl += rgb[p + 2]; }
    const cnt = b.e - b.s;
    pal[k * 3] = Math.round(r / cnt); pal[k * 3 + 1] = Math.round(g / cnt); pal[k * 3 + 2] = Math.round(bl / cnt);
  });
  return pal;
}

// يرجع دالة (r,g,b) → رقم أقرب لون في اللوحة (مع كاش)
export function makeMapper(palette) {
  const n = palette.length / 3;
  const cache = new Int16Array(32768).fill(-1);
  return (r, g, b) => {
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    let v = cache[key];
    if (v < 0) {
      const rr = (r & 0xf8) | 4, gg = (g & 0xf8) | 4, bb = (b & 0xf8) | 4;
      let best = 0, bd = Infinity;
      for (let i = 0; i < n; i++) {
        const dr = palette[i * 3] - rr, dg = palette[i * 3 + 1] - gg, db = palette[i * 3 + 2] - bb;
        const d = dr * dr + dg * dg + db * db;
        if (d < bd) { bd = d; best = i; }
      }
      cache[key] = v = best;
    }
    return v;
  };
}

function lzw(indices) {
  const MIN = 8, CLEAR = 1 << MIN, EOI = CLEAR + 1;
  const out = [];
  let codeSize = MIN + 1, next = EOI + 1, cur = 0, bits = 0;
  let dict = new Map();
  const emit = (code) => {
    cur |= code << bits; bits += codeSize;
    while (bits >= 8) { out.push(cur & 255); cur >>>= 8; bits -= 8; }
  };
  emit(CLEAR);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i], key = (prefix << 8) | k;
    const hit = dict.get(key);
    if (hit !== undefined) { prefix = hit; continue; }
    emit(prefix);
    if (next >= (1 << codeSize) && codeSize < 12) codeSize++;
    if (next < 4096) dict.set(key, next++);
    else { emit(CLEAR); dict.clear(); codeSize = MIN + 1; next = EOI + 1; }
    prefix = k;
  }
  emit(prefix);
  emit(EOI);
  if (bits > 0) out.push(cur & 255);
  return out;
}

const le16 = (v) => [v & 255, (v >> 8) & 255];

// palette: Uint8Array (حتى 256 لون، يُكمَّل بالأصفار)
// frames: [{ x, y, w, h, idx: Uint8Array(w*h), delay (بالجزء من 100 ثانية), transparent?: رقم لون شفاف }]
export function encodeGif({ width, height, palette, frames, loop = 0 }) {
  const out = [...Buffer.from('GIF89a'), ...le16(width), ...le16(height), 0xf7, 0, 0];
  const gct = new Uint8Array(768);
  gct.set(palette.subarray(0, 768));
  out.push(...gct);
  out.push(0x21, 0xff, 0x0b, ...Buffer.from('NETSCAPE2.0'), 0x03, 0x01, ...le16(loop), 0x00);
  for (const f of frames) {
    const hasT = f.transparent !== undefined;
    out.push(0x21, 0xf9, 0x04, (1 << 2) | (hasT ? 1 : 0), ...le16(f.delay ?? 6), hasT ? f.transparent : 0, 0x00);
    out.push(0x2c, ...le16(f.x), ...le16(f.y), ...le16(f.w), ...le16(f.h), 0x00);
    out.push(8);
    const data = lzw(f.idx);
    for (let i = 0; i < data.length; i += 255) {
      const chunk = data.slice(i, i + 255);
      out.push(chunk.length, ...chunk);
    }
    out.push(0x00);
  }
  out.push(0x3b);
  return Buffer.from(out);
}
