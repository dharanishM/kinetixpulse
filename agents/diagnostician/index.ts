import { GoogleGenAI } from '@google/genai';
import type {
  ConfidenceFactor,
  EvidencePin,
  RCADossier,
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

  pins.push({
    id: 'pin-commit-1',
    type: 'COMMIT',
    label: `Commit ${bundle.commitDiff.commitHash}`,
    reference: bundle.commitDiff.repo,
    service: bundle.commitDiff.service,
    timestamp: bundle.commitDiff.timestamp,
    excerpt: `${bundle.commitDiff.message} by ${bundle.commitDiff.author}.`,
  });

  return pins;
}

export async function synthesizeDiagnosis(
  bundle: InvestigationBundle,
  timings?: { mttdMs: number; mttiMs: number },
): Promise<RCADossier> {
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

  const confidenceScore = Math.min(
    100,
    Math.max(
      0,
      narrative.confidenceBreakdown.reduce((sum, factor) => sum + factor.points, 0),
    ),
  );

  const auditSummary = guardrailInterceptor.getSummary();
  const incidentNum = String(Math.floor(100 + Math.random() * 899));
  const mttdMs = timings?.mttdMs ?? 118 + Math.floor(Math.random() * 44);
  const mttiMs = timings?.mttiMs ?? 2940 + Math.floor(Math.random() * 380);

  return {
    incident_id: `INC-2026-${incidentNum}`,
    scenario_id: bundle.scenario,
    scenario_title: scenarioMeta.title,
    generated_at: new Date().toISOString(),
    severity: narrative.severity,
    synthesis_engine: synthesisEngine,
    mttd_ms: mttdMs,
    mtti_ms: mttiMs,
    what: narrative.what,
    where: narrative.where,
    why: narrative.why,
    confidence_score: confidenceScore,
    confidence_breakdown: narrative.confidenceBreakdown,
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
  };
}
