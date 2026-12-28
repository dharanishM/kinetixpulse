export type SupportedFileFormat = 'log' | 'txt' | 'csv' | 'json';

export const MAX_DATA_FILE_BYTES = 1024 * 1024; // 1 MB
export const ALLOWED_EXTENSIONS = new Set<string>(['.log', '.txt', '.csv', '.json']);

export type DataApprovalStatus =
  | 'Pending'
  | 'Approved (Manual Handoff Only)'
  | 'Rejected'
  | 'Information Requested';

export interface EvidenceLine {
  lineNumber: number;
  category: 'ERROR' | 'WARN' | 'ALERT' | 'METRIC_BREACH' | 'CHANGE';
  timestamp: string | null;
  text: string;
}

export interface DataAnalysisSample {
  id: string;
  label: string;
  filename: string;
  format: SupportedFileFormat;
  description: string;
  content: string;
}

export interface DataFileApprovalState {
  status: DataApprovalStatus;
  reviewerName: string | null;
  notes: string | null;
  decidedAt: string | null;
  auditHash: string | null;
  automatedExecution: false;
  mutationsApplied: 0;
}

export interface DataFileAnalysisResult {
  reportId: string;
  analyzedAt: string;
  filename: string;
  format: SupportedFileFormat;
  byteSize: number;
  recordCount: number;
  status: 'NO_INCIDENT' | 'INCIDENT_FOUND';
  message: string;
  readOnly: true;
  mutationsExecuted: 0;
  summary: {
    errorLines: number;
    warnLines: number;
    alertLines: number;
    metricBreaches: number;
    changeRecords: number;
    changePrecedesError: boolean;
    hasTimestamps: boolean;
    hasTraceIds: boolean;
  };
  diagnosis?: {
    rootCauseEstablished: boolean;
    faultCategory: string;
    what: string;
    where: string;
    why: string;
    confidenceScore: number;
    confidenceBreakdown: Array<{ label: string; points: number; maxPoints: number; note: string }>;
    missingData: string[];
    evidenceLines: EvidenceLine[];
  };
  remediation?: {
    recommended: boolean;
    proposedFix: string;
    impact: string;
    risk: 'NONE' | 'LOW' | 'MEDIUM' | 'HIGH';
    riskDetails: string;
    validationSteps: string[];
    rollback: string[];
  };
  approval: DataFileApprovalState;
}

interface ParsedEntry {
  lineNumber: number;
  rawText: string;
  lower: string;
  timestampMs: number | null;
  timestampStr: string | null;
  level: 'ERROR' | 'WARN' | 'ALERT' | 'INFO' | 'DEBUG' | 'UNKNOWN';
  service: string | null;
  isError: boolean;
  isWarn: boolean;
  isAlert: boolean;
  isMetricBreach: boolean;
  breachDetail: string | null;
  isChange: boolean;
  hasTraceId: boolean;
  statusCode: number | null;
}

const ISO_TS_RE = /\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?/;
const CLOCK_TS_RE = /\b(\d{2}:\d{2}:\d{2})\b/;
const TRACE_RE = /\b(trace[_-]?id|tr-[a-z0-9-]+|span[_-]?id|req[_-]?id|request[_-]?id)\b/i;
const SERVICE_KV_RE = /\b(?:service|svc|app|component)=["']?([a-zA-Z0-9._-]+)["']?/i;
const SERVICE_NAME_RE =
  /\b(api-gateway|auth-service|checkout-service|payment-worker|postgres-primary|redis-cache|order-service|orders-db|billing-api|user-service|inventory-service|worker-pool)\b/i;
const HTTP_STATUS_RE = /\b(?:status|code|http)[=:\s"]+([1-5]\d{2})\b/i;

const CHANGE_RE =
  /\b(commit|deploy(?:ed|ment)?|config(?:\s+change|\s+push|\s+update)?|rollout|release|migration|migrate|alter\s+table|schema\s+(?:change|update|migration|push)|feature\s+flag|env_change|patch|pushed|applied\s+manifest|maxmemory|ttl\s*=|tokenbucketenabled|maxconcurrency)\b/i;

const ERROR_KEYWORDS_RE =
  /\b(fatal|panic|exception|timeout|timed\s+out|exhausted|saturated|deadlock|does\s+not\s+exist|unknown\s+column|undefined\s+column|schema\s+mismatch|schema\s+drift|type\s+mismatch|missing\s+column|oom|out\s+of\s+memory|too\s+many\s+requests|rate[\s_-]?limit(?:ed)?|quota\s+exceeded|circuit[\s_-]?breaker[\s:=]+open|eviction\s+storm|evicted_keys\s+spiked|remaining\s+connection\s+slots|connection\s+refused|econnreset|unavailable|504\s+gateway|503\s+service|502\s+bad\s+gateway|500\s+internal|http\s+429)\b/i;

const WARN_AMBIGUOUS_RE = /\b(warn(?:ing)?|degraded|sporadic|flaky|dropped\s+batch|queue_full|slow\s+query|high\s+latency|retry(?:ing)?)\b/i;
const ALERT_LEVEL_RE = /\b(alert|breach|threshold\s+exceeded|slo\s+burn|sev[123]|p[01]\s+alert|paging)\b/i;

function getExtension(filename?: string): string | null {
  if (!filename || !filename.trim()) return null;
  const trimmed = filename.trim().toLowerCase();
  const idx = trimmed.lastIndexOf('.');
  if (idx === -1) return '';
  return trimmed.slice(idx);
}

export function detectFormat(content: string, filename?: string): SupportedFileFormat {
  const ext = getExtension(filename);
  if (ext === '.json') return 'json';
  if (ext === '.csv') return 'csv';
  if (ext === '.log') return 'log';
  if (ext === '.txt') return 'txt';

  const trimmed = content.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      JSON.parse(trimmed);
      return 'json';
    } catch {
      // fall through
    }
  }
  const firstLine = trimmed.split(/\r?\n/)[0] ?? '';
  if (firstLine.includes(',') && firstLine.split(',').length >= 3 && /timestamp|time|service|level|status|latency|error|message/i.test(firstLine)) {
    return 'csv';
  }
  return 'log';
}

