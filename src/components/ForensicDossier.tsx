import { motion } from 'framer-motion';
import {
  Check,
  Clock,
  Copy,
  Download,
  FileCode,
  FileText,
  Gauge,
  Lock,
  MapPin,
  Pin,
  ShieldCheck,
} from 'lucide-react';
import { useState } from 'react';
import type { RCADossier } from '../../shared/types.ts';
import { downloadDossierJson, downloadDossierMarkdown } from '../lib/exportRca.ts';

interface ForensicDossierProps {
  dossier: RCADossier | null;
  isInvestigating: boolean;
}

function formatDuration(ms: number): string {
  if (ms >= 1000) {
    return `${(ms / 1000).toFixed(2)}s`;
  }
  return `${Math.round(ms)}ms`;
}

function ConfidenceRing({ score }: { score: number }) {
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, score));
  const offset = circumference - (clamped / 100) * circumference;
  const strokeColor = clamped >= 85 ? '#00FF66' : clamped >= 65 ? '#D4FF00' : '#FF3355';

  return (
    <div className="relative flex h-28 w-28 shrink-0 items-center justify-center">
      <svg viewBox="0 0 110 110" className="h-full w-full -rotate-90">
        <circle
          cx="55"
          cy="55"
          r={radius}
          fill="none"
          stroke="rgba(0, 255, 102, 0.12)"
          strokeWidth="8"
        />
        <motion.circle
          cx="55"
          cy="55"
          r={radius}
          fill="none"
          stroke={strokeColor}
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={circumference}
          initial={{ strokeDashoffset: circumference }}
          animate={{ strokeDashoffset: offset }}
          transition={{ duration: 0.75, ease: [0.16, 1, 0.3, 1] }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center font-mono tabular-nums">
        <span className="text-2xl font-bold text-[#E6F8EC]">{clamped}%</span>
        <span className="text-[9px] tracking-wider text-[#7A9E86]">CONFIDENCE</span>
      </div>
    </div>
  );
}

