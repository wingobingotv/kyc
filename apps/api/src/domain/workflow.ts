/**
 * The verification workflow. Pure functions, no I/O: this is the only place that says
 * which status may follow which, and who may cause it.
 */

export type CaseStatus =
  | "REQUIRED" | "INVITED" | "IN_PROGRESS" | "SUBMITTED" | "PROCESSING" | "UNDER_REVIEW"
  | "RESUBMISSION_REQUIRED" | "APPROVED" | "REJECTED" | "EXPIRED" | "CANCELLED" | "TECHNICAL_ERROR";

export type StepStatus =
  | "PENDING" | "ACTIVE" | "CAPTURED" | "CHECKING" | "PASSED" | "RETRY" | "NEEDS_REVIEW" | "NOT_APPLICABLE";

/**
 * "engine" is the workflow itself: a user action or a job that the rules let through.
 * "officer" is the AI in a call. It appears in no rule below, so it can change nothing.
 */
export type ActorType = "platform" | "user" | "admin" | "engine" | "officer";

const P: ActorType[] = ["platform", "admin"];
const E: ActorType[] = ["engine"];
/** A decision about a person is only ever made by a person. */
const HUMAN: ActorType[] = ["admin"];

const CASE: Record<CaseStatus, Partial<Record<CaseStatus, ActorType[]>>> = {
  REQUIRED: { INVITED: E, IN_PROGRESS: E, EXPIRED: E, CANCELLED: P },
  INVITED: { IN_PROGRESS: E, EXPIRED: E, CANCELLED: P },
  IN_PROGRESS: { SUBMITTED: E, EXPIRED: E, CANCELLED: P },
  SUBMITTED: { PROCESSING: E },
  PROCESSING: { UNDER_REVIEW: E, TECHNICAL_ERROR: E },
  TECHNICAL_ERROR: { PROCESSING: E, UNDER_REVIEW: E },
  UNDER_REVIEW: { APPROVED: HUMAN, REJECTED: HUMAN, RESUBMISSION_REQUIRED: HUMAN, CANCELLED: P },
  RESUBMISSION_REQUIRED: { IN_PROGRESS: E, EXPIRED: E, CANCELLED: P },
  EXPIRED: { INVITED: P },
  APPROVED: {},
  REJECTED: {},
  CANCELLED: {},
};

export const OPEN_STATUSES: CaseStatus[] = [
  "REQUIRED", "INVITED", "IN_PROGRESS", "SUBMITTED", "PROCESSING", "UNDER_REVIEW", "RESUBMISSION_REQUIRED", "TECHNICAL_ERROR",
];
/** Waiting for the user, so a deadline applies. */
export const USER_STATUSES: CaseStatus[] = ["REQUIRED", "INVITED", "IN_PROGRESS", "RESUBMISSION_REQUIRED"];

export function canTransition(from: CaseStatus, to: CaseStatus, actor: ActorType): boolean {
  return CASE[from][to]?.includes(actor) ?? false;
}

export const EVENT_FOR_STATUS: Record<CaseStatus, string> = {
  REQUIRED: "verification.required",
  INVITED: "verification.invited",
  IN_PROGRESS: "verification.started",
  SUBMITTED: "verification.submitted",
  PROCESSING: "verification.processing",
  UNDER_REVIEW: "verification.under_review",
  RESUBMISSION_REQUIRED: "verification.resubmission_required",
  APPROVED: "verification.approved",
  REJECTED: "verification.rejected",
  EXPIRED: "verification.expired",
  CANCELLED: "verification.cancelled",
  TECHNICAL_ERROR: "verification.technical_error",
};

/** Steps this build can really carry out. Asking for another one is refused. */
export const STEP_TYPES = [
  "WELCOME", "DEVICE_CHECK", "DOCUMENT_SELECTION", "DOCUMENT_FRONT", "DOCUMENT_BACK", "DOCUMENT_ANALYSIS",
  "ACTIVE_LIVENESS", "PASSIVE_LIVENESS", "FACE_MATCHING", "VIDEO_DECLARATION", "EVIDENCE_VALIDATION",
] as const;
export type StepType = (typeof STEP_TYPES)[number];

