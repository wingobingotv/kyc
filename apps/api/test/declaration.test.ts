import { describe, expect, it } from "vitest";
import { codeWasSaid, declarationText, DEFAULT_TEMPLATES, LANGUAGES, nameWasSaid, newCode, sentenceWasSaid, templateProblem, textToReadOut, type Language } from "../src/domain/declaration.js";
import { agrees, normalizeReading, prefill, type ReadField } from "../src/domain/document.js";

describe("the code", () => {
  it("is six digits that are easy to say, and different every time", () => {
    const codes = Array.from({ length: 500 }, newCode);
    for (const code of codes) expect(code).toMatch(/^[1-9]\d{5}$/);
    expect(codes.some((c) => /(\d)\1/.test(c))).toBe(false);
    expect(new Set(codes).size).toBeGreaterThan(490);
  });

  const said: [Language, string, string][] = [
    ["fa-IR", "482913", "کد تأیید من ۴۸۲۹۱۳ است"],
    ["fa-IR", "482913", "کد من چهار هشت دو نه یک سه است"],
    ["fa-IR", "482913", "کد من چهل و هشت بیست و نه سیزده است"],
    ["fa-IR", "482913", "کد من چهل‌و‌هشت، بیست‌ونه، سیزده است"],
    ["fa-IR", "482913", "چهارصد و هشتاد و دو نهصد و سیزده"],
    ["fa-IR", "482913", "چهارصد و هشتاد و دو هزار و نهصد و سیزده"],
    ["fa-IR", "605080", "شیش صفر پنج صفر هشت صفر"],
    ["fa-IR", "605080", "شصت پنجاه هشتاد"],
    ["fa-IR", "605080", "ششصد و پنج هزار و هشتاد"],
    ["ar", "482913", "رمزي هو أربعة ثمانية اثنان تسعة واحد ثلاثة"],
    ["ar", "482913", "ثمانية وأربعون تسعة وعشرون ثلاثة عشر"],
    ["ar", "482913", "٤٨ ٢٩ ١٣"],
    ["en", "482913", "My code is four eight two nine one three."],
    ["en", "482913", "forty-eight, twenty-nine, thirteen"],
    ["en", "482913", "four hundred and eighty-two thousand nine hundred and thirteen"],
    ["en", "105938", "one oh five, nine thirty-eight"],
    ["en", "482913", "My code is 482,913"],
    ["fr", "482913", "quarante-huit vingt-neuf treize"],
    ["fr", "719297", "soixante et onze, quatre-vingt-douze, quatre-vingt-dix-sept"],
    ["fr", "817098", "quatre-vingt-un, soixante-dix, nonante-huit"],
    ["fr", "482913", "quatre cent quatre-vingt-deux mille neuf cent treize"],
  ];
  it.each(said)("%s %s: %s", (language, code, heard) => expect(codeWasSaid(heard, code, language)).toBe(true));

  const other: [Language, string, string][] = [
    ["fa-IR", "482913", "کد من چهار هشت دو نه یک است"],
    ["fa-IR", "482913", "کد من چهار هشت دو یک نه سه است"],
    ["fa-IR", "482913", "چهار هشت دو و بعد نه یک سه"],
    ["fa-IR", "482913", ""],
    ["fa-IR", "482913", "۴۸۲۹۱۴"],
    ["en", "482913", "four eight two nine thirty"],
    ["en", "482913", "forty-eight twenty-nine thirty"],
    ["fr", "719297", "soixante et onze quatre-vingt-douze quatre-vingt-sept"],
    ["ar", "482913", "ثمانية وأربعون تسعة وعشرون ثلاثة"],
  ];
  it.each(other)("not accepted: %s %s: %s", (language, code, heard) => expect(codeWasSaid(heard, code, language)).toBe(false));

  it("is found for every number of three digits that is read out in digits, in every language", () => {
    const digits: Record<Language, string[]> = {
      "fa-IR": "صفر یک دو سه چهار پنج شش هفت هشت نه".split(" "), ar: "صفر واحد اثنان ثلاثة أربعة خمسة ستة سبعة ثمانية تسعة".split(" "),
      en: "zero one two three four five six seven eight nine".split(" "), fr: "zéro un deux trois quatre cinq six sept huit neuf".split(" "),
    };
    for (const language of LANGUAGES) {
      for (let i = 0; i < 300; i++) {
        const code = newCode();
        const heard = [...code].map((d) => digits[language][Number(d)]).join(" ");
        expect(codeWasSaid(heard, code, language), `${language} ${heard}`).toBe(true);
        expect(codeWasSaid(heard, code.slice(0, 5) + String((Number(code[5]) + 1) % 10), language), `${language} ${heard}`).toBe(false);
      }
    }
  });
});

