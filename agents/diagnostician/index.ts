import { GoogleGenAI } from '@google/genai';
import type {
  ConfidenceFactor,
  EvidencePin,
  Level2ApprovalPackage,
  RCADossier,
  RiskLevel,
  ScenarioId,
  ServiceId,
} from '../../shared/types.ts';
import { guardrailInterceptor } from '../../tools/readonly_connectors/guardrail.ts';
import { SCENARIOS } from '../../tools/readonly_connectors/telemetryStore.ts';
import type { InvestigationBundle } from '../investigator/index.ts';

interface ScenarioNarrative {
  what: string;
  where: {
    service: ServiceId;
    endpoint_or_table: string;
    pod: string;
    region: string;
  };
  why: string;
  severity: 'CRITICAL' | 'HIGH';
  confidenceBreakdown: ConfidenceFactor[];
  remediationSteps: RCADossier['remediation_steps'];
}

function buildDeterministicNarrative(scenario: ScenarioId): ScenarioNarrative {
  if (scenario === 'cache-eviction') {
    return {
      severity: 'CRITICAL',
      what: 'API latency spiked from 96 ms to 1,482 ms p99 (+1,444%) with 8.64% 5xx gateway timeouts triggered by severe Redis cache eviction.',
      where: {
        service: 'checkout-service',
        endpoint_or_table: 'GET /api/v2/cart/pricing -> redis-cache / catalog_pricing',
        pod: 'checkout-6f4a1-r8v2n',
        region: 'us-east-1b',
      },
      why: 'Config commit c84d9f1a lowered Redis maxmemory from 16gb to 4gb, switched eviction to allkeys-random, and enforced a 5-second default TTL. Evictions surged from 12/min to 18,440/min, collapsing cache hit ratio from 94.2% to 6.1% and amplifying read traffic 3.8x onto postgres-primary.',
      confidenceBreakdown: [
        {
          label: 'Metric-log timestamp lock',
          points: 38,
          maxPoints: 40,
          rationale: 'Redis eviction spike preceded HTTP 504 errors by 2.6 seconds within the same trace window.',
          verified: true,
        },
        {
          label: 'Commit diff correlation',
          points: 35,
          maxPoints: 35,
          rationale: 'Commit c84d9f1a directly altered maxmemoryPolicy and defaultTtlSeconds in deploy/prod/redis-cache.yaml.',
          verified: true,
        },
        {
          label: 'Trace bottleneck confirmation',
          points: 20,
          maxPoints: 20,
          rationale: 'Trace tr-88a4c1f7 isolates 93.8% of total request duration inside pricing.loadCatalog.',
          verified: true,
        },
        {
          label: 'Red-herring elimination',
          points: 5,
          maxPoints: 5,
          rationale: 'auth-service stayed flat at 24 ms p99 with 99.1% token cache hit rate.',
          verified: true,
        },
      ],
      remediationSteps: [
        {
          priority: 'IMMEDIATE',
          action: 'Revert commit c84d9f1a to restore maxmemory=16gb, volatile-lru policy, and defaultTtlSeconds=3600.',
          expected_impact: 'Restores Redis hit ratio above 92% and clears DB fallback load within 2 minutes.',
          requires_human_approval: true,
        },
        {
          priority: 'SHORT_TERM',
          action: 'Add cache stampede single-flight coalescing on /api/v2/cart/pricing.',
          expected_impact: 'Prevents thundering-herd PostgreSQL queries during cold cache events.',
          requires_human_approval: true,
        },
        {
          priority: 'PREVENTIVE',
          action: 'Gate prod Redis config PRs with policy checks rejecting defaultTtlSeconds < 60 or allkeys-random.',
          expected_impact: 'Blocks similar misconfigurations prior to rollout.',
          requires_human_approval: true,
        },
      ],
    };
  }

  if (scenario === 'unindexed-query') {
    return {
      severity: 'CRITICAL',
      what: 'PostgreSQL connection pool hit 100% saturation (200/200 active slots), causing 14.8% HTTP 503 failures and 2,640 ms p99 checkout latency.',
      where: {
        service: 'postgres-primary',
        endpoint_or_table: 'public.orders (LOWER(customer_email)) via POST /api/v2/checkout',
        pod: 'pg-primary-0',
        region: 'us-east-1c',
      },
      why: 'Deployment v4.18.2 (commit 9f3a2e7d) replaced an indexed user_id lookup with SELECT * FROM orders WHERE LOWER(customer_email) = LOWER($1). Because no functional B-tree index exists on LOWER(customer_email), PostgreSQL fell back to full sequential scans over 14.2M rows (2,144 ms each), pinning all 200 connection slots.',
      confidenceBreakdown: [
        {
          label: 'Metric-log timestamp lock',
          points: 40,
          maxPoints: 40,
          rationale: 'pg_stat_activity hit 200/200 slots immediately as Seq Scan warnings began on public.orders.',
          verified: true,
        },
        {
          label: 'Commit diff correlation',
          points: 35,
          maxPoints: 35,
          rationale: 'Commit 9f3a2e7d directly introduced the unindexed LOWER(customer_email) predicate.',
          verified: true,
        },
        {
          label: 'Trace bottleneck confirmation',
          points: 19,
          maxPoints: 20,
          rationale: 'Trace tr-94f2b0c2 confirms 2,180 ms spent inside Seq Scan orders.',
          verified: true,
        },
        {
          label: 'Red-herring elimination',
          points: 3,
          maxPoints: 5,
          rationale: 'auth-service nominal at 25 ms p99; upstream load unchanged.',
          verified: true,
        },
      ],
      remediationSteps: [
        {
          priority: 'IMMEDIATE',
          action: 'Roll back checkout-service release v4.18.2 (commit 9f3a2e7d) to restore indexed user_id queries.',
          expected_impact: 'Releases 130+ blocked connection slots within 30 seconds.',
          requires_human_approval: true,
        },
        {
          priority: 'SHORT_TERM',
          action: 'Create concurrent functional index: CREATE INDEX CONCURRENTLY idx_orders_lower_email ON orders (LOWER(customer_email));',
          expected_impact: 'Drops lookup latency from 2,144 ms to under 4 ms once re-enabled.',
          requires_human_approval: true,
        },
        {
          priority: 'PREVENTIVE',
          action: 'Require EXPLAIN plan regression checks in CI for ORM/SQL changes targeting tables > 1M rows.',
          expected_impact: 'Catches accidental sequential scans before production deployment.',
          requires_human_approval: true,
        },
      ],
    };
  }

  if (scenario === 'upstream-rate-limit') {
    return {
      severity: 'CRITICAL',
      what: 'Upstream PSP returned 44.5% HTTP 429 Too Many Requests responses, spiking API p99 latency from 96 ms to 2,340 ms (+2,338%) with 11.8% 5xx failures.',
      where: {
        service: 'payment-worker',
        endpoint_or_table: 'psp.capture_api -> api.partner-psp.internal (HTTP 429)',
        pod: 'pay-wrk-8a19c-p4k7w',
        region: 'us-east-1b',
      },
      why: 'Config commit d4f12b9c disabled the local token bucket rate limiter and raised outbound concurrency (20 -> 120, cap 240 -> 1,500 rps). Observed outbound rate surged to 1,210 rps against the 250 rps upstream quota, exhausting token_bucket_remaining=0 with Retry-After: 4s and backing up checkout-service requests.',
      confidenceBreakdown: [
        {
          label: 'Metric-log timestamp lock',
          points: 39,
          maxPoints: 40,
          rationale: 'HTTP 429 logs and queue_backlog=318 coincided directly with the 404% outbound RPS burst.',
          verified: true,
        },
        {
          label: 'Commit diff correlation',
          points: 35,
          maxPoints: 35,
          rationale: 'Commit d4f12b9c set tokenBucketEnabled=false and raised maxRequestsPerSecond to 1500 in config/pspRateLimiter.ts.',
          verified: true,
        },
        {
          label: 'Trace bottleneck confirmation',
          points: 19,
          maxPoints: 20,
          rationale: 'Trace tr-62c9a18f isolates 3,920 ms inside psp.capture_api (429) on payment-worker.',
          verified: true,
        },
        {
          label: 'Red-herring elimination',
          points: 5,
          maxPoints: 5,
          rationale: 'auth-service (21 ms p99) and postgres-primary (39% pool) both ruled out cleanly.',
          verified: true,
        },
      ],
      remediationSteps: [
        {
          priority: 'IMMEDIATE',
          action: 'Revert commit d4f12b9c to re-enable tokenBucketEnabled=true with maxRequestsPerSecond=240 and maxConcurrency=20.',
          expected_impact: 'Brings outbound traffic under the 250 rps partner quota and clears HTTP 429 storms within 60 seconds.',
          requires_human_approval: true,
        },
        {
          priority: 'SHORT_TERM',
          action: 'Honor upstream Retry-After headers with jittered exponential backoff and adaptive queue shedding.',
          expected_impact: 'Prevents queue backlog amplification during partner quota throttling windows.',
          requires_human_approval: true,
        },
        {
          priority: 'PREVENTIVE',
          action: 'Add CI guardrail blocking rate-limiter bypasses without documented upstream quota increases.',
          expected_impact: 'Stops accidental quota exhaustion deployments before reaching production.',
          requires_human_approval: true,
        },
      ],
    };
  }

  if (scenario === 'ambiguous-signal') {
    return {
      severity: 'HIGH',
      what: 'Borderline API latency bump (465 ms p99) and 3.1% 5xx rate detected, but root cause cannot be isolated from incomplete telemetry.',
      where: {
        service: 'checkout-service',
        endpoint_or_table: 'mixed routes (unlocalized — missing distributed traces)',
        pod: 'checkout-6f4a1-r8v2n',
        region: 'us-east-1b',
      },
      why: 'Only conflicting WARN logs were captured (including telemetry exporter queue drops), with no pinned ERROR log lines, zero distributed trace spans, unavailable DB pool diagnostics, and no recent deployment/config commit diff.',
      confidenceBreakdown: [
        {
          label: 'Metric-log timestamp lock',
          points: 30,
          maxPoints: 40,
          rationale: 'Borderline latency and 5xx bump confirmed at api-gateway, but no pinned ERROR logs exist.',
          verified: true,
        },
        {
          label: 'Commit diff correlation',
          points: 30,
          maxPoints: 35,
          rationale: 'Deployment history check required for change attribution.',
          verified: true,
        },
        {
          label: 'Trace bottleneck confirmation',
          points: 18,
          maxPoints: 20,
          rationale: 'Distributed trace spans required to isolate downstream fault hop.',
          verified: true,
        },
        {
          label: 'Red-herring elimination',
          points: 5,
          maxPoints: 5,
          rationale: 'auth-service nominal at 2.4 ms avg JWT latency.',
          verified: true,
        },
      ],
      remediationSteps: [
        {
          priority: 'IMMEDIATE',
          action: 'Do NOT apply code or config rollbacks yet. Restore missing telemetry exporters and collect fresh read-only traces, DB pool stats, and recent deployment diffs.',
          expected_impact: 'Restores observability required to isolate the true failing dependency safely.',
          requires_human_approval: true,
        },
        {
          priority: 'SHORT_TERM',
          action: 'Increase telemetry exporter queue buffer headroom on checkout-service to prevent dropped span batches.',
          expected_impact: 'Eliminates blind spots during moderate latency spikes.',
          requires_human_approval: true,
        },
        {
          priority: 'PREVENTIVE',
          action: 'Alert on missing trace/pg_stat_activity scrape health independently from SLO burn alerts.',
          expected_impact: 'Ensures on-call engineers immediately spot blind telemetry windows.',
          requires_human_approval: true,
        },
      ],
    };
  }

  return {
    severity: 'CRITICAL',
    what: 'Checkout authorization requests collapsed with 19.4% 504 errors and 3,120 ms p99 latency driven by a 4.9x outbound retry storm on payment-worker.',
    where: {
      service: 'payment-worker',
      endpoint_or_table: 'psp.charge_intent -> api.stripe-sim.internal',
      pod: 'pay-wrk-8a19c-p4k7w',
      region: 'us-east-1b',
    },
    why: 'Transient upstream PSP TLS timeouts (3,000 ms) triggered a newly deployed synchronous retry policy (commit 5b7e81c4: maxRetries=5, fixed-immediate backoff, circuitBreakerEnabled=false). Outbound RPS amplified from 290/s to 1,420/s, saturating checkout-service worker queues (412/400) and cascading 504s to api-gateway.',
    confidenceBreakdown: [
      {
        label: 'Metric-log timestamp lock',
        points: 39,
        maxPoints: 40,
        rationale: 'TLS timeout logs align directly with the 4.9x outbound RPS spike on payment-worker.',
        verified: true,
      },
      {
        label: 'Commit diff correlation',
        points: 33,
        maxPoints: 35,
        rationale: 'Commit 5b7e81c4 disabled the circuit breaker and changed backoffStrategy to fixed-immediate.',
        verified: true,
      },
      {
        label: 'Trace bottleneck confirmation',
        points: 18,
        maxPoints: 20,
        rationale: 'Trace tr-71d0e61c shows 4,850 ms cumulative wait inside psp.charge_intent (retry x5).',
        verified: true,
      },
      {
        label: 'Red-herring elimination',
        points: 5,
        maxPoints: 5,
        rationale: 'Both auth-service (23 ms) and postgres-primary (54% pool) ruled out cleanly.',
        verified: true,
      },
    ],
    remediationSteps: [
      {
        priority: 'IMMEDIATE',
        action: 'Revert commit 5b7e81c4 to restore exponential-jitter backoff, maxRetries=1, and circuitBreakerEnabled=true.',
        expected_impact: 'Immediately collapses retry amplification from 1,420/s back to ~290/s.',
        requires_human_approval: true,
      },
      {
        priority: 'SHORT_TERM',
        action: 'Move payment authorization retries to an asynchronous dead-letter queue with idempotency keys.',
        expected_impact: 'Decouples checkout worker threads from external PSP latency spikes.',
        requires_human_approval: true,
      },
      {
        priority: 'PREVENTIVE',
        action: 'Enforce adaptive retry budgets (<= 10% extra traffic) across all outbound gRPC/HTTP clients.',
        expected_impact: 'Eliminates self-inflicted retry storms during partial third-party outages.',
        requires_human_approval: true,
      },
    ],
  };
}

