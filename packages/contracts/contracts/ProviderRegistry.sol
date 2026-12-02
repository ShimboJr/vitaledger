// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {IProviderRegistry} from "./interfaces/IVitaLedgerRegistries.sol";

/// @title ProviderRegistry
/// @notice Registry of verified healthcare practitioners keyed by pseudonymous `identityId`.
contract ProviderRegistry is IProviderRegistry, AccessControl, Pausable {
    bytes32 public constant REGULATOR_ROLE = keccak256("REGULATOR_ROLE");

    enum ProviderStatus {
        NONE,
        PENDING,
        ACTIVE,
        SUSPENDED,
        REVOKED
    }

    struct ProviderRecord {
        bytes32 licenceHash;
        bytes32 roleType;
        bytes32 facilityIdentityId;
        ProviderStatus status;
        uint256 registeredAt;
        uint256 updatedAt;
    }

    mapping(bytes32 => ProviderRecord) private _providers;

    error ZeroIdentityId();
    error ZeroAddress();
    error InvalidLicenceHash();
    error InvalidRoleType();
    error ProviderAlreadyExists(bytes32 identityId);
    error ProviderNotFound(bytes32 identityId);
    error InvalidStatusTransition(ProviderStatus current, ProviderStatus target);

    event ProviderRegistered(
        bytes32 indexed identityId,
        bytes32 indexed licenceHash,
        bytes32 roleType,
        bytes32 indexed facilityIdentityId
    );
    event ProviderVerified(bytes32 indexed identityId, address indexed verifiedBy);
    event ProviderSuspended(
        bytes32 indexed identityId,
        bytes32 indexed reasonHash,
        address indexed suspendedBy
    );
    event ProviderReactivated(bytes32 indexed identityId, address indexed reactivatedBy);
    event ProviderRevoked(
        bytes32 indexed identityId,
        bytes32 indexed reasonHash,
        address indexed revokedBy
    );

    constructor(address admin) {
        if (admin == address(0)) revert ZeroAddress();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(REGULATOR_ROLE, admin);
    }

    function pause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _unpause();
    }

    /// @notice Registers a practitioner identity in PENDING status pending regulator verification.
    function registerProvider(
        bytes32 identityId,
        bytes32 licenceHash,
        bytes32 roleType,
        bytes32 facilityIdentityId
    ) external onlyRole(REGULATOR_ROLE) whenNotPaused {
        if (identityId == bytes32(0)) revert ZeroIdentityId();
        if (licenceHash == bytes32(0)) revert InvalidLicenceHash();
        if (roleType == bytes32(0)) revert InvalidRoleType();
        if (_providers[identityId].status != ProviderStatus.NONE) {
            revert ProviderAlreadyExists(identityId);
        }

        _providers[identityId] = ProviderRecord({
            licenceHash: licenceHash,
            roleType: roleType,
            facilityIdentityId: facilityIdentityId,
            status: ProviderStatus.PENDING,
            registeredAt: block.timestamp,
            updatedAt: block.timestamp
        });

        emit ProviderRegistered(identityId, licenceHash, roleType, facilityIdentityId);
    }

    /// @notice Verifies and activates a pending provider.
    function verifyProvider(bytes32 identityId) external onlyRole(REGULATOR_ROLE) whenNotPaused {
        ProviderRecord storage rec = _requireProvider(identityId);
        if (rec.status != ProviderStatus.PENDING) {
            revert InvalidStatusTransition(rec.status, ProviderStatus.ACTIVE);
        }
        rec.status = ProviderStatus.ACTIVE;
        rec.updatedAt = block.timestamp;
        emit ProviderVerified(identityId, msg.sender);
    }

    /// @notice Suspends an active provider.
    function suspendProvider(
        bytes32 identityId,
        bytes32 reasonHash
    ) external onlyRole(REGULATOR_ROLE) whenNotPaused {
        ProviderRecord storage rec = _requireProvider(identityId);
        if (rec.status != ProviderStatus.ACTIVE) {
            revert InvalidStatusTransition(rec.status, ProviderStatus.SUSPENDED);
        }
        rec.status = ProviderStatus.SUSPENDED;
        rec.updatedAt = block.timestamp;
        emit ProviderSuspended(identityId, reasonHash, msg.sender);
    }

    /// @notice Reactivates a suspended provider.
    function reactivateProvider(
        bytes32 identityId
    ) external onlyRole(REGULATOR_ROLE) whenNotPaused {
        ProviderRecord storage rec = _requireProvider(identityId);
        if (rec.status != ProviderStatus.SUSPENDED) {
            revert InvalidStatusTransition(rec.status, ProviderStatus.ACTIVE);
        }
        rec.status = ProviderStatus.ACTIVE;
        rec.updatedAt = block.timestamp;
        emit ProviderReactivated(identityId, msg.sender);
    }

    /// @notice Permanently revokes a provider's credentials.
    function revokeProvider(
        bytes32 identityId,
        bytes32 reasonHash
    ) external onlyRole(REGULATOR_ROLE) whenNotPaused {
        ProviderRecord storage rec = _requireProvider(identityId);
        if (rec.status == ProviderStatus.REVOKED) {
            revert InvalidStatusTransition(rec.status, ProviderStatus.REVOKED);
        }
        rec.status = ProviderStatus.REVOKED;
        rec.updatedAt = block.timestamp;
        emit ProviderRevoked(identityId, reasonHash, msg.sender);
    }

    function isActiveProvider(bytes32 identityId) external view override returns (bool) {
        return _providers[identityId].status == ProviderStatus.ACTIVE;
    }

    function getProvider(bytes32 identityId) external view returns (ProviderRecord memory) {
        return _providers[identityId];
    }

    function _requireProvider(bytes32 identityId) internal view returns (ProviderRecord storage) {
        ProviderRecord storage rec = _providers[identityId];
        if (rec.status == ProviderStatus.NONE) revert ProviderNotFound(identityId);
        return rec;
    }
}

