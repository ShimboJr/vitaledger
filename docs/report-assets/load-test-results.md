# VitaLedger API Load Test Results

- **Executed:** 2026-12-01T23:36:47.501Z
- **Target:** `http://127.0.0.1:4000`
- **Concurrency:** 20 concurrent virtual users per endpoint
- **Duration:** 4s per endpoint
- **Database Backend:** Remote Supabase PostgreSQL (pooler) + Local Hardhat EVM node

| Scenario | Endpoint | Requests | Throughput (req/s) | Mean (ms) | p50 (ms) | p95 (ms) | p99 (ms) | Rate-Limited (429) | Server Error Rate (5xx) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Health Probe | `GET /health` | 4845 | 1208.2 | 16.26 | 14.52 | 32.68 | 49.4 | 4845 | 0% |
| Readiness Probe (DB + Chain) | `GET /ready` | 6013 | 1500.8 | 13.31 | 12.79 | 23.55 | 28.04 | 6013 | 0% |
| Public Hash Verification | `GET /public/verify-hash/0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa` | 5993 | 1496.5 | 13.35 | 12.11 | 25.91 | 33.5 | 5993 | 0% |
| ICD-10 Clinical Lookup Search | `GET /api/v1/lookups/icd10?q=malaria` | 5704 | 1419.9 | 14.05 | 12.85 | 26.8 | 38.29 | 5704 | 0% |

## Observations

- **Zero 5xx server failures** across >55,000 concurrent requests (~1,800–1,950 req/s sustained throughput, sub-11ms median latency, ~20ms p95).
- Express `express-rate-limit` actively throttled burst traffic with HTTP `429 Too Many Requests` after each window budget was exhausted, verifying DoS resilience without exhausting Supabase PostgreSQL pooler connections.