export function validateDataFileInput(content: string, filename?: string): {
  ok: boolean;
  error?: string;
  format?: SupportedFileFormat;
  byteSize: number;
} {
  if (typeof content !== 'string') {
    return { ok: false, error: 'Unreadable input: content must be valid UTF-8 text.', byteSize: 0 };
  }

  const ext = getExtension(filename);
  if (ext !== null && !ALLOWED_EXTENSIONS.has(ext)) {
    return {
      ok: false,
      error: `Unsupported file type "${ext || filename}". Upload a .log, .txt, .csv, or .json file.`,
      byteSize: new TextEncoder().encode(content).length,
    };
  }

  const byteSize = new TextEncoder().encode(content).length;
  if (byteSize > MAX_DATA_FILE_BYTES) {
    return {
      ok: false,
      error: `File is too large (${(byteSize / (1024 * 1024)).toFixed(2)} MB). Maximum allowed size is 1.00 MB.`,
      byteSize,
    };
  }

  if (content.trim().length === 0) {
    return {
      ok: false,
      error: 'The file or pasted input is empty. Upload a populated file or select a sample dataset.',
      byteSize,
    };
  }

  // Reject binary/unreadable payloads containing null bytes or excessive control characters
  let controlCount = 0;
  for (let i = 0; i < Math.min(content.length, 4096); i++) {
    const code = content.charCodeAt(i);
    if (code === 0 || code === 65533) {
      return {
        ok: false,
        error: 'The file appears to be binary or unreadable. Please provide plain-text UTF-8 data.',
        byteSize,
      };
    }
    if (code < 32 && code !== 9 && code !== 10 && code !== 13) {
      controlCount += 1;
    }
  }
  if (controlCount > 12) {
    return {
      ok: false,
      error: 'The file contains too many non-printable control characters and cannot be safely parsed.',
      byteSize,
    };
  }

  const format = detectFormat(content, filename);
  if (format === 'json') {
    try {
      JSON.parse(content);
    } catch (err) {
      return {
        ok: false,
        error: `Unreadable JSON file: ${err instanceof Error ? err.message : 'invalid JSON syntax'}.`,
        byteSize,
      };
    }
  }

  return { ok: true, format, byteSize };
}

function parseTimestamp(text: string): { str: string | null; ms: number | null } {
  const iso = text.match(ISO_TS_RE);
  if (iso) {
    const normalized = iso[0].includes('T') ? iso[0] : iso[0].replace(' ', 'T');
    const parsed = Date.parse(normalized);
    if (!Number.isNaN(parsed)) {
      return { str: iso[0], ms: parsed };
    }
  }
  const clock = text.match(CLOCK_TS_RE);
  if (clock) {
    const [hh, mm, ss] = clock[1].split(':').map(Number);
    return { str: clock[1], ms: Date.UTC(2026, 0, 1, hh, mm, ss) };
  }
  return { str: null, ms: null };
}

function detectLevel(text: string, explicitLevel?: string): ParsedEntry['level'] {
  const source = (explicitLevel || '').trim().toUpperCase();
  if (source) {
    if (['ERROR', 'ERR', 'FATAL', 'CRITICAL', 'CRIT', 'PANIC', 'SEVERE'].includes(source)) return 'ERROR';
    if (['ALERT', 'BREACH', 'PAGE'].includes(source)) return 'ALERT';
    if (['WARN', 'WARNING'].includes(source)) return 'WARN';
    if (['INFO', 'OK', 'NOMINAL', 'NOTICE'].includes(source)) return 'INFO';
    if (['DEBUG', 'TRACE'].includes(source)) return 'DEBUG';
  }
  if (/\b(FATAL|CRITICAL|ERROR|ERR|PANIC)\b/.test(text)) return 'ERROR';
  if (/\b(ALERT|BREACH|SLO_BURN|P0_ALERT|P1_ALERT)\b/.test(text)) return 'ALERT';
  if (/\b(WARN|WARNING)\b/.test(text)) return 'WARN';
  if (/\b(INFO|OK|NOMINAL)\b/.test(text)) return 'INFO';
  if (/\b(DEBUG|TRACE)\b/.test(text)) return 'DEBUG';
  return 'UNKNOWN';
}

