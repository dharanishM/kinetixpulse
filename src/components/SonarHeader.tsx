import {
  Activity,
  ChevronDown,
  Compass,
  FileInput,
  Lock,
  LogIn,
  LogOut,
  Radar,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  User as UserIcon,
  Zap,
} from 'lucide-react';
import type { ScenarioId, ScenarioMetadata } from '../../shared/types.ts';

interface SonarHeaderProps {
  status: 'NOMINAL' | 'ANOMALY_ACTIVE';
  isInvestigating: boolean;
  scenarios: ScenarioMetadata[];
  selectedScenario: ScenarioId;
  onSelectScenario: (id: ScenarioId) => void;
  partialTelemetry: boolean;
  onTogglePartialTelemetry: () => void;
  onTriggerAnomaly: () => void;
  onResetBaseline: () => void;
  onOpenAudit: () => void;
  onOpenCustomSignal: () => void;
  onTestGuardrail: () => void;
  demoModeOpen: boolean;
  onToggleDemoMode: () => void;
  isTestingGuardrail: boolean;
  auditSummary: {
    totalCalls: number;
    verifiedReadOnly: number;
    mutationsBlocked: number;
    mutationsExecuted: 0;
    chainValid: boolean;
    headHash: string;
  };
  llmProviderAvailable: boolean;
  userLabel?: string | null;
  emailVerified?: boolean;
  onOpenAuth: () => void;
  onSignOut: () => void;
}

