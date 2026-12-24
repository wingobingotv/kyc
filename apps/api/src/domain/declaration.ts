import { randomInt } from "node:crypto";
import { asciiDigits, normalizeName } from "./document.js";

/**
 * The spoken declaration: its words, its code, and what was heard. The sentence comes from here or from
 * the platform's administrators. A language model never writes it: it could change what someone declares.
 */

export const LANGUAGES = ["fa-IR", "ar", "en", "fr"] as const;
export type Language = (typeof LANGUAGES)[number];
const PLACES = ["name", "platform", "code"] as const;

export const DEFAULT_TEMPLATES: Record<Language, string> = {
  "fa-IR": "من، {name}، تأیید می‌کنم که مالک و استفاده‌کنندهٔ شخصی این حساب کاربری در {platform} هستم. کد تأیید من {code} است.",
  ar: "أنا، {name}، أؤكد أنني مالك هذا الحساب في {platform} وأنني أستخدمه شخصيًا. رمز التحقق الخاص بي هو {code}.",
  en: "I, {name}, confirm that I am the owner and personal user of this {platform} account. My verification code is {code}.",
  fr: "Moi, {name}, je confirme être le titulaire de ce compte {platform} et l'utiliser personnellement. Mon code de vérification est le {code}.",
};
/** In place of the name when the officer reads the sentence out: the name stays on our own machines. */
const SPOKEN_NAME: Record<Language, string> = { "fa-IR": "نام و نام خانوادگی‌تان", ar: "اسمك الكامل", en: "your full name", fr: "votre nom complet" };

/** Null when the text can be used, otherwise what is wrong with it. */
export function templateProblem(template: string): string | null {
  if (template.length < 40 || template.length > 400) return "LENGTH";
  for (const place of PLACES) if (template.split(`{${place}}`).length !== 2) return `PLACE_${place.toUpperCase()}`;
  return /[{}<>\n\r]/.test(PLACES.reduce((text, place) => text.replace(`{${place}}`, ""), template)) ? "CHARACTERS" : null;
}

const fill = (template: string, values: Record<(typeof PLACES)[number], string>): string => template.replace(/\{(name|platform|code)\}/g, (_, place: "name" | "platform" | "code") => values[place]);

/** Six digits, easy to read out: no zero at the start and no two alike beside each other. */
export function newCode(): string {
  let code = String(randomInt(1, 10));
  while (code.length < 6) {
    const next = String(randomInt(0, 10));
    if (next !== code.at(-1)) code += next;
  }
  return code;
}

export const declarationText = (template: string, name: string, platform: string, code: string): string => fill(template, { name, platform, code });
/** With the digits apart, so that every voice reads them one by one. */
export const textToReadOut = (template: string, language: Language, platform: string, code: string): string => fill(template, { name: SPOKEN_NAME[language], platform, code: [...code].join(" ") });

// ---- What was heard

const latin = (value: string): string => value.normalize("NFD").replace(/[\u0300-\u036F]/g, "");
/** One spelling for what sounds or looks the same. Punctuation becomes a space, so that "48-29" is two numbers. */
function words(text: string): string[] {
  return latin(asciiDigits(text.toLowerCase()))
    .replace(/[\u064B-\u0655\u0670\u0640]/g, "").replace(/[أإآٱ]/g, "ا").replace(/[ىي]/g, "ی").replace(/ك/g, "ک").replace(/[ةۀ]/g, "ه").replace(/ؤ/g, "و").replace(/ئ/g, "ی")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ").filter(Boolean);
}

const table = (...rows: [number, string][]): Map<string, number> => new Map(rows.flatMap(([value, names]) => names.split(" ").map((name) => [words(name).join(" "), value] as const)));
interface Numbers {
  /** 0 to 19, as far as they are one word. */
  small: Map<string, number>;
  tens: Map<string, number>;
  hundreds: Map<string, number>;
  /** "three hundred": a small number before it. */
  hundred: Set<string>;
  thousand: Set<string>;
  and: Set<string>;
}
const set = (names: string): Set<string> => new Set(names.split(" ").map((n) => words(n).join(" ")));

