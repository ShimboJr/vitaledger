# VitaLedger — Hybrid Blockchain Electronic Health Record (EHR) System

> **Academic Prototype Disclaimer:** VitaLedger is an academic research prototype built with **100% synthetic clinical data**. It is not certified for live clinical deployment.

VitaLedger is a **patient-owned, tamper-evident Electronic Health Record (EHR)** system built for Nigerian healthcare workflows (teaching hospitals, private clinics, and diagnostic labs). It combines the speed, queryability, and NDPA/GDPR privacy of **off-chain AES-256-GCM encrypted storage (Supabase PostgreSQL)** with the mathematical verifiability of **on-chain EVM smart contracts (zero PHI on-chain)** and an **identity-centric multi-wallet architecture** that gives everyday users **zero MetaMask / zero gas friction**.

---

## Quick Start (5 Commands)

**Prerequisites:** Node.js `>= 20`, `pnpm 10+`, and a free [Supabase](https://supabase.com) PostgreSQL project. Copy `apps/api/.env.example` -> `apps/api/.env` (set `DATABASE_URL`, `DIRECT_URL`, and optional `BREVO_API_KEY`) and `apps/web/.env.example` -> `apps/web/.env`.

```bash
# 1. Install dependencies & build shared packages
pnpm install && pnpm build

# 2. Run database migrations against Supabase PostgreSQL
pnpm db:migrate

# 3. Start the local Ethereum (Hardhat) node (keep running in Terminal 1)
pnpm chain:node

# 4. Deploy all 6 smart contracts & seed synthetic Nigerian clinical data (Terminal 2)
pnpm chain:deploy && pnpm db:seed

# 5. Start the API (:4000) and Web Frontend (:5173)
pnpm dev
```

Open **http://localhost:5173** (API Swagger docs at **http://localhost:4000/docs**).

---

## Demo Credentials (Synthetic Dataset)

All seeded accounts share the password **`VitaLedger#2026!`** and accept MFA test OTP **`000000`** when `MFA_TEST_MODE=true` in `apps/api/.env` (strictly disabled in `NODE_ENV=production`).

| Role | Email | Highlights |
| --- | --- | --- |
| **Patient #1** | `patient01@demo.vitaledger.org` | Adaeze Okafor — Hypertension, Penicillin allergy, active/expired consents, pending request, **2 linked wallets** (Managed + External Hardhat #5) |
| **Patient #2** | `patient02@demo.vitaledger.org` | Musa Ibrahim — Type 2 Diabetes, target for `pnpm demo:link-wallet` |
| **Patient #3** | `patient03@demo.vitaledger.org` | Chidinma Nwankwo — Sickle Cell (`HbSS`), Break-Glass demo patient |
| **Doctor (LUTH)** | `doctor.luth@demo.vitaledger.org` | Dr. Emeka Okafor (`MDCN/R/48219`) — Allowed chart, SOAP encounters, break-glass |
| **Doctor (Eko)** | `doctor.eko@demo.vitaledger.org` | Dr. Folake Balogun (`MDCN/R/51904`) — Cross-facility consent requests |
| **Nurse** | `nurse.luth@demo.vitaledger.org` | Nurse Aisha Yusuf (`NMCN/RN/72814`) — Triage vitals, BMI, NEWS2 |
| **Front Desk** | `frontdesk.luth@demo.vitaledger.org` | Tunde Bakare — Registration, live queue, assisted OTP consent |
| **Lab Scientist** | `lab1.luth@demo.vitaledger.org` | Ibrahim Musa (`MLSCN/LS/33102`) — Worklist & critical lab values (`lab2.pcl@demo.vitaledger.org` for dual verification) |
| **Pharmacist** | `pharmacist.luth@demo.vitaledger.org` | Pharm. Oluwaseun Ogunleye (`PCN/PH/29481`) — Drug interactions, low-stock & expiry alerts |
| **Facility Admin** | `admin.luth@demo.vitaledger.org` | Babatunde Adeyemi — Staff, `k >= 5` analytics, erasure & 48h wallet recovery queue (**zero PHI**) |
| **Auditor** | `auditor@demo.vitaledger.org` | Hauwa Abdullahi — Tamper alerts, Merkle proofs, Break-Glass reviews (**zero PHI**) |
| **Super Admin** | `superadmin@demo.vitaledger.org` | Chinedu Eze — Facilities, feature flags, relayer health, `/explorer` (**zero PHI**) |

---

## Interactive Demo & Verification Scripts

```bash
pnpm demo:tamper           # Mutate an anchored DB ciphertext directly -> triggers red TAMPERED badge + Auditor alert
pnpm demo:tamper:undo      # Restore original ciphertext -> returns green VERIFIED badge & resolves alert
pnpm demo:link-wallet      # Link Hardhat Account #6 via SIWE + EIP-712 and sign consent (requires FEATURE_EXTERNAL_WALLETS=true)
pnpm test                  # Run shared, smart contract (65 tests, 98.49% coverage), and API integration tests
pnpm test:web              # Run frontend Vitest suite (33 tests including feature-flag gate tests)
pnpm test:e2e              # Run Playwright end-to-end tests against running stack
pnpm load:test             # Run HTTP latency & throughput benchmark -> docs/report-assets/load-test-results.md
pnpm lint && pnpm build    # Strict TypeScript build + zero-warning ESLint verification
```

---

## Architecture & Project Report Documentation

- [Master Context & Design Spec](docs/00_MASTER_CONTEXT.md)
- [Architecture & Design Trade-Offs](docs/ARCHITECTURE.md) — Hybrid storage, salted hashes, Merkle batching, identity-centric multi-wallet, NDPA/GDPR crypto-shredding
- [10-Minute Live Defense Script](docs/DEMO_SCRIPT.md)
- [API Reference](docs/API.md) & [Database Schema](docs/DB_SCHEMA.md)
- [Deployment & Backup Guide](docs/DEPLOYMENT.md) & [Security Testing Report](docs/SECURITY_TESTING.md)
- [Report Assets](docs/report-assets/DIAGRAMS_INDEX.md): 22 Mermaid + SVG diagrams, [Requirements Table](docs/report-assets/requirements-table.md), [STRIDE Threat Model](docs/report-assets/threat-model-stride.md), [Test Matrix](docs/report-assets/test-cases-and-results.md), [Gas & Performance Benchmarks](docs/report-assets/gas-and-performance.md), [Screenshots Checklist](docs/report-assets/screenshots-checklist.md)

---

## Limitations and Future Work

1. **External Browser Wallets (Opt-In Flag):** External MetaMask / EIP-1193 wallet linking is fully implemented end-to-end (SIWE + EIP-712 `LinkWallet` + multi-wallet `GrantConsent`) and intentionally hidden by default (`FEATURE_EXTERNAL_WALLETS=false` / `VITE_FEATURE_EXTERNAL_WALLETS=false`) so everyday patients experience zero Web3 friction. Flipping those two environment variables enables external wallets immediately with zero schema or contract changes.
2. **Hardware Wallets & Passkeys:** Adding WebAuthn / Passkey device-bound signers and Ledger/Trezor hardware wallet adapters plugs directly into the existing `WalletSigner` interface in `apps/web/src/lib/signer/`.
3. **ERC-1271 Smart Contract Wallets & Account Abstraction (ERC-4337):** `IdentityRegistry` and `ConsentManager` already include `ERC-1271` signature verification hooks (tested via `MockERC1271Wallet`), enabling future Safe / social-recovery smart wallets for institutional hospital signers and patients.
4. **HSM / KMS Custody Upgrade:** The prototype wraps per-patient DEKs and managed wallet keys using `KEK_MASTER_KEY` with multi-version rotation (`KEK_KEYS_JSON`). Production clinical deployments should back `wrapKey` / `unwrapKey` with an FIPS 140-3 cloud HSM (AWS KMS, Azure Key Vault, or HashiCorp Vault Transit).
5. **Permissioned / Consortium EVM Chain Migration:** While demonstrated on Hardhat / public EVM testnets, all 6 Solidity contracts are EVM-standard and can be deployed unchanged to a Nigerian healthcare consortium chain (e.g., Hyperledger Besu IBFT 2.0 / Polygon CDK) operated jointly by FMOH, MDCN, and accredited teaching hospitals for zero public gas cost and deterministic sub-2-second finality.
6. **External National Registry Integrations:** Future work includes live verification against MDCN/NMCN/PCN/MLSCN practitioner licence APIs, NIMC NIN identity federation, and bidirectional HL7 FHIR / DHIS2 public-health reporting.

