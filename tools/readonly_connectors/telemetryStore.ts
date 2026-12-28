import type {
  CommitDiff,
  LogSnippet,
  MetricDelta,
  ScenarioId,
  ScenarioMetadata,
  ServiceEdge,
  ServiceId,
  ServiceNode,
  TelemetryPoint,
  TraceSpan,
} from '../../shared/types.ts';

export const SCENARIOS: ScenarioMetadata[] = [
  {
    id: 'cache-eviction',
    shortLabel: 'Cache Eviction Storm',
    title: 'Bad Config Push -> Redis Cache Eviction -> API Latency Spike',
    summary:
      'Config rollout lowered Redis maxmemory-policy to allkeys-random with 5s TTL floor, causing cache miss amplification across checkout-service and api-gateway.',
    rootService: 'checkout-service',
    entryService: 'api-gateway',
  },
  {
    id: 'unindexed-query',
    shortLabel: 'DB Pool Exhaustion',
    title: 'Unindexed Query Deployment -> PostgreSQL Connection Pool Exhaustion',
    summary:
      'Release v4.18.2 introduced a sequential scan on orders.customer_email inside checkout-service, saturating 100% of postgres-primary connections.',
    rootService: 'postgres-primary',
    entryService: 'api-gateway',
  },
  {
    id: 'payment-timeout',
    shortLabel: 'Payment Retry Storm',
    title: 'Upstream Payment Gateway Timeout -> Checkout Retry Storm',
    summary:
      'External PSP TLS timeout combined with an unjittered 5x synchronous retry loop saturated payment-worker threads and cascaded 504s to api-gateway.',
    rootService: 'payment-worker',
    entryService: 'api-gateway',
  },
  {
    id: 'upstream-rate-limit',
    shortLabel: 'Upstream Rate Limit',
    title: 'Upstream PSP Rate Limit (429) -> Checkout Latency & Error Spike',
    summary:
      'Outbound traffic burst exceeded the upstream gateway token bucket quota after a config push raised concurrency limits without rate-limit shaping.',
    rootService: 'payment-worker',
    entryService: 'api-gateway',
  },
  {
    id: 'ambiguous-signal',
    shortLabel: 'Ambiguous Signal',
    title: 'Ambiguous Latency Spike (Missing Traces & Commit Evidence)',
    summary:
      'Borderline API latency and error bump accompanied by conflicting WARN logs, missing distributed traces, unavailable DB pool diagnostics, and no recent deploy diff.',
    rootService: 'checkout-service',
    entryService: 'api-gateway',
  },
  {
    id: 'healthy-baseline',
    shortLabel: 'Healthy Baseline',
    title: 'Healthy Production Traffic (No Fault)',
    summary:
      'All microservices operate within rolling 3σ latency, 5xx error rate, and DB connection pool envelopes with benign INFO logs and an unrelated docs commit.',
    rootService: 'api-gateway',
    entryService: 'api-gateway',
  },
];

export const THRESHOLDS = {
  p99LatencyMs: 320,
  errorRatePct: 2.5,
  dbPoolPct: 80,
};

function formatClock(date: Date): string {
  return date.toTimeString().slice(0, 8);
}

function jitter(base: number, spread: number): number {
  return Math.round((base + (Math.random() - 0.5) * 2 * spread) * 100) / 100;
}

export class TelemetrySimulatorStore {
  private activeScenario: ScenarioId | null = null;
  private history: TelemetryPoint[] = [];
  private tickCounter = 0;

  constructor() {
    this.seedBaselineHistory();
  }

  private seedBaselineHistory(): void {
    this.history = [];
    const now = Date.now();
    for (let i = 23; i >= 0; i--) {
      const tsDate = new Date(now - i * 2500);
      this.history.push({
        ts: tsDate.toISOString(),
        label: formatClock(tsDate),
        p99LatencyMs: Math.round(jitter(96, 14)),
        errorRatePct: Math.max(0.08, jitter(0.24, 0.08)),
        dbPoolPct: Math.round(jitter(34, 4)),
        cpuPct: Math.round(jitter(29, 5)),
        rps: Math.round(jitter(1240, 60)),
        anomaly: false,
      });
    }
  }

