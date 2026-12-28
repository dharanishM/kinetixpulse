import type {
  AuditEntry,
  CommitDiff,
  LogSnippet,
  MetricDelta,
  ScenarioId,
  ServiceId,
  TraceSpan,
} from '../../shared/types.ts';
import { guardrailInterceptor } from './guardrail.ts';
import { telemetryStore } from './telemetryStore.ts';

export async function queryMetrics(
  service: ServiceId,
  scenario: ScenarioId,
): Promise<{ data: MetricDelta[]; audit: AuditEntry }> {
  return guardrailInterceptor.executeReadOnly({
    tool_name: 'prometheus.query_metrics',
    target_system: `metrics/${service}`,
    method: 'GET',
    query: `GET /api/v1/query?service=${service}&window=5m&aggregation=p99,error_rate,db_pool`,
    executor: () => {
      const all = telemetryStore.getMetricDeltas(scenario);
      return all.filter((m) => m.service === service || service === 'api-gateway');
    },
  });
}

export async function queryLogs(
  service: ServiceId,
  scenario: ScenarioId,
): Promise<{ data: LogSnippet[]; audit: AuditEntry }> {
  return guardrailInterceptor.executeReadOnly({
    tool_name: 'loki.query_logs',
    target_system: `logs/${service}`,
    method: 'GET',
    query: `GET /loki/api/v1/query_range?query={service="${service}"}&limit=50&direction=backward`,
    executor: () => {
      const all = telemetryStore.getLogs(scenario);
      return all.filter((l) => l.service === service);
    },
  });
}

export async function queryTraces(
  scenario: ScenarioId,
): Promise<{ data: TraceSpan[]; audit: AuditEntry }> {
  return guardrailInterceptor.executeReadOnly({
    tool_name: 'tempo.fetch_trace',
    target_system: 'tracing/cluster-mesh',
    method: 'GET',
    query: `GET /api/traces/slowest?min_duration=500ms&status=ERROR&limit=5`,
    executor: () => telemetryStore.getTraces(scenario),
  });
}

export async function queryDbDiagnostics(
  scenario: ScenarioId,
): Promise<{ data: { activeConnections: number; maxConnections: number; topWaitEvent: string; seqScansPerMin: number }; audit: AuditEntry }> {
  return guardrailInterceptor.executeReadOnly({
    tool_name: 'postgres.pg_stat_activity',
    target_system: 'postgres-primary',
    method: 'SELECT',
    query: `SELECT state, wait_event, count(*) FROM pg_stat_activity WHERE datname = 'orders_prod' GROUP BY state, wait_event`,
    executor: () => {
      if (scenario === 'unindexed-query') {
        return {
          activeConnections: 200,
          maxConnections: 200,
          topWaitEvent: 'DataFileRead / SeqScan orders',
          seqScansPerMin: 1840,
        };
      }
      if (scenario === 'cache-eviction') {
        return {
          activeConnections: 148,
          maxConnections: 200,
          topWaitEvent: 'ClientRead (cache fallback)',
          seqScansPerMin: 64,
        };
      }
      if (scenario === 'upstream-rate-limit') {
        return {
          activeConnections: 78,
          maxConnections: 200,
          topWaitEvent: 'None (nominal)',
          seqScansPerMin: 14,
        };
      }
      if (scenario === 'ambiguous-signal') {
        return {
          activeConnections: 0,
          maxConnections: 0,
          topWaitEvent: 'MISSING_TELEMETRY',
          seqScansPerMin: 0,
        };
      }
      if (scenario === 'healthy-baseline') {
        return {
          activeConnections: 68,
          maxConnections: 200,
          topWaitEvent: 'None (nominal)',
          seqScansPerMin: 8,
        };
      }
      return {
        activeConnections: 108,
        maxConnections: 200,
        topWaitEvent: 'None (nominal)',
        seqScansPerMin: 12,
      };
    },
  });
}

export async function queryDeployments(
  service: ServiceId,
  scenario: ScenarioId,
): Promise<{ data: CommitDiff | null; audit: AuditEntry }> {
  return guardrailInterceptor.executeReadOnly({
    tool_name: 'github.get_recent_diff',
    target_system: `git/${service}`,
    method: 'GET',
    query: `GET /repos/acme/${service}/commits?since=15m&include_diff=true`,
    executor: () => telemetryStore.getCommitDiff(scenario),
  });
}

export async function attemptUnsafeMutation(rawQuery: string, method: AuditEntry['method'], targetSystem: string) {
  return guardrailInterceptor.executeReadOnly({
    tool_name: 'guardrail.self_test',
    target_system: targetSystem,
    method,
    query: rawQuery,
    executor: () => {
      throw new Error('Should never execute mutating action.');
    },
  });
}