export function ForensicDossier({ dossier, isInvestigating }: ForensicDossierProps) {
  const [copied, setCopied] = useState(false);

  const handleCopyJson = async () => {
    if (!dossier) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(dossier, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  if (!dossier) {
    return (
      <section className="sonar-panel flex h-full flex-col justify-between rounded-lg p-5">
        <div className="flex items-center justify-between border-b border-[#00FF66]/15 pb-3">
          <div>
            <h2 className="text-sm font-semibold tracking-tight text-[#E6F8EC]">
              Forensic Diagnosis Dossier
            </h2>
            <p className="mt-0.5 font-mono text-[11px] text-[#7A9E86]">
              Structured case file · Awaiting incident trigger
            </p>
          </div>
          <span className="font-mono text-[11px] text-[#5C8069]">No active case</span>
        </div>

        <div className="my-3 flex flex-1 flex-col items-center justify-center rounded-md border border-dashed border-[#00FF66]/20 bg-[#020603]/70 px-6 py-12 text-center">
          <FileText className="mb-3 h-7 w-7 text-[#00FF66]/40" />
          <h3 className="text-sm font-medium text-[#E6F8EC]">
            {isInvestigating ? 'Compiling forensic diagnosis...' : 'Ready to investigate'}
          </h3>
          <p className="mt-1.5 max-w-md font-mono text-[11px] leading-relaxed text-[#7A9E86]">
            {isInvestigating
              ? 'Correlating timestamps, trace bottlenecks, commit diffs, and confidence weights across verified read-only tool outputs.'
              : 'Trigger an anomaly or analyze a pasted Custom Signal to generate a calibrated WHAT / WHERE / WHY case file with MTTD/MTTI speed telemetry.'}
          </p>
        </div>

        <div className="grid grid-cols-3 gap-3 text-center font-mono text-[11px] text-[#6B9077]">
          <div className="rounded border border-[#00FF66]/15 bg-[#040c06]/80 py-2">
            WHAT · Failure mode
          </div>
          <div className="rounded border border-[#00FF66]/15 bg-[#040c06]/80 py-2">
            WHERE · Exact target
          </div>
          <div className="rounded border border-[#00FF66]/15 bg-[#040c06]/80 py-2">
            WHY · Root mechanism
          </div>
        </div>
      </section>
    );
  }

  return (
    <motion.section
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className="sonar-panel flex h-full flex-col rounded-lg p-5"
    >
      {/* Dossier Header & Exports */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#00FF66]/20 pb-3.5">
        <div>
          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
            <span className="font-semibold text-[#FF3355]">{dossier.incident_id}</span>
            <span className="text-[#2D4A36]" aria-hidden="true">·</span>
            <span className="text-[#C3E6CE]">{dossier.severity}</span>
            <span className="text-[#2D4A36]" aria-hidden="true">·</span>
            <span className="text-[#00FF66]">Engine: {dossier.synthesis_engine}</span>
            {dossier.custom_input && (
              <>
                <span className="text-[#2D4A36]" aria-hidden="true">·</span>
                <span className="text-[#D4FF00]">Custom Payload</span>
              </>
            )}
            {dossier.partial_telemetry && (
              <>
                <span className="text-[#2D4A36]" aria-hidden="true">·</span>
                <span className="text-[#FFB703]">Partial/Noisy Data (Uncertainty Adjusted)</span>
              </>
            )}
          </div>
          <h2 className="mt-1 text-base font-bold tracking-tight text-[#E6F8EC]">
            {dossier.scenario_title}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => downloadDossierMarkdown(dossier)}
            className="flex items-center gap-1.5 rounded-md border border-[#00FF66]/40 bg-[#00FF66]/12 px-3 py-1.5 text-xs font-medium text-[#00FF66] transition-colors hover:bg-[#00FF66]/22 whitespace-nowrap cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            Export .md
          </button>
          <button
            type="button"
            onClick={() => downloadDossierJson(dossier)}
            className="flex items-center gap-1.5 rounded-md border border-[#00FF66]/25 bg-[#040c06] px-3 py-1.5 text-xs font-medium text-[#E6F8EC] transition-colors hover:border-[#00FF66]/55 whitespace-nowrap cursor-pointer"
          >
            <FileCode className="h-3.5 w-3.5" />
            Export .json
          </button>
          <button
            type="button"
            onClick={handleCopyJson}
            className="flex items-center gap-1.5 rounded-md border border-[#00FF66]/18 bg-[#040c06] px-2.5 py-1.5 text-xs font-medium text-[#8EB098] transition-colors hover:text-[#E6F8EC] whitespace-nowrap cursor-pointer"
            title="Copy JSON dossier to clipboard"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-[#00FF66]" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>

      {/* Live MTTD & MTTI Speed Telemetry Strip */}
      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-md border border-[#00FF66]/28 bg-[#041208] px-3 py-2">
          <div className="flex items-center gap-1.5 font-mono text-[10px] text-[#7A9E86]">
            <Gauge className="h-3 w-3 text-[#00FF66]" />
            MTTD (Detect)
          </div>
          <div className="mt-0.5 font-mono text-base font-bold text-[#00FF66] tabular-nums">
            {formatDuration(dossier.mttd_ms)}
          </div>
        </div>
        <div className="rounded-md border border-[#D4FF00]/30 bg-[#141704] px-3 py-2">
          <div className="flex items-center gap-1.5 font-mono text-[10px] text-[#98A66C]">
            <Clock className="h-3 w-3 text-[#D4FF00]" />
            MTTI (Investigate)
          </div>
          <div className="mt-0.5 font-mono text-base font-bold text-[#D4FF00] tabular-nums">
            {formatDuration(dossier.mtti_ms)}
          </div>
        </div>
        <div className="rounded-md border border-[#00FF66]/18 bg-[#040c06] px-3 py-2">
          <div className="font-mono text-[10px] text-[#7A9E86]">Read-Only Calls</div>
          <div className="mt-0.5 font-mono text-base font-bold text-[#E6F8EC] tabular-nums">
            {dossier.read_only_guarantee.total_tool_calls}
          </div>
        </div>
        <div className="rounded-md border border-[#00FF66]/18 bg-[#040c06] px-3 py-2">
          <div className="font-mono text-[10px] text-[#7A9E86]">Mutations Executed</div>
          <div className="mt-0.5 font-mono text-base font-bold text-[#00FF66] tabular-nums">
            0 / VERIFIED
          </div>
        </div>
      </div>

      {/* WHAT / WHERE / WHY Grid */}
      <div className="mt-3.5 grid grid-cols-1 gap-3 md:grid-cols-3">
        <div className="rounded-md border border-[#FF3355]/35 bg-[#1b070c]/80 p-3.5">
          <div className="font-mono text-[10px] font-semibold tracking-wider text-[#FF5E7A]">
            WHAT WENT WRONG
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-[#F2E9EB]">{dossier.what}</p>
        </div>

        <div className="rounded-md border border-[#D4FF00]/30 bg-[#151706]/80 p-3.5">
          <div className="flex items-center gap-1 font-mono text-[10px] font-semibold tracking-wider text-[#D4FF00]">
            <MapPin className="h-3 w-3" />
            WHERE IT HAPPENED
          </div>
          <div className="mt-1.5 space-y-1 font-mono text-[11px] text-[#E6F8EC]">
            <div className="font-semibold text-white">{dossier.where.service}</div>
            <div className="break-words text-[#CBDAC8]">{dossier.where.endpoint_or_table}</div>
            <div className="text-[10px] text-[#8FA88B]">
              {dossier.where.pod} · {dossier.where.region}
            </div>
          </div>
        </div>

        <div className="rounded-md border border-[#00FF66]/30 bg-[#05160b]/80 p-3.5">
          <div className="font-mono text-[10px] font-semibold tracking-wider text-[#00FF66]">
            WHY IT HAPPENED
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-[#E6F8EC]">{dossier.why}</p>
        </div>
      </div>

      {/* Confidence Gauge + Breakdown */}
      <div className="mt-3.5 flex flex-col gap-4 rounded-md border border-[#00FF66]/20 bg-[#040c06]/90 p-4 sm:flex-row sm:items-center">
        <ConfidenceRing score={dossier.confidence_score} />
        <div className="flex-1 space-y-2">
          <div className="flex items-center justify-between font-mono text-[11px] text-[#7A9E86]">
            <span>Confidence Scoring Breakdown</span>
            <span className="text-[#00FF66] tabular-nums">
              {dossier.confidence_score}/100 verified
            </span>
          </div>
          {dossier.confidence_breakdown.map((factor) => {
            const pct = Math.round((factor.points / factor.maxPoints) * 100);
            return (
              <div key={factor.label} className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-[#E6F8EC]">{factor.label}</span>
                  <span className="font-mono text-[#00FF66] tabular-nums whitespace-nowrap">
                    +{factor.points}/{factor.maxPoints}%
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#112417]">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#00FF66] to-[#D4FF00]"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Missing Evidence Callout (only rendered when real telemetry gaps are detected) */}
      {dossier.missing_evidence && dossier.missing_evidence.length > 0 && (
        <div className="mt-3 rounded-md border border-[#FFB703]/40 bg-[#1a1303]/85 p-3">
          <div className="font-mono text-[10px] font-semibold tracking-wider text-[#FFB703]">
            MISSING / UNAVAILABLE EVIDENCE ({dossier.missing_evidence.length})
          </div>
          <ul className="mt-1.5 list-disc space-y-1 pl-4 font-mono text-[11px] text-[#F2DFB3]">
            {dossier.missing_evidence.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Forensic Evidence Pins */}
      <div className="mt-3.5">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="flex items-center gap-1.5 text-xs font-semibold text-[#E6F8EC]">
            <Pin className="h-3.5 w-3.5 text-[#D4FF00]" />
            Forensic Evidence Pins
          </h3>
          <span className="font-mono text-[10px] text-[#7A9E86] tabular-nums">
            {dossier.evidence_pins.length} pinned artifacts
          </span>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {dossier.evidence_pins.map((pin) => (
            <div
              key={pin.id}
              className="rounded-md border border-[#00FF66]/18 bg-[#040c06]/85 p-2.5"
            >
              <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
                <span className="font-semibold text-[#D4FF00]">
                  {pin.type} · {pin.label}
                </span>
                <span className="truncate text-[#7A9E86]">{pin.reference}</span>
              </div>
              <p className="mt-1 font-mono text-[10.5px] leading-snug text-[#C3E6CE]">
                {pin.excerpt}
              </p>
            </div>
          ))}
        </div>
      </div>

      {/* Recommended Remediation */}
      <div className="mt-3.5 rounded-md border border-[#00FF66]/18 bg-[#040c06]/80 p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-xs font-semibold text-[#E6F8EC]">
            <ShieldCheck className="h-3.5 w-3.5 text-[#00FF66]" />
            Proposed Remediation Playbook
          </h3>
          <span className="flex items-center gap-1 font-mono text-[10px] text-[#7A9E86]">
            <Lock className="h-3 w-3 text-[#00FF66]" />
            Human approval required (agent never mutates)
          </span>
        </div>
        <div className="space-y-1.5">
          {dossier.remediation_steps.map((step, i) => (
            <div key={step.action} className="text-[11px] leading-relaxed text-[#C3E6CE]">
              <span className="mr-1.5 font-mono font-semibold text-[#00FF66]">
                {i + 1}. [{step.priority}]
              </span>
              {step.action}
            </div>
          ))}
        </div>
      </div>
    </motion.section>
  );
}
