import type { ReadField } from "../domain/document.js";

export type Action = "TURN_LEFT" | "TURN_RIGHT" | "LOOK_UP" | "OPEN_MOUTH" | "SMILE";

export interface EngineOutcome {
  verdict: "PASS" | "FAIL" | "INCONCLUSIVE" | "NOT_CONFIGURED";
  /** Null unless the engine itself returned a number. */
  score: number | null;
  engine: string;
  engineVersion: string | null;
  modelVersion: string | null;
  thresholdVersion: string | null;
  codes: string[];
  quality: Record<string, number> | null;
  /** What the user can change. With it the user is asked to try again. */
  problem: string | null;
}
export interface DocumentReading {
  outcome: EngineOutcome;
  fields: ReadField[];
}
export interface WatchedVideo {
  outcome: EngineOutcome;
  seconds: number;
  /** WAV, 16 kHz. Null when the video has no sound. */
  sound: Buffer | null;
}

/**
 * One interface for each capability, so that a certified engine can take over a single one of them.
 * All of them reject when the engine cannot be reached. A failure is never a result.
 */
export interface DocumentReader {
  read(image: Buffer, document: { country: string; kind: string; side: "front" | "back" }, today: Date): Promise<DocumentReading>;
}
export interface FaceMatcher {
  /** `sheet`: the second picture holds the ten pictures of a movement. */
  compare(first: Buffer, second: Buffer, sheet: boolean): Promise<EngineOutcome>;
}
export interface ActiveLiveness {
  /** `reference` is the sheet of the first movement: the person must stay the same. */
  movement(sheet: Buffer, action: Action, reference: Buffer | null): Promise<EngineOutcome>;
}
export interface PassiveLiveness {
  genuine(selfie: Buffer): Promise<EngineOutcome>;
}
export interface VideoWatcher {
  /** With `look` false no face is examined: the user declined that. */
  watch(video: Buffer, selfie: Buffer | null, look: boolean): Promise<WatchedVideo>;
}
/** What a live camera picture is held up for: a side of the document, or the user's face. */
export type Subject = "front" | "back" | "face";
export interface LiveLook {
  /**
   * A code for what a small frame of the live picture shows, or null when the engine has no time for it now. It is a
   * hint for the officer to pass on. It judges no photo and is kept nowhere.
   */
  look(frame: Buffer, subject: Subject): Promise<string | null>;
}
export interface Engines {
  documents: DocumentReader;
  faces: FaceMatcher;
  movements: ActiveLiveness;
  genuineness: PassiveLiveness;
  videos: VideoWatcher;
  /** Null: nothing here can look at a live picture. */
  looks: LiveLook | null;
}

const nothing: EngineOutcome = { verdict: "NOT_CONFIGURED", score: null, engine: "none", engineVersion: null, modelVersion: null, thresholdVersion: null, codes: [], quality: null, problem: null };
/** Says that nothing was checked, which sends every step to a person. There is deliberately no engine that only pretends. */
export const notConfigured: Engines = {
  documents: { read: async () => ({ outcome: nothing, fields: [] }) },
  faces: { compare: async () => nothing },
  movements: { movement: async () => nothing },
  genuineness: { genuine: async () => nothing },
  videos: { watch: async () => ({ outcome: nothing, seconds: 0, sound: null }) },
  looks: null,
};

export interface Spoken {
  text: string;
  confidence: number | null;
  /** Who listened, with the model's name. */
  by: string;
}
export interface SpeechToText {
  /** `language` as in the case: fa-IR, ar, en or fr. */
  write(wav: Buffer, language: string): Promise<Spoken>;
}

interface Answer {
  engine: string;
  thresholds: string;
  verdict: EngineOutcome["verdict"];
  score: number | null;
  codes: string[];
  problem: string | null;
  quality: Record<string, number>;
}
const outcomeOf = (a: Answer): EngineOutcome => {
  const [engine, version] = a.engine.split(" ");
  // One version names the code, the models and how they are used together.
  return { verdict: a.verdict, score: a.score, engine: engine!, engineVersion: version ?? null, modelVersion: version ?? null, thresholdVersion: a.thresholds, codes: a.codes, quality: Object.keys(a.quality).length ? a.quality : null, problem: a.problem };
};