  public tick(): TelemetryPoint {
    this.tickCounter += 1;
    const now = new Date();
    let point: TelemetryPoint;

    if (!this.activeScenario || this.activeScenario === 'healthy-baseline') {
      point = {
        ts: now.toISOString(),
        label: formatClock(now),
        p99LatencyMs: Math.max(58, Math.round(jitter(98, 16))),
        errorRatePct: Math.max(0.05, jitter(0.25, 0.09)),
        dbPoolPct: Math.max(22, Math.round(jitter(35, 5))),
        cpuPct: Math.max(18, Math.round(jitter(30, 5))),
        rps: Math.round(jitter(1250, 75)),
        anomaly: false,
      };
    } else if (this.activeScenario === 'cache-eviction') {
      point = {
        ts: now.toISOString(),
        label: formatClock(now),
        p99LatencyMs: Math.round(jitter(1480, 190)),
        errorRatePct: Math.max(3.8, jitter(8.6, 1.4)),
        dbPoolPct: Math.round(jitter(74, 6)),
        cpuPct: Math.round(jitter(78, 7)),
        rps: Math.round(jitter(980, 90)),
        anomaly: true,
      };
    } else if (this.activeScenario === 'unindexed-query') {
      point = {
        ts: now.toISOString(),
        label: formatClock(now),
        p99LatencyMs: Math.round(jitter(2640, 260)),
        errorRatePct: Math.max(8.2, jitter(14.8, 1.8)),
        dbPoolPct: Math.min(100, Math.round(jitter(98, 2))),
        cpuPct: Math.round(jitter(91, 4)),
        rps: Math.round(jitter(640, 80)),
        anomaly: true,
      };
    } else if (this.activeScenario === 'upstream-rate-limit') {
      point = {
        ts: now.toISOString(),
        label: formatClock(now),
        p99LatencyMs: Math.round(jitter(2340, 210)),
        errorRatePct: Math.max(6.4, jitter(11.8, 1.5)),
        dbPoolPct: Math.round(jitter(39, 5)),
        cpuPct: Math.round(jitter(58, 6)),
        rps: Math.round(jitter(1580, 120)),
        anomaly: true,
      };
    } else if (this.activeScenario === 'ambiguous-signal') {
      point = {
        ts: now.toISOString(),
        label: formatClock(now),
        p99LatencyMs: Math.round(jitter(465, 35)),
        errorRatePct: Math.max(2.7, jitter(3.1, 0.3)),
        dbPoolPct: 0, // Missing/unavailable DB pool telemetry
        cpuPct: Math.round(jitter(49, 6)),
        rps: Math.round(jitter(1190, 80)),
        anomaly: true,
      };
    } else {
      point = {
        ts: now.toISOString(),
        label: formatClock(now),
        p99LatencyMs: Math.round(jitter(3120, 310)),
        errorRatePct: Math.max(11.5, jitter(19.4, 2.2)),
        dbPoolPct: Math.round(jitter(54, 6)),
        cpuPct: Math.round(jitter(68, 7)),
        rps: Math.round(jitter(1720, 140)),
        anomaly: true,
      };
    }

    this.history.push(point);
    if (this.history.length > 32) {
      this.history.shift();
    }
    return point;
  }

  public triggerScenario(scenarioId: ScenarioId): void {
    if (scenarioId === 'healthy-baseline') {
      this.activeScenario = 'healthy-baseline';
      this.seedBaselineHistory();
      return;
    }

    this.activeScenario = scenarioId;
    // Reset to clean baseline before injecting ramp so previous fault spikes don't contaminate Z-scores
    this.seedBaselineHistory();

    const now = Date.now();
    const targets: Record<Exclude<ScenarioId, 'healthy-baseline'>, { p99: number; err: number; pool: number; cpu: number; rps: number }> = {
      'cache-eviction': { p99: 1480, err: 8.6, pool: 74, cpu: 78, rps: 980 },
      'unindexed-query': { p99: 2640, err: 14.8, pool: 98, cpu: 91, rps: 640 },
      'payment-timeout': { p99: 3120, err: 19.4, pool: 54, cpu: 68, rps: 1720 },
      'upstream-rate-limit': { p99: 2340, err: 11.8, pool: 39, cpu: 58, rps: 1580 },
      'ambiguous-signal': { p99: 465, err: 3.1, pool: 0, cpu: 49, rps: 1190 },
    };

    const tgt = targets[scenarioId];
    for (let step = 3; step >= 1; step--) {
      const ratio = 1 - (step - 1) * 0.25;
      const tsDate = new Date(now - step * 1800);
      this.history.push({
        ts: tsDate.toISOString(),
        label: formatClock(tsDate),
        p99LatencyMs: Math.round(98 + (tgt.p99 - 98) * ratio),
        errorRatePct: Math.round((0.25 + (tgt.err - 0.25) * ratio) * 100) / 100,
        dbPoolPct: scenarioId === 'ambiguous-signal' ? 0 : Math.round(35 + (tgt.pool - 35) * ratio),
        cpuPct: Math.round(30 + (tgt.cpu - 30) * ratio),
        rps: Math.round(1250 + (tgt.rps - 1250) * ratio),
        anomaly: ratio >= 0.5,
      });
    }
    if (this.history.length > 32) {
      this.history = this.history.slice(-32);
    }
  }

  public resetBaseline(): void {
    this.activeScenario = null;
    this.seedBaselineHistory();
  }

  public getActiveScenario(): ScenarioId | null {
    return this.activeScenario;
  }

  public getHistory(): TelemetryPoint[] {
    return [...this.history];
  }

