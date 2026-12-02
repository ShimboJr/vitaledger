# VitaLedger Database Schema

VitaLedger uses PostgreSQL 16 (via Prisma) for off-chain encrypted clinical data, operational workflows, audit logs, and multi-wallet identity mapping. On-chain actors (`Patient`, `Practitioner`, `Facility`) are keyed exclusively by their pseudonymous `identityId` (`bytes32` hex), never by a single wallet address.

## Entity-Relationship Diagram

```mermaid
erDiagram
    Facility ||--o{ Department : has
    Facility ||--o{ User : employs
    Facility ||--o{ Practitioner : hosts
    Facility ||--o{ Patient : registers
    Facility ||--o{ ClinicalRecord : stores
    Facility ||--o{ Appointment : schedules
    Facility ||--o{ QueueEntry : queues
    Facility ||--o{ LabOrder : orders
    Facility ||--o{ DrugStock : stocks
    Facility ||--o{ Dispense : dispenses

    User ||--o{ Session : authenticates
    User ||--o| Practitioner : profile
    User ||--o| Patient : profile
    User ||--o{ Wallet : owns
    User ||--o{ WalletLinkChallenge : initiates
    User ||--o{ WalletRecoveryRequest : requests
    User ||--o{ Notification : receives
    User ||--o{ AccessLog : performs

    Patient ||--o{ Delegate : appoints
    Patient ||--o{ ClinicalRecord : owns
    Patient ||--o{ KeyVaultEntry : holds_dek
    Patient ||--o{ Document : attaches
    Patient ||--o{ ConsentCache : grants
    Patient ||--o{ ConsentRequest : receives
    Patient ||--o{ BreakGlassEvent : subject_of
    Patient ||--o{ ShareLink : shares
    Patient ||--o{ Certificate : receives

    KeyVaultEntry ||--o| Wallet : wraps_wallet_key
    KeyVaultEntry ||--o{ ClinicalRecord : encrypts
    KeyVaultEntry ||--o{ Document : encrypts

    ClinicalRecord ||--o{ Document : references
    ClinicalRecord ||--o{ AccessLog : audited_by
    ClinicalRecord ||--o{ TamperAlert : flagged_by

    AuditBatch ||--o{ AccessLog : merkle_batches

    Facility {
        uuid id PK
        string code UK
        string identityId UK
        enum status
    }

    User {
        uuid id PK
        string email UK
        enum role
        enum status
        boolean mfaEnabled
        int failedAttempts
        datetime lockedUntil
    }

    Practitioner {
        uuid id PK
        uuid userId UK
        string identityId UK
        enum regulator
        string licenceNumber
        uuid facilityId FK
        enum verifiedStatus
    }

    Patient {
        uuid id PK
        uuid userId UK
        string healthId UK
        string identityId UK
        string piiDekId
        enum status
    }

    Wallet {
        uuid id PK
        uuid userId FK
        string identityId
        string address
        string addressLower
        enum type
        enum status
        boolean isPrimary
        int chainId
        uuid keyVaultEntryId UK
        string linkTxHash
        datetime revokedAt
    }

    WalletLinkChallenge {
        uuid id PK
        uuid userId FK
        string address
        string addressLower
        string nonce UK
        string message
        datetime expiresAt
        datetime usedAt
        string ip
    }

    WalletRecoveryRequest {
        uuid id PK
        string identityId
        string newAddress
        string newAddressLower
        uuid requestedBy FK
        enum status
        datetime executeAfter
        string txHash
    }

    KeyVaultEntry {
        uuid id PK
        enum type
        uuid patientId FK
        string wrappedKey
        int kekVersion
        enum status
    }

    ClinicalRecord {
        uuid id PK
        uuid patientId FK
        uuid facilityId FK
        uuid authorId FK
        string dekId FK
        int version
        string prevHash
        string contentHash
        string txHash
        enum anchorStatus
        string anchoredByIdentityId
        string signerAddress
    }

    AccessLog {
        int seq PK
        uuid actorId FK
        uuid patientId FK
        uuid recordId FK
        string action
        int scope
        string outcome
        string signerAddress
        uuid merkleBatchId FK
    }

    AuditBatch {
        uuid id PK
        string merkleRoot
        int fromSeq
        int toSeq
        int eventCount
        string txHash
        enum status
    }
```

## Multi-Wallet Constraints (Partial Unique Indexes)

Applied via raw SQL in the Prisma migration (`apps/api/prisma/migrations/`):

1. `wallets_address_lower_non_revoked_uidx`:

   ```sql
   CREATE UNIQUE INDEX "wallets_address_lower_non_revoked_uidx"
   ON "wallets" ("addressLower")
   WHERE "status" <> 'REVOKED';
   ```

   Ensures an EVM address can belong to at most one active/pending wallet (and thus at most one identity) at a time, while preserving `REVOKED` wallet rows for immutable audit history.

2. `wallets_identity_primary_active_uidx`:
   ```sql
   CREATE UNIQUE INDEX "wallets_identity_primary_active_uidx"
   ON "wallets" ("identityId")
   WHERE "isPrimary" = true AND "status" = 'ACTIVE' AND "identityId" IS NOT NULL;
   ```
   Ensures at most one `ACTIVE` primary wallet exists per `identityId`.