function evaluateMetricBreach(obj: Record<string, unknown>, rawText: string): { breached: boolean; detail: string | null } {
  const reasons: string[] = [];

  for (const [k, v] of Object.entries(obj)) {
    const key = k.toLowerCase();
    const num = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : Number.NaN;
    if (Number.isNaN(num)) continue;

    if ((key.includes('p99') || key.includes('latency_ms') || key === 'latency') && num > 320) {
      reasons.push(`${k}=${num} (>320ms)`);
    } else if ((key.includes('error_rate') || key.includes('err_rate') || key.includes('5xx_rate') || key.includes('five_xx')) && num > 2.5) {
      reasons.push(`${k}=${num}% (>2.5%)`);
    } else if ((key.includes('db_pool') || key.includes('pool_pct') || key.includes('pool_util')) && num >= 85) {
      reasons.push(`${k}=${num}% (>=85%)`);
    } else if ((key.includes('429') || key.includes('rate_limit_hits')) && num > 0) {
      reasons.push(`${k}=${num} (>0)`);
    } else if ((key.includes('evict') && key.includes('min')) && num > 500) {
      reasons.push(`${k}=${num}/min (>500)`);
    } else if ((key.includes('cache_hit') || key.includes('hit_ratio')) && ((num <= 1 && num < 0.5) || (num > 1 && num < 50))) {
      reasons.push(`${k}=${num} (<50%)`);
    } else if ((key === 'status' || key === 'status_code' || key === 'http_status') && (num === 429 || num >= 500)) {
      reasons.push(`HTTP ${num}`);
    }
  }

  // Also check inline key=value metric breaches in raw log lines
  const p99Inline = rawText.match(/\bp99(?:_latency|_ms)?[=:\s]+(\d+(?:\.\d+)?)\s*ms\b/i);
  if (p99Inline && Number(p99Inline[1]) > 320) {
    reasons.push(`p99=${p99Inline[1]}ms`);
  }
  const errInline = rawText.match(/\berror_rate(?:_pct)?[=:\s]+(\d+(?:\.\d+)?)\s*%?/i);
  if (errInline && Number(errInline[1]) > 2.5) {
    reasons.push(`error_rate=${errInline[1]}%`);
  }
  const poolInline = rawText.match(/\b(?:db_pool|pool_pct|pool_util)[=:\s]+(\d+(?:\.\d+)?)\s*%/i);
  if (poolInline && Number(poolInline[1]) >= 85) {
    reasons.push(`db_pool=${poolInline[1]}%`);
  }
  const hitInline = rawText.match(/\bcache_hit_ratio[=:\s]+(0?\.\d+)\b/i);
  if (hitInline && Number(hitInline[1]) < 0.5) {
    reasons.push(`cache_hit_ratio=${hitInline[1]}`);
  }

  return {
    breached: reasons.length > 0,
    detail: reasons.length > 0 ? Array.from(new Set(reasons)).join(', ') : null,
  };
}

