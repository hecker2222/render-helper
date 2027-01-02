import {keyBackground, keepParts, findBubbles, grow} from './key.js?v=5';
import {fuse} from './fuse.js?v=5';
import {unpack} from './pack.js?v=1';
import {toonOut as fetchToon} from './toon.js?v=1';
import {NETS, load as fetchBig, ready as bigReady} from './loriii.js?v=1';
import {settleThree, ownColor, closeUp, cubic} from './loriii-fuse.js?v=3';
import {refineEdge, settle, solid} from './edge.js?v=5';
let ort = null, gpu = false, live = null;
// One model runs at a time. A tap goes to the front of the line, ahead of work done in the background.
const line = []; let going = false;
function turn(fn, first) { return new Promise((ok, no) => { line[first ? 'unshift' : 'push']({fn, ok, no}); (async () => { if (going) return; going = true; while (line.length) { const j = line.shift(); try { j.ok(await j.fn()); } catch (e) { j.no(e); } } going = false; })(); }); }
// Keep downloaded models on the device, so each one is only fetched once.
const VER = 'v2-';
const db = () => new Promise((ok, no) => { const r = indexedDB.open('render-helper', 1); r.onupgradeneeded = () => r.result.createObjectStore('f'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
async function kept(key, val) {
  try { const d = await db(), t = d.transaction('f', val ? 'readwrite' : 'readonly').objectStore('f'); const r = val ? t.put(val, VER + key) : t.get(VER + key);
    return await new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); } catch { return null; }
}
async function get(paths, id, label) {
  const key = paths.join(), old = await kept(key); if (old) return old;
  const parts = []; let got = 0;
  const res = await Promise.all(paths.map(p => fetch(new URL(p, import.meta.url))));
  for (const r of res) {
    if (!r.ok) throw new Error('could not download the cutter (' + r.status + ')');
    const rd = r.body.getReader();
    for (;;) { const {done, value} = await rd.read(); if (done) break; parts.push(value); got += value.length; self.postMessage({id, got, label}); }
  }
  const out = new Uint8Array(got); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  await kept(key, out); return out;
}
// Use the graphics card when the browser can reach a real one, and the processor otherwise.
let booting = null, roomy = true; const phone = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
function boot(id) { return booting ??= (async () => {
  let card = null; try { card = await navigator.gpu?.requestAdapter({powerPreference: 'high-performance'}); } catch {} gpu = !!card && card.features.has('shader-f16') && !card.info?.isFallbackAdapter; roomy = !phone && (navigator.deviceMemory || 8) > 4;
  const file = gpu ? 'gpu/ort-wasm-simd-threaded.asyncify' : null, start = async () => { ort = await import(gpu ? './gpu/ort.webgpu.min.mjs' : './ort.js'); ort.env.logLevel = 'error'; ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(navigator.hardwareConcurrency > 8 ? 8 : 4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1)) : 1; if (gpu) ort.env.wasm.wasmPaths = {mjs: new URL(file + '.mjs', import.meta.url).href}; ort.env.wasm.wasmBinary = (await get([gpu ? file + '.wasm' : 'ort.wasm'], id, gpu ? 'engineg' : 'engine')).buffer; };
  await start(); self.postMessage({id, engine: gpu ? 'gpu' : 'cpu'});
})().catch(e => { booting = null; throw e; }); }
const pool = new Map();
async function drop(but) { if (live) { await live.s.release(); live = null; } for (const [k, s] of pool) if (k !== but) { pool.delete(k); await s.release(); } }
async function onCard(key, make) { // models stay on the card on a PC; a phone keeps one
  if (pool.has(key)) return pool.get(key); if (!roomy) await drop(); else if (live) await drop(key);
  const {net, data} = await make(), s = await ort.InferenceSession.create(net, {executionProviders: ['webgpu'], ...(data ? {externalData: [{path: 'f', data}]} : {})}); pool.set(key, s); return s;
}
async function session(name, n, id) {
  await boot(id); const weights = () => get([`m/${name}-a.bin`, `m/${name}-b.bin`], id, 'model');
  if (gpu) return onCard(name + n, async () => unpack(await get([`g/${name}-${n}h.bin`], id, 'plan'), await weights()));
  if (live?.key === name + n) return live.s;
  // One model in memory at a time: phones have little to spare.
  if (live) { await live.s.release(); live = null; }
  const graph = await get([`m/${name}-${n}.bin`], id, 'plan'), data = await weights();
  const s = await ort.InferenceSession.create(graph, {executionProviders: ['wasm'], externalData: [{path: 'w', data}], enableCpuMemArena: false, enableMemPattern: false});
  live = {key: name + n, s}; return s;
}

// The anime model wants the picture letterboxed; the general one wants it stretched to the square.
function prepare(bmp, name, N) {
  const c = new OffscreenCanvas(N, N), g = c.getContext('2d', {willReadFrequently: true}), r = {x: 0, y: 0, w: N, h: N};
  g.imageSmoothingQuality = 'high'; g.fillRect(0, 0, N, N);
  if (name === 'anime') { const k = N / Math.max(bmp.width, bmp.height); r.w = Math.max(1, Math.round(bmp.width * k)); r.h = Math.max(1, Math.round(bmp.height * k)); r.x = (N - r.w) >> 1; r.y = (N - r.h) >> 1; }
  g.drawImage(bmp, r.x, r.y, r.w, r.h);
  const d = g.getImageData(0, 0, N, N).data, p = N * N, t = new Float32Array(3 * p), off = name === 'anime' ? 0 : .5;
  for (let i = 0; i < p; i++) { t[i] = d[i * 4] / 255 - off; t[i + p] = d[i * 4 + 1] / 255 - off; t[i + 2 * p] = d[i * 4 + 2] / 255 - off; }
  return {t, r};
}
function boxBlur(a, w, h, r) {
  const t = new Float32Array(a.length), o = new Float32Array(a.length), n = 2*r + 1;
  for (let y = 0; y < h; y++) { const q = y*w; let s = a[q]*r; for (let i = 0; i <= r; i++) s += a[q + Math.min(i, w-1)];
    for (let x = 0; x < w; x++) { t[q+x] = s/n; s += a[q + Math.min(x+r+1, w-1)] - a[q + Math.max(x-r, 0)]; } }
  const s = new Float32Array(w);
  for (let x = 0; x < w; x++) { s[x] = t[x]*r; for (let i = 0; i <= r; i++) s[x] += t[Math.min(i, h-1)*w + x]; }
  for (let y = 0; y < h; y++) { const q = y*w, a1 = Math.min(y+r+1, h-1)*w, b1 = Math.max(y-r, 0)*w;
    for (let x = 0; x < w; x++) { o[q+x] = s[x]/n; s[x] += t[a1+x] - t[b1+x]; } }
  return o;
}

// Enlarge the small mask to full size, then snap its soft edge to the lines in the picture (guided filter).
function enlarge(p, r, bmp, N) {
  const W = bmp.width, H = bmp.height, m = new Float32Array(W*H);
  for (let y = 0; y < H; y++) {
    const fy = Math.min(r.h-1, Math.max(0, (y+.5)*r.h/H - .5)), y0 = fy|0, y1 = Math.min(r.h-1, y0+1), v = fy-y0;
    for (let x = 0; x < W; x++) {
      const fx = Math.min(r.w-1, Math.max(0, (x+.5)*r.w/W - .5)), x0 = fx|0, x1 = Math.min(r.w-1, x0+1), u = fx-x0;
      const A = (r.y+y0)*N + r.x, B = (r.y+y1)*N + r.x;
      m[y*W+x] = (p[A+x0]*(1-u) + p[A+x1]*u)*(1-v) + (p[B+x0]*(1-u) + p[B+x1]*u)*v;
    }
  }
  const scale = Math.max(W/r.w, H/r.h);
  if (scale > 1.25) {
    const c = new OffscreenCanvas(W, H), g = c.getContext('2d', {willReadFrequently:true}); g.drawImage(bmp, 0, 0);
    const d = g.getImageData(0, 0, W, H).data, I = new Float32Array(W*H);
    for (let i = 0; i < I.length; i++) I[i] = (d[i*4]*.3 + d[i*4+1]*.59 + d[i*4+2]*.11)/255;
    const R = Math.max(2, Math.round(scale*2)), mul = (a, b) => { const o = new Float32Array(a.length); for (let i = 0; i < o.length; i++) o[i] = a[i]*b[i]; return o; };
    const mI = boxBlur(I, W, H, R), mp = boxBlur(m, W, H, R), II = boxBlur(mul(I, I), W, H, R), Ip = boxBlur(mul(I, m), W, H, R);
    for (let i = 0; i < I.length; i++) { const a = (Ip[i] - mI[i]*mp[i]) / (II[i] - mI[i]*mI[i] + 1e-3); II[i] = a; Ip[i] = mp[i] - a*mI[i]; }
    const a = boxBlur(II, W, H, R), b = boxBlur(Ip, W, H, R);
    for (let i = 0; i < I.length; i++) if (m[i] > .02 && m[i] < .98) m[i] = a[i]*I[i] + b[i];
  }
  const o = new Uint8Array(W*H);
  for (let i = 0; i < o.length; i++) o[i] = Math.max(0, Math.min(255, (m[i] - .1)/.8*255 + .5));
  return o;
}

// One quick low-resolution look at the whole picture. It sees big shapes such as wings and weapons better than a close look does.
async function glance(bmp, id) {
  const q = await look(bmp, 'general', 384, id, 'looking'); return {p: q.p, r: q.r, N: q.N};
}
function sized(bmp, max) { const k = Math.min(1, max / Math.max(bmp.width, bmp.height)), w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k)), c = new OffscreenCanvas(w, h), g = c.getContext('2d', {willReadFrequently: true}); g.imageSmoothingQuality = 'high'; g.drawImage(bmp, 0, 0, w, h); return {c, w, h, d: g.getImageData(0, 0, w, h).data}; }
function stretch(a, w, h, W, H, z = 1) {
  const o = z === 1 ? new Float32Array(W * H) : new Uint8Array(W * H * z);
  for (let y = 0; y < H; y++) { const fy = Math.max(0, Math.min(h - 1, (y + .5) * h / H - .5)), y0 = fy | 0, y1 = Math.min(h - 1, y0 + 1), v = fy - y0;
    for (let x = 0; x < W; x++) { const fx = Math.max(0, Math.min(w - 1, (x + .5) * w / W - .5)), x0 = fx | 0, x1 = Math.min(w - 1, x0 + 1), u = fx - x0;
      if (z === 1) o[y * W + x] = (a[y0 * w + x0] * (1 - u) + a[y0 * w + x1] * u) * (1 - v) + (a[y1 * w + x0] * (1 - u) + a[y1 * w + x1] * u) * v;
      else { const q = ((v > .5 ? y1 : y0) * w + (u > .5 ? x1 : x0)) * z, i = (y * W + x) * z; for (let k = 0; k < z; k++) o[i + k] = a[q + k]; } } }
  return o;
}
function pixels(bmp) { const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d', {willReadFrequently: true}); g.drawImage(bmp, 0, 0); return g.getImageData(0, 0, bmp.width, bmp.height).data; }
let memo = {key: null, m: new Map()};
// If the card gives up, the processor takes over.
const steady = fn => turn(async () => { try { return await fn(); } catch (e) { if (!gpu) throw e; gpu = false; pool.clear(); return fn(); } });
async function look(bmp, name, N, id, stage, key) {
  if (key && memo.key === key && memo.m.has(name + N)) { const q = memo.m.get(name + N); return {...q, p: q.p.slice()}; }
  const {t, r} = prepare(bmp, name, N), p = await steady(async () => { const s = await session(name, N, id); if (stage) self.postMessage({id, stage}); const out = await s.run({[s.inputNames[0]]: new ort.Tensor('float32', t, [1, 3, N, N])}); return out[s.outputNames[0]].data.slice(); });
  let on = 0; for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) if (p[(r.y + y) * N + r.x + x] > .5) on++;
  const q = {p, r, N, cover: on / (r.w * r.h)}; if (key) { if (memo.key !== key) memo = {key, m: new Map()}; memo.m.set(name + N, {...q, p: p.slice()}); } return q;
}
// Cut a look's answer out of its square and resize it.
function answer(q, W, H) { const {r, N, p} = q, a = new Float32Array(r.w * r.h); for (let y = 0; y < r.h; y++) a.set(p.subarray((r.y + y) * N + r.x, (r.y + y) * N + r.x + r.w), y * r.w); return stretch(a, r.w, r.h, W, H); }
const covered = m => { let on = 0; for (let i = 0; i < m.length; i++) if (m[i] > 128) on++; return on / m.length; };

