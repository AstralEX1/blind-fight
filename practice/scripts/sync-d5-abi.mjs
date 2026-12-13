// Run after compiling BlindFight in the contract workspace. No deploy or RPC calls.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
const root = resolve(process.argv[2] ?? '../contracts');
const { abi, contractName, deployedBytecode } = JSON.parse(readFileSync(resolve(root, 'artifacts/contracts/BlindFight.sol/BlindFight.json'), 'utf8'));
assert.equal(contractName, 'BlindFight');
const methods = new Set(abi.filter(x => x.type === 'function').map(x => x.name));
assert.ok(methods.has('RULESET_VERSION') && !methods.has('lockCurseBan'), 'Refusing a legacy ruleset');
const fields = abi.flatMap(x => x.outputs?.flatMap(o => o.components ?? []) ?? []).map(x => x.name);
for (const f of ['firstVulnCard', 'firstMissionCard', 'vulnCard', 'missionCard', 'intrigueCard']) assert.ok(fields.includes(f), `Missing ${f}`);
const bytes = (deployedBytecode.length - 2) / 2;
assert.ok(bytes > 0 && bytes <= 24576, 'Runtime exceeds the EVM limit');
const target = new URL('../src/chain/BlindFight.abi.json', import.meta.url);
const sources = ['blindfight', 'burner', 'cards.gen', 'chain', 'events', 'fhe', 'gas', 'queue', 'sdk'];
const client = sources.map(name => [name, readFileSync(resolve(root, `client/${name}.ts`), 'utf8')]);
assert.match(client.find(([name]) => name === 'chain')[1], /function assertD5Abi\(/);
assert.match(client.find(([name]) => name === 'blindfight')[1], /RULESET_VERSION\s*=\s*5\b/);
for (const [name, source] of client) {
  const out = new URL(`../src/chain/sdk/${name}.ts`, import.meta.url);
  const contents = `// D5 source: contracts/client/${name}.ts. Sync changes from the contract workspace.\n${source}`;
  writeFileSync(out, contents);
  assert.equal(readFileSync(out, 'utf8'), contents);
}
writeFileSync(target, JSON.stringify(abi, null, 2) + '\n');
assert.deepEqual(JSON.parse(readFileSync(target, 'utf8')), abi);
console.log(`D5 ABI matches local Hardhat artifact: ${abi.length} entries; runtime ${bytes} bytes.`);
