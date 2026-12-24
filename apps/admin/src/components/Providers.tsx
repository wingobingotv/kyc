"use client";
import { createContext, useContext, type ReactNode } from "react";
import { ApiProvider } from "@kyc/ui/api";
import type { Language } from "@kyc/ui/language";
import { LanguageProvider } from "@/i18n";

const ThemeContext = createContext("");
export const useSavedTheme = (): string => useContext(ThemeContext);

export function Providers({ origin, language, chosen, theme, children }: { origin: string; language: Language; chosen: boolean; theme: string; children: ReactNode }): ReactNode {
  return (
    <ApiProvider origin={origin}>
      <LanguageProvider initial={language} chosen={chosen}>
        <ThemeContext value={theme}>{children}</ThemeContext>
      </LanguageProvider>
    </ApiProvider>
  );
}
