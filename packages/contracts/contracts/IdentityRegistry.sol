// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import {IIdentityRegistry} from "./interfaces/IVitaLedgerRegistries.sol";

/// @title IdentityRegistry
/// @notice Core identity-centric multi-wallet registry for VitaLedger.
/// @dev Every actor is keyed by a pseudonymous `identityId` (bytes32) that can own multiple signing wallets.
contract IdentityRegistry is IIdentityRegistry, AccessControl, Pausable, EIP712 {
    bytes32 public constant REGISTRAR_ROLE = keccak256("REGISTRAR_ROLE");
    bytes32 public constant RELAYER_ROLE = keccak256("RELAYER_ROLE");
    bytes32 public constant RECOVERY_ROLE = keccak256("RECOVERY_ROLE");

    bytes32 public constant LINK_WALLET_TYPEHASH =
        keccak256("LinkWallet(bytes32 identityId,address wallet,uint256 nonce,uint256 deadline)");

    bytes32 public constant UNLINK_WALLET_TYPEHASH =
        keccak256(
            "UnlinkWallet(bytes32 identityId,address wallet,address replacementPrimary,uint256 nonce,uint256 deadline)"
        );

    uint256 public constant RECOVERY_DELAY = 48 hours;

    struct IdentityRecord {
        IdentityKind kind;
        bool exists;
        bool active;
        address primary;
    }

    struct RecoveryRequest {
        address newWallet;
        uint256 executeAfter;
        bool active;
    }

    uint256 public maxWallets = 5;

    mapping(bytes32 => IdentityRecord) private _identities;
    mapping(bytes32 => address[]) private _wallets;
    mapping(bytes32 => mapping(address => bool)) private _isWalletOf;
    mapping(address => bytes32) private _identityOf;
    mapping(bytes32 => uint256) public nonces;
    mapping(bytes32 => RecoveryRequest) public recoveryRequests;

    // =========================================================================
    // Errors
    // =========================================================================

    error ZeroIdentityId();
    error ZeroAddress();
    error IdentityAlreadyExists(bytes32 identityId);
    error IdentityNotFound(bytes32 identityId);
    error IdentityInactive(bytes32 identityId);
    error WalletAlreadyLinked(address wallet, bytes32 currentIdentityId);
    error WalletNotLinked(bytes32 identityId, address wallet);
    error MaxWalletsReached(bytes32 identityId, uint256 maxWallets);
    error InvalidMaxWallets(uint256 value);
    error DeadlineExpired(uint256 deadline, uint256 currentTimestamp);
    error InvalidSignature(address expectedSigner);
    error UnauthorizedCaller(address caller);
    error CannotUnlinkLastWallet(bytes32 identityId);
    error ReplacementPrimaryRequired(bytes32 identityId);
    error InvalidReplacementPrimary(address replacementPrimary);
    error RecoveryNotActive(bytes32 identityId);
    error RecoveryAlreadyActive(bytes32 identityId);
    error RecoveryDelayNotElapsed(uint256 executeAfter, uint256 currentTimestamp);

    // =========================================================================
    // Events
    // =========================================================================

    event IdentityCreated(
        bytes32 indexed identityId,
        IdentityKind indexed kind,
        address indexed initialWallet
    );
    event IdentityStatusChanged(bytes32 indexed identityId, bool active);
    event WalletLinked(bytes32 indexed identityId, address indexed wallet, address indexed byWallet);
    event WalletUnlinked(
        bytes32 indexed identityId,
        address indexed wallet,
        address indexed byWallet
    );
    event PrimaryWalletChanged(
        bytes32 indexed identityId,
        address indexed oldPrimary,
        address indexed newPrimary
    );
    event MaxWalletsUpdated(uint256 oldMaxWallets, uint256 newMaxWallets);
    event RecoveryStarted(
        bytes32 indexed identityId,
        address indexed newWallet,
        uint256 executeAfter,
        address indexed requestedBy
    );
    event RecoveryCancelled(bytes32 indexed identityId, address indexed cancelledBy);
    event RecoveryExecuted(
        bytes32 indexed identityId,
        address indexed newWallet,
        address indexed executedBy
    );

    constructor(address admin) EIP712("VitaLedger", "1") {
        if (admin == address(0)) revert ZeroAddress();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(REGISTRAR_ROLE, admin);
        _grantRole(RELAYER_ROLE, admin);
        _grantRole(RECOVERY_ROLE, admin);
    }

    // =========================================================================
    // Admin & Configuration
    // =========================================================================

    function pause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _unpause();
    }

    /// @notice Updates the maximum number of linked wallets allowed per identity.
    function setMaxWallets(uint256 newMaxWallets) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (newMaxWallets == 0 || newMaxWallets > 20) revert InvalidMaxWallets(newMaxWallets);
        uint256 oldMax = maxWallets;
        maxWallets = newMaxWallets;
        emit MaxWalletsUpdated(oldMax, newMaxWallets);
    }

    /// @notice Activates or deactivates an existing identity.
    function setIdentityActive(
        bytes32 identityId,
        bool active
    ) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (!_identities[identityId].exists) revert IdentityNotFound(identityId);
        _identities[identityId].active = active;
        emit IdentityStatusChanged(identityId, active);
    }

    // =========================================================================
    // Identity & Multi-Wallet Management
    // =========================================================================

    /// @notice Creates a new on-chain identity and links its initial primary wallet.
    function createIdentity(
        bytes32 identityId,
        IdentityKind kind,
        address initialWallet
    ) external override onlyRole(REGISTRAR_ROLE) whenNotPaused {
        if (identityId == bytes32(0)) revert ZeroIdentityId();
        if (initialWallet == address(0)) revert ZeroAddress();
        if (_identities[identityId].exists) revert IdentityAlreadyExists(identityId);
        bytes32 current = _identityOf[initialWallet];
        if (current != bytes32(0)) revert WalletAlreadyLinked(initialWallet, current);

        _identities[identityId] = IdentityRecord({
            kind: kind,
            exists: true,
            active: true,
            primary: initialWallet
        });

        _wallets[identityId].push(initialWallet);
        _isWalletOf[identityId][initialWallet] = true;
        _identityOf[initialWallet] = identityId;

        emit IdentityCreated(identityId, kind, initialWallet);
        emit WalletLinked(identityId, initialWallet, msg.sender);
    }

    /// @notice Links a new wallet using EIP-712 signatures from both the new wallet and an existing linked wallet.
    function linkWalletWithSigs(
        bytes32 identityId,
        address newWallet,
        uint256 deadline,
        bytes calldata newWalletSig,
        address existingWallet,
        bytes calldata existingWalletSig
    ) external whenNotPaused {
        _requireActiveIdentity(identityId);
        if (block.timestamp > deadline) revert DeadlineExpired(deadline, block.timestamp);
        if (!_isWalletOf[identityId][existingWallet]) {
            revert WalletNotLinked(identityId, existingWallet);
        }

        uint256 nonce = nonces[identityId]++;
        bytes32 digest = _hashLinkWallet(identityId, newWallet, nonce, deadline);

        if (!SignatureChecker.isValidSignatureNow(existingWallet, digest, existingWalletSig)) {
            revert InvalidSignature(existingWallet);
        }
        if (!SignatureChecker.isValidSignatureNow(newWallet, digest, newWalletSig)) {
            revert InvalidSignature(newWallet);
        }

        _addWallet(identityId, newWallet, existingWallet);
    }

    /// @notice Links a new wallet via the relayer after off-chain MFA re-authentication.
    /// @dev Still requires a valid EIP-712 proof-of-control signature from the new wallet.
    function linkWalletByRelayer(
        bytes32 identityId,
        address newWallet,
        uint256 deadline,
        bytes calldata newWalletSig
    ) external onlyRole(RELAYER_ROLE) whenNotPaused {
        _requireActiveIdentity(identityId);
        if (block.timestamp > deadline) revert DeadlineExpired(deadline, block.timestamp);

        uint256 nonce = nonces[identityId]++;
        bytes32 digest = _hashLinkWallet(identityId, newWallet, nonce, deadline);

        if (!SignatureChecker.isValidSignatureNow(newWallet, digest, newWalletSig)) {
            revert InvalidSignature(newWallet);
        }

        _addWallet(identityId, newWallet, msg.sender);
    }

    /// @notice Unlinks a non-primary wallet called directly by an active wallet of the identity.
    function unlinkWallet(bytes32 identityId, address wallet) external whenNotPaused {
        _requireActiveIdentity(identityId);
        if (!_isWalletOf[identityId][msg.sender]) revert UnauthorizedCaller(msg.sender);
        _removeWallet(identityId, wallet, address(0), msg.sender);
    }

    /// @notice Unlinks a primary (or secondary) wallet, promoting `replacementPrimary` if unlinking primary.
    function unlinkPrimaryWallet(
        bytes32 identityId,
        address wallet,
        address replacementPrimary
    ) external whenNotPaused {
        _requireActiveIdentity(identityId);
        if (!_isWalletOf[identityId][msg.sender]) revert UnauthorizedCaller(msg.sender);
        _removeWallet(identityId, wallet, replacementPrimary, msg.sender);
    }

    /// @notice Unlinks a wallet via the relayer using an EIP-712 signature from an active wallet of the identity.
    function unlinkWalletByRelayer(
        bytes32 identityId,
        address wallet,
        address replacementPrimary,
        uint256 deadline,
        address signerWallet,
        bytes calldata sig
    ) external onlyRole(RELAYER_ROLE) whenNotPaused {
        _requireActiveIdentity(identityId);
        if (block.timestamp > deadline) revert DeadlineExpired(deadline, block.timestamp);
        if (!_isWalletOf[identityId][signerWallet]) {
            revert WalletNotLinked(identityId, signerWallet);
        }

        uint256 nonce = nonces[identityId]++;
        bytes32 structHash = keccak256(
            abi.encode(
                UNLINK_WALLET_TYPEHASH,
                identityId,
                wallet,
                replacementPrimary,
                nonce,
                deadline
            )
        );
        bytes32 digest = _hashTypedDataV4(structHash);
        if (!SignatureChecker.isValidSignatureNow(signerWallet, digest, sig)) {
            revert InvalidSignature(signerWallet);
        }

        _removeWallet(identityId, wallet, replacementPrimary, signerWallet);
    }

    /// @notice Designates another linked wallet of the identity as primary.
    function setPrimaryWallet(bytes32 identityId, address wallet) external whenNotPaused {
        _requireActiveIdentity(identityId);
        if (!_isWalletOf[identityId][msg.sender] && !hasRole(RELAYER_ROLE, msg.sender)) {
            revert UnauthorizedCaller(msg.sender);
        }
        if (!_isWalletOf[identityId][wallet]) revert WalletNotLinked(identityId, wallet);

        address oldPrimary = _identities[identityId].primary;
        if (oldPrimary != wallet) {
            _identities[identityId].primary = wallet;
            emit PrimaryWalletChanged(identityId, oldPrimary, wallet);
        }
    }

    // =========================================================================
    // Lost-Wallet Recovery (48h Timelock)
    // =========================================================================

    /// @notice Initiates a time-locked recovery request to attach `newWallet` as primary.
    function startRecovery(
        bytes32 identityId,
        address newWallet
    ) external onlyRole(RECOVERY_ROLE) whenNotPaused {
        _requireActiveIdentity(identityId);
        if (newWallet == address(0)) revert ZeroAddress();
        bytes32 current = _identityOf[newWallet];
        if (current != bytes32(0)) revert WalletAlreadyLinked(newWallet, current);
        if (recoveryRequests[identityId].active) revert RecoveryAlreadyActive(identityId);

        uint256 executeAfter = block.timestamp + RECOVERY_DELAY;
        recoveryRequests[identityId] = RecoveryRequest({
            newWallet: newWallet,
            executeAfter: executeAfter,
            active: true
        });

        emit RecoveryStarted(identityId, newWallet, executeAfter, msg.sender);
    }

    /// @notice Cancels an active recovery request; callable by any active wallet of the identity.
    function cancelRecovery(bytes32 identityId) external whenNotPaused {
        _requireActiveIdentity(identityId);
        if (!_isWalletOf[identityId][msg.sender]) revert UnauthorizedCaller(msg.sender);
        if (!recoveryRequests[identityId].active) revert RecoveryNotActive(identityId);

        delete recoveryRequests[identityId];
        emit RecoveryCancelled(identityId, msg.sender);
    }

    /// @notice Executes a pending recovery request after `RECOVERY_DELAY` has elapsed.
    function executeRecovery(bytes32 identityId) external onlyRole(RECOVERY_ROLE) whenNotPaused {
        _requireActiveIdentity(identityId);
        RecoveryRequest memory req = recoveryRequests[identityId];
        if (!req.active) revert RecoveryNotActive(identityId);
        if (block.timestamp < req.executeAfter) {
            revert RecoveryDelayNotElapsed(req.executeAfter, block.timestamp);
        }
        bytes32 current = _identityOf[req.newWallet];
        if (current != bytes32(0)) revert WalletAlreadyLinked(req.newWallet, current);

        delete recoveryRequests[identityId];

        // If at cap, evict the old primary wallet before attaching the recovered wallet.
        if (_wallets[identityId].length >= maxWallets) {
            address oldPrimaryToEvict = _identities[identityId].primary;
            _evictWalletFromArray(identityId, oldPrimaryToEvict);
            emit WalletUnlinked(identityId, oldPrimaryToEvict, msg.sender);
        }

        _wallets[identityId].push(req.newWallet);
        _isWalletOf[identityId][req.newWallet] = true;
        _identityOf[req.newWallet] = identityId;

        address oldPrimary = _identities[identityId].primary;
        _identities[identityId].primary = req.newWallet;

        emit WalletLinked(identityId, req.newWallet, msg.sender);
        if (oldPrimary != req.newWallet) {
            emit PrimaryWalletChanged(identityId, oldPrimary, req.newWallet);
        }
        emit RecoveryExecuted(identityId, req.newWallet, msg.sender);
    }

    // =========================================================================
    // Views
    // =========================================================================

    function resolveIdentity(address wallet) external view override returns (bytes32) {
        return _identityOf[wallet];
    }

    function isWalletOf(
        bytes32 identityId,
        address wallet
    ) external view override returns (bool) {
        return _isWalletOf[identityId][wallet];
    }

    function walletsOf(bytes32 identityId) external view override returns (address[] memory) {
        return _wallets[identityId];
    }

    function primaryOf(bytes32 identityId) external view override returns (address) {
        return _identities[identityId].primary;
    }

    function walletCount(bytes32 identityId) external view override returns (uint256) {
        return _wallets[identityId].length;
    }

    function isActiveIdentity(bytes32 identityId) external view override returns (bool) {
        return _identities[identityId].exists && _identities[identityId].active;
    }

    function getIdentity(bytes32 identityId) external view returns (IdentityRecord memory) {
        return _identities[identityId];
    }

    function domainSeparator() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    // =========================================================================
    // Internal Helpers
    // =========================================================================

    function _requireActiveIdentity(bytes32 identityId) internal view {
        IdentityRecord storage rec = _identities[identityId];
        if (!rec.exists) revert IdentityNotFound(identityId);
        if (!rec.active) revert IdentityInactive(identityId);
    }

    function _hashLinkWallet(
        bytes32 identityId,
        address wallet,
        uint256 nonce,
        uint256 deadline
    ) internal view returns (bytes32) {
        bytes32 structHash = keccak256(
            abi.encode(LINK_WALLET_TYPEHASH, identityId, wallet, nonce, deadline)
        );
        return _hashTypedDataV4(structHash);
    }

    function _addWallet(bytes32 identityId, address newWallet, address byWallet) internal {
        if (newWallet == address(0)) revert ZeroAddress();
        bytes32 current = _identityOf[newWallet];
        if (current != bytes32(0)) revert WalletAlreadyLinked(newWallet, current);
        if (_wallets[identityId].length >= maxWallets) {
            revert MaxWalletsReached(identityId, maxWallets);
        }

        _wallets[identityId].push(newWallet);
        _isWalletOf[identityId][newWallet] = true;
        _identityOf[newWallet] = identityId;

        emit WalletLinked(identityId, newWallet, byWallet);
    }

    function _removeWallet(
        bytes32 identityId,
        address wallet,
        address replacementPrimary,
        address byWallet
    ) internal {
        if (!_isWalletOf[identityId][wallet]) revert WalletNotLinked(identityId, wallet);
        if (_wallets[identityId].length <= 1) revert CannotUnlinkLastWallet(identityId);

        address currentPrimary = _identities[identityId].primary;
        if (wallet == currentPrimary) {
            if (replacementPrimary == address(0)) revert ReplacementPrimaryRequired(identityId);
            if (replacementPrimary == wallet || !_isWalletOf[identityId][replacementPrimary]) {
                revert InvalidReplacementPrimary(replacementPrimary);
            }
            _identities[identityId].primary = replacementPrimary;
            emit PrimaryWalletChanged(identityId, currentPrimary, replacementPrimary);
        }

        _evictWalletFromArray(identityId, wallet);
        emit WalletUnlinked(identityId, wallet, byWallet);
    }

    function _evictWalletFromArray(bytes32 identityId, address wallet) internal {
        _isWalletOf[identityId][wallet] = false;
        delete _identityOf[wallet];

        address[] storage list = _wallets[identityId];
        uint256 len = list.length;
        for (uint256 i = 0; i < len; ++i) {
            if (list[i] == wallet) {
                list[i] = list[len - 1];
                list.pop();
                break;
            }
        }
    }
}

