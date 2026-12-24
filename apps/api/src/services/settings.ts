import { ApiError, type App, type Tx } from "../core/app.js";
import { DEFAULT_TEMPLATES, LANGUAGES, templateProblem, type Language } from "../domain/declaration.js";
import type { Tenant } from "../gen/client.js";
import { declarationSettings, speechSettings } from "./declarations.js";
import { audit, type Actor } from "./records.js";

/** What a platform's own administrators can set. Everything else is set by the operator on the command line. */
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
  calls_first: "azure" | "elevenlabs" | null;
  elevenlabs_permission: string | null;
  elevenlabs_keep_nothing: boolean;
}

export async function speechView(app: App, tx: Tx, tenant: Tenant): Promise<object> {
  const s = await speechSettings(tx, tenant.id);
  return {
    declarations: s.declarations, calls_first: s.callsFirst, elevenlabs_permission: s.elevenLabsPermission, elevenlabs_keep_nothing: s.elevenLabsKeepNothing,
    // What the server is set up for. A choice without it has no effect, and the page says so.
    ready: { own: app.speech.own !== null, elevenlabs: app.speech.elevenLabs !== null },
  };
}

export async function saveSpeech(app: App, tx: Tx, tenant: Tenant, input: SpeechInput, actor: Actor): Promise<object> {
  if ((input.declarations === "elevenlabs" || input.calls_first === "elevenlabs") && !input.elevenlabs_permission) throw new ApiError(400, "VALIDATION_FAILED", "Say where the permission is filed.", [{ field: "elevenlabs_permission", rule: "any.required" }]);
  await tx.speechSettings.update({
    where: { tenantId: tenant.id },
    data: { declarations: input.declarations, callsFirst: input.calls_first, elevenLabsPermission: input.elevenlabs_permission, elevenLabsKeepNothing: input.elevenlabs_keep_nothing },
  });
  await audit(app, tx, { tenantId: tenant.id, actor, action: "settings.speech", targetType: "tenant", targetId: tenant.slug, data: { ...input } });
  return speechView(app, tx, tenant);
}
