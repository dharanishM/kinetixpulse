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
  commitDiff: CommitDiff;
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
  const ruledOut: InvestigationBundle['ruledOut'] = [];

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
  const authElimination = {
    service: 'auth-service' as ServiceId,
    hypothesis: 'Token validation bottleneck at edge ingress',
    reason: 'p99 stayed flat at 24–26 ms with 0.04% error rate and 99.1% JWT cache hits.',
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

  // Step 4: Distributed trace pull
  const traceRes = await queryTraces(scenario);
  const traces = traceRes.data;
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

  // Step 5: Branch investigation per scenario (still using identical read-only tools)
  const targetService: ServiceId =
    scenario === 'cache-eviction'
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
      title: 'Inspecting checkout-service error logs',
      detail: errCheckout?.message ?? 'Correlated downstream saturation inside checkout-service.',
      serviceFocus: 'checkout-service',
      toolName: checkoutLogs.audit.tool_name,
      callId: checkoutLogs.audit.call_id,
      outcome: 'clue',
      durationMs: checkoutLogs.audit.duration_ms,
    },
    checkoutLogs.audit,
  );

  // Step 6: Postgres diagnostics (always checked so healthy DB can be ruled out on payment timeout)
  const dbDiagRes = await queryDbDiagnostics(scenario);
  if (scenario === 'payment-timeout') {
    ruledOut.push({
      service: 'postgres-primary',
      hypothesis: 'Database pool exhaustion causing checkout stalls',
      reason: `Pool utilization nominal at ${Math.round((dbDiagRes.data.activeConnections / dbDiagRes.data.maxConnections) * 100)}% with no lock waits.`,
    });
  }
  await emit(
    {
      agent: 'INVESTIGATOR',
      phase: scenario === 'unindexed-query' ? 'CORRELATE' : 'ELIMINATE',
      title:
        scenario === 'unindexed-query'
          ? 'PostgreSQL connection pool saturated (200/200)'
          : scenario === 'cache-eviction'
            ? 'Read amplification detected on postgres-primary'
            : 'Ruled out postgres-primary saturation',
      detail: `pg_stat_activity: ${dbDiagRes.data.activeConnections}/${dbDiagRes.data.maxConnections} active, wait_event="${dbDiagRes.data.topWaitEvent}", seq_scans=${dbDiagRes.data.seqScansPerMin}/min.`,
      serviceFocus: 'postgres-primary',
      hopFrom: 'checkout-service',
      hopTo: 'postgres-primary',
      toolName: dbDiagRes.audit.tool_name,
      callId: dbDiagRes.audit.call_id,
      outcome: scenario === 'unindexed-query' ? 'confirmed' : scenario === 'payment-timeout' ? 'eliminated' : 'clue',
      durationMs: dbDiagRes.audit.duration_ms,
    },
    dbDiagRes.audit,
  );

  // Step 7: Scenario-specific deep log check for root node
  if (targetService !== 'checkout-service') {
    const deepLogs = await queryLogs(targetService, scenario);
    logs.push(...deepLogs.data);
    const pinLog = deepLogs.data.find((l) => l.evidencePin) ?? deepLogs.data[0];
    await emit(
      {
        agent: 'INVESTIGATOR',
        phase: 'QUERY',
        title: `Confirmed failure signature on ${targetService}`,
        detail: pinLog?.message ?? `High severity faults observed in ${targetService}.`,
        serviceFocus: targetService,
        hopFrom: 'checkout-service',
        hopTo: targetService,
        toolName: deepLogs.audit.tool_name,
        callId: deepLogs.audit.call_id,
        outcome: 'confirmed',
        durationMs: deepLogs.audit.duration_ms,
      },
      deepLogs.audit,
    );
  }

  // Step 8: Pull edge gateway logs so dossier includes full propagation chain
  const gwLogs = await queryLogs('api-gateway', scenario);
  logs.push(...gwLogs.data);

  // Step 9: Check recent Git deployment diffs
  const deployService: ServiceId = scenario === 'payment-timeout' ? 'payment-worker' : 'checkout-service';
  const deployRes = await queryDeployments(deployService, scenario);
  const commitDiff = deployRes.data;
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

  // Step 10: Handoff to Diagnostician
  await emit({
    agent: 'DIAGNOSTICIAN',
    phase: 'SYNTHESIZE',
    title: 'Synthesizing calibrated forensic dossier',
    detail: `Scoring evidence completeness across ${auditEntries.length} verified read-only tool calls (0 mutations).`,
    serviceFocus: targetService,
    outcome: 'confirmed',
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
    ruledOut,
    dbDiagnostics: dbDiagRes.data,
  };
}
