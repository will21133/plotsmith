// Axis ranges, tick positions and tick labels.

export interface Tick {
  v: number;
  label: string;
}

export interface AxisScale {
  kind: 'linear' | 'log' | 'category';
  min: number;
  max: number;
  ticks: Tick[];
  minor: number[];
  /** Map a data value to 0..1 along the axis */
  norm(v: number): number;
}

const MANT = [1, 2, 2.5, 5, 10];

export function niceStep(range: number, target: number, integer = false): number {
  const raw = range / Math.max(1, target);
  const e = Math.floor(Math.log10(raw));
  const f = raw / 10 ** e;
  // Integer data (counts, days, years) never gets steps like 2.5 or 0.5
  const mant = integer ? [1, 2, 5, 10] : MANT;
  const m = mant.find((x) => f <= x * 1.0000001) ?? 10;
  return integer ? Math.max(1, m * 10 ** e) : m * 10 ** e;
}

/** Decimal places needed to show multiples of `step` exactly. */
function decimalsFor(step: number): number {
  for (let d = 0; d <= 12; d++) {
    const s = step * 10 ** d;
    if (Math.abs(s - Math.round(s)) < 1e-6 * Math.max(1, s)) return d;
  }
  return 12;
}

const MINUS = '−';

/** Label for a tick. Large and tiny magnitudes use m×10^{e}. */
export function formatTick(v: number, step: number, maxAbs: number): string {
  // Zero gets the same number of decimals as the other labels ("0.00", "0.25", …)
  if (Math.abs(v) < step * 1e-9) return maxAbs >= 1e5 || maxAbs < 1e-3 ? '0' : (0).toFixed(decimalsFor(step));
  if (maxAbs >= 1e5 || maxAbs < 1e-3) {
    const e = Math.floor(Math.log10(Math.abs(v)) + 1e-9);
    const m = v / 10 ** e;
    const md = Math.max(0, decimalsFor(step / 10 ** e));
    const ms = Number(m.toFixed(Math.min(md, 6))).toString().replace('-', MINUS);
    return ms === '1' ? `10^{${String(e).replace('-', MINUS)}}` : ms === `${MINUS}1` ? `${MINUS}10^{${String(e).replace('-', MINUS)}}` : `${ms}×10^{${String(e).replace('-', MINUS)}}`;
  }
  return v.toFixed(decimalsFor(step)).replace('-', MINUS);
}

export function linearTicks(min: number, max: number, target: number, fixedStep: number | null = null, integer = false) {
  const step = fixedStep && fixedStep > 0 && (max - min) / fixedStep <= 200 ? fixedStep : niceStep(max - min, target, integer);
  const ticks: Tick[] = [];
  const minor: number[] = [];
  const maxAbs = Math.max(Math.abs(min), Math.abs(max));
  const first = Math.ceil(min / step - 1e-9);
  const last = Math.floor(max / step + 1e-9);
  // Counted from the first tick: beyond 2^53, i + 1 is i again and the loop would never end
  for (let k = 0; k <= last - first && k < 200; k++) {
    const v = (first + k) * step || 0; // no −0
    ticks.push({ v, label: formatTick(v, step, maxAbs) });
  }
  const ms = step / 2;
  const mf = Math.ceil(min / ms - 1e-9);
  const ml = Math.floor(max / ms + 1e-9);
  for (let k = 0; k <= ml - mf && k < 800; k++) if ((mf + k) % 2 !== 0) minor.push((mf + k) * ms);
  return { ticks, minor, step };
}

