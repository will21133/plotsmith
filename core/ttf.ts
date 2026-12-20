// Minimal TrueType reader: character map, advance widths and glyph outlines.
// Used to draw text as vector outlines in PDF export, so any script (Latin,
// Chinese, Greek …) looks the same as on screen without embedding fonts.
// Supports .ttf and .ttc files with TrueType (glyf) outlines.

export type GlyphCmd = ['M', number, number] | ['L', number, number] | ['Q', number, number, number, number] | ['Z'];

export interface Glyph {
  advance: number;
  path: GlyphCmd[];
}

export class TrueTypeFont {
  private dv: DataView;
  private tables = new Map<string, { offset: number; length: number }>();
  unitsPerEm = 1000;
  private locaLong = false;
  private numGlyphs = 0;
  private numHMetrics = 0;
  private cmapOffset = -1;
  private cmapFormat = 0;
  private cache = new Map<number, Glyph>();
  fullName = '';

  /** `index` picks the font inside a .ttc collection. */
  constructor(bytes: Uint8Array, index = 0) {
    this.dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let base = 0;
    if (this.tag(0) === 'ttcf') {
      const n = this.dv.getUint32(8);
      if (index >= n) throw new Error('font index out of range');
      base = this.dv.getUint32(12 + 4 * index);
    }
    const version = this.dv.getUint32(base);
    if (version !== 0x00010000 && this.tag(base) !== 'true') throw new Error('not a TrueType outline font');
    const numTables = this.dv.getUint16(base + 4);
    for (let i = 0; i < numTables; i++) {
      const r = base + 12 + 16 * i;
      this.tables.set(this.tag(r), { offset: this.dv.getUint32(r + 8), length: this.dv.getUint32(r + 12) });
    }
    for (const t of ['head', 'hhea', 'hmtx', 'maxp', 'cmap', 'loca', 'glyf']) if (!this.tables.has(t)) throw new Error(`missing ${t} table`);
    const head = this.tables.get('head')!.offset;
    this.unitsPerEm = this.dv.getUint16(head + 18);
    this.locaLong = this.dv.getInt16(head + 50) === 1;
    this.numGlyphs = this.dv.getUint16(this.tables.get('maxp')!.offset + 4);
    this.numHMetrics = this.dv.getUint16(this.tables.get('hhea')!.offset + 34);
    this.pickCmap();
    this.readName();
  }

  private tag(o: number) {
    return String.fromCharCode(this.dv.getUint8(o), this.dv.getUint8(o + 1), this.dv.getUint8(o + 2), this.dv.getUint8(o + 3));
  }

  private pickCmap() {
    const cmap = this.tables.get('cmap')!.offset;
    const n = this.dv.getUint16(cmap + 2);
    let best = -1;
    let bestRank = -1;
    for (let i = 0; i < n; i++) {
      const r = cmap + 4 + 8 * i;
      const pid = this.dv.getUint16(r);
      const eid = this.dv.getUint16(r + 2);
      const off = cmap + this.dv.getUint32(r + 4);
      const fmt = this.dv.getUint16(off);
      if (fmt !== 4 && fmt !== 12) continue;
      // Prefer full Unicode (format 12), then BMP
      const rank = (fmt === 12 ? 10 : 0) + ((pid === 3 && (eid === 10 || eid === 1)) || pid === 0 ? 1 : 0);
      if (rank > bestRank) {
        best = off;
        bestRank = rank;
      }
    }
    if (best < 0) throw new Error('no Unicode cmap');
    this.cmapOffset = best;
    this.cmapFormat = this.dv.getUint16(best);
  }

