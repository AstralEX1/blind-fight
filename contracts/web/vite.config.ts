import { defineConfig } from "vite";
import fs from "fs";
import path from "path";

// COOP/COEP make SharedArrayBuffer available: the FHE encrypt uses threads (about 2x faster).
const headers = { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "credentialless" };
const worker = path.resolve(__dirname, "../node_modules/@zama-fhe/sdk/dist/esm/encrypt.worker.js");

export default defineConfig({
  root: __dirname,
  publicDir: path.resolve(__dirname, "public"),
  server: { headers, port: 5174, strictPort: true },
  preview: { headers, port: 5174, strictPort: true },
  build: { outDir: path.resolve(__dirname, "../dist-web"), emptyOutDir: true, target: "es2022" },
  plugins: [
    {
      name: "copy-encrypt-worker",
      buildStart() {
        fs.mkdirSync(path.resolve(__dirname, "public"), { recursive: true });
        fs.copyFileSync(worker, path.resolve(__dirname, "public/encrypt.worker.js"));
      },
    },
  ],
});