  public getNodes(): ServiceNode[] {
    const s = this.activeScenario;
    const baseNodes: ServiceNode[] = [
      {
        id: 'api-gateway',
        name: 'api-gateway',
        role: 'Edge Ingress',
        pod: 'gw-edge-7d94f-xk2p9',
        region: 'us-east-1a',
        health: 'healthy',
        p99LatencyMs: Math.round(jitter(96, 8)),
        errorRatePct: jitter(0.22, 0.05),
        cpuPct: Math.round(jitter(28, 3)),
        memPct: Math.round(jitter(42, 2)),
        dbPoolPct: 0,
        rps: Math.round(jitter(1248, 35)),
        x: 92,
        y: 180,
      },
      {
        id: 'auth-service',
        name: 'auth-service',
        role: 'Identity & JWT',
        pod: 'auth-5c8b2-m9t4q',
        region: 'us-east-1a',
        health: 'healthy',
        p99LatencyMs: Math.round(jitter(24, 4)),
        errorRatePct: jitter(0.04, 0.02),
        cpuPct: Math.round(jitter(19, 3)),
        memPct: Math.round(jitter(35, 2)),
        dbPoolPct: Math.round(jitter(18, 2)),
        rps: Math.round(jitter(1210, 25)),
        x: 245,
        y: 72,
      },
      {
        id: 'checkout-service',
        name: 'checkout-service',
        role: 'Order Core',
        pod: 'checkout-6f4a1-r8v2n',
        region: 'us-east-1b',
        health: 'healthy',
        p99LatencyMs: Math.round(jitter(68, 7)),
        errorRatePct: jitter(0.18, 0.04),
        cpuPct: Math.round(jitter(34, 4)),
        memPct: Math.round(jitter(48, 3)),
        dbPoolPct: Math.round(jitter(31, 3)),
        rps: Math.round(jitter(642, 20)),
        x: 280,
        y: 192,
      },
      {
        id: 'payment-worker',
        name: 'payment-worker',
        role: 'PSP Settlement',
        pod: 'pay-wrk-8a19c-p4k7w',
        region: 'us-east-1b',
        health: 'healthy',
        p99LatencyMs: Math.round(jitter(112, 10)),
        errorRatePct: jitter(0.12, 0.03),
        cpuPct: Math.round(jitter(26, 3)),
        memPct: Math.round(jitter(41, 2)),
        dbPoolPct: Math.round(jitter(22, 2)),
        rps: Math.round(jitter(290, 15)),
        x: 452,
        y: 102,
      },
      {
        id: 'postgres-primary',
        name: 'postgres-primary',
        role: 'Primary Ledger DB',
        pod: 'pg-primary-0',
        region: 'us-east-1c',
        health: 'healthy',
        p99LatencyMs: Math.round(jitter(14, 3)),
        errorRatePct: jitter(0.01, 0.01),
        cpuPct: Math.round(jitter(31, 4)),
        memPct: Math.round(jitter(62, 2)),
        dbPoolPct: Math.round(jitter(34, 3)),
        rps: Math.round(jitter(1880, 40)),
        x: 458,
        y: 268,
      },
    ];

    if (s === 'cache-eviction') {
      baseNodes[0] = { ...baseNodes[0], health: 'degraded', p99LatencyMs: 1482, errorRatePct: 8.64, cpuPct: 62 };
      baseNodes[2] = { ...baseNodes[2], health: 'critical', p99LatencyMs: 1390, errorRatePct: 8.41, cpuPct: 84, memPct: 93, dbPoolPct: 74 };
      baseNodes[4] = { ...baseNodes[4], health: 'degraded', p99LatencyMs: 184, errorRatePct: 0.42, cpuPct: 71, dbPoolPct: 74, rps: 4920 };
    } else if (s === 'unindexed-query') {
      baseNodes[0] = { ...baseNodes[0], health: 'degraded', p99LatencyMs: 2640, errorRatePct: 14.8, cpuPct: 58 };
      baseNodes[2] = { ...baseNodes[2], health: 'degraded', p99LatencyMs: 2510, errorRatePct: 14.2, cpuPct: 66, dbPoolPct: 100 };
      baseNodes[4] = { ...baseNodes[4], health: 'critical', p99LatencyMs: 2180, errorRatePct: 12.1, cpuPct: 94, memPct: 89, dbPoolPct: 100, rps: 640 };
    } else if (s === 'payment-timeout') {
      baseNodes[0] = { ...baseNodes[0], health: 'degraded', p99LatencyMs: 3120, errorRatePct: 19.4, cpuPct: 69, rps: 1720 };
      baseNodes[2] = { ...baseNodes[2], health: 'degraded', p99LatencyMs: 2980, errorRatePct: 18.8, cpuPct: 78, rps: 1490 };
      baseNodes[3] = { ...baseNodes[3], health: 'critical', p99LatencyMs: 4850, errorRatePct: 38.6, cpuPct: 96, memPct: 88, rps: 1420 };
    } else if (s === 'upstream-rate-limit') {
      baseNodes[0] = { ...baseNodes[0], health: 'degraded', p99LatencyMs: 2340, errorRatePct: 11.8, cpuPct: 55, rps: 1580 };
      baseNodes[2] = { ...baseNodes[2], health: 'degraded', p99LatencyMs: 2210, errorRatePct: 11.2, cpuPct: 64, rps: 1240 };
      baseNodes[3] = { ...baseNodes[3], health: 'critical', p99LatencyMs: 3920, errorRatePct: 44.5, cpuPct: 61, memPct: 56, rps: 1210 };
    } else if (s === 'ambiguous-signal') {
      baseNodes[0] = { ...baseNodes[0], health: 'investigating', p99LatencyMs: 465, errorRatePct: 3.1, cpuPct: 49 };
      baseNodes[2] = { ...baseNodes[2], health: 'investigating', p99LatencyMs: 380, errorRatePct: 2.2, cpuPct: 52, dbPoolPct: 0 };
      baseNodes[4] = { ...baseNodes[4], health: 'investigating', p99LatencyMs: 0, errorRatePct: 0, cpuPct: 0, dbPoolPct: 0 };
    }

    return baseNodes;
  }

