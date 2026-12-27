import * as ort from './ort.js';
import {keyBackground, keepParts, findBubbles} from './key.js';
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1)) : 1;
ort.env.logLevel = 'error';
let live = null, engine = false;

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
async function boot(id) { if (!engine) { ort.env.wasm.wasmBinary = (await get(['ort.wasm'], id, 'engine')).buffer; engine = true; } }
async function session(name, n, id) {
  if (live?.key === name + n) return live.s;
  // One model in memory at a time: phones have little to spare.
  if (live) { await live.s.release(); live = null; }
  await boot(id);
  const graph = await get([`m/${name}-${n}.bin`], id, 'plan'), data = await get([`m/${name}-a.bin`, `m/${name}-b.bin`], id, 'model');
  self.postMessage({id, stage: 'cutting'});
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
  const N = 384, s = await session('general', N, id); self.postMessage({id, stage: 'looking'});
  const {t, r} = prepare(bmp, 'general', N), out = await s.run({[s.inputNames[0]]: new ort.Tensor('float32', t, [1, 3, N, N])});
  return {p: out[s.outputNames[0]].data.slice(), r, N};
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
async function look(bmp, name, N, id, stage) {
  const s = await session(name, N, id); self.postMessage({id, stage});
  const {t, r} = prepare(bmp, name, N), out = await s.run({[s.inputNames[0]]: new ort.Tensor('float32', t, [1, 3, N, N])}), p = out[s.outputNames[0]].data.slice();
  let on = 0; for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) if (p[(r.y + y) * N + r.x + x] > .5) on++;
  return {p, r, N, cover: on / (r.w * r.h)};
}
// Cut a look's answer out of its square and resize it.
function answer(q, W, H) { const {r, N, p} = q, a = new Float32Array(r.w * r.h); for (let y = 0; y < r.h; y++) a.set(p.subarray((r.y + y) * N + r.x, (r.y + y) * N + r.x + r.w), y * r.w); return stretch(a, r.w, r.h, W, H); }
const covered = m => { let on = 0; for (let i = 0; i < m.length; i++) if (m[i] > 128) on++; return on / m.length; };

// Who is the character, and what belongs to them? Tested on real render requests: manga, comic covers, games, glow.
async function smart(bmp, size, id) {
  const r = await identify(bmp, size, id), W = bmp.width, H = bmp.height, s = sized(bmp, 1500), b = findBubbles(s.d, s.w, s.h).mask;
  if (b) { const m = s.w === W ? b : stretch(b, s.w, s.h, W, H); for (let i = 0; i < r.mask.length; i++) if (m[i] > .3) r.mask[i] = 0; r.cover = covered(r.mask); }
  return r;
}
async function identify(bmp, size, id) {
  const W = bmp.width, H = bmp.height, s = sized(bmp, 1500);
  const finish = (k, a) => { const full = s.w === W ? a : stretch(a, s.w, s.h, W, H), mask = new Uint8Array(W * H); for (let i = 0; i < mask.length; i++) mask[i] = full[i] * 255 + .5;
    return {mask, tint: s.w === W ? k.tint : stretch(k.tint, s.w, s.h, W, H, 4), cover: covered(mask), used: 'everything'}; };
  const soft = q => { const mask = enlarge(q.p, q.r, bmp, q.N); return {mask, cover: covered(mask), used: 'character'}; };
  const quick = await look(bmp, 'anime', 640, id, 'looking');
  if (quick.cover > .03) self.postMessage({id, preview: enlarge(quick.p, quick.r, bmp, quick.N)});
  let who = quick;
  if (quick.cover > .03) {
    // Simple background and nothing printed behind the character: this is already the answer.
    const p = answer(quick, s.w, s.h), k = keyBackground(s.d, s.w, s.h, p);
    if (k.ok) { const q = keepParts(s.d, s.w, s.h, k, p); if (q.dropped < .004) return finish(k, q.a); }
  }
  const close = await look(bmp, 'anime', size, id, 'cutting');
  if (close.cover > .03) {
    const a = answer(quick, close.r.w, close.r.h), {r, p, N} = close; for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) p[(r.y + y) * N + r.x + x] *= Math.max(0, Math.min(1, (a[y * r.w + x] - .04) / .2));
    who = close;
  } else if (quick.cover > .15) for (let i = 0; i < quick.p.length; i++) quick.p[i] = Math.max(0, Math.min(1, (quick.p[i] - .35) / .35));
  else who = null;
  // Monsters, machines and photos the anime model does not know go to the general one.
  const prior = who || await glance(bmp, id), p = who ? answer(who, s.w, s.h) : stretch(prior.p, prior.N, prior.N, s.w, s.h), k = keyBackground(s.d, s.w, s.h, p);
  if (k.ok) return finish(k, keepParts(s.d, s.w, s.h, k, p).a);
  return who ? soft(who) : {...await cut(bmp, 'general', size, id), used: 'general'};
}

