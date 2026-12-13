// ChainPort on Hardhat ethers + the FHEVM hardhat plugin. Works on the mock (tests) and on Sepolia (scripts/sepolia-pvp.ts).
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { ethers, fhevm } from "hardhat";
import type { Hex } from "viem";
import { BlindFight } from "../../types";
import { BlindFightClient, MinedRevert } from "../../client/sdk";
import type { ChainPort, EventMap, EventName, PvpEvent, TxReceipt } from "../../client/sdk";
import { RULESET_VERSION, reportDomain, reportTypes } from "../../client/blindfight";
import { NonRetryable } from "../../client/queue";
import { gasWithHeadroom } from "../../client/gas";

/** FHE type is byte 30 of a handle; the mock user decrypt needs it. */
const typeOf = (h: string) => parseInt(h.slice(2 + 60, 2 + 62), 16);

export class HardhatPort implements ChainPort {
  readonly address: Hex;
  private c: BlindFight;
  constructor(private signer: HardhatEthersSigner, contract: BlindFight) {
    this.address = signer.address as Hex;
    this.c = contract.connect(signer);
  }
  async assertCompatible() {
    const { chainId } = await ethers.provider.getNetwork();
    if (!fhevm.isMock && chainId !== 11155111n) throw new NonRetryable(`expected Sepolia, got chain ${chainId}`);
    const version = Number(await this.c.getFunction("RULESET_VERSION")());
    if (version !== RULESET_VERSION) throw new NonRetryable(`expected BlindFight ruleset ${RULESET_VERSION}, got ${version}`);
  }
  balance() {
    return ethers.provider.getBalance(this.address);
  }
  async gasPrice() {
    return (await ethers.provider.getFeeData()).maxFeePerGas ?? 1n;
  }
  latestBlock() {
    return ethers.provider.getBlockNumber();
  }
  async chainTime() {
    return (await ethers.provider.getBlock("latest"))!.timestamp;
  }
  async encrypt8(values: readonly number[]) {
    const inp = fhevm.createEncryptedInput(await this.c.getAddress(), this.address);
    for (const v of values) inp.add8(v);
    const e = await inp.encrypt();
    return { handles: e.handles.map((h) => ethers.hexlify(h) as Hex), proof: ethers.hexlify(e.inputProof) as Hex };
  }
  async send(fn: string, args: readonly unknown[], o?: { gasMultiplier?: number }): Promise<Hex> {
    const f = this.c.getFunction(fn);
    // Same headroom rule as the browser port (client/chain.ts, R2-2).
    const gas = gasWithHeadroom(await f.estimateGas(...args), o?.gasMultiplier ?? 1);
    const tx = await f(...args, { gas });
    return tx.hash as Hex;
  }
  private parse(rc: { hash: string; blockNumber: number; logs: readonly { topics: readonly string[]; data: string }[] }): TxReceipt {
    const events = rc.logs.flatMap((l) => {
      try {
        const p = this.c.interface.parseLog({ topics: [...l.topics], data: l.data });
        if (!p) return [];
        const args: Record<string, unknown> = {};
        p.fragment.inputs.forEach((inp, i) => (args[inp.name] = p.args[i]));
        return [{ name: p.name, args }];
      } catch {
        return [];
      }
    });
    return { hash: rc.hash as Hex, blockNumber: rc.blockNumber, events };
  }
  async waitReceipt(hash: Hex): Promise<TxReceipt> {
    // HardhatEthersProvider implements waitForTransaction only on the in-process network; poll the receipt instead.
    for (;;) {
      const rc = await this.receiptOf(hash);
      if (rc instanceof MinedRevert) throw rc;
      if (rc) return rc;
      await new Promise((r) => setTimeout(r, fhevm.isMock ? 5 : 2000));
    }
  }
  async receiptOf(hash: Hex) {
    const rc = await ethers.provider.getTransactionReceipt(hash);
    if (!rc) return null;
    if (rc.status === 1) return this.parse(rc);
    if (rc.status !== 0) return null;
    const tx = await ethers.provider.getTransaction(hash);
    return new MinedRevert(rc.hash as Hex, rc.blockNumber, tx?.gasLimit === rc.gasUsed);
  }
  async readAt<T>(block: number, fn: string, args: readonly unknown[]): Promise<T> {
    const f = (this.c as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[fn];
    return (await f(...args, { blockTag: block })) as T;
  }
  async matchWrite(id: bigint, event: PvpEvent, throughBlock: number, round?: number) {
    const fragment = this.c.interface.getEvent(event);
    if (!fragment || !fragment.inputs.some(i => i.indexed && i.name === "id")) throw new Error("missing indexed D5 event");
    const logs = await ethers.provider.getLogs({
      address: await this.c.getAddress(), topics: [fragment.topicHash, ethers.toBeHex(id, 32)],
      fromBlock: Math.max(1, throughBlock - 99), toBlock: throughBlock,
    });
    for (const log of logs) {
      const ev = this.c.interface.parseLog(log);
      if (ev?.name === event && ev.args.id === id && (round === undefined || Number(ev.args.round) === round)) {
        return { hash: log.transactionHash as Hex, block: log.blockNumber };
      }
    }
    return null;
  }
  async matchesCreated(fromBlock: number) {
    const logs = await this.c.queryFilter(this.c.filters.MatchCreated(undefined, undefined, this.address), fromBlock);
    return logs.map((l) => ({ id: l.args[0] as bigint, block: l.blockNumber, hash: l.transactionHash as Hex }));
  }
  async signReport(matchId: bigint, round: number, winner: number, kh: Hex): Promise<Hex> {
    const { chainId } = await ethers.provider.getNetwork();
    const domain = reportDomain(Number(chainId), (await this.c.getAddress()) as Hex);
    return (await this.signer.signTypedData(domain, { FightReport: [...reportTypes.FightReport] }, { matchId, round, winner, killsHash: kh })) as Hex;
  }
  async userDecrypt(handles: readonly Hex[]) {
    const addr = await this.c.getAddress();
    const out: Record<string, bigint> = {};
    for (const h of handles) out[h] = BigInt(await fhevm.userDecryptEuint(typeOf(h) as never, h, addr, this.signer));
    return out;
  }
  async publicDecrypt(handles: readonly Hex[]) {
    const r = await fhevm.publicDecrypt([...handles]);
    const clearValues: Record<string, bigint> = {};
    for (const h of handles) clearValues[h] = BigInt(r.clearValues[h as `0x${string}`] as bigint | number | boolean);
    return { clearValues, proof: r.decryptionProof as Hex };
  }
  async aclStatus() {
    return { publicDecryptable: false, allowed: {} };
  }
}

export function watch(client: BlindFightClient, timeoutMs = 60_000) {
  const log: { name: EventName; payload: unknown }[] = [];
  client.onAny((name, payload) => log.push({ name, payload }));
  const of = <N extends EventName>(n: N) => log.filter((l) => l.name === n).map((l) => l.payload as EventMap[N]);
  const waitFor = <N extends EventName>(n: N, pred: (p: EventMap[N]) => boolean = () => true) =>
    new Promise<EventMap[N]>((res, rej) => {
      const hit = of(n).find(pred);
      if (hit) return res(hit);
      const t = setTimeout(() => rej(new Error(`timeout waiting for ${n}; failures: ${JSON.stringify(of("tx.failed"))}`)), timeoutMs);
      const un = client.on(n, (p) => {
        if (!pred(p)) return;
        clearTimeout(t);
        un();
        res(p);
      });
    });
  return { log, of, waitFor };
}
