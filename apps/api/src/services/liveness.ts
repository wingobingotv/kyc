import { randomInt } from "node:crypto";
import type { Action } from "../adapters/engines.js";
import { ApiError, forTenant, publicId, type App, type Tx } from "../core/app.js";
import { uuid } from "../core/crypto.js";
import { afterFailedTry, currentUserStep } from "../domain/workflow.js";
import type { LivenessChallenge, Step } from "../gen/client.js";
import { loadCase } from "./cases.js";
import { addEvidence, checkImage, dropObject, readObject, storeObject } from "./evidence.js";
import { enginesFor } from "./providers.js";
import { onCurrentStep, orNull, recordResult, setStep, type UserContext } from "./journey.js";

/** Movements in one round. */
const ROUND = 3;
/** From the moment it is asked for until its pictures have arrived. */
const OPEN_MS = 25_000;
/** The browser films for three seconds. Whatever arrives sooner was not filmed after the question. */
const SOONEST_MS = 2_500;
const TURNS: Action[] = ["TURN_LEFT", "TURN_RIGHT"];
const OTHERS: Action[] = ["LOOK_UP", "OPEN_MOUTH", "SMILE"];

const pick = <T>(list: T[]): T => list[randomInt(list.length)]!;
/** Never the same twice in a round, and at least one turn of the head: a flat photo cannot follow that. */
export function nextAction(made: string[]): Action {
  const left = [...TURNS, ...OTHERS].filter((a) => !made.includes(a));
  const turned = made.some((a) => (TURNS as string[]).includes(a));
  return pick(made.length === ROUND - 1 && !turned ? TURNS : left);
}

const view = (c: LivenessChallenge): object => ({ id: publicId("chl", c.id), action: c.action, position: c.position, total: ROUND, expires_at: c.expiresAt.toISOString() });

/** The movements of the round that is under way, in order. */
async function roundOf(tx: Tx, step: Step, sessionId: string): Promise<LivenessChallenge[]> {
  const rows = await tx.livenessChallenge.findMany({ where: { stepId: step.id }, orderBy: [{ createdAt: "desc" }, { position: "desc" }], take: ROUND });
  const round: LivenessChallenge[] = [];
  for (const row of rows) {
    if ((row.outcome !== "MADE" && row.outcome !== "UNCHECKED") || row.sessionId !== sessionId) break;
    round.unshift(row);
    if (row.position === 1) break;
  }
  return round[0]?.position === 1 && round.length < ROUND ? round : [];
}

/**
 * Chooses the next movement. It is chosen only now, so that nobody can prepare for it. Asking again
 * gives the same one with the same end: reloading the page is no way to a more convenient movement.
 */
export async function nextChallenge(app: App, user: UserContext, stepId: string): Promise<object | null> {
  let out: object | null = null;
  await onCurrentStep(app, user, stepId, ["ACTIVE_LIVENESS"], async (tx, _c, step) => {
    const open = await tx.livenessChallenge.findFirst({ where: { stepId, answeredAt: null } });
    if (open && open.expiresAt > app.now() && open.sessionId === user.session.id) {
      out = view(open);
      return;
    }
    if (open) {
      await tx.livenessChallenge.update({ where: { id: open.id }, data: { answeredAt: app.now(), outcome: "EXPIRED" } });
      // It counts as a try. Otherwise one could wait until the wanted movement comes up.
      const next = afterFailedTry(step.attempts + 1, step.maxAttempts);
      await setStep(app, tx, user, step, next, "TOO_SLOW");
      if (next === "NEEDS_REVIEW") return;
    }
    const round = await roundOf(tx, step, user.session.id);
    out = view(await tx.livenessChallenge.create({
      data: { id: uuid(), tenantId: user.tenant.id, caseId: step.caseId, stepId, sessionId: user.session.id, position: round.length + 1, action: nextAction(round.map((r) => r.action)), expiresAt: new Date(app.now().getTime() + OPEN_MS), createdAt: app.now() },
    }));
  });
  return out;
}

