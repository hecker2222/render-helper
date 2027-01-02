// Settles what three models saw. Where two agree, they decide. A piece only one of them sees stays if that model is sure,
// the piece touches the character, and its outline follows a real edge in the picture.
const SURE = .75, EDGE = 15;
export function cubic(a, w, h, W, H) { // smooth resize, used to enlarge a mask
  if (w === W && h === H) return a.slice(); const t = new Float32Array(W * h), o = new Float32Array(W * H), f = u => [((-.75 * (u + 1) + 3.75) * (u + 1) - 6) * (u + 1) + 3, (1.25 * u - 2.25) * u * u + 1, (1.25 * (1 - u) - 2.25) * (1 - u) * (1 - u) + 1];
  const plan = (n, N) => { const at = new Int32Array(N * 4), c = new Float32Array(N * 4); for (let i = 0; i < N; i++) { const x = (i + .5) * n / N - .5, k = Math.floor(x), q = f(x - k), r = [q[0], q[1], q[2], 1 - q[0] - q[1] - q[2]]; for (let j = 0; j < 4; j++) { at[i * 4 + j] = Math.max(0, Math.min(n - 1, k - 1 + j)); c[i * 4 + j] = r[j]; } } return [at, c]; };
  const [ax, cx] = plan(w, W), [ay, cy] = plan(h, H);
  for (let y = 0; y < h; y++) for (let x = 0, q = y * w; x < W; x++) { const i = x * 4; t[y * W + x] = a[q + ax[i]] * cx[i] + a[q + ax[i + 1]] * cx[i + 1] + a[q + ax[i + 2]] * cx[i + 2] + a[q + ax[i + 3]] * cx[i + 3]; }
  for (let y = 0; y < H; y++) { const i = y * 4, [A, B, C, D] = [ay[i] * W, ay[i + 1] * W, ay[i + 2] * W, ay[i + 3] * W]; for (let x = 0; x < W; x++) o[y * W + x] = Math.max(0, Math.min(1, t[A + x] * cy[i] + t[B + x] * cy[i + 1] + t[C + x] * cy[i + 2] + t[D + x] * cy[i + 3])); }
  return o;
}
function line(n, N) { const r = []; for (let i = 0; i < N; i++) { const a = i * n / N, b = (i + 1) * n / N, q = []; for (let k = Math.floor(a); k < Math.min(n, Math.ceil(b - 1e-6)); k++) q.push([k, (Math.min(b, k + 1) - Math.max(a, k)) / (b - a)]); r.push(q); } return r; }
export function shrink(a, w, h, W, H, z = 1) { // averages, used to make smaller
  if (w === W && h === H) return z === 1 ? a : Float32Array.from(a); const t = new Float32Array(W * h * z), o = new Float32Array(W * H * z), X = line(w, W), Y = line(h, H);
  for (let y = 0; y < h; y++) for (let x = 0; x < W; x++) for (const [k, v] of X[x]) for (let c = 0; c < z; c++) t[(y * W + x) * z + c] += a[(y * w + k) * z + c] * v;
  for (let y = 0; y < H; y++) for (const [k, v] of Y[y]) for (let x = 0, p = y * W * z, q = k * W * z; x < W * z; x++) o[p + x] += t[q + x] * v;
  return o;
}
function soften(a, w, h) { const k = [.05448868, .24420134, .40261995, .24420134, .05448868], t = new Float32Array(a.length), o = new Float32Array(a.length), m = (i, n) => i < 0 ? -i : i >= n ? 2 * n - 2 - i : i;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let j = -2; j < 3; j++) s += a[y * w + m(x + j, w)] * k[j + 2]; t[y * w + x] = s; }
  for (let y = 0; y < h; y++) for (let j = -2; j < 3; j++) { const q = m(y + j, h) * w, v = k[j + 2]; for (let x = 0; x < w; x++) o[y * w + x] += t[q + x] * v; } return o; }
