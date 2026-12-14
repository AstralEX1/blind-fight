// Copies the public Sepolia FHE encryption key and CRS (Zama relayer v2/keyurl) into game/dist/fhe/.
// The browser then loads about 4.6 MB from this site instead of the relayer's S3 bucket, which can be
// very slow from some regions. The SDK still verifies these bytes against KMSGeneration on Sepolia,
// and the client uses them only when the relayer still names the same key ids (src/chain/fhe-key.ts).
// Files are cached in .cache/fhe-keys/ by data id so a rebuild does not download them again.
const { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync } = require('node:fs');
const { resolve } = require('node:path');

const RELAYER = 'https://relayer.testnet.zama.org';
const CHAIN_ID = 11155111;
const root = resolve(__dirname, '..');
const cache = resolve(root, '.cache/fhe-keys');
const out = resolve(root, 'game/dist/fhe');

async function get(url, binary) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(binary ? 900_000 : 30_000) });
      if (!res.ok) throw new Error(`${res.status} ${url}`);
      return binary ? Buffer.from(await res.arrayBuffer()) : res.json();
    } catch (error) {
      if (attempt >= 3) throw error;
      console.warn('Retrying', url, String(error));
    }
  }
}

async function cached(id, url) {
  if (!/^\d+$/.test(id)) throw new Error(`Unexpected data id ${id}`);
  const file = resolve(cache, id + '.bin');
  if (existsSync(file)) return readFileSync(file);
  console.log('Downloading', url);
  const bytes = await get(url, true);
  mkdirSync(cache, { recursive: true });
  writeFileSync(file, bytes);
  return bytes;
}

(async () => {
  const body = await get(`${RELAYER}/v2/keyurl`, false);
  const info = body?.response;
  const pk = info?.fheKeyInfo?.[0]?.fhePublicKey;
  const crs = info?.crs?.['2048'];
  if (!pk?.dataId || pk.urls?.length !== 1 || !crs?.dataId || crs.urls?.length !== 1) throw new Error('Unexpected keyurl response');
  const [pkBytes, crsBytes] = await Promise.all([cached(pk.dataId, pk.urls[0]), cached(crs.dataId, crs.urls[0])]);
  mkdirSync(out, { recursive: true });
  const pkName = `pk-${pk.dataId.slice(-16)}.bin`;
  const crsName = `crs-${crs.dataId.slice(-16)}.bin`;
  copyFileSync(resolve(cache, pk.dataId + '.bin'), resolve(out, pkName));
  copyFileSync(resolve(cache, crs.dataId + '.bin'), resolve(out, crsName));
  const manifest = {
    relayerUrl: RELAYER, chainId: CHAIN_ID,
    publicKey: { id: pk.dataId, file: pkName, size: pkBytes.length },
    crs: { id: crs.dataId, capacity: 2048, file: crsName, size: crsBytes.length },
  };
  writeFileSync(resolve(out, 'keys.json'), JSON.stringify(manifest));
  console.log('Mirrored FHE key material', manifest);
})().catch((error) => {
  // A missing mirror only removes the speed-up. The client falls back to the relayer's own download.
  console.error('FHE key mirror skipped:', String(error));
  process.exitCode = process.env.FHE_MIRROR_REQUIRED ? 1 : 0;
});
