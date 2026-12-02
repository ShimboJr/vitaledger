export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'VitaLedger API',
    version: '0.1.0',
    description:
      'Identity-centric Blockchain Electronic Health Record (EHR) API with envelope encryption, multi-wallet support, consent management, break-glass override, and Merkle audit anchoring.',
  },
  servers: [{ url: 'http://localhost:4000', description: 'Local Development API' }],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      },
    },
    schemas: {
      ErrorResponse: {
        type: 'object',
        properties: {
          error: {
            type: 'object',
            properties: {
              code: { type: 'string' },
              message: { type: 'string' },
              details: {},
              requestId: { type: 'string' },
            },
          },
        },
      },
    },
  },
  security: [{ bearerAuth: [] }],
  tags: [
    { name: 'Health', description: 'Service liveness and readiness checks' },
    { name: 'Auth', description: 'Registration, login, MFA, rotating sessions, staff invites' },
    { name: 'Wallets', description: 'Identity-centric multi-wallet management & recovery' },
    { name: 'Patients', description: 'Patient registry, Health ID, delegates & crypto-shredding' },
    { name: 'Records', description: 'Encrypted clinical records, amendments & chain verification' },
    { name: 'Consents', description: 'Consent grants, requests, revocation & assisted OTP' },
    { name: 'Audit', description: 'Access logs, Merkle inclusion proofs, anomalies & break-glass' },
    { name: 'Encounters', description: 'SOAP encounters (draft -> signed -> amend) & clinical lookups' },
    { name: 'Pharmacy', description: 'Drug search, allergy/interaction safety checks, dispense & stock' },
    { name: 'Lab', description: 'Lab orders, specimen tracking, dual-scientist verify & publish' },
    { name: 'Documents', description: 'Encrypted imaging/document upload, download & preview' },
    { name: 'Scheduling', description: 'Appointment slots, booking, reminders & walk-in triage queue' },
    { name: 'Certificates', description: 'Medical certificates & anonymous public verification' },
    { name: 'ShareLinks', description: 'Expiring, scope-limited patient share links' },
    { name: 'Notifications', description: 'In-app, realtime Socket.IO, email & SMS notifications' },
    { name: 'Erasure', description: 'Patient erasure / restriction requests & admin review' },
    { name: 'FHIR & Interop', description: 'Consent-gated FHIR R4 read, Bundle/PDF export & import' },
    { name: 'Reports', description: 'k>=5 anonymised facility & platform analytics' },
    { name: 'Admin & Explorer', description: 'Facilities, regulator verify, contract pause & chain explorer' },
  ],
  paths: {
    '/health': {
      get: {
        tags: ['Health'],
        security: [],
        summary: 'Liveness probe and feature flag status',
        responses: { '200': { description: 'Healthy' } },
      },
    },
    '/ready': {
      get: {
        tags: ['Health'],
        security: [],
        summary: 'Readiness probe checking PostgreSQL and EVM chain + relayer balance',
        responses: {
          '200': { description: 'Database connected (chain ready or degraded)' },
          '503': { description: 'Database unavailable' },
        },
      },
    },
    '/api/v1/auth/register': {
      post: {
        tags: ['Auth'],
        security: [],
        summary: 'Patient self-registration with Health ID, managed wallet & email verification',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['email', 'password', 'firstName', 'lastName', 'dob', 'sex'],
                properties: {
                  email: { type: 'string', format: 'email' },
                  password: { type: 'string' },
                  firstName: { type: 'string' },
                  lastName: { type: 'string' },
                  dob: { type: 'string', format: 'date-time' },
                  sex: { type: 'string', enum: ['MALE', 'FEMALE', 'OTHER', 'UNKNOWN'] },
                  phone: { type: 'string' },
                  address: { type: 'string' },
                  bloodGroup: { type: 'string' },
                  genotype: { type: 'string' },
                },
              },
            },
          },
        },
        responses: { '201': { description: 'Patient registered; verification email sent' } },
      },
    },
    '/api/v1/auth/verify-email': {
      post: {
        tags: ['Auth'],
        security: [],
        summary: 'Verify patient email token and activate account',
        responses: { '200': { description: 'Email verified' } },
      },
    },
    '/api/v1/auth/staff/invite': {
      post: {
        tags: ['Auth'],
        summary: 'Invite clinical or facility staff (FACILITY_ADMIN / SUPER_ADMIN)',
        responses: { '201': { description: 'Staff invite sent' } },
      },
    },
    '/api/v1/auth/staff/accept-invite': {
      post: {
        tags: ['Auth'],
        security: [],
        summary: 'Accept staff invite, set password, and provision identity + managed wallet',
        responses: { '201': { description: 'Staff account activated' } },
      },
    },
    '/api/v1/auth/login': {
      post: {
        tags: ['Auth'],
        security: [],
        summary: 'Login with Argon2id; issues access JWT and httpOnly rotating refresh cookie',
        responses: { '200': { description: 'Authenticated or MFA challenge issued' } },
      },
    },
    '/api/v1/auth/login/mfa': {
      post: {
        tags: ['Auth'],
        security: [],
        summary: 'Complete MFA login challenge',
        responses: { '200': { description: 'Authenticated' } },
      },
    },
    '/api/v1/auth/refresh': {
      post: {
        tags: ['Auth'],
        security: [],
        summary: 'Rotate refresh token cookie with reuse detection',
        responses: { '200': { description: 'New access JWT issued' } },
      },
    },
    '/api/v1/auth/logout': {
      post: {
        tags: ['Auth'],
        summary: 'Revoke current session and clear refresh cookie',
        responses: { '200': { description: 'Logged out' } },
      },
    },
    '/api/v1/auth/logout-all': {
      post: {
        tags: ['Auth'],
        summary: 'Revoke all sessions for current user',
        responses: { '200': { description: 'All sessions revoked' } },
      },
    },
    '/api/v1/auth/forgot-password': {
      post: {
        tags: ['Auth'],
        security: [],
        summary: 'Request password reset token',
        responses: { '200': { description: 'Reset instructions dispatched if email exists' } },
      },
    },
    '/api/v1/auth/reset-password': {
      post: {
        tags: ['Auth'],
        security: [],
        summary: 'Reset password using token and revoke all existing sessions',
        responses: { '200': { description: 'Password reset' } },
      },
    },
    '/api/v1/auth/mfa/setup': {
      post: {
        tags: ['Auth'],
        summary: 'Generate TOTP secret and QR code data URL',
        responses: { '200': { description: 'TOTP setup payload' } },
      },
    },
    '/api/v1/auth/mfa/enable': {
      post: {
        tags: ['Auth'],
        summary: 'Verify TOTP code, enable MFA, and generate backup recovery codes',
        responses: { '200': { description: 'MFA enabled' } },
      },
    },
    '/api/v1/auth/mfa/verify': {
      post: {
        tags: ['Auth'],
        summary: 'Verify TOTP, backup code, or email OTP to refresh recent-MFA window',
        responses: { '200': { description: 'MFA step-up verified' } },
      },
    },
    '/api/v1/auth/mfa/email-otp': {
      post: {
        tags: ['Auth'],
        summary: 'Send fallback 6-digit email OTP for MFA step-up',
        responses: { '200': { description: 'OTP sent' } },
      },
    },
    '/api/v1/auth/sessions': {
      get: {
        tags: ['Auth'],
        summary: 'List active and historical sessions',
        responses: { '200': { description: 'Sessions list' } },
      },
    },
    '/api/v1/auth/sessions/{id}': {
      delete: {
        tags: ['Auth'],
        summary: 'Revoke a specific session',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Session revoked' } },
      },
    },
    '/api/v1/auth/login-history': {
      get: {
        tags: ['Auth'],
        summary: 'Get recent login attempts for current user',
        responses: { '200': { description: 'Login history' } },
      },
    },
    '/api/v1/wallets': {
      get: {
        tags: ['Wallets'],
        summary: 'List all wallets owned by the authenticated user (never exposes keys)',
        responses: { '200': { description: 'Wallet list' } },
      },
    },
    '/api/v1/wallets/activity': {
      get: {
        tags: ['Wallets'],
        summary: 'List wallet audit activity for the authenticated user',
        responses: { '200': { description: 'Wallet activity logs' } },
      },
    },
    '/api/v1/wallets/link/challenge': {
      post: {
        tags: ['Wallets'],
        summary:
          'Create SIWE + EIP-712 LinkWallet challenge (requires FEATURE_EXTERNAL_WALLETS=true & recent MFA)',
        responses: {
          '200': { description: 'Challenge generated' },
          '404': { description: 'External wallets feature disabled' },
        },
      },
    },
    '/api/v1/wallets/link/verify': {
      post: {
        tags: ['Wallets'],
        summary: 'Verify SIWE & EIP-712 signatures and link external wallet on-chain',
        responses: {
          '201': { description: 'External wallet linked' },
          '404': { description: 'External wallets feature disabled' },
        },
      },
    },
    '/api/v1/wallets/{id}': {
      patch: {
        tags: ['Wallets'],
        summary: 'Update wallet label',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Wallet updated' } },
      },
      delete: {
        tags: ['Wallets'],
        summary: 'Unlink wallet (recent MFA required; cannot unlink last wallet)',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Wallet unlinked' } },
      },
    },
    '/api/v1/wallets/{id}/primary': {
      post: {
        tags: ['Wallets'],
        summary: 'Set an active wallet as primary (recent MFA required)',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Primary wallet updated' } },
      },
    },
    '/api/v1/wallets/recovery/request': {
      post: {
        tags: ['Wallets'],
        summary: 'Request lost-wallet recovery to a new address',
        responses: { '201': { description: 'Recovery request queued for admin approval' } },
      },
    },
    '/api/v1/wallets/recovery/{id}/approve': {
      post: {
        tags: ['Wallets'],
        summary:
          'Approve recovery and start 48h on-chain cooling-off window (FACILITY_ADMIN/SUPER_ADMIN)',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Recovery started' } },
      },
    },
    '/api/v1/wallets/recovery/{id}/cancel': {
      post: {
        tags: ['Wallets'],
        summary: 'Cancel pending/approved recovery using any active wallet',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Recovery cancelled' } },
      },
    },
    '/api/v1/patients': {
      post: {
        tags: ['Patients'],
        summary: 'Front-desk patient registration (generates Health ID, identityId, DEK)',
        responses: { '201': { description: 'Patient created' } },
      },
    },
    '/api/v1/patients/me': {
      get: {
        tags: ['Patients'],
        summary: 'Get authenticated patient own profile with decrypted PII',
        responses: { '200': { description: 'Patient profile' } },
      },
    },
    '/api/v1/patients/{patientId}': {
      get: {
        tags: ['Patients'],
        summary: 'Read patient demographics (requires DEMOGRAPHICS consent; admin roles blocked)',
        parameters: [{ name: 'patientId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Patient profile' } },
      },
    },
    '/api/v1/patients/{patientId}/delegates': {
      post: {
        tags: ['Patients'],
        summary: 'Appoint a guardian/proxy delegate identity with expiry',
        parameters: [{ name: 'patientId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '201': { description: 'Delegate appointed' } },
      },
    },
    '/api/v1/patients/{patientId}/delegates/{delegateId}': {
      delete: {
        tags: ['Patients'],
        summary: 'Revoke a patient delegate',
        parameters: [
          { name: 'patientId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'delegateId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'Delegate revoked' } },
      },
    },
    '/api/v1/patients/{patientId}/erasure': {
      post: {
        tags: ['Patients'],
        summary: 'Crypto-shred patient DEK (recent MFA required)',
        parameters: [{ name: 'patientId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Patient DEK shredded' } },
      },
    },
    '/api/v1/records': {
      post: {
        tags: ['Records'],
        summary: 'Create encrypted clinical record and anchor hash on-chain (clinicians only)',
        responses: { '201': { description: 'Record created' } },
      },
    },
    '/api/v1/records/{recordId}/amend': {
      post: {
        tags: ['Records'],
        summary: 'Amend clinical record (reason required, version+1, prevHash linked)',
        parameters: [{ name: 'recordId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '201': { description: 'Amendment created' } },
      },
    },
    '/api/v1/records/patient/{patientId}': {
      get: {
        tags: ['Records'],
        summary: 'List consent-filtered clinical records for a patient',
        parameters: [{ name: 'patientId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Record metadata list' } },
      },
    },
    '/api/v1/records/{recordId}': {
      get: {
        tags: ['Records'],
        summary: 'Read decrypted clinical record (consent & scope verified)',
        parameters: [{ name: 'recordId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Decrypted record' } },
      },
    },
    '/api/v1/records/{recordId}/history': {
      get: {
        tags: ['Records'],
        summary: 'Get full hash-chained version history for a clinical record',
        parameters: [{ name: 'recordId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Version history' } },
      },
    },
    '/api/v1/records/{recordId}/verify': {
      get: {
        tags: ['Records'],
        summary: 'Verify clinical record integrity against on-chain RecordRegistry',
        parameters: [{ name: 'recordId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'VERIFIED | TAMPERED | PENDING | NOT_ANCHORED' } },
      },
    },
    '/api/v1/consents/prepare-eip712': {
      post: {
        tags: ['Consents'],
        summary: 'Prepare EIP-712 GrantConsent typed data for external wallet signing',
        responses: { '200': { description: 'Typed data payload' } },
      },
    },
    '/api/v1/consents': {
      post: {
        tags: ['Consents'],
        summary: 'Grant consent (managed wallet with recent MFA, or external EIP-712 signature)',
        responses: { '201': { description: 'Consent granted' } },
      },
    },
    '/api/v1/consents/mine': {
      get: {
        tags: ['Consents'],
        summary: 'List consents granted by or to current user',
        responses: { '200': { description: 'Consents list' } },
      },
    },
    '/api/v1/consents/patient/{patientId}': {
      get: {
        tags: ['Consents'],
        summary: 'List consents for a specific patient',
        parameters: [{ name: 'patientId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Consents list' } },
      },
    },
    '/api/v1/consents/{id}/revoke': {
      post: {
        tags: ['Consents'],
        summary: 'Revoke an active consent',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Consent revoked' } },
      },
    },
    '/api/v1/consents/requests': {
      post: {
        tags: ['Consents'],
        summary: 'Practitioner requests consent from a patient',
        responses: { '201': { description: 'Consent request created' } },
      },
    },
    '/api/v1/consents/requests/{id}/respond': {
      post: {
        tags: ['Consents'],
        summary: 'Patient approves or denies a consent request (recent MFA required)',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Consent request updated' } },
      },
    },
    '/api/v1/consents/assisted/initiate': {
      post: {
        tags: ['Consents'],
        summary: 'Front-desk initiates assisted consent by sending OTP to patient',
        responses: { '201': { description: 'OTP sent' } },
      },
    },
    '/api/v1/consents/assisted/confirm': {
      post: {
        tags: ['Consents'],
        summary: 'Front-desk confirms OTP to grant facility TREATMENT consent',
        responses: { '201': { description: 'Facility consent granted' } },
      },
    },
    '/api/v1/audit/my-access': {
      get: {
        tags: ['Audit'],
        summary: 'Patient view: who accessed my data',
        responses: { '200': { description: 'Access log entries' } },
      },
    },
    '/api/v1/audit/logs': {
      get: {
        tags: ['Audit'],
        summary: 'Auditor query of all access logs',
        responses: { '200': { description: 'Access log entries' } },
      },
    },
    '/api/v1/audit/batches': {
      post: {
        tags: ['Audit'],
        summary: 'Build Merkle root batch of unbatched access logs and anchor on-chain (AUDITOR)',
        responses: { '201': { description: 'AuditBatch anchored' } },
      },
    },
    '/api/v1/audit/logs/{seq}/proof': {
      get: {
        tags: ['Audit'],
        summary: 'Generate and verify Merkle inclusion proof for an AccessLog entry',
        parameters: [{ name: 'seq', in: 'path', required: true, schema: { type: 'integer' } }],
        responses: { '200': { description: 'Merkle proof' } },
      },
    },
    '/api/v1/audit/anomalies': {
      get: {
        tags: ['Audit'],
        summary: 'List flagged wallet security anomalies (AUDITOR)',
        responses: { '200': { description: 'Anomalies list' } },
      },
    },
    '/api/v1/audit/anomalies/{id}/acknowledge': {
      post: {
        tags: ['Audit'],
        summary: 'Acknowledge a flagged wallet anomaly (AUDITOR)',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Anomaly acknowledged' } },
      },
    },
    '/api/v1/break-glass': {
      post: {
        tags: ['Audit'],
        summary: 'Invoke 24-hour emergency break-glass override (clinicians + recent MFA)',
        responses: { '201': { description: 'Break-glass window active' } },
      },
    },
    '/api/v1/break-glass/{id}/review': {
      post: {
        tags: ['Audit'],
        summary: 'Auditor review of a break-glass event',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Break-glass reviewed' } },
      },
    },
    '/api/v1/audit/anomalies/scan': {
      get: {
        tags: ['Audit'],
        summary: 'Run auditor anomaly rules (excessive reads, off-hours, repeated denials, wallet anomalies)',
        responses: { '200': { description: 'Anomaly scan findings' } },
      },
    },
    '/api/v1/audit/tamper-alerts': {
      get: {
        tags: ['Audit'],
        summary: 'List integrity TamperAlerts (AUDITOR)',
        responses: { '200': { description: 'Tamper alerts' } },
      },
    },
    '/api/v1/audit/break-glass': {
      get: {
        tags: ['Audit'],
        summary: 'List break-glass events for auditor review',
        responses: { '200': { description: 'Break-glass events' } },
      },
    },
    '/api/v1/patients/search': {
      get: {
        tags: ['Patients'],
        summary: 'Consent-aware patient search by name, Health ID, or phone',
        responses: { '200': { description: 'Search results' } },
      },
    },
    '/api/v1/patients/duplicates/check': {
      post: {
        tags: ['Patients'],
        summary: 'Fuzzy duplicate patient detection (name + DOB + phone)',
        responses: { '200': { description: 'Potential duplicate matches' } },
      },
    },
    '/api/v1/patients/merge-requests': {
      get: { tags: ['Patients'], summary: 'List patient merge requests', responses: { '200': { description: 'Merge requests' } } },
      post: { tags: ['Patients'], summary: 'Submit duplicate patient merge request', responses: { '201': { description: 'Created' } } },
    },
    '/api/v1/patients/merge-requests/{mergeRequestId}/review': {
      post: { tags: ['Patients'], summary: 'Approve or reject patient merge request', responses: { '200': { description: 'Reviewed' } } },
    },
    '/api/v1/patients/{patientId}/demographics': {
      patch: { tags: ['Patients'], summary: 'Versioned patient demographics, insurance & next of kin update', responses: { '200': { description: 'Updated' } } },
    },
    '/api/v1/patients/{patientId}/emergency-profile': {
      put: { tags: ['Patients'], summary: 'Configure emergency QR subset & rotate signed token', responses: { '200': { description: 'Updated' } } },
    },
    '/api/v1/encounters': {
      post: { tags: ['Encounters'], summary: 'Create DRAFT SOAP encounter', responses: { '201': { description: 'Draft created' } } },
    },
    '/api/v1/encounters/{encounterId}': {
      patch: { tags: ['Encounters'], summary: 'Update DRAFT encounter (locked once SIGNED)', responses: { '200': { description: 'Draft updated' } } },
    },
    '/api/v1/encounters/{encounterId}/sign': {
      post: { tags: ['Encounters'], summary: 'Sign & lock encounter with active linked wallet, anchor on-chain', responses: { '200': { description: 'Signed' } } },
    },
    '/api/v1/encounters/{encounterId}/amend': {
      post: { tags: ['Encounters'], summary: 'Amend signed encounter with reason (version+1)', responses: { '201': { description: 'Amended' } } },
    },
    '/api/v1/encounters/{encounterId}/vitals': {
      post: { tags: ['Encounters'], summary: 'Attach vital signs (auto-BMI) to encounter', responses: { '201': { description: 'Attached' } } },
    },
    '/api/v1/encounters/{encounterId}/conditions': {
      post: { tags: ['Encounters'], summary: 'Attach ICD-10 diagnosis to encounter (auto-elevates SENSITIVE)', responses: { '201': { description: 'Attached' } } },
    },
    '/api/v1/encounters/{encounterId}/history': {
      get: { tags: ['Encounters'], summary: 'Get version history with authorIdentityId and signerAddress', responses: { '200': { description: 'History' } } },
    },
    '/api/v1/lookups/icd10': { get: { tags: ['Encounters'], summary: 'Search seeded ICD-10 codes', responses: { '200': { description: 'ICD-10 codes' } } } },
    '/api/v1/lookups/loinc': { get: { tags: ['Encounters'], summary: 'Search seeded LOINC tests', responses: { '200': { description: 'LOINC tests' } } } },
    '/api/v1/lookups/drugs': { get: { tags: ['Encounters'], summary: 'Search seeded Nigerian drug catalog', responses: { '200': { description: 'Drug catalog' } } } },
    '/api/v1/lookups/immunizations': { get: { tags: ['Encounters'], summary: 'List Nigerian NPI immunization schedule', responses: { '200': { description: 'Schedule' } } } },
    '/api/v1/pharmacy/drugs': { get: { tags: ['Pharmacy'], summary: 'Search drugs', responses: { '200': { description: 'Drugs' } } } },
    '/api/v1/pharmacy/safety-check': { post: { tags: ['Pharmacy'], summary: 'Check allergy conflicts & drug-drug interactions', responses: { '200': { description: 'Warnings' } } } },
    '/api/v1/pharmacy/prescriptions': { post: { tags: ['Pharmacy'], summary: 'Create prescription (requires overrideReason on conflict)', responses: { '201': { description: 'Created' } } } },
    '/api/v1/pharmacy/dispenses': { get: { tags: ['Pharmacy'], summary: 'List facility dispense queue', responses: { '200': { description: 'Dispenses' } } } },
    '/api/v1/pharmacy/dispenses/{dispenseId}/process': { post: { tags: ['Pharmacy'], summary: 'Dispense / partial / reject & decrement stock with low-stock alert', responses: { '200': { description: 'Processed' } } } },
    '/api/v1/pharmacy/stock': {
      get: { tags: ['Pharmacy'], summary: 'List facility drug stock', responses: { '200': { description: 'Stock' } } },
      post: { tags: ['Pharmacy'], summary: 'Add or update drug stock batch', responses: { '201': { description: 'Saved' } } },
    },
    '/api/v1/lab/orders': {
      get: { tags: ['Lab'], summary: 'List lab orders', responses: { '200': { description: 'Orders' } } },
      post: { tags: ['Lab'], summary: 'Create LOINC lab order', responses: { '201': { description: 'Created' } } },
    },
    '/api/v1/lab/orders/{orderId}/collect': { post: { tags: ['Lab'], summary: 'Mark specimen collected', responses: { '200': { description: 'Collected' } } } },
    '/api/v1/lab/orders/{orderId}/receive': { post: { tags: ['Lab'], summary: 'Mark specimen received in lab', responses: { '200': { description: 'Received' } } } },
    '/api/v1/lab/orders/{orderId}/result': { post: { tags: ['Lab'], summary: 'Enter result with automatic abnormal/critical flagging', responses: { '200': { description: 'Entered' } } } },
    '/api/v1/lab/orders/{orderId}/verify': { post: { tags: ['Lab'], summary: 'Dual verification by a second lab scientist', responses: { '200': { description: 'Verified' } } } },
    '/api/v1/lab/orders/{orderId}/publish': { post: { tags: ['Lab'], summary: 'Publish lab result (anchors on-chain & notifies doctor/patient + critical alert)', responses: { '200': { description: 'Published' } } } },
    '/api/v1/documents/upload': { post: { tags: ['Documents'], summary: 'Upload encrypted PDF/PNG/JPEG (magic-byte validated) & anchor hash', responses: { '201': { description: 'Uploaded' } } } },
    '/api/v1/documents/{documentId}/download': { get: { tags: ['Documents'], summary: 'Download decrypted document (consent-gated)', responses: { '200': { description: 'Binary file' } } } },
    '/api/v1/documents/{documentId}/preview': { get: { tags: ['Documents'], summary: 'Inline preview of decrypted PDF/PNG/JPEG (consent-gated)', responses: { '200': { description: 'Inline binary' } } } },
    '/api/v1/appointments/slots': { get: { tags: ['Scheduling'], summary: 'Query practitioner available appointment slots', responses: { '200': { description: 'Slots' } } } },
    '/api/v1/appointments': {
      get: { tags: ['Scheduling'], summary: 'List appointments', responses: { '200': { description: 'Appointments' } } },
      post: { tags: ['Scheduling'], summary: 'Book appointment', responses: { '201': { description: 'Booked' } } },
    },
    '/api/v1/appointments/{appointmentId}/reschedule': { patch: { tags: ['Scheduling'], summary: 'Reschedule appointment', responses: { '200': { description: 'Rescheduled' } } } },
    '/api/v1/appointments/{appointmentId}/cancel': { post: { tags: ['Scheduling'], summary: 'Cancel appointment', responses: { '200': { description: 'Cancelled' } } } },
    '/api/v1/queue/check-in': { post: { tags: ['Scheduling'], summary: 'Check in patient to triage-prioritized walk-in queue', responses: { '201': { description: 'Checked in' } } } },
    '/api/v1/queue': { get: { tags: ['Scheduling'], summary: 'List active walk-in queue ordered by triage priority', responses: { '200': { description: 'Queue' } } } },
    '/api/v1/queue/{entryId}/status': { patch: { tags: ['Scheduling'], summary: 'Update walk-in queue entry status', responses: { '200': { description: 'Updated' } } } },
    '/api/v1/certificates': { post: { tags: ['Certificates'], summary: 'Issue anchored medical certificate with verificationCode & QR payload', responses: { '201': { description: 'Issued' } } } },
    '/public/verify/{code}': { get: { tags: ['Certificates'], security: [], summary: 'PUBLIC anonymous certificate verification (anchor status, timestamp, facility only)', responses: { '200': { description: 'Verification result' } } } },
    '/public/verify-hash': { post: { tags: ['Certificates'], security: [], summary: 'PUBLIC anonymous record hash verification', responses: { '200': { description: 'Verification result' } } } },
    '/public/emergency/{token}': { get: { tags: ['Patients'], security: [], summary: 'PUBLIC emergency QR viewer (patient-chosen subset; logged & notifies patient)', responses: { '200': { description: 'Emergency subset' } } } },
    '/public/share/{token}': { get: { tags: ['ShareLinks'], security: [], summary: 'PUBLIC scoped share-link viewer (increments views, logged & notifies patient)', responses: { '200': { description: 'Shared records' } } } },
    '/api/v1/share-links': {
      get: { tags: ['ShareLinks'], summary: 'List patient share links', responses: { '200': { description: 'Share links' } } },
      post: { tags: ['ShareLinks'], summary: 'Create expiring, scope-limited, max-views share link', responses: { '201': { description: 'Created' } } },
    },
    '/api/v1/share-links/{shareLinkId}': { delete: { tags: ['ShareLinks'], summary: 'Revoke share link', responses: { '200': { description: 'Revoked' } } } },
    '/api/v1/notifications': { get: { tags: ['Notifications'], summary: 'List in-app notifications', responses: { '200': { description: 'Notifications' } } } },
    '/api/v1/notifications/{notificationId}/read': { post: { tags: ['Notifications'], summary: 'Mark notification read', responses: { '200': { description: 'Updated' } } } },
    '/api/v1/notifications/read-all': { post: { tags: ['Notifications'], summary: 'Mark all notifications read', responses: { '200': { description: 'Updated' } } } },
    '/api/v1/erasure-requests': {
      get: { tags: ['Erasure'], summary: 'List erasure/restriction requests (no clinical content)', responses: { '200': { description: 'Requests' } } },
      post: { tags: ['Erasure'], summary: 'Patient submits CRYPTO_SHRED or RESTRICT request (recent MFA)', responses: { '201': { description: 'Created' } } },
    },
    '/api/v1/erasure-requests/{requestId}/review': { post: { tags: ['Erasure'], summary: 'Admin approves/rejects erasure or restriction request', responses: { '200': { description: 'Reviewed' } } } },
    '/fhir/Patient/{patientId}': { get: { tags: ['FHIR & Interop'], summary: 'Consent-gated FHIR R4 Patient', responses: { '200': { description: 'FHIR Patient' } } } },
    '/fhir/Observation': { get: { tags: ['FHIR & Interop'], summary: 'Consent-gated FHIR R4 Observation searchset', responses: { '200': { description: 'FHIR Bundle' } } } },
    '/fhir/Condition': { get: { tags: ['FHIR & Interop'], summary: 'Consent-gated FHIR R4 Condition searchset', responses: { '200': { description: 'FHIR Bundle' } } } },
    '/fhir/AllergyIntolerance': { get: { tags: ['FHIR & Interop'], summary: 'Consent-gated FHIR R4 AllergyIntolerance searchset', responses: { '200': { description: 'FHIR Bundle' } } } },
    '/fhir/MedicationRequest': { get: { tags: ['FHIR & Interop'], summary: 'Consent-gated FHIR R4 MedicationRequest searchset', responses: { '200': { description: 'FHIR Bundle' } } } },
    '/fhir/Encounter': { get: { tags: ['FHIR & Interop'], summary: 'Consent-gated FHIR R4 Encounter searchset', responses: { '200': { description: 'FHIR Bundle' } } } },
    '/fhir/Immunization': { get: { tags: ['FHIR & Interop'], summary: 'Consent-gated FHIR R4 Immunization searchset', responses: { '200': { description: 'FHIR Bundle' } } } },
    '/fhir/DiagnosticReport': { get: { tags: ['FHIR & Interop'], summary: 'Consent-gated FHIR R4 DiagnosticReport searchset', responses: { '200': { description: 'FHIR Bundle' } } } },
    '/api/v1/interop/export/fhir/{patientId}': { get: { tags: ['FHIR & Interop'], summary: 'Export full patient record set as FHIR R4 Bundle JSON', responses: { '200': { description: 'FHIR Bundle' } } } },
    '/api/v1/interop/export/pdf/{patientId}': { get: { tags: ['FHIR & Interop'], summary: 'Export human-readable PDF health summary', responses: { '200': { description: 'PDF stream' } } } },
    '/api/v1/interop/import/fhir': { post: { tags: ['FHIR & Interop'], summary: 'Import FHIR R4 Bundle for facility onboarding (encrypted & anchored)', responses: { '201': { description: 'Imported' } } } },
    '/api/v1/reports/analytics': { get: { tags: ['Reports'], summary: 'k>=5 suppressed facility/platform analytics from AnalyticsEvent', responses: { '200': { description: 'Analytics report' } } } },
    '/api/v1/admin/facilities': {
      get: { tags: ['Admin & Explorer'], summary: 'List facilities', responses: { '200': { description: 'Facilities' } } },
      post: { tags: ['Admin & Explorer'], summary: 'Create facility', responses: { '201': { description: 'Created' } } },
    },
    '/api/v1/admin/facilities/{facilityId}/approve': { post: { tags: ['Admin & Explorer'], summary: 'Approve facility & register identityId on-chain', responses: { '200': { description: 'Approved' } } } },
    '/api/v1/admin/facilities/{facilityId}/departments': {
      get: { tags: ['Admin & Explorer'], summary: 'List departments', responses: { '200': { description: 'Departments' } } },
      post: { tags: ['Admin & Explorer'], summary: 'Create department', responses: { '201': { description: 'Created' } } },
    },
    '/api/v1/admin/staff': { get: { tags: ['Admin & Explorer'], summary: 'List staff accounts', responses: { '200': { description: 'Staff' } } } },
    '/api/v1/admin/staff/{userId}/disable': { post: { tags: ['Admin & Explorer'], summary: 'Disable staff account & revoke sessions', responses: { '200': { description: 'Disabled' } } } },
    '/api/v1/admin/practitioners/{practitionerId}/verify': { post: { tags: ['Admin & Explorer'], summary: 'Mock regulator verification & ProviderRegistry registration', responses: { '200': { description: 'Verified' } } } },
    '/api/v1/admin/practitioners/{practitionerId}/suspend': { post: { tags: ['Admin & Explorer'], summary: 'Suspend practitioner in DB & ProviderRegistry', responses: { '200': { description: 'Suspended' } } } },
    '/api/v1/admin/practitioners/{practitionerId}/reactivate': { post: { tags: ['Admin & Explorer'], summary: 'Reactivate practitioner in DB & ProviderRegistry', responses: { '200': { description: 'Reactivated' } } } },
    '/api/v1/admin/wallet-recoveries': { get: { tags: ['Admin & Explorer'], summary: 'List wallet recovery approval queue (no clinical content)', responses: { '200': { description: 'Queue' } } } },
    '/api/v1/admin/contracts': { get: { tags: ['Admin & Explorer'], summary: 'List pause states of all 6 smart contracts', responses: { '200': { description: 'Contract states' } } } },
    '/api/v1/admin/contracts/{contractName}/pause': { post: { tags: ['Admin & Explorer'], summary: 'Pause a smart contract (SUPER_ADMIN)', responses: { '200': { description: 'Paused' } } } },
    '/api/v1/admin/contracts/{contractName}/unpause': { post: { tags: ['Admin & Explorer'], summary: 'Unpause a smart contract (SUPER_ADMIN)', responses: { '200': { description: 'Unpaused' } } } },
    '/api/v1/admin/integrity-scan': { post: { tags: ['Admin & Explorer'], summary: 'Run on-demand integrity scan & generate TamperAlerts', responses: { '200': { description: 'Scan summary' } } } },
    '/api/v1/explorer/blocks': { get: { tags: ['Admin & Explorer'], summary: 'Recent EVM blocks', responses: { '200': { description: 'Blocks' } } } },
    '/api/v1/explorer/tx/{txHash}': { get: { tags: ['Admin & Explorer'], summary: 'Transaction details with decoded VitaLedger events', responses: { '200': { description: 'Transaction' } } } },
    '/api/v1/explorer/events': { get: { tags: ['Admin & Explorer'], summary: 'Recent decoded contract events', responses: { '200': { description: 'Events' } } } },
    '/api/v1/explorer/records': { get: { tags: ['Admin & Explorer'], summary: 'Anchored record hashes & tx metadata (no PHI)', responses: { '200': { description: 'Anchored records' } } } },
    '/api/v1/explorer/audit-batches': { get: { tags: ['Admin & Explorer'], summary: 'Anchored Merkle audit batches', responses: { '200': { description: 'Audit batches' } } } },
    '/api/v1/explorer/identities/{identityId}': { get: { tags: ['Admin & Explorer'], summary: 'Identity lookup showing linked wallets & link events', responses: { '200': { description: 'Identity details' } } } },
  },
} as const;
