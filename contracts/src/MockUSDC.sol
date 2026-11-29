// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title MockUSDC — test USDC with EIP-3009 TransferWithAuthorization
/// @notice Stand-in for Circle USDC on Sepolia (0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238)
///         used by the HSP Agentic Payment flow. Real Circle USDC also implements
///         EIP-3009, so the payer-agent signing code is identical against the real token.
///         6 decimals, like USDC. Test tokens only — no real value.
contract MockUSDC {
    string public name = "Mock USDC (HSP Hackathon Test Token)";
    string public symbol = "mUSDC";
    uint8 public decimals = 6;
    uint256 public totalSupply;
    address public owner;

    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    mapping(address => uint256) public nonces;

    bytes32 public immutable DOMAIN_SEPARATOR;
    bytes32 public constant TRANSFER_WITH_AUTHORIZATION_TYPEHASH =
        keccak256("TransferWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)");

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);
    event Mint(address indexed to, uint256 value);
    event AuthorizationUsed(address indexed authorizer, bytes32 indexed nonce);

    modifier onlyOwner() {
        require(msg.sender == owner, "not owner");
        _;
    }

    constructor() {
        owner = msg.sender;
        DOMAIN_SEPARATOR = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256(bytes(name)),
                keccak256(bytes("1")),
                block.chainid,
                address(this)
            )
        );
    }

    function _transfer(address from, address to, uint256 value) internal {
        require(to != address(0), "zero to");
        require(balanceOf[from] >= value, "insufficient");
        unchecked {
            balanceOf[from] -= value;
            balanceOf[to] += value;
        }
        emit Transfer(from, to, value);
    }

    function transfer(address to, uint256 value) external returns (bool) {
        _transfer(msg.sender, to, value);
        return true;
    }

    function approve(address spender, uint256 value) external returns (bool) {
        allowance[msg.sender][spender] = value;
        emit Approval(msg.sender, spender, value);
        return true;
    }

    function transferFrom(address from, address to, uint256 value) external returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        require(allowed >= value, "allowance");
        if (allowed != type(uint256).max) {
            unchecked { allowance[from][msg.sender] = allowed - value; }
        }
        _transfer(from, to, value);
        return true;
    }

    /// @notice Demo faucet: owner mints test tokens to any address.
    function mint(address to, uint256 value) external onlyOwner {
        totalSupply += value;
        balanceOf[to] += value;
        emit Mint(to, value);
        emit Transfer(address(0), to, value);
    }

    /// @notice EIP-3009: anyone (the HSP Gateway) can execute a transfer
    ///         authorized by the payer's EIP-712 signature — the payer never
    ///         broadcasts a transaction themselves and pays no gas.
    function transferWithAuthorization(
        address from,
        address to,
        uint256 value,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external {
        require(block.timestamp > validAfter, "not yet valid");
        require(block.timestamp < validBefore, "expired");
        bytes32 structHash = keccak256(
            abi.encode(TRANSFER_WITH_AUTHORIZATION_TYPEHASH, from, to, value, validAfter, validBefore, nonce)
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", DOMAIN_SEPARATOR, structHash));
        address signer = ecrecover(digest, v, r, s);
        require(signer == from, "bad signature");
        // Replay protection: each nonce may be used once per authorizer.
        bytes32 nonceKey = keccak256(abi.encodePacked(from, nonce));
        require(!_usedNonces[nonceKey], "nonce used");
        _usedNonces[nonceKey] = true;
        emit AuthorizationUsed(from, nonce);
        _transfer(from, to, value);
    }

    mapping(bytes32 => bool) private _usedNonces;

    function eip712Domain()
        external
        view
        returns (bytes32 domainSeparator, string memory domainName, string memory domainVersion, uint256 domainChainId, address domainContract)
    {
        return (DOMAIN_SEPARATOR, name, "1", block.chainid, address(this));
    }
}
