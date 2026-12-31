// The document: opening, drawing, reading text and saving. Nothing about the screen in here.
import * as pdfjs from './vendor/pdfjs/pdf.min.mjs';
const at = p => new URL(p, import.meta.url).href; pdfjs.GlobalWorkerOptions.workerSrc = at('vendor/pdfjs/pdf.worker.min.mjs');
const help = new Worker(at('save.js')), waits = new Map(); let ids = 0;
help.onmessage = e => { const w = waits.get(e.data.id); waits.delete(e.data.id); if ('bad' in e.data) w.no(Object.assign(new Error(e.data.bad), { where: e.data.stack })); else w.ok(e.data.r); };
help.onerror = e => { for (const w of waits.values()) w.no(new Error(e.message || 'the helper stopped')); waits.clear(); };
export const ask = (op, a, move) => new Promise((ok, no) => { const id = ++ids; waits.set(id, { ok, no }); help.postMessage({ id, op, a }, move || []); });
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
export const TextLayer = pdfjs.TextLayer;

// ---- places on a page. Sizes are in points (1/72 inch) from the top left, as the page is seen. A mark's box is turned by a around its middle ----
export const vw = p => p.turn % 180 ? p.h : p.w, vh = p => p.turn % 180 ? p.w : p.h;
export const seen = m => m.a % 180 ? { x: m.x + m.w / 2 - m.h / 2, y: m.y + m.h / 2 - m.w / 2, w: m.h, h: m.w } : { x: m.x, y: m.y, w: m.w, h: m.h };
export const turnMark = (m, h) => { const mx = m.x + m.w / 2, my = m.y + m.h / 2; return { ...m, x: h - my - m.w / 2, y: mx - m.h / 2, a: (m.a + 90) % 360 }; };
export function turnPage(p, by) { let r = p; for (let t = 0; t < by; t += 90) { const h = vh(r); r = { ...r, turn: (r.turn + 90) % 360, marks: r.marks.map(m => turnMark(m, h)) }; } return r; }
export function turnRect(r, turn, w, h) { for (let t = 0; t < turn; t += 90) { r = { x: h - r.y - r.h, y: r.x, w: r.h, h: r.w }; [w, h] = [h, w]; } return r; }
export const inside = (r, x, y, e = 0) => x >= r.x - e && x <= r.x + r.w + e && y >= r.y - e && y <= r.y + r.h + e;
const union = (a, b) => { const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }; };

// ---- text: the same lines on screen and in the saved file ----
export const FONTS = { Sans: [.905, 1.149], Serif: [.891, 1.149], Mono: [.833, 1.133] };
const pen = document.createElement('canvas').getContext('2d'); pen.fontKerning = 'none'; pen.textRendering = 'geometricPrecision';
export const width = (m, s) => { pen.font = `${m.italic ? 'italic ' : ''}${m.bold ? 700 : 400} 100px "Blippy ${m.font}"`; return pen.measureText(s).width * m.size / 100; };
const pad = m => m.back ? .5 : 2, rise = m => FONTS[m.font][0] * m.size, step = m => FONTS[m.font][1] * m.size;
export function lines(m) {
  const max = m.back ? 1e9 : Math.max(4, m.w - pad(m) * 2) + .5, r = [];
  for (const para of m.text.replace(/\r/g, '').split('\n')) { let line = '';
    for (let w of para.match(/ *[^ ]+ *| +/g) || []) {
      if (width(m, (line + w).trimEnd()) <= max) { line += w; continue; }
      if (line) { r.push(line.trimEnd()); line = ''; w = w.trimStart(); }
      while (w.length > 1 && width(m, w.trimEnd()) > max) { let k = 1; while (k < w.length && width(m, w.slice(0, k + 1)) <= max) k++; r.push(w.slice(0, k)); w = w.slice(k); }
      line = w; }
    r.push(line.trimEnd()); }
  return r.map((s, i) => ({ s, x: m.x + pad(m), y: m.y + pad(m) + rise(m) + i * step(m) }));
}
export function fit(m) { if (m.k !== 'text') return m; const l = lines(m), h = l.length * step(m) + pad(m) * 2, r = { ...m }; if (m.back) { r.h = Math.max(m.h0 || 0, h); r.w = Math.max(m.w0 || 0, ...l.map(q => width(m, q.s) + pad(m) * 2)); } else r.h = h;
  if (m.a) { const c = Math.cos(m.a * Math.PI / 180), s = Math.sin(m.a * Math.PI / 180), dx = (r.w - m.w) / 2, dy = (r.h - m.h) / 2; r.x = m.x + m.w / 2 + dx * c - dy * s - r.w / 2; r.y = m.y + m.h / 2 + dx * s + dy * c - r.h / 2; } return r; }

