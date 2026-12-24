export const STATUSES = ["UNDER_REVIEW", "REQUIRED", "INVITED", "IN_PROGRESS", "SUBMITTED", "PROCESSING", "RESUBMISSION_REQUIRED", "TECHNICAL_ERROR", "APPROVED", "REJECTED", "EXPIRED", "CANCELLED"];

/** The filters as they are in the address. Days are the reader's own days. */
export type CaseFilter = Partial<Record<(typeof NAMES)[number], string>>;
const NAMES = ["status", "from", "to", "country", "reason", "priority", "reviewer", "workflow", "call_mode", "escalated", "help"] as const;
export const readFilter = (query: Record<string, string | string[] | undefined>): CaseFilter =>
  Object.fromEntries(NAMES.flatMap((name) => (typeof query[name] === "string" && query[name] ? [[name, query[name]]] : [])));

const DAY = /^\d{4}-\d\d-\d\d$/;
/** What the API is asked for. The last day counts as a whole. */
export function toQuery(filter: CaseFilter): Record<string, string> {
  const { from, to, status, ...rest } = filter;
  const midnight = (day: string, more = 0): string => {
    const [y, m, d] = day.split("-").map(Number);
    return new Date(y!, m! - 1, d! + more).toISOString();
  };
  return { ...rest, ...(status && STATUSES.includes(status) ? { status } : {}), ...(from && DAY.test(from) ? { from: midnight(from) } : {}), ...(to && DAY.test(to) ? { to: midnight(to, 1) } : {}) };
}
