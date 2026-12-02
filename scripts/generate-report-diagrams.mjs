#!/usr/bin/env node
/**
 * Writes all 22 VitaLedger report Mermaid diagrams (.mmd) into docs/report-assets/diagrams/
 * and generates docs/report-assets/DIAGRAMS_INDEX.md.
 */
import fs from 'node:fs';
import path from 'node:path';

const OUT_DIR = path.resolve(process.cwd(), 'docs/report-assets/diagrams');
fs.mkdirSync(OUT_DIR, { recursive: true });

const DIAGRAMS = [
  {
    id: '01-system-architecture',
    title: 'System Architecture Diagram',
    mmd: `flowchart TB
  subgraph Clients["Client Layer (Zero-Wallet-Friction Web SPA)"]
    Web["React 18 + Vite + Tailwind + shadcn/ui\\nRole Portals (Patient, Clinical, Admin, Auditor, Explorer)"]
    ExtWallet["Optional External Wallet (MetaMask / EIP-1193)\\nGated by VITE_FEATURE_EXTERNAL_WALLETS=false"]
  end

  subgraph ApiLayer["Application & API Layer (Node.js 20 + Express + TypeScript)"]
    Gateway["REST API (/api/v1, /fhir, /public) + Socket.IO Realtime"]
    Auth["Auth & RBAC Middleware\\nArgon2id + JWT + Rotating Refresh + TOTP MFA"]
    RecordSvc["RecordService\\nZod FHIR Schemas + Canonical Hash + AES-256-GCM"]
    WalletSvc["WalletService & Key Vault\\nManagedSigner + SIWE + EIP-712 Verification"]
    ConsentSvc["Consent & Break-Glass Engine"]
    AuditSvc["Audit Service & OpenZeppelin Merkle Batcher"]
    ChainWorker["ChainJob Worker & Event Reconciler\\n(Gasless Relayer Mutex)"]
  end

  subgraph DataLayer["Off-Chain Encrypted Storage (PHI Boundary)"]
    DB[("Supabase PostgreSQL (Prisma ORM)\\nEncrypted PII, Encrypted ClinicalRecords,\\nWrapped DEKs/Wallet Keys, ConsentCache, AccessLogs")]
    ObjStore[("Encrypted Document Storage\\nAES-256-GCM Blobs")]
  end

  subgraph ChainLayer["On-Chain Trust Anchor (EVM — Zero PHI)"]
    IR["IdentityRegistry\\n(identityId -> N Wallets, 48h Recovery)"]
    PR["ProviderRegistry\\n(Licence Hash & Verification)"]
    PatR["PatientRegistry\\n(identityId & Delegates)"]
    RR["RecordRegistry\\n(contentHash, version, prevHash)"]
    CM["ConsentManager\\n(EIP-712 Consent & Break-Glass)"]
    AA["AccessAudit\\n(Merkle AuditBatch Roots)"]
  end

  Web -->|HTTPS + JWT/Cookie| Gateway
  ExtWallet -.->|Optional EIP-712 / SIWE| Web
  Gateway --> Auth
  Auth --> RecordSvc
  Auth --> WalletSvc
  Auth --> ConsentSvc
  Auth --> AuditSvc
  RecordSvc --> DB
  RecordSvc --> ObjStore
  WalletSvc --> DB
  ConsentSvc --> DB
  AuditSvc --> DB
  RecordSvc --> ChainWorker
  WalletSvc --> ChainWorker
  ConsentSvc --> ChainWorker
  AuditSvc --> ChainWorker
  ChainWorker -->|JSON-RPC + Relayer Gas| IR
  ChainWorker --> PR
  ChainWorker --> PatR
  ChainWorker --> RR
  ChainWorker --> CM
  ChainWorker --> AA`,
  },
  {
    id: '02-deployment',
    title: 'Deployment Architecture Diagram',
    mmd: `flowchart LR
  subgraph Edge["Client & CDN Edge"]
    Browser["User Browsers (Desktop & Mobile)"]
    CDN["Static SPA Host\\n(Vercel / Netlify / Nginx Docker)"]
  end

  subgraph Compute["Backend Compute Tier"]
    API["VitaLedger API Container\\n(Render / Railway / Fly.io / Docker)\\nExpress + Socket.IO + Cron Workers"]
    Relayer["Funded Relayer Signer\\n(ENV RELAYER_PRIVATE_KEY)"]
  end

  subgraph ManagedData["Managed Cloud Data (Supabase)"]
    SupaDB[("Supabase PostgreSQL\\nPgBouncer Pooler :6543\\nDirect Migrations :5432")]
    SupaStore[("Supabase Storage Bucket\\n(Encrypted Documents)")]
  end

  subgraph Blockchain["EVM Blockchain Network"]
    RPC["Hardhat Local Node (:8545)\\nor Public Testnet (Sepolia / Polygon Amoy)"]
    Contracts["6 VitaLedger Smart Contracts"]
  end

  Browser -->|HTTPS| CDN
  Browser -->|HTTPS / WSS| API
  API --> Relayer
  API -->|TLS SQL| SupaDB
  API -->|HTTPS| SupaStore
  Relayer -->|JSON-RPC| RPC
  RPC --> Contracts`,
  },
  {
    id: '03-use-case-by-role',
    title: 'Use-Case Diagram by Role',
    mmd: `flowchart LR
  Patient(["Patient"])
  Doctor(["Doctor"])
  Nurse(["Nurse"])
  FrontDesk(["Front Desk"])
  Lab(["Lab Scientist"])
  Pharm(["Pharmacist"])
  FacAdmin(["Facility Admin"])
  Auditor(["Auditor"])
  SuperAdmin(["Super Admin"])
  Public(["Public Verifier"])

  Patient --> UC1["View Health Timeline & Encrypted Records"]
  Patient --> UC2["Grant / Revoke On-Chain Consent & Share Links"]
  Patient --> UC3["Manage Wallets, Emergency Card & FHIR Export"]
  Patient --> UC4["Request NDPA/GDPR Crypto-Shredding"]

  Doctor --> UC5["Search Patients, Request Consent & Break-Glass"]
  Doctor --> UC6["Author SOAP Encounters, Rx & Lab Orders"]

  Nurse --> UC7["Triage Vitals, NEWS2 Score & Immunizations"]
  FrontDesk --> UC8["Register Patients, Queue & Assisted Consent OTP"]
  Lab --> UC9["Process Lab Worklist, Dual-Verify & Publish Results"]
  Pharm --> UC10["Interaction Checks, Dispense & Stock Control"]

  FacAdmin --> UC11["Manage Staff, Licences, Erasure & Wallet Recovery"]
  Auditor --> UC12["Verify Merkle Proofs, Tamper Alerts & Break-Glass Queue"]
  SuperAdmin --> UC13["Manage Facilities, Feature Flags, Relayer & Chain Explorer"]
  Public --> UC14["Verify Record Hash / Certificate / Emergency QR (Zero PHI)"]`,
  },
  {
    id: '04-erd',
    title: 'Entity-Relationship Diagram (Including Multi-Wallet & Recovery)',
    mmd: `erDiagram
  Facility ||--o{ Department : has
  Facility ||--o{ User : employs
  Facility ||--o{ Practitioner : hosts
  Facility ||--o{ ClinicalRecord : originates
  User ||--o| Patient : owns_profile
  User ||--o| Practitioner : holds_licence
  User ||--o{ Wallet : owns
  User ||--o{ WalletLinkChallenge : initiates
  User ||--o{ WalletRecoveryRequest : requests
  User ||--o{ WalletAnomaly : flagged_for
  Patient ||--o{ KeyVaultEntry : owns_dek
  KeyVaultEntry ||--o| Wallet : wraps_key
  KeyVaultEntry ||--o{ ClinicalRecord : encrypts
  Patient ||--o{ ClinicalRecord : subject_of
  Patient ||--o{ ConsentCache : grants
  Patient ||--o{ ConsentRequest : receives
  Patient ||--o{ BreakGlassEvent : subject_of
  Patient ||--o{ Appointment : schedules
  Patient ||--o{ LabOrder : tested_in
  Patient ||--o{ Dispense : receives
  Patient ||--o{ AccessLog : audited_in
  AuditBatch ||--o{ AccessLog : batches_merkle
  ClinicalRecord ||--o{ TamperAlert : verified_by

  Wallet {
    uuid id PK
    uuid userId FK
    string identityId
    string address
    string addressLower
    enum type
    enum status
    boolean isPrimary
    uuid keyVaultEntryId FK
    string linkTxHash
  }
  WalletLinkChallenge {
    uuid id PK
    uuid userId FK
    string address
    string nonce UK
    string message
    datetime expiresAt
    datetime usedAt
  }
  WalletRecoveryRequest {
    uuid id PK
    string identityId
    string newAddress
    uuid requestedBy FK
    uuid approvedById FK
    enum status
    datetime executeAfter
    string txHash
  }
  ClinicalRecord {
    uuid id PK
    string chainRecordId
    int version
    uuid patientId FK
    string recordType
    int scope
    text ciphertext
    string contentHash
    string prevHash
    enum anchorStatus
    string txHash
  }`,
  },
  {
    id: '05-class-diagram',
    title: 'Core Domain & Signer Class Diagram',
    mmd: `classDiagram
  class WalletSigner {
    <<interface>>
    +type: MANAGED | EXTERNAL
    +getAddress() Promise~string~
    +signTypedData(domain, types, value) Promise~string~
    +signMessage(message) Promise~string~
  }
  class ManagedSigner {
    -walletId: string
    +signTypedData(domain, types, value) Promise~string~
    +verifyStepUpMfa() Promise~void~
  }
  class InjectedSigner {
    -provider: Eip1193Provider
    +connect() Promise~string~
    +ensureChain(chainId) Promise~void~
    +signTypedData(domain, types, value) Promise~string~
  }
  class RecordService {
    +createClinicalRecord(params) Promise~ClinicalRecord~
    +amendClinicalRecord(id, payload, reason) Promise~ClinicalRecord~
    +verifyClinicalRecordIntegrity(id) Promise~IntegrityResult~
    +runIntegrityScan(limit) Promise~ScanSummary~
  }
  class ConsentService {
    +prepareConsentEip712Payload(params) Promise~TypedData~
    +grantPatientConsent(params) Promise~ConsentCache~
    +revokeConsent(patientId, granteeId) Promise~void~
  }
  class ChainService {
    +enqueueJob(type, payload, key) Promise~ChainJob~
    +processPendingJobs(batchSize) Promise~number~
    +reconcileEvents(fromBlock) Promise~ReconcileResult~
    +getStatus() Promise~ChainStatusSnapshot~
  }
  class AuditService {
    +buildAndAnchorAuditBatch() Promise~AuditBatch~
    +getMerkleProofForAccessLog(seq) Promise~MerkleProof~
    +invokeBreakGlass(params) Promise~BreakGlassEvent~
  }

  WalletSigner <|.. ManagedSigner
  WalletSigner <|.. InjectedSigner
  RecordService --> ChainService
  ConsentService --> ChainService
  ConsentService --> ManagedSigner
  AuditService --> ChainService`,
  },
  {
    id: '06-seq-register',
    title: 'Sequence Diagram: Patient Registration (Identity + Managed Wallet)',
    mmd: `sequenceDiagram
  autonumber
  actor Patient
  participant Web as Web SPA
  participant API as VitaLedger API
  participant Crypto as Crypto & KeyVault
  participant DB as Supabase PostgreSQL
  participant Chain as PatientRegistry & IdentityRegistry

  Patient->>Web: Submit registration form (Name, DOB, Sex, Email, Password)
  Web->>API: POST /api/v1/auth/register
  API->>API: Argon2id hash password & generate Luhn Health ID (VL-XXXXXXXX-C)
  API->>Crypto: Derive identityId = keccak256(healthId || IDENTITY_PEPPER)
  API->>Crypto: Generate 256-bit DEK & wrap with KEK (AES-256-GCM)
  API->>Crypto: Encrypt PII bundle with DEK and zero plaintext buffers
  API->>Crypto: Provision SYSTEM_MANAGED ECDSA wallet & wrap private key with KEK
  API->>DB: Insert User, Patient, KeyVaultEntry (DEK & Wallet), Wallet (ACTIVE)
  API->>Chain: Relayer calls PatientRegistry.registerPatient(identityId, walletAddress)
  Chain->>Chain: IdentityRegistry.createIdentity(identityId, PATIENT, walletAddress)
  Chain-->>API: Transaction confirmed (txHash)
  API-->>Web: 201 Created { healthId, identityId, walletAddress }
  Web-->>Patient: Show Health ID & verification instructions (zero wallet friction)`,
  },
  {
    id: '07-seq-create-anchor-record',
    title: 'Sequence Diagram: Create & Anchor Clinical Record',
    mmd: `sequenceDiagram
  autonumber
  actor Doctor
  participant Web as Clinical Portal
  participant API as RecordService
  participant Crypto as AES-256-GCM + Hash
  participant DB as Supabase PostgreSQL
  participant Worker as ChainJob Relayer
  participant RR as RecordRegistry (EVM)

  Doctor->>Web: Complete SOAP Encounter / VitalSigns & click Sign & Anchor
  Web->>API: POST /api/v1/records { patientId, recordType, payload }
  API->>API: Verify active Practitioner + Consent/Break-Glass + Zod FHIR schema
  API->>Crypto: Fetch and unwrap patient DEK with random 128-bit salt
  API->>Crypto: contentHash = keccak256(canonicalJson(payload) || salt)
  API->>Crypto: Encrypt payload + salt with AES-256-GCM and zero DEK
  API->>DB: Insert ClinicalRecord (ciphertext, iv, authTag, contentHash, PENDING)
  API->>DB: Enqueue ChainJob (RECORD_ANCHOR) + write AccessLog & AnalyticsEvent
  API-->>Web: 201 Created { id, contentHash, anchorStatus: PENDING }
  Worker->>RR: anchorRecord(recordId, patientIdentityId, recordTypeHash, contentHash, prevHash, version, storageRefHash, authorIdentityId)
  RR-->>Worker: Event RecordAnchored + txHash
  Worker->>DB: Update ClinicalRecord (anchorStatus: ANCHORED, txHash)
  Worker-->>Web: Socket.IO chain:event -> UI ChainBadge turns green Verified`,
  },
  {
    id: '08-seq-consent-managed',
    title: 'Sequence Diagram: Consent Grant (System-Managed Wallet)',
    mmd: `sequenceDiagram
  autonumber
  actor Patient
  participant Web as Patient Portal
  participant API as ConsentService
  participant Vault as ManagedSigner + KeyVault
  participant CM as ConsentManager (EVM)
  participant DB as Supabase PostgreSQL

  Patient->>Web: Choose Practitioner/Facility, Scopes, Expiry & confirm MFA OTP
  Web->>API: POST /api/v1/auth/mfa/verify { code }
  API-->>Web: Step-up MFA recorded on session (5 min TTL)
  Web->>API: POST /api/v1/consents { granteeIdentityId, scopeMask, purpose, signingMode: MANAGED }
  API->>CM: Read current nonces(patientIdentityId)
  API->>Vault: Unwrap patient SYSTEM_MANAGED private key into memory
  Vault->>Vault: Sign EIP-712 GrantConsent typed data and zero private key buffer
  Vault-->>API: { signature, signerAddress }
  API->>CM: Relayer submits grantConsentWithSig(..., signerAddress, signature)
  CM->>CM: Verify ECDSA signature & IdentityRegistry.isWalletOf(patientIdentityId, signerAddress)
  CM-->>API: ConsentGranted event (txHash)
  API->>DB: Upsert ConsentCache (txHash, grantedBySigner) + record AccessLog
  API-->>Web: 201 Created { consent, txHash }`,
  },
  {
    id: '09-seq-consent-external',
    title: 'Sequence Diagram: Consent Grant (External Wallet EIP-712)',
    mmd: `sequenceDiagram
  autonumber
  actor Patient
  participant Web as Patient Portal
  participant Ext as External Wallet (MetaMask / Hardhat)
  participant API as ConsentService
  participant CM as ConsentManager (EVM)
  participant DB as Supabase PostgreSQL

  Patient->>Web: Select linked External Wallet in Consent Grant Wizard
  Web->>API: POST /api/v1/consents/prepare-eip712 { granteeIdentityId, scopeMask, purpose }
  API->>CM: Fetch nonces(patientIdentityId)
  API-->>Web: { domain, types: GrantConsent, value { ..., nonce, deadline } }
  Web->>Ext: eth_signTypedData_v4(domain, types, value)
  Patient->>Ext: Approve EIP-712 signature (0 gas required)
  Ext-->>Web: signature (65 bytes)
  Web->>API: POST /api/v1/consents { ..., signingMode: EXTERNAL, signature, signerAddress, deadline }
  API->>API: Verify EIP-712 recovery & ACTIVE wallet ownership + anomaly check
  API->>CM: Relayer submits grantConsentWithSig(..., signerAddress, signature)
  CM->>CM: Verify isWalletOf(patientIdentityId, signerAddress) & increment nonce
  CM-->>API: ConsentGranted (txHash)
  API->>DB: Upsert ConsentCache + AccessLog
  API-->>Web: 201 Created { consent, txHash }`,
  },
  {
    id: '10-seq-link-external-wallet',
    title: 'Sequence Diagram: Link External Wallet (SIWE + EIP-712)',
    mmd: `sequenceDiagram
  autonumber
  actor User as Patient / Practitioner
  participant Web as Wallets UI (Flag ON)
  participant Ext as External Wallet
  participant API as WalletService
  participant DB as Supabase PostgreSQL
  participant IR as IdentityRegistry (EVM)

  User->>Web: Click "Link External Wallet" & pass Step-up MFA
  Web->>Ext: eth_requestAccounts -> address
  Web->>API: POST /api/v1/wallets/link/challenge { address, chainId }
  API->>API: Verify FEATURE_EXTERNAL_WALLETS=true, max 5 wallets, address unused
  API->>DB: Create single-use WalletLinkChallenge (nonce, 10m TTL)
  API-->>Web: { challengeId, siweMessage, eip712: LinkWallet }
  Web->>Ext: personal_sign(siweMessage) & eth_signTypedData_v4(LinkWallet)
  Ext-->>Web: { siweSignature, eip712Signature }
  Web->>API: POST /api/v1/wallets/link/verify { challengeId, address, siweSignature, eip712Signature, deadline }
  API->>API: Verify SIWE address match, nonce unused, EIP-712 recovery
  API->>IR: Relayer submits linkWalletByRelayer(identityId, address, deadline, eip712Signature)
  IR->>IR: Verify signature & add address to identityId wallet set
  IR-->>API: WalletLinked event (txHash)
  API->>DB: Insert Wallet (type: EXTERNAL, status: ACTIVE, linkTxHash) + AccessLog
  API-->>Web: 201 Created { wallet }`,
  },
  {
    id: '11-seq-read-with-consent',
    title: 'Sequence Diagram: Clinical Read with Consent Enforcement',
    mmd: `sequenceDiagram
  autonumber
  actor Doctor
  participant Web as Doctor Chart UI
  participant API as RecordService
  participant CM as ConsentManager / ConsentCache
  participant Crypto as CryptoService
  participant DB as Supabase PostgreSQL

  Doctor->>Web: Open Patient Chart (e.g., Vitals & Medications)
  Web->>API: GET /api/v1/records/patient/:patientId
  API->>API: Check active BreakGlassEvent OR ConsentCache (practitioner/facility identityId)
  API->>CM: Confirm active consent & allowed scopeMask (graceful cache fallback if RPC slow)
  API->>DB: Fetch ClinicalRecords where (record.scope & allowedMask) != 0
  API->>Crypto: Unwrap patient DEK, decrypt permitted payloads, and zero DEK
  API->>DB: Insert AccessLog (actorId, patientId, action: RECORD_READ, outcome: ALLOWED)
  API-->>Web: 200 OK { records, accessContext: { mode: CONSENT, scopes } }
  Web-->>Doctor: Render decrypted chart with green AccessBanner & ChainBadges`,
  },
  {
    id: '12-seq-break-glass',
    title: 'Sequence Diagram: Emergency Break-Glass Access',
    mmd: `sequenceDiagram
  autonumber
  actor Doctor
  participant Web as Doctor Portal
  participant API as AuditService
  participant CM as ConsentManager (EVM)
  participant DB as Supabase PostgreSQL
  participant Notify as Notifications & Email

  Doctor->>Web: Click "Break-Glass" on non-consented emergency patient
  Web->>Doctor: Show warning modal (reason category, justification >= 15 chars, MFA re-auth)
  Doctor->>Web: Submit justification + MFA OTP
  Web->>API: POST /api/v1/auth/mfa/verify & POST /api/v1/break-glass
  API->>API: Verify active Practitioner + recent MFA + justification length
  API->>CM: Doctor Managed Wallet calls emergencyAccess(patientIdentityId, justificationHash)
  CM-->>API: EmergencyAccessLogged event (txHash)
  API->>DB: Create BreakGlassEvent (expiresAt: +24h, reviewStatus: PENDING_REVIEW)
  API->>DB: Write AccessLog (action: BREAK_GLASS_INVOKED, outcome: EMERGENCY)
  API->>Notify: Alert Patient (In-App + Email) & flag all Auditors
  API-->>Web: 201 Created { breakGlassEvent, txHash }
  Web-->>Doctor: Unlock chart with persistent RED Emergency AccessBanner`,
  },
  {
    id: '13-seq-integrity-verification',
    title: 'Sequence Diagram: Integrity Verification & Tamper Detection',
    mmd: `sequenceDiagram
  autonumber
  actor Verifier as Patient / Doctor / Auditor / Nightly Job
  participant API as RecordService.verifyClinicalRecordIntegrity
  participant DB as Supabase PostgreSQL
  participant Crypto as AES-256-GCM + Keccak-256
  participant RR as RecordRegistry (EVM)

  Verifier->>API: GET /api/v1/records/:id/verify (or nightly runIntegrityScan)
  API->>DB: Load ClinicalRecord (ciphertext, iv, authTag, contentHash, chainRecordId, version)
  API->>Crypto: Attempt AES-256-GCM decryption using patient DEK
  alt GCM AuthTag Fails (Ciphertext Mutated in DB)
    Crypto-->>API: Decryption / authentication error
    API->>DB: Insert CRITICAL TamperAlert & notify Auditors
    API-->>Verifier: { status: TAMPERED, details: GCM_AUTH_FAILED }
  else Decryption Succeeds
    Crypto-->>API: { payload, salt }
    API->>Crypto: recomputedHash = keccak256(canonicalJson(payload) || salt)
    API->>RR: verifyRecord(chainRecordId, version, recomputedHash)
    alt On-Chain Hash Matches
      RR-->>API: true
      API-->>Verifier: { status: VERIFIED, onChainMatch: true, txHash }
    else On-Chain Hash Mismatch
      RR-->>API: false
      API->>DB: Insert CRITICAL TamperAlert & notify Auditors
      API-->>Verifier: { status: TAMPERED, onChainMatch: false }
    end
  end`,
  },
  {
    id: '14-activity-clinical-journey',
    title: 'Activity Diagram: End-to-End Clinical Workflow',
    mmd: `flowchart TD
  Start([Patient Arrives at Facility]) --> CheckReg{Registered in VitaLedger?}
  CheckReg -- No --> Reg["Front Desk Registers Patient\\n(Health ID + Identity + Managed Wallet)"]
  CheckReg -- Yes --> CheckIn["Front Desk Checks In & Assigns Queue Ticket"]
  Reg --> CheckIn
  CheckIn --> ConsentCheck{Active Consent for Facility/Doctor?}
  ConsentCheck -- No --> ReqConsent["Front Desk Assisted OTP or Patient App Consent Grant\\n(Signed on ConsentManager)"]
  ConsentCheck -- Yes --> Triage
  ReqConsent --> Triage["Nurse Records VitalSigns & NEWS2 Score\\n(Encrypted & Anchored)"]
  Triage --> Consult["Doctor Reviews Chart & Authors SOAP Encounter"]
  Consult --> OrderSplit{Orders Needed?}
  OrderSplit -- Lab --> LabFlow["Lab Scientist Collects Sample -> Dual-Verify -> Publish Observation"]
  OrderSplit -- Rx --> PharmFlow["Pharmacist Checks Drug Interactions -> Dispenses & Deducts Stock"]
  OrderSplit -- None --> Discharge
  LabFlow --> Discharge["Discharge / Follow-up Scheduled\\nAll Actions Logged & Merkle-Batched"]
  PharmFlow --> Discharge
  Discharge --> End([Patient Views Timeline & Integrity Proofs])`,
  },
  {
    id: '15-dfd-level-0',
    title: 'Data Flow Diagram — Level 0 (Context)',
    mmd: `flowchart LR
  Patient["Patient"] -->|Registration, Consents, MFA, Erasure Requests| VL(("0.0\\nVitaLedger\\nHybrid EHR"))
  VL -->|Encrypted Records, Timeline, Proofs, FHIR Export| Patient
  Clinicians["Clinical Staff\\n(Doctor, Nurse, Lab, Pharmacy, Front Desk)"] -->|Encounters, Vitals, Lab Results, Rx, Break-Glass| VL
  VL -->|Permitted Clinical Charts, Alerts, Queues| Clinicians
  AdminAudit["Facility Admin, Auditor & Super Admin"] -->|Staff Approvals, Recovery Reviews, Audit Queries| VL
  VL -->|Anonymised k>=5 Analytics, Tamper Alerts, Merkle Proofs| AdminAudit
  Public["Public Verifier"] -->|Hash / Certificate Code / Emergency Token| VL
  VL -->|Boolean Authenticity & Minimal Emergency Summary| Public
  VL <-->|Zero-PHI Hashes, Consents, Identity Proofs| Chain["EVM Smart Contracts"]`,
  },
  {
    id: '16-dfd-level-1',
    title: 'Data Flow Diagram — Level 1 (Zero-PHI On-Chain Boundary)',
    mmd: `flowchart TB
  subgraph External["External Entities"]
    P["Patient"]
    C["Clinician"]
    A["Auditor / Admin"]
  end

  subgraph Core["VitaLedger Processes"]
    P1(("1.0\\nIdentity &\\nAuth"))
    P2(("2.0\\nConsent &\\nWallet Mgmt"))
    P3(("3.0\\nClinical Record\\nEncryption"))
    P4(("4.0\\nAudit &\\nMerkle Batch"))
    P5(("5.0\\nIntegrity &\\nAnalytics"))
  end

  subgraph OffChain["Off-Chain Encrypted Stores (PHI Permitted)"]
    D1[("D1: Users, Wallets & KeyVault")]
    D2[("D2: Encrypted ClinicalRecords & Blobs")]
    D3[("D3: AccessLogs & AnalyticsEvents")]
  end

  subgraph OnChain["On-Chain Ledger (STRICT ZERO PHI)"]
    D4[("D4: EVM Smart Contracts\\nbytes32 identityId, contentHash, merkleRoot")]
  end

  P & C & A --> P1
  P1 <--> D1
  P --> P2
  P2 <--> D1
  P2 -->|identityId + EIP-712 sig| D4
  C --> P3
  P3 -->|AES-256-GCM ciphertext| D2
  P3 -->|contentHash only| D4
  P2 & P3 --> P4
  P4 --> D3
  P4 -->|merkleRoot only| D4
  P5 <--> D2
  P5 <--> D3
  P5 <-->|verifyRecord| D4
  P5 -->|Zero-PHI alerts & k>=5 stats| A`,
  },
  {
    id: '17-smart-contract-interactions',
    title: 'Smart-Contract Interaction Diagram',
    mmd: `flowchart TB
  Relayer["VitaLedger Relayer / Registrar\\n(Pays Gas, Holds RELAYER_ROLE)"]

  subgraph Contracts["VitaLedger EVM Contract Suite (Solidity 0.8.24)"]
    IR["IdentityRegistry\\n- createIdentity(id, kind, wallet)\\n- linkWalletByRelayer(id, w, sig)\\n- unlinkWalletByRelayer(...)\\n- startRecovery / executeRecovery (48h)\\n- isWalletOf(id, addr)"]
    PR["ProviderRegistry\\n- registerProvider(id, licenceHash, role, facId)\\n- verifyProvider / suspendProvider"]
    PatR["PatientRegistry\\n- registerPatient(id, initialWallet)\\n- addDelegate / revokeDelegate"]
    RR["RecordRegistry\\n- anchorRecord(recId, patId, type, hash, prev, v, ref, authId)\\n- verifyRecord(recId, v, hash)"]
    CM["ConsentManager\\n- grantConsentWithSig(patId, granteeId, mask, exp, purpose, sig)\\n- revokeConsent(patId, granteeId)\\n- checkConsent(patId, granteeId, scope)\\n- emergencyAccess(patId, justificationHash)"]
    AA["AccessAudit\\n- anchorAuditBatch(merkleRoot, fromSeq, toSeq, count)\\n- verifyLogInclusion(batchId, leaf, proof)"]
  end

  Relayer --> IR
  Relayer --> PR
  Relayer --> PatR
  Relayer --> RR
  Relayer --> CM
  Relayer --> AA

  PatR -->|createIdentity| IR
  CM -->|isWalletOf| IR
  CM -->|isDelegateOf| PatR
  RR -->|isVerifiedProvider| PR
  RR -->|isRegisteredPatient| PatR`,
  },
  {
    id: '18-identity-wallet-model',
    title: 'Identity-Centric Multi-Wallet Model Diagram',
    mmd: `flowchart LR
  subgraph OffChain["Off-Chain Identity Binding"]
    User["User Account\\n(Email + Argon2id + TOTP MFA)"]
    HealthId["Health ID (VL-XXXXXXXX-C)\\nor Regulator Licence"]
    Pepper["IDENTITY_PEPPER (Secret)"]
  end

  Identity(("bytes32 identityId\\nkeccak256(ID || Pepper)"))

  subgraph Wallets["Multiple Wallets Under One identityId (Max 5 Active)"]
    W1["Wallet 1: SYSTEM_MANAGED\\n(Primary, Auto-Provisioned,\\nWrapped in KeyVault)"]
    W2["Wallet 2: EXTERNAL\\n(MetaMask / Hardhat,\\nLinked via SIWE + EIP-712)"]
    W3["Wallet 3: HARDWARE / BACKUP\\n(Optional Future Recovery)"]
  end

  subgraph OnChainData["All On-Chain State Keyed by identityId"]
    Records["RecordRegistry[patientIdentityId]"]
    Consents["ConsentManager[patientIdentityId][granteeIdentityId]"]
    Delegates["PatientRegistry[patientIdentityId].delegates"]
  end

  User --> HealthId
  HealthId --> Identity
  Pepper --> Identity
  Identity --> W1
  Identity --> W2
  Identity --> W3
  Identity --> Records
  Identity --> Consents
  Identity --> Delegates`,
  },
  {
    id: '19-state-consent',
    title: 'State Diagram: Consent Lifecycle',
    mmd: `stateDiagram-v2
  [*] --> REQUESTED : Clinician creates ConsentRequest
  REQUESTED --> REJECTED : Patient denies request
  REQUESTED --> EXPIRED : Request TTL elapsed
  REQUESTED --> ACTIVE : Patient approves (Managed or External EIP-712 sig)
  [*] --> ACTIVE : Patient directly grants consent (or Assisted OTP)
  ACTIVE --> EXPIRED : block.timestamp >= expiresAt
  ACTIVE --> REVOKED : Patient revokes on ConsentManager
  REVOKED --> ACTIVE : Patient grants fresh consent
  EXPIRED --> ACTIVE : Patient renews consent`,
  },
  {
    id: '20-state-record-anchoring',
    title: 'State Diagram: Clinical Record Anchoring & Integrity',
    mmd: `stateDiagram-v2
  [*] --> PENDING : RecordService encrypts (AES-256-GCM) & saves DB row
  PENDING --> SUBMITTED : ChainJob worker submits anchorRecord tx
  SUBMITTED --> ANCHORED : Tx mined & RecordAnchored confirmed
  SUBMITTED --> FAILED : RPC / gas failure (exponential backoff retries)
  FAILED --> SUBMITTED : Retry worker re-attempts (up to 5x)
  ANCHORED --> VERIFIED : Recomputed hash matches RecordRegistry
  ANCHORED --> TAMPERED : GCM auth fail or on-chain hash mismatch (TamperAlert)
  VERIFIED --> AMENDED : New version v+1 created linking prevHash
  VERIFIED --> SHREDDED : Approved NDPA/GDPR Crypto-Shred destroys DEK`,
  },
  {
    id: '21-state-lab-order',
    title: 'State Diagram: Laboratory Order Workflow',
    mmd: `stateDiagram-v2
  [*] --> ORDERED : Doctor creates LabOrder (LOINC code)
  ORDERED --> CANCELLED : Cancelled prior to collection
  ORDERED --> SAMPLE_COLLECTED : Specimen barcode logged
  SAMPLE_COLLECTED --> IN_PROGRESS : Lab Scientist begins analysis
  IN_PROGRESS --> VERIFIED : Second Lab Scientist dual-verifies critical/abnormal result
  IN_PROGRESS --> COMPLETED : Routine result entered, encrypted & anchored
  VERIFIED --> COMPLETED : Critical result published + urgent clinician alert
  COMPLETED --> [*]`,
  },
  {
    id: '22-state-wallet-and-recovery',
    title: 'State Diagram: Wallet Status & 48-Hour Recovery Cooling-Off',
    mmd: `stateDiagram-v2
  state "Wallet Status" as WS {
    [*] --> PENDING : Challenge issued / provisioning
    PENDING --> ACTIVE : SIWE + EIP-712 verified & linked on-chain
    ACTIVE --> REVOKED : Owner unlinks wallet (requires >= 1 remaining active wallet)
  }

  state "Wallet Recovery Request" as WR {
    [*] --> REC_PENDING : User initiates recovery with new wallet address
    REC_PENDING --> REC_REJECTED : Facility Admin rejects identity check
    REC_PENDING --> REC_APPROVED : Admin approves & calls startRecovery (48h timelock)
    REC_APPROVED --> REC_CANCELLED : Legitimate owner cancels during 48h cooling-off
    REC_APPROVED --> REC_EXECUTED : 48h elapsed -> Recovery cron executes executeRecovery()
  }`,
  },
];

for (const d of DIAGRAMS) {
  fs.writeFileSync(path.join(OUT_DIR, `${d.id}.mmd`), d.mmd.trim() + '\n', 'utf8');
}

const indexLines = [
  '# VitaLedger Report Diagrams Index',
  '',
  'Every diagram below is available in both Mermaid source (`.mmd`) and exported vector graphic (`.svg`) format inside `docs/report-assets/diagrams/`.',
  '',
  '| # | Diagram | Mermaid Source | Exported SVG |',
  '| --- | --- | --- | --- |',
  ...DIAGRAMS.map(
    (d, i) =>
      `| ${String(i + 1).padStart(2, '0')} | ${d.title} | [\`${d.id}.mmd\`](./diagrams/${d.id}.mmd) | [\`${d.id}.svg\`](./diagrams/${d.id}.svg) |`,
  ),
  '',
];

fs.writeFileSync(
  path.resolve(process.cwd(), 'docs/report-assets/DIAGRAMS_INDEX.md'),
  indexLines.join('\n'),
  'utf8',
);

console.log(`Wrote ${DIAGRAMS.length} Mermaid (.mmd) diagrams and DIAGRAMS_INDEX.md`);
