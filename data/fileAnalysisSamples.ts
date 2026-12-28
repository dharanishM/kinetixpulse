import type { DataAnalysisSample } from '../shared/dataFileAnalysis.ts';

export const DATA_FILE_SAMPLES: DataAnalysisSample[] = [
  {
    id: 'sample-redis-eviction',
    label: 'Redis eviction after config change (.log)',
    filename: 'redis-eviction.log',
    format: 'log',
    description: 'Config rollout lowered Redis maxmemory and TTL floor, causing key evictions and API 504 latency spikes.',
    content: `2026-12-28T01:00:05Z INFO service=checkout-service trace_id=tr-r100 GET /api/v2/cart/pricing status=200 p99=94ms cache_hit_ratio=0.94
2026-12-28T01:01:12Z INFO service=checkout-service type=config commit=c84d9f1a config change pushed: deploy/prod/redis-cache.yaml maxmemory=4gb maxmemoryPolicy=allkeys-random defaultTtlSeconds=5
2026-12-28T01:02:04Z WARN service=checkout-service trace_id=tr-r104 redis.evicted_keys spiked to 18440/min policy=allkeys-random ttl_floor=5s
2026-12-28T01:02:18Z ERROR service=checkout-service trace_id=tr-r105 GET /api/v2/cart/pricing cache_hit_ratio=0.06 redis eviction storm falling back to postgres-primary
2026-12-28T01:02:29Z ALERT service=api-gateway trace_id=tr-r105 p99=1482ms error_rate=8.64% threshold exceeded
2026-12-28T01:02:35Z ERROR service=api-gateway trace_id=tr-r105 upstream=checkout-service status=504 Gateway Timeout duration=1482ms`,
  },
  {
    id: 'sample-db-pool',
    label: 'Database pool exhaustion (.log)',
    filename: 'db-pool-exhaustion.log',
    format: 'log',
    description: 'Release deployment introduced an unindexed sequential scan that saturated 100% of PostgreSQL pool slots.',
    content: `2026-12-28T01:10:00Z INFO service=postgres-primary trace_id=tr-d100 pg_stat_activity db_pool=34% avg_query=12ms status=200
2026-12-28T01:11:08Z INFO service=checkout-service type=deploy commit=9f3a2e7d release v4.18.2 deployed: updated findActiveOrders query on public.orders
2026-12-28T01:11:45Z WARN service=postgres-primary trace_id=tr-d104 Seq Scan on orders (rows=14200000) exec=2144ms
2026-12-28T01:12:02Z ERROR service=postgres-primary trace_id=tr-d105 FATAL: remaining connection slots are reserved for non-replication superuser connections active=200/200 db_pool=100%
2026-12-28T01:12:10Z ERROR service=checkout-service trace_id=tr-d106 pg_pool.acquire timeout after 2500ms connection pool exhausted
2026-12-28T01:12:18Z ERROR service=api-gateway trace_id=tr-d106 POST /api/v2/checkout status=503 Service Unavailable p99=2640ms error_rate=14.8%`,
  },
  {
    id: 'sample-rate-limit',
    label: 'Upstream rate limit (.json)',
    filename: 'upstream-rate-limit.json',
    format: 'json',
    description: 'Config push disabled the local token bucket limiter, causing upstream HTTP 429 Too Many Requests bursts.',
    content: JSON.stringify(
      {
        records: [
          {
            timestamp: '2026-12-28T01:20:00Z',
            level: 'INFO',
            service: 'payment-worker',
            trace_id: 'tr-rl-100',
            status_code: 200,
            p99_ms: 112,
            http_429_count: 0,
            message: 'Nominal PSP capture flow within 250 rps quota',
          },
          {
            timestamp: '2026-12-28T01:21:05Z',
            level: 'INFO',
            type: 'config',
            service: 'payment-worker',
            commit: 'd4f12b9c',
            message: 'config change pushed: tokenBucketEnabled=false maxConcurrency=120 maxRequestsPerSecond=1500',
          },
          {
            timestamp: '2026-12-28T01:21:40Z',
            level: 'ERROR',
            service: 'payment-worker',
            trace_id: 'tr-rl-105',
            status_code: 429,
            http_429_count: 412,
            p99_ms: 2340,
            error_rate_pct: 11.8,
            message: 'HTTP 429 Too Many Requests from api.partner-psp.internal quota exceeded retry_after=4s',
          },
          {
            timestamp: '2026-12-28T01:21:55Z',
            level: 'ERROR',
            service: 'checkout-service',
            trace_id: 'tr-rl-105',
            status_code: 503,
            message: 'Payment capture failed: upstream rate limit exhausted token bucket',
          },
        ],
      },
      null,
      2,
    ),
  },
  {
    id: 'sample-schema-drift',
    label: 'Schema drift (.csv)',
    filename: 'schema-drift.csv',
    format: 'csv',
    description: 'Database migration renamed a column while active readers still queried the old column name.',
    content: `timestamp,level,type,service,trace_id,status_code,p99_ms,error_rate_pct,message
2026-12-28T01:30:00Z,INFO,metric,checkout-service,tr-sd-100,200,82,0.2,Nominal order read query
2026-12-28T01:31:10Z,INFO,migration,postgres-primary,tr-sd-101,200,90,0.2,"schema migration 20261228_rename_tier: ALTER TABLE orders RENAME COLUMN customer_tier TO account_tier"
2026-12-28T01:31:25Z,ERROR,log,checkout-service,tr-sd-102,500,640,9.4,"ERROR: column customer_tier does not exist — schema drift mismatch on public.orders"
2026-12-28T01:31:38Z,ERROR,log,api-gateway,tr-sd-102,500,710,10.1,"POST /api/v2/checkout failed HTTP 500 schema mismatch missing column customer_tier"
2026-12-28T01:31:49Z,ALERT,alert,checkout-service,tr-sd-103,500,780,11.2,"SLO burn alert: elevated 5xx rate following schema migration"`,
  },
  {
    id: 'sample-ambiguous',
    label: 'Ambiguous signal (.txt)',
    filename: 'ambiguous-signal.txt',
    format: 'txt',
    description: 'Sparse conflicting warnings without timestamps, trace IDs, or any preceding change record.',
    content: `WARN sporadic latency bump noticed across mixed routes
WARN telemetry exporter dropped batch (agent_queue_full)
INFO auth token check looked normal`,
  },
  {
    id: 'sample-healthy',
    label: 'Healthy traffic (.csv)',
    filename: 'healthy-traffic.csv',
    format: 'csv',
    description: 'Nominal traffic with healthy latencies, low error rates, and zero alerts.',
    content: `timestamp,level,service,trace_id,status_code,p99_ms,error_rate_pct,db_pool_pct,message
2026-12-28T01:40:00Z,INFO,api-gateway,tr-h-001,200,92,0.18,32,Nominal GET /api/v2/catalog
2026-12-28T01:40:30Z,INFO,auth-service,tr-h-001,200,22,0.02,18,JWT cache hit 99.2%
2026-12-28T01:41:00Z,INFO,checkout-service,tr-h-002,200,74,0.12,34,Checkout completed normally cache_hit_ratio=0.95
2026-12-28T01:41:30Z,INFO,postgres-primary,tr-h-002,200,13,0.00,35,Connections healthy 70/200`,
  },
  {
    id: 'sample-multi-case',
    label: 'Combined multi-case suite (### headers, .log)',
    filename: 'multi-case-suite.log',
    format: 'log',
    description: 'Multiple test cases separated by "### " headers, each analyzed independently with isolated evidence.',
    content: `### Case 1: Redis Eviction After Config Push
2026-12-28T01:01:12Z INFO service=checkout-service type=config commit=c84d9f1a config change pushed: maxmemory=4gb maxmemoryPolicy=allkeys-random defaultTtlSeconds=5
2026-12-28T01:02:18Z ERROR service=checkout-service trace_id=tr-m101 redis evicted_keys spiked cache_hit_ratio=0.06 status=504 p99=1480ms 5xx=8.4%

### Case 2: Ambiguous Signal (No Change Record)
WARN sporadic latency bump noticed across mixed routes
{{{malformed fragment

### Case 3: Healthy Traffic Baseline
2026-12-28T01:40:00Z INFO service=api-gateway trace_id=tr-m301 status=200 p99=92ms 5xx=0.18% db_pool=32%`,
  },
];
