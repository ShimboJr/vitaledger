# VitaLedger — 10-Minute Live Defense & Demonstration Script

> **Academic Prototype Disclaimer:** All patient records, practitioner licences, and clinical histories in this demonstration are **100% synthetic** and generated solely for academic evaluation. VitaLedger is not certified for live clinical deployment.

---

## Pre-Flight Checklist (2 Minutes Before Defense)

1. Ensure `apps/api/.env` has `MFA_TEST_MODE=true` (accepts OTP `000000` in non-production environments) and valid Supabase `DATABASE_URL` / `DIRECT_URL`.
2. Start the local stack in three terminal tabs:
   ```bash
   # Tab 1: Local Ethereum node
   pnpm chain:node

   # Tab 2: Deploy contracts & run idempotent synthetic seed
   pnpm chain:deploy && pnpm db:seed

   # Tab 3: Start API (http://localhost:4000) and Web (http://localhost:5173)
   pnpm dev
   ```
3. Optional for Segment 8 (Multi-Wallet External Link Demo): restart API with `FEATURE_EXTERNAL_WALLETS=true` (and web with `VITE_FEATURE_EXTERNAL_WALLETS=true`) or run `pnpm demo:link-wallet` against the API with `FEATURE_EXTERNAL_WALLETS=true`.

### Demo Credentials Table (Password for all accounts: `VitaLedger#2026!`, MFA test OTP: `000000`)

| Role | Email | Persona / Notes |
| --- | --- | --- |
| **Patient #1 (Primary)** | `patient01@demo.vitaledger.org` | **Adaeze Okafor** — Hypertension history, active + expired consents, pending request, **2 linked wallets** (Managed + External Hardhat #5) |
| **Patient #2 (Multi-wallet demo)** | `patient02@demo.vitaledger.org` | **Musa Ibrahim** — Type 2 Diabetes history, single managed wallet (target for `pnpm demo:link-wallet`) |
| **Patient #3 (Break-glass)** | `patient03@demo.vitaledger.org` | **Chidinma Nwankwo** — Sickle Cell Disease (`HbSS`), NO consent to Dr. Emeka (target for break-glass) |
| **Doctor (LUTH)** | `doctor.luth@demo.vitaledger.org` | **Dr. Emeka Okafor** (`MDCN/R/48219`) — Lagos University Teaching Hospital |
| **Doctor (Eko Clinic)** | `doctor.eko@demo.vitaledger.org` | **Dr. Folake Balogun** (`MDCN/R/51904`) — Eko Specialist Clinic |
| **Nurse** | `nurse.luth@demo.vitaledger.org` | **Nurse Aisha Yusuf** (`NMCN/RN/72814`) — Triage & Vitals |
| **Front Desk** | `frontdesk.luth@demo.vitaledger.org` | **Tunde Bakare** — Check-in & Queue |
| **Lab Scientist #1** | `lab1.luth@demo.vitaledger.org` | **Ibrahim Musa** (`MLSCN/LS/33102`) — LUTH Clinical Pathology |
| **Lab Scientist #2** | `lab2.pcl@demo.vitaledger.org` | **Chioma Uche** (`MLSCN/LS/33845`) — PathCare Diagnostics (Dual Verification) |
| **Pharmacist** | `pharmacist.luth@demo.vitaledger.org` | **Pharm. Oluwaseun Ogunleye** (`PCN/PH/29481`) — Stock & Dispensing |
| **Facility Admin** | `admin.luth@demo.vitaledger.org` | **Babatunde Adeyemi** — LUTH Operations (zero clinical PHI access) |
| **Auditor / Compliance** | `auditor@demo.vitaledger.org` | **Hauwa Abdullahi** — Tamper alerts, Merkle proofs, Break-glass review (zero clinical PHI access) |
| **Super Admin** | `superadmin@demo.vitaledger.org` | **Chinedu Eze** — Facilities, Relayer, Feature flags, Chain Explorer |

---

## Minute-by-Minute Walkthrough (10 Minutes Total)

### 0:00 – 1:15 | 1. Architecture Overview & Patient Registration
- Open `http://localhost:5173`. Point out the clean clinical landing page, academic disclaimer, and `/register`.
- Register a fresh synthetic patient (or sign in as `patient01@demo.vitaledger.org` / `VitaLedger#2026!`, MFA `000000`).
- **Talking point:** Behind the scenes, the backend creates an opaque `bytes32 identityId = keccak256(healthId || pepper)`, generates a per-patient AES-256-GCM Data Encryption Key (DEK) wrapped by the master KEK, and provisions a **System-Managed Wallet** automatically — **zero MetaMask friction** for everyday patients.

### 1:15 – 2:30 | 2. On-Chain Consent Grant (Patient Portal)
- On **Patient Dashboard** (`/patient/dashboard`), highlight:
  - Health summary card (Blood Group `O+`, Genotype `AA`, Penicillin allergy), active consents count, vitals trend, and **Pending Consent Request** from Dr. Folake Balogun (Eko Clinic).
- Navigate to **Consent Management** (`/patient/consent`) and approve the request (or click **Grant Access**, choose scopes, 30 days, confirm with MFA `000000`).
- Point out the green **Anchored on-chain** badge and truncated transaction hash (`HashDisplay`) — signed via EIP-712 `GrantConsent` typed data by the patient's wallet and submitted gaslessly by the VitaLedger Relayer.

