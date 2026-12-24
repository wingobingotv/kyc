/**
 * What the AI officer may know and do. It is told which step is open and what helps with it.
 * There is no tool that finishes, skips or judges a step, so nothing said in a call can.
 */
export const OFFICER_TOOLS = ["get_current_step", "explain", "request_human_support", "end_call"] as const;
export type OfficerTool = (typeof OFFICER_TOOLS)[number];

export const TOPICS = ["why", "documents", "privacy", "face_check", "duration", "result", "decline", "safety"] as const;
export type Topic = (typeof TOPICS)[number];

export const SUPPORT_KINDS = ["HELP", "HUMAN_ALTERNATIVE", "PRIVATE_CONCERN"] as const;

/** What to do on the screen, step by step. The officer says it in the user's language. */
const STEP_GUIDE: Record<string, string> = {
  DEVICE_CHECK: "The screen tests the camera. The user presses the button and allows the camera when the browser asks.",
  DOCUMENT_SELECTION: "The user chooses on the screen which country issued the document and which kind it is.",
  DOCUMENT_FRONT: "The user photographs the front of the document (for a passport, the page with the photo). Lay it on a dark, plain surface, keep all four corners in the frame, avoid reflections, hold still, press the button, then check that the text is readable and confirm.",
  DOCUMENT_BACK: "The user turns the document over and photographs the back in the same way.",
  DOCUMENT_ANALYSIS: "The user types the details on the screen exactly as printed on the document. They must type them and not read them out loud.",
  PASSIVE_LIVENESS: "The user takes a photo of their own face: look straight at the camera, even light from the front, no hat or sunglasses, nobody else in the picture.",
};

/** The same codes as `problem.*` in the web app: the first five come from our checks, the rest from a reviewer. */
export const PROBLEM_GUIDE: Record<string, string> = {
  TOO_SMALL: "The photo was too small to read. A phone or a better camera is needed.",
  TOO_DARK: "The photo was too dark. Turn on a light or move to a window.",
  TOO_BRIGHT: "The photo was too bright. Move away from direct light or a lamp.",
  BLURRED: "The photo was blurred. Hold still for a moment before pressing the button.",
  CHECK_DIGIT_INVALID: "The national number does not look right. Compare it with the document digit by digit and correct it on the screen.",
  UNREADABLE: "The reviewer could not read this. Please send it once more.",
  GLARE: "Light was reflected on the document. Tilt it a little or move away from the lamp.",
  CROPPED: "Part of the document was cut off. All four corners must be in the frame.",
  WRONG_DOCUMENT: "This was not the document that was chosen. Please send the right one.",
  DETAILS_MISMATCH: "The typed details do not match the document. Please type them again.",
  FACE_NOT_CLEAR: "The face could not be seen clearly. Please take a new photo in even light.",
};

export function guide(step: string, problem: string | null): { instruction: string; problem: string | null } {
  return {
    instruction: STEP_GUIDE[step] ?? "The user follows the instructions on the screen.",
    problem: problem ? (PROBLEM_GUIDE[problem] ?? "This step has to be done again. The screen shows how.") : null,
  };
}

interface Facts {
  platform: string;
  documents: string[];
  documentDays: number;
  faceDays: number;
  /** Null when the user did not agree to a recording of this call. */
  recording: { days: number; transcript: boolean } | null;
}

export function explain(topic: Topic, f: Facts): string {
  return {
    why: `${f.platform} has to know who its customers are. That is a legal duty, and it also protects accounts from being used by someone else.`,
    documents: `Accepted documents: ${f.documents.map((d) => d.toLowerCase().replaceAll("_", " ")).join(", ")}. It must be the original, valid and the user's own.`,
    privacy: `Photos and details are stored encrypted. Only authorised reviewers of ${f.platform} open them, and each view is recorded. Documents are kept for ${f.documentDays} days and face photos for ${f.faceDays} days after the decision. ${f.recording ? `The user agreed that this call is recorded${f.recording.transcript ? " and written down" : ""}. That is kept for ${f.recording.days} days after the case ends. The user's own camera is not part of it.` : "This call is not recorded."} The full notice is on the screen of the first step.`,
    face_check: "A reviewer compares the face photo with the photo on the document. It is optional: without it, a person arranges another way.",
    duration: "The steps on the screen usually take a few minutes. How long the review takes depends on the reviewers; no time can be promised.",
    result: `A person at ${f.platform} reviews everything and decides. Neither the officer nor this call can say or influence the result. The user is told by ${f.platform}.`,
    decline: "The user can stop at any time and continue later at the same step, continue on the screen without the call, or ask for a person.",
    safety: "Nobody should be made to do this. Someone who is under pressure can ask for a private contact, and only a reviewer sees that.",
  }[topic];
}
