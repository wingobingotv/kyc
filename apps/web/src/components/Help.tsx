"use client";
import { useState, type ReactNode } from "react";
import { useAction, useApi } from "@kyc/ui/api";
import { Button, buttonClass, Choice, Dialog, Notice } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import type { Platform } from "@/types";

const KINDS = ["HELP", "HUMAN_ALTERNATIVE", "PRIVATE_CONCERN"] as const;
/** Small, and still large enough for a finger. On a phone its words may take two lines. */
export const REACH = "min-h-11 py-1 leading-tight";

/** `small`: under the AI assistant when it has the page to itself, where it only has to stay in reach. */
export function Help({ platform, small = false }: { platform: Platform; small?: boolean }): ReactNode {
  const api = useApi();
  const { t } = useI18n();
  const { busy, failure, run, clear } = useAction();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<(typeof KINDS)[number]>("HELP");
  const [sent, setSent] = useState(false);
  const show = (): void => {
    clear();
    setSent(false);
    setKind("HELP");
    setOpen(true);
  };
  const tell = (): void => run(async () => {
    await api.post("/me/support-requests", { kind });
    setSent(true);
  });
  return (
    <>
      <Button kind="plain" small={small} className={small ? REACH : ""} onClick={show}>{t("help")}</Button>
      {open ? (
        <Dialog title={t("help.title")} close={t("close")} onClose={() => setOpen(false)}>
          {sent ? <p role="status">{t("help.sent")}</p> : (
            <>
              <fieldset className="grid gap-2">
                <legend className="sr-only">{t("help.title")}</legend>
                {KINDS.map((k) => (
                  <Choice key={k} type="radio" name="help" checked={kind === k} onChange={() => setKind(k)} title={t(`help.${k}`)} detail={k === "PRIVATE_CONCERN" ? t("help.private", { platform: platform.name }) : undefined} />
                ))}
              </fieldset>
              {failure ? <Notice tone="bad">{t(failure.code === "NETWORK" ? "error.NETWORK" : "error.other")}</Notice> : null}
              <Button busy={busy} onClick={tell}>{t("help.send")}</Button>
            </>
          )}
          <a className={buttonClass("plain")} href={platform.support_url} target="_blank" rel="noreferrer">{t("contactSupport")}</a>
        </Dialog>
      ) : null}
    </>
  );
}
