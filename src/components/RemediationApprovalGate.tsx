import { motion } from 'framer-motion';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileCode,
  Lock,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  TrendingDown,
  Undo2,
  Wrench,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type {
  ApprovalRecord,
  RCADossier,
  RiskLevel,
  ServiceEdge,
  ServiceId,
  ServiceNode,
} from '../../shared/types.ts';
import {
  downloadDossierJson,
  downloadDossierMarkdown,
  formatIncidentBrief,
} from '../lib/exportRca.ts';
import { BlastRadiusMap } from './BlastRadiusMap.tsx';

interface RemediationApprovalGateProps {
  dossier: RCADossier | null;
  nodes: ServiceNode[];
  edges: ServiceEdge[];
  onInspectService?: (service: ServiceId) => void;
  onApprove: (approverName: string, reviewerNotes: string) => Promise<void>;
  onReject: (approverName: string, reviewerNotes: string) => Promise<void>;
  isSubmittingDecision: boolean;
  defaultApproverName?: string;
}

const RISK_STYLE: Record<RiskLevel, { text: string; border: string; bg: string }> = {
  'LOW RISK': {
    text: 'text-[#00FF66]',
    border: 'border-[#00FF66]/50',
    bg: 'bg-[#00FF66]/12',
  },
  'MEDIUM RISK': {
    text: 'text-[#FFB703]',
    border: 'border-[#FFB703]/55',
    bg: 'bg-[#FFB703]/14',
  },
  'HIGH RISK': {
    text: 'text-[#FF3355]',
    border: 'border-[#FF3355]/60',
    bg: 'bg-[#FF3355]/15',
  },
};