/** Run by the worker after the user has finished. */
export const BACKGROUND_STEPS: StepType[] = ["FACE_MATCHING", "EVIDENCE_VALIDATION"];
export const BIOMETRIC_STEPS: StepType[] = ["ACTIVE_LIVENESS", "PASSIVE_LIVENESS", "FACE_MATCHING"];
/** Not everyone can move or speak as asked. For these the user can choose a person instead, and nothing counts against them. */
export const STEPS_WITH_ALTERNATIVE: StepType[] = ["ACTIVE_LIVENESS", "VIDEO_DECLARATION"];
/** Codes that say that a person takes care of the step. It is not asked for again. */
export const HANDED_OVER = ["BIOMETRIC_DECLINED", "HUMAN_ALTERNATIVE"];

/** Repeating the key also makes these results out of date. */
const INVALIDATES: Partial<Record<StepType, StepType[]>> = {
  DOCUMENT_SELECTION: ["DOCUMENT_FRONT", "DOCUMENT_BACK", "DOCUMENT_ANALYSIS", "FACE_MATCHING", "VIDEO_DECLARATION"],
  DOCUMENT_FRONT: ["DOCUMENT_ANALYSIS", "FACE_MATCHING"],
  DOCUMENT_BACK: ["DOCUMENT_ANALYSIS"],
  ACTIVE_LIVENESS: ["FACE_MATCHING"],
  // The face in the video was compared with the old photo.
  PASSIVE_LIVENESS: ["FACE_MATCHING", "VIDEO_DECLARATION"],
};
/** What a reviewer may ask the user to repeat. */
export const REPEATABLE_STEPS: StepType[] = [
  "DOCUMENT_SELECTION", "DOCUMENT_FRONT", "DOCUMENT_BACK", "DOCUMENT_ANALYSIS", "ACTIVE_LIVENESS", "PASSIVE_LIVENESS", "VIDEO_DECLARATION",
];

export function stepsToReopen(requested: StepType[]): StepType[] {
  const out = new Set<StepType>(requested);
  for (const type of requested) for (const next of INVALIDATES[type] ?? []) out.add(next);
  out.add("EVIDENCE_VALIDATION");
  return STEP_TYPES.filter((type) => out.has(type));
}

export interface StepView {
  type: string;
  status: StepStatus;
  position: number;
}

const DONE: StepStatus[] = ["PASSED", "NEEDS_REVIEW", "NOT_APPLICABLE"];
export const isDone = (status: StepStatus): boolean => DONE.includes(status);
const isBackground = (type: string): boolean => (BACKGROUND_STEPS as string[]).includes(type);

/** The first unfinished step the user has to do, in order. There is no way to ask for a later one. */
export function currentUserStep<T extends StepView>(steps: T[]): T | undefined {
  return [...steps].sort((a, b) => a.position - b.position).find((s) => !isBackground(s.type) && !isDone(s.status));
}

/** Unknown or missing steps never count as done, so an incomplete case cannot be submitted. */
export function readyToSubmit(steps: StepView[]): boolean {
  const user = steps.filter((s) => !isBackground(s.type));
  return user.length > 0 && user.every((s) => isDone(s.status));
}

export function readyToApprove(steps: StepView[]): boolean {
  return steps.length > 0 && steps.every((s) => isDone(s.status));
}

/** A failed try. The last one hands over to a person: running out of tries is never a rejection. */
export function afterFailedTry(attempts: number, maxAttempts: number): "RETRY" | "NEEDS_REVIEW" {
  return attempts >= maxAttempts ? "NEEDS_REVIEW" : "RETRY";
}

export interface DocumentRule {
  type: string;
  back: boolean;
}

export interface WorkflowDefinition {
  steps: { type: StepType; maxAttempts: number }[];
  documents: DocumentRule[];
}

export const STANDARD_WORKFLOW: WorkflowDefinition = {
  steps: STEP_TYPES.map((type) => ({ type, maxAttempts: type === "VIDEO_DECLARATION" ? 3 : type.startsWith("DOCUMENT_") || type.endsWith("_LIVENESS") ? 5 : 1 })),
  documents: [
    { type: "NATIONAL_ID", back: true },
    { type: "PASSPORT", back: false },
    { type: "RESIDENCE_PERMIT", back: true },
  ],
};