export function logTicks(min: number, max: number, target: number) {
  const lo = Math.log10(min);
  const hi = Math.log10(max);
  const ticks: Tick[] = [];
  const minor: number[] = [];
  if (hi - lo < 1) {
    // Less than a decade: 1-2-5 style values inside the range
    const vals = new Set<number>();
    for (let e = Math.floor(lo) - 1; e <= Math.ceil(hi); e++) for (const m of [1, 2, 3, 5]) vals.add(m * 10 ** e);
    const inside = [...vals].filter((v) => Number.isFinite(v) && v >= min * 0.999999 && v <= max * 1.000001).sort((a, b) => a - b);
    const maxAbs = max;
    for (const v of inside) ticks.push({ v, label: formatTick(v, 10 ** Math.floor(Math.log10(v)), maxAbs >= 1e5 || min < 1e-3 ? maxAbs : 1) });
    for (let e = Math.floor(lo); e <= Math.ceil(hi); e++) for (let m = 1; m <= 9; m++) {
      const v = m * 10 ** e;
      if (v >= min && v <= max && !inside.includes(v)) minor.push(v);
    }
    return { ticks, minor, step: 1 };
  }
  const span = Math.ceil(hi) - Math.floor(lo);
  const every = Math.max(1, Math.ceil(span / Math.max(2, target)));
  for (let e = Math.ceil(lo - 1e-9); e <= Math.floor(hi + 1e-9); e++) {
    if (e % every !== 0) continue;
    ticks.push({ v: 10 ** e, label: `10^{${String(e).replace('-', MINUS)}}` });
  }
  if (every === 1) {
    for (let e = Math.floor(lo); e <= Math.ceil(hi); e++) for (let m = 2; m <= 9; m++) {
      const v = m * 10 ** e;
      if (v >= min * 0.999999 && v <= max * 1.000001) minor.push(v);
    }
  } else {
    for (let e = Math.ceil(lo); e <= Math.floor(hi); e++) if (e % every !== 0) minor.push(10 ** e);
  }
  return { ticks, minor, step: every };
}

export interface RangeRequest {
  dataMin: number;
  dataMax: number;
  /** Fixed bounds set by the user (null = automatic) */
  min: number | null;
  max: number | null;
  log: boolean;
  /** Add room around markers */
  pad: boolean;
  /** Bars and histograms start at zero */
  includeZero: boolean;
  /** Approximate number of major ticks wanted */
  target: number;
  /** Fixed major tick spacing (linear axes only) */
  step?: number | null;
  /** All data values are whole numbers */
  integer?: boolean;
}

