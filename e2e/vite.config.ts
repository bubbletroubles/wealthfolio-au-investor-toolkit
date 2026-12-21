// Builds the test page around the add-on as packaged (dist/addon.js), giving it the libraries
// Wealthfolio provides at run time. Run `pnpm build` first.
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const path = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  root: path('.'),
  plugins: [tailwindcss()],
  resolve: { alias: { 'built-addon': path('../dist/addon.js') } },
  build: {
    outDir: path('.site'),
    emptyOutDir: true,
    chunkSizeWarningLimit: 10_000,
    rollupOptions: {
      // Libraries' "use client" lines mean nothing here, and there are hundreds of them.
      onwarn: (warning, warn) => {
        if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning);
      },
    },
  },
  preview: { port: 4173, strictPort: true },
});
