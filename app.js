const $ = id => document.getElementById(id), all$ = q => document.querySelectorAll(q);
const view = $('view'), vg = view.getContext('2d'), stage = $('stage');
const wide = matchMedia('(min-width:900px)');
let S = null, tool = 'erase', model = 'auto', picId = 0, bgi = 0;
let cam = {x: 0, y: 0, z: 1}, mouse = null, drag = null, showOrig = false, busy = false, boxes = [], hot = -1, undo = [], redo = [], sample = null, downloads = null;
const BGS = ['check', '#ff00e6', '#ffffff', '#000000'];
const store = {get(k) { try { return localStorage.getItem('rh-' + k); } catch { return null; } }, set(k, v) { try { v === null ? localStorage.removeItem('rh-' + k) : localStorage.setItem('rh-' + k, v); } catch {} }};

/* ---------- messages ---------- */
let timer;
function say(text, {stay = false, part} = {}) {
  clearTimeout(timer); const el = $('status'), bar = el.querySelector('progress');
  el.hidden = !text; el.firstElementChild.textContent = text || ''; bar.hidden = part === undefined; if (part !== undefined) bar.value = part;
  if (text && !stay) timer = setTimeout(() => el.hidden = true, 5000);
}

/* ---------- cutting (in a worker, on this device) ---------- */
const worker = new Worker(new URL('worker.js?v=9', import.meta.url), {type: 'module'}), waiting = new Map();
let seq = 0;
const TOTAL = {engine: 14.85e6, model: 44.07e6, max: 64.85e6}, WHAT = {max: 'Downloading the strong model, 65 MB, first time only', engine: 'Getting the cutter ready', model: 'Downloading an AI model, 44 MB, first time only'}; let kind = 'art';
worker.onmessage = ({data}) => {
  const w = waiting.get(data.id); if (!w) return;
  if (data.tile) w.tile?.(data);
  if (data.tile) return say(w.what, {stay: true, part: data.tile});
  if (data.preview) { w.preview?.(data.preview); return; }
  if (data.stage) return pace(data.stage === 'cutting' ? 'Taking a closer look' : data.stage === 'looking' ? 'Finding the character' : data.stage === 'details' ? 'Adding small details' : data.stage === 'strong' ? 'Strong model at work' : w.what, data.stage);
  if (data.got) { if (TOTAL[data.label]) say(WHAT[data.label], {stay: true, part: data.got / TOTAL[data.label]}); return; }
  waiting.delete(data.id); data.error ? w.no(new Error(data.error)) : w.ok(data);
};
worker.onerror = e => { for (const w of waiting.values()) w.no(new Error(e.message || 'the cutter could not start')); waiting.clear(); };
// A progress bar that knows how long this device took last time.
let pacer; const began = {};
function pace(text, stage) {
  clearInterval(pacer); const t0 = performance.now(), guess = +store.get('t-' + stage) || {looking: 4e3, cutting: 25e3, details: 3e3, strong: 20e3, studying: 12e3}[stage]; began.stage = stage; began.t = t0;
  const tick = () => say(text, {stay: true, part: 1 - Math.exp(-1.6 * (performance.now() - t0) / guess)}); tick(); pacer = setInterval(tick, 250);
}
function paced() { clearInterval(pacer); if (began.stage) store.set('t-' + began.stage, Math.round(performance.now() - began.t)); began.stage = null; }
const send = async (job, what, area) => { const bmp = await (area ? createImageBitmap(S.src, area.x, area.y, area.w, area.h) : createImageBitmap(S.src)), id = ++seq; return new Promise((ok, no) => { waiting.set(id, {ok, no, what}); worker.postMessage({id, bmp, ...job}, [bmp]); }); };
// Clean edge colors found by the cutter, stored for the whole picture.
function soak(tint, r) { if (!tint) return; S.tint ??= new Uint8Array(S.w * S.h * 4); for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) { const j = (y * r.w + x) * 4; if (!tint[j + 3]) continue; const i = ((r.y + y) * S.w + r.x + x) * 4; for (let k = 0; k < 4; k++) S.tint[i + k] = tint[j + k]; } }

/* ---------- tap a character ---------- */
// Runs quietly after every automatic cut, so a tap answers at once.
let looking = null;
function lookForPeople(core) { const mine = S; S.auto = S.mask.slice(); S.people = null; looking = send({people: {mask: core || S.auto, full: core ? S.auto : null, key: picId}}, '').then(r => { if (S !== mine) return; S.people = r; document.body.dataset.people = r.count; if (r.count > 1 && !busy && !rope && !drag) { setTool('pick'); setPart(false); say(`${r.count} characters found. Tap the one you want.`); } }).catch(() => { if (S === mine) S.people = {count: 0}; }); }
let part = false;
function setPart(p) { part = p; $('whole').setAttribute('aria-pressed', !p); $('piece').setAttribute('aria-pressed', p); setTool(tool); }
// One character's area at full size, with a smooth border where two characters touch.
function shapeOf(ids) {
  const {who, w, h} = S.people, a = new OffscreenCanvas(w, h), d = new ImageData(w, h); for (let i = 0; i < who.length; i++) if (ids.has(who[i])) d.data[i * 4 + 3] = 255; a.getContext('2d').putImageData(d, 0, 0);
  const b = new OffscreenCanvas(S.w, S.h), g = b.getContext('2d', {willReadFrequently: true}); g.imageSmoothingQuality = 'high'; g.filter = `blur(${Math.max(1, S.w / w * .8)}px)`; g.drawImage(a, 0, 0, S.w, S.h); const s = g.getImageData(0, 0, S.w, S.h).data, o = new Uint8Array(S.w * S.h);
  // Along the outside the cut's own edge is used; the blur only matters between two characters.
  const other = new Uint8Array(who.length); for (let i = 0; i < who.length; i++) if (who[i] && !ids.has(who[i])) other[i] = 1; let touch = other.includes(1);
  for (let i = 0; i < o.length; i++) { if (!S.auto[i]) continue; const v = s[i * 4 + 3]; o[i] = !touch ? (v ? S.auto[i] : 0) : Math.min(S.auto[i], Math.max(0, Math.min(255, (v - 90) * 4))); } return o;
}
/* ---------- SAM 3 (test): tap to take, tap a wrong part to take it away ---------- */
let sam = null, samOn = false, samPic = 0, samSeq = 0; const samWait = new Map();
function samSend(msg, move) {
  if (!sam) { sam = new Worker(new URL('sam3.js?v=5', import.meta.url), {type: 'module'});
    sam.onerror = e => { for (const w of samWait.values()) w.no(new Error(e.message || 'it could not start')); samWait.clear(); sam = null; samPic = 0; };
    sam.onmessage = ({data}) => { const w = samWait.get(data.id); if (!w) return; if (data.got) return say(`Downloading SAM 3, ${Math.round(data.of / 1e6)} MB, first time only`, {stay: true, part: data.got / data.of}); if (data.info) { document.body.dataset.sam = JSON.stringify(data.info); return say('Starting SAM 3 on the graphics card', {stay: true}); } if (data.stage) return say('SAM 3 is studying the picture. The first time can take a minute', {stay: true}); samWait.delete(data.id); data.error ? w.no(new Error(data.error)) : w.ok(data); }; }
  return new Promise((ok, no) => { const id = ++samSeq; samWait.set(id, {ok, no}); sam.postMessage({id, ...msg}, move); });
}
async function samStudy() { if (samPic === picId) return; const key = picId, bmp = await createImageBitmap(S.src); await samSend({key, bmp}, [bmp]); samPic = key; }
function samFail(e) { samOn = false; $('sam').checked = false; say('SAM 3 stopped: ' + e.message, {stay: true}); }
$('sam').onchange = async () => { samOn = $('sam').checked; if (rope?.sam) dropRope(); if (!samOn) return say('Taps use the normal model again.'); if (!navigator.gpu) return samFail(new Error('this browser cannot use the graphics card. Try the newest Chrome or Edge on a PC.'));
  if (busy) return; setBusy(true); say('Getting SAM 3 ready', {stay: true}); const t = performance.now(); try { if (S) await samStudy(); else await samSend({}); document.body.dataset.samReady = Math.round(performance.now() - t); setTool('pick'); say('SAM 3 is ready. Tap what you want.'); } catch (e) { samFail(e); } finally { setBusy(false); } };
