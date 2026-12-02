# VitaLedger: Session Header

**Save as:** `docs/prompts/SESSION_HEADER.md`
**How to use:** Paste this block at the top of EVERY new agent session, then paste the task prompt (01 to 09) right below it.

---

Read docs/00_MASTER_CONTEXT.md and docs/PROGRESS.md completely before doing anything. Then execute the task below in full.

Method: plan briefly, implement in small verified steps, run it, test it, fix it. Do not skip items. If something is ambiguous, choose the most standard professional option, record it in docs/DECISIONS.md, and continue. Do not build things outside this task's scope. Never leave placeholder buttons, fake data in the UI, or TODO stubs for in-scope features.

Remember the identity-centric wallet model: everything on-chain and in the database is keyed by identityId, and an identity can hold multiple wallets.

At the end: update docs/PROGRESS.md, then print a checklist of every item as DONE or NOT DONE with the reason.