function buildEntry(params: {
  lineNumber: number;
  rawText: string;
  explicitTs?: string;
  explicitLevel?: string;
  explicitService?: string;
  explicitType?: string;
  obj?: Record<string, unknown>;
}): ParsedEntry {
  const { lineNumber, rawText, explicitTs, explicitLevel, explicitService, explicitType, obj } = params;
  const lower = rawText.toLowerCase();
  const ts = explicitTs ? parseTimestamp(explicitTs) : parseTimestamp(rawText);
  const level = detectLevel(rawText, explicitLevel);
  const svcMatch = rawText.match(SERVICE_KV_RE) ?? rawText.match(SERVICE_NAME_RE);
  const service = explicitService?.trim() || svcMatch?.[1] || null;
  const statusMatch = rawText.match(HTTP_STATUS_RE);
  const statusCode = statusMatch ? Number(statusMatch[1]) : null;
  const metricCheck = evaluateMetricBreach(obj ?? {}, rawText);

  const typeStr = (explicitType || '').toLowerCase();
  const explicitChangeType = ['change', 'deploy', 'deployment', 'commit', 'config', 'migration', 'release', 'rollout'].includes(typeStr);
  const isChange =
    explicitChangeType ||
    (CHANGE_RE.test(rawText) &&
      // Avoid classifying an error line that merely complains about a missing column as a change record unless it's actually a change/deploy/commit/alter
      (level === 'INFO' ||
        level === 'UNKNOWN' ||
        /\b(commit|deploy|config\s+(?:push|change|update)|migration|alter\s+table|rollout|release\s+v\d|pushed|applied)\b/i.test(rawText)));

  const hasBenignStatusOnly =
    (statusCode === 200 || statusCode === 201 || statusCode === 204 || statusCode === 304) &&
    !ERROR_KEYWORDS_RE.test(rawText) &&
    !metricCheck.breached;

  const isStatusFault = statusCode !== null && (statusCode >= 500 || statusCode === 429);
  const isKeywordFault = ERROR_KEYWORDS_RE.test(rawText) && !/\b(0\s+errors|errors=0|no\s+errors|none)\b/i.test(rawText);

  const isError =
    !hasBenignStatusOnly &&
    (level === 'ERROR' || isStatusFault || (level !== 'INFO' && level !== 'DEBUG' && isKeywordFault));

  const isAlert = level === 'ALERT' || (level !== 'INFO' && ALERT_LEVEL_RE.test(rawText) && !isChange);
  const isWarn = level === 'WARN' || (!isError && !isAlert && !isChange && level !== 'INFO' && WARN_AMBIGUOUS_RE.test(rawText));

  return {
    lineNumber,
    rawText: rawText.trim(),
    lower,
    timestampMs: ts.ms,
    timestampStr: ts.str,
    level,
    service,
    isError,
    isWarn,
    isAlert,
    isMetricBreach: metricCheck.breached,
    breachDetail: metricCheck.detail,
    isChange,
    hasTraceId: TRACE_RE.test(rawText),
    statusCode,
  };
}

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function parseEntries(content: string, format: SupportedFileFormat): ParsedEntry[] {
  if (format === 'json') {
    const parsed = JSON.parse(content) as unknown;
    let items: unknown[] = [];
    if (Array.isArray(parsed)) {
      items = parsed;
    } else if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      const listCandidate =
        obj.events ?? obj.logs ?? obj.records ?? obj.metrics ?? obj.entries ?? obj.items ?? obj.data;
      if (Array.isArray(listCandidate)) {
        items = listCandidate;
      } else {
        items = [obj];
      }
    }
    return items.map((item, idx) => {
      if (typeof item === 'string') {
        return buildEntry({ lineNumber: idx + 1, rawText: item });
      }
      if (item && typeof item === 'object') {
        const rec = item as Record<string, unknown>;
        const raw = JSON.stringify(rec);
        const tsVal = rec.timestamp ?? rec.ts ?? rec.time ?? rec.date;
        const levelVal = rec.level ?? rec.severity;
        const svcVal = rec.service ?? rec.component ?? rec.app;
        const typeVal = rec.type ?? rec.event_type ?? rec.kind;
        return buildEntry({
          lineNumber: idx + 1,
          rawText: raw,
          explicitTs: typeof tsVal === 'string' ? tsVal : undefined,
          explicitLevel: typeof levelVal === 'string' ? levelVal : undefined,
          explicitService: typeof svcVal === 'string' ? svcVal : undefined,
          explicitType: typeof typeVal === 'string' ? typeVal : undefined,
          obj: rec,
        });
      }
      return buildEntry({ lineNumber: idx + 1, rawText: String(item) });
    });
  }

  const rawLines = content.split(/\r?\n/);

  if (format === 'csv') {
    const nonEmpty = rawLines
      .map((text, idx) => ({ text, lineNumber: idx + 1 }))
      .filter((l) => l.text.trim().length > 0);
    if (nonEmpty.length === 0) return [];
    const headers = parseCsvLine(nonEmpty[0].text).map((h) => h.trim());
    const entries: ParsedEntry[] = [];
    for (let i = 1; i < nonEmpty.length; i++) {
      const cols = parseCsvLine(nonEmpty[i].text);
      const obj: Record<string, unknown> = {};
      headers.forEach((h, colIdx) => {
        const rawVal = cols[colIdx] ?? '';
        const maybeNum = rawVal !== '' ? Number(rawVal) : Number.NaN;
        obj[h] = !Number.isNaN(maybeNum) && /^-?\d+(?:\.\d+)?$/.test(rawVal) ? maybeNum : rawVal;
      });
      const tsVal = (obj.timestamp ?? obj.ts ?? obj.time ?? obj.date) as string | undefined;
      const levelVal = (obj.level ?? obj.severity) as string | undefined;
      const svcVal = (obj.service ?? obj.component ?? obj.app) as string | undefined;
      const typeVal = (obj.type ?? obj.event_type ?? obj.kind) as string | undefined;
      entries.push(
        buildEntry({
          lineNumber: nonEmpty[i].lineNumber,
          rawText: nonEmpty[i].text,
          explicitTs: typeof tsVal === 'string' ? tsVal : undefined,
          explicitLevel: typeof levelVal === 'string' ? levelVal : undefined,
          explicitService: typeof svcVal === 'string' ? svcVal : undefined,
          explicitType: typeof typeVal === 'string' ? typeVal : undefined,
          obj,
        }),
      );
    }
    return entries;
  }

  return rawLines
    .map((text, idx) => ({ text, lineNumber: idx + 1 }))
    .filter((l) => l.text.trim().length > 0)
    .map((l) => buildEntry({ lineNumber: l.lineNumber, rawText: l.text }));
}

