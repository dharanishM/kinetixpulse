import { ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ApprovalRecord,
  AuditEntry,
  RCADossier,
  ReasoningStep,
  ScenarioId,
  ServiceId,
  TelemetryStateResponse,
} from '../shared/types.ts';
import { CustomSignalModal } from './components/CustomSignalModal.tsx';
import { DEMO_CHECKPOINTS, DemoWalkthrough } from './components/DemoWalkthrough.tsx';
import { EvidenceInspector, type InspectorTab } from './components/EvidenceInspector.tsx';
import { ForensicDossier } from './components/ForensicDossier.tsx';
import { PipelineTracker } from './components/PipelineTracker.tsx';
import { PolicyGuardrailModal } from './components/PolicyGuardrailModal.tsx';
import { ReasoningTrace } from './components/ReasoningTrace.tsx';
import { RemediationApprovalGate } from './components/RemediationApprovalGate.tsx';
import { SonarHeader } from './components/SonarHeader.tsx';
import { TelemetryCharts } from './components/TelemetryCharts.tsx';
import { TopologyRadar } from './components/TopologyRadar.tsx';

export default function App() {
  const [telemetry, setTelemetry] = useState<TelemetryStateResponse | null>(null);
  const [selectedScenario, setSelectedScenario] = useState<ScenarioId>('cache-eviction');
  const [partialTelemetry, setPartialTelemetry] = useState(false);
  const [isInvestigating, setIsInvestigating] = useState(false);
  const [pipelineStage, setPipelineStage] = useState<number>(0);
  const [steps, setSteps] = useState<ReasoningStep[]>([]);
  const [dossier, setDossier] = useState<RCADossier | null>(null);
  const [auditEntries, setAuditEntries] = useState<AuditEntry[]>([]);
  const [activeNodeId, setActiveNodeId] = useState<ServiceId | null>(null);
  const [selectedServiceFilter, setSelectedServiceFilter] = useState<ServiceId | null>(null);
  const [activeHop, setActiveHop] = useState<{ from: ServiceId; to: ServiceId } | null>(null);
  const [ruledOutServices, setRuledOutServices] = useState<ServiceId[]>([]);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('logs');
  const [isTestingGuardrail, setIsTestingGuardrail] = useState(false);
  const [isSubmittingDecision, setIsSubmittingDecision] = useState(false);
  const [lastGuardrailAlert, setLastGuardrailAlert] = useState<{
    blocked: boolean;
    message: string;
    callId: string;
  } | null>(null);
  const [customModalOpen, setCustomModalOpen] = useState(false);
  const [policyModalOpen, setPolicyModalOpen] = useState(false);
  const [demoModeOpen, setDemoModeOpen] = useState(false);
  const [demoStepIndex, setDemoStepIndex] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  const fetchState = useCallback(async () => {
    try {
      const res = await fetch('/api/telemetry/state');
      if (!res.ok) return;
      const data = (await res.json()) as TelemetryStateResponse;
      setTelemetry(data);
    } catch {
      // Transient polling hiccup handled gracefully on next interval
    }
  }, []);

  const fetchAudit = useCallback(async () => {
    try {
      const res = await fetch('/api/audit');
      if (!res.ok) return;
      const data = (await res.json()) as {
        entries: AuditEntry[];
        summary: TelemetryStateResponse['auditSummary'];
      };
      setAuditEntries(data.entries);
      setTelemetry((prev) => (prev ? { ...prev, auditSummary: data.summary } : prev));
    } catch {
      // Ignore polling hiccup
    }
  }, []);

  useEffect(() => {
    void fetchState();
    void fetchAudit();
    const timer = window.setInterval(() => {
      void fetchState();
    }, 2800);
    return () => {
      window.clearInterval(timer);
      abortRef.current?.abort();
    };
  }, [fetchState, fetchAudit]);

  const consumeSseStream = async (response: Response) => {
    if (!response.body) {
      throw new Error('Unable to open SSE investigation stream.');
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const chunks = buffer.split('\n\n');
      buffer = chunks.pop() ?? '';

      for (const chunk of chunks) {
        const lines = chunk.split('\n');
        const eventLine = lines.find((l) => l.startsWith('event:'));
        const dataLine = lines.find((l) => l.startsWith('data:'));
        if (!eventLine || !dataLine) continue;

        const eventName = eventLine.slice(6).trim();
        const payload = JSON.parse(dataLine.slice(5).trim());

        if (eventName === 'stage') {
          setPipelineStage(Number((payload as { stage?: number }).stage ?? 0));
        } else if (eventName === 'state') {
          setTelemetry(payload as TelemetryStateResponse);
        } else if (eventName === 'step') {
          const { step, audit, auditSummary } = payload as {
            step: ReasoningStep;
            audit?: AuditEntry;
            auditSummary: TelemetryStateResponse['auditSummary'];
          };
          setSteps((prev) => [...prev, step]);
          if (step.serviceFocus) setActiveNodeId(step.serviceFocus);
          if (step.hopFrom && step.hopTo) {
            setActiveHop({ from: step.hopFrom, to: step.hopTo });
          } else {
            setActiveHop(null);
          }
          if (step.outcome === 'eliminated' && step.serviceFocus) {
            setRuledOutServices((prev) =>
              prev.includes(step.serviceFocus!) ? prev : [...prev, step.serviceFocus!],
            );
          }
          if (audit) {
            setAuditEntries((prev) => [audit, ...prev]);
          }
          setTelemetry((prev) => (prev ? { ...prev, auditSummary } : prev));
        } else if (eventName === 'dossier') {
          const { dossier: finalDossier, auditSummary, auditEntries: entries } = payload as {
            dossier: RCADossier;
            auditSummary: TelemetryStateResponse['auditSummary'];
            auditEntries: AuditEntry[];
          };
          setDossier(finalDossier);
          setAuditEntries(entries);
          setPipelineStage(5);
          setActiveNodeId(finalDossier.where.service);
          setActiveHop(null);
          setTelemetry((prev) => (prev ? { ...prev, auditSummary } : prev));
        } else if (eventName === 'error') {
          setErrorMsg(String(payload.message ?? 'Investigation error.'));
        }
      }
    }
  };

  const runScenarioInvestigation = async (overridePartial?: boolean) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setErrorMsg(null);
    setLastGuardrailAlert(null);
    setIsInvestigating(true);
    setPipelineStage(1);
    setSteps([]);
    setDossier(null);
    setRuledOutServices([]);
    setSelectedServiceFilter(null);
    setActiveNodeId('api-gateway');
    setActiveHop(null);

    try {
      const triggerRes = await fetch('/api/simulator/trigger', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scenario: selectedScenario }),
        signal: controller.signal,
      });
      if (!triggerRes.ok) {
        throw new Error('Failed to trigger fault scenario.');
      }
      const nextState = (await triggerRes.json()) as TelemetryStateResponse;
      setTelemetry(nextState);

      const streamRes = await fetch('/api/investigate/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scenario: selectedScenario,
          partialTelemetry: overridePartial ?? partialTelemetry,
        }),
        signal: controller.signal,
      });
      if (!streamRes.ok) {
        throw new Error('Unable to start investigation stream.');
      }
      await consumeSseStream(streamRes);
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setErrorMsg(err instanceof Error ? err.message : 'Investigation interrupted.');
      }
    } finally {
      setIsInvestigating(false);
    }
  };

  const handleTriggerAnomaly = () => {
    void runScenarioInvestigation();
  };

  const handleAnalyzeCustomSignal = async (payload: string, service: ServiceId) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setCustomModalOpen(false);
    setErrorMsg(null);
    setLastGuardrailAlert(null);
    setIsInvestigating(true);
    setPipelineStage(1);
    setSteps([]);
    setDossier(null);
    setRuledOutServices([]);
    setSelectedServiceFilter(service);
    setActiveNodeId(service);
    setActiveHop(null);

    try {
      const streamRes = await fetch('/api/investigate/custom', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payload, service }),
        signal: controller.signal,
      });
      if (!streamRes.ok) {
        const errBody = (await streamRes.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || 'Custom signal analysis failed.');
      }
      await consumeSseStream(streamRes);
      setInspectorTab('logs');
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setErrorMsg(err instanceof Error ? err.message : 'Custom signal analysis failed.');
      }
    } finally {
      setIsInvestigating(false);
    }
  };

  const handleApprovalDecision = async (
    decision: 'APPROVE' | 'REJECT',
    approverName: string,
    reviewerNotes: string,
  ) => {
    if (!dossier) return;
    setIsSubmittingDecision(true);
    setErrorMsg(null);

    try {
      const res = await fetch('/api/approval/decision', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          incidentId: dossier.incident_id,
          decision,
          approverName,
          reviewerNotes,
        }),
      });
      const body = (await res.json()) as {
        error?: string;
        approval: ApprovalRecord;
        auditSummary: TelemetryStateResponse['auditSummary'];
        auditEntries: AuditEntry[];
      };
      if (!res.ok) {
        throw new Error(body.error || 'Failed to record approval gate decision.');
      }

      setAuditEntries(body.auditEntries);
      setTelemetry((prev) => (prev ? { ...prev, auditSummary: body.auditSummary } : prev));
      setDossier((prev) => (prev ? { ...prev, human_approval: body.approval } : prev));

      if (decision === 'REJECT') {
        // Trigger deeper re-analysis cleanly after recording the rejection in the audit log
        window.setTimeout(() => {
          void runScenarioInvestigation(false);
        }, 450);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Approval gate submission failed.');
    } finally {
      setIsSubmittingDecision(false);
    }
  };

  const handleResetBaseline = async () => {
    abortRef.current?.abort();
    setIsInvestigating(false);
    setPipelineStage(0);
    setSteps([]);
    setDossier(null);
    setActiveNodeId(null);
    setSelectedServiceFilter(null);
    setActiveHop(null);
    setRuledOutServices([]);
    setErrorMsg(null);
    setLastGuardrailAlert(null);

    try {
      const res = await fetch('/api/simulator/reset', { method: 'POST' });
      if (res.ok) {
        const data = (await res.json()) as TelemetryStateResponse;
        setTelemetry(data);
      }
    } catch {
      setErrorMsg('Failed to reset baseline telemetry.');
    }
  };

  const handleTestFirewallCommand = async (command?: string) => {
    setIsTestingGuardrail(true);
    try {
      const res = await fetch('/api/guardrail/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(command ? { command } : {}),
      });
      if (!res.ok) throw new Error('Guardrail firewall validator endpoint failed.');
      const data = (await res.json()) as {
        blocked: boolean;
        statusCode: number;
        reason: string;
        auditEntry: AuditEntry;
        summary: TelemetryStateResponse['auditSummary'];
      };
      setAuditEntries((prev) => [data.auditEntry, ...prev]);
      setTelemetry((prev) => (prev ? { ...prev, auditSummary: data.summary } : prev));
      setLastGuardrailAlert({
        blocked: data.blocked,
        callId: data.auditEntry.call_id,
        message: `"${data.auditEntry.query}" — ${data.reason}`,
      });
      setInspectorTab('audit');
      document.getElementById('evidence-inspector')?.scrollIntoView({
        behavior: 'smooth',
        block: 'nearest',
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Firewall test failed.');
    } finally {
      setIsTestingGuardrail(false);
    }
  };

  const handleSelectTopologyNode = (service: ServiceId | null) => {
    setSelectedServiceFilter(service);
    if (service && inspectorTab !== 'logs' && inspectorTab !== 'metrics') {
      setInspectorTab('logs');
    }
  };

  const handleToggleDemoMode = () => {
    setDemoModeOpen((prev) => {
      const next = !prev;
      if (next) {
        setDemoStepIndex(0);
        const target = DEMO_CHECKPOINTS[0]?.targetId;
        if (target) {
          document.getElementById(target)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }
      return next;
    });
  };

  const handleChangeDemoStep = (nextIndex: number) => {
    setDemoStepIndex(nextIndex);
    const target = DEMO_CHECKPOINTS[nextIndex]?.targetId;
    if (target) {
      document.getElementById(target)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const handleOpenAudit = () => {
    setInspectorTab('audit');
    document.getElementById('evidence-inspector')?.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    });
  };

  if (!telemetry) {
    return (
      <div className="sonar-canvas flex min-h-screen items-center justify-center">
        <div className="sonar-panel rounded-lg px-6 py-4 font-mono text-xs text-[#00FF66]">
          Initializing Tactical Kernel telemetry stream...
        </div>
      </div>
    );
  }

  return (
    <div className="sonar-canvas relative min-h-screen text-[#E6F8EC]">
      <div className="scanlines fixed inset-0 z-0" aria-hidden="true" />
      {isInvestigating && <div className="active-radar-scanline" aria-hidden="true" />}

      <div className="relative z-10 flex min-h-screen flex-col">
        <SonarHeader
          status={telemetry.status}
          isInvestigating={isInvestigating}
          scenarios={telemetry.scenarios}
          selectedScenario={selectedScenario}
          onSelectScenario={setSelectedScenario}
          partialTelemetry={partialTelemetry}
          onTogglePartialTelemetry={() => setPartialTelemetry((prev) => !prev)}
          onTriggerAnomaly={handleTriggerAnomaly}
          onResetBaseline={handleResetBaseline}
          onOpenAudit={handleOpenAudit}
          onOpenCustomSignal={() => setCustomModalOpen(true)}
          onTestGuardrail={() => handleTestFirewallCommand()}
          demoModeOpen={demoModeOpen}
          onToggleDemoMode={handleToggleDemoMode}
          isTestingGuardrail={isTestingGuardrail}
          auditSummary={telemetry.auditSummary}
          llmProviderAvailable={telemetry.llmProviderAvailable}
        />

        <main className="mx-auto w-full max-w-[1440px] flex-1 space-y-4 px-5 py-5">
          {errorMsg && (
            <div className="rounded-md border border-[#FF3355]/55 bg-[#FF3355]/12 px-4 py-2.5 font-mono text-xs text-[#FF859A]">
              {errorMsg}
            </div>
          )}

          {/* Visual 5-Stage Agent Pipeline Tracker */}
          <div id="pipeline-and-telemetry" className="space-y-2.5">
            <PipelineTracker
              currentStage={pipelineStage}
              isRunning={isInvestigating}
              approvalStatus={dossier?.human_approval.status ?? null}
            />

            {/* Live Read-Only Execution & Policy Guardrail Banner */}
            <button
              type="button"
              onClick={() => setPolicyModalOpen(true)}
              className="flex w-full flex-wrap items-center justify-between gap-2 rounded-md border border-[#00FF66]/25 bg-[#061209]/85 px-4 py-2 text-left font-mono text-[11px] transition-colors hover:border-[#00FF66]/55 hover:bg-[#081a0d] cursor-pointer"
            >
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="flex items-center gap-1.5 font-semibold text-[#00FF66]">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                  Policy Guardrails:
                </span>
                <span className="text-[#C3E6CE]">
                  Writes <strong className="text-[#00FF66]">BLOCKED</strong>
                </span>
                <span className="text-[#C3E6CE]">
                  Auto-Exec <strong className="text-[#FFB703]">DISABLED</strong>
                </span>
                <span className="text-[#C3E6CE]">
                  Grounding <strong className="text-[#00FF66]">VERIFIED</strong>
                </span>
                <span className="text-[#C3E6CE]">
                  Calibration <strong className="text-[#D4FF00]">ACTIVE</strong>
                </span>
              </div>
              <span className="text-[10.5px] font-medium text-[#00FF66] underline underline-offset-2 whitespace-nowrap">
                Inspect Policies
              </span>
            </button>
          </div>

          {/* Row 1: Topology Blast-Radius Radar + Live Telemetry Charts */}
          <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-12">
            <div className="lg:col-span-6">
              <TopologyRadar
                nodes={telemetry.nodes}
                edges={telemetry.edges}
                activeNodeId={activeNodeId}
                selectedServiceFilter={selectedServiceFilter}
                onSelectServiceFilter={handleSelectTopologyNode}
                activeHop={activeHop}
                ruledOutServices={ruledOutServices}
                rootCauseService={dossier?.where.service ?? null}
              />
            </div>
            <div className="lg:col-span-6">
              <TelemetryCharts history={telemetry.history} thresholds={telemetry.thresholds} />
            </div>
          </div>

          {/* Row 2: Live Reasoning Trace + Level 1 Diagnosis Dossier */}
          <div id="level-1-diagnosis" className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-12">
            <div className="lg:col-span-5">
              <ReasoningTrace steps={steps} isInvestigating={isInvestigating} />
            </div>
            <div className="lg:col-span-7">
              <ForensicDossier dossier={dossier} isInvestigating={isInvestigating} />
            </div>
          </div>

          {/* Row 3: Level 2 Remediation Recommendation & Mandatory Human Approval Gate */}
          <RemediationApprovalGate
            dossier={dossier}
            nodes={telemetry.nodes}
            edges={telemetry.edges}
            onInspectService={handleSelectTopologyNode}
            isSubmittingDecision={isSubmittingDecision}
            onApprove={(name, notes) => handleApprovalDecision('APPROVE', name, notes)}
            onReject={(name, notes) => handleApprovalDecision('REJECT', name, notes)}
          />

          {/* Row 4: Tabbed Evidence, Git Diff & Interactive Firewall Audit Inspector */}
          <EvidenceInspector
            activeTab={inspectorTab}
            onTabChange={setInspectorTab}
            logs={dossier?.supporting_logs ?? []}
            metricDeltas={dossier?.metric_deltas ?? []}
            commitDiff={dossier?.commit_diff ?? null}
            auditEntries={auditEntries}
            selectedServiceFilter={selectedServiceFilter}
            onClearServiceFilter={() => setSelectedServiceFilter(null)}
            auditSummary={telemetry.auditSummary}
            onTestFirewallCommand={handleTestFirewallCommand}
            isTestingGuardrail={isTestingGuardrail}
            lastGuardrailAlert={lastGuardrailAlert}
          />
        </main>
      </div>

      <CustomSignalModal
        open={customModalOpen}
        onClose={() => setCustomModalOpen(false)}
        onSubmit={handleAnalyzeCustomSignal}
        isAnalyzing={isInvestigating}
      />

      <PolicyGuardrailModal
        open={policyModalOpen}
        onClose={() => setPolicyModalOpen(false)}
        onOpenAudit={handleOpenAudit}
        auditSummary={telemetry.auditSummary}
        partialTelemetry={partialTelemetry}
        approvalLocked={dossier?.human_approval.status !== 'APPROVED_FOR_MANUAL_HANDOFF'}
      />

      <DemoWalkthrough
        open={demoModeOpen}
        stepIndex={demoStepIndex}
        onChangeStep={handleChangeDemoStep}
        onClose={() => setDemoModeOpen(false)}
      />
    </div>
  );
}
