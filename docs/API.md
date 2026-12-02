# VitaLedger API Reference

All clinical writes flow through `RecordService` (AES-256-GCM envelope encryption, salted canonical keccak256 hash, and EVM `RecordRegistry` anchoring). Everything on-chain and in PostgreSQL is keyed by `identityId` (`bytes32`), and separation of duties strictly blocks `FACILITY_ADMIN`, `AUDITOR`, and `SUPER_ADMIN` from reaching clinical-content endpoints.

Interactive OpenAPI documentation is served live at `GET /docs` and `GET /docs.json`.

---

## 1. Health & Public Verification (Unauthenticated)

| Method | Endpoint | Roles / Auth | Consent Scope | Description |
| --- | --- | --- | --- | --- |
| `GET` | `/health` | Public | None | Liveness probe and feature flags (`externalWallets`, `maxWalletsPerIdentity`) |
| `GET` | `/ready` | Public | None | Readiness probe (Supabase PostgreSQL + EVM RPC + relayer balance) |
| `GET` | `/public/verify/:code` | Public | None | Anonymous certificate verification (anchor status, timestamp, issuing facility ONLY — never patient identity) |
| `POST` | `/public/verify-hash` | Public | None | Anonymous content hash verification against DB & `RecordRegistry` (no patient identity) |
| `GET` | `/public/emergency/:token` | Public (signed QR token) | Opt-in subset | Exposes patient-chosen emergency subset; logs `EMERGENCY_PROFILE_VIEWED` & notifies patient |
| `GET` | `/public/share/:token` | Public (share token) | Link `scopes` | Views scoped patient share link; enforces expiry/maxViews/revocation; logs & notifies patient |

---

## 2. Authentication, Sessions & MFA (`/api/v1/auth`)

| Method | Endpoint | Roles / Auth | Notes |
| --- | --- | --- | --- |
| `POST` | `/api/v1/auth/register` | Public | Patient self-registration with Health ID, managed wallet & email verification |
| `POST` | `/api/v1/auth/verify-email` | Public | Verifies patient email token |
| `POST` | `/api/v1/auth/staff/invite` | `FACILITY_ADMIN`, `SUPER_ADMIN` | Invites staff via email link |
| `POST` | `/api/v1/auth/staff/accept-invite` | Public (invite token) | Activates staff account, provisions identity & managed wallet |
| `POST` | `/api/v1/auth/login` | Public | Argon2id login, issues access JWT + rotating httpOnly refresh cookie |
| `POST` | `/api/v1/auth/login/mfa` | Public (MFA ticket) | Completes MFA challenge |
| `POST` | `/api/v1/auth/refresh` | Refresh cookie | Rotates refresh token with reuse detection |
| `POST` | `/api/v1/auth/logout` | Any authenticated | Revokes current session |
| `POST` | `/api/v1/auth/logout-all` | Any authenticated | Revokes all sessions |
| `POST` | `/api/v1/auth/forgot-password` | Public | Requests password reset token |
| `POST` | `/api/v1/auth/reset-password` | Public | Resets password & revokes sessions |
| `POST` | `/api/v1/auth/mfa/setup` | Any authenticated | Generates TOTP secret & QR |
| `POST` | `/api/v1/auth/mfa/enable` | Any authenticated | Enables TOTP MFA & returns recovery codes |
| `POST` | `/api/v1/auth/mfa/verify` | Any authenticated | Refreshes `requireRecentMfa(5)` step-up window |
| `POST` | `/api/v1/auth/mfa/email-otp` | Any authenticated | Sends email OTP fallback |
| `GET` | `/api/v1/auth/sessions` | Any authenticated | Lists sessions |
| `DELETE` | `/api/v1/auth/sessions/:id` | Any authenticated | Revokes specific session |
| `GET` | `/api/v1/auth/login-history` | Any authenticated | Lists login history |

---

## 3. Identity-Centric Multi-Wallet (`/api/v1/wallets`)

