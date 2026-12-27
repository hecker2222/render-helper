// Puts the edge where the color really changes.
// The model sees a shrunken picture, so its outline is a few pixels off and drags old background along.
// Every pixel near the outline is compared with the character's colors on one side and the background's on the other.
function reach(on, w, h, D) { // distance in pixels to the nearest `on` pixel, capped at D
  const d = new Float32Array(w * h), C = D + 1, S = 1.4142;
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) { if (on[i]) { d[i] = 0; continue; } let v = C;
    if (x) v = Math.min(v, d[i - 1] + 1); if (y) { v = Math.min(v, d[i - w] + 1); if (x) v = Math.min(v, d[i - w - 1] + S); if (x < w - 1) v = Math.min(v, d[i - w + 1] + S); } d[i] = v; }
  for (let y = h - 1, i = w * h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--, i--) { let v = d[i]; if (!v) continue;
    if (x < w - 1) v = Math.min(v, d[i + 1] + 1); if (y < h - 1) { v = Math.min(v, d[i + w] + 1); if (x) v = Math.min(v, d[i + w - 1] + S); if (x < w - 1) v = Math.min(v, d[i + w + 1] + S); } d[i] = v; }
  return d;
}
const RAYS = Array.from({length: 12}, (_, k) => [Math.cos(k * Math.PI / 6), Math.sin(k * Math.PI / 6)]);
// scale: how many picture pixels one model pixel covers. frozen: pixels that must stay as they are (glow, dropped parts).
// Light smoothing, so film grain and JPEG noise are not mistaken for color changes.
function calm(rgba, w, h) { const o = new Uint8ClampedArray(rgba.length); for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) { const l = x ? 4 : 0, r = x < w - 1 ? 4 : 0, u = y ? w * 4 : 0, d = y < h - 1 ? w * 4 : 0; for (let k = i; k < i + 3; k++) o[k] = (4 * rgba[k] + 2 * (rgba[k - l] + rgba[k + r] + rgba[k - u] + rgba[k + d]) + rgba[k - l - u] + rgba[k + r - u] + rgba[k - l + d] + rgba[k + r + d]) / 16; } return o; }
// Half-sure areas inside a character become solid, and faint ghosts outside vanish. Only the outline may be soft.
export function solid(mask) { const o = new Uint8Array(mask.length); for (let i = 0; i < o.length; i++) o[i] = Math.max(0, Math.min(255, (mask[i] - 127.5) * 3 + 127.5)); return o; }
export function refineEdge(rgba0, w, h, mask0, scale = 1, {frozen = null, wide = 1, fine = null} = {}) {
  const rgba = calm(rgba0, w, h), mask = solid(mask0); if (frozen) for (let i = 0; i < mask.length; i++) if (frozen[i]) mask[i] = mask0[i];
  const n = w * h, D = Math.max(4, Math.min(28, Math.round((3 + 4 * scale) * wide))), on = new Uint8Array(n), off = new Uint8Array(n);
  let any = 0; for (let i = 0; i < n; i++) if (mask[i] > 127) { on[i] = 1; any++; } else off[i] = 1; if (!any || any === n) return {mask, tint: null};
  const out = reach(on, w, h, D), inn = reach(off, w, h, D);
  // Safe inside: deep enough, or as deep as a thin part allows (a finger, a blade).
  const F = new Uint8Array(n), B = new Uint8Array(n), band = [];
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    if (on[i]) { const v = inn[i]; if (v > D) F[i] = 1; else { if (v > 1.5 && mask[i] > 240 && v >= Math.max(x ? inn[i - 1] : 0, x < w - 1 ? inn[i + 1] : 0, y ? inn[i - w] : 0, y < h - 1 ? inn[i + w] : 0) && v > D * .3) F[i] = 2; band.push(i); } }
    else if (out[i] > D) B[i] = 1; else band.push(i); }
  const m = band.length, at = new Int32Array(n).fill(-1), a0 = new Float32Array(m), sure = new Float32Array(m), al = new Float32Array(m), far = D * 3;
  const fc = new Float32Array(36), bc = new Float32Array(36);
  for (let k = 0; k < m; k++) at[band[k]] = k;
  for (let k = 0; k < m; k++) { const i = band[k], x = i % w, y = i / w | 0, R = rgba[i * 4], G = rgba[i * 4 + 1], Z = rgba[i * 4 + 2]; let nf = 0, nb = 0;
    for (const [cx, cy] of RAYS) { let f = false, b = false; for (let t = 2; t < far && !(f && b); t += t < 12 ? 1.5 : 2.5) { const X = Math.round(x + cx * t), Y = Math.round(y + cy * t); if (X < 0 || Y < 0 || X >= w || Y >= h) break; const j = Y * w + X;
      if (!f && F[j]) { f = true; fc[nf * 3] = rgba[j * 4]; fc[nf * 3 + 1] = rgba[j * 4 + 1]; fc[nf * 3 + 2] = rgba[j * 4 + 2]; nf++; } else if (!b && B[j]) { b = true; bc[nb * 3] = rgba[j * 4]; bc[nb * 3 + 1] = rgba[j * 4 + 1]; bc[nb * 3 + 2] = rgba[j * 4 + 2]; nb++; } } }
    const p = mask[i] / 255; al[k] = p;
    if (!nb) { a0[k] = p; sure[k] = .02; continue; }
    // How unlike the background, and how unlike the character?
    let cb = 1e9, cf = 1e9, bi = 0, fi = 0, ms = [0, 0, 0]; for (let j = 0; j < nb; j++) { const d = Math.hypot(R - bc[j * 3], G - bc[j * 3 + 1], Z - bc[j * 3 + 2]); if (d < cb) { cb = d; bi = j; } for (let q = 0; q < 3; q++) ms[q] += bc[j * 3 + q] / nb; }
    let busy = 0; for (let j = 0; j < nb; j++) busy += Math.hypot(ms[0] - bc[j * 3], ms[1] - bc[j * 3 + 1], ms[2] - bc[j * 3 + 2]) / nb;
    for (let j = 0; j < nf; j++) { const d = Math.hypot(R - fc[j * 3], G - fc[j * 3 + 1], Z - fc[j * 3 + 2]); if (d < cf) { cf = d; fi = j; } }
    // Mixed pixel: the best blend of one character color and one background color.
    let best = 1e9, ba = p; for (let u = 0; u < nf; u++) for (let v = 0; v < nb; v++) { const fr = fc[u * 3] - bc[v * 3], fg = fc[u * 3 + 1] - bc[v * 3 + 1], fz = fc[u * 3 + 2] - bc[v * 3 + 2], L = fr * fr + fg * fg + fz * fz; if (L < 300) continue;
      const r = R - bc[v * 3], g = G - bc[v * 3 + 1], z = Z - bc[v * 3 + 2], a = Math.max(0, Math.min(1, (r * fr + g * fg + z * fz) / L)), e = Math.hypot(r - a * fr, g - a * fg, z - a * fz) + 400 / Math.sqrt(L); if (e < best) { best = e; ba = a; } }
    const tol = 10 + busy * .8, like = Math.exp(-((cb / tol) ** 2)), likeF = Math.exp(-((cf / 22) ** 2));
    const near = Math.min(cb / (tol / 10), cf), lean = cf / (cf + cb / (tol / 10) + 2); // 1 = clearly background
    if (like > .3 && near < 14 && lean > .62) { a0[k] = Math.min(ba, .5 - (lean - .5)); sure[k] = .7 * (lean - .5) * 2 * like; }
    else if (likeF > .3 && like > .3 && lean < .38) { a0[k] = 1; sure[k] = .7 * (.5 - lean) * 2; }
    else if (like > .5 && likeF < .5) { a0[k] = Math.min(ba, .15) * (1 - like); sure[k] = .5 * like * (1 - likeF); }            // looks like background only
    else if (likeF > .5 && like < .3) { a0[k] = 1; sure[k] = .5 * likeF * (1 - like); }                                      // looks like the character only
    else if (cb > tol * 2.2 && best > 14) { a0[k] = 1; sure[k] = .25 * Math.min(1, (cb - tol * 2.2) / 40) * (on[i] ? 1 : .12); } // unlike the background: an outline, a gadget
    else if (best < 14 && like < .5) { a0[k] = ba; sure[k] = .2; }
    else { a0[k] = p; sure[k] = .02; } }
  // Let neighbors of the same color agree with each other; across a color jump they do not talk.
  const lap = [-1, 1, -w, w], we = new Float32Array(m * 4); const pull = new Float32Array(m);
  for (let k = 0; k < m; k++) { const i = band[k], x = i % w; pull[k] = .012 + .3 * Math.pow(Math.min(1, (on[i] ? inn[i] : out[i]) / D), 4); if (frozen && frozen[i]) pull[k] = 50; else if (fine && fine[i]) { pull[k] = Math.max(pull[k], .55); sure[k] *= .4; } // thin details: trust the models over color
    for (let q = 0; q < 4; q++) { const j = i + lap[q]; if (j < 0 || j >= n || (q === 0 && !x) || (q === 1 && x === w - 1)) continue; const d = (rgba[i * 4] - rgba[j * 4]) ** 2 + (rgba[i * 4 + 1] - rgba[j * 4 + 1]) ** 2 + (rgba[i * 4 + 2] - rgba[j * 4 + 2]) ** 2; we[k * 4 + q] = Math.exp(-d / 500) + .004; } }
  for (let it = 0; it < 40; it++) for (let c = 0; c < m; c++) { const k = it & 1 ? m - 1 - c : c, i = band[k]; let s = sure[k] * a0[k] + pull[k] * mask[i] / 255, t = sure[k] + pull[k];
    for (let q = 0; q < 4; q++) { const g = we[k * 4 + q]; if (!g) continue; const j = i + lap[q], b = at[j]; s += g * (b >= 0 ? al[b] : F[j] || on[j] ? 1 : 0); t += g; } al[k] += 1.5 * (s / t - al[k]); if (al[k] < 0) al[k] = 0; else if (al[k] > 1) al[k] = 1; }
  // Smooth the outline a little, then make it crisp again.
  const v = new Float32Array(m), val = (j) => at[j] >= 0 ? al[at[j]] : mask[j] / 255;
  for (let k = 0; k < m; k++) { const i = band[k], x = i % w, l = x ? 1 : 0, r = x < w - 1 ? 1 : 0, u = i >= w ? w : 0, d = i < n - w ? w : 0; v[k] = (4 * val(i) + 2 * (val(i - l) + val(i + r) + val(i - u) + val(i + d)) + val(i - l - u) + val(i + r - u) + val(i - l + d) + val(i + r + d)) / 16; }
  const res = mask.slice(); for (let k = 0; k < m; k++) if (!(frozen && frozen[band[k]])) res[band[k]] = Math.max(0, Math.min(255, ((v[k] - .5) * 2 + .5) * 255 + .5));
  // Crumbs and pinholes that appeared along the edge.
  const lab = new Uint8Array(n), st = [], small = D * D * 1.5; for (let k = 0; k < m; k++) { const s0 = band[k]; if (lab[s0] || (frozen && frozen[s0])) continue; const side = res[s0] > 127, px = [s0]; let open = false; lab[s0] = 1; st.push(s0);
    while (st.length) { const i = st.pop(), x = i % w; for (const j of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) { if (j < 0 || j >= n || (res[j] > 127) !== side) continue; if (at[j] < 0) { open = true; continue; } if (lab[j]) continue; lab[j] = 1; px.push(j); st.push(j); } }
    if (!open && px.length < small) for (const i of px) res[i] = side ? 0 : 255; }
  return {mask: res, tint: unblend(rgba, w, h, res, frozen)};
}
// The last pixels before the edge are blends of character and background. Compare each with the color just inside and just outside,
// and take the background's share out of it. Changes `res` in place and returns the clean colors.
export function unblend(rgba, w, h, res, frozen, r = null) {
  const n = w * h, o2 = new Uint8Array(n), o3 = new Uint8Array(n); for (let i = 0; i < n; i++) res[i] < 128 ? o2[i] = 1 : o3[i] = 1;
  const din = reach(o2, w, h, 7), dout = reach(o3, w, h, 7), tint = new Uint8Array(n * 4), old = res.slice();
  const walk = (i, d, goal) => { for (let s = 0; s < 9 && d[i] < goal; s++) { const x = i % w; let b = i, v = d[i]; for (const j of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w, x ? i - w - 1 : -1, x < w - 1 ? i - w + 1 : -1, x ? i + w - 1 : -1, x < w - 1 ? i + w + 1 : -1]) if (j >= 0 && j < n && d[j] > v) { v = d[j]; b = j; } if (b === i) break; i = b; } return i; };
  for (let i = 0; i < n; i++) { if ((!old[i] && dout[i] > 1.5) || din[i] > 3.2 || (frozen && frozen[i])) continue; const f = walk(i, din, 4.4), b = walk(i, dout, 4); if (din[f] < 2 || dout[b] < 2.5) continue;
    let L = 0, z = 0; for (let q = 0; q < 3; q++) { const e = rgba[f * 4 + q] - rgba[b * 4 + q]; L += e * e; z += (rgba[i * 4 + q] - rgba[b * 4 + q]) * e; } if (L < 1500) continue; const a = z / L; if (a > .97 || a < -.3) continue;
    let e = 0; for (let q = 0; q < 3; q++) e += (rgba[i * 4 + q] - rgba[b * 4 + q] - a * (rgba[f * 4 + q] - rgba[b * 4 + q])) ** 2; if (e > 500 + L * .02) continue;
    const c = Math.max(0, Math.min(1, (a - .5) * 1.2 + .5)); res[i] = din[i] > 0 ? Math.min(old[i], c * 255) : Math.min(255, c * 255); if (!res[i]) continue;
    for (let q = 0; q < 3; q++) tint[i * 4 + q] = rgba[f * 4 + q]; tint[i * 4 + 3] = 255; }
  return tint;
}

