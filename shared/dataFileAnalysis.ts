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

export interface DataFileCaseResult {
  caseId: string;
  caseName: string;
  caseIndex: number;
  startLine: number;
  endLine: number;
  recordCount: number;
  blankLinesSkipped: number;
  malformedLinesSkipped: number;
  status: 'NO_INCIDENT' | 'INCIDENT_FOUND';
  message: string;
  summary: {
    errorLines: number;
    warnLines: number;
    alertLines: number;
    metricBreaches: number;
    changeRecords: number;
    relatedChangeRecords: number;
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

export interface DataFileAnalysisResult {
  reportId: string;
  analyzedAt: string;
  filename: string;
  format: SupportedFileFormat;
  byteSize: number;
  isMultiCase: boolean;
  totalCases: number;
  totalRecords: number;
  blankLinesSkipped: number;
  malformedLinesSkipped: number;
  totalLinesSkipped: number;
  readOnly: true;
  mutationsExecuted: 0;
  cases: DataFileCaseResult[];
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
  mechanismTags: Set<MechanismId>;
}

type MechanismId = 'redis-eviction' | 'db-pool' | 'rate-limit' | 'schema-drift' | 'unknown';

interface MechanismScore {
  id: MechanismId;
  label: string;
  score: number;
  matches: string[];
}

const ISO_TS_RE = /\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?/;
const CLOCK_TS_RE = /\b(\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?)\b/;
const TRACE_RE = /\b(trace[_-]?id|tr-[a-z0-9-]+|span[_-]?id|req[_-]?id|request[_-]?id)\b/i;
const SERVICE_KV_RE = /\b(?:service|svc|app|component)=["']?([a-zA-Z0-9._-]+)["']?/i;
const HTTP_STATUS_RE = /\b(?:status|code|http)[=:\s"]+([1-5]\d{2})\b/i;

const NON_SERVICE_TOKENS = new Set<string>([
  'info',
  'warn',
  'warning',
  'error',
  'err',
  'fatal',
  'critical',
  'crit',
  'panic',
  'alert',
  'breach',
  'debug',
  'trace',
  'notice',
  'ok',
  'nominal',
  'http',
  'https',
  'get',
  'post',
  'put',
  'delete',
  'patch',
  'select',
  'insert',
  'update',
  'alter',
  'commit',
  'deploy',
  'deployed',
  'config',
  'change',
  'release',
  'rollout',
  'migration',
  'status',
  'p99',
  '5xx',
  '4xx',
  'latency',
  'error_rate',
  'keyerror',
  'timeout',
  'exception',
  'type',
  'level',
  'severity',
  'message',
  'msg',
  'sporadic',
  'telemetry',
  'auth',
  'upstream',
]);

// General change patterns covering config pushes, deploys, DB pool setting changes,
// upstream quota reductions, and schema or field renames.
const CHANGE_RE =
  /\b(commit|deploy(?:ed|ment)?|config(?:\s+change|\s+push|\s+update|\s+rollout)?|rollout|release|migration|migrate|alter\s+table|rename\s+(?:column|field|key)|(?:column|field|key|schema)\s+rename(?:d)?|renamed\s+(?:column|field|key|to)|drop\s+column|schema\s+(?:change|update|migration|push|rename)|feature\s+flag|env_change|patch|pushed|applied\s+manifest|maxmemory|ttl\s*=|tokenbucketenabled|maxconcurrency|(?:db[_\s-]?pool|pool[_\s-]?size|max[_\s-]?connections|connection[_\s-]?limit|pool[_\s-]?limit|pgbouncer)(?:\s+setting(?:s)?|\s+config|\s+change|\s+reduced|\s+lowered|\s+updated|\s*=|\s*:)|(?:upstream\s+|partner\s+|api\s+|rate[_\s-]?limit\s+)?quota\s+(?:reduced|reduction|lowered|cut|updated|changed|capped|change)|(?:rate[_\s-]?limit|max[_\s-]?rps|rps[_\s-]?limit)\s+(?:reduced|lowered|cut|updated|changed|capped)|quota[_\s-]?limit\s*[=:])\b/i;

const DOCS_ONLY_CHANGE_RE = /\b(docs?|readme|runbook|changelog|comment|typo|phone\s+tree|on-call\s+rotation)\b/i;

// Fault signatures: explicitly includes HTTP 429, "connection pool exhausted", and KeyError.
const ERROR_KEYWORDS_RE =
  /\b(fatal|panic|exception|keyerror|timeout|timed\s+out|connection\s+pool\s+exhausted|pool\s+exhausted|exhausted|saturated|deadlock|does\s+not\s+exist|unknown\s+column|undefined\s+column|schema\s+mismatch|schema\s+drift|type\s+mismatch|missing\s+column|missing\s+key|no\s+such\s+column|oom|out\s+of\s+memory|too\s+many\s+requests|rate[\s_-]?limit(?:ed)?|quota\s+exceeded|circuit[\s_-]?breaker[\s:=]+open|eviction\s+storm|evicted_keys\s+spiked|remaining\s+connection\s+slots|connection\s+refused|econnreset|unavailable|504\s+gateway|503\s+service|502\s+bad\s+gateway|500\s+internal|http[\s_-]?429|\b429\b)\b/i;

const WARN_AMBIGUOUS_RE = /\b(warn(?:ing)?|degraded|sporadic|flaky|dropped\s+batch|queue_full|slow\s+query|high\s+latency|retry(?:ing)?)\b/i;
const ALERT_LEVEL_RE = /\b(alert|breach|threshold\s+exceeded|slo\s+burn|sev[123]|p[01]\s+alert|paging)\b/i;

const MECHANISM_PATTERNS: Record<Exclude<MechanismId, 'unknown'>, { label: string; patterns: RegExp[] }> = {
  'redis-eviction': {
    label: 'Redis Cache Eviction Storm',
    patterns: [
      /\bredis\b/,
      /\bevict(?:ed|ion|ions)?\b/,
      /\ballkeys-random\b|\bmaxmemory\b/,
      /\bcache_hit(?:_ratio)?\b|\bcache\s+miss\b/,
      /\bttl(?:_floor|seconds)?\b/,
    ],
  },
  'db-pool': {
    label: 'Database Connection Pool Exhaustion',
    patterns: [
      /\bpostgres|\bpg_pool|\bpg_stat_activity\b|\bpgbouncer\b|\bdatabase\b|\bdb[_\s-]?pool\b/,
      /\bconnection\s+pool\s+exhausted\b|\bconnection\s+pool\b|\bremaining\s+connection\s+slots\b|\bpool\s+exhaust(?:ed|ion)\b|\bpool\s+saturated\b/,
      /\bpool[_\s-]?size\b|\bmax[_\s-]?connections\b|\bconnection[_\s-]?limit\b|\bpool[_\s-]?setting(?:s)?\b|\bpool[_\s-]?limit\b/,
      /\bactive\s*=\s*200|\bdb_pool[=:\s]+(?:9\d|100)|\bpool_pct[,":\s]+(?:9\d|100)\b|\bseq(?:uential)?\s+scan\b|\bdeadlock\b/,
      /\b503\b/,
    ],
  },
  'rate-limit': {
    label: 'Upstream Rate Limit (HTTP 429)',
    patterns: [
      /\b429\b|\bhttp[\s_-]?429\b|\btoo\s+many\s+requests\b/,
      /\brate[\s_-]?limit(?:er|ed|ing)?\b/,
      /\btoken[\s_-]?bucket\b|\bmaxrequestspersecond\b|\bmaxconcurrency\b|\bmax[_\s-]?rps\b/,
      /\bretry[_-]?after\b/,
      /\bquota\s+(?:exceeded|reduced|reduction|lowered|cut|changed|capped|hit|limit)\b|\bupstream\s+quota\b|\bpartner\s+quota\b|\bthrottl(?:ed|ing)\b/,
    ],
  },
  'schema-drift': {
    label: 'Schema Drift / Breaking Column Change',
    patterns: [
      /\bschema(?:\s+drift|\s+mismatch|\s+change|\s+migration|\s+rename)?\b/,
      /\bkeyerror\b|\bmissing\s+key\b|\bdoes\s+not\s+exist\b|\bunknown\s+column\b|\bundefined\s+column\b|\bmissing\s+column\b|\bno\s+such\s+column\b/,
      /\balter\s+table\b|\brename(?:d)?\s+(?:column|field|key)\b|\b(?:column|field|key)\s+rename(?:d)?\b|\bdrop\s+column\b/,
      /\bmigration\b|\bcontract\s+mismatch\b|\btype\s+mismatch\b|\bfield\s+missing\b/,
    ],
  },
};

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
  const firstNonHeaderLine =
    trimmed
      .split(/\r?\n/)
      .find((l) => l.trim().length > 0 && !l.trimStart().startsWith('### ')) ?? '';
  if (
    firstNonHeaderLine.includes(',') &&
    firstNonHeaderLine.split(',').length >= 3 &&
    /timestamp|time|service|level|status|latency|error|message/i.test(firstNonHeaderLine)
  ) {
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

  // Reject binary/unreadable payloads containing null bytes or replacement chars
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
    const cleanClock = clock[1].replace(/Z$/i, '').split('.')[0];
    const [hh, mm, ss] = cleanClock.split(':').map(Number);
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
  // Check explicit bracketed/token level tags first, prioritizing WARN accurately
  if (/(?:^|\s|\[)(?:WARN|WARNING)(?:\]|:|\s|$)/i.test(text) && !/(?:^|\s|\[)(?:ERROR|FATAL|CRITICAL|PANIC)(?:\]|:|\s|$)/i.test(text)) {
    return 'WARN';
  }
  if (/\b(FATAL|CRITICAL|ERROR|ERR|PANIC)\b/.test(text)) return 'ERROR';
  if (/\b(ALERT|BREACH|SLO_BURN|P0_ALERT|P1_ALERT)\b/.test(text)) return 'ALERT';
  if (/\b(WARN|WARNING)\b/.test(text)) return 'WARN';
  if (/\b(INFO|OK|NOMINAL)\b/.test(text)) return 'INFO';
  if (/\b(DEBUG|TRACE)\b/.test(text)) return 'DEBUG';
  return 'UNKNOWN';
}

/**
 * General service-name extractor:
 * 1. Explicit key=value (service=..., svc=..., app=..., component=...)
 * 2. Any valid identifier appearing immediately after timestamp (and optional level tag),
 *    including ingestion, transform, monitor, partner, ci, or custom service names.
 */
function extractServiceName(rawText: string, explicitService?: string): string | null {
  if (explicitService && explicitService.trim()) {
    return explicitService.trim();
  }
  const kv = rawText.match(SERVICE_KV_RE);
  if (kv?.[1]) {
    return kv[1];
  }

  // Strip timestamp prefix to inspect leading service token
  let rest = rawText.trim();
  const isoMatch = rest.match(ISO_TS_RE);
  if (isoMatch && isoMatch.index !== undefined && isoMatch.index <= 2) {
    rest = rest.slice(isoMatch.index + isoMatch[0].length).trim();
  } else {
    const clockMatch = rest.match(CLOCK_TS_RE);
    if (clockMatch && clockMatch.index !== undefined && clockMatch.index <= 2) {
      rest = rest.slice(clockMatch.index + clockMatch[0].length).trim();
    }
  }

  if (rest !== rawText.trim()) {
    // Strip optional pipe/dash separator and up to 2 leading tokens (e.g. [INFO] transform, or monitor WARN)
    rest = rest.replace(/^[-|:\s]+/, '');
    const tokens = rest.split(/\s+/).slice(0, 4);
    for (const rawToken of tokens) {
      const cleaned = rawToken
        .replace(/^\[+|\]+$/g, '')
        .replace(/[,:;]+$/g, '')
        .trim();
      if (!cleaned || cleaned.includes('=') || cleaned.startsWith('/')) continue;
      if (!/^[a-zA-Z][a-zA-Z0-9._-]{1,47}$/.test(cleaned)) continue;
      if (NON_SERVICE_TOKENS.has(cleaned.toLowerCase())) continue;
      return cleaned;
    }
  }

  // Fallback for known service identifiers anywhere in the line
  const fallback = rawText.match(
    /\b(api-gateway|auth-service|checkout-service|payment-worker|postgres-primary|redis-cache|order-service|orders-db|billing-api|user-service|inventory-service|worker-pool|ingestion|transform|monitor|partner|ci)\b/i,
  );
  return fallback?.[1] ?? null;
}

function detectMechanismTags(text: string): Set<MechanismId> {
  const lower = text.toLowerCase();
  const tags = new Set<MechanismId>();
  for (const [id, spec] of Object.entries(MECHANISM_PATTERNS) as Array<[Exclude<MechanismId, 'unknown'>, { label: string; patterns: RegExp[] }]>) {
    for (const re of spec.patterns) {
      if (re.test(lower)) {
        tags.add(id);
        break;
      }
    }
  }
  return tags;
}

/**
 * Extracts the effective numeric value from a string.
 * For transition expressions like "95ms -> 1850ms" or "0.2% → 6.4%", always returns
 * the value AFTER the arrow.
 */
function extractEffectiveNumber(raw: unknown): number {
  if (typeof raw === 'number') return raw;
  if (typeof raw !== 'string') return Number.NaN;
  const trimmed = raw.trim();
  if (!trimmed) return Number.NaN;
  const arrowMatch = trimmed.match(/(?:->|→|=>)\s*(-?\d+(?:\.\d+)?)/);
  if (arrowMatch) {
    return Number(arrowMatch[1]);
  }
  const numMatch = trimmed.match(/^(-?\d+(?:\.\d+)?)/);
  return numMatch ? Number(numMatch[1]) : Number.NaN;
}

/**
 * Counts p99 latency strictly above 320 ms and 5xx / error rate strictly above 2.5%
 * as metric breaches. For arrow transitions ("95ms -> 1850ms"), evaluates ONLY the value after the arrow.
 */
function evaluateMetricBreach(obj: Record<string, unknown>, rawText: string): { breached: boolean; detail: string | null } {
  const reasons: string[] = [];

  for (const [k, v] of Object.entries(obj)) {
    const key = k.toLowerCase();
    const num = extractEffectiveNumber(v);
    if (Number.isNaN(num)) continue;

    if ((key.includes('p99') || key.includes('latency_ms') || key === 'latency') && num > 320) {
      reasons.push(`${k}=${num}ms (>320ms)`);
    } else if (
      (key.includes('5xx') ||
        key.includes('five_xx') ||
        key.includes('error_rate') ||
        key.includes('err_rate')) &&
      num > 2.5
    ) {
      reasons.push(`${k}=${num}% (>2.5%)`);
    } else if ((key.includes('db_pool') || key.includes('pool_pct') || key.includes('pool_util')) && num >= 85) {
      reasons.push(`${k}=${num}% (>=85%)`);
    } else if ((key.includes('429') || key.includes('rate_limit_hits')) && num > 0) {
      reasons.push(`${k}=${num} (>0)`);
    } else if (key.includes('evict') && key.includes('min') && num > 500) {
      reasons.push(`${k}=${num}/min (>500)`);
    } else if ((key.includes('cache_hit') || key.includes('hit_ratio')) && ((num <= 1 && num < 0.5) || (num > 1 && num < 50))) {
      reasons.push(`${k}=${num} (<50%)`);
    } else if ((key === 'status' || key === 'status_code' || key === 'http_status') && (num === 429 || num >= 500)) {
      reasons.push(`HTTP ${num}`);
    }
  }

  // Inline p99 latency patterns (supports optional arrow transition: "95ms -> 1850ms")
  const p99Re =
    /\bp99(?:[_ ]latency(?:[_ ]ms)?|[_ ]ms)?\s*[=:\s]\s*(?:\d+(?:\.\d+)?\s*(?:ms)?\s*(?:->|→|=>)\s*)?(\d+(?:\.\d+)?)\s*(ms)?\b/gi;
  let match: RegExpExecArray | null;
  while ((match = p99Re.exec(rawText)) !== null) {
    const val = Number(match[1]);
    // Require either ms unit or explicit = / : assignment so plain prose numbers aren't misread
    if (!Number.isNaN(val) && val > 320 && (Boolean(match[2]) || /[=:]/.test(match[0]))) {
      reasons.push(`p99=${val}ms (>320ms)`);
    }
  }

  // Inline 5xx / error rate patterns (supports optional arrow transition: "0.2% -> 6.4%")
  const rateRe =
    /\b(?:http[_ ]?)?(5xx|(?:error|err)[_ ]rate)(?:[_ ](?:error|err))?(?:[_ ]rate)?(?:[_ ]pct)?\s*[=:\s]\s*(?:\d+(?:\.\d+)?\s*%?\s*(?:->|→|=>)\s*)?(\d+(?:\.\d+)?)\s*(%)?/gi;
  while ((match = rateRe.exec(rawText)) !== null) {
    const val = Number(match[2]);
    if (!Number.isNaN(val) && val > 2.5 && (Boolean(match[3]) || /[=:]/.test(match[0]))) {
      const label = match[1].toLowerCase().includes('5xx') ? '5xx' : 'error_rate';
      reasons.push(`${label}=${val}% (>2.5%)`);
    }
  }

  // Inline DB pool patterns (arrow-aware: "34% -> 98%")
  const poolRe =
    /\b(?:db_pool|pool_pct|pool_util)[=:\s]+(?:\d+(?:\.\d+)?\s*%?\s*(?:->|→|=>)\s*)?(\d+(?:\.\d+)?)\s*%/gi;
  while ((match = poolRe.exec(rawText)) !== null) {
    const val = Number(match[1]);
    if (!Number.isNaN(val) && val >= 85) {
      reasons.push(`db_pool=${val}% (>=85%)`);
    }
  }

  // Inline cache hit ratio (arrow-aware: "0.94 -> 0.06")
  const hitRe =
    /\bcache_hit_ratio[=:\s]+(?:0?\.\d+\s*(?:->|→|=>)\s*)?(0?\.\d+)\b/gi;
  while ((match = hitRe.exec(rawText)) !== null) {
    const val = Number(match[1]);
    if (!Number.isNaN(val) && val < 0.5) {
      reasons.push(`cache_hit_ratio=${val} (<50%)`);
    }
  }

  return {
    breached: reasons.length > 0,
    detail: reasons.length > 0 ? Array.from(new Set(reasons)).join(', ') : null,
  };
}

function isMalformedTextLine(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (/^[-=_*#~\s.:;!?|/\\]+$/.test(trimmed)) return true;
  if (
    (trimmed.startsWith('{') || trimmed.startsWith('[')) &&
    !/^\[(INFO|WARN|WARNING|ERROR|ERR|FATAL|CRITICAL|ALERT|DEBUG)\]/i.test(trimmed)
  ) {
    try {
      JSON.parse(trimmed);
    } catch {
      return true;
    }
  }
  if (!/[a-zA-Z0-9]{2,}/.test(trimmed)) return true;
  const quoteCount = (trimmed.match(/"/g) || []).length;
  if (quoteCount % 2 === 1 && trimmed.includes('=')) return true;
  return false;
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
  const service = extractServiceName(rawText, explicitService);
  const statusMatch = rawText.match(HTTP_STATUS_RE);
  const statusCode = statusMatch ? Number(statusMatch[1]) : null;
  const metricCheck = evaluateMetricBreach(obj ?? {}, rawText);

  const typeStr = (explicitType || '').toLowerCase();
  const explicitChangeType = ['change', 'deploy', 'deployment', 'commit', 'config', 'migration', 'release', 'rollout'].includes(typeStr);
  const isChange =
    explicitChangeType ||
    (CHANGE_RE.test(rawText) &&
      (level === 'INFO' ||
        level === 'UNKNOWN' ||
        /\b(commit|deploy|config\s+(?:push|change|update)|migration|alter\s+table|rename(?:d)?\s+(?:column|field|key)|(?:column|field|key)\s+rename(?:d)?|drop\s+column|rollout|release\s+v\d|pushed|applied|quota\s+(?:reduced|reduction|lowered|cut)|(?:pool[_\s-]?size|max[_\s-]?connections|connection[_\s-]?limit)\s*(?:reduced|lowered|changed|updated|[=:]))\b/i.test(rawText)));

  const hasBenignStatusOnly =
    (statusCode === 200 || statusCode === 201 || statusCode === 204 || statusCode === 304) &&
    !ERROR_KEYWORDS_RE.test(rawText) &&
    !metricCheck.breached;

  const isStatusFault = statusCode !== null && (statusCode >= 500 || statusCode === 429);
  const isKeywordFault =
    ERROR_KEYWORDS_RE.test(rawText) &&
    !/\b(0\s+errors|errors=0|no\s+errors|429=0|http_429_count[=:\s]+0|none)\b/i.test(rawText);

  // WARN lines are strictly labeled WARN, NEVER ERROR.
  const isWarn =
    level === 'WARN' ||
    (level !== 'ERROR' && level !== 'ALERT' && level !== 'INFO' && !isChange && WARN_AMBIGUOUS_RE.test(rawText));

  const isError =
    !isWarn &&
    !hasBenignStatusOnly &&
    (level === 'ERROR' || isStatusFault || (level !== 'INFO' && level !== 'DEBUG' && isKeywordFault));

  const isAlert =
    level === 'ALERT' ||
    (!isWarn && !isError && level !== 'INFO' && ALERT_LEVEL_RE.test(rawText) && !isChange);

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
    mechanismTags: detectMechanismTags(rawText),
  };
}

function parseCsvLine(line: string): { fields: string[]; unclosedQuote: boolean } {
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
  return { fields: result, unclosedQuote: inQuotes };
}

interface RawLine {
  lineNumber: number;
  text: string;
}

interface CaseSection {
  name: string;
  startLine: number;
  endLine: number;
  lines: RawLine[];
  explicitHeader: boolean;
}

function splitIntoCaseSections(content: string, fallbackName: string): {
  sections: CaseSection[];
  isMultiCase: boolean;
} {
  const allLines = content.split(/\r?\n/);
  const sections: CaseSection[] = [];
  let current: CaseSection | null = null;
  let sawHeader = false;

  for (let idx = 0; idx < allLines.length; idx++) {
    const lineNumber = idx + 1;
    const text = allLines[idx];
    const trimmedStart = text.trimStart();

    if (trimmedStart.startsWith('### ')) {
      sawHeader = true;
      if (current) {
        current.endLine = lineNumber - 1;
        if (current.explicitHeader || current.lines.some((l) => l.text.trim().length > 0)) {
          sections.push(current);
        }
      }
      const headerName = trimmedStart.slice(4).trim() || `Case ${sections.length + 1}`;
      current = {
        name: headerName,
        startLine: lineNumber,
        endLine: lineNumber,
        lines: [],
        explicitHeader: true,
      };
      continue;
    }

    if (!current) {
      current = {
        name: fallbackName,
        startLine: lineNumber,
        endLine: lineNumber,
        lines: [],
        explicitHeader: false,
      };
    }
    current.endLine = lineNumber;
    current.lines.push({ lineNumber, text });
  }

  if (current) {
    if (current.explicitHeader || current.lines.some((l) => l.text.trim().length > 0)) {
      sections.push(current);
    }
  }

  return { sections, isMultiCase: sawHeader };
}

function parseSectionEntries(
  section: CaseSection,
  format: SupportedFileFormat,
): {
  entries: ParsedEntry[];
  blankLinesSkipped: number;
  malformedLinesSkipped: number;
} {
  let blankLinesSkipped = 0;
  let malformedLinesSkipped = 0;
  const entries: ParsedEntry[] = [];

  if (format === 'csv') {
    const nonBlank: RawLine[] = [];
    for (const line of section.lines) {
      if (line.text.trim().length === 0) {
        blankLinesSkipped += 1;
      } else {
        nonBlank.push(line);
      }
    }
    if (nonBlank.length === 0) {
      return { entries, blankLinesSkipped, malformedLinesSkipped };
    }

    const headerParsed = parseCsvLine(nonBlank[0].text);
    if (headerParsed.unclosedQuote || headerParsed.fields.length < 2) {
      malformedLinesSkipped += 1;
      return { entries, blankLinesSkipped, malformedLinesSkipped };
    }
    const headers = headerParsed.fields.map((h) => h.trim());

    for (let i = 1; i < nonBlank.length; i++) {
      const rowParsed = parseCsvLine(nonBlank[i].text);
      if (rowParsed.unclosedQuote || rowParsed.fields.length !== headers.length) {
        malformedLinesSkipped += 1;
        continue;
      }
      const obj: Record<string, unknown> = {};
      headers.forEach((h, colIdx) => {
        const rawVal = rowParsed.fields[colIdx] ?? '';
        const maybeNum = rawVal !== '' ? Number(rawVal) : Number.NaN;
        obj[h] = !Number.isNaN(maybeNum) && /^-?\d+(?:\.\d+)?$/.test(rawVal) ? maybeNum : rawVal;
      });
      const tsVal = (obj.timestamp ?? obj.ts ?? obj.time ?? obj.date) as string | undefined;
      const levelVal = (obj.level ?? obj.severity) as string | undefined;
      const svcVal = (obj.service ?? obj.component ?? obj.app) as string | undefined;
      const typeVal = (obj.type ?? obj.event_type ?? obj.kind) as string | undefined;
      entries.push(
        buildEntry({
          lineNumber: nonBlank[i].lineNumber,
          rawText: nonBlank[i].text,
          explicitTs: typeof tsVal === 'string' ? tsVal : undefined,
          explicitLevel: typeof levelVal === 'string' ? levelVal : undefined,
          explicitService: typeof svcVal === 'string' ? svcVal : undefined,
          explicitType: typeof typeVal === 'string' ? typeVal : undefined,
          obj,
        }),
      );
    }
    return { entries, blankLinesSkipped, malformedLinesSkipped };
  }

  for (const line of section.lines) {
    if (line.text.trim().length === 0) {
      blankLinesSkipped += 1;
      continue;
    }
    if (isMalformedTextLine(line.text)) {
      malformedLinesSkipped += 1;
      continue;
    }
    entries.push(buildEntry({ lineNumber: line.lineNumber, rawText: line.text }));
  }

  return { entries, blankLinesSkipped, malformedLinesSkipped };
}

function parseJsonDocument(content: string): {
  entries: ParsedEntry[];
  blankLinesSkipped: number;
  malformedLinesSkipped: number;
} {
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

  const entries: ParsedEntry[] = [];
  let blankLinesSkipped = 0;
  let malformedLinesSkipped = 0;

  items.forEach((item, idx) => {
    if (item === null || item === undefined) {
      blankLinesSkipped += 1;
      return;
    }
    if (typeof item === 'string') {
      if (!item.trim()) {
        blankLinesSkipped += 1;
        return;
      }
      if (isMalformedTextLine(item)) {
        malformedLinesSkipped += 1;
        return;
      }
      entries.push(buildEntry({ lineNumber: idx + 1, rawText: item }));
      return;
    }
    if (typeof item === 'object' && !Array.isArray(item)) {
      const rec = item as Record<string, unknown>;
      if (Object.keys(rec).length === 0) {
        blankLinesSkipped += 1;
        return;
      }
      const raw = JSON.stringify(rec);
      const tsVal = rec.timestamp ?? rec.ts ?? rec.time ?? rec.date;
      const levelVal = rec.level ?? rec.severity;
      const svcVal = rec.service ?? rec.component ?? rec.app;
      const typeVal = rec.type ?? rec.event_type ?? rec.kind;
      entries.push(
        buildEntry({
          lineNumber: idx + 1,
          rawText: raw,
          explicitTs: typeof tsVal === 'string' ? tsVal : undefined,
          explicitLevel: typeof levelVal === 'string' ? levelVal : undefined,
          explicitService: typeof svcVal === 'string' ? svcVal : undefined,
          explicitType: typeof typeVal === 'string' ? typeVal : undefined,
          obj: rec,
        }),
      );
      return;
    }
    malformedLinesSkipped += 1;
  });

  return { entries, blankLinesSkipped, malformedLinesSkipped };
}

function classifyMechanism(entries: ParsedEntry[]): MechanismScore {
  const signalEntries = entries.filter((e) => e.isError || e.isAlert || e.isMetricBreach || e.isWarn || e.isChange);
  const corpus = signalEntries.map((e) => e.lower).join('\n');

  const candidates: MechanismScore[] = (
    Object.entries(MECHANISM_PATTERNS) as Array<[Exclude<MechanismId, 'unknown'>, { label: string; patterns: RegExp[] }]>
  )
    .map(([id, spec]) => {
      let score = 0;
      const matches: string[] = [];
      for (const re of spec.patterns) {
        const m = corpus.match(re);
        if (m) {
          score += 1;
          matches.push(m[0]);
        }
      }
      return { id, label: spec.label, score, matches };
    })
    .sort((a, b) => b.score - a.score);

  const top = candidates[0];
  if (!top || top.score < 2) {
    return {
      id: 'unknown',
      label: 'Unclassified / Ambiguous Signal',
      score: top?.score ?? 0,
      matches: top?.matches ?? [],
    };
  }
  return top;
}

function isChangeRelatedToMechanism(
  change: ParsedEntry,
  mechanismId: MechanismId,
  primaryService: string | null,
): boolean {
  if (DOCS_ONLY_CHANGE_RE.test(change.lower) && !change.mechanismTags.has(mechanismId)) {
    return false;
  }
  if (mechanismId !== 'unknown' && change.mechanismTags.has(mechanismId)) {
    return true;
  }
  if (primaryService && change.service && change.service.toLowerCase() === primaryService.toLowerCase()) {
    return !DOCS_ONLY_CHANGE_RE.test(change.lower);
  }
  return false;
}

function isEvidenceSupportingMechanism(
  entry: ParsedEntry,
  mechanismId: MechanismId,
  primaryService: string | null,
): boolean {
  if (mechanismId === 'unknown') return true;
  if (entry.mechanismTags.has(mechanismId)) return true;
  if (entry.isMetricBreach || entry.isAlert) return true;
  if ((entry.isError || entry.isWarn) && primaryService && entry.service?.toLowerCase() === primaryService.toLowerCase()) {
    return true;
  }
  return false;
}

const TIMELINE_STAGE_ORDER: Record<EvidenceLine['category'], number> = {
  CHANGE: 0,
  WARN: 1,
  ERROR: 2,
  ALERT: 3,
  METRIC_BREACH: 4,
};

/**
 * Orders a case's evidence lines into a causal timeline:
 * CHANGE -> WARN -> ERROR -> ALERT (and METRIC_BREACH), sorted by timestamp then line number.
 */
export function buildEvidenceTimeline(evidenceLines: EvidenceLine[]): EvidenceLine[] {
  return [...evidenceLines].sort((a, b) => {
    const stageDiff = TIMELINE_STAGE_ORDER[a.category] - TIMELINE_STAGE_ORDER[b.category];
    if (stageDiff !== 0) return stageDiff;
    const aMs = a.timestamp ? parseTimestamp(a.timestamp).ms : null;
    const bMs = b.timestamp ? parseTimestamp(b.timestamp).ms : null;
    if (aMs !== null && bMs !== null && aMs !== bMs) return aMs - bMs;
    return a.lineNumber - b.lineNumber;
  });
}

function joinNaturalList(items: string[]): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

function buildRemediation(
  mechanism: MechanismId,
  primaryService: string,
  precedingChangeLine: EvidenceLine | null,
  evidenceLines: EvidenceLine[],
): NonNullable<DataFileCaseResult['remediation']> {
  const changeRef = precedingChangeLine ? ` (line ${precedingChangeLine.lineNumber})` : '';
  const evidenceText = evidenceLines.map((l) => l.text).join('\n').toLowerCase();

  if (mechanism === 'redis-eviction') {
    const hasMaxMemory = /\bmaxmemory\b/.test(evidenceText);
    const hasPolicy = /\ballkeys-random\b|\bmaxmemorypolicy\b|\bpolicy\s*=/.test(evidenceText);
    const hasTtl = /\bttl\b|\bdefaultttlseconds\b|\bttl_floor\b/.test(evidenceText);
    const hasEvictedKeys = /\bevict(?:ed|ion|ions)?\b/.test(evidenceText);
    const hasCacheHit = /\bcache_hit(?:_ratio)?\b/.test(evidenceText);
    const has504 = /\b504\b/.test(evidenceText);
    const has5xx = /\b5xx\b/.test(evidenceText);
    const hasP99 = /\bp99\b/.test(evidenceText);

    const settingsToRestore: string[] = [];
    if (hasMaxMemory) settingsToRestore.push('the previous maxmemory limit');
    if (hasPolicy) settingsToRestore.push('the prior eviction policy');
    if (hasTtl) settingsToRestore.push('the previous TTL floor');
    const settingsPhrase =
      settingsToRestore.length > 0
        ? ` to restore ${joinNaturalList(settingsToRestore)}`
        : '';

    const impacts: string[] = [];
    if (hasEvictedKeys) impacts.push('reduces Redis key evictions');
    if (hasCacheHit) impacts.push('recovers cache hit ratio');
    if (hasP99) impacts.push(`stabilizes ${primaryService} p99 latency`);
    if (has504) impacts.push('stops HTTP 504 timeouts');
    else if (has5xx) impacts.push('reduces 5xx errors');

    const validationSteps: string[] = [];
    if (hasEvictedKeys) validationSteps.push('Confirm Redis eviction count drops back toward pre-change levels for 3 consecutive minutes.');
    if (hasCacheHit) validationSteps.push('Verify cache_hit_ratio recovers toward pre-incident levels.');
    if (hasP99) validationSteps.push(`Verify ${primaryService} p99 latency drops back below 320 ms.`);
    if (has504) validationSteps.push('Confirm HTTP 504 errors return to 0.');
    else if (has5xx) validationSteps.push('Confirm 5xx error rate stays at or below 2.5%.');
    if (validationSteps.length === 0) {
      validationSteps.push(`Verify ${primaryService} Redis metrics and error logs stabilize after the manual revert.`);
    }

    return {
      recommended: true,
      proposedFix: `Manually revert the Redis configuration change${changeRef}${settingsPhrase} on ${primaryService}.`,
      impact:
        impacts.length > 0
          ? `Expected to ${joinNaturalList(impacts).replace(/^([^,]+)/, '$1')}.`
          : `Stabilizes ${primaryService} Redis cache behavior observed in this case.`,
      risk: 'MEDIUM',
      riskDetails: hasMaxMemory
        ? 'Restoring a higher maxmemory allocation increases Redis memory usage; expect a brief warm-up while keys repopulate.'
        : 'Reverting Redis cache settings may cause a brief cold-cache warm-up window on active keys.',
      validationSteps,
      rollback: [
        `To undo this fix, re-apply the exact Redis configuration revision that was active immediately before reverting${changeRef}.`,
        'Capture the pre-fix settings snapshot before making the change so it can be restored cleanly if regressions appear.',
        'Monitor error logs after undoing the fix and escalate to platform SRE before attempting another change.',
      ],
    };
  }

  if (mechanism === 'db-pool') {
    const hasPoolSetting =
      /\b(?:pool[_\s-]?size|max[_\s-]?connections|connection[_\s-]?limit|pool[_\s-]?limit|pool[_\s-]?setting(?:s)?|pgbouncer)\b/.test(
        evidenceText,
      );
    const hasRelease = /\b(?:release|deploy(?:ed|ment)?|commit)\b/.test(evidenceText);
    const hasSeqScan = /\bseq(?:uential)?\s+scan\b|\bunindexed\b/.test(evidenceText);
    const hasSlowQuery = hasSeqScan || /\bquery\b/.test(evidenceText);
    const hasSlotsExhausted = /\bremaining\s+connection\s+slots\b|\bconnection\s+pool\s+exhausted\b|\bpool\s+exhausted\b/.test(
      evidenceText,
    );
    const has503 = /\b503\b/.test(evidenceText);
    const hasP99 = /\bp99\b/.test(evidenceText);

    const fixActions: string[] = [];
    if (hasPoolSetting) {
      fixActions.push(`revert the database pool setting change${changeRef} to restore prior connection capacity`);
    }
    if (hasRelease && hasSeqScan) {
      fixActions.push(`roll back the query release change${changeRef} that introduced sequential scans`);
    } else if (hasRelease && !hasPoolSetting) {
      fixActions.push(`roll back the release change${changeRef} affecting ${primaryService} database access`);
    } else if (hasSeqScan && !hasRelease) {
      fixActions.push('mitigate the sequential scan query pattern observed in this case before restoring full traffic');
    }
    const proposedFix =
      fixActions.length > 0
        ? `Manually ${joinNaturalList(fixActions)}.`
        : `Manually revert the preceding database change${changeRef} affecting ${primaryService}.`;

    const impacts: string[] = [];
    if (hasSlotsExhausted || hasPoolSetting) impacts.push('frees exhausted database connection pool slots');
    if (hasSeqScan) impacts.push('eliminates sequential scan pressure shown in the evidence');
    if (has503) impacts.push('stops HTTP 503 responses caused by pool starvation');
    if (hasP99) impacts.push(`reduces ${primaryService} p99 latency`);

    const validationSteps: string[] = [];
    validationSteps.push('Confirm active database pool utilization falls back below 85% via read-only connection metrics.');
    if (hasSlotsExhausted) validationSteps.push('Verify connection pool exhausted / connection slot errors cease in logs.');
    if (hasSeqScan) validationSteps.push('Verify sequential scan warnings stop appearing on the affected table.');
    if (has503) validationSteps.push('Confirm HTTP 503 errors on affected routes return to baseline.');
    if (hasP99) validationSteps.push(`Confirm ${primaryService} p99 latency drops below 320 ms.`);

    const undoTarget = hasPoolSetting
      ? 'restore the exact pool setting values that were active before this fix'
      : hasRelease
        ? 're-deploy the exact release revision that was active before this rollback'
        : `re-apply the database configuration snapshot captured immediately before applying this fix`;

    return {
      recommended: true,
      proposedFix,
      impact:
        impacts.length > 0
          ? `Expected to ${joinNaturalList(impacts)}.`
          : `Relieves database connection pool exhaustion observed on ${primaryService}.`,
      risk: 'HIGH',
      riskDetails: hasPoolSetting
        ? 'Adjusting connection pool limits changes database memory and concurrency overhead.'
        : hasSlowQuery
          ? 'Rolling back a release disables the associated query behavior until verified.'
          : 'Database configuration changes affect all active clients sharing this pool.',
      validationSteps,
      rollback: [
        `To undo this fix, ${undoTarget}.`,
        'Wait for existing connections to drain cleanly after undoing so active sessions are not aborted abruptly.',
        'Record any recurring pool saturation in the incident log before attempting a revised fix.',
      ],
    };
  }

  if (mechanism === 'rate-limit') {
    const hasQuotaChange = /\bquota\s+(?:reduced|reduction|lowered|cut|changed|capped|limit|exceeded)\b|\bupstream\s+quota\b|\bpartner\s+quota\b/.test(
      evidenceText,
    );
    const hasTokenBucket = /\btoken[\s_-]?bucket\b/.test(evidenceText);
    const hasConcurrency = /\bmaxconcurrency\b|\bconcurrency\b/.test(evidenceText);
    const hasMaxRps = /\bmaxrequestspersecond\b|\bmax[_\s-]?rps\b|\brps\b/.test(evidenceText);
    const has429 = /\b429\b|\btoo\s+many\s+requests\b/.test(evidenceText);
    const has503 = /\b503\b/.test(evidenceText);
    const hasP99 = /\bp99\b/.test(evidenceText);
    const hasErrorRate = /\berror_rate\b|\b5xx\b/.test(evidenceText);

    const fixParts: string[] = [];
    if (hasTokenBucket) fixParts.push('re-enable the local token bucket limiter');
    if (hasConcurrency) fixParts.push('restore the prior maxConcurrency limit');
    if (hasMaxRps && !hasQuotaChange) fixParts.push('restore the prior requests-per-second ceiling');
    if (hasQuotaChange) fixParts.push('restore the previous upstream quota allowance or align request rate to the active quota');

    const proposedFix =
      fixParts.length > 0
        ? `Manually revert the change${changeRef} to ${joinNaturalList(fixParts)} on ${primaryService}.`
        : `Manually revert the rate-limiting change${changeRef} on ${primaryService}.`;

    const impacts: string[] = [];
    if (has429) impacts.push('eliminates HTTP 429 rate-limit rejections');
    if (has503) impacts.push('reduces downstream HTTP 503 failures');
    if (hasP99) impacts.push(`stabilizes ${primaryService} p99 latency`);
    if (hasErrorRate) impacts.push('lowers the observed error rate back toward baseline');

    const validationSteps: string[] = [];
    if (has429) validationSteps.push('Confirm HTTP 429 responses drop to 0 for 3 consecutive minutes.');
    if (hasQuotaChange || hasMaxRps) validationSteps.push('Verify outbound request rate stays within the active quota limit.');
    if (hasP99) validationSteps.push(`Verify ${primaryService} p99 latency drops below 320 ms.`);
    if (hasErrorRate) validationSteps.push('Confirm error rate / 5xx stays at or below 2.5%.');
    if (validationSteps.length === 0) {
      validationSteps.push(`Verify ${primaryService} request errors clear for 3 consecutive minutes.`);
    }

    const undoItems: string[] = [];
    if (hasTokenBucket) undoItems.push('token bucket flag');
    if (hasConcurrency) undoItems.push('concurrency limit');
    if (hasQuotaChange || hasMaxRps) undoItems.push('quota / RPS setting');
    const undoLabel = undoItems.length > 0 ? joinNaturalList(undoItems) : 'rate-limiter configuration';

    return {
      recommended: true,
      proposedFix,
      impact:
        impacts.length > 0
          ? `Expected to ${joinNaturalList(impacts)}.`
          : `Stabilizes outbound request flow on ${primaryService}.`,
      risk: 'MEDIUM',
      riskDetails: 'Adjusting request shaping or quota settings may briefly queue bursty traffic while outbound rates settle.',
      validationSteps,
      rollback: [
        `To undo this fix, re-apply the pre-fix ${undoLabel} captured immediately before reverting${changeRef}.`,
        'Verify no unintended traffic stall occurs immediately after restoring the prior setting.',
      ],
    };
  }

  // schema-drift
  const hasFieldRename = /\bfield\s+rename(?:d)?\b|\brenamed\b.*\bfield\b/.test(evidenceText);
  const hasColumnRename = /\bcolumn\s+rename(?:d)?\b|\brename\s+column\b|\balter\s+table\b/.test(evidenceText);
  const hasKeyError = /\bkeyerror\b/.test(evidenceText);
  const hasMissingColumn =
    /\bdoes\s+not\s+exist\b|\bmissing\s+column\b|\bunknown\s+column\b|\bundefined\s+column\b|\bno\s+such\s+column\b/.test(
      evidenceText,
    );
  const hasSchemaMismatch = /\bschema\s+mismatch\b|\bschema\s+drift\b/.test(evidenceText);
  const has500 = /\b500\b/.test(evidenceText);
  const hasP99 = /\bp99\b/.test(evidenceText);
  const hasErrorRate = /\berror_rate\b|\b5xx\b/.test(evidenceText);

  const changeKind = hasFieldRename && !hasColumnRename
    ? 'field rename'
    : hasColumnRename && !hasFieldRename
      ? 'column rename migration'
      : 'schema/field rename change';

  const faultKinds: string[] = [];
  if (hasKeyError) faultKinds.push('KeyError');
  if (hasMissingColumn) faultKinds.push('missing-column');
  if (hasSchemaMismatch && faultKinds.length === 0) faultKinds.push('schema mismatch');
  const faultPhrase = faultKinds.length > 0 ? joinNaturalList(faultKinds) : 'schema error';

  const validationSteps: string[] = [];
  validationSteps.push(`Confirm zero ${faultPhrase} entries appear in ${primaryService} logs for 5 minutes.`);
  validationSteps.push('Verify read-only contract checks confirm the expected field/column names match active readers.');
  if (has500) validationSteps.push('Confirm HTTP 500 error rate on affected endpoints drops to baseline.');
  if (hasP99) validationSteps.push(`Confirm ${primaryService} p99 latency drops below 320 ms.`);
  if (hasErrorRate) validationSteps.push('Confirm error rate / 5xx stays at or below 2.5%.');

  return {
    recommended: true,
    proposedFix: `Manually roll back or pause the breaking ${changeKind}${changeRef} so active readers on ${primaryService} stop hitting ${faultPhrase} faults.`,
    impact: `Stops ${faultPhrase} failures on ${primaryService}${has500 ? ' and eliminates related HTTP 500 errors' : ''}.`,
    risk: 'HIGH',
    riskDetails: `Reverting a ${changeKind} must preserve any records written after the change; verify read/write compatibility before applying.`,
    validationSteps,
    rollback: [
      `To undo this fix, re-apply the exact ${changeKind} revision that was active immediately before this rollback${changeRef}.`,
      'If a temporary compatibility alias was added during the fix, remove only that alias after confirming readers are back on the reverted version.',
      'Re-run read-only schema/contract checks immediately after undoing the fix.',
    ],
  };
}

function evidenceLabelForEntry(entry: ParsedEntry): EvidenceLine['category'] {
  if (entry.isChange) return 'CHANGE';
  // WARN lines are strictly labeled WARN, never ERROR
  if (entry.level === 'WARN' || entry.isWarn) return 'WARN';
  if (entry.isError) return 'ERROR';
  if (entry.isAlert) return 'ALERT';
  if (entry.isMetricBreach) return 'METRIC_BREACH';
  return 'WARN';
}

function analyzeSingleCase(params: {
  caseName: string;
  caseIndex: number;
  startLine: number;
  endLine: number;
  entries: ParsedEntry[];
  blankLinesSkipped: number;
  malformedLinesSkipped: number;
  reportPrefix: string;
}): DataFileCaseResult {
  const {
    caseName,
    caseIndex,
    startLine,
    endLine,
    entries,
    blankLinesSkipped,
    malformedLinesSkipped,
    reportPrefix,
  } = params;

  const caseId = `${reportPrefix}-C${String(caseIndex + 1).padStart(2, '0')}`;
  const errorEntries = entries.filter((e) => e.isError);
  const warnEntries = entries.filter((e) => e.isWarn && !e.isError);
  const alertEntries = entries.filter((e) => e.isAlert && !e.isError && !e.isWarn);
  const breachEntries = entries.filter((e) => e.isMetricBreach);
  const changeEntries = entries.filter((e) => e.isChange);
  const hasTimestamps = entries.some((e) => e.timestampMs !== null);
  const hasTraceIds = entries.some((e) => e.hasTraceId);

  const faultEntries = entries.filter((e) => e.isError || e.isAlert || e.isMetricBreach || e.isWarn);
  const hardFaultEntries = entries.filter((e) => e.isError || e.isAlert || e.isMetricBreach);

  // Clean / healthy case
  if (faultEntries.length === 0) {
    return {
      caseId,
      caseName,
      caseIndex,
      startLine,
      endLine,
      recordCount: entries.length,
      blankLinesSkipped,
      malformedLinesSkipped,
      status: 'NO_INCIDENT',
      message: 'No incident found',
      summary: {
        errorLines: 0,
        warnLines: 0,
        alertLines: 0,
        metricBreaches: 0,
        changeRecords: changeEntries.length,
        relatedChangeRecords: 0,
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
    };
  }

  // Primary service from fault records strictly inside THIS case
  const serviceCounts = new Map<string, number>();
  const servicePool = hardFaultEntries.length > 0 ? hardFaultEntries : faultEntries;
  for (const e of servicePool) {
    if (e.service) {
      serviceCounts.set(e.service, (serviceCounts.get(e.service) ?? 0) + 1);
    }
  }
  const primaryService =
    Array.from(serviceCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

  const mechanism = classifyMechanism(entries);

  // Earliest fault line (prefer hard fault, fall back to fault entry)
  const firstFaultTs =
    hardFaultEntries
      .map((e) => e.timestampMs)
      .filter((t): t is number => t !== null)
      .sort((a, b) => a - b)[0] ??
    faultEntries
      .map((e) => e.timestampMs)
      .filter((t): t is number => t !== null)
      .sort((a, b) => a - b)[0] ??
    null;
  const firstFaultLine =
    hardFaultEntries[0]?.lineNumber ?? faultEntries[0]?.lineNumber ?? Number.POSITIVE_INFINITY;

  // Check whether a RELATED change record chronologically precedes the earliest error in THIS case
  const precedingRelatedChanges = changeEntries.filter((c) => {
    const precedes =
      c.timestampMs !== null && firstFaultTs !== null
        ? c.timestampMs <= firstFaultTs
        : c.lineNumber < firstFaultLine;
    if (!precedes) return false;
    return isChangeRelatedToMechanism(c, mechanism.id, primaryService);
  });

  const changePrecedesError = precedingRelatedChanges.length > 0 && hardFaultEntries.length > 0;

  const missingData: string[] = [];
  if (hardFaultEntries.length === 0) {
    missingData.push('ERROR/CRITICAL log lines or breached metric records (only WARN entries found)');
  }
  if (!changePrecedesError) {
    if (changeEntries.length === 0) {
      missingData.push('Related change record (commit, deploy, config push, pool setting, quota change, or rename) before the error');
    } else {
      missingData.push('Related change record timestamped before the earliest error (existing changes appear unrelated or after the fault)');
    }
  }
  if (!hasTimestamps) {
    missingData.push('Timestamps on log lines / records for chronological ordering');
  }
  if (!hasTraceIds) {
    missingData.push('Distributed trace or request IDs for cross-service attribution');
  }
  if (mechanism.id === 'unknown') {
    missingData.push('Specific fault signature (e.g., HTTP 429, connection pool exhausted, KeyError, or cache eviction metrics)');
  }

  const rootCauseEstablished =
    hardFaultEntries.length > 0 &&
    changePrecedesError &&
    mechanism.id !== 'unknown' &&
    mechanism.score >= 2;

  // Strictly select evidence lines from THIS case that support its diagnosis
  const evidenceLines: EvidenceLine[] = [];
  const pushEvidence = (e: ParsedEntry, explicitCategory?: EvidenceLine['category']) => {
    if (evidenceLines.some((item) => item.lineNumber === e.lineNumber)) return;
    const category = explicitCategory ?? evidenceLabelForEntry(e);
    evidenceLines.push({
      lineNumber: e.lineNumber,
      category,
      timestamp: e.timestampStr,
      text: e.rawText.slice(0, 420),
    });
  };

  if (rootCauseEstablished) {
    for (const c of precedingRelatedChanges.slice(0, 2)) pushEvidence(c, 'CHANGE');
    for (const e of errorEntries.filter((x) => isEvidenceSupportingMechanism(x, mechanism.id, primaryService)).slice(0, 4)) {
      pushEvidence(e, 'ERROR');
    }
    for (const w of warnEntries.filter((x) => isEvidenceSupportingMechanism(x, mechanism.id, primaryService)).slice(0, 2)) {
      pushEvidence(w, 'WARN');
    }
    for (const a of alertEntries.filter((x) => isEvidenceSupportingMechanism(x, mechanism.id, primaryService)).slice(0, 2)) {
      pushEvidence(a, 'ALERT');
    }
    for (const b of breachEntries.filter((x) => isEvidenceSupportingMechanism(x, mechanism.id, primaryService)).slice(0, 3)) {
      pushEvidence(b, b.level === 'WARN' ? 'WARN' : b.isError ? 'ERROR' : 'METRIC_BREACH');
    }
    if (evidenceLines.filter((l) => l.category !== 'CHANGE').length === 0) {
      for (const e of hardFaultEntries.slice(0, 3)) pushEvidence(e);
    }
  } else {
    for (const e of errorEntries.slice(0, 3)) pushEvidence(e, 'ERROR');
    for (const a of alertEntries.slice(0, 2)) pushEvidence(a, 'ALERT');
    for (const b of breachEntries.slice(0, 2)) pushEvidence(b, b.level === 'WARN' ? 'WARN' : 'METRIC_BREACH');
    if (evidenceLines.length < 4) {
      for (const w of warnEntries.slice(0, 4 - evidenceLines.length)) pushEvidence(w, 'WARN');
    }
  }
  evidenceLines.sort((a, b) => a.lineNumber - b.lineNumber);

  const breakdown: NonNullable<DataFileCaseResult['diagnosis']>['confidenceBreakdown'] = [
    {
      label: 'Fault signal strength',
      points: hardFaultEntries.length >= 2 ? 30 : hardFaultEntries.length === 1 ? 18 : 8,
      maxPoints: 30,
      note:
        hardFaultEntries.length > 0
          ? `${hardFaultEntries.length} error/alert/breach record(s) matched in this case.`
          : `Only ${warnEntries.length} warning line(s) found; no hard errors or alerts.`,
    },
    {
      label: 'Preceding related change',
      points: changePrecedesError ? 35 : 0,
      maxPoints: 35,
      note: changePrecedesError
        ? `${precedingRelatedChanges.length} related change record(s) precede the earliest error.`
        : 'No related deployment, config, commit, pool setting, quota change, or rename precedes the error.',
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

  const whereText = primaryService
    ? `${primaryService}${serviceCounts.size > 1 ? ` (also observed: ${Array.from(serviceCounts.keys()).filter((s) => s !== primaryService).slice(0, 3).join(', ')})` : ''}`
    : 'Unlocalized (no service identifier found in this case)';

  const breachSummary = breachEntries
    .map((b) => b.breachDetail)
    .filter(Boolean)
    .slice(0, 3)
    .join('; ');

  const whatText = rootCauseEstablished
    ? `${mechanism.label}: ${errorEntries.length} error(s), ${warnEntries.length} warning(s), ${alertEntries.length} alert(s), and ${breachEntries.length} metric breach(es) detected${breachSummary ? ` (${breachSummary})` : ''}.`
    : `Root cause not established. Observed ${errorEntries.length} error(s), ${warnEntries.length} warning(s), ${alertEntries.length} alert(s), and ${breachEntries.length} metric breach(es)${breachSummary ? ` (${breachSummary})` : ''} without sufficient causal evidence.`;

  const whyText = rootCauseEstablished
    ? `Related change on line ${precedingChangeEvidence?.lineNumber ?? 'n/a'} preceded the first failure and correlates with ${mechanism.label.toLowerCase()} evidence (${mechanism.matches.join(', ')}).`
    : `Root cause not established because ${missingData.join('; ')}. Do not apply production changes until the missing evidence is collected.`;

  const remediation: NonNullable<DataFileCaseResult['remediation']> = rootCauseEstablished
    ? buildRemediation(mechanism.id, primaryService ?? 'affected service', precedingChangeEvidence, evidenceLines)
    : {
        recommended: false,
        proposedFix:
          'No fix recommended — root cause not established due to weak evidence or no related change preceding the error. Collect the missing data before taking any remediation action.',
        impact: 'No change proposed; prevents risky or unrelated rollbacks.',
        risk: 'HIGH',
        riskDetails: 'Acting without an established root cause or preceding related change carries a high risk of unnecessary downtime or worsening an unrelated issue.',
        validationSteps: [
          'Gather the missing evidence listed in the Diagnosis section.',
          'Re-run Data File Analysis once complete logs, metrics, trace IDs, and change history are attached.',
        ],
        rollback: ['No rollback required because no fix is recommended or applied.'],
      };

  return {
    caseId,
    caseName,
    caseIndex,
    startLine,
    endLine,
    recordCount: entries.length,
    blankLinesSkipped,
    malformedLinesSkipped,
    status: 'INCIDENT_FOUND',
    message: rootCauseEstablished
      ? mechanism.label
      : 'Root cause not established',
    summary: {
      errorLines: errorEntries.length,
      warnLines: warnEntries.length,
      alertLines: alertEntries.length,
      metricBreaches: breachEntries.length,
      changeRecords: changeEntries.length,
      relatedChangeRecords: precedingRelatedChanges.length,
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
  };
}

function buildFailedCaseResult(params: {
  caseName: string;
  caseIndex: number;
  startLine: number;
  endLine: number;
  reportPrefix: string;
  errorMessage: string;
}): DataFileCaseResult {
  const caseId = `${params.reportPrefix}-C${String(params.caseIndex + 1).padStart(2, '0')}`;
  return {
    caseId,
    caseName: params.caseName,
    caseIndex: params.caseIndex,
    startLine: params.startLine,
    endLine: params.endLine,
    recordCount: 0,
    blankLinesSkipped: 0,
    malformedLinesSkipped: 1,
    status: 'INCIDENT_FOUND',
    message: 'Root cause not established',
    summary: {
      errorLines: 0,
      warnLines: 0,
      alertLines: 0,
      metricBreaches: 0,
      changeRecords: 0,
      relatedChangeRecords: 0,
      changePrecedesError: false,
      hasTimestamps: false,
      hasTraceIds: false,
    },
    diagnosis: {
      rootCauseEstablished: false,
      faultCategory: 'Unparseable Case Data',
      what: `Root cause not established. This case could not be parsed cleanly (${params.errorMessage}).`,
      where: 'Unlocalized',
      why: 'Root cause not established because the case contained malformed data. Other cases in the file were analyzed independently.',
      confidenceScore: 0,
      confidenceBreakdown: [],
      missingData: ['Readable log, CSV, or JSON lines for this case'],
      evidenceLines: [],
    },
    remediation: {
      recommended: false,
      proposedFix: 'No fix recommended — root cause not established because this case could not be parsed cleanly.',
      impact: 'No change proposed.',
      risk: 'HIGH',
      riskDetails: 'Cannot evaluate risk without valid telemetry.',
      validationSteps: ['Inspect the lines inside this case and re-run Data File Analysis.'],
      rollback: ['No rollback required because no fix is recommended or applied.'],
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
  const reportId = `DFA-${Date.now().toString(36).toUpperCase()}-${Math.floor(100 + Math.random() * 899)}`;
  const analyzedAt = new Date().toISOString();

  if (format === 'json') {
    const parsed = parseJsonDocument(content);
    const caseRes = analyzeSingleCase({
      caseName: safeFilename,
      caseIndex: 0,
      startLine: 1,
      endLine: parsed.entries[parsed.entries.length - 1]?.lineNumber ?? 1,
      entries: parsed.entries,
      blankLinesSkipped: parsed.blankLinesSkipped,
      malformedLinesSkipped: parsed.malformedLinesSkipped,
      reportPrefix: reportId,
    });
    return {
      ok: true,
      result: {
        reportId,
        analyzedAt,
        filename: safeFilename,
        format,
        byteSize: validation.byteSize,
        isMultiCase: false,
        totalCases: 1,
        totalRecords: caseRes.recordCount,
        blankLinesSkipped: parsed.blankLinesSkipped,
        malformedLinesSkipped: parsed.malformedLinesSkipped,
        totalLinesSkipped: parsed.blankLinesSkipped + parsed.malformedLinesSkipped,
        readOnly: true,
        mutationsExecuted: 0,
        cases: [caseRes],
      },
    };
  }

  const { sections, isMultiCase } = splitIntoCaseSections(content, safeFilename);
  if (sections.length === 0) {
    return {
      ok: false,
      error: 'The file or pasted input contains no analyzable records.',
    };
  }

  const cases: DataFileCaseResult[] = [];
  let totalRecords = 0;
  let blankLinesSkipped = 0;
  let malformedLinesSkipped = 0;

  sections.forEach((section, idx) => {
    try {
      const sectionFormat =
        isMultiCase && section.lines.some((l) => l.text.trim().length > 0)
          ? detectFormat(section.lines.map((l) => l.text).join('\n'), filename)
          : format;
      const parsed = parseSectionEntries(section, sectionFormat);
      const caseRes = analyzeSingleCase({
        caseName: section.name,
        caseIndex: idx,
        startLine: section.startLine,
        endLine: section.endLine,
        entries: parsed.entries,
        blankLinesSkipped: parsed.blankLinesSkipped,
        malformedLinesSkipped: parsed.malformedLinesSkipped,
        reportPrefix: reportId,
      });
      cases.push(caseRes);
      totalRecords += caseRes.recordCount;
      blankLinesSkipped += parsed.blankLinesSkipped;
      malformedLinesSkipped += parsed.malformedLinesSkipped;
    } catch (err) {
      // One bad case must never crash the others
      const fallbackCase = buildFailedCaseResult({
        caseName: section.name,
        caseIndex: idx,
        startLine: section.startLine,
        endLine: section.endLine,
        reportPrefix: reportId,
        errorMessage: err instanceof Error ? err.message : 'unexpected parse error',
      });
      cases.push(fallbackCase);
      malformedLinesSkipped += fallbackCase.malformedLinesSkipped;
    }
  });

  return {
    ok: true,
    result: {
      reportId,
      analyzedAt,
      filename: safeFilename,
      format,
      byteSize: validation.byteSize,
      isMultiCase,
      totalCases: cases.length,
      totalRecords,
      blankLinesSkipped,
      malformedLinesSkipped,
      totalLinesSkipped: blankLinesSkipped + malformedLinesSkipped,
      readOnly: true,
      mutationsExecuted: 0,
      cases,
    },
  };
}
