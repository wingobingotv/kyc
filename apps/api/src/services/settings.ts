import { ApiError, type App, type Tx } from "../core/app.js";
import { DEFAULT_TEMPLATES, LANGUAGES, templateProblem, type Language } from "../domain/declaration.js";
import type { CallSettings, RecordingSettings, Tenant } from "../gen/client.js";
import { callSettings } from "./cases.js";
import { declarationSettings, speechSettings } from "./declarations.js";
import { looksLive, providerSettings, providerView, usesElevenLabs } from "./providers.js";
import { audit, type Actor } from "./records.js";

/** What a platform's own administrators can set. */
export interface DeclarationInput {
  required: boolean;
  max_seconds: number;
  /** One for every language. Our own text is stored as "none", so that a better one reaches everybody who never changed it. */
  templates: Record<Language, string>;
  /** Null: as the platform. */
  workflows: { workflow_id: string; required: boolean | null }[];
}

export async function declarationView(tx: Tx, tenant: Tenant): Promise<object> {
  const s = await declarationSettings(tx, tenant.id);
  const workflows = await tx.workflow.findMany({ where: { tenantId: tenant.id }, orderBy: { key: "asc" } });
  return {
    required: s.required, max_seconds: s.maxSeconds, templates: { ...DEFAULT_TEMPLATES, ...(s.templates as object) }, default_templates: DEFAULT_TEMPLATES,
    workflows: workflows.map((w) => ({ workflow_id: w.key, required: w.declaration })),
  };
}

/** Holds for cases that are created from now on. A sentence that is already on a screen stays as it is. */
export async function saveDeclaration(app: App, tx: Tx, tenant: Tenant, input: DeclarationInput, actor: Actor): Promise<object> {
  const wrong = LANGUAGES.flatMap((l) => {
    const problem = templateProblem(input.templates[l]);
    return problem ? [{ field: `templates.${l}`, rule: problem }] : [];
  });
  if (wrong.length) throw new ApiError(400, "VALIDATION_FAILED", "A sentence cannot be used.", wrong);
  const own = Object.fromEntries(LANGUAGES.filter((l) => input.templates[l] !== DEFAULT_TEMPLATES[l]).map((l) => [l, input.templates[l]]));
  await tx.declarationSettings.update({ where: { tenantId: tenant.id }, data: { required: input.required, maxSeconds: input.max_seconds, templates: own } });
  for (const w of input.workflows) {
    const { count } = await tx.workflow.updateMany({ where: { tenantId: tenant.id, key: w.workflow_id }, data: { declaration: w.required } });
    if (count !== 1) throw new ApiError(400, "VALIDATION_FAILED", "The workflow does not exist.", [{ field: "workflows", rule: "any.only" }]);
  }
  await audit(app, tx, { tenantId: tenant.id, actor, action: "settings.declaration", targetType: "tenant", targetId: tenant.slug, data: { required: input.required, max_seconds: input.max_seconds, own_texts: Object.keys(own), workflows: input.workflows.map((w) => `${w.workflow_id}:${w.required}`) } });
  return declarationView(tx, tenant);
}

export interface SpeechInput {
  declarations: "own" | "elevenlabs";
  elevenlabs_permission: string | null;
  elevenlabs_keep_nothing: boolean;
}

export async function speechView(app: App, tx: Tx, tenant: Tenant): Promise<object> {
  const s = await speechSettings(tx, tenant.id);
  return {
    declarations: s.declarations, elevenlabs_permission: s.elevenLabsPermission, elevenlabs_keep_nothing: s.elevenLabsKeepNothing,
    // What the server is set up for. A choice without it has no effect, and the page says so.
    ready: { own: app.speech.own !== null, elevenlabs: app.speech.elevenLabs !== null },
  };
}

export async function saveSpeech(app: App, tx: Tx, tenant: Tenant, input: SpeechInput, actor: Actor): Promise<object> {
  const needed = input.declarations === "elevenlabs" || usesElevenLabs(providerView(await providerSettings(tx, tenant.id)));
  if (needed && !input.elevenlabs_permission) throw new ApiError(400, "VALIDATION_FAILED", "Say where the permission is filed.", [{ field: "elevenlabs_permission", rule: "any.required" }]);
  await tx.speechSettings.update({
    where: { tenantId: tenant.id },
    data: { declarations: input.declarations, elevenLabsPermission: input.elevenlabs_permission, elevenLabsKeepNothing: input.elevenlabs_keep_nothing },
  });
  await audit(app, tx, { tenantId: tenant.id, actor, action: "settings.speech", targetType: "tenant", targetId: tenant.slug, data: { ...input } });
  return speechView(app, tx, tenant);
}

// ---- Calls and recordings

const CALL_MODES = ["guided", "chat", "voice", "video", "hybrid"];
export type CallSettingsInput = Partial<Omit<CallSettings, "tenantId">>;
const refuse = (field: string, message: string): ApiError => new ApiError(400, "VALIDATION_FAILED", message, [{ field, rule: "any.invalid" }]);

