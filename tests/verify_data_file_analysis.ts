import assert from 'node:assert/strict';
import { DATA_FILE_SAMPLES } from '../data/fileAnalysisSamples.ts';
import { analyzeDataFile, buildEvidenceTimeline, MAX_DATA_FILE_BYTES } from '../shared/dataFileAnalysis.ts';
import { guardrailInterceptor } from '../tools/readonly_connectors/guardrail.ts';

interface TestRow {
  label: string;
  outcome: string;
  confidence: string;
  evidence: string;
  pass: boolean;
  reason?: string;
}

const rows: TestRow[] = [];

function getSample(id: string) {
  const s = DATA_FILE_SAMPLES.find((x) => x.id === id);
  assert.ok(s, `Missing sample ${id}`);
  return s;
}

// 1. Redis eviction (sample)
{
  const s = getSample('sample-redis-eviction');
  const res = analyzeDataFile(s.content, s.filename);
  const c = res.ok ? res.result.cases[0] : null;
  const warnLinesLabeledWarn =
    c?.diagnosis?.evidenceLines
      .filter((l) => /\bWARN\b/.test(l.text))
      .every((l) => l.category === 'WARN') ?? false;
  const pass = Boolean(
    res.ok &&
      c &&
      c.status === 'INCIDENT_FOUND' &&
      c.diagnosis?.rootCauseEstablished === true &&
      c.diagnosis.faultCategory === 'Redis Cache Eviction Storm' &&
      c.remediation?.recommended === true &&
      warnLinesLabeledWarn,
  );
  rows.push({
    label: 'Redis eviction (.log)',
    outcome: c?.diagnosis?.faultCategory ?? (res.ok ? c?.message ?? '' : res.error),
    confidence: c?.diagnosis ? `${c.diagnosis.confidenceScore}%` : 'N/A',
    evidence: `${c?.diagnosis?.evidenceLines.length ?? 0} line(s), WARN labeled WARN=${warnLinesLabeledWarn}`,
    pass,
  });
}

// 2. Database pool exhaustion (pool setting change + "connection pool exhausted")
{
  const dbLog = `2026-12-28T01:10:00Z INFO monitor database pool setting changed max_connections=10 pool_size=10
2026-12-28T01:11:00Z ERROR ingestion trace_id=tr-db1 connection pool exhausted db_pool=35% -> 100% status=503`;
  const res = analyzeDataFile(dbLog, 'db-pool-settings.log');
  const c = res.ok ? res.result.cases[0] : null;
  const pass = Boolean(
    res.ok &&
      c &&
      c.diagnosis?.rootCauseEstablished === true &&
      c.diagnosis.faultCategory === 'Database Connection Pool Exhaustion' &&
      c.diagnosis.where.startsWith('ingestion') &&
      c.remediation?.recommended === true,
  );
  rows.push({
    label: 'Database pool exhaustion (pool settings)',
    outcome: c ? `${c.diagnosis?.faultCategory} @ ${c.diagnosis?.where}` : res.ok ? '' : res.error,
    confidence: c?.diagnosis ? `${c.diagnosis.confidenceScore}%` : 'N/A',
    evidence: `${c?.diagnosis?.evidenceLines.length ?? 0} line(s)`,
    pass,
  });
}

