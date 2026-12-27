import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

/**
 * Makes Excalidraw work without contacting any other site, so drawings open offline and in private:
 * - its fonts are part of Vault, instead of coming from a CDN;
 * - Mermaid (text to diagram) and the translations, which Vault doesn't offer, are left out.
 */

const root = fileURLToPath(new URL('.', import.meta.url));
const fontsDir = resolve(root, 'node_modules/@excalidraw/excalidraw/dist/prod/fonts');
/** Under /assets/, where nginx answers 404 for a missing file instead of sending index.html. */
const FONTS_PATH = 'assets/excalidraw/fonts';
/** 12 of the 13 MB, for Chinese characters. The device's own font is used for those. */
const LEFT_OUT = ['Xiaolai'];

const CDN = 'https://esm.sh/';
/** Where Excalidraw looks when a font isn't in the first place: here nowhere, rather than on the CDN. */
const NOWHERE = '${globalThis.location?.origin}/assets/excalidraw/none/';

const isExcalidraw = (id: string) => id.includes('@excalidraw/excalidraw/dist/');

function fontFiles(): string[] {
  return readdirSync(fontsDir)
    .filter((family) => !LEFT_OUT.includes(family))
    .flatMap((family) => readdirSync(join(fontsDir, family)).map((file) => `${family}/${file}`));
}

const withoutCdn = {
  name: 'vault:excalidraw-no-cdn',
  transform(code: string, id: string) {
    if (!isExcalidraw(id) || !code.includes(`\`${CDN}$`)) return null;
    return { code: code.replaceAll(`\`${CDN}$`, `\`${NOWHERE}$`), map: null };
  },
};

export function excalidraw(): Plugin[] {
  return [
    {
      name: 'vault:excalidraw',
      config: () => ({
        resolve: {
          alias: { '@excalidraw/mermaid-to-excalidraw': resolve(root, 'src/lib/pages/noMermaid.ts') },
        },
        // The dev server bundles packages apart from the plugins below.
        optimizeDeps: { rolldownOptions: { plugins: [withoutCdn] } },
      }),
      configureServer(server) {
        server.middlewares.use((request, response, next) => {
          const path = decodeURIComponent((request.url ?? '').split('?')[0]);
          if (!path.startsWith('/assets/excalidraw/')) return next();
          const name = path.slice(FONTS_PATH.length + 2);
          if (!path.startsWith(`/${FONTS_PATH}/`) || !fontFiles().includes(name)) {
            response.statusCode = 404;
            response.end();
            return;
          }
          response.setHeader('Content-Type', 'font/woff2');
          createReadStream(join(fontsDir, name)).pipe(response);
        });
      },
    },
    { ...withoutCdn, apply: 'build' },
    {
      name: 'vault:excalidraw-files',
      apply: 'build',
      enforce: 'pre',
      resolveId(source, importer) {
        return importer && isExcalidraw(importer) && source.startsWith('./locales/') ? '\0no-locale' : null;
      },
      load(id) {
        return id === '\0no-locale' ? 'export default {};' : null;
      },
      generateBundle(_options, bundle) {
        if (!existsSync(fontsDir) || !statSync(fontsDir).isDirectory()) this.error('Excalidraw’s fonts have moved.');
        for (const file of fontFiles()) {
          this.emitFile({ type: 'asset', fileName: `${FONTS_PATH}/${file}`, source: readFileSync(join(fontsDir, file)) });
        }
        // An update of Excalidraw could bring the CDN back without anyone noticing.
        for (const [name, output] of Object.entries(bundle)) {
          if (output.type === 'chunk' && output.code.includes(CDN)) this.error(`${name} would load files from ${CDN}`);
        }
      },
    },
  ];
}
