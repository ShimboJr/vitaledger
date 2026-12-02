// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC1271} from "@openzeppelin/contracts/interfaces/IERC1271.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

/// @title MockERC1271Wallet
/// @notice Minimal smart-contract wallet mock for verifying ERC-1271 signature support in tests.
contract MockERC1271Wallet is IERC1271 {
    bytes4 private constant MAGICVALUE = 0x1626ba7e;
    address public immutable owner;

    constructor(address ownerAddress) {
        owner = ownerAddress;
    }

    function isValidSignature(
        bytes32 hash,
        bytes memory signature
    ) external view override returns (bytes4) {
        address recovered = ECDSA.recover(hash, signature);
        return recovered == owner ? MAGICVALUE : bytes4(0xffffffff);
    }
}

