"use client";
import { createI18n } from "@kyc/ui/i18n";
import ar from "./locales/ar.json";
import en from "./locales/en.json";
import fa from "./locales/fa.json";
import fr from "./locales/fr.json";

export const { LanguageProvider, useI18n } = createI18n<keyof typeof en>({ en, fa, ar, fr });
