// Packages the built add-on as a zip the Wealthfolio host can install.
// Cross-platform replacement for the scaffold's `find … && zip …` script.
import { readFileSync, readdirSync, statSync, existsSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { zipSync } from 'fflate';

const root = process.cwd();
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));

if (pkg.version !== manifest.version) {
  console.error(
    `Version mismatch: package.json ${pkg.version} vs manifest.json ${manifest.version}`,
  );
  process.exit(1);
}
if (!existsSync(join(root, 'dist', 'addon.js'))) {
  console.error('dist/addon.js not found. Run `pnpm build` first.');
  process.exit(1);
}

const files = {};
const add = (path) => {
  files[relative(root, path).split(sep).join('/')] = readFileSync(path);
};
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else if (!name.endsWith('.map') && !name.endsWith('.zip')) add(path);
  }
};

add(join(root, 'manifest.json'));
add(join(root, 'README.md'));
walk(join(root, 'dist'));
if (existsSync(join(root, 'assets'))) walk(join(root, 'assets'));

const out = join(root, 'dist', `${pkg.name}-${pkg.version}.zip`);
writeFileSync(out, zipSync(files, { level: 9 }));
console.log(`Packaged ${Object.keys(files).length} files → ${relative(root, out)}`);
