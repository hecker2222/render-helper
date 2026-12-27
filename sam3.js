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
async function ask(points, big) { // points: [x, y, 1 = this, 0 = not this], in 0..1
  const [sh, sw] = pic.size, n = points.length, xy = new Float32Array(points.flatMap(([x, y]) => [x * sw, y * sh])), o = await model({...pic.emb, input_points: new T.Tensor('float32', xy, [1, 1, n, 2]), input_labels: new T.Tensor('int64', BigInt64Array.from(points, p => BigInt(p[2])), [1, 1, n])});
  const m = o.pred_masks, q = [...o.iou_scores.data], [H, W] = m.dims.slice(-2), N = H * W, all = m.data, area = q.map((_, k) => { let a = 0; for (let i = k * N; i < (k + 1) * N; i++) if (all[i] > 0) a++; return a / N; });
  // One tap can mean a sleeve or the whole person. For a character take the largest believable answer, otherwise the most certain one.
  const top = Math.max(...q); let k = q.indexOf(top); if (big && n === 1) q.forEach((s, i) => { if (s > .6 * top && area[i] < .8 && area[i] > area[k]) k = i; });
  // Undo the padding, if the model was given a padded square.
  const side = Math.max(sh, sw), w = Math.round(W * sw / side), h = Math.round(H * sh / side), p = new Float32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) p[y * w + x] = 1 / (1 + Math.exp(-all[k * N + y * W + x])); return {p, w, h, score: q[k], area};
}
onmessage = async ({data: {id, key, bmp, points, big}}) => {
  try { await load(id); if (bmp) await look(id, key, bmp); if (!points) return postMessage({id, ok: true}); const r = await ask(points, big); postMessage({id, ...r}, [r.p.buffer]); } catch (e) { postMessage({id, error: String(e?.message || e)}); } finally { bmp?.close(); }
};
