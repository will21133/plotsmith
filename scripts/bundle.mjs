// Prepare the desktop app resources: interface, bundled service, Node.js runtime, licences.
// Run on the platform you are building for: it copies that platform's Node.js and resvg.
import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync, copyFileSync, chmodSync, existsSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'build', 'resources');
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'server'), { recursive: true });

console.log('→ interface');
execSync('npx vite build', { cwd: root, stdio: 'inherit', shell: true });
cpSync(join(root, 'dist'), join(out, 'dist'), { recursive: true });

console.log('→ service and MCP server');
const common = {
  external: ['@resvg/resvg-js'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  logLevel: 'warning',
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
};
await build({ ...common, entryPoints: [join(root, 'app/main.ts')], outfile: join(out, 'server/server.mjs') });
await build({ ...common, entryPoints: [join(root, 'mcp/main.ts')], outfile: join(out, 'server/mcp.mjs') });

console.log('→ PNG renderer (resvg)');
const plat = `${process.platform}-${process.arch}${process.platform === 'linux' ? '-gnu' : process.platform === 'win32' ? '-msvc' : ''}`;
for (const dir of ['resvg-js', `resvg-js-${plat}`]) {
  const src = join(root, 'node_modules/@resvg', dir);
  if (!existsSync(src)) throw new Error(`Missing ${src}. Run npm install first.`);
  cpSync(src, join(out, 'server/node_modules/@resvg', dir), { recursive: true });
}

console.log('→ Node.js runtime');
const nodeName = process.platform === 'win32' ? 'node.exe' : 'node';
copyFileSync(process.execPath, join(out, nodeName));
if (process.platform !== 'win32') chmodSync(join(out, nodeName), 0o755);

console.log('→ licences');
mkdirSync(join(out, 'licenses'), { recursive: true });
copyFileSync(join(root, 'LICENSE'), join(out, 'licenses', 'Plotsmith-GPL-3.0.txt'));
writeFileSync(
  join(out, 'licenses', 'THIRD-PARTY.txt'),
  [
    'Plotsmith includes the following third-party software under their own licences:',
    '',
    `- Node.js ${process.version} — MIT License — https://nodejs.org`,
    '- resvg-js — MPL-2.0 — https://github.com/thx/resvg-js',
    '- React, React DOM — MIT License — https://react.dev',
    '- Model Context Protocol TypeScript SDK — MIT License — https://github.com/modelcontextprotocol/typescript-sdk',
    '- zod — MIT License — https://zod.dev',
    '- Lucide icons — ISC License — https://lucide.dev',
    '- NIST StRD reference datasets (tests only) — public domain — https://www.itl.nist.gov/div898/strd/',
    '',
  ].join('\n'),
);
console.log('✓ resources ready: ' + out);
