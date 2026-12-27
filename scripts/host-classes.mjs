// Lists the add-on's classes that Wealthfolio compiles, for the browser tests (docs/development.md,
// "Browser test"). The add-on ships no CSS, so a class Wealthfolio doesn't use does nothing; with
// this list the tests lay out as the app does. Run it after using a new class:
//   node scripts/host-classes.mjs [Wealthfolio checkout, ../wealthfolio unless given]
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = join(resolve(process.argv[2] ?? '../wealthfolio'), 'apps/frontend');
const require = createRequire(join(root, 'package.json'));
const vite = join(dirname(require.resolve('vite/package.json')), 'dist/node/index.js');
const { build } = await import(pathToFileURL(vite).href);
const tailwind = (await import(pathToFileURL(require.resolve('@tailwindcss/vite')).href)).default;

const outDir = mkdtempSync(join(tmpdir(), 'host-css-'));
let css = '';
try {
  await build({
    configFile: false,
    root,
    logLevel: 'warn',
    publicDir: false,
    plugins: [tailwind()],
    build: {
      outDir,
      assetsInlineLimit: 1e8,
      rollupOptions: { input: join(root, 'src/globals.css') },
    },
  });
  const files = readdirSync(outDir, { recursive: true, encoding: 'utf8' });
  css = files
    .flatMap((f) => (f.endsWith('.css') ? readFileSync(join(outDir, f), 'utf8') : []))
    .join('');
} finally {
  rmSync(outDir, { recursive: true, force: true });
}
const host = new Set(
  [...css.matchAll(/\.((?:\\.|[\w-])+)/g)].map((m) => m[1].replace(/\\(.)/g, '$1')),
);
const words = new Set(
  readdirSync('src/ui', { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.tsx') && !f.endsWith('.test.tsx'))
    .flatMap((f) => readFileSync(join('src/ui', f), 'utf8').split(/[\s"'`]+/)),
);
const used = [...words].filter((w) => host.has(w)).sort();
writeFileSync('e2e/host-classes.txt', used.join('\n') + '\n');
console.log(`${used.length} classes the add-on uses are in Wealthfolio's CSS.`);
