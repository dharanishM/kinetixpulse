import type { AnomalyDetection, TelemetryPoint } from '../../shared/types.ts';
import { THRESHOLDS } from '../../tools/readonly_connectors/telemetryStore.ts';

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((acc, v) => acc + v, 0) / values.length;
}

function stdDev(values: number[], avg: number): number {
  if (values.length < 2) return 1;
  const variance = values.reduce((acc, v) => acc + (v - avg) ** 2, 0) / values.length;
  return Math.max(0.01, Math.sqrt(variance));
}

/**
 * Rolling Z-score + static threshold anomaly observer.
 * Compares the latest telemetry point against the preceding baseline window.
 */
export function detectAnomaly(history: TelemetryPoint[]): AnomalyDetection {
  if (history.length < 6) {
    return {
      detected: false,
      severity: 'NOMINAL',
      triggeredAt: new Date().toISOString(),
      breachedMetrics: [],
      summary: 'Warming up rolling telemetry window.',
    };
  }

  const latest = history[history.length - 1];
  const baselineWindow = history.filter((p) => !p.anomaly);
  const windowToUse = baselineWindow.length >= 6 ? baselineWindow : history.slice(0, -1);

  const p99Values = windowToUse.map((p) => p.p99LatencyMs);
  const errValues = windowToUse.map((p) => p.errorRatePct);
  const poolValues = windowToUse.map((p) => p.dbPoolPct);

  const p99Mean = mean(p99Values);
  const p99Std = Math.max(12, stdDev(p99Values, p99Mean));
  const p99Z = Math.round(((latest.p99LatencyMs - p99Mean) / p99Std) * 10) / 10;

  const errMean = mean(errValues);
  const errStd = Math.max(0.15, stdDev(errValues, errMean));
  const errZ = Math.round(((latest.errorRatePct - errMean) / errStd) * 10) / 10;

  const poolMean = mean(poolValues);
  const poolStd = Math.max(4, stdDev(poolValues, poolMean));
  const poolZ = Math.round(((latest.dbPoolPct - poolMean) / poolStd) * 10) / 10;

  const breachedMetrics: AnomalyDetection['breachedMetrics'] = [];

  if (latest.p99LatencyMs > THRESHOLDS.p99LatencyMs || p99Z >= 4.0) {
    breachedMetrics.push({
      metric: 'p99 Latency',
      service: 'api-gateway',
      value: latest.p99LatencyMs,
      baselineMean: Math.round(p99Mean),
      baselineStd: Math.round(p99Std),
      zScore: p99Z,
      threshold: THRESHOLDS.p99LatencyMs,
      unit: 'ms',
    });
  }

  if (latest.errorRatePct > THRESHOLDS.errorRatePct || errZ >= 4.0) {
    breachedMetrics.push({
      metric: '5xx Error Rate',
      service: 'api-gateway',
      value: latest.errorRatePct,
      baselineMean: Math.round(errMean * 100) / 100,
      baselineStd: Math.round(errStd * 100) / 100,
      zScore: errZ,
      threshold: THRESHOLDS.errorRatePct,
      unit: '%',
    });
  }

  if (latest.dbPoolPct > THRESHOLDS.dbPoolPct || poolZ >= 4.5) {
    breachedMetrics.push({
      metric: 'DB Connection Pool',
      service: 'postgres-primary',
      value: latest.dbPoolPct,
      baselineMean: Math.round(poolMean),
      baselineStd: Math.round(poolStd),
      zScore: poolZ,
      threshold: THRESHOLDS.dbPoolPct,
      unit: '%',
    });
  }

  if (breachedMetrics.length === 0) {
    return {
      detected: false,
      severity: 'NOMINAL',
      triggeredAt: latest.ts,
      breachedMetrics: [],
      summary: 'All monitored streams remain within rolling 3σ envelopes.',
    };
  }

  const maxZ = Math.max(...breachedMetrics.map((m) => m.zScore));
  const severity = breachedMetrics.length >= 2 || maxZ >= 6 ? 'CRITICAL' : 'WARNING';

  return {
    detected: true,
    severity,
    triggeredAt: latest.ts,
    breachedMetrics,
    summary: `Anomaly confirmed on ${breachedMetrics.length} signal${breachedMetrics.length > 1 ? 's' : ''} (peak z-score ${maxZ.toFixed(1)}σ).`,
  };
}