// 3. Rate limit (upstream quota reduction + HTTP 429)
{
  const rlLog = `2026-12-28T01:20:00Z INFO partner upstream quota reduced from 500rps to 50rps
2026-12-28T01:21:00Z ERROR partner trace_id=tr-rl1 HTTP 429 Too Many Requests p99=95ms -> 1850ms error_rate=0.2% -> 6.4%`;
  const res = analyzeDataFile(rlLog, 'rate-limit-quota.log');
  const c = res.ok ? res.result.cases[0] : null;
  const pass = Boolean(
    res.ok &&
      c &&
      c.diagnosis?.rootCauseEstablished === true &&
      c.diagnosis.faultCategory === 'Upstream Rate Limit (HTTP 429)' &&
      c.diagnosis.where.startsWith('partner') &&
      c.summary.metricBreaches === 1 &&
      (c.diagnosis.what.includes('p99=1850ms') && c.diagnosis.what.includes('error_rate=6.4%')),
  );
  rows.push({
    label: 'Upstream rate limit (quota cut + HTTP 429)',
    outcome: c ? `${c.diagnosis?.faultCategory} @ ${c.diagnosis?.where}` : res.ok ? '' : res.error,
    confidence: c?.diagnosis ? `${c.diagnosis.confidenceScore}%` : 'N/A',
    evidence: `post-arrow p99=1850ms, err=6.4%`,
    pass,
  });
}

// 4. Schema drift (field rename + KeyError + transform/ci service names)
{
  const sdLog = `2026-12-28T01:30:00Z INFO ci field rename deployed: user_id renamed to account_id
2026-12-28T01:31:00Z ERROR transform trace_id=tr-sd1 KeyError: 'user_id' schema mismatch status=500`;
  const res = analyzeDataFile(sdLog, 'schema-rename.log');
  const c = res.ok ? res.result.cases[0] : null;
  const pass = Boolean(
    res.ok &&
      c &&
      c.diagnosis?.rootCauseEstablished === true &&
      c.diagnosis.faultCategory === 'Schema Drift / Breaking Column Change' &&
      c.diagnosis.where.startsWith('transform') &&
      c.remediation?.recommended === true,
  );
  rows.push({
    label: 'Schema drift (field rename + KeyError)',
    outcome: c ? `${c.diagnosis?.faultCategory} @ ${c.diagnosis?.where}` : res.ok ? '' : res.error,
    confidence: c?.diagnosis ? `${c.diagnosis.confidenceScore}%` : 'N/A',
    evidence: `${c?.diagnosis?.evidenceLines.length ?? 0} line(s)`,
    pass,
  });
}

// 5. Ambiguous signal -> root cause not established & no fix recommended
{
  const s = getSample('sample-ambiguous');
  const res = analyzeDataFile(s.content, s.filename);
  const c = res.ok ? res.result.cases[0] : null;
  const pass = Boolean(
    res.ok &&
      c &&
      c.status === 'INCIDENT_FOUND' &&
      c.diagnosis?.rootCauseEstablished === false &&
      c.remediation?.recommended === false &&
      c.diagnosis.what.toLowerCase().includes('root cause not established') &&
      c.approval.status === 'Pending',
  );
  rows.push({
    label: 'Ambiguous signal (.txt)',
    outcome: c ? `Root cause not established (fix=${c.remediation?.recommended})` : '',
    confidence: c?.diagnosis ? `${c.diagnosis.confidenceScore}%` : 'N/A',
    evidence: `${c?.diagnosis?.evidenceLines.length ?? 0} line(s); missing=${c?.diagnosis?.missingData.length ?? 0}`,
    pass,
  });
}

// 6. Healthy traffic -> No incident found (including recovery arrow 1850ms -> 95ms)
{
  const s = getSample('sample-healthy');
  const res = analyzeDataFile(s.content, s.filename);
  const recovery = analyzeDataFile(
    '2026-12-28T02:00:00Z INFO monitor p99=1850ms -> 95ms 5xx=8.4% -> 0.2% status=200',
    'recovery.log',
  );
  const c = res.ok ? res.result.cases[0] : null;
  const rc = recovery.ok ? recovery.result.cases[0] : null;
  const pass = Boolean(
    res.ok && c?.status === 'NO_INCIDENT' && recovery.ok && rc?.status === 'NO_INCIDENT',
  );
  rows.push({
    label: 'Healthy traffic & recovery arrow (1850ms->95ms)',
    outcome: `${c?.message ?? 'ERR'} | recovery=${rc?.message ?? 'ERR'}`,
    confidence: 'N/A',
    evidence: '0 breaches',
    pass,
  });
}

