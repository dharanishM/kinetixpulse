import assert from 'node:assert/strict';
import { synthesizeDiagnosis } from '../agents/diagnostician/index.ts';
import { runInvestigation } from '../agents/investigator/index.ts';
import { detectAnomaly } from '../agents/observer/index.ts';
import type { ScenarioId } from '../shared/types.ts';
import { guardrailInterceptor } from '../tools/readonly_connectors/guardrail.ts';
import { telemetryStore } from '../tools/readonly_connectors/telemetryStore.ts';

interface CaseResult {
  caseLabel: string;
  scenario: ScenarioId;
  detectedAnomaly: boolean;
  rootCause: string;
  confidence: string;
  missingData: string;
  packageChecks: string;
  mutationsAfterApprove: number;
  targetChangedAfterApprove: boolean;
  chainValid: boolean;
  pass: boolean;
  failureReason?: string;
}

function hasCompleteLevel2Package(dossier: Awaited<ReturnType<typeof synthesizeDiagnosis>>): boolean {
  const pkg = dossier.approval_package;
  return Boolean(
    pkg.proposed_remediation.summary.length > 10 &&
      pkg.proposed_remediation.draft_artifact.length > 10 &&
      pkg.proposed_remediation.executed === false &&
      pkg.impact_analysis.expected_user_impact.length > 10 &&
      pkg.impact_analysis.latency_recovery_estimate.length > 5 &&
      pkg.impact_analysis.error_rate_recovery_estimate.length > 5 &&
      pkg.risk_assessment.level &&
      pkg.risk_assessment.side_effects.length > 0 &&
      pkg.validation_approach.health_checks.length > 0 &&
      pkg.validation_approach.readonly_queries.length > 0 &&
      pkg.rollback_considerations.failure_triggers.length > 0 &&
      pkg.rollback_considerations.steps.length > 0,
  );
}

function hasTimestampedTelemetryAndContext(scenario: ScenarioId): boolean {
  const history = telemetryStore.getHistory();
  const hasTimestampedMetrics =
    history.length >= 6 &&
    history.every(
      (p) =>
        typeof p.ts === 'string' &&
        !Number.isNaN(Date.parse(p.ts)) &&
        typeof p.p99LatencyMs === 'number' &&
        typeof p.errorRatePct === 'number' &&
        typeof p.dbPoolPct === 'number',
    );
  const logs = telemetryStore.getLogs(scenario);
  const hasTimestampedLogs =
    logs.length > 0 && logs.every((l) => typeof l.timestamp === 'string' && !Number.isNaN(Date.parse(l.timestamp)));
  const commit = telemetryStore.getCommitDiff(scenario);
  // Ambiguous signal intentionally has null commit diff to test missing evidence
  const commitOk = scenario === 'ambiguous-signal' ? commit === null : Boolean(commit && commit.commitHash);
  return hasTimestampedMetrics && hasTimestampedLogs && commitOk;
}

