"use client";
import { useState, type ReactNode } from "react";
import { useApi } from "@kyc/ui/api";
import { Button, Dialog, Notice } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import type { StepProps } from "@/types";
import { useStep } from "./useStep";

/** For someone who cannot or does not want to do this step. A person takes over, and nothing counts against the user. */
export function OtherWay({ step, next }: Pick<StepProps, "step" | "next">): ReactNode {
  const api = useApi();
  const { t } = useI18n();
  const { busy, error, send } = useStep(next);
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button kind="plain" onClick={() => setOpen(true)}>{t("other.open")}</Button>
      {open ? (
        <Dialog title={t("other.title")} close={t("close")} onClose={() => setOpen(false)}>
          <p>{t("other.text")}</p>
          {error ? <Notice tone="bad">{error}</Notice> : null}
          <Button busy={busy} onClick={() => send(async () => { await api.post(`/me/steps/${step.id}/alternative`); })}>{t("other.agree")}</Button>
        </Dialog>
      ) : null}
    </>
  );
}
