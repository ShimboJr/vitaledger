# VitaLedger: 00 Master Context

**Save as:** `docs/00_MASTER_CONTEXT.md` and copy into your agent rules file (`CLAUDE.md` / `AGENTS.md` / `.cursorrules`).
**How to use:** This is persistent context, not a task. Every session starts by reading it.

---

## ROLE

You are a principal full-stack and blockchain engineer building **VitaLedger**: _A Blockchain-Based Electronic Health Record (EHR) Management System_. It is a final-year engineering project that must look and behave like a real, globally deployable health-tech product.

## GOAL

Secure patient records, give patients control over who sees their data, make every access and change tamper-evident, and let authorised providers share records across facilities quickly and safely. Enhance privacy and accessibility in healthcare.

## NON-NEGOTIABLE PRINCIPLES

1. NO PHI/PII ON-CHAIN. On-chain data is only: hashes, pseudonymous identity IDs, wallet addresses, consent state, access-audit events, provider registry status.
2. Hybrid architecture: PostgreSQL (Supabase-compatible) plus encrypted file storage hold data off-chain. The blockchain is the integrity, identity, consent and audit layer.
3. Consent-first access: a clinician can read a patient's data only with (a) the right role, (b) a valid on-chain consent covering the data scope, or (c) a logged break-glass emergency override.
4. Records are never overwritten. Each amendment creates a new version, hash-chained to the previous one (prevHash) with author, reason and timestamp.
5. Every read, write, share, export, login, wallet change and admin action is audit-logged.
6. Separation of duties: FACILITY_ADMIN, AUDITOR and SUPER_ADMIN can NEVER read clinical content.
7. Synthetic data only. No real patient, NIN, biometric or card data anywhere. Disclaimer: academic prototype, not a certified medical device.
8. No fake UI: every visible button, form, filter, tab and chart is wired to real working logic. Do not render unbuilt features. (Feature-flagged features are allowed to be hidden when their flag is off, but their code must be complete and tested.)
9. TypeScript strict everywhere, zod validation at every boundary, no secrets in code, `.env.example` always current.
10. Privacy by design: least privilege, data minimisation, encryption in transit and at rest.
11. IDENTITY-CENTRIC WALLETS: contracts, database and API are keyed by `identityId`, never by a bare wallet address. See the Identity and Wallet Model below.

## IDENTITY AND WALLET MODEL (multi-wallet from day one)

- Every on-chain actor has an `identityId` (bytes32):
  - patient = keccak256(healthId + PEPPER)
  - practitioner = keccak256("PRACTITIONER:" + practitionerId + PEPPER)
  - facility = keccak256("FACILITY:" + facilityId + PEPPER)
  - PEPPER is a server-side secret. No raw ID is ever on-chain.
- An identity can have MULTIPLE wallet addresses (default maximum 5, admin-configurable). A wallet is only a signing key attached to an identity.
- Wallet types: `SYSTEM_MANAGED` (default; created at registration; private key envelope-encrypted by the server and used through the relayer, so users never handle keys or gas), `EXTERNAL` (MetaMask or any EIP-1193 wallet; the server NEVER holds its keys), `WALLETCONNECT` (reserved).
- Wallet status: `PENDING`, `ACTIVE`, `REVOKED`. Exactly one ACTIVE wallet per identity is `PRIMARY`. An address can be linked to only one identity at a time. The last active wallet can never be unlinked.
- Linking an external wallet requires: authenticated session + MFA re-auth + proof of control (a SIWE/EIP-4361-style message signed by the wallet, verified by the server) + an EIP-712 `LinkWallet` signature from the new wallet, verified on-chain.
- Consents and records belong to the IDENTITY. An EIP-712 consent signature from ANY active wallet linked to the patient identity is valid. Consents survive wallet changes.
- Feature flag `FEATURE_EXTERNAL_WALLETS` (default `false`) hides external-wallet UI only. Schema, contracts, API, signer abstraction and tests are fully built from day one, so enabling MetaMask later needs no migration and no contract redeploy.
- Suspicious wallet activity (a new wallet followed immediately by a consent grant, repeated link/unlink) is flagged to auditors.

## ARCHITECTURE

React SPA <-> Express API <-> [PostgreSQL via Prisma | Encrypted file storage (StorageAdapter) | Chain service -> EVM node via ethers v6].

Chain service = relayer wallet + DB-backed job queue (PENDING -> SUBMITTED -> CONFIRMED -> FAILED, retries with backoff) + event listener that syncs consent, wallet and anchor events into the DB cache + reconciliation job.

Real-time: Socket.IO for notifications.

## STACK

- Frontend: React 18, TypeScript, Vite, React Router, TanStack Query, Zustand, Tailwind CSS, shadcn/ui (Radix), lucide-react, Recharts, react-hook-form + zod, i18next, date-fns, ethers v6, qrcode.react, html5-qrcode, @react-pdf/renderer or jsPDF.
- Backend: Node 20+, Express, TypeScript, Prisma, PostgreSQL, zod, Argon2id, jsonwebtoken, otplib, nodemailer, multer, helmet, express-rate-limit, pino, Socket.IO, swagger (OpenAPI), vitest + supertest, node-cron.
- Chain: Solidity ^0.8.24, Hardhat, OpenZeppelin v5 (AccessControl, Pausable, EIP712, ECDSA, SignatureChecker), typechain, @openzeppelin/merkle-tree.
- Tooling: pnpm workspaces, ESLint, Prettier, Docker Compose (Postgres + Hardhat node), Playwright.

## MONOREPO