// 7. Empty file
{
  const res = analyzeDataFile('   \n\n  ', 'empty.log');
  rows.push({
    label: 'Empty file (.log)',
    outcome: !res.ok ? `Rejected: ${res.error}` : 'Unexpectedly accepted',
    confidence: 'N/A',
    evidence: '—',
    pass: !res.ok && res.error.toLowerCase().includes('empty'),
  });
}

// 8. Multi-case isolation + WARN labeling + skip counts + post-Approve read-only guarantee
{
  const multi = `### Case A: WARN only must stay WARN
2026-12-28T01:00:00Z WARN monitor p99=120ms -> 480ms 5xx=0.4% -> 3.2%

{{{malformed line

### Case B: Service names after timestamp (ingestion, ci)
2026-12-28T01:05:00Z INFO ci schema rename field email renamed to primary_email
2026-12-28T01:06:00Z ERROR ingestion trace_id=tr-m2 KeyError: 'email' status=500

### Case C: Healthy baseline with "error" in header
2026-12-28T01:10:00Z INFO monitor status=200 p99=320ms 5xx=2.5%`;

  const res = analyzeDataFile(multi, 'suite.log');
  const cA = res.ok ? res.result.cases[0] : null;
  const cB = res.ok ? res.result.cases[1] : null;
  const cC = res.ok ? res.result.cases[2] : null;
  const cAWarnLabel =
    cA?.summary.errorLines === 0 &&
    cA?.summary.warnLines === 1 &&
    (cA.diagnosis?.evidenceLines.every((l) => l.category === 'WARN') ?? false);
  const cBDiag =
    cB?.diagnosis?.rootCauseEstablished === true &&
    cB.diagnosis.faultCategory === 'Schema Drift / Breaking Column Change' &&
    cB.diagnosis.where.startsWith('ingestion');
  const cCHealthy = cC?.status === 'NO_INCIDENT';

  // Verify Approve is strictly read-only
  const beforeMut = guardrailInterceptor.getSummary().mutationsExecuted;
  const audit = guardrailInterceptor.recordHumanDecision({
    incidentId: cB?.caseId ?? 'TEST',
    decision: 'APPROVE',
    approverName: 'QA Engineer',
    notes: 'Read-only verification.',
  });
  const afterMut = guardrailInterceptor.getSummary().mutationsExecuted;

  const pass = Boolean(
    res.ok &&
      res.result.totalCases === 3 &&
      res.result.malformedLinesSkipped === 1 &&
      res.result.blankLinesSkipped >= 2 &&
      cAWarnLabel &&
      cBDiag &&
      cCHealthy &&
      beforeMut === 0 &&
      afterMut === 0 &&
      audit.mode === 'READ_ONLY',
  );
  rows.push({
    label: 'Multi-case + WARN label + skipped lines + Approve',
    outcome: res.ok
      ? `${res.result.totalCases} cases; skipped=${res.result.blankLinesSkipped} blank, ${res.result.malformedLinesSkipped} malformed; mut=${afterMut}`
      : res.error,
    confidence: `${cA?.diagnosis?.confidenceScore ?? 0}% / ${cB?.diagnosis?.confidenceScore ?? 0}% / N/A`,
    evidence: `warnOnly=${cAWarnLabel}, cB=${cB?.diagnosis?.where}, cC=${cC?.status}`,
    pass,
  });
}

// 9. File guards (> 1 MB, binary/unreadable, unsupported extension, malformed JSON)
{
  const big = analyzeDataFile('INFO ok status=200\n'.repeat(Math.ceil((MAX_DATA_FILE_BYTES + 4096) / 19)), 'big.log');
  const bin = analyzeDataFile('ERROR\u0000\u0000binary', 'bad.txt');
  const ext = analyzeDataFile('INFO ok', 'script.exe');
  const json = analyzeDataFile('{bad json', 'broken.json');
  rows.push({
    label: 'File guards (>1MB, binary, unsupported, bad JSON)',
    outcome: !big.ok && !bin.ok && !ext.ok && !json.ok ? 'All 4 rejected cleanly' : 'Guard failed',
    confidence: 'N/A',
    evidence: '—',
    pass: !big.ok && !bin.ok && !ext.ok && !json.ok,
  });
}

