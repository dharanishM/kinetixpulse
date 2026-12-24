import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  GitBranch,
  MinusCircle,
  Search,
  Sparkles,
} from 'lucide-react';
import type { ReasoningStep } from '../../shared/types.ts';

interface ReasoningTraceProps {
  steps: ReasoningStep[];
  isInvestigating: boolean;
}

const AGENT_STYLE = {
  OBSERVER: {
    color: 'text-[#FF5E7A]',
    border: 'border-[#FF3355]/45',
    bg: 'bg-[#FF3355]/12',
    Icon: Eye,
  },
  INVESTIGATOR: {
    color: 'text-[#D4FF00]',
    border: 'border-[#D4FF00]/40',
    bg: 'bg-[#D4FF00]/10',
    Icon: Search,
  },
  DIAGNOSTICIAN: {
    color: 'text-[#00FF66]',
    border: 'border-[#00FF66]/45',
    bg: 'bg-[#00FF66]/10',
    Icon: Sparkles,
  },
};

function OutcomeIcon({ outcome }: { outcome: ReasoningStep['outcome'] }) {
  if (outcome === 'alert') return <AlertTriangle className="h-3.5 w-3.5 text-[#FF3355]" />;
  if (outcome === 'eliminated') return <MinusCircle className="h-3.5 w-3.5 text-[#6B9077]" />;
  if (outcome === 'confirmed') return <CheckCircle2 className="h-3.5 w-3.5 text-[#00FF66]" />;
  return <GitBranch className="h-3.5 w-3.5 text-[#D4FF00]" />;
}

export function ReasoningTrace({ steps, isInvestigating }: ReasoningTraceProps) {
  return (
    <section className="sonar-panel flex h-full flex-col rounded-lg p-4">
      <div className="mb-3 flex items-center justify-between gap-2 border-b border-[#00FF66]/15 pb-3">
        <div>
          <h2 className="text-sm font-semibold tracking-tight text-[#E6F8EC]">
            Agentic Reasoning Trace
          </h2>
          <p className="mt-0.5 font-mono text-[11px] text-[#7A9E86]">
            Observe → Investigate → Diagnose execution log
          </p>
        </div>
        <span className="font-mono text-[11px] text-[#7A9E86] tabular-nums">
          {steps.length} {steps.length === 1 ? 'step' : 'steps'}
        </span>
      </div>

      {steps.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center rounded-md border border-dashed border-[#00FF66]/20 bg-[#020603]/70 px-6 py-10 text-center">
          <Search className="mb-2.5 h-6 w-6 text-[#00FF66]/45" />
          <p className="text-xs font-medium text-[#E6F8EC]">
            Observer monitoring rolling 3σ envelopes
          </p>
          <p className="mt-1 max-w-xs font-mono text-[11px] text-[#6B9077]">
            Trigger an anomaly or paste a Custom Signal to stream live read-only investigation steps.
          </p>
        </div>
      ) : (
        <div className="relative flex-1 space-y-2.5 overflow-y-auto pr-1 max-h-[560px]">
          <AnimatePresence initial={false}>
            {steps.map((step) => {
              const cfg = AGENT_STYLE[step.agent];
              const Icon = cfg.Icon;
              return (
                <motion.article
                  key={step.id}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                  className="rounded-md border border-[#00FF66]/18 bg-[#040c06]/90 p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-mono text-[11px]">
                      <span
                        className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${cfg.color} ${cfg.border} ${cfg.bg}`}
                      >
                        <Icon className="h-3 w-3" />
                        {step.agent}
                      </span>
                      <span className="text-[#5C8069] tabular-nums">#{step.index}</span>
                      {step.serviceFocus && (
                        <>
                          <span className="text-[#2D4A36]" aria-hidden="true">·</span>
                          <span className="text-[#C3E6CE]">{step.serviceFocus}</span>
                        </>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 font-mono text-[10px] text-[#7A9E86] tabular-nums">
                      <OutcomeIcon outcome={step.outcome} />
                      <span>{step.durationMs} ms</span>
                    </div>
                  </div>

                  <h3 className="mt-2 text-xs font-semibold text-[#E6F8EC]">
                    {step.title}
                  </h3>
                  <p className="mt-1 font-mono text-[11px] leading-relaxed text-[#8EB098]">
                    {step.detail}
                  </p>

                  {(step.toolName || step.callId) && (
                    <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-[#00FF66]/12 pt-1.5 font-mono text-[10px] text-[#9EF7C0]">
                      {step.toolName && <span>{step.toolName}</span>}
                      {step.callId && (
                        <>
                          <span className="text-[#2D4A36]" aria-hidden="true">·</span>
                          <span className="text-[#7A9E86]">{step.callId}</span>
                        </>
                      )}
                      <span className="text-[#2D4A36]" aria-hidden="true">·</span>
                      <span className="text-[#00FF66]">READ_ONLY</span>
                    </div>
                  )}
                </motion.article>
              );
            })}
          </AnimatePresence>

          {isInvestigating && (
            <div className="flex items-center gap-2 rounded-md border border-[#D4FF00]/35 bg-[#D4FF00]/10 px-3 py-2 font-mono text-[11px] text-[#D4FF00]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#D4FF00]" />
              Executing next read-only kernel probe...
            </div>
          )}
        </div>
      )}
    </section>
  );
}
