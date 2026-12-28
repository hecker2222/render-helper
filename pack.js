// Our models travel as 8-bit numbers. This unpacks them once, so the engine does not have to do it again on every run.
const F = new Float32Array(1), U = new Uint32Array(F.buffer);
export function half(v) { F[0] = v; const x = U[0], s = (x >>> 16) & 0x8000, e = ((x >>> 23) & 255) - 112, m = x & 0x7fffff; if (e <= 0) { if (e < -10) return s; const t = (m | 0x800000) >>> (1 - e); return s | ((t + 0x1000) >>> 13); } if (e >= 31) return s | 0x7bff; return s | (((e << 10) | (m >>> 13)) + ((m >>> 12) & 1)); }
export function unpack(graph, w) {
  const v = new DataView(graph.buffer, graph.byteOffset), J = v.getUint32(0, true), K = v.getUint32(4, true), N = v.getUint32(8, true), plan = JSON.parse(new TextDecoder().decode(graph.subarray(12, 12 + J))), side = new Float32Array(graph.slice(12 + J, 12 + J + K).buffer), net = graph.slice(12 + J + K, 12 + J + K + N), out = new ArrayBuffer(plan.size), q = new Int8Array(w.buffer, w.byteOffset, w.length);
  const T = new Uint16Array(256), G = new Float32Array(256);
  for (const [from, a, c, b, s0, sn, to] of plan.t) { const n = a * c * b, o = plan.half ? new Uint16Array(out, to, n) : new Float32Array(out, to, n), L = plan.half ? T : G; let last = -1;
    // Every channel has only 256 possible values, so a small table does the conversion.
    for (let i = 0, p = 0; i < a; i++) for (let k = 0; k < c; k++) { const z = sn > 1 ? k : 0; if (z !== last) { last = z; const s = side[s0 + z], m = side[s0 + sn + z]; for (let u = 0; u < 256; u++) { const x = ((u << 24 >> 24) - m) * s; L[u] = plan.half ? half(x) : x; } } for (let j = 0; j < b; j++, p++) o[p] = L[q[from + p] & 255]; } }
  return {net, data: new Uint8Array(out)};
}