// 10. Evidence timeline order + evidence-scoped remediation & undo rollback
{
  const s = getSample('sample-redis-eviction');
  const redisRes = analyzeDataFile(s.content, s.filename);
  const redisCase = redisRes.ok ? redisRes.result.cases[0] : null;
  const tl = redisCase?.diagnosis ? buildEvidenceTimeline(redisCase.diagnosis.evidenceLines) : [];
  const stageRank: Record<string, number> = { CHANGE: 0, WARN: 1, ERROR: 2, ALERT: 3, METRIC_BREACH: 4 };
  const timelineOrdered = tl.length >= 3 && tl.every((item, i) => i === 0 || stageRank[item.category] >= stageRank[tl[i - 1].category]);

  const dbPoolOnly = analyzeDataFile(
    `2026-12-28T01:10:00Z INFO monitor database pool setting changed max_connections=10 pool_size=10
2026-12-28T01:11:00Z ERROR ingestion connection pool exhausted db_pool=35% -> 100% status=503`,
    'pool-only.log',
  );
  const dbCase = dbPoolOnly.ok ? dbPoolOnly.result.cases[0] : null;
  const dbText = [
    dbCase?.remediation?.proposedFix ?? '',
    dbCase?.remediation?.impact ?? '',
    ...(dbCase?.remediation?.validationSteps ?? []),
  ]
    .join(' ')
    .toLowerCase();
  const dbScopedOk = Boolean(
    dbCase?.remediation &&
      !dbText.includes('sequential scan') &&
      !dbText.includes('explain') &&
      dbCase.remediation.rollback.some((r) => r.toLowerCase().includes('to undo this fix')),
  );

  const schemaOnly = analyzeDataFile(
    `2026-12-28T01:30:00Z INFO ci field rename deployed: user_id renamed to account_id
2026-12-28T01:31:00Z ERROR transform KeyError: 'user_id' status=500`,
    'field-rename.log',
  );
  const sdCase = schemaOnly.ok ? schemaOnly.result.cases[0] : null;
  const sdText = [
    sdCase?.remediation?.proposedFix ?? '',
    sdCase?.remediation?.impact ?? '',
  ]
    .join(' ')
    .toLowerCase();
  const sdScopedOk = Boolean(
    sdCase?.remediation &&
      sdText.includes('keyerror') &&
      !sdText.includes('missing-column') &&
      sdCase.remediation.rollback.some((r) => r.toLowerCase().includes('to undo this fix')),
  );

  rows.push({
    label: 'Evidence timeline order & evidence-scoped remediation/rollback',
    outcome: `timelineOrdered=${timelineOrdered}, dbScoped=${dbScopedOk}, sdScoped=${sdScopedOk}`,
    confidence: 'N/A',
    evidence: `stages=${tl.map((x) => x.category).join('->')}`,
    pass: timelineOrdered && dbScopedOk && sdScopedOk,
  });
}

console.log('\n=== DATA FILE ANALYSIS AUTOMATED TESTS ===\n');
for (const r of rows) {
  console.log(
    `[${r.pass ? 'PASS' : 'FAIL'}] ${r.label}\n  outcome=${r.outcome} | confidence=${r.confidence} | evidence=${r.evidence}${r.reason ? `\n  REASON: ${r.reason}` : ''}`,
  );
}
console.log(
  `\nAudit hash chain valid: ${guardrailInterceptor.verifyIntegrity()} | Mutations executed: ${guardrailInterceptor.getSummary().mutationsExecuted}`,
);

if (rows.some((r) => !r.pass) || !guardrailInterceptor.verifyIntegrity()) {
  process.exit(1);
}
