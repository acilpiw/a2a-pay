// Two negotiating agents + the shared payment flow.
// PayeeAgent: offers a service and issues payment terms (invoice).
// PayerAgent: checks the terms against its policy, negotiates once if needed,
//   then signs the EIP-712 authorization and pays through the HSP gateway.
// The flow mirrors the official HSP guide: create_order -> prepare_payment ->
// wallet signing -> finalize_payment -> submit_payment -> query_payment polling.
import { ethers } from "ethers";
import { MERCHANT_NAME, TOKEN_DECIMALS } from "./config.js";

export function usdToRaw(usd) {
  return BigInt(Math.round(Number(usd) * 10 ** TOKEN_DECIMALS)).toString();
}
export function rawToUsd(raw) {
  return (Number(raw) / 10 ** TOKEN_DECIMALS).toFixed(2);
}

export class PayeeAgent {
  constructor({ name, address, service, unitPriceUsd }) {
    this.name = name;
    this.address = address;
    this.service = service;
    this.unitPriceUsd = unitPriceUsd;
  }

  // Issue payment terms: an x402-style cart mandate the payer must accept.
  proposeTerms({ quantity = 1, description }) {
    const amount = (this.unitPriceUsd * quantity).toFixed(2);
    const cart_mandate = {
      contents: {
        id: `cart_${Date.now().toString(36)}`,
        cart_expiry: new Date(Date.now() + 15 * 60 * 1000).toISOString(), // RFC3339
        payment_request: {
          method_data: [
            {
              supported_methods: ["https://www.x402.org/"],
              data: {
                x402Version: 2,
                amount: { currency: "USD", value: amount },
                pay_to: this.address,
              },
            },
          ],
          details: {
            description: description || `${this.service} x${quantity}`,
            amount: { currency: "USD", value: amount },
          },
        },
      },
    };
    return { service: this.service, quantity, amountUsd: amount, cart_mandate };
  }

  // Accept the payer's counter-offer if it is at least 80% of the ask.
  respondToCounter(askUsd, counterUsd) {
    const ok = Number(counterUsd) >= Number(askUsd) * 0.8;
    return { accepted: ok, finalUsd: ok ? Number(counterUsd).toFixed(2) : null };
  }
}

export class PayerAgent {
  // policy: { maxUsdPerPayment, allowedPayees: [addresses], allowedServices: [names] }
  constructor({ wallet, policy }) {
    this.wallet = wallet;
    this.address = wallet.address;
    this.policy = policy;
  }

  negotiate(terms, payee) {
    const log = [];
    log.push(`[payer] terms received: ${terms.service} — $${terms.amountUsd} to ${payee.address}`);
    if (!this.policy.allowedPayees.map((a) => a.toLowerCase()).includes(payee.address.toLowerCase())) {
      return { decision: "reject", reason: "payee not on allowlist", log };
    }
    if (!this.policy.allowedServices.includes(terms.service)) {
      return { decision: "reject", reason: `service "${terms.service}" not allowed`, log };
    }
    if (Number(terms.amountUsd) <= this.policy.maxUsdPerPayment) {
      log.push(`[payer] accepted $${terms.amountUsd} (within $${this.policy.maxUsdPerPayment} policy cap)`);
      return { decision: "accept", finalUsd: terms.amountUsd, log };
    }
    const counter = this.policy.maxUsdPerPayment.toFixed(2);
    log.push(`[payer] $${terms.amountUsd} exceeds $${this.policy.maxUsdPerPayment} cap — counter-offer $${counter}`);
    const resp = payee.respondToCounter(terms.amountUsd, counter);
    if (resp.accepted) {
      log.push(`[payee] counter-offer $${counter} accepted`);
      return { decision: "accept", finalUsd: resp.finalUsd, log, counterOffer: true };
    }
    log.push(`[payee] counter-offer $${counter} rejected`);
    return { decision: "reject", reason: "payee rejected counter-offer", log };
  }