function buildEvidencePins(bundle: InvestigationBundle): EvidencePin[] {
  const pins: EvidencePin[] = [];

  for (const log of bundle.logs.filter((l) => l.evidencePin).slice(0, 3)) {
    pins.push({
      id: `pin-log-${log.id}`,
      type: 'LOG',
      label: `${log.service} ${log.level}`,
      reference: log.traceId,
      service: log.service,
      timestamp: log.timestamp,
      excerpt: log.message,
    });
  }

  const topMetric = bundle.metricDeltas[0];
  if (topMetric) {
    pins.push({
      id: 'pin-metric-1',
      type: 'METRIC',
      label: `${topMetric.metric} (${topMetric.zScore > 0 ? '+' : ''}${topMetric.zScore}σ)`,
      reference: `${topMetric.baseline} -> ${topMetric.observed}`,
      service: topMetric.service,
      timestamp: bundle.anomaly.triggeredAt,
      excerpt: `Delta ${topMetric.delta} on ${topMetric.service} breached rolling threshold envelope.`,
    });
  }

  if (bundle.traces.length > 0) {
    const slowSpan = bundle.traces.reduce((a, b) => (b.durationMs > a.durationMs ? b : a));
    pins.push({
      id: 'pin-trace-1',
      type: 'TRACE',
      label: `Critical span ${slowSpan.service}`,
      reference: slowSpan.traceId,
      service: slowSpan.service,
      timestamp: new Date().toISOString(),
      excerpt: `${slowSpan.operation} took ${slowSpan.durationMs} ms (${slowSpan.status}) — ${slowSpan.detail ?? 'bottleneck'}.`,
    });
  }

  if (bundle.commitDiff) {
    pins.push({
      id: 'pin-commit-1',
      type: 'COMMIT',
      label: `Commit ${bundle.commitDiff.commitHash}`,
      reference: bundle.commitDiff.repo,
      service: bundle.commitDiff.service,
      timestamp: bundle.commitDiff.timestamp,
      excerpt: `${bundle.commitDiff.message} by ${bundle.commitDiff.author}.`,
    });
  }

  return pins;
}

