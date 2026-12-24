"use client";
import type { ReactNode } from "react";
import { Notice } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";

/** Why something is asked for again: from the automatic check, or from the reviewer. */
export function Problem({ reason }: { reason: string | null }): ReactNode {
  const { t, code } = useI18n();
  if (!reason) return null;
  const text = code("problem", reason);
  return <Notice tone="warn">{text === reason ? t("problem.other") : text}</Notice>;
}