let taking = false; function setTaking(on) { taking = on; $('plus').setAttribute('aria-pressed', !on); $('minus').setAttribute('aria-pressed', on); }
$('plus').onclick = () => setTaking(false); $('minus').onclick = () => setTaking(true);
async function tapSam(x, y, away) {
  if (busy) return say('Still working, tap again in a moment.', {stay: true}); const mine = S, t = performance.now(), past = rope?.sam ? rope : null, P = [x / S.w, y / S.h], has = o => o.p[Math.floor(P[1] * o.h) * o.w + Math.floor(P[0] * o.w)] > .4; let list = past ? past.list.slice() : [], n = 0;
  if (!past) setTaking(false); if (past && (away || taking) && !list.some(has)) return say('Nothing is selected there.'); navigator.vibrate?.(12); setBusy(true);
  try { await samStudy(); if (S !== mine) return; const sent = () => list.filter(o => o.big).map(({pts, p, w, h}) => ({pts, p, w, h}));
    if (past && (away || taking)) for (const [i, o] of list.entries()) { if (!has(o)) continue; const pts = [...o.pts, [...P, 0]], r = await samSend({points: pts, big: o.big, was: o.p}); list[i] = {...o, pts, p: r.p, score: r.score}; n = r.score; }
    else { const o = {pts: [[...P, 1]], big: !part}, r = await samSend({points: o.pts, big: o.big, others: o.big ? sent() : []}); Object.assign(o, {p: r.p, w: r.w, h: r.h, score: r.score}); n = r.score; if (r.into >= 0) { const old = list.filter(q => q.big)[r.into]; o.pts = [...old.pts, ...o.pts]; list[list.indexOf(old)] = o; } else list.push(o); }
    if (S !== mine) return; const {w, h} = list[0], p = new Float32Array(w * h); for (const o of list) for (let k = 0; k < p.length; k++) if (o.p[k] > p[k]) p[k] = o.p[k];
    const r = await send({snap: {p, w, h, pts: list.flatMap(o => o.pts.filter(t => t[2]))}}, ''); if (S !== mine) return; for (let k = 0; k < r.mask.length; k++) r.mask[k] = Math.min(r.mask[k], S.rgb[k * 4 + 3]);
    rope = {sam: true, tap: true, list, tint: r.tint, past}; showRope(r.mask); document.body.dataset.samTap = JSON.stringify({ms: Math.round(performance.now() - t), score: n, picked: list.length, taps: list.map(o => o.pts.length)}); say('');
  } catch (e) { samFail(e); } finally { setBusy(false); setTool(tool); }
}
async function tapWho(x, y) {
  if (busy) return; if (samOn) return tapSam(x, y); const mine = S; if (!S.people) { say('Looking for characters', {stay: true}); await looking; if (S !== mine) return; say(''); }
  const P = S.people, near = () => { if (!P.who) return 0; const cx = x * P.w / S.w | 0, cy = y * P.h / S.h | 0; for (let r = 0; r < 14; r += 2) for (let a = 0; a < 12; a++) { const X = Math.round(cx + Math.cos(a / 2) * r), Y = Math.round(cy + Math.sin(a / 2) * r), v = X >= 0 && Y >= 0 && X < P.w && Y < P.h && P.who[Y * P.w + X]; if (v) return v; } return 0; };
  const id = near(); navigator.vibrate?.(12);
  if (id) { const ids = new Set(rope?.ids); ids.has(id) ? ids.delete(id) : ids.add(id); if (!ids.size && !rope?.extra) return dropRope(); const extra = rope?.extra; rope = {ids, extra, tap: true}; const m = shapeOf(ids); if (extra) for (let i = 0; i < m.length; i++) if (extra[i] > m[i]) m[i] = extra[i]; showRope(m); return setTool(tool); }
  // The automatic cut missed this one: ask for the biggest thing under the finger.
  setBusy(true); say(S.studied === picId ? 'Finding what you tapped' : 'Studying the picture, once per picture', {stay: true});
  try { const r = await send({pick: {x: x / S.w, y: y / S.h, key: picId, whole: true}}, 'Finding what you tapped'); if (S !== mine) return; S.studied = picId; if (!r.mask) return say('Nothing clear there. Try Lasso, or tap another spot.');
    soak(r.tint, all()); const m = r.mask; if (rope?.mask) for (let i = 0; i < m.length; i++) m[i] = Math.max(m[i], rope.mask[i]); rope = {ids: rope?.ids || new Set(), extra: m.slice(), tap: true}; showRope(m); say('');
  } catch (e) { say('Select failed: ' + e.message, {stay: true}); } finally { paced(); setBusy(false); setTool(tool); }
}
async function pick(x, y) {
  if (busy) return; const mine = S, only = x === undefined; setBusy(true); if (S.studied !== picId) say('Studying the picture, once per picture', {stay: true});
  try {
    const bmp = await createImageBitmap(S.src), id = ++seq, r = await new Promise((ok, no) => { waiting.set(id, {ok, no, what: 'Studying the picture, once per picture'}); worker.postMessage({id, bmp, pick: only ? {only, key: picId} : {x: x / S.w, y: y / S.h, key: picId}}, [bmp]); });
    if (S !== mine) return; S.studied = picId;
    if (only) return say('Tap a part to add it. Tap a kept part to remove it.');
    if (!r.mask) return say('Nothing clear to select there. Try another spot.'); soak(r.tint, all());
    const old = S.mask.slice(), m = S.mask, off = m[Math.floor(y) * S.w + Math.floor(x)] > 128;
    for (let i = 0; i < m.length; i++) if (r.mask[i]) m[i] = off ? Math.min(m[i], 255 - r.mask[i]) : Math.max(m[i], Math.min(r.mask[i], S.rgb[i * 4 + 3]));
    if (off) { // take the part's own glow with it
      const R = Math.max(4, Math.round(Math.max(S.w, S.h) * .02)), W = S.w, H = S.h, g = new OffscreenCanvas(W, H), c = g.getContext('2d', {willReadFrequently: true}), d = new ImageData(W, H);
      for (let i = 0; i < m.length; i++) d.data[i * 4 + 3] = r.mask[i] > 128 ? 255 : 0; c.putImageData(d, 0, 0); const g2 = new OffscreenCanvas(W, H), c2 = g2.getContext('2d', {willReadFrequently: true});
      for (let a = 0; a < 16; a++) for (const k of [.5, 1]) c2.drawImage(g, Math.cos(a * Math.PI / 8) * R * k, Math.sin(a * Math.PI / 8) * R * k);
      const wide = c2.getImageData(0, 0, W, H).data; for (let i = 0; i < m.length; i++) if (wide[i * 4 + 3] > 128 && m[i] < 250) m[i] = 0;
    }
    pushPatch(old, all()); refresh(all()); say(off ? 'Removed. Undo if that was wrong.' : 'Added. Undo if that was wrong.');
  } catch (e) { say('Select failed: ' + e.message, {stay: true}); } finally { paced(); setBusy(false); }
}
// Lasso: draw a rough outline, see what was recognised, adjust, then confirm.
let rope = null;
const askRope = async o => { const bmp = await createImageBitmap(S.src), id = ++seq; return new Promise((ok, no) => { waiting.set(id, {ok, no, what: 'Finding what you outlined'}); worker.postMessage({id, bmp, rope: {...o, key: picId, v: $('snap').value / 100}}, [bmp]); }); };
function dropRope() { if (!rope) return; rope = null; setTool(tool); }
function showRope(mask) {
  rope.mask = mask; const d = new ImageData(S.w, S.h); for (let i = 0; i < mask.length; i++) { d.data[i * 4] = 27; d.data[i * 4 + 1] = 25; d.data[i * 4 + 2] = 47; d.data[i * 4 + 3] = (255 - mask[i]) * .8; }
  rope.veil ??= new OffscreenCanvas(S.w, S.h); rope.veil.getContext('2d').putImageData(d, 0, 0); draw();
}
async function throwRope(pts) {
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y); if (pts.length < 4 || (Math.max(...xs) - Math.min(...xs)) * cam.z < 12 || (Math.max(...ys) - Math.min(...ys)) * cam.z < 12) return say('Draw a loop around the thing you want.');
  const mine = S; setBusy(true); rope = {pts}; say(S.studied === picId ? 'Finding what you outlined' : 'Studying the picture, once per picture', {stay: true}); draw();
  try { const r = await askRope({pts: pts.map(p => [p.x / S.w, p.y / S.h])}); if (S !== mine) return; S.studied = picId;
    if (!r.mask) { rope = null; return say('That outline was too small. Try again.'); }
    showRope(r.mask); say('');
  } catch (e) { rope = null; say('Lasso failed: ' + e.message, {stay: true}); } finally { paced(); setBusy(false); setTool(tool); }
}
let snapping = false, again = false;
$('snap').oninput = async () => { if (!rope?.mask) return; if (snapping) { again = true; return; } snapping = true;
  try { do { again = false; const mine = rope, r = await askRope({}); if (rope === mine && r.mask) showRope(r.mask); } while (again && rope); } catch (e) { say('Lasso failed: ' + e.message); } finally { snapping = false; } };
