"use client";
import { useState, type FormEvent, type ReactNode } from "react";
import { useAction, useApi } from "@kyc/ui/api";
import { Button, Choice, Dialog, Field, Input, Select } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import type { CaseSummary } from "@/types";
import { Failure } from "./load";
import { useMe } from "./Shell";

type Action = "approve" | "reject" | "resubmission" | "declare" | "undeclare" | "cancel" | "extend";
const WHY = {
  approve: ["DOCUMENTS_CONFIRMED", "ALTERNATIVE_CONFIRMED"],
  reject: ["DOCUMENT_NOT_GENUINE", "IDENTITY_MISMATCH", "UNDER_MINIMUM_AGE", "NOT_OWN_ACCOUNT", "NOT_ENOUGH_EVIDENCE"],
  declare: ["ADDITIONAL_CHECK", "HIGHER_RISK"],
  undeclare: ["USER_CANNOT", "CONFIRMED_OTHERWISE"],
  cancel: ["NO_LONGER_REQUIRED", "CREATED_BY_MISTAKE", "USER_REQUEST"],
};
/** The user's app explains exactly these reasons in the user's language. */
const REPEAT: Record<string, string[]> = {
  DOCUMENT_SELECTION: ["WRONG_DOCUMENT"],
  DOCUMENT_FRONT: ["UNREADABLE", "GLARE", "CROPPED", "WRONG_DOCUMENT"],
  DOCUMENT_BACK: ["UNREADABLE", "GLARE", "CROPPED", "WRONG_DOCUMENT"],
  DOCUMENT_ANALYSIS: ["DETAILS_MISMATCH"],
  ACTIVE_LIVENESS: ["MOVEMENT_NOT_SEEN", "FACE_NOT_VISIBLE"],
  PASSIVE_LIVENESS: ["FACE_NOT_CLEAR"],
  VIDEO_DECLARATION: ["NO_PICTURE", "NO_SOUND", "CODE_NOT_HEARD", "FACE_NOT_VISIBLE", "ADDITIONAL_CHECK"],
};
const CANCELLABLE = ["REQUIRED", "INVITED", "IN_PROGRESS", "UNDER_REVIEW", "RESUBMISSION_REQUIRED"];
/** Steps where the user chose a person. Asking again would take that back. */
const HANDED_OVER = ["BIOMETRIC_DECLINED", "HUMAN_ALTERNATIVE"];
/** Until then the user is still at it. Later, the declaration is asked for like every other step. */
const UNFINISHED = ["REQUIRED", "INVITED", "IN_PROGRESS", "RESUBMISSION_REQUIRED"];
const EXTENDABLE = ["REQUIRED", "INVITED", "IN_PROGRESS", "RESUBMISSION_REQUIRED", "EXPIRED"];

export function Actions({ c, onDone }: { c: CaseSummary; onDone: () => void }): ReactNode {
  const { t } = useI18n();
  const { may } = useMe();
  const [open, setOpen] = useState<Action | null>(null);
  const review = may.decide && c.status === "UNDER_REVIEW";
  const declaration = may.operate && UNFINISHED.includes(c.status) ? c.steps.find((s) => s.type === "VIDEO_DECLARATION")?.status : undefined;
  const buttons: [Action, boolean, "main" | "plain" | "bad"][] = [
    ["approve", review, "main"], ["resubmission", review, "plain"], ["reject", review, "bad"],
    ["declare", declaration === "NOT_APPLICABLE", "plain"], ["undeclare", declaration !== undefined && ["PENDING", "ACTIVE", "RETRY"].includes(declaration), "plain"],
    ["extend", may.operate && EXTENDABLE.includes(c.status), "plain"], ["cancel", may.operate && CANCELLABLE.includes(c.status), "plain"],
  ];
  const shown = buttons.filter(([, allowed]) => allowed);
  if (shown.length === 0) return null;
  // Loaded again on closing as well: after a conflict the page behind the window is out of date.
  const close = (): void => { setOpen(null); onDone(); };
  return (
    <div className="flex flex-wrap gap-2">
      {shown.map(([name, , kind]) => <Button key={name} kind={kind} onClick={() => setOpen(name)}>{t(`act.${name}`)}</Button>)}
      {open ? <ActionDialog action={open} c={c} onClose={close} /> : null}
    </div>
  );
}

