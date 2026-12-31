// Runs beside the page, so the screen never freezes: checks whether a PDF can be changed, and builds the finished file.
importScripts('vendor/pdf-lib.min.js', 'vendor/fontkit.umd.min.js');
// pdf-lib asks for the finished font with encode(); this fontkit hands it over as a stream
const fontMaker = { create(...a) { const f = fontkit.create(...a), make = f.createSubset; f.createSubset = function () { const s = make.call(this), encode = s.encode; s.encode = to => to ? encode.call(s, to) : new Promise((ok, no) => { const l = []; s.encodeStream().on("data", b => l.push(b)).on("end", () => { const r = new Uint8Array(l.reduce((n, b) => n + b.length, 0)); let i = 0; for (const b of l) { r.set(b, i); i += b.length; } ok(r); }).on("error", no); }); return s; }; return f; } };
const L = PDFLib, name = s => L.PDFName.of(s), NOTE = name('BlippyFix'), fonts = {};
const FILES = { Sans: 'LiberationSans', Serif: 'LiberationSerif', Mono: 'LiberationMono' };
const fontBytes = async key => fonts[key] ||= new Uint8Array(await (await fetch('fonts/' + key + '.ttf')).arrayBuffer());
const fontKey = m => (FILES[m.font] || FILES.Sans) + (m.italic ? m.bold ? '-BoldItalic' : '-Italic' : m.bold ? '-Bold' : '-Regular');
const n = v => { const s = (+v).toFixed(3); return s.includes('.') ? s.replace(/\.?0+$/, '') : s; };
const open = (bytes, password) => L.PDFDocument.load(bytes, { password, updateMetadata: false });

const ops = {
  // can it be changed? With a password, also hands back a copy without it
  async look({ bytes, password }) {
    const d = await open(bytes, password), form = d.context.lookup(d.catalog.get(name('AcroForm'))), flags = form instanceof L.PDFDict && d.context.lookup(form.get(name('SigFlags')));
    const notes = d.getPages().map(p => { const v = d.context.lookup(p.node.get(NOTE)); return v && v.decodeText ? v.decodeText() : ''; });
    const clean = password === undefined ? null : await d.save({ addDefaultPage: false, updateFieldAppearances: false });
    return [{ pages: d.getPageCount(), signed: !!(flags && flags.asNumber && flags.asNumber() & 1), notes, clean }, clean ? [clean.buffer] : []];
  },
  // letters a font doesn't have would be saved as empty boxes
  async missing({ font, bold, text }) {
    const f = fontkit.create(await fontBytes(fontKey({ font, bold }))); return [[...new Set([...text].filter(c => c.trim() && !f.hasGlyphForCodePoint(c.codePointAt(0))))].join('')];
  },
  // a picture as a one-page PDF
  async picture({ bytes, type, w, h }) {
    const d = await L.PDFDocument.create(), im = type === 'png' ? await d.embedPng(bytes) : await d.embedJpg(bytes), k = Math.min((w > h ? 792 : 612) / w, (w > h ? 612 : 792) / h), p = d.addPage([w * k, h * k]);
    p.drawImage(im, { x: 0, y: 0, width: w * k, height: h * k }); const b = await d.save(); return [b, [b.buffer]];
  },
  // pages laid out by word.js, drawn into a new PDF
  async paint({ pages, images }) {
    const d = await L.PDFDocument.create(), fonts = {}, pics = {}; d.registerFontkit(fontMaker);
    for (const w of pages) { const p = d.addPage([w.w, w.h]), H = w.h, keys = {}, out = [], box = o => `${n(o.x)} ${n(H - o.y - o.h)} ${n(o.w)} ${n(o.h)}`;
      for (const o of w.items) {
        if (o.t === 'r') out.push(`${rgb(o.c)} rg ${box(o)} re f`);
        else if (o.t === 'l') out.push(`q ${rgb(o.c)} RG ${n(o.w)} w ${o.dash ? `[${n(o.w * 3)} ${n(o.w * 2)}] 0 d ` : ''}${n(o.x)} ${n(H - o.y)} m ${n(o.x2)} ${n(H - o.y2)} l S Q`);
        else if (o.t === 't') { const k = fontKey(o.m), f = fonts[k] ||= await d.embedFont(await fontBytes(k), { subset: true, features: { liga: false, clig: false, kern: false } }); keys[k] ||= p.node.newFontDictionary(f.name, f.ref); out.push(`BT ${rgb(o.c || '#000000')} rg ${keys[k]} ${n(o.m.size)} Tf ${o.a ? [Math.cos(o.a * Math.PI / 180), Math.sin(o.a * Math.PI / 180), -Math.sin(o.a * Math.PI / 180), Math.cos(o.a * Math.PI / 180)].map(q => q.toFixed(5)).join(' ') : '1 0 0 1'} ${n(o.x)} ${n(H - o.y)} Tm ${f.encodeText(o.s)} Tj ET`); }
        else if (o.t === 'i') { const m = images[o.key]; if (!(o.key in pics)) { try { pics[o.key] = m.type === 'png' ? await d.embedPng(m.bytes) : await d.embedJpg(m.bytes); } catch { pics[o.key] = null; } } if (!pics[o.key]) { out.push(`0.9 g ${box(o)} re f`); continue; } const k = 'pic' + o.key; keys[k] ||= p.node.newXObject('Pic', pics[o.key].ref); out.push(`q ${n(o.w)} 0 0 ${n(o.h)} ${n(o.x)} ${n(H - o.y - o.h)} cm ${keys[k]} Do Q`); } }
      p.node.addContentStream(d.context.register(d.context.flateStream(out.join('\n') + '\n'))); }
    const b = await d.save({ addDefaultPage: false }); return [b, [b.buffer]];
  },
  async build(a) { const b = await build(a); return [b, [b.buffer]]; },
};
onmessage = async e => { const { id, op, a } = e.data; try { const [r, t] = await ops[op](a); postMessage({ id, r }, t || []); } catch (x) { postMessage({ id, bad: String(x && x.message || x), stack: String(x && x.stack || '').slice(0, 600) }); } };

