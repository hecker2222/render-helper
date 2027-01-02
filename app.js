const $ = id => document.getElementById(id), all$ = q => document.querySelectorAll(q);
const view = $('view'), vg = view.getContext('2d'), stage = $('stage');
const wide = matchMedia('(min-width:900px)');
let S = null, tool = 'pan', model = 'auto', picId = 0, bgi = 0;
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
const worker = new Worker(new URL('worker.js?v=15', import.meta.url), {type: 'module'}), waiting = new Map();
let seq = 0;
const TOTAL = {engine: 14.85e6, engineg: 28.75e6, model: 44.07e6, max: 64.85e6, sam: 13.92e6, toon: 492.4e6}, WHAT = {engineg: 'Getting the cutter ready', sam: 'Getting the cutter ready', toon: 'Downloading ToonOut, 492 MB, first time only', max: 'Downloading the strong model, 65 MB, first time only', engine: 'Getting the cutter ready', model: 'Downloading an AI model, 44 MB, first time only'}; let kind = 'art';
worker.onmessage = ({data}) => {
  const w = waiting.get(data.id); if (!w) return;
  if (data.tile) w.tile?.(data);
  if (data.tile) return say(w.what, {stay: true, part: data.tile});
  if (data.preview) { w.preview?.(data.preview); return; }
  if (data.note) { w.quiet ? w.quiet(data.note, data.part, true) : say(data.note, {stay: true, part: data.part}); return; }
  if (data.engine) { document.body.dataset.engine = data.engine; return; } if (data.guess || data.studied) { w.preview?.(data); return; }
  if (w.quiet) { if (data.got && TOTAL[data.label]) w.quiet(WHAT[data.label], data.got / TOTAL[data.label]); if (data.stage || data.got) return; }
  if (data.stage) return pace(data.stage === 'cutting' ? 'Taking a closer look' : data.stage === 'looking' ? 'Finding the character' : data.stage === 'details' ? 'Adding small details' : data.stage === 'strong' ? 'BiRefNet at work' : data.stage === 'toon' ? 'ToonOut at work' : w.what, data.stage);
  if (data.got) { if (TOTAL[data.label]) say(WHAT[data.label], {stay: true, part: data.got / TOTAL[data.label]}); return; }
  waiting.delete(data.id); data.error ? w.no(new Error(data.error)) : w.ok(data);
};
worker.onerror = e => { for (const w of waiting.values()) w.no(new Error(e.message || 'the cutter could not start')); waiting.clear(); };
// A progress bar that knows how long this device took last time.
let pacer; const began = {};
function pace(text, stage) {
  clearInterval(pacer); const t0 = performance.now(), guess = +store.get('t-' + stage) || {looking: 4e3, cutting: 25e3, details: 3e3, strong: 20e3, toon: 15e3, studying: 12e3}[stage]; began.stage = stage; began.t = t0;
  const tick = () => say(text, {stay: true, part: 1 - Math.exp(-1.6 * (performance.now() - t0) / guess)}); tick(); pacer = setInterval(tick, 250);
}
function paced() { clearInterval(pacer); if (began.stage) store.set('t-' + began.stage, Math.round(performance.now() - began.t)); began.stage = null; }
const send = async (job, what, area, more) => { const bmp = await (area ? createImageBitmap(S.src, area.x, area.y, area.w, area.h) : createImageBitmap(S.src)), id = ++seq; return new Promise((ok, no) => { waiting.set(id, {ok, no, what, ...more}); worker.postMessage({id, bmp, ...job}, [bmp]); }); };
// Clean edge colors found by the cutter, stored for the whole picture.
function soak(tint, r) { if (!tint) return; S.tint ??= new Uint8Array(S.w * S.h * 4); for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) { const j = (y * r.w + x) * 4; if (!tint[j + 3]) continue; const i = ((r.y + y) * S.w + r.x + x) * 4; for (let k = 0; k < 4; k++) S.tint[i + k] = tint[j + k]; } }

/* ---------- selecting: every tool finds an area, and New, Add or Remove says what happens to it ---------- */
let op = 'new', part = false, main = null, smartly = store.get('hand') !== '1'; // main: erase or restore, by recognition or by hand
function setOp(o) { op = o; if (S) setTool(tool); }
const tidy = () => { all$('[data-op]').forEach(b => b.setAttribute('aria-pressed', b.dataset.op === op)); view.dataset.mode = op; };
// Erase and Restore, the two big buttons. Pressing the active one puts it away.
function setMain(m) { if (!S) return; if (!m) { setTool('pan'); return; } op = m === 'restore' ? 'add' : 'take'; setTool(smartly ? 'pen' : 'brush', m); }
function setPart(p) { part = p; $('whole').setAttribute('aria-pressed', !p); $('piece').setAttribute('aria-pressed', p); setTool(tool); }
// Shift adds and Alt or the right button removes, as in Photoshop.
const opOf = e => e.button === 2 || e.altKey ? 'take' : e.shiftKey ? 'add' : op;
function blend(base, r, how) { const o = new Uint8Array(base.length), {rgb} = S; for (let i = 0; i < o.length; i++) { const t = r[i] < rgb[i * 4 + 3] ? r[i] : rgb[i * 4 + 3]; o[i] = how === 'take' ? Math.min(base[i], Math.max(0, 255 - r[i] * 2.5)) : how === 'add' ? Math.max(base[i], t) : t; } return o; }
function apply(r, how, at, tint) {
  const old = S.mask.slice(), fresh = S.fresh, base = fresh && how !== 'take' ? new Uint8Array(old.length) : old; if (tint && how !== 'take') { if (how === 'new' || fresh) S.tint = null; soak(tint, all()); }
  S.mask.set(blend(base, r, how)); S.fresh = false; S.version = (S.version || 0) + 1; pushPatch(old, all(), fresh); refresh(all()); setBusy(busy); navigator.vibrate?.(12);
  if (how === 'new' || fresh) split(at); else flash(r, how); return {base, version: S.version, how};
}
// Used by the Lasso slider, and to finish the edge of what was just picked.
function better(done, r, tint) { if (!S || S.version !== done.version) return false; if (tint && done.how !== 'take') soak(tint, all()); S.mask.set(blend(done.base, r, done.how)); refresh(all()); return true; }

/* ---------- the split: the character lifts, the background clears away from the finger ---------- */
let fx = null, scanning = null; const calmly = matchMedia('(prefers-reduced-motion:reduce)');
function silhouette(alpha, tone) { const k = Math.min(1, 420 / Math.max(S.w, S.h)), w = Math.max(1, S.w * k | 0), h = Math.max(1, S.h * k | 0), d = new ImageData(w, h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; d.data[i] = tone[0]; d.data[i + 1] = tone[1]; d.data[i + 2] = tone[2]; d.data[i + 3] = alpha[Math.min(S.h - 1, (y + .5) / k | 0) * S.w + Math.min(S.w - 1, (x + .5) / k | 0)]; } const c = new OffscreenCanvas(w, h); c.getContext('2d').putImageData(d, 0, 0); return c; }
function split(at) { if (calmly.matches) return; const g = silhouette(S.mask, [255, 255, 255]), b = new OffscreenCanvas(g.width, g.height), q = b.getContext('2d'); q.filter = 'blur(5px)'; for (let i = 0; i < 3; i++) q.drawImage(g, 0, 0); const x = at?.x ?? S.w / 2, y = at?.y ?? S.h / 2; fx = {kind: 'split', t: performance.now(), ms: 620, x, y, glow: b, far: Math.max(Math.hypot(x, y), Math.hypot(S.w - x, y), Math.hypot(x, S.h - y), Math.hypot(S.w - x, S.h - y))}; draw(); }
function flash(r, how) { if (calmly.matches) return; fx = {kind: 'flash', t: performance.now(), ms: 420, img: silhouette(r, how === 'add' ? [80, 220, 130] : [255, 90, 110])}; draw(); }
// The scan: a bright line sweeps over the picture until the cut is ready, then the background drops away.
function scan(on) { scanning = on ? performance.now() : null; document.body.classList.toggle('scan', !!on); draw(); }
function sweep(z) {
  const s = (performance.now() - scanning) / 1300, up = Math.floor(s) % 2, e = s % 1, k = e < .5 ? 2 * e * e : 1 - (2 - 2 * e) ** 2 / 2, y = (up ? 1 - k : k) * S.h, tail = S.h * .28 * Math.sin(Math.PI * e), d = devicePixelRatio / z;
  vg.fillStyle = 'rgba(20,18,45,.28)'; vg.fillRect(0, 0, S.w, S.h); const a = up ? y : y - tail, g = vg.createLinearGradient(0, a, 0, a + tail); g.addColorStop(up ? 0 : 1, 'rgba(120,205,255,.55)'); g.addColorStop(up ? 1 : 0, 'rgba(120,205,255,0)');
  vg.save(); vg.beginPath(); vg.rect(0, 0, S.w, S.h); vg.clip(); vg.globalCompositeOperation = 'lighter'; vg.fillStyle = g; vg.fillRect(0, a, S.w, tail); vg.fillStyle = 'rgba(190,232,255,.95)'; vg.fillRect(0, y - 1.5 * d, S.w, 3 * d); vg.restore();
}
function wave(p) { if (p) fx = {kind: 'wait', t: performance.now(), ms: 1e9, x: p.x, y: p.y}; else if (fx?.kind === 'wait') fx = null; draw(); }

