// Local HTTP service for the interface. Listens on 127.0.0.1 only.
// - Checks the Host header (DNS rebinding) and the Origin of every change request.
// - Change requests must be JSON, which cross-site forms cannot send.
import { updates } from './update.ts';
import { workbook } from './xlsx.ts';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFileSync, existsSync, statSync, writeFileSync, mkdirSync, appendFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { join, normalize, extname, sep, basename, dirname } from 'node:path';
import { APP_VERSION, FILE_EXT, UserError, emptyProject, parseProject, findSheet, type Project } from '../core/model.ts';
import { exampleProject } from '../core/examples.ts';
import { sheetToDelimited } from '../core/table.ts';
import { Store, APP_ROOT } from './store.ts';
import { exportFigure, type ExportFormat } from './export.ts';

const SELF = fileURLToPath(import.meta.url);
const MCP_ENTRY = process.env.PLOTSMITH_MCP_ENTRY || (SELF.endsWith('.mjs') ? join(dirname(SELF), 'mcp.mjs') : join(APP_ROOT, 'mcp', 'main.ts'));
const MAX_BODY = 60 * 1024 * 1024;
const DIST = join(APP_ROOT, 'dist');

const SAVE_EXT = new Set(['svg', 'png', 'pdf', 'csv', 'tsv', 'plotsmith']);
const savedPaths = new Set<string>();

export function exportDir(): string {
  return process.env.PLOTSMITH_EXPORT_DIR || join(homedir(), 'Downloads');
}

/** Save into the export folder without overwriting: "name (2).png" etc. */
export function saveFile(name: string, data: Buffer | string) {
  const base = basename(name).replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').trim().slice(0, 150);
  const ext = extname(base).slice(1).toLowerCase();
  if (!base || !SAVE_EXT.has(ext)) throw new UserError('This file type cannot be saved.', '不支持保存这种文件。');
  const dir = exportDir();
  mkdirSync(dir, { recursive: true });
  const stem = base.slice(0, base.length - ext.length - 1) || 'figure';
  let target = join(dir, `${stem}.${ext}`);
  for (let k = 2; existsSync(target); k++) target = join(dir, `${stem} (${k}).${ext}`);
  writeFileSync(target, data, { flag: 'wx' });
  savedPaths.add(target);
  return { path: target, name: basename(target) };
}

