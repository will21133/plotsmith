// Fitting accuracy against the NIST Statistical Reference Datasets (StRD).
// https://www.itl.nist.gov/div898/strd/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fitLinearBasis, fitModel, levenbergMarquardt, lstsq } from '../core/fit.ts';

const dir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'nist');

interface Nist {
  start1: number[];
  start2: number[];
  cert: number[];
  sd: number[];
  x: number[];
  y: number[];
  rss?: number;
  r2?: number;
}

function load(name: string): Nist {
  const lines = readFileSync(join(dir, `${name}.dat`), 'utf8').split(/\r?\n/);
  const out: Nist = { start1: [], start2: [], cert: [], sd: [], x: [], y: [] };
  let inData = false;
  for (const l of lines) {
    if (/^Data:\s+y\s+x/.test(l)) {
      inData = true;
      continue;
    }
    if (inData) {
      const p = l.trim().split(/\s+/).map(Number);
      if (p.length === 2 && p.every(Number.isFinite)) {
        out.y.push(p[0]);
        out.x.push(p[1]);
      }
      continue;
    }
    let m = l.match(/^\s*b\d+\s*=\s*(\S+)\s+(\S+)\s+(\S+)\s+(\S+)/);
    if (m) {
      out.start1.push(Number(m[1]));
      out.start2.push(Number(m[2]));
      out.cert.push(Number(m[3]));
      out.sd.push(Number(m[4]));
      continue;
    }
    m = l.match(/^\s*B\d+\s+(\S+)\s+(\S+)\s*$/);
    if (m) {
      out.cert.push(Number(m[1]));
      out.sd.push(Number(m[2]));
      continue;
    }
    m = l.match(/Residual Sum of Squares:\s+(\S+)/);
    if (m) out.rss = Number(m[1]);
    m = l.match(/R-Squared\s+(\S+)/);
    if (m) out.r2 = Number(m[1]);
  }
  return out;
}

/** Number of matching significant digits (log relative error), as NIST's LRE. */
function lre(got: number, want: number) {
  if (want === 0) return got === 0 ? 15 : -Math.log10(Math.abs(got));
  if (got === want) return 15;
  return -Math.log10(Math.abs(got - want) / Math.abs(want));
}

function expectDigits(got: number[], want: number[], digits: number, what: string) {
  assert.equal(got.length, want.length);
  got.forEach((g, i) => {
    const d = lre(g, want[i]);
    assert.ok(d >= digits, `${what}[${i}]: got ${g}, certified ${want[i]} (${d.toFixed(1)} digits, need ${digits})`);
  });
}

test('NIST Norris: linear regression', () => {
  const d = load('Norris');
  const r = fitModel('linear', d.x, d.y);
  expectDigits(r.params, d.cert, 9, 'param');
  expectDigits(r.stderr, d.sd, 8, 'stderr');
  assert.ok(lre(r.r2, d.r2!) >= 9);
});

test('NIST Pontius: quadratic polynomial', () => {
  const d = load('Pontius');
  const r = fitModel('polynomial', d.x, d.y, 2);
  expectDigits(r.params, d.cert, 8, 'param');
  expectDigits(r.stderr, d.sd, 6, 'stderr');
});

test('NIST Wampler1: exact degree-5 polynomial', () => {
  const d = load('Wampler1');
  const r = fitModel('polynomial', d.x, d.y, 5);
  r.params.forEach((p, i) => assert.ok(Math.abs(p - d.cert[i]) < 1e-6, `a${i} = ${p}`));
});

test('NIST Wampler4: degree-5 polynomial with noise', () => {
  const d = load('Wampler4');
  const r = fitModel('polynomial', d.x, d.y, 5);
  expectDigits(r.params, d.cert, 7, 'param');
  expectDigits(r.stderr, d.sd, 6, 'stderr');
});

const nonlinear: [string, (x: number, b: number[]) => number, number][] = [
  ['Misra1a', (x, b) => b[0] * (1 - Math.exp(-b[1] * x)), 6],
  ['Chwirut2', (x, b) => Math.exp(-b[0] * x) / (b[1] + b[2] * x), 6],
  ['DanWood', (x, b) => b[0] * Math.pow(x, b[1]), 6],
  ['Eckerle4', (x, b) => (b[0] / b[1]) * Math.exp(-0.5 * ((x - b[2]) / b[1]) ** 2), 6],
  ['Gauss1', (x, b) => b[0] * Math.exp(-b[1] * x) + b[2] * Math.exp(-((x - b[3]) ** 2) / b[4] ** 2) + b[5] * Math.exp(-((x - b[6]) ** 2) / b[7] ** 2), 6],
  ['Thurber', (x, b) => (b[0] + b[1] * x + b[2] * x * x + b[3] * x ** 3) / (1 + b[4] * x + b[5] * x * x + b[6] * x ** 3), 5],
  ['BoxBOD', (x, b) => b[0] * (1 - Math.exp(-b[1] * x)), 5],
  ['MGH09', (x, b) => (b[0] * (x * x + x * b[1])) / (x * x + x * b[2] + b[3]), 5],
];

