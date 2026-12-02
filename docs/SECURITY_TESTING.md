# VitaLedger — Security Testing, Dependency Audit & OWASP ZAP Baseline

> **Scope:** Security verification performed on the VitaLedger academic prototype covering dependency vulnerabilities (`pnpm audit`), smart-contract security, cryptographic controls, API hardening, and OWASP ZAP baseline scanning instructions.

---

## 1. Dependency Vulnerability Audit (`pnpm audit`)

Executed on **2026-12-02** against the monorepo lockfile (`pnpm-lock.yaml`):

| Scope | Command | Critical | High | Moderate | Low | Total |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| **Production runtime deps only** | `pnpm audit --prod` | **0** | 10 | 22 | 1 | 33 |
| **All deps (incl. dev/test/Hardhat)** | `pnpm audit --audit-level=moderate` | 2 | 13 | 39 | 7 | 61 |

### Triage & Mitigation Notes

1. **Critical (Dev-Only — 0 in Production):**
   - `tinypool <=2.1.1` (transitive under `apps/api > vitest > tinypool`): Prototype pollution gadgets in Vitest worker options (`GHSA-5gmw-xhrv-c9v3`, `GHSA-85c8-ppgw-ccpr`). **Not bundled or deployed at runtime.** Mitigation: upgrade `vitest` to `v4+` when migrating toolchain.
2. **High (Production Transitive / Runtime):**
   - `nodemailer <=7.0.10` (`GHSA-rcmh-qjqh-p98v`): `addressparser` DoS on deeply nested email headers. **Mitigation:** VitaLedger validates all recipient emails strictly with Zod `.email()` and never passes untrusted raw header strings to `nodemailer`; upgrade to `nodemailer >=8.0.4` prior to any production deployment.
   - `deepmerge-ts <8.0.0` (`@prisma/config` CLI dependency): Stack exhaustion on untrusted recursive objects. **Not exposed to HTTP inputs.**
3. **Moderate (Frontend / Tooling):**
   - `react-router >=6.4.0 <7.18.3` (`GHSA-7m2v-44vx-v55w`): Open redirect via tab character in `redirect()` helpers. **Mitigation:** VitaLedger SPA routes exclusively use internal static paths (`<Navigate to="/..." />`) and never pass unvalidated user query parameters to `redirect()`.
   - `minimatch` (dev-only under `@vitest/coverage-v8`). **Not shipped in runtime builds.**

---

## 2. Application Security Controls Verified

| Control Domain | Implementation | Verification |
| --- | --- | --- |
| **Password Storage** | Argon2id (`memoryCost: 65536`, `timeCost: 3`), strong password policy + common-password denylist | Unit & API auth tests |
| **Authentication & MFA** | Short-lived JWT (15m) + rotating HTTP-only refresh token cookies with family reuse revocation; TOTP MFA + step-up MFA (5 min window) for sensitive actions; `MFA_TEST_MODE` strictly blocked when `NODE_ENV=production` | API auth tests (`test/core.integration.test.ts`) |
| **Separation of Duties (Zero-PHI Admin/Auditor)** | `FACILITY_ADMIN`, `AUDITOR`, and `SUPER_ADMIN` blocked from clinical read/write routes at middleware + service layer; analytics enforced with `k >= 5` cohort suppression | API RBAC tests + Frontend Vitest (`admin-audit-explorer.test.tsx`) |
| **Envelope Encryption & Crypto-Shredding** | AES-256-GCM per-patient DEKs wrapped with KEK (`KEK_MASTER_KEY`), zeroed from memory (`zeroBuffer`) after use; crypto-shredding destroys DEK irreversibly | Crypto unit tests + API erasure workflow |
| **Multi-Wallet Replay & Spoofing Protection** | SIWE challenge nonce (single-use, 10-min TTL) + EIP-712 `LinkWallet` / `GrantConsent` with on-chain `nonces[identityId]` and `deadline`; partial unique DB index preventing cross-identity address hijacking | 65 Hardhat contract tests (98.49% stmt coverage) + API wallet tests |
| **HTTP Security Headers & Rate Limiting** | `helmet()` CSP/HSTS/X-Frame-Options, strict CORS allowlist, per-route `express-rate-limit` on auth, wallet, and public verification endpoints, strict Zod body validation | API middleware & load test verification |
| **Smart Contract Hardening** | OpenZeppelin `AccessControl`, `ReentrancyGuard`, `Pausable`, `EIP712`, `ECDSA`; zero PHI stored on-chain; 48-hour recovery cooling-off window with owner cancel | `packages/contracts/test/*` (65/65 passing) |

---

## 3. OWASP ZAP Baseline Scan Procedure & Notes

To run an automated passive OWASP ZAP baseline scan against the local stack (API on `:4000`, Web on `:5173`):

```bash
# 1. Start the API and Web frontend
pnpm dev

# 2. Run OWASP ZAP Baseline Scan via Docker against the API OpenAPI spec & Web app
docker run --rm --network host -t ghcr.io/zaproxy/zaproxy:stable \
  zap-baseline.py -t http://localhost:5173 -r zap-web-report.html

docker run --rm --network host -t ghcr.io/zaproxy/zaproxy:stable \
  zap-api-scan.py -t http://localhost:4000/docs/openapi.json -f openapi -r zap-api-report.html
```

### Expected Baseline Findings & Design Notes
- **PASS:** `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy`, and `Strict-Transport-Security` (in production HTTPS mode) are emitted by `helmet` and `apps/web/nginx.conf`.
- **PASS:** Cookies set `HttpOnly` and `SameSite=Lax` (`Secure=true` automatically when `NODE_ENV=production`).
- **Expected Informational Notes in Local Dev:**
  - `Cookie No HttpOnly / Secure Flag` on HTTP localhost (`COOKIE_SECURE=false` in dev; automatically enabled in production).
  - `CORS Wildcard` is **absent** — `CORS_ORIGINS` enforces explicit origin allowlisting.
  - Swagger UI (`/docs`) is enabled for academic evaluation and should be gated or disabled in a production deployment.

