// Simulated HSP Gateway — a faithful local stand-in for the real HSP QA MCP server.
//
// WHY THIS EXISTS: the real HSP QA endpoint (https://mcp-qa.hashkeymerchant.com/)
// is IP-allowlisted and Cloudflare-guarded. From this environment it returns
// HTTP 403 (verified 2026-11-29 with the real MCP SDK — see scripts/probe-hsp-live.mjs).
// Until the team's egress IP is allowlisted by HSP, no live call is possible.
//
// WHAT IS REAL HERE vs WHAT IS SIMULATED — stated plainly:
//   REAL:  the x402 v2 cart mandate structure, the EIP-712 TransferWithAuthorization
//          typed-data signing (payer wallet signs with ethers), the signature
//          verification (ecrecover), and the settlement itself — the gateway
//          broadcasts a REAL transferWithAuthorization transaction to MockUSDC
//          on Sepolia and the payment is confirmed on-chain (tx hash in receipt).
//   SIMULATED: the HSP server side — order book, quote locking, JWT issuance and
//          status polling are implemented locally in this file instead of by
//          HashKey's QA server. The function names, parameters and status values
//          mirror the 8 MCP tools from the official Agentic Payment Guide
//          (get_chain_config, create_order, get_order, prepare_payment,
//          finalize_payment, estimate_fee, submit_payment, query_payment) so the
//          agent code works unchanged when HSP_MODE=live.
//
// Never label a simulated run as a live HSP payment. Receipts carry mode:"simulated".
import { ethers } from "ethers";
import crypto from "node:crypto";
import { network, TOKEN_ADDRESS, TOKEN_DECIMALS, MERCHANT_NAME } from "../config.js";

export const GATEWAY_MODE = "simulated";

const MOCK_USDC_ABI = [
  "function name() view returns (string)",
  "function decimals() view returns (uint8)",
  "function balanceOf(address) view returns (uint256)",
  "function nonces(address) view returns (uint256)",
  "function transferWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce,uint8 v,bytes32 r,bytes32 s)",
  "function DOMAIN_SEPARATOR() view returns (bytes32)",
];

const REQUIRED_CONFIRMATIONS = 2; // payment-safe at half, finalized at full

export class SimulatedGateway {
  constructor(provider, gatewayWallet) {
    this.provider = provider;
    this.gatewayWallet = gatewayWallet; // pays gas for transferWithAuthorization
    this.token = new ethers.Contract(TOKEN_ADDRESS, MOCK_USDC_ABI, provider);
    this.orders = new Map(); // flowId -> order record
    this.payments = new Map(); // paymentRequestId -> payment record
  }

  // ---- 1. get_chain_config -------------------------------------------------
  async get_chain_config() {
    const name = await this.token.name();
    return {
      mode: GATEWAY_MODE,
      networks: [
        {
          network: network.name,
          chain_id: network.chainId,
          contract_address: TOKEN_ADDRESS,
          coin: "mUSDC",
          tokens: [
            {
              address: TOKEN_ADDRESS,
              symbol: "mUSDC",
              name,
              decimals: TOKEN_DECIMALS,
              payment_protocol: "eip3009",
              note: "MockUSDC (EIP-3009). Real Circle USDC Sepolia: 0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238",
            },
          ],
        },
      ],
    };
  }

  // ---- 2. create_order -----------------------------------------------------
  async create_order({ merchant_name, pay_to, cart_mandate }) {
    if (merchant_name !== MERCHANT_NAME) {
      throw new Error(`merchant_name must be exactly "${MERCHANT_NAME}" (team attribution)`);
    }
    if (!/^0x[0-9a-fA-F]{40}$/.test(pay_to)) throw new Error("pay_to must be a 42-char 0x address");
    const contents = cart_mandate?.contents;
    if (!contents?.id || !contents?.cart_expiry) throw new Error("cart_mandate.contents needs id + cart_expiry (RFC3339)");
    const methods = contents?.payment_request?.method_data;
    if (!Array.isArray(methods) || methods.length === 0) throw new Error("cart_mandate needs payment_request.method_data[]");
    for (const m of methods) {
      if (!m.supported_methods?.includes("https://www.x402.org/")) throw new Error("supported_methods must include https://www.x402.org/");
      if (m.data?.x402Version !== 2) throw new Error("data.x402Version must be 2");
      if (m.data?.amount?.currency !== "USD") throw new Error("amount.currency must be USD");
    }
    const flow_id = `flow_${crypto.randomBytes(8).toString("hex")}`;
    const payment_request_id = `pr_${crypto.randomBytes(8).toString("hex")}`;
    const record = {
      flow_id, payment_request_id, merchant_name, pay_to,
      cart_mandate, status: "created", createdAt: new Date().toISOString(),
    };
    this.orders.set(flow_id, record);
    return {
      flow_id,
      payment_request_id,
      payment_url: `https://hsp.local/pay/${flow_id}`,
      status: "created",
    };
  }

