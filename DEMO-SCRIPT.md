# Demo video script — A2A Pay (60–90 seconds)

Target: 75 seconds. One continuous screen recording of `npm run demo` plus
Etherscan pages. Narration in English (on-screen text mirrors it).

## Script

**[0–10s] Hook — show the terminal, repo open.**
> "Two AI agents. One payment. Zero human clicks. This is A2A Pay — agent-to-agent
> settlement on HSP, the HashKey Settlement Platform."

**[10–30s] Negotiation — scroll to the payee/payer lines.**
> "The DataFeed agent offers one thousand API calls for one dollar. The buyer agent
> checks its policy — max ten dollars, allowlisted payee — and accepts.
> If the price were too high, it would counter-offer instead."

**[30–55s] The HSP flow — highlight create_order → prepare → sign → submit.**
> "The order goes through HSP: a signed x402 mandate, then the payer signs an
> EIP-712 authorization — never a transaction, so the payer pays no gas.
> The gateway verifies the signature and executes the payment on-chain."

**[55–75s] Proof — Etherscan payment tx + settlement tx.**
> "Here it is on Sepolia: one dollar moved by transferWithAuthorization,
> status payment-safe, attribution verified — and the settlement is recorded
> on-chain in our registry. Same code runs against live HSP once our IP is
> allowlisted. A2A Pay — agents that pay each other, verifiably."

## Shots to capture

1. `npm run demo` full run (terminal).
2. Etherscan payment tx `0xae72be681744a9b05ccb0f6490e9b8d83c9bf17ab38fc6a67fd64f2a5d476428`
   (Transfer event: payer → payee, 1,000,000).
3. Etherscan settlement tx `0x101a6c88dd4b0b5ab4b2539404a9620168f885851c385bbe55482eafd17d203a`.
4. Receipt JSON `receipts/demo-flow_ebcac2ecc761e3bb.json`.

## Honesty note for the video

Say "simulated HSP gateway, real on-chain settlement" on screen at least once.
Do not claim the live HSP QA server was used — it is IP-allowlisted and was
unreachable from our environment (HTTP 403, reproducible with `npm run probe-live`).
