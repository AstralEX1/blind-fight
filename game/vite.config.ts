import { defineConfig, type Plugin } from 'vite';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

// Curated CC0/OFL/CC-BY assets live in ../assets (see assets/LICENSES.md) and are served from '/'.
// Optional gitignored Landfall SFX set: its index.json is inlined so the game never requests files that are absent.
const lfIndex = '../assets/landfall/sfx/index.json';
const lf = existsSync(lfIndex) ? readFileSync(lfIndex, 'utf8') : 'null';
// Optional gitignored Stick Fight OST (the 6 main songs). Absent in clean checkouts, so release builds keep CC0 music.
const lfMusic = ['01_stick_fight', '02_stick_around', '03_stick_it_to_the_man', '04_stick_it', '05_sticky_situation', '06_stuck_in_the_middle']
  .map((n) => `landfall/music/stickfight_${n}.ogg`).filter((p) => existsSync(`../assets/${p}`));

// Chain mode (src/chain): the Zama SDK encrypt worker is served at /encrypt.worker.js from node_modules (dev) and
// emitted into dist/ (build). Under Vite the SDK's own worker spawn breaks and the ZK proof would run on the main
// thread (contracts client/fhe.ts). COOP/COEP make SharedArrayBuffer available: threaded encrypt is about 2x faster.
const require = createRequire(import.meta.url);
const workerFile = path.join(path.dirname(require.resolve('@zama-fhe/sdk/package.json')), 'dist/esm/encrypt.worker.js');
const headers = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless' };

function encryptWorker(): Plugin {
  return {
    name: 'zama-encrypt-worker',
    configureServer(server) {
      server.middlewares.use('/encrypt.worker.js', (_req, res) => {
        res.setHeader('Content-Type', 'text/javascript');
        for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
        res.end(readFileSync(workerFile));
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'encrypt.worker.js', source: readFileSync(workerFile) });
    },
  };
}

// Sepolia uses the real relayer. Omit the SDK's local-only signer fixtures from all browser builds.
function omitLocalRelayer(): Plugin {
  return {
    name: 'omit-local-relayer-fixtures',
    enforce: 'pre',
    load(id) {
      if (!id.endsWith('/@fhevm/sdk/_esm/core/modules/relayer/cleartext/signers.js')) return null;
      return `
        const unavailable = () => { throw new Error('Local cleartext relayer disabled in this client'); };
        export const isForgeFhevmV1KmsSigner = () => false;
        export const getKmsSignersPrivateKeyMap = unavailable;
        export const getCoprocessorSignersPrivateKeyMap = unavailable;
        export const pickRespondingKmsSigners = unavailable;
        export const signKmsSigncryptedShares = unavailable;
      `;
    },
  };
}

// landing.html is copied verbatim from publicDir. Give its small entry a stable URL;
// the burner and its viem dependencies stay in shared, lazy, hashed game chunks.
function landingPrefund(): Plugin {
  const url = '/landing/prefund.js';
  const entry = '/src/chain/landing-prefund.ts';
  return {
    name: 'landing-prefund',
    configureServer(server) {
      server.middlewares.use(url, (_req, res) => {
        res.setHeader('Content-Type', 'text/javascript');
        res.end(`import '${entry}'`);
      });
    },
    buildStart() {
      if (this.meta.watchMode) return;
      this.emitFile({ type: 'chunk', id: path.resolve(entry.slice(1)), fileName: url.slice(1) });
    },
  };
}

// Only public deployment coordinates belong in the read-only scanner.
const d5 = require('../contracts/deployments/sepolia/BlindFight.json');
export default defineConfig({
  define: { __LANDFALL_SFX__: lf, __LANDFALL_MUSIC__: JSON.stringify(lfMusic), __D5_DEPLOYMENT__: JSON.stringify({address:d5.address, block:d5.receipt.blockNumber}) },
  publicDir: '../assets',
  plugins: [omitLocalRelayer(), encryptWorker(), landingPrefund()],
  server: { port: 5180, host: true, headers },
  preview: { headers },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
});