const NUMBERS: Record<Language, Numbers> = {
  "fa-IR": {
    small: table([0, "صفر"], [1, "یک یه"], [2, "دو"], [3, "سه"], [4, "چهار چار"], [5, "پنج پنش"], [6, "شش شیش"], [7, "هفت"], [8, "هشت"], [9, "نه"], [10, "ده"], [11, "یازده"], [12, "دوازده"], [13, "سیزده"], [14, "چهارده چارده"], [15, "پانزده پونزده"], [16, "شانزده شونزده"], [17, "هفده هیفده"], [18, "هجده هیجده هژده"], [19, "نوزده"]),
    tens: table([20, "بیست"], [30, "سی"], [40, "چهل"], [50, "پنجاه"], [60, "شصت شست"], [70, "هفتاد"], [80, "هشتاد"], [90, "نود"]),
    hundreds: table([100, "صد یکصد"], [200, "دویست"], [300, "سیصد"], [400, "چهارصد چارصد"], [500, "پانصد پونصد"], [600, "ششصد شیشصد"], [700, "هفتصد"], [800, "هشتصد"], [900, "نهصد"]),
    hundred: set("صد"), thousand: set("هزار"), and: set("و"),
  },
  ar: {
    small: table([0, "صفر"], [1, "واحد واحدة أحد إحدى"], [2, "اثنان اثنين اثنا اثني اثنتان اثنتين تنين"], [3, "ثلاثة ثلاث تلاتة"], [4, "أربعة أربع"], [5, "خمسة خمس"], [6, "ستة ست"], [7, "سبعة سبع"], [8, "ثمانية ثماني ثمان تمانية"], [9, "تسعة تسع"], [10, "عشرة عشر"]),
    tens: table([20, "عشرون عشرين"], [30, "ثلاثون ثلاثين"], [40, "أربعون أربعين"], [50, "خمسون خمسين"], [60, "ستون ستين"], [70, "سبعون سبعين"], [80, "ثمانون ثمانين"], [90, "تسعون تسعين"]),
    hundreds: table([100, "مئة مائة مية"], [200, "مئتان مئتين مائتان مائتين"], [300, "ثلاثمئة ثلاثمائة"], [400, "أربعمئة أربعمائة"], [500, "خمسمئة خمسمائة"], [600, "ستمئة ستمائة"], [700, "سبعمئة سبعمائة"], [800, "ثمانمئة ثمانمائة ثمانيمائة"], [900, "تسعمئة تسعمائة"]),
    hundred: set("مئة مائة مية"), thousand: set("ألف آلاف ألفا"), and: set("و"),
  },
  en: {
    small: table([0, "zero oh o nought"], [1, "one"], [2, "two"], [3, "three"], [4, "four"], [5, "five"], [6, "six"], [7, "seven"], [8, "eight"], [9, "nine"], [10, "ten"], [11, "eleven"], [12, "twelve"], [13, "thirteen"], [14, "fourteen"], [15, "fifteen"], [16, "sixteen"], [17, "seventeen"], [18, "eighteen"], [19, "nineteen"]),
    tens: table([20, "twenty"], [30, "thirty"], [40, "forty fourty"], [50, "fifty"], [60, "sixty"], [70, "seventy"], [80, "eighty"], [90, "ninety"]),
    hundreds: new Map(), hundred: set("hundred"), thousand: set("thousand"), and: set("and"),
  },
  fr: {
    small: table([0, "zéro"], [1, "un une"], [2, "deux"], [3, "trois"], [4, "quatre"], [5, "cinq"], [6, "six"], [7, "sept"], [8, "huit"], [9, "neuf"], [10, "dix"], [11, "onze"], [12, "douze"], [13, "treize"], [14, "quatorze"], [15, "quinze"], [16, "seize"]),
    tens: table([20, "vingt"], [30, "trente"], [40, "quarante"], [50, "cinquante"], [60, "soixante"], [70, "septante"], [80, "huitante octante"], [90, "nonante"]),
    hundreds: table([100, "cent"]), hundred: set("cent cents"), thousand: set("mille"), and: set("et"),
  },
};

const known = (n: Numbers, w: string): boolean => /^\d+$/.test(w) || n.small.has(w) || n.tens.has(w) || n.hundreds.has(w) || n.hundred.has(w) || n.thousand.has(w);

/** Persian and Arabic often write "and" together with the number beside it. */
function separate(n: Numbers, w: string): string[] {
  if (known(n, w)) return [w];
  for (let i = w.indexOf("و"); i >= 0; i = w.indexOf("و", i + 1)) {
    const [before, after] = [w.slice(0, i), w.slice(i + 1)];
    if (known(n, after) && (!before || known(n, before))) return before ? [before, "و", after] : ["و", after];
  }
  return [w];
}

/** Every way to read these words as one number below a hundred. A sentence can be read in more than one way: "forty eight" is 48, or 40 and 8. */
function belowHundred(n: Numbers, w: string[], language: Language): number[] {
  const [a, b, c] = w;
  const small = (x: string | undefined): number | undefined => (x === undefined ? undefined : n.small.get(x));
  const out: (number | undefined)[] = [];
  if (w.length === 1) out.push(small(a), n.tens.get(a!));
  const rest = w.length > 1 && n.and.has(b!) ? w.slice(2) : w.slice(1);
  const ten = n.tens.get(a!);
  if (language === "ar") {
    // "eight and forty", and "eight ten" for eighteen.
    if (w.length === 3 && n.and.has(b!) && (small(a) ?? 10) < 10 && n.tens.has(c!)) out.push(small(a)! + n.tens.get(c!)!);
    if (w.length === 2 && small(b) === 10 && (small(a) ?? 10) < 10) out.push(10 + small(a)!);
    return out.filter((v) => v !== undefined);
  }
  const digit = small(rest[0]) ?? 0;
  if (ten !== undefined && rest.length === 1 && digit > 0 && digit < 10) out.push(ten + digit);
  if (language === "fr") {
    if (a === "dix" && w.length === 2 && [7, 8, 9].includes(small(b) ?? 0)) out.push(10 + small(b)!);
    const teens = (x: string[]): number[] => belowHundred(n, x, "fr").filter((v) => v >= 10 && v < 20);
    if (a === "soixante" && rest.length) out.push(...teens(rest).map((v) => 60 + v));
    if (a === "quatre" && (b === "vingt" || b === "vingts")) out.push(...(w.length === 2 ? [80] : [...teens(w.slice(2)), ...(w.length === 3 && (small(c) ?? 0) > 0 && small(c)! < 10 ? [small(c)!] : [])].map((v) => 80 + v)));
  }
  return out.filter((v) => v !== undefined);
}

