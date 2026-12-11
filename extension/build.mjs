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
// is minified and every library comes in its readable build. The review then
// rejected 0.9.1 for core-js's old-IE fallback for Object.create inside pdfmake's
// bundle: it writes a <script> tag, built from pieces, into an ActiveX document or a
// javascript: iframe. Chrome and Safari have Object.create, so it never runs; the
// build cuts it out and leaves Object.create(null) in its place.
const IE_START = "var GT = '>';\nvar LT = '<';\nvar PROTOTYPE = 'prototype';\nvar SCRIPT = 'script';\n";
const IE_END = 'hiddenKeys[IE_PROTO] = true;';
const NO_IE = "var PROTOTYPE = 'prototype';\nvar IE_PROTO = sharedKey('IE_PROTO');\nvar EmptyConstructor = function () { /* empty */ };\nvar NullProtoObject = function () { return Object.create(null); };\n\n";
const readable = {
  name: 'readable',
  setup(b) {
    b.onLoad({ filter: /pdfmake[\\/]build[\\/]pdfmake\.js$/ }, ({ path }) => {
      const src = readFileSync(path, 'utf8');
      const start = src.indexOf(IE_START);
      const end = src.indexOf(IE_END, start);
      if (start < 0 || end < 0 || src.indexOf(IE_START, start + 1) >= 0) throw new Error("pdfmake.js no longer has core-js's old-IE Object.create fallback where the build expects it. Check the new build by hand.");
      return { contents: src.slice(0, start) + NO_IE + src.slice(end), loader: 'js' };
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

// Nothing minified, pieced together or writing script tags reaches the package.
for (const f of readdirSync('dist', { recursive: true }).filter((f) => /\.m?js$/.test(f))) {
  if (/\.min\./.test(f)) throw new Error(`dist/${f} is a minified build: use the library's readable one`);
  const js = readFileSync(`dist/${f}`, 'utf8');
  if (/['"]java['"]\s*\+/.test(js)) throw new Error(`dist/${f} builds "javascript" from pieces`);
  if (/NullProtoObjectVia|LT \+ SCRIPT/.test(js)) throw new Error(`dist/${f} has core-js's old-IE Object.create fallback`);
}

// Safari has neither a side panel nor a downloads API: its manifest leaves them
// out (the panel then opens in a window and saves a zip; see background.js).
cpSync('dist', 'dist-safari', { recursive: true });
const { side_panel, ...safari } = { ...manifest, version };
safari.permissions = safari.permissions.filter((p) => p !== 'sidePanel' && p !== 'downloads');
// The App Store rejects a Safari extension whose description is over 112 characters.
safari.description = 'Weeks of Canvas course materials, ready to paste into AI. Slides, PDFs and docs, read on your Mac.';
writeFileSync('dist-safari/manifest.json', JSON.stringify(safari, null, 2));