// ---- shapes: outlines as [M|L|C|Z, numbers], used for the screen and for the file ----
const smooth = q => { if (q.length === 1) return [['M', ...q[0]], ['L', q[0][0] + .01, q[0][1]]]; if (q.length === 2) return [['M', ...q[0]], ['L', ...q[1]]]; const r = [['M', ...q[0]]]; let a = q[0]; for (let i = 1; i < q.length - 1; i++) { const c = q[i], b = i === q.length - 2 ? q[i + 1] : [(c[0] + q[i + 1][0]) / 2, (c[1] + q[i + 1][1]) / 2]; r.push(['C', a[0] + (c[0] - a[0]) * 2 / 3, a[1] + (c[1] - a[1]) * 2 / 3, b[0] + (c[0] - b[0]) * 2 / 3, b[1] + (c[1] - b[1]) * 2 / 3, ...b]); a = b; } return r; };
export function shape(m) { const X = v => m.x + v * m.w, Y = v => m.y + v * m.h, r = { line: [], solid: [] };
  if (m.k === 'box') r.line = [['M', X(0), Y(0)], ['L', X(1), Y(0)], ['L', X(1), Y(1)], ['L', X(0), Y(1)], ['Z']];
  else if (m.k === 'oval') { const k = .27614; r.line = [['M', X(1), Y(.5)], ['C', X(1), Y(.5 + k), X(.5 + k), Y(1), X(.5), Y(1)], ['C', X(.5 - k), Y(1), X(0), Y(.5 + k), X(0), Y(.5)], ['C', X(0), Y(.5 - k), X(.5 - k), Y(0), X(.5), Y(0)], ['C', X(.5 + k), Y(0), X(1), Y(.5 - k), X(1), Y(.5)], ['Z']]; }
  else if (m.k === 'check') r.line = [['M', X(.08), Y(.55)], ['L', X(.38), Y(.86)], ['L', X(.93), Y(.14)]];
  else if (m.ink) { const pts = m.ink.map(a => a.map(q => [X(q[0]), Y(q[1])]));
    if (m.k === 'arrow') { const [a, b] = [pts[0][0], pts[0][1]], len = Math.hypot(b[0] - a[0], b[1] - a[1]) || .01, u = [(b[0] - a[0]) / len, (b[1] - a[1]) / len], h = Math.min(len, 6 * (m.scale || 1) + m.stroke * 3), wide = h * .42, e = Math.min(len, m.stroke * 2);
      r.solid = [['M', ...b], ['L', b[0] - u[0] * h - u[1] * wide, b[1] - u[1] * h + u[0] * wide], ['L', b[0] - u[0] * h + u[1] * wide, b[1] - u[1] * h - u[0] * wide], ['Z']]; r.line = [['M', ...a], ['L', b[0] - u[0] * e, b[1] - u[1] * e]]; }
    else r.line = pts.flatMap(smooth); }
  return r; }
