export type ServiceId =
  | 'api-gateway'
  | 'auth-service'
  | 'checkout-service'
  | 'payment-worker'
  | 'postgres-primary';

export type ScenarioId =
  | 'cache-eviction'
  | 'unindexed-query'
  | 'payment-timeout'
  | 'upstream-rate-limit'
  | 'ambiguous-signal'
  | 'healthy-baseline';

export type HealthState = 'healthy' | 'investigating' | 'degraded' | 'critical';

export type AgentRole = 'OBSERVER' | 'INVESTIGATOR' | 'DIAGNOSTICIAN';

export interface TelemetryPoint {
  ts: string;
  label: string;
  p99LatencyMs: number;
  errorRatePct: number;
  dbPoolPct: number;
  cpuPct: number;
  rps: number;
  anomaly: boolean;
}

export interface ServiceNode {
  id: ServiceId;
  name: string;
  role: string;
  pod: string;
  region: string;
  health: HealthState;
  p99LatencyMs: number;
  errorRatePct: number;
  cpuPct: number;
  memPct: number;
  dbPoolPct: number;
  rps: number;
  x: number;
  y: number;
}

export interface ServiceEdge {
  id: string;
  from: ServiceId;
  to: ServiceId;
  protocol: string;
  avgMs: number;
  state: HealthState;
  activeHop: boolean;
}

export interface AuditEntry {
  call_id: string;
  tool_name: string;
  target_system: string;
  query: string;
  method: 'GET' | 'SELECT' | 'POST' | 'PUT' | 'DELETE' | 'PATCH' | 'DDL' | 'EXEC';
  mode: 'READ_ONLY';
  timestamp: string;
  duration_ms: number;
  verified: boolean;
  blocked: boolean;
  block_reason?: string;
  prev_hash: string;
  entry_hash: string;
}

export interface LogSnippet {
  id: string;
  timestamp: string;
  service: ServiceId;
  level: 'INFO' | 'WARN' | 'ERROR';
  traceId: string;
  pod: string;
  message: string;
  evidencePin?: boolean;
}

export interface MetricDelta {
  metric: string;
  service: ServiceId;
  baseline: string;
  observed: string;
  delta: string;
  zScore: number;
  unit: string;
  breached: boolean;
}

export interface CommitDiff {
  commitHash: string;
  author: string;
  timestamp: string;
  service: ServiceId;
  repo: string;
  message: string;
  filesChanged: number;
  diff: string;
  correlated: boolean;
}

export interface TraceSpan {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  service: ServiceId;
  operation: string;
  durationMs: number;
  status: 'OK' | 'ERROR' | 'TIMEOUT';
  offsetMs: number;
  detail?: string;
}

export interface AnomalyDetection {
  detected: boolean;
  severity: 'NOMINAL' | 'WARNING' | 'CRITICAL';
  triggeredAt: string;
  breachedMetrics: Array<{
    metric: string;
    service: ServiceId;
    value: number;
    baselineMean: number;
    baselineStd: number;
    zScore: number;
    threshold: number;
    unit: string;
  }>;
  summary: string;
}

export interface ReasoningStep {
  id: string;
  index: number;
  agent: AgentRole;
  phase: 'OBSERVE' | 'HYPOTHESIZE' | 'QUERY' | 'ELIMINATE' | 'CORRELATE' | 'SYNTHESIZE';
  title: string;
  detail: string;
  serviceFocus?: ServiceId;
  hopFrom?: ServiceId;
  hopTo?: ServiceId;
  toolName?: string;
  callId?: string;
  outcome: 'alert' | 'clue' | 'eliminated' | 'confirmed' | 'info';
  timestamp: string;
  durationMs: number;
}

export interface ConfidenceFactor {
  label: string;
  points: number;
  maxPoints: number;
  rationale: string;
  verified: boolean;
}

export interface EvidencePin {
  id: string;
  type: 'LOG' | 'METRIC' | 'TRACE' | 'COMMIT';
  label: string;
  reference: string;
  service: ServiceId;
  timestamp: string;
  excerpt: string;
}

