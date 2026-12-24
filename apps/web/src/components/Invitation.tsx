"use client";
import { useEffect, useState, type ReactNode } from "react";
import { asFailure, useApi, type ApiFailure } from "@kyc/ui/api";
import { Button, buttonClass } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import { Frame, Screen } from "./Screen";

interface Invite {
  platform: string;
  login_url: string;
  support_url: string;
  language: string;
}

/** Where an e-mail leads. It opens nothing: the way in is always the platform's own sign-in. */
export function Invitation({ token }: { token: string }): ReactNode {
  const api = useApi();
  const { t, suggest } = useI18n();
  const [invite, setInvite] = useState<Invite | null>(null);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    api.get<Invite>(`/invitations/${encodeURIComponent(token)}`).then(
      (found) => { suggest(found.language); setInvite(found); setFailure(null); },
      (err: unknown) => setFailure(asFailure(err)),
    );
  }, [api, token, suggest, round]);

  if (failure?.status === 404) return <Screen mark="warn" title={t("link.title")} text={t("link.text")} />;
  if (failure) {
    return <Screen mark="bad" title={t(failure.code === "NETWORK" ? "error.NETWORK" : "error.other")} actions={<Button onClick={() => setRound(round + 1)}>{t("tryAgain")}</Button>} />;
  }
  if (!invite) return <Frame><p role="status" className="text-soft">{t("loading")}</p></Frame>;
  return (
    <Screen
      platform={invite.platform} mark="warn" title={t("invite.title", { platform: invite.platform })} text={t("invite.text")}
      actions={
        <>
          <a className={buttonClass()} href={invite.login_url}>{t("signInAt", { platform: invite.platform })}</a>
          <a className={buttonClass("plain")} href={invite.support_url}>{t("contactSupport")}</a>
        </>
      }
    />
  );
}