| Method | Endpoint | Roles / Auth | Notes |
| --- | --- | --- | --- |
| `GET` | `/api/v1/wallets` | Any authenticated | Lists user's wallets (never exposes private keys) |
| `GET` | `/api/v1/wallets/activity` | Any authenticated | Lists wallet audit events |
| `POST` | `/api/v1/wallets/link/challenge` | Any authenticated + Recent MFA | Creates SIWE + EIP-712 challenge (404 when `FEATURE_EXTERNAL_WALLETS=false`) |
| `POST` | `/api/v1/wallets/link/verify` | Any authenticated + Recent MFA | Verifies signatures & links external wallet on-chain |
| `PATCH` | `/api/v1/wallets/:id` | Any authenticated | Updates wallet label |
| `POST` | `/api/v1/wallets/:id/primary` | Any authenticated + Recent MFA | Sets primary active wallet on-chain & in DB |
| `DELETE` | `/api/v1/wallets/:id` | Any authenticated + Recent MFA | Unlinks wallet (cannot unlink last active wallet) |
| `POST` | `/api/v1/wallets/recovery/request` | Any authenticated | Queues 48h timelock recovery request |
| `POST` | `/api/v1/wallets/recovery/:id/approve` | `FACILITY_ADMIN`, `SUPER_ADMIN` | Approves recovery & starts on-chain timelock |
| `POST` | `/api/v1/wallets/recovery/:id/cancel` | Wallet owner | Cancels pending/approved recovery |

---

## 4. Patients, Duplicates, Demographics & Emergency Profile (`/api/v1/patients`)

| Method | Endpoint | Roles / Auth | Consent Scope | Notes |
| --- | --- | --- | --- | --- |
| `POST` | `/api/v1/patients` | `FRONT_DESK` | None | Registers patient (Health ID, `identityId`, DEK, insurance) |
| `GET` | `/api/v1/patients/search?q=` | Clinicians, `FRONT_DESK` (Admins blocked) | Consent-aware (`DEMOGRAPHICS`) | Search by name, Health ID, or phone; hides unconsented PII |
| `POST` | `/api/v1/patients/duplicates/check` | Clinicians, `FRONT_DESK` | None | Fuzzy Levenshtein name + DOB + phone hash duplicate detection |
| `POST` | `/api/v1/patients/merge-requests` | `FRONT_DESK`, `FACILITY_ADMIN`, `SUPER_ADMIN` | None | Submits duplicate merge request |
| `GET` | `/api/v1/patients/merge-requests` | `FRONT_DESK`, `FACILITY_ADMIN`, `SUPER_ADMIN` | None | Lists merge requests |
| `POST` | `/api/v1/patients/merge-requests/:id/review` | `FACILITY_ADMIN`, `SUPER_ADMIN` | None | Approves (merges records & restricts duplicate) or rejects |
| `GET` | `/api/v1/patients/me` | `PATIENT` | Own | Decrypts own demographics |
| `GET` | `/api/v1/patients/:patientId` | `PATIENT` (own), Clinicians (Admins blocked) | `DEMOGRAPHICS` | Reads decrypted patient profile |
| `PATCH` | `/api/v1/patients/:patientId/demographics` | `PATIENT` (own), Clinicians, `FRONT_DESK` (Admins blocked) | `DEMOGRAPHICS` | Versioned update of encrypted PII, insurance, next of kin |
| `PUT` | `/api/v1/patients/:patientId/emergency-profile` | `PATIENT` (own) | Own | Configures emergency QR subset & issues hashed QR token |
| `POST` | `/api/v1/patients/:patientId/delegates` | `PATIENT` (own) | Own | Appoints guardian/proxy delegate with expiry |
| `DELETE` | `/api/v1/patients/:patientId/delegates/:delegateId` | `PATIENT` (own) | Own | Revokes delegate |
| `POST` | `/api/v1/patients/:patientId/erasure` | `PATIENT` (own), `FACILITY_ADMIN`, `SUPER_ADMIN` + Recent MFA | Own / Admin | Direct crypto-shred of patient DEK |