// Who is the character, and what belongs to them? Tested on real render requests: manga, comic covers, games, glow.
async function smart(bmp, size, id, strong, key, mix) {
  let gaveUp = false; const r = await identify(bmp, size, id, strong, key, mix).catch(e => { if (!e.unsure) throw e; gaveUp = true; return identify(bmp, size, id, null, key, true); }), W = bmp.width, H = bmp.height, s = sized(bmp, 1500), b = findBubbles(s.d, s.w, s.h).mask;
  const g = pixels(bmp), scale = r.scale || 1, glow = r.tint ? new Uint8Array(W * H) : null; if (glow) for (let i = 0; i < glow.length; i++) glow[i] = r.tint[i * 4 + 3] || (r.seam && r.seam[i] > .5) ? 1 : 0; r.seam = null;
  const e = refineEdge(g, W, H, r.used === 'everything' ? r.mask : settle(g, W, H, r.mask), scale, {frozen: glow, fine: r.fine}); r.fine = null; r.mask = e.mask;
  if (e.tint) { if (r.tint) { for (let i = 0; i < glow.length; i++) if (!r.tint[i * 4 + 3] && e.tint[i * 4 + 3]) for (let k = 0; k < 4; k++) r.tint[i * 4 + k] = e.tint[i * 4 + k]; } else r.tint = e.tint; }
  if (b) { const m = s.w === W ? b : stretch(b, s.w, s.h, W, H); for (let i = 0; i < r.mask.length; i++) if (m[i] > .3) r.mask[i] = 0; r.cover = covered(r.mask); }
  if (gaveUp) r.gaveUp = true; return r;
}
// Test module: BiRefNet, a much bigger model. Its sampling steps were rewritten to work in slices, which cut it from over 7.5 GB of memory to about 2.
async function strongLook(bmp, id, which) {
  const N = 1024, n = N * N, c = new OffscreenCanvas(N, N), g = c.getContext('2d', {willReadFrequently: true}); g.imageSmoothingQuality = 'high'; g.drawImage(bmp, 0, 0, N, N);
  const d = g.getImageData(0, 0, N, N).data, t = new Float32Array(3 * n), M = [.485, .456, .406], S = [.229, .224, .225]; for (let k = 0; k < 3; k++) for (let i = 0; i < n; i++) t[k * n + i] = (d[i * 4 + k] / 255 - M[k]) / S[k];
  const p = await turn(async () => { await boot(id); if (which === 'toon' && !gpu) throw new Error('ToonOut needs a graphics card and the newest Chrome or Edge');
    const net = () => get(['a', 'b', 'c', 'd'].map(p => `m/max-${p}.bin`), id, 'max'); let s;
    if (which === 'toon') { if (!pool.has('toon')) await drop(); s = await onCard('toon', () => fetchToon(id, get)); }
    else if (gpu) { if (pool.has('toon')) await drop(); s = await onCard('max', async () => unpack(await get(['g/max.bin'], id, 'plan'), await net())); }
    else { if (live?.key !== 'max') { if (live) await drop(); const b = await net(); self.postMessage({id, stage: 'strong'}); live = {key: 'max', s: await ort.InferenceSession.create(b, {executionProviders: ['wasm'], enableCpuMemArena: false, enableMemPattern: false})}; } s = live.s; }
    self.postMessage({id, stage: which === 'toon' ? 'toon' : 'strong'}); const o = (await s.run({[s.inputNames[0]]: new ort.Tensor('float32', t, [1, 3, N, N])}))[s.outputNames.at(-1)].data, q = new Float32Array(n); for (let i = 0; i < n; i++) q[i] = which === 'toon' ? o[i] : 1 / (1 + Math.exp(-o[i])); return q; });
  // On some very busy pictures ToonOut cannot decide and answers with a ghost of everything. Then the normal cutter does it.
  let mid = 0; for (let i = 0; i < n; i++) if (p[i] > .1 && p[i] < .9) mid++; if (mid > .45 * n) throw Object.assign(new Error('unsure'), {unsure: true});
  return {p, r: {x: 0, y: 0, w: N, h: N}, N};
}
// LoRIII Cut: three full-size models, one after another so they fit on the card, then settleThree() weighs their answers.
async function bigLook(net, bmp, N, id) {
  const {t} = square(bmp, N); const y = (await net.run({[net.inputNames[0]]: new ort.Tensor('float32', t, [1, 3, N, N])}))[net.outputNames[0]].data, a = new Float32Array(N * N); let bad = 0; for (let i = 0; i < a.length; i++) { const v = y[i]; if (v === v) a[i] = Math.max(0, Math.min(1, v)); else bad++; }
  if (bad > a.length * .01) throw new Error('the graphics card returned an empty answer'); return cubic(a, N, N, bmp.width, bmp.height);
}
function square(bmp, N) { const n = N * N, c = new OffscreenCanvas(N, N), g = c.getContext('2d', {willReadFrequently: true}); g.imageSmoothingQuality = 'high'; g.drawImage(bmp, 0, 0, N, N); const d = g.getImageData(0, 0, N, N).data, t = new Float32Array(3 * n), M = [.485, .456, .406], S = [.229, .224, .225]; for (let k = 0; k < 3; k++) for (let i = 0; i < n; i++) t[k * n + i] = (d[i * 4 + k] / 255 - M[k]) / S[k]; return {t}; }
async function trio(bmp, key, id, art) {
  const W = bmp.width, H = bmp.height, times = {}, old = () => key && now !== key; let k = 0;
  if (!await bigReady()) { const q = await navigator.storage?.estimate?.().catch(() => null); if (q && q.quota - q.usage < 1.5e9) throw new Error('LoRIII Cut needs 1.4 GB of free space on this device'); }
  const withNet = (name, fn) => turn(async () => { await boot(id); if (!gpu) throw new Error('LoRIII Cut needs a graphics card and the newest Chrome or Edge'); const N = NETS[name][1], at = ++k; await drop(); const t0 = performance.now();
    const {net, data} = await fetchBig(name, await get([`g/lor-${N}.bin`], id, 'plan'), (got, of) => self.postMessage({id, note: `Downloading LoRIII Cut, part ${at} of 3, first time only`, part: got / of})); self.postMessage({id, note: `LoRIII Cut is working, step ${at} of 3`, part: (at - .7) / 3}); const t1 = performance.now();
    const s = await ort.InferenceSession.create(net, {executionProviders: ['webgpu'], externalData: [{path: 'f', data}]}), t2 = performance.now(); try { return await fn(s, N); } finally { times[name] = [t1 - t0, t2 - t1, performance.now() - t2].map(Math.round); await s.release(); } });
  let part = null, near = null; const first = await withNet('general', async (s, N) => { const m = await bigLook(s, bmp, N, id); near = closeUp(m, W, H); if (near) { const c = new OffscreenCanvas(near.w, near.h); c.getContext('2d').drawImage(bmp, near.x, near.y, near.w, near.h, 0, 0, near.w, near.h); part = {c, m: await bigLook(s, Object.assign(c), N, id)}; } return m; });
  if (old()) return {stale: true}; if (art) { let a = 0, b = 0; for (let i = 0; i < first.length; i++) { const p = art.mask[i] > 127, q = first[i] > .5; if (p && q) a++; if (p || q) b++; } if (a < .8 * Math.max(1, b)) return {...art, manga: true}; } const two = [], whole = [];
  for (const name of ['dynamic', 'high']) { await withNet(name, async (s, N) => { if (part) two.push(await bigLook(s, part.c, N, id)); else whole.push(await bigLook(s, bmp, N, id)); }); if (old()) return {stale: true}; }
  let F; if (part) { const q = settleThree(pixels(part.c), near.w, near.h, [part.m, ...two]); let both = 0, one = 0; for (let y = 0, i = 0; y < near.h; y++) for (let x = 0; x < near.w; x++, i++) { const a = first[(near.y + y) * W + near.x + x] > .5, b = Math.max(Math.min(part.m[i], two[0][i]), Math.min(Math.max(part.m[i], two[0][i]), two[1][i])) > .5; if (a && b) both++; if (a || b) one++; }
    if (both > .7 * Math.max(1, one)) { F = new Float32Array(W * H); for (let y = 0; y < near.h; y++) F.set(q.subarray(y * near.w, (y + 1) * near.w), (near.y + y) * W + near.x); }
    else { k = 1; for (const name of ['dynamic', 'high']) whole.push(await withNet(name, (s, N) => bigLook(s, bmp, N, id))); } }
  const g = pixels(bmp); F ??= settleThree(g, W, H, [first, ...whole]); const mask = new Uint8Array(W * H); for (let i = 0; i < mask.length; i++) mask[i] = F[i] * 255 + .5;
  return {mask, tint: ownColor(g, W, H, F), cover: covered(mask), used: 'loriii', core: mask.slice(), times};
}
// Black and white line art: nearly all grey and mostly paper white. The big models often keep only the ink there.
function lineArt(bmp) { const s = sized(bmp, 800), n = s.w * s.h; let c = 0, white = 0; for (let i = 0; i < n * 4; i += 4) { const a = Math.min(s.d[i], s.d[i + 1], s.d[i + 2]); if (Math.max(s.d[i], s.d[i + 1], s.d[i + 2]) - a > 24) c++; if (a > 235) white++; } return c < .02 * n && white > .3 * n; }
function agree(a, b) { const w = 160, h = Math.max(1, Math.round(160 * b.r.h / b.r.w)), A = answer(a, w, h), B = answer(b, w, h); let both = 0, only = 0; for (let i = 0; i < A.length; i++) if (B[i] > .5) { if (A[i] > .15) both++; else only++; } return both > 0 && only < .1 * (both + only); }
async function identify(bmp, size, id, strong, key, mix) {
  const W = bmp.width, H = bmp.height, s = sized(bmp, 1500);
  const finish = (k, a, seam) => { const full = s.w === W ? a : stretch(a, s.w, s.h, W, H), mask = new Uint8Array(W * H); for (let i = 0; i < mask.length; i++) mask[i] = full[i] * 255 + .5;
    return {mask, tint: s.w === W ? k.tint : stretch(k.tint, s.w, s.h, W, H, 4), cover: covered(mask), used: 'everything', scale: W / s.w, seam: seam && (s.w === W ? seam : stretch(seam, s.w, s.h, W, H))}; };
  const soft = q => { const mask = enlarge(q.p, q.r, bmp, q.N); return {mask, cover: covered(mask), used: 'character', scale: Math.max(W / q.r.w, H / q.r.h)}; };
  const alone = q => ({...soft(q), used: 'strong', scale: Math.max(W, H) / 1024}); if (strong && !mix) return alone(await strongLook(bmp, id, strong));
  const quick = await look(bmp, 'anime', 640, id, 'looking', key);
  if (quick.cover > .03) self.postMessage({id, preview: enlarge(quick.p, quick.r, bmp, quick.N)});
  let who = quick;
  if (quick.cover > .03) {
    // Simple background and nothing printed behind the character: this is already the answer.
    const p = answer(quick, s.w, s.h), k = keyBackground(s.d, s.w, s.h, p);
    if (k.ok) { const q = keepParts(s.d, s.w, s.h, k, p); if (q.dropped < .004 && (!strong || k.rich)) return finish(k, q.a, q.seam); }
  }
  const hint = answer(quick, s.w, s.h), close = await look(bmp, 'anime', size, id, 'cutting');
  if (close.cover > .03) {
    // The quick look removes what it did not see at all. When the two disagree, the general model is asked too, because the quick look misses game faces and photos.
    const a = answer(quick, close.r.w, close.r.h), {r, p, N} = close; if (!agree(quick, close)) { const g = await glance(bmp, id), b = answer(g, r.w, r.h); for (let i = 0; i < a.length; i++) a[i] = Math.max(a[i], (b[i] - .55) / .25); }
    for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) p[(r.y + y) * N + r.x + x] *= Math.max(0, Math.min(1, (a[y * r.w + x] - .04) / .2));
    who = close;
  } else if (quick.cover > .15) for (let i = 0; i < quick.p.length; i++) quick.p[i] = Math.max(0, Math.min(1, (quick.p[i] - .35) / .35));
  else who = null;
  // Monsters, machines and photos the anime model does not know go to the general one.
  const prior = who || await glance(bmp, id), p = who ? answer(who, s.w, s.h) : stretch(prior.p, prior.N, prior.N, s.w, s.h), k = keyBackground(s.d, s.w, s.h, p);
  if (strong && !(k.ok && k.rich)) { const b = await strongLook(bmp, id, strong); if (!who) return alone(b);
    const f = fuse(s.d, s.w, s.h, p, stretch(b.p, 1024, 1024, s.w, s.h), hint), mask = enlarge(f.F, {x: 0, y: 0, w: s.w, h: s.h}, bmp, s.w);
    return {mask, cover: covered(mask), used: 'strong', core: solid(enlarge(who.p, who.r, bmp, who.N)), scale: Math.max(W, H) / 1024, fine: s.w === W ? f.fine : stretch(f.fine, s.w, s.h, W, H).map(v => v > .4 ? 1 : 0)}; }
  if (k.ok) { const q = keepParts(s.d, s.w, s.h, k, p); return finish(k, q.a, q.seam); }
  if (who && size > 800) { // busy background: let the second model add what the first one missed
    const core = solid(enlarge(who.p, who.r, bmp, who.N)); self.postMessage({id, preview: core});
    try { return await details(bmp, s, p, hint, core, Math.max(W / who.r.w, H / who.r.h), id); } catch {} }
  return who ? soft(who) : {...await cut(bmp, 'general', size, id), used: 'general', scale: Math.max(W, H) / size};
}

