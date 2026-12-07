import { defineConfig } from 'astro/config';

export default defineConfig({
  output: 'static',
  server: { port: 4321 },
  devToolbar: { enabled: false },
  // Medallions and the mascot come straight from the mobile app, so the two stay in step.
  vite: { server: { fs: { allow: ['../..'] } } }
});
