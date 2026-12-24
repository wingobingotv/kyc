export type Language = "fa" | "en" | "ar" | "fr";
/** What Intl formats dates and numbers with. Persian gets the Persian calendar. */
export const LOCALE: Record<Language, string> = { fa: "fa-IR", en: "en-GB", ar: "ar", fr: "fr-FR" };
export const LANGUAGE_NAMES: Record<Language, string> = { fa: "فارسی", en: "English", ar: "العربية", fr: "Français" };
export const directionOf = (language: Language): "rtl" | "ltr" => (language === "fa" || language === "ar" ? "rtl" : "ltr");
export const isLanguage = (value: string | undefined): value is Language => value !== undefined && value in LOCALE;
