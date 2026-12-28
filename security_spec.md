# Kinetix Pulse — Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants

1. **Global Default-Deny**: No collection or document is readable or writable unless explicitly matched and verified.
2. **Owner Isolation & PII Protection**:
   - `/users/{userId}` contains `email` (PII). Strictly restricted to `request.auth.uid == userId` for both `read` (`get`) and `write` (`create`, `update`, `delete`). `allow list: if false;` prevents user enumeration.
   - `/incidents/{incidentId}`, `/audit_logs/{entryId}`, and `/custom_signals/{signalId}` require `resource.data.ownerUid == request.auth.uid` on `get`, `list`, `update`, and `delete`, and `request.resource.data.ownerUid == request.auth.uid` on `create`.
3. **Immutable Ownership & Temporal Integrity**:
   - `ownerUid`, `incident_id`, `call_id`, and `createdAt` cannot be modified after creation.
   - `createdAt == request.time` on `create`; `updatedAt == request.time` (or `lastLoginAt == request.time`) on `update`.
4. **Strict Role Hardening**:
   - `users/{userId}.role` is strictly locked to `'operator'` on create and immutable on update. No client can self-assign `admin` or privileged roles.
5. **Read-Only Safety Invariant**:
   - `incidents/{incidentId}.read_only` must always be `true`.
   - `audit_logs/{entryId}.mode` must always be `'READ_ONLY'`.
6. **Terminal State Protection (Human Approval Gate)**:
   - Once an incident's `human_approval.status` reaches `'APPROVED_FOR_MANUAL_HANDOFF'`, subsequent updates cannot revert `human_approval.status` back to pending or rejected; only `operator_notes` or `scenario_title` edits remain allowed.
7. **Shadow Field & Payload Poisoning Protection**:
   - Every `create` enforces `hasAll(...) && hasOnly(...)`.
   - Every `update` validates the full incoming document via `isValid[Entity](incoming())` AND enforces action-scoped `affectedKeys().hasOnly(...)`.
   - Every string and list has explicit `.size()` bounds synchronized verbatim with `firebase-blueprint.json`.
   - Every document ID path variable is guarded by `isValidId(id)` (`^[a-zA-Z0-9_-]+$`, `<= 128` chars) on single-document operations.

## 2. The "Dirty Dozen" Adversarial Payloads

| # | Target | Attack Vector | Expected Result |
|---|--------|---------------|-----------------|
| 1 | `/users/victimUid` | Unauthenticated `get` or `list` | `PERMISSION_DENIED` |
| 2 | `/users/alice` | Authenticated `bob` reading `alice`'s email PII | `PERMISSION_DENIED` |
| 3 | `/users/alice` | `create` with `{ role: "admin" }` (privilege escalation) | `PERMISSION_DENIED` |
| 4 | `/users/alice` | `update` injecting ghost field `{ isVerified: true }` (Shadow Update) | `PERMISSION_DENIED` |
| 5 | `/incidents/inc-1` | `create` with spoofed `ownerUid: "victim"` | `PERMISSION_DENIED` |
| 6 | `/incidents/inc-1` | `create` with `read_only: false` | `PERMISSION_DENIED` |
| 7 | `/incidents/<1.5KB-junk>` | ID poisoning attack on document path | `PERMISSION_DENIED` |
| 8 | `/incidents/inc-1` | `list` without `where('ownerUid', '==', uid)` | `PERMISSION_DENIED` |
| 9 | `/incidents/inc-1` | `update` changing `human_approval.status` after `'APPROVED_FOR_MANUAL_HANDOFF'` | `PERMISSION_DENIED` |
| 10 | `/incidents/inc-1` | `update` mutating `confidence_score` to `"999"` (Value Poisoning) | `PERMISSION_DENIED` |
| 11 | `/audit_logs/aud-1` | `create` with `mode: "READ_WRITE"` or forged `createdAt` | `PERMISSION_DENIED` |
| 12 | `/custom_signals/sig-1` | `create` with `payload` exceeding `32768` chars (DoW exhaustion) | `PERMISSION_DENIED` |

## 3. Manual / Emulator Verification Plan
Run the accompanying `firestore.rules` against the Firebase Local Emulator Suite (or ESLint security rules plugin) and verify all 12 payloads return `PERMISSION_DENIED`.
