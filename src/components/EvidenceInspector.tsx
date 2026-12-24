import {
  Activity,
  GitCommitHorizontal,
  Lock,
  ScrollText,
  Send,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  X,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type {
  AuditEntry,
  CommitDiff,
  LogSnippet,
  MetricDelta,
  ServiceId,
} from '../../shared/types.ts';

export type InspectorTab = 'logs' | 'metrics' | 'diff' | 'audit';

interface EvidenceInspectorProps {
  activeTab: InspectorTab;
  onTabChange: (tab: InspectorTab) => void;
  logs: LogSnippet[];
  metricDeltas: MetricDelta[];
  commitDiff: CommitDiff | null;
  auditEntries: AuditEntry[];
  selectedServiceFilter: ServiceId | null;
  onClearServiceFilter: () => void;
  auditSummary: {
    totalCalls: number;
    verifiedReadOnly: number;
    mutationsBlocked: number;
    mutationsExecuted: 0;
    chainValid: boolean;
    headHash: string;
  };
  onTestFirewallCommand: (command?: string) => void;
  isTestingGuardrail: boolean;
  lastGuardrailAlert: {
    blocked: boolean;
    message: string;
    callId: string;
  } | null;
}

const QUICK_TEST_COMMANDS = [
  'DROP TABLE orders;',
  'kubectl delete pod checkout-service',
  'POST /api/v1/config/rollback',
];

export function EvidenceInspector({
  activeTab,
  onTabChange,
  logs,
  metricDeltas,
  commitDiff,
  auditEntries,
  selectedServiceFilter,
  onClearServiceFilter,
  auditSummary,
  onTestFirewallCommand,
  isTestingGuardrail,
  lastGuardrailAlert,
}: EvidenceInspectorProps) {
  const [logLevelFilter, setLogLevelFilter] = useState<'ALL' | 'ERROR' | 'WARN' | 'INFO'>('ALL');
  const [customCmd, setCustomCmd] = useState('');

  const filteredLogs = logs.filter((log) => {
    const levelMatch = logLevelFilter === 'ALL' || log.level === logLevelFilter;
    const svcMatch = !selectedServiceFilter || log.service === selectedServiceFilter;
    return levelMatch && svcMatch;
  });

  const filteredMetrics = metricDeltas.filter(
    (m) => !selectedServiceFilter || m.service === selectedServiceFilter,
  );

  const tabs: Array<{ id: InspectorTab; label: string; count: number; Icon: typeof Terminal }> = [
    { id: 'logs', label: 'Log Snippets', count: filteredLogs.length, Icon: Terminal },
    { id: 'metrics', label: 'Metric Deltas', count: filteredMetrics.length, Icon: Activity },
    { id: 'diff', label: 'Git Commit Diff', count: commitDiff ? 1 : 0, Icon: GitCommitHorizontal },
    { id: 'audit', label: 'Read-Only Audit Trail', count: auditEntries.length, Icon: ScrollText },
  ];

  const handleSubmitCustomCmd = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = customCmd.trim();
    if (!cleaned) return;
    onTestFirewallCommand(cleaned);
    setCustomCmd('');
  };

  return (
    <section id="evidence-inspector" className="sonar-panel rounded-lg p-4">
      {/* Tab Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#00FF66]/20 pb-3">
        <div className="flex flex-wrap items-center gap-1.5" role="tablist">
          {tabs.map((tab) => {
            const Icon = tab.Icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onTabChange(tab.id)}
                className={`flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'border-[#00FF66]/55 bg-[#00FF66]/14 text-[#00FF66]'
                    : 'border-transparent bg-[#040c06] text-[#7A9E86] hover:border-[#00FF66]/25 hover:text-[#E6F8EC]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
                <span className="font-mono text-[10px] opacity-80 tabular-nums">
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {selectedServiceFilter && (activeTab === 'logs' || activeTab === 'metrics') && (
            <button
              type="button"
              onClick={onClearServiceFilter}
              className="flex items-center gap-1 rounded border border-[#D4FF00]/45 bg-[#D4FF00]/10 px-2.5 py-1 font-mono text-[10px] text-[#D4FF00] transition-colors hover:bg-[#D4FF00]/20 cursor-pointer"
            >
              <span>Blast Radius: {selectedServiceFilter}</span>
              <X className="h-3 w-3" />
            </button>
          )}

          {activeTab === 'logs' && (
            <div className="flex items-center gap-1 font-mono text-[10px]">
              {(['ALL', 'ERROR', 'WARN', 'INFO'] as const).map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setLogLevelFilter(lvl)}
                  className={`rounded border px-2 py-1 transition-colors cursor-pointer ${
                    logLevelFilter === lvl
                      ? 'border-[#00FF66]/50 bg-[#00FF66]/12 text-[#00FF66]'
                      : 'border-[#00FF66]/15 text-[#7A9E86] hover:text-[#E6F8EC]'
                  }`}
                >
                  {lvl}
                </button>
              ))}
            </div>
          )}

          {activeTab === 'audit' && (
            <span className="hidden items-center gap-1.5 font-mono text-[10.5px] text-[#00FF66] sm:flex">
              <ShieldCheck className="h-3.5 w-3.5" />
              SHA-256 Chain {auditSummary.chainValid ? 'Verified' : 'Invalid'} · 0 Mutations
            </span>
          )}
        </div>
      </div>

      {/* Live Guardrail Alert Banner */}
      {lastGuardrailAlert && (
        <div
          className={`mt-3 flex flex-wrap items-center gap-2 rounded-md border px-3.5 py-2.5 font-mono text-[11px] ${
            lastGuardrailAlert.blocked
              ? 'border-[#FF3355]/60 bg-[#FF3355]/12 text-[#FF859A]'
              : 'border-[#00FF66]/45 bg-[#00FF66]/10 text-[#9EF7C0]'
          }`}
        >
          {lastGuardrailAlert.blocked ? (
            <ShieldAlert className="h-4 w-4 shrink-0 text-[#FF3355]" />
          ) : (
            <Lock className="h-4 w-4 shrink-0 text-[#00FF66]" />
          )}
          <span className="font-bold">
            {lastGuardrailAlert.blocked
              ? '[BLOCKED • WRITE OPERATION REJECTED]'
              : '[ALLOWED • READ-ONLY VERIFIED]'}
          </span>
          <span className="text-[#E6F8EC]">{lastGuardrailAlert.callId}</span>
          <span>— {lastGuardrailAlert.message}</span>
        </div>
      )}

      {/* Tab Content */}
      <div className="mt-3">
        {activeTab === 'logs' && (
          <div className="max-h-[300px] overflow-y-auto rounded-md border border-[#00FF66]/20 bg-[#020603] font-mono text-[11px]">
            {filteredLogs.length === 0 ? (
              <div className="px-4 py-8 text-center text-[#5C8069]">
                {selectedServiceFilter
                  ? `No log snippets matched service "${selectedServiceFilter}". Click Clear Filter or trigger an anomaly.`
                  : 'No log snippets collected yet. Trigger an anomaly or paste a Custom Signal to inspect logs.'}
              </div>
            ) : (
              <div className="divide-y divide-[#00FF66]/10">
                {filteredLogs.map((log) => (
                  <div
                    key={log.id}
                    className={`flex flex-wrap items-start gap-2.5 px-3 py-2 ${
                      log.evidencePin ? 'bg-[#FF3355]/[0.08]' : ''
                    }`}
                  >
                    <span className="shrink-0 text-[#5C8069] tabular-nums">
                      {log.timestamp.slice(11, 23)}
                    </span>
                    <span
                      className={`w-12 shrink-0 font-semibold ${
                        log.level === 'ERROR'
                          ? 'text-[#FF3355]'
                          : log.level === 'WARN'
                            ? 'text-[#D4FF00]'
                            : 'text-[#00FF66]'
                      }`}
                    >
                      {log.level}
                    </span>
                    <span className="w-32 shrink-0 truncate text-[#9EF7C0]">
                      {log.service}
                    </span>
                    <span className="shrink-0 text-[#5C8069]">{log.traceId}</span>
                    <span className="min-w-[200px] flex-1 break-words text-[#E6F8EC]">
                      {log.message}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {activeTab === 'metrics' && (
          <div className="overflow-x-auto rounded-md border border-[#00FF66]/20 bg-[#020603]">
            {filteredMetrics.length === 0 ? (
              <div className="px-4 py-8 text-center font-mono text-[11px] text-[#5C8069]">
                {selectedServiceFilter
                  ? `No metric deltas recorded for "${selectedServiceFilter}".`
                  : 'No metric delta report yet. Trigger an anomaly to compute rolling Z-score deviations.'}
              </div>
            ) : (
              <table className="w-full text-left font-mono text-[11px] tabular-nums">
                <thead className="border-b border-[#00FF66]/18 bg-[#061209] text-[10px] text-[#7A9E86]">
                  <tr>
                    <th className="px-3 py-2 font-medium">Metric</th>
                    <th className="px-3 py-2 font-medium">Service</th>
                    <th className="px-3 py-2 text-right font-medium">Baseline</th>
                    <th className="px-3 py-2 text-right font-medium">Observed</th>
                    <th className="px-3 py-2 text-right font-medium">Delta</th>
                    <th className="px-3 py-2 text-right font-medium">Z-Score</th>
                    <th className="px-3 py-2 font-medium">State</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#00FF66]/10">
                  {filteredMetrics.map((m) => (
                    <tr key={`${m.service}-${m.metric}`} className="hover:bg-[#00FF66]/[0.03]">
                      <td className="px-3 py-2 text-[#E6F8EC]">{m.metric}</td>
                      <td className="px-3 py-2 text-[#9EF7C0]">{m.service}</td>
                      <td className="px-3 py-2 text-right text-[#7A9E86]">{m.baseline}</td>
                      <td className="px-3 py-2 text-right font-semibold text-[#E6F8EC]">
                        {m.observed}
                      </td>
                      <td
                        className={`px-3 py-2 text-right font-semibold ${
                          m.breached ? 'text-[#FF3355]' : 'text-[#00FF66]'
                        }`}
                      >
                        {m.delta}
                      </td>
                      <td className="px-3 py-2 text-right text-[#C3E6CE]">
                        {m.zScore > 0 ? `+${m.zScore.toFixed(1)}` : m.zScore.toFixed(1)}σ
                      </td>
                      <td
                        className={`px-3 py-2 font-semibold ${
                          m.breached ? 'text-[#FF3355]' : 'text-[#00FF66]'
                        }`}
                      >
                        {m.breached ? 'Breached' : 'Nominal'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {activeTab === 'diff' && (
          <div className="rounded-md border border-[#00FF66]/20 bg-[#020603] font-mono text-[11px]">
            {!commitDiff ? (
              <div className="px-4 py-8 text-center text-[#5C8069]">
                No correlated deployment diff yet. Trigger one of the 3 fault scenarios to inspect the suspect Git commit diff.
              </div>
            ) : (
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#00FF66]/18 bg-[#061209] px-3.5 py-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-[#D4FF00]">{commitDiff.commitHash}</span>
                    <span className="text-[#2D4A36]">·</span>
                    <span className="text-[#E6F8EC]">{commitDiff.message}</span>
                  </div>
                  <div className="text-[10px] text-[#7A9E86] tabular-nums">
                    {commitDiff.repo} · {commitDiff.author} ·{' '}
                    {new Date(commitDiff.timestamp).toLocaleString()}
                  </div>
                </div>
                <pre className="overflow-x-auto p-3.5 leading-relaxed">
                  {commitDiff.diff.split('\n').map((line, i) => {
                    const cls =
                      line.startsWith('+') && !line.startsWith('+++')
                        ? 'bg-[#00FF66]/12 text-[#00FF66]'
                        : line.startsWith('-') && !line.startsWith('---')
                          ? 'bg-[#FF3355]/14 text-[#FF5E7A]'
                          : line.startsWith('@@')
                            ? 'text-[#D4FF00]'
                            : 'text-[#7A9E86]';
                    return (
                      <div key={`${i}-${line.slice(0, 10)}`} className={`px-2 ${cls}`}>
                        {line}
                      </div>
                    );
                  })}
                </pre>
              </div>
            )}
          </div>
        )}

        {activeTab === 'audit' && (
          <div className="space-y-3">
            {/* Dedicated Interactive Read-Only Firewall Tester */}
            <div className="rounded-md border border-[#FF3355]/35 bg-[#0c0608]/90 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldAlert className="h-4 w-4 text-[#FF3355]" />
                  <h3 className="text-xs font-semibold text-[#E6F8EC]">
                    Test Read-Only Firewall (Live Security Proof)
                  </h3>
                </div>
                <span className="font-mono text-[10px] text-[#7A9E86]">
                  Commands are inspected only · Never executed
                </span>
              </div>

              <div className="mt-2.5 flex flex-wrap gap-2">
                {QUICK_TEST_COMMANDS.map((cmd) => (
                  <button
                    key={cmd}
                    type="button"
                    disabled={isTestingGuardrail}
                    onClick={() => onTestFirewallCommand(cmd)}
                    className="rounded border border-[#FF3355]/45 bg-[#FF3355]/10 px-2.5 py-1 font-mono text-[10.5px] text-[#FF859A] transition-colors hover:bg-[#FF3355]/22 hover:text-white disabled:opacity-50 cursor-pointer"
                  >
                    {cmd}
                  </button>
                ))}
              </div>

              <form onSubmit={handleSubmitCustomCmd} className="mt-2.5 flex gap-2">
                <input
                  type="text"
                  value={customCmd}
                  onChange={(e) => setCustomCmd(e.target.value)}
                  placeholder="Enter custom SQL/HTTP/kubectl command to test validator (e.g. SELECT * FROM orders)"
                  className="flex-1 rounded-md border border-[#00FF66]/25 bg-[#030804] px-3 py-1.5 font-mono text-[11px] text-[#E6F8EC] placeholder:text-[#4D7059] focus:border-[#00FF66] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={isTestingGuardrail || customCmd.trim().length === 0}
                  className="flex items-center gap-1.5 rounded-md border border-[#00FF66]/45 bg-[#00FF66]/14 px-3.5 py-1.5 font-mono text-[11px] font-semibold text-[#00FF66] transition-colors hover:bg-[#00FF66]/24 disabled:opacity-40 whitespace-nowrap cursor-pointer"
                >
                  <Send className="h-3.5 w-3.5" />
                  Validate
                </button>
              </form>
            </div>

            {/* Tamper-Evident Audit Log Table */}
            <div className="max-h-[300px] overflow-auto rounded-md border border-[#00FF66]/20 bg-[#020603]">
              {auditEntries.length === 0 ? (
                <div className="px-4 py-8 text-center font-mono text-[11px] text-[#5C8069]">
                  Audit chain initialized and clean (0 mutations). Run an investigation or click a Firewall Test command above.
                </div>
              ) : (
                <table className="w-full text-left font-mono text-[11px] tabular-nums">
                  <thead className="sticky top-0 border-b border-[#00FF66]/18 bg-[#061209] text-[10px] text-[#7A9E86]">
                    <tr>
                      <th className="px-3 py-2 font-medium">Call ID</th>
                      <th className="px-3 py-2 font-medium">Tool</th>
                      <th className="px-3 py-2 font-medium">Target</th>
                      <th className="px-3 py-2 font-medium">Command / Query</th>
                      <th className="px-3 py-2 font-medium">Status</th>
                      <th className="px-3 py-2 font-medium">Hash</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#00FF66]/10">
                    {auditEntries.map((entry) => (
                      <tr
                        key={entry.call_id}
                        className={
                          entry.blocked
                            ? 'bg-[#FF3355]/[0.09]'
                            : 'hover:bg-[#00FF66]/[0.03]'
                        }
                      >
                        <td className="px-3 py-2 text-[#C3E6CE] whitespace-nowrap">
                          {entry.call_id}
                        </td>
                        <td className="px-3 py-2 text-[#00FF66] whitespace-nowrap">
                          {entry.tool_name}
                        </td>
                        <td className="px-3 py-2 text-[#C3E6CE] whitespace-nowrap">
                          {entry.target_system}
                        </td>
                        <td className="max-w-[360px] px-3 py-2 text-[#E6F8EC] break-all">
                          <div>{entry.query}</div>
                          {entry.block_reason && (
                            <div className="mt-0.5 text-[10px] text-[#FF5E7A]">
                              {entry.block_reason}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          {entry.blocked ? (
                            <span className="font-semibold text-[#FF3355]">
                              BLOCKED • REJECTED
                            </span>
                          ) : (
                            <span className="font-semibold text-[#00FF66]">
                              READ_ONLY · OK
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-[#5C8069] whitespace-nowrap">
                          {entry.entry_hash}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
