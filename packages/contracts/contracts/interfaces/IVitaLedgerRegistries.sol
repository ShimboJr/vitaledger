// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title IIdentityRegistry
/// @notice Interface for VitaLedger's multi-wallet identity registry.
interface IIdentityRegistry {
    enum IdentityKind {
        PATIENT,
        PRACTITIONER,
        FACILITY
    }

    function createIdentity(bytes32 identityId, IdentityKind kind, address initialWallet) external;

    function resolveIdentity(address wallet) external view returns (bytes32);

    function isWalletOf(bytes32 identityId, address wallet) external view returns (bool);

    function isActiveIdentity(bytes32 identityId) external view returns (bool);

    function primaryOf(bytes32 identityId) external view returns (address);

    function walletsOf(bytes32 identityId) external view returns (address[] memory);

    function walletCount(bytes32 identityId) external view returns (uint256);
}

/// @title IProviderRegistry
/// @notice Interface for VitaLedger's verified healthcare provider registry.
interface IProviderRegistry {
    function isActiveProvider(bytes32 identityId) external view returns (bool);
}

/// @title IPatientRegistry
/// @notice Interface for VitaLedger's patient and delegate registry.
interface IPatientRegistry {
    function isRegisteredPatient(bytes32 patientIdentityId) external view returns (bool);

    function isActiveDelegate(
        bytes32 patientIdentityId,
        bytes32 delegateIdentityId
    ) external view returns (bool);

    function isActiveDelegateWallet(
        bytes32 patientIdentityId,
        address wallet
    ) external view returns (bool);
}