async function useRope(how) {
  if (!rope?.mask || busy) return; const mine = S; let r = rope.mask;
  if (rope.tint && how !== 'remove') soak(rope.tint, all());
  if (!rope.tap) { setBusy(true); try { const e = await send({polish: r}, ''); if (S !== mine || !rope) return; r = e.mask; if (how !== 'remove') soak(e.tint, all()); } catch {} finally { setBusy(false); } }
  const old = S.mask.slice(), m = S.mask, top = i => Math.min(r[i], S.rgb[i * 4 + 3]);
  for (let i = 0; i < m.length; i++) m[i] = how === 'remove' ? Math.min(m[i], 255 - r[i]) : how === 'add' ? Math.max(m[i], top(i)) : top(i);
  dropRope(); pushPatch(old, all()); refresh(all()); say({only: 'Kept only that.', add: 'Added.', remove: 'Removed.'}[how] + ' Undo if that was wrong.');
}
async function runUp(f, what, tile) {
  // Bleed the character's own colors outward over the old background, so the upscaler has no dark rim to exaggerate.
  let from = S.src;
  if ($('halo').checked) { from = new OffscreenCanvas(S.w, S.h); const g = from.getContext('2d'); g.drawImage(S.cut, 0, 0); g.globalCompositeOperation = 'destination-over';
    for (const r of [1, 2, 3, 5]) for (let k = 0; k < 3; k++) for (let a = 0; a < 8; a++) g.drawImage(S.cut, Math.round(Math.cos(a * Math.PI / 4) * r), Math.round(Math.sin(a * Math.PI / 4) * r)); g.drawImage(S.src, 0, 0); }
  const bmp = await createImageBitmap(from), id = ++seq, mask = S.mask.slice();
  return new Promise((ok, no) => { waiting.set(id, {ok, no, what, tile}); worker.postMessage({id, bmp, up: {mask, kind, f}}, [bmp, mask.buffer]); });
}
async function upscale(f) {
  if (!S || busy) return; dropRope(); const mine = S, t = performance.now(); setBusy(true); say('Getting the upscaler ready', {stay: true});
  try {
    const x = await runUp(f, f === 1 ? 'Cleaning up' : `Upscaling ${f}x. Big pictures can take a few minutes.`, d => { if (S !== mine) return; S.over ??= new OffscreenCanvas(S.w * f, S.h * f); S.over.getContext('2d').putImageData(new ImageData(d.bit, d.w, d.h), d.x, d.y); draw(); }); if (S !== mine) return;
    const src = new OffscreenCanvas(x.w, x.h), rgb = new Uint8ClampedArray(x.rgb.buffer); src.getContext('2d', {willReadFrequently: true}).putImageData(new ImageData(rgb, x.w, x.h), 0, 0);
    // Keep only the version before the first upscale, so memory use stays flat.
    const prev = mine.prev || {src: mine.src, rgb: mine.rgb, mask: mine.mask, tint: mine.tint, w: mine.w, h: mine.h}, orig = mine.orig;
    setPicture(x.w, x.h, src, rgb, x.mask); S.prev = prev; S.orig = orig; refresh(all()); fit();
    document.body.dataset.up = JSON.stringify({sec: Math.round((performance.now() - t) / 1000), w: x.w, h: x.h}); say(`Done: ${x.w} x ${x.h} px. Tap the eye to compare.`);
  } catch (e) { mine.over = null; draw(); say(/memory|alloc|range/i.test(e.message) ? 'This device ran out of memory. Try a smaller step.' : 'Upscaling failed: ' + e.message, {stay: true}); } finally { setBusy(false); }
}
async function runCut(x, y, w, h, fallback, what, preview, use = model) {
  const bmp = await createImageBitmap(S.src, x, y, w, h), id = ++seq;
  // If the phone kills this page mid-cut, the flag survives and the next visit starts in light mode.
  if (!use.startsWith('max')) store.set('trying', '1');
  try { return await new Promise((ok, no) => { waiting.set(id, {ok, no, what, preview}); worker.postMessage({id, bmp, model: use, size: $('light').checked && !use.startsWith('max') ? 768 : 1024, fallback}, [bmp]); }); }
  finally { paced(); store.set('trying', null); }
}
function setBusy(b) { busy = b; for (const id of ['upb', 'trim', 'specks', 'haze', 'save', 'check', 'orig']) $(id).disabled = b || !S; upInfo(); all$('[data-model]').forEach(x => x.disabled = b || !S); syncUndo(); }
function failed(e) {
  if (model.startsWith('max')) { setModel('auto'); return say(/memory|alloc|range|abort/i.test(e.message) ? 'Not enough free memory for the strong model. Close other tabs and try again. Back to Smart for now.' : 'The strong model failed, so it is back to Smart: ' + e.message, {stay: true}); }
  if (!$('light').checked && /memory|alloc|range|abort/i.test(e.message)) { $('light').checked = true; store.set('light', '1'); say('This device ran out of memory. Light mode is now on, so please cut again.', {stay: true}); }
  else say('The cut failed: ' + e.message, {stay: true});
}
async function cutAll() {
  if (!S || busy) return; dropRope();
  const mine = S, t = performance.now(); setBusy(true); say('Cutting', {stay: true});
  try {
    const old = S.mask.slice();
    // Show the quick first result at once, then swap in the careful one.
    const r = await runCut(0, 0, S.w, S.h, true, 'Cutting', p => { if (S !== mine) return; S.mask.set(p); S.tint = null; refresh(all()); document.body.dataset.first = Math.round(performance.now() - t); }); if (S !== mine) return;
    S.tint = r.tint || null; S.mask.set(r.mask); pushPatch(old, all()); refresh(all()); lookForPeople(r.core); if (r.used === 'anime' && model === 'general') setModel('anime');
    const sec = Math.round((performance.now() - t) / 1000); document.body.dataset.cut = JSON.stringify({sec, cover: r.cover, used: r.used});
    say(r.cover < .01 ? 'No character found. Use Lasso and draw around them.' : 'Done. Tap a character to pick just them.');
  } catch (e) { failed(e); } finally { setBusy(false); }
}
async function recut(b) {
  if (busy) return; if (b.w < 16 || b.h < 16) return say('Drag a bigger box.');
  const mine = S; setBusy(true); say('Zooming in on this area', {stay: true});
  try {
    const mx = Math.round(b.w * .35), my = Math.round(b.h * .35), z = clip({x: b.x - mx, y: b.y - my, w: b.w + 2 * mx, h: b.h + 2 * my}), now = new Uint8Array(z.w * z.h); for (let y = 0; y < z.h; y++) now.set(S.mask.subarray((z.y + y) * S.w + z.x, (z.y + y) * S.w + z.x + z.w), y * z.w);
    S.studied = null; const q = await send({zoom: {mask: now, box: {x: b.x - z.x, y: b.y - z.y, w: b.w, h: b.h}, key: 'z' + ++seq}}, 'Zooming in', z); if (S !== mine) return;
    if (!q.mask) return say('Nothing clear in that box, so it was left alone. Try a little more room around it.');
    const r = {mask: new Uint8Array(b.w * b.h)}, tint = q.tint && new Uint8Array(b.w * b.h * 4); for (let y = 0; y < b.h; y++) { const f = (b.y - z.y + y) * z.w + b.x - z.x; r.mask.set(q.mask.subarray(f, f + b.w), y * b.w); tint?.set(q.tint.subarray(f * 4, (f + b.w) * 4), y * b.w * 4); }
    for (let i = 0; i < r.mask.length; i++) r.mask[i] = Math.min(r.mask[i], S.rgb[((b.y + (i / b.w | 0)) * S.w + b.x + i % b.w) * 4 + 3]); soak(tint, b);
    const old = S.mask.slice(), only = $('only').checked; if (only) S.mask.fill(0);
    for (let y = 0; y < b.h; y++) S.mask.set(r.mask.subarray(y * b.w, (y + 1) * b.w), (b.y + y) * S.w + b.x);
    pushPatch(old, only ? all() : b); refresh(only ? all() : b); say('Area re-cut. Undo if it got worse.');
  } catch (e) { failed(e); } finally { setBusy(false); }
}