function belowThousand(n: Numbers, w: string[], language: Language): number[] {
  if (w.length === 1 && /^\d{1,3}$/.test(w[0]!)) return [Number(w[0])];
  const out = belowHundred(n, w, language);
  const one = n.hundreds.get(w[0]!);
  const many = n.small.get(w[0]!);
  const starts: [number, number][] = [...(one !== undefined ? [[one, 1] as [number, number]] : []), ...(many && many < 10 && w[1] !== undefined && n.hundred.has(w[1]) ? [[many * 100, 2] as [number, number]] : [])];
  for (const [value, used] of starts) {
    const rest = w.slice(used + (w[used] !== undefined && n.and.has(w[used]!) ? 1 : 0));
    if (w.length === used) out.push(value);
    else out.push(...belowHundred(n, rest, language).filter((v) => v > 0).map((v) => value + v));
  }
  return out;
}

/** The digits that these words can stand for, taken as one number. */
function readings(n: Numbers, w: string[], language: Language): string[] {
  if (w.length === 1 && /^\d+$/.test(w[0]!)) return [w[0]!];
  const out = belowThousand(n, w, language).map(String);
  const at = w.findIndex((x) => n.thousand.has(x));
  if (at >= 1) {
    const rest = w.slice(at + 1 + (w[at + 1] !== undefined && n.and.has(w[at + 1]!) ? 1 : 0));
    const tails = w.length === at + 1 ? [0] : belowThousand(n, rest, language).filter((v) => v > 0);
    for (const head of belowThousand(n, w.slice(0, at), language)) if (head > 0) for (const tail of tails) out.push(String(head * 1000 + tail));
  }
  return out;
}

/** The longest number in words: "neuf cent quatre vingt dix neuf mille neuf cent quatre vingt dix neuf". */
const LONGEST = 13;

/** Whether exactly this code was said: digit by digit, in pairs, in hundreds or as one number. */
export function codeWasSaid(heard: string, code: string, language: Language): boolean {
  const n = NUMBERS[language];
  const list = words(heard).flatMap((w) => separate(n, w));
  const from = (i: number, rest: string): boolean => {
    if (!rest) return true;
    // Between two numbers, never at the start.
    if (rest !== code && list[i] !== undefined && n.and.has(list[i]!) && from(i + 1, rest)) return true;
    for (let length = 1; length <= LONGEST && i + length <= list.length; length++) {
      const w = list.slice(i, i + length);
      if (!w.every((x) => known(n, x) || n.and.has(x) || (language === "fr" && x === "vingts"))) return false;
      if (readings(n, w, language).some((r) => rest.startsWith(r) && from(i + length, rest.slice(r.length)))) return true;
    }
    return false;
  };
  return list.some((_, i) => from(i, code));
}

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + Number(a[i - 1] !== b[j - 1])));
    row = next;
  }
  return row[b.length]!;
}
const alike = (a: string, b: string): number => 1 - distance(a, b) / Math.max(a.length, b.length, 1);

/** How much of `expected` is in `heard`, from 0 to 1. Without spaces, because a name can be written as one word or as two. */
function heardOf(expected: string[], heard: string[], needed: number): number {
  const near = (a: string | undefined, b: string | undefined): boolean => a !== undefined && b !== undefined && alike(a, b) >= needed;
  const pairs = (list: string[]): string[] => list.slice(1).map((next, i) => list[i]! + next);
  const [heardPairs, expectedPairs] = [pairs(heard), pairs(expected)];
  const found = expected.filter((word, i) => heard.some((h) => near(word, h) || near(expectedPairs[i], h) || near(expectedPairs[i - 1], h)) || heardPairs.some((h) => near(word, h)));
  return expected.length ? found.length / expected.length : 0;
}

/** Loose, because every recogniser spells names its own way. Null when they are in different scripts and cannot be compared. */
export function nameWasSaid(heard: string, name: string): boolean | null {
  const parts = words(normalizeName(name));
  const all = words(heard);
  const arabic = (w: string[]): boolean => w.some((x) => /[\u0600-\u06FF]/.test(x));
  if (!all.length || arabic(parts) !== arabic(all)) return null;
  // Short titles and particles say nothing.
  const telling = parts.filter((p) => p.length > 1);
  return heardOf(telling, all, 0.6) >= 0.6;
}

/** Whether the sentence as a whole was said, apart from the name, the platform and the code. */
export function sentenceWasSaid(heard: string, template: string): boolean {
  return heardOf(words(fill(template, { name: " ", platform: " ", code: " " })).filter((w) => w.length > 1), words(heard), 0.7) >= 0.6;
}
