import { ApiError, cipherFor, notFound, publicId, readId, type App, type Prisma, type Tx } from "../core/app.js";
import { uuid, type TenantCipher } from "../core/crypto.js";
import { conditionProblem, judge, OWN_FACTS, type Facts, type RuleDefinition } from "../domain/rules.js";
import { OPEN_STATUSES } from "../domain/workflow.js";
import type { Rule, RuleRun, Tenant } from "../gen/client.js";
import { caseView, createCase, type FullCase } from "./cases.js";
import { audit, type Actor } from "./records.js";

const DAY = 24 * 3_600_000;
/** The facts of a signal can be about money. The entry itself stays, without them. */
export const KEEP_FACTS_DAYS = 365;
const TRIAL_SIGNALS = 1000;
/** A person has to look at these. */
const FOR_A_PERSON = ["INVESTIGATE", "FAILED"];
/** After these, the rule leaves the user alone for its cooldown. */
const ACTED = ["CASE_CREATED", "INVESTIGATE"];

const definitionOf = (v: { definition: Prisma.JsonValue }): RuleDefinition => v.definition as unknown as RuleDefinition;
const factsOf = (cipher: TenantCipher, s: { id: string; factsEnc: Uint8Array<ArrayBuffer> | null }): Facts | null => (s.factsEnc ? JSON.parse(cipher.readText(s.factsEnc, `signal:${s.id}:facts`)) as Facts : null);

export interface SignalInput {
  source_event_id: string;
  external_user_id: string;
  type: string;
  occurred_at: Date;
  language: string;
  attributes: Facts;
  contact?: { email?: string };
}

/** What we know about the user ourselves, so that a rule can say "not verified yet" without the platform's help. */
async function ownFacts(app: App, tx: Tx, userId: string): Promise<Facts> {
  const cases = await tx.case.findMany({ where: { externalUserId: userId }, orderBy: { createdAt: "desc" }, select: { status: true, decidedAt: true } });
  const approved = cases.filter((c) => c.status === "APPROVED" && c.decidedAt).map((c) => c.decidedAt!.getTime());
  return {
    "kyc.verified": approved.length > 0,
    "kyc.open_case": cases.some((c) => OPEN_STATUSES.includes(c.status)),
    "kyc.last_status": cases[0]?.status ?? "NONE",
    // Not sent when there was none: a comparison with it is then not met.
    ...(approved.length ? { "kyc.days_since_approval": Math.floor((app.now().getTime() - Math.max(...approved)) / DAY) } : {}),
  };
}

/** Works through all rules for one signal, in one transaction: a signal is either answered as a whole or can be sent again. */
export async function receiveSignal(app: App, tx: Tx, tenant: Tenant, input: SignalInput, actor: Actor): Promise<object> {
  const foreign = Object.keys(input.attributes).filter((name) => name.startsWith(OWN_FACTS));
  if (foreign.length) throw new ApiError(400, "VALIDATION_FAILED", `Names that begin with ${OWN_FACTS} are ours.`, foreign.map((f) => ({ field: `attributes.${f}`, rule: "any.reserved" })));
  const user = await tx.externalUser.upsert({
    where: { tenantId_externalId: { tenantId: tenant.id, externalId: input.external_user_id } }, create: { id: uuid(), tenantId: tenant.id, externalId: input.external_user_id }, update: {},
  });
  // Two signals about one user wait for each other. Otherwise both could find that a rule has not acted yet.
  await tx.$queryRaw`select id from external_users where id = ${user.id}::uuid for update`;
  const cipher = cipherFor(app, tenant);
  const id = uuid();
  const at = app.now();
  const facts = { ...input.attributes, ...(await ownFacts(app, tx, user.id)) };
  const isNew = await tx.signal.createMany({
    data: [{ id, tenantId: tenant.id, sourceEventId: input.source_event_id, externalUserId: user.id, type: input.type, factsEnc: cipher.text(JSON.stringify(facts), `signal:${id}:facts`), occurredAt: input.occurred_at, createdAt: at }],
    skipDuplicates: true,
  });
  if (isNew.count === 0) {
    const earlier = await tx.signal.findUniqueOrThrow({ where: { tenantId_sourceEventId: { tenantId: tenant.id, sourceEventId: input.source_event_id } }, include: { runs: true } });
    return answer(tx, earlier.id, earlier.runs);
  }

  const rules = await tx.rule.findMany({ where: { mode: { not: "off" } }, orderBy: [{ priority: "asc" }, { createdAt: "asc" }] });
  const runs: RuleRun[] = [];
  for (const rule of rules) {
    const definition = definitionOf(await tx.ruleVersion.findUniqueOrThrow({ where: { ruleId_version: { ruleId: rule.id, version: rule.version } } }));
    const last = await tx.ruleRun.findFirst({ where: { ruleId: rule.id, externalUserId: user.id, outcome: { in: ACTED } }, orderBy: { createdAt: "desc" } });
    const { judgement } = judge(definition, { type: input.type, facts, at }, last?.createdAt ?? null);
    if (judgement === "NO_MATCH") continue;
    const result = rule.mode === "watch" ? { outcome: "WATCHED" } : judgement === "COOLDOWN" ? { outcome: "COOLDOWN" } : await act(app, tx, tenant, definition, input, { type: "engine", id: publicId("rule", rule.id) });
    const run = await tx.ruleRun.create({ data: { id: uuid(), tenantId: tenant.id, signalId: id, ruleId: rule.id, ruleVersion: rule.version, externalUserId: user.id, createdAt: at, ...result } });
    runs.push(run);
    await audit(app, tx, { tenantId: tenant.id, actor, action: "rule.run", targetType: "rule", targetId: publicId("rule", rule.id), ...(run.caseId ? { caseId: run.caseId } : {}), data: { version: rule.version, signal: publicId("sig", id), outcome: run.outcome, code: run.code } });
  }
  return answer(tx, id, runs);
}

