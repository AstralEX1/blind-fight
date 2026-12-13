// Precompress public files during the build so a first visit never spends VPS CPU compressing the FHE worker.
const { readdirSync, readFileSync, writeFileSync } = require('node:fs');
const { gzipSync } = require('node:zlib');
const { resolve } = require('node:path');
const dist = resolve(__dirname, '../game/dist');
let files = 0, raw = 0, packed = 0;
for (const name of readdirSync(dist, { recursive: true })) {
  if (!/\.(?:js|css|html|json|svg|wasm)$/.test(name)) continue;
  const path = resolve(dist, name);
  const data = readFileSync(path);
  if (data.length < 1024) continue;
  const compressed = gzipSync(data, { level: 6 });
  if (compressed.length >= data.length) continue;
  writeFileSync(path + '.gz', compressed);
  raw += data.length;
  packed += compressed.length;
  files++;
}
console.log('Precompressed public assets', { files, raw, packed });