export type RiskLevel = 'LOW RISK' | 'MEDIUM RISK' | 'HIGH RISK';

export type HumanApprovalStatus =
  | 'STOPPED_AT_HUMAN_APPROVAL_GATE'
  | 'APPROVED_FOR_MANUAL_HANDOFF'
  | 'REJECTED_REANALYSIS_REQUESTED';

export interface ApprovalRecord {
  status: HumanApprovalStatus;
  approver_name: string | null;
  reviewer_notes: string | null;
  decided_at: string | null;
  decision_hash: string | null;
  automated_execution: false;
  rejection_reason?: string | null;
}

export interface Level2ApprovalPackage {
  proposed_remediation: {
    summary: string;
    target_system: string;
    draft_type: 'YAML' | 'SQL' | 'CLI' | 'CONFIG';
    draft_artifact: string;
    stamp: 'PROPOSAL ONLY — ZERO MUTATIONS APPLIED';
    executed: false;
  };
  impact_analysis: {
    expected_user_impact: string;
    latency_recovery_estimate: string;
    error_rate_recovery_estimate: string;
    blast_radius_services: ServiceId[];
    estimated_recovery_window: string;
  };
  risk_assessment: {
    level: RiskLevel;
    side_effects: string[];
    downstream_dependencies: ServiceId[];
    uncertainty_note: string | null;
  };
  validation_approach: {
    health_checks: string[];
    metrics_to_watch: string[];
    readonly_queries: string[];
  };
  rollback_considerations: {
    failure_triggers: string[];
    steps: string[];
  };
}

export interface RCADossier {
  incident_id: string;
  scenario_id: ScenarioId | 'custom-signal';
  scenario_title: string;
  generated_at: string;
  severity: 'CRITICAL' | 'HIGH';
  synthesis_engine: 'gemini-helium' | 'deterministic-forensic';
  read_only: true;
  partial_telemetry?: boolean;
  mttd_ms: number;
  mtti_ms: number;
  custom_input?: boolean;
  what: string;
  where: {
    service: ServiceId;
    endpoint_or_table: string;
    pod: string;
    region: string;
  };
  why: string;
  confidence_score: number;
  confidence_breakdown: ConfidenceFactor[];
  missing_evidence?: string[];
  evidence_pins: EvidencePin[];
  ruled_out: Array<{
    service: ServiceId;
    hypothesis: string;
    reason: string;
  }>;
  remediation_steps: Array<{
    priority: 'IMMEDIATE' | 'SHORT_TERM' | 'PREVENTIVE';
    action: string;
    expected_impact: string;
    requires_human_approval: true;
  }>;
  supporting_logs: LogSnippet[];
  metric_deltas: MetricDelta[];
  commit_diff: CommitDiff | null;
  traces: TraceSpan[];
  read_only_guarantee: {
    mode: 'READ_ONLY';
    total_tool_calls: number;
    mutations_executed: 0;
    mutations_blocked: number;
    hash_chain_valid: boolean;
    audit_head_hash: string;
  };
  approval_package: Level2ApprovalPackage;
  human_approval: ApprovalRecord;
}

export interface ScenarioMetadata {
  id: ScenarioId;
  shortLabel: string;
  title: string;
  summary: string;
  rootService: ServiceId;
  entryService: ServiceId;
}

export interface TelemetryStateResponse {
  status: 'NOMINAL' | 'ANOMALY_ACTIVE';
  activeScenario: ScenarioId | null;
  scenarios: ScenarioMetadata[];
  history: TelemetryPoint[];
  nodes: ServiceNode[];
  edges: ServiceEdge[];
  thresholds: {
    p99LatencyMs: number;
    errorRatePct: number;
    dbPoolPct: number;
  };
  latestAnomaly: AnomalyDetection | null;
  auditSummary: {
    totalCalls: number;
    verifiedReadOnly: number;
    mutationsBlocked: number;
    mutationsExecuted: 0;
    chainValid: boolean;
    headHash: string;
  };
  llmProviderAvailable: boolean;
}