/* ---------- quiet preparation, so a tap answers at once ---------- */
function lookForPeople(core) { const mine = S; S.auto = S.ready.slice(); S.people = null; return send({people: {mask: core || S.auto, full: core ? S.auto : null, key: S.id}}, '', null, {quiet: () => {}}).then(r => { if (S !== mine) return; S.people = r; document.body.dataset.people = r.count; $('one').hidden = !(r.count > 1); }).catch(e => { if (S === mine) { S.people = {count: 0}; document.body.dataset.people = 'failed ' + e.message; } }); }
function prepare() {
  // If the phone kills this page mid-way, the flag survives and the next visit starts in light mode.
  const mine = S, guess = new Promise(ok => S.gotGuess = ok), studied = new Promise(ok => S.gotStudy = ok); let done = null; const go = () => done ||= ready(mine);
  // SAM 3 needs the graphics card for itself, so then this only starts when a tool asks for it.
  S.steps = {get guess() { go(); return guess; }, get studied() { go(); return studied; }, get done() { return go(); }}; if (!samOn) go();
}
function ready(mine) {
  store.set('trying', '1');
  const t = performance.now(); let shown = false; const strong = STRONG[model] ? model : null;
  const quiet = (text, k, must) => { if (S === mine && (must || wanted || (!S.guess && k < .98))) { shown = true; say(text, {stay: true, part: k}); } };
  return send({ready: {key: S.id, size: $('light').checked ? 768 : 1024, strong, mix: $('mix').checked}}, '', null, {quiet, preview: d => { if (S !== mine) return; if (d.guess) { S.guess = d.guess; S.cover = d.cover; document.body.dataset.guess = Math.round(performance.now() - t); if (shown) { shown = false; say(''); } S.gotGuess(); } if (d.studied) { S.studied = S.id; document.body.dataset.studied = Math.round(performance.now() - t); S.gotStudy(); } }}).then(r => {
    store.set('trying', null); store.set('crashes', null); if (S !== mine || r.stale) return; S.ready = r.mask; S.gaveUp = !!r.gaveUp; S.manga = !!r.manga; if (r.used === 'loriii') { store.set('best', '1'); document.body.dataset.times = JSON.stringify(r.times); } S.readyTint = r.tint || null; S.gotGuess(); S.gotStudy(); document.body.dataset.cut = JSON.stringify({sec: Math.round((performance.now() - t) / 100) / 10, cover: r.cover, used: r.used}); if (shown) say('');
    lookForPeople(r.core);
  }).catch(e => { store.set('trying', null); if (S !== mine) return; S.gotGuess(); S.gotStudy(); S.broken = e; if (strong) { failed(e); return prepare(); } say('The cutter could not start: ' + e.message, {stay: true}); });
}
let wanted = 0;
const spot = (m, x, y) => m[Math.max(0, Math.min(S.h - 1, y | 0)) * S.w + Math.max(0, Math.min(S.w - 1, x | 0))];
// The connected figure under the finger, with a little slack for fingers that land beside it.
function partOf(m, x, y) {
  const k = Math.min(1, 512 / Math.max(S.w, S.h)), w = Math.max(1, Math.round(S.w * k)), h = Math.max(1, Math.round(S.h * k)), on = new Uint8Array(w * h); for (let b = 0; b < h; b++) for (let a = 0; a < w; a++) on[b * w + a] = m[Math.min(S.h - 1, (b + .5) / k | 0) * S.w + Math.min(S.w - 1, (a + .5) / k | 0)] > 90 ? 1 : 0;
  const cx = x * k | 0, cy = y * k | 0; let s = -1; for (let r = 0; r <= 8 && s < 0; r += 2) for (let a = 0; a < 8; a++) { const X = Math.round(cx + Math.cos(a * .785) * r), Y = Math.round(cy + Math.sin(a * .785) * r); if (X >= 0 && Y >= 0 && X < w && Y < h && on[Y * w + X]) { s = Y * w + X; break; } } if (s < 0) return null;
  const st = [s]; let n = 0, tot = 0; on[s] = 2; while (st.length) { const i = st.pop(), a = i % w; n++; for (const j of [a ? i - 1 : -1, a < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < w * h && on[j] === 1) { on[j] = 2; st.push(j); } } for (const v of on) if (v) tot++;
  if (n < tot * .02) return null; const o = new Uint8Array(m.length); for (let b = 0, i = 0; b < S.h; b++) { const Y = Math.min(h - 1, b * k | 0) * w; for (let a = 0; a < S.w; a++, i++) { if (!m[i]) continue; const X = Math.min(w - 1, a * k | 0), j = Y + X; if (on[j] === 2 || (X && on[j - 1] === 2) || (X < w - 1 && on[j + 1] === 2) || (Y && on[j - w] === 2) || (Y < (h - 1) * w && on[j + w] === 2)) o[i] = m[i]; } } return o;
}
function personAt(x, y) { const P = S.people; if (!P?.who) return null; const cx = x * P.w / S.w | 0, cy = y * P.h / S.h | 0; for (let r = 0; r < 14; r += 2) for (let a = 0; a < 12; a++) { const X = Math.round(cx + Math.cos(a / 2) * r), Y = Math.round(cy + Math.sin(a / 2) * r), v = X >= 0 && Y >= 0 && X < P.w && Y < P.h && P.who[Y * P.w + X]; if (v) return shapeOf(new Set([v])); } return null; }
async function press(x, y, how, piece = part) {
  if (busy) return; const mine = S, t = performance.now(), at = {x, y}, note = () => { document.body.dataset.tap = JSON.stringify({ms: Math.round(performance.now() - t), op: how}); };
  if (samOn) return pressSam([[x / S.w, y / S.h, 1]], how, at, !piece && how !== 'take');
  const whole = !piece && (how !== 'take' || (S.people?.count || 0) > 1 || S.fresh);
  if (whole) { // a known figure: no waiting
    if (!S.guess && !S.ready) { wanted++; wave(at); await S.steps?.guess; wave(); wanted--; if (S !== mine) return; }
    const m = personAt(x, y) || (S.ready ? partOf(S.ready, x, y) : S.guess && partOf(S.guess, x, y)); if (m) { apply(m, how, at, S.ready && S.readyTint); say(''); if (how === 'new') setTool('pan'); return note(); } }
  // Something else: ask for whatever is under the finger.
  wanted++; wave(at); setBusy(true);
  try { if (S.studied !== S.id) await S.steps?.studied; const r = await send({pick: {x: x / S.w, y: y / S.h, key: S.id, whole}}, '', null, {quiet: () => {}}); if (S !== mine) return; wave(); if (!r.mask) return say('Nothing clear there. Draw over it, or switch to Manual.'); if (how === 'take') glowToo(r.mask); apply(r.mask, how, at, r.tint); note(); }
  catch (e) { say('Select failed: ' + e.message, {stay: true}); } finally { wanted--; wave(); setBusy(false); }
}
// Removing a glowing thing takes its glow with it.
function glowToo(r) { const R = Math.max(4, Math.round(Math.max(S.w, S.h) * .02)), W = S.w, H = S.h, g = new OffscreenCanvas(W, H), d = new ImageData(W, H); for (let i = 0; i < r.length; i++) d.data[i * 4 + 3] = r[i] > 128 ? 255 : 0; g.getContext('2d').putImageData(d, 0, 0); const g2 = new OffscreenCanvas(W, H), c = g2.getContext('2d', {willReadFrequently: true}); for (let a = 0; a < 16; a++) for (const k of [.5, 1]) c.drawImage(g, Math.cos(a * Math.PI / 8) * R * k, Math.sin(a * Math.PI / 8) * R * k); const wide = c.getImageData(0, 0, W, H).data; for (let i = 0; i < r.length; i++) if (wide[i * 4 + 3] > 128 && S.mask[i] < 250) r[i] = 255; }
// Pen: scribble over something, or circle it. Either way the object is recognized.
async function penned(pts, how) {
  if (busy || !pts.length) return; const mine = S, z = cam.z, a = pts[0], b = pts.at(-1), xs = pts.map(p => p.x), ys = pts.map(p => p.y), w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys), at = {x: (Math.max(...xs) + Math.min(...xs)) / 2, y: (Math.max(...ys) + Math.min(...ys)) / 2}; let area = 0; pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; area += p.x * q.y - q.x * p.y; }); area = Math.abs(area / 2);
  if (Math.max(w, h) * z < 8) return press(a.x, a.y, how, true); const loop = Math.hypot(a.x - b.x, a.y - b.y) < .3 * Math.max(w, h) && area > .35 * w * h, P = pts.map(p => [p.x / S.w, p.y / S.h]);
  if (samOn) { const n = loop ? [[at.x / S.w, at.y / S.h, 1]] : Array.from({length: Math.min(6, pts.length)}, (_, i, k = Math.min(6, pts.length)) => [...P[Math.round(i * (P.length - 1) / Math.max(1, k - 1))], 1]); return pressSam(n, how, at, false); }
  trail = pts; trailHow = how; wave(at); wanted++; setBusy(true);
  try { if (S.studied !== S.id) await S.steps?.studied; const r = loop ? await askRope({pts: P, v: .9}) : await send({pen: {pts: P, key: S.id}}, '', null, {quiet: () => {}}); if (S !== mine) return; trail = null; wave(); if (!r.mask) return say('Nothing clear there. Try a longer stroke, or switch to Manual.'); if (how === 'take') glowToo(r.mask); const d = apply(r.mask, how, at, r.tint); if (loop) polish(r.mask, d); }
  catch (e) { say('Pen failed: ' + e.message, {stay: true}); } finally { trail = null; wanted--; wave(); setBusy(false); }
}
let trail = null, trailHow = null; const TONE = {new: '#ffffff', add: '#34c26b', take: '#ff4d63'}; const polish = (r, d) => send({polish: r.slice()}, '', null, {quiet: () => {}}).then(e => S && better(d, e.mask, e.tint)).catch(() => {});
// One character's area at full size, with a smooth border where two characters touch.
function shapeOf(ids) {
  const {who, w, h} = S.people, a = new OffscreenCanvas(w, h), d = new ImageData(w, h); for (let i = 0; i < who.length; i++) if (ids.has(who[i])) d.data[i * 4 + 3] = 255; a.getContext('2d').putImageData(d, 0, 0);
  const b = new OffscreenCanvas(S.w, S.h), g = b.getContext('2d', {willReadFrequently: true}); g.imageSmoothingQuality = 'high'; g.filter = `blur(${Math.max(1, S.w / w * .8)}px)`; g.drawImage(a, 0, 0, S.w, S.h); const s = g.getImageData(0, 0, S.w, S.h).data, o = new Uint8Array(S.w * S.h);
  // Along the outside the cut's own edge is used; the blur only matters between two characters.
  const other = new Uint8Array(who.length); for (let i = 0; i < who.length; i++) if (who[i] && !ids.has(who[i])) other[i] = 1; let touch = other.includes(1);
  for (let i = 0; i < o.length; i++) { if (!S.auto[i]) continue; const v = s[i * 4 + 3]; o[i] = !touch ? (v ? S.auto[i] : 0) : Math.min(S.auto[i], Math.max(0, Math.min(255, (v - 90) * 4))); } return o;
}
/* ---------- SAM 3 (test module) ---------- */
let sam = null, samOn = false, samPic = 0, samSeq = 0; const samWait = new Map();
function samSend(msg, move) {
  if (!sam) { sam = new Worker(new URL('sam3.js?v=5', import.meta.url), {type: 'module'});
    sam.onerror = e => { for (const w of samWait.values()) w.no(new Error(e.message || 'it could not start')); samWait.clear(); sam = null; samPic = 0; };
    sam.onmessage = ({data}) => { const w = samWait.get(data.id); if (!w) return; if (data.got) return say(`Downloading SAM 3, ${Math.round(data.of / 1e6)} MB, first time only`, {stay: true, part: data.got / data.of}); if (data.info) { document.body.dataset.sam = JSON.stringify(data.info); return say('Starting SAM 3 on the graphics card', {stay: true}); } if (data.stage) return say('SAM 3 is studying the picture. The first time can take a minute', {stay: true}); samWait.delete(data.id); data.error ? w.no(new Error(data.error)) : w.ok(data); }; }
  return new Promise((ok, no) => { const id = ++samSeq; samWait.set(id, {ok, no}); sam.postMessage({id, ...msg}, move); });
}
let samWork = null;
function samStudy() { const key = S.id, src = S.src; if (samPic === key) return Promise.resolve(); if (samWork?.key === key) return samWork.p; const p = (async () => { const bmp = await createImageBitmap(src); await samSend({key, bmp}, [bmp]); samPic = key; })().finally(() => { if (samWork?.key === key) samWork = null; }); samWork = {key, p}; return p; }
function samFail(e) { samOn = false; pickModule(model); say('SAM 3 stopped: ' + e.message, {stay: true}); }
async function samStart() { if (!navigator.gpu) return samFail(new Error('this browser cannot use the graphics card. Try the newest Chrome or Edge on a PC.')); samOn = true; setBusy(true); say('Getting SAM 3 ready', {stay: true}); const t = performance.now(); try { if (S) await samStudy(); else await samSend({}); document.body.dataset.samReady = Math.round(performance.now() - t); say('SAM 3 is ready. Tap or draw over what you want.'); } catch (e) { samFail(e); } finally { setBusy(false); } }
function shrunken(m, w, h) { const p = new Float32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) p[y * w + x] = m[Math.min(S.h - 1, (y + .5) * S.h / h | 0) * S.w + Math.min(S.w - 1, (x + .5) * S.w / w | 0)] / 255; return p; }
async function pressSam(points, how, at, big) {
  if (busy) return; const mine = S, t = performance.now(); setBusy(true); wave(at);
  try { await samStudy(); if (S !== mine) return; let p, w = 288, h = 288, score = 0, list = how === 'add' ? (S.sams || []).filter(o => o.version <= S.version) : [], taps = points;
    if (how === 'take') { const was = S.fresh ? new Float32Array(w * h).fill(1) : shrunken(S.mask, w, h), r = await samSend({points, big, was}); p = r.p.map((v, i) => Math.max(0, was[i] - v)); score = r.score; }
    else { const r = await samSend({points, big, others: big ? list.map(({pts, p, w, h}) => ({pts, p, w, h})) : []}); p = r.p; score = r.score; if (r.into >= 0) { taps = [...list[r.into].pts, ...points]; list.splice(r.into, 1); } if (big) list = [...list, {pts: taps, p, w, h}]; }
    const r = await send({snap: {p, w, h, pts: taps.filter(q => q[2])}}, '', null, {quiet: () => {}}); if (S !== mine) return; wave(); apply(r.mask, how, at, r.tint); if (how === 'new') setPart(true); S.sams = how === 'take' ? S.sams : list.map(o => ({...o, version: S.version})); document.body.dataset.samTap = JSON.stringify({ms: Math.round(performance.now() - t), score, op: how}); say('');
  } catch (e) { samFail(e); } finally { wave(); setBusy(false); }
}
// Lasso: draw a rough outline and it is applied at once. The slider changes the edge of the last loop.
let rope = null;
const askRope = async o => { const v = o.v ?? $('snap').value / 100; return send({rope: {pts: o.pts, key: S.id, v}}, '', null, {quiet: () => {}}); };
function dropRope() { if (!rope) return; rope = null; setTool(tool); }
async function throwRope(pts, how) {
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y); if (pts.length < 4 || (Math.max(...xs) - Math.min(...xs)) * cam.z < 12 || (Math.max(...ys) - Math.min(...ys)) * cam.z < 12) return say('Draw a loop around the thing you want.');
  const mine = S, at = {x: (Math.max(...xs) + Math.min(...xs)) / 2, y: (Math.max(...ys) + Math.min(...ys)) / 2}; setBusy(true); trail = [...pts, pts[0]]; trailHow = how; wave(at); wanted++;
  try { if (S.studied !== S.id && +$('snap').value) await S.steps?.studied; const r = await askRope({pts: pts.map(p => [p.x / S.w, p.y / S.h])}); if (S !== mine) return; trail = null; wave(); if (!r.mask) return say('That outline was too small. Try again.');
    const d = apply(r.mask, how, at); rope = d; polish(r.mask, d); say('');
  } catch (e) { say('Lasso failed: ' + e.message, {stay: true}); } finally { trail = null; wanted--; wave(); setBusy(false); setTool(tool); }
}
let snapping = false, again = false;
$('snap').oninput = async () => { if (!rope || rope.version !== S.version) return; if (snapping) { again = true; return; } snapping = true;
  try { let r, mine; do { again = false; mine = rope; r = await askRope({}); if (rope === mine && r.mask) better(mine, r.mask); } while (again && rope); if (rope === mine) polish(r.mask, mine); } catch (e) { say('Lasso failed: ' + e.message); } finally { snapping = false; } };
