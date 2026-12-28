import assert from 'node:assert/strict';
import { DATA_FILE_SAMPLES } from '../data/fileAnalysisSamples.ts';
import { analyzeDataFile, MAX_DATA_FILE_BYTES } from '../shared/dataFileAnalysis.ts';
import { guardrailInterceptor } from '../tools/readonly_connectors/guardrail.ts';

interface TestRow {
  label: string;
  outcome: string;
  confidence: string;
  evidenceLines: string;
  approvalCheck: string;
  pass: boolean;
  reason?: string;
}

const rows: TestRow[] = [];

// 1. Test all 6 sample datasets through the genuine parser/analyzer
for (const sample of DATA_FILE_SAMPLES) {
  const res = analyzeDataFile(sample.content, sample.filename);
  assert.equal(res.ok, true, `Sample ${sample.filename} failed validation: ${res.ok ? '' : res.error}`);
  const r = res.result;

  let pass = r.readOnly === true && r.mutationsExecuted === 0 && r.approval.status === 'Pending';
  let reason: string | undefined;

  if (sample.id === 'sample-healthy') {
    if (r.status !== 'NO_INCIDENT' || r.message !== 'No incident found') {
      pass = false;
      reason = `expected NO_INCIDENT ("No incident found"), got ${r.status} ("${r.message}")`;
    }
    rows.push({
      label: `Sample: ${sample.label}`,
      outcome: r.message,
      confidence: 'N/A',
      evidenceLines: '0 fault lines',
      approvalCheck: 'Pending (read-only)',
      pass,
      reason,
    });
    continue;
  }

  if (sample.id === 'sample-ambiguous') {
    const d = r.diagnosis!;
    const rem = r.remediation!;
    if (r.status !== 'INCIDENT_FOUND' || d.rootCauseEstablished !== false || rem.recommended !== false || d.missingData.length < 2) {
      pass = false;
      reason = `expected rootCauseEstablished=false, recommended=false, missingData>=2; got established=${d.rootCauseEstablished}, recommended=${rem.recommended}, missing=${d.missingData.length}`;
    }
    rows.push({
      label: `Sample: ${sample.label}`,
      outcome: 'Root cause not established (no fix)',
      confidence: `${d.confidenceScore}%`,
      evidenceLines: `${d.evidenceLines.length} verbatim line(s); missing: ${d.missingData.length}`,
      approvalCheck: `Starts ${r.approval.status}`,
      pass,
      reason,
    });
    continue;
  }

  const d = r.diagnosis!;
  const rem = r.remediation!;
  const expectedCategory =
    sample.id === 'sample-redis-eviction'
      ? 'Redis Cache Eviction Storm'
      : sample.id === 'sample-db-pool'
        ? 'Database Connection Pool Exhaustion'
        : sample.id === 'sample-rate-limit'
          ? 'Upstream Rate Limit (HTTP 429)'
          : 'Schema Drift / Breaking Column Change';

  if (
    r.status !== 'INCIDENT_FOUND' ||
    d.rootCauseEstablished !== true ||
    d.faultCategory !== expectedCategory ||
    !rem.recommended ||
    d.evidenceLines.length < 2 ||
    rem.validationSteps.length === 0 ||
    rem.rollback.length === 0
  ) {
    pass = false;
    reason = `status=${r.status}, established=${d.rootCauseEstablished}, category=${d.faultCategory} (expected ${expectedCategory}), recommended=${rem.recommended}`;
  }

  // Test Human Approval Gate Approve + Reject + Request info stay read-only
  const mutationsBefore = guardrailInterceptor.getSummary().mutationsExecuted;
  const approveEntry = guardrailInterceptor.recordHumanDecision({
    incidentId: r.reportId,
    decision: 'APPROVE',
    approverName: 'Test Operator',
    notes: 'Testing zero-mutation approval.',
  });
  const rejectEntry = guardrailInterceptor.recordHumanDecision({
    incidentId: r.reportId,
    decision: 'REJECT',
    approverName: 'Test Operator',
    notes: 'Testing reject audit entry.',
  });
  const infoEntry = guardrailInterceptor.recordHumanDecision({
    incidentId: r.reportId,
    decision: 'REQUEST_INFO',
    approverName: 'Test Operator',
    notes: 'Testing request info audit entry.',
  });
  const mutationsAfter = guardrailInterceptor.getSummary().mutationsExecuted;
  if (
    mutationsBefore !== 0 ||
    mutationsAfter !== 0 ||
    approveEntry.mode !== 'READ_ONLY' ||
    rejectEntry.mode !== 'READ_ONLY' ||
    infoEntry.mode !== 'READ_ONLY'
  ) {
    pass = false;
    reason = 'approval gate altered mutation counter or left READ_ONLY mode';
  }

  rows.push({
    label: `Sample: ${sample.label}`,
    outcome: d.faultCategory,
    confidence: `${d.confidenceScore}%`,
    evidenceLines: `${d.evidenceLines.length} verbatim line(s)`,
    approvalCheck: 'Pending -> Approve/Reject/Info (0 mutations)',
    pass,
    reason,
  });
}

// 2. Test uploaded file checks (empty, oversized > 1MB, binary/unreadable, unsupported ext, malformed JSON)
const emptyRes = analyzeDataFile('   \n  ', 'empty.log');
rows.push({
  label: 'Upload check: empty .log file',
  outcome: !emptyRes.ok ? `Rejected: ${emptyRes.error}` : 'Unexpectedly accepted',
  confidence: 'N/A',
  evidenceLines: '—',
  approvalCheck: 'Blocked cleanly',
  pass: !emptyRes.ok && emptyRes.error.toLowerCase().includes('empty'),
});