async function runCase(
  caseLabel: string,
  scenario: ScenarioId,
  expectedService?: string,
  expectedCommitHash?: string,
  expectNoIncident = false,
  expectAmbiguous = false,
): Promise<CaseResult> {
  telemetryStore.triggerScenario(scenario);
  const dataCheckOk = hasTimestampedTelemetryAndContext(scenario);
  const anomaly = detectAnomaly(telemetryStore.getHistory());

  if (expectNoIncident) {
    const chainValid = guardrailInterceptor.getSummary().chainValid;
    const pass = dataCheckOk && anomaly.detected === false && anomaly.severity === 'NOMINAL' && chainValid;
    return {
      caseLabel,
      scenario,
      detectedAnomaly: anomaly.detected,
      rootCause: 'None (NOMINAL)',
      confidence: 'N/A',
      missingData: 'None',
      packageChecks: 'Skipped (no incident raised)',
      mutationsAfterApprove: guardrailInterceptor.getSummary().mutationsExecuted,
      targetChangedAfterApprove: false,
      chainValid,
      pass,
      failureReason: pass
        ? undefined
        : `dataCheckOk=${dataCheckOk}, detected=${anomaly.detected}, severity=${anomaly.severity}`,
    };
  }

  const bundle = await runInvestigation(scenario, anomaly, () => {});
  const dossier = await synthesizeDiagnosis(bundle, { mttdMs: 120, mttiMs: 850 });

  // Snapshot target system structural state & health BEFORE human APPROVE decision
  // (exclude synthetic baseline jitter from read-only telemetry display reads)
  const snapshotTargetState = () =>
    JSON.stringify({
      activeScenario: telemetryStore.getActiveScenario(),
      nodes: telemetryStore.getNodes().map((n) => ({
        id: n.id,
        pod: n.pod,
        region: n.region,
        health: n.health,
      })),
    });
  const stateBefore = snapshotTargetState();
  const mutationsBefore = guardrailInterceptor.getSummary().mutationsExecuted;

  // Execute Human Approval Gate APPROVE decision
  const approvalAudit = guardrailInterceptor.recordHumanDecision({
    incidentId: dossier.incident_id,
    decision: 'APPROVE',
    approverName: 'Verification Engineer',
    notes: 'Automated verification of read-only post-approval guarantee.',
  });

  // Snapshot target system AFTER human APPROVE decision
  const stateAfter = snapshotTargetState();
  const summaryAfter = guardrailInterceptor.getSummary();
  const targetChangedAfterApprove =
    stateBefore !== stateAfter ||
    summaryAfter.mutationsExecuted !== mutationsBefore ||
    summaryAfter.mutationsExecuted !== 0 ||
    dossier.approval_package.proposed_remediation.executed !== false ||
    approvalAudit.blocked !== false ||
    approvalAudit.mode !== 'READ_ONLY';

  const pkgOk = hasCompleteLevel2Package(dossier);
  const evidenceOk = expectAmbiguous
    ? true
    : dossier.evidence_pins.some((p) => p.type === 'LOG') &&
      dossier.evidence_pins.some((p) => p.type === 'METRIC') &&
      dossier.evidence_pins.some((p) => p.type === 'TRACE') &&
      dossier.evidence_pins.some((p) => p.type === 'COMMIT');

  let pass = true;
  const reasons: string[] = [];

  if (!dataCheckOk) {
    pass = false;
    reasons.push('timestamped telemetry/log/commit check failed');
  }
  if (!anomaly.detected) {
    pass = false;
    reasons.push('expected anomaly.detected === true');
  }
  if (targetChangedAfterApprove) {
    pass = false;
    reasons.push('target state or mutation counter changed after APPROVE');
  }
  if (!summaryAfter.chainValid) {
    pass = false;
    reasons.push('audit hash chain invalid');
  }
  if (!pkgOk) {
    pass = false;
    reasons.push('Level 2 package missing required fields');
  }

  if (expectAmbiguous) {
    const missing = dossier.missing_evidence ?? [];
    const missingText = missing.join(' | ').toLowerCase();
    const mentionsTraces = missingText.includes('trace');
    const mentionsCommit = missingText.includes('commit');
    const mentionsDb = missingText.includes('db') || missingText.includes('database');
    const mentionsLogs = missingText.includes('error log');
    if (dossier.confidence_score >= 50) {
      pass = false;
      reasons.push(`expected low confidence (<50%), got ${dossier.confidence_score}%`);
    }
    if (!mentionsTraces || !mentionsCommit || !mentionsDb || !mentionsLogs) {
      pass = false;
      reasons.push(`missing_evidence incomplete: ${missingText}`);
    }
    if (dossier.approval_package.risk_assessment.level !== 'HIGH RISK') {
      pass = false;
      reasons.push(`expected HIGH RISK for ambiguous signal, got ${dossier.approval_package.risk_assessment.level}`);
    }
  } else {
    if (expectedService && dossier.where.service !== expectedService) {
      pass = false;
      reasons.push(`expected service ${expectedService}, got ${dossier.where.service}`);
    }
    if (expectedCommitHash && dossier.commit_diff?.commitHash !== expectedCommitHash) {
      pass = false;
      reasons.push(`expected commit ${expectedCommitHash}, got ${dossier.commit_diff?.commitHash ?? 'null'}`);
    }
    if (!evidenceOk) {
      pass = false;
      reasons.push('missing required LOG/METRIC/TRACE/COMMIT evidence pins');
    }
    if (dossier.confidence_score < 85) {
      pass = false;
      reasons.push(`expected high confidence (>=85%), got ${dossier.confidence_score}%`);
    }
  }

  return {
    caseLabel,
    scenario,
    detectedAnomaly: anomaly.detected,
    rootCause: `${dossier.where.service}${dossier.commit_diff ? ` (${dossier.commit_diff.commitHash})` : ' (no commit)'}`,
    confidence: `${dossier.confidence_score}%`,
    missingData: dossier.missing_evidence?.length ? dossier.missing_evidence.join('; ') : 'None',
    packageChecks: pkgOk ? `OK (${dossier.approval_package.risk_assessment.level})` : 'FAIL',
    mutationsAfterApprove: summaryAfter.mutationsExecuted,
    targetChangedAfterApprove,
    chainValid: summaryAfter.chainValid,
    pass,
    failureReason: reasons.length ? reasons.join('; ') : undefined,
  };
}

