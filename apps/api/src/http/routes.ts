import { createPublicKey } from "node:crypto";
import { Readable } from "node:stream";
import Joi from "joi";
import { asPlatform, forTenant, notFound, publicId, readId, type App } from "../core/app.js";
import { sha256 } from "../core/crypto.js";
import type { DocumentDetails } from "../domain/document.js";
import type { AdminRole } from "../gen/client.js";
import { OFFICER_TOOLS, SUPPORT_KINDS, TOPICS } from "../domain/officer.js";
import { FACT_NAME, RULE_MODES, type RuleDefinition } from "../domain/rules.js";
import { OPEN_STATUSES, STEP_TYPES } from "../domain/workflow.js";
import { addNote, handleSupport, MAY, redeliver, reviewView, signIn, signOut } from "../services/admins.js";
import * as calls from "../services/calls.js";
import { cancelCase, caseView, createCase, decide, extendCase, loadCase, requestResubmission, SESSION_MODES, statusView, type CreateCaseInput, type SessionMode } from "../services/cases.js";
import { LANGUAGES, type Language } from "../domain/declaration.js";
import * as declarations from "../services/declarations.js";
import * as desk from "../services/desk.js";
import { evidenceView, grantAccess, MAX_UPLOAD_BYTES, readObject, renderForReview, useAccess } from "../services/evidence.js";
import * as journey from "../services/journey.js";
import { nextChallenge, submitMovement } from "../services/liveness.js";
import * as recordings from "../services/recordings.js";
import { closeRun, listRules, listRuns, receiveSignal, saveRule, tryRule, type RunQuery, type SignalInput, type TrialInput } from "../services/rules.js";
import { listOfficers, saveOfficer, type OfficerDefinition } from "../services/officers.js";
import { PROVIDERS, type Provider } from "../adapters/providers.js";
import { askForCheck, LANGUAGE_MODELS, providerSettings, providerStatus, providerView, saveProviders, SPEECH, type ProviderInput } from "../services/providers.js";
import { callsView, declarationView, saveCalls, saveDeclaration, saveSpeech, speechView, type CallsInput, type DeclarationInput, type SpeechInput } from "../services/settings.js";
import { caseCosts, costs, listPrices, PER, PRICED, saveCostSettings, savePrice, type CostInput, type PriceInput } from "../services/costs.js";
import { addStaff, auditFilters, auditLog, changeStaff, checkAudit, listStaff, renewAccess, type AuditQuery } from "../services/staff.js";
import { askForReport, reportOf, reportSettings, reportSettingsView, saveReportSettings, type ReportInput } from "../services/reports.js";
import { saveUsage, UNITS, type UsageItem } from "../services/usage.js";
import { createSession, exchangeGrant, revokeSession, sessionView } from "../services/sessions.js";
import { ADMIN_COOKIE, USER_COOKIE, type Caller, type RouteSpec, type TenantCaller } from "./route.js";

const text = (max: number): Joi.StringSchema => Joi.string().trim().min(1).max(max);
const code = Joi.string().pattern(/^[A-Z][A-Z0-9_]{1,63}$/);
/** A date as a document prints it and the form takes it: year, month, day. */
const printedDate = Joi.string().pattern(/^\d{4}[/-]\d{1,2}[/-]\d{1,2}$/);
/** A frame of the live picture is a small JPEG. Anything larger is not one. */
const MAX_FRAME_BYTES = 400_000;
const language = Joi.string().valid("fa-IR", "ar", "en", "fr");
const version = Joi.number().integer().min(1).required();
const decision = Joi.object({ expected_version: version, reason_code: code.required() });
const callMode = Joi.string().valid("video", "voice", "chat", "hybrid", "guided");
const restriction = Joi.string().valid("NONE", "NOTIFY_ONLY", "WITHDRAWAL_BLOCKED", "FINANCIAL_BLOCKED", "GAMEPLAY_BLOCKED", "RESTRICTED_ACCESS");
const priority = Joi.string().valid("LOW", "NORMAL", "HIGH");
const page = Joi.object({
  status: Joi.string().valid(...OPEN_STATUSES, "APPROVED", "REJECTED", "EXPIRED", "CANCELLED"),
  updated_since: Joi.date().iso(),
  limit: Joi.number().integer().min(1).max(100).default(50),
  cursor: Joi.string().max(64),
});
/** Cases of a time, a country, a reviewer and so on: for the list and for its numbers. */
const caseFilter = {
  status: page.extract("status"), from: Joi.date().iso(), to: Joi.date().iso(), country: Joi.string().pattern(/^[A-Z]{2,3}$/), reason: code, priority, reviewer: Joi.string().max(64), workflow: text(64), call_mode: callMode, escalated: Joi.boolean(), help: Joi.boolean(),
};
interface Page { status?: never; updated_since?: Date; limit: number; cursor?: string }
type Decision = { expected_version: number; reason_code: string };

const facts = Joi.object().pattern(FACT_NAME, Joi.alternatives(Joi.string().max(200).allow(""), Joi.number(), Joi.boolean())).max(60);
const rule = {
  name: text(80).required(), mode: Joi.string().valid(...RULE_MODES).required(), priority: Joi.number().integer().min(1).max(1000).required(),
  signals: Joi.array().max(20).unique().items(code).required(),
  // Looked at closely by conditionProblem, which can follow its nesting.
  condition: Joi.object().unknown(true).required(),
  cooldown_hours: Joi.number().integer().min(0).max(24 * 365).required(),
  action: Joi.alternatives().conditional(Joi.object({ type: "INVESTIGATE" }).unknown(true), {
    then: Joi.object({ type: Joi.string().required(), reason_code: code.required() }),
    otherwise: Joi.object({
      type: Joi.string().valid("VERIFY").required(), workflow_id: text(64).required(), reason_code: code.required(), call_mode: callMode.required(), due_days: Joi.number().integer().min(1).max(365).allow(null).required(),
      restriction_level: restriction.required(), redirect_after_login: Joi.boolean().required(), send_email: Joi.boolean().required(), priority: priority.required(),
    }),
  }).required(),
};

