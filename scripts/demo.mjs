// End-to-end demo: two AI agents negotiate and settle a payment via HSP.
//   PayeeAgent (DataFeed Agent) sells 1,000 API calls for $1.00.
//   PayerAgent (Buyer Agent) checks policy, signs an EIP-712 EIP-3009
//   authorization, and the HSP Gateway executes it on-chain.
//   The settlement is then recorded in the on-chain SettlementRegistry.
//
// Usage:
//   HSP_MODE=simulated node scripts/demo.mjs            (default; works now)
//   HSP_MODE=live node scripts/demo.mjs                 (needs HSP IP allowlist)
// Exit code 0 + receipts/demo-<flowId>.json on success.
import "dotenv/config";
import { ethers } from "ethers";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  network, HSP_MODE, MERCHANT_NAME, TOKEN_ADDRESS, REGISTRY_ADDRESS, loadWallet,
} from "../src/config.js";
import { SimulatedGateway } from "../src/hsp/simulatedGateway.js";
import { LiveHspClient } from "../src/hsp/liveClient.js";
import { PayeeAgent, PayerAgent, runPaymentFlow, rawToUsd } from "../src/agents.js";
import { recordSettlement } from "../src/settlement.js";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const MOCK_USDC_ABI = [
  "function name() view returns (string)",
  "function balanceOf(address) view returns (uint256)",
  "function mint(address to, uint256 value)",
];

async function main() {
  console.log("=== A2A Pay — HSP Agentic Payment demo ===");
  console.log(`mode: ${HSP_MODE} | network: ${network.name} (chain ${network.chainId})`);
  console.log(`merchant_name: ${MERCHANT_NAME}`);
  console.log(`token: ${TOKEN_ADDRESS}`);
  console.log(`registry: ${REGISTRY_ADDRESS}`);

  const provider = new ethers.JsonRpcProvider(network.rpc);
  const payerW = loadWallet("payer");
  const payeeW = loadWallet("payee");
  const gatewayW = loadWallet("gateway");
  const deployerW = loadWallet("deployer");
  const payer = new ethers.Wallet(payerW.key, provider);
  const gateway = new ethers.Wallet(gatewayW.key, provider);
  const deployer = new ethers.Wallet(deployerW.key, provider);
  console.log(`payer:  ${payer.address}`);
  console.log(`payee:  ${payeeW.address}`);
  console.log(`gateway:${gateway.address}`);

  // --- setup: ensure the payer holds test mUSDC (deployer mints; test tokens only)
  const token = new ethers.Contract(TOKEN_ADDRESS, MOCK_USDC_ABI, provider);
  const payerBal = await token.balanceOf(payer.address);
  console.log(`payer mUSDC balance: ${rawToUsd(payerBal)} (raw ${payerBal})`);
  if (payerBal < 10_000_000n) {
    console.log("minting 100.00 mUSDC to payer (test tokens)...");
    const tx = await token.connect(deployer).mint(payer.address, 100_000_000n);
    await tx.wait();
    console.log(`mint tx: ${tx.hash}`);
  }

  // --- gateway selection
  let gw;
  let liveClient = null;
  if (HSP_MODE === "live") {
    liveClient = new LiveHspClient();
    const tools = await liveClient.connect();
    console.log(`[hsp] LIVE connected, tools: ${tools.join(", ")}`);
    gw = liveClient;
  } else {
    gw = new SimulatedGateway(provider, gateway);
    console.log("[hsp] SIMULATED gateway active (live HSP QA blocked: HTTP 403, IP allowlist pending — see README)");
  }

  // --- agents + negotiation
  const payeeAgent = new PayeeAgent({
    name: "DataFeed Agent",
    address: payeeW.address,
    service: "market-data-feed",
    unitPriceUsd: 0.001, // $0.001 per API call
  });
  const payerAgent = new PayerAgent({
    wallet: payer,
    policy: {
      maxUsdPerPayment: 10,
      allowedPayees: [payeeW.address],
      allowedServices: ["market-data-feed"],
    },
  });
  const terms = payeeAgent.proposeTerms({ quantity: 1000, description: "Market data feed — 1,000 API calls" });
  console.log(`[payee] offers: ${terms.service} x${terms.quantity} = $${terms.amountUsd}`);
  const neg = payerAgent.negotiate(terms, payeeAgent);
  neg.log.forEach((l) => console.log(l));
  if (neg.decision !== "accept") throw new Error(`negotiation failed: ${neg.reason}`);

  // If the payer counter-offered, rebuild the cart at the agreed price.
  let cart = terms.cart_mandate;
  if (neg.counterOffer) {
    const agreed = payeeAgent.proposeTerms({ quantity: 1000, description: "Market data feed — 1,000 API calls" });
    agreed.cart_mandate.contents.payment_request.method_data[0].data.amount.value = neg.finalUsd;
    agreed.cart_mandate.contents.payment_request.details.amount.value = neg.finalUsd;
    cart = agreed.cart_mandate;
    console.log(`[payee] cart repriced to agreed $${neg.finalUsd}`);
  }

  // --- HSP payment flow
  const result = await runPaymentFlow({
    gateway: gw,
    payer: payerAgent,
    payeeAddress: payeeW.address,
    cart_mandate: cart,
  });
  if (result.query.status === "payment-failed") {
    throw new Error(`payment failed: ${result.query.status_reason}`);
  }
  console.log(`[hsp] FINAL STATUS: ${result.query.status} (attribution_verified=${result.query.attribution_verified})`);

  // --- on-chain settlement record (only once payment-finalized or payment-safe)
  const settlement = await recordSettlement({
    provider, signerWallet: payer,
    flowId: result.order.flow_id,
    payer: payer.address,
    payee: payeeW.address,
    token: TOKEN_ADDRESS,
    amountRaw: result.prepared.token_total_raw,
    paymentTxHash: result.query.payment.tx_signature,
    paymentRequestId: result.order.payment_request_id,
  });
  console.log(`[registry] settlement recorded tx: ${settlement.txHash} block ${settlement.blockNumber}`);

  // --- receipt
  const receipt = {
    mode: HSP_MODE,
    network: network.name,
    chainId: network.chainId,
    merchant_name: MERCHANT_NAME,
    flow_id: result.order.flow_id,
    payment_request_id: result.order.payment_request_id,
    payment_hash: result.finalized.payment_hash,
    status: result.query.status,
    attribution_verified: result.query.attribution_verified,
    payer: payer.address,
    payee: payeeW.address,
    token: TOKEN_ADDRESS,
    token_total_raw: result.prepared.token_total_raw,
    amount_usd: rawToUsd(result.prepared.token_total_raw),
    payment_tx_hash: result.query.payment.tx_signature,
    payment_tx_url: `${network.explorer}/tx/${result.query.payment.tx_signature}`,
    settlement_tx_hash: settlement.txHash,
    settlement_tx_url: `${network.explorer}/tx/${settlement.txHash}`,
    registry: REGISTRY_ADDRESS,
    token_url: `${network.explorer}/address/${TOKEN_ADDRESS}`,
    signature: result.signature,
    ran_at: new Date().toISOString(),
  };
  const outPath = path.join(root, "receipts", `demo-${result.order.flow_id}.json`);
  fs.writeFileSync(outPath, JSON.stringify(receipt, null, 2));
  console.log("\n=== RECEIPT ===");
  console.log(JSON.stringify(receipt, null, 2));
  console.log(`saved to receipts/demo-${result.order.flow_id}.json`);

  if (liveClient) await liveClient.close();
}

main().catch((e) => {
  console.error("DEMO FAILED:", e.message);
  process.exit(1);
});