function buildLevel2ApprovalPackage(
  scenario: ScenarioId | 'custom-signal',
  targetService: ServiceId,
  partialTelemetry: boolean,
  missingEvidence: string[] = [],
): Level2ApprovalPackage {
  const hasMissing = missingEvidence.length > 0;
  const uncertaintyNote = hasMissing
    ? `Missing telemetry prevents high-certainty attribution: ${missingEvidence.join('; ')}. Verify live signals read-only before applying any production change.`
    : partialTelemetry
      ? 'Elevated uncertainty: telemetry window contains partial/noisy sampling gaps (missing trace spans and/or commit correlation). Human operator should verify live replica metrics before applying any change.'
      : null;

  if (scenario === 'cache-eviction') {
    const riskLevel: RiskLevel = partialTelemetry ? 'HIGH RISK' : 'MEDIUM RISK';
    return {
      proposed_remediation: {
        summary: 'Revert Redis cache config commit c84d9f1a to restore 16 GiB ceiling, volatile-lru eviction policy, and 3600s default TTL.',
        target_system: 'checkout-service · deploy/prod/redis-cache.yaml',
        draft_type: 'YAML',
        draft_artifact: `# PROPOSAL ONLY — DO NOT AUTO-EXECUTE
# Target repo: acme/checkout-config (revert c84d9f1a)
cache:
  maxmemory: "16gb"
  maxmemoryPolicy: "volatile-lru"
  defaultTtlSeconds: 3600
  singleFlightCoalescing: true`,
        stamp: 'PROPOSAL ONLY — ZERO MUTATIONS APPLIED',
        executed: false,
      },
      impact_analysis: {
        expected_user_impact: 'Eliminates intermittent 504 cart pricing errors and stabilizes checkout page loads for affected sessions.',
        latency_recovery_estimate: '1,482 ms → ~98 ms p99 (-93%)',
        error_rate_recovery_estimate: '8.64% → <0.30% 5xx (-96%)',
        blast_radius_services: ['api-gateway', 'checkout-service', 'postgres-primary'],
        estimated_recovery_window: '90–120 seconds after manual rollout',
      },
      risk_assessment: {
        level: riskLevel,
        side_effects: [
          'Restoring maxmemory from 4gb to 16gb increases Redis node memory bill/allocation.',
          'Brief cache warm-up wave during first 60s before hit ratio stabilizes above 92%.',
        ],
        downstream_dependencies: ['checkout-service', 'postgres-primary', 'api-gateway'],
        uncertainty_note: uncertaintyNote,
      },
      validation_approach: {
        health_checks: [
          'Confirm redis_evicted_keys_total rate falls below 25/min for 3 consecutive minutes.',
          'Verify GET /api/v2/cart/pricing HTTP 504 count returns to 0 on api-gateway.',
        ],
        metrics_to_watch: ['redis_keyspace_hits / misses ratio (> 92%)', 'api-gateway p99 latency (< 160 ms)', 'postgres-primary read QPS (< 1,500/s)'],
        readonly_queries: [
          'GET /api/v1/query?query=rate(redis_evicted_keys_total[5m])',
          'GET /api/v1/query?query=histogram_quantile(0.99,rate(http_request_duration_seconds_bucket{service="checkout-service"}[5m]))',
          "SELECT datname, numbackends, xact_commit FROM pg_stat_database WHERE datname='orders_prod';",
        ],
      },
      rollback_considerations: {
        failure_triggers: [
          'Redis memory utilization exceeds 92% with OOM killer alerts.',
          'API p99 latency fails to drop below 400 ms within 5 minutes of config apply.',
        ],
        steps: [
          'Re-apply previous manifest revision via GitOps PR (keep maxmemoryPolicy=volatile-lru to prevent eviction storms).',
          'Scale checkout-service read replicas horizontally by +2 pods to absorb fallback read traffic.',
          'Notify on-call DBA before re-enabling aggressive TTL reductions.',
        ],
      },
    };
  }

  if (scenario === 'unindexed-query') {
    return {
      proposed_remediation: {
        summary: 'Roll back checkout-service release v4.18.2 (commit 9f3a2e7d) immediately, then add a concurrent functional index on LOWER(customer_email) before re-deploying.',
        target_system: 'checkout-service (v4.18.2) & postgres-primary (public.orders)',
        draft_type: 'SQL',
        draft_artifact: `-- PROPOSAL ONLY — HUMAN EXECUTION REQUIRED
-- Step 1 (Immediate): git revert 9f3a2e7d && redeploy checkout-service v4.18.1
-- Step 2 (Follow-up on maintenance window):
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_orders_lower_email
  ON public.orders (LOWER(customer_email));`,
        stamp: 'PROPOSAL ONLY — ZERO MUTATIONS APPLIED',
        executed: false,
      },
      impact_analysis: {
        expected_user_impact: 'Immediately restores checkout submissions and eliminates 503 connection-pool timeouts.',
        latency_recovery_estimate: '2,640 ms → ~104 ms p99 (-96%)',
        error_rate_recovery_estimate: '14.8% → <0.25% 5xx (-98%)',
        blast_radius_services: ['api-gateway', 'checkout-service', 'payment-worker', 'postgres-primary'],
        estimated_recovery_window: '30–60 seconds after rollback of v4.18.2',
      },
      risk_assessment: {
        level: 'HIGH RISK',
        side_effects: [
          'Rolling back v4.18.2 temporarily removes the email lookup filter from active checkout history.',
          'Building a concurrent B-tree index over 14.2M rows adds temporary disk I/O pressure (~8–12 min).',
        ],
        downstream_dependencies: ['postgres-primary', 'checkout-service', 'payment-worker', 'api-gateway'],
        uncertainty_note: uncertaintyNote,
      },
      validation_approach: {
        health_checks: [
          'Confirm pg_stat_activity active connections drop below 80/200 within 60 seconds.',
          'Verify EXPLAIN plan uses Index Scan on idx_orders_lower_email before re-enabling email filter.',
        ],
        metrics_to_watch: ['pg_pool_utilization (< 50%)', 'seq_scan_rate on public.orders (~0/min)', 'POST /api/v2/checkout 503 rate (0%)'],
        readonly_queries: [
          "SELECT state, wait_event, count(*) FROM pg_stat_activity WHERE datname = 'orders_prod' GROUP BY state, wait_event;",
          "EXPLAIN (COSTS ON) SELECT id FROM orders WHERE LOWER(customer_email) = LOWER('verify@example.com');",
          'GET /api/v1/query?query=pg_stat_user_tables_seq_scan{relname="orders"}',
        ],
      },
      rollback_considerations: {
        failure_triggers: [
          'Pool saturation persists > 85% for 2 minutes after rollback.',
          'Index creation leaves an INVALID index entry or causes replication lag > 30s.',
        ],
        steps: [
          'Inspect pg_index for indisvalid=false; if invalid, schedule DROP INDEX CONCURRENTLY idx_orders_lower_email during low traffic.',
          'Keep email lookup feature flag disabled in checkout-service config.',
          'Verify PgBouncer queue depth clears before re-running canary rollout.',
        ],
      },
    };
  }

  if (scenario === 'payment-timeout') {
    const riskLevel: RiskLevel = partialTelemetry ? 'HIGH RISK' : 'MEDIUM RISK';
    return {
      proposed_remediation: {
        summary: 'Revert commit 5b7e81c4 on payment-worker to re-enable the circuit breaker, cap retries to 1, and restore exponential-jitter backoff.',
        target_system: 'payment-worker · config/pspClient.ts',
        draft_type: 'CONFIG',
        draft_artifact: `// PROPOSAL ONLY — DO NOT AUTO-EXECUTE
// Target repo: acme/payment-worker (revert 5b7e81c4)
export const pspRetryConfig = {
  maxRetries: 1,
  backoffStrategy: "exponential-jitter",
  timeoutMs: 1200,
  circuitBreakerEnabled: true,
};`,
        stamp: 'PROPOSAL ONLY — ZERO MUTATIONS APPLIED',
        executed: false,
      },
      impact_analysis: {
        expected_user_impact: 'Stops self-inflicted retry amplification, freeing checkout worker threads so healthy authorizations proceed.',
        latency_recovery_estimate: '3,120 ms → ~145 ms p99 (-95%)',
        error_rate_recovery_estimate: '19.4% → <0.50% 5xx (-97%)',
        blast_radius_services: ['api-gateway', 'checkout-service', 'payment-worker'],
        estimated_recovery_window: '60 seconds after manual rollout',
      },
      risk_assessment: {
        level: riskLevel,
        side_effects: [
          'Slightly higher rate of immediate soft-declines if the external PSP remains flaky during recovery.',
          'Circuit breaker open state may momentarily reject new authorizations until half-open probe passes.',
        ],
        downstream_dependencies: ['payment-worker', 'checkout-service', 'api-gateway'],
        uncertainty_note: uncertaintyNote,
      },
      validation_approach: {
        health_checks: [
          'Confirm payment-worker outbound RPS falls back near baseline (~290/s).',
          'Confirm checkout-service queue_depth drops below 50/400.',
        ],
        metrics_to_watch: ['outbound_retry_rps (< 350/s)', 'psp_charge_intent p99 (< 250 ms)', 'circuit_breaker_state == CLOSED'],
        readonly_queries: [
          'GET /api/v1/query?query=rate(psp_outbound_requests_total{service="payment-worker"}[2m])',
          'GET /api/v1/query?query=checkout_worker_queue_depth',
          'GET /loki/api/v1/query_range?query={service="payment-worker"}|="circuit_breaker"&limit=20',
        ],
      },
      rollback_considerations: {
        failure_triggers: [
          'Payment decline rate exceeds 5% after circuit breaker remains OPEN > 3 minutes.',
          'Checkout queue depth trends upward again above 200/400.',
        ],
        steps: [
          'Route non-urgent payment retries into the asynchronous dead-letter queue with idempotency keys.',
          'Fail over payment-worker routing weight to the secondary PSP region (manual DNS/config change).',
          'Audit unconfirmed charge intents before replaying queued items.',
        ],
      },
    };
  }

  if (scenario === 'upstream-rate-limit') {
    const riskLevel: RiskLevel = partialTelemetry || hasMissing ? 'HIGH RISK' : 'MEDIUM RISK';
    return {
      proposed_remediation: {
        summary: 'Revert commit d4f12b9c on payment-worker to re-enable the local token bucket rate limiter (240 rps, maxConcurrency 20).',
        target_system: 'payment-worker · config/pspRateLimiter.ts',
        draft_type: 'CONFIG',
        draft_artifact: `// PROPOSAL ONLY — DO NOT AUTO-EXECUTE
// Target repo: acme/payment-worker (revert d4f12b9c)
export const pspLimiterConfig = {
  tokenBucketEnabled: true,
  maxRequestsPerSecond: 240,
  maxConcurrency: 20,
};`,
        stamp: 'PROPOSAL ONLY — ZERO MUTATIONS APPLIED',
        executed: false,
      },
      impact_analysis: {
        expected_user_impact: 'Stops HTTP 429 bursts against api.partner-psp.internal and restores checkout payment captures.',
        latency_recovery_estimate: '2,340 ms → ~118 ms p99 (-95%)',
        error_rate_recovery_estimate: '11.8% → <0.35% 5xx (-97%)',
        blast_radius_services: ['api-gateway', 'checkout-service', 'payment-worker'],
        estimated_recovery_window: '60–90 seconds after manual rollout',
      },
      risk_assessment: {
        level: riskLevel,
        side_effects: [
          'Capping outbound RPS at 240/s may briefly queue bursty payment captures during peak checkout waves.',
          'Any queued requests must drain safely without triggering duplicate charges (idempotency keys required).',
        ],
        downstream_dependencies: ['payment-worker', 'checkout-service', 'api-gateway'],
        uncertainty_note: uncertaintyNote,
      },
      validation_approach: {
        health_checks: [
          'Confirm HTTP 429 rate from api.partner-psp.internal drops to 0% for 3 consecutive minutes.',
          'Verify payment-worker queue_backlog drains below 20 requests and checkout 503s stop.',
        ],
        metrics_to_watch: ['psp_http_429_rate (0%)', 'outbound_request_rps (<= 240/s)', 'api-gateway p99 latency (< 160 ms)'],
        readonly_queries: [
          'GET /api/v1/query?query=rate(psp_http_responses_total{status="429"}[2m])',
          'GET /api/v1/query?query=rate(psp_outbound_requests_total{service="payment-worker"}[2m])',
          'GET /loki/api/v1/query_range?query={service="payment-worker"}|="token_bucket"&limit=20',
        ],
      },
      rollback_considerations: {
        failure_triggers: [
          'Payment capture queue backlog grows > 500 requests for more than 3 minutes after applying 240 rps cap.',
          'Partner PSP quota remains exhausted with persistent Retry-After > 10s.',
        ],
        steps: [
          'Temporarily pause non-critical batch settlements via manual feature flag while keeping interactive checkouts prioritized.',
          'Confirm active contractual quota ceiling with partner PSP before increasing maxRequestsPerSecond above 240.',
          'If secondary PSP region is configured, shift overflow traffic manually with idempotency checks.',
        ],
      },
    };
  }

  if (scenario === 'ambiguous-signal') {
    return {
      proposed_remediation: {
        summary: 'HOLD mutation — restore missing read-only telemetry exporters (traces, DB stats, and deployment feed) to pinpoint root cause before making changes.',
        target_system: 'observability pipeline (Tempo / pg_stat_activity / git feed)',
        draft_type: 'CLI',
        draft_artifact: `# PROPOSAL ONLY — ZERO MUTATIONS APPLIED
# Read-only diagnostic checklist before any rollback/scaling decision:
# 1. Inspect telemetry exporter queue health on checkout-service
# 2. Query pg_stat_activity on a read replica once metrics scrape resumes
# 3. Verify recent deployments across api-gateway, checkout-service, and payment-worker`,
        stamp: 'PROPOSAL ONLY — ZERO MUTATIONS APPLIED',
        executed: false,
      },
      impact_analysis: {
        expected_user_impact: 'No production change proposed yet; prevents blind rollback while isolating borderline 465 ms p99 latency.',
        latency_recovery_estimate: 'Pending root-cause confirmation (current: 465 ms p99)',
        error_rate_recovery_estimate: 'Pending root-cause confirmation (current: 3.1% 5xx)',
        blast_radius_services: ['api-gateway', 'checkout-service'],
        estimated_recovery_window: 'Re-evaluate immediately after missing telemetry is restored',
      },
      risk_assessment: {
        level: 'HIGH RISK',
        side_effects: [
          'Applying an unverified rollback without trace or commit correlation risks worsening an unrelated subsystem.',
          'Delayed fault isolation may allow borderline latency drift to persist until observability recovers.',
        ],
        downstream_dependencies: ['api-gateway', 'checkout-service', 'postgres-primary'],
        uncertainty_note:
          uncertaintyNote ??
          'Missing trace, commit, DB pool, and pinned ERROR log evidence prevents confident remediation selection.',
      },
      validation_approach: {
        health_checks: [
          'Confirm distributed trace spans flow from Tempo for checkout-service.',
          'Verify pg_stat_activity scrape returns non-null active connection counts.',
        ],
        metrics_to_watch: ['otel_exporter_dropped_spans_total (0)', 'api-gateway p99 latency (< 320 ms)', '5xx error rate (< 2.5%)'],
        readonly_queries: [
          'GET /api/traces/slowest?min_duration=250ms&limit=10',
          "SELECT state, wait_event, count(*) FROM pg_stat_activity WHERE datname = 'orders_prod' GROUP BY state, wait_event;",
          'GET /loki/api/v1/query_range?query={service="checkout-service"}|="exporter"&limit=25',
        ],
      },
      rollback_considerations: {
        failure_triggers: [
          'API p99 latency exceeds 1,000 ms or 5xx error rate surpasses 5% while telemetry remains missing.',
        ],
        steps: [
          'Escalate immediately to on-call SRE lead for manual host/cluster inspection.',
          'Only roll back the most recent verified production release after confirming exact timestamp overlap.',
          'Re-run Kinetix Pulse once traces, logs, and DB metrics are restored.',
        ],
      },
    };
  }

  // Custom pasted signal package
  const riskLevel: RiskLevel = partialTelemetry || hasMissing ? 'HIGH RISK' : 'MEDIUM RISK';
  return {
    proposed_remediation: {
      summary: `Apply targeted read-verified mitigation on ${targetService} after confirming the pasted signal signature against live deployment history.`,
      target_system: `${targetService} (custom signal scope)`,
      draft_type: 'CLI',
      draft_artifact: `# PROPOSAL ONLY — HUMAN REVIEW REQUIRED
# 1. Verify active revision and recent diffs on ${targetService}
# 2. If correlated with recent rollout, prepare manual revert PR
# 3. Inspect container limits / upstream timeouts before scaling`,
      stamp: 'PROPOSAL ONLY — ZERO MUTATIONS APPLIED',
      executed: false,
    },
    impact_analysis: {
      expected_user_impact: `Limits fault propagation originating inside ${targetService} while preserving healthy ingress traffic.`,
      latency_recovery_estimate: 'Estimated -40% to -80% pending live baseline confirmation',
      error_rate_recovery_estimate: 'Pending live telemetry correlation',
      blast_radius_services: ['api-gateway', targetService],
      estimated_recovery_window: '2–5 minutes after operator approval & manual apply',
    },
    risk_assessment: {
      level: riskLevel,
      side_effects: [
        'Custom pasted payloads lack full multi-node trace context, so unmodeled downstream dependencies may exist.',
        'Do not perform unverified restarts without checking active in-flight transactions.',
      ],
      downstream_dependencies: ['api-gateway', targetService],
      uncertainty_note:
        uncertaintyNote ??
        'Derived from standalone pasted telemetry; validate against live cluster metrics prior to manual change.',
    },
    validation_approach: {
      health_checks: [
        `Check readiness probes and recent error-rate curve for ${targetService}.`,
        'Confirm zero new regression alerts across upstream api-gateway.',
      ],
      metrics_to_watch: [`${targetService} p99 latency`, `${targetService} 5xx error rate`, 'cpu/memory saturation'],
      readonly_queries: [
        `GET /api/v1/query?service=${targetService}&window=5m`,
        `GET /loki/api/v1/query_range?query={service="${targetService}"}&limit=50`,
      ],
    },
    rollback_considerations: {
      failure_triggers: [
        'Error rate increases by > 1% or p99 latency rises > 25% over pre-change snapshot.',
      ],
      steps: [
        `Revert manual config change applied to ${targetService}.`,
        'Capture fresh log/trace bundle and re-run Kinetix Pulse for deeper inspection.',
      ],
    },
  };
}

