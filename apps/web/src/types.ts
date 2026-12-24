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
  steps: { id: string; type: string; done: boolean }[];
  current_step: CurrentStep | null;
  call_available: boolean;
  /** Null: calls have a voice only. */
  call_video: VideoOffer | null;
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
}
