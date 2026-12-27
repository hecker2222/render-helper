// Finds a smooth background (flat color, gradient, soft clouds) and keeps everything that is not part of it:
// weapons, wings, strings and glow included. `prob` is the model's rough idea of where the character is, 0..1.
function gauss(a, w, h, s) {
  const r = Math.ceil(s * 3), k = []; let t = 0; for (let i = -r; i <= r; i++) { const v = Math.exp(-i * i / (2 * s * s)); k.push(v); t += v; } for (let i = 0; i < k.length; i++) k[i] /= t;
  const m = new Float32Array(a.length), o = new Float32Array(a.length);
  for (let y = 0; y < h; y++) { const q = y * w; for (let x = 0; x < w; x++) { let v = 0; for (let i = -r; i <= r; i++) { const u = x + i; v += a[q + (u < 0 ? 0 : u >= w ? w - 1 : u)] * k[i + r]; } m[q + x] = v; } }
  for (let y = 0; y < h; y++) { const q = y * w; for (let i = -r; i <= r; i++) { let v = y + i; v = (v < 0 ? 0 : v >= h ? h - 1 : v) * w; const c = k[i + r]; for (let x = 0; x < w; x++) o[q + x] += m[v + x] * c; } }
  return o;
}
// Grow a yes/no map by r pixels in a square. Shrinking is growing the opposite map.
export function grow(a, w, h, r) {
  const m = new Uint8Array(a.length), o = new Uint8Array(a.length);
  for (let y = 0; y < h; y++) { const q = y * w; let last = -1e9; for (let x = 0; x < w; x++) { if (a[q + x]) last = x; if (x - last <= r) m[q + x] = 1; } last = 1e9; for (let x = w - 1; x >= 0; x--) { if (a[q + x]) last = x; if (last - x <= r) m[q + x] = 1; } }
  for (let x = 0; x < w; x++) { let last = -1e9; for (let y = 0; y < h; y++) { if (m[y * w + x]) last = y; if (y - last <= r) o[y * w + x] = 1; } last = 1e9; for (let y = h - 1; y >= 0; y--) { if (m[y * w + x]) last = y; if (last - y <= r) o[y * w + x] = 1; } }
  return o;
}
const not = a => { const o = new Uint8Array(a.length); for (let i = 0; i < a.length; i++) o[i] = a[i] ? 0 : 1; return o; };
export function regions(a, w, h, eight) {
  const lab = new Int32Array(a.length), st = new Int32Array(a.length), list = [null];
  for (let s = 0; s < a.length; s++) { if (!a[s] || lab[s]) continue;
    const id = list.length, px = []; let top = 0; st[top++] = s; lab[s] = id;
    const go = q => { if (a[q] && !lab[q]) { lab[q] = id; st[top++] = q; } };
    while (top) { const i = st[--top], x = i % w, l = x > 0, r = x < w - 1, u = i >= w, d = i < a.length - w; px.push(i);
      if (l) go(i - 1); if (r) go(i + 1); if (u) go(i - w); if (d) go(i + w);
      if (eight) { if (l && u) go(i - w - 1); if (r && u) go(i - w + 1); if (l && d) go(i + w - 1); if (r && d) go(i + w + 1); } }
    list.push(px); }
  return list;
}
const mean = (px, a) => { let s = 0; for (const i of px) s += a[i]; return s / px.length; };