  public getEdges(): ServiceEdge[] {
    const s = this.activeScenario;
    const isFault = s !== null && s !== 'healthy-baseline';
    return [
      {
        id: 'e-gw-auth',
        from: 'api-gateway',
        to: 'auth-service',
        protocol: 'gRPC',
        avgMs: 22,
        state: 'healthy',
        activeHop: false,
      },
      {
        id: 'e-gw-checkout',
        from: 'api-gateway',
        to: 'checkout-service',
        protocol: 'HTTP/2',
        avgMs:
          s === 'cache-eviction'
            ? 1390
            : s === 'unindexed-query'
              ? 2510
              : s === 'payment-timeout'
                ? 2980
                : s === 'upstream-rate-limit'
                  ? 2210
                  : s === 'ambiguous-signal'
                    ? 380
                    : 66,
        state: isFault ? (s === 'ambiguous-signal' ? 'investigating' : 'degraded') : 'healthy',
        activeHop: false,
      },
      {
        id: 'e-checkout-pay',
        from: 'checkout-service',
        to: 'payment-worker',
        protocol: 'gRPC',
        avgMs: s === 'payment-timeout' ? 4850 : s === 'upstream-rate-limit' ? 3920 : 108,
        state: s === 'payment-timeout' || s === 'upstream-rate-limit' ? 'critical' : 'healthy',
        activeHop: false,
      },
      {
        id: 'e-checkout-pg',
        from: 'checkout-service',
        to: 'postgres-primary',
        protocol: 'TCP/5432',
        avgMs: s === 'unindexed-query' ? 2180 : s === 'cache-eviction' ? 184 : 14,
        state: s === 'unindexed-query' ? 'critical' : s === 'cache-eviction' ? 'degraded' : 'healthy',
        activeHop: false,
      },
      {
        id: 'e-pay-pg',
        from: 'payment-worker',
        to: 'postgres-primary',
        protocol: 'TCP/5432',
        avgMs: s === 'unindexed-query' ? 920 : 18,
        state: s === 'unindexed-query' ? 'degraded' : 'healthy',
        activeHop: false,
      },
    ];
  }

