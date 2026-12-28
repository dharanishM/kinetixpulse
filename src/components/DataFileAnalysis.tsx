import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileText,
  HelpCircle,
  Layers,
  Lock,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import { type ChangeEvent, useEffect, useRef, useState } from 'react';
import {
  ALLOWED_EXTENSIONS,
  buildEvidenceTimeline,
  MAX_DATA_FILE_BYTES,
  type DataAnalysisSample,
  type DataFileAnalysisResult,
  type DataFileApprovalState,
  type DataFileCaseResult,
  type EvidenceLine,
} from '../../shared/dataFileAnalysis.ts';
import type { AuditEntry, TelemetryStateResponse } from '../../shared/types.ts';

interface DataFileAnalysisProps {
  defaultReviewerName?: string;
  onAuditUpdated: (entries: AuditEntry[], summary: TelemetryStateResponse['auditSummary']) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getApprovalTone(status: DataFileApprovalState['status']): string {
  if (status === 'Approved (Manual Handoff Only)') {
    return 'border-[#00FF66]/55 bg-[#00FF66]/12 text-[#00FF66]';
  }
  if (status === 'Rejected') {
    return 'border-[#FF3355]/55 bg-[#FF3355]/12 text-[#FF6B85]';
  }
  if (status === 'Information Requested') {
    return 'border-[#D4FF00]/50 bg-[#D4FF00]/10 text-[#D4FF00]';
  }
  return 'border-[#FFB703]/50 bg-[#FFB703]/12 text-[#FFB703]';
}

function getRiskTone(risk: 'NONE' | 'LOW' | 'MEDIUM' | 'HIGH'): string {
  if (risk === 'HIGH') return 'border-[#FF3355]/45 bg-[#FF3355]/12 text-[#FF6B85]';
  if (risk === 'MEDIUM') return 'border-[#FFB703]/45 bg-[#FFB703]/12 text-[#FFB703]';
  return 'border-[#00FF66]/45 bg-[#00FF66]/12 text-[#00FF66]';
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getTimelineNodeStyle(category: EvidenceLine['category']): { dot: string; badge: string; label: string } {
  if (category === 'CHANGE') {
    return {
      dot: 'bg-[#00FF66] border-[#00FF66]',
      badge: 'border-[#00FF66]/40 bg-[#00FF66]/10 text-[#00FF66]',
      label: 'CHANGE',
    };
  }
  if (category === 'WARN') {
    return {
      dot: 'bg-[#FFB703] border-[#FFB703]',
      badge: 'border-[#FFB703]/40 bg-[#FFB703]/10 text-[#FFB703]',
      label: 'WARN',
    };
  }
  if (category === 'ERROR') {
    return {
      dot: 'bg-[#FF3355] border-[#FF3355]',
      badge: 'border-[#FF3355]/45 bg-[#FF3355]/12 text-[#FF5E7A]',
      label: 'ERROR',
    };
  }
  if (category === 'ALERT') {
    return {
      dot: 'bg-[#FF6B85] border-[#FF6B85]',
      badge: 'border-[#FF6B85]/45 bg-[#FF3355]/15 text-[#FF859A]',
      label: 'ALERT',
    };
  }
  return {
    dot: 'bg-[#D4FF00] border-[#D4FF00]',
    badge: 'border-[#D4FF00]/40 bg-[#D4FF00]/10 text-[#D4FF00]',
    label: 'METRIC BREACH',
  };
}

function buildPrintableApprovalPackageHtml(
  report: DataFileAnalysisResult,
  c: DataFileCaseResult,
  draftNotes: string,
  draftReviewer: string,
): string {
  const timeline = c.diagnosis ? buildEvidenceTimeline(c.diagnosis.evidenceLines) : [];
  const reviewer = c.approval.reviewerName || draftReviewer.trim() || 'Not recorded';
  const notes = c.approval.notes || draftNotes.trim() || 'None';
  const decision = c.status === 'NO_INCIDENT' ? 'No incident (no approval required)' : c.approval.status;
  const decidedTime = c.approval.decidedAt || 'Pending';

  const rootCauseLabel =
    c.status === 'NO_INCIDENT'
      ? 'No incident found'
      : c.diagnosis?.rootCauseEstablished
        ? c.diagnosis.faultCategory
        : 'Root cause not established';

  const timelineRows =
    timeline.length > 0
      ? timeline
          .map(
            (ev) => `<tr>
              <td><span class="badge badge-${escapeHtml(ev.category.toLowerCase())}">${escapeHtml(ev.category)}</span></td>
              <td class="mono">${escapeHtml(ev.timestamp || 'No timestamp')}</td>
              <td class="mono">${ev.lineNumber}</td>
              <td class="mono">${escapeHtml(ev.text)}</td>
            </tr>`,
          )
          .join('\n')
      : `<tr><td colspan="4" class="muted">No evidence events recorded for this case.</td></tr>`;

  const missingHtml =
    c.diagnosis && c.diagnosis.missingData.length > 0
      ? `<div class="sub-box warn-box">
          <strong>Missing Data</strong>
          <ul>${c.diagnosis.missingData.map((m) => `<li>${escapeHtml(m)}</li>`).join('')}</ul>
        </div>`
      : '';

  const remediationHtml = c.remediation
    ? `<section>
        <h2>Remediation (Draft Only — Never Executed)</h2>
        <table>
          <tbody>
            <tr><th>Proposed Fix</th><td>${escapeHtml(c.remediation.proposedFix)}</td></tr>
            <tr><th>Impact</th><td>${escapeHtml(c.remediation.impact)}</td></tr>
            <tr><th>Risk</th><td><strong>${escapeHtml(c.remediation.risk)}</strong> — ${escapeHtml(c.remediation.riskDetails)}</td></tr>
            <tr><th>Validation</th><td><ul>${c.remediation.validationSteps.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}</ul></td></tr>
            <tr><th>Rollback</th><td><ul>${c.remediation.rollback.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}</ul></td></tr>
          </tbody>
        </table>
      </section>`
    : `<section>
        <h2>Remediation</h2>
        <p class="muted">No remediation required — no incident was found in this case.</p>
      </section>`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Kinetix Pulse Approval Package — ${escapeHtml(c.caseName)}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      color: #111827;
      background: #ffffff;
      margin: 0;
      padding: 28px;
      line-height: 1.5;
      font-size: 13px;
    }
    .page { max-width: 920px; margin: 0 auto; }
    header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      border-bottom: 2px solid #0f5132;
      padding-bottom: 12px;
      margin-bottom: 18px;
    }
    h1 { font-size: 20px; margin: 0; color: #0f5132; }
    h2 {
      font-size: 14px;
      margin: 18px 0 8px;
      color: #0f5132;
      border-bottom: 1px solid #d1d5db;
      padding-bottom: 4px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .subtitle { margin: 2px 0 0; color: #4b5563; font-size: 12px; }
    .safety-banner {
      background: #ecfdf5;
      border: 1px solid #10b981;
      color: #065f46;
      padding: 8px 12px;
      border-radius: 6px;
      font-weight: 600;
      margin-bottom: 14px;
      font-size: 12px;
    }
    table { width: 100%; border-collapse: collapse; margin-top: 6px; }
    th, td {
      border: 1px solid #d1d5db;
      padding: 7px 9px;
      text-align: left;
      vertical-align: top;
    }
    th { background: #f3f4f6; width: 165px; font-weight: 600; }
    .timeline-table th { width: auto; }
    ul { margin: 4px 0; padding-left: 18px; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11.5px; word-break: break-word; }
    .muted { color: #6b7280; }
    .sub-box { margin-top: 10px; padding: 8px 10px; border-radius: 6px; border: 1px solid #d1d5db; }
    .warn-box { background: #fffbeb; border-color: #f59e0b; }
    .badge {
      display: inline-block;
      padding: 1px 6px;
      border-radius: 4px;
      font-size: 10.5px;
      font-weight: 700;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      border: 1px solid #9ca3af;
    }
    .badge-change { background: #ecfdf5; color: #065f46; border-color: #10b981; }
    .badge-warn { background: #fffbeb; color: #92400e; border-color: #f59e0b; }
    .badge-error, .badge-alert { background: #fef2f2; color: #991b1b; border-color: #ef4444; }
    .badge-metric_breach { background: #f7fee7; color: #3f6212; border-color: #84cc16; }
    .print-btn {
      background: #0f5132;
      color: #ffffff;
      border: none;
      border-radius: 6px;
      padding: 7px 14px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    section { page-break-inside: avoid; }
    footer {
      margin-top: 24px;
      padding-top: 10px;
      border-top: 1px solid #d1d5db;
      color: #6b7280;
      font-size: 11px;
    }
    @media print {
      body { padding: 10px; }
      .no-print { display: none !important; }
    }
  </style>
</head>
<body>
  <div class="page">
    <header>
      <div>
        <h1>Kinetix Pulse — Approval Package</h1>
        <p class="subtitle">Case: ${escapeHtml(c.caseName)} (${escapeHtml(c.caseId)}) · Source: ${escapeHtml(report.filename)}</p>
      </div>
      <button type="button" class="print-btn no-print" onclick="window.print()">Print / Save PDF</button>
    </header>

    <div class="safety-banner">
      Safety Proof: Monitored system changes: 0 · Strictly read-only analysis · automatedExecution=false
    </div>

    <section>
      <h2>Incident Summary</h2>
      <table>
        <tbody>
          <tr><th>Case</th><td>${escapeHtml(c.caseName)} (lines ${c.startLine}–${c.endLine})</td></tr>
          <tr><th>Status</th><td>${escapeHtml(c.status === 'NO_INCIDENT' ? 'No incident found' : c.message)}</td></tr>
          <tr><th>Analyzed At</th><td class="mono">${escapeHtml(report.analyzedAt)}</td></tr>
          <tr><th>Records Parsed</th><td>${c.recordCount} event(s) · Skipped: ${c.blankLinesSkipped} blank, ${c.malformedLinesSkipped} malformed</td></tr>
          <tr><th>Signal Counts</th><td>${c.summary.errorLines} error, ${c.summary.warnLines} warn, ${c.summary.alertLines} alert, ${c.summary.metricBreaches} metric breach, ${c.summary.changeRecords} change (${c.summary.relatedChangeRecords} related preceding)</td></tr>
          <tr><th>Monitored System Changes</th><td><strong>0</strong></td></tr>
        </tbody>
      </table>
    </section>

    <section>
      <h2>Root Cause</h2>
      <table>
        <tbody>
          <tr><th>Classification</th><td><strong>${escapeHtml(rootCauseLabel)}</strong></td></tr>
          <tr><th>Confidence</th><td>${c.diagnosis ? `${c.diagnosis.confidenceScore}%` : 'N/A'}</td></tr>
          <tr><th>What</th><td>${escapeHtml(c.diagnosis?.what || 'No error lines, alerts, or metric breaches detected.')}</td></tr>
          <tr><th>Where</th><td class="mono">${escapeHtml(c.diagnosis?.where || 'N/A')}</td></tr>
          <tr><th>Why</th><td>${escapeHtml(c.diagnosis?.why || 'Healthy traffic baseline.')}</td></tr>
        </tbody>
      </table>
      ${missingHtml}
    </section>

    <section>
      <h2>Evidence Timeline (Change → Warning → Error → Alert)</h2>
      <table class="timeline-table">
        <thead>
          <tr><th>Stage</th><th>Timestamp</th><th>Line</th><th>Evidence Line</th></tr>
        </thead>
        <tbody>
          ${timelineRows}
        </tbody>
      </table>
    </section>

    ${remediationHtml}

    <section>
      <h2>Approval Decision Record</h2>
      <table>
        <tbody>
          <tr><th>Decision / Status</th><td><strong>${escapeHtml(decision)}</strong></td></tr>
          <tr><th>Reviewer</th><td>${escapeHtml(reviewer)}</td></tr>
          <tr><th>Notes</th><td>${escapeHtml(notes)}</td></tr>
          <tr><th>Decision Time</th><td class="mono">${escapeHtml(decidedTime)}</td></tr>
          <tr><th>Audit Hash</th><td class="mono">${escapeHtml(c.approval.auditHash || 'Pending')}</td></tr>
          <tr><th>Monitored System Changes</th><td><strong>0</strong> (automatedExecution=false)</td></tr>
        </tbody>
      </table>
    </section>

    <footer>
      Generated by Kinetix Pulse · Read-Only Airgap Verified · Report ID: ${escapeHtml(report.reportId)} · Monitored system changes: 0
    </footer>
  </div>
</body>
</html>`;
}

export function DataFileAnalysis({ defaultReviewerName, onAuditUpdated }: DataFileAnalysisProps) {
  const [samples, setSamples] = useState<DataAnalysisSample[]>([]);
  const [selectedSampleId, setSelectedSampleId] = useState<string>('');
  const [filename, setFilename] = useState<string>('');
  const [rawContent, setRawContent] = useState<string>('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [result, setResult] = useState<DataFileAnalysisResult | null>(null);

  const [reviewerName, setReviewerName] = useState(defaultReviewerName || '');
  const [caseNotes, setCaseNotes] = useState<Record<string, string>>({});
  const [submittingCaseId, setSubmittingCaseId] = useState<string | null>(null);
  const [caseGateErrors, setCaseGateErrors] = useState<Record<string, string>>({});
  const [highlightedCaseId, setHighlightedCaseId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (defaultReviewerName && !reviewerName) {
      setReviewerName(defaultReviewerName);
    }
  }, [defaultReviewerName, reviewerName]);

  useEffect(() => {
    let active = true;
    void fetch('/api/data-analysis/samples')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { samples?: DataAnalysisSample[] } | null) => {
        if (active && data?.samples) {
          setSamples(data.samples);
        }
      })
      .catch(() => {
        // Leave sample list empty if unavailable
      });
    return () => {
      active = false;
    };
  }, []);

  const clearResults = () => {
    setResult(null);
    setCaseNotes({});
    setCaseGateErrors({});
    setSubmittingCaseId(null);
    setHighlightedCaseId(null);
  };

  const handleSelectSample = (sampleId: string) => {
    setSelectedSampleId(sampleId);
    setValidationError(null);
    clearResults();
    const sample = samples.find((s) => s.id === sampleId);
    if (!sample) {
      setFilename('');
      setRawContent('');
      return;
    }
    setFilename(sample.filename);
    setRawContent(sample.content);
  };

  const handleFileUpload = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setValidationError(null);
    clearResults();
    setSelectedSampleId('');

    const dotIdx = file.name.lastIndexOf('.');
    const ext = dotIdx === -1 ? '' : file.name.slice(dotIdx).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      setFilename(file.name);
      setRawContent('');
      setValidationError(
        `Unsupported file type "${ext || file.name}". Upload a .log, .txt, .csv, or .json file.`,
      );
      return;
    }

    if (file.size === 0) {
      setFilename(file.name);
      setRawContent('');
      setValidationError('The selected file is empty (0 bytes). Choose a file containing logs or metrics.');
      return;
    }

    if (file.size > MAX_DATA_FILE_BYTES) {
      setFilename(file.name);
      setRawContent('');
      setValidationError(
        `File is too large (${formatBytes(file.size)}). Maximum allowed size is 1.00 MB.`,
      );
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      if (!text.trim()) {
        setFilename(file.name);
        setRawContent('');
        setValidationError('The selected file contains only whitespace and no analyzable records.');
        return;
      }
      if (text.includes('\u0000') || text.includes('\ufffd')) {
        setFilename(file.name);
        setRawContent('');
        setValidationError('The selected file is unreadable or binary. Please upload plain UTF-8 text.');
        return;
      }
      setFilename(file.name);
      setRawContent(text);
    };
    reader.onerror = () => {
      setFilename(file.name);
      setRawContent('');
      setValidationError('Could not read the selected file. Check file permissions and try again.');
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleAnalyze = async () => {
    setValidationError(null);
    clearResults();

    if (!rawContent.trim()) {
      setValidationError(
        'No input provided. Upload a .log, .txt, .csv, or .json file, paste text, or pick a sample.',
      );
      return;
    }

    const bytes = new TextEncoder().encode(rawContent).length;
    if (bytes > MAX_DATA_FILE_BYTES) {
      setValidationError(
        `Input is too large (${formatBytes(bytes)}). Maximum allowed size is 1.00 MB.`,
      );
      return;
    }

    setIsAnalyzing(true);
    try {
      const res = await fetch('/api/data-analysis/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: rawContent,
          filename: filename || undefined,
        }),
      });
      const body = (await res.json()) as {
        error?: string;
        result?: DataFileAnalysisResult;
        auditEntries?: AuditEntry[];
        auditSummary?: TelemetryStateResponse['auditSummary'];
      };
      if (!res.ok || !body.result) {
        setValidationError(body.error || 'Unable to analyze the provided data.');
        return;
      }
      setResult(body.result);
      if (body.auditEntries && body.auditSummary) {
        onAuditUpdated(body.auditEntries, body.auditSummary);
      }
    } catch (err) {
      setValidationError(err instanceof Error ? err.message : 'Network error during file analysis.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleClear = () => {
    setSelectedSampleId('');
    setFilename('');
    setRawContent('');
    setValidationError(null);
    clearResults();
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleApprovalDecision = async (
    caseId: string,
    decision: 'APPROVE' | 'REJECT' | 'REQUEST_INFO',
  ) => {
    if (!result) return;
    setSubmittingCaseId(caseId);
    setCaseGateErrors((prev) => {
      const next = { ...prev };
      delete next[caseId];
      return next;
    });
    try {
      const res = await fetch('/api/data-analysis/decision', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reportId: caseId,
          decision,
          reviewerName: reviewerName.trim() || 'Operator',
          notes: (caseNotes[caseId] || '').trim(),
        }),
      });
      const body = (await res.json()) as {
        error?: string;
        approval?: DataFileApprovalState;
        auditEntries?: AuditEntry[];
        auditSummary?: TelemetryStateResponse['auditSummary'];
      };
      if (!res.ok || !body.approval) {
        setCaseGateErrors((prev) => ({
          ...prev,
          [caseId]: body.error || 'Could not record approval gate decision.',
        }));
        return;
      }
      setResult((prev) =>
        prev
          ? {
              ...prev,
              cases: prev.cases.map((c) =>
                c.caseId === caseId ? { ...c, approval: body.approval! } : c,
              ),
            }
          : prev,
      );
      if (body.auditEntries && body.auditSummary) {
        onAuditUpdated(body.auditEntries, body.auditSummary);
      }
    } catch (err) {
      setCaseGateErrors((prev) => ({
        ...prev,
        [caseId]: err instanceof Error ? err.message : 'Failed to record decision.',
      }));
    } finally {
      setSubmittingCaseId(null);
    }
  };

  const handleDownloadJson = () => {
    if (!result) return;
    const blob = new Blob([JSON.stringify(result, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${result.reportId.toLowerCase()}-report.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadApprovalPackage = (c: DataFileCaseResult) => {
    if (!result) return;
    const html = buildPrintableApprovalPackageHtml(
      result,
      c,
      caseNotes[c.caseId] || '',
      reviewerName,
    );
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${c.caseId.toLowerCase()}-approval-package.html`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleJumpToCase = (caseId: string) => {
    setHighlightedCaseId(caseId);
    const el = document.getElementById(`case-${caseId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    window.setTimeout(() => {
      setHighlightedCaseId((prev) => (prev === caseId ? null : prev));
    }, 1800);
  };

  const renderCaseCard = (c: DataFileCaseResult, isMultiCase: boolean) => {
    const skippedCount = c.blankLinesSkipped + c.malformedLinesSkipped;
    const timeline = c.diagnosis ? buildEvidenceTimeline(c.diagnosis.evidenceLines) : [];
    const isHighlighted = highlightedCaseId === c.caseId;
    return (
      <div
        key={c.caseId}
        id={`case-${c.caseId}`}
        className={`scroll-mt-32 space-y-4 rounded-md border bg-[#030c05]/95 p-4 transition-colors ${
          isHighlighted
            ? 'border-[#D4FF00] ring-1 ring-[#D4FF00]/50'
            : 'border-[#00FF66]/28'
        }`}
      >
        {/* Case Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#00FF66]/18 pb-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {isMultiCase && <Layers className="h-4 w-4 text-[#D4FF00]" />}
            <h3 className="text-sm font-bold text-[#E6F8EC]">{c.caseName}</h3>
            <span className="font-mono text-[10.5px] text-[#7A9E86]">
              lines {c.startLine}–{c.endLine}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 font-mono text-[10.5px]">
            <span className="rounded border border-[#00FF66]/35 bg-[#00FF66]/10 px-2 py-0.5 text-[#00FF66]">
              Monitored system changes: 0
            </span>
            <span className="text-[#8EB098]">{c.recordCount} event(s)</span>
            {skippedCount > 0 && (
              <span className="rounded border border-[#FFB703]/40 bg-[#1a1303]/85 px-2 py-0.5 text-[#FFB703]">
                Skipped: {c.blankLinesSkipped} blank, {c.malformedLinesSkipped} malformed
              </span>
            )}
            <button
              type="button"
              onClick={() => handleDownloadApprovalPackage(c)}
              className="flex items-center gap-1 rounded border border-[#00FF66]/45 bg-[#00FF66]/12 px-2.5 py-1 font-mono text-[10.5px] font-medium text-[#00FF66] transition-colors hover:bg-[#00FF66]/22 whitespace-nowrap cursor-pointer"
            >
              <Download className="h-3 w-3" />
              Download approval package
            </button>
          </div>
        </div>

        {/* Healthy / No Incident */}
        {c.status === 'NO_INCIDENT' && (
          <div className="rounded-md border border-[#00FF66]/45 bg-[#05180b]/85 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-5 w-5 text-[#00FF66]" />
                <h4 className="text-sm font-bold text-[#00FF66]">No incident found</h4>
              </div>
              <span className="font-mono text-[11px] text-[#8EB098]">
                {c.recordCount} record(s) checked · 0 mutations
              </span>
            </div>
            <p className="mt-2 font-mono text-xs text-[#C3E6CE]">
              No error lines, alerts, or metric breaches (p99 &gt; 320 ms, 5xx &gt; 2.5%) were detected in{' '}
              <strong className="text-white">{c.caseName}</strong>.
            </p>
          </div>
        )}

        {/* Incident Found */}
        {c.status === 'INCIDENT_FOUND' && c.diagnosis && c.remediation && (
          <>
            {/* 1. Diagnosis */}
            <div className="rounded-md border border-[#00FF66]/22 bg-[#020804]/90 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#00FF66]/15 pb-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="text-sm font-bold text-[#E6F8EC]">1. Diagnosis</h4>
                  <span
                    className={`rounded border px-2 py-0.5 font-mono text-[10px] font-semibold ${
                      c.diagnosis.rootCauseEstablished
                        ? 'border-[#00FF66]/45 bg-[#00FF66]/12 text-[#00FF66]'
                        : 'border-[#FFB703]/45 bg-[#FFB703]/12 text-[#FFB703]'
                    }`}
                  >
                    {c.diagnosis.rootCauseEstablished
                      ? c.diagnosis.faultCategory
                      : 'Root cause not established'}
                  </span>
                </div>
                <div className="font-mono text-xs font-bold tabular-nums">
                  <span className="text-[#7A9E86]">Confidence: </span>
                  <span
                    className={
                      c.diagnosis.confidenceScore >= 80
                        ? 'text-[#00FF66]'
                        : c.diagnosis.confidenceScore >= 50
                          ? 'text-[#D4FF00]'
                          : 'text-[#FF3355]'
                    }
                  >
                    {c.diagnosis.confidenceScore}%
                  </span>
                </div>
              </div>

              <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
                <div className="rounded border border-[#FF3355]/30 bg-[#1a070b]/70 p-3">
                  <div className="font-mono text-[10px] font-semibold tracking-wider text-[#FF5E7A]">WHAT</div>
                  <p className="mt-1 text-xs leading-relaxed text-[#F2E9EB]">{c.diagnosis.what}</p>
                </div>
                <div className="rounded border border-[#D4FF00]/30 bg-[#151706]/70 p-3">
                  <div className="font-mono text-[10px] font-semibold tracking-wider text-[#D4FF00]">WHERE</div>
                  <p className="mt-1 font-mono text-xs text-[#E6F8EC]">{c.diagnosis.where}</p>
                </div>
                <div className="rounded border border-[#00FF66]/25 bg-[#05160b]/70 p-3">
                  <div className="font-mono text-[10px] font-semibold tracking-wider text-[#00FF66]">WHY</div>
                  <p className="mt-1 text-xs leading-relaxed text-[#E6F8EC]">{c.diagnosis.why}</p>
                </div>
              </div>

              <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-[#112417]">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#00FF66] to-[#D4FF00]"
                  style={{ width: `${Math.max(0, Math.min(100, c.diagnosis.confidenceScore))}%` }}
                />
              </div>

              {c.diagnosis.missingData.length > 0 && (
                <div className="mt-3 rounded border border-[#FFB703]/40 bg-[#1a1303]/85 p-3">
                  <div className="font-mono text-[10px] font-semibold tracking-wider text-[#FFB703]">
                    MISSING DATA ({c.diagnosis.missingData.length})
                  </div>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4 font-mono text-[11px] text-[#F2DFB3]">
                    {c.diagnosis.missingData.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="mt-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] font-semibold tracking-wider text-[#7A9E86]">
                  <span>
                    EVIDENCE TIMELINE — CHANGE → WARN → ERROR → ALERT ({timeline.length})
                  </span>
                </div>
                {timeline.length > 0 ? (
                  <ol className="relative space-y-2 border-l border-[#00FF66]/25 pl-4">
                    {timeline.map((line) => {
                      const style = getTimelineNodeStyle(line.category);
                      return (
                        <li
                          key={`${c.caseId}-${line.lineNumber}-${line.category}`}
                          className="relative rounded border border-[#00FF66]/15 bg-[#010502] px-3 py-1.5 font-mono text-[11px]"
                        >
                          <span
                            className={`absolute -left-[21px] top-2.5 h-2.5 w-2.5 rounded-full border ${style.dot}`}
                            aria-hidden="true"
                          />
                          <div className="flex flex-wrap items-center gap-2 text-[10px]">
                            <span className={`rounded border px-1.5 py-0.5 font-semibold ${style.badge}`}>
                              {style.label}
                            </span>
                            <span className="text-[#9FC4AA]">
                              {line.timestamp ?? 'No timestamp'}
                            </span>
                            <span className="text-[#5C8069]">Line {line.lineNumber}</span>
                          </div>
                          <div className="mt-1 break-all text-[#D6EEE0]">{line.text}</div>
                        </li>
                      );
                    })}
                  </ol>
                ) : (
                  <p className="font-mono text-[11px] text-[#7A9E86]">No evidence lines captured for this case.</p>
                )}
              </div>
            </div>

            {/* 2. Remediation */}
            <div className="rounded-md border border-[#00FF66]/22 bg-[#020804]/90 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#00FF66]/15 pb-2.5">
                <h4 className="text-sm font-bold text-[#E6F8EC]">
                  2. Remediation (Draft Only — Never Executed)
                </h4>
                <span className={`rounded border px-2 py-0.5 font-mono text-[10px] font-semibold ${getRiskTone(c.remediation.risk)}`}>
                  {c.remediation.risk} RISK
                </span>
              </div>

              <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="rounded border border-[#00FF66]/18 bg-[#040d06] p-3">
                  <div className="font-mono text-[10px] font-semibold text-[#00FF66]">PROPOSED FIX</div>
                  <p className="mt-1 text-xs leading-relaxed text-[#E6F8EC]">{c.remediation.proposedFix}</p>
                </div>
                <div className="rounded border border-[#00FF66]/18 bg-[#040d06] p-3">
                  <div className="font-mono text-[10px] font-semibold text-[#D4FF00]">IMPACT & RISK DETAILS</div>
                  <p className="mt-1 text-xs leading-relaxed text-[#C3E6CE]">{c.remediation.impact}</p>
                  <p className="mt-1.5 font-mono text-[11px] text-[#8EB098]">{c.remediation.riskDetails}</p>
                </div>
                <div className="rounded border border-[#00FF66]/18 bg-[#040d06] p-3">
                  <div className="font-mono text-[10px] font-semibold text-[#00FF66]">VALIDATION STEPS</div>
                  <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-[#C3E6CE]">
                    {c.remediation.validationSteps.map((step) => (
                      <li key={step}>{step}</li>
                    ))}
                  </ul>
                </div>
                <div className="rounded border border-[#00FF66]/18 bg-[#040d06] p-3">
                  <div className="font-mono text-[10px] font-semibold text-[#FF859A]">ROLLBACK</div>
                  <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-[#C3E6CE]">
                    {c.remediation.rollback.map((step) => (
                      <li key={step}>{step}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>

            {/* 3. Human Approval Gate */}
            <div className="rounded-md border border-[#FFB703]/35 bg-[#0a0c04]/90 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#00FF66]/15 pb-2.5">
                <div className="flex items-center gap-2">
                  <Lock className="h-4 w-4 text-[#FFB703]" />
                  <h4 className="text-sm font-bold text-[#E6F8EC]">3. Human Approval Gate</h4>
                </div>
                <span className={`rounded border px-2.5 py-0.5 font-mono text-[11px] font-semibold ${getApprovalTone(c.approval.status)}`}>
                  Status: {c.approval.status}
                </span>
              </div>

              <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <input
                  type="text"
                  value={reviewerName}
                  onChange={(e) => setReviewerName(e.target.value)}
                  placeholder="Reviewer name (optional)"
                  className="rounded-md border border-[#00FF66]/22 bg-[#020703] px-3 py-2 font-mono text-xs text-[#E6F8EC] placeholder:text-[#4D7059] focus:border-[#00FF66]/65 focus:outline-none"
                />
                <input
                  type="text"
                  value={caseNotes[c.caseId] || ''}
                  onChange={(e) =>
                    setCaseNotes((prev) => ({ ...prev, [c.caseId]: e.target.value }))
                  }
                  placeholder="Review notes or info request..."
                  className="rounded-md border border-[#00FF66]/22 bg-[#020703] px-3 py-2 font-mono text-xs text-[#E6F8EC] placeholder:text-[#4D7059] focus:border-[#00FF66]/65 focus:outline-none"
                />
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                {c.diagnosis.rootCauseEstablished ? (
                  <>
                    <button
                      type="button"
                      disabled={submittingCaseId === c.caseId}
                      onClick={() => void handleApprovalDecision(c.caseId, 'APPROVE')}
                      className="flex items-center gap-1.5 rounded-md border border-[#00FF66]/55 bg-[#00FF66]/15 px-3.5 py-2 font-mono text-xs font-semibold text-[#00FF66] transition-colors hover:bg-[#00FF66]/25 disabled:opacity-50 cursor-pointer"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Approve
                    </button>
                    <button
                      type="button"
                      disabled={submittingCaseId === c.caseId}
                      onClick={() => void handleApprovalDecision(c.caseId, 'REJECT')}
                      className="flex items-center gap-1.5 rounded-md border border-[#FF3355]/55 bg-[#FF3355]/15 px-3.5 py-2 font-mono text-xs font-semibold text-[#FF6B85] transition-colors hover:bg-[#FF3355]/25 disabled:opacity-50 cursor-pointer"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      Reject
                    </button>
                  </>
                ) : (
                  <span className="rounded border border-[#FFB703]/40 bg-[#1a1303]/85 px-2.5 py-1.5 font-mono text-[11px] text-[#FFB703]">
                    Root cause not established — only Request information is allowed
                  </span>
                )}
                <button
                  type="button"
                  disabled={submittingCaseId === c.caseId}
                  onClick={() => void handleApprovalDecision(c.caseId, 'REQUEST_INFO')}
                  className="flex items-center gap-1.5 rounded-md border border-[#D4FF00]/55 bg-[#D4FF00]/12 px-3.5 py-2 font-mono text-xs font-semibold text-[#D4FF00] transition-colors hover:bg-[#D4FF00]/22 disabled:opacity-50 cursor-pointer"
                >
                  <HelpCircle className="h-3.5 w-3.5" />
                  Request information
                </button>

                <span className="ml-auto font-mono text-[10.5px] text-[#00FF66]">
                  Monitored system changes: 0
                </span>
              </div>

              {caseGateErrors[c.caseId] && (
                <p className="mt-2 font-mono text-xs text-[#FF859A]">{caseGateErrors[c.caseId]}</p>
              )}

              {c.approval.decidedAt && (
                <div className="mt-2.5 rounded border border-[#00FF66]/20 bg-[#040c06] px-3 py-2 font-mono text-[10.5px] text-[#C3E6CE]">
                  Recorded by <strong>{c.approval.reviewerName}</strong> at {c.approval.decidedAt}
                  {c.approval.auditHash ? ` · audit hash ${c.approval.auditHash}` : ''} · automatedExecution=false · mutationsApplied=0
                </div>
              )}
            </div>
          </>
        )}
      </div>
    );
  };

  return (
    <section id="data-file-analysis" className="sonar-panel rounded-lg p-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#00FF66]/20 pb-3.5">
        <div>
          <div className="flex flex-wrap items-center gap-2 font-mono text-[10.5px] text-[#00FF66]">
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>STRICTLY READ-ONLY</span>
            <span className="text-[#2D4A36]" aria-hidden="true">·</span>
            <span className="text-[#7A9E86]">.log / .txt / .csv / .json (max 1 MB)</span>
          </div>
          <h2 className="mt-1 text-base font-bold tracking-tight text-[#E6F8EC]">
            Data File Analysis
          </h2>
          <p className="mt-0.5 text-xs text-[#8EB098]">
            Upload or paste operational logs, CSV metrics, or JSON events. Lines starting with &quot;### &quot; split independent test cases; blank and malformed lines are skipped and counted.
          </p>
        </div>

        {result && (
          <button
            type="button"
            onClick={handleDownloadJson}
            className="flex items-center gap-1.5 rounded-md border border-[#00FF66]/45 bg-[#00FF66]/12 px-3 py-1.5 font-mono text-xs font-medium text-[#00FF66] transition-colors hover:bg-[#00FF66]/22 whitespace-nowrap cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            Download report (.json)
          </button>
        )}
      </div>

      {/* Input Controls */}
      <div className="mt-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <input
            ref={fileInputRef}
            type="file"
            accept=".log,.txt,.csv,.json"
            onChange={handleFileUpload}
            className="hidden"
            aria-label="Upload data file"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1.5 rounded-md border border-[#00FF66]/40 bg-[#051409] px-3 py-2 font-mono text-xs font-medium text-[#00FF66] transition-colors hover:border-[#00FF66] hover:bg-[#082110] cursor-pointer"
          >
            <Upload className="h-3.5 w-3.5" />
            Upload File
          </button>

          <select
            value={selectedSampleId}
            onChange={(e) => handleSelectSample(e.target.value)}
            aria-label="Select sample dataset"
            className="min-w-[230px] flex-1 rounded-md border border-[#00FF66]/28 bg-[#030a05] px-3 py-2 font-mono text-xs text-[#E6F8EC] focus:border-[#00FF66] focus:outline-none sm:flex-none"
          >
            <option value="">Load sample data...</option>
            {samples.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>

          {filename && (
            <span className="flex items-center gap-1.5 rounded border border-[#00FF66]/20 bg-[#040e07] px-2.5 py-1.5 font-mono text-[11px] text-[#C3E6CE]">
              <FileText className="h-3 w-3 text-[#D4FF00]" />
              {filename} ({formatBytes(new TextEncoder().encode(rawContent).length)})
            </span>
          )}

          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={handleClear}
              className="flex items-center gap-1.5 rounded-md border border-[#00FF66]/20 bg-[#040c06] px-3 py-2 font-mono text-xs text-[#8EB098] transition-colors hover:border-[#FF3355]/45 hover:text-[#FF859A] cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear
            </button>
            <button
              type="button"
              onClick={() => void handleAnalyze()}
              disabled={isAnalyzing}
              className="flex items-center gap-1.5 rounded-md border border-[#00FF66] bg-[#00FF66]/20 px-4 py-2 font-mono text-xs font-semibold text-[#00FF66] transition-colors hover:bg-[#00FF66]/30 disabled:opacity-50 cursor-pointer"
            >
              <Search className="h-3.5 w-3.5" />
              {isAnalyzing ? 'Analyzing...' : 'Analyze'}
            </button>
          </div>
        </div>

        <textarea
          value={rawContent}
          onChange={(e) => {
            setRawContent(e.target.value);
            if (!filename) setFilename('');
            setValidationError(null);
            // Clear stale analysis results immediately whenever input changes
            if (result) clearResults();
          }}
          placeholder='Paste .log, .txt, .csv, or .json telemetry here (use "### Case Name" lines to split multiple cases)...'
          rows={6}
          className="w-full rounded-md border border-[#00FF66]/22 bg-[#020703] px-3.5 py-2.5 font-mono text-xs leading-relaxed text-[#E6F8EC] placeholder:text-[#4D7059] focus:border-[#00FF66]/65 focus:outline-none"
        />

        {validationError && (
          <div className="flex items-start gap-2 rounded-md border border-[#FF3355]/55 bg-[#1b070c]/85 px-3.5 py-2.5 font-mono text-xs text-[#FF859A]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#FF3355]" />
            <span>{validationError}</span>
          </div>
        )}
      </div>

      {/* Analysis Summary Banner + Per-Case Results */}
      {result && (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#00FF66]/22 bg-[#040e07]/90 px-3.5 py-2 font-mono text-[11px]">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[#C3E6CE]">
              <span>
                Cases: <strong className="text-[#00FF66]">{result.totalCases}</strong>
              </span>
              <span>
                Events parsed: <strong className="text-white">{result.totalRecords}</strong>
              </span>
              <span>
                Skipped lines:{' '}
                <strong className={result.totalLinesSkipped > 0 ? 'text-[#FFB703]' : 'text-[#8EB098]'}>
                  {result.totalLinesSkipped}
                </strong>{' '}
                ({result.blankLinesSkipped} blank, {result.malformedLinesSkipped} malformed)
              </span>
            </div>
            <span className="text-[#00FF66]">
              {result.format.toUpperCase()} · {formatBytes(result.byteSize)} · Monitored system changes: 0
            </span>
          </div>

          {/* Summary Table (click any row to jump to that case) */}
          <div className="overflow-x-auto rounded-md border border-[#00FF66]/25 bg-[#020804]/95">
            <table className="w-full text-left font-mono text-xs">
              <thead className="border-b border-[#00FF66]/20 bg-[#041108] text-[10.5px] uppercase tracking-wider text-[#7A9E86]">
                <tr>
                  <th className="px-3.5 py-2.5">Case</th>
                  <th className="px-3.5 py-2.5">Root Cause</th>
                  <th className="px-3.5 py-2.5">Confidence</th>
                  <th className="px-3.5 py-2.5">Risk</th>
                  <th className="px-3.5 py-2.5">Approval Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#00FF66]/12">
                {result.cases.map((c) => {
                  const rootCauseText =
                    c.status === 'NO_INCIDENT'
                      ? 'No incident found'
                      : c.diagnosis?.rootCauseEstablished
                        ? c.diagnosis.faultCategory
                        : 'Root cause not established';
                  const riskValue = c.remediation?.risk ?? 'NONE';
                  const approvalLabel =
                    c.status === 'NO_INCIDENT' ? 'N/A (No incident)' : c.approval.status;
                  return (
                    <tr
                      key={`summary-${c.caseId}`}
                      tabIndex={0}
                      role="button"
                      onClick={() => handleJumpToCase(c.caseId)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleJumpToCase(c.caseId);
                        }
                      }}
                      className="cursor-pointer transition-colors hover:bg-[#081f0e] focus:bg-[#081f0e] focus:outline-none"
                    >
                      <td className="px-3.5 py-2.5 font-semibold text-[#E6F8EC]">
                        {c.caseName}
                      </td>
                      <td
                        className={`px-3.5 py-2.5 ${
                          c.status === 'NO_INCIDENT'
                            ? 'text-[#00FF66]'
                            : c.diagnosis?.rootCauseEstablished
                              ? 'text-[#D6EEE0]'
                              : 'text-[#FFB703]'
                        }`}
                      >
                        {rootCauseText}
                      </td>
                      <td className="px-3.5 py-2.5 tabular-nums text-[#C3E6CE]">
                        {c.diagnosis ? `${c.diagnosis.confidenceScore}%` : '—'}
                      </td>
                      <td className="px-3.5 py-2.5">
                        <span className={`inline-block rounded border px-2 py-0.5 text-[10px] font-semibold ${getRiskTone(riskValue)}`}>
                          {riskValue}
                        </span>
                      </td>
                      <td className="px-3.5 py-2.5">
                        {c.status === 'NO_INCIDENT' ? (
                          <span className="text-[#7A9E86]">{approvalLabel}</span>
                        ) : (
                          <span className={`inline-block rounded border px-2 py-0.5 text-[10px] font-semibold ${getApprovalTone(c.approval.status)}`}>
                            {approvalLabel}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {result.cases.map((c) => renderCaseCard(c, result.isMultiCase))}
        </div>
      )}
    </section>
  );
}
