"use client";
import type { ReactNode } from "react";
import { Button } from "@kyc/ui/parts";
import { Screen } from "@/components/Screen";
import { useI18n } from "@/i18n";

export default function ErrorPage({ reset }: { reset: () => void }): ReactNode {
  const { t } = useI18n();
  return <Screen mark="bad" title={t("error.other")} actions={<Button onClick={reset}>{t("tryAgain")}</Button>} />;
}