// Five quick looks with the general model: the whole picture, then four overlapping quarters for the finest strands.
async function details(bmp, s, A, Q, core, scale, id) {
  const {w, h} = s, W = bmp.width, H = bmp.height, whole = await look(bmp, 'general', 384, id, 'details'), G = stretch(whole.p, 384, 384, w, h), near = new Uint8Array(w * h), sum = new Float32Array(w * h), wt = new Float32Array(w * h), tw = Math.round(w * .62), th = Math.round(h * .62);
  for (const y0 of [0, h - th]) for (const x0 of [0, w - tw]) { const c = new OffscreenCanvas(tw, th); c.getContext('2d').drawImage(s.c, x0, y0, tw, th, 0, 0, tw, th); const q = stretch((await look(c, 'general', 384, id, 'details')).p, 384, 384, tw, th);
    for (let y = 0; y < th; y++) { const a = Math.sin(Math.PI * (y + 1) / (th + 1)) ** 2; for (let x = 0; x < tw; x++) { const v = a * Math.sin(Math.PI * (x + 1) / (tw + 1)) ** 2 + .01, i = (y0 + y) * w + x0 + x; sum[i] += q[y * tw + x] * v; wt[i] += v; } } }
  for (let i = 0; i < near.length; i++) near[i] = G[i] > .35 ? 1 : 0; const by = grow(near, w, h, 4); for (let i = 0; i < G.length; i++) if (by[i]) G[i] = Math.max(G[i], sum[i] / wt[i]);
  const f = fuse(s.d, w, h, A, G, Q), mask = enlarge(f.F, {x: 0, y: 0, w, h}, bmp, w); return {mask, cover: covered(mask), used: 'details', core, scale, fine: w === W ? f.fine : stretch(f.fine, w, h, W, H, 1).map(v => v > .4 ? 1 : 0)};
}

