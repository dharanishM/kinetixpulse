import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileText,
  HelpCircle,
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
  MAX_DATA_FILE_BYTES,
  type DataAnalysisSample,
  type DataFileAnalysisResult,
  type DataFileApprovalState,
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

export function DataFileAnalysis({ defaultReviewerName, onAuditUpdated }: DataFileAnalysisProps) {
  const [samples, setSamples] = useState<DataAnalysisSample[]>([]);
  const [selectedSampleId, setSelectedSampleId] = useState<string>('');
  const [filename, setFilename] = useState<string>('');
  const [rawContent, setRawContent] = useState<string>('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [result, setResult] = useState<DataFileAnalysisResult | null>(null);

  const [reviewerName, setReviewerName] = useState(defaultReviewerName || '');
  const [reviewerNotes, setReviewerNotes] = useState('');
  const [isSubmittingGate, setIsSubmittingGate] = useState(false);
  const [gateError, setGateError] = useState<string | null>(null);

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

  const handleSelectSample = (sampleId: string) => {
    setSelectedSampleId(sampleId);
    setValidationError(null);
    setGateError(null);
    setResult(null);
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
    // Reset input so re-uploading the same file triggers onChange again
    event.target.value = '';
    if (!file) return;

    setValidationError(null);
    setGateError(null);
    setResult(null);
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
    setGateError(null);

    if (!rawContent.trim()) {
      setResult(null);
      setValidationError(
        'No input provided. Upload a .log, .txt, .csv, or .json file, paste text, or pick a sample.',
      );
      return;
    }

    const bytes = new TextEncoder().encode(rawContent).length;
    if (bytes > MAX_DATA_FILE_BYTES) {
      setResult(null);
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
        setResult(null);
        setValidationError(body.error || 'Unable to analyze the provided data.');
        return;
      }
      setResult(body.result);
      setReviewerNotes('');
      if (body.auditEntries && body.auditSummary) {
        onAuditUpdated(body.auditEntries, body.auditSummary);
      }
    } catch (err) {
      setResult(null);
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
    setGateError(null);
    setResult(null);
    setReviewerNotes('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleApprovalDecision = async (decision: 'APPROVE' | 'REJECT' | 'REQUEST_INFO') => {
    if (!result) return;
    setIsSubmittingGate(true);
    setGateError(null);
    try {
      const res = await fetch('/api/data-analysis/decision', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reportId: result.reportId,
          decision,
          reviewerName: reviewerName.trim() || 'Operator',
          notes: reviewerNotes.trim(),
        }),
      });
      const body = (await res.json()) as {
        error?: string;
        approval?: DataFileApprovalState;
        auditEntries?: AuditEntry[];
        auditSummary?: TelemetryStateResponse['auditSummary'];
      };
      if (!res.ok || !body.approval) {
        setGateError(body.error || 'Could not record approval gate decision.');
        return;
      }
      setResult((prev) => (prev ? { ...prev, approval: body.approval! } : prev));
      if (body.auditEntries && body.auditSummary) {
        onAuditUpdated(body.auditEntries, body.auditSummary);
      }
    } catch (err) {
      setGateError(err instanceof Error ? err.message : 'Failed to record decision.');
    } finally {
      setIsSubmittingGate(false);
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

  const statusTone =
    result?.approval.status === 'Approved (Manual Handoff Only)'
      ? 'border-[#00FF66]/55 bg-[#00FF66]/12 text-[#00FF66]'
      : result?.approval.status === 'Rejected'
        ? 'border-[#FF3355]/55 bg-[#FF3355]/12 text-[#FF6B85]'
        : result?.approval.status === 'Information Requested'
          ? 'border-[#D4FF00]/50 bg-[#D4FF00]/10 text-[#D4FF00]'
          : 'border-[#FFB703]/50 bg-[#FFB703]/12 text-[#FFB703]';

  const riskTone =
    result?.remediation?.risk === 'HIGH'
      ? 'border-[#FF3355]/45 bg-[#FF3355]/12 text-[#FF6B85]'
      : result?.remediation?.risk === 'MEDIUM'
        ? 'border-[#FFB703]/45 bg-[#FFB703]/12 text-[#FFB703]'
        : 'border-[#00FF66]/45 bg-[#00FF66]/12 text-[#00FF66]';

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
            Upload or paste operational logs, CSV metrics, or JSON events. Results are parsed strictly from the provided data with zero automated changes.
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
          }}
          placeholder="Paste .log, .txt, .csv, or .json telemetry here, or upload a file / select a sample above..."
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

      {/* Healthy / No Incident Result */}
      {result && result.status === 'NO_INCIDENT' && (
        <div className="mt-4 rounded-md border border-[#00FF66]/45 bg-[#05180b]/85 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-5 w-5 text-[#00FF66]" />
              <h3 className="text-sm font-bold text-[#00FF66]">No incident found</h3>
            </div>
            <span className="font-mono text-[11px] text-[#8EB098]">
              {result.recordCount} records checked · {result.format.toUpperCase()} · 0 mutations
            </span>
          </div>
          <p className="mt-2 font-mono text-xs text-[#C3E6CE]">
            No error lines, alerts, or metric threshold breaches were detected in <strong className="text-white">{result.filename}</strong>.
          </p>
        </div>
      )}

      {/* Incident Result */}
      {result && result.status === 'INCIDENT_FOUND' && result.diagnosis && result.remediation && (
        <div className="mt-5 space-y-4">
          {/* 1. Diagnosis */}
          <div className="rounded-md border border-[#00FF66]/25 bg-[#030b05]/90 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#00FF66]/15 pb-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-bold text-[#E6F8EC]">1. Diagnosis</h3>
                <span
                  className={`rounded border px-2 py-0.5 font-mono text-[10px] font-semibold ${
                    result.diagnosis.rootCauseEstablished
                      ? 'border-[#00FF66]/45 bg-[#00FF66]/12 text-[#00FF66]'
                      : 'border-[#FFB703]/45 bg-[#FFB703]/12 text-[#FFB703]'
                  }`}
                >
                  {result.diagnosis.rootCauseEstablished
                    ? result.diagnosis.faultCategory
                    : 'ROOT CAUSE NOT ESTABLISHED'}
                </span>
              </div>
              <div className="font-mono text-xs font-bold tabular-nums">
                <span className="text-[#7A9E86]">Confidence: </span>
                <span
                  className={
                    result.diagnosis.confidenceScore >= 80
                      ? 'text-[#00FF66]'
                      : result.diagnosis.confidenceScore >= 50
                        ? 'text-[#D4FF00]'
                        : 'text-[#FF3355]'
                  }
                >
                  {result.diagnosis.confidenceScore}%
                </span>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
              <div className="rounded border border-[#FF3355]/30 bg-[#1a070b]/70 p-3">
                <div className="font-mono text-[10px] font-semibold tracking-wider text-[#FF5E7A]">WHAT</div>
                <p className="mt-1 text-xs leading-relaxed text-[#F2E9EB]">{result.diagnosis.what}</p>
              </div>
              <div className="rounded border border-[#D4FF00]/30 bg-[#151706]/70 p-3">
                <div className="font-mono text-[10px] font-semibold tracking-wider text-[#D4FF00]">WHERE</div>
                <p className="mt-1 font-mono text-xs text-[#E6F8EC]">{result.diagnosis.where}</p>
              </div>
              <div className="rounded border border-[#00FF66]/25 bg-[#05160b]/70 p-3">
                <div className="font-mono text-[10px] font-semibold tracking-wider text-[#00FF66]">WHY</div>
                <p className="mt-1 text-xs leading-relaxed text-[#E6F8EC]">{result.diagnosis.why}</p>
              </div>
            </div>

            {/* Confidence Bar */}
            <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-[#112417]">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#00FF66] to-[#D4FF00]"
                style={{ width: `${Math.max(0, Math.min(100, result.diagnosis.confidenceScore))}%` }}
              />
            </div>

            {/* Missing Data Callout */}
            {result.diagnosis.missingData.length > 0 && (
              <div className="mt-3 rounded border border-[#FFB703]/40 bg-[#1a1303]/85 p-3">
                <div className="font-mono text-[10px] font-semibold tracking-wider text-[#FFB703]">
                  MISSING DATA ({result.diagnosis.missingData.length})
                </div>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 font-mono text-[11px] text-[#F2DFB3]">
                  {result.diagnosis.missingData.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Exact Verbatim Evidence Lines */}
            <div className="mt-3">
              <div className="mb-1.5 font-mono text-[10px] font-semibold tracking-wider text-[#7A9E86]">
                EXACT EVIDENCE LINES ({result.diagnosis.evidenceLines.length})
              </div>
              <div className="space-y-1.5">
                {result.diagnosis.evidenceLines.map((line) => (
                  <div
                    key={`${line.lineNumber}-${line.category}`}
                    className="rounded border border-[#00FF66]/15 bg-[#020603] px-3 py-1.5 font-mono text-[11px]"
                  >
                    <div className="flex flex-wrap items-center gap-2 text-[10px]">
                      <span className="text-[#7A9E86]">Line {line.lineNumber}</span>
                      <span
                        className={
                          line.category === 'ERROR' || line.category === 'ALERT'
                            ? 'text-[#FF5E7A]'
                            : line.category === 'CHANGE'
                              ? 'text-[#00FF66]'
                              : 'text-[#D4FF00]'
                        }
                      >
                        [{line.category}]
                      </span>
                      {line.timestamp && <span className="text-[#5C8069]">{line.timestamp}</span>}
                    </div>
                    <div className="mt-0.5 break-all text-[#D6EEE0]">{line.text}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* 2. Remediation */}
          <div className="rounded-md border border-[#00FF66]/25 bg-[#030b05]/90 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#00FF66]/15 pb-2.5">
              <h3 className="text-sm font-bold text-[#E6F8EC]">2. Remediation (Draft Only — Never Executed)</h3>
              <span className={`rounded border px-2 py-0.5 font-mono text-[10px] font-semibold ${riskTone}`}>
                {result.remediation.risk} RISK
              </span>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="rounded border border-[#00FF66]/18 bg-[#040d06] p-3">
                <div className="font-mono text-[10px] font-semibold text-[#00FF66]">PROPOSED FIX</div>
                <p className="mt-1 text-xs leading-relaxed text-[#E6F8EC]">{result.remediation.proposedFix}</p>
              </div>
              <div className="rounded border border-[#00FF66]/18 bg-[#040d06] p-3">
                <div className="font-mono text-[10px] font-semibold text-[#D4FF00]">IMPACT & RISK DETAILS</div>
                <p className="mt-1 text-xs leading-relaxed text-[#C3E6CE]">{result.remediation.impact}</p>
                <p className="mt-1.5 font-mono text-[11px] text-[#8EB098]">{result.remediation.riskDetails}</p>
              </div>
              <div className="rounded border border-[#00FF66]/18 bg-[#040d06] p-3">
                <div className="font-mono text-[10px] font-semibold text-[#00FF66]">VALIDATION STEPS</div>
                <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-[#C3E6CE]">
                  {result.remediation.validationSteps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ul>
              </div>
              <div className="rounded border border-[#00FF66]/18 bg-[#040d06] p-3">
                <div className="font-mono text-[10px] font-semibold text-[#FF859A]">ROLLBACK</div>
                <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-[#C3E6CE]">
                  {result.remediation.rollback.map((step) => (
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
                <h3 className="text-sm font-bold text-[#E6F8EC]">3. Human Approval Gate</h3>
              </div>
              <span className={`rounded border px-2.5 py-0.5 font-mono text-[11px] font-semibold ${statusTone}`}>
                Status: {result.approval.status}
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
                value={reviewerNotes}
                onChange={(e) => setReviewerNotes(e.target.value)}
                placeholder="Review notes or info request..."
                className="rounded-md border border-[#00FF66]/22 bg-[#020703] px-3 py-2 font-mono text-xs text-[#E6F8EC] placeholder:text-[#4D7059] focus:border-[#00FF66]/65 focus:outline-none"
              />
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isSubmittingGate}
                onClick={() => void handleApprovalDecision('APPROVE')}
                className="flex items-center gap-1.5 rounded-md border border-[#00FF66]/55 bg-[#00FF66]/15 px-3.5 py-2 font-mono text-xs font-semibold text-[#00FF66] transition-colors hover:bg-[#00FF66]/25 disabled:opacity-50 cursor-pointer"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Approve
              </button>
              <button
                type="button"
                disabled={isSubmittingGate}
                onClick={() => void handleApprovalDecision('REJECT')}
                className="flex items-center gap-1.5 rounded-md border border-[#FF3355]/55 bg-[#FF3355]/15 px-3.5 py-2 font-mono text-xs font-semibold text-[#FF6B85] transition-colors hover:bg-[#FF3355]/25 disabled:opacity-50 cursor-pointer"
              >
                <XCircle className="h-3.5 w-3.5" />
                Reject
              </button>
              <button
                type="button"
                disabled={isSubmittingGate}
                onClick={() => void handleApprovalDecision('REQUEST_INFO')}
                className="flex items-center gap-1.5 rounded-md border border-[#D4FF00]/55 bg-[#D4FF00]/12 px-3.5 py-2 font-mono text-xs font-semibold text-[#D4FF00] transition-colors hover:bg-[#D4FF00]/22 disabled:opacity-50 cursor-pointer"
              >
                <HelpCircle className="h-3.5 w-3.5" />
                Request information
              </button>

              <span className="ml-auto font-mono text-[10.5px] text-[#7A9E86]">
                Read-only: 0 changes applied even after Approve
              </span>
            </div>

            {gateError && (
              <p className="mt-2 font-mono text-xs text-[#FF859A]">{gateError}</p>
            )}

            {result.approval.decidedAt && (
              <div className="mt-2.5 rounded border border-[#00FF66]/20 bg-[#040c06] px-3 py-2 font-mono text-[10.5px] text-[#C3E6CE]">
                Recorded by <strong>{result.approval.reviewerName}</strong> at {result.approval.decidedAt}
                {result.approval.auditHash ? ` · audit hash ${result.approval.auditHash}` : ''} · automatedExecution=false · mutationsApplied=0
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