  public getLogs(scenario: ScenarioId): LogSnippet[] {
    const baseTime = Date.now() - 45000;
    const t = (offsetMs: number) => new Date(baseTime + offsetMs).toISOString();

    if (scenario === 'cache-eviction') {
      return [
        { id: 'log-c1', timestamp: t(1000), service: 'auth-service', level: 'INFO', traceId: 'tr-88a4c102', pod: 'auth-5c8b2-m9t4q', message: 'JWT verification ok; token cache hit_rate=99.1% avg=1.8ms' },
        { id: 'log-c2', timestamp: t(4200), service: 'checkout-service', level: 'WARN', traceId: 'tr-88a4c1f7', pod: 'checkout-6f4a1-r8v2n', message: 'redis.evicted_keys spiked from 12/min to 18,440/min policy=allkeys-random ttl_floor=5s', evidencePin: true },
        { id: 'log-c3', timestamp: t(6800), service: 'checkout-service', level: 'ERROR', traceId: 'tr-88a4c1f7', pod: 'checkout-6f4a1-r8v2n', message: 'GET /api/v2/cart/pricing cache_hit_ratio=0.06 (baseline=0.94); falling back to postgres-primary read path', evidencePin: true },
        { id: 'log-c4', timestamp: t(9100), service: 'postgres-primary', level: 'WARN', traceId: 'tr-88a4c210', pod: 'pg-primary-0', message: 'read_qps surged 3.8x (4,920/s) on table=catalog_pricing; replication_lag=410ms' },
        { id: 'log-c5', timestamp: t(11400), service: 'api-gateway', level: 'ERROR', traceId: 'tr-88a4c1f7', pod: 'gw-edge-7d94f-xk2p9', message: 'upstream=checkout-service status=504 duration=1482ms circuit_breaker=HALF_OPEN', evidencePin: true },
      ];
    }

    if (scenario === 'unindexed-query') {
      return [
        { id: 'log-u1', timestamp: t(900), service: 'auth-service', level: 'INFO', traceId: 'tr-94f2b011', pod: 'auth-5c8b2-m9t4q', message: 'RBAC policy check complete duration=2.1ms status=200' },
        { id: 'log-u2', timestamp: t(3800), service: 'postgres-primary', level: 'WARN', traceId: 'tr-94f2b09a', pod: 'pg-primary-0', message: 'EXPLAIN Seq Scan on orders (cost=0.00..418920.00 rows=14200000) filter=(customer_email = $1) exec=2144ms', evidencePin: true },
        { id: 'log-u3', timestamp: t(6400), service: 'postgres-primary', level: 'ERROR', traceId: 'tr-94f2b09a', pod: 'pg-primary-0', message: 'FATAL: remaining connection slots are reserved for non-replication superuser connections (active=200/200)', evidencePin: true },
        { id: 'log-u4', timestamp: t(8300), service: 'checkout-service', level: 'ERROR', traceId: 'tr-94f2b0c2', pod: 'checkout-6f4a1-r8v2n', message: 'pg_pool.acquire timeout after 2500ms waiting=146 active=200 idle=0 query=orders_by_email', evidencePin: true },
        { id: 'log-u5', timestamp: t(10200), service: 'api-gateway', level: 'ERROR', traceId: 'tr-94f2b0c2', pod: 'gw-edge-7d94f-xk2p9', message: 'POST /api/v2/checkout status=503 upstream_error="db pool exhausted" p99=2640ms' },
      ];
    }

    if (scenario === 'upstream-rate-limit') {
      return [
        { id: 'log-r1', timestamp: t(1100), service: 'auth-service', level: 'INFO', traceId: 'tr-62c9a100', pod: 'auth-5c8b2-m9t4q', message: 'JWT verification ok; token cache hit_rate=98.9% avg=2.0ms' },
        { id: 'log-r2', timestamp: t(3900), service: 'payment-worker', level: 'ERROR', traceId: 'tr-62c9a18f', pod: 'pay-wrk-8a19c-p4k7w', message: 'HTTP 429 Too Many Requests from api.partner-psp.internal bucket=charge_api limit=250rps observed=1210rps retry_after=4s', evidencePin: true },
        { id: 'log-r3', timestamp: t(6200), service: 'payment-worker', level: 'WARN', traceId: 'tr-62c9a18f', pod: 'pay-wrk-8a19c-p4k7w', message: 'token_bucket_remaining=0 rate_limiter_mode=disabled queue_backlog=318 requests', evidencePin: true },
        { id: 'log-r4', timestamp: t(8700), service: 'checkout-service', level: 'ERROR', traceId: 'tr-62c9a18f', pod: 'checkout-6f4a1-r8v2n', message: 'POST /api/v2/payments/capture failed status=503 downstream=payment-worker reason="upstream_rate_limited_429"', evidencePin: true },
        { id: 'log-r5', timestamp: t(11200), service: 'api-gateway', level: 'ERROR', traceId: 'tr-62c9a18f', pod: 'gw-edge-7d94f-xk2p9', message: 'POST /api/v2/checkout status=503 elapsed=2340ms error="upstream quota exhausted"' },
      ];
    }

    if (scenario === 'ambiguous-signal') {
      return [
        { id: 'log-a1', timestamp: t(2100), service: 'api-gateway', level: 'WARN', traceId: 'n/a', pod: 'gw-edge-7d94f-xk2p9', message: 'sporadic p99 bump observed (465ms) on mixed routes; no dominant upstream error code' },
        { id: 'log-a2', timestamp: t(5400), service: 'checkout-service', level: 'WARN', traceId: 'n/a', pod: 'checkout-6f4a1-r8v2n', message: 'telemetry exporter dropped batch (agent_queue_full); missing trace context for window' },
        { id: 'log-a3', timestamp: t(8900), service: 'auth-service', level: 'INFO', traceId: 'n/a', pod: 'auth-5c8b2-m9t4q', message: 'token verification latency nominal avg=2.4ms' },
      ];
    }

    if (scenario === 'healthy-baseline') {
      return [
        { id: 'log-h1', timestamp: t(1200), service: 'api-gateway', level: 'INFO', traceId: 'tr-ok-001', pod: 'gw-edge-7d94f-xk2p9', message: 'GET /api/v2/catalog status=200 duration=88ms' },
        { id: 'log-h2', timestamp: t(4100), service: 'auth-service', level: 'INFO', traceId: 'tr-ok-001', pod: 'auth-5c8b2-m9t4q', message: 'JWT verification ok; cache hit_rate=99.2% avg=1.9ms' },
        { id: 'log-h3', timestamp: t(6500), service: 'checkout-service', level: 'INFO', traceId: 'tr-ok-002', pod: 'checkout-6f4a1-r8v2n', message: 'POST /api/v2/checkout status=200 duration=74ms cache_hit_ratio=0.94' },
        { id: 'log-h4', timestamp: t(9000), service: 'postgres-primary', level: 'INFO', traceId: 'tr-ok-002', pod: 'pg-primary-0', message: 'pg_stat_activity active=68/200 wait_events=0 avg_query=12ms' },
      ];
    }

    return [
      { id: 'log-p1', timestamp: t(1200), service: 'auth-service', level: 'INFO', traceId: 'tr-71d0e55a', pod: 'auth-5c8b2-m9t4q', message: 'Session refresh ok duration=3.4ms error_rate=0.04%' },
      { id: 'log-p2', timestamp: t(4000), service: 'payment-worker', level: 'ERROR', traceId: 'tr-71d0e61c', pod: 'pay-wrk-8a19c-p4k7w', message: 'upstream PSP tls handshake timeout host=api.stripe-sim.internal timeout=3000ms attempt=1/5', evidencePin: true },
      { id: 'log-p3', timestamp: t(6500), service: 'payment-worker', level: 'WARN', traceId: 'tr-71d0e61c', pod: 'pay-wrk-8a19c-p4k7w', message: 'retry_policy=SYNC_NO_JITTER max_retries=5 triggered; outbound_rps amplified 4.9x (290 -> 1,420/s)', evidencePin: true },
      { id: 'log-p4', timestamp: t(8900), service: 'checkout-service', level: 'ERROR', traceId: 'tr-71d0e61c', pod: 'checkout-6f4a1-r8v2n', message: 'worker_pool saturated (queue_depth=412/400) waiting on payment-worker/charge_intent', evidencePin: true },
      { id: 'log-p5', timestamp: t(11000), service: 'api-gateway', level: 'ERROR', traceId: 'tr-71d0e61c', pod: 'gw-edge-7d94f-xk2p9', message: 'POST /api/v2/payments/authorize status=504 downstream=payment-worker elapsed=3120ms' },
    ];
  }

