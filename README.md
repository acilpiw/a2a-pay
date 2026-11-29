# A2A Pay — HSP Agentic Payment Agent

**Track 2 — Agent Payments & A2A Settlement · HSK Chain Horizon Hackathon · Seoul (DoraHacks)**

Two AI agents negotiate and settle a payment agent-to-agent, using the
**HashKey Settlement Platform (HSP)** flow: the payee agent issues payment terms,
the payer agent approves and signs an **EIP-712 EIP-3009 authorization**, and the
**HSP Gateway** verifies the signature and executes the payment on-chain.
The settlement is then recorded in an on-chain registry anyone can verify.

> **Live vs simulated — read this first.** The agent logic, the x402 v2 mandate,
> the EIP-712 signing, the signature verification and the on-chain settlement are
> **real**. The HSP QA server itself is **not reachable from this environment**:
> `https://mcp-qa.hashkeymerchant.com/` returns **HTTP 403 (Cloudflare)** and
> requires the team's public egress IP to be allowlisted by HSP first
> (verified 2026-11-29 with the real MCP SDK — run `npm run probe-live` to
> reproduce). So the demo runs against a **simulated gateway** that implements
> the exact same 8 MCP tools with the exact same semantics, and executes a
> **real `transferWithAuthorization` transaction on Sepolia**. Flip one env var
> (`HSP_MODE=live`) to use the real HSP QA server once allowlisted — no agent
> code changes. Nothing in this repo pretends a simulated run is a live HSP payment:
> every receipt carries `"mode": "simulated"`.

## Demo result (verified on-chain, 2026-11-29)