async function act(app: App, tx: Tx, tenant: Tenant, rule: RuleDefinition, input: SignalInput, actor: Actor): Promise<{ outcome: string; code?: string; caseId?: string }> {
  const a = rule.action;
  if (a.type === "INVESTIGATE") return { outcome: "INVESTIGATE", code: a.reason_code };
  try {
    const { created, case: c } = await createCase(app, tx, tenant, {
      external_user_id: input.external_user_id, reason_code: a.reason_code, workflow_id: a.workflow_id, language: input.language, call_mode: a.call_mode, record_calls: true, priority: a.priority,
      ...(a.due_days ? { due_at: new Date(app.now().getTime() + a.due_days * DAY) } : {}), ...(input.contact ? { contact: input.contact } : {}),
      notification_policy: { send_email: a.send_email }, external_account_policy: { mandatory_verification: true, redirect_after_login: a.redirect_after_login, restriction_level: a.restriction_level },
    }, actor);
    return { outcome: created ? "CASE_CREATED" : "CASE_OPEN", caseId: c.id };
  } catch (err) {
    // For example a kind of call that was switched off since. createCase refuses before it writes anything.
    if (!(err instanceof ApiError)) throw err;
    app.log.error({ code: err.code, rule: rule.name }, "rule could not act");
    return { outcome: "FAILED", code: err.code };
  }
}

async function answer(tx: Tx, signalId: string, runs: RuleRun[]): Promise<object> {
  const caseId = runs.find((r) => r.caseId)?.caseId;
  const c = caseId ? await tx.case.findUnique({ where: { id: caseId }, include: { steps: { orderBy: { position: "asc" } }, externalUser: true, workflowVersion: true } }) as FullCase | null : null;
  return { signal_id: publicId("sig", signalId), verification_case: c && caseView(c), investigation: runs.some((r) => FOR_A_PERSON.includes(r.outcome)) };
}

// ---- Managing the rules

const ruleView = (r: Rule, definition: RuleDefinition, more: object = {}): object => ({ id: publicId("rule", r.id), version: r.version, ...definition, ...more });

export async function listRules(app: App, tx: Tx, tenant: Tenant): Promise<object> {
  const rules = await tx.rule.findMany({ orderBy: [{ priority: "asc" }, { createdAt: "asc" }], include: { versions: { orderBy: { version: "desc" }, include: { savedBy: { select: { name: true } } } } } });
  const since = new Date(app.now().getTime() - 30 * DAY);
  const counts = await tx.ruleRun.groupBy({ by: ["ruleId", "outcome"], where: { createdAt: { gte: since } }, _count: true });
  return {
    items: rules.map((r) => ruleView(r, definitionOf(r.versions[0]!), {
      // The last 30 days.
      outcomes: Object.fromEntries(counts.filter((c) => c.ruleId === r.id).map((c) => [c.outcome, c._count])),
      versions: r.versions.map((v) => ({ version: v.version, at: v.createdAt.toISOString(), by: v.savedBy.name, definition: definitionOf(v) })),
    })),
    workflows: (await tx.workflow.findMany({ orderBy: { key: "asc" }, select: { key: true } })).map((w) => w.key),
    // What signals have really held so far, so that nobody has to guess a name.
    known: await known(app, tx, tenant),
  };
}