// Spread the known background colors under the character: average down, then fill back up.
function fill(ch, bg, w, h) {
  const lv = [{w, h, c: ch.map(a => { const o = new Float32Array(a.length); for (let i = 0; i < o.length; i++) o[i] = bg[i] ? a[i] : 0; return o; }), k: Float32Array.from(bg)}];
  while (Math.min(lv.at(-1).w, lv.at(-1).h) > 2) {
    const p = lv.at(-1), W = (p.w + 1) >> 1, H = (p.h + 1) >> 1, half = a => { const o = new Float32Array(W * H);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let s = 0, n = 0; for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) { const u = x * 2 + i, v = y * 2 + j; if (u < p.w && v < p.h) { s += a[v * p.w + u]; n++; } } o[y * W + x] = s / n; } return o; };
    lv.push({w: W, h: H, c: p.c.map(half), k: half(p.k)});
  }
  let cur = null;
  for (let l = lv.length - 1; l >= 0; l--) { const p = lv[l], n = lv[l + 1];
    cur = p.c.map((c, z) => { const o = new Float32Array(p.w * p.h);
      for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) { const i = y * p.w + x, a = n ? Math.min(1, p.k[i] * 4) : 1; let up = 0;
        if (n && a < 1) { const fx = Math.max(0, Math.min(n.w - 1, (x + .5) * n.w / p.w - .5)), fy = Math.max(0, Math.min(n.h - 1, (y + .5) * n.h / p.h - .5)), x0 = fx | 0, y0 = fy | 0, x1 = Math.min(n.w - 1, x0 + 1), y1 = Math.min(n.h - 1, y0 + 1), u = fx - x0, v = fy - y0, q = cur[z];
          up = (q[y0 * n.w + x0] * (1 - u) + q[y0 * n.w + x1] * u) * (1 - v) + (q[y1 * n.w + x0] * (1 - u) + q[y1 * n.w + x1] * u) * v; }
        o[i] = c[i] / Math.max(p.k[i], 1e-6) * a + up * (1 - a); } return o; });
  }
  return cur;
}

