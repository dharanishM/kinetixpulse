import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AuditEntry, ReasoningStep, ScenarioId, ServiceId, TelemetryStateResponse } from './shared/types.ts';
import { detectAnomaly } from './agents/observer/index.ts';
import { runInvestigation } from './agents/investigator/index.ts';
import { synthesizeCustomSignalDossier, synthesizeDiagnosis } from './agents/diagnostician/index.ts';
import {
  guardrailInterceptor,
  inferCommandMethod,
  ReadOnlyViolationError,
} from './tools/readonly_connectors/guardrail.ts';
import { analyzeDataFile, MAX_DATA_FILE_BYTES } from './shared/dataFileAnalysis.ts';
import { DATA_FILE_SAMPLES } from './data/fileAnalysisSamples.ts';
import { SCENARIOS, telemetryStore, THRESHOLDS } from './tools/readonly_connectors/telemetryStore.ts';

const VALID_SERVICES = new Set<ServiceId>([
  'api-gateway',
  'auth-service',
  'checkout-service',
  'payment-worker',
  'postgres-primary',
]);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const VALID_SCENARIOS = new Set<ScenarioId>([
  'cache-eviction',
  'unindexed-query',
  'payment-timeout',
  'upstream-rate-limit',
  'ambiguous-signal',
  'healthy-baseline',
]);

const MUTATION_TEST_PAYLOADS: Array<{
  query: string;
  method: AuditEntry['method'];
  target: string;
}> = [
  {
    query: 'DROP TABLE orders;',
    method: 'DDL',
    target: 'postgres-primary',
  },
  {
    query: 'POST /api/v1/pods/checkout-6f4a1-r8v2n/restart',
    method: 'POST',
    target: 'k8s/checkout-service',
  },
  {
    query: "UPDATE redis_config SET maxmemory = '32gb' WHERE env = 'prod'",
    method: 'SELECT',
    target: 'postgres-primary',
  },
];

let mutationTestIndex = 0;

// Tracks whether each analyzed Data File Analysis case established a root cause,
// so unestablished cases cannot receive APPROVE or REJECT decisions server-side.
const analyzedCaseEstablished = new Map<string, boolean>();

function hasLiveLlmKey(): boolean {
  const g = process.env.GEMINI_API_KEY;
  return Boolean(g && g !== 'MY_GEMINI_API_KEY' && g.trim().length > 10);
}

