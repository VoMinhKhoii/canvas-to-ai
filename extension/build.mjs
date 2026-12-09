// Bundles the extension into dist/ — load that folder in chrome://extensions —
// and dist-safari/, the same files for the Safari app (../safari).
// The panel is split so pdf.js, SheetJS and JSZip load only when a file needs
// them; the tab proxy is a classic script injected into the Canvas tab.
import { build } from 'esbuild';
import { cpSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

rmSync('dist', { recursive: true, force: true });
rmSync('dist-safari', { recursive: true, force: true });
const common = { bundle: true, target: 'chrome120', logLevel: 'info', legalComments: 'eof' };

// The Chrome Web Store removes items with obfuscated code, and its review read a
// minified pdfmake as obfuscated (warning "Red Titanium", December 2026). So nothing
// is minified, every library comes in its readable build, and the one line in
// pdfmake's bundle that spells a string in pieces (core-js's old-IE iframe fallback
// for Object.create, never run in Chrome) is written out in full.
const PIECED = "var JS = 'java' + SCRIPT + ':';";
const readable = {
  name: 'readable',
  setup(b) {
    b.onLoad({ filter: /pdfmake[\\/]build[\\/]pdfmake\.js$/ }, ({ path }) => {
      const src = readFileSync(path, 'utf8');
      if (src.split(PIECED).length !== 2) throw new Error(`pdfmake.js no longer has exactly one ${PIECED} Check the new build for pieced strings by hand.`);
      return { contents: src.replace(PIECED, "var JS = 'javascript:';"), loader: 'js' };
    });
  },
};

await build({ ...common, entryPoints: { panel: 'src/panel/panel.js', background: 'src/background.js' }, outdir: 'dist', format: 'esm', splitting: true, chunkNames: 'chunks/[name]-[hash]',
  alias: { jszip: 'jszip/dist/jszip.js' }, // its browser field points at jszip.min.js
  plugins: [readable] });
await build({ ...common, entryPoints: { 'tab-proxy': 'src/canvas/tab-proxy.js' }, outdir: 'dist', format: 'iife' });

// One version: package.json's.
const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const manifest = JSON.parse(readFileSync('src/manifest.json', 'utf8'));
writeFileSync('dist/manifest.json', JSON.stringify({ ...manifest, version }, null, 2));
for (const f of ['sidepanel.html', 'sidepanel.css']) cpSync(`src/panel/${f}`, `dist/${f}`);
for (const size of [16, 32, 48, 128]) cpSync(`src/icons/icon-${size}.png`, `dist/icons/icon-${size}.png`);
cpSync('node_modules/pdfjs-dist/build/pdf.worker.mjs', 'dist/pdf.worker.mjs');

// Nothing minified or pieced together reaches the package.
for (const f of readdirSync('dist', { recursive: true }).filter((f) => /\.m?js$/.test(f))) {
  if (/\.min\./.test(f)) throw new Error(`dist/${f} is a minified build: use the library's readable one`);
  if (/['"]java['"]\s*\+/.test(readFileSync(`dist/${f}`, 'utf8'))) throw new Error(`dist/${f} builds "javascript" from pieces`);
}

// Safari has neither a side panel nor a downloads API: its manifest leaves them
// out (the panel then opens in a window and saves a zip; see background.js).
cpSync('dist', 'dist-safari', { recursive: true });
const { side_panel, ...safari } = { ...manifest, version };
safari.permissions = safari.permissions.filter((p) => p !== 'sidePanel' && p !== 'downloads');
// The App Store rejects a Safari extension whose description is over 112 characters.
safari.description = 'Weeks of Canvas course materials, ready to paste into AI. Slides, PDFs and docs, read on your Mac.';
writeFileSync('dist-safari/manifest.json', JSON.stringify(safari, null, 2));