export function keyBackground(rgba, w, h, prob, need = .45) {
  const n = w * h, big = Math.max(w, h), raw = [0, 1, 2].map(k => { const a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = rgba[i * 4 + k]; return a; });
  // 1. Places where color hardly changes from pixel to pixel.
  const e = new Float32Array(n);
  for (const c of raw) { const b = gauss(c, w, h, 1.2);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (x) { const d = Math.abs(b[i] - b[i - 1]); if (d > e[i]) e[i] = d; if (d > e[i - 1]) e[i - 1] = d; } if (y) { const d = Math.abs(b[i] - b[i - w]); if (d > e[i]) e[i] = d; if (d > e[i - w]) e[i - w] = d; } } }
  const ok = new Uint8Array(n); for (let i = 0; i < n; i++) ok[i] = e[i] < 5 && prob[i] < .6 ? 1 : 0;
  // 2. Smooth areas reaching the picture's border are background. Shrinking first stops it leaking through thin outlines.
  const r = Math.max(3, Math.round(big * .006)), core = not(grow(not(ok), w, h, r)), keep = new Uint8Array(n);
  for (const px of regions(core, w, h)) { if (!px || px.length < .003 * n) continue; let b = 0; for (const i of px) { const x = i % w; if (!x || x === w - 1 || i < w || i >= n - w) b++; } if (b < .02 * (w + h) || mean(px, prob) > .4) continue; for (const i of px) keep[i] = 1; }
  const bg = grow(keep, w, h, r); let nb = 0, out = 0, hit = 0; const lums = [];
  for (let i = 0; i < n; i++) { bg[i] &= ok[i]; if (prob[i] < .5) { out++; hit += bg[i]; } if (bg[i]) { nb++; if (nb % 7 === 0) lums.push((raw[0][i] + raw[1][i] + raw[2][i]) / 3); } }
  lums.sort((a, b) => a - b); const share = hit / Math.max(1, out), spread = lums.length ? lums[lums.length * .9 | 0] - lums[lums.length * .1 | 0] : 255;
  if (share < need || spread > 60) return {ok: false, share, spread};
  // 3. How far is every pixel from the background that would be behind it?
  const B = fill(raw, bg, w, h).map(c => gauss(c, w, h, 3)), I = raw.map(c => gauss(c, w, h, .7)), d = new Float32Array(n), lo = new Float32Array(n), hi = new Float32Array(n), al = new Float32Array(n);
  for (let i = 0; i < n; i++) { let m = 0, l = 9, g = -9, a = 0; for (let k = 0; k < 3; k++) { const z = I[k][i] - B[k][i], room = Math.max(1, 255 - B[k][i]); if (Math.abs(z) > m) m = Math.abs(z); const c = z / room; if (c < l) l = c; if (c > g) g = c; const f = (raw[k][i] - B[k][i]) / room; if (f > a) a = f; } d[i] = m; lo[i] = l; hi[i] = Math.max(g, 1e-3); al[i] = Math.min(1, a); }
  // 4. Pockets of the same background, such as under an arm. Dark hair on a dark sky looks similar, so whole regions are judged, with the model's opinion.
  const pk = new Uint8Array(n); for (let i = 0; i < n; i++) pk[i] = d[i] < 12 && e[i] < 9 && !bg[i] ? 1 : 0;
  const nearBg = grow(bg, w, h, 1), bg2 = bg.slice(), inPk = i => pk[i];
  for (const px of regions(pk, w, h)) { if (!px || px.length < 6) continue; const q = mean(px, prob);
    let ed = 0, touch = 0; for (const i of px) { const x = i % w; if (!x || x === w - 1 || i < w || i >= n - w || !inPk(i - 1) || !inPk(i + 1) || !inPk(i - w) || !inPk(i + w)) ed++; if (nearBg[i]) touch++; }
    const D = [0, 1, 2].map(k => { let s = 0; for (const i of px) s += I[k][i] - B[k][i]; return s / px.length; });
    const t = touch / Math.max(1, ed), hue = Math.max(...D) - Math.min(...D);
    if (q < .35 ? t > .3 || (hue < 8 && px.length > Math.max(30, .00012 * n)) : q < .85 && t > .4 && hue < 6) for (const i of px) bg2[i] = 1; }
  // 5. Glow only gets brighter as it leaves the background. Climb it, and make it see-through by how much light it adds.
  const lum = new Float32Array(n), L = raw.map(c => gauss(c, w, h, .6)); for (let i = 0; i < n; i++) lum[i] = Math.max(L[0][i], L[1][i], L[2][i]);
  const R = Math.max(6, .02 * big | 0), glow = new Uint8Array(n), seen = bg2.slice(); let front = [], per = 0, ng = 0;
  const climb = min => { for (let s = 0; s < R && front.length; s++) { const nx = []; for (const p of front) { const x = p % w; for (const q of [x ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) { if (q < 0 || q >= n || seen[q]) continue; const g = lum[q] - lum[p]; if (g < -1.5 || g >= 60 || al[q] >= .85 || lo[q] / hi[q] <= min || prob[q] >= .97) continue; seen[q] = glow[q] = 1; ng++; nx.push(q); } } front = nx; } };
  const rim = grow(bg2, w, h, 1); for (let i = 0; i < n; i++) if (rim[i] && !bg2[i]) per++;
  for (let i = 0; i < n; i++) if (bg2[i]) { const x = i % w; if ((x && !bg2[i - 1]) || (x < w - 1 && !bg2[i + 1]) || (i >= w && !bg2[i - w]) || (i < n - w && !bg2[i + w])) front.push(i); }
  climb(.3); const rich = ng > 2.5 * per;
  if (rich) { // clearly a glowing picture: also open closed slots that hold nothing but glow
    const sd = new Uint8Array(n); for (let i = 0; i < n; i++) sd[i] = hi[i] > .08 && hi[i] < .42 && lo[i] / hi[i] > .6 && prob[i] < .72 && e[i] < 14 && !seen[i] ? 1 : 0;
    front = []; for (const px of regions(sd, w, h)) if (px && px.length > 25) for (const i of px) { glow[i] = seen[i] = 1; front.push(i); } climb(.6);
  }
  // Thin bright lines such as a bowstring jump too fast to climb, so pick up what touches the glow.
  const by = grow(glow, w, h, 2); for (let i = 0; i < n; i++) if (by[i] && !seen[i] && lo[i] / hi[i] > .3 && al[i] < .9 && prob[i] < .6) glow[i] = 1;
  const rim4 = grow(glow, w, h, 4);
  const near = grow(bg2, w, h, 4), a = new Float32Array(n), lim = v => Math.max(0, Math.min(1, v));
  for (let i = 0; i < n; i++) a[i] = glow[i] ? lim(al[i] * 1.15 - .03) : bg2[i] ? 0 : near[i] ? (rim4[i] && prob[i] < .72 && lo[i] < .25 ? lim((d[i] - 40) / 20) : prob[i] > .5 && spread > 6 ? lim((d[i] - 4) / 4) : lim((d[i] - 8) / 22)) : 1; // compression noise beside a glow is not character
  // 6. Refill holes punched inside the character, and drop loose bits that belong to nobody.
  const gone = new Uint8Array(n); for (let i = 0; i < n; i++) gone[i] = a[i] < .6 ? 1 : 0;
  for (const px of regions(gone, w, h)) { if (!px || px.length > .05 * n) continue; const q = mean(px, prob); if (q <= .35) continue; const v = px.map(i => hi[i]).sort((x, y) => x - y)[px.length >> 1];
    if (v < .2 || (q > .7 && v < .42)) for (const i of px) { a[i] = 1; glow[i] = 0; for (const j of [i - 1, i + 1, i - w, i + w]) if (j >= 0 && j < n) a[j] = 1; } }
  const on = new Uint8Array(n); for (let i = 0; i < n; i++) on[i] = a[i] > .25 ? 1 : 0;
  for (const px of regions(on, w, h, true)) if (px && px.length < .03 * n && (px.length < .0003 * n || (!rich && mean(px, prob) < .3))) for (const i of px) { a[i] = 0; for (const j of [i - 1, i + 1, i - w, i + w, i - 2, i + 2, i - 2 * w, i + 2 * w]) if (j >= 0 && j < n && a[j] <= .25) a[j] = 0; }
  // Even out jagged outlines, leaving glow and solid areas alone.
  const soft = gauss(a, w, h, .75); for (let i = 0; i < n; i++) if (near[i] && !glow[i]) a[i] = lim((soft[i] - .12) / .76);
  // 7. Work out the glow's own color without the background mixed in.
  const tint = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) if (glow[i] && a[i] > .01) { const t = Math.max(a[i], .04); for (let k = 0; k < 3; k++) tint[i * 4 + k] = Math.max(0, Math.min(255, (raw[k][i] - (1 - t) * B[k][i]) / t)); tint[i * 4 + 3] = 255; }
  // Faint glow carries almost no color of its own, so borrow it from the stronger glow beside it.
  const wt = new Float32Array(n); for (let i = 0; i < n; i++) if (tint[i * 4 + 3] || a[i] > .9) wt[i] = a[i] * a[i];
  const ws = gauss(wt, w, h, 2.5); for (let k = 0; k < 3; k++) { const c = new Float32Array(n); for (let i = 0; i < n; i++) if (wt[i]) c[i] = (tint[i * 4 + 3] ? tint[i * 4 + k] : raw[k][i]) * wt[i]; const cs = gauss(c, w, h, 2.5);
    for (let i = 0; i < n; i++) if (tint[i * 4 + 3] && a[i] < .55 && ws[i] > 1e-4) { const m = Math.min(1, (.55 - a[i]) / .3); tint[i * 4 + k] = tint[i * 4 + k] * (1 - m) + cs[i] / ws[i] * m; } }
  return {ok: true, share, spread, rich, a, tint};
}