/** Our own service (apps/engine), inside our own network. Its models are open ones: good for a warning, not certified against fakes. */
export function ownEngine(url: string, token: string, send: typeof fetch = fetch): { engines: Engines; speech: SpeechToText } {
  async function ask<T>(path: string, body: Record<string, unknown>, seconds: number): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        const res = await send(`${url}/v1/${path}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(seconds * 1000) });
        if (res.ok) return await res.json() as T;
        await res.body?.cancel();
        throw Object.assign(new Error(`Engine answered ${res.status}`), { code: `ENGINE_${res.status}` });
      } catch (err) {
        // Once more after a dropped connection or a restart. Not after a timeout, because the user is waiting.
        if (attempt === 2 || (err as Error).name === "TimeoutError") throw err;
        await new Promise((done) => setTimeout(done, 300));
      }
    }
  }
  const b64 = (data: Buffer | null): string | null => data && data.toString("base64");
  const judge = async (path: string, body: Record<string, unknown>, seconds = 20): Promise<EngineOutcome> => outcomeOf(await ask<Answer>(path, body, seconds));
  return {
    engines: {
      documents: {
        read: async (image, { country, kind, side }, today) => {
          const a = await ask<Omit<Answer, "verdict" | "score" | "quality"> & { fields: ReadField[] }>("document", { image: b64(image), country, kind, side, today: today.toISOString().slice(0, 10) }, 30);
          // Reading says nothing about whether the document is genuine, so it is never a PASS.
          return { outcome: outcomeOf({ ...a, verdict: "INCONCLUSIVE", score: null, quality: {} }), fields: a.fields };
        },
      },
      faces: { compare: (first, second, sheet) => judge("compare", { first: b64(first), second: b64(second), second_is_sheet: sheet }) },
      movements: { movement: (sheet, action, reference) => judge("movement", { sheet: b64(sheet), action, reference: b64(reference) }) },
      genuineness: { genuine: (selfie) => judge("genuine", { image: b64(selfie) }) },
      videos: {
        watch: async (video, selfie, look) => {
          const a = await ask<Answer & { seconds: number; sound: string | null }>("declaration", { video: b64(video), reference: b64(selfie), look }, 60);
          return { outcome: outcomeOf(a), seconds: a.seconds, sound: a.sound ? Buffer.from(a.sound, "base64") : null };
        },
      },
      // Short: a look that comes late is about a picture that is gone.
      looks: { look: async (frame, subject) => (await ask<{ sight: string | null }>("look", { image: b64(frame), subject }, 4)).sight },
    },
    speech: {
      write: async (wav, language) => {
        const a = await ask<{ text: string; confidence: number | null; model: string }>("speech", { sound: b64(wav), language: language.slice(0, 2) }, 100);
        return { text: a.text, confidence: a.confidence, by: a.model };
      },
    },
  };
}

const ELEVEN_MODEL = "scribe_v3";
/** Only the sound goes there, never the picture, and never what we expect to hear: a hint would find itself. */
export function elevenLabs(apiKey: string, keepNothing: boolean, send: typeof fetch = fetch): SpeechToText {
  return {
    write: async (wav, language) => {
      const form = new FormData();
      form.set("model_id", ELEVEN_MODEL);
      form.set("language_code", language.slice(0, 2));
      form.set("numbers_format", "digits");
      form.set("tag_audio_events", "false");
      form.set("timestamps_granularity", "none");
      form.set("file", new Blob([new Uint8Array(wav)], { type: "audio/wav" }), "declaration.wav");
      const res = await send(`https://api.elevenlabs.io/v1/speech-to-text${keepNothing ? "?enable_logging=false" : ""}`, { method: "POST", headers: { "xi-api-key": apiKey }, body: form, signal: AbortSignal.timeout(60_000) });
      if (!res.ok) {
        await res.body?.cancel();
        throw Object.assign(new Error(`ElevenLabs answered ${res.status}`), { code: `ELEVENLABS_${res.status}` });
      }
      const { text } = await res.json() as { text: string };
      return { text, confidence: null, by: `ElevenLabs ${ELEVEN_MODEL}` };
    },
  };
}