// Largest or smallest value in a square around each point. back and ahead say how far the square reaches.
function reach(a, w, h, back, ahead, big) { const t = new a.constructor(a.length), o = new a.constructor(a.length), f = big ? Math.max : Math.min;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let v = a[y * w + x]; for (let j = Math.max(0, x - back); j <= Math.min(w - 1, x + ahead); j++) v = f(v, a[y * w + j]); t[y * w + x] = v; }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let v = t[y * w + x]; for (let j = Math.max(0, y - back); j <= Math.min(h - 1, y + ahead); j++) v = f(v, t[j * w + x]); o[y * w + x] = v; } return o; }
const dilate = (a, w, h, r) => reach(a, w, h, r, r, true), open = (a, w, h, n) => reach(reach(a, w, h, n >> 1, n - 1 - (n >> 1), false), w, h, n - 1 - (n >> 1), n >> 1, true);
function pieces(a, w, h) { const lab = new Int32Array(w * h), out = [], st = []; let n = 0; for (let s = 0; s < a.length; s++) if (a[s] && !lab[s]) { const px = [s]; lab[s] = ++n; st.push(s); while (st.length) { const i = st.pop(), x = i % w, y = (i - x) / w; for (let b = Math.max(0, y - 1); b <= Math.min(h - 1, y + 1); b++) for (let c = Math.max(0, x - 1); c <= Math.min(w - 1, x + 1); c++) { const j = b * w + c; if (a[j] && !lab[j]) { lab[j] = n; st.push(j); px.push(j); } } } out.push(px); } return {lab, out}; }
const middle = v => { if (!v.length) return 0; v.sort((a, b) => a - b); return v.length & 1 ? v[v.length >> 1] : (v[v.length / 2] + v[v.length / 2 - 1]) / 2; }, med3 = (a, b, c) => Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));
function edges(rgba, W, H, w, h) { const s = shrink(rgba, W, H, w, h, 4), n = w * h, ch = [0, 1, 2].map(c => { const a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = s[i * 4 + c]; return soften(a, w, h); }), L = new Float32Array(n * 3);
  const lin = v => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4, f = t => t > .008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
  for (let i = 0; i < n; i++) { const r = lin(ch[0][i]), g = lin(ch[1][i]), b = lin(ch[2][i]), x = f((.412453 * r + .35758 * g + .180423 * b) / .950456), Y = .212671 * r + .71516 * g + .072169 * b, y = f(Y), z = f((.019334 * r + .119193 * g + .950227 * b) / 1.088754); L[i * 3] = Math.round((Y > .008856 ? 116 * y - 16 : 903.3 * Y) * 2.55); L[i * 3 + 1] = Math.round(500 * (x - y)); L[i * 3 + 2] = Math.round(200 * (y - z)); }
  const o = new Float32Array(n), d = (a, b) => Math.abs(L[a * 3] - L[b * 3]) + Math.abs(L[a * 3 + 1] - L[b * 3 + 1]) + Math.abs(L[a * 3 + 2] - L[b * 3 + 2]); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; let v = 0; if (x && x < w - 1) v = d(i + 1, i - 1); if (y && y < h - 1) v = Math.max(v, d(i + w, i - w)); o[i] = v; }
  return {step: dilate(o, w, h, 1), L}; }
