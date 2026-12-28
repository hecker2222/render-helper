// LoRIII Cut in the browser: three full-size BiRefNet models (MIT, Peng Zheng). Their weights come straight from the author's pages on Hugging Face.
// Ours is the plan: the same network, rewritten in slices so it fits on an ordinary graphics card, with a recipe for each weight.
export const NETS = {general: ['BiRefNet', 1024], dynamic: ['BiRefNet_dynamic', 1024], high: ['BiRefNet_HR', 1280]};
const dec = new TextDecoder(), wide = new Float32Array(65536);
for (let i = 0; i < 65536; i++) { const e = i >> 10 & 31, f = i & 1023; wide[i] = (i & 32768 ? -1 : 1) * (e === 0 ? f * 2 ** -24 : e === 31 ? (f ? NaN : Infinity) : (1 + f / 1024) * 2 ** (e - 15)); }
const F = new Float32Array(1), I = new Uint32Array(F.buffer);
function half(v) { F[0] = v; const x = I[0], s = x >>> 16 & 32768, a = Math.abs(F[0]); if (a >= 65520) return s | 31744; if (a < 2 ** -14) return s | even(a * 2 ** 24); const e = (x >>> 23 & 255) - 112, m = x & 8388607; let r = e << 10 | m >>> 13; const q = m & 8191; if (q > 4096 || q === 4096 && r & 1) r++; return s | r; }
function even(v) { const f = Math.floor(v), d = v - f; return d > .5 || d === .5 && f & 1 ? f + 1 : f; }
const BOX = 'rh-loriii';
export async function ready() { const box = await caches.open(BOX), k = await Promise.all(Object.keys(NETS).map(n => box.match('/' + n))); return k.every(Boolean); }
async function file(name, say) {
  const box = await caches.open(BOX), old = await box.match('/' + name); if (old) return old.blob();
  const f = await fetch(`https://huggingface.co/ZhengPeng7/${NETS[name][0]}/resolve/main/model.safetensors`); if (!f.ok) throw new Error('LoRIII Cut could not be downloaded (' + f.status + ')');
  const of = +f.headers.get('content-length') || 444473596, rd = f.body.getReader(), parts = []; let got = 0, last = 0;
  for (;;) { const {done, value} = await rd.read(); if (done) break; parts.push(value); got += value.length; if (got - last > 2e6) { last = got; say(got, of); } }
  const b = new Blob(parts); if (b.size !== of) throw new Error('the download was cut short'); try { await box.put('/' + name, new Response(b)); } catch {} return b;
}
export async function fill(plan, blob) {
  const v = new DataView(plan.buffer, plan.byteOffset), J = v.getUint32(0, true), N = v.getUint32(4, true), P = JSON.parse(dec.decode(plan.subarray(8, 8 + J))), net = plan.slice(8 + J, 8 + J + N), out = new Uint8Array(P.size);
  const n = Number(new DataView(await blob.slice(0, 8).arrayBuffer()).getBigUint64(0, true)), H = JSON.parse(await blob.slice(8, 8 + n).text());
  const raw = async k => { const t = H[k]; if (!t || t.dtype !== 'F16') throw new Error('the model file has changed'); const [a, b] = t.data_offsets; return blob.slice(8 + n + a, 8 + n + b).arrayBuffer(); };
  const nums = async k => Float32Array.from(new Uint16Array(await raw(k)), x => wide[x]), norms = {};
  const norm = k => norms[k] ??= (async () => { const [g, b, m, s] = await Promise.all(['weight', 'bias', 'running_mean', 'running_var'].map(x => nums(k + '.' + x))); return {k: g.map((x, i) => x / Math.sqrt(s[i] + 1e-5)), b, m}; })();
  for (const r of P.t) { const [d, o, l] = r.slice(-3), to = new Uint16Array(out.buffer, o, l / 2), k = r[0];
    if (k === 'n') { const a = new Uint16Array(await raw(r[1])); if (a.length !== to.length) throw new Error('the model file has changed'); to.set(a); }
    else if (k === 'T') { const a = new Uint16Array(await raw(r[1])), [w, h] = H[r[1]].shape; for (let y = 0; y < w; y++) for (let x = 0; x < h; x++) to[x * w + y] = a[y * h + x]; }
    else if (k === 'B') { const q = await norm(r[3]), a = r[1] ? await nums(r[1]) : null; for (let i = 0; i < to.length; i++) to[i] = half(((a ? a[i] : 0) - q.m[i]) * q.k[i] + q.b[i]); }
    else { const a = new Uint16Array(await raw(r[1])), z = r[2] < 0 ? 1 : H[r[1]].shape[3], j = Math.max(0, r[2]), q = k === 'C' ? await norm(r[3]) : null; if (a.length !== to.length * z) throw new Error('the model file has changed'); const c = q ? to.length / q.k.length : 0;
      for (let i = 0; i < to.length; i++) to[i] = q ? half(wide[a[i * z + j]] * q.k[i / c | 0]) : a[i * z + j]; } }
  return {net, data: out};
}
export async function load(name, plan, say) { return fill(plan, await file(name, say)); }
