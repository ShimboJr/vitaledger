# VitaLedger — Functional & Non-Functional Requirements Specification

## 1. Functional Requirements (FR)

| ID | Category | Requirement | Implementation Status |
| --- | --- | --- | --- |
| **FR-01** | Identity & Auth | Patients can self-register and receive a Luhn-validated Health ID (`VL-XXXXXXXX-C`), opaque on-chain `identityId`, encrypted DEK, and automatic `SYSTEM_MANAGED` wallet. | Implemented & Tested |
| **FR-02** | Identity & Auth | Users authenticate with email + Argon2id password, rotating HTTP-only refresh tokens (with family reuse revocation), and TOTP MFA + Email OTP / backup codes. | Implemented & Tested |
| **FR-03** | Multi-Wallet | Each `identityId` supports up to 5 active wallets (`SYSTEM_MANAGED`, `EXTERNAL`, `WALLETCONNECT`); external wallet linking is gated by `FEATURE_EXTERNAL_WALLETS` (default `false`). | Implemented & Tested |
| **FR-04** | Multi-Wallet | External wallet linking requires recent step-up MFA, a single-use SIWE challenge signature, and an EIP-712 `LinkWallet` signature verified on `IdentityRegistry`. | Implemented & Tested |
| **FR-05** | Multi-Wallet | Users can rename, set primary, unlink (retaining `>= 1` active wallet), and initiate wallet recovery subject to Facility Admin approval and a 48-hour on-chain cooling-off window with owner cancel. | Implemented & Tested |
| **FR-06** | Clinical Records | All clinical records (Encounter, VitalSigns, AllergyIntolerance, Condition, MedicationRequest, Observation, ImagingReport, Immunization, Referral, DischargeSummary, MedicalCertificate) are validated with FHIR-shaped Zod schemas. | Implemented & Tested |
| **FR-07** | Clinical Records | Every clinical write is envelope-encrypted with AES-256-GCM using the patient's DEK, canonically hashed (`keccak256(canonicalJson \|\| salt)`), and anchored on `RecordRegistry` (hash only). | Implemented & Tested |
| **FR-08** | Clinical Records | Clinical record amendments are append-only (`version + 1`, `prevHash` linked) with mandatory amendment reason and visible version diffs. | Implemented & Tested |
| **FR-09** | Consent Management | Patients grant, view, renew, and revoke granular bitmask consents (`10` clinical scopes) signed via EIP-712 (Managed or External wallet) and anchored gaslessly on `ConsentManager`. | Implemented & Tested |
| **FR-10** | Consent Management | Clinicians can request consent with scope + purpose; Front Desk supports assisted in-person OTP consent capture for non-smartphone patients. | Implemented & Tested |
| **FR-11** | Break-Glass | Verified practitioners can invoke 24-hour emergency break-glass access with reason category, justification (`>= 15` chars), and MFA re-auth, emitting an on-chain event, alerting the patient, and queuing Auditor review. | Implemented & Tested |
| **FR-12** | Clinical Operations | Front Desk registers patients (with fuzzy duplicate detection + merge workflow), manages appointments, and operates live Socket.IO queue check-in. | Implemented & Tested |
| **FR-13** | Clinical Operations | Nurses record triage vitals with live BMI and NEWS2 Early-Warning Score calculation, plus NPI immunizations. | Implemented & Tested |
| **FR-14** | Clinical Operations | Lab Scientists process LOINC lab orders with barcode collection, dual-scientist verification for critical values, and urgent clinician alerts. | Implemented & Tested |
| **FR-15** | Clinical Operations | Pharmacists run automated allergy & drug-drug interaction checks (`MILD`..`CONTRAINDICATED`), dispense with documented overrides, and manage batch stock & expiry alerts. | Implemented & Tested |
| **FR-16** | Integrity & Audit | Every clinical read/write, wallet operation, and consent change writes an `AccessLog` row batched periodically into an OpenZeppelin `StandardMerkleTree` anchored on `AccessAudit`. | Implemented & Tested |
| **FR-17** | Integrity & Audit | On-demand and scheduled integrity scans verify AES-256-GCM authenticity and on-chain `RecordRegistry.verifyRecord()`, raising `CRITICAL` `TamperAlert`s on discrepancy. | Implemented & Tested |
| **FR-18** | Separation of Duties | `FACILITY_ADMIN`, `AUDITOR`, and `SUPER_ADMIN` roles are strictly prevented from reading or writing clinical PHI at middleware, service, and UI layers. | Implemented & Tested |
| **FR-19** | Analytics | Operational and compliance analytics aggregate anonymised `AnalyticsEvent` rows and suppress any cohort bucket with count `< 5` (`k`-anonymity). | Implemented & Tested |
| **FR-20** | Interoperability | Patients can export a standards-aligned FHIR R4 JSON `Bundle` of their records and generate time/view-limited share links or emergency QR cards. | Implemented & Tested |
| **FR-21** | Privacy (NDPA/GDPR) | Patients can submit `CRYPTO_SHRED` or `RESTRICT` erasure requests; Facility Admin approval irreversibly destroys the patient's wrapped DEK while preserving immutable audit proofs. | Implemented & Tested |
| **FR-22** | Public Verification | Unauthenticated verifiers can check a record `contentHash`, medical certificate code, or emergency card token at `/verify` with zero PHI disclosure. | Implemented & Tested |
| **FR-23** | Blockchain Explorer | Internal `/explorer` displays live network/relayer health, contract addresses, anchored record hashes (no patient identity), Merkle batches, and ChainJob queue. | Implemented & Tested |
| **FR-24** | Internationalisation | UI supports English and Nigerian Pidgin (`en` / `pcm`) plus light/dark theme toggle with accessible compact typography. | Implemented & Tested |

