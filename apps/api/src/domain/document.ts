import { isValidJalaaliDate, toGregorian } from "jalaali-js";

/** Persian (U+06F0) and Arabic (U+0660) digits to ASCII. */
export function asciiDigits(value: string): string {
  return value.replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0)).replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

/** Arabic yeh and kaf to their Persian forms, and single spaces, so one name has one spelling. */
export function normalizeName(value: string): string {
  return value.normalize("NFC").replace(/[\u064A\u0649]/g, "\u06CC").replace(/\u0643/g, "\u06A9").replace(/\s+/g, " ").trim();
}

export function normalizeDocumentNumber(value: string): string {
  return asciiDigits(value).replace(/[\s-]/g, "").toUpperCase();
}

/** Returns YYYY-MM-DD in the Gregorian calendar, or null when no such day exists. */
export function toIsoDate(value: string, calendar: "gregorian" | "persian"): string | null {
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(asciiDigits(value).trim());
  if (!m) return null;
  let [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (calendar === "persian") {
    if (!isValidJalaaliDate(y, mo, d)) return null;
    ({ gy: y, gm: mo, gd: d } = toGregorian(y, mo, d));
  }
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null;
  return date.toISOString().slice(0, 10);
}

/**
 * Check digit of an Iranian national number. It proves the number is well formed,
 * and nothing about whether the card or the person is genuine.
 */
export function iranianNationalNumberValid(value: string): boolean {
  if (!/^\d{10}$/.test(value) || /^(\d)\1{9}$/.test(value)) return false;
  const digits = [...value].map(Number);
  const sum = digits.slice(0, 9).reduce((total, digit, i) => total + digit * (10 - i), 0);
  const rest = sum % 11;
  return digits[9] === (rest < 2 ? rest : 11 - rest);
}

export function ageOn(birth: string, today: Date): number {
  const [y, m, d] = birth.split("-").map(Number) as [number, number, number];
  const age = today.getUTCFullYear() - y;
  const before = today.getUTCMonth() + 1 < m || (today.getUTCMonth() + 1 === m && today.getUTCDate() < d);
  return before ? age - 1 : age;
}

export interface DocumentDetails {
  full_name: string;
  date_of_birth: string;
  document_number: string;
  expiry_date?: string | undefined;
  calendar: "gregorian" | "persian";
}

/** What the reader found, in the document's own calendar. */
export interface ReadField {
  name: string;
  value: string;
  calendar: "gregorian" | "persian" | null;
  source: "OCR" | "MRZ";
  confidence: number;
}
/** The machine-readable lines have check digits, so they count for more. Then the surer one. */
const better = (a: ReadField, b: ReadField): number => Number(b.source === "MRZ") - Number(a.source === "MRZ") || b.confidence - a.confidence;

const normalized = (f: ReadField): string => f.name === "full_name" ? normalizeName(f.value) : f.name === "document_number" ? normalizeDocumentNumber(f.value) : f.calendar ? toIsoDate(f.value, f.calendar) ?? "" : f.value;
/** Adds the comparable form. A date that does not exist was misread and is left out. */
export function normalizeReading(fields: ReadField[]): (ReadField & { normalized: string })[] {
  return fields.map((f) => ({ ...f, normalized: normalized(f) })).filter((f) => f.normalized);
}

/** To fill in the form. The user sees every value and corrects it: nothing read is taken as given. */
export function prefill(fields: ReadField[]): Partial<DocumentDetails> | null {
  const best = (name: string): ReadField | undefined => fields.filter((f) => f.name === name).sort(better)[0];
  const birth = best("date_of_birth");
  // The form has one calendar for all dates.
  const calendar = birth?.calendar ?? best("expiry_date")?.calendar ?? null;
  const expiry = fields.filter((f) => f.name === "expiry_date" && f.calendar === calendar).sort(better)[0];
  const out = {
    ...(best("full_name") ? { full_name: best("full_name")!.value } : {}), ...(birth ? { date_of_birth: birth.value } : {}),
    ...(best("document_number") ? { document_number: best("document_number")!.value } : {}), ...(expiry ? { expiry_date: expiry.value } : {}),
  };
  return Object.keys(out).length ? { ...out, ...(calendar ? { calendar } : {}) } : null;
}

const script = (value: string): "arabic" | "latin" => (/[\u0600-\u06FF]/.test(value) ? "arabic" : "latin");
const nameKey = (value: string): string => value.normalize("NFD").replace(/[\u0300-\u036F\u064B-\u0655\u0670]/g, "").toUpperCase().replace(/[^\p{L}]+/gu, " ").trim().split(" ").sort().join(" ");

/**
 * Compares what the user confirmed with what was read. Null: nothing to compare with, for example
 * a name in Latin letters on the card and in Persian letters in the form.
 */
export function agrees(name: string, value: string, read: { name: string; normalized: string }[]): boolean | null {
  const same = read.filter((r) => r.name === name && (name !== "full_name" || script(r.normalized) === script(value)));
  if (!same.length) return null;
  return same.some((r) => (name === "full_name" ? nameKey(r.normalized) === nameKey(value) : r.normalized === value));
}

export interface CheckedField {
  name: string;
  original: string;
  normalized: string;
  check: string | null;
}

/** Normalises what the user typed and flags problems for the reviewer. A missing value stays missing. */
export function checkDocument(input: DocumentDetails, doc: { country: string; type: string }, minimumAge: number, today: Date): CheckedField[] {
  const birth = toIsoDate(input.date_of_birth, input.calendar);
  const number = normalizeDocumentNumber(input.document_number);
  const iranianCard = doc.country === "IR" && doc.type === "NATIONAL_ID";
  const fields: CheckedField[] = [
    { name: "full_name", original: input.full_name, normalized: normalizeName(input.full_name), check: null },
    {
      name: "date_of_birth",
      original: input.date_of_birth,
      normalized: birth ?? "",
      check: !birth || birth > today.toISOString().slice(0, 10) ? "DATE_INVALID" : ageOn(birth, today) < minimumAge ? "UNDER_MINIMUM_AGE" : null,
    },
    {
      name: "document_number",
      original: input.document_number,
      normalized: number,
      check: iranianCard && !iranianNationalNumberValid(number) ? "CHECK_DIGIT_INVALID" : null,
    },
  ];
  if (input.expiry_date) {
    const expiry = toIsoDate(input.expiry_date, input.calendar);
    fields.push({
      name: "expiry_date",
      original: input.expiry_date,
      normalized: expiry ?? "",
      check: !expiry ? "DATE_INVALID" : expiry < today.toISOString().slice(0, 10) ? "DOCUMENT_EXPIRED" : null,
    });
  }
  return fields;
}