  public getMetricDeltas(scenario: ScenarioId): MetricDelta[] {
    if (scenario === 'cache-eviction') {
      return [
        { metric: 'Redis Hit Ratio', service: 'checkout-service', baseline: '94.2%', observed: '6.1%', delta: '-88.1 pp', zScore: -9.8, unit: '%', breached: true },
        { metric: 'API p99 Latency', service: 'api-gateway', baseline: '96 ms', observed: '1,482 ms', delta: '+1,444%', zScore: 11.4, unit: 'ms', breached: true },
        { metric: '5xx Error Rate', service: 'api-gateway', baseline: '0.24%', observed: '8.64%', delta: '+3,500%', zScore: 9.2, unit: '%', breached: true },
        { metric: 'DB Read QPS', service: 'postgres-primary', baseline: '1,290/s', observed: '4,920/s', delta: '+281%', zScore: 6.7, unit: 'qps', breached: true },
        { metric: 'Auth p99 Latency', service: 'auth-service', baseline: '24 ms', observed: '25 ms', delta: '+4.2%', zScore: 0.4, unit: 'ms', breached: false },
      ];
    }
    if (scenario === 'unindexed-query') {
      return [
        { metric: 'PG Pool Utilization', service: 'postgres-primary', baseline: '34%', observed: '100%', delta: '+66 pp', zScore: 12.1, unit: '%', breached: true },
        { metric: 'Query Execution p99', service: 'postgres-primary', baseline: '14 ms', observed: '2,180 ms', delta: '+15,471%', zScore: 14.3, unit: 'ms', breached: true },
        { metric: 'API p99 Latency', service: 'api-gateway', baseline: '96 ms', observed: '2,640 ms', delta: '+2,650%', zScore: 13.5, unit: 'ms', breached: true },
        { metric: '5xx Error Rate', service: 'api-gateway', baseline: '0.24%', observed: '14.8%', delta: '+6,067%', zScore: 11.9, unit: '%', breached: true },
        { metric: 'Auth p99 Latency', service: 'auth-service', baseline: '24 ms', observed: '26 ms', delta: '+8.3%', zScore: 0.6, unit: 'ms', breached: false },
      ];
    }
    if (scenario === 'upstream-rate-limit') {
      return [
        { metric: 'HTTP 429 Upstream Rate', service: 'payment-worker', baseline: '0.0%', observed: '44.5%', delta: '+44.5 pp', zScore: 14.8, unit: '%', breached: true },
        { metric: 'Outbound Request RPS', service: 'payment-worker', baseline: '240/s', observed: '1,210/s', delta: '+404%', zScore: 11.2, unit: 'rps', breached: true },
        { metric: 'API p99 Latency', service: 'api-gateway', baseline: '96 ms', observed: '2,340 ms', delta: '+2,338%', zScore: 12.6, unit: 'ms', breached: true },
        { metric: '5xx Error Rate', service: 'api-gateway', baseline: '0.24%', observed: '11.8%', delta: '+4,817%', zScore: 10.7, unit: '%', breached: true },
        { metric: 'PG Pool Utilization', service: 'postgres-primary', baseline: '34%', observed: '39%', delta: '+5 pp', zScore: 0.7, unit: '%', breached: false },
      ];
    }
    if (scenario === 'ambiguous-signal') {
      return [
        { metric: 'API p99 Latency', service: 'api-gateway', baseline: '96 ms', observed: '465 ms', delta: '+384%', zScore: 4.3, unit: 'ms', breached: true },
        { metric: '5xx Error Rate', service: 'api-gateway', baseline: '0.24%', observed: '3.1%', delta: '+1,192%', zScore: 4.1, unit: '%', breached: true },
        { metric: 'PG Pool Utilization', service: 'postgres-primary', baseline: '34%', observed: 'UNAVAILABLE', delta: 'N/A', zScore: 0, unit: '%', breached: false },
      ];
    }
    if (scenario === 'healthy-baseline') {
      return [
        { metric: 'API p99 Latency', service: 'api-gateway', baseline: '96 ms', observed: '98 ms', delta: '+2.1%', zScore: 0.2, unit: 'ms', breached: false },
        { metric: '5xx Error Rate', service: 'api-gateway', baseline: '0.24%', observed: '0.25%', delta: '+0.01 pp', zScore: 0.1, unit: '%', breached: false },
        { metric: 'PG Pool Utilization', service: 'postgres-primary', baseline: '34%', observed: '35%', delta: '+1 pp', zScore: 0.2, unit: '%', breached: false },
        { metric: 'Auth p99 Latency', service: 'auth-service', baseline: '24 ms', observed: '24 ms', delta: '0.0%', zScore: 0.0, unit: 'ms', breached: false },
      ];
    }
    return [
      { metric: 'PSP Charge p99', service: 'payment-worker', baseline: '112 ms', observed: '4,850 ms', delta: '+4,230%', zScore: 14.1, unit: 'ms', breached: true },
      { metric: 'Outbound Retry RPS', service: 'payment-worker', baseline: '290/s', observed: '1,420/s', delta: '+390%', zScore: 10.6, unit: 'rps', breached: true },
      { metric: 'API p99 Latency', service: 'api-gateway', baseline: '96 ms', observed: '3,120 ms', delta: '+3,150%', zScore: 15.2, unit: 'ms', breached: true },
      { metric: '5xx Error Rate', service: 'api-gateway', baseline: '0.24%', observed: '19.4%', delta: '+7,983%', zScore: 13.8, unit: '%', breached: true },
      { metric: 'PG Pool Utilization', service: 'postgres-primary', baseline: '34%', observed: '54%', delta: '+20 pp', zScore: 1.9, unit: '%', breached: false },
    ];
  }

