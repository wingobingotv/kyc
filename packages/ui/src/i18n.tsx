"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { directionOf, LOCALE, type Language } from "./language";

type Values = Record<string, string | number>;
export interface I18n<K extends string> {
  t: (key: K, values?: Values) => string;
  /** For a code that comes from the server. An unknown code is shown as it is, never hidden. */
  code: (group: string, value: string) => string;
  language: Language;
  setLanguage: (language: Language) => void;
  /** Uses the case's language until the user has chosen one. */
  suggest: (tag: string) => void;
  date: (iso: string, withTime?: boolean) => string;
  number: (n: number) => string;
}

export function savePreference(name: string, value: string): void {
  document.cookie = `${name}=${value}; Path=/; Max-Age=31536000; Secure; SameSite=Lax`;
}

export function createI18n<K extends string>(copy: Record<Language, Record<K, string>>): {
  LanguageProvider: (props: { initial: Language; chosen: boolean; children: ReactNode }) => ReactNode;
  useI18n: () => I18n<K>;
} {
  const Context = createContext<I18n<K> | null>(null);

  function LanguageProvider({ initial, chosen, children }: { initial: Language; chosen: boolean; children: ReactNode }): ReactNode {
    const [state, setState] = useState({ language: initial, chosen });
    const { language } = state;
    useEffect(() => {
      document.documentElement.lang = language;
      document.documentElement.dir = directionOf(language);
    }, [language]);

    const setLanguage = useCallback((next: Language) => {
      savePreference("kyc_lang", next);
      setState({ language: next, chosen: true });
    }, []);
    const suggest = useCallback((tag: string) => {
      const next = (Object.keys(LOCALE) as Language[]).find((l) => l === tag.split("-")[0]);
      if (next) setState((s) => (s.chosen || s.language === next ? s : { ...s, language: next }));
    }, []);

    const value = useMemo<I18n<K>>(() => {
      const texts = copy[language] as Record<string, string>;
      return {
        // Each value keeps its own direction (U+2068 … U+2069), so a Latin name does not scramble a Persian sentence.
        t: (key, values = {}) => texts[key]!.replace(/\{\{(\w+)\}\}/g, (_, name: string) => `\u2068${values[name] ?? ""}\u2069`),
        code: (group, v) => texts[`${group}.${v}`] ?? v,
        language, setLanguage, suggest,
        date: (iso, withTime = false) => new Intl.DateTimeFormat(LOCALE[language], { dateStyle: "medium", ...(withTime ? { timeStyle: "short" } : {}) }).format(new Date(iso)),
        number: (n) => new Intl.NumberFormat(LOCALE[language]).format(n),
      };
    }, [language, setLanguage, suggest]);
    return <Context value={value}>{children}</Context>;
  }

  function useI18n(): I18n<K> {
    const value = useContext(Context);
    if (!value) throw new Error("LanguageProvider is missing");
    return value;
  }
  return { LanguageProvider, useI18n };
}