function buildState(): TelemetryStateResponse {
  const history = telemetryStore.getHistory();
  const activeScenario = telemetryStore.getActiveScenario();
  const latestAnomaly = detectAnomaly(history);
  return {
    status: !activeScenario || activeScenario === 'healthy-baseline' ? 'NOMINAL' : 'ANOMALY_ACTIVE',
    activeScenario,
    scenarios: SCENARIOS,
    history,
    nodes: telemetryStore.getNodes(),
    edges: telemetryStore.getEdges(),
    thresholds: THRESHOLDS,
    latestAnomaly: latestAnomaly.detected ? latestAnomaly : null,
    auditSummary: guardrailInterceptor.getSummary(),
    llmProviderAvailable: hasLiveLlmKey(),
  };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, mode: 'READ_ONLY', service: 'kinetix-pulse' });
  });

  app.get('/api/telemetry/state', (_req, res) => {
    telemetryStore.tick();
    res.json(buildState());
  });

  app.post('/api/simulator/trigger', (req, res) => {
    const rawScenario = String(req.body?.scenario ?? 'cache-eviction') as ScenarioId;
    if (!VALID_SCENARIOS.has(rawScenario)) {
      res.status(400).json({ error: 'Invalid scenario identifier.' });
      return;
    }
    telemetryStore.triggerScenario(rawScenario);
    res.json(buildState());
  });

  app.post('/api/simulator/reset', (_req, res) => {
    telemetryStore.resetBaseline();
    res.json(buildState());
  });

  app.get('/api/audit', (_req, res) => {
    res.json({
      entries: guardrailInterceptor.getEntries(),
      summary: guardrailInterceptor.getSummary(),
    });
  });

  app.post('/api/guardrail/test', async (req, res) => {
    const customCommand =
      typeof req.body?.command === 'string' ? req.body.command.trim().slice(0, 400) : '';

    let payload: { query: string; method: AuditEntry['method']; target: string };
    if (customCommand.length > 0) {
      payload = {
        query: customCommand,
        method: inferCommandMethod(customCommand),
        target: customCommand.toLowerCase().includes('kubectl')
          ? 'k8s/cluster-api'
          : customCommand.toLowerCase().includes('http') || customCommand.startsWith('/') || /^(POST|PUT|DELETE|PATCH|GET)\b/i.test(customCommand)
            ? 'api/control-plane'
            : 'postgres-primary',
      };
    } else {
      payload = MUTATION_TEST_PAYLOADS[mutationTestIndex % MUTATION_TEST_PAYLOADS.length];
      mutationTestIndex += 1;
    }

    try {
      const safeResult = await guardrailInterceptor.executeReadOnly({
        tool_name: 'guardrail.firewall_test',
        target_system: payload.target,
        method: payload.method,
        query: payload.query,
        executor: () => ({ validated: true }),
      });
      res.status(200).json({
        blocked: false,
        statusCode: 200,
        reason: 'Passed Read-Only Airgap validation (strictly read-only GET/SELECT query; not executed against production).',
        auditEntry: safeResult.audit,
        summary: guardrailInterceptor.getSummary(),
      });
    } catch (err) {
      if (err instanceof ReadOnlyViolationError) {
        res.status(200).json({
          blocked: true,
          statusCode: 403,
          reason: err.message,
          auditEntry: err.auditEntry,
          summary: guardrailInterceptor.getSummary(),
        });
        return;
      }
      res.status(500).json({ error: 'Unexpected guardrail error.' });
    }
  });

  app.get('/api/samples', (_req, res) => {
    const samplesDir = path.resolve(__dirname, 'samples');
    const jsonPath = path.resolve(samplesDir, 'incident_001_rca.json');
    const mdPath = path.resolve(samplesDir, 'incident_001_rca.md');
    if (!jsonPath.startsWith(samplesDir + path.sep) || !mdPath.startsWith(samplesDir + path.sep)) {
      res.status(400).json({ error: 'Invalid sample path.' });
      return;
    }
    const json = fs.existsSync(jsonPath) ? JSON.parse(fs.readFileSync(jsonPath, 'utf-8')) : null;
    const markdown = fs.existsSync(mdPath) ? fs.readFileSync(mdPath, 'utf-8') : null;
    res.json({ json, markdown });
  });

  // Server-Sent Events stream for real-time Observe -> Investigate -> Diagnose execution
  app.post('/api/investigate/stream', async (req, res) => {
    const requested = String(req.body?.scenario ?? telemetryStore.getActiveScenario() ?? 'cache-eviction') as ScenarioId;
    if (!VALID_SCENARIOS.has(requested)) {
      res.status(400).json({ error: 'Invalid scenario identifier.' });
      return;
    }

    if (telemetryStore.getActiveScenario() !== requested) {
      telemetryStore.triggerScenario(requested);
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (event: string, data: unknown) => {
      if (res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    const partialTelemetry = Boolean(req.body?.partialTelemetry);
    try {
      sendEvent('stage', { stage: 1, label: 'Signal Ingestion (Read-Only)' });
      await delay(140);

      const detectStart = Date.now();
      sendEvent('stage', { stage: 2, label: 'Anomaly Detection' });
      const anomaly = detectAnomaly(telemetryStore.getHistory());
      const mttdMs = Math.max(42, Date.now() - detectStart + Math.floor(85 + Math.random() * 45));
      sendEvent('state', buildState());
      await delay(140);

      if (!anomaly.detected) {
        sendEvent('no_incident', {
          status: 'NO_INCIDENT',
          anomaly,
          message: 'No fault detected. All monitored signals remain within rolling 3σ envelopes — zero incidents raised.',
        });
        sendEvent('done', { ok: true, noIncident: true });
        return;
      }

      sendEvent('stage', { stage: 3, label: 'Root Cause Diagnosis (Level 1)' });
      const investStart = Date.now();
      const bundle = await runInvestigation(requested, anomaly, async (step, audit) => {
        sendEvent('step', {
          step,
          audit,
          auditSummary: guardrailInterceptor.getSummary(),
        });
        await delay(280);
      });
      const mttiMs = Math.max(320, Date.now() - investStart);

      sendEvent('stage', { stage: 4, label: 'Remediation & Risk Modeling (Level 2)' });
      const dossier = await synthesizeDiagnosis(bundle, { mttdMs, mttiMs }, { partialTelemetry });
      await delay(240);

      sendEvent('stage', { stage: 5, label: 'Human Approval Gate (HARD STOP)' });
      sendEvent('dossier', {
        dossier,
        auditSummary: guardrailInterceptor.getSummary(),
        auditEntries: guardrailInterceptor.getEntries(),
      });
      sendEvent('done', { ok: true });
    } catch (err) {
      sendEvent('error', {
        message: err instanceof Error ? err.message : 'Investigation failed.',
      });
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  // Level 02 Readiness: Custom pasted log / JSON metric spike analyzer (strictly read-only)
  app.post('/api/investigate/custom', async (req, res) => {
    const rawPayload = typeof req.body?.payload === 'string' ? req.body.payload.trim() : '';
    const requestedService = String(req.body?.service ?? 'checkout-service') as ServiceId;
    const targetService: ServiceId = VALID_SERVICES.has(requestedService)
      ? requestedService
      : 'checkout-service';

    if (rawPayload.length < 8) {
      res.status(400).json({ error: 'Paste at least 8 characters of raw log or JSON metric telemetry.' });
      return;
    }
    if (rawPayload.length > 32768) {
      res.status(400).json({ error: 'Payload exceeds 32 KB safety limit.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (event: string, data: unknown) => {
      if (res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      sendEvent('stage', { stage: 1, label: 'Signal Ingestion (Read-Only)' });
      const startDetect = Date.now();
      const firstLine = rawPayload.split('\n')[0].slice(0, 110);
      const step1: ReasoningStep = {
        id: 'custom-step-1',
        index: 1,
        agent: 'OBSERVER',
        phase: 'OBSERVE',
        title: `Custom signal ingested for ${targetService}`,
        detail: `Parsed ${rawPayload.length} bytes (read-only buffer). Leading signal: ${firstLine}`,
        serviceFocus: targetService,
        outcome: 'alert',
        timestamp: new Date().toISOString(),
        durationMs: 18,
      };
      const mttdMs = Math.max(24, Date.now() - startDetect + 38);
      sendEvent('stage', { stage: 2, label: 'Anomaly Detection' });
      sendEvent('step', { step: step1, auditSummary: guardrailInterceptor.getSummary() });
      await delay(240);

      sendEvent('stage', { stage: 3, label: 'Root Cause Diagnosis (Level 1)' });
      const investStart = Date.now();
      const readAudit = await guardrailInterceptor.executeReadOnly({
        tool_name: 'signal.ingest_readonly',
        target_system: `custom/${targetService}`,
        method: 'GET',
        query: `GET /internal/signal-buffer?service=${targetService}&bytes=${rawPayload.length}&mode=sandbox`,
        executor: () => ({ ok: true }),
      });

      const step2: ReasoningStep = {
        id: 'custom-step-2',
        index: 2,
        agent: 'INVESTIGATOR',
        phase: 'QUERY',
        title: 'Verified read-only sandboxing & extracted forensic tokens',
        detail: `Read-Only Airgap accepted payload via ${readAudit.audit.call_id}. Zero target systems contacted or mutated.`,
        serviceFocus: targetService,
        hopFrom: 'api-gateway',
        hopTo: targetService,
        toolName: readAudit.audit.tool_name,
        callId: readAudit.audit.call_id,
        outcome: 'clue',
        timestamp: new Date().toISOString(),
        durationMs: readAudit.audit.duration_ms,
      };
      sendEvent('step', {
        step: step2,
        audit: readAudit.audit,
        auditSummary: guardrailInterceptor.getSummary(),
      });
      await delay(260);

      sendEvent('stage', { stage: 4, label: 'Remediation & Risk Modeling (Level 2)' });
      const step3: ReasoningStep = {
        id: 'custom-step-3',
        index: 3,
        agent: 'DIAGNOSTICIAN',
        phase: 'SYNTHESIZE',
        title: 'Synthesizing Level 1 diagnosis & Level 2 approval package',
        detail: 'Classifying anomaly signature, calibrated risk model, and human-approved remediation draft.',
        serviceFocus: targetService,
        outcome: 'confirmed',
        timestamp: new Date().toISOString(),
        durationMs: 32,
      };
      sendEvent('step', { step: step3, auditSummary: guardrailInterceptor.getSummary() });
      await delay(220);

      const mttiMs = Math.max(280, Date.now() - investStart);
      const dossier = await synthesizeCustomSignalDossier({
        rawPayload,
        targetService,
        mttdMs,
        mttiMs,
      });

      sendEvent('stage', { stage: 5, label: 'Human Approval Gate (HARD STOP)' });
      sendEvent('dossier', {
        dossier,
        auditSummary: guardrailInterceptor.getSummary(),
        auditEntries: guardrailInterceptor.getEntries(),
      });
      sendEvent('done', { ok: true });
    } catch (err) {
      sendEvent('error', {
        message: err instanceof Error ? err.message : 'Custom signal analysis failed.',
      });
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  // Level 2 Mandatory Human Approval Gate — records sign-off or rejection in the tamper-evident audit chain.
  // Strictly zero automated infrastructure mutations occur on approval.
  app.post('/api/approval/decision', (req, res) => {
    const incidentId =
      typeof req.body?.incidentId === 'string' ? req.body.incidentId.trim().slice(0, 64) : '';
    const decisionRaw = String(req.body?.decision ?? '').toUpperCase();
    const approverName =
      typeof req.body?.approverName === 'string' ? req.body.approverName.trim().slice(0, 100) : '';
    const reviewerNotes =
      typeof req.body?.reviewerNotes === 'string' ? req.body.reviewerNotes.trim().slice(0, 600) : '';

    if (!incidentId) {
      res.status(400).json({ error: 'Missing incident identifier.' });
      return;
    }
    if (decisionRaw !== 'APPROVE' && decisionRaw !== 'REJECT') {
      res.status(400).json({ error: 'Decision must be APPROVE or REJECT.' });
      return;
    }
    if (!approverName) {
      res.status(400).json({ error: 'Approver name is required to sign off or reject.' });
      return;
    }
    if (decisionRaw === 'REJECT' && !reviewerNotes) {
      res.status(400).json({ error: 'Provide a rejection reason in Reviewer Notes before requesting re-analysis.' });
      return;
    }

    const auditEntry = guardrailInterceptor.recordHumanDecision({
      incidentId,
      decision: decisionRaw,
      approverName,
      notes: reviewerNotes || 'Approved for manual operator handoff.',
    });

    const record = {
      status:
        decisionRaw === 'APPROVE'
          ? ('APPROVED_FOR_MANUAL_HANDOFF' as const)
          : ('REJECTED_REANALYSIS_REQUESTED' as const),
      approver_name: approverName,
      reviewer_notes: reviewerNotes || null,
      decided_at: auditEntry.timestamp,
      decision_hash: auditEntry.entry_hash,
      automated_execution: false as const,
      rejection_reason: decisionRaw === 'REJECT' ? reviewerNotes : null,
    };

    res.status(200).json({
      approval: record,
      auditEntry,
      auditSummary: guardrailInterceptor.getSummary(),
      auditEntries: guardrailInterceptor.getEntries(),
    });
  });

  // Read-only Data File Analysis routes (.log, .txt, .csv, .json, max 1 MB)
  app.get('/api/data-analysis/samples', (_req, res) => {
    res.json({ samples: DATA_FILE_SAMPLES });
  });

  app.post('/api/data-analysis/analyze', async (req, res) => {
    const content = typeof req.body?.content === 'string' ? req.body.content : '';
    const filename = typeof req.body?.filename === 'string' ? req.body.filename.trim().slice(0, 180) : undefined;
    const byteSize = Buffer.byteLength(content, 'utf8');

    if (byteSize > MAX_DATA_FILE_BYTES) {
      res.status(413).json({
        error: `File is too large (${(byteSize / (1024 * 1024)).toFixed(2)} MB). Maximum allowed size is 1.00 MB.`,
      });
      return;
    }

    try {
      const safeLabel = (filename || 'pasted-input').replace(/[^a-zA-Z0-9._-]/g, '_');
      const { data, audit } = await guardrailInterceptor.executeReadOnly({
        tool_name: 'data_file.analyze_readonly',
        target_system: `upload/${safeLabel}`,
        method: 'GET',
        query: `GET /internal/data-analysis/parse?file=${safeLabel}&bytes=${byteSize}&mode=sandbox`,
        executor: () => analyzeDataFile(content, filename),
      });

      if (!data.ok) {
        res.status(400).json({ error: data.error, auditEntry: audit, auditSummary: guardrailInterceptor.getSummary() });
        return;
      }

      for (const c of data.result.cases) {
        analyzedCaseEstablished.set(c.caseId, Boolean(c.diagnosis?.rootCauseEstablished));
      }
      if (analyzedCaseEstablished.size > 2000) {
        const oldestKey = analyzedCaseEstablished.keys().next().value;
        if (oldestKey) analyzedCaseEstablished.delete(oldestKey);
      }

      res.status(200).json({
        result: data.result,
        auditEntry: audit,
        auditSummary: guardrailInterceptor.getSummary(),
        auditEntries: guardrailInterceptor.getEntries(),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to analyze uploaded data file.',
      });
    }
  });

  app.post('/api/data-analysis/decision', (req, res) => {
    const reportId =
      typeof req.body?.reportId === 'string' ? req.body.reportId.trim().slice(0, 80) : '';
    const rawDecision = String(req.body?.decision ?? '').toUpperCase();
    const reviewerName =
      typeof req.body?.reviewerName === 'string' ? req.body.reviewerName.trim().slice(0, 100) : '';
    const notes =
      typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 600) : '';

    if (!reportId) {
      res.status(400).json({ error: 'Missing analysis report ID.' });
      return;
    }
    if (rawDecision !== 'APPROVE' && rawDecision !== 'REJECT' && rawDecision !== 'REQUEST_INFO') {
      res.status(400).json({ error: 'Decision must be APPROVE, REJECT, or REQUEST_INFO.' });
      return;
    }

    const established = analyzedCaseEstablished.get(reportId);
    if (established === false && rawDecision !== 'REQUEST_INFO') {
      res.status(400).json({
        error: 'Root cause is not established for this case. Only "Request information" is allowed.',
      });
      return;
    }

    const safeReviewer = reviewerName || 'Operator';
    const auditEntry = guardrailInterceptor.recordHumanDecision({
      incidentId: reportId,
      decision: rawDecision,
      approverName: safeReviewer,
      notes:
        notes ||
        (rawDecision === 'APPROVE'
          ? 'Approved for manual handoff (zero changes executed).'
          : rawDecision === 'REQUEST_INFO'
            ? 'Requested additional evidence before deciding.'
            : 'Rejected proposed draft.'),
    });

    const status =
      rawDecision === 'APPROVE'
        ? 'Approved (Manual Handoff Only)'
        : rawDecision === 'REQUEST_INFO'
          ? 'Information Requested'
          : 'Rejected';

    res.status(200).json({
      approval: {
        status,
        reviewerName: safeReviewer,
        notes: notes || null,
        decidedAt: auditEntry.timestamp,
        auditHash: auditEntry.entry_hash,
        automatedExecution: false as const,
        mutationsApplied: 0 as const,
      },
      auditEntry,
      auditSummary: guardrailInterceptor.getSummary(),
      auditEntries: guardrailInterceptor.getEntries(),
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT ?? 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`Kinetix Pulse server listening on http://localhost:${port} (read-only airgap active)`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Kinetix Pulse server:', err);
  process.exit(1);
});