function bilinear(a, w, h, W, H) { if (w === W && h === H) return a; const o = new Float32Array(W * H); for (let y = 0; y < H; y++) { const fy = Math.max(0, Math.min(h - 1, (y + .5) * h / H - .5)), p = fy | 0, q = Math.min(h - 1, p + 1), v = fy - p; for (let x = 0; x < W; x++) { const fx = Math.max(0, Math.min(w - 1, (x + .5) * w / W - .5)), r = fx | 0, s = Math.min(w - 1, r + 1), u = fx - r; o[y * W + x] = (a[p * w + r] * (1 - u) + a[p * w + s] * u) * (1 - v) + (a[q * w + r] * (1 - u) + a[q * w + s] * u) * v; } } return o; }
// A flat piece in the very colors of the background is background seen through a gap, such as the space between an arm and the hair.
const FLAT = 6, SAME = .85;
function backdrop(L, step, top, w, h) { const n = w * h, out = new Uint8Array(n), on = new Uint8Array(n), Z = 66, at = i => ((L[i * 3] / 4 | 0) + 1) * Z * Z + ((L[i * 3 + 1] + 128) / 4 + 1 | 0) * Z + ((L[i * 3 + 2] + 128) / 4 + 1 | 0); for (let i = 0; i < n; i++) on[i] = top[i] < .05 ? 1 : 0; const deep = reach(on, w, h, 3, 3, false), bin = new Uint8Array(Z * Z * Z); let c = 0;
  for (let i = 0; i < n; i++) if (deep[i] && step[i] < FLAT) { c++; const q = at(i); if (!bin[q]) for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (let d = -1; d < 2; d++) bin[q + a * Z * Z + b * Z + d] |= !a && !b && !d ? 3 : 2; else if (!(bin[q] & 1)) for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (let d = -1; d < 2; d++) bin[q + a * Z * Z + b * Z + d] |= !a && !b && !d ? 3 : 2; }
  if (c >= .02 * n) for (let i = 0; i < n; i++) out[i] = bin[at(i)] ? 1 : 0; return out; }
function through(behind, step, px) { let f = 0, b = 0; for (const i of px) if (step[i] < FLAT) { f++; b += behind[i]; } return f > .6 * px.length ? b / f : 0; }
// Empties a gap. Its border is a mix of background and outline, so each point there keeps only the outline's share.
function trim(rgba, F, soft, W, H, z) { const n = W * H, g = new Float32Array(n), alike = new Uint8Array(n); let gap = new Uint8Array(n); for (let i = 0; i < n; i++) g[i] = gap[i] = soft[i] > .5 ? 1 : 0;
  const seen = average(g, W, H, 24 * z), most = new Float32Array(n), all = new Float32Array(n); for (let c = 0; c < 3; c++) { const t = new Float32Array(n); for (let i = 0; i < n; i++) t[i] = rgba[i * 4 + c] * g[i]; const q = average(t, W, H, 24 * z); for (let i = 0; i < n; i++) { const d = Math.abs(rgba[i * 4 + c] - q[i] / (seen[i] + 1e-6)); if (d > most[i]) most[i] = d; all[i] += d * d; } }
  for (let i = 0; i < n; i++) { const here = seen[i] > 1e-4; alike[i] = gap[i] || here && most[i] < 14 ? 1 : 0; all[i] = here ? Math.sqrt(all[i]) : 1e3; }
  // The narrow ends of the gap, such as slits between strands, are too thin for the models.
  const fat = open(alike, W, H, 14 * z + 1); let edge = []; for (let i = 0; i < n; i++) if (gap[i]) edge.push(i); for (let r = 0; r < 16 * z && edge.length; r++) { const next = []; for (const i of edge) { const x = i % W, y = (i - x) / W; for (let b = Math.max(0, y - 1); b <= Math.min(H - 1, y + 1); b++) for (let c = Math.max(0, x - 1); c <= Math.min(W - 1, x + 1); c++) { const j = b * W + c; if (!gap[j] && alike[j] && !fat[j]) { gap[j] = 1; next.push(j); } } } edge = next; }
  const ring = dilate(gap, W, H, 2 * z), far = dilate(all, W, H, 2 * z), on = new Uint8Array(n); for (let i = 0; i < n; i++) { if (gap[i]) F[i] = 0; else if (ring[i]) F[i] = Math.min(F[i], Math.max(0, Math.min(1, (all[i] / Math.max(far[i], 40) - .08) / .8))); on[i] = F[i] > .1 ? 1 : 0; }
  for (const px of pieces(on, W, H).out) if (px.length < 60 * z * z) for (const i of px) if (ring[i]) F[i] = 0; // crumbs left in the gap, such as bits of a signature
}
// True if one side of a piece runs along a ruler: the edge of a picture panel, not of a character.
function straight(px, lab, id, core, w, h) { let x0 = w, x1 = 0, y0 = h, y1 = 0; const L = new Int32Array(w), R = new Int32Array(w), T = new Int32Array(h), B = new Int32Array(h), solid = i => lab[i] === id || core[i];
  for (const i of px) { const x = i % w, y = (i - x) / w; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (x && !solid(i - 1)) L[x]++; if (x < w - 1 && !solid(i + 1)) R[x]++; if (y && !solid(i - w)) T[y]++; if (y < h - 1 && !solid(i + w)) B[y]++; }
  return [[L, y1 - y0 + 1], [R, y1 - y0 + 1], [T, x1 - x0 + 1], [B, x1 - x0 + 1]].some(([c, n]) => { for (let i = 5; i < c.length - 5; i++) if (c[i - 1] + c[i] + c[i + 1] >= Math.max(60, .8 * n)) return true; return false; }); }