---

## 5. Clinical Records, Encounters & Lookups (`/api/v1/records`, `/api/v1/encounters`, `/api/v1/lookups`)

| Method | Endpoint | Roles / Auth | Consent Scope | Notes |
| --- | --- | --- | --- | --- |
| `POST` | `/api/v1/records` | Clinicians (Admins blocked) | Record type scope | Validates FHIR schema, encrypts, hashes & anchors on-chain |
| `POST` | `/api/v1/records/:recordId/amend` | `DOCTOR` (Admins blocked) | Record scope | Appends version+1 with `amendReason` & `prevHash` |
| `GET` | `/api/v1/records/patient/:patientId` | `PATIENT` (own), Clinicians (Admins blocked) | Consent-filtered | Lists records matching granted scopes |
| `GET` | `/api/v1/records/:recordId` | `PATIENT` (own), Clinicians (Admins blocked) | Record scope | Reads decrypted record |
| `GET` | `/api/v1/records/:recordId/history` | `PATIENT` (own), Clinicians (Admins blocked) | Record scope | Full version chain with `authorIdentityId` & `signerAddress` |
| `GET` | `/api/v1/records/:recordId/verify` | `PATIENT`, Clinicians, `AUDITOR`, `INSURER` | None (hashes only) | Recomputes salted hash vs DB & `RecordRegistry` (`VERIFIED`/`TAMPERED`) |
| `POST` | `/api/v1/encounters` | Clinicians (Admins blocked) | `NOTES` | Creates `DRAFT` SOAP encounter |
| `PATCH` | `/api/v1/encounters/:encounterId` | Clinicians (Admins blocked) | `NOTES` | Updates `DRAFT` encounter (403 `ENCOUNTER_LOCKED` once `SIGNED`) |
| `POST` | `/api/v1/encounters/:encounterId/sign` | Clinicians (Admins blocked) | `NOTES` | Locks encounter (`SIGNED`), records `authorIdentityId` + active linked wallet `signerAddress`, anchors on-chain |
| `POST` | `/api/v1/encounters/:encounterId/amend` | `DOCTOR` (Admins blocked) | `NOTES` | Amends signed encounter via new version with reason |
| `POST` | `/api/v1/encounters/:encounterId/vitals` | Clinicians (Admins blocked) | `VITALS` | Attaches validated VitalSigns with auto-computed BMI |
| `POST` | `/api/v1/encounters/:encounterId/conditions` | Clinicians (Admins blocked) | `DIAGNOSES` (+ `SENSITIVE`) | Attaches ICD-10 Condition; auto-adds `SENSITIVE` scope for flagged codes |
| `GET` | `/api/v1/encounters/:encounterId/history` | `PATIENT` (own), Clinicians (Admins blocked) | `NOTES` | Version history including `authorIdentityId` & `signerAddress` |
| `GET` | `/api/v1/lookups/icd10` | Any authenticated | None | Search 325 seeded ICD-10 codes |
| `GET` | `/api/v1/lookups/loinc` | Any authenticated | None | Search 60 seeded LOINC tests |
| `GET` | `/api/v1/lookups/drugs` | Any authenticated | None | Search 121 seeded Nigerian drugs |
| `GET` | `/api/v1/lookups/immunizations` | Any authenticated | None | List 22 Nigerian NPI immunization entries |

---

## 6. Prescriptions & Pharmacy (`/api/v1/pharmacy`)

