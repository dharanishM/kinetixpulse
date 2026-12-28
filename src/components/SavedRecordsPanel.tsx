import {
  Activity,
  BarChart3,
  Check,
  Database,
  Download,
  FileInput,
  FileJson,
  FolderOpen,
  Loader2,
  Lock,
  Pencil,
  Save,
  ScrollText,
  Search,
  Shield,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { RCADossier, ServiceId } from '../../shared/types.ts';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  type PersistedActivityLog,
  type PersistedAdminGrant,
  type PersistedAuditEntry,
  type PersistedCustomSignal,
  type PersistedIncidentRecord,
  type PersistedUserProfile,
} from '../lib/firebase.ts';
import {
  exportAnalyticsMarkdown,
  exportAuditCsv,
  exportIncidentsCsv,
  exportJsonReport,
  exportSignalsCsv,
} from '../lib/reportExport.ts';

type VaultTab = 'analytics' | 'incidents' | 'signals' | 'audit' | 'users';

interface SavedRecordsPanelProps {
  currentUserId: string | null;
  isAuthenticated: boolean;
  isAdmin: boolean;
  emailVerified: boolean;
  isLoading: boolean;
  isSavingCurrent: boolean;
  currentDossier: RCADossier | null;
  savedIncidents: PersistedIncidentRecord[];
  savedSignals: PersistedCustomSignal[];
  savedAuditLogs: PersistedAuditEntry[];
  activityLogs: PersistedActivityLog[];
  allUsers: PersistedUserProfile[];
  adminGrants: PersistedAdminGrant[];
  onOpenAuth: () => void;
  onSaveCurrentDossier: () => Promise<void>;
  onLoadIncident: (record: PersistedIncidentRecord) => void;
  onUpdateIncident: (
    incidentId: string,
    updates: { scenario_title: string; operator_notes: string },
  ) => Promise<void>;
  onDeleteIncident: (incidentId: string) => Promise<void>;
  onLoadSignal: (signal: PersistedCustomSignal) => void;
  onUpdateSignal: (
    signalId: string,
    updates: { service: ServiceId; notes: string; incident_id?: string },
  ) => Promise<void>;
  onDeleteSignal: (signalId: string) => Promise<void>;
  onDeleteAuditEntry: (callId: string) => Promise<void>;
  onGrantAdmin: (targetUid: string) => Promise<void>;
  onRevokeAdmin: (targetUid: string) => Promise<void>;
  onReportExported?: (label: string) => void;
}

const SERVICES: ServiceId[] = [
  'api-gateway',
  'auth-service',
  'checkout-service',
  'payment-worker',
  'postgres-primary',
];

function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function monthKey(date: Date): string {
  return date.toISOString().slice(0, 7);
}