  private readName() {
    const t = this.tables.get('name');
    if (!t) return;
    try {
      const o = t.offset;
      const count = this.dv.getUint16(o + 2);
      const strings = o + this.dv.getUint16(o + 4);
      for (let i = 0; i < count; i++) {
        const r = o + 6 + 12 * i;
        const pid = this.dv.getUint16(r);
        const nameId = this.dv.getUint16(r + 6);
        if (nameId !== 4 || pid !== 3) continue;
        const len = this.dv.getUint16(r + 8);
        const off = strings + this.dv.getUint16(r + 10);
        let s = '';
        for (let k = 0; k < len; k += 2) s += String.fromCharCode(this.dv.getUint16(off + k));
        this.fullName = s;
        return;
      }
    } catch {
      /* name is optional */
    }
  }

  /** Glyph index for a code point, 0 when the font has no glyph for it. */
  glyphIndex(cp: number): number {
    const dv = this.dv;
    const o = this.cmapOffset;
    if (this.cmapFormat === 12) {
      const n = dv.getUint32(o + 12);
      let lo = 0;
      let hi = n - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const g = o + 16 + 12 * mid;
        const start = dv.getUint32(g);
        const end = dv.getUint32(g + 4);
        if (cp < start) hi = mid - 1;
        else if (cp > end) lo = mid + 1;
        else return dv.getUint32(g + 8) + (cp - start);
      }
      return 0;
    }
    if (cp > 0xffff) return 0;
    const segX2 = dv.getUint16(o + 6);
    const ends = o + 14;
    const starts = ends + segX2 + 2;
    const deltas = starts + segX2;
    const ranges = deltas + segX2;
    let lo = 0;
    let hi = segX2 / 2 - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const end = dv.getUint16(ends + 2 * mid);
      const start = dv.getUint16(starts + 2 * mid);
      if (cp > end) lo = mid + 1;
      else if (cp < start) hi = mid - 1;
      else {
        const delta = dv.getInt16(deltas + 2 * mid);
        const ro = dv.getUint16(ranges + 2 * mid);
        if (ro === 0) return (cp + delta) & 0xffff;
        const addr = ranges + 2 * mid + ro + 2 * (cp - start);
        const g = dv.getUint16(addr);
        return g === 0 ? 0 : (g + delta) & 0xffff;
      }
    }
    return 0;
  }

  has(cp: number): boolean {
    return this.glyphIndex(cp) !== 0;
  }

  advance(gid: number): number {
    const h = this.tables.get('hmtx')!.offset;
    const i = Math.min(gid, this.numHMetrics - 1);
    return this.dv.getUint16(h + 4 * i);
  }

  private glyphRange(gid: number): [number, number] {
    const loca = this.tables.get('loca')!.offset;
    const glyf = this.tables.get('glyf')!.offset;
    if (gid >= this.numGlyphs) return [0, 0];
    if (this.locaLong) return [glyf + this.dv.getUint32(loca + 4 * gid), glyf + this.dv.getUint32(loca + 4 * gid + 4)];
    return [glyf + 2 * this.dv.getUint16(loca + 2 * gid), glyf + 2 * this.dv.getUint16(loca + 2 * gid + 2)];
  }

  /** Outline in font units, y up. */
  glyph(gid: number): Glyph {
    const c = this.cache.get(gid);
    if (c) return c;
    const g: Glyph = { advance: this.advance(gid), path: [] };
    this.outline(gid, [1, 0, 0, 1, 0, 0], g.path, 0);
    this.cache.set(gid, g);
    return g;
  }

  private outline(gid: number, m: number[], out: GlyphCmd[], depth: number) {
    if (depth > 8) return;
    const [start, end] = this.glyphRange(gid);
    if (end <= start) return;
    const dv = this.dv;
    const nc = dv.getInt16(start);
    const tx = (x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
    if (nc >= 0) {
      let p = start + 10;
      const endPts: number[] = [];
      for (let i = 0; i < nc; i++, p += 2) endPts.push(dv.getUint16(p));
      const n = nc ? endPts[nc - 1] + 1 : 0;
      p += 2 + dv.getUint16(p);
      const flags: number[] = [];
      while (flags.length < n) {
        const f = dv.getUint8(p++);
        flags.push(f);
        if (f & 8) {
          const r = dv.getUint8(p++);
          for (let k = 0; k < r; k++) flags.push(f);
        }
      }
      const xs: number[] = [];
      const ys: number[] = [];
      let v = 0;
      for (let i = 0; i < n; i++) {
        const f = flags[i];
        if (f & 2) {
          const d = dv.getUint8(p++);
          v += f & 16 ? d : -d;
        } else if (!(f & 16)) {
          v += dv.getInt16(p);
          p += 2;
        }
        xs.push(v);
      }
      v = 0;
      for (let i = 0; i < n; i++) {
        const f = flags[i];
        if (f & 4) {
          const d = dv.getUint8(p++);
          v += f & 32 ? d : -d;
        } else if (!(f & 32)) {
          v += dv.getInt16(p);
          p += 2;
        }
        ys.push(v);
      }
      let s = 0;
      for (const e of endPts) {
        const pts = [];
        for (let i = s; i <= e; i++) pts.push({ x: xs[i], y: ys[i], on: (flags[i] & 1) === 1 });
        s = e + 1;
        if (pts.length < 2) continue;
        // Start on an on-curve point; if none, use the midpoint of the first two
        let first = pts.findIndex((q) => q.on);
        let seq;
        if (first < 0) {
          const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2, on: true };
          seq = [mid, ...pts.slice(1), pts[0]];
          first = 0;
        } else seq = [...pts.slice(first), ...pts.slice(0, first)];
        const st = seq[0];
        out.push(['M', ...tx(st.x, st.y)]);
        let ctrl: { x: number; y: number } | null = null;
        for (let i = 1; i <= seq.length; i++) {
          const q = i === seq.length ? st : seq[i];
          if (q.on) {
            if (ctrl) out.push(['Q', ...tx(ctrl.x, ctrl.y), ...tx(q.x, q.y)]);
            else out.push(['L', ...tx(q.x, q.y)]);
            ctrl = null;
          } else {
            if (ctrl) {
              const mid = { x: (ctrl.x + q.x) / 2, y: (ctrl.y + q.y) / 2 };
              out.push(['Q', ...tx(ctrl.x, ctrl.y), ...tx(mid.x, mid.y)]);
            }
            ctrl = q;
          }
        }
        out.push(['Z']);
      }
      return;
    }
    // Composite glyph
    let p = start + 10;
    for (;;) {
      const flags = dv.getUint16(p);
      const sub = dv.getUint16(p + 2);
      p += 4;
      let a1: number;
      let a2: number;
      if (flags & 1) {
        a1 = dv.getInt16(p);
        a2 = dv.getInt16(p + 2);
        p += 4;
      } else {
        a1 = dv.getInt8(p);
        a2 = dv.getInt8(p + 1);
        p += 2;
      }
      let a = 1;
      let b = 0;
      let c = 0;
      let d = 1;
      const f2 = (o: number) => dv.getInt16(o) / 16384;
      if (flags & 8) {
        a = d = f2(p);
        p += 2;
      } else if (flags & 0x40) {
        a = f2(p);
        d = f2(p + 2);
        p += 4;
      } else if (flags & 0x80) {
        a = f2(p);
        b = f2(p + 2);
        c = f2(p + 4);
        d = f2(p + 6);
        p += 8;
      }
      // Only offset-style arguments (bit 1) are supported; point matching is rare in text fonts
      const dx = flags & 2 ? a1 : 0;
      const dy = flags & 2 ? a2 : 0;
      const local = [a, b, c, d, dx, dy];
      const comb = [
        m[0] * local[0] + m[2] * local[1],
        m[1] * local[0] + m[3] * local[1],
        m[0] * local[2] + m[2] * local[3],
        m[1] * local[2] + m[3] * local[3],
        m[0] * local[4] + m[2] * local[5] + m[4],
        m[1] * local[4] + m[3] * local[5] + m[5],
      ];
      this.outline(sub, comb, out, depth + 1);
      if (!(flags & 0x20)) break;
    }
  }
}
