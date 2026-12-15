# Burner wallet sponsor

The sponsor tops up Sepolia burner wallets on behalf of the game. `POST /fund` accepts JSON `{address, invite}`. It fetches the current EIP-1559 max fee per gas and sets the target to the greater of the floor and `maxFeePerGas × 45,000,000 × 2`. It transfers only the difference, and never takes an amount from the caller.

The endpoint returns `funded` with `txHash` and `amountWei` (a decimal string), `already-funded`, or `denied` with a `reason`. `funded` means the RPC accepted the transfer; the game must still check the burner balance. `GET /health` returns `ok`, `sponsorBalanceWei`, `lowBalance`, `spentWei`, and `capWei`. An RPC balance error returns HTTP 503 with `ok: false` and null balance fields.

## Run

From `contracts/`, on Node 22 with dependencies installed and the service environment set:

```sh
npx ts-node -T sponsor/server.ts
```

The service does not load an env file. Set secrets through the process manager or a secrets manager. Never use the deployer key: create a separate Sepolia wallet and send a small amount of Sepolia ETH to its public address from a faucet or funded operator wallet. Keep only the amount you are prepared to lose, plus gas for the expected number of transfers. Do not send mainnet ETH. Check `/health` after topping up the wallet.

| Environment variable | Purpose / default |
| --- | --- |
| `SPONSOR_PRIVATE_KEY` | Required. Private key of the dedicated sponsor wallet. |
| `SPONSOR_RPC_URL` | Required. Sepolia HTTP(S) RPC URL. |
| `SPONSOR_INVITES` | Comma-separated random invite codes. Required unless open mode is on. |
| `SPONSOR_OPEN` | `1` disables both invite checks and invite quotas. Off by default. |
| `SPONSOR_ALLOW_ORIGIN` | Exact browser origin (scheme, host, and optional port). Unset by default; set it for a cross-origin game. |
| `SPONSOR_HOST` / `SPONSOR_PORT` | Bind address and port. Defaults: `127.0.0.1` / `8787`. |
| `SPONSOR_TRUST_PROXY` | `1` accepts a single `X-Forwarded-For` IP from a loopback peer. Off by default. |
| `SPONSOR_STATE_FILE` | Path to a JSON file in an existing writable directory. Unset means memory only. |
| `SPONSOR_FLOOR_WEI` | Minimum target. Default: `500000000000000` (0.0005 ETH). |
| `SPONSOR_MAX_GRANT_WEI` | Maximum target before `fee-spike` denial. Default: `5000000000000000` (0.005 ETH). |
| `SPONSOR_MAX_FEE_PER_GAS_WEI` | Grant transfer only. Caps both the tip (larger of 2 gwei and 1.5 × RPC tip) and max fee (2 × base fee + tip). Default: `50000000000` (50 gwei). If base fee reaches the cap the service refuses funding before reserving a grant. Match pricing stays unchanged. |
| `SPONSOR_CAP_WEI` | Cumulative value cap. Default: `50000000000000000` (0.05 ETH). No daily reset. |
| `SPONSOR_LOW_WEI` | Low-balance warning threshold. Default: `5000000000000000` (0.005 ETH). |
| `SPONSOR_ADDRESS_GRANTS` | Max grants per address per UTC day. Default: 2. |
| `SPONSOR_ADDRESS_WEI` | Max value per address per UTC day. Default: `10000000000000000` (0.01 ETH). |
| `SPONSOR_INVITE_GRANTS` | Max grants per invite per UTC day. Default: 5. |
| `SPONSOR_IP_REQUESTS` | Max funding requests per IP per fixed one-minute window. Default: 12. |

## HTTPS and limits

Keep the sponsor bound to loopback and put it behind an HTTPS reverse proxy. Apply body, concurrency, and rate limits at the proxy to both endpoints. To enable per-visitor IP limits behind the proxy, set `SPONSOR_TRUST_PROXY=1` and have the proxy **overwrite** `X-Forwarded-For` with one verified client IP, not append untrusted client headers. Do not expose the backend port. CORS only controls browser reads; it is not authorization. Give the game the HTTPS base URL as `VITE_SPONSOR_URL` and distribute invite URLs privately. Do not log query strings that include invite codes.

Use one sponsor process per wallet; do not use the wallet to send separate transactions. For a public demo, set `SPONSOR_STATE_FILE` on a persistent private volume. The file preserves the cap, address and invite quotas, and unresolved transfers across restarts. IP limits reset on restart. The cap counts transfer value, not gas; the wallet must hold enough for both. Failed or ambiguous attempts that reach the send step conservatively count against the cap and quotas. On a receipt timeout the service will not send another transfer to the same address while the original transfer remains unresolved. If a send or crash leaves a transfer with no known hash, stop the service and reconcile the wallet nonce and transfer history before clearing that address's pending entry. Do not delete or reset cumulative spend accounting to recover a pending entry.
