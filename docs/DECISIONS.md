# Architecture & Engineering Decisions (`DECISIONS.md`)

## 2026-12-01 — Prompt 01: Foundation and Smart Contracts

1. **Dual ESM + CJS Output for `@vitaledger/shared`**
   - **Decision:** Build `@vitaledger/shared` with `tsup` emitting both ESM (`.js`), CommonJS (`.cjs`), and TypeScript declarations (`.d.ts`).
   - **Rationale:** `@vitaledger/api` and `@vitaledger/web` run as ESM (`"type": "module"`), whereas `@vitaledger/contracts` runs under Hardhat's CommonJS `ts-node` pipeline. Dual builds eliminate ESM/CJS interop friction across all workspace packages.

2. **Prisma v6 with `url` + `directUrl` for Local Postgres & Supabase**
   - **Decision:** Use Prisma `^6.4.1` with both `url = env("DATABASE_URL")` and `directUrl = env("DIRECT_URL")` in `apps/api/prisma/schema.prisma`.
   - **Rationale:** Allows seamless switching between local Docker Postgres 16 (`vitaledger-db`, where both URLs point to port `5432`) and Supabase (where `DATABASE_URL` uses the PgBouncer transaction pooler on `6543` and `DIRECT_URL` uses the direct session connection on `5432` for migrations).

3. **Partial Unique Indexes on `Wallet` via Raw SQL Migration**
   - **Decision:** Keep `addressLower` as a regular indexed column in `schema.prisma` (`@@index([addressLower])`) and enforce uniqueness through two PostgreSQL partial unique indexes in the Prisma migration:
     - `wallets_address_lower_non_revoked_uidx` on `("addressLower") WHERE "status" <> 'REVOKED'`
     - `wallets_identity_primary_active_uidx` on `("identityId") WHERE "isPrimary" = true AND "status" = 'ACTIVE' AND "identityId" IS NOT NULL`
   - **Rationale:** Prisma schema syntax does not natively express `WHERE` clauses on `@unique` indexes. Using partial unique indexes allows `REVOKED` wallet rows to remain in the table for immutable audit history while guaranteeing that at most one non-revoked wallet holds a given address and at most one `ACTIVE` wallet per identity is marked `isPrimary`.

4. **Non-Overloaded Unlink Functions in `IdentityRegistry.sol`**
   - **Decision:** Provide `unlinkWallet(identityId, wallet)` (for non-primary wallets), `unlinkPrimaryWallet(identityId, wallet, replacementPrimary)` (for primary wallet rotation/removal), and `unlinkWalletByRelayer(...)` (relayer-assisted with EIP-712 `UnlinkWallet` signature) rather than Solidity function overloading.
   - **Rationale:** Avoids ABI signature ambiguity in ethers v6 and TypeChain while keeping the standard `unlinkWallet(identityId, wallet)` signature clean and enforcing replacement-primary selection whenever unlinking the primary wallet.

5. **Resilient `.npmrc` Network Defaults**
   - **Decision:** Configure `.npmrc` with `manage-package-manager-versions=false` and `network-concurrency=2` plus extended fetch timeouts/retries.
   - **Rationale:** Prevents `pnpm` from hanging on package-manager self-download and avoids `ECONNRESET` socket saturation on constrained networks.

6. **Supabase PostgreSQL as Default Database (No Local Docker Postgres)**
   - **Decision:** Use Supabase PostgreSQL (`DATABASE_URL` + `DIRECT_URL` in root `.env`) as the sole default database, remove the `postgres` service from `docker-compose.yml`, and load root `.env` explicitly via `apps/api/scripts/with-root-env.mjs`.
   - **Rationale:** Per user preference, Local Docker Postgres 16 is not used; `with-root-env.mjs` ensures Prisma CLI, seed scripts, and API tests read the root `.env` consistently without duplicating `.env` files inside `apps/api`.

7. **Solidity `0.8.28` (`evmVersion: "cancun"`) with `^0.8.24` Pragma**
   - **Decision:** Keep `pragma solidity ^0.8.24;` in all contract sources and configure Hardhat to compile with `0.8.28` targeting `cancun`.
   - **Rationale:** OpenZeppelin v5 (`5.6.x`) uses the Cancun `mcopy` opcode in `Bytes.sol` and `SignatureChecker.sol`, which requires `solc >= 0.8.25` and `evmVersion: "cancun"`.