  // Sign ONLY the EIP-712 data returned by prepare_payment. Domain, types,
  // primaryType and message are preserved exactly as the server returned them.
  async signAuthorization(eip712) {
    const { domain, types, message } = eip712;
    // ethers v6 signTypedData expects message values in native types.
    const value = {
      from: message.from,
      to: message.to,
      value: BigInt(message.value),
      validAfter: BigInt(message.validAfter),
      validBefore: BigInt(message.validBefore),
      nonce: message.nonce,
    };
    const signature = await this.wallet.signTypedData(domain, types, value);
    return signature;
  }
}

// Runs the full HSP payment flow against any gateway exposing the 8 tools
// (live MCP client or the simulated gateway). Returns a receipt object.
export async function runPaymentFlow({ gateway, payer, payeeAddress, cart_mandate, merchantName = MERCHANT_NAME, onLog = console.log }) {
  const log = (m) => onLog(m);
  const config = await gateway.get_chain_config();
  const net = config.networks?.[0];
  log(`[hsp] chain: ${net?.network} (chain ${net?.chain_id}) token ${net?.contract_address} protocol ${net?.tokens?.[0]?.payment_protocol}`);

  const order = await gateway.create_order({ merchant_name: merchantName, pay_to: payeeAddress, cart_mandate });
  log(`[hsp] order created flow_id=${order.flow_id} payment_request_id=${order.payment_request_id}`);

  const prepared = await gateway.prepare_payment({ flow_id: order.flow_id, payer: payer.address, protocol: "eip3009" });
  log(`[hsp] quote locked: token_total_raw=${prepared.token_total_raw} (${rawToUsd(prepared.token_total_raw)} USD) expires ${prepared.quote_expires_at}`);
  log(`[hsp] AWAITING PAYER APPROVAL — pay_to=${prepared.pay_to} payer=${prepared.payer} amount=${rawToUsd(prepared.token_total_raw)} USD`);

  const signature = await payer.signAuthorization(prepared.eip712);
  const recovered = ethers.verifyTypedData(prepared.eip712.domain, prepared.eip712.types, {
    from: prepared.eip712.message.from, to: prepared.eip712.message.to,
    value: BigInt(prepared.eip712.message.value),
    validAfter: BigInt(prepared.eip712.message.validAfter),
    validBefore: BigInt(prepared.eip712.message.validBefore),
    nonce: prepared.eip712.message.nonce,
  }, signature);
  if (recovered.toLowerCase() !== payer.address.toLowerCase()) throw new Error("local signature check failed");
  log(`[payer] EIP-712 ${prepared.eip712.primaryType} signed (sig verified locally, signer=${recovered})`);

  const finalized = await gateway.finalize_payment({
    signature,
    payment_payload: prepared.payment_payload,
    payment_mandate_contents: prepared.payment_mandate_contents,
    cart_hash: prepared.cart_hash,
  });
  log(`[hsp] mandate finalized payment_hash=${finalized.payment_hash}`);

  const submitted = await gateway.submit_payment({ payment_mandate_json: finalized.payment_mandate_json });
  log(`[hsp] submitted: status=${submitted.status} tx=${submitted.tx_signature}`);

  // Poll query_payment until a terminal status (max ~3 minutes).
  let final = null;
  for (let i = 0; i < 36; i++) {
    await new Promise((r) => setTimeout(r, 5000));
    const q = await gateway.query_payment({
      flow_id: order.flow_id,
      expected_merchant_name: merchantName,
    });
    log(`[hsp] poll ${i + 1}: status=${q.status} confirmations=${q.confirmations} attribution_verified=${q.attribution_verified}`);
    if (["payment-safe", "payment-finalized", "payment-failed"].includes(q.status)) { final = q; break; }
  }
  if (!final) throw new Error("payment did not reach a terminal status within 3 minutes — retain flow_id/payment_request_id and keep polling, do not resubmit");
  return { order, prepared, signature, finalized, submitted, query: final, mode: gateway.constructor.name.includes("Simulated") ? "simulated" : "live" };
}