// Finds rows of four or more loose bits of like height, which is what text looks like.
function lettering(a, w, h) { const on = new Uint8Array(w * h); for (let i = 0; i < on.length; i++) on[i] = a[i] > .2 ? 1 : 0; const all = pieces(on, w, h).out; if (all.length < 5) return null; const big = all.reduce((m, p) => Math.max(m, p.length), 0);
  const B = all.filter(p => p.length < .01 * big).map(p => { let x0 = w, x1 = 0, y0 = h, y1 = 0, sx = 0, sy = 0; for (const i of p) { const x = i % w, y = (i - x) / w; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; sx += x; sy += y; } return {p, x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, cx: sx / p.length, cy: sy / p.length}; }).sort((p, q) => p.x - q.x);
  const bits = B.filter(b => b.p.length >= 4 && b.h >= 3 && b.h <= 60 && b.w < 4 * b.h), text = new Set(); for (const b of bits) { if (text.has(b)) continue; const row = [b]; let last = b; for (const c of bits) { const t = Math.max(last.h, c.h); if (row.includes(c) || c.x <= last.x || c.x - last.x - last.w > 3 * t) continue; if (Math.abs(c.cy - last.cy) < .4 * t && Math.min(last.h, c.h) > .5 * t) { row.push(c); last = c; } } if (row.length >= 4) for (const c of row) text.add(c); }
  if (!text.size) return null; const out = new Uint8Array(w * h); for (const b of B) for (const t of text) if (b.cx >= t.x - 12 * t.h && b.cx < t.x + t.w + 12 * t.h && b.cy >= t.y - 4 * t.h && b.cy < t.y + 5 * t.h) { for (const i of b.p) out[i] = 1; break; } return out; }