const adminRole = Joi.string().valid("REVIEWER", "SENIOR_REVIEWER", "COMPLIANCE", "TENANT_ADMIN").required();
/** The name of a model, a voice or an avatar at a provider. It becomes part of requests, so nothing else may stand in it. */
const theirId = Joi.string().pattern(/^[\w.:/-]{1,120}$/).allow(null).required();
const choices = (names: readonly string[]): Joi.ArraySchema => Joi.array().max(names.length).unique("provider").items(Joi.object({ provider: Joi.string().valid(...names).required(), model: theirId })).required();
const officer = {
  title: text(80).required(), active: Joi.boolean().required(), position: Joi.number().integer().min(1).max(1000).required(),
  voices: Joi.object().min(1).required().pattern(language, Joi.object({ name: text(40).pattern(/^[\p{L}\p{M}\u200c .'’-]+$/u).required(), azure: theirId, elevenlabs: theirId, rate: Joi.number().min(0.7).max(1.3).required() })),
  workflows: Joi.array().max(20).unique().items(text(64)).required(), avatar: theirId, manner: Joi.string().trim().max(600).allow("").required(),
};

/** Routes that need a tenant never include "public" in `access`, so this cannot fail there. */
function tenantOf(caller: Caller): TenantCaller {
  if (caller.kind === "public") throw notFound();
  return caller;
}
function userOf(caller: Caller): Extract<Caller, { kind: "user" }> {
  if (caller.kind !== "user") throw notFound();
  return caller;
}
function officerOf(caller: Caller): Extract<Caller, { kind: "officer" }> {
  if (caller.kind !== "officer") throw notFound();
  return caller;
}
function adminOf(caller: Caller): Extract<Caller, { kind: "admin" }> {
  if (caller.kind !== "admin") throw notFound();
  return caller;
}

export function routes(app: App): RouteSpec[] {
  const inTenant = <T>(caller: Caller, work: Parameters<typeof forTenant<T>>[2]): Promise<T> => forTenant(app, tenantOf(caller).tenant.id, work);
  const define = <B = unknown, Q = unknown>(spec: RouteSpec<B, Q>): RouteSpec => spec as RouteSpec;
  const step = (params: Record<string, string>): string => readId("step", params.stepId!);
  const caseId = (params: Record<string, string>): string => readId("case", params.caseId!);

  return [
    // ---- Platform and reviewers: cases
    define<CreateCaseInput>({
      // Reviewers cannot start one: who is checked is not up to the person who checks.
      method: "POST", path: "/verification-cases", access: ["platform", "admin"], roles: MAY.operate,
      body: Joi.object({
        external_user_id: text(128).required(),
        reason_code: code.required(),
        workflow_id: text(64).required(),
        language: language.required(),
        call_mode: callMode.default("guided"),
        priority: priority.default("NORMAL"),
        record_calls: Joi.boolean().default(true),
        video_declaration: Joi.boolean(),
        required_steps: Joi.array().items(code).max(20),
        due_at: Joi.date().iso(),
        contact: Joi.object({ email: Joi.string().email({ tlds: false }).max(254) }),
        notification_policy: Joi.object({ send_email: Joi.boolean() }),
        external_account_policy: Joi.object({
          mandatory_verification: Joi.boolean(),
          redirect_after_login: Joi.boolean(),
          restriction_level: restriction,
        }),
      }),
      handler: async ({ caller, body }) => {
        const { tenant, actor } = tenantOf(caller);
        const out = await inTenant(caller, (tx) => createCase(app, tx, tenant, body, actor));
        return { status: out.created ? 201 : 200, body: caseView(out.case) };
      },
    }),
    define<unknown, Page>({
      method: "GET", path: "/verification-cases", access: ["platform", "admin"], roles: MAY.read, query: page,
      handler: async ({ caller, query }) => {
        const cursor = query.cursor ? readId("case", query.cursor) : null;
        const rows = await inTenant(caller, (tx) => tx.case.findMany({
          where: { ...(query.status ? { status: query.status } : {}), ...(query.updated_since ? { updatedAt: { gte: query.updated_since } } : {}), ...(cursor ? { id: { lt: cursor } } : {}) },
          include: { steps: { orderBy: { position: "asc" } }, externalUser: true, workflowVersion: true },
          orderBy: { id: "desc" }, take: query.limit + 1,
        }));
        const items = rows.slice(0, query.limit);
        return { status: 200, body: { items: items.map(caseView), next_cursor: rows.length > query.limit ? publicId("case", items.at(-1)!.id) : null } };
      },
    }),
    define({
      method: "GET", path: "/verification-cases/{caseId}", access: ["platform", "admin"], roles: MAY.read,
      handler: async ({ caller, params }) => ({ status: 200, body: caseView(await inTenant(caller, (tx) => loadCase(tx, caseId(params)))) }),
    }),
    define({
      method: "GET", path: "/verification-cases/{caseId}/status", access: ["platform"],
      handler: async ({ caller, params }) => ({ status: 200, body: statusView(await inTenant(caller, (tx) => loadCase(tx, caseId(params)))) }),
    }),
    ...(["approve", "reject"] as const).map((name) => define<Decision>({
      // A person decides. A platform's signature alone never reaches this: it takes a reviewer who is signed in here, or an
      // administrator of the platform's panel whom the platform names under its signature, and who has an account and a role here.
      method: "POST", path: `/verification-cases/{caseId}/${name}`, access: ["admin", "panel"], roles: MAY.decide, body: decision,
      handler: async ({ caller, params, body }) => {
        const { tenant, actor } = adminOf(caller);
        return { status: 200, body: caseView(await inTenant(caller, (tx) => decide(app, tx, tenant, caseId(params), name === "approve" ? "APPROVED" : "REJECTED", body, actor))) };
      },
    })),
    define<{ expected_version: number; steps: { type: string; reason_code: string }[] }>({
      method: "POST", path: "/verification-cases/{caseId}/resubmission", access: ["admin", "panel"], roles: MAY.decide,
      body: Joi.object({ expected_version: version, steps: Joi.array().min(1).max(10).unique("type").items(Joi.object({ type: code.required(), reason_code: code.required() })).required() }),
      handler: async ({ caller, params, body }) => {
        const { tenant, actor } = adminOf(caller);
        return { status: 200, body: caseView(await inTenant(caller, (tx) => requestResubmission(app, tx, tenant, caseId(params), body, actor))) };
      },
    }),
    define<Decision>({
      method: "POST", path: "/verification-cases/{caseId}/cancel", access: ["platform", "admin"], roles: MAY.operate, body: decision,
      handler: async ({ caller, params, body }) => {
        const { tenant, actor } = tenantOf(caller);
        return { status: 200, body: caseView(await inTenant(caller, (tx) => cancelCase(app, tx, tenant, caseId(params), body, actor))) };
      },
    }),
    define<Decision & { required: boolean }>({
      method: "POST", path: "/verification-cases/{caseId}/declaration", access: ["platform", "admin"], roles: MAY.operate, body: decision.keys({ required: Joi.boolean().required() }),
      handler: async ({ caller, params, body }) => {
        const { tenant, actor } = tenantOf(caller);
        return { status: 200, body: caseView(await inTenant(caller, (tx) => declarations.requireDeclaration(app, tx, tenant, caseId(params), body, actor))) };
      },
    }),
    define<{ expected_version: number; due_at: Date }>({
      method: "POST", path: "/verification-cases/{caseId}/extend", access: ["platform", "admin"], roles: MAY.operate,
      body: Joi.object({ expected_version: version, due_at: Joi.date().iso().required() }),
      handler: async ({ caller, params, body }) => {
        const { tenant, actor } = tenantOf(caller);
        return { status: 200, body: caseView(await inTenant(caller, (tx) => extendCase(app, tx, tenant, caseId(params), body, actor))) };
      },
    }),
    define<unknown, Page>({
      method: "GET", path: "/verification-cases/{caseId}/audit-events", access: ["admin"], roles: MAY.audit,
      query: Joi.object({ limit: Joi.number().integer().min(1).max(100).default(50), cursor: Joi.string().pattern(/^\d{1,9}$/) }),
      handler: async ({ caller, params, query }) => {
        const rows = await inTenant(caller, async (tx) => tx.auditEvent.findMany({ where: { caseId: (await loadCase(tx, caseId(params))).id, ...(query.cursor ? { seq: { lt: Number(query.cursor) } } : {}) }, orderBy: { seq: "desc" }, take: query.limit + 1 }));
        const items = rows.slice(0, query.limit);
        return {
          status: 200,
          body: {
            items: items.map((e) => ({ seq: e.seq, at: e.createdAt.toISOString(), actor_type: e.actorType, actor_id: e.actorId, action: e.action, target: e.targetId, data: e.data, hash: e.hash })),
            next_cursor: rows.length > query.limit ? String(items.at(-1)!.seq) : null,
          },
        };
      },
    }),

    // ---- Platform: users and sessions
    define({
      method: "GET", path: "/external-users/{externalUserId}/verification-status", access: ["platform"],
      handler: async ({ caller, params }) => inTenant(caller, async (tx) => {
        const cases = await tx.case.findMany({ where: { externalUser: { externalId: params.externalUserId! } }, orderBy: { createdAt: "desc" } });
        const active = cases.find((c) => OPEN_STATUSES.includes(c.status) || c.status === "EXPIRED");
        // An expired case is still an unmet requirement: waiting for the deadline must not lift it.
        const required = Boolean(active?.mandatory);
        return {
          status: 200,
          body: {
            external_user_id: params.externalUserId, verified: cases.some((c) => c.status === "APPROVED"), required,
            redirect_after_login: required && active!.redirectAfterLogin, restriction_level: required ? active!.restrictionLevel : "NONE", active_case: active ? statusView(active) : null,
          },
        };
      }),
    }),
    define({
      method: "GET", path: "/external-users/{externalUserId}/active-verification-case", access: ["platform"],
      handler: async ({ caller, params }) => inTenant(caller, async (tx) => {
        const c = await tx.case.findFirst({ where: { externalUser: { externalId: params.externalUserId! }, status: { in: OPEN_STATUSES } } });
        if (!c) throw notFound();
        return { status: 200, body: caseView(await loadCase(tx, c.id)) };
      }),
    }),
    define<{ case_id: string; external_user_id: string; return_url: string }>({
      method: "POST", path: "/verification-sessions", access: ["platform"],
      body: Joi.object({ case_id: text(64).required(), external_user_id: text(128).required(), return_url: Joi.string().uri({ scheme: ["https", "http"] }).max(2000).required() }),
      handler: async ({ caller, body }) => {
        const { tenant, actor } = tenantOf(caller);
        return { status: 201, body: await inTenant(caller, (tx) => createSession(app, tx, tenant, readId("case", body.case_id), body, actor)) };
      },
    }),
    define<{ grant: string }>({
      method: "POST", path: "/verification-sessions/exchange-token", access: ["public"], only: "web",
      body: Joi.object({ grant: Joi.string().pattern(/^[\w-]{43}$/).required() }),
      handler: async ({ body }) => {
        const { token, maxAgeMs } = await exchangeGrant(app, body.grant);
        return { status: 204, cookie: { name: USER_COOKIE, value: token, maxAgeMs } };
      },
    }),
    define({
      method: "GET", path: "/verification-sessions/{sessionId}", access: ["platform", "admin"], roles: MAY.read,
      handler: async ({ caller, params }) => {
        const s = await inTenant(caller, (tx) => tx.session.findUnique({ where: { id: readId("ses", params.sessionId!) } }));
        if (!s) throw notFound();
        return { status: 200, body: sessionView(s) };
      },
    }),
    define({
      method: "POST", path: "/verification-sessions/{sessionId}/revoke", access: ["platform", "admin"], roles: MAY.operate,
      handler: async ({ caller, params }) => {
        const { tenant, actor } = tenantOf(caller);
        return { status: 200, body: sessionView(await inTenant(caller, (tx) => revokeSession(app, tx, tenant, readId("ses", params.sessionId!), actor))) };
      },
    }),
    define({
      method: "GET", path: "/invitations/{token}", access: ["public"],
      handler: async ({ params }) => {
        // The link only says where to sign in. It opens nothing and names nobody.
        const hash = new Uint8Array(sha256(params.token!));
        const row = await asPlatform(app, (tx) => tx.invitation.findUnique({ where: { tokenHash: hash }, include: { case: { include: { externalUser: { include: { tenant: true } } } } } }));
        if (!row || row.revokedAt || row.expiresAt <= app.now()) throw notFound();
        const { tenant } = row.case.externalUser;
        return { status: 200, body: { platform: tenant.name, login_url: tenant.loginUrl, support_url: tenant.supportUrl, language: row.case.language } };
      },
    }),

    // ---- The user's own verification
    define({
      method: "GET", path: "/me/verification", access: ["user"],
      handler: async ({ caller }) => ({ status: 200, body: await journey.myVerification(app, userOf(caller)) }),
    }),
    define<{ privacy: boolean; biometric: boolean; assistant: boolean; language: string }>({
      method: "POST", path: "/me/steps/{stepId}/consents", access: ["user"],
      body: Joi.object({ privacy: Joi.boolean().required(), biometric: Joi.boolean().required(), assistant: Joi.boolean().default(false), language: language.required() }),
      handler: async ({ caller, params, body }) => {
        await journey.welcome(app, userOf(caller), step(params), body, body.language);
        return { status: 204 };
      },
    }),
    define<{ camera: boolean }>({
      method: "POST", path: "/me/steps/{stepId}/device-check", access: ["user"], body: Joi.object({ camera: Joi.boolean().required() }),
      handler: async ({ caller, params, body }) => {
        await journey.deviceCheck(app, userOf(caller), step(params), body.camera);
        return { status: 204 };
      },
    }),
    define<{ country: string; type: string }>({
      method: "POST", path: "/me/steps/{stepId}/document", access: ["user"], body: Joi.object({ country: Joi.string().pattern(/^[A-Z]{2}$/).required(), type: code.required() }),
      handler: async ({ caller, params, body }) => {
        await journey.selectDocument(app, userOf(caller), step(params), body);
        return { status: 204 };
      },
    }),
    define({
      method: "POST", path: "/me/steps/{stepId}/image", access: ["user"], binary: MAX_UPLOAD_BYTES,
      handler: async ({ caller, params, raw }) => ({ status: 200, body: await journey.submitImage(app, userOf(caller), step(params), raw) }),
    }),
    define({
      // A frame of the live camera picture, for the officer's hints. It is looked at and dropped.
      method: "POST", path: "/me/steps/{stepId}/look", access: ["user"], binary: MAX_FRAME_BYTES,
      handler: async ({ caller, params, raw }) => ({ status: 200, body: await calls.lookAt(app, userOf(caller), step(params), raw) }),
    }),
    define<DocumentDetails>({
      method: "POST", path: "/me/steps/{stepId}/details", access: ["user"],
      body: Joi.object({
        full_name: text(200).required(), date_of_birth: text(20).required(), document_number: text(64).required(), expiry_date: text(20),
        calendar: Joi.string().valid("gregorian", "persian").required(),
      }),
      handler: async ({ caller, params, body }) => {
        await journey.submitDetails(app, userOf(caller), step(params), body);
        return { status: 204 };
      },
    }),
    define({
      method: "POST", path: "/me/steps/{stepId}/challenge", access: ["user"],
      handler: async ({ caller, params }) => ({ status: 200, body: { challenge: await nextChallenge(app, userOf(caller), step(params)) } }),
    }),
    define({
      method: "POST", path: "/me/steps/{stepId}/movement", access: ["user"], binary: MAX_UPLOAD_BYTES,
      handler: async ({ caller, params, raw }) => ({ status: 200, body: await submitMovement(app, userOf(caller), step(params), raw) }),
    }),
    define<{ language: Language; outside: boolean }>({
      method: "POST", path: "/me/steps/{stepId}/declaration", access: ["user"], body: Joi.object({ consent: Joi.boolean().valid(true).required(), language: language.required(), outside: Joi.boolean().default(false) }),
      handler: async ({ caller, params, body }) => ({ status: 201, body: await declarations.startDeclaration(app, userOf(caller), step(params), body.language, body.outside) }),
    }),
    define({
      method: "POST", path: "/me/steps/{stepId}/declarations/{declarationId}/video", access: ["user"], binary: MAX_UPLOAD_BYTES,
      handler: async ({ caller, params, raw }) => {
        await declarations.submitDeclaration(app, userOf(caller), step(params), readId("dcl", params.declarationId!), raw);
        return { status: 202, body: {} };
      },
    }),
    define({
      method: "POST", path: "/me/steps/{stepId}/alternative", access: ["user"],
      handler: async ({ caller, params }) => {
        await journey.chooseAlternative(app, userOf(caller), step(params));
        return { status: 204 };
      },
    }),
    define<{ kind: string }>({
      method: "POST", path: "/me/support-requests", access: ["user"], body: Joi.object({ kind: Joi.string().valid(...SUPPORT_KINDS).required() }),
      handler: async ({ caller, body }) => {
        await journey.requestSupport(app, userOf(caller), body.kind);
        return { status: 202, body: {} };
      },
    }),

    // ---- The assistant, in a chat or a call: the user's side
    define<{ language: string; recording: string | null; mode: SessionMode | null }>({
      // Without `recording` nothing is recorded: silence is never consent.
      method: "POST", path: "/me/call", access: ["user"],
      body: Joi.object({ consent: Joi.boolean().valid(true).required(), language: language.required(), recording: Joi.string().max(64).allow(null).default(null), mode: Joi.string().valid(...SESSION_MODES).allow(null).default(null) }),
      handler: async ({ caller, body }) => ({ status: 201, body: await calls.startCall(app, userOf(caller), body.language, body.recording, body.mode) }),
    }),
    define({
      method: "POST", path: "/me/call/end", access: ["user"],
      handler: async ({ caller }) => {
        await calls.hangUp(app, userOf(caller));
        return { status: 204 };
      },
    }),

    define<{ on: boolean; reason?: calls.VideoOff }>({
      method: "POST", path: "/me/call/video", access: ["user"],
      body: Joi.object({ on: Joi.boolean().required(), reason: Joi.string().valid(...calls.VIDEO_OFF).when("on", { is: true, then: Joi.forbidden(), otherwise: Joi.required() }) }),
      handler: async ({ caller, body }) => {
        if (body.on) return { status: 201, body: await calls.showFace(app, userOf(caller)) };
        await calls.hideFace(app, userOf(caller), body.reason!);
        return { status: 204 };
      },
    }),

    // ---- The call: the AI officer. Its credential opens these seven routes and nothing else.
    define({
      method: "GET", path: "/officer/call", access: ["officer"],
      handler: async ({ caller }) => ({ status: 200, body: await calls.officerView(app, officerOf(caller)) }),
    }),
    define({
      method: "GET", path: "/officer/setup", access: ["officer"],
      handler: async ({ caller }) => ({ status: 200, body: await calls.officerSetup(app, officerOf(caller)) }),
    }),
    define<{ items: UsageItem[] }>({
      method: "POST", path: "/officer/usage", access: ["officer"], late: true,
      body: Joi.object({
        items: Joi.array().min(1).max(50).required().items(Joi.object({ provider: text(60).required(), model: text(120).required(), unit: Joi.string().valid(...UNITS).required(), amount: Joi.number().min(0).max(1e9).required() })),
      }),
      handler: async ({ caller, body }) => {
        await saveUsage(app, officerOf(caller), body.items);
        return { status: 204 };
      },
    }),
    define({
      method: "POST", path: "/officer/call/joined", access: ["officer"],
      handler: async ({ caller }) => {
        await calls.officerJoined(app, officerOf(caller));
        return { status: 204 };
      },
    }),
    define<{ reason: calls.EndReason }>({
      method: "POST", path: "/officer/call/left", access: ["officer"], body: Joi.object({ reason: Joi.string().valid(...calls.END_REASONS).required() }),
      handler: async ({ caller, body }) => {
        await calls.officerLeft(app, officerOf(caller), body.reason);
        return { status: 204 };
      },
    }),
    define({
      method: "POST", path: "/officer/face", access: ["officer"],
      handler: async ({ caller }) => ({ status: 200, body: await calls.faceTickets(app, officerOf(caller)) }),
    }),
    define<{ number: number; reason: calls.FaceEnd }>({
      method: "POST", path: "/officer/face/ended", access: ["officer"],
      body: Joi.object({ number: Joi.number().integer().min(1).max(100).required(), reason: Joi.string().valid(...calls.FACE_ENDS).required() }),
      handler: async ({ caller, body }) => {
        await calls.faceEnded(app, officerOf(caller), body.number, body.reason);
        return { status: 204 };
      },
    }),
    define<calls.ToolCall>({
      method: "POST", path: "/officer/tools", access: ["officer"],
      body: Joi.object({
        tool: Joi.string().valid(...OFFICER_TOOLS).required(),
        topic: Joi.string().valid(...TOPICS).when("tool", { is: "explain", then: Joi.required(), otherwise: Joi.forbidden() }),
        kind: Joi.string().valid(...SUPPORT_KINDS).when("tool", { is: "request_human_support", then: Joi.required(), otherwise: Joi.forbidden() }),
        step: Joi.string().valid(...STEP_TYPES).when("tool", { is: "open_step", then: Joi.required(), otherwise: Joi.forbidden() }),
        document: code.when("tool", { is: "open_step", otherwise: Joi.forbidden() }),
        country: Joi.string().pattern(/^[A-Z]{2}$/).when("tool", { is: "open_step", otherwise: Joi.forbidden() }),
        // As the form takes them. They are only filled in there, and checked when the user confirms.
        details: Joi.object({ full_name: text(200), date_of_birth: printedDate, document_number: text(64), expiry_date: printedDate, calendar: Joi.string().valid("gregorian", "persian") })
          .min(1).when("tool", { is: "propose_details", then: Joi.required(), otherwise: Joi.forbidden() }),
      }),
      handler: async ({ caller, body }) => ({ status: 200, body: await calls.useTool(app, officerOf(caller), body) }),
    }),

    define<{ lines: recordings.SpokenLine[] }>({
      method: "POST", path: "/officer/transcript", access: ["officer"],
      body: Joi.object({
        lines: Joi.array().min(1).max(20).required().items(Joi.object({
          speaker: Joi.string().valid("user", "officer").required(), started_at: Joi.date().iso().required(), ended_at: Joi.date().iso().min(Joi.ref("started_at")).required(),
          text: text(4000).required(), confidence: Joi.number().min(0).max(1),
        })),
      }),
      handler: async ({ caller, body }) => {
        const { tenant, call } = officerOf(caller);
        await recordings.addTranscript(app, tenant, call, body.lines);
        return { status: 204 };
      },
    }),

    // ---- Reviewers
    define<{ email: string; password: string; code: string }>({
      method: "POST", path: "/admin/sign-in", access: ["public"], only: "admin",
      body: Joi.object({ email: Joi.string().email({ tlds: false }).max(254).required(), password: Joi.string().max(200).required(), code: Joi.string().pattern(/^\d{6}$/).required() }),
      handler: async ({ body }) => {
        const { token, maxAgeMs } = await signIn(app, body);
        return { status: 204, cookie: { name: ADMIN_COOKIE, value: token, maxAgeMs } };
      },
    }),
    define({
      method: "POST", path: "/admin/sign-out", access: ["admin"],
      handler: async ({ request }) => {
        const token = new RegExp(`${ADMIN_COOKIE}=([\\w-]+)`).exec(String(request.headers.cookie))?.[1];
        if (token) await signOut(app, token);
        return { status: 204, cookie: { name: ADMIN_COOKIE, value: "", maxAgeMs: 0 } };
      },
    }),
    define({
      method: "GET", path: "/admin/me", access: ["admin", "panel"],
      handler: async ({ caller }) => {
        const { admin, tenant } = adminOf(caller);
        const may = Object.fromEntries(Object.entries(MAY).map(([name, roles]) => [name, roles.includes(admin.role)]));
        return { status: 200, body: { name: admin.name, role: admin.role, platform: tenant.name, may } };
      },
    }),
    define<unknown, desk.QueueQuery>({
      method: "GET", path: "/admin/cases", access: ["admin"], roles: MAY.read,
      query: Joi.object({ ...caseFilter, limit: page.extract("limit"), cursor: page.extract("cursor") }),
      handler: async ({ caller, query }) => ({ status: 200, body: await inTenant(caller, (tx) => desk.queue(tx, adminOf(caller).admin, query)) }),
    }),
    define<unknown, desk.CaseFilter>({
      method: "GET", path: "/admin/overview", access: ["admin"], roles: MAY.read, query: Joi.object(caseFilter),
      handler: async ({ caller, query }) => ({ status: 200, body: await inTenant(caller, (tx) => desk.overview(app, tx, adminOf(caller).admin, query)) }),
    }),
    define({
      method: "GET", path: "/admin/case-filters", access: ["admin"], roles: MAY.read,
      handler: async ({ caller }) => ({ status: 200, body: await inTenant(caller, (tx) => desk.filterOptions(tx)) }),
    }),
    define({
      method: "GET", path: "/admin/cases/{caseId}/handling", access: ["admin"], roles: MAY.read,
      handler: async ({ caller, params }) => ({ status: 200, body: await inTenant(caller, (tx) => desk.handling(tx, adminOf(caller).admin, caseId(params))) }),
    }),
    define<{ admin_id: string | null }>({
      method: "POST", path: "/admin/cases/{caseId}/assign", access: ["admin"], roles: [...new Set([...MAY.decide, ...MAY.operate])], body: Joi.object({ admin_id: Joi.string().max(64).allow(null).required() }),
      handler: async ({ caller, params, body }) => {
        const { tenant, admin, actor } = adminOf(caller);
        await inTenant(caller, (tx) => desk.assign(app, tx, tenant, admin, caseId(params), body.admin_id, actor));
        return { status: 204 };
      },
    }),
    define<{ reason_code: string | null }>({
      method: "POST", path: "/admin/cases/{caseId}/escalate", access: ["admin"], roles: MAY.decide, body: Joi.object({ reason_code: code.allow(null).required() }),
      handler: async ({ caller, params, body }) => {
        const { tenant, admin, actor } = adminOf(caller);
        await inTenant(caller, (tx) => desk.escalate(app, tx, tenant, admin, caseId(params), body.reason_code, actor));
        return { status: 204 };
      },
    }),
    define({
      method: "POST", path: "/admin/support-requests/{supportRequestId}/handled", access: ["admin"], roles: MAY.openEvidence,
      handler: async ({ caller, params }) => {
        const { tenant, actor } = adminOf(caller);
        await inTenant(caller, (tx) => handleSupport(app, tx, tenant, readId("sup", params.supportRequestId!), actor));
        return { status: 204 };
      },
    }),
    define({
      method: "GET", path: "/admin/cases/{caseId}", access: ["admin", "panel"], roles: MAY.openEvidence,
      handler: async ({ caller, params }) => {
        const { tenant, actor } = adminOf(caller);
        return { status: 200, body: await inTenant(caller, (tx) => reviewView(app, tx, tenant, caseId(params), actor)) };
      },
    }),
    define<{ text: string }>({
      method: "POST", path: "/admin/cases/{caseId}/notes", access: ["admin", "panel"], roles: MAY.openEvidence, body: Joi.object({ text: text(4000).required() }),
      handler: async ({ caller, params, body }) => {
        const { tenant, admin } = adminOf(caller);
        await inTenant(caller, (tx) => addNote(app, tx, tenant, caseId(params), admin.id, body.text));
        return { status: 201, body: {} };
      },
    }),
    define({
      method: "GET", path: "/verification-cases/{caseId}/evidence", access: ["admin"], roles: MAY.openEvidence,
      handler: async ({ caller, params }) => ({ status: 200, body: (await inTenant(caller, async (tx) => tx.evidence.findMany({ where: { caseId: (await loadCase(tx, caseId(params))).id }, orderBy: { createdAt: "asc" } }))).map(evidenceView) }),
    }),
    define<{ reason: string }>({
      method: "POST", path: "/evidence/{evidenceId}/access-token", access: ["admin", "panel"], roles: MAY.openEvidence, body: Joi.object({ reason: text(200).min(5).required() }),
      handler: async ({ caller, params, body }) => {
        const { tenant, actor } = adminOf(caller);
        return { status: 201, body: await inTenant(caller, (tx) => grantAccess(app, tx, tenant, readId("evd", params.evidenceId!), body.reason, actor)) };
      },
    }),
    define({
      method: "GET", path: "/evidence-content/{token}", access: ["admin", "panel"], roles: MAY.openEvidence,
      handler: async ({ caller, params }) => {
        const { tenant, admin } = adminOf(caller);
        const evidence = await inTenant(caller, (tx) => useAccess(app, tx, params.token!, admin.id));
        const data = await readObject(app, tenant, evidence);
        // A video goes out as it came in, under the type that its first bytes showed. The browser may not guess another.
        if (evidence.contentType.startsWith("video/")) return { status: 200, media: { stream: Readable.from([data], { objectMode: false }), type: evidence.contentType, size: data.length, range: null } };
        return { status: 200, image: await renderForReview(data) };
      },
    }),
    define<unknown, { version?: number }>({
      method: "GET", path: "/verification-cases/{caseId}/report", access: ["admin", "panel"], roles: MAY.openEvidence, query: Joi.object({ version: Joi.number().integer().min(1) }),
      handler: async ({ caller, params, query }) => {
        const { tenant, actor } = adminOf(caller);
        return { status: 200, body: await inTenant(caller, (tx) => reportOf(app, tx, tenant, caseId(params), query.version, actor)) };
      },
    }),
    define({
      method: "POST", path: "/verification-cases/{caseId}/report", access: ["admin", "panel"], roles: MAY.openEvidence,
      handler: async ({ caller, params }) => {
        const { tenant, actor } = adminOf(caller);
        await inTenant(caller, (tx) => askForReport(app, tx, tenant, caseId(params), actor));
        return { status: 202 };
      },
    }),
    define({
      method: "GET", path: "/verification-cases/{caseId}/recordings", access: ["admin", "panel"], roles: MAY.openEvidence,
      handler: async ({ caller, params }) => ({ status: 200, body: await inTenant(caller, (tx) => recordings.recordingsOf(tx, caseId(params))) }),
    }),
    define<{ reason: string }>({
      method: "POST", path: "/recordings/{recordingId}/access", access: ["admin", "panel"], roles: MAY.openEvidence, body: Joi.object({ reason: text(200).min(5).required() }),
      handler: async ({ caller, params, body }) => {
        const { tenant, actor } = adminOf(caller);
        return { status: 201, body: await inTenant(caller, (tx) => recordings.openRecording(app, tx, tenant, readId("rec", params.recordingId!), body.reason, actor)) };
      },
    }),
    define({
      method: "GET", path: "/recordings/{recordingId}/transcript", access: ["admin", "panel"], roles: MAY.openEvidence,
      handler: async ({ caller, params }) => {
        const { tenant, admin } = adminOf(caller);
        return { status: 200, body: await inTenant(caller, (tx) => recordings.transcriptOf(app, tx, tenant, readId("rec", params.recordingId!), admin.id)) };
      },
    }),
    define({
      method: "GET", path: "/recordings/{recordingId}/parts/{partId}", access: ["admin", "panel"], roles: MAY.openEvidence,
      handler: async ({ caller, params, request }) => {
        const { tenant, admin } = adminOf(caller);
        return { status: 200, media: await recordings.playPart(app, tenant, readId("rec", params.recordingId!), readId("part", params.partId!), admin.id, request.headers.range as string | undefined) };
      },
    }),

    // ---- Signals and rules
    define<SignalInput>({
      method: "POST", path: "/risk-events", access: ["platform"],
      body: Joi.object({
        source_event_id: text(128).required(), external_user_id: text(128).required(), type: code.required(), occurred_at: Joi.date().iso().required(), language: language.required(),
        attributes: facts.default({}), contact: Joi.object({ email: Joi.string().email({ tlds: false }).max(254) }),
      }),
      handler: async ({ caller, body }) => {
        const { tenant, actor } = tenantOf(caller);
        return { status: 200, body: await inTenant(caller, (tx) => receiveSignal(app, tx, tenant, body, actor)) };
      },
    }),
    define({
      method: "GET", path: "/rules", access: ["admin"], roles: MAY.operate,
      handler: async ({ caller }) => ({ status: 200, body: await inTenant(caller, (tx) => listRules(app, tx, adminOf(caller).tenant)) }),
    }),
    define<RuleDefinition>({
      method: "POST", path: "/rules", access: ["admin"], roles: MAY.settings, body: Joi.object(rule),
      handler: async ({ caller, body }) => {
        const { tenant, actor } = adminOf(caller);
        return { status: 201, body: await inTenant(caller, (tx) => saveRule(app, tx, tenant, null, null, body, actor)) };
      },
    }),
    define<TrialInput>({
      method: "POST", path: "/rules/test", access: ["admin"], roles: MAY.operate,
      body: Joi.object({ rule: Joi.object(rule).required(), signal: Joi.object({ type: code.required(), attributes: facts.required() }), days: Joi.number().integer().min(1).max(365) }).xor("signal", "days"),
      handler: async ({ caller, body }) => ({ status: 200, body: await inTenant(caller, (tx) => tryRule(app, tx, adminOf(caller).tenant, body)) }),
    }),
    define<RuleDefinition & { expected_version: number }>({
      method: "POST", path: "/rules/{ruleId}", access: ["admin"], roles: MAY.settings, body: Joi.object({ expected_version: version, ...rule }),
      handler: async ({ caller, params, body }) => {
        const { tenant, actor } = adminOf(caller);
        const { expected_version, ...definition } = body;
        return { status: 200, body: await inTenant(caller, (tx) => saveRule(app, tx, tenant, readId("rule", params.ruleId!), expected_version, definition, actor)) };
      },
    }),
    define<unknown, RunQuery>({
      method: "GET", path: "/rule-runs", access: ["admin"], roles: MAY.operate,
      query: Joi.object({ open: Joi.boolean(), rule_id: Joi.string().max(64), limit: Joi.number().integer().min(1).max(100).default(50), cursor: Joi.string().max(64) }),
      handler: async ({ caller, query }) => ({ status: 200, body: await inTenant(caller, (tx) => listRuns(app, tx, adminOf(caller).tenant, query)) }),
    }),
    define<{ note: string }>({
      method: "POST", path: "/rule-runs/{runId}/close", access: ["admin"], roles: MAY.operate, body: Joi.object({ note: text(4000).min(5).required() }),
      handler: async ({ caller, params, body }) => {
        const { tenant, actor } = adminOf(caller);
        await inTenant(caller, (tx) => closeRun(app, tx, tenant, readId("run", params.runId!), body.note, actor));
        return { status: 204 };
      },
    }),

    // ---- Settings
    define({
      method: "GET", path: "/admin/settings/declaration", access: ["admin"], roles: MAY.settings,
      handler: async ({ caller }) => ({ status: 200, body: await inTenant(caller, (tx) => declarationView(tx, adminOf(caller).tenant)) }),
    }),
    define<DeclarationInput>({
      method: "POST", path: "/admin/settings/declaration", access: ["admin"], roles: MAY.settings,
      body: Joi.object({
        required: Joi.boolean().required(), max_seconds: Joi.number().integer().min(10).max(30).required(),
        templates: Joi.object(Object.fromEntries(LANGUAGES.map((l) => [l, text(500).required()]))).required(),
        workflows: Joi.array().max(20).unique("workflow_id").items(Joi.object({ workflow_id: text(64).required(), required: Joi.boolean().allow(null).required() })).required(),
      }),
      handler: async ({ caller, body }) => {
        const { tenant, actor } = adminOf(caller);
        return { status: 200, body: await inTenant(caller, (tx) => saveDeclaration(app, tx, tenant, body, actor)) };
      },
    }),
    define({
      method: "GET", path: "/admin/settings/speech", access: ["admin"], roles: MAY.settings,
      handler: async ({ caller }) => ({ status: 200, body: await inTenant(caller, (tx) => speechView(app, tx, adminOf(caller).tenant)) }),
    }),
    define<SpeechInput>({
      method: "POST", path: "/admin/settings/speech", access: ["admin"], roles: MAY.settings,
      body: Joi.object({
        declarations: Joi.string().valid("own", "elevenlabs").required(),
        elevenlabs_permission: text(200).min(5).allow(null).required(), elevenlabs_keep_nothing: Joi.boolean().required(),
      }),
      handler: async ({ caller, body }) => {
        const { tenant, actor } = adminOf(caller);
        return { status: 200, body: await inTenant(caller, (tx) => saveSpeech(app, tx, tenant, body, actor)) };
      },
    }),
    define({
      method: "GET", path: "/admin/settings/reports", access: ["admin"], roles: MAY.settings,
      handler: async ({ caller }) => ({ status: 200, body: await inTenant(caller, async (tx) => reportSettingsView(app, await reportSettings(tx, adminOf(caller).tenant.id))) }),
    }),
    define<ReportInput>({
      method: "POST", path: "/admin/settings/reports", access: ["admin"], roles: MAY.settings,
      body: Joi.object({ writer: Joi.string().valid("own", "outside", "none").required(), outside_permission: text(200).min(5).allow(null).required(), language: Joi.string().valid("fa", "ar", "en", "fr").required() }),
      handler: async ({ caller, body }) => {
        const { tenant, actor } = adminOf(caller);
        return { status: 200, body: await inTenant(caller, (tx) => saveReportSettings(app, tx, tenant, body, actor)) };
      },
    }),
    define({
      method: "GET", path: "/admin/settings/calls", access: ["admin"], roles: MAY.settings,
      handler: async ({ caller }) => ({ status: 200, body: await inTenant(caller, (tx) => callsView(app, tx, adminOf(caller).tenant)) }),
    }),
    define<CallsInput>({
      method: "POST", path: "/admin/settings/calls", access: ["admin"], roles: MAY.settings,
      body: Joi.object({
        modes: Joi.array().min(1).max(5).unique().items(callMode).required(), hybrid_starts_with_video: Joi.boolean().required(), fallback_to_voice: Joi.boolean().required(),
        weak_network_seconds: Joi.number().integer().min(3).max(60).required(), call_minutes: Joi.number().integer().min(1).max(20).required(), video_minutes: Joi.number().integer().min(1).max(20).required(),
        officer: Joi.object({ knows_details: Joi.boolean().required(), camera_guidance: Joi.boolean().required(), free_order: Joi.boolean().required() }).required(),
        recording: Joi.object({
          mode: Joi.string().valid("off", "audio", "video").required(), required: Joi.boolean().required(), transcript: Joi.boolean().required(), quality: Joi.string().valid("standard", "low").required(), retention_days: Joi.number().integer().min(1).max(3650).required(),
        }).required(),
      }),
      handler: async ({ caller, body }) => {
        const { tenant, actor } = adminOf(caller);
        return { status: 200, body: await inTenant(caller, (tx) => saveCalls(app, tx, tenant, body, actor)) };
      },
    }),
    define({
      method: "GET", path: "/admin/settings/providers", access: ["admin"], roles: MAY.settings,
      handler: async ({ caller }) => ({ status: 200, body: await inTenant(caller, async (tx) => providerView(await providerSettings(tx, adminOf(caller).tenant.id))) }),
    }),
    define<ProviderInput>({
      method: "POST", path: "/admin/settings/providers", access: ["admin"], roles: MAY.settings,
      body: Joi.object({
        language_model: choices(LANGUAGE_MODELS), hearing: choices(SPEECH), speaking: choices(SPEECH),
        answer_tokens: Joi.number().integer().min(100).max(4000).allow(null).required(), checks: Joi.string().valid("own", "person").required(),
      }),
      handler: async ({ caller, body }) => {
        const { tenant, actor } = adminOf(caller);
        return { status: 200, body: await inTenant(caller, (tx) => saveProviders(app, tx, tenant, body, actor)) };
      },
    }),
    define({
      method: "GET", path: "/admin/providers", access: ["admin"], roles: MAY.settings,
      handler: async () => ({ status: 200, body: await providerStatus(app) }),
    }),
    define<{ name: Provider }>({
      method: "POST", path: "/admin/providers/check", access: ["admin"], roles: MAY.settings, body: Joi.object({ name: Joi.string().valid(...PROVIDERS).required() }),
      handler: async ({ caller, body }) => {
        const { tenant, actor } = adminOf(caller);
        await inTenant(caller, (tx) => askForCheck(app, tx, tenant, body.name, actor));
        return { status: 202 };
      },
    }),
    define({
      method: "GET", path: "/admin/officers", access: ["admin"], roles: MAY.settings,
      handler: async ({ caller }) => ({ status: 200, body: await inTenant(caller, listOfficers) }),
    }),
    define<OfficerDefinition>({
      method: "POST", path: "/admin/officers", access: ["admin"], roles: MAY.settings, body: Joi.object(officer),
      handler: async ({ caller, body }) => {
        const { tenant, actor } = adminOf(caller);
        return { status: 201, body: await inTenant(caller, (tx) => saveOfficer(app, tx, tenant, null, null, body, actor)) };
      },
    }),
    define<OfficerDefinition & { expected_version: number }>({
      method: "POST", path: "/admin/officers/{officerId}", access: ["admin"], roles: MAY.settings, body: Joi.object({ expected_version: version, ...officer }),
      handler: async ({ caller, params, body }) => {
        const { tenant, actor } = adminOf(caller);
        const { expected_version, ...definition } = body;
        return { status: 200, body: await inTenant(caller, (tx) => saveOfficer(app, tx, tenant, readId("off", params.officerId!), expected_version, definition, actor)) };
      },
    }),
    define<unknown, { from: Date; to: Date }>({
      method: "GET", path: "/admin/costs", access: ["admin"], roles: MAY.settings, query: Joi.object({ from: Joi.date().iso().required(), to: Joi.date().iso().min(Joi.ref("from")).required() }),
      handler: async ({ caller, query }) => ({ status: 200, body: await inTenant(caller, (tx) => costs(app, tx, adminOf(caller).tenant, query.from, query.to)) }),
    }),
    define<CostInput>({
      method: "POST", path: "/admin/costs/settings", access: ["admin"], roles: MAY.settings,
      body: Joi.object({ currency: Joi.string().pattern(/^[A-Z]{3}$/).required(), monthly_budget: Joi.number().positive().max(1e9).allow(null).required(), monthly_fixed: Joi.number().min(0).max(1e9).allow(null).required() }),
      handler: async ({ caller, body }) => {
        const { tenant, actor } = adminOf(caller);
        await inTenant(caller, (tx) => saveCostSettings(app, tx, tenant, body, actor));
        return { status: 204 };
      },
    }),
    define({
      method: "GET", path: "/admin/prices", access: ["admin"], roles: MAY.settings,
      handler: async ({ caller }) => ({ status: 200, body: await inTenant(caller, listPrices) }),
    }),
    define<PriceInput>({
      method: "POST", path: "/admin/prices", access: ["admin"], roles: MAY.settings,
      body: Joi.object({ provider: Joi.string().valid(...PRICED).required(), model: theirId, unit: Joi.string().valid(...Object.keys(PER)).required(), price: Joi.number().min(0).max(1e6).required(), valid_from: Joi.date().iso().required() }),
      handler: async ({ caller, body }) => {
        const { tenant, actor } = adminOf(caller);
        await inTenant(caller, (tx) => savePrice(app, tx, tenant, body, actor));
        return { status: 204 };
      },
    }),
    define({
      method: "GET", path: "/admin/cases/{caseId}/costs", access: ["admin"], roles: MAY.operate,
      handler: async ({ caller, params }) => ({ status: 200, body: await inTenant(caller, async (tx) => caseCosts(tx, adminOf(caller).tenant, (await loadCase(tx, caseId(params))).id)) }),
    }),
    define({
      method: "GET", path: "/admin/staff", access: ["admin"], roles: MAY.settings,
      handler: async ({ caller }) => ({ status: 200, body: await inTenant(caller, (tx) => listStaff(app, tx, adminOf(caller).admin)) }),
    }),
    define<{ name: string; email: string; role: AdminRole }>({
      method: "POST", path: "/admin/staff", access: ["admin"], roles: MAY.settings,
      body: Joi.object({ name: text(120).required(), email: Joi.string().email({ tlds: false }).max(254).lowercase().required(), role: adminRole }),
      handler: async ({ caller, body }) => {
        const { tenant, actor } = adminOf(caller);
        return { status: 201, body: await inTenant(caller, (tx) => addStaff(app, tx, tenant, body, actor)) };
      },
    }),
    define<{ role: AdminRole; active: boolean }>({
      method: "POST", path: "/admin/staff/{adminId}", access: ["admin"], roles: MAY.settings, body: Joi.object({ role: adminRole, active: Joi.boolean().required() }),
      handler: async ({ caller, params, body }) => {
        const { tenant, admin, actor } = adminOf(caller);
        await inTenant(caller, (tx) => changeStaff(app, tx, tenant, admin, readId("adm", params.adminId!), body, actor));
        return { status: 204 };
      },
    }),
    define({
      method: "POST", path: "/admin/staff/{adminId}/access", access: ["admin"], roles: MAY.settings,
      handler: async ({ caller, params }) => {
        const { tenant, admin, actor } = adminOf(caller);
        return { status: 200, body: await inTenant(caller, (tx) => renewAccess(app, tx, tenant, admin, readId("adm", params.adminId!), actor)) };
      },
    }),
    define<unknown, AuditQuery>({
      method: "GET", path: "/admin/audit", access: ["admin"], roles: MAY.audit,
      query: Joi.object({ action: Joi.string().pattern(/^[a-z._]{1,64}$/), admin: Joi.string().max(64), from: Joi.date().iso(), to: Joi.date().iso(), limit: Joi.number().integer().min(1).max(100).default(50), cursor: Joi.string().pattern(/^\d{1,9}$/) }),
      handler: async ({ caller, query }) => ({ status: 200, body: await inTenant(caller, (tx) => auditLog(tx, query)) }),
    }),
    define({
      method: "GET", path: "/admin/audit/filters", access: ["admin"], roles: MAY.audit,
      handler: async ({ caller }) => ({ status: 200, body: await inTenant(caller, auditFilters) }),
    }),
    define({
      method: "POST", path: "/admin/audit/check", access: ["admin"], roles: MAY.audit,
      handler: async ({ caller }) => ({ status: 200, body: await inTenant(caller, (tx) => checkAudit(tx, adminOf(caller).tenant)) }),
    }),
    define({
      method: "GET", path: "/admin/webhook-deliveries", access: ["admin"], roles: MAY.operate,
      handler: async ({ caller }) => {
        const rows = await inTenant(caller, (tx) => tx.webhookDelivery.findMany({ orderBy: { id: "desc" }, take: 100, include: { event: true, endpoint: true } }));
        return {
          status: 200,
          body: rows.map((d) => ({
            id: publicId("dlv", d.id), event_id: publicId("evt", d.eventId), type: d.event.type, case_id: publicId("case", d.event.caseId), url: d.endpoint.url, status: d.status, attempts: d.attempts,
            last_status_code: d.lastStatusCode, last_error: d.lastError, created_at: d.event.createdAt.toISOString(), delivered_at: d.deliveredAt?.toISOString() ?? null,
          })),
        };
      },
    }),
    define({
      method: "POST", path: "/admin/webhook-deliveries/{deliveryId}/redeliver", access: ["admin"], roles: MAY.operate,
      handler: async ({ caller, params }) => {
        const { tenant, actor } = adminOf(caller);
        await inTenant(caller, (tx) => redeliver(app, tx, tenant, readId("dlv", params.deliveryId!), actor));
        return { status: 202, body: {} };
      },
    }),
    define({
      method: "GET", path: "/keys", access: ["public"],
      handler: async () => ({ status: 200, body: [{ key_id: app.config.signingKeyId, public_key: createPublicKey(app.config.signingKey).export({ type: "spki", format: "pem" }) }] }),
    }),
  ];
}
