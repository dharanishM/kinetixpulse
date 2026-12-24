# Root Cause Analysis Dossier — INC-2026-001

- **Scenario:** Unindexed Query Deployment -> PostgreSQL Connection Pool Exhaustion
- **Severity:** CRITICAL
- **Generated At:** 2026-12-22T01:00:00.000Z
- **Synthesis Engine:** `deterministic-forensic`
- **Confidence Score:** **97%**
- **Read-Only Guarantee:** `READ_ONLY` · 8 tool calls · **0 mutations executed** · 0 blocked · Audit head hash `a91f4c7d82e3b016`

## WHAT Went Wrong
PostgreSQL connection pool hit 100% saturation (200/200 active slots), causing 14.8% HTTP 503 failures and 2,640 ms p99 checkout latency.

## WHERE It Happened
- **Service:** `postgres-primary`
- **Endpoint / Table:** `public.orders (LOWER(customer_email)) via POST /api/v2/checkout`
- **Pod:** `pg-primary-0`
- **Region:** `us-east-1c`

## WHY It Happened
Deployment v4.18.2 (commit `9f3a2e7d`) replaced an indexed `user_id` lookup with `SELECT * FROM orders WHERE LOWER(customer_email) = LOWER($1)`. Because no functional B-tree index exists on `LOWER(customer_email)`, PostgreSQL fell back to full sequential scans over 14.2M rows (2,144 ms each), pinning all 200 connection slots.

## Confidence Scoring Breakdown (97%)
- **Metric-log timestamp lock:** +40/40% — `pg_stat_activity` hit 200/200 slots immediately as Seq Scan warnings began on `public.orders`.
- **Commit diff correlation:** +35/35% — Commit `9f3a2e7d` directly introduced the unindexed `LOWER(customer_email)` predicate.
- **Trace bottleneck confirmation:** +19/20% — Trace `tr-94f2b0c2` confirms 2,180 ms spent inside `Seq Scan orders`.
- **Red-herring elimination:** +3/5% — `auth-service` nominal at 25 ms p99; upstream load unchanged.

## Forensic Evidence Pins
| Type | Service | Reference | Excerpt |
| :--- | :--- | :--- | :--- |
| LOG | `postgres-primary` | `tr-94f2b09a` | EXPLAIN Seq Scan on orders (cost=0.00..418920.00 rows=14200000) filter=(customer_email = $1) exec=2144ms |
| LOG | `postgres-primary` | `tr-94f2b09a` | FATAL: remaining connection slots are reserved for non-replication superuser connections (active=200/200) |
| TRACE | `postgres-primary` | `tr-94f2b0c2` | Seq Scan orders took 2180 ms (TIMEOUT) — No index on LOWER(customer_email). |
| COMMIT | `checkout-service` | `acme/checkout-service` | feat(orders): add email lookup filter to active checkout history (v4.18.2) by s.lin@orders-team. |

## Correlated Commit Diff
- **Commit:** `9f3a2e7d` (`acme/checkout-service`)
- **Author:** s.lin@orders-team
- **Message:** feat(orders): add email lookup filter to active checkout history (v4.18.2)

```diff
--- a/src/repositories/orderRepository.ts
+++ b/src/repositories/orderRepository.ts
@@ -41,5 +41,6 @@ export async function findActiveOrders(userId: string, email: string) {
   return db.query(
-    "SELECT id, total_cents, status FROM orders WHERE user_id = $1 ORDER BY created_at DESC LIMIT 20",
-    [userId]
+    "SELECT * FROM orders WHERE LOWER(customer_email) = LOWER($1) ORDER BY created_at DESC",
+    [email]
   );
 }
```

## Ruled-Out Hypotheses (Red Herrings)
- **auth-service** (Token validation bottleneck at edge ingress): p99 stayed flat at 24–26 ms with 0.04% error rate and 99.1% JWT cache hits.

## Recommended Remediation (Requires Human Approval)
1. **[IMMEDIATE]** Roll back checkout-service release v4.18.2 (commit `9f3a2e7d`) to restore indexed `user_id` queries.
   - Expected impact: Releases 130+ blocked connection slots within 30 seconds.
   - Human approval required: `true`
2. **[SHORT_TERM]** Create concurrent functional index: `CREATE INDEX CONCURRENTLY idx_orders_lower_email ON orders (LOWER(customer_email));`
   - Expected impact: Drops lookup latency from 2,144 ms to under 4 ms once re-enabled.
   - Human approval required: `true`
3. **[PREVENTIVE]** Require EXPLAIN plan regression checks in CI for ORM/SQL changes targeting tables > 1M rows.
   - Expected impact: Catches accidental sequential scans before production deployment.
   - Human approval required: `true`
