// Shared configuration. No secrets here — keys live in wallets/*.key (0600).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const deployments = JSON.parse(fs.readFileSync(path.join(root, "deployments.json"), "utf8"));

export const NETWORKS = {
  sepolia: {
    name: "Ethereum Sepolia",
    chainId: 11155111,
    rpc: process.env.SEPOLIA_RPC || "https://ethereum-sepolia-rpc.publicnode.com",
    explorer: "https://sepolia.etherscan.io",
    // Real Circle USDC on Sepolia also implements EIP-3009; swap the address
    // below to use it (needs a manual Circle faucet claim first).
    realUsdc: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238",
  },
  hsk_testnet: {
    name: "HSK Chain Testnet",
    chainId: 133,
    rpc: process.env.HSK_TESTNET_RPC || "https://testnet.hsk.xyz",
    explorer: "https://testnet-explorer.hskchain.net",
    realUsdc: null,
  },
  hsk_mainnet: {
    name: "HSK Chain Mainnet",
    chainId: 177,
    rpc: "https://mainnet.hsk.xyz",
    explorer: "https://hsk.blockscout.com",
    realUsdc: null,
  },
};

export const NETWORK = process.env.NETWORK || "sepolia";
export const network = NETWORKS[NETWORK];
export const HSP_MODE = process.env.HSP_MODE || "simulated"; // simulated | live
export const MERCHANT_NAME = process.env.MERCHANT_NAME || "acilpiw-hsp-a2a";

export const TOKEN_ADDRESS = process.env.TOKEN_ADDRESS || deployments.contracts.MockUSDC.address;
export const REGISTRY_ADDRESS = process.env.REGISTRY_ADDRESS || deployments.contracts.SettlementRegistry.address;
export const TOKEN_DECIMALS = 6;

// HSP QA MCP (live mode only). Reachable only after the team's public egress IP
// is allowlisted by HSP — see README. Verified 2026-11-29: HTTP 403 Cloudflare
// block from this environment before allowlisting.
export const HSP_MCP_URL = "https://mcp-qa.hashkeymerchant.com/";
export const HSP_HEALTH_URL = "https://mcp-qa.hashkeymerchant.com/health";

export function loadWallet(name) {
  const key = fs.readFileSync(path.join(root, "wallets", `${name}.key`), "utf8").trim();
  const address = fs.readFileSync(path.join(root, "wallets", `${name}.address`), "utf8").trim();
  return { key, address };
}

export function explorerTx(txHash) {
  return `${network.explorer}/tx/${txHash}`;
}
export function explorerAddress(address) {
  return `${network.explorer}/address/${address}`;
}