/* ---------- loading ---------- */
function setPicture(w, h, src, rgb, mask) {
  const cut = new OffscreenCanvas(w, h), marks = new OffscreenCanvas(w, h);
  picId++; S = {w, h, src, orig: src, rgb, mask, cut, cg: cut.getContext('2d'), marks, mg: marks.getContext('2d')};
  undo = []; redo = []; boxes = []; dropRope(); delete document.body.dataset.people; $('dims').textContent = `${w} x ${h} px.`;
}
async function load(blob, name) {
  if (busy) return; let bmp;
  try { bmp = await createImageBitmap(blob); } catch { return say('This file is not a picture this browser can read.', {stay: true}); }
  let w = bmp.width, h = bmp.height; const k = Math.min(1, Math.sqrt(16.7e6 / (w * h))), shrunk = k < 1;
  if (shrunk) { w = Math.floor(w * k); h = Math.floor(h * k); }
  const mk = () => new OffscreenCanvas(w, h), src = mk(), sg = src.getContext('2d', {willReadFrequently: true}); sg.imageSmoothingQuality = 'high'; sg.drawImage(bmp, 0, 0, w, h); bmp.close();
  const rgb = sg.getImageData(0, 0, w, h).data, mask = new Uint8Array(w * h);
  let clear = false; for (let i = 0; i < mask.length; i++) { mask[i] = rgb[i * 4 + 3]; if (mask[i] < 250) clear = true; }
  setPicture(w, h, src, rgb, mask); $('empty').hidden = true; document.body.classList.remove('start'); if (shrunk) $('dims').textContent += ' It was shrunk so phones can handle it.';
  if (name) $('name').value = name.replace(/\.\w+$/, '').replace(/[\s_]+/g, '_').replace(/_?render$/i, '') + '_Render';
  refresh(all()); fit(); setBusy(false);
  if (clear) say('This picture is already transparent, so it was not cut.'); else await cutAll();
}

/* ---------- picture data ---------- */
const all = () => ({x: 0, y: 0, w: S.w, h: S.h});
const clip = r => { const x = Math.max(0, Math.floor(r.x)), y = Math.max(0, Math.floor(r.y)); return {x, y, w: Math.min(S.w, Math.ceil(r.x + r.w)) - x, h: Math.min(S.h, Math.ceil(r.y + r.h)) - y}; };
const edgeR = () => Math.min(6, Math.max(2, Math.round(Math.max(S.w, S.h) / 700)));

// Rebuild the visible cutout inside r. Edge pixels borrow color from the solid character next to them, so no halo of old background.
function refresh(r0) {
  const pad = edgeR(), r = clip({x: r0.x - pad, y: r0.y - pad, w: r0.w + 2 * pad, h: r0.h + 2 * pad});
  if (r.w <= 0 || r.h <= 0) return;
  const {w: W, h: H, rgb, mask} = S, out = new ImageData(r.w, r.h), o = out.data, halo = $('halo').checked, half = $('half').checked;
  const mk = half ? new ImageData(r.w, r.h) : null;
  for (let y = 0, j = 0; y < r.h; y++) for (let x = 0; x < r.w; x++, j += 4) {
    const px = r.x + x, py = r.y + y, i = py * W + px, a = mask[i], k = i * 4;
    if (!a) continue;
    let R = rgb[k], G = rgb[k + 1], B = rgb[k + 2];
    if (halo && S.tint && S.tint[k + 3]) { R = S.tint[k]; G = S.tint[k + 1]; B = S.tint[k + 2]; }
    else if (halo && a < 250) {
      let n = 0, sr = 0, sg = 0, sb = 0;
      for (let v = Math.max(0, py - pad); v <= Math.min(H - 1, py + pad); v++) for (let u = Math.max(0, px - pad); u <= Math.min(W - 1, px + pad); u++) {
        const q = v * W + u; if (mask[q] < 250) continue;
        const c = 1 / (1 + (u - px) ** 2 + (v - py) ** 2); n += c; sr += rgb[q * 4] * c; sg += rgb[q * 4 + 1] * c; sb += rgb[q * 4 + 2] * c;
      }
      if (n) { R = sr / n; G = sg / n; B = sb / n; }
    }
    o[j] = R; o[j + 1] = G; o[j + 2] = B; o[j + 3] = a;
    if (mk && a > 8 && a < 247) { mk.data[j] = 255; mk.data[j + 1] = 30; mk.data[j + 2] = 30; mk.data[j + 3] = 255; }
  }
  S.cg.putImageData(out, r.x, r.y); if (mk) S.mg.putImageData(mk, r.x, r.y);
  draw();
}

