import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AuditEntry,
  RCADossier,
  ReasoningStep,
  ScenarioId,
  ServiceId,
  TelemetryStateResponse,
} from '../shared/types.ts';
import { CustomSignalModal } from './components/CustomSignalModal.tsx';
import { EvidenceInspector, type InspectorTab } from './components/EvidenceInspector.tsx';
import { ForensicDossier } from './components/ForensicDossier.tsx';
import { ReasoningTrace } from './components/ReasoningTrace.tsx';
import { SonarHeader } from './components/SonarHeader.tsx';
import { TelemetryCharts } from './components/TelemetryCharts.tsx';
import { TopologyRadar } from './components/TopologyRadar.tsx';

export default function App() {
  const [telemetry, setTelemetry] = useState<TelemetryStateResponse | null>(null);
  const [selectedScenario, setSelectedScenario] = useState<ScenarioId>('cache-eviction');
  const [isInvestigating, setIsInvestigating] = useState(false);
  const [steps, setSteps] = useState<ReasoningStep[]>([]);
  const [dossier, setDossier] = useState<RCADossier | null>(null);
  const [auditEntries, setAuditEntries] = useState<AuditEntry[]>([]);
  const [activeNodeId, setActiveNodeId] = useState<ServiceId | null>(null);
  const [selectedServiceFilter, setSelectedServiceFilter] = useState<ServiceId | null>(null);
  const [activeHop, setActiveHop] = useState<{ from: ServiceId; to: ServiceId } | null>(null);
  const [ruledOutServices, setRuledOutServices] = useState<ServiceId[]>([]);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('logs');
  const [isTestingGuardrail, setIsTestingGuardrail] = useState(false);
  const [lastGuardrailAlert, setLastGuardrailAlert] = useState<{
    blocked: boolean;
    message: string;
    callId: string;
  } | null>(null);
  const [customModalOpen, setCustomModalOpen] = useState(false);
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

        if (eventName === 'state') {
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
          setActiveNodeId(finalDossier.where.service);
          setActiveHop(null);
          setTelemetry((prev) => (prev ? { ...prev, auditSummary } : prev));
        } else if (eventName === 'error') {
          setErrorMsg(String(payload.message ?? 'Investigation error.'));
        }
      }
    }
  };

  const handleTriggerAnomaly = async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setErrorMsg(null);
    setLastGuardrailAlert(null);
    setIsInvestigating(true);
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
        body: JSON.stringify({ scenario: selectedScenario }),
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

  const handleAnalyzeCustomSignal = async (payload: string, service: ServiceId) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setCustomModalOpen(false);
    setErrorMsg(null);
    setLastGuardrailAlert(null);
    setIsInvestigating(true);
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

  const handleResetBaseline = async () => {
    abortRef.current?.abort();
    setIsInvestigating(false);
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
          onTriggerAnomaly={handleTriggerAnomaly}
          onResetBaseline={handleResetBaseline}
          onOpenAudit={handleOpenAudit}
          onOpenCustomSignal={() => setCustomModalOpen(true)}
          onTestGuardrail={() => handleTestFirewallCommand()}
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

          {/* Row 2: Live Reasoning Trace + Forensic Diagnosis Dossier */}
          <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-12">
            <div className="lg:col-span-5">
              <ReasoningTrace steps={steps} isInvestigating={isInvestigating} />
            </div>
            <div className="lg:col-span-7">
              <ForensicDossier dossier={dossier} isInvestigating={isInvestigating} />
            </div>
          </div>

          {/* Row 3: Tabbed Evidence, Git Diff & Interactive Firewall Audit Inspector */}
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
    </div>
  );
}
