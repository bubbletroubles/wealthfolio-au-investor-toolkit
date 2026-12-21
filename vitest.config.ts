import { defineConfig } from 'vitest/config';

// Separate from vite.config.ts so tests don't load the React/Tailwind build plugins.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    environment: 'node',
    setupFiles: ['src/engine/review-setup.ts'],
    // `pnpm test:coverage`; CI shows it with scripts/coverage-table.mjs.
    coverage: {
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.test.*', 'src/**/test-*.ts*', 'src/engine/review-setup.ts'],
      reporter: ['json-summary', 'html'],
    },
  },
});
