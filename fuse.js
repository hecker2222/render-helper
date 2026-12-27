import {grow, regions} from './key.js?v=5';
// Two models see different things. The anime model (A) knows the person; the general model (G) sees thin and separate details:
// crown spikes, chains, blades, loose strands. Details count only when they grow out of the person and are not flat print.
// Q is the anime model's quick first look: vague, but it already hints at everything that belongs to the person.
export function fuse(rgba, w, h, A0, G, Q) {
  const n = w * h, big = Math.max(w, h), A = A0.slice(), body = new Uint8Array(n), cand = new Uint8Array(n), fine = new Uint8Array(n); let B = 0;
  for (let i = 0; i < n; i++) { if (A[i] > .3 && G[i] > .3) A[i] = Math.max(A[i], 1 - (1 - A[i]) * (1 - G[i])); if (A[i] > .5) { body[i] = 1; B++; } else if (G[i] > .32) cand[i] = 1; }
  // Something both models half-like, but which never touches the person, is not theirs.
  for (const px of regions(body, w, h, true)) if (px && !px.some(i => A0[i] > .5)) for (const i of px) { body[i] = 0; B--; A[i] = Math.min(A0[i], .3); cand[i] = G[i] > .32 ? 1 : 0; }
  const near = grow(body, w, h, Math.max(2, Math.round(big / 250))), bin = i => (rgba[i * 4] >> 4) * 256 + (rgba[i * 4 + 1] >> 4) * 16 + (rgba[i * 4 + 2] >> 4), F = A.slice();
  // A beaded spike or a chain hangs on piece by piece, so later rounds may attach to pieces accepted before.
  let wait = regions(cand, w, h, true).filter(px => px && px.length >= 12 && px.length <= .12 * B), link = near;
  for (let round = 0; round < 4 && wait.length; round++) { const rest = [], got = new Uint8Array(n); let any = false;
  for (const px of wait) { let touch = false, q = 0, hint = 0; const c = new Map();
    for (const i of px) { if (link[i]) touch = true; q += G[i]; hint += Q[i]; const k = (rgba[i * 4] + 12 >> 5) * 256 + (rgba[i * 4 + 1] + 12 >> 5) * 16 + (rgba[i * 4 + 2] + 12 >> 5); c.set(k, (c.get(k) || 0) + 1); }
    const top = [...c.values()].sort((x, y) => y - x), flat = (top[0] + (top[1] || 0)) / px.length; if (q / px.length < (round ? .55 : .42) || hint / px.length < .05 || (flat > .68 && px.length > .002 * n)) continue; if (!touch) { rest.push(px); continue; }
    for (const i of px) { F[i] = Math.max(F[i], Math.min(1, Math.max(0, (G[i] - .2) / .4))); fine[i] = 1; got[i] = 1; } any = true; }
  if (!any) break; wait = rest; link = grow(got, w, h, Math.max(3, Math.round(big * .007))); }
  // Background colors showing through between strands of hair.
  let Pb = new Float32Array(4096), Pf = new Float32Array(4096), Pa = new Float32Array(4096), nb = 1, nf = 1, na = 1; for (let i = 0; i < n; i++) if (A0[i] > .7) { Pa[bin(i)]++; na++; } for (let i = 0; i < n; i++) if (F[i] < .08) { Pb[bin(i)]++; nb++; } else if (A[i] > .9 && G[i] > .45) { Pf[bin(i)]++; nf++; }
  const soft = (p, t) => { for (const s of [1, 16, 256]) { const o = new Float32Array(4096); for (let i = 0; i < 4096; i++) { const c = (i / s | 0) % 16; o[i] = p[i] * .58 + (c ? p[i - s] : p[i]) * .21 + (c < 15 ? p[i + s] : p[i]) * .21; } p = o; } return p.map(v => v / t); }; Pb = soft(Pb, nb); Pf = soft(Pf, nf); Pa = soft(Pa, na);
  const hole = new Uint8Array(n); for (let i = 0; i < n; i++) { if (G[i] >= .3 || F[i] <= .3) continue; const k = bin(i), r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2]; if (Pb[k] > 3e-4 && Pb[k] / (Pf[k] + Pb[k] * .02 + 2e-6) > 4 && Math.max(r, g, b) - Math.min(r, g, b) > 18) hole[i] = 1; }
  const inv = new Uint8Array(n); for (let i = 0; i < n; i++) inv[i] = hole[i] ? 0 : 1; const er = grow(inv, w, h, 1), core = new Uint8Array(n); for (let i = 0; i < n; i++) core[i] = er[i] ? 0 : 1; const open = grow(core, w, h, 1);
  // A real gap has a color the character hardly wears anywhere. Skin or cloth that happens to match the background is all over them.
  const list = regions(open, w, h).filter(p => { if (!p || p.length <= Math.max(30, n * 4e-5) || p.length >= .012 * B) return false; let g = 0; const own = []; for (const i of p) { g += G[i]; const k = bin(i); own.push(Pa[k] / (Pb[k] + 1e-9)); } own.sort((x, y) => x - y); return g / p.length < .2 && own[p.length >> 1] < .22; });
  let sum = 0; for (const p of list) sum += p.length;
  if (sum < .03 * B) for (const p of list) for (const i of p) { F[i] = Math.min(F[i], .1); const x = i % w; for (const j of [x ? i - 1 : i, x < w - 1 ? i + 1 : i, i >= w ? i - w : i, i < n - w ? i + w : i]) F[j] = Math.min(F[j], .1); }
  return {F, fine: grow(fine, w, h, 3)};
}