export function fromInk(k, strokes, rest) { const all = strokes.flat(), x = Math.min(...all.map(q => q[0])), y = Math.min(...all.map(q => q[1])), w = Math.max(.1, Math.max(...all.map(q => q[0])) - x), h = Math.max(.1, Math.max(...all.map(q => q[1])) - y); return { id: uid(), k, x, y, w, h, a: 0, ink: strokes.map(s => s.map(q => [(q[0] - x) / w, (q[1] - y) / h])), ...rest }; }
const f2 = v => +v.toFixed(2), esc = s => s.replace(/[&<>"]/g, c => '&#' + c.charCodeAt(0) + ';'), d = segs => segs.map(g => g[0] + g.slice(1).map(f2).join(' ')).join('');
export function svg(m, images) { const turn = m.a ? ` transform="rotate(${m.a} ${f2(m.x + m.w / 2)} ${f2(m.y + m.h / 2)})"` : '', box = `x="${f2(m.x)}" y="${f2(m.y)}" width="${f2(m.w)}" height="${f2(m.h)}"`; let s = '';
  if (m.k === 'high') s = `<rect ${box} fill="${m.c}" fill-opacity=".39"/>`; else if (m.k === 'black') s = `<rect ${box} fill="#000"/>`;
  else if (m.k === 'pic') s = `<image ${box} preserveAspectRatio="none" href="${images[m.img].url}"/>`;
  else if (m.k === 'text') s = (m.back ? `<rect ${box} fill="${m.back}"/>` : '') + lines(m).map(l => `<text x="${f2(l.x)}" y="${f2(l.y)}" font-family="Blippy ${m.font}" font-size="${m.size}" font-weight="${m.bold ? 700 : 400}" fill="${m.c}" xml:space="preserve">${esc(l.s)}</text>`).join('');
  else { const o = shape(m); s = (o.line.length ? `<path d="${d(o.line)}" fill="none" stroke="${m.c}" stroke-width="${f2(m.stroke)}" stroke-linecap="round" stroke-linejoin="round"/>` : '') + (o.solid.length ? `<path d="${d(o.solid)}" fill="${m.c}"/>` : ''); }
  return `<g${turn}>${s}</g>`; }

// ---- the file ----
export class NeedsPassword extends Error { }
async function read(bytes, password) {
  const task = pdfjs.getDocument({ data: bytes.slice(), password, cMapUrl: at('vendor/pdfjs/cmaps/'), cMapPacked: true, standardFontDataUrl: at('vendor/pdfjs/standard_fonts/'), useSystemFonts: false, fontExtraProperties: true, wasmUrl: at('vendor/pdfjs/wasm/'), iccUrl: at('vendor/pdfjs/iccs/'), verbosity: 0 });
  try { return await task.promise; } catch (x) { try { await task.destroy(); } catch { /* already gone */ } if (x && x.name === 'PasswordException') throw new NeedsPassword(); throw x; }
}
export class Doc {
  constructor() { this.src = []; this.images = {}; this.texts = new Map(); this.locked = false; this.signed = false; this.why = ''; this.checked = Promise.resolve(); }
  async add(bytes, password) { const pdf = await read(bytes, password), i = this.src.length; this.src.push({ bytes, pdf, pages: [], notes: [] }); return i; }
  page(s, i) { const f = this.src[s]; return f.pages[i] ||= f.pdf.getPage(i + 1); }
  async pagesOf(s) { const all = await Promise.all(Array.from({ length: this.src[s].pdf.numPages }, (_, i) => this.page(s, i))); return all.map((p, i) => { const v = this.view(p, 0, 1); return { id: uid(), src: s, i, turn: 0, w: v.width, h: v.height, marks: [] }; }); }
  view(p, turn, scale) { return p.getViewport({ scale: scale / (p.userUnit || 1), rotation: (p.rotate + turn) % 360 }); }
  static async open(bytes, password) {
    const o = new Doc(); await o.add(bytes, password); const pages = await o.pagesOf(0), allowed = await o.src[0].pdf.getPermissions(), kept = !!allowed && ![...allowed].includes(pdfjs.PermissionFlag.MODIFY_CONTENTS);
    // whether it can be changed is worked out while the first page is already on the screen
    o.checked = kept ? (o.locked = true, o.why = 'Its owner locked it against changes.', Promise.resolve()) : (async () => { try { const r = await ask('look', { bytes, password: allowed ? password || '' : undefined }); if (r.pages !== pages.length) throw new Error('page count'); if (r.clean) { const again = await read(r.clean); if (again.numPages !== pages.length) throw new Error('page count without the password'); await again.loadingTask.destroy(); o.src[0].bytes = r.clean; o.opened = true; } o.signed = r.signed; o.src[0].notes = r.notes; o.texts.clear(); } catch (x) { o.locked = true; o.why = 'It’s built in a way Blippy can’t change safely.'; o.problem = x; } })();
    return [o, pages];
  }
  // a PDF or a picture, ready to add as pages
  async extra(bytes) { const s = await this.add(bytes); try { const r = await ask('look', { bytes }); this.src[s].notes = r.notes; return await this.pagesOf(s); } catch (x) { this.src.pop(); throw x; } }
  close() { for (const s of this.src) s.pdf.loadingTask.destroy().catch(() => { }); for (const k in this.images) URL.revokeObjectURL(this.images[k].url); }
  // draws a page, or with cut only that part of it
  draw(p, s, turn, scale, cut) { const v = this.view(p, turn, scale), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(cut ? cut.w : v.width)); c.height = Math.max(1, Math.round(cut ? cut.h : v.height)); const t = p.render({ canvas: c, viewport: v, transform: cut ? [1, 0, 0, 1, -cut.x, -cut.y] : undefined, background: '#fff' }); return { canvas: c, promise: t.promise, cancel: () => t.cancel() }; }

  // every letter on a page in the order it was written, placed as the page is seen before any turning here
  letters(s, i) { const k = s + '/' + i; if (!this.texts.has(k)) this.texts.set(k, this.readText(s, i)); return this.texts.get(k); }
  async readText(s, i) {
    const p = await this.page(s, i), v = this.view(p, 0, 1), t = await p.getTextContent({ disableNormalization: true }), out = []; let last = null, line = 0;
    for (const [no, it] of t.items.entries()) { if (!it.str || !it.str.trim()) continue; const m = pdfjs.Util.transform(v.transform, it.transform), size = Math.hypot(m[2], m[3]) || 10, long = it.width * v.scale * (p.userUnit || 1), ang = Math.atan2(m[1], m[0]), ux = Math.cos(ang), uy = Math.sin(ang), flat = Math.abs(ang) < .02, st = t.styles[it.fontName] || {};
      pen.font = `100px ${st.fontFamily || 'sans-serif'}`; const chars = [...it.str], ws = chars.map(c => pen.measureText(c).width || 1), sum = ws.reduce((a, b) => a + b, 0) || 1; let go = 0, blank = false;
      chars.forEach((c, n) => { const a = go, b = go += ws[n] / sum * long; if (!c.trim()) { blank = true; return; } const x = m[4] + ux * a, y = m[5] + uy * a, X = m[4] + ux * b, Y = m[5] + uy * b, w = Math.max(.5, b - a); let r;
        if (flat) r = { x, y: y - size * .92, w, h: size * 1.16 }; else { const px = uy * size, py = -ux * size, xs = [x, X, x + px, X + px], ys = [y, Y, y + py, Y + py]; r = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }; }
        const far = last ? Math.hypot(x - last.ex, y - last.ey) : 0, same = last && last.flat === flat && (flat ? Math.abs(y - last.base) < Math.max(1.5, size * .35) && x >= last.ex - size * .5 : Math.abs(ang - last.ang) < .05 && far < size * 3); if (last && !same) line++;
        const g = { s: c, r, line, size, base: y, ex: X, ey: Y, ang, flat, item: no, font: it.fontName, family: st.fontFamily || '', gap: !!last && (blank || !same || far > size * .2) }; blank = false; out.push(g); last = g; }); }
    return this.uncovered(out, this.src[s].notes[i], p, v);
  }
  // leaves out the words that Fix text covered in an earlier save (see remember in save.js)
  uncovered(all, note, p, v) { if (!note) return all; try { const hide = new Set(); let end = all.length;
      for (const part of note.split('|').reverse()) { const s = part.split(';'), was = +s[0]; end -= +s[1]; const turn = (p.rotate - was + 360) % 360, W = turn % 180 ? v.height : v.width, H = turn % 180 ? v.width : v.height;
        for (const q of s.slice(2)) { const a = q.split(',').map(Number), b = turnRect({ x: a[0], y: a[1], w: a[2], h: a[3] }, turn, W, H); for (let k = 0; k < end; k++) { const r = all[k].r; if (inside(b, r.x + r.w / 2, r.y + r.h / 2)) hide.add(k); } } }
      return all.filter((_, k) => !hide.has(k)); } catch { return all; } }
  // the same text for choosing words with a long press, without the ones that are covered
  async selectable(p) { const pg = await this.page(p.src, p.i), t = await pg.getTextContent({ disableNormalization: true }), v = this.view(pg, p.turn, 1), k = p.src + "/" + p.i, live = p.marks.filter(m => m.back || m.k === "black").map(seen); const keep = this.src[p.src].notes[p.i] ? new Set((await this.letters(p.src, p.i)).map(g => g.item)) : null;
    return { ...t, items: t.items.filter((it, n) => { if (!it.str) return true; if (keep && it.str.trim() && !keep.has(n)) return false; if (!live.length) return true; const m = pdfjs.Util.transform(v.transform, it.transform), len = it.width * v.scale * (pg.userUnit || 1) / 2, a = Math.atan2(m[1], m[0]), x = m[4] + Math.cos(a) * len, y = m[5] + Math.sin(a) * len; return !live.some(r => inside(r, x, y, 1)); }) }; }
  async lettersOf(p) { const l = await this.letters(p.src, p.i); return p.turn ? l.map(g => ({ ...g, r: turnRect(g.r, p.turn, p.w, p.h) })) : l; }

  async find(pages, words, going) { const q = words.trim().toLowerCase(), hits = []; let any = false; if (!q) return { hits, any: true };
    for (const p of pages) { if (going && !going()) return null; const g = await this.lettersOf(p); if (g.length) any = true; let s = ''; const map = []; g.forEach((c, i) => { if (i && c.gap) { s += ' '; map.push(-1); } const low = c.s.toLowerCase(); for (const _ of low) map.push(i); s += low; });
      const flat = []; { let k = 0; for (const c of s) { for (let j = 0; j < c.length; j++) flat.push(map[k]); k++; } } const covers = p.marks.filter(m => m.back || m.k === 'black').map(seen);
      for (let k = s.indexOf(q); k >= 0; k = s.indexOf(q, k + 1)) { const rects = []; let line = -1; for (let j = k; j < k + q.length; j++) if (flat[j] >= 0) { const c = g[flat[j]]; if (c.line !== line) { rects.push(c.r); line = c.line; } else rects[rects.length - 1] = union(rects[rects.length - 1], c.r); } if (rects.length && !covers.some(c => inside(c, rects[0].x + rects[0].w / 2, rects[0].y + rects[0].h / 2))) hits.push({ page: p.id, rects }); }
      for (const m of p.marks) if (m.k === 'text' && m.text.toLowerCase().includes(q)) hits.push({ page: p.id, rects: [seen(m)] }); }
    return { hits, any }; }
  // whole words between two places, one box per line
  static words(g, a, b) { if (a > b) [a, b] = [b, a]; while (a > 0 && !g[a].gap && g[a - 1].line === g[a].line) a--; while (b < g.length - 1 && !g[b + 1].gap && g[b + 1].line === g[b].line) b++; const r = []; let line = null; for (let i = a; i <= b; i++) if (g[i].line !== line) { r.push(g[i].r); line = g[i].line; } else r[r.length - 1] = union(r[r.length - 1], g[i].r); return r; }

  // the line of text at a letter, ready to retype. Colors are read from the page itself
  async fix(p, g, i) { const k = g[i]; let a = i, b = i; const next = (u, v) => u.line === v.line && v.r.x - (u.r.x + u.r.w) < k.size * 1.2; while (a > 0 && next(g[a - 1], g[a])) a--; while (b < g.length - 1 && next(g[b], g[b + 1])) b++;
    const run = g.slice(a, b + 1), x0 = Math.min(...run.map(q => q.r.x)), x1 = Math.max(...run.map(q => q.r.x + q.r.w)); let text = run.map((q, n) => (n && q.gap ? ' ' : '') + q.s).join(''); const pg = await this.page(p.src, p.i); let label = ''; try { label = pg.commonObjs.get(k.font).name || ''; } catch { /* not drawn yet */ }
    const font = /cour|mono|consol/i.test(label) || k.family === 'monospace' ? 'Mono' : /times|serif|roman|georgia|garamond|cambria|palatino|book/i.test(label.replace(/sans.?serif/i, '')) || (!label && k.family === 'serif') ? 'Serif' : 'Sans', bold = /bold|black|heavy|semibold|demi/i.test(label), m = { id: uid(), k: 'text', a: 0, font, bold, text, size: k.size }; const natural = width(m, text), room = x1 - x0; m.size = Math.round(k.size * Math.min(1, Math.max(.8, room / natural)) * 10) / 10;
    m.back = '#ffffff'; m.x = x0 - pad(m); m.y = k.base - rise(m) - pad(m); m.w = m.w0 = room + 1.5; m.h = m.h0 = step(m) + 1; const c = await this.colors(pg, { x: x0 - 2, y: k.base - k.size * .95, w: room + 4, h: k.size * 1.25 }); m.back = c.back; m.c = c.ink; return m; }
  async colors(pg, r) { const s = Math.min(6, 1400 / Math.max(r.w, r.h)), o = this.draw(pg, 0, 0, s, { x: r.x * s, y: r.y * s, w: Math.max(2, r.w * s), h: Math.max(2, r.h * s) }); await o.promise; const q = o.canvas.getContext('2d').getImageData(0, 0, o.canvas.width, o.canvas.height).data, tally = new Map(); for (let i = 0; i < q.length; i += 4) { const k = q[i] << 16 | q[i + 1] << 8 | q[i + 2]; tally.set(k, (tally.get(k) || 0) + 1); }
    const all = [...tally].sort((a, b) => b[1] - a[1]), back = all[0][0], far = k => Math.abs((k >> 16) - (back >> 16)) + Math.abs((k >> 8 & 255) - (back >> 8 & 255)) + Math.abs((k & 255) - (back & 255)), top = Math.max(...all.map(a => far(a[0]))), ink = all.filter(a => far(a[0]) >= top * .9).sort((a, b) => b[1] - a[1])[0][0], hex = k => '#' + k.toString(16).padStart(6, '0'); return { back: hex(back), ink: top < 60 ? '#1c2226' : hex(ink) }; }

  // Black out: the page becomes a picture with the black burned in, so nothing is left underneath
  async flat(p, kind) { const pg = await this.page(p.src, p.i), W = vw(p), H = vh(p), s = Math.min(200 / 72, 5000 / Math.max(W, H)), o = this.draw(pg, 0, p.turn, s); await o.promise; const c = o.canvas.getContext('2d'); c.setTransform(s, 0, 0, s, 0, 0); for (const m of p.marks) if (m.k !== 'black') await this.burn(c, m); c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = '#000'; for (const m of p.marks) if (m.k === 'black') { const b = seen(m); c.fillRect(b.x * s, b.y * s, b.w * s, b.h * s); } const blob = await new Promise(r => o.canvas.toBlob(r, kind === 'png' ? 'image/png' : 'image/jpeg', kind ? .92 : .88)); if (!blob) throw new Error('page picture'); return new Uint8Array(await blob.arrayBuffer()); }
  // draws a mark into a page picture, so nothing typed or drawn under a black-out stays in the file
  async burn(c, m) { c.save(); if (m.a) { const x = m.x + m.w / 2, y = m.y + m.h / 2; c.translate(x, y); c.rotate(m.a * Math.PI / 180); c.translate(-x, -y); }
    if (m.k === 'high') { c.globalAlpha = .39; c.fillStyle = m.c; c.fillRect(m.x, m.y, m.w, m.h); } else if (m.k === 'pic') { const q = this.images[m.img], b = await createImageBitmap(new Blob([q.bytes])); c.drawImage(b, m.x, m.y, m.w, m.h); b.close(); }
    else if (m.k === 'text') { if (m.back) { c.fillStyle = m.back; c.fillRect(m.x, m.y, m.w, m.h); } c.fillStyle = m.c; c.font = `${m.bold ? 700 : 400} ${m.size}px "Blippy ${m.font}"`; c.textBaseline = 'alphabetic'; for (const l of lines(m)) c.fillText(l.s, l.x, l.y); }
    else { const o = shape(m); c.strokeStyle = c.fillStyle = m.c; c.lineWidth = m.stroke; c.lineCap = c.lineJoin = 'round'; if (o.line.length) c.stroke(new Path2D(d(o.line))); if (o.solid.length) c.fill(new Path2D(d(o.solid))); } c.restore(); }
  async build(pages) {
    if (!pages.length) throw new Error('There are no pages to save.'); const list = [], images = {};
    for (const p of pages) { const black = p.marks.some(m => m.k === 'black'), marks = (black ? [] : p.marks).map(m => { if (m.k === 'pic') images[m.img] = { bytes: this.images[m.img].bytes, type: this.images[m.img].type }; return { ...m, seen: seen(m), ...(m.k === 'text' ? { lines: lines(m) } : shape(m)), ink: undefined }; }); list.push({ src: p.src, i: p.i, turn: p.turn, vw: vw(p), vh: vh(p), marks, flat: black ? await this.flat(p) : null }); }
    const used = new Set(list.map(p => p.src)), bytes = await ask('build', { sources: this.src.map((s, i) => i === 0 || used.has(i) ? s.bytes : new Uint8Array()), pages: list, images });
    const again = await read(bytes); const count = again.numPages; await again.loadingTask.destroy(); if (count !== pages.length) throw new Error('The saved copy didn’t check out.'); return bytes; }
}