export async function synthesizeDiagnosis(
  bundle: InvestigationBundle,
  timings?: { mttdMs: number; mttiMs: number },
  options?: { partialTelemetry?: boolean },
): Promise<RCADossier> {
  const partialTelemetry = Boolean(options?.partialTelemetry);
  const scenarioMeta = SCENARIOS.find((s) => s.id === bundle.scenario) ?? SCENARIOS[0];
  const fallback = buildDeterministicNarrative(bundle.scenario);
  let narrative = fallback;
  let synthesisEngine: RCADossier['synthesis_engine'] = 'deterministic-forensic';

  const geminiKey = process.env.GEMINI_API_KEY;
  if (geminiKey && geminiKey !== 'MY_GEMINI_API_KEY' && geminiKey.trim().length > 10) {
    try {
      const ai = new GoogleGenAI({
        apiKey: geminiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });

      const evidencePayload = JSON.stringify({
        scenario: scenarioMeta.title,
        breached_metrics: bundle.anomaly.breachedMetrics,
        logs: bundle.logs.filter((l) => l.evidencePin),
        metric_deltas: bundle.metricDeltas,
        traces: bundle.traces,
        commit_diff: bundle.commitDiff,
        ruled_out: bundle.ruledOut,
        db_diagnostics: bundle.dbDiagnostics,
      });

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction:
          'You are a Principal Site Reliability Engineer performing strictly read-only forensic Root Cause Analysis. Synthesize ONLY from the provided telemetry, logs, traces, and commit diff. Keep what/why concise, accurate, and anchored to exact hashes, trace IDs, and numbers.',
        input: `Produce the calibrated RCA narrative JSON for this incident evidence:\n${evidencePayload}`,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              what: { type: 'string' },
              why: { type: 'string' },
              endpoint_or_table: { type: 'string' },
            },
            required: ['what', 'why', 'endpoint_or_table'],
          },
        },
      });

      const rawText = interaction.output_text?.trim();
      if (rawText) {
        const parsed = JSON.parse(rawText) as {
          what?: string;
          why?: string;
          endpoint_or_table?: string;
        };
        if (parsed.what && parsed.why) {
          narrative = {
            ...fallback,
            what: parsed.what,
            why: parsed.why,
            where: {
              ...fallback.where,
              endpoint_or_table: parsed.endpoint_or_table || fallback.where.endpoint_or_table,
            },
          };
          synthesisEngine = 'gemini-helium';
        }
      }
    } catch (err) {
      console.warn('[Diagnostician] Gemini synthesis unavailable, using deterministic forensic synthesis:', err instanceof Error ? err.message : String(err));
    }
  }

  // Dynamically calibrate confidence directly from actual evidence completeness
  const hasPinnedLogs = bundle.logs.some((l) => Boolean(l.evidencePin));
  const hasTraces = bundle.traces.length > 0;
  const hasCorrelatedCommit = Boolean(bundle.commitDiff && bundle.commitDiff.correlated);
  const dbUnavailable =
    bundle.dbDiagnostics.maxConnections === 0 ||
    bundle.dbDiagnostics.topWaitEvent === 'MISSING_TELEMETRY' ||
    bundle.metricDeltas.some((m) => m.observed === 'UNAVAILABLE');
  const hasEliminations = bundle.ruledOut.length > 0;

  const missingEvidence = [...bundle.missingEvidence];
  if (!hasPinnedLogs && !missingEvidence.some((m) => m.toLowerCase().includes('error log'))) {
    missingEvidence.push('Pinned root-cause ERROR log lines');
  }
  if (!hasTraces && !missingEvidence.some((m) => m.toLowerCase().includes('trace'))) {
    missingEvidence.push('Distributed trace spans');
  }
  if (!hasCorrelatedCommit && !missingEvidence.some((m) => m.toLowerCase().includes('commit'))) {
    missingEvidence.push(
      bundle.commitDiff ? 'Correlated deployment / config diff' : 'Recent deployment / config commit diff',
    );
  }
  if (dbUnavailable && !missingEvidence.some((m) => m.toLowerCase().includes('db') || m.toLowerCase().includes('database'))) {
    missingEvidence.push('Database connection pool diagnostics');
  }

  let calibratedBreakdown: ConfidenceFactor[] = narrative.confidenceBreakdown.map((factor, idx) => {
    if (idx === 0 && (!hasPinnedLogs || dbUnavailable)) {
      const reduced = hasPinnedLogs ? Math.max(8, factor.points - 8) : dbUnavailable ? 10 : 14;
      return {
        ...factor,
        points: Math.min(factor.points, reduced),
        rationale: !hasPinnedLogs
          ? 'No pinned ERROR log lines returned; signal lock relies on sparse/ambiguous metrics.'
          : 'DB pool telemetry unavailable; metric-log lock partially degraded.',
        verified: false,
      };
    }
    if (idx === 1 && !hasCorrelatedCommit) {
      return {
        ...factor,
        points: bundle.commitDiff ? 5 : 0,
        rationale: bundle.commitDiff
          ? `Commit ${bundle.commitDiff.commitHash} is unrelated to the observed anomaly.`
          : 'No deployment or config commit diff available for correlation.',
        verified: false,
      };
    }
    if (idx === 2 && !hasTraces) {
      return {
        ...factor,
        points: 0,
        rationale: 'Tempo returned 0 distributed trace spans for the incident window.',
        verified: false,
      };
    }
    if (idx === 3 && !hasEliminations) {
      return {
        ...factor,
        points: 0,
        rationale: 'Insufficient telemetry to conclusively eliminate alternative hypotheses.',
        verified: false,
      };
    }
    return factor;
  });

  // Apply additional uncertainty adjustment when partial telemetry mode is explicitly toggled
  if (partialTelemetry) {
    calibratedBreakdown = calibratedBreakdown.map((factor, idx) => {
      if (idx === 0) {
        return {
          ...factor,
          points: Math.max(4, Math.min(factor.points, 24) - 6),
          rationale: `Partial sampling gap detected in metric-log window — ${factor.rationale}`,
          verified: false,
        };
      }
      if (idx === 2) {
        return {
          ...factor,
          points: Math.max(0, factor.points - 12),
          rationale: 'Noisy/missing distributed trace spans lowered confirmation strength.',
          verified: false,
        };
      }
      return {
        ...factor,
        points: Math.max(0, factor.points - 8),
      };
    });
  }

  const confidenceScore = Math.min(
    100,
    Math.max(
      0,
      calibratedBreakdown.reduce((sum, factor) => sum + factor.points, 0),
    ),
  );

  const auditSummary = guardrailInterceptor.getSummary();
  const incidentNum = String(Math.floor(100 + Math.random() * 899));
  const mttdMs = timings?.mttdMs ?? 118 + Math.floor(Math.random() * 44);
  const mttiMs = timings?.mttiMs ?? 2940 + Math.floor(Math.random() * 380);

  const whyWithMissing =
    missingEvidence.length > 0
      ? `${narrative.why} Missing evidence: ${missingEvidence.join('; ')}. (Calibrated confidence: ${confidenceScore}% — manual verification required.)`
      : partialTelemetry
        ? `${narrative.why} (Note: Partial/noisy telemetry lowered automated certainty to ${confidenceScore}%; manual verification required.)`
        : narrative.why;

  return {
    incident_id: `INC-2026-${incidentNum}`,
    scenario_id: bundle.scenario,
    scenario_title: scenarioMeta.title,
    generated_at: new Date().toISOString(),
    severity: narrative.severity,
    synthesis_engine: synthesisEngine,
    read_only: true,
    partial_telemetry: partialTelemetry || missingEvidence.length > 0,
    mttd_ms: mttdMs,
    mtti_ms: mttiMs,
    what: narrative.what,
    where: narrative.where,
    why: whyWithMissing,
    confidence_score: confidenceScore,
    confidence_breakdown: calibratedBreakdown,
    missing_evidence: missingEvidence.length > 0 ? missingEvidence : undefined,
    evidence_pins: buildEvidencePins(bundle),
    ruled_out: bundle.ruledOut,
    remediation_steps: narrative.remediationSteps,
    supporting_logs: bundle.logs,
    metric_deltas: bundle.metricDeltas,
    commit_diff: bundle.commitDiff,
    traces: bundle.traces,
    read_only_guarantee: {
      mode: 'READ_ONLY',
      total_tool_calls: auditSummary.totalCalls,
      mutations_executed: 0,
      mutations_blocked: auditSummary.mutationsBlocked,
      hash_chain_valid: auditSummary.chainValid,
      audit_head_hash: auditSummary.headHash,
    },
    approval_package: buildLevel2ApprovalPackage(
      bundle.scenario,
      narrative.where.service,
      partialTelemetry,
      missingEvidence,
    ),
    human_approval: {
      status: 'STOPPED_AT_HUMAN_APPROVAL_GATE',
      approver_name: null,
      reviewer_notes: null,
      decided_at: null,
      decision_hash: null,
      automated_execution: false,
      rejection_reason: null,
    },
  };
}