export interface MovementReply { accepted: boolean; problem: string | null; finished: boolean }

/** Ten pictures of one movement on one sheet. */
export async function submitMovement(app: App, user: UserContext, stepId: string, sheet: Buffer): Promise<MovementReply> {
  const { step, challenge, first } = await forTenant(app, user.tenant.id, async (tx) => {
    const c = await loadCase(tx, user.session.caseId);
    const current = currentUserStep(c.steps);
    if (c.status !== "IN_PROGRESS" || current?.id !== stepId || current.type !== "ACTIVE_LIVENESS") throw new ApiError(409, "STEP_NOT_ACTIVE", "This is not the current step.");
    const open = await tx.livenessChallenge.findFirst({ where: { stepId, sessionId: user.session.id, answeredAt: null, expiresAt: { gt: app.now() } } });
    if (!open || app.now().getTime() - open.createdAt.getTime() < SOONEST_MS) throw new ApiError(409, "CHALLENGE_EXPIRED", "Ask for a movement first.");
    return { step: current, challenge: open, first: open.position > 1 ? await tx.evidence.findFirst({ where: { stepId, kind: "LIVENESS_1", supersededAt: null } }) : null };
  });
  const { contentType, problem: seen } = await checkImage(sheet);
  const reference = first && await readObject(app, user.tenant, first);
  // A sheet is many small pictures, so the limits for sharpness and size of a document do not fit.
  const light = seen === "TOO_DARK" || seen === "TOO_BRIGHT" ? seen : null;
  const outcome = light ? undefined : await orNull(app, "ACTIVE_LIVENESS", enginesFor(app, user.tenant.id).then((e) => e.movements.movement(sheet, challenge.action as Action, reference)));
  const problem = light ?? (outcome && outcome.verdict !== "PASS" && outcome.verdict !== "NOT_CONFIGURED" ? outcome.problem ?? "MOVEMENT_NOT_SEEN" : null);
  const handOver = outcome === null ? "TECHNICAL_ERROR" : problem && afterFailedTry(step.attempts + 1, step.maxAttempts) === "NEEDS_REVIEW" ? problem : null;
  const kind = `LIVENESS_${challenge.position}`;
  const stored = !problem || handOver ? await storeObject(app, user.tenant, step.caseId, kind, sheet) : null;
  let finished = false;
  try {
    await onCurrentStep(app, user, stepId, ["ACTIVE_LIVENESS"], async (tx, c, now) => {
      const closed = await tx.livenessChallenge.updateMany({ where: { id: challenge.id, answeredAt: null }, data: { answeredAt: app.now(), outcome: problem ? "NOT_MADE" : outcome?.verdict === "PASS" ? "MADE" : "UNCHECKED" } });
      if (closed.count !== 1) throw new ApiError(409, "CHALLENGE_EXPIRED", "Ask for a movement first.");
      if (stored) await addEvidence(app, tx, user.tenant, now, kind, contentType, stored);
      if (outcome) await recordResult(app, tx, user.tenant.id, c.id, "ACTIVE_LIVENESS", challenge.action, stored ? [stored.id] : [], outcome);
      finished = handOver !== null || (!problem && challenge.position === ROUND);
      if (handOver) return setStep(app, tx, user, now, "NEEDS_REVIEW", handOver);
      if (problem) return setStep(app, tx, user, now, "RETRY", problem);
      if (!finished) return;
      const unchecked = (await tx.livenessChallenge.findMany({ where: { stepId }, orderBy: { createdAt: "desc" }, take: ROUND })).some((r) => r.outcome === "UNCHECKED");
      // Made movements prove little by themselves: a mask or a good recording can make them too. That is why the other checks follow.
      return setStep(app, tx, user, now, unchecked ? "NEEDS_REVIEW" : "PASSED", unchecked ? "NOT_CONFIGURED" : null);
    });
  } catch (err) {
    await dropObject(app, stored);
    throw err;
  }
  return { accepted: !problem || handOver !== null, problem: handOver ? null : problem, finished };
}
