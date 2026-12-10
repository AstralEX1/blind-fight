import { defineConfig } from 'vite';

// Curated CC0/OFL/CC-BY assets live in ../assets (see assets/LICENSES.md) and are served from '/'.
export default defineConfig({
  publicDir: '../assets',
  server: { port: 5180, host: true },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
});
