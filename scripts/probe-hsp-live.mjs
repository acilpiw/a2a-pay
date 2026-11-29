import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
const url = new URL("https://mcp-qa.hashkeymerchant.com/");
const client = new Client({ name: "hsp-probe", version: "0.1.0" }, { capabilities: {} });
try {
  const transport = new StreamableHTTPClientTransport(url);
  await client.connect(transport);
  console.log("CONNECTED");
  const tools = await client.listTools();
  console.log("TOOLS:", JSON.stringify(tools.tools.map(t => t.name)));
  await client.close();
} catch (e) {
  console.log("MCP_CONNECT_FAILED:", e.message?.slice(0, 500));
  console.log("STATUS:", e?.status, e?.code);
}
