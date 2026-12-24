import type { RCADossier } from '../../shared/types.ts';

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

  const remediationLines = dossier.remediation_steps
    .map(
      (s, i) =>
        `${i + 1}. **[${s.priority}]** ${s.action}\n   - Expected impact: ${s.expected_impact}\n   - Human approval required: \`${s.requires_human_approval}\``,
    )
    .join('\n');

  const diffSection = dossier.commit_diff
    ? `## Correlated Commit Diff\n\n- **Commit:** \`${dossier.commit_diff.commitHash}\` (\`${dossier.commit_diff.repo}\`)\n- **Author:** ${dossier.commit_diff.author}\n- **Message:** ${dossier.commit_diff.message}\n\n\`\`\`diff\n${dossier.commit_diff.diff}\n\`\`\`\n`
    : '';

  return `# Root Cause Analysis Dossier — ${dossier.incident_id}

- **Scenario:** ${dossier.scenario_title}
- **Severity:** ${dossier.severity}
- **Generated At:** ${dossier.generated_at}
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

## Recommended Remediation (Requires Human Approval)
${remediationLines}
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
  const filename = `${dossier.incident_id.toLowerCase()}_rca.json`;
  triggerDownload(filename, JSON.stringify(dossier, null, 2), 'application/json;charset=utf-8');
}

export function downloadDossierMarkdown(dossier: RCADossier) {
  const filename = `${dossier.incident_id.toLowerCase()}_rca.md`;
  triggerDownload(filename, formatDossierAsMarkdown(dossier), 'text/markdown;charset=utf-8');
}
