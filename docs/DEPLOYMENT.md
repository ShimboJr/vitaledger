# VitaLedger — Deployment, Operations & Backup Guide

> **Disclaimer:** VitaLedger is an academic prototype. Before any regulated clinical deployment, replace environment-managed KEKs with an HSM/KMS (AWS KMS / Azure Key Vault / HashiCorp Vault) and obtain formal NDPA/HIPAA compliance sign-off.

---

## 1. Recommended Cloud Topology

| Tier | Recommended Provider | Configuration Notes |
| --- | --- | --- |
| **Web Frontend (`apps/web`)** | **Vercel** or **Netlify** | Root directory: `apps/web`; Build command: `pnpm --filter @vitaledger/shared build && pnpm --filter @vitaledger/web build`; Output: `apps/web/dist`; SPA rewrite `/* -> /index.html` |
| **API Backend (`apps/api`)** | **Render**, **Railway**, or **Fly.io** | Deploy via `apps/api/Dockerfile` (monorepo root build context) |
| **Database & Storage** | **Supabase** (PostgreSQL + Storage) | Use pooled connection (`:6543?pgbouncer=true`) for `DATABASE_URL` and direct connection (`:5432`) for `DIRECT_URL` (Prisma migrations). Set `STORAGE_DRIVER=supabase` in production. |
| **Blockchain Network** | Local Hardhat (demo) or **Ethereum Sepolia / Polygon Amoy** testnet | Deploy contracts once with `packages/contracts/scripts/deploy.ts`, fund the Relayer address with testnet ETH/POL, and set `RPC_URL`, `CHAIN_ID`, `RELAYER_PRIVATE_KEY` |

---

## 2. Production Environment Variables Checklist

### API (`apps/api`)
- `NODE_ENV=production` (**strictly disables `MFA_TEST_MODE`** and enforces non-default JWT secrets & `COOKIE_SECURE=true`)
- `DATABASE_URL` & `DIRECT_URL` (Supabase PostgreSQL TLS connection strings)
- `APP_ORIGIN=https://<your-web-domain>`
- `CORS_ORIGINS=https://<your-web-domain>`
- `JWT_ACCESS_SECRET` & `JWT_REFRESH_SECRET` (random 64-char hex strings)
- `IDENTITY_PEPPER` (random 32-byte hex; **never rotate after launch** or derived `identityId`s will change)
- `KEK_MASTER_KEY` (random 32-byte hex; supports zero-downtime key rotation via `KEK_VERSION` + `KEK_KEYS_JSON`)
- `FEATURE_EXTERNAL_WALLETS=false` (set to `true` only when opting in to MetaMask / external wallets)
- `RPC_URL`, `CHAIN_ID`, `RELAYER_PRIVATE_KEY` (dedicated relayer wallet holding `RELAYER_ROLE` only — keep funded above `0.05` native token)
- `STORAGE_DRIVER=supabase`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET=vitaledger-records`
- `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `BREVO_SENDER_NAME` (or fallback `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`)

### Web (`apps/web`)
- `VITE_API_URL=https://<your-api-domain>/api/v1`
- `VITE_FEATURE_EXTERNAL_WALLETS=false` (default zero-wallet-friction mode)
- `VITE_CHAIN_ID=<deployed chainId>`

---

## 3. Deploying Contracts to a Public Testnet (Optional)

```bash
# 1. Configure RPC & deployer key in packages/contracts/.env (never commit)
# 2. Deploy all 6 contracts to Sepolia / Amoy
pnpm --filter @vitaledger/contracts exec hardhat run scripts/deploy.ts --network sepolia

# 3. Rebuild @vitaledger/shared so updated contract addresses are bundled
pnpm --filter @vitaledger/shared build
```

Verify the Relayer holds `RELAYER_ROLE` on `IdentityRegistry`, `RecordRegistry`, `ConsentManager`, and `AccessAudit`, and confirm its balance via the Super Admin **Blockchain Explorer** (`/explorer`).

---

## 4. Docker Local Stack Deployment (Using Supabase DB)

```bash
# Start Hardhat, API (:4000), and Nginx Web (:8080) connected to your Supabase DB in apps/api/.env
docker compose up --build -d

# Deploy smart contracts into the containerized Hardhat node
pnpm chain:deploy && pnpm db:seed
```

---

## 5. Health Checks & Monitoring

| Endpoint | Purpose | Success Criteria |
| --- | --- | --- |
| `GET /health` | Liveness probe (load balancer / Docker `HEALTHCHECK`) | HTTP `200 { status: "ok", uptime }` |
| `GET /ready` | Readiness probe (verifies Supabase DB + EVM RPC + Relayer balance) | HTTP `200 { ready: true, db: "ok", chain: ... }` |
| `GET /healthz` (Web Nginx) | Static frontend container probe | HTTP `200 ok` |

Monitor `ChainJob` failures and low Relayer balance warnings via `/explorer` or Super Admin alerts.

---

## 6. Database Backup, Restore & Key Rotation Notes

1. **Automated Supabase Backups:** Enable Supabase daily automated backups & Point-in-Time Recovery (PITR) for PostgreSQL.
2. **Manual Logical Dump & Restore (Direct Connection):**
   ```bash
   # Backup (uses DIRECT_URL on port 5432)
   pg_dump "$DIRECT_URL" --format=custom --file="vitaledger-$(date +%F).dump"

   # Restore
   pg_restore --clean --if-exists --dbname="$DIRECT_URL" vitaledger-YYYY-MM-DD.dump
   ```
3. **KEK & Crypto-Shredding Consistency:**
   - Never store `KEK_MASTER_KEY` inside the database backup. Store it separately in your cloud secret manager.
   - Because crypto-shredding overwrites per-patient DEKs in `key_vault_entries`, restoring a pre-shred backup requires re-applying the `erasure_requests` shred log to uphold NDPA/GDPR compliance.
4. **KEK Rotation:** Add the old key to `KEK_KEYS_JSON` (e.g. `{"1":"<old-hex>"}`), set a fresh 32-byte `KEK_MASTER_KEY`, increment `KEK_VERSION=2`, and run `rotateKeyVaultEntry` across active vault rows.

