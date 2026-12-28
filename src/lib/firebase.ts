import { initializeApp } from 'firebase/app';
import { getAuth, type User } from 'firebase/auth';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getFirestore,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type {
  ApprovalRecord,
  AuditEntry,
  RCADossier,
  ServiceId,
} from '../../shared/types.ts';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export const FIREBASE_DATABASE_ID = firebaseConfig.firestoreDatabaseId;

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function formatReadableFirestoreError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  let extracted = raw;
  try {
    const parsed = JSON.parse(raw) as { error?: string };
    if (parsed.error) extracted = parsed.error;
  } catch {
    // Plain error message
  }
  if (extracted.includes('Quota exceeded')) {
    return 'Firestore daily free-tier quota exceeded. Quota resets daily at midnight Pacific.';
  }
  if (extracted.includes('permission-denied') || extracted.includes('Missing or insufficient permissions')) {
    return auth.currentUser && !auth.currentUser.emailVerified
      ? 'Please verify your email address before saving or modifying records in Firestore.'
      : 'Firestore permission denied. Verify you are signed in with a verified account.';
  }
  if (extracted.includes('the client is offline')) {
    return 'Unable to reach Firestore (client offline). Check network connectivity and Firebase configuration.';
  }
  return extracted;
}

// Startup connectivity probe
let connectionChecked = false;
export async function testConnection(): Promise<void> {
  if (connectionChecked) return;
  connectionChecked = true;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration: client is offline.');
    }
  }
}

void testConnection();

// ---------------------------------------------------------------------------
// Blueprint-Synchronized Sanitization Constants
// ---------------------------------------------------------------------------

const VALID_ID_RE = /^[a-zA-Z0-9_-]+$/;

function sanitizeDocId(raw: string, fallbackPrefix: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  if (cleaned.length >= 3 && VALID_ID_RE.test(cleaned)) {
    return cleaned;
  }
  return `${fallbackPrefix}-${Date.now()}`;
}

function clampStr(value: unknown, maxLen: number, fallback = ''): string {
  const s = typeof value === 'string' ? value : fallback;
  return s.slice(0, maxLen);
}

function stripUndefined<T>(obj: T): T {
  return JSON.parse(JSON.stringify(obj)) as T;
}

function toIsoString(val: unknown): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

// ---------------------------------------------------------------------------
// Persisted Record Interfaces
// ---------------------------------------------------------------------------

