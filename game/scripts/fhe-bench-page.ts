// Browser half of scripts/fhe-encrypt-bench.ts. Vite serves and resolves this module in dev.
import { createPublicClient, createWalletClient, http, type Hex, type PublicClient, type WalletClient } from 'viem';
import { sepolia } from 'viem/chains';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { encryptBuild, initFhe } from '../src/chain/sdk/fhe';
import { mirroredFheKey } from '../src/chain/fhe-key';

export async function bench(contract: Hex, mirror: boolean) {
  const t0 = performance.now();
  const marks: Record<string, number> = {};
  const mark = (k: string) => { marks[k] = Math.round(performance.now() - t0); };
  const key = mirror ? await mirroredFheKey('https://relayer.testnet.zama.org', 11155111) : undefined;
  mark(mirror ? (key ? 'mirrorReady' : 'mirrorMissing') : 'noMirror');
  const publicClient = createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia-rpc.publicnode.com') }) as PublicClient;
  const account = privateKeyToAccount(generatePrivateKey());
  const walletClient = createWalletClient({ account, chain: sepolia, transport: http('https://ethereum-sepolia-rpc.publicnode.com') }) as WalletClient;
  const c = initFhe({ publicClient, walletClient, offloadWorker: '/encrypt.worker.js', fheEncryptionKey: key });
  await c.sdk.relayer.fetchFheEncryptionKeyBytes();
  mark('keyVerified');
  const a = await encryptBuild(c, contract, account.address, [1, 2, 3, 4, 5, 6, 7, 8]);
  mark('encrypt1');
  await encryptBuild(c, contract, account.address, [8, 7, 6, 5, 4, 3, 2, 1]);
  mark('encrypt2');
  return { marks, handles: a.handles.length, proofBytes: (a.inputProof.length - 2) / 2 };
}
