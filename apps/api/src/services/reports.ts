import { ApiError, cipherFor, forTenant, notFound, publicId, type App, type Prisma, type Tx } from "../core/app.js";
import { uuid } from "../core/crypto.js";
import { buildReport, checkSentences, SENTENCES_SCHEMA, writerPrompt, type CaseFacts, type Ref, type Report, type Sentence, type SpokenLine } from "../domain/report.js";
import type { Report as ReportRow, ReportSettings, Tenant } from "../gen/client.js";
import { EVENT_FOR_STATUS } from "../domain/workflow.js";
import { loadCase, lockCase, publish, type SessionMode } from "./cases.js";
import { audit, ENGINE, type Actor } from "./records.js";

/** WAITING: the findings are there, the text is still being written. OFF: this platform wants none, or the server has no writer that it allows. */
export type TextStatus = "WAITING" | "WRITTEN" | "OFF" | "FAILED";
export const REPORT_JOB = "WRITE_REPORT";
/** Apart from the first, because it can take minutes and the findings of the next case must not wait for it. */
export const TEXT_JOB = "WRITE_REPORT_TEXT";
/** About an hour of conversation. The end matters more than the beginning. */
const MOST_LINES = 400;
/** Together with the lines above, what fits into the context of infra/writer/start.sh with something to spare. The end of a conversation counts more than its beginning. */
const MOST_CHARACTERS = 40_000;

export interface ReportInput { writer: "own" | "outside" | "none"; outside_permission: string | null; language: string }
export const reportSettings = (tx: Tx, tenantId: string): Promise<ReportSettings> => tx.reportSettings.findUniqueOrThrow({ where: { tenantId } });
export const reportSettingsView = (app: App, s: ReportSettings): object => ({
  writer: s.writer, outside_permission: s.outsidePermission, language: s.language,
  ready: { own: app.writer !== null && !app.writer.outside, outside: app.writer?.outside ?? false, model: app.writer?.model ?? null },
});
export async function saveReportSettings(app: App, tx: Tx, tenant: Tenant, i: ReportInput, actor: Actor): Promise<object> {
  if (i.writer === "outside" && !i.outside_permission) throw new ApiError(400, "VALIDATION_FAILED", "Say where the permission is filed.", [{ field: "outside_permission", rule: "any.required" }]);
  const saved = await tx.reportSettings.update({ where: { tenantId: tenant.id }, data: { writer: i.writer, outsidePermission: i.outside_permission, language: i.language } });
  await audit(app, tx, { tenantId: tenant.id, actor, action: "settings.reports", targetType: "tenant", targetId: tenant.slug, data: { ...i } });
  return reportSettingsView(app, saved);
}
const writerFor = (app: App, s: ReportSettings): App["writer"] => (app.writer && s.writer === (app.writer.outside ? "outside" : "own") && (!app.writer.outside || s.outsidePermission) ? app.writer : null);

/** One wish at a time: asking again while one is waiting changes nothing. */
export async function queueReport(app: App, tx: Tx, tenantId: string, caseId: string): Promise<boolean> {
  if (await tx.job.findFirst({ where: { caseId, kind: REPORT_JOB, status: "QUEUED" } })) return false;
  await tx.job.create({ data: { id: uuid(), tenantId, caseId, kind: REPORT_JOB, nextAttemptAt: app.now(), createdAt: app.now() } });
  return true;
}
export async function askForReport(app: App, tx: Tx, tenant: Tenant, caseId: string, actor: Actor): Promise<void> {
  const c = await loadCase(tx, caseId);
  if (!c.submittedAt) throw new ApiError(409, "CASE_INCOMPLETE", "There is nothing to report before the user has finished.");
  if (await queueReport(app, tx, tenant.id, c.id)) await audit(app, tx, { tenantId: tenant.id, actor, action: "report.ask", targetType: "case", targetId: publicId("case", c.id), caseId: c.id });
}

const ref = (type: Ref["type"], prefix: string, id: string): Ref => ({ type, id: publicId(prefix, id) });
const spanOf = (from: Date | null, to: Date | null): number | null => (from && to ? Math.round((to.getTime() - from.getTime()) / 1000) : null);

