// Fails on a break of the project rules a script can see (CLAUDE.md): what the engine, store and
// screens may import, the shared form parts, the file size limit, and hyphens rather than en dashes.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
// Git lists files with forward slashes on every system, Windows included.
import { dirname, join, normalize } from 'node:path/posix';
import ts from 'typescript';

const MAX_LINES = 600;
/** One pass that doesn't split cleanly (CLAUDE.md, "File size and layout"). */
const LONG_FILES = new Set(['src/engine/parcels.ts']);
/** CLAUDE.md shows an en dash to say not to use one; the others aren't written here. */
const ANY_DASH = new Set(['CLAUDE.md', 'pnpm-lock.yaml']);
const EN_DASH = '\u2013';
const TEXT = /\.(ts|tsx|js|mjs|json|md|html|css|yml|yaml|ps1)$/;

const problems = [];
const lineAt = (text, index) => text.slice(0, index).split('\n').length;
const report = (file, line, message) => problems.push({ file, line, message });

/** Every module a file imports or re-exports, as written, and where. Comments and text don't count. */
const importsOf = (text) =>
  ts
    .preProcessFile(text, true, true)
    .importedFiles.map(({ fileName, pos }) => ({ from: fileName, line: lineAt(text, pos) }));

const isTest = (file) => /\.test\.tsx?$/.test(file) || file === 'src/ui/shared/test-utils.tsx';

function checkImports(file, text) {
  const area = /^src\/(engine|store|ui)\//.exec(file)?.[1];
  if (!area) return;
  for (const { from, line } of importsOf(text)) {
    const target = from.startsWith('.') ? normalize(join(dirname(file), from)) : null;
    const within = (folder) => target === folder || target?.startsWith(`${folder}/`);
    if (area === 'engine' && !within('src/engine')) {
      const testing = from === 'vitest' && (isTest(file) || file === 'src/engine/review-setup.ts');
      if (!testing)
        report(file, line, `the engine can't import ${from}: it is pure functions only`);
    }
    if (area === 'store' && !within('src/store') && !within('src/engine')) {
      if (!(from === 'vitest' && isTest(file)))
        report(file, line, `the store can't import ${from}: only itself and the engine`);
    }
    if (area === 'ui' && target?.startsWith('src/engine/') && target !== 'src/engine/index') {
      if (!(target === 'src/engine/test-helpers' && isTest(file)))
        report(file, line, `import from the engine's index, not ${from}`);
    }
  }
}

/** Screens use the shared form parts (design spec, "Forms and sheets"). */
function checkForms(file, text) {
  if (!/^src\/ui\/.*\.tsx$/.test(file) || isTest(file)) return;
  for (const { index } of text.matchAll(/<select\b/g))
    report(file, lineAt(text, index), 'use OptionSelect, not a browser <select>');
  if (file.startsWith('src/ui/shared/')) return;
  for (const { index } of text.matchAll(/<SheetFooter\b|<SheetContent\s+side="right"/g))
    report(file, lineAt(text, index), 'lay a side sheet out with src/ui/shared/SheetLayout.tsx');
}

// Tracked files, and new ones not ignored, so it can be run before committing. With -z, Git gives
// names with accents and the like as they are, not quoted.
const files = execFileSync('git', ['ls-files', '-coz', '--exclude-standard'], { encoding: 'utf8' })
  .split('\0')
  .filter((f) => TEXT.test(f) && existsSync(f));

for (const file of files) {
  const text = readFileSync(file, 'utf8');
  if (/^(src|e2e|scripts)\//.test(file) && !LONG_FILES.has(file)) {
    const lines = text.replace(/\n$/, '').split('\n').length;
    if (lines >= MAX_LINES)
      report(file, lines, `${lines} lines: keep files under ${MAX_LINES}, split by feature`);
  }
  if (!ANY_DASH.has(file))
    for (let i = text.indexOf(EN_DASH); i !== -1; i = text.indexOf(EN_DASH, i + 1))
      report(file, lineAt(text, i), 'use a plain hyphen, not an en dash');
  checkImports(file, text);
  checkForms(file, text);
}

for (const { file, line, message } of problems) {
  console.error(`${file}:${line}  ${message}`);
  // Shown on the line in the pull request.
  if (process.env.GITHUB_ACTIONS) console.log(`::error file=${file},line=${line}::${message}`);
}
if (problems.length > 0) process.exit(1);
console.log(`Project rules: ${files.length} files checked, none broken.`);