---

## 2. Non-Functional Requirements (NFR)

| ID | Quality Attribute | Target / Constraint | Verification |
| --- | --- | --- | --- |
| **NFR-01** | Confidentiality (Zero PHI On-Chain) | Zero plaintext PII/PHI in smart contract storage, events, or transaction calldata. | Smart contract audit + 65 Hardhat tests |
| **NFR-02** | Cryptographic Strength | AES-256-GCM authenticated encryption, Argon2id password hashing, Keccak-256 salted record hashes, EIP-712 typed signatures. | Unit tests + `crypto.service.ts` |
| **NFR-03** | Zero Wallet Friction | Everyday users never install MetaMask, see seed phrases, or pay gas when `FEATURE_EXTERNAL_WALLETS=false`. | Feature-flag gate Vitest suite (`3/3`) |
| **NFR-04** | Gas Efficiency | Audit log anchoring batches up to 500 events per Merkle root (`~198k` gas total vs `~16.8M` gas unbatched — >98% savings). | `gas-report.txt` |
| **NFR-05** | Resilience / Availability | Graceful degradation when RPC is temporarily unreachable: reads fall back to `ConsentCache` with warning banner; writes queue in `ChainJob` with exponential backoff retries. | API integration tests + `ChainService` |
| **NFR-06** | Performance | `/health` < 15ms p95; authenticated & public API endpoints stable under 20 concurrent users with 0% 5xx errors. | `scripts/load-test.mjs` + `load-test-results.md` |
| **NFR-07** | Responsiveness & Accessibility | Mobile-first responsive layouts (`375px` to `1440px+`), 44px touch targets on mobile, WCAG AA contrast, semantic landmarks & ARIA labels. | Frontend Vitest + Playwright E2E |
| **NFR-08** | Smart Contract Coverage | `>= 95%` statement coverage across all 6 core Solidity contracts. | `98.49%` statement coverage verified |
| **NFR-09** | Code Quality & Type Safety | Strict TypeScript (`strict: true`), ESLint `strictTypeChecked` with 0 errors and 0 warnings across monorepo. | `pnpm lint` & `pnpm build` |
| **NFR-10** | Reproducibility | Full local setup in `<= 5` commands with idempotent synthetic database seeding (`pnpm db:seed`). | Verified double-run of `pnpm db:seed` |
| **NFR-11** | Key Hygiene | Unwrapped DEKs and managed private keys are immediately zeroed (`Buffer.fill(0)`) in `finally` blocks after cryptographic operations. | Code inspection (`crypto.service.ts`, `wallet.service.ts`) |
| **NFR-12** | Auditability | Immutable sequence-numbered `AccessLog` with downloadable Merkle inclusion proof JSON verifiable off-chain and on-chain. | API + Patient Access Log UI tests |
| **NFR-13** | Compliance Alignment | Reconciles NDPA 2023 / GDPR Art. 17 right-to-erasure with blockchain immutability via envelope encryption + crypto-shredding. | Erasure workflow & `ARCHITECTURE.md` |
| **NFR-14** | Deployability | Containerised multi-stage Dockerfiles (`apps/api/Dockerfile`, `apps/web/Dockerfile`) and `docker-compose.yml` using Supabase PostgreSQL. | Docker packaging & `docs/DEPLOYMENT.md` |

