import { AnimatePresence, motion } from 'framer-motion';
import {
  CheckCircle2,
  Lock,
  ScrollText,
  ShieldCheck,
  X,
} from 'lucide-react';

interface PolicyGuardrailModalProps {
  open: boolean;
  onClose: () => void;
  onOpenAudit: () => void;
  auditSummary: {
    totalCalls: number;
    verifiedReadOnly: number;
    mutationsBlocked: number;
    mutationsExecuted: 0;
    chainValid: boolean;
    headHash: string;
  };
  partialTelemetry: boolean;
  approvalLocked: boolean;
}

export function PolicyGuardrailModal({
  open,
  onClose,
  onOpenAudit,
  auditSummary,
  partialTelemetry,
  approvalLocked,
}: PolicyGuardrailModalProps) {
  const checks = [
    {
      title: 'Write / Mutation Access',
      badge: 'BLOCKED',
      detail: `Read-Only Token Verified · ${auditSummary.mutationsExecuted} mutations executed, ${auditSummary.mutationsBlocked} attempts intercepted.`,
      tone: 'text-[#00FF66] border-[#00FF66]/45 bg-[#00FF66]/10',
    },
    {
      title: 'Auto-Execution',
      badge: 'DISABLED',
      detail: approvalLocked
        ? 'Hard-Stopped at Human Approval Gate. No remediation command can run automatically.'
        : 'Disabled by kernel policy. Even after sign-off, handoff is strictly manual.',
      tone: 'text-[#FFB703] border-[#FFB703]/45 bg-[#FFB703]/10',
    },
    {
      title: 'Data Grounding',
      badge: 'VERIFIED',
      detail: `Zero Hallucinated Metrics · ${auditSummary.verifiedReadOnly} read-only calls hashed in SHA-256 chain (${auditSummary.chainValid ? 'Valid' : 'Invalid'}).`,
      tone: 'text-[#00FF66] border-[#00FF66]/45 bg-[#00FF66]/10',
    },
    {
      title: 'Confidence Calibration',
      badge: 'ACTIVE',
      detail: partialTelemetry
        ? 'Uncertainty penalty currently active: partial/noisy telemetry lowers Level 1 confidence and elevates Level 2 risk.'
        : 'Penalizes missing trace spans, timestamps, or unverified commit correlations automatically.',
      tone: 'text-[#D4FF00] border-[#D4FF00]/45 bg-[#D4FF00]/10',
    },
  ];

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="policy-inspector-title"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.18 }}
            onClick={(e) => e.stopPropagation()}
            className="sonar-panel w-full max-w-2xl rounded-lg p-5 shadow-[0_0_50px_rgba(0,255,102,0.14)]"
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#00FF66]/20 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded border border-[#00FF66]/45 bg-[#00FF66]/12 text-[#00FF66]">
                  <ShieldCheck className="h-4.5 w-4.5" />
                </div>
                <div>
                  <h2 id="policy-inspector-title" className="text-sm font-bold text-[#E6F8EC]">
                    Policy & Read-Only Guardrail Inspector
                  </h2>
                  <p className="font-mono text-[11px] text-[#7A9E86]">
                    Real-time zero-mutation enforcement checks · Chain head {auditSummary.headHash}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="rounded p-1 text-[#7A9E86] hover:bg-[#00FF66]/10 hover:text-[#E6F8EC] cursor-pointer"
                aria-label="Close policy inspector"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-2.5">
              {checks.map((check) => (
                <div
                  key={check.title}
                  className="flex flex-wrap items-start justify-between gap-3 rounded-md border border-[#00FF66]/18 bg-[#030905]/90 p-3.5"
                >
                  <div className="min-w-[200px] flex-1">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[#E6F8EC]">
                      <CheckCircle2 className="h-3.5 w-3.5 text-[#00FF66]" />
                      {check.title}
                    </div>
                    <p className="mt-1 font-mono text-[11px] leading-relaxed text-[#8EB098]">
                      {check.detail}
                    </p>
                  </div>
                  <span
                    className={`rounded border px-2.5 py-0.5 font-mono text-[10px] font-bold whitespace-nowrap ${check.tone}`}
                  >
                    {check.badge}
                  </span>
                </div>
              ))}
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#00FF66]/15 pt-3">
              <span className="flex items-center gap-1.5 font-mono text-[10.5px] text-[#7A9E86]">
                <Lock className="h-3.5 w-3.5 text-[#00FF66]" />
                All connectors enforce GET / SELECT only
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenAudit();
                  }}
                  className="flex items-center gap-1.5 rounded-md border border-[#00FF66]/45 bg-[#00FF66]/14 px-3 py-1.5 text-xs font-semibold text-[#00FF66] hover:bg-[#00FF66]/24 cursor-pointer"
                >
                  <ScrollText className="h-3.5 w-3.5" />
                  Open Audit Log & Firewall
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-md border border-[#00FF66]/20 bg-[#040c06] px-3 py-1.5 text-xs font-medium text-[#8EB098] hover:text-[#E6F8EC] cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