// The background is gone, but what is left may hold more than the character: titles and logos behind them, badges, signatures.
// `who` is the model's idea of the character. Attached parts with texture or shading (wings, weapons, glow) stay; flat print goes.
export function keepParts(rgba, w, h, key, who) {
  const n = w * h, a = key.a, R = Math.max(3, Math.round(Math.max(w, h) * .012)), sure = new Uint8Array(n); for (let i = 0; i < n; i++) sure[i] = who[i] > .4 ? 1 : 0;
  const zone = grow(sure, w, h, R), rest = new Uint8Array(n), parts = []; for (let i = 0; i < n; i++) rest[i] = a[i] > .35 && !zone[i] ? 1 : 0;
  const touch = grow(zone, w, h, 2), drop = new Uint8Array(n);
  for (const px of regions(rest, w, h, true)) { if (!px) continue;
    let on = 0, seeThrough = 0; const bins = new Map();
    for (const i of px) { if (touch[i]) on++; if (key.tint[i * 4 + 3]) seeThrough++; const k = (rgba[i * 4] + 12 >> 5) * 4096 + (rgba[i * 4 + 1] + 12 >> 5) * 64 + (rgba[i * 4 + 2] + 12 >> 5); bins.set(k, (bins.get(k) || 0) + 1); }
    const top = [...bins.values()].sort((x, y) => y - x), flat = (top[0] + (top[1] || 0)) / px.length, big = px.length > .0015 * n;
    const keep = on > 0 && (seeThrough > .15 * px.length || (big ? flat < .55 : flat < .75)) || key.rich;
    if (big) parts.push({size: +(px.length / n).toFixed(4), on, flat: +flat.toFixed(2), glow: +(seeThrough / px.length).toFixed(2), keep});
    if (!keep) for (const i of px) drop[i] = 1; }
  // Where a dropped part met the character, the background method has no edge, so the model draws it.
  const seam = grow(drop, w, h, R * 2 + 2), out = new Float32Array(n); let dropped = 0;
  for (let i = 0; i < n; i++) { if (drop[i]) dropped++; out[i] = drop[i] ? 0 : seam[i] ? Math.min(a[i], Math.max(0, Math.min(1, (who[i] - .25) / .5))) : a[i]; }
  return {a: out, parts, dropped: dropped / n, seam: dropped ? seam : null};
}

