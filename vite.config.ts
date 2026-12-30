import { defineConfig, mergeConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { onlineConfig } from './online/vite.online.ts';

const online = onlineConfig({
  id: 'plotsmith',
  title: 'Plotsmith online: scientific figures and curve fitting, free',
  text: 'Draw publication-ready figures in the browser: scatter, line, bar, box plots with error bars, curve fits and tests between groups. Opens Excel and CSV, exports PDF, SVG and PNG. 在线科研绘图，免费，数据不上传。', policy: "'wasm-unsafe-eval'"
});

export default defineConfig(({ mode }) =>
  mergeConfig(
    {
      root: 'web',
      plugins: [react()],
      build: { outDir: '../dist', emptyOutDir: true, chunkSizeWarningLimit: 1200 },
      server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:5188' } },
    },
    mode === 'online' ? online : {},
  ),
);