export function RemediationApprovalGate({
  dossier,
  nodes,
  edges,
  onInspectService,
  onApprove,
  onReject,
  isSubmittingDecision,
  defaultApproverName,
}: RemediationApprovalGateProps) {
  const [approverName, setApproverName] = useState(defaultApproverName ?? '');
  const [reviewerNotes, setReviewerNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [copiedDraft, setCopiedDraft] = useState(false);
  const [copiedBrief, setCopiedBrief] = useState(false);

  useEffect(() => {
    if (defaultApproverName && !approverName) {
      setApproverName(defaultApproverName);
    }
  }, [defaultApproverName, approverName]);

  if (!dossier) {
    return (
      <section className="sonar-panel rounded-lg p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#00FF66]/15 pb-3">
          <div>
            <h2 className="text-sm font-semibold tracking-tight text-[#E6F8EC]">
              Level 2: Remediation Recommendation & Human Approval Gate
            </h2>
            <p className="mt-0.5 font-mono text-[11px] text-[#7A9E86]">
              Generated automatically after Level 1 diagnosis · Mandatory hard stop before any manual action
            </p>
          </div>
          <span className="font-mono text-[11px] text-[#5C8069]">
            Awaiting Level 1 Diagnosis
          </span>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 text-center font-mono text-[11px] text-[#6B9077] sm:grid-cols-5">
          {[
            'Proposed Remediation',
            'Impact Analysis',
            'Risk Assessment',
            'Validation Approach',
            'Rollback Considerations',
          ].map((label) => (
            <div
              key={label}
              className="rounded-md border border-dashed border-[#00FF66]/18 bg-[#020603]/60 px-2.5 py-4"
            >
              {label}
            </div>
          ))}
        </div>
      </section>
    );
  }

  const pkg = dossier.approval_package;
  const approval: ApprovalRecord = dossier.human_approval;
  const isApproved = approval.status === 'APPROVED_FOR_MANUAL_HANDOFF';
  const isRejected = approval.status === 'REJECTED_REANALYSIS_REQUESTED';
  const riskStyle = RISK_STYLE[pkg.risk_assessment.level];

  const handleCopyDraft = async () => {
    try {
      await navigator.clipboard.writeText(pkg.proposed_remediation.draft_artifact);
      setCopiedDraft(true);
      setTimeout(() => setCopiedDraft(false), 1800);
    } catch {
      setCopiedDraft(false);
    }
  };

  const handleCopyBrief = async () => {
    try {
      await navigator.clipboard.writeText(formatIncidentBrief(dossier));
      setCopiedBrief(true);
      setTimeout(() => setCopiedBrief(false), 2000);
    } catch {
      setCopiedBrief(false);
    }
  };

  const recoveryMetrics =
    dossier.scenario_id === 'unindexed-query'
      ? [
          { label: 'P99 Latency', before: '2,640 ms', after: '~104 ms' },
          { label: '5xx Error Rate', before: '14.8%', after: '<0.25%' },
          { label: 'Affected Users', before: '~12,400', after: '0' },
          { label: 'DB Pool Saturation', before: '100% (200/200)', after: '~34% (68/200)' },
        ]
      : dossier.scenario_id === 'payment-timeout'
        ? [
            { label: 'P99 Latency', before: '3,120 ms', after: '~145 ms' },
            { label: '5xx Error Rate', before: '19.4%', after: '<0.50%' },
            { label: 'Affected Users', before: '~15,800', after: '0' },
            { label: 'Outbound Retry RPS', before: '1,420/s', after: '~290/s' },
          ]
        : dossier.scenario_id === 'cache-eviction'
          ? [
              { label: 'P99 Latency', before: '1,482 ms', after: '~98 ms' },
              { label: '5xx Error Rate', before: '8.64%', after: '<0.30%' },
              { label: 'Affected Users', before: '~7,200', after: '0' },
              { label: 'Redis Hit Ratio', before: '6.1%', after: '>92%' },
            ]
          : [
              { label: 'P99 Latency', before: 'Elevated', after: 'Est. -40% to -80%' },
              { label: '5xx Error Rate', before: 'Breached', after: '<0.50% target' },
              { label: 'Affected Users', before: 'Active Impact', after: '0 (pending check)' },
              { label: 'Service Saturation', before: 'Anomalous', after: 'Nominal target' },
            ];

  const handleApproveClick = async () => {
    if (!approverName.trim()) {
      setFormError('Enter an Approver Name before signing off.');
      return;
    }
    setFormError(null);
    await onApprove(approverName.trim(), reviewerNotes.trim());
  };

  const handleRejectClick = async () => {
    if (!approverName.trim()) {
      setFormError('Enter an Approver Name to record the rejection.');
      return;
    }
    if (!reviewerNotes.trim()) {
      setFormError('Add a rejection reason in Reviewer Notes to trigger deeper re-analysis.');
      return;
    }
    setFormError(null);
    await onReject(approverName.trim(), reviewerNotes.trim());
  };

  return (
    <motion.section
      id="level-2-approval-gate"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28 }}
      className="sonar-panel rounded-lg p-5 space-y-4"
    >
      {/* Section Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#00FF66]/20 pb-3.5">
        <div>
          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
            <span className="font-semibold text-[#D4FF00]">LEVEL 2 PACKAGE</span>
            <span className="text-[#2D4A36]" aria-hidden="true">·</span>
            <span className="text-[#E6F8EC]">{dossier.incident_id}</span>
            <span className="text-[#2D4A36]" aria-hidden="true">·</span>
            <span className="font-semibold text-[#00FF66]">
              read_only: true (0 writes)
            </span>
          </div>
          <h2 className="mt-1 text-base font-bold tracking-tight text-[#E6F8EC]">
            Remediation Recommendation & Approval Package
          </h2>
        </div>

        <span
          className={`inline-flex items-center gap-1.5 rounded border px-3 py-1 font-mono text-[11px] font-bold ${riskStyle.text} ${riskStyle.border} ${riskStyle.bg}`}
        >
          <AlertTriangle className="h-3.5 w-3.5" />
          {pkg.risk_assessment.level}
        </span>
      </div>

      {/* Mandatory Data Uncertainty Banner when telemetry is partial/noisy */}
      {dossier.partial_telemetry && (
        <div className="flex items-start gap-2.5 rounded-md border border-[#FFB703]/55 bg-[#1a1404]/90 px-3.5 py-2.5 font-mono text-[11px] text-[#FFE08A]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#FFB703]" />
          <div>
            <span className="font-bold">Calibrated Uncertainty Notice: </span>
            Partial/noisy telemetry reduced Level 1 confidence to{' '}
            <span className="font-bold tabular-nums">{dossier.confidence_score}%</span>{' '}
            and elevated Level 2 risk modeling accordingly. Manual pre-flight checks are strongly recommended.
          </div>
        </div>
      )}

      {/* Card 1: Proposed Remediation (Draft Only — Not Executed) */}
      <div className="rounded-md border border-[#00FF66]/25 bg-[#040c06]/90 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-[#E6F8EC]">
            <Wrench className="h-4 w-4 text-[#00FF66]" />
            1. Proposed Remediation (Draft Only — Not Executed)
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded border border-[#FFB703]/55 bg-[#FFB703]/12 px-2.5 py-0.5 font-mono text-[10px] font-bold text-[#FFB703]">
              <Lock className="h-3 w-3" />
              {pkg.proposed_remediation.stamp}
            </span>
            <button
              type="button"
              onClick={handleCopyDraft}
              className="flex items-center gap-1 rounded border border-[#00FF66]/30 bg-[#08150C] px-2.5 py-1 font-mono text-[10px] text-[#00FF66] hover:bg-[#00FF66]/15 cursor-pointer"
            >
              {copiedDraft ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
              {copiedDraft ? 'Copied' : 'Copy Draft'}
            </button>
          </div>
        </div>

        <p className="mt-2 text-xs leading-relaxed text-[#C3E6CE]">
          {pkg.proposed_remediation.summary}
        </p>
        <div className="mt-1.5 font-mono text-[10.5px] text-[#7A9E86]">
          Target: <span className="text-[#E6F8EC]">{pkg.proposed_remediation.target_system}</span>{' '}
          · Format: <span className="text-[#D4FF00]">{pkg.proposed_remediation.draft_type}</span>
        </div>

        <pre className="mt-2.5 overflow-x-auto rounded border border-[#00FF66]/20 bg-[#020603] p-3 font-mono text-[11px] leading-relaxed text-[#9EF7C0]">
          {pkg.proposed_remediation.draft_artifact}
        </pre>
      </div>

      {/* Cards 2 & 3: Impact Analysis + Risk Assessment */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {/* Card 2: Impact Analysis (with Before vs. After Projected Recovery + Blast Radius Map) */}
        <div className="rounded-md border border-[#00FF66]/22 bg-[#040c06]/85 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-[#E6F8EC]">
              <TrendingDown className="h-4 w-4 text-[#00FF66]" />
              2. Impact Analysis
            </h3>
            <span className="rounded border border-[#D4FF00]/45 bg-[#D4FF00]/10 px-2 py-0.5 font-mono text-[9.5px] font-semibold text-[#D4FF00]">
              Estimated Projection — Pending Human Execution
            </span>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-[#C3E6CE]">
            {pkg.impact_analysis.expected_user_impact}
          </p>

          {/* Before vs. After Projected Recovery Card */}
          <div className="mt-3 overflow-hidden rounded-md border border-[#00FF66]/20 bg-[#020603]">
            <div className="grid grid-cols-3 border-b border-[#00FF66]/15 bg-[#061209] px-3 py-1.5 font-mono text-[9.5px] font-semibold text-[#7A9E86]">
              <span>Metric</span>
              <span className="text-[#FF5E7A]">Current Anomalous</span>
              <span className="text-[#00FF66]">Projected Recovery</span>
            </div>
            <div className="divide-y divide-[#00FF66]/10 font-mono text-[11px] tabular-nums">
              {recoveryMetrics.map((row) => (
                <div key={row.label} className="grid grid-cols-3 items-center px-3 py-1.5">
                  <span className="text-[#C3E6CE]">{row.label}</span>
                  <span className="font-semibold text-[#FF5E7A]">{row.before}</span>
                  <span className="font-semibold text-[#00FF66]">→ {row.after}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Interactive Service Dependency & Blast Radius Map */}
          <BlastRadiusMap
            nodes={nodes}
            edges={edges}
            rootCauseService={dossier.where.service}
            blastRadiusServices={pkg.impact_analysis.blast_radius_services}
            onInspectService={onInspectService}
          />

          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 font-mono text-[10.5px] text-[#8EB098]">
            <span>
              Blast Radius:{' '}
              <span className="text-[#E6F8EC]">
                {pkg.impact_analysis.blast_radius_services.join(' · ')}
              </span>
            </span>
            <span>
              Window:{' '}
              <span className="text-[#D4FF00]">
                {pkg.impact_analysis.estimated_recovery_window}
              </span>
            </span>
          </div>
        </div>

        {/* Card 3: Risk Assessment */}
        <div className="rounded-md border border-[#00FF66]/22 bg-[#040c06]/85 p-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-[#E6F8EC]">
              <ShieldAlert className="h-4 w-4 text-[#FFB703]" />
              3. Risk Assessment
            </h3>
            <span
              className={`rounded border px-2 py-0.5 font-mono text-[10px] font-bold ${riskStyle.text} ${riskStyle.border} ${riskStyle.bg}`}
            >
              {pkg.risk_assessment.level}
            </span>
          </div>

          <div className="mt-2.5">
            <div className="font-mono text-[10px] text-[#6B9077]">Potential Side Effects</div>
            <ul className="mt-1 space-y-1 text-xs leading-relaxed text-[#C3E6CE]">
              {pkg.risk_assessment.side_effects.map((fx) => (
                <li key={fx} className="flex items-start gap-1.5">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#FFB703]" />
                  <span>{fx}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="mt-2.5 font-mono text-[11px] text-[#8EB098]">
            Downstream Dependencies:{' '}
            <span className="text-[#E6F8EC]">
              {pkg.risk_assessment.downstream_dependencies.join(' · ')}
            </span>
          </div>

          {pkg.risk_assessment.uncertainty_note && (
            <div className="mt-2.5 rounded border border-[#FFB703]/40 bg-[#FFB703]/10 px-2.5 py-1.5 font-mono text-[10.5px] text-[#FFE08A]">
              {pkg.risk_assessment.uncertainty_note}
            </div>
          )}
        </div>
      </div>

      {/* Cards 4 & 5: Validation Approach + Rollback Considerations */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {/* Card 4: Validation Approach */}
        <div className="rounded-md border border-[#00FF66]/22 bg-[#040c06]/85 p-4">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-[#E6F8EC]">
            <Terminal className="h-4 w-4 text-[#00FF66]" />
            4. Validation Approach (Read-Only Checks)
          </h3>

          <ul className="mt-2 space-y-1 text-xs leading-relaxed text-[#C3E6CE]">
            {pkg.validation_approach.health_checks.map((check) => (
              <li key={check} className="flex items-start gap-1.5">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#00FF66]" />
                <span>{check}</span>
              </li>
            ))}
          </ul>

          <div className="mt-2.5 font-mono text-[10.5px] text-[#7A9E86]">
            Watch Metrics:{' '}
            <span className="text-[#D4FF00]">
              {pkg.validation_approach.metrics_to_watch.join(' · ')}
            </span>
          </div>

          <div className="mt-2.5 space-y-1.5">
            {pkg.validation_approach.readonly_queries.map((q) => (
              <div
                key={q}
                className="overflow-x-auto rounded border border-[#00FF66]/18 bg-[#020603] px-2.5 py-1.5 font-mono text-[10.5px] text-[#9EF7C0]"
              >
                {q}
              </div>
            ))}
          </div>
        </div>

        {/* Card 5: Rollback Considerations */}
        <div className="rounded-md border border-[#FF3355]/28 bg-[#0c0507]/85 p-4">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-[#E6F8EC]">
            <Undo2 className="h-4 w-4 text-[#FF5E7A]" />
            5. Rollback Considerations
          </h3>

          <div className="mt-2">
            <div className="font-mono text-[10px] text-[#FF859A]">Failure Triggers</div>
            <ul className="mt-1 space-y-1 text-xs leading-relaxed text-[#F2E9EB]">
              {pkg.rollback_considerations.failure_triggers.map((trig) => (
                <li key={trig} className="flex items-start gap-1.5">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#FF3355]" />
                  <span>{trig}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="mt-3">
            <div className="font-mono text-[10px] text-[#8EB098]">Step-by-Step Revert</div>
            <ol className="mt-1 space-y-1 text-xs leading-relaxed text-[#C3E6CE]">
              {pkg.rollback_considerations.steps.map((step, i) => (
                <li key={step}>
                  <span className="mr-1.5 font-mono font-semibold text-[#FF5E7A]">
                    {i + 1}.
                  </span>
                  {step}
                </li>
              ))}
            </ol>
          </div>
        </div>
      </div>

      {/* Mandatory Human Approval Gate (Strict Hard Stop) */}
      <div
        id="human-approval-card"
        className={`rounded-md border-2 p-4 ${
          isApproved
            ? 'border-[#00FF66]/70 bg-[#05180c]/95 shadow-[inset_0_0_28px_rgba(0,255,102,0.1)]'
            : isRejected
              ? 'border-[#FF3355]/65 bg-[#1b060c]/95'
              : 'border-[#FFB703]/75 bg-[#1a1304]/95 shadow-[inset_0_0_28px_rgba(255,183,3,0.12)]'
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            {isApproved ? (
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#00FF66]" />
            ) : (
              <Lock className={`mt-0.5 h-5 w-5 shrink-0 ${isRejected ? 'text-[#FF3355]' : 'text-[#FFB703]'}`} />
            )}
            <div>
              <div
                className={`font-mono text-xs font-bold tracking-wide ${
                  isApproved
                    ? 'text-[#00FF66]'
                    : isRejected
                      ? 'text-[#FF3355]'
                      : 'text-[#FFB703]'
                }`}
              >
                {isApproved
                  ? 'STATUS: APPROVED_FOR_MANUAL_HANDOFF'
                  : isRejected
                    ? 'STATUS: REJECTED_REANALYSIS_REQUESTED'
                    : 'STATUS: STOPPED AT HUMAN APPROVAL GATE'}
              </div>
              <p className="mt-1 text-xs font-medium text-[#F5F7F5]">
                {isApproved
                  ? `Signed off by ${approval.approver_name} at ${approval.decided_at ? new Date(approval.decided_at).toLocaleString() : 'now'}. No automated infrastructure changes were executed — package is unlocked for manual operator handoff.`
                  : 'Agent execution halted. No infrastructure changes have been applied.'}
              </p>
            </div>
          </div>

          {approval.decision_hash && (
            <span className="font-mono text-[10px] text-[#00FF66] tabular-nums">
              Audit Hash: {approval.decision_hash}
            </span>
          )}
        </div>

        {!isApproved ? (
          <div className="mt-4 space-y-3">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div>
                <label
                  htmlFor="approver-name"
                  className="mb-1 block font-mono text-[10.5px] text-[#FFE08A]"
                >
                  Approver Name (Required)
                </label>
                <input
                  id="approver-name"
                  type="text"
                  value={approverName}
                  onChange={(e) => {
                    setApproverName(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  placeholder="e.g., Alex Rivera, On-Call SRE"
                  className="w-full rounded-md border border-[#FFB703]/45 bg-[#030804] px-3 py-2 font-mono text-xs text-[#E6F8EC] placeholder:text-[#5C8069] focus:border-[#FFB703] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="reviewer-notes"
                  className="mb-1 block font-mono text-[10.5px] text-[#FFE08A]"
                >
                  Reviewer Notes (Required for Reject)
                </label>
                <input
                  id="reviewer-notes"
                  type="text"
                  value={reviewerNotes}
                  onChange={(e) => {
                    setReviewerNotes(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  placeholder="Verification notes or reason to re-analyze..."
                  className="w-full rounded-md border border-[#FFB703]/45 bg-[#030804] px-3 py-2 font-mono text-xs text-[#E6F8EC] placeholder:text-[#5C8069] focus:border-[#FFB703] focus:outline-none"
                />
              </div>
            </div>

            {formError && (
              <p className="font-mono text-[11px] text-[#FF5E7A]">{formError}</p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={isSubmittingDecision}
                  onClick={handleApproveClick}
                  className="flex items-center gap-1.5 rounded-md border border-[#00FF66]/70 bg-[#00FF66]/18 px-4 py-2 text-xs font-bold text-[#00FF66] transition-colors hover:bg-[#00FF66]/28 disabled:opacity-50 cursor-pointer"
                >
                  <ShieldCheck className="h-4 w-4" />
                  Approve & Sign Off
                </button>
                <button
                  type="button"
                  disabled={isSubmittingDecision}
                  onClick={handleRejectClick}
                  className="flex items-center gap-1.5 rounded-md border border-[#FF3355]/65 bg-[#FF3355]/15 px-4 py-2 text-xs font-semibold text-[#FF859A] transition-colors hover:bg-[#FF3355]/25 hover:text-white disabled:opacity-50 cursor-pointer"
                >
                  <RotateCcw className="h-4 w-4" />
                  Reject & Request Re-Analysis
                </button>
              </div>

              <span className="font-mono text-[10px] text-[#FFE08A]/80">
                Complete package exports unlock after human sign-off
              </span>
            </div>
          </div>
        ) : (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#00FF66]/25 pt-3">
            <div className="font-mono text-[11px] text-[#C3E6CE]">
              {approval.reviewer_notes
                ? `Reviewer Notes: "${approval.reviewer_notes}"`
                : 'No additional reviewer notes attached.'}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleCopyBrief}
                className="flex items-center gap-1.5 rounded-md border border-[#D4FF00]/55 bg-[#D4FF00]/14 px-3.5 py-1.5 text-xs font-semibold text-[#D4FF00] transition-colors hover:bg-[#D4FF00]/24 whitespace-nowrap cursor-pointer"
                title="Copy formatted brief for Slack, Jira, or PagerDuty"
              >
                {copiedBrief ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedBrief ? 'Brief Copied!' : 'Copy Incident Brief'}
              </button>
              <button
                type="button"
                onClick={() => downloadDossierMarkdown(dossier)}
                className="flex items-center gap-1.5 rounded-md border border-[#00FF66]/55 bg-[#00FF66]/16 px-3.5 py-1.5 text-xs font-semibold text-[#00FF66] transition-colors hover:bg-[#00FF66]/26 whitespace-nowrap cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                Export Signed Package (.md)
              </button>
              <button
                type="button"
                onClick={() => downloadDossierJson(dossier)}
                className="flex items-center gap-1.5 rounded-md border border-[#00FF66]/35 bg-[#040c06] px-3.5 py-1.5 text-xs font-semibold text-[#E6F8EC] transition-colors hover:border-[#00FF66]/65 whitespace-nowrap cursor-pointer"
              >
                <FileCode className="h-3.5 w-3.5" />
                Export Signed Package (.json)
              </button>
            </div>
          </div>
        )}
      </div>
    </motion.section>
  );
}
