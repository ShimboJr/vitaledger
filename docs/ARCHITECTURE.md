# VitaLedger — Architecture & Design Trade-Offs

> **Document Purpose:** Explains the core engineering trade-offs behind VitaLedger's hybrid off-chain/on-chain architecture, identity-centric multi-wallet model, cryptographic privacy guarantees, and compliance alignment with the **Nigeria Data Protection Act (NDPA 2023)** and **GDPR**.

---

## 1. Why a Hybrid Off-Chain / On-Chain Architecture?

Purely on-chain Electronic Health Record (EHR) designs fail in real healthcare environments for four structural reasons:

1. **Privacy & Legal Prohibition:** Storing Protected Health Information (PHI)—even encrypted—on an immutable distributed ledger violates data-minimisation and right-to-erasure mandates (NDPA 2023 / GDPR Article 17). If an encryption cipher weakens over a 30-year medical record lifespan, on-chain ciphertexts can never be deleted.
2. **Storage Cost & Throughput:** Clinical charts include multi-year encounters, structured FHIR resources, lab observations, and PDF/DICOM imaging reports (megabytes per patient). Writing megabytes to EVM storage is orders of magnitude too expensive and slow.
3. **Queryability & Clinical Usability:** Clinicians need sub-second search by name/Health ID, filtered timelines, vitals trend charts, and drug-interaction lookups—workloads designed for relational databases (`PostgreSQL`), not key-value smart contract mappings.
4. **Operational Resilience:** Hospitals cannot halt care if an RPC endpoint experiences congestion.

**VitaLedger's Hybrid Solution:**
- **Off-Chain (Supabase PostgreSQL + Encrypted Object Storage):** Stores envelope-encrypted PII, AES-256-GCM encrypted FHIR-shaped clinical records, operational workflows (appointments, queues, lab orders, drug stock), and cached consent/audit indexes.
- **On-Chain (6 Solidity Smart Contracts on EVM):** Stores **strictly zero PHI**—only opaque `bytes32` identifiers (`identityId`), salted canonical record hashes (`contentHash`), append-only version links (`prevHash`), granular consent bitmasks, emergency break-glass hashes, and Merkle roots of access logs.

---

## 2. Why Hashes Only On-Chain (With Random Per-Record Salts)?

Every clinical write passes through `RecordService`:
1. The FHIR-shaped payload is canonicalised (deterministic sorted-key JSON).
2. A fresh cryptographically random 128-bit `salt` is generated per record version.
3. `contentHash = keccak256(canonicalJson(payload) || salt)` is computed.
4. `{ payload, salt }` is encrypted with AES-256-GCM using the patient's Data Encryption Key (DEK) and stored off-chain.
5. Only `contentHash`, `recordId`, `patientIdentityId`, `version`, and `prevHash` are anchored on `RecordRegistry`.

**Why the random salt matters:** Without a per-record salt, a low-entropy clinical payload (e.g., a binary HIV positive/negative lab test or blood group) would be vulnerable to **dictionary / rainbow-table preimage attacks** against public on-chain hashes. The 128-bit salt stored strictly inside the encrypted envelope makes on-chain hashes computationally indistinguishable from uniform random bytes while still allowing any authorised reader (or integrity scanner) to deterministically recompute and verify the exact hash on-chain.

---

## 3. Why Merkle Batching for Access Audits?

Healthcare systems generate far more **read/audit events** than clinical writes (every chart open, timeline scroll, lab view, and prescription check produces an `AccessLog` row).

- Logging every single read directly on-chain (`AccessAudit.logAccess`) consumes **33,573 gas** per event (~16.8 million gas per 500 reads).
- Instead, VitaLedger writes every event to a sequentially numbered `access_logs` table and periodically builds an OpenZeppelin **`StandardMerkleTree`** over up to 500 unbatched logs, anchoring a single `merkleRoot` + `[fromSeq, toSeq, eventCount]` via `AccessAudit.anchorAuditBatch` (**~198,156 gas total — 98.82% gas savings**, ~396 gas/event).
- **Zero loss of verifiability:** Any patient or auditor can download a compact JSON Merkle inclusion proof for any individual `seq` and verify it mathematically against the immutable on-chain root (`AccessAudit.verifyLogInclusion`). Deleting or altering even one off-chain log row invalidates the Merkle root.

---

## 4. Why Identity-Centric Multi-Wallet (`bytes32 identityId`)?

A classic flaw in naive Web3 healthcare prototypes is keying smart contracts by `msg.sender` (Ethereum wallet address):
- If a patient loses their phone or private key, their entire longitudinal medical history and active consents become permanently orphaned.
- Rotating a compromised key requires re-anchoring every historical record and re-granting every consent.
- Everyday patients cannot be expected to install MetaMask or hold ETH for gas before visiting a clinic.