describe("the sentence", () => {
  it("has our own text in every language, with each place once", () => {
    for (const language of LANGUAGES) {
      const template = DEFAULT_TEMPLATES[language];
      expect(templateProblem(template)).toBeNull();
      const text = declarationText(template, "سارا نمونه", "WingoBingo", "482913");
      expect(text).toContain("482913");
      expect(sentenceWasSaid(text, template)).toBe(true);
      expect(sentenceWasSaid("من کد را می‌خوانم 482913 the code", template)).toBe(false);
    }
  });
  it("keeps the name out of what is read aloud", () => {
    const spoken = textToReadOut(DEFAULT_TEMPLATES["fa-IR"], "fa-IR", "وینگو بینگو", "482913");
    expect(spoken).toContain("4 8 2 9 1 3");
    expect(spoken).toContain("نام و نام خانوادگی");
  });
  it("refuses a text that lacks something", () => {
    const good = DEFAULT_TEMPLATES.en;
    expect(templateProblem(good.replace("{code}", ""))).toBe("PLACE_CODE");
    expect(templateProblem(`${good} {name}`)).toBe("PLACE_NAME");
    expect(templateProblem(`${good} <b>`)).toBe("CHARACTERS");
    expect(templateProblem(`${good} {other}`)).toBe("CHARACTERS");
    expect(templateProblem("{name}{platform}{code}")).toBe("LENGTH");
  });
  it("does not let a name decide about places in the text", () => {
    expect(declarationText("I, {name}, at {platform}: {code}", "{code} $&", "P", "1")).toBe("I, {code} $&, at P: 1");
  });
});

describe("the name", () => {
  it.each([
    ["من سارا نمونه تایید میکنم", "سارا نمونه", true],
    ["من علی رضا محمدی تأیید می‌کنم", "علیرضا محمدی", true],
    ["من علیرضا محمدی هستم", "علی رضا محمدی", true],
    ["من پریسا کریمی تایید میکنم", "سارا نمونه", false],
    ["I Anna Maria Eriksen confirm", "ANNA MARIA ERIKSSON", true],
    ["من آنا ماریا تأیید می‌کنم", "ANNA MARIA ERIKSSON", null],
    ["", "سارا نمونه", null],
  ])("%s · %s", (heard, name, expected) => expect(nameWasSaid(heard, name)).toBe(expected));
});

describe("what was read from the document", () => {
  const field = (name: string, value: string, more: Partial<ReadField> = {}): ReadField => ({ name, value, calendar: null, source: "OCR", confidence: 0.9, ...more });
  const card = [field("full_name", "سارا نمونه"), field("document_number", "۰۱۲۳۴۵۶۷۸۹"), field("date_of_birth", "۱۳۷۰/۰۱/۱۵", { calendar: "persian" }), field("expiry_date", "2031-03-21", { calendar: "gregorian" })];

  it("fills the form in one calendar and leaves the rest empty", () => {
    expect(prefill(card)).toEqual({ full_name: "سارا نمونه", document_number: "۰۱۲۳۴۵۶۷۸۹", date_of_birth: "۱۳۷۰/۰۱/۱۵", calendar: "persian" });
    expect(prefill([])).toBeNull();
  });
  it("prefers the lines with check digits", () => {
    expect(prefill([field("document_number", "A1", { confidence: 0.99 }), field("document_number", "B2", { source: "MRZ", confidence: 0.8 })])).toEqual({ document_number: "B2" });
  });
  it("drops a date that does not exist", () => {
    expect(normalizeReading([field("date_of_birth", "1370/13/01", { calendar: "persian" })])).toEqual([]);
  });
  it("agrees, differs, or cannot be compared", () => {
    const read = normalizeReading(card);
    expect(agrees("date_of_birth", "1991-04-04", read)).toBe(true);
    expect(agrees("document_number", "0123456780", read)).toBe(false);
    expect(agrees("full_name", "نمونه سارا", read)).toBe(true);
    expect(agrees("full_name", "SARA NEMOONEH", read)).toBeNull();
    expect(agrees("nothing", "x", read)).toBeNull();
  });
});
