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
  call_available: boolean;
  /** Null: calls have a voice only. */
  call_video: VideoOffer | null;
  /** Null: calls are not recorded. */
  call_recording: RecordingOffer | null;
}
export interface RecordingOffer {
  /** Goes back to the server as it is, when the user has agreed to what it stands for. */
  terms: string;
  video: boolean;
  required: boolean;
  transcript: boolean;
  days: number;
}
export interface VideoOffer {
  from_start: boolean;
  /** The user may take the face away. */
  optional: boolean;
  weak_network_seconds: number;
}
export interface StepProps {
  view: Verification;
  step: CurrentStep;
  next: () => Promise<void>;
  call: Pick<Call, "hush" | "borrow">;
}