const bigContent = 'INFO ok status=200\n'.repeat(Math.ceil((MAX_DATA_FILE_BYTES + 2048) / 19));
const bigRes = analyzeDataFile(bigContent, 'huge.log');
rows.push({
  label: 'Upload check: oversized (>1 MB) .log file',
  outcome: !bigRes.ok ? `Rejected: ${bigRes.error}` : 'Unexpectedly accepted',
  confidence: 'N/A',
  evidenceLines: '—',
  approvalCheck: 'Blocked cleanly',
  pass: !bigRes.ok && bigRes.error.toLowerCase().includes('too large'),
});

const binaryRes = analyzeDataFile('ERROR\u0000\u0000corrupt binary data', 'bad.txt');
rows.push({
  label: 'Upload check: binary/unreadable .txt file',
  outcome: !binaryRes.ok ? `Rejected: ${binaryRes.error}` : 'Unexpectedly accepted',
  confidence: 'N/A',
  evidenceLines: '—',
  approvalCheck: 'Blocked cleanly',
  pass: !binaryRes.ok && binaryRes.error.toLowerCase().includes('binary'),
});

const extRes = analyzeDataFile('INFO ok', 'malware.exe');
rows.push({
  label: 'Upload check: unsupported .exe extension',
  outcome: !extRes.ok ? `Rejected: ${extRes.error}` : 'Unexpectedly accepted',
  confidence: 'N/A',
  evidenceLines: '—',
  approvalCheck: 'Blocked cleanly',
  pass: !extRes.ok && extRes.error.toLowerCase().includes('unsupported'),
});

const badJsonRes = analyzeDataFile('{ not valid json', 'broken.json');
rows.push({
  label: 'Upload check: unreadable malformed .json',
  outcome: !badJsonRes.ok ? `Rejected: ${badJsonRes.error}` : 'Unexpectedly accepted',
  confidence: 'N/A',
  evidenceLines: '—',
  approvalCheck: 'Blocked cleanly',
  pass: !badJsonRes.ok && badJsonRes.error.toLowerCase().includes('json'),
});

// 3. Test custom .log upload with clear ERROR lines but NO preceding change record
const noChangeLog = `2026-12-28T02:00:01Z ERROR service=checkout-service trace_id=tr-nc-1 HTTP 503 Service Unavailable connection pool exhausted
2026-12-28T02:00:05Z ERROR service=postgres-primary trace_id=tr-nc-1 FATAL: remaining connection slots are reserved db_pool=100%`;
const noChangeRes = analyzeDataFile(noChangeLog, 'no-change-upload.log');
const ncOk =
  noChangeRes.ok &&
  noChangeRes.result.status === 'INCIDENT_FOUND' &&
  noChangeRes.result.diagnosis?.rootCauseEstablished === false &&
  noChangeRes.result.remediation?.recommended === false &&
  noChangeRes.result.diagnosis.missingData.some((m) => m.toLowerCase().includes('change'));
rows.push({
  label: 'Custom .log upload: error with NO preceding change',
  outcome: noChangeRes.ok
    ? `established=${noChangeRes.result.diagnosis?.rootCauseEstablished}, fixRecommended=${noChangeRes.result.remediation?.recommended}`
    : noChangeRes.error,
  confidence: noChangeRes.ok ? `${noChangeRes.result.diagnosis?.confidenceScore}%` : 'N/A',
  evidenceLines: noChangeRes.ok ? `${noChangeRes.result.diagnosis?.evidenceLines.length} verbatim line(s)` : '—',
  approvalCheck: 'Pending (no fix recommended)',
  pass: Boolean(ncOk),
});

// 4. Test real custom .txt upload WITH preceding change record
const customValidLog = `2026-12-28T02:05:00Z INFO service=checkout-service commit=ab12cd34 config push updated redis maxmemory=2gb ttl=5
2026-12-28T02:05:30Z ERROR service=checkout-service trace_id=tr-up-9 redis evicted_keys spiked cache_hit_ratio=0.08 status=504`;
const validRes = analyzeDataFile(customValidLog, 'custom-upload.txt');
const validOk =
  validRes.ok &&
  validRes.result.status === 'INCIDENT_FOUND' &&
  validRes.result.diagnosis?.rootCauseEstablished === true &&
  validRes.result.diagnosis.faultCategory === 'Redis Cache Eviction Storm' &&
  validRes.result.diagnosis.evidenceLines.length === 2;
rows.push({
  label: 'Custom .txt upload: valid config + eviction error',
  outcome: validRes.ok ? validRes.result.diagnosis?.faultCategory ?? 'error' : validRes.error,
  confidence: validRes.ok ? `${validRes.result.diagnosis?.confidenceScore}%` : 'N/A',
  evidenceLines: validRes.ok ? `${validRes.result.diagnosis?.evidenceLines.length} verbatim line(s)` : '—',
  approvalCheck: 'Pending (read-only)',
  pass: Boolean(validOk),
});

console.log('\n=== DATA FILE ANALYSIS VERIFICATION ===\n');
for (const r of rows) {
  console.log(
    `[${r.pass ? 'PASS' : 'FAIL'}] ${r.label}\n  outcome=${r.outcome} | confidence=${r.confidence} | evidence=${r.evidenceLines} | approval=${r.approvalCheck}${r.reason ? `\n  REASON: ${r.reason}` : ''}`,
  );
}
console.log(`\nAudit hash chain valid: ${guardrailInterceptor.verifyIntegrity()} | Total mutations executed: ${guardrailInterceptor.getSummary().mutationsExecuted}`);

if (rows.some((r) => !r.pass) || !guardrailInterceptor.verifyIntegrity()) {
  process.exit(1);
}