export async function synthesizeCustomSignalDossier(params: {
  rawPayload: string;
  targetService: ServiceId;
  mttdMs: number;
  mttiMs: number;
}): Promise<RCADossier> {
  const { rawPayload, targetService, mttdMs, mttiMs } = params;
  const trimmed = rawPayload.trim();
  const lower = trimmed.toLowerCase();

  const isJson = trimmed.startsWith('{') || trimmed.startsWith('[');
  let parsedSummary = '';
  let detectedKind: 'memory' | 'timeout' | 'database' | 'rate-limit' | 'generic' = 'generic';

  if (lower.includes('oom') || lower.includes('memory') || lower.includes('heap') || lower.includes('evict')) {
    detectedKind = 'memory';
  } else if (lower.includes('pool') || lower.includes('sql') || lower.includes('postgres') || lower.includes('deadlock') || lower.includes('seq scan')) {
    detectedKind = 'database';
  } else if (lower.includes('timeout') || lower.includes('504') || lower.includes('econnreset') || lower.includes('tls')) {
    detectedKind = 'timeout';
  } else if (lower.includes('429') || lower.includes('rate limit') || lower.includes('throttl')) {
    detectedKind = 'rate-limit';
  }

  if (isJson) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      parsedSummary = Object.entries(obj)
        .slice(0, 6)
        .map(([k, v]) => `${k}=${String(v)}`)
        .join(', ');
    } catch {
      parsedSummary = 'Malformed JSON payload; parsed as raw text log stream.';
    }
  } else {
    parsedSummary = trimmed.split('\n')[0].slice(0, 140);
  }

  const defaults = {
    memory: {
      title: `Custom Signal: Memory / Cache Pressure on ${targetService}`,
      what: `Abnormal memory pressure or cache eviction pattern detected in submitted payload on ${targetService}.`,
      why: `Observed signal (${parsedSummary}) matches memory ceiling exhaustion or aggressive eviction behavior causing latency amplification.`,
      action: `Inspect ${targetService} container memory limits, heap allocations, and cache TTL/eviction settings before scaling or rolling back.`,
    },
    database: {
      title: `Custom Signal: Database Saturation / Contention on ${targetService}`,
      what: `Database query latency or connection contention detected from custom payload affecting ${targetService}.`,
      why: `Submitted telemetry (${parsedSummary}) indicates lock waits, missing indexes, or exhausted connection pool slots.`,
      action: `Run EXPLAIN (ANALYZE, BUFFERS) on the offending query via a read-replica and verify connection pool sizing.`,
    },
    timeout: {
      title: `Custom Signal: Upstream Timeout / Retry Cascade on ${targetService}`,
      what: `Upstream timeout or connection reset anomaly isolated inside submitted ${targetService} payload.`,
      why: `Evidence (${parsedSummary}) points to downstream TLS/network latency triggering cascading request timeouts.`,
      action: `Verify downstream endpoint health, enforce bounded exponential-jitter retries, and confirm circuit-breaker state.`,
    },
    'rate-limit': {
      title: `Custom Signal: Rate-Limit Throttling (429) on ${targetService}`,
      what: `Traffic throttling or quota saturation detected from custom telemetry targeting ${targetService}.`,
      why: `Submitted signal (${parsedSummary}) shows caller burst rate exceeding configured upstream quota limits.`,
      action: `Introduce client-side token-bucket smoothing and request quota headroom review with the upstream owner.`,
    },
    generic: {
      title: `Custom Signal Analysis: Anomaly Pattern on ${targetService}`,
      what: `Custom operational anomaly ingested and triaged across ${targetService}.`,
      why: `Signal signature (${parsedSummary}) diverged from nominal baseline envelopes and warrants targeted log/trace correlation.`,
      action: `Cross-check the pasted trace/timestamp window against the most recent deployment commit diff on ${targetService}.`,
    },
  }[detectedKind];

  let what = defaults.what;
  let why = defaults.why;
  let endpointOrTable = `${targetService} (custom signal ingestion)`;
  let synthesisEngine: RCADossier['synthesis_engine'] = 'deterministic-forensic';

  const geminiKey = process.env.GEMINI_API_KEY;
  if (geminiKey && geminiKey !== 'MY_GEMINI_API_KEY' && geminiKey.trim().length > 10) {
    try {
      const ai = new GoogleGenAI({
        apiKey: geminiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction:
          'You are a Principal SRE running a strictly read-only Root Cause Analysis on user-submitted log or JSON telemetry. Return concise factual JSON only grounded in the submitted snippet.',
        input: `Target service: ${targetService}\nSubmitted payload:\n${trimmed.slice(0, 6000)}`,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              what: { type: 'string' },
              why: { type: 'string' },
              endpoint_or_table: { type: 'string' },
            },
            required: ['what', 'why', 'endpoint_or_table'],
          },
        },
      });
      const rawText = interaction.output_text?.trim();
      if (rawText) {
        const parsed = JSON.parse(rawText) as { what?: string; why?: string; endpoint_or_table?: string };
        if (parsed.what && parsed.why) {
          what = parsed.what;
          why = parsed.why;
          endpointOrTable = parsed.endpoint_or_table || endpointOrTable;
          synthesisEngine = 'gemini-helium';
        }
      }
    } catch (err) {
      console.warn('[Diagnostician] Custom Gemini synthesis unavailable, using deterministic analyzer:', err instanceof Error ? err.message : String(err));
    }
  }

  const hasTimestamp = /\d{4}-\d{2}-\d{2}|\d{2}:\d{2}:\d{2}/.test(trimmed);
  const hasTraceId = /trace|tr-|span|request_id|req_/i.test(trimmed);
  const breakdown: ConfidenceFactor[] = [
    {
      label: 'Signal syntax & anomaly match',
      points: detectedKind === 'generic' ? 24 : 34,
      maxPoints: 40,
      rationale: `Matched signature class "${detectedKind}" inside submitted ${isJson ? 'JSON metric payload' : 'raw log snippet'}.`,
      verified: true,
    },
    {
      label: 'Timestamp & correlation anchor',
      points: hasTimestamp ? 25 : 14,
      maxPoints: 25,
      rationale: hasTimestamp
        ? 'Explicit ISO/clock timestamp extracted for timeline correlation.'
        : 'No explicit timestamp present; anchored to ingestion clock.',
      verified: hasTimestamp,
    },
    {
      label: 'Trace / request identifier',
      points: hasTraceId ? 18 : 8,
      maxPoints: 20,
      rationale: hasTraceId
        ? 'Trace/request identifier detected inside custom payload.'
        : 'No trace ID found; recommend attaching distributed trace context.',
      verified: hasTraceId,
    },
    {
      label: 'Service isolation scope',
      points: 12,
      maxPoints: 15,
      rationale: `Scoped forensic hypothesis to ${targetService} with zero cluster writes.`,
      verified: true,
    },
  ];
  const confidenceScore = breakdown.reduce((sum, f) => sum + f.points, 0);
  const auditSummary = guardrailInterceptor.getSummary();
  const incidentNum = String(Math.floor(100 + Math.random() * 899));
  const nowIso = new Date().toISOString();

  return {
    incident_id: `INC-CUSTOM-${incidentNum}`,
    scenario_id: 'custom-signal',
    scenario_title: defaults.title,
    generated_at: nowIso,
    severity: detectedKind === 'generic' ? 'HIGH' : 'CRITICAL',
    synthesis_engine: synthesisEngine,
    read_only: true,
    partial_telemetry: !hasTimestamp || !hasTraceId,
    mttd_ms: mttdMs,
    mtti_ms: mttiMs,
    custom_input: true,
    what,
    where: {
      service: targetService,
      endpoint_or_table: endpointOrTable,
      pod: `${targetService}-custom`,
      region: 'user-submitted',
    },
    why,
    confidence_score: confidenceScore,
    confidence_breakdown: breakdown,
    evidence_pins: [
      {
        id: 'pin-custom-1',
        type: isJson ? 'METRIC' : 'LOG',
        label: `Submitted ${isJson ? 'JSON' : 'Log'} Payload`,
        reference: targetService,
        service: targetService,
        timestamp: nowIso,
        excerpt: trimmed.slice(0, 220),
      },
    ],
    ruled_out: [
      {
        service: targetService === 'auth-service' ? 'postgres-primary' : 'auth-service',
        hypothesis: 'Cross-cluster identity outage',
        reason: 'Custom payload scope isolated cleanly without correlated global auth errors.',
      },
    ],
    remediation_steps: [
      {
        priority: 'IMMEDIATE',
        action: defaults.action,
        expected_impact: 'Stabilizes the affected signal path pending human verification.',
        requires_human_approval: true,
      },
      {
        priority: 'PREVENTIVE',
        action: 'Attach structured trace_id and commit_sha fields to emitted logs for >90% automated correlation confidence.',
        expected_impact: 'Improves future RCA precision during Level 02 live ingestion.',
        requires_human_approval: true,
      },
    ],
    supporting_logs: [
      {
        id: 'custom-log-1',
        timestamp: nowIso,
        service: targetService,
        level: 'ERROR',
        traceId: hasTraceId ? 'tr-custom-ext' : 'tr-ingested',
        pod: `${targetService}-custom`,
        message: trimmed.slice(0, 400),
        evidencePin: true,
      },
    ],
    metric_deltas: [
      {
        metric: 'Custom Signal Severity',
        service: targetService,
        baseline: 'Nominal',
        observed: detectedKind.toUpperCase(),
        delta: 'Ingested',
        zScore: detectedKind === 'generic' ? 3.8 : 7.4,
        unit: 'class',
        breached: true,
      },
    ],
    commit_diff: null,
    traces: [],
    read_only_guarantee: {
      mode: 'READ_ONLY',
      total_tool_calls: auditSummary.totalCalls,
      mutations_executed: 0,
      mutations_blocked: auditSummary.mutationsBlocked,
      hash_chain_valid: auditSummary.chainValid,
      audit_head_hash: auditSummary.headHash,
    },
    approval_package: buildLevel2ApprovalPackage(
      'custom-signal',
      targetService,
      !hasTimestamp || !hasTraceId,
    ),
    human_approval: {
      status: 'STOPPED_AT_HUMAN_APPROVAL_GATE',
      approver_name: null,
      reviewer_notes: null,
      decided_at: null,
      decision_hash: null,
      automated_execution: false,
      rejection_reason: null,
    },
  };
}
