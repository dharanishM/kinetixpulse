import type {
  AnomalyDetection,
  AuditEntry,
  CommitDiff,
  LogSnippet,
  MetricDelta,
  ReasoningStep,
  ScenarioId,
  ServiceId,
  TraceSpan,
} from '../../shared/types.ts';
import {
  queryDbDiagnostics,
  queryDeployments,
  queryLogs,
  queryMetrics,
  queryTraces,
} from '../../tools/readonly_connectors/index.ts';

export interface InvestigationBundle {
  scenario: ScenarioId;
  anomaly: AnomalyDetection;
  steps: ReasoningStep[];
  auditEntries: AuditEntry[];
  logs: LogSnippet[];
  metricDeltas: MetricDelta[];
  traces: TraceSpan[];
  commitDiff: CommitDiff | null;
  missingEvidence: string[];
  ruledOut: Array<{
    service: ServiceId;
    hypothesis: string;
    reason: string;
  }>;
  dbDiagnostics: {
    activeConnections: number;
    maxConnections: number;
    topWaitEvent: string;
    seqScansPerMin: number;
  };
}

export async function runInvestigation(
  scenario: ScenarioId,
  anomaly: AnomalyDetection,
  onStep: (step: ReasoningStep, audit?: AuditEntry) => Promise<void> | void,
): Promise<InvestigationBundle> {
  const steps: ReasoningStep[] = [];
  const auditEntries: AuditEntry[] = [];
  const logs: LogSnippet[] = [];
  const metricDeltas: MetricDelta[] = [];
  const missingEvidence: string[] = [];
  const ruledOut: InvestigationBundle['ruledOut'] = [];

  const addMissing = (item: string) => {
    if (!missingEvidence.includes(item)) {
      missingEvidence.push(item);
    }
  };

  const emit = async (
    partial: Omit<ReasoningStep, 'id' | 'index' | 'timestamp'>,
    audit?: AuditEntry,
  ) => {
    const step: ReasoningStep = {
      ...partial,
      id: `step-${steps.length + 1}`,
      index: steps.length + 1,
      timestamp: new Date().toISOString(),
    };
    steps.push(step);
    if (audit) {
      auditEntries.push(audit);
    }
    await onStep(step, audit);
  };

  // Step 1: Observer Alert
  await emit({
    agent: 'OBSERVER',
    phase: 'OBSERVE',
    title: `Breach detected: ${anomaly.breachedMetrics.map((m) => m.metric).join(' & ')}`,
    detail: anomaly.summary,
    serviceFocus: 'api-gateway',
    outcome: 'alert',
    durationMs: 14,
  });

  // Step 2: Check edge metrics via read-only Prometheus connector
  const gwMetrics = await queryMetrics('api-gateway', scenario);
  metricDeltas.push(...gwMetrics.data);
  if (gwMetrics.data.some((m) => m.observed === 'UNAVAILABLE')) {
    addMissing('DB connection pool telemetry (metric reported UNAVAILABLE)');
  }
  await emit(
    {
      agent: 'INVESTIGATOR',
      phase: 'QUERY',
      title: 'Pulled 5m edge telemetry from api-gateway',
      detail: `Confirmed ingress spike via ${gwMetrics.audit.call_id}. Fan-out points to auth-service and checkout-service.`,
      serviceFocus: 'api-gateway',
      toolName: gwMetrics.audit.tool_name,
      callId: gwMetrics.audit.call_id,
      outcome: 'clue',
      durationMs: gwMetrics.audit.duration_ms,
    },
    gwMetrics.audit,
  );

  // Step 3: Check and rule out red herring (auth-service)
  const authLogs = await queryLogs('auth-service', scenario);
  logs.push(...authLogs.data);
  const authHealthy = authLogs.data.length > 0 && authLogs.data.every((l) => l.level === 'INFO');
  if (authHealthy) {
    const authElimination = {
      service: 'auth-service' as ServiceId,
      hypothesis: 'Token validation bottleneck at edge ingress',
      reason: 'p99 stayed flat at 24–26 ms with 0.04% error rate and healthy JWT cache hits.',
    };
    ruledOut.push(authElimination);
    await emit(
      {
        agent: 'INVESTIGATOR',
        phase: 'ELIMINATE',
        title: 'Ruled out auth-service red herring',
        detail: authElimination.reason,
        serviceFocus: 'auth-service',
        hopFrom: 'api-gateway',
        hopTo: 'auth-service',
        toolName: authLogs.audit.tool_name,
        callId: authLogs.audit.call_id,
        outcome: 'eliminated',
        durationMs: authLogs.audit.duration_ms,
      },
      authLogs.audit,
    );
  } else {
    await emit(
      {
        agent: 'INVESTIGATOR',
        phase: 'QUERY',
        title: 'Checked auth-service logs (inconclusive)',
        detail: authLogs.data[0]?.message ?? 'No auth-service log entries returned for window.',
        serviceFocus: 'auth-service',
        hopFrom: 'api-gateway',
        hopTo: 'auth-service',
        toolName: authLogs.audit.tool_name,
        callId: authLogs.audit.call_id,
        outcome: 'clue',
        durationMs: authLogs.audit.duration_ms,
      },
      authLogs.audit,
    );
  }

  // Step 4: Distributed trace pull (guard against empty spans)
  const traceRes = await queryTraces(scenario);
  const traces = traceRes.data;
  if (traces.length > 0) {
    const bottleneckSpan = traces.reduce((prev, curr) =>
      curr.durationMs > prev.durationMs ? curr : prev,
    );
    await emit(
      {
        agent: 'INVESTIGATOR',
        phase: 'QUERY',
        title: `Isolated slowest trace ${traces[0]?.traceId ?? 'n/a'}`,
        detail: `Critical span "${bottleneckSpan.operation}" on ${bottleneckSpan.service} took ${bottleneckSpan.durationMs} ms (${bottleneckSpan.status}).`,
        serviceFocus: 'checkout-service',
        hopFrom: 'api-gateway',
        hopTo: 'checkout-service',
        toolName: traceRes.audit.tool_name,
        callId: traceRes.audit.call_id,
        outcome: 'clue',
        durationMs: traceRes.audit.duration_ms,
      },
      traceRes.audit,
    );
  } else {
    addMissing('Distributed trace spans (Tempo returned 0 spans for window)');
    await emit(
      {
        agent: 'INVESTIGATOR',
        phase: 'QUERY',
        title: 'Distributed trace pull returned 0 spans',
        detail: 'Missing trace context prevents span-level bottleneck attribution across downstream services.',
        serviceFocus: 'checkout-service',
        hopFrom: 'api-gateway',
        hopTo: 'checkout-service',
        toolName: traceRes.audit.tool_name,
        callId: traceRes.audit.call_id,
        outcome: 'clue',
        durationMs: traceRes.audit.duration_ms,
      },
      traceRes.audit,
    );
  }

  // Step 5: Branch target focus using identical read-only tools
  const targetService: ServiceId =
    scenario === 'cache-eviction' || scenario === 'ambiguous-signal'
      ? 'checkout-service'
      : scenario === 'unindexed-query'
        ? 'postgres-primary'
        : 'payment-worker';

  const checkoutLogs = await queryLogs('checkout-service', scenario);
  logs.push(...checkoutLogs.data);
  const errCheckout = checkoutLogs.data.find((l) => l.evidencePin) ?? checkoutLogs.data[0];
  await emit(
    {
      agent: 'INVESTIGATOR',
      phase: 'HYPOTHESIZE',
      title: 'Inspecting checkout-service logs',
      detail: errCheckout?.message ?? 'No checkout-service error logs available for correlation.',
      serviceFocus: 'checkout-service',
      toolName: checkoutLogs.audit.tool_name,
      callId: checkoutLogs.audit.call_id,
      outcome: 'clue',
      durationMs: checkoutLogs.audit.duration_ms,
    },
    checkoutLogs.audit,
  );

  // Step 6: Postgres diagnostics (check whether DB is saturated, nominal, or missing telemetry)
  const dbDiagRes = await queryDbDiagnostics(scenario);
  const dbUnavailable =
    dbDiagRes.data.maxConnections === 0 || dbDiagRes.data.topWaitEvent === 'MISSING_TELEMETRY';

  if (dbUnavailable) {
    addMissing('Database diagnostics (pg_stat_activity snapshot unavailable)');
    await emit(
      {
        agent: 'INVESTIGATOR',
        phase: 'QUERY',
        title: 'Database diagnostics unavailable',
        detail: 'pg_stat_activity returned no connection pool metrics (MISSING_TELEMETRY); postgres-primary cannot be confirmed or ruled out.',
        serviceFocus: 'postgres-primary',
        hopFrom: 'checkout-service',
        hopTo: 'postgres-primary',
        toolName: dbDiagRes.audit.tool_name,
        callId: dbDiagRes.audit.call_id,
        outcome: 'clue',
        durationMs: dbDiagRes.audit.duration_ms,
      },
      dbDiagRes.audit,
    );
  } else {
    const poolRatio = dbDiagRes.data.activeConnections / dbDiagRes.data.maxConnections;
    const isDbNominal = poolRatio < 0.7 && dbDiagRes.data.seqScansPerMin < 30;
    const isDbSaturated = poolRatio >= 0.95;

    if (isDbNominal && targetService !== 'postgres-primary') {
      ruledOut.push({
        service: 'postgres-primary',
        hypothesis: 'Database pool exhaustion causing checkout stalls',
        reason: `Pool utilization nominal at ${Math.round(poolRatio * 100)}% with no lock waits.`,
      });
    }

    await emit(
      {
        agent: 'INVESTIGATOR',
        phase: isDbSaturated ? 'CORRELATE' : isDbNominal ? 'ELIMINATE' : 'QUERY',
        title: isDbSaturated
          ? `PostgreSQL connection pool saturated (${dbDiagRes.data.activeConnections}/${dbDiagRes.data.maxConnections})`
          : isDbNominal
            ? 'Ruled out postgres-primary saturation'
            : 'Read amplification detected on postgres-primary',
        detail: `pg_stat_activity: ${dbDiagRes.data.activeConnections}/${dbDiagRes.data.maxConnections} active, wait_event="${dbDiagRes.data.topWaitEvent}", seq_scans=${dbDiagRes.data.seqScansPerMin}/min.`,
        serviceFocus: 'postgres-primary',
        hopFrom: 'checkout-service',
        hopTo: 'postgres-primary',
        toolName: dbDiagRes.audit.tool_name,
        callId: dbDiagRes.audit.call_id,
        outcome: isDbSaturated ? 'confirmed' : isDbNominal ? 'eliminated' : 'clue',
        durationMs: dbDiagRes.audit.duration_ms,
      },
      dbDiagRes.audit,
    );
  }

  // Step 7: Service-specific deep log check for root node
  if (targetService !== 'checkout-service') {
    const deepLogs = await queryLogs(targetService, scenario);
    logs.push(...deepLogs.data);
    const pinLog = deepLogs.data.find((l) => l.evidencePin) ?? deepLogs.data[0];
    await emit(
      {
        agent: 'INVESTIGATOR',
        phase: 'QUERY',
        title: pinLog?.evidencePin
          ? `Confirmed failure signature on ${targetService}`
          : `Inspected ${targetService} logs`,
        detail: pinLog?.message ?? `No pinned fault signature returned for ${targetService}.`,
        serviceFocus: targetService,
        hopFrom: 'checkout-service',
        hopTo: targetService,
        toolName: deepLogs.audit.tool_name,
        callId: deepLogs.audit.call_id,
        outcome: pinLog?.evidencePin ? 'confirmed' : 'clue',
        durationMs: deepLogs.audit.duration_ms,
      },
      deepLogs.audit,
    );
  }

  // Step 8: Pull edge gateway logs so dossier includes full propagation chain
  const gwLogs = await queryLogs('api-gateway', scenario);
  logs.push(...gwLogs.data);

  if (!logs.some((l) => Boolean(l.evidencePin))) {
    addMissing('Pinned root-cause ERROR log lines (only ambiguous WARN/INFO signals returned)');
  }

  // Step 9: Check recent Git deployment diffs (guard against null/uncorrelated commits)
  const deployService: ServiceId =
    scenario === 'payment-timeout' || scenario === 'upstream-rate-limit'
      ? 'payment-worker'
      : 'checkout-service';
  const deployRes = await queryDeployments(deployService, scenario);
  const commitDiff = deployRes.data;

  if (!commitDiff) {
    addMissing('Recent deployment / config commit diff (no commit data available)');
    await emit(
      {
        agent: 'INVESTIGATOR',
        phase: 'CORRELATE',
        title: 'No recent deployment or config commit diff found',
        detail: 'Git connector returned null for the investigation window; change correlation unavailable.',
        serviceFocus: targetService,
        toolName: deployRes.audit.tool_name,
        callId: deployRes.audit.call_id,
        outcome: 'clue',
        durationMs: deployRes.audit.duration_ms,
      },
      deployRes.audit,
    );
  } else if (!commitDiff.correlated) {
    addMissing('Correlated deployment / config diff (recent commit unrelated to fault)');
    await emit(
      {
        agent: 'INVESTIGATOR',
        phase: 'CORRELATE',
        title: `Checked commit ${commitDiff.commitHash} (uncorrelated)`,
        detail: `${commitDiff.message} — unrelated to observed telemetry drift.`,
        serviceFocus: targetService,
        toolName: deployRes.audit.tool_name,
        callId: deployRes.audit.call_id,
        outcome: 'clue',
        durationMs: deployRes.audit.duration_ms,
      },
      deployRes.audit,
    );
  } else {
    await emit(
      {
        agent: 'INVESTIGATOR',
        phase: 'CORRELATE',
        title: `Correlated commit ${commitDiff.commitHash} (${commitDiff.repo})`,
        detail: `${commitDiff.message} — deployed shortly before rolling Z-score breach.`,
        serviceFocus: targetService,
        toolName: deployRes.audit.tool_name,
        callId: deployRes.audit.call_id,
        outcome: 'confirmed',
        durationMs: deployRes.audit.duration_ms,
      },
      deployRes.audit,
    );
  }

  // Step 10: Handoff to Diagnostician
  await emit({
    agent: 'DIAGNOSTICIAN',
    phase: 'SYNTHESIZE',
    title: 'Synthesizing calibrated forensic dossier',
    detail:
      missingEvidence.length > 0
        ? `Scoring evidence completeness with ${missingEvidence.length} missing source(s) across ${auditEntries.length} read-only tool calls (0 mutations).`
        : `Scoring evidence completeness across ${auditEntries.length} verified read-only tool calls (0 mutations).`,
    serviceFocus: targetService,
    outcome: missingEvidence.length > 0 ? 'clue' : 'confirmed',
    durationMs: 28,
  });

  // Deduplicate metric deltas and keep full scenario list sorted by z-score
  const uniqueMetrics = new Map<string, MetricDelta>();
  for (const m of metricDeltas) {
    uniqueMetrics.set(`${m.service}:${m.metric}`, m);
  }

  return {
    scenario,
    anomaly,
    steps,
    auditEntries,
    logs,
    metricDeltas: Array.from(uniqueMetrics.values()).sort((a, b) => Math.abs(b.zScore) - Math.abs(a.zScore)),
    traces,
    commitDiff,
    missingEvidence,
    ruledOut,
    dbDiagnostics: dbDiagRes.data,
  };
}