async function runUp(f, what, tile) {
  // Bleed the character's own colors outward over the old background, so the upscaler has no dark rim to exaggerate.
  let from = S.src;
  if ($('halo').checked) { from = new OffscreenCanvas(S.w, S.h); const g = from.getContext('2d'); g.drawImage(S.cut, 0, 0); g.globalCompositeOperation = 'destination-over';
    for (const r of [1, 2, 3, 5]) for (let k = 0; k < 3; k++) for (let a = 0; a < 8; a++) g.drawImage(S.cut, Math.round(Math.cos(a * Math.PI / 4) * r), Math.round(Math.sin(a * Math.PI / 4) * r)); g.drawImage(S.src, 0, 0); }
  const bmp = await createImageBitmap(from), id = ++seq, mask = S.mask.slice();
  return new Promise((ok, no) => { waiting.set(id, {ok, no, what, tile}); worker.postMessage({id, bmp, up: {mask, kind, f}}, [bmp, mask.buffer]); });
}
async function upscale(f) {
  if (!S || busy) return; dropRope(); await S.steps?.done; const mine = S, t = performance.now(), fresh = S.fresh; setBusy(true); say('Getting the upscaler ready', {stay: true});
  try {
    const x = await runUp(f, f === 1 ? 'Cleaning up' : `Upscaling ${f}x. Big pictures can take a few minutes.`, d => { if (S !== mine) return; S.over ??= new OffscreenCanvas(S.w * f, S.h * f); S.over.getContext('2d').putImageData(new ImageData(d.bit, d.w, d.h), d.x, d.y); draw(); }); if (S !== mine) return;
    const src = new OffscreenCanvas(x.w, x.h), rgb = new Uint8ClampedArray(x.rgb.buffer); src.getContext('2d', {willReadFrequently: true}).putImageData(new ImageData(rgb, x.w, x.h), 0, 0);
    // Keep only the version before the first upscale, so memory use stays flat.
    const prev = mine.prev || {src: mine.src, rgb: mine.rgb, mask: mine.mask, tint: mine.tint, w: mine.w, h: mine.h}, orig = mine.orig;
    setPicture(x.w, x.h, src, rgb, x.mask); S.fresh = fresh; S.prev = prev; S.orig = orig; prepare(); refresh(all()); fit();
    document.body.dataset.up = JSON.stringify({sec: Math.round((performance.now() - t) / 1000), w: x.w, h: x.h}); say(`Done: ${x.w} x ${x.h} px. Tap the eye to compare.`);
  } catch (e) { mine.over = null; draw(); say(/memory|alloc|range/i.test(e.message) ? 'This device ran out of memory. Try a smaller step.' : 'Upscaling failed: ' + e.message, {stay: true}); } finally { setBusy(false); }
}
function setBusy(b) { busy = b; if (!b && later) setTimeout(() => { if (busy || !later) return; const l = later; later = null; load(...l); }); for (const id of ['trim', 'specks', 'haze', 'save', 'check', 'orig']) $(id).disabled = b || !S; if (S?.fresh) $('save').disabled = true; upInfo(); all$('[data-module]').forEach(x => x.disabled = b); $('autoAll').disabled = b || !S; all$('[data-main],[data-tool]').forEach(x => x.disabled = !S); syncUndo(); }
function failed(e) {
  if (STRONG[model]) { const n = STRONG[model]; setModel('auto'); return say(/memory|alloc|range|abort/i.test(e.message) ? `Not enough free memory for ${n}. Close other tabs and try again. Back to the normal cutter for now.` : `${n} stopped, so the normal cutter is back: ` + e.message, {stay: true}); }
  if (!$('light').checked && /memory|alloc|range|abort/i.test(e.message)) { $('light').checked = true; say('This device ran out of memory. Light mode is on for this visit, so please cut again.', {stay: true}); }
  else say('The cut failed: ' + e.message, {stay: true});
}
const STRONG = {loriii: 'LoRIII Cut', max: 'BiRefNet', toon: 'ToonOut'};
// Cut every character at once, for people who do not want to tap.
async function cutAll(at) {
  if (!S || busy) return; dropRope(); const mine = S, t = performance.now(); setBusy(true); wanted++; const slow = setTimeout(() => { if (S === mine && $('status').hidden) say((STRONG[model] || 'Still') + ' working on it', {stay: true}); }, 7000);
  try { if (!S.ready) scan(true); await S.steps?.done; if (S !== mine || !S.ready) return; await new Promise(ok => setTimeout(ok, calmly.matches ? 0 : Math.max(0, 900 - (performance.now() - t)))); say(''); if (S.ready.every(v => v < 100)) return say('No character found. Choose Restore and draw over them.', {stay: true});
    scan(false); apply(S.ready, 'new', at, S.readyTint); if ($('light').checked) say('This is a rough cut, because light mode is on. Turn it off under More, Advanced.', {stay: true}); if (S.gaveUp && STRONG[model]) say(STRONG[model] + ' could not decide on this picture, so this is the normal cut.'); if (S.manga) say('This looks like black and white line art. The normal cutter is better at those, so it did this one.'); document.body.dataset.all = Math.round(performance.now() - t);
  } catch (e) { failed(e); } finally { clearTimeout(slow); wanted--; scan(false); setBusy(false); }
}
// Another model was chosen: prepare again, and refresh the cut if there is one.
async function again2() { if (!S) return; S.guess = S.ready = S.people = null; $('one').hidden = true; S.id = ++picId; delete document.body.dataset.cut; delete document.body.dataset.people; prepare(); await cutAll(); }
async function recut(b, how) {
  if (busy) return; if (b.w < 16 || b.h < 16) return say('Drag a bigger box.');
  const mine = S; setBusy(true); say('Zooming in on this area', {stay: true});
  try {
    const mx = Math.round(b.w * .35), my = Math.round(b.h * .35), z = clip({x: b.x - mx, y: b.y - my, w: b.w + 2 * mx, h: b.h + 2 * my}), now = new Uint8Array(z.w * z.h); for (let y = 0; y < z.h; y++) now.set(S.mask.subarray((z.y + y) * S.w + z.x, (z.y + y) * S.w + z.x + z.w), y * z.w);
    const base = how === 'redo' ? now : now.fill(0); const q = await send({zoom: {mask: base, box: {x: b.x - z.x, y: b.y - z.y, w: b.w, h: b.h}, key: 'z' + ++seq}}, 'Zooming in', z); paced(); say(''); S.studied = null; if (S !== mine) return;
    if (!q.mask) return say('Nothing clear in that box, so it was left alone. Try a little more room around it.');
    const r = {mask: new Uint8Array(b.w * b.h)}, tint = q.tint && new Uint8Array(b.w * b.h * 4); for (let y = 0; y < b.h; y++) { const f = (b.y - z.y + y) * z.w + b.x - z.x; r.mask.set(q.mask.subarray(f, f + b.w), y * b.w); tint?.set(q.tint.subarray(f * 4, (f + b.w) * 4), y * b.w * 4); }
    if (how !== 'redo') { const full = new Uint8Array(S.w * S.h); for (let y = 0; y < b.h; y++) full.set(r.mask.subarray(y * b.w, (y + 1) * b.w), (b.y + y) * S.w + b.x); if (tint && how !== 'take') soak(tint, b); apply(full, how, {x: b.x + b.w / 2, y: b.y + b.h / 2}); return say(''); }
    for (let i = 0; i < r.mask.length; i++) r.mask[i] = Math.min(r.mask[i], S.rgb[((b.y + (i / b.w | 0)) * S.w + b.x + i % b.w) * 4 + 3]); soak(tint, b);
    const old = S.mask.slice();
    for (let y = 0; y < b.h; y++) S.mask.set(r.mask.subarray(y * b.w, (y + 1) * b.w), (b.y + y) * S.w + b.x);
    S.version = (S.version || 0) + 1; pushPatch(old, b); refresh(b); say('Area cut again. Undo if it got worse.');
  } catch (e) { paced(); failed(e); } finally { paced(); setBusy(false); }
}

