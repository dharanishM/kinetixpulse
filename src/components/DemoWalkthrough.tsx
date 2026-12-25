import { AnimatePresence, motion } from 'framer-motion';
import { ChevronLeft, ChevronRight, Compass, X } from 'lucide-react';

export interface TourCheckpoint {
  step: number;
  title: string;
  targetId: string;
  checkpoint: string;
  description: string;
}

export const DEMO_CHECKPOINTS: TourCheckpoint[] = [
  {
    step: 1,
    title: 'Read-Only Signal Detection',
    targetId: 'pipeline-and-telemetry',
    checkpoint: 'Stage 1–2 · Zero Mutations',
    description:
      'Rolling Z-score anomaly detection watches live telemetry streams (p99 latency, 5xx errors, DB pool). Trigger any scenario—or paste a Custom Signal—to watch the pipeline start strictly read-only.',
  },
  {
    step: 2,
    title: 'Calibrated Level 1 RCA',
    targetId: 'level-1-diagnosis',
    checkpoint: 'Stage 3 · What / Where / Why',
    description:
      'The Investigator traces upstream/downstream nodes, rules out red herrings, and produces a calibrated Confidence Score with additive evidence weights, MTTD/MTTI counters, and Git commit diffs.',
  },
  {
    step: 3,
    title: 'Level 2 Risk & Rollback Plan',
    targetId: 'level-2-approval-gate',
    checkpoint: 'Stage 4 · Draft Proposal Only',
    description:
      'Review the 5-card approval package: Proposed Remediation (stamped zero mutations), Impact Analysis with Before/After projection & Blast Radius map, Risk Level, Validation queries, and Rollback steps.',
  },
  {
    step: 4,
    title: 'Hard-Stop Human Approval Gate',
    targetId: 'human-approval-card',
    checkpoint: 'Stage 5 · Mandatory Sign-Off',
    description:
      'Execution halts strictly at STOPPED AT HUMAN APPROVAL GATE. Enter an Approver Name to sign off (unlocking signed .md/.json exports & Slack/Jira brief) or reject with notes to trigger re-analysis.',
  },
];

interface DemoWalkthroughProps {
  open: boolean;
  stepIndex: number;
  onChangeStep: (index: number) => void;
  onClose: () => void;
}

export function DemoWalkthrough({
  open,
  stepIndex,
  onChangeStep,
  onClose,
}: DemoWalkthroughProps) {
  const current = DEMO_CHECKPOINTS[stepIndex] ?? DEMO_CHECKPOINTS[0];
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === DEMO_CHECKPOINTS.length - 1;

  return (
    <AnimatePresence>
      {open && (
        <motion.aside
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 18 }}
          transition={{ duration: 0.2 }}
          aria-label="Demo walkthrough guide"
          className="fixed bottom-4 right-4 z-50 w-[min(390px,calc(100vw-2rem))] rounded-lg border border-[#D4FF00]/65 bg-[#08120B]/95 p-4 shadow-[0_12px_45px_rgba(0,0,0,0.75)] backdrop-blur-md"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <Compass className="h-4 w-4 text-[#D4FF00]" />
              <span className="font-mono text-[10.5px] font-bold tracking-wider text-[#D4FF00]">
                DEMO WALKTHROUGH · {current.step}/4
              </span>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded p-0.5 text-[#7A9E86] hover:bg-[#00FF66]/10 hover:text-[#E6F8EC] cursor-pointer"
              aria-label="Close demo walkthrough"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <h3 className="mt-2 text-sm font-bold text-[#E6F8EC]">{current.title}</h3>
          <div className="mt-0.5 font-mono text-[10px] text-[#00FF66]">
            {current.checkpoint}
          </div>
          <p className="mt-2 text-xs leading-relaxed text-[#C3E6CE]">
            {current.description}
          </p>

          {/* Progress Dots */}
          <div className="mt-3 flex items-center gap-1.5">
            {DEMO_CHECKPOINTS.map((cp, idx) => (
              <button
                key={cp.step}
                type="button"
                onClick={() => onChangeStep(idx)}
                aria-label={`Jump to step ${cp.step}`}
                className={`h-1.5 flex-1 rounded-full transition-colors cursor-pointer ${
                  idx === stepIndex
                    ? 'bg-[#D4FF00]'
                    : idx < stepIndex
                      ? 'bg-[#00FF66]/70'
                      : 'bg-[#17301E]'
                }`}
              />
            ))}
          </div>

          <div className="mt-3.5 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => onChangeStep(Math.max(0, stepIndex - 1))}
              disabled={isFirst}
              className="flex items-center gap-1 rounded border border-[#00FF66]/25 bg-[#040c06] px-2.5 py-1 text-xs font-medium text-[#C3E6CE] hover:border-[#00FF66]/55 disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              Prev
            </button>
            <button
              type="button"
              onClick={isLast ? onClose : () => onChangeStep(stepIndex + 1)}
              className="flex items-center gap-1 rounded border border-[#D4FF00]/65 bg-[#D4FF00]/16 px-3 py-1 text-xs font-semibold text-[#D4FF00] hover:bg-[#D4FF00]/26 cursor-pointer"
            >
              {isLast ? 'Finish Tour' : 'Next Step'}
              {!isLast && <ChevronRight className="h-3.5 w-3.5" />}
            </button>
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
