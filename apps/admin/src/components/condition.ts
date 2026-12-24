/** A rule's condition while someone edits it. Every part has an id, so that React keeps the right field when one is removed. */
export type Fact = string | number | boolean;
export type FactType = "number" | "string" | "boolean";
export interface Comparison { fact: string; op: string; value: Fact | Fact[] }
export type Condition = { all: Condition[] } | { any: Condition[] } | Comparison;

export interface DraftGroup { id: number; match: "all" | "any"; parts: Draft[] }
export interface DraftFact { id: number; fact: string; type: FactType; op: string; value: string }
export type Draft = DraftGroup | DraftFact;

export const OPERATORS: Record<FactType, string[]> = { number: ["gte", "gt", "lte", "lt", "eq", "ne", "in"], string: ["eq", "ne", "in"], boolean: ["eq"] };
export const SIGN: Record<string, string> = { gte: "≥", gt: ">", lte: "≤", lt: "<", eq: "=", ne: "≠", in: "∈" };

let next = 0;
export const newFact = (fact = "", type: FactType = "number"): DraftFact => ({ id: ++next, fact, type, op: OPERATORS[type][0]!, value: type === "boolean" ? "true" : "" });
export const newGroup = (match: DraftGroup["match"] = "all"): DraftGroup => ({ id: ++next, match, parts: [newFact()] });

export function toDraft(c: Condition): Draft {
  if ("fact" in c) {
    const first = Array.isArray(c.value) ? c.value[0] : c.value;
    return { id: ++next, fact: c.fact, op: c.op, type: typeof first as FactType, value: Array.isArray(c.value) ? c.value.join(", ") : String(c.value) };
  }
  const match = "all" in c ? "all" : "any";
  return { id: ++next, match, parts: ("all" in c ? c.all : c.any).map(toDraft) };
}
/** The outermost part is always a group, so that there is a place to add to. */
export function toDraftGroup(c: Condition): DraftGroup {
  const draft = toDraft(c);
  return "match" in draft ? draft : { id: ++next, match: "all", parts: [draft] };
}

export function fromDraft(d: Draft): Condition {
  if ("match" in d) {
    const parts = d.parts.map(fromDraft);
    return d.match === "all" ? { all: parts } : { any: parts };
  }
  const one = (text: string): Fact => (d.type === "number" ? Number(text) : d.type === "boolean" ? text === "true" : text.trim());
  return { fact: d.fact.trim(), op: d.op, value: d.op === "in" ? d.value.split(/[,،]/).filter((v) => v.trim()).map(one) : one(d.value) };
}

/** One line for a table, for example: amount ≥ 500 and (country = DE or country = FR). */
export function inWords(c: Condition, words: { all: string; any: string }, inner = false): string {
  if ("fact" in c) return `${c.fact} ${SIGN[c.op] ?? c.op} ${Array.isArray(c.value) ? `{${c.value.join(", ")}}` : c.value}`;
  const parts = "all" in c ? c.all : c.any;
  const line = parts.map((p) => inWords(p, words, true)).join(` ${"all" in c ? words.all : words.any} `);
  return inner && parts.length > 1 ? `(${line})` : line;
}
