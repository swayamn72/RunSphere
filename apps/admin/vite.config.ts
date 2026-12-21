import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { runsphereTheme } from './src/theme-plugin.js';

export default defineConfig({
  plugins: [react(), runsphereTheme()],
  // Playwright specs live in e2e/ and run with `pnpm test:e2e`, not here.
  test: { include: ['src/**/*.test.{ts,tsx}'] },
  // The console imports three role predicates from the domain package, whose
  // index also exports the H3 indexer. Without this h3-js ships unused.
  build: {
    rolldownOptions: {
      treeshake: {
        moduleSideEffects: (id) => !/[\\/](h3-js|packages[\\/]domain)[\\/]/.test(id)
      }
    }
  },
  server: { host: '0.0.0.0', allowedHosts: true, port: 4173 }
});