  // ---- 3. get_order --------------------------------------------------------
  async get_order({ flow_id }) {
    const o = this.orders.get(flow_id);
    if (!o) throw new Error(`unknown flow_id ${flow_id}`);
    return { flow_id: o.flow_id, payment_request_id: o.payment_request_id, status: o.status, merchant_name: o.merchant_name, pay_to: o.pay_to };
  }

  // ---- 4. prepare_payment --------------------------------------------------
  async prepare_payment({ flow_id, payer, protocol }) {
    const order = this.orders.get(flow_id);
    if (!order) throw new Error(`unknown flow_id ${flow_id}`);
    if (protocol !== "eip3009") throw new Error(`protocol ${protocol} not supported by this token (use eip3009)`);
    if (!/^0x[0-9a-fA-F]{40}$/.test(payer)) throw new Error("payer must be a 42-char 0x address");

    const amountUsd = order.cart_mandate.contents.payment_request.details?.amount?.value
      ?? order.cart_mandate.contents.payment_request.method_data[0].data.amount.value;
    const token_total_raw = BigInt(Math.round(Number(amountUsd) * 10 ** TOKEN_DECIMALS)).toString();
    const balance = await this.token.balanceOf(payer);
    if (balance < BigInt(token_total_raw)) {
      throw new Error(`payer balance ${balance} < token_total_raw ${token_total_raw} — fund the payer wallet first`);
    }

    const now = Math.floor(Date.now() / 1000);
    const validAfter = now - 60;
    const validBefore = now + 300; // quote valid 5 minutes, per HSP guide
    const nonce = `0x${crypto.randomBytes(32).toString("hex")}`;
    const tokenName = await this.token.name();
    const eip712 = {
      domain: { name: tokenName, version: "1", chainId: network.chainId, verifyingContract: TOKEN_ADDRESS },
      types: {
        TransferWithAuthorization: [
          { name: "from", type: "address" },
          { name: "to", type: "address" },
          { name: "value", type: "uint256" },
          { name: "validAfter", type: "uint256" },
          { name: "validBefore", type: "uint256" },
          { name: "nonce", type: "bytes32" },
        ],
      },
      primaryType: "TransferWithAuthorization",
      message: {
        from: payer, to: order.pay_to, value: token_total_raw,
        validAfter: validAfter.toString(), validBefore: validBefore.toString(), nonce,
      },
    };
    const cart_hash = ethers.keccak256(ethers.toUtf8Bytes(JSON.stringify(order.cart_mandate.contents)));
    const payment_mandate_contents = {
      flow_id, payment_request_id: order.payment_request_id,
      payer, pay_to: order.pay_to, token: TOKEN_ADDRESS,
      token_total_raw, validAfter, validBefore, nonce, protocol,
    };
    const rec = { ...order, payer, protocol, eip712, cart_hash, token_total_raw, payment_mandate_contents, status: "prepared", quote_expires_at: new Date(validBefore * 1000).toISOString() };
    this.orders.set(flow_id, rec);
    this.payments.set(order.payment_request_id, rec);
    return {
      eip712,
      cart_hash,
      token_total_raw,
      quote_expires_at: rec.quote_expires_at,
      pay_to: order.pay_to,
      payer,
      payment_request_id: order.payment_request_id,
      payment_payload: { payload: { signature: "" } },
      payment_mandate_contents,
      gas_fee_advanced: false, // gateway wallet pays gas; payer bears it via the gateway in this demo
    };
  }