## 2026-12-01 — Prompt 02: Backend Core, Security and Chain Service

8. **Prompt 02 Prisma Migration (`20261201154501_prompt02_api_core`)**
   - **Decision:** Added `VerificationToken`, `LoginHistory`, `WalletAnomaly`, `Session.familyId`/`mfaVerifiedAt`, `User.emailVerifiedAt`, `ClinicalRecord.chainRecordId`/`scope`, `BreakGlassEvent.reasonCategory`, `ChainJob.idempotencyKey`, and `WalletRecoveryStatus.APPROVED`/`REJECTED` via `prisma migrate diff` + `prisma migrate deploy` against Supabase.
   - **Rationale:** Supports refresh-token family reuse detection, email verification, staff invites, email-OTP fallback, assisted consent OTPs, multi-version record chains, and auditor anomaly tracking without touching the partial unique indexes on `wallets`.

9. **Static-Network Cached `JsonRpcProvider` & Managed Wallet Gas Funding**
   - **Decision:** Instantiate `ethers.JsonRpcProvider` with `staticNetwork` cached per RPC URL in `ChainService`, and fund `SYSTEM_MANAGED` wallets with minimal relayer gas only when direct `msg.sender` on-chain calls (`revokeConsent`, `emergencyAccess`, `unlinkWallet`, `cancelRecovery`) are needed.
   - **Rationale:** Prevents infinite ethers background polling retries when the EVM node is offline (supporting graceful degradation) while ensuring on-chain `BreakGlass` and `ConsentRevoked` events carry the actor's authentic signing wallet address.

10. **Optional WebAuthn Passkeys Deferred**
    - **Decision:** Implemented TOTP MFA (QR + 8 hashed backup codes) and email-OTP fallback for all users and mandatory staff MFA, omitting optional WebAuthn passkeys in Prompt 02.
    - **Rationale:** Prompt 02 marks passkeys as optional ("if time allows"); avoiding partial/stubbed WebAuthn keeps every exposed auth endpoint 100% production-wired and tested.

## 2026-12-01 — Prompt 03: Backend Clinical Modules

11. **Preserving Practitioner Signing Wallet Address Across Relayed Record Anchoring**
    - **Decision:** Store the practitioner's active linked wallet address (`signerAddress`, defaulting to their primary active wallet or an explicitly chosen active linked wallet) on `ClinicalRecord` when creating/signing/amending, and update `ChainService.handleJobConfirmed` so relayer confirmation fills `signerAddress` only when it is `null`.
    - **Rationale:** Keeps gasless relayed anchoring intact while ensuring encounter version history accurately records both `authorIdentityId` and the practitioner's authentic signing wallet `signerAddress`.

12. **RFC 6238 TOTP Clock-Skew Window (`window: 1`)**
    - **Decision:** Configure `otplib` `authenticator.options = { window: 1 }` (±1 30-second step) in `auth.service.ts`.
    - **Rationale:** Prevents legitimate MFA verifications from failing with `401` when network/database latency straddles a 30-second TOTP boundary.

13. **k-Anonymity Suppression Threshold (`k = 5`) on Analytics**
    - **Decision:** Suppress all group buckets (visits/day, top diagnoses, age/sex bands, and lab turnaround sample sizes) with `count < 5` in `reports.service.ts`, reporting only `suppressedGroups` count.
    - **Rationale:** Satisfies healthcare privacy re-identification safeguards while sourcing clinical aggregates exclusively from anonymised `AnalyticsEvent` rows.

14. **Mock Regulator Verification Format Rules (MDCN/NMCN/PCN/MLSCN)**
    - **Decision:** Validate Nigerian regulator licence numbers using deterministic prefix + alphanumeric format rules (`MDCN`, `NMCN`, `PCN`, `MLSCN`) in `admin.service.ts` before registering and verifying the practitioner on-chain in `ProviderRegistry`.
    - **Rationale:** External regulatory registries are not publicly callable; deterministic format validation provides realistic verification and rejection paths for testing and demonstration.

## 2026-12-01 — Prompt 04: Frontend Foundation

15. **Single-Flight Silent Refresh & In-Memory Access JWT**
    - **Decision:** Keep the short-lived access JWT exclusively in Zustand memory (`useAuthStore`) while relying on the backend's `httpOnly` + `SameSite` refresh cookie and a single-flight `refreshPromise` queue in `apps/web/src/api/client.ts`.
    - **Rationale:** Prevents XSS exfiltration of tokens from `localStorage` and guarantees concurrent 401 responses trigger exactly one refresh rotation instead of tripping reuse detection.

