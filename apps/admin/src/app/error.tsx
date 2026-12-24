"use client";
import type { ReactNode } from "react";
import { Button, Title } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";

export default function ErrorPage({ reset }: { reset: () => void }): ReactNode {
  const { t } = useI18n();
  return <main className="mx-auto grid min-h-dvh max-w-md content-center gap-4 p-5"><Title>{t("error.page")}</Title><Button onClick={reset}>{t("tryAgain")}</Button></main>;
}