/** Only what is stored, and for each piece where it is stored. No name, number or date of a person: those stay with their field. */
async function factsOf(tx: Tx, caseId: string): Promise<CaseFacts> {
  const c = await loadCase(tx, caseId);
  const current = await tx.evidence.findMany({ where: { caseId, supersededAt: null }, orderBy: { createdAt: "asc" } });
  const doc = await tx.identityDocument.findFirst({ where: { caseId, supersededAt: null }, include: { fields: { orderBy: { createdAt: "asc" } } } });
  const results = await tx.engineResult.findMany({ where: { caseId }, orderBy: { createdAt: "asc" } });
  const events = await tx.timelineEvent.findMany({ where: { caseId }, orderBy: { createdAt: "asc" } });
  const said = await tx.declaration.findFirst({ where: { caseId, receivedAt: { not: null } }, orderBy: { receivedAt: "desc" } });
  const calls = await tx.call.findMany({ where: { caseId }, orderBy: { createdAt: "asc" } });
  const recordings = await tx.recording.findMany({ where: { caseId }, orderBy: { createdAt: "asc" }, include: { parts: true, _count: { select: { lines: true } } } });
  const help = await tx.supportRequest.findMany({ where: { caseId }, orderBy: { createdAt: "asc" } });
  const tries = await tx.stepAttempt.groupBy({ by: ["stepId"], where: { step: { caseId } }, _count: true });
  const event = (type: string): Ref | null => { const e = events.findLast((x) => x.type === type); return e ? ref("event", "tle", e.id) : null; };
  const known = new Set(current.map((e) => e.id));
  const files = (kinds: string[]): Ref[] => current.filter((e) => kinds.includes(e.kind)).map((e) => ref("evidence", "evd", e.id));
  const first = ref("event", "tle", events[0]!.id);
  // A step that was repeated has older results about pictures that are no longer used.
  const valid = results.filter((r) => r.evidenceIds.every((id) => known.has(id)));
  const latest = valid.filter((r, i) => !valid.slice(i + 1).some((o) => o.stepType === r.stepType && o.subject === r.subject));
  return {
    created: first, reason: c.reasonCode, workflow: c.workflowKey, workflowVersion: c.workflowVersion.version,
    submitted: c.submittedAt && { at: c.submittedAt.toISOString(), seconds: spanOf(c.createdAt, c.submittedAt)!, ref: event(EVENT_FOR_STATUS.SUBMITTED) ?? first },
    decision: c.decidedAt && { status: c.status, reason: c.decisionReason, ref: event(EVENT_FOR_STATUS[c.status]) ?? first },
    document: doc && files(["DOCUMENT_FRONT", "DOCUMENT_BACK"]).length ? { country: doc.country, type: doc.type, evidence: files(["DOCUMENT_FRONT", "DOCUMENT_BACK"]) } : null,
    fields: (doc?.fields ?? []).map((f) => ({ ref: ref("field", "fld", f.id), evidence: f.evidenceId && known.has(f.evidenceId) ? ref("evidence", "evd", f.evidenceId) : null, name: f.name, source: f.source, check: f.checkCode })),
    steps: c.steps.map((s) => ({ ref: ref("step", "step", s.id), type: s.type, status: s.status, code: s.code, attempts: s.attempts, times: tries.find((t) => t.stepId === s.id)?._count ?? 0 })),
    events: events.filter((e) => e.type.startsWith("verification.") || e.type.startsWith("call.")).map((e) => ({ ref: ref("event", "tle", e.id), type: e.type, at: e.createdAt.toISOString() })),
    results: latest.map((r) => ({ ref: ref("result", "res", r.id), evidence: r.evidenceIds.map((id) => ref("evidence", "evd", id)), step: r.stepType, subject: r.subject, verdict: r.verdict, score: r.score, engine: r.engine, version: r.modelVersion ?? r.engineVersion, codes: r.codes })),
    declaration: said && { ref: ref("declaration", "dcl", said.id), evidence: said.evidenceId ? ref("evidence", "evd", said.evidenceId) : null, seconds: said.seconds, checked: said.checkedAt !== null, code: said.codeHeard, name: said.nameHeard, sentence: said.textHeard },
    calls: calls.map((x) => ({ ref: ref("call", "call", x.id), mode: x.mode as SessionMode, started: x.startedAt !== null, seconds: spanOf(x.startedAt, x.endedAt), end: x.endReason })),
    recordings: recordings.map((r) => ({ ref: ref("recording", "rec", r.id), status: r.status, mode: r.mode, seconds: Math.round(Math.max(0, ...r.parts.map((p) => p.durationMs ?? 0)) / 1000), tracks: r.parts.length, lines: r._count.lines, gone: r.deletedAt !== null })),
    help: help.map((h) => ({ ref: ref("help", "sup", h.id), kind: h.kind, answered: h.handledAt !== null })),
  };
}

