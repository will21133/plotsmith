// What is started in the page: the same service as on the desktop.
import { provide, provideModule, readFileSync } from './platform.ts';
import { Store } from '../app/store.ts';
import { makeServer } from '../app/server.ts';
import sans from './fonts/LiberationSans-Regular.ttf?url';
import serif from './fonts/LiberationSerif-Regular.ttf?url';
import chinese from './fonts/wqy-microhei-gb2312.ttf?url';
import wasm from '@resvg/resvg-wasm/index_bg.wasm?url';

export const home = 'plotsmith';
export const serve = () => void makeServer(new Store(), 1);

/** Pictures and PDF files need fonts and a renderer. They are fetched when the first figure is exported, and put where a Linux computer has them. */
async function renderer() {
  const { initWasm, Resvg } = await import('@resvg/resvg-wasm');
  const get = async (url: string) => {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${r.status} ${url}`);
    return new Uint8Array(await r.arrayBuffer());
  };
  const [a, b, c] = await Promise.all([get(sans), get(serif), get(chinese), initWasm(get(wasm).then((x) => x.buffer as ArrayBuffer))]);
  provide('/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf', a);
  provide('/usr/share/fonts/truetype/liberation/LiberationSerif-Regular.ttf', b);
  provide('/usr/share/fonts/truetype/wqy/wqy-microhei.ttc', c);
  provideModule('@resvg/resvg-js', {
    // The native version reads font files itself, this one wants their contents
    Resvg: class {
      private r: InstanceType<typeof Resvg>;
      constructor(svg: string, o: any) {
        const family = /Times/.test(o.font.defaultFontFamily) ? 'Liberation Serif' : 'Liberation Sans';
        const named = svg.replace(/\bArial\b/g, 'Liberation Sans').replace(/\bTimes New Roman\b/g, 'Liberation Serif');
        this.r = new Resvg(named, { ...o, font: { fontBuffers: o.font.fontFiles.map((f: string) => new Uint8Array(readFileSync(f))), defaultFontFamily: family, sansSerifFamily: 'Liberation Sans', serifFamily: 'Liberation Serif' } });
      }
      render() {
        const image = this.r.render();
        return { asPng: () => (globalThis as any).Buffer.from(image.asPng()) };
      }
    },
  });
}
let ready: Promise<void> | null = null;
export const before = (method: string, path: string, body?: string) => {
  if (method !== 'POST' || !/export/.test(path) || /"format":"svg"/.test(body ?? '')) return;
  ready ??= renderer().catch((e) => { ready = null; throw e; });
  return ready;
};