const localDay = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function ActionDialog({ action, c, onClose }: { action: Action; c: CaseSummary; onClose: () => void }): ReactNode {
  const { t, code } = useI18n();
  const api = useApi();
  const { busy, failure, run } = useAction();
  const [why, setWhy] = useState("");
  const [day, setDay] = useState("");
  const [repeat, setRepeat] = useState<Record<string, string>>({});
  // The version the reviewer is looking at. If the case has moved on, the API refuses.
  const [version] = useState(c.case_version);

  const byHand = c.steps.filter((s) => s.status === "NEEDS_REVIEW");
  const repeatable = c.steps.filter((s) => REPEAT[s.type] && (s.status !== "NOT_APPLICABLE" || s.type === "VIDEO_DECLARATION") && !HANDED_OVER.includes(s.code ?? ""));
  const chosen = Object.entries(repeat);
  const ready = action === "resubmission" ? chosen.length > 0 && chosen.every(([, reason]) => reason) : action === "extend" ? day !== "" : why !== "";

  const submit = (e: FormEvent): void => {
    e.preventDefault();
    run(async () => {
      const body = action === "resubmission" ? { steps: chosen.map(([type, reason_code]) => ({ type, reason_code })) }
        : action === "extend" ? { due_at: new Date(`${day}T23:59:59`).toISOString() }
        : { reason_code: why, ...(action === "declare" || action === "undeclare" ? { required: action === "declare" } : {}) };
      await api.post(`/verification-cases/${c.case_id}/${"required" in body ? "declaration" : action}`, { expected_version: version, ...body });
      onClose();
    });
  };
  const toggle = (type: string, on: boolean): void => setRepeat((all) => {
    const rest = Object.fromEntries(Object.entries(all).filter(([key]) => key !== type));
    const reasons = REPEAT[type]!;
    return on ? { ...rest, [type]: reasons.length === 1 ? reasons[0]! : "" } : rest;
  });

  return (
    <Dialog title={t(`act.${action}`)} close={t("close")} onClose={onClose}>
      <form onSubmit={submit} className="grid gap-4">
        {action !== "approve" || byHand.length ? <p>{t(`act.${action}.text`)}</p> : null}
        {action === "approve" && byHand.length ? (
          <ul className="list-disc ps-6">{byHand.map((s) => <li key={s.id}><strong>{code("step", s.type)}</strong>{s.code ? `: ${code("code", s.code)}` : null}</li>)}</ul>
        ) : null}
        {action === "resubmission" ? repeatable.map((s) => (
          <div key={s.id} className="grid gap-2">
            <Choice type="checkbox" name={s.type} checked={s.type in repeat} onChange={(on) => toggle(s.type, on)} title={code("step", s.type)} />
            {s.type in repeat ? (
              <Field label={t("act.reason")}>{(p) => (
                <Select {...p} required value={repeat[s.type]} onChange={(e) => setRepeat({ ...repeat, [s.type]: e.target.value })}>
                  <option value="" disabled>{t("act.choose")}</option>
                  {REPEAT[s.type]!.map((r) => <option key={r} value={r}>{code("code", r)}</option>)}
                </Select>
              )}</Field>
            ) : null}
          </div>
        )) : action === "extend" ? (
          <Field label={t("act.extend.date")}>{(p) => <Input {...p} type="date" required min={localDay(new Date())} value={day} onChange={(e) => setDay(e.target.value)} />}</Field>
        ) : (
          <Field label={t("act.reason")}>{(p) => (
            <Select {...p} required value={why} onChange={(e) => setWhy(e.target.value)}>
              <option value="" disabled>{t("act.choose")}</option>
              {WHY[action].map((r) => <option key={r} value={r}>{code("why", r)}</option>)}
            </Select>
          )}</Field>
        )}
        <Failure failure={failure} />
        <Button type="submit" kind={action === "reject" || action === "cancel" ? "bad" : "main"} busy={busy} disabled={!ready}>{t(`act.${action}`)}</Button>
      </form>
    </Dialog>
  );
}