export function settleThree(rgba, W, H, [A, B, C]) { // three masks from 0 to 1 at full size
  const N = W * H, k = Math.min(1, 1024 / Math.max(W, H)), w = Math.max(8, Math.round(W * k)), h = Math.max(8, Math.round(H * k)), n = w * h, F = new Float32Array(N); for (let i = 0; i < N; i++) F[i] = med3(A[i], B[i], C[i]);
  const s = [A, B, C].map(a => shrink(a, W, H, w, h)), mid = new Float32Array(n), top = new Float32Array(n), core = new Uint8Array(n), extra = new Uint8Array(n); let any = 0;
  for (let i = 0; i < n; i++) { mid[i] = med3(s[0][i], s[1][i], s[2][i]); top[i] = Math.max(s[0][i], s[1][i], s[2][i]); if (mid[i] > .5) any = core[i] = 1; else if (top[i] > .5) extra[i] = 1; } if (!any) return F;
  const {step, L} = edges(rgba, W, H, w, h), behind = backdrop(L, step, top, w, h), near = dilate(core, w, h, 2), keep = new Uint8Array(n), blend = (where, value) => { const q = bilinear(soften(Float32Array.from(where), w, h), w, h, W, H); for (let i = 0; i < N; i++) if (q[i] > 0) F[i] += ((value ? Math.max(A[i], B[i], C[i]) : 0) - F[i]) * Math.min(1, q[i]); };
  const {lab, out} = pieces(open(extra, w, h, 2), w, h);
  const panel = out.some((px, i) => px.length >= 1500 && straight(px, lab, i + 1, core, w, h)); // a picture behind the character: only small things are saved
  out.forEach((px, id) => { if (px.length < 30 || panel && px.length >= 1500) return; id++; let touch = false; const at = [], rim = new Set(); for (const i of px) { if (near[i]) touch = true; const x = i % w, y = (i - x) / w; let whole = true; for (let b = y - 1; b <= y + 1; b++) for (let c = x - 1; c <= x + 1; c++) { if (b < 0 || c < 0 || b >= h || c >= w) continue; const j = b * w + c; if (lab[j] !== id) { whole = false; if (!core[j]) rim.add(j); } } if (whole) at.push(i); } if (!touch) return;
    const q = at.length > 10 ? at : px; if (through(behind, step, q) >= SAME) return; let sure = 0; for (const i of q) if (top[i] > .9) sure++; if (sure / q.length >= SURE && middle([...rim].map(j => step[j])) >= EDGE) for (const i of px) keep[i] = 1; });
  // The same test, point by point, wherever the models disagree. The character's own lines at the border of such a gap stay.
  const gap = new Uint8Array(n), seed = new Uint8Array(n), line = new Uint8Array(n); let drop = new Uint8Array(n), hole = false; for (let i = 0; i < n; i++) gap[i] = top[i] > .5 && Math.min(s[0][i], s[1][i], s[2][i]) < .5 && behind[i] && !keep[i] ? 1 : 0;
  for (const px of pieces(open(gap, w, h, 3), w, h).out) if (px.length >= 30 && through(behind, step, px) >= SAME) { hole = true; for (const i of px) seed[i] = 1; }
  if (hole) { const by = dilate(seed, w, h, 4); for (let i = 0; i < n; i++) line[i] = by[i] && top[i] > .5 && !behind[i] ? 1 : 0; for (const px of pieces(gap, w, h).out) if (px.some(i => seed[i])) for (const i of px) drop[i] = 1; }
  if (keep.some(Boolean)) blend(dilate(keep, w, h, 2), 1); if (hole) { blend(line, 1); trim(rgba, F, bilinear(Float32Array.from(drop), w, h, W, H), W, H, Math.max(1, Math.round(1 / k))); }
  // A wide see-through patch only means the models were unsure. It turns solid if it has detail or lies in the character, and goes otherwise.
  let wide = new Uint8Array(n); for (let i = 0; i < n; i++) wide[i] = mid[i] > .06 && mid[i] < .9 ? 1 : 0; wide = dilate(open(wide, w, h, 7), w, h, 2); for (let i = 0; i < n; i++) if (keep[i] || drop[i] || line[i]) wide[i] = 0;
  const solid = new Uint8Array(n), gone = new Uint8Array(n); let S = 0, G = 0; for (const px of pieces(wide, w, h).out) { let c = 0; for (const i of px) c += core[i]; const yes = middle(px.map(i => step[i])) >= EDGE || c / px.length > .6; if (yes) S = 1; else G = 1; const to = yes ? solid : gone; for (const i of px) to[i] = 1; } if (S) blend(solid, 1); if (G) blend(gone, 0);
  // Faint marks that belong to nothing, such as a signature.
  const now = shrink(F, W, H, w, h), on = new Uint8Array(n), weak = new Uint8Array(n); for (let i = 0; i < n; i++) on[i] = now[i] > .04 ? 1 : 0; for (const px of pieces(on, w, h).out) { let m = 0; for (const i of px) m = Math.max(m, now[i]); if (m < .6) for (const i of px) weak[i] = 1; } const off = dilate(weak, w, h, 1);
  for (let y = 0, i = 0; y < H; y++) { const q = Math.min(h - 1, y * h / H | 0) * w; for (let x = 0; x < W; x++, i++) F[i] = off[q + Math.min(w - 1, x * w / W | 0)] ? 0 : Math.max(0, Math.min(1, (F[i] - .03) / .94)); }
  const text = lettering(shrink(F, W, H, w, h), w, h); if (text) { const t = dilate(text, w, h, 1); for (let y = 0, i = 0; y < H; y++) { const q = Math.min(h - 1, y * h / H | 0) * w; for (let x = 0; x < W; x++, i++) if (t[q + Math.min(w - 1, x * w / W | 0)]) F[i] = 0; } }
  return F;
}
function average(a, w, h, r) { const t = new Float32Array(a.length), o = new Float32Array(a.length), n = 2 * r + 1, m = (i, l) => { while (i < 0 || i >= l) i = l === 1 ? 0 : i < 0 ? -i : 2 * l - 2 - i; return i; };
  for (let y = 0; y < h; y++) { const q = y * w; let s = 0; for (let j = -r; j <= r; j++) s += a[q + m(j, w)]; for (let x = 0; x < w; x++) { t[q + x] = s / n; s += a[q + m(x + r + 1, w)] - a[q + m(x - r, w)]; } }
  const s = new Float64Array(w); for (let j = -r; j <= r; j++) { const q = m(j, h) * w; for (let x = 0; x < w; x++) s[x] += t[q + x]; } for (let y = 0; y < h; y++) { const p = m(y + r + 1, h) * w, q = m(y - r, h) * w; for (let x = 0; x < w; x++) { o[y * w + x] = s[x] / n; s[x] += t[p + x] - t[q + x]; } } return o; }
