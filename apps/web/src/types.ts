import type { Call } from "./components/useCall";

export interface Platform {
  name: string;
  support_url: string;
  return_url: string;
  login_url: string;
}
export interface CurrentStep {
  id: string;
  type: string;
  problem: string | null;
  /** The server is still looking at what was sent. */
  checking: boolean;
  /** The AI officer has opened this step's interface. During a session the page shows it only then. */
  opened: boolean;
  /** What the user told the officer about the document. It is filled in, and the user confirms it. */
  suggested: { type: string | null; country: string | null } | null;
  /** What the user told the officer about their details. It is filled in, and the user confirms it. */
  proposed: Reading | null;
  /** The platform's own software looks at the live camera picture of this step and tells the officer what it shows. */
  watched: boolean;
}
/** What was read from the document, in the document's own calendar. */
export interface Reading {
  full_name?: string;
  date_of_birth?: string;
  document_number?: string;
  expiry_date?: string;
  calendar?: "persian" | "gregorian";
}
/** The answer of GET /v1/me/verification. */
export interface Verification {
  case_id: string;
  status: string;
  language: string;
  due_at: string | null;
  account: string;
  platform: Platform;
  retention_days: { face: number; documents: number };
  documents: { type: string; back: boolean }[];
  document: { country: string; type: string } | null;
  reading: Reading | null;
  /** `outside`: another company turns the sound into text. */
  declaration: { outside: boolean } | null;
  steps: { id: string; type: string; done: boolean }[];
  current_step: CurrentStep | null;
  /** Null: this verification has no assistant, or none right now. */
  call: CallOffer | null;
}
/** Chat, voice call and video call. Each is a session of its own. */
export type SessionMode = "chat" | "voice" | "video";
export interface CallOffer {
  /** What the platform asked for. It starts by itself. */
  start: SessionMode;
  /** Everything the user may change to, with the recording that each would have. Null: not recorded. */
  modes: { mode: SessionMode; recording: RecordingOffer | null }[];
  /** The privacy notice is behind the user. */
  ready: boolean;
  /** The user has agreed to the assistant in the way it starts, to the text that is shown today. */
  agreed: boolean;
  /** The assistant is given the details of the document, and may say them. */
  knows: boolean;
  /** The platform's own software looks at the live camera picture for the assistant. */
  watches: boolean;
  weak_network_seconds: number;
}
export interface RecordingOffer {
  /** Goes back to the server as it is, when the user has agreed to what it stands for. */
  terms: string;
  video: boolean;
  required: boolean;
  transcript: boolean;
  days: number;
}
export interface StepProps {
  view: Verification;
  step: CurrentStep;
  next: () => Promise<void>;
  call: Pick<Call, "hush" | "borrow">;
  /** The AI officer leads and has opened this interface. It has said what it is for. */
  led: boolean;
}
