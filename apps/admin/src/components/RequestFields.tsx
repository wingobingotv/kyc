"use client";
import type { ReactNode } from "react";
import { Choice, Field, Select } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";

/** What a new verification needs, whether a person or a rule asks for it. */
export interface RequestFieldsValue {
  workflow_id: string;
  reason_code: string;
  call_mode: string;
  restriction_level: string;
  redirect_after_login: boolean;
  send_email: boolean;
  priority: string;
}
export const REASONS = ["CUMULATIVE_THRESHOLD", "LARGE_WITHDRAWAL", "UNUSUAL_ACTIVITY", "RELATED_ACCOUNTS", "IDENTITY_INCONSISTENCY", "DEVICE_SIGNALS", "NETWORK_SIGNALS", "RISK_SCORE", "VERIFICATION_EXPIRED", "MANUAL_REVIEW"];
const RESTRICTIONS = ["NONE", "NOTIFY_ONLY", "WITHDRAWAL_BLOCKED", "FINANCIAL_BLOCKED", "GAMEPLAY_BLOCKED", "RESTRICTED_ACCESS"];
export const newRequest = (workflow: string | undefined): RequestFieldsValue =>
  ({ workflow_id: workflow ?? "", reason_code: "", call_mode: "guided", restriction_level: "NONE", redirect_after_login: true, send_email: true, priority: "NORMAL" });

export function ReasonField({ value, onChange }: { value: string; onChange: (value: string) => void }): ReactNode {
  const { t, code } = useI18n();
  return (
    <Field label={t("case.reason")}>{(p) => (
      <Select {...p} required value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="" disabled>{t("act.choose")}</option>
        {/* A rule can have been made with another code. */}
        {[...new Set([...REASONS, ...(value ? [value] : [])])].map((r) => <option key={r} value={r}>{code("reason", r)}</option>)}
      </Select>
    )}</Field>
  );
}

export function RequestFields({ value, workflows, onChange }: { value: RequestFieldsValue; workflows: string[]; onChange: (value: RequestFieldsValue) => void }): ReactNode {
  const { t, code } = useI18n();
  const list = (label: string, name: "workflow_id" | "call_mode" | "restriction_level" | "priority", options: string[], group: string, hint?: string): ReactNode => (
    <Field label={label} {...(hint ? { hint } : {})}>{(p) => (
      <Select {...p} required value={value[name]} onChange={(e) => onChange({ ...value, [name]: e.target.value })}>
        {options.map((o) => <option key={o} value={o}>{code(group, o)}</option>)}
      </Select>
    )}</Field>
  );
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 *:min-w-0">
        <ReasonField value={value.reason_code} onChange={(reason_code) => onChange({ ...value, reason_code })} />
        {list(t("case.workflow"), "workflow_id", workflows, "workflow")}
        {list(t("request.mode"), "call_mode", ["guided", "chat", "voice", "video", "hybrid"], "mode", t("request.mode.hint"))}
        {list(t("request.priority"), "priority", ["LOW", "NORMAL", "HIGH"], "priority")}
        {list(t("request.restriction"), "restriction_level", RESTRICTIONS, "restriction", t("request.restriction.hint"))}
      </div>
      <Choice type="checkbox" name="redirect" checked={value.redirect_after_login} onChange={(redirect_after_login) => onChange({ ...value, redirect_after_login })} title={t("request.redirect")} />
      <Choice type="checkbox" name="email" checked={value.send_email} onChange={(send_email) => onChange({ ...value, send_email })} title={t("request.email")} />
    </>
  );
}
