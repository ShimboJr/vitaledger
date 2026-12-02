// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import {
    IIdentityRegistry,
    IPatientRegistry,
    IProviderRegistry
} from "./interfaces/IVitaLedgerRegistries.sol";

/// @title ConsentManager
/// @notice Identity-centric patient consent management and 24-hour emergency break-glass access.
contract ConsentManager is AccessControl, Pausable, EIP712 {
    bytes32 public constant RELAYER_ROLE = keccak256("RELAYER_ROLE");

    bytes32 public constant GRANT_CONSENT_TYPEHASH =
        keccak256(
            "GrantConsent(bytes32 patientIdentityId,bytes32 granteeIdentityId,uint256 scopeMask,uint256 expiresAt,bytes32 purposeHash,uint256 nonce,uint256 deadline)"
        );

    uint256 public constant BREAK_GLASS_DURATION = 24 hours;

    IIdentityRegistry public immutable identityRegistry;
    IPatientRegistry public immutable patientRegistry;
    IProviderRegistry public immutable providerRegistry;

    struct Consent {
        uint256 scopeMask;
        uint256 expiresAt;
        bytes32 purposeHash;
        bool revoked;
        uint256 updatedAt;
    }

    mapping(bytes32 => mapping(bytes32 => Consent)) private _consents;
    mapping(bytes32 => uint256) public nonces;
    mapping(bytes32 => mapping(bytes32 => uint256)) public emergencyExpiries;

    error ZeroAddress();
    error ZeroId();
    error SelfConsentNotAllowed(bytes32 identityId);
    error InvalidScopeMask();
    error InvalidExpiry(uint256 expiresAt, uint256 currentTimestamp);
    error DeadlineExpired(uint256 deadline, uint256 currentTimestamp);
    error UnauthorizedCaller(address caller);
    error InactiveIdentity(bytes32 identityId);
    error InactiveProvider(bytes32 identityId);
    error InvalidSignature(address expectedSigner);
    error ConsentNotFound(bytes32 patientIdentityId, bytes32 granteeIdentityId);
    error ZeroJustificationHash();

    event ConsentGranted(
        bytes32 indexed patientIdentityId,
        bytes32 indexed granteeIdentityId,
        uint256 scopeMask,
        uint256 expiresAt,
        bytes32 purposeHash,
        address indexed signer
    );
    event ConsentRevoked(
        bytes32 indexed patientIdentityId,
        bytes32 indexed granteeIdentityId,
        address indexed signer
    );
    event AccessRequested(
        bytes32 indexed patientIdentityId,
        bytes32 indexed requesterIdentityId,
        uint256 scopeMask,
        bytes32 purposeHash,
        address indexed signer
    );
    event BreakGlass(
        bytes32 indexed patientIdentityId,
        bytes32 indexed actorIdentityId,
        bytes32 justificationHash,
        uint256 expiresAt,
        address indexed signer
    );

    constructor(
        address admin,
        address identityRegistryAddress,
        address patientRegistryAddress,
        address providerRegistryAddress
    ) EIP712("VitaLedger", "1") {
        if (
            admin == address(0) ||
            identityRegistryAddress == address(0) ||
            patientRegistryAddress == address(0) ||
            providerRegistryAddress == address(0)
        ) {
            revert ZeroAddress();
        }
        identityRegistry = IIdentityRegistry(identityRegistryAddress);
        patientRegistry = IPatientRegistry(patientRegistryAddress);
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

    /// @notice Grants or updates consent directly from any active wallet of the patient or an active delegate.
    function grantConsent(
        bytes32 patientIdentityId,
        bytes32 granteeIdentityId,
        uint256 scopeMask,
        uint256 expiresAt,
        bytes32 purposeHash
    ) external whenNotPaused {
        _requireAuthorizedPatientOrDelegate(patientIdentityId, msg.sender);
        _storeConsent(
            patientIdentityId,
            granteeIdentityId,
            scopeMask,
            expiresAt,
            purposeHash,
            msg.sender
        );
    }

    /// @notice Grants consent via an EIP-712 signature from any active wallet linked to `patientIdentityId`.
    function grantConsentWithSig(
        bytes32 patientIdentityId,
        bytes32 granteeIdentityId,
        uint256 scopeMask,
        uint256 expiresAt,
        bytes32 purposeHash,
        uint256 deadline,
        address signerWallet,
        bytes calldata signature
    ) external whenNotPaused {
        if (block.timestamp > deadline) revert DeadlineExpired(deadline, block.timestamp);
        if (!identityRegistry.isActiveIdentity(patientIdentityId)) {
            revert InactiveIdentity(patientIdentityId);
        }
        if (!identityRegistry.isWalletOf(patientIdentityId, signerWallet)) {
            revert UnauthorizedCaller(signerWallet);
        }

        uint256 nonce = nonces[patientIdentityId]++;
        bytes32 structHash = keccak256(
            abi.encode(
                GRANT_CONSENT_TYPEHASH,
                patientIdentityId,
                granteeIdentityId,
                scopeMask,
                expiresAt,
                purposeHash,
                nonce,
                deadline
            )
        );
        bytes32 digest = _hashTypedDataV4(structHash);
        if (!SignatureChecker.isValidSignatureNow(signerWallet, digest, signature)) {
            revert InvalidSignature(signerWallet);
        }

        _storeConsent(
            patientIdentityId,
            granteeIdentityId,
            scopeMask,
            expiresAt,
            purposeHash,
            signerWallet
        );
    }

    /// @notice Revokes a previously granted consent.
    function revokeConsent(
        bytes32 patientIdentityId,
        bytes32 granteeIdentityId
    ) external whenNotPaused {
        _requireAuthorizedPatientOrDelegate(patientIdentityId, msg.sender);
        Consent storage c = _consents[patientIdentityId][granteeIdentityId];
        if (c.updatedAt == 0) revert ConsentNotFound(patientIdentityId, granteeIdentityId);
        c.revoked = true;
        c.updatedAt = block.timestamp;
        emit ConsentRevoked(patientIdentityId, granteeIdentityId, msg.sender);
    }

    /// @notice Emits an on-chain consent access request from a practitioner or facility wallet.
    function requestAccess(
        bytes32 patientIdentityId,
        uint256 scopeMask,
        bytes32 purposeHash
    ) external whenNotPaused {
        if (patientIdentityId == bytes32(0)) revert ZeroId();
        if (scopeMask == 0) revert InvalidScopeMask();
        bytes32 requesterIdentityId = identityRegistry.resolveIdentity(msg.sender);
        if (
            requesterIdentityId == bytes32(0) ||
            !identityRegistry.isActiveIdentity(requesterIdentityId)
        ) {
            revert UnauthorizedCaller(msg.sender);
        }

        emit AccessRequested(
            patientIdentityId,
            requesterIdentityId,
            scopeMask,
            purposeHash,
            msg.sender
        );
    }

    /// @notice Grants time-limited (24h) emergency break-glass access to an active provider.
    function emergencyAccess(
        bytes32 patientIdentityId,
        bytes32 justificationHash
    ) external whenNotPaused {
        if (patientIdentityId == bytes32(0)) revert ZeroId();
        if (justificationHash == bytes32(0)) revert ZeroJustificationHash();
        if (!identityRegistry.isActiveIdentity(patientIdentityId)) {
            revert InactiveIdentity(patientIdentityId);
        }

        bytes32 actorIdentityId = identityRegistry.resolveIdentity(msg.sender);
        if (actorIdentityId == bytes32(0)) revert UnauthorizedCaller(msg.sender);
        if (!providerRegistry.isActiveProvider(actorIdentityId)) {
            revert InactiveProvider(actorIdentityId);
        }

        uint256 expiresAt = block.timestamp + BREAK_GLASS_DURATION;
        emergencyExpiries[patientIdentityId][actorIdentityId] = expiresAt;

        emit BreakGlass(
            patientIdentityId,
            actorIdentityId,
            justificationHash,
            expiresAt,
            msg.sender
        );
    }

    /// @notice Returns true if either the practitioner or the facility holds an active, unexpired consent covering `scope`.
    function hasConsent(
        bytes32 patientIdentityId,
        bytes32 practitionerIdentityId,
        bytes32 facilityIdentityId,
        uint256 scope
    ) public view returns (bool) {
        if (scope == 0) return false;
        return
            _isGranteeConsentValid(patientIdentityId, practitionerIdentityId, scope) ||
            _isGranteeConsentValid(patientIdentityId, facilityIdentityId, scope);
    }

    /// @notice Returns true if `actorIdentityId` holds an unexpired emergency break-glass override.
    function hasEmergencyAccess(
        bytes32 patientIdentityId,
        bytes32 actorIdentityId
    ) public view returns (bool) {
        return emergencyExpiries[patientIdentityId][actorIdentityId] > block.timestamp;
    }

    function getConsent(
        bytes32 patientIdentityId,
        bytes32 granteeIdentityId
    ) external view returns (Consent memory) {
        return _consents[patientIdentityId][granteeIdentityId];
    }

    function domainSeparator() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    // =========================================================================
    // Internal Helpers
    // =========================================================================

    function _requireAuthorizedPatientOrDelegate(
        bytes32 patientIdentityId,
        address caller
    ) internal view {
        if (!identityRegistry.isActiveIdentity(patientIdentityId)) {
            revert InactiveIdentity(patientIdentityId);
        }
        bool isPatientWallet = identityRegistry.isWalletOf(patientIdentityId, caller);
        bool isDelegateWallet = patientRegistry.isActiveDelegateWallet(patientIdentityId, caller);
        if (!isPatientWallet && !isDelegateWallet) {
            revert UnauthorizedCaller(caller);
        }
    }

    function _storeConsent(
        bytes32 patientIdentityId,
        bytes32 granteeIdentityId,
        uint256 scopeMask,
        uint256 expiresAt,
        bytes32 purposeHash,
        address signer
    ) internal {
        if (granteeIdentityId == bytes32(0)) revert ZeroId();
        if (granteeIdentityId == patientIdentityId) {
            revert SelfConsentNotAllowed(patientIdentityId);
        }
        if (scopeMask == 0) revert InvalidScopeMask();
        if (expiresAt <= block.timestamp) revert InvalidExpiry(expiresAt, block.timestamp);

        _consents[patientIdentityId][granteeIdentityId] = Consent({
            scopeMask: scopeMask,
            expiresAt: expiresAt,
            purposeHash: purposeHash,
            revoked: false,
            updatedAt: block.timestamp
        });

        emit ConsentGranted(
            patientIdentityId,
            granteeIdentityId,
            scopeMask,
            expiresAt,
            purposeHash,
            signer
        );
    }

    function _isGranteeConsentValid(
        bytes32 patientIdentityId,
        bytes32 granteeIdentityId,
        uint256 scope
    ) internal view returns (bool) {
        if (granteeIdentityId == bytes32(0)) return false;
        Consent storage c = _consents[patientIdentityId][granteeIdentityId];
        if (c.revoked) return false;
        if (c.expiresAt <= block.timestamp) return false;
        return (c.scopeMask & scope) == scope;
    }
}

