import {
  Activity,
  CheckCircle2,
  FileSearch,
  Lock,
  Radio,
  ShieldAlert,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import type { HumanApprovalStatus } from '../../shared/types.ts';

interface PipelineTrackerProps {
  currentStage: number; // 0 idle, 1..5 active/completed
  isRunning: boolean;
  approvalStatus: HumanApprovalStatus | null;
}

const STAGES = [
  { id: 1, label: 'Signal Ingestion', sub: 'Read-Only', Icon: Radio },
  { id: 2, label: 'Anomaly Detection', sub: 'Rolling 3σ', Icon: Activity },
  { id: 3, label: 'Root Cause Diagnosis', sub: 'Level 1', Icon: FileSearch },
  { id: 4, label: 'Remediation & Risk', sub: 'Level 2', Icon: Wrench },
  { id: 5, label: 'Human Approval Gate', sub: 'HARD STOP', Icon: Lock },
];

export function PipelineTracker({
  currentStage,
  isRunning,
  approvalStatus,
}: PipelineTrackerProps) {
  const isApproved = approvalStatus === 'APPROVED_FOR_MANUAL_HANDOFF';
  const isRejected = approvalStatus === 'REJECTED_REANALYSIS_REQUESTED';
  const isHalted =
    !isRunning &&
    currentStage >= 5 &&
    approvalStatus === 'STOPPED_AT_HUMAN_APPROVAL_GATE';

  return (
    <section
      aria-label="5-stage agent execution pipeline"
      className="sonar-panel rounded-lg px-4 py-3.5"
    >
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-mono text-[11px]">
          <span className="font-semibold text-[#E6F8EC]">
            Autonomous 5-Stage Pipeline
          </span>
          <span className="text-[#2D4A36]" aria-hidden="true">·</span>
          <span className="text-[#7A9E86]">Strict Read-Only Execution</span>
        </div>

        <div className="font-mono text-[11px] font-semibold">
          {isApproved ? (
            <span className="flex items-center gap-1.5 text-[#00FF66]">
              <ShieldCheck className="h-3.5 w-3.5" />
              APPROVED_FOR_MANUAL_HANDOFF
            </span>
          ) : isHalted ? (
            <span className="flex items-center gap-1.5 text-[#FFB703]">
              <ShieldAlert className="h-3.5 w-3.5" />
              STATUS: STOPPED AT HUMAN APPROVAL GATE
            </span>
          ) : isRejected ? (
            <span className="flex items-center gap-1.5 text-[#FF3355]">
              <ShieldAlert className="h-3.5 w-3.5" />
              REJECTED · RE-ANALYSIS REQUESTED
            </span>
          ) : isRunning ? (
            <span className="text-[#D4FF00]">
              Stage {Math.max(1, currentStage)}/5 Executing...
            </span>
          ) : (
            <span className="text-[#5C8069]">Standby · Monitoring Telemetry</span>
          )}
        </div>
      </div>

      <ol className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
        {STAGES.map((stage, idx) => {
          const isGate = stage.id === 5;
          const completed =
            (!isGate && currentStage > stage.id) ||
            (!isGate && currentStage === stage.id && !isRunning) ||
            (isGate && isApproved);
          const activeProbe = isRunning && currentStage === stage.id;
          const gatePaused = isGate && isHalted;
          const gateRejected = isGate && isRejected;

          let containerClass =
            'border-[#00FF66]/15 bg-[#030905]/80 text-[#6B9077]';
          let iconClass = 'text-[#4D7059]';
          let numClass = 'bg-[#08160C] text-[#5C8069] border-[#00FF66]/20';

          if (gatePaused) {
            containerClass =
              'border-[#FFB703]/75 bg-[#1b1404]/90 text-[#FFE08A] shadow-[inset_0_0_20px_rgba(255,183,3,0.12)]';
            iconClass = 'text-[#FFB703]';
            numClass = 'bg-[#FFB703]/20 text-[#FFB703] border-[#FFB703]/70';
          } else if (gateRejected) {
            containerClass =
              'border-[#FF3355]/70 bg-[#1f070d]/90 text-[#FF859A]';
            iconClass = 'text-[#FF3355]';
            numClass = 'bg-[#FF3355]/20 text-[#FF3355] border-[#FF3355]/70';
          } else if (completed) {
            containerClass =
              'border-[#00FF66]/55 bg-[#06180C]/90 text-[#E6F8EC] shadow-[inset_0_0_16px_rgba(0,255,102,0.08)]';
            iconClass = 'text-[#00FF66]';
            numClass = 'bg-[#00FF66]/18 text-[#00FF66] border-[#00FF66]/60';
          } else if (activeProbe) {
            containerClass =
              'border-[#D4FF00]/65 bg-[#141705]/90 text-[#F3FF8A] shadow-[inset_0_0_18px_rgba(212,255,0,0.1)]';
            iconClass = 'text-[#D4FF00]';
            numClass = 'bg-[#D4FF00]/20 text-[#D4FF00] border-[#D4FF00]/65';
          }

          const Icon = completed ? CheckCircle2 : stage.Icon;

          return (
            <li
              key={stage.id}
              className={`relative flex items-center gap-2.5 rounded-md border px-3 py-2.5 transition-colors duration-200 ${containerClass}`}
            >
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded border font-mono text-[11px] font-bold tabular-nums ${numClass}`}
              >
                {stage.id}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-[11.5px] font-semibold leading-tight">
                    {stage.label}
                  </span>
                </div>
                <div className="mt-0.5 flex items-center gap-1 font-mono text-[10px] opacity-85">
                  <Icon className={`h-3 w-3 shrink-0 ${iconClass}`} />
                  <span className="truncate">
                    {gatePaused
                      ? 'PAUSED · SIGN-OFF'
                      : isGate && isApproved
                        ? 'SIGNED OFF'
                        : gateRejected
                          ? 'REJECTED'
                          : stage.sub}
                  </span>
                </div>
              </div>
              {idx < STAGES.length - 1 && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none hidden text-[#00FF66]/30 lg:inline font-mono text-xs -mr-1.5"
                >
                  ›
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
