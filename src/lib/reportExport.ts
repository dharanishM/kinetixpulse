import type {
  PersistedActivityLog,
  PersistedAuditEntry,
  PersistedCustomSignal,
  PersistedIncidentRecord,
  PersistedUserProfile,
} from './firebase.ts';

function escapeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function triggerDownload(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function exportIncidentsCsv(records: PersistedIncidentRecord[]): void {
  const header = [
    'incident_id',
    'scenario_title',
    'severity',
    'root_service',
    'confidence_score',
    'approval_status',
    'approver_name',
    'operator_notes',
    'created_at',
    'updated_at',
  ];
  const rows = records.map((r) => [
    r.incident_id,
    r.scenario_title,
    r.severity,
    r.where.service,
    r.confidence_score,
    r.human_approval.status,
    r.human_approval.approver_name ?? '',
    r.operator_notes,
    r.createdAtIso,
    r.updatedAtIso,
  ]);
  const csv = [header, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\n');
  triggerDownload(csv, `kinetix-pulse-incidents-report-${Date.now()}.csv`, 'text/csv;charset=utf-8');
}

export function exportAuditCsv(entries: PersistedAuditEntry[]): void {
  const header = [
    'call_id',
    'tool_name',
    'target_system',
    'method',
    'mode',
    'blocked',
    'query',
    'block_reason',
    'entry_hash',
    'timestamp',
  ];
  const rows = entries.map((e) => [
    e.call_id,
    e.tool_name,
    e.target_system,
    e.method,
    e.mode,
    e.blocked,
    e.query,
    e.block_reason ?? '',
    e.entry_hash,
    e.timestamp,
  ]);
  const csv = [header, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\n');
  triggerDownload(csv, `kinetix-pulse-audit-report-${Date.now()}.csv`, 'text/csv;charset=utf-8');
}

export function exportSignalsCsv(signals: PersistedCustomSignal[]): void {
  const header = ['id', 'service', 'incident_id', 'notes', 'payload', 'created_at', 'updated_at'];
  const rows = signals.map((s) => [
    s.id,
    s.service,
    s.incident_id,
    s.notes,
    s.payload.slice(0, 2000),
    s.createdAtIso,
    s.updatedAtIso,
  ]);
  const csv = [header, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\n');
  triggerDownload(csv, `kinetix-pulse-signals-report-${Date.now()}.csv`, 'text/csv;charset=utf-8');
}

export function exportJsonReport(filenamePrefix: string, data: unknown): void {
  triggerDownload(
    JSON.stringify(
      {
        exported_at: new Date().toISOString(),
        source: 'Cloud Firestore',
        records: data,
      },
      null,
      2,
    ),
    `${filenamePrefix}-${Date.now()}.json`,
    'application/json;charset=utf-8',
  );
}

export function exportAnalyticsMarkdown(summary: {
  scopeLabel: string;
  totalUsers: number;
  activeUsers24h: number;
  newRegistrations30d: number;
  dailyActivitiesToday: number;
  monthlyIncidents: number;
  monthlySignals: number;
  monthlyAudits: number;
  blockedFirewallAttempts: number;
  approvedIncidents: number;
  users?: PersistedUserProfile[];
  recentActivities: PersistedActivityLog[];
}): void {
  const lines = [
    `# Kinetix Pulse — Live Firestore Analytics Report`,
    ``,
    `- **Generated:** ${new Date().toISOString()}`,
    `- **Access Scope:** ${summary.scopeLabel}`,
    ``,
    `## Key Database Metrics`,
    `| Metric | Value |`,
    `| --- | --- |`,
    `| Total Users | ${summary.totalUsers} |`,
    `| Active Users (24h) | ${summary.activeUsers24h} |`,
    `| Registrations (30d) | ${summary.newRegistrations30d} |`,
    `| Daily Activities (Today) | ${summary.dailyActivitiesToday} |`,
    `| Incidents (This Month) | ${summary.monthlyIncidents} |`,
    `| Custom Signals (This Month) | ${summary.monthlySignals} |`,
    `| Cloud Audit Entries (This Month) | ${summary.monthlyAudits} |`,
    `| Firewall Blocked Attempts | ${summary.blockedFirewallAttempts} |`,
    `| Approved Hand-offs | ${summary.approvedIncidents} |`,
    ``,
    `## Recent Activity Log (${Math.min(15, summary.recentActivities.length)} latest)`,
    ...summary.recentActivities
      .slice(0, 15)
      .map((a) => `- \`${a.createdAtIso}\` **${a.action}** — ${a.summary}`),
  ];

  triggerDownload(
    lines.join('\n'),
    `kinetix-pulse-analytics-report-${Date.now()}.md`,
    'text/markdown;charset=utf-8',
  );
}
