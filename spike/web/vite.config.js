import { defineConfig } from "vite";

// Cross-origin isolation enables SharedArrayBuffer, which lets tfhe WASM use a thread pool
// for ZK proof generation. Without it encryption runs single-threaded (measured ~2x slower).
const isolation = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": process.env.NO_COI ? "unsafe-none" : "credentialless",
};

export default defineConfig({
  server: { headers: isolation },
  preview: { headers: isolation },
});
