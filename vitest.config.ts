import { defineConfig } from 'vitest/config';

// Separate from vite.config.ts so tests don't load the React/Tailwind build plugins.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    environment: 'node',
    setupFiles: ['src/engine/review-setup.ts'],
  },
});