| Method | Endpoint | Roles / Auth | Consent Scope | Notes |
| --- | --- | --- | --- | --- |
| `GET` | `/api/v1/pharmacy/drugs` | Any authenticated | None | Search Nigerian drug catalog |
| `POST` | `/api/v1/pharmacy/safety-check` | Clinicians (Admins blocked) | `MEDICATIONS` | Checks patient allergies & drug-drug interactions |
| `POST` | `/api/v1/pharmacy/prescriptions` | `DOCTOR` (Admins blocked) | `MEDICATIONS` | Anchors `MedicationRequest` + creates `PENDING` dispense; 409 on conflict without `overrideReason` |
| `GET` | `/api/v1/pharmacy/dispenses` | `PHARMACIST` (Admins blocked) | None | Lists facility dispense queue |
| `POST` | `/api/v1/pharmacy/dispenses/:dispenseId/process` | `PHARMACIST` (Admins blocked) | `MEDICATIONS` | `DISPENSED` / `PARTIAL` / `REJECTED`; decrements non-expired batch stock & fires low-stock alerts |
| `GET` | `/api/v1/pharmacy/stock` | `PHARMACIST`, `FACILITY_ADMIN`, `DOCTOR` | None | Lists facility stock batches (`?lowStockOnly=true`) |
| `POST` | `/api/v1/pharmacy/stock` | `PHARMACIST` | None | Upserts drug stock batch & expiry |

---

## 7. Laboratory (`/api/v1/lab`)

| Method | Endpoint | Roles / Auth | Consent Scope | Notes |
| --- | --- | --- | --- | --- |
| `POST` | `/api/v1/lab/orders` | `DOCTOR` (Admins blocked) | `LAB` | Places LOINC lab order with priority & specimen |
| `GET` | `/api/v1/lab/orders` | `DOCTOR`, `NURSE`, `LAB_SCIENTIST` (Admins blocked) | None | Lists facility lab orders |
| `POST` | `/api/v1/lab/orders/:orderId/collect` | `LAB_SCIENTIST`, `NURSE` | `LAB` | Records specimen collection |
| `POST` | `/api/v1/lab/orders/:orderId/receive` | `LAB_SCIENTIST` | `LAB` | Marks specimen received in lab |
| `POST` | `/api/v1/lab/orders/:orderId/result` | `LAB_SCIENTIST` | `LAB` | Enters result, auto-flags abnormal/critical vs LOINC bounds |
| `POST` | `/api/v1/lab/orders/:orderId/verify` | `LAB_SCIENTIST` (distinct 2nd scientist!) | `LAB` | Enforces dual verification (`verifiedById !== performedById`) |
| `POST` | `/api/v1/lab/orders/:orderId/publish` | `LAB_SCIENTIST` | `LAB` | Anchors final `DiagnosticReport` on-chain, notifies doctor & patient, sends critical-value alert |

---

## 8. Imaging & Documents (`/api/v1/documents`)

| Method | Endpoint | Roles / Auth | Consent Scope | Notes |
| --- | --- | --- | --- | --- |
| `POST` | `/api/v1/documents/upload` | `DOCTOR`, `NURSE`, `LAB_SCIENTIST` (Admins blocked) | `IMAGING` | Allow-list (PDF/PNG/JPEG), 10MB cap, magic-byte validation, filename sanitisation, encrypted storage + anchored `ImagingReport` |
| `GET` | `/api/v1/documents/:documentId/download` | `PATIENT` (own), Clinicians (Admins blocked) | `IMAGING` | Decrypts & returns attachment |
| `GET` | `/api/v1/documents/:documentId/preview` | `PATIENT` (own), Clinicians (Admins blocked) | `IMAGING` | Decrypts & serves inline (`Content-Disposition: inline`) |

---

## 9. Scheduling & Walk-In Queue (`/api/v1/appointments`, `/api/v1/queue`)

