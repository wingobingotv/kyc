import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const LANGUAGES = ["fa", "ar", "fr"];
const read = (app: string, language: string): Record<string, string> =>
  JSON.parse(readFileSync(new URL(`../../../apps/${app}/src/locales/${language}.json`, import.meta.url), "utf8")) as Record<string, string>;
const slots = (text: string): string => (text.match(/\{\{\w+\}\}/g) ?? []).sort().join();

for (const app of ["web", "admin"].filter((name) => existsSync(new URL(`../../../apps/${name}/src/locales/en.json`, import.meta.url)))) {
  describe(app, () => {
    const en = read(app, "en");
    it.each(LANGUAGES)("%s has the same texts and the same slots as English", (language) => {
      const other = read(app, language);
      expect(Object.keys(other)).toEqual(Object.keys(en));
      for (const [key, text] of Object.entries(en)) {
        expect(other[key]!.trim(), key).not.toBe("");
        expect(slots(other[key]!), key).toBe(slots(text));
      }
    });
    it("has no Persian text with Arabic letters or missing half-spaces after می", () => {
      for (const [key, text] of Object.entries(read(app, "fa"))) expect(text, key).not.toMatch(/[\u064A\u0643]|(^|\s)ن?می\s/);
    });
  });
}