async function known(app: App, tx: Tx, tenant: Tenant): Promise<{ signals: string[]; facts: { name: string; type: string }[] }> {
  const cipher = cipherFor(app, tenant);
  const types = await tx.signal.findMany({ distinct: ["type"], select: { type: true }, orderBy: { type: "asc" }, take: 100 });
  const latest = await tx.signal.findMany({ where: { factsEnc: { not: null } }, orderBy: { createdAt: "desc" }, take: 200 });
  const facts = new Map<string, string>([["kyc.verified", "boolean"], ["kyc.open_case", "boolean"], ["kyc.last_status", "string"], ["kyc.days_since_approval", "number"]]);
  for (const s of latest) for (const [name, value] of Object.entries(factsOf(cipher, s)!)) facts.set(name, typeof value);
  return { signals: types.map((t) => t.type), facts: [...facts].map(([name, type]) => ({ name, type })).sort((a, b) => (a.name < b.name ? -1 : 1)) };
}

async function checkDefinition(tx: Tx, tenant: Tenant, d: RuleDefinition): Promise<void> {
  const problem = conditionProblem(d.condition);
  if (problem) throw new ApiError(400, "VALIDATION_FAILED", "The condition cannot be used.", [{ field: "condition", rule: problem }]);
  if (d.action.type === "VERIFY" && !(await tx.workflow.findUnique({ where: { tenantId_key: { tenantId: tenant.id, key: d.action.workflow_id } } }))) throw new ApiError(400, "VALIDATION_FAILED", "The workflow does not exist.", [{ field: "action.workflow_id", rule: "any.only" }]);
}

/** Every change is a new version. Nothing is deleted: "off" is the end of a rule. */
export async function saveRule(app: App, tx: Tx, tenant: Tenant, id: string | null, expected: number | null, definition: RuleDefinition, actor: Actor): Promise<object> {
  await checkDefinition(tx, tenant, definition);
  const same = await tx.rule.findUnique({ where: { tenantId_name: { tenantId: tenant.id, name: definition.name } } });
  if (same && same.id !== id) throw new ApiError(400, "VALIDATION_FAILED", "Another rule has this name.", [{ field: "name", rule: "any.unique" }]);
  const { name, mode, priority } = definition;
  let rule: Rule;
  if (id) {
    const changed = await tx.rule.updateMany({ where: { id, version: expected! }, data: { name, mode, priority, version: { increment: 1 } } });
    const now = await tx.rule.findUnique({ where: { id } });
    if (!now) throw notFound();
    if (changed.count !== 1) throw new ApiError(409, "VERSION_CONFLICT", "The rule has changed. Load it again.");
    rule = now;
  } else rule = await tx.rule.create({ data: { id: uuid(), tenantId: tenant.id, name, mode, priority, createdAt: app.now() } });
  await tx.ruleVersion.create({ data: { ruleId: rule.id, version: rule.version, tenantId: tenant.id, definition: definition as unknown as Prisma.InputJsonObject, savedById: actor.id!, createdAt: app.now() } });
  await audit(app, tx, { tenantId: tenant.id, actor, action: "rule.save", targetType: "rule", targetId: publicId("rule", rule.id), data: { version: rule.version, mode, definition: definition as unknown as Prisma.InputJsonObject } });
  return ruleView(rule, definition);
}

export interface TrialInput {
  rule: RuleDefinition;
  /** One made-up signal, … */
  signal?: { type: string; attributes: Facts };
  /** … or the real ones of the last days. */
  days?: number;
}