| Method | Endpoint | Roles / Auth | Notes |
| --- | --- | --- | --- |
| `GET` | `/api/v1/appointments/slots` | Any authenticated | Available 30-min slots by `practitionerId` & `date` |
| `POST` | `/api/v1/appointments` | `PATIENT`, Staff | Books slot (conflict-checked) |
| `GET` | `/api/v1/appointments` | `PATIENT`, Staff | Lists appointments |
| `PATCH` | `/api/v1/appointments/:id/reschedule` | `PATIENT`, Staff | Reschedules appointment |
| `POST` | `/api/v1/appointments/:id/cancel` | `PATIENT`, Staff | Cancels appointment |
| `POST` | `/api/v1/queue/check-in` | `FRONT_DESK`, `NURSE`, `DOCTOR` | Checks walk-in or scheduled patient into triage queue |
| `GET` | `/api/v1/queue` | `FRONT_DESK`, `NURSE`, `DOCTOR`, `FACILITY_ADMIN` | Lists queue ordered by `EMERGENCY > URGENT > NORMAL`, then FIFO |
| `PATCH` | `/api/v1/queue/:entryId/status` | `FRONT_DESK`, `NURSE`, `DOCTOR` | Transitions queue status (`CALLED`, `IN_CONSULTATION`, `COMPLETED`, `LEFT`) |

---

## 10. Certificates, Share Links, Notifications & Erasure

| Method | Endpoint | Roles / Auth | Notes |
| --- | --- | --- | --- |
| `POST` | `/api/v1/certificates` | `DOCTOR` (Admins blocked) | Issues anchored medical certificate + unique `verificationCode` & QR payload |
| `POST` | `/api/v1/share-links` | `PATIENT` | Creates expiring, scope-limited, max-views share link (token stored hashed) |
| `GET` | `/api/v1/share-links` | `PATIENT` | Lists own share links |
| `DELETE` | `/api/v1/share-links/:id` | `PATIENT` | Revokes share link |
| `GET` | `/api/v1/notifications` | Any authenticated | Lists in-app notifications (`?unreadOnly=true`); realtime push via Socket.IO |
| `POST` | `/api/v1/notifications/:id/read` | Any authenticated | Marks notification read |
| `POST` | `/api/v1/notifications/read-all` | Any authenticated | Marks all notifications read |
| `POST` | `/api/v1/erasure-requests` | `PATIENT` + Recent MFA | Submits `CRYPTO_SHRED` or `RESTRICT` request |
| `GET` | `/api/v1/erasure-requests` | `PATIENT`, `FACILITY_ADMIN`, `SUPER_ADMIN` | Metadata only (zero clinical content) |
| `POST` | `/api/v1/erasure-requests/:id/review` | `FACILITY_ADMIN`, `SUPER_ADMIN` | Approves (crypto-shreds or restricts) or rejects with legal retention note |

---

## 11. Interoperability (`/fhir/*`, `/api/v1/interop/*`) & Reports (`/api/v1/reports/*`)

| Method | Endpoint | Roles / Auth | Consent Scope | Notes |
| --- | --- | --- | --- | --- |
| `GET` | `/fhir/Patient/:patientId` | `PATIENT` (own), Clinicians (Admins blocked) | `DEMOGRAPHICS` | FHIR R4 `Patient` |
| `GET` | `/fhir/Observation?patient=` | `PATIENT` (own), Clinicians (Admins blocked) | `LAB` | FHIR R4 `Bundle` (`searchset`) |
| `GET` | `/fhir/Condition?patient=` | `PATIENT` (own), Clinicians (Admins blocked) | `DIAGNOSES` | FHIR R4 `Bundle` (`searchset`) |
| `GET` | `/fhir/AllergyIntolerance?patient=` | `PATIENT` (own), Clinicians (Admins blocked) | `ALLERGIES` | FHIR R4 `Bundle` (`searchset`) |
| `GET` | `/fhir/MedicationRequest?patient=` | `PATIENT` (own), Clinicians (Admins blocked) | `MEDICATIONS` | FHIR R4 `Bundle` (`searchset`) |
| `GET` | `/fhir/Encounter?patient=` | `PATIENT` (own), Clinicians (Admins blocked) | `NOTES` | FHIR R4 `Bundle` (`searchset`) |
| `GET` | `/fhir/Immunization?patient=` | `PATIENT` (own), Clinicians (Admins blocked) | `IMMUNIZATIONS` | FHIR R4 `Bundle` (`searchset`) |
| `GET` | `/fhir/DiagnosticReport?patient=` | `PATIENT` (own), Clinicians (Admins blocked) | `LAB` | FHIR R4 `Bundle` (`searchset`) |
| `GET` | `/api/v1/interop/export/fhir/:patientId` | `PATIENT` (own), Clinicians (Admins blocked) | `DEMOGRAPHICS` | Full FHIR R4 `Bundle` JSON export |
| `GET` | `/api/v1/interop/export/pdf/:patientId` | `PATIENT` (own), Clinicians (Admins blocked) | `DEMOGRAPHICS` | Human-readable PDF health summary |
| `POST` | `/api/v1/interop/import/fhir` | `DOCTOR`, `NURSE` (Admins blocked) | Write | Imports FHIR Bundle through `RecordService` (encrypt + anchor) |
| `GET` | `/api/v1/reports/analytics` | `FACILITY_ADMIN`, `AUDITOR`, `SUPER_ADMIN` | None (anonymised) | `AnalyticsEvent`-only report with `k >= 5` small-group suppression |

