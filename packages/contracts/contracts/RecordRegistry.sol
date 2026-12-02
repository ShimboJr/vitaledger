// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {IIdentityRegistry, IProviderRegistry} from "./interfaces/IVitaLedgerRegistries.sol";

/// @title RecordRegistry
/// @notice Anchors hash-chained clinical record versions on-chain keyed by recordId and identityId.
contract RecordRegistry is AccessControl, Pausable {
    bytes32 public constant RELAYER_ROLE = keccak256("RELAYER_ROLE");

    IIdentityRegistry public immutable identityRegistry;
    IProviderRegistry public immutable providerRegistry;

    struct RecordEntry {
        bytes32 patientIdentityId;
        bytes32 recordType;
        bytes32 contentHash;
        bytes32 prevHash;
        uint256 version;
        bytes32 storageRefHash;
        bytes32 authorIdentityId;
        address signer;
        uint256 timestamp;
    }

    mapping(bytes32 => RecordEntry[]) private _history;
    mapping(bytes32 => uint256) public latestVersion;

    error ZeroAddress();
    error ZeroId();
    error ZeroContentHash();
    error UnauthorizedCaller(address caller);
    error InactiveProvider(bytes32 authorIdentityId);
    error InactivePatient(bytes32 patientIdentityId);
    error InvalidVersion(uint256 expected, uint256 actual);
    error InvalidPrevHash(bytes32 expected, bytes32 actual);
    error RecordNotFound(bytes32 recordId);

    event RecordAnchored(
        bytes32 indexed recordId,
        bytes32 indexed patientIdentityId,
        uint256 indexed version,
        bytes32 contentHash,
        bytes32 authorIdentityId,
        address signer
    );

    constructor(
        address admin,
        address identityRegistryAddress,
        address providerRegistryAddress
    ) {
        if (
            admin == address(0) ||
            identityRegistryAddress == address(0) ||
            providerRegistryAddress == address(0)
        ) {
            revert ZeroAddress();
        }
        identityRegistry = IIdentityRegistry(identityRegistryAddress);
        providerRegistry = IProviderRegistry(providerRegistryAddress);
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(RELAYER_ROLE, admin);
    }

    function pause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _unpause();
    }

    /// @notice Anchors a new record version hash-chained to the previous version.
    function anchorRecord(
        bytes32 recordId,
        bytes32 patientIdentityId,
        bytes32 recordType,
        bytes32 contentHash,
        bytes32 prevHash,
        uint256 version,
        bytes32 storageRefHash,
        bytes32 authorIdentityId
    ) external whenNotPaused {
        if (recordId == bytes32(0) || patientIdentityId == bytes32(0) || authorIdentityId == bytes32(0)) {
            revert ZeroId();
        }
        if (contentHash == bytes32(0)) revert ZeroContentHash();

        if (
            !hasRole(RELAYER_ROLE, msg.sender) &&
            !identityRegistry.isWalletOf(authorIdentityId, msg.sender)
        ) {
            revert UnauthorizedCaller(msg.sender);
        }
        if (!providerRegistry.isActiveProvider(authorIdentityId)) {
            revert InactiveProvider(authorIdentityId);
        }
        if (!identityRegistry.isActiveIdentity(patientIdentityId)) {
            revert InactivePatient(patientIdentityId);
        }

        uint256 currentVersion = latestVersion[recordId];
        uint256 expectedVersion = currentVersion + 1;
        if (version != expectedVersion) revert InvalidVersion(expectedVersion, version);

        bytes32 expectedPrevHash = currentVersion == 0
            ? bytes32(0)
            : _history[recordId][currentVersion - 1].contentHash;
        if (prevHash != expectedPrevHash) revert InvalidPrevHash(expectedPrevHash, prevHash);

        _history[recordId].push(
            RecordEntry({
                patientIdentityId: patientIdentityId,
                recordType: recordType,
                contentHash: contentHash,
                prevHash: prevHash,
                version: version,
                storageRefHash: storageRefHash,
                authorIdentityId: authorIdentityId,
                signer: msg.sender,
                timestamp: block.timestamp
            })
        );
        latestVersion[recordId] = version;

        emit RecordAnchored(
            recordId,
            patientIdentityId,
            version,
            contentHash,
            authorIdentityId,
            msg.sender
        );
    }

    /// @notice Verifies whether a specific version of `recordId` matches `expectedHash`.
    function verifyRecord(
        bytes32 recordId,
        uint256 version,
        bytes32 expectedHash
    ) external view returns (bool) {
        if (version == 0 || version > latestVersion[recordId]) return false;
        return _history[recordId][version - 1].contentHash == expectedHash;
    }

    /// @notice Returns the full version history for `recordId`.
    function getHistory(bytes32 recordId) external view returns (RecordEntry[] memory) {
        return _history[recordId];
    }

    /// @notice Returns the latest anchored version of `recordId`.
    function getLatestRecord(bytes32 recordId) external view returns (RecordEntry memory) {
        uint256 ver = latestVersion[recordId];
        if (ver == 0) revert RecordNotFound(recordId);
        return _history[recordId][ver - 1];
    }
}