16. **In-Browser Web Crypto SHA-256 Hashing for Public File Verification**
    - **Decision:** Hash uploaded files locally on `/verify` using `crypto.subtle.digest('SHA-256', arrayBuffer)` inside the browser and send only the resulting `0x`-prefixed 32-byte digest to `POST /public/verify-hash`.
    - **Rationale:** Matches `storage.service.ts`'s `0x${sha256Hex(plaintext)}` document content hash while guaranteeing the user's medical document never leaves their device.

17. **Service Worker Shell Caching Exclusion for Clinical & API Traffic**
    - **Decision:** Configure `apps/web/public/sw.js` to cache only static shell assets while bypassing `/api`, `/public`, `/fhir`, and `/socket.io` requests completely.
    - **Rationale:** Ensures PHI or live verification/consent states are never cached in browser CacheStorage across sessions while preserving offline shell availability and the offline banner.

## 2026-12-01 — Prompt 05: Patient Portal

18. **Patient-Portal Helper Read/Upload Endpoints in `apps/api`**
    - **Decision:** Added 6 focused REST endpoints (`GET /lookups/directory`, `GET /consents/requests/mine`, `GET /wallets/recovery/mine`, `GET /documents/mine`, `POST /documents/patient-upload`, `POST /auth/change-password`, and `GET /patients/delegated-to-me`) without requiring any Prisma schema migration.
    - **Rationale:** Every Patient Portal screen connects strictly to the real API with zero fake data or placeholder stubs; patient-supplied uploads reuse the existing encrypted `Document` + `storage.service` pipeline while tagging `recordId: null` so they surface clearly as `Patient-Supplied`.

19. **Client-Persisted Reminder & Notification Channel Preferences**
    - **Decision:** Persist appointment reminder opt-in, per-medication refill reminder toggles, and notification channel preferences in `localStorage` (`vl_appt_reminders_opt_in`, `vl_med_refill_reminders`, `vl_notif_channel_prefs`) while keeping mandatory Break-Glass and Tamper security alerts always enabled.
    - **Rationale:** Provides immediate persistent UX controls without adding unrequested database schema migrations outside Prompt 05's frontend scope, while backend reminder cron and Socket.IO alerts continue to run automatically.

## 2026-12-01 — Prompt 06: Clinical Portals

20. **Unified `GET /api/v1/consents/access-status/:patientId` for Live Clinical `AccessBanner` & Scope Gating**
    - **Decision:** Added an explicit access-status endpoint resolving active practitioner/facility `ConsentCache` bitmasks (union of active non-revoked consents) and active `BreakGlassEvent` overrides.
    - **Rationale:** Guarantees every clinical screen displays an accurate live `AccessBanner` (showing consent ID/expiry or Break-Glass justification) and lets the 10-tab Patient Chart lock uncovered scopes with `"Not covered by consent"` + one-click Request buttons before hitting 403 errors.

21. **Offline-Tolerant Nurse Vitals Queue & NEWS2 Scoring**
    - **Decision:** Compute a simplified NEWS2 Early-Warning Score (`LOW` / `MEDIUM` / `HIGH`) and physiological range alerts client-side in `NurseTriagePage` and queue unsent `VitalSigns` payloads in `localStorage` (`vl_offline_vitals_queue_v1`) when offline or on network failure, flushing automatically on `window.online` or manual sync.
    - **Rationale:** Keeps triage stations operational during intermittent clinic connectivity without losing patient vitals, while still anchoring every synced entry through `RecordService` once online.

## 2026-12-01 — Prompt 07: Admin, Audit, Platform and Blockchain Explorer

22. **Tiered Access on `/explorer` (Full vs Limited Staff View)**
    - **Decision:** Allow clinical staff roles (`DOCTOR`, `NURSE`, `FRONT_DESK`, `LAB_SCIENTIST`, `PHARMACIST`) read-only access to non-sensitive explorer endpoints (`/overview`, `/blocks`, `/tx/:txHash`, `/records`, `/records/search`, `/charts`) while reserving `/events`, `/audit-batches`, and `/identities/lookup` exclusively for `AUDITOR`, `SUPER_ADMIN`, and `FACILITY_ADMIN` (enforced both on the API via `requirePermission('explorer:read')` and in `BlockchainExplorerPage` UI).
    - **Rationale:** Satisfies Prompt 07's requirement that `/explorer` is visible to `AUDITOR` and `SUPER_ADMIN` and in a limited form to other staff, while upholding least privilege and zero PHI exposure on-chain.

