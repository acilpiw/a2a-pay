// Records a finalized A2A payment in the on-chain SettlementRegistry so any
// third party can verify it: flow id, payer, payee, token, amount, payment tx.
import { ethers } from "ethers";
import { REGISTRY_ADDRESS } from "./config.js";

const REGISTRY_ABI = [
  "function recordSettlement(bytes32 flowId,address payer,address payee,address token,uint256 amountRaw,bytes32 paymentTxHash,string paymentRequestId)",
  "function getSettlement(bytes32 flowId) view returns (tuple(bytes32 flowId,address payer,address payee,address token,uint256 amountRaw,bytes32 paymentTxHash,uint256 settledAt,string paymentRequestId))",
  "function settlementCount() view returns (uint256)",
];

export async function recordSettlement({ provider, signerWallet, flowId, payer, payee, token, amountRaw, paymentTxHash, paymentRequestId }) {
  const registry = new ethers.Contract(REGISTRY_ADDRESS, REGISTRY_ABI, signerWallet);
  const flowIdBytes = ethers.keccak256(ethers.toUtf8Bytes(flowId));
  const tx = await registry.recordSettlement(flowIdBytes, payer, payee, token, amountRaw, paymentTxHash, paymentRequestId);
  const receipt = await tx.wait();
  return { txHash: tx.hash, blockNumber: receipt.blockNumber, flowIdBytes };
}

export async function getSettlement(provider, flowId) {
  const registry = new ethers.Contract(REGISTRY_ADDRESS, REGISTRY_ABI, provider);
  const flowIdBytes = ethers.keccak256(ethers.toUtf8Bytes(flowId));
  return registry.getSettlement(flowIdBytes);
}
