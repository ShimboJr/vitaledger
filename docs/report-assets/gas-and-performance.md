# VitaLedger — Smart-Contract Gas & API Performance Results

## 1. Smart-Contract Gas Benchmarks

Measured via `hardhat-gas-reporter` (Solidity `0.8.28`, optimizer enabled, `runs: 200`, block gas limit `60,000,000`). Full raw output is preserved in [`gas-report.txt`](./gas-report.txt).

### 1.1 Contract Deployment Costs

| Contract | Deployment Gas | % of 60M Block Limit |
| --- | ---: | ---: |
| `IdentityRegistry` | 2,531,913 | 4.2% |
| `ConsentManager` | 1,715,385 | 2.9% |
| `RecordRegistry` | 968,618 | 1.6% |
| `ProviderRegistry` | 834,519 | 1.4% |
| `PatientRegistry` | 825,589 | 1.4% |
| `AccessAudit` | 774,310 | 1.3% |
| **Total 6-Contract Suite Deployment** | **7,650,334** | **12.8%** |

### 1.2 Method Execution Gas Costs

| Contract | Method | Min Gas | Avg Gas | Max Gas | Purpose |
| --- | --- | ---: | ---: | ---: | --- |
| `PatientRegistry` | `registerPatient` | 175,084 | 175,084 | 175,084 | Creates patient `identityId` + initial managed wallet |
| `ProviderRegistry` | `registerProvider` | 163,469 | 163,469 | 163,469 | Registers practitioner licence hash & facility binding |
| `ProviderRegistry` | `verifyProvider` | 38,428 | 38,428 | 38,428 | Activates verified practitioner |
| `IdentityRegistry` | `linkWalletByRelayer` | 119,704 | 132,243 | 137,869 | Gasless multi-wallet linking via EIP-712 |
| `IdentityRegistry` | `unlinkWalletByRelayer` | 59,056 | 59,056 | 59,056 | Gasless wallet revocation |
| `IdentityRegistry` | `setPrimaryWallet` | 36,743 | 36,743 | 36,743 | Rotates primary signing wallet |
| `IdentityRegistry` | `startRecovery` | 100,562 | 100,562 | 100,562 | Starts 48-hour wallet recovery timelock |
| `IdentityRegistry` | `executeRecovery` | 103,654 | 109,331 | 113,115 | Finalises recovery after 48-hour cooling-off |
| `RecordRegistry` | `anchorRecord` | 256,066 | 266,600 | 270,694 | Anchors clinical record hash, version & `prevHash` |
| `ConsentManager` | `grantConsentWithSig` | 160,046 | 160,052 | 160,058 | Gasless EIP-712 consent grant (Managed or External) |
| `ConsentManager` | `revokeConsent` | 71,397 | 71,402 | 71,405 | Immediate on-chain consent revocation |
| `ConsentManager` | `emergencyAccess` | 63,481 | 63,481 | 63,481 | Logs 24-hour break-glass override on-chain |
| `AccessAudit` | `anchorAuditBatch` | 175,387 | 198,156 | 207,269 | Anchors 1 Merkle root covering up to 500 `AccessLog` rows |

### 1.3 Merkle Batching Gas Savings Analysis

Anchoring a single access log directly (`AccessAudit.logAccess`) costs **33,573 gas**. Batching `N = 500` audit events into a single OpenZeppelin `StandardMerkleTree` root (`anchorAuditBatch`) costs **198,156 gas** total (**~396 gas per access event**):

$$\text{Gas Reduction} = \left(1 - \frac{198{,}156}{500 \times 33{,}573}\right) \times 100\% = 98.82\%$$

---

## 2. API Load & Latency Performance

Live load-test results produced by `pnpm load:test` (`scripts/load-test.mjs`) against the running VitaLedger API backed by remote Supabase PostgreSQL and local Hardhat EVM are recorded in [`load-test-results.md`](./load-test-results.md).

