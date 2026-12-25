export interface Me {
  name: string;
  role: string;
  platform: string;
  may: Record<"decide" | "read" | "openEvidence" | "operate" | "audit" | "settings", boolean>;
}

export interface QueueItem {
  case_id: string;
  external_user_id: string;
  status: string;
  reason_code: string;
  priority: string;
  assigned_to: string | null;
  escalated: boolean;
  help_requests: number;
  created_at: string;
  submitted_at: string | null;
  due_at: string | null;
}
export interface Page<T> { items: T[]; next_cursor: string | null }

export interface Step { id: string; type: string; status: string; attempts: number; code?: string | null }
export interface CaseSummary {
  case_id: string;
  case_version: number;
  status: string;
  external_user_id: string;
  reason_code: string;
  priority: string;
  created_at: string;
  due_at: string | null;
  steps: Step[];
}

export interface EvidenceItem { id: string; kind: string; content_type: string; sha256: string; version: number; superseded: boolean; deleted: boolean; created_at: string }
export interface DocumentField { id: string; name: string; original: string; normalized: string; source: string; calendar: string | null; confidence: number | null; evidence_id: string | null; check: string | null }
export interface CheckResult {
  id: string;
  step: string;
  /** What was looked at, or the two things that were compared. */
  subject: string | null;
  evidence_ids: string[];
  verdict: string;
  score: number | null;
  engine: string;
  engine_version: string | null;
  model_version: string | null;
  threshold_version: string | null;
  quality: Record<string, number> | null;
  codes: string[];
  at: string;
}
/** Null in the last three: nobody could listen. */
export interface SpokenDeclaration {
  id: string;
  language: string;
  evidence_id: string | null;
  received_at: string;
  checked_at: string | null;
  seconds: number | null;
  text: string | null;
  heard: string | null;
  heard_by: string | null;
  confidence: number | null;
  code_heard: boolean | null;
  name_heard: boolean | null;
  sentence_heard: boolean | null;
}
export interface SupportRequest { id: string; kind: string; at: string; handled_at: string | null }
export interface TimelineEntry { id: string; type: string; actor: string; data: { step?: string; status?: string; code?: string | null; reason_code?: string; steps?: string[]; error?: string; fields?: string[] }; at: string }
/** What only roles that may see personal data receive. */
export interface Review extends CaseSummary {
  submitted_at: string | null;
  decision: { at: string; by: string | null; reason_code: string } | null;
  document: { country: string; type: string; fields: DocumentField[] } | null;
  evidence: EvidenceItem[];
  results: CheckResult[];
  declarations: SpokenDeclaration[];
  consents: { kind: string; accepted: boolean; version: string; language: string; at: string }[];
  support_requests: SupportRequest[];
  notes: { by: string; text: string; at: string }[];
  timeline: TimelineEntry[];
  calls: { id: string; mode: string; language: string; created_at: string; seconds: number | null; end_reason: string | null }[];
}

export interface RecordingPart { id: string; kind: string; status: string; error: string | null; started_at: string | null; duration_ms: number | null; size_bytes: number | null; sha256: string | null }
export interface Recording {
  id: string;
  status: string;
  mode: string;
  transcript: boolean;
  /** How many lines the transcript has. */
  lines: number;
  started_at: string;
  ended_at: string | null;
  delete_after: string | null;
  parts: RecordingPart[];
}
export interface SpokenLine { id: string; speaker: string; started_at: string; ended_at: string; text: string; confidence: number | null; step: string | null }

export interface AuditEntry { seq: number; at: string; actor_type: string; actor_id: string | null; action: string; target: string; hash: string }
export interface Delivery { id: string; event_id: string; type: string; case_id: string; status: string; attempts: number; last_status_code: number | null; last_error: string | null; created_at: string; delivered_at: string | null }