// The finished PDF. Pages that were taken out, and words under black boxes, are not in it: those cases start a new file instead of changing the old one.
async function build({ sources, pages, images }) {
  const src = sources.map(() => null), load = async i => src[i] ||= await open(sources[i]);
  const first = await load(0), whole = new Set(pages.filter(p => p.src === 0 && !p.flat).map(p => p.i)).size === first.getPageCount();
  const d = whole ? first : await L.PDFDocument.create(); d.registerFontkit(fontMaker);
  // bring over what comes from other files, one file at a time so shared fonts and pictures are kept once
  const got = new Map();
  for (const s of [...new Set(pages.map(p => p.src))]) {
    if (whole && s === 0) { first.getPages().forEach((p, i) => got.set('0/' + i, p)); continue; }
    const want = pages.filter(p => p.src === s && !p.flat).map(p => p.i); if (!want.length) continue;
    const from = await load(s), all = from.getPages(); want.forEach(i => detach(from, all[i]));
    (await d.copyPages(from, want)).forEach((p, k) => got.set(s + '/' + want[k], p));
  }
  const order = pages.filter(p => p.src === 0 && !p.flat).map(p => p.i), moved = whole && order.some((v, k) => v !== k);
  if (moved) { d.getPages().forEach(inherit); for (let k = d.getPageCount(); k--;) d.removePage(k); }
  const pen = { d, images, fonts: {}, pics: {} };
  for (let k = 0; k < pages.length; k++) {
    const w = pages[k]; let p;
    if (w.flat) { p = d.insertPage(k, [w.vw, w.vh]); const im = await d.embedJpg(w.flat); p.drawImage(im, { x: 0, y: 0, width: w.vw, height: w.vh }); await stamp(pen, p, { ...w, turn: 0 }); continue; }
    p = got.get(w.src + '/' + w.i); if (!whole || w.src !== 0 || moved) d.insertPage(k, p); await stamp(pen, p, w);
  }
  if (d.getPageCount() !== pages.length) throw new Error('page count');
  if (!whole) { const leaves = d.context.enumerateIndirectObjects().filter(([, o]) => o instanceof L.PDFDict && o.get(name('Type')) === name('Page')).length; if (leaves !== pages.length) throw new Error('A removed page was still in the file.'); }
  return d.save({ addDefaultPage: false, updateFieldAppearances: false });
}
function inherit(p) { for (const k of ['Resources', 'MediaBox', 'CropBox', 'Rotate']) if (!p.node.get(name(k))) { const v = p.node.getInheritableAttribute(name(k)); if (v) p.node.set(name(k), v); } }

