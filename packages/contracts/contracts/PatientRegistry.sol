// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {IIdentityRegistry, IPatientRegistry} from "./interfaces/IVitaLedgerRegistries.sol";

/// @title PatientRegistry
/// @notice Registers patient identities and manages identity-based guardians/delegates.
contract PatientRegistry is IPatientRegistry, AccessControl, Pausable {
    bytes32 public constant REGISTRAR_ROLE = keccak256("REGISTRAR_ROLE");

    IIdentityRegistry public immutable identityRegistry;

    mapping(bytes32 => bool) private _registeredPatients;
    mapping(bytes32 => mapping(bytes32 => uint256)) private _delegates;

    error ZeroAddress();
    error ZeroIdentityId();
    error PatientAlreadyRegistered(bytes32 patientIdentityId);
    error PatientNotRegistered(bytes32 patientIdentityId);
    error SelfDelegationNotAllowed(bytes32 identityId);
    error InvalidExpiry(uint256 expiry, uint256 currentTimestamp);
    error UnauthorizedCaller(address caller);

    event PatientRegistered(
        bytes32 indexed patientIdentityId,
        address indexed initialWallet,
        address indexed registeredBy
    );
    event DelegateSet(
        bytes32 indexed patientIdentityId,
        bytes32 indexed delegateIdentityId,
        uint256 expiry,
        address indexed setBy
    );
    event DelegateRevoked(
        bytes32 indexed patientIdentityId,
        bytes32 indexed delegateIdentityId,
        address indexed revokedBy
    );

    constructor(address admin, address identityRegistryAddress) {
        if (admin == address(0) || identityRegistryAddress == address(0)) revert ZeroAddress();
        identityRegistry = IIdentityRegistry(identityRegistryAddress);
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(REGISTRAR_ROLE, admin);
    }

    function pause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _unpause();
    }

    /// @notice Registers a patient identity and creates its on-chain multi-wallet identity record.
    function registerPatient(
        bytes32 identityId,
        address initialWallet
    ) external onlyRole(REGISTRAR_ROLE) whenNotPaused {
        if (identityId == bytes32(0)) revert ZeroIdentityId();
        if (initialWallet == address(0)) revert ZeroAddress();
        if (_registeredPatients[identityId]) revert PatientAlreadyRegistered(identityId);

        _registeredPatients[identityId] = true;
        identityRegistry.createIdentity(
            identityId,
            IIdentityRegistry.IdentityKind.PATIENT,
            initialWallet
        );

        emit PatientRegistered(identityId, initialWallet, msg.sender);
    }

    /// @notice Appoints or updates a guardian/proxy delegate identified by `delegateIdentityId`.
    function setDelegate(
        bytes32 patientIdentityId,
        bytes32 delegateIdentityId,
        uint256 expiry
    ) external whenNotPaused {
        if (!_registeredPatients[patientIdentityId]) {
            revert PatientNotRegistered(patientIdentityId);
        }
        if (delegateIdentityId == bytes32(0)) revert ZeroIdentityId();
        if (patientIdentityId == delegateIdentityId) {
            revert SelfDelegationNotAllowed(patientIdentityId);
        }
        if (expiry <= block.timestamp) revert InvalidExpiry(expiry, block.timestamp);
        if (
            !identityRegistry.isWalletOf(patientIdentityId, msg.sender) &&
            !hasRole(REGISTRAR_ROLE, msg.sender)
        ) {
            revert UnauthorizedCaller(msg.sender);
        }

        _delegates[patientIdentityId][delegateIdentityId] = expiry;
        emit DelegateSet(patientIdentityId, delegateIdentityId, expiry, msg.sender);
    }

    /// @notice Revokes an active delegate for a patient identity.
    function revokeDelegate(
        bytes32 patientIdentityId,
        bytes32 delegateIdentityId
    ) external whenNotPaused {
        if (!_registeredPatients[patientIdentityId]) {
            revert PatientNotRegistered(patientIdentityId);
        }
        if (
            !identityRegistry.isWalletOf(patientIdentityId, msg.sender) &&
            !hasRole(REGISTRAR_ROLE, msg.sender)
        ) {
            revert UnauthorizedCaller(msg.sender);
        }

        delete _delegates[patientIdentityId][delegateIdentityId];
        emit DelegateRevoked(patientIdentityId, delegateIdentityId, msg.sender);
    }

    function isRegisteredPatient(bytes32 patientIdentityId) external view override returns (bool) {
        return _registeredPatients[patientIdentityId];
    }

    function isActiveDelegate(
        bytes32 patientIdentityId,
        bytes32 delegateIdentityId
    ) public view override returns (bool) {
        return _delegates[patientIdentityId][delegateIdentityId] > block.timestamp;
    }

    /// @notice Checks delegate status by resolving `wallet` to its on-chain `identityId`.
    function isActiveDelegateWallet(
        bytes32 patientIdentityId,
        address wallet
    ) external view override returns (bool) {
        bytes32 delegateIdentityId = identityRegistry.resolveIdentity(wallet);
        if (delegateIdentityId == bytes32(0)) return false;
        return isActiveDelegate(patientIdentityId, delegateIdentityId);
    }

    function delegateExpiry(
        bytes32 patientIdentityId,
        bytes32 delegateIdentityId
    ) external view returns (uint256) {
        return _delegates[patientIdentityId][delegateIdentityId];
    }
}