**VitaLedger decouples Identity from Signing Keys:**
- Every patient (`VL-XXXXXXXX-C`), practitioner (`regulator:licence`), and facility (`code`) receives an immutable, opaque `bytes32 identityId = keccak256(identifier || IDENTITY_PEPPER)`.
- **All** smart contracts (`RecordRegistry`, `ConsentManager`, `PatientRegistry`, `ProviderRegistry`) key records, consents, and credentials by `identityId`, never by wallet address.
- `IdentityRegistry` maintains a `1:N` mapping from `identityId` to up to 5 active signing wallets (`SYSTEM_MANAGED`, `EXTERNAL`, or `WALLETCONNECT`).
- Any active wallet linked to `identityId` can sign EIP-712 consents; any compromised wallet can be unlinked without affecting records or consents; and if all wallets are lost, a Facility-Admin-approved **48-hour timelocked recovery** (`startRecovery` -> `executeRecovery`) safely binds a fresh wallet while giving the legitimate owner a 48-hour window to `cancelRecovery`.

---

## 5. Custodial-Managed vs. External Wallets (Zero-Friction Default)

| Dimension | `SYSTEM_MANAGED` Wallet (Default) | `EXTERNAL` Wallet (Feature-Flagged Opt-In) |
| --- | --- | --- |
| **User Onboarding** | Invisible; auto-provisioned on registration with zero extensions, seed phrases, or gas | User connects MetaMask / EIP-1193 wallet and completes SIWE + EIP-712 link proof |
| **Key Storage** | Encrypted in `KeyVaultEntry` using `KEK_MASTER_KEY` (AES-256-GCM); unwrapped briefly in RAM for signing and immediately zeroed | Self-custodied by the user in browser extension or hardware wallet |
| **Authorization** | Protected by Argon2id login + mandatory step-up TOTP MFA (`<= 5 min`) | Protected by user's external wallet signature prompt (`eth_signTypedData_v4`) |
| **Gas Fees** | Paid transparently by VitaLedger's gasless Relayer (`grantConsentWithSig`) | Paid transparently by VitaLedger's gasless Relayer (`grantConsentWithSig`) |
| **Target Persona** | 99% of clinical patients, elderly users, Front-Desk assisted patients, busy clinicians | Privacy-savvy patients, power users, or institutional hardware-wallet signers |
| **Activation** | Always active | Controlled by `FEATURE_EXTERNAL_WALLETS=false` / `VITE_FEATURE_EXTERNAL_WALLETS=false` |

By shipping `FEATURE_EXTERNAL_WALLETS=false` by default while implementing the full SIWE + EIP-712 + `WalletSigner` abstraction end-to-end, VitaLedger delivers **Web2 clinical usability today** with **instant Web3 self-custody portability tomorrow** (by toggling one environment flag).

---

## 6. Reconciling NDPA 2023 / GDPR Right-to-Erasure with Blockchain Immutability (Crypto-Shredding)

Blockchain ledgers are append-only by design, whereas **NDPA 2023 (Section 34)** and **GDPR Article 17** grant data subjects the right to erasure ("right to be forgotten") when retention obligations no longer apply.

VitaLedger resolves this tension through **Envelope Encryption + Crypto-Shredding**:
1. Every patient has a dedicated 256-bit AES-GCM **Data Encryption Key (DEK)** stored wrapped by the master Key Encryption Key (KEK) in `KeyVaultEntry`.
2. All patient PII and `ClinicalRecord` payloads are encrypted with that patient's DEK.
3. Smart contracts store **only** salted `keccak256` hashes and opaque `identityId`s—never personal data.
4. When a patient submits a `CRYPTO_SHRED` erasure request and a `FACILITY_ADMIN` approves it:
   - The system overwrites the patient's `KeyVaultEntry` (`wrappedKey = '[SHREDDED]'`, `iv = ''`, `authTag = ''`, `status = SHREDDED`) and marks the patient & records `SHREDDED`.
   - Because AES-256-GCM ciphertexts without their 256-bit key are information-theoretically indistinguishable from random noise, all clinical data—including in historical database backups—becomes permanently unrecoverable.
   - Meanwhile, the zero-PHI on-chain hash trail and Merkle audit batches remain unbroken for legal non-repudiation and regulatory compliance.

---

## 7. Separation of Duties & Zero-PHI Administration

Healthcare breaches frequently originate from over-privileged IT/admin accounts. VitaLedger enforces strict role isolation:
- `FACILITY_ADMIN`, `AUDITOR`, and `SUPER_ADMIN` are denied access to clinical record payloads at **three layers**: Express RBAC middleware (`requirePermission`), service-layer guards (`NON_CLINICAL_ADMIN_ROLES`), and frontend route/UI isolation.
- Operational dashboards consume only `AnalyticsEvent` rows containing anonymised `{ facilityId, diagnosisCode, ageBand, sex, eventType, occurredAt }` with **`k >= 5` cohort suppression** to prevent singling out rare-condition patients.

