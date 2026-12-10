import { defineConfig } from 'vite';
import { existsSync, readFileSync } from 'node:fs';

// Curated CC0/OFL/CC-BY assets live in ../assets (see assets/LICENSES.md) and are served from '/'.
// Optional gitignored Landfall SFX set: its index.json is inlined so the game never requests files that are absent.
const lfIndex = '../assets/landfall/sfx/index.json';
const lf = existsSync(lfIndex) ? readFileSync(lfIndex, 'utf8') : 'null';

export default defineConfig({
  define: { __LANDFALL_SFX__: lf },
  publicDir: '../assets',
  server: { port: 5180, host: true },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
});
