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

/**
 * What a step builds on. It can be taken before its turn only when all of these are done: a photo needs a camera that
 * works and a chosen document, the details need the photos they are read from, and the declaration needs the confirmed
 * name and the face it is compared with. A step that a workflow does not have holds nothing up.
 */
const REQUIRES: Partial<Record<StepType, StepType[]>> = {
  DEVICE_CHECK: ["WELCOME"],
  DOCUMENT_SELECTION: ["WELCOME"],
  DOCUMENT_FRONT: ["WELCOME", "DEVICE_CHECK", "DOCUMENT_SELECTION"],
  DOCUMENT_BACK: ["WELCOME", "DEVICE_CHECK", "DOCUMENT_SELECTION"],
  DOCUMENT_ANALYSIS: ["WELCOME", "DOCUMENT_SELECTION", "DOCUMENT_FRONT", "DOCUMENT_BACK"],
  ACTIVE_LIVENESS: ["WELCOME", "DEVICE_CHECK"],
  PASSIVE_LIVENESS: ["WELCOME", "DEVICE_CHECK"],
  VIDEO_DECLARATION: ["WELCOME", "DEVICE_CHECK", "DOCUMENT_ANALYSIS", "PASSIVE_LIVENESS"],
};

export interface StepView {
  id?: string;
  type: string;
  status: StepStatus;
  position: number;
}

const DONE: StepStatus[] = ["PASSED", "NEEDS_REVIEW", "NOT_APPLICABLE"];
export const isDone = (status: StepStatus): boolean => DONE.includes(status);
const isBackground = (type: string): boolean => (BACKGROUND_STEPS as string[]).includes(type);
const inOrder = <T extends StepView>(steps: T[]): T[] => [...steps].sort((a, b) => a.position - b.position).filter((s) => !isBackground(s.type) && !isDone(s.status));

/** What the user could do now, in order: the first unfinished step, and every later one whose foundations are done. */
export function possibleSteps<T extends StepView>(steps: T[]): T[] {
  const done = (type: string): boolean => steps.every((s) => s.type !== type || isDone(s.status));
  return inOrder(steps).filter((s, i) => i === 0 || (REQUIRES[s.type as StepType] ?? []).every(done));
}

/**
 * The step the user is at: the first unfinished one, in order. `chosen` is a step that was taken up before its turn,
 * which counts only while it is possible. Nothing here finishes or skips a step: the others still have to be done.
 */
export function currentUserStep<T extends StepView>(steps: T[], chosen: string | null = null): T | undefined {
  return (chosen ? possibleSteps(steps).find((s) => s.id === chosen) : undefined) ?? inOrder(steps)[0];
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