/** The findings, in one transaction with the end of the job. The text comes later, if at all: a report without it is complete. */
export async function makeReport(app: App, tenant: Tenant, jobId: string): Promise<void> {
  await forTenant(app, tenant.id, async (tx) => {
    const { caseId } = await tx.job.update({ where: { id: jobId }, data: { status: "SUCCEEDED", lastError: null } });
    const c = await lockCase(tx, caseId);
    const last = await tx.report.findFirst({ where: { caseId }, orderBy: { version: "desc" } });
    const settings = await reportSettings(tx, tenant.id);
    const writer = writerFor(app, settings);
    const report = buildReport(await factsOf(tx, caseId));
    // Nobody reads the text of a version that is out of date before it was written.
    await tx.report.updateMany({ where: { caseId, textStatus: "WAITING" }, data: { textStatus: "OFF" } });
    const row = await tx.report.create({
      data: { id: uuid(), tenantId: tenant.id, caseId, version: (last?.version ?? 0) + 1, content: report as unknown as Prisma.InputJsonObject, language: settings.language, textStatus: writer ? "WAITING" : "OFF", model: writer?.model ?? null, createdAt: app.now() },
    });
    if (writer) await tx.job.create({ data: { id: uuid(), tenantId: tenant.id, caseId, kind: TEXT_JOB, nextAttemptAt: app.now(), createdAt: app.now() } });
    await audit(app, tx, { tenantId: tenant.id, actor: ENGINE, action: "report.create", targetType: "report", targetId: publicId("rpt", row.id), caseId, data: { version: row.version, recommendation: report.recommendation.code } });
    await publish(app, tx, tenant, c, "report.generated", { report_id: publicId("rpt", row.id) });
  });
}

