import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readdirSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { Store } from '../app/store.ts';
import { exampleProject } from '../core/examples.ts';
import { emptyProject } from '../core/model.ts';

let dir: string;
let base: string;
let server: import('node:http').Server;
let store: Store;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'plotsmith-svc-'));
  process.env.PLOTSMITH_EXPORT_DIR = join(dir, 'exports');
  const { makeServer } = await import('../app/server.ts');
  store = new Store(join(dir, 'data'));
  // Port must be known before listening for the Host check; pick a free one first
  const probe = (await import('node:http')).createServer();
  await new Promise<void>((r) => probe.listen(0, '127.0.0.1', () => r()));
  const port = (probe.address() as AddressInfo).port;
  await new Promise<void>((r) => probe.close(() => r()));
  server = makeServer(store, port);
  await new Promise<void>((r) => server.listen(port, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${port}`;
});
after(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

const json = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });

test('store: create, read, write with revision, conflict, delete to trash', () => {
  const id = store.create(emptyProject('A'));
  const rev = store.rev(id);
  const p = store.read(id);
  const rev2 = store.write(id, { ...p, name: 'B' }, rev);
  assert.notEqual(rev2, rev);
  assert.throws(() => store.write(id, { ...p, name: 'C' }, rev), /changed elsewhere/);
  assert.equal(store.read(id).name, 'B');
  store.remove(id);
  assert.ok(!store.exists(id));
  assert.equal(readdirSync(join(store.root, '.trash')).length, 1);
});

test('store: refuses path tricks and reports damaged files', () => {
  assert.throws(() => store.read('../etc/passwd'), /Invalid project id/);
  assert.throws(() => store.read('a/b'), /Invalid project id/);
  writeFileSync(join(store.root, 'broken.plotsmith'), '{not json');
  assert.throws(() => store.read('broken'), /damaged/);
  assert.ok(!store.list().some((p) => p.id === 'broken'));
});

test('HTTP: create example, read, save, export all formats', async () => {
  let r = await json('POST', '/api/projects', { example: true, lang: 'en' });
  assert.equal(r.status, 200);
  const { id } = await r.json();
  r = await fetch(`${base}/api/projects/${id}`);
  const { project, rev } = await r.json();
  assert.equal(project.figures.length, 5);
  r = await json('PUT', `/api/projects/${id}`, { project: { ...project, name: 'Renamed' }, baseRev: rev });
  assert.equal(r.status, 200);
  // Stale revision → 409
  r = await json('PUT', `/api/projects/${id}`, { project, baseRev: rev });
  assert.equal(r.status, 409);
  for (const format of ['pdf', 'svg', 'png']) {
    r = await json('POST', `/api/projects/${id}/export`, { figureId: project.figures[0].id, format, dpi: 300, fileName: 'fig/../../evil' });
    const out = await r.json();
    assert.equal(r.status, 200, JSON.stringify(out));
    assert.ok(out.path.startsWith(join(dir, 'exports')), out.path);
    assert.ok(existsSync(out.path));
  }
  // Same name twice does not overwrite
  r = await json('POST', `/api/projects/${id}/export`, { figureId: project.figures[0].id, format: 'svg', fileName: 'same' });
  const a = await r.json();
  r = await json('POST', `/api/projects/${id}/export`, { figureId: project.figures[0].id, format: 'svg', fileName: 'same' });
  const b = await r.json();
  assert.notEqual(a.path, b.path);
  // CSV export of a sheet, project file
  r = await json('POST', `/api/projects/${id}/export-sheet`, { sheetId: project.sheets[0].id });
  const csv = await r.json();
  assert.match(readFileSync(csv.path, 'utf8'), /Concentration \(mg\/L\)/);
  r = await json('POST', `/api/projects/${id}/save-file`, {});
  const file = await r.json();
  r = await json('POST', '/api/projects-import', { text: readFileSync(file.path, 'utf8') });
  assert.equal(r.status, 200);
});

test('HTTP: invalid project data is rejected with a readable message', async () => {
  let r = await json('POST', '/api/projects', { name: 'x', lang: 'zh' });
  const { id } = await r.json();
  const bad = { ...exampleProject(), figures: [{ id: 'f', name: 'f', series: [{ id: 's', kind: 'scatter', sheetId: 'nope', y: 'c' }] }] };
  r = await json('PUT', `/api/projects/${id}`, { project: bad });
  assert.equal(r.status, 400);
  const e = await r.json();
  assert.match(e.error, /sheet that does not exist/);
  assert.ok(e.zh);
});

test('HTTP security: host, origin and content type checks', async () => {
  // fetch() ignores a custom Host header, so use a raw request (DNS rebinding check)
  const { request } = await import('node:http');
  const status = await new Promise<number>((resolve, reject) => {
    const u = new URL(base);
    const q = request({ host: '127.0.0.1', port: u.port, path: '/api/projects', headers: { Host: 'evil.example' } }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    q.on('error', reject);
    q.end();
  });
  assert.equal(status, 403);
  let r = await json('POST', '/api/projects', { name: 'x' }, { Origin: 'https://evil.example' });
  assert.equal(r.status, 403);
  r = await fetch(`${base}/api/projects`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}' });
  assert.equal(r.status, 415);
  // Encoded ".." must not escape the interface folder
  r = await fetch(`${base}/%2e%2e/package.json`);
  assert.equal(r.status, 404);
  assert.ok(!(await r.text()).includes('"name"'));
  r = await json('POST', '/api/reveal', { path: '/etc/passwd' });
  assert.equal(r.status, 400);
  r = await json('POST', '/api/selftest', { step: 'x' });
  assert.equal(r.status, 400);
});