/* ---------- loading ---------- */
function setPicture(w, h, src, rgb, mask) {
  const cut = new OffscreenCanvas(w, h), marks = new OffscreenCanvas(w, h);
  picId++; S = {id: picId, version: 0, w, h, src, orig: src, rgb, mask, cut, cg: cut.getContext('2d'), marks, mg: marks.getContext('2d')};
  undo = []; redo = []; boxes = []; dropRope(); delete document.body.dataset.people; $('dims').textContent = `${w} x ${h} px.`;
}
let later = null;
async function load(blob, name) {
  if (busy) { later = [blob, name]; return say('Opening your picture as soon as this step is done', {stay: true}); } let bmp;
  try { bmp = await createImageBitmap(blob); } catch { return say('This file is not a picture this browser can read.', {stay: true}); }
  let w = bmp.width, h = bmp.height; const k = Math.min(1, Math.sqrt(16.7e6 / (w * h))), shrunk = k < 1;
  if (shrunk) { w = Math.floor(w * k); h = Math.floor(h * k); }
  const mk = () => new OffscreenCanvas(w, h), src = mk(), sg = src.getContext('2d', {willReadFrequently: true}); sg.imageSmoothingQuality = 'high'; sg.drawImage(bmp, 0, 0, w, h); bmp.close();
  const rgb = sg.getImageData(0, 0, w, h).data, mask = new Uint8Array(w * h);
  let clear = false; for (let i = 0; i < mask.length; i++) { mask[i] = rgb[i * 4 + 3]; if (mask[i] < 250) clear = true; }
  setPicture(w, h, src, rgb, mask); $('empty').hidden = true; document.body.classList.remove('start'); if (shrunk) $('dims').textContent += ' It was shrunk so phones can handle it.';
  if (name) $('name').value = name.replace(/\.\w+$/, '').replace(/[\s_]+/g, '_').replace(/_?render$/i, '') + '_Render';
  refresh(all()); fit(); setBusy(false);
  $('one').hidden = true; part = false; op = 'new'; setTool('pan'); S.fresh = !clear; for (const k of ['guess', 'studied', 'cut', 'tap', 'all']) delete document.body.dataset[k]; prepare(); setBusy(false);
  // SAM 3 waits for a tap. Everything else cuts as soon as the picture is open.
  if (samOn) { setTool('pick'); op = 'new'; setTool('pick'); samStudy().catch(samFail); } else if (clear) say('This picture is already transparent. Erase and Restore still work on it.'); else cutAll();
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

function pushPatch(old, r0, fresh) {
  const r = clip(r0); if (r.w <= 0 || r.h <= 0) return;
  const d = new Uint8Array(r.w * r.h); let changed = false;
  for (let y = 0; y < r.h; y++) { const q = (r.y + y) * S.w + r.x; d.set(old.subarray(q, q + r.w), y * r.w); if (!changed) for (let x = 0; x < r.w; x++) if (old[q + x] !== S.mask[q + x]) { changed = true; break; } }
  if (!changed) return;
  undo.push({r, d, fresh}); redo = [];
  let bytes = 0; for (let i = undo.length - 1; i >= 0; i--) { bytes += undo[i].d.length; if (bytes > 300e6 && i < undo.length - 1) { undo.splice(0, i + 1); break; } }
  syncUndo();
}
function swap(from, to) {
  if (busy || drag) return; rope = null; S && (S.version = (S.version || 0) + 1);
  const p = from.pop(); if (!p) return;
  const cur = new Uint8Array(p.d.length), {r} = p;
  for (let y = 0; y < r.h; y++) { const q = (r.y + y) * S.w + r.x; cur.set(S.mask.subarray(q, q + r.w), y * r.w); S.mask.set(p.d.subarray(y * r.w, (y + 1) * r.w), q); }
  to.push({r, d: cur, fresh: p.fresh === undefined ? undefined : S.fresh}); if (p.fresh !== undefined) { S.fresh = p.fresh; if (S.fresh) op = 'new'; } refresh(r); syncUndo(); setBusy(false); setTool(tool);
}
function syncUndo() { $('undo').disabled = !undo.length; $('redo').disabled = !redo.length; }
function edit(fn) { if (!S || busy) return; dropRope(); const old = S.mask.slice(); const n = fn(old); S.version = (S.version || 0) + 1; pushPatch(old, all(), S.fresh); S.fresh = false; refresh(all()); return n; }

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
function wand(px, py, how) {
  const {w: W, h: H, rgb} = S; if (px < 0 || py < 0 || px >= W || py >= H) return; const s = py * W + px, T = +$('tol').value, c = [rgb[s * 4], rgb[s * 4 + 1], rgb[s * 4 + 2]], r = new Uint8Array(W * H), st = [s]; r[s] = 255; let n = 0;
  while (st.length) { const i = st.pop(), x = i % W; n++; for (const q of [x ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) if (q >= 0 && q < W * H && !r[q] && rgb[q * 4 + 3] && Math.max(Math.abs(rgb[q * 4] - c[0]), Math.abs(rgb[q * 4 + 1] - c[1]), Math.abs(rgb[q * 4 + 2] - c[2])) <= T) { r[q] = 255; st.push(q); } }
  apply(r, how, {x: px, y: py});
}
// Smart edge: the brush only spreads through colors like the ones under its center, so it stops where the color changes.
let sticky = store.get('sticky') === '1';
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
  const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy || 1, keep = drag.how === 'add', near = sticky && R > 3 ? follow(r, ax, ay, bx, by, R) : null;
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
// One frame of the split: the background thins out in a growing circle while the character rises a little and glows.
let sheet = null;
function lifted(X, Y, z, e) {
  const d = devicePixelRatio, k = Math.min(1, 1100 / Math.max(S.w, S.h)), w = Math.ceil(S.w * k), h = Math.ceil(S.h * k), out = 1 - (1 - e) ** 3, R = fx.far * k * 1.25 * out; if (!sheet || sheet.width !== w || sheet.height !== h) sheet = new OffscreenCanvas(w, h);
  const g = sheet.getContext('2d'); g.globalCompositeOperation = 'copy'; g.drawImage(S.src, 0, 0, w, h); g.globalCompositeOperation = 'destination-out'; const q = g.createRadialGradient(fx.x * k, fx.y * k, Math.max(0, R * .72), fx.x * k, fx.y * k, Math.max(1, R)); q.addColorStop(0, '#000'); q.addColorStop(1, '#0000'); g.fillStyle = q; g.fillRect(0, 0, w, h);
  vg.globalAlpha = 1 - e * e; vg.drawImage(sheet, 0, 0, S.w, S.h); vg.globalAlpha = 1; const up = Math.sin(Math.PI * Math.min(1, e * 1.15)) * .022, cx = S.w / 2, cy = S.h / 2; vg.save(); vg.translate(cx, cy); vg.scale(1 + up, 1 + up); vg.translate(-cx, -cy); vg.globalAlpha = Math.sin(Math.PI * e) * .95; vg.drawImage(fx.glow, 0, 0, S.w, S.h); vg.globalAlpha = 1; vg.drawImage(S.cut, 0, 0); vg.restore();
}
function scene(X, Y, z) {
  const b = BGS[bgi]; vg.fillStyle = b === 'check' ? checker : b; vg.fillRect(X, Y, S.w * z, S.h * z);
  vg.save(); vg.translate(X, Y); vg.scale(z, z); vg.imageSmoothingEnabled = z < 4; vg.imageSmoothingQuality = 'high';
  const e = fx ? Math.min(1, (performance.now() - fx.t) / fx.ms) : 1; if (fx && e >= 1) fx = null; if (fx && fx.kind !== 'wait') draw(); else if (fx) draw();
  // While restoring, the original shows faded behind the cut, so it is clear what can come back.
  if (!showOrig && !S.fresh && !scanning && tool !== 'pan' && (drag?.how || op) === 'add') { vg.globalAlpha = .45; vg.drawImage(S.src, 0, 0); vg.globalAlpha = 1; }
  if (fx?.kind === 'split' && !showOrig) lifted(X, Y, z, e); else
  showOrig ? vg.drawImage(S.orig, 0, 0, S.w, S.h) : vg.drawImage(S.cut, 0, 0); if (S.over && !showOrig) vg.drawImage(S.over, 0, 0, S.w, S.h); // finished tiles, shown as they arrive
  if ($('half').checked && !showOrig) vg.drawImage(S.marks, 0, 0);
  const line = (fn, col = '#fff') => { for (const [w, c] of [[4, '#000'], [2, col]]) { vg.lineWidth = w * devicePixelRatio / z; vg.strokeStyle = c; vg.beginPath(); fn(); vg.stroke(); } };
  boxes.forEach((b, i) => line(() => vg.rect(b.x, b.y, b.w, b.h), i === hot ? '#fff' : '#ffb347'));
  if (scanning) { if (calmly.matches) { vg.fillStyle = 'rgba(20,18,45,.35)'; vg.fillRect(0, 0, S.w, S.h); } else { sweep(z); draw(); } }
  if (fx?.kind === 'flash') { vg.globalAlpha = .75 * (1 - e) ** 1.5; vg.drawImage(fx.img, 0, 0, S.w, S.h); vg.globalAlpha = 1; }
  if (fx?.kind === 'wait') { const s = (performance.now() - fx.t) / 900; for (const o of [0, .5]) { const k = (s + o) % 1; vg.beginPath(); vg.arc(fx.x, fx.y, (8 + 34 * k) * devicePixelRatio / z, 0, 7); vg.lineWidth = 3 * devicePixelRatio / z; vg.strokeStyle = `rgba(255,255,255,${.9 * (1 - k)})`; vg.stroke(); } }
  const loop = drag?.kind === 'rope' || drag?.kind === 'pen' ? drag.pts : trail; if (loop) { const pen = tool === 'pen', col = TONE[drag?.how || trailHow || op]; if (pen) { vg.lineCap = vg.lineJoin = 'round'; vg.globalAlpha = .5; vg.lineWidth = brush(); vg.strokeStyle = col; vg.beginPath(); loop.forEach((p, i) => i ? vg.lineTo(p.x, p.y) : vg.moveTo(p.x, p.y)); if (loop.length === 1) vg.lineTo(loop[0].x + .1, loop[0].y); vg.stroke(); vg.globalAlpha = 1; } else line(() => loop.forEach((p, i) => i ? vg.lineTo(p.x, p.y) : vg.moveTo(p.x, p.y)), col); }
  if (drag?.kind === 'box') { const b = boxOf(drag); line(() => vg.rect(b.x, b.y, b.w, b.h), '#7fe0cf'); }
  if (mouse && !busy && (tool === 'brush' || tool === 'pen')) { vg.globalAlpha = .5; vg.fillStyle = TONE[drag?.how || op]; vg.beginPath(); vg.arc(mouse.x, mouse.y, brush() / 2, 0, 7); vg.fill(); vg.globalAlpha = 1; vg.lineWidth = 1.5 * devicePixelRatio / z; vg.strokeStyle = '#fff'; vg.stroke(); }
  vg.restore();
}
function paint() {
  queued = false; const d = devicePixelRatio, cw = Math.round(stage.clientWidth * d), ch = Math.round(stage.clientHeight * d);
  if (view.width !== cw || view.height !== ch) { view.width = cw; view.height = ch; }
  vg.clearRect(0, 0, cw, ch); if (!S) return; scene(cam.x * d, cam.y * d, cam.z * d);
  // Show the brush size while its slider moves.
  if (ring) { vg.beginPath(); vg.arc(cw / 2, ch / 2, $('size').value / 2 * d, 0, 7); vg.globalAlpha = .5; vg.fillStyle = TONE[op]; vg.fill(); vg.globalAlpha = 1; vg.lineWidth = 2 * d; vg.strokeStyle = '#fff'; vg.stroke(); }
  // Magnifier in the far corner, so a finger never hides the spot being painted.
  if ((drag?.kind === 'brush' || drag?.kind === 'pen') && drag.touch && mouse) {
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
  else if (busy || (e.button && e.button !== 2)) return;
  else if (tool === 'recut') drag = {kind: 'box', a: p, b: p, how: opOf(e)};
  else if (tool === 'lasso' || tool === 'pen') { rope = null; drag = {kind: tool === 'pen' ? 'pen' : 'rope', pts: [p], how: opOf(e), touch}; }
  else if (tool === 'wand' || tool === 'pick') drag = {kind: 'tap', p, how: opOf(e)};
  else { const how = opOf(e) === 'add' ? 'add' : 'take'; drag = {kind: 'brush', last: p, old: S.mask.slice(), touch, how}; dab(p.x, p.y, p.x, p.y); }
});
view.addEventListener('pointermove', e => {
  if (!S) return; if (fingers.has(e.pointerId)) fingers.set(e.pointerId, {x: e.clientX, y: e.clientY});
  if (pinch) { if (fingers.size < 2) return; fitted = false; const p = pair(), c = pinch.cam, z = Math.max(.02, Math.min(32, c.z * p.d / pinch.d)); cam = {z, x: p.x - (pinch.x - c.x) / c.z * z, y: p.y - (pinch.y - c.y) / c.z * z}; return draw(); }
  mouse = at(e);
  if (drag?.kind === 'pan') { fitted = false; cam.x = e.clientX - drag.sx; cam.y = e.clientY - drag.sy; }
  else if (drag?.kind === 'box') drag.b = mouse;
  else if (drag?.kind === 'rope' || drag?.kind === 'pen') { const l = drag.pts.at(-1); if (Math.hypot(l.x - mouse.x, l.y - mouse.y) * cam.z > 3) drag.pts.push(mouse); }
  else if (drag?.kind === 'brush') { dab(drag.last.x, drag.last.y, mouse.x, mouse.y); drag.last = mouse; }
  draw();
});
const end = e => {
  fingers.delete(e.pointerId); if (pinch) { if (!fingers.size) pinch = null; return; }
  const d = drag; drag = null; if (e.pointerType !== 'mouse') mouse = null;
  if (d?.kind === 'brush' && d.area) { S.version = (S.version || 0) + 1; pushPatch(d.old, S.fresh ? all() : d.area, S.fresh); S.fresh = false; setBusy(false); }
  if (e.type === 'pointerup' && d) { const inside = d.p && d.p.x >= 0 && d.p.y >= 0 && d.p.x < S.w && d.p.y < S.h;
    if (d.kind === 'box') recut(boxOf(d), d.how === 'new' ? 'redo' : d.how); else if (d.kind === 'rope') throwRope(d.pts, d.how); else if (d.kind === 'pen') penned(d.pts, d.how); else if (d.kind === 'tap' && inside) tool === 'wand' ? wand(Math.floor(d.p.x), Math.floor(d.p.y), d.how) : press(d.p.x, d.p.y, d.how); }
  draw();
};
view.addEventListener('contextmenu', e => { if (S) e.preventDefault(); });
view.addEventListener('pointerup', end); view.addEventListener('pointercancel', end);
view.addEventListener('pointerleave', () => { if (!drag) { mouse = null; draw(); } });
view.addEventListener('wheel', e => { e.preventDefault(); if (!S) return; fitted = false; const p = at(e), z = Math.max(.02, Math.min(32, cam.z * Math.exp(-e.deltaY * .0015))); cam.x += p.x * (cam.z - z); cam.y += p.y * (cam.z - z); cam.z = z; draw(); }, {passive: false});

/* ---------- controls ---------- */
const NAMES = {pick: 'Tap', lasso: 'Lasso', wand: 'Wand', recut: 'Box cut'};
const HELP = {
  pick: {new: 'Tap a character to keep only them.', add: 'Tap what is missing to bring it back.', take: 'Tap a wrong part to remove it.'},
  lasso: {new: 'Loop around something to keep only that.', add: 'Loop around what is missing.', take: 'Loop around a wrong part.'},
  wand: {new: 'Tap a color to keep only that patch.', add: 'Tap a color to bring that patch back.', take: 'Tap a leftover color to remove it.'},
  recut: {new: 'Drag a box to cut that area again, up close.', add: 'Drag a box around a small missing thing.', take: 'Drag a box around a small wrong thing.'}};
function setTool(t, m) {
  if (t !== tool) rope = null; const paint = t === 'brush' || t === 'pen'; tool = t; main = paint ? m || main || 'erase' : null; if (paint) op = held && !m ? op : main === 'restore' ? 'add' : 'take'; tidy(); view.dataset.with = t;
  all$('[data-main]').forEach(b => b.setAttribute('aria-pressed', b.dataset.main === main)); all$('[data-tool]').forEach(b => b.setAttribute('aria-pressed', b.dataset.tool === t));
  $('mainRow').hidden = $('sizeRow').hidden = !paint; $('extra').hidden = paint || t === 'pan'; $('idle').hidden = t !== 'pan'; $('opts').dataset.on = t;
  $('byAi').setAttribute('aria-pressed', smartly); $('byHand').setAttribute('aria-pressed', !smartly); $('stick').hidden = smartly;
  if (paint) $('help').textContent = smartly ? (main === 'restore' ? 'Draw over what is missing. It is recognized.' : 'Draw over what should go. It is recognized.') : main === 'restore' ? 'Paint to bring the original back.' : 'Paint to erase.';
  else if (HELP[t]) { $('toolName').textContent = NAMES[t]; $('help2').textContent = HELP[t][op]; }
  $('pickRow').hidden = t !== 'pick'; $('tolRow').hidden = t !== 'wand'; $('snapRow').hidden = t !== 'lasso'; draw();
}
all$('[data-main]').forEach(b => b.onclick = () => setMain(main === b.dataset.main ? null : b.dataset.main));
const byWho = v => { smartly = v; store.set('hand', v ? null : '1'); setMain(main || 'erase'); }; $('byAi').onclick = () => byWho(true); $('byHand').onclick = () => byWho(false);
$('back').onclick = () => setTool('pan'); $('one').onclick = () => { $('one').hidden = true; part = false; op = 'new'; setPart(false); setTool('pick'); say('Tap the character you want to keep'); };
all$('[data-op]').forEach(b => b.onclick = () => { setOp(b.dataset.op); if (samOn && op === 'new') setPart(false); }); $('autoAll').onclick = () => { $('sheet').close(); cutAll(); };
$('guide').onclick = () => $('tour').showModal();
// Test modules: one at a time. Picking one uses it from now on.
const ABOUT = {auto: 'The normal cutter. Fastest, and good for most pictures.', loriii: 'Best quality. Three big models look at the picture and settle it together. Takes one to two minutes a picture, so keep this tab in front.', max: 'A bigger automatic cutter. Downloads 65 MB once. Works without a graphics card too, only slower.', toon: 'BiRefNet trained on anime. About 15 to 30 seconds a picture. It gives up on some very busy pictures. Downloads 492 MB once and needs a graphics card.', sam: 'Best when characters overlap. Studies each new picture for about 30 seconds, then a tap takes about 3. Tap the character first, then Add missing parts. Downloads 320 MB once and needs a graphics card.'};
function pickModule(m) { all$('[data-module]').forEach(b => b.setAttribute('aria-pressed', b.dataset.module === m)); $('modAbout').textContent = ABOUT[m]; $('getBest').hidden = true; $('mixRow').hidden = !STRONG[m] || m === 'loriii'; }
function setModel(m) { if (samOn) setPart(false); model = m; samOn = false; pickModule(m); }
all$('[data-tool]').forEach(b => b.onclick = () => { $('sheet').close(); if (!S) return; if (tool === b.dataset.tool) return setTool('pan'); if (main || tool === 'pan') op = b.dataset.tool === 'pick' || S.fresh || b.dataset.tool === 'recut' ? 'new' : 'take'; setTool(b.dataset.tool); });
$('whole').onclick = () => setPart(false); $('piece').onclick = () => setPart(true);
$('stick').onclick = () => { sticky = !sticky; store.set('sticky', sticky ? '1' : null); $('stick').setAttribute('aria-pressed', sticky); }; $('stick').setAttribute('aria-pressed', sticky);
all$('[data-module]').forEach(b => b.onclick = async () => { const m = b.dataset.module; if (busy) return; if (m === 'loriii' && model !== m && !yesBest && !store.get('best')) { pickModule(m); $('modAbout').textContent = ABOUT.loriii + ' It downloads 1.3 GB once and needs a graphics card.' + (/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) ? ' Phones often do not have enough memory for it: the page may reload, and then the normal cutter comes back.' : ''); $('getBest').hidden = false; return; } if (m !== 'loriii') store.set('best', null); $('sheet').close(); if (m === 'sam') { model = 'auto'; pickModule('sam'); await samStart(); if (samOn && S) { op = 'new'; part = false; setPart(false); setTool('pick'); } return; } const same = model === m && !samOn, wasSam = samOn; setModel(m); if (wasSam && m === 'auto') S?.steps?.done; else if (!same) again2(); });
let yesBest = false; $('getBest').onclick = () => { yesBest = true; navigator.storage?.persist?.().catch(() => {}); setModel('auto'); document.querySelector('[data-module=loriii]').click(); };
$('mix').onchange = () => { if (STRONG[model]) again2(); };
all$('[data-close]').forEach(b => b.onclick = () => b.closest('dialog').close());
all$('dialog').forEach(d => d.addEventListener('click', e => { if (e.target === d) d.close(); }));
$('more').onclick = () => $('sheet').showModal();
function upInfo() { all$('[data-f]').forEach(b => { const f = +b.dataset.f, big = !!S && S.w * S.h * f * f > 16.7e6; b.disabled = busy || !S || big; b.lastElementChild.textContent = !S ? '' : big ? 'Too large' : `${S.w * f} x ${S.h * f} px`; }); $('unup').hidden = !S?.prev; $('unup').disabled = busy; }
// Phones get sheets; on a PC the same controls are docked at the side.
function place() { const w = wide.matches; all$('dialog[open]').forEach(d => d.close()); if (w) { stage.insertBefore($('looks'), $('empty')); $('side').append($('opts'), $('panel')); } else { $('grow2').after($('looks')); document.querySelector('footer').prepend($('opts')); $('sheet').append($('panel')); } }
wide.addEventListener('change', place); place();
all$('input[type=range]').forEach(r => { const f = () => r.style.setProperty('--p', (r.value - r.min) / (r.max - r.min) * 100 + '%'); r.addEventListener('input', f); f(); });
// The start picture: drag across it to see a cut.
$('hero').onpointermove = e => { const r = $('hero').getBoundingClientRect(), x = Math.max(0, Math.min(360, (e.clientX - r.left) / r.width * 360)); $('cl').setAttribute('width', x); $('cr').setAttribute('x', x); $('cr').setAttribute('width', 360 - x); $('grip').setAttribute('transform', `translate(${x})`); };
all$('[data-f]').forEach(b => b.onclick = () => { $('sheet').close(); upscale(+b.dataset.f); });
all$('[data-kind]').forEach(b => b.onclick = () => { kind = b.dataset.kind; all$('[data-kind]').forEach(x => x.setAttribute('aria-pressed', x === b)); });
$('unup').onclick = () => { const p = S.prev, o = S.orig; $('sheet').close(); setPicture(p.w, p.h, p.src, p.rgb, p.mask); S.orig = o; S.tint = p.tint; S.fresh = false; prepare(); refresh(all()); fit(); syncUndo(); say(`Back to ${p.w} x ${p.h} px.`); };
$('undo').onclick = () => swap(undo, redo); $('redo').onclick = () => swap(redo, undo);
for (const [id, fn] of [['trim', trim], ['specks', specks], ['haze', haze]]) $(id).onclick = () => { $('sheet').close(); fn(); };
const showBg = () => $('bgb').style.setProperty('--c', BGS[bgi] === 'check' ? 'repeating-conic-gradient(#999 0 25%,#fff 0 50%) 0 0/12px 12px' : BGS[bgi]);
$('bgb').onclick = () => { bgi = (bgi + 1) % BGS.length; showBg(); draw(); };
$('orig').onclick = () => { showOrig = !showOrig; $('orig').setAttribute('aria-pressed', showOrig); draw(); };
// Brush size: the slider, the minus and plus buttons, and [ ] as in Photoshop.
function resize(k) { const el = $('size'), v = +el.value; el.value = k > 0 ? Math.max(v + 2, Math.round(v * 1.15)) : Math.min(v - 2, Math.round(v / 1.15)); el.dispatchEvent(new Event('input')); }
for (const [id, k] of [['less', -1], ['moreSize', 1]]) { let t; const stop = () => clearInterval(t); $(id).onpointerdown = () => { resize(k); stop(); t = setTimeout(() => t = setInterval(() => resize(k), 60), 350); }; $(id).onpointerup = $(id).onpointerleave = $(id).onpointercancel = stop; $(id).onclick = e => { if (!e.detail) resize(k); }; }
let ring = 0, ringEnd; $('size').oninput = () => { $('sizeNo').textContent = $('size').value; store.set('size', $('size').value); if (mouse) return draw(); ring = 1; clearTimeout(ringEnd); ringEnd = setTimeout(() => { ring = 0; draw(); }, 700); draw(); };
$('halo').onchange = () => S && refresh(all()); $('half').onchange = () => { if (!S) return; S.mg.clearRect(0, 0, S.w, S.h); refresh(all()); };
$('light').onchange = () => { store.set('lite', $('light').checked ? '1' : null); again2(); };
$('open').onclick = $('open2').onclick = () => $('file').click();
$('file').onchange = e => { const f = e.target.files[0]; if (f) load(f, f.name); e.target.value = ''; };
addEventListener('dragover', e => e.preventDefault()); addEventListener('drop', e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) load(f, f.name); });
addEventListener('paste', e => { const f = [...e.clipboardData.files].find(f => f.type.startsWith('image/')); if (f) { e.preventDefault(); load(f); } });
addEventListener('keydown', e => { if (e.target.matches('textarea,#name') || document.querySelector('dialog[open]')) return; const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); e.shiftKey ? swap(redo, undo) : swap(undo, redo); } else if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); swap(redo, undo); }
  else if (!e.ctrlKey && !e.metaKey) { const t = {s: 'pick', l: 'lasso', w: 'wand', b: 'recut', v: 'pan'}[k], o = {'1': 'new', '2': 'add', '3': 'take'}[k]; if (!S) return; if (k === '[' || k === ']') resize(k === ']' ? 1 : -1); else if (e.code === 'BracketLeft' || e.code === 'BracketRight') resize(e.code === 'BracketRight' ? 1 : -1); else if (k === 'e') setMain('erase'); else if (k === 'r') setMain('restore'); else if (k === 'm') byWho(!smartly); else if (t) setTool(t); else if (o && !main && tool !== 'pan') setOp(o); else if (k === '0') fit(); } });
