"use client";
import type { ReactNode } from "react";
import { Screen } from "@/components/Screen";
import { useI18n } from "@/i18n";

export default function NotFound(): ReactNode {
  const { t } = useI18n();
  return <Screen mark="warn" title={t("missing.title")} text={t("expired.unknown")} />;
}
