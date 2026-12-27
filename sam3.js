// Test module: Meta's SAM 3 on the graphics card. Nothing here loads until the switch is turned on.
// The model is fetched from Hugging Face by the visitor's own browser and kept there.
const LIB = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2', MODEL = 'onnx-community/sam3-tracker-ONNX';
let T, model, processor, pic = null, loading = null;
async function load(id) {
  if (model) return; if (loading) return loading;
  return loading = (async () => {
    const gpu = await navigator.gpu?.requestAdapter({powerPreference: 'high-performance'}); if (!gpu) throw new Error('This browser cannot reach a graphics card. Try the newest Chrome or Edge.');
    const half = gpu.features.has('shader-f16'); T = await import(LIB); const seen = {}; let last = 0;
    const progress_callback = p => { if (p.status !== 'progress' || !p.total) return; seen[p.file] = [p.loaded, p.total]; const now = Date.now(); if (now - last < 150) return; last = now; let a = 0, b = 0; for (const [x, y] of Object.values(seen)) { a += x; b += y; } if (b > 5e6) postMessage({id, got: a, of: b}); };
    processor = await T.AutoProcessor.from_pretrained(MODEL, {progress_callback});
    model = await T.Sam3TrackerModel.from_pretrained(MODEL, {device: 'webgpu', dtype: {vision_encoder: half ? 'q4f16' : 'q4', prompt_encoder_mask_decoder: 'fp32'}, progress_callback});
    postMessage({id, info: {half, gpu: gpu.info?.description || gpu.info?.vendor || ''}});
  })().catch(e => { loading = null; model = null; throw e; });
}
async function look(id, key, bmp) {
  if (pic?.key === key) return; const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0); const d = g.getImageData(0, 0, c.width, c.height);
  postMessage({id, stage: 'look'}); const image = new T.RawImage(d.data, c.width, c.height, 4).rgb(), inputs = await processor(image); if (pic) for (const t of Object.values(pic.emb)) t.dispose?.();
  pic = {key, w: c.width, h: c.height, size: inputs.reshaped_input_sizes[0], emb: await model.get_image_embeddings(inputs)};
}
async function run(points, box) { // points: [x, y, 1 = this, 0 = not this], everything in 0..1
  const [sh, sw] = pic.size, n = points.length, f = a => new Float32Array(a), inputs = {...pic.emb, input_points: new T.Tensor('float32', f(points.flatMap(([x, y]) => [x * sw, y * sh])), [1, 1, n, 2]), input_labels: new T.Tensor('int64', BigInt64Array.from(points, p => BigInt(p[2])), [1, 1, n])};
  if (box) inputs.input_boxes = new T.Tensor('float32', f([box[0] * sw, box[1] * sh, box[2] * sw, box[3] * sh]), [1, 1, 4]);
  const o = await model(inputs), m = o.pred_masks, [h, w] = m.dims.slice(-2); return {q: [...o.iou_scores.data], all: m.data, w, h, at(k) { return this.all.subarray(k * w * h, (k + 1) * w * h); }};
}
function boxOf(m, w, h) { // around the bulk of it, so a few stray dots do not stretch the box
  const X = new Uint32Array(w), Y = new Uint32Array(h); let n = 0; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (m[y * w + x] > 0) { X[x]++; Y[y]++; n++; } if (!n) return null;
  const cut = (A, f) => { let s = 0, i = 0; while (i < A.length && (s += A[i]) < n * f) i++; return i; }; return [cut(X, .003) / w, cut(Y, .003) / h, Math.min(1, (cut(X, .997) + 1) / w), Math.min(1, (cut(Y, .997) + 1) / h)];
}
const same = (a, b) => { let i = 0, u = 0; for (let k = 0; k < a.length; k++) { const x = a[k] > 0, y = b[k] > 0; if (x && y) i++; if (x || y) u++; } return u ? i / u : 0; };
const pack = (r, k, q) => { const m = r.at(k), p = new Float32Array(m.length); for (let i = 0; i < p.length; i++) p[i] = 1 / (1 + Math.exp(-m[i])); return {p, w: r.w, h: r.h, score: q}; };
const surest = r => pack(r, r.q.indexOf(Math.max(...r.q)), Math.max(...r.q));
// SAM answers a tap three ways: a part, the whole, something between. Its second answer is the whole person even when it is unsure,
// and asking again with a box around that answer clears the haze, as long as both agree.
async function whole(points) {
  const a = await run(points), box = boxOf(a.at(1), a.w, a.h); if (!box) return {...surest(a), a}; const b = await run(points, box), k = b.q[2] >= b.q[1] - .05 ? 2 : 1;
  return same(a.at(1), b.at(k)) > .7 && b.q[k] > .55 ? {...pack(b, k, b.q[k]), a} : {...pack(a, 1, Math.min(b.q[k], .55)), a};
}
async function ask(points, big, others) {
  if (!big) return {...surest(await run(points)), into: -1};
  const n = await whole(points); let best = null; if (points.length === 1) for (const [i, o] of (others || []).entries()) { // more of someone already picked, or someone new?
    const inN = o.pts.some(([x, y, l]) => l && n.p[Math.min(n.h - 1, Math.floor(y * n.h)) * n.w + Math.min(n.w - 1, Math.floor(x * n.w))] > .5), m = await whole([...o.pts, ...points]); let both = 0, old = 0; for (let k = 0; k < m.p.length; k++) if (o.p[k] > .5) { old++; if (m.p[k] > .5) both++; }
    if ((inN || m.score > n.score && both > .9 * old) && (!best || m.score > best.score)) best = {...m, into: i};
  }
  let size = 0; for (const v of n.p) if (v > .5) size++; const r = best || (n.score < .4 || size < .003 * n.p.length ? {...surest(n.a), into: -1} : {...n, into: -1}); delete r.a; return r;
}
onmessage = async ({data: {id, key, bmp, points, big, others}}) => {
  try { await load(id); if (bmp) await look(id, key, bmp); if (!points) return postMessage({id, ok: true}); const r = await ask(points, big, others); postMessage({id, ...r}, [r.p.buffer]); } catch (e) { postMessage({id, error: String(e?.message || e)}); } finally { bmp?.close(); }
};