// Links and form fields can point at other pages and drag them along. Links to pages go, and form fields stay as what they show.
function detach(d, p) {
  const c = d.context, list = p.node.Annots(); if (!list) return; const keep = [];
  for (let i = 0; i < list.size(); i++) {
    const ref = list.get(i), a = c.lookup(ref); if (!(a instanceof L.PDFDict)) continue; const kind = String(a.get(name('Subtype')));
    if (kind === '/Widget') { try { show(d, p, a); } catch (x) { /* a field without a look of its own */ } continue; }
    if (kind === '/Popup') continue;
    const act = c.lookup(a.get(name('A'))); if (kind === '/Link' && !(act instanceof L.PDFDict && act.get(name('S')) === name('URI'))) continue;
    for (const k of ['P', 'Parent', 'Popup', 'IRT', 'Dest', 'AA']) a.delete(name(k)); if (act instanceof L.PDFDict) act.delete(name('Next')); keep.push(ref);
  }
  if (keep.length) p.node.set(name('Annots'), c.obj(keep)); else p.node.delete(name('Annots')); for (const k of ['B', 'AA', 'StructParents']) p.node.delete(name(k));
}
function show(d, p, a) {
  const c = d.context; if (((c.lookup(a.get(name('F'))) || { asNumber: () => 0 }).asNumber() & 2)) return;
  let ap = c.lookup(a.get(name('AP'))); if (!ap) return; let ref = ap.get(name('N')), look = c.lookup(ref); if (look instanceof L.PDFDict && !(look instanceof L.PDFStream)) { ref = look.get(a.get(name('AS')) || name('Off')); look = c.lookup(ref); } if (!(look instanceof L.PDFStream)) return;
  const nums = o => { const r = c.lookup(o); return r ? r.asArray().map(v => c.lookup(v).asNumber()) : null; }, r = nums(a.get(name('Rect'))), b = nums(look.dict.get(name('BBox'))), m = nums(look.dict.get(name('Matrix'))) || [1, 0, 0, 1, 0, 0]; if (!r || !b) return;
  const xs = [], ys = []; for (const x of [b[0], b[2]]) for (const y of [b[1], b[3]]) { xs.push(m[0] * x + m[2] * y + m[4]); ys.push(m[1] * x + m[3] * y + m[5]); }
  const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0; if (!w || !h) return; const sx = Math.abs(r[2] - r[0]) / w, sy = Math.abs(r[3] - r[1]) / h, key = p.node.newXObject('Field', ref);
  p.node.addContentStream(c.register(c.flateStream(`q ${n(sx)} 0 0 ${n(sy)} ${n(Math.min(r[0], r[2]) - x0 * sx)} ${n(Math.min(r[1], r[3]) - y0 * sy)} cm ${key} Do Q\n`)));
}