export function SonarHeader({
  status,
  isInvestigating,
  scenarios,
  selectedScenario,
  onSelectScenario,
  partialTelemetry,
  onTogglePartialTelemetry,
  onTriggerAnomaly,
  onResetBaseline,
  onOpenAudit,
  onOpenCustomSignal,
  onTestGuardrail,
  demoModeOpen,
  onToggleDemoMode,
  isTestingGuardrail,
  auditSummary,
  userLabel,
  emailVerified,
  onOpenAuth,
  onSignOut,
}: SonarHeaderProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-[#00FF66]/25 bg-[#030804]/92 backdrop-blur-md">
      {/* Primary Command Bar */}
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 px-5 py-3 lg:flex-nowrap">
        {/* Brand */}
        <div className="flex items-center gap-3 shrink-0">
          <div className="flex h-8 w-8 items-center justify-center rounded-md border border-[#00FF66]/45 bg-[#00FF66]/10 text-[#00FF66] shadow-[inset_0_0_12px_rgba(0,255,102,0.18)]">
            <Radar className="h-4.5 w-4.5" />
          </div>
          <span className="text-base font-bold tracking-tight text-[#E6F8EC] whitespace-nowrap">
            Kinetix Pulse
          </span>
          <span className="hidden text-[#00FF66]/35 sm:inline" aria-hidden="true">
            ·
          </span>
          <div className="hidden items-center gap-2 font-mono text-[11px] tracking-wider sm:flex whitespace-nowrap">
            <span
              className={`h-2 w-2 rounded-full ${
                status === 'ANOMALY_ACTIVE'
                  ? 'bg-[#FF3355] shadow-[0_0_10px_#FF3355]'
                  : isInvestigating
                    ? 'bg-[#D4FF00] shadow-[0_0_10px_#D4FF00]'
                    : 'bg-[#00FF66] shadow-[0_0_10px_#00FF66]'
              }`}
            />
            <span
              className={
                status === 'ANOMALY_ACTIVE'
                  ? 'text-[#FF3355]'
                  : isInvestigating
                    ? 'text-[#D4FF00]'
                    : 'text-[#00FF66]'
              }
            >
              {isInvestigating
                ? 'KERNEL SCAN ACTIVE · TRACING DEPENDENCIES'
                : status === 'ANOMALY_ACTIVE'
                  ? 'ANOMALY DETECTED · STREAMING TELEMETRY'
                  : 'KERNEL ACTIVE · STREAMING TELEMETRY'}
            </span>
          </div>
        </div>

        {/* Right Header Controls: Demo Walkthrough + Read-Only Airgap Shield */}
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onToggleDemoMode}
            aria-pressed={demoModeOpen}
            className={`flex items-center gap-1.5 rounded-md border px-3 py-1.5 font-mono text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              demoModeOpen
                ? 'border-[#D4FF00]/75 bg-[#D4FF00]/18 text-[#D4FF00]'
                : 'border-[#00FF66]/25 bg-[#040c06] text-[#9FC4AA] hover:border-[#D4FF00]/50 hover:text-[#D4FF00]'
            }`}
            title="Start 4-step judge walkthrough tour"
          >
            <Compass className="h-3.5 w-3.5 shrink-0" />
            <span>Demo Walkthrough</span>
          </button>

          {userLabel ? (
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={onOpenAuth}
                className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 font-mono text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  emailVerified
                    ? 'border-[#00FF66]/35 bg-[#08150C] text-[#E6F8EC] hover:border-[#00FF66]/65'
                    : 'border-[#FFB703]/55 bg-[#1a1304] text-[#FFB703] hover:border-[#FFB703]'
                }`}
                title={emailVerified ? 'Firestore account connected' : 'Verify email to enable Firestore writes'}
              >
                <UserIcon className="h-3.5 w-3.5 shrink-0 text-[#00FF66]" />
                <span className="max-w-[110px] truncate">{userLabel}</span>
              </button>
              <button
                type="button"
                onClick={onSignOut}
                className="flex items-center justify-center rounded-md border border-[#00FF66]/20 bg-[#040c06] p-1.5 text-[#8EB098] transition-colors hover:border-[#FF3355]/50 hover:text-[#FF859A] shrink-0 cursor-pointer"
                title="Sign out"
                aria-label="Sign out"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              className="flex items-center gap-1.5 rounded-md border border-[#00FF66]/35 bg-[#040c06] px-3 py-1.5 font-mono text-[11px] font-medium text-[#00FF66] transition-colors hover:border-[#00FF66]/70 hover:bg-[#00FF66]/12 whitespace-nowrap shrink-0 cursor-pointer"
              title="Sign in to sync records with Cloud Firestore"
            >
              <LogIn className="h-3.5 w-3.5 shrink-0" />
              <span>Sign In</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenAudit}
            className="group flex items-center gap-2.5 rounded-md border border-[#00FF66]/40 bg-[#00FF66]/10 px-3.5 py-1.5 font-mono text-[11px] font-medium text-[#00FF66] shadow-[inset_0_0_14px_rgba(0,255,102,0.08)] transition-colors hover:border-[#00FF66]/70 hover:bg-[#00FF66]/16 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00FF66] whitespace-nowrap shrink-0 cursor-pointer"
            title="Open tamper-evident read-only audit trail"
          >
            <Lock className="h-3.5 w-3.5 shrink-0" />
            <span>READ-ONLY AIRGAP VERIFIED (0 MUTATIONS)</span>
            <span className="text-[#00FF66]/35" aria-hidden="true">
              |
            </span>
            <span className="text-[#E6F8EC] tabular-nums">
              {auditSummary.verifiedReadOnly} calls
            </span>
            {auditSummary.mutationsBlocked > 0 && (
              <>
                <span className="text-[#00FF66]/35" aria-hidden="true">
                  ·
                </span>
                <span className="text-[#FF3355] tabular-nums">
                  {auditSummary.mutationsBlocked} blocked
                </span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Tactical Fault Simulator Ribbon */}
      <div className="border-t border-[#00FF66]/15 bg-[#061009]/92">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-5 py-2.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <label
              htmlFor="fault-scenario"
              className="flex items-center gap-1.5 font-mono text-[11px] text-[#84A98F] whitespace-nowrap"
            >
              <Activity className="h-3.5 w-3.5 text-[#00FF66]" />
              Fault Scenario
            </label>
            <div className="relative">
              <select
                id="fault-scenario"
                value={selectedScenario}
                onChange={(e) => onSelectScenario(e.target.value as ScenarioId)}
                disabled={isInvestigating}
                className="appearance-none rounded-md border border-[#00FF66]/25 bg-[#030804] py-1.5 pl-3 pr-8 text-xs font-medium text-[#E6F8EC] transition-colors hover:border-[#00FF66]/55 focus:border-[#00FF66] focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
              >
                {scenarios.map((s) => (
                  <option key={s.id} value={s.id} className="bg-[#08120B] text-[#E6F8EC]">
                    {s.title}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#00FF66]/70" />
            </div>

            <button
              type="button"
              onClick={onTogglePartialTelemetry}
              disabled={isInvestigating}
              aria-pressed={partialTelemetry}
              className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 font-mono text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
                partialTelemetry
                  ? 'border-[#FFB703]/65 bg-[#FFB703]/16 text-[#FFB703]'
                  : 'border-[#00FF66]/20 bg-[#040c06] text-[#7A9E86] hover:border-[#00FF66]/45 hover:text-[#E6F8EC]'
              }`}
              title="Simulate noisy/incomplete telemetry to test calibrated confidence & elevated Level 2 risk"
            >
              <span>{partialTelemetry ? 'Noisy Telemetry: ON' : 'Noisy Telemetry: OFF'}</span>
            </button>

            <button
              type="button"
              onClick={onTriggerAnomaly}
              disabled={isInvestigating}
              className="flex items-center gap-1.5 rounded-md border border-[#FF3355]/70 bg-[#FF3355]/15 px-3.5 py-1.5 text-xs font-semibold text-[#FF5E7A] transition-all hover:bg-[#FF3355]/25 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF3355] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Zap className="h-3.5 w-3.5" />
              {isInvestigating ? 'Investigating...' : 'Trigger Anomaly'}
            </button>

            <button
              type="button"
              onClick={onOpenCustomSignal}
              disabled={isInvestigating}
              className="flex items-center gap-1.5 rounded-md border border-[#D4FF00]/45 bg-[#D4FF00]/10 px-3 py-1.5 text-xs font-medium text-[#D4FF00] transition-colors hover:bg-[#D4FF00]/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4FF00] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileInput className="h-3.5 w-3.5" />
              Custom Signal Input
            </button>

            <button
              type="button"
              onClick={onResetBaseline}
              disabled={isInvestigating}
              className="flex items-center gap-1.5 rounded-md border border-[#00FF66]/20 bg-[#08120B] px-3 py-1.5 text-xs font-medium text-[#9FC4AA] transition-colors hover:border-[#00FF66]/45 hover:text-[#E6F8EC] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00FF66] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Baseline
            </button>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onTestGuardrail}
              disabled={isTestingGuardrail}
              className="flex items-center gap-1.5 rounded-md border border-[#FF3355]/45 bg-[#FF3355]/10 px-3 py-1.5 font-mono text-[11px] font-medium text-[#FF5E7A] transition-colors hover:bg-[#FF3355]/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF3355] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              {isTestingGuardrail ? 'Testing...' : 'Test Firewall'}
            </button>

            <span className="hidden items-center gap-1.5 font-mono text-[11px] text-[#7A9E86] xl:flex whitespace-nowrap">
              <ShieldCheck className="h-3.5 w-3.5 text-[#00FF66]" />
              Chain {auditSummary.chainValid ? 'Valid' : 'Broken'} ·{' '}
              <span className="text-[#E6F8EC] tabular-nums">{auditSummary.headHash}</span>
            </span>
          </div>
        </div>
      </div>
    </header>
  );
}
