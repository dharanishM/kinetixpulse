import type { RCADossier } from '../../shared/types.ts';

function buildExportEnvelope(dossier: RCADossier) {
  return {
    read_only: true,
    human_approval_status: dossier.human_approval.status,
    approver_name: dossier.human_approval.approver_name,
    timestamp: dossier.human_approval.decided_at ?? dossier.generated_at,
    level_1_rca: {
      incident_id: dossier.incident_id,
      scenario_id: dossier.scenario_id,
      scenario_title: dossier.scenario_title,
      severity: dossier.severity,
      synthesis_engine: dossier.synthesis_engine,
      partial_telemetry: Boolean(dossier.partial_telemetry),
      mttd_ms: dossier.mttd_ms,
      mtti_ms: dossier.mtti_ms,
      what: dossier.what,
      where: dossier.where,
      why: dossier.why,
      confidence_score: dossier.confidence_score,
      confidence_breakdown: dossier.confidence_breakdown,
      evidence_pins: dossier.evidence_pins,
      ruled_out: dossier.ruled_out,
      commit_diff: dossier.commit_diff,
      metric_deltas: dossier.metric_deltas,
      supporting_logs: dossier.supporting_logs,
      traces: dossier.traces,
    },
    level_2_approval_package: dossier.approval_package,
    human_approval: dossier.human_approval,
    read_only_guarantee: dossier.read_only_guarantee,
  };
}

export function formatDossierAsMarkdown(dossier: RCADossier): string {
  const confidenceLines = dossier.confidence_breakdown
    .map(
      (f) =>
        `- **${f.label}:** +${f.points}/${f.maxPoints}% — ${f.rationale}`,
    )
    .join('\n');

  const pinLines = dossier.evidence_pins
    .map(
      (p) =>
        `| ${p.type} | \`${p.service}\` | \`${p.reference}\` | ${p.excerpt.replace(/\|/g, '\\|')} |`,
    )
    .join('\n');

  const ruledOutLines = dossier.ruled_out
    .map((r) => `- **${r.service}** (${r.hypothesis}): ${r.reason}`)
    .join('\n');

  const pkg = dossier.approval_package;
  const sideEffects = pkg.risk_assessment.side_effects.map((s) => `- ${s}`).join('\n');
  const healthChecks = pkg.validation_approach.health_checks.map((c) => `- ${c}`).join('\n');
  const roQueries = pkg.validation_approach.readonly_queries.map((q) => `- \`${q}\``).join('\n');
  const triggers = pkg.rollback_considerations.failure_triggers.map((t) => `- ${t}`).join('\n');
  const rollbackSteps = pkg.rollback_considerations.steps
    .map((s, i) => `${i + 1}. ${s}`)
    .join('\n');

  const diffSection = dossier.commit_diff
    ? `## Correlated Commit Diff\n\n- **Commit:** \`${dossier.commit_diff.commitHash}\` (\`${dossier.commit_diff.repo}\`)\n- **Author:** ${dossier.commit_diff.author}\n- **Message:** ${dossier.commit_diff.message}\n\n\`\`\`diff\n${dossier.commit_diff.diff}\n\`\`\`\n`
    : '';

  const approvalTimestamp = dossier.human_approval.decided_at ?? dossier.generated_at;

  return `# Root Cause Analysis & Remediation Approval Package — ${dossier.incident_id}

- **read_only:** \`true\`
- **human_approval_status:** \`${dossier.human_approval.status}\`
- **approver_name:** ${dossier.human_approval.approver_name ?? 'PENDING_HUMAN_SIGN_OFF'}
- **timestamp:** ${approvalTimestamp}
- **reviewer_notes:** ${dossier.human_approval.reviewer_notes ?? 'None'}
- **automated_execution:** \`false\` (No infrastructure changes applied)
- **decision_hash:** \`${dossier.human_approval.decision_hash ?? 'UNVERIFIED'}\`

---

# Part 1 — Level 1 Root Cause Analysis (RCA)

- **Scenario:** ${dossier.scenario_title}
- **Severity:** ${dossier.severity}
- **Partial/Noisy Telemetry:** \`${Boolean(dossier.partial_telemetry)}\`
- **Synthesis Engine:** \`${dossier.synthesis_engine}\`
- **MTTD (Detect):** **${dossier.mttd_ms} ms** · **MTTI (Investigate):** **${(dossier.mtti_ms / 1000).toFixed(2)} s**
- **Confidence Score:** **${dossier.confidence_score}%**
- **Read-Only Guarantee:** \`${dossier.read_only_guarantee.mode}\` · ${dossier.read_only_guarantee.total_tool_calls} tool calls · **${dossier.read_only_guarantee.mutations_executed} mutations executed** · ${dossier.read_only_guarantee.mutations_blocked} blocked · Audit head hash \`${dossier.read_only_guarantee.audit_head_hash}\`

## WHAT Went Wrong
${dossier.what}

## WHERE It Happened
- **Service:** \`${dossier.where.service}\`
- **Endpoint / Table:** \`${dossier.where.endpoint_or_table}\`
- **Pod:** \`${dossier.where.pod}\`
- **Region:** \`${dossier.where.region}\`

## WHY It Happened
${dossier.why}

## Confidence Scoring Breakdown (${dossier.confidence_score}%)
${confidenceLines}

## Forensic Evidence Pins
| Type | Service | Reference | Excerpt |
| :--- | :--- | :--- | :--- |
${pinLines}

${diffSection}
## Ruled-Out Hypotheses (Red Herrings)
${ruledOutLines}

---

# Part 2 — Level 2 Remediation & Approval Package

## 1. Proposed Remediation (${pkg.proposed_remediation.stamp})
- **Target System:** \`${pkg.proposed_remediation.target_system}\`
- **Summary:** ${pkg.proposed_remediation.summary}
- **Executed:** \`false\`

\`\`\`${pkg.proposed_remediation.draft_type.toLowerCase()}
${pkg.proposed_remediation.draft_artifact}
\`\`\`

## 2. Impact Analysis
- **Expected User Impact:** ${pkg.impact_analysis.expected_user_impact}
- **Latency Recovery Estimate:** ${pkg.impact_analysis.latency_recovery_estimate}
- **Error-Rate Recovery Estimate:** ${pkg.impact_analysis.error_rate_recovery_estimate}
- **Blast Radius Services:** ${pkg.impact_analysis.blast_radius_services.map((s) => `\`${s}\``).join(', ')}
- **Estimated Recovery Window:** ${pkg.impact_analysis.estimated_recovery_window}