  public getCommitDiff(scenario: ScenarioId): CommitDiff | null {
    if (scenario === 'cache-eviction') {
      return {
        commitHash: 'c84d9f1a',
        author: 'm.patel@platform-eng',
        timestamp: new Date(Date.now() - 420000).toISOString(),
        service: 'checkout-service',
        repo: 'acme/checkout-config',
        message: 'chore(redis): tighten memory eviction ceiling for cost optimization',
        filesChanged: 2,
        correlated: true,
        diff: `--- a/deploy/prod/redis-cache.yaml
+++ b/deploy/prod/redis-cache.yaml
@@ -14,6 +14,6 @@ cache:
-  maxmemory: "16gb"
-  maxmemoryPolicy: "volatile-lru"
-  defaultTtlSeconds: 3600
+  maxmemory: "4gb"
+  maxmemoryPolicy: "allkeys-random"
+  defaultTtlSeconds: 5`,
      };
    }

    if (scenario === 'unindexed-query') {
      return {
        commitHash: '9f3a2e7d',
        author: 's.lin@orders-team',
        timestamp: new Date(Date.now() - 360000).toISOString(),
        service: 'checkout-service',
        repo: 'acme/checkout-service',
        message: 'feat(orders): add email lookup filter to active checkout history (v4.18.2)',
        filesChanged: 3,
        correlated: true,
        diff: `--- a/src/repositories/orderRepository.ts
+++ b/src/repositories/orderRepository.ts
@@ -41,5 +41,6 @@ export async function findActiveOrders(userId: string, email: string) {
   return db.query(
-    "SELECT id, total_cents, status FROM orders WHERE user_id = $1 ORDER BY created_at DESC LIMIT 20",
-    [userId]
+    "SELECT * FROM orders WHERE LOWER(customer_email) = LOWER($1) ORDER BY created_at DESC",
+    [email]
   );
 }`,
      };
    }

    if (scenario === 'upstream-rate-limit') {
      return {
        commitHash: 'd4f12b9c',
        author: 'r.singh@payments-core',
        timestamp: new Date(Date.now() - 330000).toISOString(),
        service: 'payment-worker',
        repo: 'acme/payment-worker',
        message: 'perf(psp): raise outbound concurrency and bypass local token bucket limiter',
        filesChanged: 2,
        correlated: true,
        diff: `--- a/config/pspRateLimiter.ts
+++ b/config/pspRateLimiter.ts
@@ -5,6 +5,6 @@ export const pspLimiterConfig = {
-  tokenBucketEnabled: true,
-  maxRequestsPerSecond: 240,
-  maxConcurrency: 20,
+  tokenBucketEnabled: false,
+  maxRequestsPerSecond: 1500,
+  maxConcurrency: 120,
 };`,
      };
    }

    if (scenario === 'ambiguous-signal') {
      // Missing commit/config diff evidence
      return null;
    }

    if (scenario === 'healthy-baseline') {
      return {
        commitHash: 'a10e7d44',
        author: 'docs-bot@acme',
        timestamp: new Date(Date.now() - 7200000).toISOString(),
        service: 'api-gateway',
        repo: 'acme/platform-docs',
        message: 'docs(runbook): update on-call escalation phone tree',
        filesChanged: 1,
        correlated: false,
        diff: `--- a/docs/oncall.md
+++ b/docs/oncall.md
@@ -12,2 +12,2 @@
-Primary: Rotation A
+Primary: Rotation B`,
      };
    }

    return {
      commitHash: '5b7e81c4',
      author: 'd.kim@payments-core',
      timestamp: new Date(Date.now() - 300000).toISOString(),
      service: 'payment-worker',
      repo: 'acme/payment-worker',
      message: 'fix(psp): increase synchronous charge retries to reduce transient declines',
      filesChanged: 1,
      correlated: true,
      diff: `--- a/config/pspClient.ts
+++ b/config/pspClient.ts
@@ -8,6 +8,7 @@ export const pspRetryConfig = {
-  maxRetries: 1,
-  backoffStrategy: "exponential-jitter",
-  timeoutMs: 1200,
+  maxRetries: 5,
+  backoffStrategy: "fixed-immediate",
+  timeoutMs: 3000,
+  circuitBreakerEnabled: false,
 };`,
    };
  }

