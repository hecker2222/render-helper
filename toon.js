// Test module: ToonOut, a BiRefNet trained on anime (MIT, Muratori & Seytre). The weights come straight from Hugging Face.
// Only a small plan is ours: it runs the same steps in slices, so the model fits on an ordinary graphics card.
const FROM = 'https://huggingface.co/sprited/birefnet-toonout-onnx/resolve/main/birefnet-toonout-fp16.onnx', dec = new TextDecoder();
const vi = (b, p) => { let r = 0, s = 1, c; do { c = b[p++]; r += (c & 127) * s; s *= 128; } while (c & 128); return [r, p]; };
async function file(id) {
  const box = await caches.open('rh-toonout'), old = await box.match('/toonout-fp16'); if (old) return old.blob();
  const f = await fetch(FROM); if (!f.ok) throw new Error('ToonOut could not be downloaded (' + f.status + ')'); const of = +f.headers.get('content-length') || 492381880, rd = f.body.getReader(), parts = []; let got = 0, last = 0;
  for (;;) { const {done, value} = await rd.read(); if (done) break; parts.push(value); got += value.length; if (got - last > 2e6) { last = got; self.postMessage({id, got, of, label: 'toon'}); } } const b = new Blob(parts); try { await box.put('/toonout-fp16', new Response(b)); } catch {} return b;
}
async function weights(fb) { // names, shapes and places of the numbers inside the file
  const rd = async (a, n) => new Uint8Array(await fb.slice(a, a + n).arrayBuffer()), W = []; let pos = 0, gs = 0, ge = 0;
  while (pos < fb.size) { const h = await rd(pos, 20), [t, p] = vi(h, 0), f = Math.floor(t / 8); if (t % 8 === 2) { const [l, q] = vi(h, p); if (f === 7) { gs = pos + q; ge = gs + l; } pos += q + l; } else if (t % 8 === 0) pos += vi(h, p)[1]; else break; }
  let buf = null, bs = 0; const need = async (a, n) => { if (!buf || a < bs || a + n > bs + buf.length) { bs = a; buf = await rd(a, Math.max(n, 1 << 20)); } return a - bs; }; pos = gs;
  while (pos < ge) { const o = await need(pos, 20), [t, p] = vi(buf, o), [l, q] = vi(buf, p), body = pos + (q - o); if (Math.floor(t / 8) === 5) { let k = await need(body, Math.min(l, 400)); const end = k + Math.min(l, 400), base = body - k, d = []; let name = '', off = 0, len = 0;
    while (k < end) { const [tt, a] = vi(buf, k), f = Math.floor(tt / 8); if (tt % 8 === 2) { const [ll, b] = vi(buf, a); if (f === 8) name = dec.decode(buf.subarray(b, b + ll)); if (f === 1) for (let z = b; z < b + ll;) { const [v, y] = vi(buf, z); d.push(v); z = y; } if (f === 9) { off = base + b; len = ll; } k = b + ll; } else { const [v, b] = vi(buf, a); if (f === 1) d.push(v); k = b; } } W.push({name, dims: d.join('x'), off, len}); } pos = body + l; }
  return W;
}
export async function toonOut(id, get) {
  const fb = await file(id), by = {}, K = {Conv: [], MatMul: [], Add: []}; for (const w of await weights(fb)) { by[w.name] = w; const m = /^onnx::(\w+?)_(\d+)$/.exec(w.name); if (m) K[m[1]].push(w); } const R = K.MatMul.slice(99), g = await get(['g/toon.bin'], id, 'plan');
  const v = new DataView(g.buffer, g.byteOffset), J = v.getUint32(0, true), N = v.getUint32(4, true), P = JSON.parse(dec.decode(g.subarray(8, 8 + J))), net = g.slice(8 + J, 8 + J + N), out = new Uint8Array(P.size), part = async w => fb.slice(w.off, w.off + w.len).arrayBuffer();
  for (const [k, r, d, o, l] of P.t) { if (k === 'S') { const [i, j, z] = r, src = new Uint16Array(await part(R[i])), dst = new Uint16Array(out.buffer, o, l / 2); if (src.length !== dst.length * z) throw new Error('ToonOut changed its file'); for (let q = 0; q < dst.length; q++) dst[q] = src[q * z + j]; continue; }
    const w = k === 'n' ? by[r] : K[k][r]; if (!w || w.len !== l || w.dims !== d) throw new Error('ToonOut changed its file'); out.set(new Uint8Array(await part(w)), o); }
  return {net, data: out};
}