## 3. Risk Assessment (${pkg.risk_assessment.level})
- **Downstream Dependencies:** ${pkg.risk_assessment.downstream_dependencies.map((s) => `\`${s}\``).join(', ')}
${pkg.risk_assessment.uncertainty_note ? `- **Data Uncertainty Note:** ${pkg.risk_assessment.uncertainty_note}\n` : ''}
### Potential Side Effects
${sideEffects}

## 4. Validation Approach (Read-Only Checks)
### Health Checks
${healthChecks}

### Metrics to Watch
${pkg.validation_approach.metrics_to_watch.map((m) => `- ${m}`).join('\n')}

### Read-Only Queries
${roQueries}

## 5. Rollback Considerations
### Failure Triggers
${triggers}

### Step-by-Step Revert
${rollbackSteps}
`;
}

function triggerDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export function downloadDossierJson(dossier: RCADossier) {
  const filename = `${dossier.incident_id.toLowerCase()}_level2_approval_package.json`;
  triggerDownload(
    filename,
    JSON.stringify(buildExportEnvelope(dossier), null, 2),
    'application/json;charset=utf-8',
  );
}

export function downloadDossierMarkdown(dossier: RCADossier) {
  const filename = `${dossier.incident_id.toLowerCase()}_level2_approval_package.md`;
  triggerDownload(
    filename,
    formatDossierAsMarkdown(dossier),
    'text/markdown;charset=utf-8',
  );
}

export function formatIncidentBrief(dossier: RCADossier): string {
  const firstValidationQuery =
    dossier.approval_package.validation_approach.readonly_queries[0] ?? 'N/A';
  const signOff =
    dossier.human_approval.status === 'APPROVED_FOR_MANUAL_HANDOFF'
      ? `APPROVED_FOR_MANUAL_HANDOFF by ${dossier.human_approval.approver_name} (${dossier.human_approval.decided_at ?? dossier.generated_at})`
      : dossier.human_approval.status;

  return [
    `[${dossier.incident_id}] ${dossier.scenario_title}`,
    `Severity: ${dossier.severity} | Mode: READ-ONLY (0 mutations executed)`,
    `Root Cause (${dossier.where.service}): ${dossier.why}`,
    `Confidence: ${dossier.confidence_score}%${dossier.partial_telemetry ? ' (Partial/Noisy Telemetry Adjusted)' : ''} | MTTD: ${dossier.mttd_ms}ms | MTTI: ${(dossier.mtti_ms / 1000).toFixed(2)}s`,
    `Proposed Fix (DRAFT ONLY — NOT EXECUTED): ${dossier.approval_package.proposed_remediation.summary}`,
    `Risk Level: ${dossier.approval_package.risk_assessment.level}`,
    `Projected Impact: ${dossier.approval_package.impact_analysis.latency_recovery_estimate} | ${dossier.approval_package.impact_analysis.error_rate_recovery_estimate}`,
    `Validation Query: ${firstValidationQuery}`,
    `Approver Sign-Off: ${signOff}`,
    `Audit Hash: ${dossier.human_approval.decision_hash ?? dossier.read_only_guarantee.audit_head_hash}`,
  ].join('\n');
}
