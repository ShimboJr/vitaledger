# VitaLedger API Manual End-to-End Test Guide (`MANUAL_TEST.md`)

This guide walks through the core VitaLedger clinical, consent, and multi-wallet lifecycle using `curl` against a running local API (`http://localhost:4000`) and local Hardhat node (`http://127.0.0.1:8545`).

## Prerequisites

```bash
# Terminal 1: start local Hardhat EVM node
pnpm chain:node

# Terminal 2: deploy smart contracts & export ABIs/addresses
pnpm chain:deploy && pnpm --filter @vitaledger/shared build

# Terminal 3: apply Prisma migrations on Supabase & start API server
pnpm --filter @vitaledger/api db:migrate:deploy
pnpm --filter @vitaledger/api dev
```

Interactive OpenAPI docs are available at `http://localhost:4000/docs`.

---

## 1. Health & Readiness

```bash
curl -s http://localhost:4000/health | jq
curl -s http://localhost:4000/ready | jq
```

## 2. Patient Self-Registration & Email Verification

```bash
curl -s -X POST http://localhost:4000/api/v1/auth/register \
  -H "Content-Type: application/json" \
  -d '{
    "email": "ada.okafor@example.test",
    "password": "VitaLedger!2026#Safe",
    "firstName": "Ada",
    "lastName": "Okafor",
    "dob": "1992-04-12T00:00:00.000Z",
    "sex": "FEMALE",
    "phone": "+2348011112222"
  }' | jq

# Verify email using the token logged by the mail transport
curl -s -X POST http://localhost:4000/api/v1/auth/verify-email \
  -H "Content-Type: application/json" \
  -d '{ "token": "<EMAIL_VERIFY_TOKEN>" }' | jq
```

## 3. Login & Enable TOTP MFA

```bash
curl -s -c cookies.txt -X POST http://localhost:4000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{
    "email": "ada.okafor@example.test",
    "password": "VitaLedger!2026#Safe"
  }' | jq

export PATIENT_TOKEN="<ACCESS_TOKEN>"

# Setup TOTP secret & QR data URL
curl -s -X POST http://localhost:4000/api/v1/auth/mfa/setup \
  -H "Authorization: Bearer $PATIENT_TOKEN" | jq

# Enable TOTP MFA with a 6-digit authenticator code (returns 8 backup codes)
curl -s -X POST http://localhost:4000/api/v1/auth/mfa/enable \
  -H "Authorization: Bearer $PATIENT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{ "code": "<6_DIGIT_TOTP>" }' | jq

# Inspect auto-provisioned SYSTEM_MANAGED primary wallet
curl -s http://localhost:4000/api/v1/wallets \
  -H "Authorization: Bearer $PATIENT_TOKEN" | jq
```

## 4. Clinician Creates & Verifies a Clinical Record

```bash
# With an active DOCTOR token ($DOCTOR_TOKEN) and patient UUID ($PATIENT_ID)
curl -s -X POST http://localhost:4000/api/v1/records \
  -H "Authorization: Bearer $DOCTOR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "patientId": "'"$PATIENT_ID"'",
    "recordType": "ENCOUNTER",
    "scope": 8,
    "payload": {
      "diagnosisCode": "B50.9",
      "summary": "Synthetic outpatient consultation"
    }
  }' | jq

export RECORD_ID="<RECORD_UUID>"

# Verify cryptographic integrity against on-chain RecordRegistry (expect VERIFIED)
curl -s "http://localhost:4000/api/v1/records/$RECORD_ID/verify" \
  -H "Authorization: Bearer $DOCTOR_TOKEN" | jq
```

## 5. Grant Consent (Managed Wallet), Read Record, Revoke & Confirm Denial

```bash
# Step-up MFA if more than 5 minutes have passed
curl -s -X POST http://localhost:4000/api/v1/auth/mfa/verify \
  -H "Authorization: Bearer $PATIENT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{ "code": "<6_DIGIT_TOTP>" }' | jq

# Grant consent signed server-side by the patient's SYSTEM_MANAGED wallet
curl -s -X POST http://localhost:4000/api/v1/consents \
  -H "Authorization: Bearer $PATIENT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "granteeIdentityId": "'"$DOCTOR_IDENTITY_ID"'",
    "scopeMask": 9,
    "expiryPreset": "7d",
    "purpose": "Outpatient follow-up",
    "signingMode": "MANAGED"
  }' | jq

export CONSENT_ID="<CONSENT_UUID>"

# Doctor reads decrypted record (expect 200 OK)
curl -s "http://localhost:4000/api/v1/records/$RECORD_ID" \
  -H "Authorization: Bearer $DOCTOR_TOKEN" | jq

# Patient revokes consent
curl -s -X POST "http://localhost:4000/api/v1/consents/$CONSENT_ID/revoke" \
  -H "Authorization: Bearer $PATIENT_TOKEN" | jq

# Doctor attempts read again (expect 403 CONSENT_REQUIRED)
curl -i "http://localhost:4000/api/v1/records/$RECORD_ID" \
  -H "Authorization: Bearer $DOCTOR_TOKEN"
```

## 6. Link Second (External) Wallet (`FEATURE_EXTERNAL_WALLETS=true`) & Grant Consent From It

Set `FEATURE_EXTERNAL_WALLETS=true` in `.env` and restart the API server.

```bash
# 1. Request SIWE + EIP-712 LinkWallet challenge (requires recent MFA)
curl -s -X POST http://localhost:4000/api/v1/wallets/link/challenge \
  -H "Authorization: Bearer $PATIENT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{ "address": "<EXTERNAL_WALLET_ADDRESS>" }' | jq

# 2. Sign the returned SIWE message & EIP-712 LinkWallet payload with the external wallet, then verify:
curl -s -X POST http://localhost:4000/api/v1/wallets/link/verify \
  -H "Authorization: Bearer $PATIENT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "challengeId": "<CHALLENGE_UUID>",
    "address": "<EXTERNAL_WALLET_ADDRESS>",
    "siweSignature": "<SIWE_SIGNATURE>",
    "eip712Signature": "<EIP712_LINKWALLET_SIGNATURE>",
    "deadline": 1900000000,
    "label": "Hardware Wallet"
  }' | jq

# 3. Prepare EIP-712 GrantConsent typed data for external signing
curl -s -X POST http://localhost:4000/api/v1/consents/prepare-eip712 \
  -H "Authorization: Bearer $PATIENT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "granteeIdentityId": "'"$DOCTOR_IDENTITY_ID"'",
    "scopeMask": 8,
    "expiryPreset": "24h",
    "purpose": "Specialist review"
  }' | jq

# 4. Submit consent signed by the second (external) wallet
curl -s -X POST http://localhost:4000/api/v1/consents \
  -H "Authorization: Bearer $PATIENT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "granteeIdentityId": "'"$DOCTOR_IDENTITY_ID"'",
    "scopeMask": 8,
    "expiresAt": 1900000000,
    "purpose": "Specialist review",
    "signingMode": "EXTERNAL",
    "signerAddress": "<EXTERNAL_WALLET_ADDRESS>",
    "signature": "<EIP712_GRANTCONSENT_SIGNATURE>",
    "deadline": 1900000000
  }' | jq
```