23. **Real-Time Explorer Feed Over Existing Authenticated Socket.IO Channel**
    - **Decision:** Broadcast confirmed `ChainJob` metadata (`{ type, txHash, blockNumber, timestamp }`) on `'chain:event'` via `getSocketServer()` in `chain.service.ts`, containing zero PHI or user identifiers.
    - **Rationale:** Powers the Blockchain Explorer live feed immediately whenever clinical, consent, or wallet transactions confirm across other portals without introducing a second WebSocket server.

## 2026-12-02 — Prompt 08: Seed Data, Tests, Demo and Report Assets

24. **Non-Production `MFA_TEST_MODE` Flag for Live Demos & Automated E2E**
    - **Decision:** Added `MFA_TEST_MODE` (default `false`; enabled in `.env.example` for local demos) which accepts deterministic OTP `000000` in `verifyMfaCodeForUser` strictly when `NODE_ENV !== 'production'`.
    - **Rationale:** Keeps real TOTP encryption and verification intact while allowing smooth live defense walkthroughs and Playwright E2E execution without needing a physical authenticator app.

25. **Shell Environment Override Precedence in `with-root-env.mjs`**
    - **Decision:** Capture `initialEnv = { ...process.env }` before loading root/package `.env` files and re-apply `initialEnv` afterward in `apps/api/scripts/with-root-env.mjs`.
    - **Rationale:** Allows operators and CI scripts to toggle `FEATURE_EXTERNAL_WALLETS=true` or `MFA_TEST_MODE=true` from the shell for `demo:link-wallet` and E2E runs without mutating `.env`.

26. **SVG Vector Export via Kroki & Zero-Dependency Node HTTP Load Benchmark**
    - **Decision:** Render all 22 report Mermaid diagrams to crisp `.svg` vector assets via `scripts/export-diagrams-svg.mjs` (validating every diagram's syntax) and run HTTP load testing via Node 20's native `fetch` in `scripts/load-test.mjs`.
    - **Rationale:** Produces publication-ready scalable vector graphics for thesis reports without heavy Chromium binaries during doc generation, and avoids adding extra runtime dependencies while still delivering real measured throughput, latency percentiles, and `429` vs `5xx` telemetry.

## 2026-12-02 — Prompt 09: UI Polish, Responsive and Accessibility

27. **Pure-TypeScript EIP-55 Checksumming (`apps/web/src/lib/eip55.ts`)**
    - **Decision:** Implement Ethereum Keccak-256 + EIP-55 `toChecksumAddress()` directly in `apps/web/src/lib/eip55.ts` (~1.5 kB) and dynamically import `InjectedSigner` (and `ethers` `BrowserProvider`) only when `VITE_FEATURE_EXTERNAL_WALLETS=true`.
    - **Rationale:** Prevents `AddressDisplay` and `WalletChip` from pulling the `258 kB` `ethers` `BrowserProvider` chunk into default user bundles where external wallets are disabled, improving First Load JS and Lighthouse Performance while remaining 100% EIP-55 identical to `ethers.getAddress()`.

28. **Zero-Dependency Windowed Virtualization in `DataTable` & `Timeline`**
    - **Decision:** Implement lightweight scroll-windowed virtualization (bounded slice + top/bottom spacer elements + `React.memo` rows) directly in `apps/web/src/components/ui/data-display.tsx` for lists exceeding 40–50 items.
    - **Rationale:** Keeps long longitudinal clinical timelines and audit tables at constant DOM size without introducing extra runtime dependencies or breaking responsive `<640px` stacked-card fallbacks.

29. **Per-App `.env` Files Only (Removed Root `.env` & `.env.example`)**
    - **Decision:** Standardize environment configuration strictly on per-app files (`apps/api/.env`, `apps/web/.env`, and optional `packages/contracts/.env`), point `docker-compose.yml` to `apps/api/.env`, and remove the duplicate root `.env` and `.env.example`.
    - **Rationale:** Prevents secret drift between a root `.env` and `apps/api/.env` while keeping Docker Compose, Prisma CLI, and API scripts loading from a single unambiguous source of truth.