for (const [name, f, digits] of nonlinear) {
  test(`NIST ${name}: Levenberg–Marquardt from start 2`, () => {
    const d = load(name);
    const r = levenbergMarquardt(d.x, d.y, f, d.start2, { maxIter: 2000 });
    expectDigits(r.params, d.cert, digits, 'param');
    expectDigits(r.stderr, d.sd, digits - 2, 'stderr');
    assert.ok(lre(r.sse, d.rss!) >= digits, `RSS ${r.sse} vs ${d.rss}`);
  });
}

test('built-in power model reproduces NIST DanWood without starting values', () => {
  const d = load('DanWood');
  const r = fitModel('power', d.x, d.y);
  expectDigits(r.params, d.cert, 6, 'param');
  expectDigits(r.stderr, d.sd, 5, 'stderr');
});

test('built-in Gaussian recovers a noiseless peak', () => {
  const x = Array.from({ length: 81 }, (_, i) => i * 0.25);
  const y = x.map((t) => 2 + 7 * Math.exp(-((t - 9.3) ** 2) / (2 * 1.7 ** 2)));
  const r = fitModel('gaussian', x, y);
  [2, 7, 9.3, 1.7].forEach((v, i) => assert.ok(Math.abs(r.params[i] - v) < 1e-8, `${r.names[i]} = ${r.params[i]}`));
  assert.ok(r.r2 > 0.999999);
});

test('built-in Gaussian handles a dip', () => {
  const x = Array.from({ length: 60 }, (_, i) => i);
  const y = x.map((t) => 10 - 4 * Math.exp(-((t - 30) ** 2) / (2 * 5 ** 2)));
  const r = fitModel('gaussian', x, y);
  assert.ok(Math.abs(r.params[1] + 4) < 1e-6 && Math.abs(r.params[2] - 30) < 1e-6);
});

test('built-in exponential recovers decay and handles negative amplitude', () => {
  const x = Array.from({ length: 30 }, (_, i) => i / 3);
  const r = fitModel('exponential', x, x.map((t) => 5 * Math.exp(-0.4 * t)));
  assert.ok(Math.abs(r.params[0] - 5) < 1e-8 && Math.abs(r.params[1] + 0.4) < 1e-8);
  const n = fitModel('exponential', x, x.map((t) => -3 * Math.exp(0.2 * t)));
  assert.ok(Math.abs(n.params[0] + 3) < 1e-8 && Math.abs(n.params[1] - 0.2) < 1e-8);
});

test('logarithmic fit ignores x ≤ 0 and reports it', () => {
  const x = [-1, 0, 1, 2, 3, 4, 5];
  const r = fitModel('logarithmic', x, x.map((t) => (t > 0 ? 1 + 2 * Math.log(t) : 99)));
  assert.equal(r.n, 5);
  assert.ok(Math.abs(r.params[0] - 1) < 1e-10 && Math.abs(r.params[1] - 2) < 1e-10);
});

test('degenerate data gives a clear error', () => {
  assert.throws(() => fitModel('linear', [1, 1, 1], [1, 2, 3]), /cannot determine/);
  assert.throws(() => fitModel('linear', [1, 2], [1, 2]), /At least 3/);
  assert.throws(() => lstsq([[1, 2]], [1]), /Not enough/);
});

test('equation text is readable', () => {
  assert.equal(fitModel('linear', [0, 1, 2, 3], [1, 3, 5, 7.0001]).equation, 'y = 2x + 1');
  assert.equal(fitModel('linear', [0, 1, 2, 3], [-1, -3.5, -6, -8.5]).equation, 'y = −2.5x − 1');
  assert.match(fitModel('polynomial', [0, 1, 2, 3, 4], [0, 1, 4, 9, 16], 2).equation, /^y = x\^2/);
  const p = fitLinearBasis([0, 1, 2], [1, 2, 3], [() => 1, (t) => t]);
  assert.ok(Math.abs(p.params[1] - 1) < 1e-12);
});

test('exponential with offset recovers Newton cooling', () => {
  const x = Array.from({ length: 25 }, (_, i) => i * 2.5);
  const y = x.map((t) => 21.5 + 70 * Math.exp(-0.06 * t));
  const r = fitModel('exp_offset', x, y);
  [21.5, 70, -0.06].forEach((v, i) => assert.ok(Math.abs(r.params[i] - v) < 1e-7 * Math.max(1, Math.abs(v)), `${r.names[i]} = ${r.params[i]}`));
  const g = fitModel('exp_offset', x, x.map((t) => 5 - 2 * Math.exp(0.03 * t)));
  [5, -2, 0.03].forEach((v, i) => assert.ok(Math.abs(g.params[i] - v) < 1e-6, `${g.names[i]} = ${g.params[i]}`));
});
