# Kinetix Pulse — Autonomous Read-Only Root Cause Analysis Agent

**Kinetix Pulse** is a full-stack, strictly read-only AI Root Cause Analysis platform designed around an **Observe -> Investigate -> Diagnose** multi-agent pipeline and a **Tactical Forensic Sonar** interface.

It works out-of-the-box with built-in telemetry simulation (zero external setup required) and optionally integrates server-side **Gemini** synthesis (`GEMINI_API_KEY`) via `@google/genai` Interactions API when configured.

---

## Architecture Diagram

```text
+-----------------------------------------------------------------------------+
|                    KINETIX PULSE FORENSIC SONAR UI                          |
|  [Top Sonar Command Bar]  [Read-Only Airgap Shield]  [Fault Simulator]      |
|  [5-Node Topology Radar]  [Live Recharts Telemetry]  [Reasoning Trace]      |
|  [Forensic Dossier + Confidence Ring + MD/JSON Export]  [Audit Inspector]   |
+------------------------------------+----------------------------------------+
                                     |  REST + Server-Sent Events (SSE)
                                     v
+-----------------------------------------------------------------------------+
|                           EXPRESS API SERVER                                |
|  /api/telemetry/state   /api/simulator/*   /api/investigate/stream          |
|  /api/audit             /api/guardrail/test  /api/samples                   |
+-------------+----------------------+------------------------+---------------+
              |                      |                        |
              v                      v                        v
    +------------------+   +------------------+    +--------------------+
    | /agents/observer |-->| /agents/         |--->| /agents/           |
    | Rolling Z-Score  |   | investigator     |    | diagnostician      |
    | & Thresholds     |   | Hypothesis Loop  |    | Calibrated Scoring |
    +------------------+   +--------+---------+    | + Gemini / Built-in|
                                    |              +--------------------+
                                    v
+-----------------------------------------------------------------------------+
|               READ-ONLY GUARDRAIL INTERCEPTOR (ZERO-MUTATION)               |
|  Allowlist: GET / HEAD / SELECT / SHOW / EXPLAIN / DESCRIBE / WITH          |
|  Blocked:   POST / PUT / DELETE / PATCH / INSERT / UPDATE / DROP / RESTART  |
|  Audit Log: Tamper-evident SHA-256 hash chain (prev_hash -> entry_hash)     |
+------------------------------------+----------------------------------------+
                                     |
        +----------------+-----------+-----------+----------------+
        v                v                       v                v
  [Prometheus]        [Loki]                  [Tempo]        [GitHub / PG]
  (GET metrics)     (GET logs)             (GET traces)     (GET diff / SELECT)
```

---

## 3-Step Quickstart Guide

1. **Install dependencies**
   ```bash
   npm install
   ```
2. **Start the full-stack server (port 3000)**
   ```bash
   npm run dev
   ```
   *(Optional)* Set `GEMINI_API_KEY` in your environment (or Secrets panel) to enable server-side `gemini-helium` diagnosis synthesis. Without a key, the built-in deterministic forensic engine produces complete calibrated dossiers automatically.
3. **Run a live investigation**
   - Pick any of the 3 fault scenarios in the top control ribbon.
   - Click **Trigger Anomaly** to stream the live `[OBSERVER] -> [INVESTIGATOR] -> [DIAGNOSTICIAN]` trace and watch the topology radar hop across dependencies.
   - Click **Test Write Block** to verify the Read-Only Guardrail Interceptor actively blocks mutating queries (`DROP TABLE`, `POST /restart`, `UPDATE`) and logs them to the SHA-256 audit chain.
   - Export the completed report as **`.md`** or **`.json`**.

---

## Read-Only Guardrail Interceptor (Zero-Mutation Architecture)

Every investigation connector in `/tools/readonly_connectors` routes through `guardrailInterceptor.executeReadOnly(...)` (`tools/readonly_connectors/guardrail.ts`):

- **Verb Allowlist:** HTTP connectors permit `GET` and `HEAD` only; SQL connectors require statements beginning with `SELECT`, `SHOW`, `EXPLAIN`, `DESCRIBE`, or `WITH`.
- **Mutation Blocking:** Regex and method checks reject `POST`, `PUT`, `DELETE`, `PATCH`, `INSERT`, `UPDATE`, `DROP`, `ALTER`, `TRUNCATE`, `GRANT`, `REVOKE`, `RESTART`, `KILL`, `FLUSHALL`, and stacked multi-statement SQL (`;`).
- **Tamper-Evident Hash Chain:** Every allowed **and** blocked invocation is recorded with `call_id`, `tool_name`, `target_system`, `query`, `mode: "READ_ONLY"`, `verified: true`, `prev_hash`, and `entry_hash` (`SHA-256`).
- **Live Verification:** The top bar badge (`READ-ONLY AIRGAP VERIFIED (0 MUTATIONS)`) tracks live verified calls and blocked attempts in real time.

---

## Pre-Generated Sample Reports

Evaluators can inspect sample outputs directly in `/samples`:

- `samples/incident_001_rca.json` — Structured JSON RCA dossier (`INC-2026-001`, 97% confidence)
- `samples/incident_001_rca.md` — Formatted Markdown forensic case report

---

## Level 02 Roadmap

1. **Live Production Connectors:** Drop-in adapters for Prometheus HTTP API, Loki, Jaeger/Tempo, GitHub Apps (read-only installation tokens), and read-replica PostgreSQL credentials.
2. **Multi-Incident Correlation:** Cross-incident graph memory comparing new anomaly signatures against historical resolved dossiers via vector embeddings.
3. **Human-in-the-Loop Runbook Approvals:** Optional ChatOps approval cards (Slack/Teams) to trigger rollback PRs while keeping the RCA agent itself strictly read-only.
4. **Automated Postmortem Publishing:** Signed immutable audit exports synced to S3 Object Lock / Confluence for SOC 2 and ISO 27001 compliance.
5. **Distributed Anomaly Detection:** Seasonal Holt-Winters / STL decomposition for low-noise detection across diurnal traffic patterns.