// Tap to select: study the picture once, then answer each tap almost at once.
let seen = null, tapper = null;
async function net(name, id) { await boot(id); return ort.InferenceSession.create(await get([`m/sam-${name}.bin`], id, 'sam'), {executionProviders: ['wasm'], enableCpuMemArena: false, enableMemPattern: false}); }
function study(bmp, key, id, quiet) { return seen?.key === key ? null : turn(async () => { try { await learn(bmp, key, id, quiet); } catch (e) { if (!gpu) throw e; gpu = false; pool.clear(); await learn(bmp, key, id, quiet); } }, !quiet); }
async function learn(bmp, key, id, quiet) {
  if (seen?.key === key) return; await boot(id);
  if (gpu) { // always the same square, so the card prepares only once
    const N = 1024, c = new OffscreenCanvas(N, N), g = c.getContext('2d', {willReadFrequently: true}), k = Math.min(1, N / Math.max(bmp.width, bmp.height)), n = N * N, t = new Float32Array(3 * n); g.imageSmoothingQuality = 'high'; g.drawImage(bmp, 0, 0, N, N); const d = g.getImageData(0, 0, N, N).data; for (let i = 0; i < n; i++) for (let q = 0; q < 3; q++) t[i + q * n] = d[i * 4 + q] / 255;
    const s = await onCard('sam', async () => ({net: await get(['g/sam-enc.bin'], id, 'sam')})); if (!quiet) self.postMessage({id, stage: 'studying'}); const o = await s.run({[s.inputNames[0]]: new ort.Tensor('float32', t, [1, 3, N, N])}), e = o[s.outputNames[0]];
    seen = {key, emb: new ort.Tensor('float32', e.data.slice(), e.dims), w: Math.max(1, Math.round(bmp.width * k)), h: Math.max(1, Math.round(bmp.height * k))}; tapper ??= await net('dec', id); return; }
  if (live) { await live.s.release(); live = null; }
  const s = sized(bmp, 1024), n = s.w * s.h, t = new Float32Array(3 * n); for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) t[i + k * n] = s.d[i * 4 + k] / 255;
  const e = await net('enc', id); if (!quiet) self.postMessage({id, stage: 'studying'}); const o = await e.run({[e.inputNames[0]]: new ort.Tensor('float32', t, [1, 3, s.h, s.w])});
  seen = {key, emb: o[e.outputNames[0]], w: s.w, h: s.h}; await e.release(); tapper ??= await net('dec', id);
}
const ask1 = f => turn(() => tapper.run(f), true);
async function tap(bmp, {x, y, key, whole}, id) {
  await study(bmp, key, id); const {w, h, emb} = seen, W = bmp.width, H = bmp.height;
  const o = await ask1({image_embeddings: emb, batched_point_coords: new ort.Tensor('float32', [x * w, y * h], [1, 1, 1, 2]), batched_point_labels: new ort.Tensor('float32', [1], [1, 1, 1]), orig_im_size: new ort.Tensor('int64', BigInt64Array.from([BigInt(h), BigInt(w)]), [2])});
  const m = o.output_masks.data, q = o.iou_predictions.data, n = w * h, at = Math.min(h - 1, y * h | 0) * w + Math.min(w - 1, x * w | 0); let best = -1, score = -1;
  for (let i = 0; i < q.length; i++) { let on = 0; for (let j = 0; j < n; j++) if (m[i * n + j] > 0) on++; if (m[i * n + at] > 0 && on < .7 * n && on > 12 && q[i] + (whole ? 3 * on / n : 0) > score) { score = q[i] + (whole ? 3 * on / n : 0); best = i; } }
  if (best < 0) return {mask: null};
  const p = new Float32Array(n); for (let j = 0; j < n; j++) p[j] = Math.max(0, Math.min(1, m[best * n + j] / 4 + .5));
  return fine(bmp, enlarge(p, {x: 0, y: 0, w, h}, bmp, w), w);
}
// SAM is unsure on dark clothes over a dark background and answers in speckles. Settle those with their surroundings, then drop loose crumbs nobody tapped.
function calmed({p, w, h, pts}) {
  const K = [1, 4, 6, 4, 1], n = w * h, o = new Float32Array(n); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0, t = 0; for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) { const X = x + a, Y = y + b; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const k = K[a + 2] * K[b + 2]; s += k * p[Y * w + X]; t += k; }
    const v = p[y * w + x], m = s / t, u = Math.abs(m - v) > .45 ? 1 : 1 - Math.min(1, Math.abs(v - .5) * 2.2); o[y * w + x] = Math.max(0, Math.min(1, (v + (m - v) * u - .46) * 5 + .5)); }
  const seen = new Uint8Array(n), kept = new Set(pts.map(([x, y]) => Math.min(h - 1, Math.floor(y * h)) * w + Math.min(w - 1, Math.floor(x * w)))), st = [];
  for (let i = 0; i < n; i++) { if (seen[i] || o[i] < .1) continue; const px = [i]; let core = 0, keep = false; seen[i] = 1; st.push(i); while (st.length) { const c = st.pop(), x = c % w; if (o[c] > .5) core++; if (kept.has(c)) keep = true; for (const j of [x ? c - 1 : -1, x < w - 1 ? c + 1 : -1, c - w, c + w]) if (j >= 0 && j < n && !seen[j] && o[j] >= .1) { seen[j] = 1; px.push(j); st.push(j); } } if (!keep && core < n * .0012) for (const c of px) o[c] = 0; }
  // Small gaps inside that SAM half believed in are part of the character. Real gaps score close to zero and stay open.
  seen.fill(0); for (let i = 0; i < n; i++) { if (seen[i] || o[i] > .9) continue; const px = [i]; let sum = 0, rim = false; seen[i] = 1; st.push(i); while (st.length) { const c = st.pop(), x = c % w; sum += p[c]; if (!x || x === w - 1 || c < w || c >= n - w) rim = true; for (const j of [x ? c - 1 : -1, x < w - 1 ? c + 1 : -1, c - w, c + w]) if (j >= 0 && j < n && !seen[j] && o[j] <= .9) { seen[j] = 1; px.push(j); st.push(j); } } if (!rim && px.length < n * .004 && sum / px.length > .22) for (const c of px) o[c] = 1; }
  return o;
}
function fine(bmp, m, w) { const e = refineEdge(pixels(bmp), bmp.width, bmp.height, m, Math.max(1, bmp.width / w)); return {mask: e.mask, tint: e.tint}; }
// Ask the tapping model: points or box corners in, its three guesses out.
async function guess(coords, labels) {
  const {w, h, emb} = seen, z = labels.length, n = w * h, o = await ask1({image_embeddings: emb, batched_point_coords: new ort.Tensor('float32', coords, [1, 1, z, 2]), batched_point_labels: new ort.Tensor('float32', labels, [1, 1, z]), orig_im_size: new ort.Tensor('int64', BigInt64Array.from([BigInt(h), BigInt(w)]), [2])});
  return Array.from(o.iou_predictions.data, (q, k) => ({q, m: o.output_masks.data.subarray(k * n, (k + 1) * n)}));
}
// Spots that lie deepest inside a shape, well apart from each other.
function deepest(on, w, h, count) {
  const sd = distance(on, w, h), pts = []; for (let k = 0; k < count; k++) { let at = 0; for (let i = 1; i < sd.length; i++) if (sd[i] > sd[at]) at = i; const r = sd[at]; if (r < 2) break; const X = at % w, Y = at / w | 0; pts.push(X, Y);
    const R = Math.max(8, r * 1.6); for (let y = Math.max(0, Y - R | 0); y < Math.min(h, Y + R); y++) for (let x = Math.max(0, X - R | 0); x < Math.min(w, X + R); x++) if ((x - X) ** 2 + (y - Y) ** 2 < R * R) sd[y * w + x] = -1; }
  return pts;
}
// Box cut: zoom into a small area and cut it again, starting from the outline we already have.
async function detail(bmp, {mask, box, key}, id) {
  await study(bmp, key, id); const {w, h} = seen, W = bmp.width, H = bmp.height, n = w * h, base = new Uint8Array(n), x0 = box.x * w / W, y0 = box.y * h / H, x1 = (box.x + box.w) * w / W, y1 = (box.y + box.h) * h / H; let on = 0, all = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = mask[Math.min(H - 1, y * H / h | 0) * W + Math.min(W - 1, x * W / w | 0)] > 127 ? 1 : 0; base[y * w + x] = v; if (x >= x0 && x < x1 && y >= y0 && y < y1) { all++; on += v; } }
  const known = on > .04 * all && on < .97 * all, G = known ? await guess(deepest(base, w, h, 4), Array(deepest(base, w, h, 4).length / 2).fill(1)) : await guess([x0, y0, x1, y1], [2, 3]); let best = null;
  for (const {q, m} of G) { let a = 0, b = 0, rim = 0, per = 0; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x, v = m[i] > 0; if (known) { if (v && base[i]) a++; if (v || base[i]) b++; } else if (x >= x0 && x < x1 && y >= y0 && y < y1) { if (v) a++; b++; const e = Math.min(x - x0, x1 - x, y - y0, y1 - y) < 4; if (e) { per++; if (v) rim++; } } }
    const s = known ? a / Math.max(1, b) : q + Math.min(.4, a / Math.max(1, b)) - rim / Math.max(1, per); if (!best || s > best.s) best = {s, m, a}; }
  if (!best || !best.a) return {mask: null}; if (known && best.s < .3) return {mask: null};
  const p = new Float32Array(n); for (let i = 0; i < n; i++) p[i] = Math.max(0, Math.min(1, best.m[i] / 4 + .5));
  const g = pixels(bmp), e = refineEdge(g, W, H, enlarge(p, {x: 0, y: 0, w, h}, bmp, w), Math.max(1, W / w)); return {mask: e.mask, tint: e.tint};
}

