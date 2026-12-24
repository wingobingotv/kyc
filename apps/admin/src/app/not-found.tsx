"use client";
import Link from "next/link";
import type { ReactNode } from "react";
import { buttonClass, Title } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";

export default function NotFound(): ReactNode {
  const { t } = useI18n();
  return <main className="mx-auto grid min-h-dvh max-w-md content-center gap-4 p-5"><Title>{t("error.NOT_FOUND")}</Title><Link href="/" className={buttonClass()}>{t("nav.cases")}</Link></main>;
}