/** Rejects when the writer cannot be reached or answers nonsense; the job is then tried again. */
export async function writeText(app: App, tenant: Tenant, caseId: string): Promise<void> {
  const cipher = cipherFor(app, tenant);
  const found = await forTenant(app, tenant.id, async (tx) => {
    const row = await tx.report.findFirst({ where: { caseId, textStatus: "WAITING" } });
    if (!row) return null;
    const writer = writerFor(app, await reportSettings(tx, tenant.id));
    // Another company never gets what was said, only the coded findings. They name nobody.
    const said = writer && !writer.outside ? await tx.transcriptLine.findMany({ where: { recording: { caseId, deletedAt: null } }, orderBy: [{ startedAt: "desc" }, { id: "desc" }], take: MOST_LINES }) : [];
    return { row, writer, spoken: said.map((l) => ({ id: l.id, speaker: l.speaker, text: cipher.readText(l.textEnc, `line:${l.id}`) })) };
  });
  if (!found) return;
  const { row, writer, spoken } = found;
  if (!writer) return noText(app, tenant, caseId, "OFF");
  const report = row.content as unknown as Report;
  let left = MOST_CHARACTERS;
  const said = spoken.filter((l) => (left -= l.text.length) >= 0).reverse();
  const lines: SpokenLine[] = said.map(({ speaker, text }, i) => ({ id: `L${i + 1}`, speaker, text }));
  const sources = [...report.findings, ...lines.map((l, i) => ({ id: l.id, evidence: [ref("line", "line", said[i]!.id)] }))];
  const { answer, used } = await writer.write(writerPrompt(report, lines, row.language), SENTENCES_SCHEMA);
  const { sentences, dropped } = checkSentences(answer, sources);
  await forTenant(app, tenant.id, async (tx) => {
    // The recording may have been deleted while the model was writing. Then nothing may be kept that was taken from it.
    const still = await tx.transcriptLine.count({ where: { id: { in: said.map((l) => l.id) } } });
    const { count } = await tx.report.updateMany({ where: { id: row.id, textStatus: "WAITING" }, data: still === said.length ? { textStatus: "WRITTEN", dropped, model: writer.model, textEnc: cipher.text(JSON.stringify(sentences), `report:${row.id}`) } : { textStatus: "OFF" } });
    if (!count) app.log.info({ report: row.id }, "text came too late");
    if (writer.outside) {
      for (const [unit, amount] of [["LLM_INPUT_TOKENS", used.input], ["LLM_OUTPUT_TOKENS", used.output]] as const) {
        if (amount) await tx.usageRecord.create({ data: { id: uuid(), tenantId: tenant.id, caseId, provider: writer.provider, model: writer.model, unit, amount, createdAt: app.now() } });
      }
    }
  });
}
export const noText = (app: App, tenant: Tenant, caseId: string, status: "OFF" | "FAILED"): Promise<void> =>
  forTenant(app, tenant.id, async (tx) => void await tx.report.updateMany({ where: { caseId, textStatus: "WAITING" }, data: { textStatus: status } }));

/** The sentences can repeat what somebody said, so they go when the conversation or a file goes. The coded findings stay. */
export const forgetText = (tx: Tx, caseId: string): Promise<unknown> => tx.report.updateMany({ where: { caseId, textStatus: { in: ["WRITTEN", "WAITING"] } }, data: { textEnc: null, textStatus: "OFF" } });

function view(app: App, tenant: Tenant, row: ReportRow): object {
  const { recommendation, findings } = row.content as unknown as Report;
  const sentences = row.textEnc ? JSON.parse(cipherFor(app, tenant).readText(row.textEnc, `report:${row.id}`)) as Sentence[] : [];
  return { id: publicId("rpt", row.id), version: row.version, created_at: row.createdAt.toISOString(), recommendation, findings, text: { status: row.textStatus, language: row.language, model: row.model, dropped: row.dropped, sentences: sentences.map(({ section, text, evidence }) => ({ section, text, evidence })) } };
}
/** One version, or the newest. `versions`: all there are. */
export async function reportOf(app: App, tx: Tx, tenant: Tenant, caseId: string, version: number | undefined, actor: Actor): Promise<object> {
  const { id } = await loadCase(tx, caseId);
  const versions = (await tx.report.findMany({ where: { caseId: id }, orderBy: { version: "desc" }, select: { version: true, createdAt: true } })).map((v) => ({ version: v.version, created_at: v.createdAt.toISOString() }));
  const waiting = (await tx.job.count({ where: { caseId: id, kind: REPORT_JOB, status: "QUEUED" } })) > 0;
  const row = await tx.report.findFirst({ where: { caseId: id, ...(version ? { version } : {}) }, orderBy: { version: "desc" } });
  if (!row && version) throw notFound();
  if (row) {
    const targetId = publicId("rpt", row.id);
    // The page asks again every few seconds while a text is being written. That is one look at the report, not a hundred.
    const seen = await tx.auditEvent.findFirst({ where: { caseId: id, action: "report.view", targetId, actorType: actor.type, actorId: actor.id, createdAt: { gt: new Date(app.now().getTime() - 10 * 60_000) } }, select: { id: true } });
    if (!seen) await audit(app, tx, { tenantId: tenant.id, actor, action: "report.view", targetType: "report", targetId, caseId: id });
  }
  return { waiting, versions, report: row && view(app, tenant, row) };
}