// Edge pixels are a mix of character and background. Returns their color with the background taken out.
export function ownColor(rgba, w, h, m) {
  const n = w * h, out = new Uint8Array(n * 4), a = m; const wide = average(a, w, h, 45), thin = average(a, w, h, 3), inv = new Float32Array(n);
  for (let c = 0; c < 3; c++) { const f = new Float32Array(n); for (let i = 0; i < n; i++) { f[i] = rgba[i * 4 + c]; inv[i] = f[i] * (1 - a[i]); } let front = f;
    for (const [r, wa] of [[45, wide], [3, thin]]) { const t = new Float32Array(n); for (let i = 0; i < n; i++) t[i] = front[i] * a[i]; const p = average(t, w, h, r), q = average(inv, w, h, r); front = t; for (let i = 0; i < n; i++) { const fg = p[i] / (wa[i] + 1e-5), bg = q[i] / (1 - wa[i] + 1e-5); front[i] = Math.max(0, Math.min(255, fg + a[i] * (f[i] - a[i] * fg - (1 - a[i]) * bg))); } }
    for (let i = 0; i < n; i++) if (a[i] > 0 && a[i] <= .98) { out[i * 4 + c] = front[i] + .5; out[i * 4 + 3] = 255; } }
  return out;
}
export function closeUp(m, W, H) { // a small character deserves a look from close up
  if (Math.max(W, H) <= 700) return null; let x0 = W, x1 = 0, y0 = H, y1 = 0; for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) if (m[i] > .4) { if (x < x0) x0 = x; if (x >= x1) x1 = x + 1; if (y < y0) y0 = y; if (y >= y1) y1 = y + 1; } if (!x1) return null;
  const p = (Math.max(x1 - x0, y1 - y0) * .25 | 0) + 8, x = Math.max(0, x0 - p), y = Math.max(0, y0 - p), w = Math.min(W, x1 + p) - x, h = Math.min(H, y1 + p) - y; return w * h < .5 * W * H && Math.min(w, h) >= 64 ? {x, y, w, h} : null;
}
