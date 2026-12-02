// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";

/// @title AccessAudit
/// @notice Anchors access audit events and periodic Merkle audit batches on-chain.
contract AccessAudit is AccessControl, Pausable {
    bytes32 public constant AUDITOR_ROLE = keccak256("AUDITOR_ROLE");
    bytes32 public constant RELAYER_ROLE = keccak256("RELAYER_ROLE");

    struct AuditBatch {
        bytes32 merkleRoot;
        uint256 fromSeq;
        uint256 toSeq;
        uint256 count;
        address anchoredBy;
        uint256 anchoredAt;
    }

    AuditBatch[] private _batches;
    uint256 public lastAnchoredToSeq;

    error ZeroAddress();
    error ZeroMerkleRoot();
    error InvalidSequenceRange(uint256 fromSeq, uint256 toSeq, uint256 count);
    error NonMonotonicSequence(uint256 fromSeq, uint256 lastToSeq);
    error UnauthorizedCaller(address caller);
    error BatchNotFound(uint256 batchIndex);

    event AccessLogged(
        bytes32 indexed patientIdentityId,
        bytes32 indexed accessorIdentityId,
        bytes32 indexed recordId,
        bytes32 action,
        address signer,
        uint256 timestamp
    );
    event AuditBatchAnchored(
        uint256 indexed batchIndex,
        bytes32 indexed merkleRoot,
        uint256 fromSeq,
        uint256 toSeq,
        uint256 count,
        address indexed anchoredBy,
        uint256 anchoredAt
    );

    constructor(address admin) {
        if (admin == address(0)) revert ZeroAddress();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(AUDITOR_ROLE, admin);
        _grantRole(RELAYER_ROLE, admin);
    }

    function pause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _unpause();
    }

    modifier onlyAuditorOrRelayer() {
        if (!hasRole(AUDITOR_ROLE, msg.sender) && !hasRole(RELAYER_ROLE, msg.sender)) {
            revert UnauthorizedCaller(msg.sender);
        }
        _;
    }

    /// @notice Emits a tamper-evident on-chain access log event keyed by identityIds.
    function logAccess(
        bytes32 patientIdentityId,
        bytes32 accessorIdentityId,
        bytes32 recordId,
        bytes32 action,
        address signer
    ) external onlyAuditorOrRelayer whenNotPaused {
        emit AccessLogged(
            patientIdentityId,
            accessorIdentityId,
            recordId,
            action,
            signer,
            block.timestamp
        );
    }

    /// @notice Anchors a Merkle root covering a contiguous sequence range of off-chain access logs.
    function anchorAuditBatch(
        bytes32 merkleRoot,
        uint256 fromSeq,
        uint256 toSeq,
        uint256 count
    ) external onlyAuditorOrRelayer whenNotPaused {
        if (merkleRoot == bytes32(0)) revert ZeroMerkleRoot();
        if (count == 0 || toSeq < fromSeq) {
            revert InvalidSequenceRange(fromSeq, toSeq, count);
        }
        if (_batches.length > 0 && fromSeq <= lastAnchoredToSeq) {
            revert NonMonotonicSequence(fromSeq, lastAnchoredToSeq);
        }

        uint256 batchIndex = _batches.length;
        _batches.push(
            AuditBatch({
                merkleRoot: merkleRoot,
                fromSeq: fromSeq,
                toSeq: toSeq,
                count: count,
                anchoredBy: msg.sender,
                anchoredAt: block.timestamp
            })
        );
        lastAnchoredToSeq = toSeq;

        emit AuditBatchAnchored(
            batchIndex,
            merkleRoot,
            fromSeq,
            toSeq,
            count,
            msg.sender,
            block.timestamp
        );
    }

    function batchCount() external view returns (uint256) {
        return _batches.length;
    }

    function getBatch(uint256 batchIndex) external view returns (AuditBatch memory) {
        if (batchIndex >= _batches.length) revert BatchNotFound(batchIndex);
        return _batches[batchIndex];
    }
}