const rgb = c => [1, 3, 5].map(i => n(parseInt(c.slice(i, i + 2), 16) / 255)).join(' ');
async function stamp(pen, p, w) {
  const r = (((p.getRotation().angle + w.turn) % 360) + 360) % 360; if (w.turn) p.setRotation(L.degrees(r)); if (!w.marks.length) return; remember(pen.d, p, w, r);
  const mb = p.getMediaBox(), cb = p.getCropBox(), x0 = Math.max(mb.x, cb.x), y0 = Math.max(mb.y, cb.y), x1 = Math.min(mb.x + mb.width, cb.x + cb.width), y1 = Math.min(mb.y + mb.height, cb.y + cb.height);
  const place = r === 0 ? [1, 0, 0, 1, x0, y0] : r === 90 ? [0, 1, -1, 0, x1, y0] : r === 180 ? [-1, 0, 0, -1, x1, y1] : [0, -1, 1, 0, x0, y1];
  let s = `q ${place.map(n).join(' ')} cm\n`; for (const m of w.marks) s += await draw(pen, p, m, w.vh); s += 'Q\n'; p.node.addContentStream(pen.d.context.register(pen.d.context.flateStream(s)));
}
// one mark, in a page whose zero is at the bottom left. The page itself measures from the top
async function draw(pen, p, m, H) {
  const mx = m.x + m.w / 2, my = H - m.y - m.h / 2, t = -m.a * Math.PI / 180, cos = Math.cos(t), sin = Math.sin(t); let s = 'q ';
  if (m.a) s += [cos, sin, -sin, cos, mx - cos * mx + sin * my, my - sin * mx - cos * my].map(v => (+v).toFixed(5)).join(' ') + ' cm ';
  const box = `${n(m.x)} ${n(H - m.y - m.h)} ${n(m.w)} ${n(m.h)} re`, path = segs => segs.map(g => { const v = g.slice(1); for (let i = 1; i < v.length; i += 2) v[i] = H - v[i]; return v.map(n).join(' ') + ' ' + { M: 'm', L: 'l', C: 'c', Z: 'h' }[g[0]]; }).join(' ');
  if (m.k === 'high') s += `${p.node.newExtGState('See', pen.d.context.obj({ Type: 'ExtGState', ca: .39 }))} gs ${rgb(m.c)} rg ${box} f `;
  else if (m.k === 'black') s += `0 g ${box} f `;
  else if (m.k === 'pic') { const im = pen.pics[m.img] ||= pen.images[m.img].type === 'png' ? await pen.d.embedPng(pen.images[m.img].bytes) : await pen.d.embedJpg(pen.images[m.img].bytes); s += `${n(m.w)} 0 0 ${n(m.h)} ${n(m.x)} ${n(H - m.y - m.h)} cm ${p.node.newXObject('Pic', im.ref)} Do `; }
  else if (m.k === 'text') {
    if (m.back) s += `${rgb(m.back)} rg ${box} f `; const k = fontKey(m), f = pen.fonts[k] ||= await pen.d.embedFont(await fontBytes(k), { subset: true, features: { liga: false, clig: false, kern: false } }), key = p.node.newFontDictionary(f.name, f.ref); s += `${rgb(m.c)} rg `;
    for (const l of m.lines) if (l.s.trim()) s += `BT ${key} ${n(m.size)} Tf 1 0 0 1 ${n(l.x)} ${n(H - l.y)} Tm ${f.encodeText(l.s)} Tj ET `;
  } else { s += `1 J 1 j ${rgb(m.c)} RG ${rgb(m.c)} rg ${n(m.stroke)} w `; if (m.line.length) s += path(m.line) + ' S '; if (m.solid.length) s += path(m.solid) + ' f '; }
  return s + 'Q\n';
}
// Fix text covers the old words. This note in the page says where, so Blippy (here and on Windows) skips them when it reads the page again:
// one part per save: how the page was turned; how many letters were added; the covered places
function remember(d, p, w, r) {
  const v = d.context.lookup(p.node.get(NOTE)), old = v && v.decodeText ? v.decodeText() : '', text = w.marks.filter(m => m.k === 'text'), fixed = text.filter(m => m.back); if (!old && !fixed.length) return;
  const count = text.reduce((a, m) => a + m.lines.reduce((b, l) => b + [...l.s].filter(c => c.trim()).length, 0), 0), two = q => String(+q.toFixed(2));
  p.node.set(NOTE, L.PDFString.of((old ? old + '|' : '') + r + ';' + count + fixed.map(m => ';' + [m.seen.x, m.seen.y, m.seen.w, m.seen.h].map(two).join(',')).join('')));
}
