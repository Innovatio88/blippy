// Works on scanned photos in the background, so the screen keeps moving.
import { find, ratio, paper, flatten, clean } from './scanmath.js';
let last = null; // the photo used last stays open, so trying another look is quick
const canvas = (w, h) => { const c = new OffscreenCanvas(Math.max(1, Math.round(w)), Math.max(1, Math.round(h))), g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; return [c, g]; };
async function photo({ key, bytes }) { if (last && last.key === key) return last; if (last) last.b.close(); last = null; const b = await createImageBitmap(new Blob([bytes])); return last = { key, b, w: b.width, h: b.height }; }
function pixels(p, k) { if (p.k === k) return p; const [c, g] = canvas(p.w * k, p.h * k); g.drawImage(p.b, 0, 0, c.width, c.height); p.px = g.getImageData(0, 0, c.width, c.height).data; p.pw = c.width; p.ph = c.height; p.k = k; return p; }
const ops = {
  async find(a) { const p = await photo(a), k = 480 / Math.max(p.w, p.h), [c, g] = canvas(p.w * k, p.h * k); g.drawImage(p.b, 0, 0, c.width, c.height); const r = find(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height); return { w: p.w, h: p.h, sure: !!r && r.sure, quad: r && r.quad.map(q => [q[0] * p.w / c.width, q[1] * p.h / c.height]) }; },
  // the finished page as a JPEG, at most `most` pixels long, and its size on paper in points
  async make(a) { const p = await photo(a), mid = [0, 1].map(v => a.quad.reduce((s, c) => s + c[v] / 4, 0)), edge = (c, v) => { const m = v ? p.h : p.w; return c[v] < 3 || c[v] > m - 3 ? c[v] : c[v] + (mid[v] - c[v]) * .009; }, q = a.quad.map(c => [edge(c, 0), edge(c, 1)]), side = (i, j) => Math.hypot(q[i][0] - q[j][0], q[i][1] - q[j][1]), whole = [[0, 0], [p.w, 0], [p.w, p.h], [0, p.h]].every((c, i) => Math.hypot(c[0] - q[i][0], c[1] - q[i][1]) < 3), long = Math.max(p.w, p.h);
    const [pw, ph] = whole ? [p.w * 792 / long, p.h * 792 / long] : paper(ratio(q, p.w, p.h)), real = Math.max(side(0, 1), side(2, 3), side(1, 2), side(3, 0)), size = Math.min(a.most, Math.max(200, real)), w = Math.max(8, Math.round(pw * size / Math.max(pw, ph))), h = Math.max(8, Math.round(ph * size / Math.max(pw, ph)));
    const k = Math.min(1, 1.5 * size / real), s = pixels(p, k), out = clean(flatten(s.px, s.pw, s.ph, q.map(c => [c[0] * s.pw / p.w, c[1] * s.ph / p.h]), w, h), w, h, a.look), flip = a.turn % 180, [c1, g1] = canvas(w, h), [c, g] = canvas(flip ? h : w, flip ? w : h); g1.putImageData(new ImageData(out, w, h), 0, 0);
    g.translate(c.width / 2, c.height / 2); g.rotate(a.turn * Math.PI / 180); g.drawImage(c1, -w / 2, -h / 2); const blob = await c.convertToBlob({ type: 'image/jpeg', quality: a.most > 1500 ? .84 : .8 }); return { bytes: new Uint8Array(await blob.arrayBuffer()), w: c.width, h: c.height, pw: flip ? ph : pw, ph: flip ? pw : ph }; },
  async drop() { if (last) last.b.close(); last = null; return true; },
};
let line = Promise.resolve(); onmessage = e => { const { id, op, a } = e.data; line = line.then(async () => { try { postMessage({ id, r: await ops[op](a) }); } catch (x) { postMessage({ id, bad: String(x && x.message || x) }); } }); };