/** Taking a mode away also ends the offer for cases that are open already; they continue on the screen. */
export async function saveCallSettings(app: App, tx: Tx, tenant: Tenant, input: CallSettingsInput, actor: Actor): Promise<CallSettings> {
  if (input.modes && (input.modes.some((m) => !CALL_MODES.includes(m)) || !input.modes.includes("guided"))) throw refuse("modes", `modes: guided, and any of ${CALL_MODES.slice(1).join(", ")}`);
  // The database has the same limits. Here they get a readable message.
  for (const [name, min, max] of [["weakNetworkSeconds", 3, 60], ["callMinutes", 1, 20], ["videoMinutes", 1, 20]] as const) {
    const value = input[name];
    if (value !== undefined && !(Number.isInteger(value) && value >= min && value <= max)) throw refuse(name, `${name}: a whole number from ${min} to ${max}`);
  }
  const data = { ...input, ...(input.modes ? { modes: [...new Set(input.modes)] } : {}) };
  const saved = await tx.callSettings.update({ where: { tenantId: tenant.id }, data });
  // The command line also shows the settings, without changing any.
  if (Object.keys(input).length) await audit(app, tx, { tenantId: tenant.id, actor, action: "settings.calls", targetType: "tenant", targetId: tenant.slug, data });
  return saved;
}

export type RecordingSettingsInput = Partial<Omit<RecordingSettings, "tenantId">>;

/** Holds for calls that start from now on. A recording keeps what its user agreed to. */
export async function saveRecordingSettings(app: App, tx: Tx, tenant: Tenant, input: RecordingSettingsInput, actor: Actor): Promise<RecordingSettings> {
  if (input.mode && !["off", "audio", "video"].includes(input.mode)) throw refuse("mode", "mode: off, audio or video");
  if (input.quality && !["standard", "low"].includes(input.quality)) throw refuse("quality", "quality: standard or low");
  const days = input.retentionDays;
  if (days !== undefined && !(Number.isInteger(days) && days >= 1 && days <= 3650)) throw refuse("retentionDays", "retentionDays: a whole number from 1 to 3650");
  const next = { ...(await tx.recordingSettings.findUniqueOrThrow({ where: { tenantId: tenant.id } })), ...input };
  if (next.mode === "off" && (input.required || input.transcript)) throw refuse("mode", "With recording off nothing can be required or written down");
  const saved = await tx.recordingSettings.update({ where: { tenantId: tenant.id }, data: next.mode === "off" ? { ...next, required: false, transcript: false } : next });
  if (Object.keys(input).length) await audit(app, tx, { tenantId: tenant.id, actor, action: "settings.recording", targetType: "tenant", targetId: tenant.slug, data: { ...input } });
  return saved;
}

/** Both on one page: what can be recorded depends on which calls there are. */
export interface CallsInput {
  modes: string[];
  hybrid_starts_with_video: boolean;
  fallback_to_voice: boolean;
  weak_network_seconds: number;
  call_minutes: number;
  video_minutes: number;
  /** What the assistant may do in a session. Each holds from the next look of a running session on. */
  officer: { knows_details: boolean; camera_guidance: boolean; free_order: boolean };
  recording: { mode: string; required: boolean; transcript: boolean; quality: string; retention_days: number };
}
export async function callsView(app: App, tx: Tx, tenant: Tenant): Promise<object> {
  const [c, r] = [await callSettings(tx, tenant.id), await tx.recordingSettings.findUniqueOrThrow({ where: { tenantId: tenant.id } })];
  return {
    modes: c.modes, hybrid_starts_with_video: c.hybridStartsWithVideo, fallback_to_voice: c.fallbackToVoice, weak_network_seconds: c.weakNetworkSeconds, call_minutes: c.callMinutes, video_minutes: c.videoMinutes,
    officer: { knows_details: c.officerKnowsDetails, camera_guidance: c.cameraGuidance, free_order: c.freeOrder },
    recording: { mode: r.mode, required: r.required, transcript: r.transcript, quality: r.quality, retention_days: r.retentionDays },
    // What the server is set up for. A choice without it has no effect, and the page says so.
    ready: { calls: app.rooms !== null, faces: app.config.faces, recording: app.config.recordingsDir !== null, looks: await looksLive(app, tx, tenant.id) },
  };
}
export async function saveCalls(app: App, tx: Tx, tenant: Tenant, i: CallsInput, actor: Actor): Promise<object> {
  await saveCallSettings(app, tx, tenant, { modes: i.modes, hybridStartsWithVideo: i.hybrid_starts_with_video, fallbackToVoice: i.fallback_to_voice, weakNetworkSeconds: i.weak_network_seconds, callMinutes: i.call_minutes, videoMinutes: i.video_minutes, officerKnowsDetails: i.officer.knows_details, cameraGuidance: i.officer.camera_guidance, freeOrder: i.officer.free_order }, actor);
  await saveRecordingSettings(app, tx, tenant, { mode: i.recording.mode, required: i.recording.required, transcript: i.recording.transcript, quality: i.recording.quality, retentionDays: i.recording.retention_days }, actor);
  return callsView(app, tx, tenant);
}