### 2:30 – 3:45 | 3. Doctor Access, Clinical Chart & Record Anchoring
- Open an incognito window (or switch user) and log in as **Dr. Emeka Okafor** (`doctor.luth@demo.vitaledger.org`, MFA `000000`).
- Open **Patient Search** (`/doctor/patients`), search `Adaeze` -> note the green **Allowed** access chip.
- Open **Adaeze Okafor's Chart**:
  - Point out the persistent **AccessBanner** ("Viewing under active patient consent") and sticky **ALLERGY ALERT: Penicillin** strip.
  - Show **Vitals** trend chart (BP improving from 154/96 to 128/81 over 3 years) and **Problems / Medications**.
  - Record a quick **SOAP Encounter** or **VitalSigns** entry -> click **Sign & Anchor** -> `RecordService` encrypts the payload with AES-256-GCM, hashes `keccak256(canonicalJson || salt)`, and anchors **only the hash** on `RecordRegistry`.

### 3:45 – 4:45 | 4. Patient Access Log & Merkle Inclusion Proof
- Switch back to **Adaeze Okafor** -> **Access Log** (`/patient/access-log`).
- Show Dr. Emeka's read and write entries immediately visible with timestamps, scopes, and signer addresses.
- Click **Verify Merkle Proof** on any batched log entry -> explain that `AccessAudit` batches hundreds of off-chain audit rows into one OpenZeppelin `StandardMerkleTree` root on-chain, cutting gas costs by >95% while keeping every single entry mathematically verifiable.

### 4:45 – 5:45 | 5. Emergency Break-Glass & Auditor Review
- Switch to **Dr. Emeka Okafor** -> search **Chidinma Nwankwo** (`patient03`, Sickle Cell `HbSS`).
- Note the amber **Request access / Break-glass** chip (no active consent).
- Click **Break-Glass**, select reason category, enter clinical justification (min 15 chars), complete MFA `000000` -> point out the red **EMERGENCY BREAK-GLASS** `AccessBanner` (24-hour window, immediate on-chain event on `ConsentManager.emergencyAccess`, instant patient alert + auditor review queue).
- Briefly log in as **Auditor** (`auditor@demo.vitaledger.org`) -> **Break-Glass Queue** (`/auditor/break-glass`) -> show the event awaiting compliance review, and emphasize that **Auditors and Admins never see clinical content** (enforced at both API middleware and UI).

### 5:45 – 7:00 | 6. Live Tamper Detection (`demo:tamper` & `demo:tamper:undo`)
- Keep the **Record Detail** page for Adaeze Okafor open (currently showing green **Verified on-chain**).
- In a terminal, simulate a rogue database administrator modifying encrypted ciphertext directly in PostgreSQL:
  ```bash
  pnpm demo:tamper
  ```
- Refresh the record detail page -> the `ChainBadge` flips to red **TAMPERED** (GCM authentication / on-chain hash mismatch!).
- Switch to **Auditor Portal** -> **Integrity & Tamper Alerts** (`/auditor/integrity`) -> show the **CRITICAL** `TamperAlert` raised automatically.
- Restore the record cleanly:
  ```bash
  pnpm demo:tamper:undo
  ```
- Refresh -> badge returns to green **Verified on-chain** and alert transitions to `RESOLVED`.

### 7:00 – 7:45 | 7. Public Verification (No Login Required)
- Open `/verify` (Public Verification Portal).
- Copy the `contentHash` (or a medical certificate code / emergency card QR URL) and verify it publicly — **zero PHI is revealed**; only cryptographic authenticity, anchoring timestamp, and facility identity status.

### 7:45 – 8:45 | 8. Multi-Wallet Architecture (`demo:link-wallet`)
- Explain the **Identity-Centric Wallet Model**: every on-chain mapping (`RecordRegistry`, `ConsentManager`, `PatientRegistry`) is keyed by `bytes32 identityId`, NOT `msg.sender`. An identity can link up to 5 wallets (Managed + External/Hardware) and revoke any compromised wallet without losing history or consents.
- Show Adaeze Okafor's **Wallets** (`/patient/wallets`) displaying both her primary `SYSTEM_MANAGED` wallet and her linked External Hardhat #5 wallet.
- Run the live CLI external-wallet linking demo (requires API started with `FEATURE_EXTERNAL_WALLETS=true`):
  ```bash
  pnpm demo:link-wallet
  ```
- Watch Hardhat Account #6 complete **SIWE ownership proof + EIP-712 `LinkWallet` signature** -> link on-chain -> sign an **EIP-712 `GrantConsent`** using the newly linked second wallet!

### 8:45 – 9:30 | 9. FHIR R4 Interoperability & Internal Chain Explorer
- On Adaeze's **My Records** (`/patient/records`), click **Export FHIR R4 Bundle** -> open the downloaded JSON showing standard FHIR R4 `Patient`, `Observation`, `Condition`, `MedicationRequest` resources.
- Log in as **Super Admin** (`superadmin@demo.vitaledger.org`) -> **Chain Explorer** (`/explorer`) -> inspect live `RecordRegistry`, `ConsentManager`, `IdentityRegistry`, and `AccessAudit` transactions and relayer health.

### 9:30 – 10:00 | 10. NDPA / GDPR Crypto-Shredding & Closing Q&A
- Open **Patient Privacy & Data** (`/patient/privacy`) and explain **Crypto-Shredding**:
  - Blockchain hashes are immutable, **but zero PHI is ever placed on-chain**.
  - When a patient's erasure request (`CRYPTO_SHRED`) is approved by the Facility Admin, VitaLedger permanently destroys the patient's wrapped DEK in `KeyVaultEntry` (`wrappedKey = '[SHREDDED]'`).
  - All off-chain ciphertexts become mathematically unrecoverable noise, reconciling **Nigeria Data Protection Act (NDPA 2023) / GDPR Article 17** right-to-erasure with blockchain audit immutability.