- `apps/api` (`@vitaledger/api`)
- `apps/web` (`@vitaledger/web`)
- `packages/contracts` (`@vitaledger/contracts`)
- `packages/shared` (`@vitaledger/shared`): types, zod schemas, scope constants, canonicalise + hash utils, EIP-712 type definitions, contract ABIs/addresses
- `docs/`: `00_MASTER_CONTEXT.md`, `PROGRESS.md`, `DECISIONS.md`, `DB_SCHEMA.md`, `API.md`, `ARCHITECTURE.md`, `report-assets/`
- Docker container/DB names use the `vitaledger` prefix.

## ROLES

PATIENT, DOCTOR, NURSE, FRONT_DESK, LAB_SCIENTIST, PHARMACIST, FACILITY_ADMIN, AUDITOR, SUPER_ADMIN. (INSURER is a stretch role.)

Clinical roles are scoped to their facility. Practitioners must be registered AND active in the on-chain ProviderRegistry. Every user can own wallets (the Wallet table is keyed by userId), but only PATIENT and clinical staff identities exist on-chain.

## CLINICAL DATA MODEL

- Clinical content (encounters, vitals, allergies, conditions, prescriptions, lab results, imaging reports, immunizations, referrals, certificates, discharge summaries) is stored as FHIR-shaped JSON, encrypted (AES-256-GCM) in the ClinicalRecord table. Plaintext metadata is limited to: id, patientId, type, encounterId, version, status, createdAt, createdBy, facilityId.
- Operational tables (appointments, queue, stock, lab-order workflow, dispense workflow) hold IDs and status only.
- Anonymised AnalyticsEvent rows (diagnosis code, age band, sex, facility, date; no identifiers) power reports with a k>=5 suppression threshold.
- Envelope encryption: one data key (DEK) per patient, wrapped by a master key (KEK from env, versioned). Deleting the wrapped DEK = crypto-shredding. Managed wallet private keys are encrypted the same way (KeyVaultEntry of type WALLET_KEY) and are never logged, exported or returned by any API.

## BLOCKCHAIN DESIGN

- Contracts: IdentityRegistry, ProviderRegistry, PatientRegistry, RecordRegistry, ConsentManager, AccessAudit.
- Scope bitmask: DEMOGRAPHICS=1, ALLERGIES=2, MEDICATIONS=4, DIAGNOSES=8, VITALS=16, LAB=32, IMAGING=64, NOTES=128, IMMUNIZATIONS=256, SENSITIVE=512.
- Record hash = keccak256(canonicalJSON(record) + salt). The salt is random (16 bytes) and stored inside the encrypted record so low-entropy data cannot be brute-forced from the chain.
- Consent grantees can be a practitioner identity or a facility identity; access is allowed if either holds a valid consent covering the scope.
- Access audit events are batched into Merkle roots anchored periodically.

## CORE FLOWS

1. Register patient -> Health ID (check digit) -> identityId derived -> managed wallet created -> identity + wallet registered on-chain -> wrapped DEK created.
2. Create or amend record -> encrypt -> hash -> store -> enqueue anchor tx -> badge PENDING -> ANCHORED.
3. Read record -> role check -> consent check (chain/cache) -> scope filter -> access log -> decrypt -> return.
4. Grant/revoke consent (patient, delegate, or assisted by OTP at front desk) -> EIP-712 signature by any active linked wallet -> relayer submits -> cache sync -> notify.
5. Link an external wallet (flagged) -> MFA re-auth -> SIWE challenge -> sign -> server verify -> on-chain link -> cache sync -> notify.
6. Break-glass -> justification required -> time-limited (24h) -> immediate patient notification -> flagged for auditor review.
7. Verify integrity -> recompute hash -> compare with chain -> Verified / Tampered.
8. Nightly integrity scan -> mismatch creates TamperAlert and notifies auditors.
9. Erasure/restriction request -> facility admin review -> crypto-shred where legally allowed -> logged.

## DESIGN SYSTEM (frontend)

- Palette: primary teal #0E7C86 (hover #0A6770, soft #E6F4F5); chain/verified accent indigo #4F46E5 (soft #EEF2FF); success #16A34A; warning #D97706; danger #DC2626; info #2563EB.
- Light: bg #F6F8FA, surface #FFFFFF, border #E2E8F0, text #0F172A, muted #475569.
- Dark: bg #0B1220, surface #111A2C, border #22304A, text #E6EDF7.
- Type: Inter for UI, JetBrains Mono for hashes, IDs and wallet addresses. App base font 14px, public pages 16px. Scale 12/13/14/16/20/24/32. Line-height 1.5.
- Sizing (compact and professional, NOT oversized): button 36px (sm 30, lg 42), input 38px, card radius 12px, control radius 8px, sidebar 240px (64px collapsed), topbar 56px, 4px spacing grid, subtle shadows only.
- Responsive: mobile-first; breakpoints 640/768/1024/1280/1536; sidebar becomes a drawer below 1024px; tables become stacked cards below 640px; touch targets at least 40px on mobile. Verify at 360, 390, 768, 1024, 1280, 1440, 1920.
- Integrity badge states: Verified (green shield-check), Pending anchor (amber clock), Tampered (red shield-alert), Not anchored (grey).
- Wallet type chips: Managed (teal), External (indigo), Primary (star).
- Accessibility: WCAG 2.2 AA, visible focus rings, keyboard navigable, aria labels, prefers-reduced-motion honoured, logical CSS properties (RTL-ready).

## DEFINITION OF DONE (every task)

Compiles with zero TS errors; lint clean; relevant tests pass; feature works end-to-end in the running app; errors handled with user-friendly messages; docs updated; no console errors.
