/**
 * Rules that turn a platform's signals into a verification or an investigation. Pure functions, no I/O.
 * The same code decides for a real signal and for a trial, so a trial cannot promise something else.
 * There is no action that restricts, rejects or accuses anyone: that is a person's decision.
 */

export type Fact = string | number | boolean;
export type Facts = Record<string, Fact>;

export const OPERATORS = ["eq", "ne", "gt", "gte", "lt", "lte", "in"] as const;
export type Operator = (typeof OPERATORS)[number];
export interface Comparison { fact: string; op: Operator; value: Fact | Fact[] }
export type Condition = { all: Condition[] } | { any: Condition[] } | Comparison;

export const FACT_NAME = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+){0,4}$/;
/** What we know ourselves. A platform cannot send facts with this beginning. */
export const OWN_FACTS = "kyc.";
const MAX_DEPTH = 5;
const MAX_COMPARISONS = 40;

export const RULE_MODES = ["off", "watch", "on"] as const;
/** watch: the rule is worked out and written down, and nothing else happens. */
export type RuleMode = (typeof RULE_MODES)[number];

export interface VerifyAction {
  type: "VERIFY";
  workflow_id: string;
  reason_code: string;
  call_mode: string;
  /** Null: no deadline. */
  due_days: number | null;
  restriction_level: string;
  redirect_after_login: boolean;
  send_email: boolean;
  priority: "LOW" | "NORMAL" | "HIGH";
}
export interface InvestigateAction { type: "INVESTIGATE"; reason_code: string }

export interface RuleDefinition {
  name: string;
  mode: RuleMode;
  /** The lowest number goes first. */
  priority: number;
  /** Kinds of signals. Empty: all. */
  signals: string[];
  condition: Condition;
  /** After it acted for a user, it leaves that user alone for this long. */
  cooldown_hours: number;
  action: VerifyAction | InvestigateAction;
}

const isFact = (v: unknown): v is Fact => typeof v === "boolean" || (typeof v === "string" && v.length <= 200) || (typeof v === "number" && Number.isFinite(v));
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** What is wrong with a condition, or null. */
export function conditionProblem(value: unknown): string | null {
  let comparisons = 0;
  const check = (node: unknown, depth: number): string | null => {
    if (depth > MAX_DEPTH) return "TOO_DEEP";
    if (!isObject(node)) return "NOT_A_CONDITION";
    const keys = Object.keys(node).sort().join();
    if (keys === "all" || keys === "any") {
      const parts = node[keys];
      // An empty "all" would be true for everyone.
      if (!Array.isArray(parts) || !parts.length) return "EMPTY_GROUP";
      return parts.reduce<string | null>((found, part) => found ?? check(part, depth + 1), null);
    }
    if (keys !== "fact,op,value") return "NOT_A_CONDITION";
    if (++comparisons > MAX_COMPARISONS) return "TOO_MANY";
    const { fact, op, value: expected } = node;
    if (typeof fact !== "string" || fact.length > 64 || !FACT_NAME.test(fact)) return "FACT_NAME";
    if (!(OPERATORS as readonly unknown[]).includes(op)) return "OPERATOR";
    if (op === "in") return Array.isArray(expected) && expected.length > 0 && expected.length <= 50 && expected.every(isFact) ? null : "VALUE";
    if (["gt", "gte", "lt", "lte"].includes(op as string)) return typeof expected === "number" && Number.isFinite(expected) ? null : "NUMBER_NEEDED";
    return isFact(expected) ? null : "VALUE";
  };
  return check(value, 1);
}

export interface Compared extends Comparison { actual: Fact | null; met: boolean }

/** A fact that was not sent meets no comparison, not even "is not": a gap in the data must not start anything. */
function compare(c: Comparison, facts: Facts): Compared {
  const actual = Object.hasOwn(facts, c.fact) ? facts[c.fact]! : null;
  let met = false;
  if (actual !== null) {
    if (c.op === "eq") met = actual === c.value;
    else if (c.op === "ne") met = actual !== c.value;
    else if (c.op === "in") met = (c.value as Fact[]).includes(actual);
    else if (typeof actual === "number" && typeof c.value === "number") met = c.op === "gt" ? actual > c.value : c.op === "gte" ? actual >= c.value : c.op === "lt" ? actual < c.value : actual <= c.value;
  }
  return { ...c, actual, met };
}

/** Every comparison is worked out, also after the answer is clear, so that a person can see why. */
export function evaluate(condition: Condition, facts: Facts): { met: boolean; compared: Compared[] } {
  if ("fact" in condition) {
    const one = compare(condition, facts);
    return { met: one.met, compared: [one] };
  }
  const parts = ("all" in condition ? condition.all : condition.any).map((c) => evaluate(c, facts));
  return { met: "all" in condition ? parts.every((p) => p.met) : parts.some((p) => p.met), compared: parts.flatMap((p) => p.compared) };
}

export type Judgement = "NO_MATCH" | "COOLDOWN" | "ACT";

export function judge(rule: Pick<RuleDefinition, "signals" | "condition" | "cooldown_hours">, signal: { type: string; facts: Facts; at: Date }, lastActed: Date | null): { judgement: Judgement; compared: Compared[] } {
  if (rule.signals.length && !rule.signals.includes(signal.type)) return { judgement: "NO_MATCH", compared: [] };
  const { met, compared } = evaluate(rule.condition, signal.facts);
  if (!met) return { judgement: "NO_MATCH", compared };
  const quiet = lastActed !== null && signal.at.getTime() - lastActed.getTime() < rule.cooldown_hours * 3_600_000;
  return { judgement: quiet ? "COOLDOWN" : "ACT", compared };
}