// Who is in the picture? Every character gets a number, so one tap can pick a whole person.
async function find(rgba, w, h, bx, me, id, grey, name) { // look for people in one cut-out figure on a plain background
  const N = 416, s = detectors[name] ??= await turn(async () => { await boot(id); return ort.InferenceSession.create(await get([`m/who-${name}.bin`], id, 'who'), {executionProviders: ['wasm']}); }), k = Math.min(N / bx.w, N / bx.h), c = new OffscreenCanvas(bx.w, bx.h), d = new ImageData(bx.w, bx.h);
  for (let y = 0; y < bx.h; y++) for (let x = 0; x < bx.w; x++) { const i = (bx.y + y) * w + bx.x + x, j = (y * bx.w + x) * 4; for (let q = 0; q < 3; q++) d.data[j + q] = me(i) ? rgba[i * 4 + q] : grey; d.data[j + 3] = 255; } c.getContext('2d').putImageData(d, 0, 0);
  const o = new OffscreenCanvas(N, N), g = o.getContext('2d', {willReadFrequently: true}); g.fillStyle = 'rgb(114,114,114)'; g.fillRect(0, 0, N, N); g.imageSmoothingQuality = 'high'; g.drawImage(c, 0, 0, bx.w * k, bx.h * k);
  const p = g.getImageData(0, 0, N, N).data, n = N * N, t = new Float32Array(3 * n); for (let i = 0; i < n; i++) { t[i] = p[i * 4 + 2]; t[i + n] = p[i * 4 + 1]; t[i + 2 * n] = p[i * 4]; }
  const r = (await turn(() => s.run({[s.inputNames[0]]: new ort.Tensor('float32', t, [1, 3, N, N])})))[s.outputNames[0]].data, out = []; let a = 0;
  for (const st of [8, 16, 32]) { const m = N / st; for (let y = 0; y < m; y++) for (let x = 0; x < m; x++, a += 85) { const q = r[a + 4] * r[a + 5]; if (q < .17) continue; const W = Math.exp(r[a + 2]) * st / k, H = Math.exp(r[a + 3]) * st / k; out.push({x: bx.x + (r[a] + x) * st / k - W / 2, y: bx.y + (r[a + 1] + y) * st / k - H / 2, w: W, h: H, q}); } }
  return out;
}
const detectors = {}, both = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
async function crowd(bmp, {mask, full, key}, id) {
  const {w, h, d} = sized(bmp, 1024), W = bmp.width, H = bmp.height, n = w * h, on = new Uint8Array(n), lab = new Int32Array(n), st = new Int32Array(n), comp = [null];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) on[y * w + x] = mask[Math.min(H - 1, (y + .5) * H / h | 0) * W + Math.min(W - 1, (x + .5) * W / w | 0)] > 90 ? 1 : 0;
  for (let s = 0; s < n; s++) { if (!on[s] || lab[s]) continue; const id = comp.length, b = {x: w, y: h, X: 0, Y: 0, n: 0}; let top = 0; st[top++] = s; lab[s] = id;
    while (top) { const i = st[--top], x = i % w, y = i / w | 0; b.n++; if (x < b.x) b.x = x; if (x > b.X) b.X = x; if (y < b.y) b.y = y; if (y > b.Y) b.Y = y; for (const j of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < n && on[j] && !lab[j]) { lab[j] = id; st[top++] = j; } } b.w = b.X - b.x + 1; b.h = b.Y - b.y + 1; comp.push(b); }
  const who = new Uint8Array(n), big = comp.reduce((m, c) => Math.max(m, c?.n || 0), 0); let count = 0;
  for (let c = 1; c < comp.length; c++) { const b = comp[c]; if (b.n < Math.max(.004 * n, .04 * big) || count > 200) continue; const me = i => lab[i] === c, P = [];
    for (const g of [255, 114]) for (const m of ['tiny', 'nano']) P.push(...await find(d, w, h, b, me, id, g, m));
    P.sort((a, z) => z.q - a.q); let K = []; for (const p of P) if (p.w * p.h > .03 * b.w * b.h && K.every(k => { const o = both(p, k); return o / (p.w * p.h + k.w * k.h - o) < .45; })) K.push(p);
    if (K.length > 1) K = K.filter(p => p.q >= .31); // splitting one character in two is worse than leaving two together
    const base = ++count, mark = new Uint8Array(n), ids = [];
    if (K.length > 1) { await study(bmp, key, id, true); const F = [];
      for (const p of K) { const x0 = Math.max(0, p.x), y0 = Math.max(0, p.y), x1 = Math.min(w, p.x + p.w), y1 = Math.min(h, p.y + p.h); let best = null;
        for (const {q, m} of await guess([p.x, p.y, p.x + p.w, p.y + p.h], [2, 3])) { let a = 0, t = 0, f = 0; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x, inn = x >= x0 && x < x1 && y >= y0 && y < y1; if (lab[i] !== c) continue; if (inn) f++; if (m[i] > 0) { t++; if (inn) a++; } } const v = q + Math.min(.6, a / Math.max(1, f)) + a / Math.max(1, t); if (!best || v > best.v) best = {v, a, m: Uint8Array.from(m, (z, i) => z > 0 && lab[i] === c && i % w >= x0 && i % w < x1 && i >= y0 * w && i < y1 * w ? 1 : 0), all: Uint8Array.from(m, (z, i) => z > 0 && lab[i] === c ? 1 : 0)}; }
        F.push(best); }
      // Two shapes that mostly overlap are the same person found twice.
      F.sort((a, z) => z.a - a.a); const G = []; for (const f of F) { if (f.a < .02 * b.n) continue; if (G.every(g => { let o = 0; for (let i = 0; i < n; i++) if (f.m[i] && g.m[i]) o++; return o < .35 * f.a; })) G.push(f); }
      if (G.length > 1) { G.forEach((f, k) => { f.t = k ? ++count : base; ids.push(f.t); }); for (const f of G) for (let i = 0; i < n; i++) if (f.all[i] && !mark[i] && !G.some(g => g !== f && g.all[i])) mark[i] = f.t; for (const f of G) for (let i = 0; i < n; i++) if (f.m[i]) mark[i] = f.t; } }
    if (ids.length > 1) { // hair, weapons and cloth between them go to whoever is nearest through the figure
      // Spreading costs more across a color change, so a dress stays with its owner and the line falls where one drawing ends.
      const cost = new Float32Array(n).fill(1e9), step = 64, q = Array.from({length: step}, () => []); let open = 0, at = 0; for (let i = 0; i < n; i++) if (mark[i]) { cost[i] = 0; q[0].push(i); open++; }
      while (open) { const l = q[at % step]; while (l.length) { const i = l.pop(); open--; if ((cost[i] | 0) !== at) continue; const x = i % w; for (const j of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) { if (j < 0 || j >= n || lab[j] !== c || cost[j] === 0) continue; const e = (Math.abs(d[i * 4] - d[j * 4]) + Math.abs(d[i * 4 + 1] - d[j * 4 + 1]) + Math.abs(d[i * 4 + 2] - d[j * 4 + 2])) / 6, v = at + 1 + Math.min(step - 3, e | 0); if (v < cost[j]) { cost[j] = v; mark[j] = mark[i]; q[v % step].push(j); open++; } } } at++; } }
    for (let i = 0; i < n; i++) if (lab[i] === c) who[i] = mark[i] || base; }
  if (full) { // people were found on the body alone; now hand them their details, following the picture
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; on[i] = full[Math.min(H - 1, (y + .5) * H / h | 0) * W + Math.min(W - 1, (x + .5) * W / w | 0)] > 90 ? 1 : 0; if (!on[i]) who[i] = 0; }
    let f = []; for (let i = 0; i < n; i++) if (who[i]) f.push(i); while (f.length) { const nx = []; for (const i of f) { const x = i % w; for (const j of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < n && on[j] && !who[j]) { who[j] = who[i]; nx.push(j); } } f = nx; }
    lab.fill(0); let id = 0; for (let s = 0; s < n; s++) { if (!on[s] || who[s] || lab[s]) continue; let top = 0; st[top++] = s; lab[s] = ++id; while (top) { const i = st[--top], x = i % w; for (const j of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < n && on[j] && !who[j] && !lab[j]) { lab[j] = id; st[top++] = j; } } } }
  // Loose bits such as a floating gadget belong to the closest character.
  const R = Math.round(Math.max(w, h) * .06); let front = [], far = who.slice(); for (let i = 0; i < n; i++) if (who[i]) front.push(i);
  for (let s = 0; s < R && front.length; s++) { const nx = []; for (const i of front) { const x = i % w; for (const j of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < n && !far[j]) { far[j] = far[i]; nx.push(j); } } front = nx; }
  const share = new Map(); for (let i = 0; i < n; i++) if (on[i] && !who[i] && far[i]) { const c = lab[i], m = share.get(c) || new Map(); m.set(far[i], (m.get(far[i]) || 0) + 1); share.set(c, m); }
  for (let i = 0; i < n; i++) if (on[i] && !who[i]) { const m = share.get(lab[i]); if (m) who[i] = [...m].sort((a, z) => z[1] - a[1])[0][0]; }
  return {who, w, h, count};
}
// Lasso: a rough outline goes in, the object inside it comes out.
let roped = null;
// Signed distance to the outline in pixels, positive inside.
function distance(inside, w, h) {
  const run = want => { const d = new Float32Array(w * h).fill(1e6), D = 1.4142;
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) { if (inside[i] !== want) { d[i] = 0; continue; } let v = d[i];
      if (x) v = Math.min(v, d[i - 1] + 1); if (y) { v = Math.min(v, d[i - w] + 1); if (x) v = Math.min(v, d[i - w - 1] + D); if (x < w - 1) v = Math.min(v, d[i - w + 1] + D); } d[i] = v; }
    for (let y = h - 1, i = w * h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--, i--) { let v = d[i];
      if (x < w - 1) v = Math.min(v, d[i + 1] + 1); if (y < h - 1) { v = Math.min(v, d[i + w] + 1); if (x) v = Math.min(v, d[i + w - 1] + D); if (x < w - 1) v = Math.min(v, d[i + w + 1] + D); } d[i] = v; }
    return d; };
  const a = run(1), b = run(0); for (let i = 0; i < a.length; i++) a[i] -= b[i]; return a;
}
async function lasso(bmp, {pts, v, key}, id) {
  if (pts) {
    await study(bmp, key, id); const {w, h, emb} = seen, n = w * h, P = pts.map(([x, y]) => [Math.max(0, Math.min(1, x)) * w, Math.max(0, Math.min(1, y)) * h]);
    const c = new OffscreenCanvas(w, h), g = c.getContext('2d', {willReadFrequently: true}); g.beginPath(); P.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath(); g.fill();
    const d = g.getImageData(0, 0, w, h).data, ins = new Uint8Array(n); let area = 0; for (let i = 0; i < n; i++) if (d[i * 4 + 3] > 127) { ins[i] = 1; area++; }
    if (area < 30) return {mask: null};
    const sd = distance(ins, w, h), xs = P.map(p => p[0]), ys = P.map(p => p[1]), box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    // A few well-spread points deep inside the outline.
    const deep = [], left = sd.slice(); for (let k = 0; k < 3; k++) { let at = 0; for (let i = 1; i < n; i++) if (left[i] > left[at]) at = i; const r = left[at]; if (r <= 1) break; const X = at % w, Y = at / w | 0; deep.push(X, Y);
      const R = Math.max(8, r * 1.5); for (let y = Math.max(0, Y - R | 0); y < Math.min(h, Y + R); y++) for (let x = Math.max(0, X - R | 0); x < Math.min(w, X + R); x++) if ((x - X) ** 2 + (y - Y) ** 2 < R * R) left[y * w + x] = -1; }
    const ask = async more => { const q = [...box, ...more], z = q.length / 2, o = await ask1({image_embeddings: emb, batched_point_coords: new ort.Tensor('float32', q, [1, 1, z, 2]), batched_point_labels: new ort.Tensor('float32', [2, 3, ...Array(z - 2).fill(1)], [1, 1, z]), orig_im_size: new ort.Tensor('int64', BigInt64Array.from([BigInt(h), BigInt(w)]), [2])});
      // Each guess and its opposite compete. The wanted thing fills the loop but rarely runs along the drawn line; background does.
      const m = o.output_masks.data, s = o.iou_predictions.data; let best = null;
      for (let k = 0; k < s.length; k++) for (const f of [1, -1]) {
        let a = 0, b = 0, e = 0; for (let i = 0; i < n; i++) { const on = m[k * n + i] * f > 0; if (on && ins[i]) { a++; if (rim[i]) e++; } if ((on && f > 0) || ins[i]) b++; }
        const q = Math.min(.5, a / b) + .3 * s[k] - .9 * e / edge - (f < 0 ? .2 : 0) - (a < .04 * area ? 1 : 0); if (!best || q > best.q) best = {q, f, k}; }
      const r = m.slice(best.k * n, (best.k + 1) * n); if (best.f < 0) for (let i = 0; i < n; i++) r[i] = -r[i]; return {m: r, q: best.q}; };
    // The strip just inside the line, leaving out where the loop runs along the picture's own border.
    const rim = new Uint8Array(n), T = Math.max(3, Math.min(w, h) * .006), B = T * 2; let edge = 1; for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) if (sd[i] > 0 && sd[i] < T && x > B && y > B && x < w - B && y < h - B) { rim[i] = 1; edge++; }
    const one = await ask([]), two = await ask(deep), m = (one.q >= two.q ? one : two).m, other = one.q >= two.q ? two : one;
    // Blend the two readings only when they mean the same thing.
    let both = 0, any = 1; for (let i = 0; i < n; i++) if (ins[i]) { const a = m[i] > 0, b = other.m[i] > 0; if (a && b) both++; if (a || b) any++; }
    const mix = both / any > .55; for (let i = 0; i < n; i++) m[i] = Math.max(-10, Math.min(10, mix ? (m[i] + other.m[i]) / 2 : m[i]));
    roped = {m, sd, w, h, S: Math.max(4, Math.sqrt(area) * .12)};
  }
  // v = 0 is exactly the drawn line, v = 1 trusts the recognised object. In between, both have a say.
  const {m, sd, w, h, S} = roped, p = new Float32Array(w * h), k = v * .7 + (1 - v) * S / 8, reach = 1 + S * .5 * v;
  for (let i = 0; i < p.length; i++) { const t = Math.max(-1, Math.min(1, sd[i] / S)); let a = Math.max(0, Math.min(1, (v * m[i] + (1 - v) * 8 * t) * k + .5)); if (sd[i] < 0) a *= Math.max(0, Math.min(1, reach + sd[i])); p[i] = a; }
  return {mask: enlarge(p, {x: 0, y: 0, w, h}, bmp, w)};
}
async function cut(bmp, name, N, id) {
  const q = await look(bmp, name, N, id, 'cutting'), mask = enlarge(q.p, q.r, bmp, N);
  let on = 0; for (let i = 0; i < mask.length; i++) if (mask[i] > 128) on++;
  return {mask, cover: on / mask.length};
}
// Upscale in small tiles. The network always works at 4x; smaller steps are averaged down from that, which also cleans up JPEG noise.
async function upscale(bmp, mask, kind, f, id) {
  await boot(id); if (live?.key !== 'up' + kind) {
    await drop(); const net = await get([`m/up-${kind}.bin`], id, 'up');
    live = {key: 'up' + kind, s: await ort.InferenceSession.create(net, {executionProviders: ['wasm'], enableCpuMemArena: false, enableMemPattern: false})};
  }
  const s = live.s, W = bmp.width, H = bmp.height, OW = W * f, OH = H * f, T = 112, P = 12, N = T + 2 * P, M = N * 4, step = 4 / f;
  let c = new OffscreenCanvas(W, H), g = c.getContext('2d', {willReadFrequently: true}); g.drawImage(bmp, 0, 0); const src = g.getImageData(0, 0, W, H).data;
  c = new OffscreenCanvas(OW, OH); g = c.getContext('2d', {willReadFrequently: true}); g.imageSmoothingQuality = 'high'; g.drawImage(bmp, 0, 0, OW, OH); const out = g.getImageData(0, 0, OW, OH).data;
  // The outline is enlarged directly: hard edges are kept crisp, soft glow stays soft.
  const om = new Uint8Array(OW * OH), at = (x, y) => mask[Math.max(0, Math.min(H - 1, y)) * W + Math.max(0, Math.min(W - 1, x))];
  for (let y = 0; y < OH; y++) { const fy = (y + .5) / f - .5, y0 = Math.floor(fy), v = fy - y0; for (let x = 0; x < OW; x++) { const fx = (x + .5) / f - .5, x0 = Math.floor(fx), u = fx - x0, a = at(x0, y0), b = at(x0 + 1, y0), c = at(x0, y0 + 1), d = at(x0 + 1, y0 + 1);
    let z = (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v; if (f > 1 && z > 2 && z < 253) { let lo = 255, hi = 0; for (let j = -1; j < 3; j++) for (let i = -1; i < 3; i++) { const q = at(x0 + i, y0 + j); if (q < lo) lo = q; if (q > hi) hi = q; } if (lo < 25 && hi > 230) z = (z - 128) * (1 + f * .4) + 128; } om[y * OW + x] = Math.max(0, Math.min(255, z + .5)); } }
  const jobs = [], run = async t => { const x = new ort.Tensor('float32', t, [1, 3, N, N]), r = await s.run({x}); const d = r.o.data; return d; };
  for (let y = 0; y < H; y += T) for (let x = 0; x < W; x += T) {
    let lo = 255, hi = 0; for (let v = Math.max(0, y - P); v < Math.min(H, y + T + P); v++) for (let u = Math.max(0, x - P); u < Math.min(W, x + T + P); u++) { const a = mask[v * W + u]; if (a < lo) lo = a; if (a > hi) hi = a; }
    if (hi) jobs.push({x, y});
  }
  let done = 0;
  for (const {x, y} of jobs) {
    const n2 = N * N, t = new Float32Array(3 * n2);
    for (let v = 0; v < N; v++) for (let u = 0; u < N; u++) {
      const q = Math.min(H - 1, Math.max(0, y - P + v)) * W + Math.min(W - 1, Math.max(0, x - P + u)), i = v * N + u;
      t[i] = src[q * 4] / 255; t[i + n2] = src[q * 4 + 1] / 255; t[i + 2 * n2] = src[q * 4 + 2] / 255;
    }
    const o = await run(t), bit = new Uint8ClampedArray(Math.min(T, W - x) * f * Math.min(T, H - y) * f * 4), m2 = M * M, w = Math.min(T, W - x) * f, h = Math.min(T, H - y) * f;
    // Color lock: measure how far the result drifted from the original, smooth that, and take it back out.
    const fix = [0, 1, 2].map(k => { const d = new Float32Array(n2);
      for (let v = 0; v < N; v++) for (let u = 0; u < N; u++) { let a = 0; for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) a += o[k * m2 + (v * 4 + j) * M + u * 4 + i]; d[v * N + u] = t[k * n2 + v * N + u] - a / 16; }
      return boxBlur(boxBlur(d, N, N, 2), N, N, 2); });
    for (let v = 0; v < h; v++) for (let u = 0; u < w; u++) {
      const q = ((y * f + v) * OW + x * f + u), Y = P * 4 + v * step, X = P * 4 + u * step;
      const fy = P + (v + .5) / f - .5, fx = P + (u + .5) / f - .5, y0 = Math.floor(fy), x0 = Math.floor(fx), b = fy - y0, a = fx - x0;
      for (let k = 0; k < 3; k++) {
        let z = 0; for (let j = 0; j < step; j++) for (let i = 0; i < step; i++) z += o[k * m2 + (Y + j) * M + X + i];
        const e = fix[k], c0 = y0 * N + x0; z = z / (step * step) + (e[c0] * (1 - a) + e[c0 + 1] * a) * (1 - b) + (e[c0 + N] * (1 - a) + e[c0 + N + 1] * a) * b;
        out[q * 4 + k] = z * 255 + .5;
      }
      const z4 = (v * w + u) * 4; bit[z4] = out[q * 4]; bit[z4 + 1] = out[q * 4 + 1]; bit[z4 + 2] = out[q * 4 + 2]; bit[z4 + 3] = om[q];
    }
    self.postMessage({id, tile: ++done / jobs.length, bit, x: x * f, y: y * f, w, h}, [bit.buffer]);
  }
  return {rgb: out, mask: om, w: OW, h: OH};
}
// Pen: a scribble over something. The answer has to cover the whole stroke, not just one spot of it.
async function scribble(bmp, {pts, key}, id) {
  await study(bmp, key, id); const {w, h} = seen, n = w * h, step = Math.max(1, (pts.length - 1) / 5), P = []; for (let i = 0; i < pts.length && P.length < 12; i += step) { const [x, y] = pts[Math.round(i)] || pts.at(-1); P.push(x * w, y * h); }
  const all = pts.map(([x, y]) => Math.min(h - 1, Math.max(0, y * h | 0)) * w + Math.min(w - 1, Math.max(0, x * w | 0))); let best = null; const L = []; for (const {q, m} of await guess(P, Array(P.length / 2).fill(1))) { let on = 0, hit = 0; for (let i = 0; i < n; i++) if (m[i] > 0) on++; for (const i of all) if (m[i] > 0) hit++; const f = hit / all.length, v = q + 1.5 * f - (on > .85 * n ? 1 : 0); if (on > 12) L.push({v, m, on, f, q}); }
  if (L.length) { best = L.reduce((a, b) => b.v > a.v ? b : a); for (const c of L) if (c.on < best.on && c.f > best.f - .12 && c.q > best.q - .2) best = c; }
  if (best) { const keep = new Uint8Array(n), st = []; for (const i of all) if (best.m[i] > 0 && !keep[i]) { keep[i] = 1; st.push(i); } while (st.length) { const i = st.pop(), x = i % w; for (const j of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < n && !keep[j] && best.m[j] > 0) { keep[j] = 1; st.push(j); } } const near = new Uint8Array(n); for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) if (keep[i]) for (let b = Math.max(0, y - 2); b <= Math.min(h - 1, y + 2); b++) for (let a = Math.max(0, x - 2); a <= Math.min(w - 1, x + 2); a++) near[b * w + a] = 1; for (let i = 0; i < n; i++) if (!near[i]) best.m[i] = -20; }
  if (!best) return {mask: null}; const p = new Float32Array(n); for (let i = 0; i < n; i++) p[i] = Math.max(0, Math.min(1, best.m[i] / 4 + .5)); return fine(bmp, enlarge(p, {x: 0, y: 0, w, h}, bmp, w), w);
}
// Everything a tap could need, worked out while the person is still looking at the picture.
let now = null;
async function prep(bmp, {key, size, strong, mix}, id) {
  now = key; const old = () => now !== key; const quick = await look(bmp, 'anime', 640, id, null, key); if (old()) return {stale: true};
  self.postMessage({id, guess: solid(enlarge(quick.p, quick.r, bmp, quick.N)), cover: quick.cover}); await study(bmp, key, id, true); if (old()) return {stale: true}; self.postMessage({id, studied: true});
  if (strong === 'loriii') { const art = lineArt(bmp) ? await smart(bmp, size, id, null, key) : null; return art?.stale ? art : trio(bmp, key, id, art); }
  return smart(bmp, size, id, strong, key, mix);
}
// On a return visit the models are already here, so get them running before a picture is opened.
async function warm(id) { if (!await kept('m/anime-a.bin,m/anime-b.bin')) return {cold: true}; const c = new OffscreenCanvas(64, 64); c.getContext('2d').fillRect(0, 0, 64, 64); const b = c.transferToImageBitmap(); await look(b, 'anime', 640, id); if (gpu) { await study(b, 'warm', id, true); if (roomy) { await look(b, 'anime', 1024, id); await look(b, 'general', 384, id); } } return {warm: true}; }
self.onmessage = async ({data: {id, bmp, model, size, fallback, up, pick, rope, zoom, people, polish, snap, pen, ready, heat, mix}}) => {
  if (heat) { try { self.postMessage({id, ...await warm(id)}); } catch (e) { self.postMessage({id, error: String(e?.message || e)}); } return; }
  const job = ready ? () => prep(bmp, ready, id) : pen ? () => scribble(bmp, pen, id) : snap ? () => fine(bmp, enlarge(calmed(snap), {x: 0, y: 0, w: snap.w, h: snap.h}, bmp, snap.w), snap.w * 1.5) : polish ? () => fine(bmp, polish, 1024) : zoom ? () => detail(bmp, zoom, id) : people ? () => crowd(bmp, people, id) : null; if (job) { try { self.postMessage({id, ...await job()}); } catch (e) { self.postMessage({id, error: String(e?.message || e)}); } return bmp.close(); }
  if (rope) { try { const r = await lasso(bmp, rope, id); self.postMessage({id, ...r}, r.mask ? [r.mask.buffer] : []); } catch (e) { self.postMessage({id, error: String(e?.message || e)}); } return bmp.close(); }
  if (pick) { try { const r = pick.only ? (await study(bmp, pick.key, id), {ready: true}) : await tap(bmp, pick, id); self.postMessage({id, ...r}, r.mask ? [r.mask.buffer] : []); } catch (e) { self.postMessage({id, error: String(e?.message || e)}); } return bmp.close(); }
  if (up) {
    try { const r = await upscale(bmp, up.mask, up.kind, up.f, id); self.postMessage({id, ...r}, [r.rgb.buffer, r.mask.buffer]); }
    catch (e) { self.postMessage({id, error: String(e?.message || e)}); }
    return bmp.close();
  }
  try {
    if (model === 'auto' || model === 'max' || model === 'toon') { const r = await smart(bmp, size, id, model === 'auto' ? null : model, null, mix); return self.postMessage({id, ...r}, [r.mask.buffer]); }
    let used = model, r = await cut(bmp, model, size, id);
    if (fallback && r.cover < .01) { const alt = model === 'anime' ? 'general' : 'anime', q = await cut(bmp, alt, size, id); if (q.cover > r.cover * 2) { r = q; used = alt; } }
    const e = fine(bmp, settle(pixels(bmp), bmp.width, bmp.height, r.mask), size); self.postMessage({id, mask: e.mask, tint: e.tint, cover: r.cover, used}, [e.mask.buffer]);
  } catch (e) { self.postMessage({id, error: String(e?.message || e)}); }
  bmp.close();
};