export function SavedRecordsPanel({
  currentUserId,
  isAuthenticated,
  isAdmin,
  emailVerified,
  isLoading,
  isSavingCurrent,
  currentDossier,
  savedIncidents,
  savedSignals,
  savedAuditLogs,
  activityLogs,
  allUsers,
  adminGrants,
  onOpenAuth,
  onSaveCurrentDossier,
  onLoadIncident,
  onUpdateIncident,
  onDeleteIncident,
  onLoadSignal,
  onUpdateSignal,
  onDeleteSignal,
  onDeleteAuditEntry,
  onGrantAdmin,
  onRevokeAdmin,
  onReportExported,
}: SavedRecordsPanelProps) {
  const [tab, setTab] = useState<VaultTab>('incidents');

  // Search & Filter states
  const [searchQuery, setSearchQuery] = useState('');
  const [severityFilter, setSeverityFilter] = useState<'ALL' | 'CRITICAL' | 'HIGH'>('ALL');
  const [approvalFilter, setApprovalFilter] = useState<'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED'>('ALL');
  const [serviceFilter, setServiceFilter] = useState<'ALL' | ServiceId>('ALL');
  const [auditOutcomeFilter, setAuditOutcomeFilter] = useState<'ALL' | 'BLOCKED' | 'READ_ONLY'>('ALL');

  // Inline Edit states
  const [editingIncidentId, setEditingIncidentId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [editingSignalId, setEditingSignalId] = useState<string | null>(null);
  const [editSignalService, setEditSignalService] = useState<ServiceId>('checkout-service');
  const [editSignalNotes, setEditSignalNotes] = useState('');

  const adminUidSet = useMemo(() => new Set(adminGrants.map((g) => g.uid)), [adminGrants]);

  // ---------------------------------------------------------------------------
  // Filtered Records (Real-time search + filtering)
  // ---------------------------------------------------------------------------
  const qLower = searchQuery.trim().toLowerCase();

  const filteredIncidents = useMemo(() => {
    return savedIncidents.filter((rec) => {
      if (severityFilter !== 'ALL' && rec.severity !== severityFilter) return false;
      if (serviceFilter !== 'ALL' && rec.where.service !== serviceFilter) return false;
      if (approvalFilter !== 'ALL') {
        const st = rec.human_approval.status;
        if (approvalFilter === 'APPROVED' && st !== 'APPROVED_FOR_MANUAL_HANDOFF') return false;
        if (approvalFilter === 'REJECTED' && st !== 'REJECTED_REANALYSIS_REQUESTED') return false;
        if (approvalFilter === 'PENDING' && st !== 'STOPPED_AT_HUMAN_APPROVAL_GATE') return false;
      }
      if (qLower) {
        const hay = `${rec.incident_id} ${rec.scenario_title} ${rec.where.service} ${rec.operator_notes} ${rec.what}`.toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      return true;
    });
  }, [savedIncidents, severityFilter, serviceFilter, approvalFilter, qLower]);

  const filteredSignals = useMemo(() => {
    return savedSignals.filter((sig) => {
      if (serviceFilter !== 'ALL' && sig.service !== serviceFilter) return false;
      if (qLower) {
        const hay = `${sig.service} ${sig.payload} ${sig.notes} ${sig.incident_id}`.toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      return true;
    });
  }, [savedSignals, serviceFilter, qLower]);

  const filteredAuditLogs = useMemo(() => {
    return savedAuditLogs.filter((entry) => {
      if (auditOutcomeFilter === 'BLOCKED' && !entry.blocked) return false;
      if (auditOutcomeFilter === 'READ_ONLY' && entry.blocked) return false;
      if (qLower) {
        const hay = `${entry.call_id} ${entry.tool_name} ${entry.target_system} ${entry.query} ${entry.block_reason ?? ''}`.toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      return true;
    });
  }, [savedAuditLogs, auditOutcomeFilter, qLower]);

  const filteredUsers = useMemo(() => {
    return allUsers.filter((u) => {
      if (!qLower) return true;
      return `${u.displayName} ${u.email} ${u.uid} ${u.provider}`.toLowerCase().includes(qLower);
    });
  }, [allUsers, qLower]);

  // ---------------------------------------------------------------------------
  // Live Database Analytics (100% computed from real Firestore records)
  // ---------------------------------------------------------------------------
  const analytics = useMemo(() => {
    const now = new Date();
    const todayStr = dayKey(now);
    const thisMonthStr = monthKey(now);
    const dayMs = 24 * 60 * 60 * 1000;
    const cutoff24h = now.getTime() - dayMs;
    const cutoff30d = now.getTime() - 30 * dayMs;

    const totalUsers = isAdmin ? allUsers.length : isAuthenticated ? 1 : 0;
    const activeUsers24h = isAdmin
      ? allUsers.filter((u) => new Date(u.lastLoginAtIso).getTime() >= cutoff24h).length
      : isAuthenticated
        ? 1
        : 0;
    const newRegistrations30d = isAdmin
      ? allUsers.filter((u) => new Date(u.createdAtIso).getTime() >= cutoff30d).length
      : 0;

    const todayIncidents = savedIncidents.filter((r) => r.createdAtIso.slice(0, 10) === todayStr).length;
    const todaySignals = savedSignals.filter((s) => s.createdAtIso.slice(0, 10) === todayStr).length;
    const todayAudits = savedAuditLogs.filter((a) => a.createdAtIso.slice(0, 10) === todayStr).length;
    const todayEvents = activityLogs.filter((e) => e.createdAtIso.slice(0, 10) === todayStr).length;
    const dailyActivitiesToday = todayEvents || todayIncidents + todaySignals + todayAudits;

    const monthlyIncidents = savedIncidents.filter((r) => r.createdAtIso.slice(0, 7) === thisMonthStr).length;
    const monthlySignals = savedSignals.filter((s) => s.createdAtIso.slice(0, 7) === thisMonthStr).length;
    const monthlyAudits = savedAuditLogs.filter((a) => a.createdAtIso.slice(0, 7) === thisMonthStr).length;
    const blockedFirewallAttempts = savedAuditLogs.filter((a) => a.blocked).length;
    const approvedIncidents = savedIncidents.filter(
      (r) => r.human_approval.status === 'APPROVED_FOR_MANUAL_HANDOFF',
    ).length;

    // Last 7 days bar chart data
    const dailySeries: Array<{ day: string; incidents: number; signals: number; audits: number; events: number }> = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now.getTime() - i * dayMs);
      const key = dayKey(d);
      dailySeries.push({
        day: key.slice(5),
        incidents: savedIncidents.filter((r) => r.createdAtIso.slice(0, 10) === key).length,
        signals: savedSignals.filter((s) => s.createdAtIso.slice(0, 10) === key).length,
        audits: savedAuditLogs.filter((a) => a.createdAtIso.slice(0, 10) === key).length,
        events: activityLogs.filter((e) => e.createdAtIso.slice(0, 10) === key).length,
      });
    }

    // Last 6 months bar chart data
    const monthlySeries: Array<{ month: string; incidents: number; signals: number; audits: number }> = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
      const key = monthKey(d);
      monthlySeries.push({
        month: key,
        incidents: savedIncidents.filter((r) => r.createdAtIso.slice(0, 7) === key).length,
        signals: savedSignals.filter((s) => s.createdAtIso.slice(0, 7) === key).length,
        audits: savedAuditLogs.filter((a) => a.createdAtIso.slice(0, 7) === key).length,
      });
    }

    return {
      totalUsers,
      activeUsers24h,
      newRegistrations30d,
      dailyActivitiesToday,
      monthlyIncidents,
      monthlySignals,
      monthlyAudits,
      blockedFirewallAttempts,
      approvedIncidents,
      dailySeries,
      monthlySeries,
    };
  }, [allUsers, isAdmin, isAuthenticated, savedIncidents, savedSignals, savedAuditLogs, activityLogs]);

  // ---------------------------------------------------------------------------
  // Inline CRUD Handlers
  // ---------------------------------------------------------------------------
  const startEditIncident = (rec: PersistedIncidentRecord) => {
    setEditingIncidentId(rec.incident_id);
    setEditTitle(rec.scenario_title);
    setEditNotes(rec.operator_notes || '');
    setConfirmDeleteId(null);
  };

  const commitEditIncident = async (rec: PersistedIncidentRecord) => {
    if (!editTitle.trim()) return;
    setBusyId(rec.incident_id);
    try {
      await onUpdateIncident(rec.incident_id, {
        scenario_title: editTitle.trim(),
        operator_notes: editNotes.trim(),
      });
      setEditingIncidentId(null);
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmDeleteIncident = async (incidentId: string) => {
    setBusyId(incidentId);
    try {
      await onDeleteIncident(incidentId);
      setConfirmDeleteId(null);
    } finally {
      setBusyId(null);
    }
  };

  const startEditSignal = (sig: PersistedCustomSignal) => {
    setEditingSignalId(sig.id);
    setEditSignalService(sig.service);
    setEditSignalNotes(sig.notes);
    setConfirmDeleteId(null);
  };

  const commitEditSignal = async (sig: PersistedCustomSignal) => {
    setBusyId(sig.id);
    try {
      await onUpdateSignal(sig.id, {
        service: editSignalService,
        notes: editSignalNotes.trim(),
        incident_id: sig.incident_id,
      });
      setEditingSignalId(null);
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmDeleteSignal = async (signalId: string) => {
    setBusyId(signalId);
    try {
      await onDeleteSignal(signalId);
      setConfirmDeleteId(null);
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteAudit = async (callId: string) => {
    setBusyId(callId);
    try {
      await onDeleteAuditEntry(callId);
      setConfirmDeleteId(null);
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleAdmin = async (userRec: PersistedUserProfile, currentlyAdmin: boolean) => {
    setBusyId(userRec.uid);
    try {
      if (currentlyAdmin) {
        await onRevokeAdmin(userRec.uid);
      } else {
        await onGrantAdmin(userRec.uid);
      }
    } finally {
      setBusyId(null);
    }
  };

  const currentIsSaved = Boolean(
    currentDossier && savedIncidents.some((i) => i.incident_id === currentDossier.incident_id),
  );

  const handleExportTabCsv = () => {
    if (tab === 'incidents') {
      exportIncidentsCsv(filteredIncidents);
      onReportExported?.('Incidents CSV report');
    } else if (tab === 'signals') {
      exportSignalsCsv(filteredSignals);
      onReportExported?.('Custom signals CSV report');
    } else if (tab === 'audit') {
      exportAuditCsv(filteredAuditLogs);
      onReportExported?.('Audit log CSV report');
    } else if (tab === 'analytics') {
      exportAnalyticsMarkdown({
        scopeLabel: isAdmin ? 'Workspace Admin (All Users)' : 'Operator (Personal Records)',
        totalUsers: analytics.totalUsers,
        activeUsers24h: analytics.activeUsers24h,
        newRegistrations30d: analytics.newRegistrations30d,
        dailyActivitiesToday: analytics.dailyActivitiesToday,
        monthlyIncidents: analytics.monthlyIncidents,
        monthlySignals: analytics.monthlySignals,
        monthlyAudits: analytics.monthlyAudits,
        blockedFirewallAttempts: analytics.blockedFirewallAttempts,
        approvedIncidents: analytics.approvedIncidents,
        users: isAdmin ? allUsers : undefined,
        recentActivities: activityLogs,
      });
      onReportExported?.('Analytics Markdown report');
    }
  };

  const handleExportTabJson = () => {
    if (tab === 'incidents') {
      exportJsonReport('kinetix-pulse-incidents', filteredIncidents);
      onReportExported?.('Incidents JSON report');
    } else if (tab === 'signals') {
      exportJsonReport('kinetix-pulse-signals', filteredSignals);
      onReportExported?.('Custom signals JSON report');
    } else if (tab === 'audit') {
      exportJsonReport('kinetix-pulse-audit-logs', filteredAuditLogs);
      onReportExported?.('Audit logs JSON report');
    } else if (tab === 'analytics') {
      exportJsonReport('kinetix-pulse-analytics', {
        scope: isAdmin ? 'admin' : 'operator',
        ...analytics,
        recent_activities: activityLogs.slice(0, 50),
      });
      onReportExported?.('Analytics JSON report');
    } else if (tab === 'users') {
      exportJsonReport('kinetix-pulse-users', filteredUsers);
      onReportExported?.('Users JSON report');
    }
  };

  const tabs: Array<{ id: VaultTab; label: string; count?: number; Icon: typeof Database }> = [
    { id: 'analytics', label: 'Live Analytics', Icon: BarChart3 },
    { id: 'incidents', label: 'Saved Incidents', count: savedIncidents.length, Icon: Database },
    { id: 'signals', label: 'Custom Signals', count: savedSignals.length, Icon: FileInput },
    { id: 'audit', label: 'Cloud Audit Log', count: savedAuditLogs.length, Icon: ScrollText },
    ...(isAdmin
      ? [{ id: 'users' as const, label: 'Users & Admin', count: allUsers.length, Icon: Users }]
      : []),
  ];

  return (
    <section id="firestore-vault" className="sonar-panel rounded-lg p-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#00FF66]/20 pb-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded border border-[#00FF66]/40 bg-[#00FF66]/10 text-[#00FF66]">
            <Database className="h-3.5 w-3.5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold tracking-tight text-[#E6F8EC]">
                Cloud Incident Vault (Firestore Real-Time CRUD &amp; Analytics)
              </h2>
              {isAuthenticated && (
                <span
                  className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[9.5px] font-bold ${
                    isAdmin
                      ? 'border-[#D4FF00]/55 bg-[#D4FF00]/12 text-[#D4FF00]'
                      : 'border-[#00FF66]/35 bg-[#00FF66]/10 text-[#00FF66]'
                  }`}
                >
                  <Shield className="h-2.5 w-2.5" />
                  {isAdmin ? 'ADMIN ACCESS' : 'OPERATOR ACCESS'}
                </span>
              )}
            </div>
            <p className="font-mono text-[10.5px] text-[#7A9E86]">
              Real-time Cloud Firestore · Search, filters, reports &amp; role-based access control
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isAuthenticated && currentDossier && emailVerified && (
            <button
              type="button"
              disabled={isSavingCurrent || currentIsSaved}
              onClick={() => void onSaveCurrentDossier()}
              className="flex items-center gap-1.5 rounded-md border border-[#00FF66]/55 bg-[#00FF66]/15 px-3 py-1.5 font-mono text-[11px] font-semibold text-[#00FF66] transition-colors hover:bg-[#00FF66]/25 disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              {isSavingCurrent ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : currentIsSaved ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              {currentIsSaved ? 'Current Dossier Saved' : 'Save Current Dossier'}
            </button>
          )}

          {!isAuthenticated ? (
            <button
              type="button"
              onClick={onOpenAuth}
              className="flex items-center gap-1.5 rounded-md border border-[#00FF66]/55 bg-[#00FF66]/16 px-3.5 py-1.5 font-mono text-[11px] font-semibold text-[#00FF66] hover:bg-[#00FF66]/26 whitespace-nowrap cursor-pointer"
            >
              <Lock className="h-3.5 w-3.5" />
              Sign In to Sync Firestore
            </button>
          ) : !emailVerified ? (
            <button
              type="button"
              onClick={onOpenAuth}
              className="flex items-center gap-1.5 rounded-md border border-[#FFB703]/60 bg-[#FFB703]/15 px-3 py-1.5 font-mono text-[11px] font-semibold text-[#FFB703] hover:bg-[#FFB703]/25 whitespace-nowrap cursor-pointer"
            >
              <Lock className="h-3.5 w-3.5" />
              Verify Email to Write
            </button>
          ) : (
            <span className="flex items-center gap-1.5 font-mono text-[10.5px] text-[#00FF66]">
              <ShieldCheck className="h-3.5 w-3.5" />
              Live Sync Connected
            </span>
          )}
        </div>
      </div>

      {!isAuthenticated ? (
        <div className="mt-4 rounded-md border border-dashed border-[#00FF66]/25 bg-[#020603]/70 px-4 py-8 text-center">
          <p className="text-xs text-[#C3E6CE]">
            Sign in with Google or Email/Password to access live Cloud Firestore analytics,
            search &amp; filter saved investigations, generate CSV/JSON/Markdown reports, and
            manage records permanently.
          </p>
          <button
            type="button"
            onClick={onOpenAuth}
            className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-[#00FF66]/55 bg-[#00FF66]/14 px-4 py-1.5 font-mono text-xs font-semibold text-[#00FF66] hover:bg-[#00FF66]/24 cursor-pointer"
          >
            <Lock className="h-3.5 w-3.5" />
            Sign In / Register
          </button>
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          {/* Tabs + Report Exports */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5" role="tablist">
              {tabs.map(({ id, label, count, Icon }) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={tab === id}
                  onClick={() => {
                    setTab(id);
                    setConfirmDeleteId(null);
                  }}
                  className={`flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    tab === id
                      ? 'border-[#00FF66]/55 bg-[#00FF66]/14 text-[#00FF66]'
                      : 'border-transparent bg-[#040c06] text-[#7A9E86] hover:border-[#00FF66]/25 hover:text-[#E6F8EC]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{label}</span>
                  {typeof count === 'number' && (
                    <span className="font-mono text-[10px] opacity-80 tabular-nums">{count}</span>
                  )}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10.5px]">
              {tab !== 'users' && (
                <button
                  type="button"
                  onClick={handleExportTabCsv}
                  className="flex items-center gap-1 rounded border border-[#00FF66]/35 bg-[#040c06] px-2.5 py-1.5 text-[#00FF66] transition-colors hover:bg-[#00FF66]/14 cursor-pointer"
                >
                  <Download className="h-3 w-3" />
                  {tab === 'analytics' ? 'Report (.md)' : 'Export CSV'}
                </button>
              )}
              <button
                type="button"
                onClick={handleExportTabJson}
                className="flex items-center gap-1 rounded border border-[#D4FF00]/35 bg-[#040c06] px-2.5 py-1.5 text-[#D4FF00] transition-colors hover:bg-[#D4FF00]/14 cursor-pointer"
              >
                <FileJson className="h-3 w-3" />
                Export JSON
              </button>
            </div>
          </div>

          {/* Search & Filters Toolbar (for record tabs) */}
          {tab !== 'analytics' && (
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-[#00FF66]/15 bg-[#030904] p-2.5 font-mono text-[11px]">
              <div className="relative min-w-[200px] flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#5C8069]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={
                    tab === 'incidents'
                      ? 'Search ID, title, service, notes...'
                      : tab === 'signals'
                        ? 'Search payload, service, notes...'
                        : tab === 'audit'
                          ? 'Search call ID, tool, command...'
                          : 'Search name, email, UID...'
                  }
                  className="w-full rounded border border-[#00FF66]/22 bg-[#020603] py-1.5 pl-8 pr-3 text-[#E6F8EC] placeholder:text-[#4D7059] focus:border-[#00FF66] focus:outline-none"
                />
              </div>

              {tab === 'incidents' && (
                <>
                  <select
                    aria-label="Filter by severity"
                    value={severityFilter}
                    onChange={(e) => setSeverityFilter(e.target.value as 'ALL' | 'CRITICAL' | 'HIGH')}
                    className="rounded border border-[#00FF66]/22 bg-[#020603] px-2.5 py-1.5 text-[#E6F8EC] focus:border-[#00FF66] focus:outline-none"
                  >
                    <option value="ALL">Severity: All</option>
                    <option value="CRITICAL">CRITICAL</option>
                    <option value="HIGH">HIGH</option>
                  </select>
                  <select
                    aria-label="Filter by approval status"
                    value={approvalFilter}
                    onChange={(e) =>
                      setApprovalFilter(
                        e.target.value as 'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED',
                      )
                    }
                    className="rounded border border-[#00FF66]/22 bg-[#020603] px-2.5 py-1.5 text-[#E6F8EC] focus:border-[#00FF66] focus:outline-none"
                  >
                    <option value="ALL">Approval: All</option>
                    <option value="PENDING">Pending Gate</option>
                    <option value="APPROVED">Approved</option>
                    <option value="REJECTED">Rejected</option>
                  </select>
                </>
              )}

              {(tab === 'incidents' || tab === 'signals') && (
                <select
                  aria-label="Filter by service"
                  value={serviceFilter}
                  onChange={(e) => setServiceFilter(e.target.value as 'ALL' | ServiceId)}
                  className="rounded border border-[#00FF66]/22 bg-[#020603] px-2.5 py-1.5 text-[#E6F8EC] focus:border-[#00FF66] focus:outline-none"
                >
                  <option value="ALL">Service: All</option>
                  {SERVICES.map((svc) => (
                    <option key={svc} value={svc}>
                      {svc}
                    </option>
                  ))}
                </select>
              )}

              {tab === 'audit' && (
                <select
                  aria-label="Filter by audit outcome"
                  value={auditOutcomeFilter}
                  onChange={(e) =>
                    setAuditOutcomeFilter(e.target.value as 'ALL' | 'BLOCKED' | 'READ_ONLY')
                  }
                  className="rounded border border-[#00FF66]/22 bg-[#020603] px-2.5 py-1.5 text-[#E6F8EC] focus:border-[#00FF66] focus:outline-none"
                >
                  <option value="ALL">Outcome: All</option>
                  <option value="BLOCKED">BLOCKED</option>
                  <option value="READ_ONLY">READ_ONLY</option>
                </select>
              )}

              {(searchQuery ||
                severityFilter !== 'ALL' ||
                approvalFilter !== 'ALL' ||
                serviceFilter !== 'ALL' ||
                auditOutcomeFilter !== 'ALL') && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSeverityFilter('ALL');
                    setApprovalFilter('ALL');
                    setServiceFilter('ALL');
                    setAuditOutcomeFilter('ALL');
                  }}
                  className="rounded border border-[#00FF66]/25 px-2.5 py-1.5 text-[#9FC4AA] hover:text-[#E6F8EC] cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
          )}

          {isLoading ? (
            <div className="flex items-center justify-center gap-2 rounded-md border border-[#00FF66]/15 bg-[#020603] py-8 font-mono text-xs text-[#00FF66]">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading live records from Cloud Firestore...
            </div>
          ) : tab === 'analytics' ? (
            <div className="space-y-4">
              {/* Real KPI Cards */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                {[
                  {
                    label: isAdmin ? 'Total Users' : 'Account Scope',
                    value: analytics.totalUsers,
                    sub: isAdmin ? 'Registered profiles' : 'Personal operator',
                    color: 'text-[#00FF66]',
                  },
                  {
                    label: 'Active Users (24h)',
                    value: analytics.activeUsers24h,
                    sub: 'From lastLoginAt',
                    color: 'text-[#D4FF00]',
                  },
                  {
                    label: 'Registrations (30d)',
                    value: isAdmin ? analytics.newRegistrations30d : '—',
                    sub: isAdmin ? 'New accounts' : 'Admin metric',
                    color: 'text-[#00FF66]',
                  },
                  {
                    label: 'Daily Activities',
                    value: analytics.dailyActivitiesToday,
                    sub: 'Events today (UTC)',
                    color: 'text-[#E6F8EC]',
                  },
                  {
                    label: 'This Month Records',
                    value:
                      analytics.monthlyIncidents +
                      analytics.monthlySignals +
                      analytics.monthlyAudits,
                    sub: `${analytics.monthlyIncidents} inc · ${analytics.monthlySignals} sig · ${analytics.monthlyAudits} aud`,
                    color: 'text-[#FFB703]',
                  },
                ].map((kpi) => (
                  <div
                    key={kpi.label}
                    className="rounded-md border border-[#00FF66]/20 bg-[#020603] p-3"
                  >
                    <div className="font-mono text-[10px] text-[#7A9E86]">{kpi.label}</div>
                    <div className={`mt-1 font-mono text-2xl font-bold tabular-nums ${kpi.color}`}>
                      {kpi.value}
                    </div>
                    <div className="mt-0.5 font-mono text-[9.5px] text-[#5C8069]">{kpi.sub}</div>
                  </div>
                ))}
              </div>

              {/* Real-Time Daily & Monthly Charts */}
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                <div className="rounded-md border border-[#00FF66]/20 bg-[#020603] p-3.5">
                  <div className="mb-2 flex items-center justify-between font-mono text-[11px]">
                    <span className="font-semibold text-[#E6F8EC]">
                      Daily Activity (Last 7 Days)
                    </span>
                    <span className="text-[10px] text-[#7A9E86]">UTC · Live Firestore</span>
                  </div>
                  <div className="h-[190px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={analytics.dailySeries}>
                        <CartesianGrid stroke="#00FF66" strokeOpacity={0.08} vertical={false} />
                        <XAxis
                          dataKey="day"
                          tick={{ fill: '#7A9E86', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                          axisLine={{ stroke: '#00FF66', strokeOpacity: 0.2 }}
                          tickLine={false}
                        />
                        <YAxis
                          allowDecimals={false}
                          tick={{ fill: '#7A9E86', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                          axisLine={false}
                          tickLine={false}
                          width={26}
                        />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#040c06',
                            border: '1px solid rgba(0,255,102,0.35)',
                            borderRadius: 6,
                            fontFamily: 'JetBrains Mono',
                            fontSize: 11,
                          }}
                        />
                        <Bar dataKey="incidents" name="Incidents" fill="#00FF66" radius={[2, 2, 0, 0]} />
                        <Bar dataKey="signals" name="Signals" fill="#D4FF00" radius={[2, 2, 0, 0]} />
                        <Bar dataKey="audits" name="Audit Tests" fill="#FF3355" radius={[2, 2, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="rounded-md border border-[#00FF66]/20 bg-[#020603] p-3.5">
                  <div className="mb-2 flex items-center justify-between font-mono text-[11px]">
                    <span className="font-semibold text-[#E6F8EC]">
                      Monthly Statistics (Last 6 Months)
                    </span>
                    <span className="text-[10px] text-[#00FF66]">
                      {analytics.approvedIncidents} approved · {analytics.blockedFirewallAttempts} blocked
                    </span>
                  </div>
                  <div className="h-[190px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={analytics.monthlySeries}>
                        <CartesianGrid stroke="#00FF66" strokeOpacity={0.08} vertical={false} />
                        <XAxis
                          dataKey="month"
                          tick={{ fill: '#7A9E86', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                          axisLine={{ stroke: '#00FF66', strokeOpacity: 0.2 }}
                          tickLine={false}
                        />
                        <YAxis
                          allowDecimals={false}
                          tick={{ fill: '#7A9E86', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                          axisLine={false}
                          tickLine={false}
                          width={26}
                        />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#040c06',
                            border: '1px solid rgba(0,255,102,0.35)',
                            borderRadius: 6,
                            fontFamily: 'JetBrains Mono',
                            fontSize: 11,
                          }}
                        />
                        <Bar dataKey="incidents" name="Incidents" fill="#00FF66" radius={[2, 2, 0, 0]} />
                        <Bar dataKey="signals" name="Signals" fill="#D4FF00" radius={[2, 2, 0, 0]} />
                        <Bar dataKey="audits" name="Audit Tests" fill="#FFB703" radius={[2, 2, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>

              {/* Live Activity Log Stream */}
              <div className="rounded-md border border-[#00FF66]/20 bg-[#020603] p-3">
                <div className="mb-2 flex items-center gap-1.5 font-mono text-[11px] font-semibold text-[#E6F8EC]">
                  <Activity className="h-3.5 w-3.5 text-[#00FF66]" />
                  Recent Real-Time Activity ({activityLogs.length})
                </div>
                {activityLogs.length === 0 ? (
                  <p className="py-4 text-center font-mono text-[11px] text-[#5C8069]">
                    No recorded activity yet. Sign in, trigger an anomaly, test the firewall, or
                    export a report to populate live database activity.
                  </p>
                ) : (
                  <div className="max-h-[180px] divide-y divide-[#00FF66]/10 overflow-y-auto font-mono text-[10.5px]">
                    {activityLogs.slice(0, 25).map((act) => (
                      <div key={act.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded border border-[#00FF66]/30 bg-[#00FF66]/10 px-1.5 py-0.5 text-[9.5px] font-semibold text-[#00FF66]">
                            {act.action}
                          </span>
                          <span className="text-[#E6F8EC]">{act.summary}</span>
                        </div>
                        <span className="text-[10px] text-[#5C8069] tabular-nums">
                          {new Date(act.createdAtIso).toLocaleString()}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : tab === 'incidents' ? (
            <div className="max-h-[340px] overflow-y-auto rounded-md border border-[#00FF66]/20 bg-[#020603]">
              {filteredIncidents.length === 0 ? (
                <div className="px-4 py-8 text-center font-mono text-[11px] text-[#5C8069]">
                  {savedIncidents.length === 0
                    ? 'No saved incidents yet. Trigger an anomaly or analyze a custom signal—it will be stored automatically in Firestore.'
                    : 'No incidents match your search or filter criteria.'}
                </div>
              ) : (
                <div className="divide-y divide-[#00FF66]/12">
                  {filteredIncidents.map((rec) => {
                    const isEditing = editingIncidentId === rec.incident_id;
                    const isBusy = busyId === rec.incident_id;
                    const isConfirming = confirmDeleteId === rec.incident_id;
                    const approved =
                      rec.human_approval.status === 'APPROVED_FOR_MANUAL_HANDOFF';
                    const rejected =
                      rec.human_approval.status === 'REJECTED_REANALYSIS_REQUESTED';

                    return (
                      <div key={rec.incident_id} className="p-3.5 hover:bg-[#00FF66]/[0.025]">
                        {isEditing ? (
                          <div className="space-y-2">
                            <input
                              type="text"
                              maxLength={200}
                              value={editTitle}
                              onChange={(e) => setEditTitle(e.target.value)}
                              className="w-full rounded border border-[#00FF66]/40 bg-[#030804] px-2.5 py-1.5 font-mono text-xs text-[#E6F8EC] focus:border-[#00FF66] focus:outline-none"
                              placeholder="Incident Title"
                            />
                            <textarea
                              rows={2}
                              maxLength={2000}
                              value={editNotes}
                              onChange={(e) => setEditNotes(e.target.value)}
                              className="w-full rounded border border-[#00FF66]/25 bg-[#030804] px-2.5 py-1.5 font-mono text-[11px] text-[#E6F8EC] focus:border-[#00FF66] focus:outline-none"
                              placeholder="Operator follow-up notes..."
                            />
                            <div className="flex items-center gap-2 font-mono text-[11px]">
                              <button
                                type="button"
                                disabled={isBusy || !editTitle.trim()}
                                onClick={() => void commitEditIncident(rec)}
                                className="flex items-center gap-1 rounded border border-[#00FF66]/55 bg-[#00FF66]/16 px-3 py-1 font-semibold text-[#00FF66] hover:bg-[#00FF66]/25 disabled:opacity-50 cursor-pointer"
                              >
                                {isBusy ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Check className="h-3 w-3" />
                                )}
                                Save Changes
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingIncidentId(null)}
                                className="flex items-center gap-1 rounded border border-[#00FF66]/20 px-2.5 py-1 text-[#8EB098] hover:text-[#E6F8EC] cursor-pointer"
                              >
                                <X className="h-3 w-3" />
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-[200px] flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-2 font-mono text-[10.5px]">
                                <span className="font-bold text-[#00FF66]">{rec.incident_id}</span>
                                <span
                                  className={`rounded border px-1.5 py-0.5 text-[9.5px] font-semibold ${
                                    rec.severity === 'CRITICAL'
                                      ? 'border-[#FF3355]/50 bg-[#FF3355]/12 text-[#FF5E7A]'
                                      : 'border-[#FFB703]/50 bg-[#FFB703]/12 text-[#FFB703]'
                                  }`}
                                >
                                  {rec.severity}
                                </span>
                                <span className="text-[#D4FF00] tabular-nums">
                                  {rec.confidence_score}% conf
                                </span>
                                <span
                                  className={`font-semibold ${
                                    approved
                                      ? 'text-[#00FF66]'
                                      : rejected
                                        ? 'text-[#FF5E7A]'
                                        : 'text-[#FFB703]'
                                  }`}
                                >
                                  {approved
                                    ? 'APPROVED'
                                    : rejected
                                      ? 'REJECTED'
                                      : 'PENDING GATE'}
                                </span>
                              </div>
                              <div className="text-xs font-semibold text-[#E6F8EC]">
                                {rec.scenario_title}
                              </div>
                              <div className="font-mono text-[10.5px] text-[#7A9E86]">
                                Root: <span className="text-[#9EF7C0]">{rec.where.service}</span> ·
                                Saved {new Date(rec.createdAtIso).toLocaleString()}
                              </div>
                              {rec.operator_notes && (
                                <p className="rounded border border-[#00FF66]/15 bg-[#040c06] px-2.5 py-1 font-mono text-[10.5px] text-[#C3E6CE]">
                                  Note: {rec.operator_notes}
                                </p>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10.5px]">
                              <button
                                type="button"
                                onClick={() => onLoadIncident(rec)}
                                className="flex items-center gap-1 rounded border border-[#00FF66]/45 bg-[#00FF66]/12 px-2.5 py-1 font-semibold text-[#00FF66] hover:bg-[#00FF66]/22 cursor-pointer"
                              >
                                <FolderOpen className="h-3 w-3" />
                                Load
                              </button>
                              <button
                                type="button"
                                disabled={!emailVerified}
                                onClick={() => startEditIncident(rec)}
                                className="flex items-center gap-1 rounded border border-[#D4FF00]/35 bg-[#D4FF00]/10 px-2.5 py-1 text-[#D4FF00] hover:bg-[#D4FF00]/20 disabled:opacity-40 cursor-pointer"
                              >
                                <Pencil className="h-3 w-3" />
                                Edit
                              </button>
                              {isConfirming ? (
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleConfirmDeleteIncident(rec.incident_id)}
                                    className="rounded border border-[#FF3355]/70 bg-[#FF3355]/25 px-2.5 py-1 font-bold text-white hover:bg-[#FF3355]/40 cursor-pointer"
                                  >
                                    {isBusy ? 'Deleting...' : 'Confirm'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="rounded border border-[#00FF66]/20 px-2 py-1 text-[#7A9E86] hover:text-[#E6F8EC] cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  disabled={!emailVerified}
                                  onClick={() => setConfirmDeleteId(rec.incident_id)}
                                  className="flex items-center gap-1 rounded border border-[#FF3355]/35 bg-[#FF3355]/10 px-2.5 py-1 text-[#FF859A] hover:bg-[#FF3355]/20 disabled:opacity-40 cursor-pointer"
                                >
                                  <Trash2 className="h-3 w-3" />
                                  Delete
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : tab === 'signals' ? (
            <div className="max-h-[320px] overflow-y-auto rounded-md border border-[#00FF66]/20 bg-[#020603]">
              {filteredSignals.length === 0 ? (
                <div className="px-4 py-8 text-center font-mono text-[11px] text-[#5C8069]">
                  {savedSignals.length === 0
                    ? 'No custom signal submissions saved yet. Use "Custom Signal Input" in the header to submit and persist a raw log or JSON metric spike.'
                    : 'No signals match your search or filter criteria.'}
                </div>
              ) : (
                <div className="divide-y divide-[#00FF66]/12">
                  {filteredSignals.map((sig) => {
                    const isEditing = editingSignalId === sig.id;
                    const isBusy = busyId === sig.id;
                    const isConfirming = confirmDeleteId === sig.id;

                    return (
                      <div key={sig.id} className="p-3.5 hover:bg-[#00FF66]/[0.025]">
                        {isEditing ? (
                          <div className="space-y-2">
                            <select
                              value={editSignalService}
                              onChange={(e) => setEditSignalService(e.target.value as ServiceId)}
                              className="rounded border border-[#00FF66]/35 bg-[#030804] px-2.5 py-1 font-mono text-[11px] text-[#E6F8EC]"
                            >
                              {SERVICES.map((svc) => (
                                <option key={svc} value={svc} className="bg-[#08120B]">
                                  {svc}
                                </option>
                              ))}
                            </select>
                            <textarea
                              rows={2}
                              maxLength={1000}
                              value={editSignalNotes}
                              onChange={(e) => setEditSignalNotes(e.target.value)}
                              placeholder="Notes about this custom signal..."
                              className="w-full rounded border border-[#00FF66]/25 bg-[#030804] px-2.5 py-1.5 font-mono text-[11px] text-[#E6F8EC] focus:border-[#00FF66] focus:outline-none"
                            />
                            <div className="flex items-center gap-2 font-mono text-[11px]">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void commitEditSignal(sig)}
                                className="flex items-center gap-1 rounded border border-[#00FF66]/55 bg-[#00FF66]/16 px-3 py-1 font-semibold text-[#00FF66] cursor-pointer"
                              >
                                {isBusy ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Check className="h-3 w-3" />
                                )}
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingSignalId(null)}
                                className="rounded border border-[#00FF66]/20 px-2.5 py-1 text-[#8EB098] cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-[200px] flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-2 font-mono text-[10.5px]">
                                <span className="font-bold text-[#D4FF00]">{sig.service}</span>
                                {sig.incident_id && (
                                  <span className="text-[#00FF66]">→ {sig.incident_id}</span>
                                )}
                                <span className="text-[#5C8069]">
                                  {new Date(sig.createdAtIso).toLocaleString()}
                                </span>
                              </div>
                              <pre className="max-h-20 overflow-hidden truncate rounded border border-[#00FF66]/12 bg-[#040c06] px-2.5 py-1.5 font-mono text-[10px] text-[#9EF7C0]">
                                {sig.payload}
                              </pre>
                              {sig.notes && (
                                <p className="font-mono text-[10.5px] text-[#C3E6CE]">
                                  Note: {sig.notes}
                                </p>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10.5px]">
                              <button
                                type="button"
                                onClick={() => onLoadSignal(sig)}
                                className="flex items-center gap-1 rounded border border-[#00FF66]/45 bg-[#00FF66]/12 px-2.5 py-1 text-[#00FF66] hover:bg-[#00FF66]/22 cursor-pointer"
                              >
                                Re-Run
                              </button>
                              <button
                                type="button"
                                disabled={!emailVerified}
                                onClick={() => startEditSignal(sig)}
                                className="flex items-center gap-1 rounded border border-[#D4FF00]/35 bg-[#D4FF00]/10 px-2.5 py-1 text-[#D4FF00] disabled:opacity-40 cursor-pointer"
                              >
                                <Pencil className="h-3 w-3" />
                                Edit
                              </button>
                              {isConfirming ? (
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleConfirmDeleteSignal(sig.id)}
                                    className="rounded border border-[#FF3355]/70 bg-[#FF3355]/25 px-2.5 py-1 font-bold text-white cursor-pointer"
                                  >
                                    {isBusy ? 'Deleting...' : 'Confirm'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="rounded border border-[#00FF66]/20 px-2 py-1 text-[#7A9E86] cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  disabled={!emailVerified}
                                  onClick={() => setConfirmDeleteId(sig.id)}
                                  className="flex items-center gap-1 rounded border border-[#FF3355]/35 bg-[#FF3355]/10 px-2.5 py-1 text-[#FF859A] disabled:opacity-40 cursor-pointer"
                                >
                                  <Trash2 className="h-3 w-3" />
                                  Delete
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : tab === 'audit' ? (
            <div className="max-h-[300px] overflow-auto rounded-md border border-[#00FF66]/20 bg-[#020603]">
              {filteredAuditLogs.length === 0 ? (
                <div className="px-4 py-8 text-center font-mono text-[11px] text-[#5C8069]">
                  {savedAuditLogs.length === 0
                    ? 'No cloud audit records yet. Run a Read-Only Firewall test or approve an incident to store tamper-evident records in Firestore.'
                    : 'No audit entries match your search or filter criteria.'}
                </div>
              ) : (
                <table className="w-full text-left font-mono text-[10.5px] tabular-nums">
                  <thead className="sticky top-0 border-b border-[#00FF66]/18 bg-[#061209] text-[10px] text-[#7A9E86]">
                    <tr>
                      <th className="px-3 py-2 font-medium">Call ID</th>
                      <th className="px-3 py-2 font-medium">Tool</th>
                      <th className="px-3 py-2 font-medium">Command</th>
                      <th className="px-3 py-2 font-medium">Outcome</th>
                      <th className="px-3 py-2 text-right font-medium">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#00FF66]/10">
                    {filteredAuditLogs.map((entry) => {
                      const isConfirming = confirmDeleteId === entry.call_id;
                      const isBusy = busyId === entry.call_id;
                      return (
                        <tr key={entry.call_id} className="hover:bg-[#00FF66]/[0.03]">
                          <td className="px-3 py-2 text-[#C3E6CE] whitespace-nowrap">
                            {entry.call_id}
                          </td>
                          <td className="px-3 py-2 text-[#00FF66] whitespace-nowrap">
                            {entry.tool_name}
                          </td>
                          <td className="max-w-[300px] truncate px-3 py-2 text-[#E6F8EC]">
                            {entry.query}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            <span
                              className={
                                entry.blocked ? 'font-bold text-[#FF3355]' : 'text-[#00FF66]'
                              }
                            >
                              {entry.blocked ? 'BLOCKED' : 'READ_ONLY'}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-right whitespace-nowrap">
                            {isConfirming ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleDeleteAudit(entry.call_id)}
                                  className="rounded border border-[#FF3355]/70 bg-[#FF3355]/25 px-2 py-0.5 font-bold text-white cursor-pointer"
                                >
                                  Confirm
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="rounded border border-[#00FF66]/20 px-1.5 py-0.5 text-[#7A9E86] cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                disabled={!emailVerified}
                                onClick={() => setConfirmDeleteId(entry.call_id)}
                                className="inline-flex items-center gap-1 rounded border border-[#FF3355]/30 bg-[#FF3355]/10 px-2 py-0.5 text-[#FF859A] hover:bg-[#FF3355]/20 disabled:opacity-40 cursor-pointer"
                              >
                                <Trash2 className="h-3 w-3" />
                                Delete
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          ) : (
            /* Admin Users & RBAC Directory Tab */
            <div className="max-h-[340px] overflow-auto rounded-md border border-[#00FF66]/20 bg-[#020603]">
              {filteredUsers.length === 0 ? (
                <div className="px-4 py-8 text-center font-mono text-[11px] text-[#5C8069]">
                  No registered users found matching your query.
                </div>
              ) : (
                <table className="w-full text-left font-mono text-[10.5px] tabular-nums">
                  <thead className="sticky top-0 border-b border-[#00FF66]/18 bg-[#061209] text-[10px] text-[#7A9E86]">
                    <tr>
                      <th className="px-3 py-2 font-medium">User</th>
                      <th className="px-3 py-2 font-medium">Provider</th>
                      <th className="px-3 py-2 font-medium">Registered</th>
                      <th className="px-3 py-2 font-medium">Last Login</th>
                      <th className="px-3 py-2 font-medium">Role</th>
                      <th className="px-3 py-2 text-right font-medium">Admin Access</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#00FF66]/10">
                    {filteredUsers.map((u) => {
                      const isBootstrapped = u.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL;
                      const isGrantedAdmin = isBootstrapped || adminUidSet.has(u.uid);
                      const isSelf = u.uid === currentUserId;
                      const isBusy = busyId === u.uid;
                      return (
                        <tr key={u.uid} className="hover:bg-[#00FF66]/[0.03]">
                          <td className="px-3 py-2">
                            <div className="font-semibold text-[#E6F8EC]">{u.displayName}</div>
                            <div className="text-[10px] text-[#7A9E86]">{u.email}</div>
                          </td>
                          <td className="px-3 py-2 text-[#9EF7C0] whitespace-nowrap">{u.provider}</td>
                          <td className="px-3 py-2 text-[#7A9E86] whitespace-nowrap">
                            {new Date(u.createdAtIso).toLocaleDateString()}
                          </td>
                          <td className="px-3 py-2 text-[#C3E6CE] whitespace-nowrap">
                            {new Date(u.lastLoginAtIso).toLocaleString()}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            <span
                              className={`rounded border px-1.5 py-0.5 text-[9.5px] font-bold ${
                                isGrantedAdmin
                                  ? 'border-[#D4FF00]/50 bg-[#D4FF00]/12 text-[#D4FF00]'
                                  : 'border-[#00FF66]/30 bg-[#00FF66]/10 text-[#00FF66]'
                              }`}
                            >
                              {isBootstrapped ? 'ROOT ADMIN' : isGrantedAdmin ? 'ADMIN' : 'OPERATOR'}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-right whitespace-nowrap">
                            {isBootstrapped || isSelf ? (
                              <span className="text-[10px] text-[#5C8069]">Protected</span>
                            ) : (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleToggleAdmin(u, isGrantedAdmin)}
                                className={`rounded border px-2.5 py-0.5 text-[10px] font-semibold cursor-pointer disabled:opacity-50 ${
                                  isGrantedAdmin
                                    ? 'border-[#FF3355]/45 bg-[#FF3355]/10 text-[#FF859A] hover:bg-[#FF3355]/20'
                                    : 'border-[#D4FF00]/45 bg-[#D4FF00]/10 text-[#D4FF00] hover:bg-[#D4FF00]/20'
                                }`}
                              >
                                {isBusy
                                  ? 'Saving...'
                                  : isGrantedAdmin
                                    ? 'Revoke Admin'
                                    : 'Grant Admin'}
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