export interface PersistedIncidentRecord extends RCADossier {
  ownerUid: string;
  operator_notes: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface PersistedAuditEntry extends AuditEntry {
  ownerUid: string;
  createdAtIso: string;
}

export interface PersistedCustomSignal {
  id: string;
  ownerUid: string;
  service: ServiceId;
  payload: string;
  incident_id: string;
  notes: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface PersistedUserProfile {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string;
  provider: 'google.com' | 'password';
  role: 'operator';
  createdAtIso: string;
  lastLoginAtIso: string;
}

export type ActivityAction =
  | 'LOGIN'
  | 'REGISTER'
  | 'INVESTIGATION_SAVED'
  | 'CUSTOM_SIGNAL_SUBMITTED'
  | 'INCIDENT_UPDATED'
  | 'INCIDENT_DELETED'
  | 'APPROVAL_DECISION'
  | 'FIREWALL_TEST'
  | 'REPORT_EXPORTED';

export interface PersistedActivityLog {
  id: string;
  ownerUid: string;
  action: ActivityAction;
  summary: string;
  targetId: string;
  createdAtIso: string;
}

export interface PersistedAdminGrant {
  uid: string;
  grantedBy: string;
  note: string;
  createdAtIso: string;
}

export const BOOTSTRAPPED_ADMIN_EMAIL = 'dharanish.gt650@gmail.com';

// ---------------------------------------------------------------------------
// 1. User Profile CRUD (/users/{uid})
// ---------------------------------------------------------------------------

const inFlightProfileSyncs = new Map<string, Promise<void>>();

export async function upsertUserProfile(
  user: User,
  providerOverride?: 'google.com' | 'password',
): Promise<void> {
  const existingFlight = inFlightProfileSyncs.get(user.uid);
  if (existingFlight) {
    return existingFlight;
  }

  const syncPromise = (async () => {
    const path = `users/${user.uid}`;
    const ref = doc(db, 'users', user.uid);
    const email = clampStr(user.email, 320);
    if (!email) return;

    const displayName =
      clampStr(user.displayName?.trim() || email.split('@')[0], 120, 'Operator') || 'Operator';
    const photoURL = user.photoURL ? clampStr(user.photoURL, 1000) : undefined;
    const provider: 'google.com' | 'password' =
      providerOverride ??
      (user.providerData.some((p) => p.providerId === 'google.com') ? 'google.com' : 'password');

    let currentOp: OperationType = OperationType.WRITE;
    try {
      await runTransaction(db, async (tx) => {
        currentOp = OperationType.GET;
        const existingSnap = await tx.get(ref);
        if (!existingSnap.exists()) {
          currentOp = OperationType.CREATE;
          const payload: Record<string, unknown> = {
            uid: user.uid,
            email,
            displayName,
            provider,
            role: 'operator',
            createdAt: serverTimestamp(),
            lastLoginAt: serverTimestamp(),
          };
          if (photoURL) payload.photoURL = photoURL;
          tx.set(ref, payload);
        } else {
          currentOp = OperationType.UPDATE;
          const existingData = existingSnap.data();
          const updatePayload: Record<string, unknown> = {
            lastLoginAt: serverTimestamp(),
          };
          if (existingData.displayName !== displayName) {
            updatePayload.displayName = displayName;
          }
          if (photoURL && existingData.photoURL !== photoURL) {
            updatePayload.photoURL = photoURL;
          }
          tx.update(ref, updatePayload);
        }
      });
    } catch (error) {
      handleFirestoreError(error, currentOp, path);
    }
  })().finally(() => {
    inFlightProfileSyncs.delete(user.uid);
  });

  inFlightProfileSyncs.set(user.uid, syncPromise);
  return syncPromise;
}

export async function checkIsAdmin(user: User | null): Promise<boolean> {
  if (!user || !user.emailVerified) return false;
  if (user.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL) return true;
  try {
    const snap = await getDoc(doc(db, 'admins', user.uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function grantAdminAccess(
  targetUid: string,
  grantedByUid: string,
  note = 'Granted via Kinetix Pulse Admin Console',
): Promise<void> {
  const safeId = sanitizeDocId(targetUid, 'USR');
  const path = `admins/${safeId}`;
  try {
    await setDoc(doc(db, 'admins', safeId), {
      uid: safeId,
      grantedBy: grantedByUid,
      note: clampStr(note, 240, 'Granted via Admin Console'),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function revokeAdminAccess(targetUid: string): Promise<void> {
  const safeId = sanitizeDocId(targetUid, 'USR');
  const path = `admins/${safeId}`;
  try {
    await deleteDoc(doc(db, 'admins', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function logActivityEvent(input: {
  ownerUid: string;
  action: ActivityAction;
  summary: string;
  targetId?: string;
}): Promise<void> {
  const path = 'activity_logs';
  try {
    await addDoc(collection(db, path), {
      ownerUid: input.ownerUid,
      action: input.action,
      summary: clampStr(input.summary, 240, input.action),
      targetId: clampStr(input.targetId ?? '', 128),
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal analytics telemetry write; avoid interrupting primary user actions
  }
}

export function subscribeAllUsers(
  onData: (users: PersistedUserProfile[]) => void,
  onError: (err: unknown) => void,
): Unsubscribe {
  const path = 'users';
  const q = query(collection(db, path), limit(100));
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((snap) => {
        const data = snap.data();
        return {
          uid: String(data.uid),
          email: String(data.email),
          displayName: String(data.displayName),
          photoURL: typeof data.photoURL === 'string' ? data.photoURL : undefined,
          provider: data.provider === 'google.com' ? 'google.com' : 'password',
          role: 'operator' as const,
          createdAtIso: toIsoString(data.createdAt),
          lastLoginAtIso: toIsoString(data.lastLoginAt),
        } satisfies PersistedUserProfile;
      });
      items.sort((a, b) => b.lastLoginAtIso.localeCompare(a.lastLoginAtIso));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    },
  );
}

export function subscribeAdminGrants(
  onData: (grants: PersistedAdminGrant[]) => void,
  onError: (err: unknown) => void,
): Unsubscribe {
  const path = 'admins';
  const q = query(collection(db, path), limit(50));
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((snap) => {
        const data = snap.data();
        return {
          uid: String(data.uid),
          grantedBy: String(data.grantedBy),
          note: typeof data.note === 'string' ? data.note : '',
          createdAtIso: toIsoString(data.createdAt),
        } satisfies PersistedAdminGrant;
      });
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    },
  );
}

export function subscribeActivityLogs(
  ownerUid: string,
  isAdmin: boolean,
  onData: (items: PersistedActivityLog[]) => void,
  onError: (err: unknown) => void,
): Unsubscribe {
  const path = 'activity_logs';
  const q = isAdmin
    ? query(collection(db, path), limit(200))
    : query(collection(db, path), where('ownerUid', '==', ownerUid), limit(200));
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((snap) => {
        const data = snap.data();
        return {
          id: snap.id,
          ownerUid: String(data.ownerUid),
          action: data.action as ActivityAction,
          summary: String(data.summary),
          targetId: typeof data.targetId === 'string' ? data.targetId : '',
          createdAtIso: toIsoString(data.createdAt),
        } satisfies PersistedActivityLog;
      });
      items.sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    },
  );
}

export async function getUserProfile(uid: string): Promise<PersistedUserProfile | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      uid: String(data.uid),
      email: String(data.email),
      displayName: String(data.displayName),
      photoURL: typeof data.photoURL === 'string' ? data.photoURL : undefined,
      provider: data.provider === 'google.com' ? 'google.com' : 'password',
      role: 'operator',
      createdAtIso: toIsoString(data.createdAt),
      lastLoginAtIso: toIsoString(data.lastLoginAt),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

// ---------------------------------------------------------------------------
// 2. Incidents CRUD (/incidents/{incidentId})
// ---------------------------------------------------------------------------

function buildIncidentCreatePayload(
  dossier: RCADossier,
  ownerUid: string,
  operatorNotes: string,
): Record<string, unknown> {
  const incidentId = sanitizeDocId(dossier.incident_id, 'INC');
  const cleanDossier = stripUndefined(dossier);

  const whereObj = {
    service: cleanDossier.where.service,
    endpoint_or_table: clampStr(cleanDossier.where.endpoint_or_table, 240, 'unknown'),
    pod: clampStr(cleanDossier.where.pod, 160, 'unknown'),
    region: clampStr(cleanDossier.where.region, 80, 'us-east-1'),
  };

  const humanApproval: ApprovalRecord = {
    status: cleanDossier.human_approval.status,
    approver_name: cleanDossier.human_approval.approver_name
      ? clampStr(cleanDossier.human_approval.approver_name, 120)
      : null,
    reviewer_notes: cleanDossier.human_approval.reviewer_notes
      ? clampStr(cleanDossier.human_approval.reviewer_notes, 1500)
      : null,
    decided_at: cleanDossier.human_approval.decided_at
      ? clampStr(cleanDossier.human_approval.decided_at, 64)
      : null,
    decision_hash: cleanDossier.human_approval.decision_hash
      ? clampStr(cleanDossier.human_approval.decision_hash, 128)
      : null,
    automated_execution: false,
    ...(cleanDossier.human_approval.rejection_reason
      ? { rejection_reason: clampStr(cleanDossier.human_approval.rejection_reason, 1500) }
      : {}),
  };

  return {
    incident_id: incidentId,
    ownerUid,
    scenario_id: cleanDossier.scenario_id,
    scenario_title: clampStr(cleanDossier.scenario_title, 200, 'Untitled Incident'),
    generated_at: clampStr(cleanDossier.generated_at, 64, new Date().toISOString()),
    severity: cleanDossier.severity === 'CRITICAL' ? 'CRITICAL' : 'HIGH',
    synthesis_engine:
      cleanDossier.synthesis_engine === 'gemini-helium'
        ? 'gemini-helium'
        : 'deterministic-forensic',
    read_only: true,
    partial_telemetry: Boolean(cleanDossier.partial_telemetry),
    custom_input: Boolean(cleanDossier.custom_input),
    mttd_ms: Math.max(0, Math.min(86400000, Number(cleanDossier.mttd_ms) || 0)),
    mtti_ms: Math.max(0, Math.min(86400000, Number(cleanDossier.mtti_ms) || 0)),
    what: clampStr(cleanDossier.what, 2000, 'Root cause detected.'),
    where: whereObj,
    why: clampStr(cleanDossier.why, 4000, 'Detailed telemetry correlation completed.'),
    confidence_score: Math.max(0, Math.min(100, Number(cleanDossier.confidence_score) || 0)),
    confidence_breakdown: (cleanDossier.confidence_breakdown || []).slice(0, 10),
    evidence_pins: (cleanDossier.evidence_pins || []).slice(0, 20),
    ruled_out: (cleanDossier.ruled_out || []).slice(0, 10),
    remediation_steps: (cleanDossier.remediation_steps || []).slice(0, 10),
    supporting_logs: (cleanDossier.supporting_logs || []).slice(0, 50),
    metric_deltas: (cleanDossier.metric_deltas || []).slice(0, 25),
    commit_diff: cleanDossier.commit_diff ?? null,
    traces: (cleanDossier.traces || []).slice(0, 50),
    read_only_guarantee: cleanDossier.read_only_guarantee,
    approval_package: cleanDossier.approval_package,
    human_approval: humanApproval,
    operator_notes: clampStr(operatorNotes, 2000),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

export async function saveIncidentRecord(
  dossier: RCADossier,
  ownerUid: string,
  operatorNotes = '',
): Promise<string> {
  const incidentId = sanitizeDocId(dossier.incident_id, 'INC');
  const path = `incidents/${incidentId}`;
  try {
    const ref = doc(db, 'incidents', incidentId);
    const existingSnap = await getDoc(ref);
    if (!existingSnap.exists()) {
      await setDoc(ref, buildIncidentCreatePayload(dossier, ownerUid, operatorNotes));
    }
    return incidentId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateIncidentMetadata(
  incidentId: string,
  updates: { scenario_title: string; operator_notes: string },
): Promise<void> {
  const safeId = sanitizeDocId(incidentId, 'INC');
  const path = `incidents/${safeId}`;
  try {
    const ref = doc(db, 'incidents', safeId);
    await updateDoc(ref, {
      scenario_title: clampStr(updates.scenario_title.trim(), 200, 'Untitled Incident'),
      operator_notes: clampStr(updates.operator_notes.trim(), 2000),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateIncidentApproval(
  incidentId: string,
  approval: ApprovalRecord,
): Promise<void> {
  const safeId = sanitizeDocId(incidentId, 'INC');
  const path = `incidents/${safeId}`;
  try {
    const cleanApproval: ApprovalRecord = {
      status: approval.status,
      approver_name: approval.approver_name ? clampStr(approval.approver_name, 120) : null,
      reviewer_notes: approval.reviewer_notes ? clampStr(approval.reviewer_notes, 1500) : null,
      decided_at: approval.decided_at ? clampStr(approval.decided_at, 64) : null,
      decision_hash: approval.decision_hash ? clampStr(approval.decision_hash, 128) : null,
      automated_execution: false,
      ...(approval.rejection_reason
        ? { rejection_reason: clampStr(approval.rejection_reason, 1500) }
        : {}),
    };
    const ref = doc(db, 'incidents', safeId);
    await updateDoc(ref, {
      human_approval: cleanApproval,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteIncidentRecord(incidentId: string): Promise<void> {
  const safeId = sanitizeDocId(incidentId, 'INC');
  const path = `incidents/${safeId}`;
  try {
    await deleteDoc(doc(db, 'incidents', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeUserIncidents(
  ownerUid: string,
  onData: (records: PersistedIncidentRecord[]) => void,
  onError: (err: unknown) => void,
  isAdmin = false,
): Unsubscribe {
  const path = 'incidents';
  const q = isAdmin
    ? query(collection(db, path), limit(100))
    : query(collection(db, path), where('ownerUid', '==', ownerUid), limit(50));
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((snap) => {
        const data = snap.data();
        return {
          ...(data as unknown as RCADossier),
          ownerUid: String(data.ownerUid),
          operator_notes: typeof data.operator_notes === 'string' ? data.operator_notes : '',
          createdAtIso: toIsoString(data.createdAt),
          updatedAtIso: toIsoString(data.updatedAt),
        } as PersistedIncidentRecord;
      });
      items.sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    },
  );
}

// ---------------------------------------------------------------------------
// 3. Audit Log CRUD (/audit_logs/{callId})
// ---------------------------------------------------------------------------

export async function saveAuditLogRecord(entry: AuditEntry, ownerUid: string): Promise<void> {
  const callId = sanitizeDocId(entry.call_id, 'AUD');
  const path = `audit_logs/${callId}`;
  try {
    const ref = doc(db, 'audit_logs', callId);
    const existingSnap = await getDoc(ref);
    if (existingSnap.exists()) return;

    const payload: Record<string, unknown> = {
      ownerUid,
      call_id: callId,
      tool_name: clampStr(entry.tool_name, 120, 'readonly_tool'),
      target_system: clampStr(entry.target_system, 120, 'unknown'),
      query: clampStr(entry.query, 1000, 'READ'),
      method: entry.method,
      mode: 'READ_ONLY',
      timestamp: clampStr(entry.timestamp, 64, new Date().toISOString()),
      duration_ms: Math.max(0, Math.min(600000, Number(entry.duration_ms) || 0)),
      verified: Boolean(entry.verified),
      blocked: Boolean(entry.blocked),
      prev_hash: clampStr(entry.prev_hash, 128, 'GENESIS'),
      entry_hash: clampStr(entry.entry_hash, 128, '0000'),
      createdAt: serverTimestamp(),
    };
    if (entry.block_reason) {
      payload.block_reason = clampStr(entry.block_reason, 500);
    }
    await setDoc(ref, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteAuditLogRecord(callId: string): Promise<void> {
  const safeId = sanitizeDocId(callId, 'AUD');
  const path = `audit_logs/${safeId}`;
  try {
    await deleteDoc(doc(db, 'audit_logs', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeUserAuditLogs(
  ownerUid: string,
  onData: (entries: PersistedAuditEntry[]) => void,
  onError: (err: unknown) => void,
  isAdmin = false,
): Unsubscribe {
  const path = 'audit_logs';
  const q = isAdmin
    ? query(collection(db, path), limit(200))
    : query(collection(db, path), where('ownerUid', '==', ownerUid), limit(100));
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((snap) => {
        const data = snap.data();
        return {
          call_id: String(data.call_id),
          tool_name: String(data.tool_name),
          target_system: String(data.target_system),
          query: String(data.query),
          method: data.method as AuditEntry['method'],
          mode: 'READ_ONLY' as const,
          timestamp: String(data.timestamp),
          duration_ms: Number(data.duration_ms) || 0,
          verified: Boolean(data.verified),
          blocked: Boolean(data.blocked),
          block_reason: typeof data.block_reason === 'string' ? data.block_reason : undefined,
          prev_hash: String(data.prev_hash),
          entry_hash: String(data.entry_hash),
          ownerUid: String(data.ownerUid),
          createdAtIso: toIsoString(data.createdAt),
        } satisfies PersistedAuditEntry;
      });
      items.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    },
  );
}

// ---------------------------------------------------------------------------
// 4. Custom Signals CRUD (/custom_signals/{signalId})
// ---------------------------------------------------------------------------

export async function saveCustomSignalRecord(input: {
  ownerUid: string;
  service: ServiceId;
  payload: string;
  incident_id?: string;
  notes?: string;
}): Promise<string> {
  const path = 'custom_signals';
  try {
    const ref = await addDoc(collection(db, path), {
      ownerUid: input.ownerUid,
      service: input.service,
      payload: clampStr(input.payload, 32768),
      incident_id: input.incident_id ? sanitizeDocId(input.incident_id, 'INC') : '',
      notes: clampStr(input.notes ?? '', 1000),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ref.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCustomSignalRecord(
  signalId: string,
  updates: { service: ServiceId; notes: string; incident_id?: string },
): Promise<void> {
  const path = `custom_signals/${signalId}`;
  try {
    await updateDoc(doc(db, 'custom_signals', signalId), {
      service: updates.service,
      notes: clampStr(updates.notes.trim(), 1000),
      incident_id: updates.incident_id ? sanitizeDocId(updates.incident_id, 'INC') : '',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCustomSignalRecord(signalId: string): Promise<void> {
  const path = `custom_signals/${signalId}`;
  try {
    await deleteDoc(doc(db, 'custom_signals', signalId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeUserCustomSignals(
  ownerUid: string,
  onData: (signals: PersistedCustomSignal[]) => void,
  onError: (err: unknown) => void,
  isAdmin = false,
): Unsubscribe {
  const path = 'custom_signals';
  const q = isAdmin
    ? query(collection(db, path), limit(100))
    : query(collection(db, path), where('ownerUid', '==', ownerUid), limit(30));
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((snap) => {
        const data = snap.data();
        return {
          id: snap.id,
          ownerUid: String(data.ownerUid),
          service: data.service as ServiceId,
          payload: String(data.payload),
          incident_id: typeof data.incident_id === 'string' ? data.incident_id : '',
          notes: typeof data.notes === 'string' ? data.notes : '',
          createdAtIso: toIsoString(data.createdAt),
          updatedAtIso: toIsoString(data.updatedAt),
        } satisfies PersistedCustomSignal;
      });
      items.sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    },
  );
}