function pushPatch(old, r0) {
  const r = clip(r0); if (r.w <= 0 || r.h <= 0) return;
  const d = new Uint8Array(r.w * r.h); let changed = false;
  for (let y = 0; y < r.h; y++) { const q = (r.y + y) * S.w + r.x; d.set(old.subarray(q, q + r.w), y * r.w); if (!changed) for (let x = 0; x < r.w; x++) if (old[q + x] !== S.mask[q + x]) { changed = true; break; } }
  if (!changed) return;
  undo.push({r, d}); redo = [];
  let bytes = 0; for (let i = undo.length - 1; i >= 0; i--) { bytes += undo[i].d.length; if (bytes > 300e6 && i < undo.length - 1) { undo.splice(0, i + 1); break; } }
  syncUndo();
}
function swap(from, to) {
  if (rope?.sam && !busy) { if (from !== undo) return; const b = rope.past; if (b) { rope = b; draw(); setTool(tool); } else dropRope(); return; } // undo one tap
  if (busy || drag) return; if (rope) return dropRope();
  const p = from.pop(); if (!p) return;
  const cur = new Uint8Array(p.d.length), {r} = p;
  for (let y = 0; y < r.h; y++) { const q = (r.y + y) * S.w + r.x; cur.set(S.mask.subarray(q, q + r.w), y * r.w); S.mask.set(p.d.subarray(y * r.w, (y + 1) * r.w), q); }
  to.push({r, d: cur}); refresh(r); syncUndo();
}
function syncUndo() { $('undo').disabled = !undo.length && !rope?.sam; $('redo').disabled = !redo.length; }
function edit(fn) { if (!S || busy) return; dropRope(); const old = S.mask.slice(); const n = fn(old); pushPatch(old, all()); refresh(all()); return n; }