/** What a rule would do. Writes nothing. Uses the facts as they were when each signal arrived. */
export async function tryRule(app: App, tx: Tx, tenant: Tenant, input: TrialInput): Promise<object> {
  await checkDefinition(tx, tenant, input.rule);
  const acted = new Map<string, Date>();
  const work = (user: string, signal: { type: string; facts: Facts; at: Date }): { outcome: string; compared: object[] } => {
    const { judgement, compared } = judge(input.rule, signal, acted.get(user) ?? null);
    const outcome = judgement !== "ACT" ? judgement : input.rule.action.type === "INVESTIGATE" ? "INVESTIGATE" : signal.facts["kyc.open_case"] === true ? "CASE_OPEN" : "CASE_CREATED";
    if (ACTED.includes(outcome)) acted.set(user, signal.at);
    return { outcome, compared };
  };
  if (input.signal) return { checked: 1, more: false, items: [{ ...work("", { type: input.signal.type, facts: input.signal.attributes, at: app.now() }), signal_id: null, external_user_id: null, type: input.signal.type, at: app.now().toISOString() }] };

  const cipher = cipherFor(app, tenant);
  const rows = await tx.signal.findMany({
    where: { createdAt: { gte: new Date(app.now().getTime() - (input.days ?? 30) * DAY) }, factsEnc: { not: null } }, orderBy: { createdAt: "desc" }, take: TRIAL_SIGNALS + 1, include: { externalUser: { select: { externalId: true } } },
  });
  const items = rows.slice(0, TRIAL_SIGNALS).reverse()
    .map((s) => ({ ...work(s.externalUserId, { type: s.type, facts: factsOf(cipher, s)!, at: s.createdAt }), signal_id: publicId("sig", s.id), external_user_id: s.externalUser.externalId, type: s.type, at: s.createdAt.toISOString() }))
    .filter((r) => r.outcome !== "NO_MATCH");
  return { checked: Math.min(rows.length, TRIAL_SIGNALS), more: rows.length > TRIAL_SIGNALS, items: items.reverse() };
}

// ---- What the rules did

export interface RunQuery { open?: boolean; rule_id?: string; limit: number; cursor?: string }
export async function listRuns(app: App, tx: Tx, tenant: Tenant, query: RunQuery): Promise<object> {
  const cipher = cipherFor(app, tenant);
  const rows = await tx.ruleRun.findMany({
    where: {
      ...(query.open ? { closedAt: null, outcome: { in: FOR_A_PERSON } } : {}), ...(query.rule_id ? { ruleId: readId("rule", query.rule_id) } : {}),
      ...(query.cursor ? { id: { lt: readId("run", query.cursor) } } : {}),
    },
    include: { signal: true, rule: { select: { name: true } }, externalUser: { select: { externalId: true } }, closedBy: { select: { name: true } } }, orderBy: { id: "desc" }, take: query.limit + 1,
  });
  const items = rows.slice(0, query.limit);
  return {
    items: items.map((r) => ({
      id: publicId("run", r.id), at: r.createdAt.toISOString(), rule: { id: publicId("rule", r.ruleId), name: r.rule.name, version: r.ruleVersion }, external_user_id: r.externalUser.externalId,
      signal: { id: publicId("sig", r.signalId), type: r.signal.type, occurred_at: r.signal.occurredAt.toISOString(), attributes: factsOf(cipher, r.signal) }, outcome: r.outcome, code: r.code, case_id: r.caseId && publicId("case", r.caseId),
      waiting: !r.closedAt && FOR_A_PERSON.includes(r.outcome),
      closed: r.closedAt && { at: r.closedAt.toISOString(), by: r.closedBy!.name, note: cipher.readText(r.noteEnc!, `run:${r.id}:note`) },
    })),
    next_cursor: rows.length > query.limit ? publicId("run", items.at(-1)!.id) : null,
  };
}

/** The result of an investigation, in a person's words. It changes nothing on the account by itself. */
export async function closeRun(app: App, tx: Tx, tenant: Tenant, id: string, note: string, actor: Actor): Promise<void> {
  const done = await tx.ruleRun.updateMany({ where: { id, closedAt: null, outcome: { in: FOR_A_PERSON } }, data: { closedAt: app.now(), closedById: actor.id, noteEnc: cipherFor(app, tenant).text(note, `run:${id}:note`) } });
  if (done.count !== 1) throw notFound();
  await audit(app, tx, { tenantId: tenant.id, actor, action: "rule.closed", targetType: "rule_run", targetId: publicId("run", id) });
}

/** The facts go after their time. That a signal came, and what was done, stays. */
export async function forgetFacts(app: App, tx: Tx): Promise<void> {
  await tx.signal.updateMany({ where: { factsEnc: { not: null }, createdAt: { lt: new Date(app.now().getTime() - KEEP_FACTS_DAYS * DAY) } }, data: { factsEnc: null } });
}