---

## 12. Consent, Audit, Admin & Chain Explorer

| Method | Endpoint | Roles / Auth | Notes |
| --- | --- | --- | --- |
| `POST` | `/api/v1/consents/prepare-eip712` | `PATIENT` | Prepares EIP-712 `GrantConsent` typed data |
| `POST` | `/api/v1/consents` | `PATIENT` | Grants consent (managed wallet + recent MFA, or external EIP-712 sig) |
| `GET` | `/api/v1/consents/mine` | Any authenticated | Lists consents granted by/to user |
| `GET` | `/api/v1/consents/patient/:patientId` | `PATIENT` (own), Clinicians | Lists consents for patient |
| `POST` | `/api/v1/consents/:id/revoke` | `PATIENT` | Revokes consent on-chain & cache |
| `POST` | `/api/v1/consents/requests` | Clinicians | Requests consent from patient |
| `POST` | `/api/v1/consents/requests/:id/respond` | `PATIENT` + Recent MFA | Approves/denies consent request |
| `POST` | `/api/v1/consents/assisted/initiate` | `FRONT_DESK` | Sends OTP for assisted facility consent |
| `POST` | `/api/v1/consents/assisted/confirm` | `FRONT_DESK` | Confirms OTP & grants facility consent |
| `GET` | `/api/v1/audit/my-access` | `PATIENT` | "Who accessed my data" |
| `GET` | `/api/v1/audit/logs` | `AUDITOR` | Queries all access logs |
| `POST` | `/api/v1/audit/batches` | `AUDITOR` | Builds & anchors Merkle audit batch |
| `GET` | `/api/v1/audit/logs/:seq/proof` | `AUDITOR`, `PATIENT` (own) | Returns & verifies Merkle inclusion proof |
| `GET` | `/api/v1/audit/anomalies` | `AUDITOR` | Lists wallet anomalies |
| `GET` | `/api/v1/audit/anomalies/scan` | `AUDITOR` | Runs auditor anomaly rules (excessive reads, off-hours, repeated denials, wallet anomalies) |
| `POST` | `/api/v1/audit/anomalies/:id/acknowledge` | `AUDITOR` | Acknowledges anomaly |
| `GET` | `/api/v1/audit/tamper-alerts` | `AUDITOR` | Lists integrity `TamperAlert` entries |
| `GET` | `/api/v1/audit/break-glass` | `AUDITOR` | Lists break-glass events |
| `POST` | `/api/v1/break-glass` | `DOCTOR`, `NURSE` + Recent MFA | Invokes 24h emergency break-glass override |
| `POST` | `/api/v1/break-glass/:id/review` | `AUDITOR` | Reviews break-glass event (`APPROVED` / `FLAGGED`) |
| `POST` | `/api/v1/admin/facilities` | `SUPER_ADMIN` | Creates facility (`PENDING`) |
| `GET` | `/api/v1/admin/facilities` | `SUPER_ADMIN`, `FACILITY_ADMIN`, `AUDITOR` | Lists facilities & departments |
| `PATCH` | `/api/v1/admin/facilities/:facilityId` | `SUPER_ADMIN`, `FACILITY_ADMIN` | Updates facility |
| `POST` | `/api/v1/admin/facilities/:facilityId/approve` | `SUPER_ADMIN` | Approves facility & registers `identityId` on-chain |
| `POST/GET` | `/api/v1/admin/facilities/:facilityId/departments` | `SUPER_ADMIN`, `FACILITY_ADMIN` | Creates/lists facility departments |
| `GET` | `/api/v1/admin/staff` | `SUPER_ADMIN`, `FACILITY_ADMIN` | Lists staff accounts |
| `POST` | `/api/v1/admin/staff/:userId/disable` | `SUPER_ADMIN`, `FACILITY_ADMIN` | Disables staff user & revokes sessions |
| `POST` | `/api/v1/admin/practitioners/:id/verify` | `SUPER_ADMIN`, `FACILITY_ADMIN` | Mock regulator check & on-chain `ProviderRegistry` verification |
| `POST` | `/api/v1/admin/practitioners/:id/suspend` | `SUPER_ADMIN`, `FACILITY_ADMIN` | Suspends practitioner in DB & on-chain `ProviderRegistry` |
| `POST` | `/api/v1/admin/practitioners/:id/reactivate` | `SUPER_ADMIN`, `FACILITY_ADMIN` | Reactivates practitioner in DB & on-chain |
| `GET` | `/api/v1/admin/wallet-recoveries` | `SUPER_ADMIN`, `FACILITY_ADMIN` | Wallet recovery approval queue (zero clinical content) |
| `POST` | `/api/v1/admin/wallet-recoveries/:id/approve` | `SUPER_ADMIN`, `FACILITY_ADMIN` | Approves wallet recovery |
| `GET` | `/api/v1/admin/contracts` | `SUPER_ADMIN`, `AUDITOR` | Lists on-chain pause state of all 6 contracts |
| `POST` | `/api/v1/admin/contracts/:name/pause` | `SUPER_ADMIN` | Pauses specified contract on-chain |
| `POST` | `/api/v1/admin/contracts/:name/unpause` | `SUPER_ADMIN` | Unpauses specified contract on-chain |
| `POST` | `/api/v1/admin/integrity-scan` | `SUPER_ADMIN`, `AUDITOR` | Runs on-demand integrity scan & notifies auditors on tamper |
| `GET` | `/api/v1/explorer/blocks` | `FACILITY_ADMIN`, `AUDITOR`, `SUPER_ADMIN` | Recent EVM blocks |
| `GET` | `/api/v1/explorer/tx/:txHash` | `FACILITY_ADMIN`, `AUDITOR`, `SUPER_ADMIN` | Transaction & decoded VitaLedger events |
| `GET` | `/api/v1/explorer/events` | `FACILITY_ADMIN`, `AUDITOR`, `SUPER_ADMIN` | Recent decoded events across all 6 contracts |
| `GET` | `/api/v1/explorer/records` | `FACILITY_ADMIN`, `AUDITOR`, `SUPER_ADMIN` | Anchored record hashes & signer metadata (no PHI) |
| `GET` | `/api/v1/explorer/audit-batches` | `FACILITY_ADMIN`, `AUDITOR`, `SUPER_ADMIN` | Anchored Merkle audit batches |
| `GET` | `/api/v1/explorer/identities/:identityId` | `FACILITY_ADMIN`, `AUDITOR`, `SUPER_ADMIN` | Identity lookup with linked wallets & on-chain link events |