  // ---- 5. finalize_payment -------------------------------------------------
  async finalize_payment({ signature, payment_payload, payment_mandate_contents, cart_hash }) {
    const rec = [...this.payments.values()].find((p) => p.cart_hash === cart_hash);
    if (!rec) throw new Error("cart_hash does not match any prepared payment");
    if (Date.now() / 1000 > Number(rec.eip712.message.validBefore)) {
      throw new Error("quote expired — call prepare_payment again (HSP error 30043 equivalent)");
    }
    // Verify the EIP-712 signature recovers the payer. Never trust an unverified sig.
    const recovered = ethers.verifyTypedData(
      rec.eip712.domain, rec.eip712.types, rec.eip712.message, signature
    );
    if (recovered.toLowerCase() !== rec.payer.toLowerCase()) {
      throw new Error(`signature recovers ${recovered}, expected payer ${rec.payer}`);
    }
    const payment_hash = ethers.keccak256(ethers.toUtf8Bytes(cart_hash + signature));
    const payment_mandate_json = {
      // Real HSP returns a JWT here. The simulated gateway returns a plain JSON
      // mandate explicitly marked simulated — never a fake JWT.
      simulated_mandate: true,
      payment_hash,
      signature,
      payment_payload,
      payment_mandate_contents,
      cart_hash,
      flow_id: rec.flow_id,
      payment_request_id: rec.payment_request_id,
    };
    rec.signature = signature;
    rec.payment_hash = payment_hash;
    rec.payment_mandate_json = payment_mandate_json;
    rec.status = "finalized";
    this.orders.set(rec.flow_id, rec);
    this.payments.set(rec.payment_request_id, rec);
    return { payment_mandate_json, payment_hash };
  }

  // ---- 6. estimate_fee -----------------------------------------------------
  async estimate_fee({ flow_id }) {
    const rec = this.orders.get(flow_id);
    if (!rec) throw new Error(`unknown flow_id ${flow_id}`);
    const tokenWithSigner = this.token.connect(this.gatewayWallet);
    const gas = await tokenWithSigner.transferWithAuthorization.estimateGas(
      rec.payer, rec.pay_to, rec.token_total_raw,
      rec.eip712.message.validAfter, rec.eip712.message.validBefore,
      rec.eip712.message.nonce, 27, ethers.ZeroHash, ethers.ZeroHash
    ).catch(() => 120000n);
    const feeData = await this.provider.getFeeData();
    const gasPrice = feeData.gasPrice ?? 0n;
    return {
      estimated_gas: gas.toString(),
      gas_price_wei: gasPrice.toString(),
      estimated_fee_wei: (gas * gasPrice).toString(),
      paid_by: "gateway",
    };
  }

  // ---- 7. submit_payment ---------------------------------------------------
  async submit_payment({ payment_mandate_json }) {
    const m = payment_mandate_json;
    if (!m?.simulated_mandate) throw new Error("submit_payment expects the mandate returned by finalize_payment");
    const rec = this.orders.get(m.flow_id);
    if (!rec || rec.status !== "finalized") throw new Error("payment not finalized — call finalize_payment first");
    const { v, r, s } = ethers.Signature.from(m.signature);
    const msg = rec.eip712.message;
    const tokenWithSigner = this.token.connect(this.gatewayWallet);
    const tx = await tokenWithSigner.transferWithAuthorization(
      msg.from, msg.to, msg.value, msg.validAfter, msg.validBefore, msg.nonce, v, r, s
    );
    rec.status = "payment-submitted";
    rec.tx_hash = tx.hash;
    rec.tx_signature = tx.hash;
    this.orders.set(rec.flow_id, rec);
    this.payments.set(rec.payment_request_id, rec);
    return { status: "payment-submitted", tx_signature: tx.hash, flow_id: rec.flow_id, payment_request_id: rec.payment_request_id };
  }

  // ---- 8. query_payment ----------------------------------------------------
  async query_payment({ flow_id, payment_request_id, expected_merchant_name }) {
    const rec = flow_id
      ? this.orders.get(flow_id)
      : [...this.payments.values()].find((p) => p.payment_request_id === payment_request_id);
    if (!rec) throw new Error("payment not found — retain flow_id/payment_request_id and retry, do not create a duplicate order");
    const attribution_verified = rec.merchant_name === expected_merchant_name;
    let status = rec.status;
    let confirmations = 0;
    if (rec.tx_hash) {
      const receipt = await this.provider.getTransactionReceipt(rec.tx_hash);
      if (receipt) {
        const current = await this.provider.getBlockNumber();
        confirmations = Math.max(0, current - receipt.blockNumber + 1);
        status = confirmations >= REQUIRED_CONFIRMATIONS ? "payment-finalized"
          : confirmations >= 1 ? "payment-safe" : "payment-included";
        if (receipt.status === 0) status = "payment-failed";
        rec.status = status;
      } else {
        status = "payment-processing";
      }
    }
    return {
      status,
      attribution_verified,
      flow_id: rec.flow_id,
      payment_request_id: rec.payment_request_id,
      payment: {
        network: network.name,
        to_pay_address: rec.pay_to,
        payer_address: rec.payer,
        tx_signature: rec.tx_hash || "",
        token_total_raw: rec.token_total_raw,
      },
      confirmations,
      status_reason: status === "payment-failed" ? "on-chain transfer reverted" : undefined,
    };
  }
}
