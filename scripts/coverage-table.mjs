// Prints coverage/coverage-summary.json (`pnpm test:coverage`) as a Markdown table for the CI run's
// summary page: the engine first, the least covered files at the top. It never fails a build.
import { existsSync, readFileSync } from 'node:fs';
import { relative } from 'node:path';

const path = 'coverage/coverage-summary.json';
if (!existsSync(path)) {
  console.log('No coverage was recorded.');
  process.exit(0);
}
const { total, ...byFile } = JSON.parse(readFileSync(path, 'utf8'));
const files = Object.entries(byFile)
  .map(([file, c]) => ({ file: relative(process.cwd(), file).replaceAll('\\', '/'), ...c }))
  .filter((f) => f.lines.total > 0)
  .sort((a, b) => a.branches.pct - b.branches.pct || a.lines.pct - b.lines.pct);

const table = (rows) =>
  [
    '| File | Lines | Branches |',
    '| --- | ---: | ---: |',
    ...rows.map((f) => `| ${f.file} | ${f.lines.pct}% | ${f.branches.pct}% |`),
  ].join('\n');
const engine = files.filter((f) => f.file.startsWith('src/engine/'));
const rest = files.filter((f) => !f.file.startsWith('src/engine/'));

console.log(`## Test coverage

Lines ${total.lines.pct}%, branches ${total.branches.pct}%. For information only: a line that ran isn't
always a line that was checked.

### Tax engine

${table(engine)}

<details><summary>Everything else</summary>

${table(rest)}

</details>`);
