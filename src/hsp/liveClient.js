// Live HSP client — talks to the REAL HSP QA MCP server.
// Implemented against the official Agentic Payment Guide (rev 2026-10-30):
//   endpoint  https://mcp-qa.hashkeymerchant.com/  (Streamable HTTP)
//   config key "hsp-agentic-payment"
//   tools: get_chain_config, create_order, get_order, prepare_payment,
//          finalize_payment, estimate_fee, submit_payment, query_payment
//
// This client is REAL code, but it cannot succeed from this environment yet:
// HSP QA is IP-allowlisted and Cloudflare-guarded. Verified 2026-11-29 with
// the MCP SDK: connect fails with HTTP 403 before any tool call. See
// scripts/probe-hsp-live.mjs for the probe. Once the team's egress IP is
// allowlisted, set HSP_MODE=live and this client is used unchanged.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { HSP_MCP_URL } from "../config.js";

const EXPECTED_TOOLS = [
  "get_chain_config", "create_order", "get_order", "prepare_payment",
  "finalize_payment", "estimate_fee", "submit_payment", "query_payment",
];

export class LiveHspClient {
  constructor() {
    this.client = null;
  }

  async connect() {
    this.client = new Client({ name: "a2a-pay-hsp", version: "1.0.0" }, { capabilities: {} });
    await this.client.connect(new StreamableHTTPClientTransport(new URL(HSP_MCP_URL)));
    const { tools } = await this.client.listTools();
    const names = tools.map((t) => t.name);
    const missing = EXPECTED_TOOLS.filter((t) => !names.includes(t));
    if (missing.length > 0) {
      throw new Error(`HSP MCP missing required tools: ${missing.join(", ")}. Do not proceed without finalize_payment.`);
    }
    return names;
  }

  async call(name, args) {
    const res = await this.client.callTool({ name, arguments: args });
    const text = res.content?.filter((c) => c.type === "text").map((c) => c.text).join("\n") ?? "";
    try { return JSON.parse(text); } catch { return { raw: text }; }
  }

  get_chain_config() { return this.call("get_chain_config", {}); }
  create_order(a) { return this.call("create_order", a); }
  get_order(a) { return this.call("get_order", a); }
  prepare_payment(a) { return this.call("prepare_payment", a); }
  finalize_payment(a) { return this.call("finalize_payment", a); }
  estimate_fee(a) { return this.call("estimate_fee", a); }
  submit_payment(a) { return this.call("submit_payment", a); }
  query_payment(a) { return this.call("query_payment", a); }

  async close() {
    try { await this.client?.close(); } catch { /* ignore */ }
  }
}