| Item | Value |
|---|---|
| Payment | **$1.00** (1,000,000 raw mUSDC, 6 decimals) — DataFeed Agent sold 1,000 API calls |
| Payment tx | [0xae72be681744a9b05ccb0f6490e9b8d83c9bf17ab38fc6a67fd64f2a5d476428](https://sepolia.etherscan.io/tx/0xae72be681744a9b05ccb0f6490e9b8d83c9bf17ab38fc6a67fd64f2a5d476428) — block 12236695, status success |
| Status reached | `payment-safe` (1 confirmation), `attribution_verified: true` |
| Settlement tx | [0x101a6c88dd4b0b5ab4b2539404a9620168f885851c385bbe55482eafd17d203a](https://sepolia.etherscan.io/tx/0x101a6c88dd4b0b5ab4b2539404a9620168f885851c385bbe55482eafd17d203a) — block 12236696 |
| Receipt | [`receipts/demo-flow_ebcac2ecc761e3bb.json`](receipts/demo-flow_ebcac2ecc761e3bb.json) |
| Payee balance after | 1,000,000 mUSDC (verified via `cast call balanceOf`) |
| Payer balance after | 99,000,000 mUSDC (100 minted − 1 paid) |
| Second run (2026-11-29) | payment [0x22afefb363a82b1102fa14a9d32b3aa7f03f67de6b4cb037334026ff9d2fb104](https://sepolia.etherscan.io/tx/0x22afefb363a82b1102fa14a9d32b3aa7f03f67de6b4cb037334026ff9d2fb104), settlement [0xbdc1414b00b91cad05e76689c572ed12c469e88f7379c1b501b1f5a93fac9b2e](https://sepolia.etherscan.io/tx/0xbdc1414b00b91cad05e76689c572ed12c469e88f7379c1b501b1f5a93fac9b2e), receipt [`receipts/demo-flow_718b410dfe761c4f.json`](receipts/demo-flow_718b410dfe761c4f.json) |

**Demo video:** [`demo.mp4`](demo.mp4) (28 s, terminal recording of the
second run above) — also at
https://muse.ai/files/1453565234501650/2249510722634219/jj41ot54ibmqifgztd9kf85a/a2a-pay-demo.mp4
(link expires 2026-12-01; the copy in this repo is permanent).

## Deployed contracts (Ethereum Sepolia — accepted for testing by the hackathon's own faucet guide)

| Contract | Address | Deploy tx |
|---|---|---|
| MockUSDC (EIP-3009 test USDC) | [0xE2c613bA3515a62dC1eF1B247c3b15f0cb014272](https://sepolia.etherscan.io/address/0xE2c613bA3515a62dC1eF1B247c3b15f0cb014272) | [0x1c62a53b…](https://sepolia.etherscan.io/tx/0x1c62a53b8ace0b7f982f07d2aa72d9a3fa73b8a026fde92a6e2415ede1b3a527) |
| SettlementRegistry | [0xfF8B8686A88263cBC0acc90401181FAC9D2bEa7f](https://sepolia.etherscan.io/address/0xfF8B8686A88263cBC0acc90401181FAC9D2bEa7f) | [0x0160f44a…](https://sepolia.etherscan.io/tx/0x0160f44a9ee13c47e6f8820641aa0fc339bd94bd46ce9dfe6fcb7d5ad64837c1) |

MockUSDC is a stand-in for Circle USDC on Sepolia
(`0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238`), which also implements
EIP-3009 — the payer signing code is identical against the real token.
Swap `TOKEN_ADDRESS` to use it (needs a manual Circle faucet claim).
All funding was Sepolia test ETH (no real value).

## How it works

```
PayeeAgent (DataFeed)                PayerAgent (Buyer)
  │  proposes terms: 1,000 calls       │  policy: max $10, allowlisted
  │  $1.00, x402 v2 cart mandate       │  payee + service
  │ ─────────────────────────────────> │  accepts (or counter-offers once)
  │                                      │
  │        HSP Gateway (8 MCP tools)     │
  │   get_chain_config → network/token/protocol (eip3009)
  │   create_order(merchant_name, pay_to, cart_mandate)
  │   prepare_payment(flow_id, payer, eip3009) → EIP-712 typed data
  │   payer signs TransferWithAuthorization (EIP-712, 5-min quote)
  │   finalize_payment(signature, payload, mandate, cart_hash)
  │        → verifies signature (ecrecover), returns mandate
  │   submit_payment(mandate) → gateway broadcasts
  │        transferWithAuthorization on-chain (payer pays NO gas)
  │   query_payment polling → payment-submitted → payment-safe
  │        → payment-finalized
  │
  │        SettlementRegistry.recordSettlement(...) on-chain receipt
```

Negotiation is real: if the ask exceeds the payer's `$10` cap, the payer
counter-offers `$10` and the payee accepts only if it is ≥ 80% of the ask
(verified: $12 ask → $10 counter accepted).

## Run it

```bash
npm install
cp .env.example .env   # HSP_MODE=simulated by default
npm run demo           # full end-to-end run, prints a receipt
npm run probe-live     # probe the real HSP QA MCP endpoint (expect 403 until allowlisted)
```

Wallets are generated locally into `wallets/` (0600, gitignored): `deployer`,
`payer`, `payee`, `gateway`. The demo mints test mUSDC to the payer first.

To use the **live** HSP server:

```bash
HSP_MODE=live npm run demo
```

## Project structure

```
contracts/
  src/MockUSDC.sol            ERC20 (6 dec) + EIP-3009 transferWithAuthorization
  src/SettlementRegistry.sol  append-only on-chain receipt book for A2A payments
src/
  config.js                   networks (Sepolia / HSK testnet 133 / HSK mainnet 177)
  agents.js                   PayeeAgent, PayerAgent, runPaymentFlow (8-step HSP flow)
  settlement.js               SettlementRegistry recording
  hsp/
    liveClient.js             real MCP client for HSP QA (8 tools)
    simulatedGateway.js       faithful local gateway (same tools/semantics, real on-chain execution)
scripts/
  demo.mjs                    end-to-end demo (negotiate → sign → submit → poll → record)
  probe-hsp-live.mjs          reproduces the HSP QA 403 block
receipts/                     demo receipts with real tx hashes
```

## What still needs the user (before a live-HSP demo / submit)

1. **HSP QA IP allowlist (required for live mode).** The VM's egress IP rotates
   across a pool (observed `2606:54c1:1:230::170:141`,
   `2606:54c1:1:516::48c:28`, `2606:54c1:1:15c::3ee:e`, …). The team must
   give HSP its stable public egress IP (or ask HSP to allowlist the range) and
   wait for confirmation. Contact: Telegram `@w3frances`, email
   `dingyunpeng@hashkey.com`. Until then, live mode is blocked — simulated mode
   is the honest, working demo.
2. **HSK testnet HSK (optional, for an HSK-native deploy).** The HSK faucet
   (`faucet.hashkeychain.net`, API `faucet-api.hashkeychain.net/api/faucet/drip`)
   requires a reCAPTCHA token, so it must be claimed manually from a browser.
   The code already supports `NETWORK=hsk_testnet` (chain 133); contracts deploy
   unchanged. Sepolia deployment is explicitly accepted for testing during the
   hackathon per the official faucet guide.
3. **DoraHacks submit.** GitHub repo + demo video; the agent does not log in
   to DoraHacks — submit from the team's account before **Dec 3, 2026 11:00 WIB**.

## References

- HSP Agentic Payment Guide (DoraHacks, rev 2026-10-30) — MCP endpoint, 8 tools, EIP-712 flow
- HSP API docs: https://hashkey-merchant.github.io/en/index.html#/
- HSK Chain docs: https://docs.hskchain.net/ · Testnet RPC `https://testnet.hsk.xyz` (chain 133)
- Hackathon: https://dorahacks.io/hackathon/hskchainseoul/detail

## License

MIT — see [LICENSE](LICENSE).
