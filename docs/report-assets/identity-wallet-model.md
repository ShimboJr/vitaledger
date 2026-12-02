# VitaLedger Identity-to-Wallets Model

## Overview

VitaLedger separates **who an actor is** (`identityId`) from **which cryptographic keys currently sign for them** (`Wallet` addresses). Every on-chain record, consent grant, delegation, and audit trail is keyed by `identityId`, never by a bare wallet address.

```
                  +--------------------------------------+
                  |       Off-Chain Actor (DB Row)       |
                  |  Patient / Practitioner / Facility   |
                  |  identityId = keccak256(id + PEPPER) |
                  +------------------+-------------------+
                                     |
                                     | 1 : N (max 5 default)
                                     v
         +-------------------------------------------------------+
         |                  On-Chain IdentityRegistry             |
         |  identityId -> { kind, active, primary, wallets[] }    |
         +----------+-------------------------+------------------+
                    |                         |
                    v                         v
     +-----------------------------+  +-----------------------------+
     | Wallet #1 (SYSTEM_MANAGED)  |  | Wallet #2 (EXTERNAL / EOA)  |
     | - Created at registration   |  | - Linked via MFA + SIWE +   |
     | - Key wrapped in KeyVault   |  |   EIP-712 LinkWallet sig    |
     | - Used by Relayer (gasless) |  | - User holds private key    |
     | - isPrimary = true          |  | - isPrimary = false         |
     +-----------------------------+  +-----------------------------+
```

## Key Invariants

1. **Pseudonymous Identity Derivation (Server-Side Only)**
   - Patient: `keccak256(healthId + IDENTITY_PEPPER)`
   - Practitioner: `keccak256("PRACTITIONER:" + practitionerId + IDENTITY_PEPPER)`
   - Facility: `keccak256("FACILITY:" + facilityId + IDENTITY_PEPPER)`
   - No raw health ID, licence number, or PII ever touches the blockchain.

2. **Multi-Wallet Ownership & Uniqueness**
   - An identity may hold up to `maxWallets` active addresses (default `5`, admin-configurable).
   - An address may belong to at most one non-revoked identity at a time (enforced on-chain by `identityOf[address]` and in PostgreSQL by the partial unique index `wallets_address_lower_non_revoked_uidx`).
   - Exactly one `ACTIVE` wallet per identity is designated `primary` (enforced on-chain and via `wallets_identity_primary_active_uidx`).
   - The last remaining wallet of an identity cannot be unlinked.
   - Unlinking the primary wallet requires atomically nominating a replacement primary wallet.

3. **Key Custody Boundaries**
   - `SYSTEM_MANAGED`: Generated server-side, envelope-encrypted in `KeyVaultEntry` (`type = WALLET_KEY`), signed via the relayer so patients and clinicians never manage seed phrases or gas.
   - `EXTERNAL` / `WALLETCONNECT`: Server never stores private key material (`keyVaultEntryId` is always `NULL`). Linking requires an authenticated session, MFA re-verification, a SIWE (`EIP-4361`) challenge (`WalletLinkChallenge`), and an `EIP-712` `LinkWallet` signature verified on-chain via `SignatureChecker` (supporting EOAs and `ERC-1271` smart-contract wallets).

4. **Consent & Record Survival Across Wallet Rotation**
   - Consents in `ConsentManager` are stored under `consents[patientIdentityId][granteeIdentityId]`.
   - Any active wallet linked to `patientIdentityId` (or an active delegate's identity) can grant or revoke consent, including via `grantConsentWithSig`.
   - When a wallet is linked, unlinked, rotated, or recovered after the 48-hour `RECOVERY_DELAY`, all existing consents and clinical record hash chains remain intact.