function trim() {
  edit(old => { const {w: W, h: H, mask: m} = S;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if (!old[i]) continue;
      // The picture's own border is not an edge of the character, so it is left alone.
      m[i] = Math.min(old[i], x ? old[i - 1] : 255, x < W - 1 ? old[i + 1] : 255, y ? old[i - W] : 255, y < H - 1 ? old[i + W] : 255); } });
}
// Pushes half-cut areas to fully gone or fully kept, leaving a thin soft edge.
function haze() { edit(old => { const m = S.mask; for (let i = 0; i < m.length; i++) m[i] = Math.max(0, Math.min(255, (old[i] - 128) * 3 + 128)); }); say('Haze cleared. Use Restore if part of the character went with it.'); }
function specks() {
  const n = edit(old => { const {w: W, h: H, mask: m} = S, lab = new Int32Array(m.length), st = new Int32Array(m.length), size = [0];
    for (let s = 0; s < m.length; s++) { if (m[s] < 20 || lab[s]) continue;
      const id = size.length; let top = 0, c = 0; st[top++] = s; lab[s] = id;
      while (top) { const i = st[--top], x = i % W; c++;
        for (const q of [x ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) if (q >= 0 && q < W * H && !lab[q] && m[q] >= 20) { lab[q] = id; st[top++] = q; } }
      size.push(c); }
    const min = size.reduce((a, b) => Math.max(a, b), 0) * .004; let gone = 0;
    for (let i = 1; i < size.length; i++) if (size[i] < min) gone++;
    for (let i = 0; i < m.length; i++) if (m[i] && (!lab[i] || size[lab[i]] < min)) m[i] = 0;
    return gone; });
  if (n !== undefined) say(n ? `Removed ${n} loose ${n === 1 ? 'speck' : 'specks'}.` : 'No loose specks found.');
}
function wand(px, py) {
  const {w: W, h: H, rgb, mask: m} = S; if (px < 0 || py < 0 || px >= W || py >= H) return;
  const s = py * W + px; if (!m[s]) return say('That spot is already empty.');
  const T = +$('tol').value, c = [rgb[s * 4], rgb[s * 4 + 1], rgb[s * 4 + 2]], seen = new Uint8Array(m.length), st = [s]; seen[s] = 1;
  edit(() => { while (st.length) { const i = st.pop(), x = i % W; m[i] = 0;
    for (const q of [x ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) if (q >= 0 && q < W * H && !seen[q] && m[q]) {
      seen[q] = 1; if (Math.max(Math.abs(rgb[q * 4] - c[0]), Math.abs(rgb[q * 4 + 1] - c[1]), Math.abs(rgb[q * 4 + 2] - c[2])) <= T) st.push(q); } } });
}
// Smart edge: the brush only spreads through colors like the ones under its center, so it stops where the color changes.
let sticky = store.get('sticky') !== '0';
function follow(r, ax, ay, bx, by, R) {
  const {w: W, rgb} = S, core = Math.max(1.2, Math.min(R * .22, 9)), out = new Float32Array(r.w * r.h), seeds = [], st = [], L = (bx - ax) ** 2 + (by - ay) ** 2 || 1;
  for (let y = 0, i = 0; y < r.h; y++) for (let x = 0; x < r.w; x++, i++) { const X = r.x + x + .5, Y = r.y + y + .5, t = Math.max(0, Math.min(1, ((X - ax) * (bx - ax) + (Y - ay) * (by - ay)) / L)), d = Math.hypot(X - ax - t * (bx - ax), Y - ay - t * (by - ay)); if (d > core) continue;
    out[i] = 1; st.push(i); const p = ((r.y + y) * W + r.x + x) * 4; if (seeds.length < 8 && seeds.every(s => Math.hypot(rgb[p] - s[0], rgb[p + 1] - s[1], rgb[p + 2] - s[2]) > 24)) seeds.push([rgb[p], rgb[p + 1], rgb[p + 2]]); }
  while (st.length) { const i = st.pop(), x = i % r.w, y = i / r.w | 0; for (const j of [x ? i - 1 : -1, x < r.w - 1 ? i + 1 : -1, y ? i - r.w : -1, y < r.h - 1 ? i + r.w : -1]) { if (j < 0 || out[j]) continue; const p = ((r.y + (j / r.w | 0)) * W + r.x + j % r.w) * 4; let d = 1e9; for (const s of seeds) d = Math.min(d, Math.hypot(rgb[p] - s[0], rgb[p + 1] - s[1], rgb[p + 2] - s[2])); const v = Math.max(0, Math.min(1, (34 - d) / 12)); if (v > 0) { out[j] = v; if (v > .4) st.push(j); } } }
  return out;
}
function dab(ax, ay, bx, by) {
  const R = brush() / 2, {w: W, mask: m} = S, r = clip({x: Math.min(ax, bx) - R - 1, y: Math.min(ay, by) - R - 1, w: Math.abs(ax - bx) + 2 * R + 2, h: Math.abs(ay - by) + 2 * R + 2});
  if (r.w <= 0 || r.h <= 0) return;
  const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy || 1, keep = tool === 'keep', near = sticky && R > 3 ? follow(r, ax, ay, bx, by, R) : null;
  for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) {
    const X = x + .5, Y = y + .5, t = Math.max(0, Math.min(1, ((X - ax) * dx + (Y - ay) * dy) / L)), d = Math.hypot(X - ax - t * dx, Y - ay - t * dy);
    let c = Math.max(0, Math.min(1, R - d + .5)); if (c && near) c *= near[(y - r.y) * r.w + x - r.x]; if (!c) continue;
    const i = y * W + x; if (keep && S.tint) S.tint[i * 4 + 3] = 0; m[i] = keep ? Math.max(m[i], c * S.rgb[i * 4 + 3]) : Math.min(m[i], 255 * (1 - c));
  }
  const a = drag.area; if (!a) drag.area = {...r}; else { const x2 = Math.max(a.x + a.w, r.x + r.w), y2 = Math.max(a.y + a.h, r.y + r.h); a.x = Math.min(a.x, r.x); a.y = Math.min(a.y, r.y); a.w = x2 - a.x; a.h = y2 - a.y; }
  refresh(r);
}

/* ---------- drawing ---------- */
const checker = (() => { const c = new OffscreenCanvas(20, 20), g = c.getContext('2d'); g.fillStyle = '#d8d8e2'; g.fillRect(0, 0, 20, 20); g.fillStyle = '#fff'; g.fillRect(0, 0, 10, 10); g.fillRect(10, 10, 10, 10); return vg.createPattern(c, 'repeat'); })();
const brush = () => $('size').value / cam.z; // same size under the finger at any zoom
let queued = false;
function draw() { if (!queued) { queued = true; requestAnimationFrame(paint); } }
function scene(X, Y, z) {
  const b = BGS[bgi]; vg.fillStyle = b === 'check' ? checker : b; vg.fillRect(X, Y, S.w * z, S.h * z);
  vg.save(); vg.translate(X, Y); vg.scale(z, z); vg.imageSmoothingEnabled = z < 4; vg.imageSmoothingQuality = 'high';
  showOrig ? vg.drawImage(S.orig, 0, 0, S.w, S.h) : vg.drawImage(S.cut, 0, 0); if (S.over && !showOrig) vg.drawImage(S.over, 0, 0, S.w, S.h); // finished tiles, shown as they arrive
  if ($('half').checked && !showOrig) vg.drawImage(S.marks, 0, 0);
  const line = (fn, col = '#fff') => { for (const [w, c] of [[4, '#000'], [2, col]]) { vg.lineWidth = w * devicePixelRatio / z; vg.strokeStyle = c; vg.beginPath(); fn(); vg.stroke(); } };
  boxes.forEach((b, i) => line(() => vg.rect(b.x, b.y, b.w, b.h), i === hot ? '#fff' : '#ffb347'));
  if (rope?.veil) { vg.drawImage(S.src, 0, 0); vg.drawImage(rope.veil, 0, 0); }
  const loop = drag?.kind === 'rope' ? drag.pts : rope?.pts; if (loop) { if (rope?.mask) vg.setLineDash([7 * devicePixelRatio / z, 6 * devicePixelRatio / z]); line(() => { loop.forEach((p, i) => i ? vg.lineTo(p.x, p.y) : vg.moveTo(p.x, p.y)); if (!drag) vg.closePath(); }, '#ffd45c'); vg.setLineDash([]); }
  if (rope?.sam) for (const o of rope.list) for (const [x, y, l] of o.pts) { const r = 6 * devicePixelRatio / z; vg.beginPath(); vg.arc(x * S.w, y * S.h, r, 0, 7); vg.fillStyle = l ? '#2fd07a' : '#ff5a6e'; vg.fill(); vg.lineWidth = r / 3; vg.strokeStyle = '#fff'; vg.stroke(); }
  if (drag?.kind === 'box') { const b = boxOf(drag); line(() => vg.rect(b.x, b.y, b.w, b.h), '#7fe0cf'); }
  if (mouse && (tool === 'erase' || tool === 'keep')) line(() => vg.arc(mouse.x, mouse.y, brush() / 2, 0, 7), tool === 'keep' ? '#7fe0cf' : '#fff');
  vg.restore();
}
function paint() {
  queued = false; const d = devicePixelRatio, cw = Math.round(stage.clientWidth * d), ch = Math.round(stage.clientHeight * d);
  if (view.width !== cw || view.height !== ch) { view.width = cw; view.height = ch; }
  vg.clearRect(0, 0, cw, ch); if (!S) return; scene(cam.x * d, cam.y * d, cam.z * d);
  // Show the brush size while its slider moves.
  if (ring) for (const [w, c] of [[4, '#000'], [2, '#fff']]) { vg.lineWidth = w * d; vg.strokeStyle = c; vg.beginPath(); vg.arc(cw / 2, ch / 2, $('size').value / 2 * d, 0, 7); vg.stroke(); }
  // Magnifier in the far corner, so a finger never hides the spot being painted.
  if (drag?.kind === 'brush' && drag.touch && mouse) {
    const L = 124 * d, m = 10 * d, left = mouse.x * cam.z + cam.x > stage.clientWidth / 2, X = left ? m : cw - L - m, z = cam.z * d * 1.7;
    vg.save(); vg.beginPath(); vg.roundRect(X, m, L, L, 14 * d); vg.fillStyle = '#26292a'; vg.fill(); vg.lineWidth = 4 * d; vg.strokeStyle = '#fff'; vg.stroke(); vg.clip(); scene(X + L / 2 - mouse.x * z, m + L / 2 - mouse.y * z, z); vg.restore();
  }
}
let fitted = true;
function fit() { if (!S) return; fitted = true; const W = stage.clientWidth, H = stage.clientHeight; cam.z = Math.min((W - 20) / S.w, (H - 20) / S.h, 3); cam.x = (W - S.w * cam.z) / 2; cam.y = (H - S.h * cam.z) / 2; draw(); }
function focusOn(b) { fitted = false; const W = stage.clientWidth, H = stage.clientHeight; cam.z = Math.min(W / b.w / 1.6, H / b.h / 1.6, 8); cam.x = W / 2 - (b.x + b.w / 2) * cam.z; cam.y = H / 2 - (b.y + b.h / 2) * cam.z; draw(); }
const at = e => { const r = view.getBoundingClientRect(); return {x: (e.clientX - r.left - cam.x) / cam.z, y: (e.clientY - r.top - cam.y) / cam.z}; };
const boxOf = d => clip({x: Math.min(d.a.x, d.b.x), y: Math.min(d.a.y, d.b.y), w: Math.abs(d.a.x - d.b.x), h: Math.abs(d.a.y - d.b.y)});

/* ---------- touch and mouse ---------- */
const fingers = new Map(); let pinch = null;
const pair = () => { const [a, b] = [...fingers.values()], r = view.getBoundingClientRect(); return {x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top, d: Math.hypot(a.x - b.x, a.y - b.y) || 1}; };
view.addEventListener('pointerdown', e => {
  if (!S) return; view.setPointerCapture(e.pointerId); fingers.set(e.pointerId, {x: e.clientX, y: e.clientY});
  if (fingers.size === 2) {
    // A second finger means zoom: take back whatever the first finger just started.
    if (drag?.kind === 'brush') { S.mask.set(drag.old); if (drag.area) refresh(drag.area); }
    drag = null; mouse = null; const p = pair(); pinch = {...p, cam: {...cam}}; return draw();
  }
  if (fingers.size > 2 || pinch) return;
  const p = at(e), touch = e.pointerType !== 'mouse'; mouse = p;
  if (tool === 'pan' || e.button === 1) { e.preventDefault(); drag = {kind: 'pan', sx: e.clientX - cam.x, sy: e.clientY - cam.y}; }
  else if ((busy && !(samOn && tool === 'pick')) || e.button && !(e.button === 2 && samOn && tool === 'pick')) return;
  else if (tool === 'recut') drag = {kind: 'box', a: p, b: p};
  else if (tool === 'lasso') { rope = null; setTool(tool); drag = {kind: 'rope', pts: [p]}; }
  else if (tool === 'wand' || tool === 'pick') drag = {kind: 'tap', p};
  else { drag = {kind: 'brush', last: p, old: S.mask.slice(), touch}; dab(p.x, p.y, p.x, p.y); }
});
view.addEventListener('pointermove', e => {
  if (!S) return; if (fingers.has(e.pointerId)) fingers.set(e.pointerId, {x: e.clientX, y: e.clientY});
  if (pinch) { if (fingers.size < 2) return; fitted = false; const p = pair(), c = pinch.cam, z = Math.max(.02, Math.min(32, c.z * p.d / pinch.d)); cam = {z, x: p.x - (pinch.x - c.x) / c.z * z, y: p.y - (pinch.y - c.y) / c.z * z}; return draw(); }
  mouse = at(e);
  if (drag?.kind === 'pan') { fitted = false; cam.x = e.clientX - drag.sx; cam.y = e.clientY - drag.sy; }
  else if (drag?.kind === 'box') drag.b = mouse;
  else if (drag?.kind === 'rope') { const l = drag.pts.at(-1); if (Math.hypot(l.x - mouse.x, l.y - mouse.y) * cam.z > 3) drag.pts.push(mouse); }
  else if (drag?.kind === 'brush') { dab(drag.last.x, drag.last.y, mouse.x, mouse.y); drag.last = mouse; }
  draw();
});
const end = e => {
  fingers.delete(e.pointerId); if (pinch) { if (!fingers.size) pinch = null; return; }
  const d = drag; drag = null; if (e.pointerType !== 'mouse') mouse = null;
  if (d?.kind === 'brush' && d.area) pushPatch(d.old, d.area); if (e.type === 'pointerup') { if (d?.kind === 'box') recut(boxOf(d)); if (d?.kind === 'rope') throwRope(d.pts); if (d?.kind === 'tap' && tool === 'wand') wand(Math.floor(d.p.x), Math.floor(d.p.y)); else if (d?.kind === 'tap' && d.p.x >= 0 && d.p.y >= 0 && d.p.x < S.w && d.p.y < S.h) (samOn ? tapSam : part ? pick : tapWho)(d.p.x, d.p.y, samOn && e.button === 2); } draw();
};
view.addEventListener('contextmenu', e => { if (samOn && tool === 'pick') e.preventDefault(); });
view.addEventListener('pointerup', end); view.addEventListener('pointercancel', end);
view.addEventListener('pointerleave', () => { if (!drag) { mouse = null; draw(); } });
view.addEventListener('wheel', e => { e.preventDefault(); if (!S) return; fitted = false; const p = at(e), z = Math.max(.02, Math.min(32, cam.z * Math.exp(-e.deltaY * .0015))); cam.x += p.x * (cam.z - z); cam.y += p.y * (cam.z - z); cam.z = z; draw(); }, {passive: false});

/* ---------- controls ---------- */
const NAMES = {pick: 'Select', lasso: 'Lasso', wand: 'Wand', recut: 'Box cut', erase: 'Eraser', keep: 'Restore', pan: 'Move'};
const HELP = {
  pick: 'Tap a character to pick just them.',
  piece: 'Tap a gadget, arm or patch to add it, or to remove it.',
  lasso: 'Draw a rough loop around something. It finds the edges for you.',
  wand: 'Tap a leftover patch to delete that color where it touches.',
  recut: 'Drag a box. The AI cuts that area again, up close.',
  erase: 'Paint over anything to make it transparent.',
  keep: 'Paint to bring the original picture back.',
  pan: 'Drag to move. Two fingers zoom with any tool.'};
function setTool(t) {
  if (t !== tool) rope = null; tool = t; const asked = !!rope?.mask;
  all$('[data-tool]').forEach(b => b.setAttribute('aria-pressed', b.dataset.tool === t)); $('help').textContent = HELP[t === 'pick' && part ? 'piece' : t]; $('toolName').textContent = NAMES[t];
  $('about').hidden = asked && !wide.matches; if (asked) $('help').textContent = rope.sam ? 'Tap a part that is missing to add it. Right-click a wrong part to take it away. Undo takes back one tap.' : rope.tap ? 'Tap others to add them, then choose what to do.' : 'Slide to adjust the edge, then choose what to do with it.'; $('snapRow').hidden = asked && !!rope.tap; $('tapInfo').hidden = !(asked && rope.tap && !rope.sam); $('samRow').hidden = !(asked && rope.sam); syncUndo(); $('pickRow').hidden = t !== 'pick' || asked; $('ropeRow').hidden = !asked; $('sizeRow').hidden = t !== 'erase' && t !== 'keep'; $('tolRow').hidden = t !== 'wand'; $('onlyRow').hidden = t !== 'recut'; draw();
}
all$('[data-rope]').forEach(b => b.onclick = () => b.dataset.rope === 'cancel' ? dropRope() : useRope(b.dataset.rope));
$('guide').onclick = () => $('tour').showModal();
function setModel(m) { model = m; all$('[data-model]').forEach(b => b.setAttribute('aria-pressed', b.dataset.model === m)); }
all$('[data-tool]').forEach(b => b.onclick = () => { setTool(b.dataset.tool); if (tool === 'pick' && part && !samOn && S && !busy && S.studied !== picId) pick(); });
$('whole').onclick = () => setPart(false); $('piece').onclick = () => { setPart(true); if (!samOn && S && !busy && S.studied !== picId) pick(); };
$('stick').onclick = () => { sticky = !sticky; store.set('sticky', sticky ? null : '0'); $('stick').setAttribute('aria-pressed', sticky); }; $('stick').setAttribute('aria-pressed', sticky);
all$('[data-model]').forEach(b => b.onclick = () => { setModel(b.dataset.model); $('sheet').close(); cutAll(); });
all$('[data-close]').forEach(b => b.onclick = () => b.closest('dialog').close());
all$('dialog').forEach(d => d.addEventListener('click', e => { if (e.target === d) d.close(); }));
$('more').onclick = () => $('sheet').showModal();
function upInfo() { all$('[data-f]').forEach(b => { const f = +b.dataset.f, big = !!S && S.w * S.h * f * f > 16.7e6; b.disabled = busy || !S || big; b.lastElementChild.textContent = !S ? '' : big ? 'Too large' : `${S.w * f} x ${S.h * f} px`; }); $('unup').hidden = !S?.prev; $('unup').disabled = busy; }
$('upb').onclick = () => { upInfo(); $('ups').showModal(); };
// Phones get sheets; on a PC the same controls are docked at the side.
function place() { const w = wide.matches; all$('dialog[open]').forEach(d => d.close()); $('upslot').append(...(w ? [$('upBody')] : [])); if (!w) $('ups').append($('upBody')); w ? stage.insertBefore($('looks'), $('empty')) : $('more').before($('looks'));
  if (w) $('side').append($('opts'), $('panel')); else { document.querySelector('footer').prepend($('opts')); $('sheet').append($('panel')); } }
wide.addEventListener('change', place); place();
all$('input[type=range]').forEach(r => { const f = () => r.style.setProperty('--p', (r.value - r.min) / (r.max - r.min) * 100 + '%'); r.addEventListener('input', f); f(); });
// The start picture: drag across it to see a cut.
$('hero').onpointermove = e => { const r = $('hero').getBoundingClientRect(), x = Math.max(0, Math.min(360, (e.clientX - r.left) / r.width * 360)); $('cl').setAttribute('width', x); $('cr').setAttribute('x', x); $('cr').setAttribute('width', 360 - x); $('grip').setAttribute('transform', `translate(${x})`); };
all$('[data-f]').forEach(b => b.onclick = () => { $('ups').close(); upscale(+b.dataset.f); });
all$('[data-kind]').forEach(b => b.onclick = () => { kind = b.dataset.kind; all$('[data-kind]').forEach(x => x.setAttribute('aria-pressed', x === b)); });
$('unup').onclick = () => { const p = S.prev, o = S.orig; $('ups').close(); setPicture(p.w, p.h, p.src, p.rgb, p.mask); S.orig = o; S.tint = p.tint; refresh(all()); fit(); syncUndo(); say(`Back to ${p.w} x ${p.h} px.`); };
$('undo').onclick = () => swap(undo, redo); $('redo').onclick = () => swap(redo, undo);
for (const [id, fn] of [['trim', trim], ['specks', specks], ['haze', haze]]) $(id).onclick = () => { $('sheet').close(); fn(); };
const showBg = () => $('bgb').style.setProperty('--c', BGS[bgi] === 'check' ? 'repeating-conic-gradient(#999 0 25%,#fff 0 50%) 0 0/12px 12px' : BGS[bgi]);
$('bgb').onclick = () => { bgi = (bgi + 1) % BGS.length; showBg(); draw(); };
$('orig').onclick = () => { showOrig = !showOrig; $('orig').setAttribute('aria-pressed', showOrig); draw(); };
let ring = 0, ringEnd; $('size').oninput = () => { mouse = null; ring = 1; clearTimeout(ringEnd); ringEnd = setTimeout(() => { ring = 0; draw(); }, 700); draw(); };
$('halo').onchange = () => S && refresh(all()); $('half').onchange = () => { if (!S) return; S.mg.clearRect(0, 0, S.w, S.h); refresh(all()); };
$('light').onchange = () => store.set('light', $('light').checked ? '1' : null);
$('open').onclick = $('open2').onclick = () => $('file').click();
$('file').onchange = e => { const f = e.target.files[0]; if (f) load(f, f.name); e.target.value = ''; };
addEventListener('dragover', e => e.preventDefault()); addEventListener('drop', e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) load(f, f.name); });
addEventListener('paste', e => { const f = [...e.clipboardData.files].find(f => f.type.startsWith('image/')); if (f) { e.preventDefault(); load(f); } });
addEventListener('keydown', e => { if (e.target.matches('textarea,#name') || document.querySelector('dialog[open]')) return; const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); e.shiftKey ? swap(redo, undo) : swap(undo, redo); } else if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); swap(redo, undo); }
  else if (rope && k === 'escape') dropRope(); else if (rope?.mask && k === 'enter' && !e.target.matches('button')) useRope('only');
  else if (!e.ctrlKey && !e.metaKey) { const t = {s: 'pick', l: 'lasso', w: 'wand', b: 'recut', e: 'erase', r: 'keep', v: 'pan'}[k]; if (t) setTool(t); else if (k === '0') fit(); } });