// Speech bubbles: closed, rounded, almost white areas holding a handful of small dark letters.
export function findBubbles(rgba, w, h) {
  const n = w * h, white = new Uint8Array(n), out = new Uint8Array(n), info = []; for (let i = 0; i < n; i++) white[i] = Math.min(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]) > 225 ? 1 : 0;
  for (const px of regions(white, w, h)) { if (!px || px.length < .006 * n || px.length > .3 * n) continue;
    const at = new Uint8Array(n); let x0 = w, x1 = 0, y0 = h, y1 = 0; for (const i of px) { at[i] = 1; const x = i % w, y = i / w | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    // Holes: whatever inside the box cannot be reached from outside it.
    const W = x1 - x0 + 3, H = y1 - y0 + 3, box = new Uint8Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const X = x + x0 - 1, Y = y + y0 - 1; box[y * W + x] = X < 0 || Y < 0 || X >= w || Y >= h || !at[Y * w + X] ? 1 : 0; }
    const holes = regions(box, W, H).slice(1).filter(q => !q.includes(0)), area = holes.reduce((s, q) => s + q.length, 0), full = px.length + area, letters = holes.filter(q => q.length > 5 && q.length < .03 * full);
    // How round is it? Compare with its convex outline.
    const pts = []; for (let y = 1; y < H - 1; y++) { let a = -1, b = -1; for (let x = 1; x < W - 1; x++) if (!box[y * W + x]) { if (a < 0) a = x; b = x; } if (a >= 0) pts.push([a, y], [b + 1, y], [a, y + 1], [b + 1, y + 1]); }
    pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]); const half = P => { const o = []; for (const p of P) { while (o.length > 1 && (o.at(-1)[0] - o.at(-2)[0]) * (p[1] - o.at(-2)[1]) - (o.at(-1)[1] - o.at(-2)[1]) * (p[0] - o.at(-2)[0]) <= 0) o.pop(); o.push(p); } o.pop(); return o; };
    const hull = [...half(pts), ...half([...pts].reverse())]; let A = 0; hull.forEach((p, i) => { const q = hull[(i + 1) % hull.length]; A += p[0] * q[1] - p[1] * q[0]; }); const round = full / Math.max(1, Math.abs(A) / 2);
    const ink = letters.reduce((s, q) => s + q.length, 0) / full, extra = area / full - ink, ok = letters.length >= 5 && ink < .4 && (round > .93 ? ink > .015 && extra < .25 : round > .8 && ink > .045 && extra < .06);
    if (px.length > .01 * n && letters.length > 3) info.push([x0, y0, x1, y1, letters.length, +round.toFixed(2), +ink.toFixed(2), ok]);
    if (ok) { for (const i of px) out[i] = 1; for (const q of holes) for (const i of q) out[(i / W | 0) * w + w * (y0 - 1) + i % W + x0 - 1] = 1; } }
  return {mask: info.some(b => b.at(-1)) || out.includes(1) ? grow(out, w, h, Math.max(2, Math.round(Math.max(w, h) * .007))) : null, info};
}