// Tap to select: study the picture once, then answer each tap almost at once.
let seen = null, tapper = null;
async function net(name, id) { return ort.InferenceSession.create(await get([`m/sam-${name}.bin`], id, 'sam'), {executionProviders: ['wasm'], enableCpuMemArena: false, enableMemPattern: false}); }
async function study(bmp, key, id) {
  if (seen?.key === key) return;
  if (live) { await live.s.release(); live = null; }
  await boot(id); const s = sized(bmp, 1024), n = s.w * s.h, t = new Float32Array(3 * n); for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) t[i + k * n] = s.d[i * 4 + k] / 255;
  const e = await net('enc', id); self.postMessage({id, stage: 'studying'}); const o = await e.run({[e.inputNames[0]]: new ort.Tensor('float32', t, [1, 3, s.h, s.w])});
  seen = {key, emb: o[e.outputNames[0]], w: s.w, h: s.h}; await e.release(); tapper ??= await net('dec', id);
}
async function tap(bmp, {x, y, key}, id) {
  await study(bmp, key, id); const {w, h, emb} = seen, W = bmp.width, H = bmp.height;
  const o = await tapper.run({image_embeddings: emb, batched_point_coords: new ort.Tensor('float32', [x * w, y * h], [1, 1, 1, 2]), batched_point_labels: new ort.Tensor('float32', [1], [1, 1, 1]), orig_im_size: new ort.Tensor('int64', BigInt64Array.from([BigInt(h), BigInt(w)]), [2])});
  const m = o.output_masks.data, q = o.iou_predictions.data, n = w * h, at = Math.min(h - 1, y * h | 0) * w + Math.min(w - 1, x * w | 0); let best = -1, score = -1;
  for (let i = 0; i < q.length; i++) { let on = 0; for (let j = 0; j < n; j++) if (m[i * n + j] > 0) on++; if (m[i * n + at] > 0 && on < .7 * n && on > 12 && q[i] > score) { score = q[i]; best = i; } }
  if (best < 0) return {mask: null};
  const p = new Float32Array(n); for (let j = 0; j < n; j++) p[j] = Math.max(0, Math.min(1, m[best * n + j] / 4 + .5));
  return {mask: enlarge(p, {x: 0, y: 0, w, h}, bmp, w)};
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
    const ask = async more => { const q = [...box, ...more], z = q.length / 2, o = await tapper.run({image_embeddings: emb, batched_point_coords: new ort.Tensor('float32', q, [1, 1, z, 2]), batched_point_labels: new ort.Tensor('float32', [2, 3, ...Array(z - 2).fill(1)], [1, 1, z]), orig_im_size: new ort.Tensor('int64', BigInt64Array.from([BigInt(h), BigInt(w)]), [2])});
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
  const s = await session(name, N, id); self.postMessage({id, stage: 'cutting'});
  const {t, r} = prepare(bmp, name, N), x = new ort.Tensor('float32', t, [1, 3, N, N]), out = await s.run({[s.inputNames[0]]: x});
  const mask = enlarge(out[s.outputNames[0]].data, r, bmp, N);
  let on = 0; for (let i = 0; i < mask.length; i++) if (mask[i] > 128) on++;
  return {mask, cover: on / mask.length};
}
// Upscale in small tiles. The network always works at 4x; smaller steps are averaged down from that, which also cleans up JPEG noise.
async function upscale(bmp, mask, kind, f, id) {
  if (live?.key !== 'up' + kind) {
    if (live) { await live.s.release(); live = null; }
    await boot(id); const net = await get([`m/up-${kind}.bin`], id, 'up');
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
self.onmessage = async ({data: {id, bmp, model, size, fallback, up, pick, rope}}) => {
  if (rope) { try { const r = await lasso(bmp, rope, id); self.postMessage({id, ...r}, r.mask ? [r.mask.buffer] : []); } catch (e) { self.postMessage({id, error: String(e?.message || e)}); } return bmp.close(); }
  if (pick) { try { const r = pick.only ? (await study(bmp, pick.key, id), {ready: true}) : await tap(bmp, pick, id); self.postMessage({id, ...r}, r.mask ? [r.mask.buffer] : []); } catch (e) { self.postMessage({id, error: String(e?.message || e)}); } return bmp.close(); }
  if (up) {
    try { const r = await upscale(bmp, up.mask, up.kind, up.f, id); self.postMessage({id, ...r}, [r.rgb.buffer, r.mask.buffer]); }
    catch (e) { self.postMessage({id, error: String(e?.message || e)}); }
    return bmp.close();
  }
  try {
    if (model === 'auto') { const r = await smart(bmp, size, id); return self.postMessage({id, ...r}, [r.mask.buffer]); }
    let used = model, r = await cut(bmp, model, size, id);
    if (fallback && r.cover < .01) { const alt = model === 'anime' ? 'general' : 'anime', q = await cut(bmp, alt, size, id); if (q.cover > r.cover * 2) { r = q; used = alt; } }
    self.postMessage({id, mask: r.mask, cover: r.cover, used}, [r.mask.buffer]);
  } catch (e) { self.postMessage({id, error: String(e?.message || e)}); }
  bmp.close();
};