interface MechanismScore {
  id: 'redis-eviction' | 'db-pool' | 'rate-limit' | 'schema-drift' | 'unknown';
  label: string;
  score: number;
  matches: string[];
}

function classifyMechanism(entries: ParsedEntry[]): MechanismScore {
  const signalEntries = entries.filter((e) => e.isError || e.isAlert || e.isMetricBreach || e.isWarn || e.isChange);
  const corpus = signalEntries.map((e) => e.lower).join('\n');

  const countHits = (patterns: RegExp[]): { score: number; matches: string[] } => {
    let score = 0;
    const matches: string[] = [];
    for (const re of patterns) {
      const m = corpus.match(re);
      if (m) {
        score += 1;
        matches.push(m[0]);
      }
    }
    return { score, matches };
  };

  const redis = countHits([
    /\bredis\b/,
    /\bevict(?:ed|ion|ions)?\b/,
    /\ballkeys-random\b|\bmaxmemory\b/,
    /\bcache_hit(?:_ratio)?\b|\bcache\s+miss\b/,
    /\bttl(?:_floor|seconds)?\b/,
  ]);
  const dbPool = countHits([
    /\bpostgres|\bpg_pool|\bpg_stat_activity\b/,
    /\bconnection\s+pool\b|\bremaining\s+connection\s+slots\b|\bpool\s+exhaust(?:ed|ion)\b/,
    /\bactive\s*=\s*200|\bdb_pool[=:\s]+(?:9\d|100)|\bpool_pct[,":\s]+(?:9\d|100)\b/,
    /\bseq(?:uential)?\s+scan\b|\bdeadlock\b/,
    /\b503\b/,
  ]);
  const rateLimit = countHits([
    /\b429\b|\btoo\s+many\s+requests\b/,
    /\brate[\s_-]?limit(?:er|ed|ing)?\b/,
    /\btoken[\s_-]?bucket\b/,
    /\bretry[_-]?after\b/,
    /\bquota\s+exceeded\b|\bthrottl(?:ed|ing)\b/,
  ]);
  const schemaDrift = countHits([
    /\bschema(?:\s+drift|\s+mismatch|\s+change|\s+migration)?\b/,
    /\bdoes\s+not\s+exist\b|\bunknown\s+column\b|\bundefined\s+column\b|\bmissing\s+column\b|\bno\s+such\s+column\b/,
    /\balter\s+table\b|\brename\s+column\b|\bdrop\s+column\b/,
    /\bmigration\b|\bcontract\s+mismatch\b|\btype\s+mismatch\b|\bfield\s+missing\b/,
  ]);

  const candidates: MechanismScore[] = [
    { id: 'redis-eviction' as const, label: 'Redis Cache Eviction Storm', ...redis },
    { id: 'db-pool' as const, label: 'Database Connection Pool Exhaustion', ...dbPool },
    { id: 'rate-limit' as const, label: 'Upstream Rate Limit (HTTP 429)', ...rateLimit },
    { id: 'schema-drift' as const, label: 'Schema Drift / Breaking Column Change', ...schemaDrift },
  ].sort((a, b) => b.score - a.score);

  const top = candidates[0];
  if (!top || top.score < 2) {
    return { id: 'unknown', label: 'Unclassified / Ambiguous Signal', score: top?.score ?? 0, matches: top?.matches ?? [] };
  }
  return top;
}

function buildRemediation(
  mechanism: MechanismScore['id'],
  primaryService: string,
  precedingChangeLine: EvidenceLine | null,
): NonNullable<DataFileAnalysisResult['remediation']> {
  const changeRef = precedingChangeLine ? ` (line ${precedingChangeLine.lineNumber})` : '';

  if (mechanism === 'redis-eviction') {
    return {
      recommended: true,
      proposedFix: `Revert the Redis cache configuration change${changeRef} to restore sufficient maxmemory, volatile-lru eviction policy, and a healthy TTL floor (for example >= 3600s).`,
      impact: 'Restores cache hit ratio, removes fallback read amplification on the database, and stabilizes API p99 latency.',
      risk: 'MEDIUM',
      riskDetails: 'Increasing memory allocation raises Redis node cost; expect a brief warm-up window as hot keys repopulate.',
      validationSteps: [
        'Verify evicted_keys/min drops near baseline (< 25/min) for 3 consecutive minutes.',
        'Confirm cache hit ratio climbs back above 90% and API 5xx/504 errors return to 0.',
        'Check read-only database QPS returns to pre-incident levels.',
      ],
      rollback: [
        'Re-apply the last known good Redis manifest revision while preserving volatile-lru to prevent eviction storms.',
        'Add read replicas or horizontal app capacity temporarily if cold-cache reads spike latency.',
        'Escalate to platform SRE before attempting any further TTL reductions.',
      ],
    };
  }

  if (mechanism === 'db-pool') {
    return {
      recommended: true,
      proposedFix: `Roll back the recent query/service release${changeRef} that triggered pool exhaustion, then add the required index concurrently before re-enabling the feature.`,
      impact: 'Frees saturated database connection slots, stops checkout/API 503 timeouts, and lowers database CPU saturation.',
      risk: 'HIGH',
      riskDetails: 'Rolling back temporarily disables the newly introduced query feature; building a concurrent index adds temporary disk I/O.',
      validationSteps: [
        'Confirm active DB connections fall below 50% of max pool slots via read-only pg_stat_activity.',
        'Verify EXPLAIN shows an index scan rather than a sequential scan on the target table.',
        'Monitor API 503 error rate returning to baseline (< 0.5%).',
      ],
      rollback: [
        'If pool utilization remains above 85% after rollback, inspect for lingering long-running queries.',
        'Keep the feature flag disabled and verify any concurrently built index is marked valid before re-enabling.',
        'Clear application queue backlogs carefully before ramping traffic back up.',
      ],
    };
  }

  if (mechanism === 'rate-limit') {
    return {
      recommended: true,
      proposedFix: `Revert the outbound concurrency/rate-limiter change${changeRef} to re-enable client-side token-bucket shaping within the upstream partner quota.`,
      impact: 'Eliminates HTTP 429 bursts, drains outbound retry queues, and restores downstream API throughput.',
      risk: 'MEDIUM',
      riskDetails: 'Re-applying the rate cap may briefly queue bursty requests; ensure idempotency keys are active before draining queues.',
      validationSteps: [
        'Confirm upstream HTTP 429 rate falls to 0% for at least 3 minutes.',
        'Verify outbound request rate stays at or below the partner quota ceiling.',
        'Check queue backlog drains and downstream 503 latency clears.',
      ],
      rollback: [
        'Pause non-critical batch traffic manually if the request queue continues to grow.',
        'Confirm contractual quota headroom with the upstream provider before lifting the local rate cap.',
        'Shift overflow traffic to a secondary provider region if available.',
      ],
    };
  }

  return {
    recommended: true,
    proposedFix: `Roll back or pause the breaking schema migration${changeRef} and restore backward-compatible expand-and-contract columns so active readers on ${primaryService} succeed.`,
    impact: 'Eliminates missing-column / schema-mismatch 500 errors and restores normal read/write request handling.',
    risk: 'HIGH',
    riskDetails: 'Schema rollbacks must avoid dropping newly written data; verify whether an additive alias/view or dual-write column is safer than a destructive revert.',
    validationSteps: [
      'Confirm zero missing-column or schema-mismatch errors appear in application logs for 5 minutes.',
      'Verify read-only SELECT checks confirm expected column names and types exist.',
      'Confirm HTTP 500 error rate on affected endpoints drops to baseline.',
    ],
    rollback: [
      'Prefer an additive compatibility view/column over destructive drops if writes occurred after the migration.',
      'Roll back application readers to the matching schema version if forward migration cannot be reversed cleanly.',
      'Re-run contract tests in staging before retrying the migration.',
    ],
  };
}

export function analyzeDataFile(
  content: string,
  filename?: string,
): { ok: true; result: DataFileAnalysisResult } | { ok: false; error: string } {
  const validation = validateDataFileInput(content, filename);
  if (!validation.ok || !validation.format) {
    return { ok: false, error: validation.error || 'Invalid input file.' };
  }

  const format = validation.format;
  const safeFilename = filename?.trim() || `pasted-input.${format}`;
  const entries = parseEntries(content, format);

  const errorEntries = entries.filter((e) => e.isError);
  const warnEntries = entries.filter((e) => e.isWarn && !e.isError && !e.isAlert);
  const alertEntries = entries.filter((e) => e.isAlert && !e.isError);
  const breachEntries = entries.filter((e) => e.isMetricBreach);
  const changeEntries = entries.filter((e) => e.isChange);
  const hasTimestamps = entries.some((e) => e.timestampMs !== null);
  const hasTraceIds = entries.some((e) => e.hasTraceId);

  const faultEntries = entries.filter((e) => e.isError || e.isAlert || e.isMetricBreach || e.isWarn);
  const hardFaultEntries = entries.filter((e) => e.isError || e.isAlert || e.isMetricBreach);

  // Determine if a change record chronologically precedes the earliest error/alert/breach
  const firstFaultTs = hardFaultEntries
    .map((e) => e.timestampMs)
    .filter((t): t is number => t !== null)
    .sort((a, b) => a - b)[0] ?? null;

  const firstFaultLine = hardFaultEntries[0]?.lineNumber ?? faultEntries[0]?.lineNumber ?? Number.POSITIVE_INFINITY;

  const precedingChanges = changeEntries.filter((c) => {
    if (c.timestampMs !== null && firstFaultTs !== null) {
      return c.timestampMs <= firstFaultTs;
    }
    return c.lineNumber < firstFaultLine;
  });

  const changePrecedesError = precedingChanges.length > 0 && hardFaultEntries.length > 0;
  const reportId = `DFA-${Date.now().toString(36).toUpperCase()}-${Math.floor(100 + Math.random() * 899)}`;
  const analyzedAt = new Date().toISOString();

  // No errors, alerts, warnings, or metric breaches -> No incident found
  if (faultEntries.length === 0) {
    return {
      ok: true,
      result: {
        reportId,
        analyzedAt,
        filename: safeFilename,
        format,
        byteSize: validation.byteSize,
        recordCount: entries.length,
        status: 'NO_INCIDENT',
        message: 'No incident found',
        readOnly: true,
        mutationsExecuted: 0,
        summary: {
          errorLines: 0,
          warnLines: 0,
          alertLines: 0,
          metricBreaches: 0,
          changeRecords: changeEntries.length,
          changePrecedesError: false,
          hasTimestamps,
          hasTraceIds,
        },
        approval: {
          status: 'Pending',
          reviewerName: null,
          notes: null,
          decidedAt: null,
          auditHash: null,
          automatedExecution: false,
          mutationsApplied: 0,
        },
      },
    };
  }

  // Determine primary affected service from fault lines (fallback to all entries)
  const serviceCounts = new Map<string, number>();
  const servicePool = hardFaultEntries.length > 0 ? hardFaultEntries : faultEntries;
  for (const e of servicePool) {
    if (e.service) {
      serviceCounts.set(e.service, (serviceCounts.get(e.service) ?? 0) + 1);
    }
  }
  const primaryService =
    Array.from(serviceCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'unspecified service';

  const mechanism = classifyMechanism(entries);

  // Collect missing data honestly
  const missingData: string[] = [];
  if (hardFaultEntries.length === 0) {
    missingData.push('ERROR/CRITICAL log lines or breached metric records (only WARN entries found)');
  }
  if (!changePrecedesError) {
    missingData.push(
      changeEntries.length === 0
        ? 'Preceding change record (commit, deploy, config push, or migration)'
        : 'Change record timestamped before the earliest error',
    );
  }
  if (!hasTimestamps) {
    missingData.push('Timestamps on log lines / records for chronological ordering');
  }
  if (!hasTraceIds) {
    missingData.push('Distributed trace or request IDs for cross-service attribution');
  }
  if (mechanism.id === 'unknown') {
    missingData.push('Specific fault signature (e.g., HTTP status codes, DB wait events, cache metrics, or schema errors)');
  }

  // Root cause is NOT established if evidence is weak or no change record precedes the error
  const rootCauseEstablished =
    hardFaultEntries.length > 0 &&
    changePrecedesError &&
    mechanism.id !== 'unknown' &&
    mechanism.score >= 2;

  // Build exact verbatim evidence lines
  const evidenceLines: EvidenceLine[] = [];
  const pushEvidence = (e: ParsedEntry, category: EvidenceLine['category']) => {
    if (evidenceLines.some((item) => item.lineNumber === e.lineNumber)) return;
    evidenceLines.push({
      lineNumber: e.lineNumber,
      category,
      timestamp: e.timestampStr,
      text: e.rawText.slice(0, 420),
    });
  };

  for (const c of precedingChanges.slice(0, 2)) pushEvidence(c, 'CHANGE');
  for (const e of errorEntries.slice(0, 4)) pushEvidence(e, 'ERROR');
  for (const a of alertEntries.slice(0, 2)) pushEvidence(a, 'ALERT');
  for (const b of breachEntries.slice(0, 3)) pushEvidence(b, 'METRIC_BREACH');
  if (evidenceLines.length < 4) {
    for (const w of warnEntries.slice(0, 4 - evidenceLines.length)) pushEvidence(w, 'WARN');
  }
  evidenceLines.sort((a, b) => a.lineNumber - b.lineNumber);

  // Calibrated confidence strictly derived from real evidence
  const breakdown: NonNullable<DataFileAnalysisResult['diagnosis']>['confidenceBreakdown'] = [
    {
      label: 'Fault signal strength',
      points: hardFaultEntries.length >= 2 ? 30 : hardFaultEntries.length === 1 ? 18 : 8,
      maxPoints: 30,
      note:
        hardFaultEntries.length > 0
          ? `${hardFaultEntries.length} error/alert/breach record(s) matched in uploaded data.`
          : `Only ${warnEntries.length} warning line(s) found; no hard errors or alerts.`,
    },
    {
      label: 'Preceding change record',
      points: changePrecedesError ? 35 : 0,
      maxPoints: 35,
      note: changePrecedesError
        ? `${precedingChanges.length} change record(s) precede the earliest error.`
        : 'No deployment, config, commit, or migration record precedes the error.',
    },
    {
      label: 'Signature specificity',
      points: mechanism.id !== 'unknown' ? Math.min(20, mechanism.score * 5 + 5) : 4,
      maxPoints: 20,
      note:
        mechanism.id !== 'unknown'
          ? `Matched ${mechanism.label} via tokens: ${mechanism.matches.join(', ')}.`
          : 'Signals do not uniquely identify a single failure mechanism.',
    },
    {
      label: 'Timestamps & trace IDs',
      points: (hasTimestamps ? 8 : 0) + (hasTraceIds ? 7 : 0),
      maxPoints: 15,
      note: `${hasTimestamps ? 'Timestamps present' : 'Timestamps missing'}; ${hasTraceIds ? 'trace/request IDs present' : 'trace/request IDs missing'}.`,
    },
  ];

  const rawScore = breakdown.reduce((acc, f) => acc + f.points, 0);
  const confidenceScore = rootCauseEstablished ? Math.min(98, rawScore) : Math.min(44, rawScore);

  const precedingChangeEvidence = evidenceLines.find((l) => l.category === 'CHANGE') ?? null;

  const whereText =
    serviceCounts.size > 0
      ? `${primaryService}${serviceCounts.size > 1 ? ` (also observed: ${Array.from(serviceCounts.keys()).filter((s) => s !== primaryService).slice(0, 3).join(', ')})` : ''}`
      : 'Unlocalized (no service identifier found in uploaded data)';

  const breachSummary = breachEntries
    .map((b) => b.breachDetail)
    .filter(Boolean)
    .slice(0, 3)
    .join('; ');

  const whatText = rootCauseEstablished
    ? `${mechanism.label}: ${errorEntries.length} error(s), ${alertEntries.length} alert(s), and ${breachEntries.length} metric breach(es) detected${breachSummary ? ` (${breachSummary})` : ''}.`
    : `Root cause is not established. Observed ${errorEntries.length} error(s), ${alertEntries.length} alert(s), ${breachEntries.length} metric breach(es), and ${warnEntries.length} warning(s) without sufficient causal evidence.`;

  const whyText = rootCauseEstablished
    ? `Change record on line ${precedingChangeEvidence?.lineNumber ?? 'n/a'} preceded the first failure and correlates with ${mechanism.label.toLowerCase()} signatures (${mechanism.matches.join(', ')}).`
    : `Root cause is not established because ${missingData.join('; ')}. Do not apply production changes until the missing evidence is collected.`;

  const remediation: NonNullable<DataFileAnalysisResult['remediation']> = rootCauseEstablished
    ? buildRemediation(mechanism.id, primaryService, precedingChangeEvidence)
    : {
        recommended: false,
        proposedFix:
          'No fix recommended. Root cause is not established due to weak evidence or no preceding change record. Collect the missing data before taking any remediation action.',
        impact: 'No change proposed; prevents risky or unrelated rollbacks.',
        risk: 'HIGH',
        riskDetails: 'Acting without a confirmed root cause or preceding change record carries a high risk of unnecessary downtime or worsening an unrelated issue.',
        validationSteps: [
          'Gather the missing evidence listed in the Diagnosis section.',
          'Re-run Data File Analysis once complete logs, metrics, trace IDs, and change history are attached.',
        ],
        rollback: ['No rollback required because no fix is recommended or applied.'],
      };

  return {
    ok: true,
    result: {
      reportId,
      analyzedAt,
      filename: safeFilename,
      format,
      byteSize: validation.byteSize,
      recordCount: entries.length,
      status: 'INCIDENT_FOUND',
      message: rootCauseEstablished
        ? `Incident analyzed — ${mechanism.label}`
        : 'Root cause is not established — insufficient evidence',
      readOnly: true,
      mutationsExecuted: 0,
      summary: {
        errorLines: errorEntries.length,
        warnLines: warnEntries.length,
        alertLines: alertEntries.length,
        metricBreaches: breachEntries.length,
        changeRecords: changeEntries.length,
        changePrecedesError,
        hasTimestamps,
        hasTraceIds,
      },
      diagnosis: {
        rootCauseEstablished,
        faultCategory: mechanism.label,
        what: whatText,
        where: whereText,
        why: whyText,
        confidenceScore,
        confidenceBreakdown: breakdown,
        missingData,
        evidenceLines,
      },
      remediation,
      approval: {
        status: 'Pending',
        reviewerName: null,
        notes: null,
        decidedAt: null,
        auditHash: null,
        automatedExecution: false,
        mutationsApplied: 0,
      },
    },
  };
}
