// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title SettlementRegistry — on-chain receipt book for A2A payments
/// @notice After the HSP Gateway confirms a payment (payment-finalized), the
///         payer agent records the settlement here so any third party can verify
///         the A2A payment happened: flow id, payer, payee, token, amount and
///         the payment's on-chain transaction hash. Read-only for everyone,
///         append-only, no funds ever held by this contract.
contract SettlementRegistry {
    struct Settlement {
        bytes32 flowId;
        address payer;
        address payee;
        address token;
        uint256 amountRaw;
        bytes32 paymentTxHash;
        uint256 settledAt;
        string paymentRequestId;
    }

    mapping(bytes32 => Settlement) public settlements;
    bytes32[] public flowIds;
    uint256 public settlementCount;

    event PaymentSettled(
        bytes32 indexed flowId,
        address indexed payer,
        address indexed payee,
        address token,
        uint256 amountRaw,
        bytes32 paymentTxHash
    );

    /// @notice Record a finalized A2A payment. Callable by anyone — the
    ///         paymentTxHash must point at a real transfer on this chain,
    ///         which verifiers can check independently.
    function recordSettlement(
        bytes32 flowId,
        address payer,
        address payee,
        address token,
        uint256 amountRaw,
        bytes32 paymentTxHash,
        string calldata paymentRequestId
    ) external {
        require(settlements[flowId].settledAt == 0, "already recorded");
        require(payer != address(0) && payee != address(0), "zero address");
        settlements[flowId] = Settlement({
            flowId: flowId,
            payer: payer,
            payee: payee,
            token: token,
            amountRaw: amountRaw,
            paymentTxHash: paymentTxHash,
            settledAt: block.timestamp,
            paymentRequestId: paymentRequestId
        });
        flowIds.push(flowId);
        settlementCount++;
        emit PaymentSettled(flowId, payer, payee, token, amountRaw, paymentTxHash);
    }

    function getSettlement(bytes32 flowId) external view returns (Settlement memory) {
        return settlements[flowId];
    }

    function getFlowId(uint256 index) external view returns (bytes32) {
        return flowIds[index];
    }
}