// Hold Shift to add or Alt to remove for a moment, like Photoshop.
let held = null; addEventListener('keydown', e => { if (!S || held || e.repeat || tool === 'pan' || !(e.key === 'Shift' || e.key === 'Alt') || e.target.matches('textarea,#name')) return; if (e.key === 'Alt') e.preventDefault(); held = op; setOp(e.key === 'Shift' ? 'add' : 'take'); }); const letGo = () => { if (held) { const h = held; held = null; setOp(h); } }; addEventListener('keyup', e => { if (e.key === 'Shift' || e.key === 'Alt') letGo(); }); addEventListener('blur', letGo);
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
      t.onclick = () => { hot = i; $('report').close(); focusOn(b); if (b.kind !== 'source') setMain(b.kind === 'missing' ? 'restore' : 'erase'); }; return t; }));
    say(''); $('report').showModal(); draw();
  } catch (e) { say(e?.code === 'rate_limited' ? 'Your Claude limit is reached for now. Try the check later.' : 'The AI check did not run. ' + (e?.message || ''), {stay: true}); if (e?.code === 'not_granted') $('ai').hidden = true; }
  finally { setBusy(false); }
};

/* ---------- start ---------- */
// Light mode is only kept when the person chose it. After a real crash it is used for that one visit, and only the second time in a row.
store.set('light', null); $('light').checked = store.get('lite') === '1'; const crashes = store.get('trying') ? +store.get('crashes') + 1 : 0; store.set('trying', null); store.set('crashes', crashes || null); const fell = crashes && store.get('best') && /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent); if (fell) store.set('best', null);
if (crashes > 1) { $('light').checked = true; say('This device ran out of memory twice, so this visit uses light mode. Cuts will be rougher.', {stay: true}); }
addEventListener('pagehide', () => store.set('trying', null)); // leaving or reloading the page is not a crash
setModel(store.get('best') ? 'loriii' : 'auto'); if (fell) { store.set('crashes', null); say('LoRIII Cut was interrupted last time, so the normal cutter is back. You can pick it again under More, Advanced.', {stay: true}); } setTool('pan'); if (store.get('size')) $('size').value = store.get('size'); $('size').dispatchEvent(new Event('input')); ring = 0; showBg(); document.body.dataset.ready = '1';
globalThis.claude?.use?.('downloads').then(d => downloads = d, () => {});
globalThis.claude?.use?.('sample').then(async s => { if (s && (await s.limits()).images) { sample = s; $('ai').hidden = false; } }).catch(() => {});

// Models that are already on this device start warming up right away.
{ const id = ++seq; waiting.set(id, {ok: d => { document.body.dataset.warm = d.cold ? 'cold' : 'yes'; }, no: () => {}, quiet: () => {}}); worker.postMessage({id, heat: true}); }

// Testing is paused. Opening anyway lasts until the page is loaded again.
document.getElementById('anyway').onclick = () => document.getElementById('pause').remove();