// A hole inside the character is only real if the background shows through it. If its colors are found nowhere outside, it belongs to the character.
export function settle(rgba, w, h, mask) {
  const n = w * h, bin = i => (rgba[i * 4] >> 4) * 256 + (rgba[i * 4 + 1] >> 4) * 16 + (rgba[i * 4 + 2] >> 4), lab = new Uint8Array(n), st = [], holes = [], pal = new Float32Array(4096); let out = 0;
  for (let s0 = 0; s0 < n; s0++) { if (lab[s0] || mask[s0] > 127) continue; const px = [s0]; let edge = false; lab[s0] = 1; st.push(s0);
    while (st.length) { const i = st.pop(), x = i % w; if (!x || x === w - 1 || i < w || i >= n - w) edge = true; for (const j of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < n && !lab[j] && mask[j] <= 127) { lab[j] = 1; px.push(j); st.push(j); } }
    if (edge || px.length > .06 * n) { for (const i of px) pal[bin(i)]++; out += px.length; } else holes.push(px); }
  if (!out) return mask; const res = mask.slice(), seen = new Float32Array(4096); // a color counts as seen outside if it or a neighbor shade is common there
  for (let r = 0; r < 16; r++) for (let g = 0; g < 16; g++) for (let b = 0; b < 16; b++) { let s = 0; for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (let k = -1; k < 2; k++) { const R = r + i, G = g + j, B = b + k; if (R >= 0 && G >= 0 && B >= 0 && R < 16 && G < 16 && B < 16) s += pal[R * 256 + G * 16 + B]; } seen[r * 256 + g * 16 + b] = s / out; }
  for (const px of holes) { let odd = 0; for (const i of px) if (seen[bin(i)] < .002) odd++; if (odd > .6 * px.length) for (const i of px) res[i] = 255; }
  // Patches the model was unsure about: their color says which side they belong to.
  const un = new Uint8Array(n), th = new Uint8Array(n); for (let i = 0; i < n; i++) un[i] = res[i] > 30 && res[i] < 232 ? 1 : 0;
  for (let i = 3 * w; i < n - 3 * w; i++) { const x = i % w; if (un[i] && x > 2 && x < w - 3 && un[i - 3] && un[i + 3] && un[i - 3 * w] && un[i + 3 * w]) th[i] = 1; }
  lab.fill(0); for (let s0 = 0; s0 < n; s0++) { if (!th[s0] || lab[s0]) continue; const px = [s0]; let common = 0, odd = 0, open = 0, tone = 0; lab[s0] = 1; st.push(s0);
    while (st.length) { const i = st.pop(); const v = seen[bin(i)], a = rgba[i * 4], b = rgba[i * 4 + 1], c = rgba[i * 4 + 2]; tone += Math.max(a, b, c) - Math.min(a, b, c); if (v > .02) common++; else if (v < .002) odd++; for (const j of [i - 1, i + 1, i - w, i + w]) if (th[j] && !lab[j]) { lab[j] = 1; px.push(j); st.push(j); } for (const j of [i - 6, i + 6, i - 6 * w, i + 6 * w]) if (j >= 0 && j < n && res[j] <= 30) open++; }
    if (px.length < 30) continue; const gone = common > .75 * px.length && open > 0 && tone > 22 * px.length, /* black and white say nothing about who owns a patch */ keep = odd > .5 * px.length; if (!gone && !keep) continue;
    for (const i of px) for (let v = -4; v <= 4; v++) for (let u = -4; u <= 4; u++) { const j = i + v * w + u; if (j < 0 || j >= n || !un[j]) continue; if (gone) { if (seen[bin(j)] > .01) res[j] = Math.min(res[j], 20); } else if (res[j] > 90) res[j] = 255; } }
  return res;
}
