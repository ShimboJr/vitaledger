# VitaLedger — Final Report Screenshots Checklist

Capture these screenshots at **1440×900 (Desktop)** and **390×844 (Mobile)** in both Light and Dark mode (at least 1 dark-mode showcase) before assembling the thesis / project report.

## Public & Authentication
- [ ] **01. Landing Page** (`/`) — Hero, trust architecture strip, academic disclaimer, theme & Pidgin language switch
- [ ] **02. Login & MFA Challenge** (`/login`) — Email/password + TOTP/Test-mode OTP step
- [ ] **03. Public Verification Portal** (`/verify`) — Verified record hash result showing timestamp & facility with zero PHI
- [ ] **04. How Blockchain Protects Your Records** (`/how-it-works`) — Interactive tamper simulator showing green vs red hash states

## Patient Portal (`patient01@demo.vitaledger.org`)
- [ ] **05. Patient Dashboard** (`/patient/dashboard`) — Health summary (O+, AA, Penicillin allergy), vitals trend chart, pending consent request card, security checklist
- [ ] **06. Health Timeline & Records** (`/patient/timeline` & `/patient/records`) — Multi-year records with green `Verified on-chain` badges & FHIR R4 export button
- [ ] **07. Record Detail & Integrity States** — (a) Green `Verified` state, (b) Red `TAMPERED` state after `pnpm demo:tamper`, (c) Restored green state after `pnpm demo:tamper:undo`
- [ ] **08. Consent Management** (`/patient/consent`) — Active, expired, revoked consents + Grant Consent Wizard (show both default flag OFF and optional flag ON views)
- [ ] **09. Multi-Wallet Management** (`/patient/wallets`) — Primary `SYSTEM_MANAGED` wallet + linked External Hardhat #5 wallet under the same `identityId`
- [ ] **10. Access Log & Merkle Proof Modal** (`/patient/access-log`) — Chronological access feed + verified Merkle proof modal
- [ ] **11. Emergency QR Card & Privacy / Crypto-Shredding** (`/patient/emergency-card` & `/patient/privacy`)

## Clinical Portals
- [ ] **12. Doctor Dashboard & Patient Search** (`doctor.luth@demo.vitaledger.org`) — Queue, critical potassium lab alert, search results showing `Allowed` vs `Request access / Break-glass` chips
- [ ] **13. Doctor Patient Chart** — Persistent `AccessBanner`, sticky `ALLERGY ALERT: Penicillin` strip, 3-year BP vitals trend chart, SOAP encounter form
- [ ] **14. Emergency Break-Glass Modal & Red Banner** — Break-glass justification modal + unlocked chart with red emergency `AccessBanner`
- [ ] **15. Nurse Triage & NEWS2 Calculator** (`nurse.luth@demo.vitaledger.org`) — Live BMI and NEWS2 Early-Warning Score badge
- [ ] **16. Front Desk Queue & Assisted Consent OTP** (`frontdesk.luth@demo.vitaledger.org`)
- [ ] **17. Lab Scientist Worklist & Dual Verification** (`lab1.luth@demo.vitaledger.org`) — Critical value warning + `TxProgress` anchor stepper
- [ ] **18. Pharmacist Dispensing & Drug Interaction Alert** (`pharmacist.luth@demo.vitaledger.org`) — Low stock (`Hydroxyurea`) & soon-expiring (`Paracetamol`) alerts

## Admin, Auditor, Platform & Explorer (Zero-PHI)
- [ ] **19. Facility Admin Portal** (`admin.luth@demo.vitaledger.org`) — Zero-clinical-content banner, `k >= 5` analytics charts, staff licence table, Wallet Recovery approval queue (48h cooling-off)
- [ ] **20. Auditor Compliance Portal** (`auditor@demo.vitaledger.org`) — Tamper alert raised by `demo:tamper`, Break-Glass review queue, Wallet Anomalies, Merkle batch verifier
- [ ] **21. Super Admin & Internal Blockchain Explorer** (`superadmin@demo.vitaledger.org` -> `/explorer`) — Relayer balance, contract addresses, live anchored hashes (zero patient identity), audit batches

## Mobile Responsive Proof (390×844)
- [ ] **22. Patient Dashboard (Mobile)** — Compact drawer navigation, single-column stat tiles, readable cards
- [ ] **23. Doctor Patient Chart (Mobile)** — Responsive tabs & sticky allergy strip without horizontal overflow