let was = 0; new ResizeObserver(() => { const w = stage.clientWidth; (w !== was || fitted) && !drag ? fit() : draw(); was = w; }).observe(stage);

/* ---------- saving ---------- */
async function png() {
  let c = S.cut;
  if ($('crop').checked) {
    let x0 = S.w, y0 = S.h, x1 = -1, y1 = -1;
    for (let y = 0, i = 0; y < S.h; y++) for (let x = 0; x < S.w; x++, i++) if (S.mask[i] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; y1 = y; }
    if (x1 >= 0) { c = new OffscreenCanvas(x1 - x0 + 1, y1 - y0 + 1); c.getContext('2d').drawImage(S.cut, -x0, -y0); }
  }
  // Fandom refuses files that are too heavy, so step the size down until it fits.
  const pack = k => { if (k === 1) return c.convertToBlob({type: 'image/png'}); const o = new OffscreenCanvas(Math.round(c.width * k), Math.round(c.height * k)), g = o.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(c, 0, 0, o.width, o.height); return o.convertToBlob({type: 'image/png'}); };
  const cap = $('cap').checked; let k = cap ? Math.min(1, 5000 / Math.max(c.width, c.height)) : 1, b = await pack(k);
  for (let i = 0; cap && b.size > 8e6 && i < 6; i++) { k *= Math.min(.95, Math.sqrt(7.8e6 / b.size)); b = await pack(k); }
  b.note = `${Math.round(c.width * k)} x ${Math.round(c.height * k)} px, ${b.size < 1e6 ? Math.round(b.size / 1e3) + ' KB' : (b.size / 1e6).toFixed(1) + ' MB'}`; return b;
}
let shotUrl;
$('save').onclick = async () => {
  if (rope) return say('Finish the Lasso first: choose Keep only, Add, Remove or Cancel.');
  const data = await png(), filename = ($('name').value.trim().replace(/[\\/:*?"<>|#[\]{}]+/g, '').replace(/\s+/g, '_').replace(/\.png$/i, '') || 'Render') + '.png';
  if (downloads) { try { await downloads.save({filename, data}); return say(`Saved ${filename}, ${data.note}`); } catch {} }
  URL.revokeObjectURL(shotUrl); shotUrl = URL.createObjectURL(data);
  const a = document.createElement('a'); a.href = shotUrl; a.download = filename; a.click(); say(`Saved ${filename}, ${data.note}`);
  $('shot').src = shotUrl; if (matchMedia('(pointer:coarse)').matches) { await $('shot').decode().catch(() => {}); $('saved').showModal(); }
};

/* ---------- optional AI check, on the viewer's own Claude ---------- */
function small(c, fill) {
  const k = Math.min(1, 1400 / Math.max(S.w, S.h)), o = new OffscreenCanvas(Math.max(1, Math.round(S.w * k)), Math.max(1, Math.round(S.h * k))), g = o.getContext('2d');
  g.imageSmoothingQuality = 'high'; g.fillStyle = fill; g.fillRect(0, 0, o.width, o.height); g.drawImage(c, 0, 0, o.width, o.height); return o.convertToBlob({type: 'image/jpeg', quality: .9});
}
$('check').onclick = async () => {
  const mine = S; $('sheet').close(); setBusy(true); boxes = []; hot = -1; say('Claude is comparing it with the original', {stay: true});
  try {
    const x = await sample.json(`You check character cutouts for a wiki. The first image is the original. The second is the cutout on flat magenta, where magenta means transparent. The person asked for: "${$('ask').value.trim() || 'Standard render: only the character, no background'}". Compare them. Look at gaps between arm and torso, fingers, legs, hair, cape and weapon. Kinds: "leftover" is background that should be gone, "missing" is part of the character wrongly removed, "source" is a fault in the original such as cut-off feet, blur or text over the character. Report only faults you can really see, most serious first, at most 8. An empty list is a fine answer. Reply with only this JSON: {"summary":"one short plain sentence","issues":[{"kind":"leftover|missing|source","note":"under 12 words","box":[left,top,right,bottom]}]} with box values from 0 to 1000 of the image width and height.`,
      {images: [await small(S.orig, '#fff'), await small(S.cut, '#ff00e6')], modelTier: 'default', cache: false});
    if (S !== mine) return;
    boxes = (Array.isArray(x?.issues) ? x.issues : []).filter(i => i?.box?.length === 4).map(i => ({...clip({x: i.box[0] / 1000 * S.w, y: i.box[1] / 1000 * S.h, w: (i.box[2] - i.box[0]) / 1000 * S.w, h: (i.box[3] - i.box[1]) / 1000 * S.h}), kind: i.kind, note: i.note})).filter(b => b.w > 0 && b.h > 0);
    $('sum').textContent = x?.summary || ''; $('issues').replaceChildren(...boxes.map((b, i) => { const t = document.createElement('button'); t.textContent = ({leftover: 'Leftover: ', missing: 'Missing: ', source: 'Original picture: '}[b.kind] || '') + b.note;
      t.onclick = () => { hot = i; $('report').close(); focusOn(b); if (b.kind !== 'source') setTool(b.kind === 'missing' ? 'keep' : 'erase'); }; return t; }));
    say(''); $('report').showModal(); draw();
  } catch (e) { say(e?.code === 'rate_limited' ? 'Your Claude limit is reached for now. Try the check later.' : 'The AI check did not run. ' + (e?.message || ''), {stay: true}); if (e?.code === 'not_granted') $('ai').hidden = true; }
  finally { setBusy(false); }
};

/* ---------- start ---------- */
$('light').checked = store.get('light') === '1';
if (store.get('trying')) { store.set('trying', null); store.set('light', '1'); $('light').checked = true; say('The last cut did not finish, so light mode is on. You can turn it off under More.', {stay: true}); }
setModel('auto'); setTool('pick'); showBg(); document.body.dataset.ready = '1';
globalThis.claude?.use?.('downloads').then(d => downloads = d, () => {});
globalThis.claude?.use?.('sample').then(async s => { if (s && (await s.limits()).images) { sample = s; $('ai').hidden = false; } }).catch(() => {});