function openPath(p: string, select = false) {
  const plat = process.platform;
  const [cmd, args] =
    plat === 'darwin' ? ['open', select ? ['-R', p] : [p]] : plat === 'win32' ? ['explorer', select ? [`/select,${p}`] : [p]] : ['xdg-open', [select ? dirname(p) : p]];
  spawn(cmd, args as string[], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}

const safeName = (s: string) => s.replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').trim().slice(0, 100) || 'figure';

export function makeServer(store: Store, port: number) {
  const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const allowedOrigins = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`, 'http://127.0.0.1:5173', 'http://localhost:5173']);

  const send = (res: ServerResponse, code: number, body: unknown, type = 'application/json; charset=utf-8') => {
    const data = typeof body === 'string' || body instanceof Buffer ? body : JSON.stringify(body);
    res.writeHead(code, {
      'Content-Type': type,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
    });
    res.end(data);
  };

  const readBody = (req: IncomingMessage): Promise<any> =>
    new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let size = 0;
      req.on('data', (c: Buffer) => {
        size += c.length;
        if (size > MAX_BODY) {
          reject(new UserError('The file is too large (over 60 MB).', '文件太大（超过 60 MB）。'));
          req.destroy();
          return;
        }
        chunks.push(c);
      });
      req.on('end', () => {
        if (!chunks.length) return resolve({});
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch {
          reject(new UserError('Malformed request.', '请求格式不正确。'));
        }
      });
      req.on('error', reject);
    });

  const serveStatic = (res: ServerResponse, urlPath: string) => {
    let p = decodeURIComponent(urlPath.split('?')[0]);
    if (!existsSync(DIST)) {
      if (extname(p)) send(res, 404, 'Not found', 'text/plain; charset=utf-8');
      else send(res, 200, '<h1>Interface not built</h1><p>Run <code>npm run build</code> first.</p>', 'text/html; charset=utf-8');
      return;
    }
    if (p === '/' || !extname(p)) p = '/index.html';
    const file = normalize(join(DIST, p));
    if (!file.startsWith(DIST + sep) || !existsSync(file) || !statSync(file).isFile()) {
      send(res, 404, 'Not found', 'text/plain; charset=utf-8');
      return;
    }
    const types: Record<string, string> = {
      '.html': 'text/html; charset=utf-8',
      '.js': 'text/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.svg': 'image/svg+xml',
      '.png': 'image/png',
      '.ico': 'image/x-icon',
      '.woff2': 'font/woff2',
    };
    res.writeHead(200, {
      'Content-Type': types[extname(file)] ?? 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'",
      'Cache-Control': p === '/index.html' ? 'no-store' : 'public, max-age=31536000, immutable',
    });
    res.end(readFileSync(file));
  };

  const lang = (b: any): 'en' | 'zh' => (b?.lang === 'zh' ? 'zh' : 'en');

  const update = updates('plotsmith', APP_VERSION, store.root);
  type Handler = (m: RegExpMatchArray, body: any, url: URL) => Promise<unknown> | unknown;
  const routes: [string, RegExp, Handler][] = [
    [
      'GET',
      /^\/api\/info$/,
      () => ({
        version: APP_VERSION,
        dataDir: store.root,
        exportDir: exportDir(),
        desktop: process.env.PLOTSMITH_DESKTOP === '1',
        platform: process.platform,
        mcp: { command: process.execPath, args: [MCP_ENTRY], env: { PLOTSMITH_DATA_DIR: store.root } },
      }),
    ],
    ['POST', /^\/api\/workbook$/, (_m, b) => ({ sheets: workbook(Buffer.from(String(b.data ?? ''), 'base64')) })],
    ['GET', /^\/api\/update$/, () => update.get()],
    ['POST', /^\/api\/update$/, (_m, b) => (typeof b.auto === 'boolean' ? update.setAuto(b.auto) : b.open === true ? (openPath(update.page), update.get()) : update.check())],
    ['GET', /^\/api\/projects$/, () => store.list()],
    [
      'POST',
      /^\/api\/projects$/,
      (_m, b) => {
        const taken = store.list().map((x) => x.name);
        const unique = (n: string) => {
          if (!taken.includes(n)) return n;
          for (let i = 2; ; i++) if (!taken.includes(`${n} ${i}`)) return `${n} ${i}`;
        };
        const ex = b.example ? exampleProject(lang(b)) : null;
        if (ex) ex.name = unique(ex.name);
        const p: Project = ex ?? emptyProject(String(b.name || (lang(b) === 'zh' ? '未命名项目' : 'Untitled project')).slice(0, 200));
        const id = store.create(p);
        return { id, rev: store.rev(id) };
      },
    ],
    [
      'POST',
      /^\/api\/projects-import$/,
      (_m, b) => {
        let raw: unknown;
        try {
          raw = JSON.parse(String(b.text ?? ''));
        } catch {
          throw new UserError('This is not a Plotsmith project file.', '这不是 Plotsmith 项目文件。');
        }
        const id = store.create(parseProject(raw));
        return { id, rev: store.rev(id) };
      },
    ],
    ['GET', /^\/api\/projects\/([^/]+)$/, (m) => ({ project: store.read(m[1]), rev: store.rev(m[1]) })],
    ['GET', /^\/api\/projects\/([^/]+)\/rev$/, (m) => ({ rev: store.rev(m[1]) })],
    ['PUT', /^\/api\/projects\/([^/]+)$/, (m, b) => ({ rev: store.write(m[1], b.project, typeof b.baseRev === 'number' ? b.baseRev : undefined) })],
    ['DELETE', /^\/api\/projects\/([^/]+)$/, (m) => (store.remove(m[1]), { ok: true })],
    [
      'POST',
      /^\/api\/projects\/([^/]+)\/duplicate$/,
      (m, b) => {
        const p = store.read(m[1]);
        const id = store.create({ ...p, name: `${p.name} ${lang(b) === 'zh' ? '副本' : 'copy'}` });
        return { id, rev: store.rev(id) };
      },
    ],
    [
      'POST',
      /^\/api\/projects\/([^/]+)\/export$/,
      (m, b) => {
        const p = store.read(m[1]);
        const format = String(b.format) as ExportFormat;
        const r = exportFigure(p, String(b.figureId ?? ''), format, { dpi: Number(b.dpi) || 300, lang: lang(b) });
        const fig = p.figures.find((f) => f.id === b.figureId);
        return { ...saveFile(`${safeName(String(b.fileName || fig?.name || 'figure'))}.${r.ext}`, r.data), warnings: r.warnings };
      },
    ],
    [
      'POST',
      /^\/api\/projects\/([^/]+)\/preview$/,
      (m, b) => {
        const p = store.read(m[1]);
        const r = exportFigure(p, String(b.figureId ?? ''), 'png', { dpi: Number(b.dpi) || 150, lang: lang(b) });
        return { png: (r.data as Buffer).toString('base64') };
      },
    ],
    [
      'POST',
      /^\/api\/projects\/([^/]+)\/save-file$/,
      (m) => {
        const p = store.read(m[1]);
        return saveFile(`${safeName(p.name)}${FILE_EXT}`, JSON.stringify(p, null, 1));
      },
    ],
    [
      'POST',
      /^\/api\/projects\/([^/]+)\/export-sheet$/,
      (m, b) => {
        const p = store.read(m[1]);
        const s = findSheet(p, String(b.sheetId ?? ''));
        const tsv = b.format === 'tsv';
        return saveFile(`${safeName(s.name)}.${tsv ? 'tsv' : 'csv'}`, '﻿' + sheetToDelimited(s, tsv ? '\t' : ','));
      },
    ],
    [
      'POST',
      /^\/api\/reveal$/,
      (_m, b) => {
        const p = String(b.path ?? '');
        if (!savedPaths.has(p)) throw new UserError('File not found.', '找不到这个文件。');
        openPath(p, true);
        return { ok: true };
      },
    ],
    ['POST', /^\/api\/open-data-folder$/, () => (openPath(store.root), { ok: true })],
    [
      'POST',
      /^\/api\/selftest$/,
      (_m, b) => {
        if (process.env.PLOTSMITH_SELFTEST !== '1') throw new UserError('Not found.', '找不到。');
        const line = JSON.stringify({ at: new Date().toISOString(), ...b });
        console.log('[selftest] ' + line);
        appendFileSync(join(store.root, 'selftest.log'), line + '\n');
        return { ok: true };
      },
    ],
  ];

  return createServer(async (req, res) => {
    try {
      const host = req.headers.host ?? '';
      if (!allowedHosts.has(host)) return send(res, 403, { error: 'Forbidden host' });
      const url = new URL(req.url ?? '/', `http://${host}`);
      const method = req.method ?? 'GET';
      if (!url.pathname.startsWith('/api/')) {
        if (method !== 'GET' && method !== 'HEAD') return send(res, 405, { error: 'Method not allowed' });
        return serveStatic(res, url.pathname);
      }
      if (method !== 'GET') {
        const origin = req.headers.origin;
        if (origin && !allowedOrigins.has(origin)) return send(res, 403, { error: 'Forbidden origin' });
        if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) return send(res, 415, { error: 'JSON required' });
      }
      for (const [m, re, h] of routes) {
        if (m !== method) continue;
        const match = url.pathname.match(re);
        if (!match) continue;
        const body = method === 'GET' ? {} : await readBody(req);
        const out = await h(match, body, url);
        return send(res, 200, out);
      }
      send(res, 404, { error: 'Not found' });
    } catch (e: any) {
      if (e instanceof UserError) return send(res, e && (e as any).status ? (e as any).status : 400, { error: e.message, zh: e.zh });
      console.error(e);
      send(res, 500, { error: `Unexpected error: ${e?.message ?? e}`, zh: `意外错误：${e?.message ?? e}` });
    }
  });
}