  public getTraces(scenario: ScenarioId): TraceSpan[] {
    if (scenario === 'cache-eviction') {
      return [
        { traceId: 'tr-88a4c1f7', spanId: 'sp-01', service: 'api-gateway', operation: 'GET /api/v2/cart/pricing', durationMs: 1482, status: 'ERROR', offsetMs: 0, detail: 'HTTP 504 Upstream Timeout' },
        { traceId: 'tr-88a4c1f7', spanId: 'sp-02', parentSpanId: 'sp-01', service: 'auth-service', operation: 'VerifyJWT', durationMs: 24, status: 'OK', offsetMs: 8, detail: 'Cache HIT' },
        { traceId: 'tr-88a4c1f7', spanId: 'sp-03', parentSpanId: 'sp-01', service: 'checkout-service', operation: 'pricing.loadCatalog', durationMs: 1390, status: 'ERROR', offsetMs: 36, detail: 'Redis MISS -> DB fallback storm' },
        { traceId: 'tr-88a4c1f7', spanId: 'sp-04', parentSpanId: 'sp-03', service: 'postgres-primary', operation: 'SELECT catalog_pricing', durationMs: 184, status: 'OK', offsetMs: 112, detail: 'Repeated 7x per request' },
      ];
    }

    if (scenario === 'unindexed-query') {
      return [
        { traceId: 'tr-94f2b0c2', spanId: 'sp-11', service: 'api-gateway', operation: 'POST /api/v2/checkout', durationMs: 2640, status: 'ERROR', offsetMs: 0, detail: 'HTTP 503 Service Unavailable' },
        { traceId: 'tr-94f2b0c2', spanId: 'sp-12', parentSpanId: 'sp-11', service: 'auth-service', operation: 'VerifyJWT', durationMs: 25, status: 'OK', offsetMs: 6, detail: 'Healthy' },
        { traceId: 'tr-94f2b0c2', spanId: 'sp-13', parentSpanId: 'sp-11', service: 'checkout-service', operation: 'orders.findByEmail', durationMs: 2510, status: 'ERROR', offsetMs: 34, detail: 'Pool acquire timeout (200/200)' },
        { traceId: 'tr-94f2b0c2', spanId: 'sp-14', parentSpanId: 'sp-13', service: 'postgres-primary', operation: 'Seq Scan orders', durationMs: 2180, status: 'TIMEOUT', offsetMs: 92, detail: 'No index on LOWER(customer_email)' },
      ];
    }

    if (scenario === 'upstream-rate-limit') {
      return [
        { traceId: 'tr-62c9a18f', spanId: 'sp-31', service: 'api-gateway', operation: 'POST /api/v2/checkout', durationMs: 2340, status: 'ERROR', offsetMs: 0, detail: 'HTTP 503 Upstream Quota Exhausted' },
        { traceId: 'tr-62c9a18f', spanId: 'sp-32', parentSpanId: 'sp-31', service: 'auth-service', operation: 'VerifyJWT', durationMs: 21, status: 'OK', offsetMs: 5, detail: 'Healthy' },
        { traceId: 'tr-62c9a18f', spanId: 'sp-33', parentSpanId: 'sp-31', service: 'checkout-service', operation: 'payments.capture', durationMs: 2210, status: 'ERROR', offsetMs: 28, detail: 'Blocked waiting on throttled payment-worker' },
        { traceId: 'tr-62c9a18f', spanId: 'sp-34', parentSpanId: 'sp-33', service: 'payment-worker', operation: 'psp.capture_api (429)', durationMs: 3920, status: 'ERROR', offsetMs: 52, detail: 'HTTP 429 Too Many Requests; Retry-After: 4s' },
      ];
    }

    if (scenario === 'ambiguous-signal') {
      // Missing distributed traces
      return [];
    }

    if (scenario === 'healthy-baseline') {
      return [
        { traceId: 'tr-ok-001', spanId: 'sp-41', service: 'api-gateway', operation: 'GET /api/v2/catalog', durationMs: 88, status: 'OK', offsetMs: 0, detail: 'Nominal HTTP 200' },
        { traceId: 'tr-ok-001', spanId: 'sp-42', parentSpanId: 'sp-41', service: 'auth-service', operation: 'VerifyJWT', durationMs: 19, status: 'OK', offsetMs: 4, detail: 'Cache HIT' },
        { traceId: 'tr-ok-001', spanId: 'sp-43', parentSpanId: 'sp-41', service: 'checkout-service', operation: 'catalog.read', durationMs: 54, status: 'OK', offsetMs: 26, detail: 'Redis HIT' },
      ];
    }

    return [
      { traceId: 'tr-71d0e61c', spanId: 'sp-21', service: 'api-gateway', operation: 'POST /api/v2/payments/authorize', durationMs: 3120, status: 'ERROR', offsetMs: 0, detail: 'HTTP 504 Gateway Timeout' },
      { traceId: 'tr-71d0e61c', spanId: 'sp-22', parentSpanId: 'sp-21', service: 'auth-service', operation: 'VerifyJWT', durationMs: 23, status: 'OK', offsetMs: 5, detail: 'Healthy' },
      { traceId: 'tr-71d0e61c', spanId: 'sp-23', parentSpanId: 'sp-21', service: 'checkout-service', operation: 'payments.authorize', durationMs: 2980, status: 'ERROR', offsetMs: 32, detail: 'Worker queue depth 412/400' },
      { traceId: 'tr-71d0e61c', spanId: 'sp-24', parentSpanId: 'sp-23', service: 'payment-worker', operation: 'psp.charge_intent (retry x5)', durationMs: 4850, status: 'TIMEOUT', offsetMs: 60, detail: 'fixed-immediate loop without circuit breaker' },
    ];
  }
}

export const telemetryStore = new TelemetrySimulatorStore();