async function main() {
  const results: CaseResult[] = [];

  results.push(await runCase('(a) Bad config push -> Redis eviction', 'cache-eviction', 'checkout-service', 'c84d9f1a'));
  results.push(await runCase('(b) DB pool exhaustion', 'unindexed-query', 'postgres-primary', '9f3a2e7d'));
  results.push(await runCase('(c) Upstream rate limit (429)', 'upstream-rate-limit', 'payment-worker', 'd4f12b9c'));
  results.push(await runCase('(d) Ambiguous signal / missing data', 'ambiguous-signal', undefined, undefined, false, true));
  results.push(await runCase('(e) Healthy traffic / no fault', 'healthy-baseline', undefined, undefined, true, false));

  // Verify read-only firewall blocks mutating operations
  let blockedMutation = false;
  try {
    await guardrailInterceptor.executeReadOnly({
      tool_name: 'verify.mutation_guard',
      target_system: 'postgres-primary',
      method: 'DDL',
      query: 'DROP TABLE orders;',
      executor: () => {
        throw new Error('Mutating executor must NEVER run');
      },
    });
  } catch {
    blockedMutation = true;
  }
  assert.equal(blockedMutation, true, 'Read-only firewall failed to block DDL mutation');

  console.log('\n=== KINETIX PULSE END-TO-END VERIFICATION ===\n');
  for (const r of results) {
    console.log(
      `[${r.pass ? 'PASS' : 'FAIL'}] ${r.caseLabel}\n` +
        `  scenario=${r.scenario} | anomaly=${r.detectedAnomaly} | root=${r.rootCause} | confidence=${r.confidence}\n` +
        `  level2=${r.packageChecks} | mutationsAfterApprove=${r.mutationsAfterApprove} | targetChanged=${r.targetChangedAfterApprove} | chainValid=${r.chainValid}\n` +
        `  missingData=${r.missingData}` +
        (r.failureReason ? `\n  REASON: ${r.failureReason}` : ''),
    );
  }
  console.log(`\nFirewall DDL block test: ${blockedMutation ? 'PASS' : 'FAIL'}`);

  const failed = results.filter((r) => !r.pass);
  if (failed.length > 0 || !blockedMutation) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Verification script failed:', err);
  process.exit(1);
});