/** Choose axis bounds and ticks. Automatic bounds snap outward to a minor tick (linear) or a decade (log). */
export function makeScale(r: RangeRequest): AxisScale {
  let lo = r.dataMin;
  let hi = r.dataMax;
  if (r.log) {
    if (!(lo > 0)) lo = hi > 0 ? hi / 100 : 0.1;
    if (!(hi > 0)) hi = lo * 100;
    if (lo === hi) {
      lo /= 10;
      hi *= 10;
    }
    let min = r.min !== null && r.min > 0 ? r.min : lo;
    let max = r.max !== null && r.max > 0 ? r.max : hi;
    if (r.min === null || r.max === null) {
      const llo = Math.log10(min);
      const lhi = Math.log10(max);
      const pad = r.pad ? (lhi - llo) * 0.04 : 0;
      if (lhi - llo > 3) {
        // Wide ranges: whole decades
        if (r.min === null) min = 10 ** Math.floor(llo - pad + 1e-9);
        if (r.max === null) max = 10 ** Math.ceil(lhi + pad - 1e-9);
      } else if (lhi - llo >= 1) {
        // One to three decades: the nearest minor tick (1…9 × 10^n), so the plot is not half empty
        const down = (v: number) => {
          const e = Math.floor(Math.log10(v) + 1e-9);
          return Math.floor(v / 10 ** e + 1e-9) * 10 ** e;
        };
        const up = (v: number) => {
          const e = Math.floor(Math.log10(v) + 1e-9);
          const m = Math.ceil(v / 10 ** e - 1e-9);
          return m >= 10 ? 10 ** (e + 1) : m * 10 ** e;
        };
        // …but a whole decade when it is close (within a factor of ~1.6), so the ends are labelled
        const near = 0.2;
        if (r.min === null) {
          const d = down(10 ** (llo - pad));
          const dec = 10 ** Math.floor(Math.log10(d) + 1e-9);
          min = Math.log10(d) - Math.log10(dec) <= near ? dec : d;
        }
        if (r.max === null) {
          const u = up(10 ** (lhi + pad));
          const dec = 10 ** Math.ceil(Math.log10(u) - 1e-9);
          max = Math.log10(dec) - Math.log10(u) <= near ? dec : u;
        }
      } else {
        if (r.min === null) min = 10 ** (llo - pad - 0.02);
        if (r.max === null) max = 10 ** (lhi + pad + 0.02);
      }
    }
    if (max <= min) max = min * 10;
    // The next decade may lie beyond the largest or smallest number there is
    if (!(max <= Number.MAX_VALUE)) max = Number.MAX_VALUE;
    if (!(min >= Number.MIN_VALUE)) min = Number.MIN_VALUE;
    if (max <= min) min = max / 10;
    const t = logTicks(min, max, r.target);
    const a = Math.log10(min);
    const b = Math.log10(max);
    return { kind: 'log', min, max, ticks: t.ticks, minor: t.minor, norm: (v) => (Math.log10(v) - a) / (b - a) };
  }
  if (r.includeZero) {
    lo = Math.min(lo, 0);
    hi = Math.max(hi, 0);
  } else if (r.min === null && r.max === null && Number.isFinite(lo) && Number.isFinite(hi)) {
    // Data starting close to zero keeps zero on the axis, whatever the figure size
    if (lo > 0 && lo < 0.2 * hi) lo = 0;
    else if (hi < 0 && hi > 0.2 * lo) hi = 0;
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
    lo = 0;
    hi = 1;
  }
  // Also values that differ by rounding only: no tick fits between them
  if (hi - lo <= Math.max(Math.abs(lo), Math.abs(hi)) * 1e-13) {
    const d = Math.abs(lo) * 0.1 || 1;
    lo -= d;
    hi += d;
  }
  let min = r.min ?? lo;
  let max = r.max ?? hi;
  if (r.min !== null && r.max === null && max <= min) max = min + Math.abs(min || 1);
  if (r.max !== null && r.min === null && min >= max) min = max - Math.abs(max || 1);
  if (r.min === null || r.max === null) {
    const span = max - min;
    // Markers get a little room; lines end exactly at the data. Limits never jump to a tick beyond the data.
    const pad = r.pad ? span * 0.04 : 0;
    const fixed = r.step && r.step > 0 && span / r.step <= 200 ? r.step : null;
    const step = fixed ?? niceStep(span, r.target, r.integer);
    const zeroLo = lo === 0 && (r.includeZero || !r.pad);
    const zeroHi = hi === 0 && (r.includeZero || !r.pad);
    if (r.min === null) min = zeroLo ? 0 : min - pad;
    // Bars and histograms rise to the next major tick, so the top of the axis is labelled
    if (r.max === null) max = zeroHi ? 0 : r.includeZero ? Math.ceil(max / step - 1e-9) * step : max + pad;
  }
  if (max <= min) max = min + (Math.abs(min) > 1e12 ? Math.abs(min) * 0.1 : 1);
  const t = linearTicks(min, max, r.target, r.step ?? null, r.integer);
  return { kind: 'linear', min, max, ticks: t.ticks, minor: t.minor, norm: (v) => (v - min) / (max - min) };
}

export function categoryScale(labels: string[]): AxisScale {
  const n = Math.max(1, labels.length);
  return {
    kind: 'category',
    min: 0.5,
    max: n + 0.5,
    ticks: labels.map((label, i) => ({ v: i + 1, label })),
    minor: [],
    norm: (v) => (v - 0.5) / n,
  };
}
