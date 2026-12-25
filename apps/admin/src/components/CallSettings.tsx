"use client";
import type { ReactNode } from "react";
import { useApi } from "@kyc/ui/api";
import { Choice, Notice, Title } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import { FORM, Loaded, NumberField, SettingsTabs, useSettings } from "./forms";
import { useMe, usePageTitle } from "./Shell";

export interface CallSettingsData {
  modes: string[];
  hybrid_starts_with_video: boolean;
  fallback_to_voice: boolean;
  weak_network_seconds: number;
  call_minutes: number;
  video_minutes: number;
  recording: { mode: "off" | "audio" | "video"; required: boolean; transcript: boolean; quality: "standard" | "low"; retention_days: number };
  /** What the AI assistant is given and may do. It never decides, whatever is chosen. */
  officer: { knows_details: boolean; camera_guidance: boolean; free_order: boolean };
  /** `looks`: the server's own software can look at a live camera picture for this platform. */
  ready: { calls: boolean; faces: boolean; recording: boolean; looks: boolean };
}

export function CallSettings(): ReactNode {
  const { t } = useI18n();
  const { may } = useMe();
  usePageTitle(t("calls.title"));
  if (!may.settings) return <Notice tone="warn">{t("error.FORBIDDEN")}</Notice>;
  return (
    <>
      <Title>{t("calls.title")}</Title>
      <SettingsTabs />
      <Loaded<CallSettingsData> path="/admin/settings/calls">{(saved) => <Form saved={saved} />}</Loaded>
    </>
  );
}

function Form({ saved }: { saved: CallSettingsData }): ReactNode {
  const { t, code } = useI18n();
  const api = useApi();
  const { form, change, submit, end } = useSettings(saved, ({ ready: _, ...rest }) => api.post<CallSettingsData>("/admin/settings/calls", rest));
  const { recording, officer, ready } = form;
  const record = (part: Partial<CallSettingsData["recording"]>): void => change({ recording: { ...recording, ...part } });
  const allow = (part: Partial<CallSettingsData["officer"]>): void => change({ officer: { ...officer, ...part } });
  const has = (mode: string): boolean => form.modes.includes(mode);
  const video = has("video") || has("hybrid");
  return (
    <form onSubmit={submit} className="grid gap-5 *:min-w-0">
      <section className={FORM}>
        <h2 className="text-lg font-bold">{t("calls.kinds")}</h2>
        <p className="text-soft">{t("calls.kinds.text")}</p>
        {ready.calls ? null : <Notice tone="warn">{t("calls.notReady")}</Notice>}
        <fieldset className="grid gap-2">
          <legend className="sr-only">{t("calls.kinds")}</legend>
          {["chat", "voice", "video", "hybrid"].map((mode) => (
            <Choice key={mode} type="checkbox" name={mode} checked={has(mode)} onChange={(on) => change({ modes: on ? [...form.modes, mode] : form.modes.filter((m) => m !== mode) })} title={code("mode", mode)} detail={t(`calls.${mode as "voice"}.detail`)} />
          ))}
        </fieldset>
        {video && ready.calls && !ready.faces ? <Notice tone="warn">{t("calls.noFace")}</Notice> : null}
        {has("hybrid") ? <Choice type="checkbox" name="starts" checked={form.hybrid_starts_with_video} onChange={(hybrid_starts_with_video) => change({ hybrid_starts_with_video })} title={t("calls.starts")} /> : null}
        {video ? <Choice type="checkbox" name="fallback" checked={form.fallback_to_voice} onChange={(fallback_to_voice) => change({ fallback_to_voice })} title={t("calls.fallback")} detail={t("calls.fallback.detail")} /> : null}
        <div className="grid gap-4 sm:grid-cols-3 *:min-w-0">
          <NumberField label={t("calls.minutes")} hint={t("calls.minutes.hint")} min={1} max={20} value={form.call_minutes} onChange={(call_minutes) => change({ call_minutes })} />
          {video ? <NumberField label={t("calls.videoMinutes")} hint={t("calls.videoMinutes.hint")} min={1} max={20} value={form.video_minutes} onChange={(video_minutes) => change({ video_minutes })} /> : null}
          {video ? <NumberField label={t("calls.weak")} hint={t("calls.weak.hint")} min={3} max={60} value={form.weak_network_seconds} onChange={(weak_network_seconds) => change({ weak_network_seconds })} /> : null}
        </div>
      </section>
      <section className={FORM}>
        <h2 className="text-lg font-bold">{t("calls.officer")}</h2>
        <p className="text-soft">{t("calls.officer.text")}</p>
        <fieldset className="grid gap-2">
          <legend className="sr-only">{t("calls.officer")}</legend>
          <Choice type="checkbox" name="knows_details" checked={officer.knows_details} onChange={(knows_details) => allow({ knows_details })} title={t("calls.officer.details")} detail={t("calls.officer.details.detail")} />
          <Choice type="checkbox" name="camera_guidance" checked={officer.camera_guidance} onChange={(camera_guidance) => allow({ camera_guidance })} title={t("calls.officer.camera")} detail={t("calls.officer.camera.detail")} />
          <Choice type="checkbox" name="free_order" checked={officer.free_order} onChange={(free_order) => allow({ free_order })} title={t("calls.officer.order")} detail={t("calls.officer.order.detail")} />
        </fieldset>
        {officer.camera_guidance && !ready.looks ? <Notice tone="warn">{t("calls.officer.noLooks")}</Notice> : null}
      </section>
      <section className={FORM}>
        <h2 className="text-lg font-bold">{t("calls.recording")}</h2>
        <p className="text-soft">{t("calls.recording.text")}</p>
        {recording.mode !== "off" && !ready.recording ? <Notice tone="warn">{t("calls.recording.notReady")}</Notice> : null}
        <fieldset className="grid gap-2">
          <legend className="sr-only">{t("calls.recording")}</legend>
          <Choice type="radio" name="recording" checked={recording.mode === "off"} onChange={() => record({ mode: "off", required: false, transcript: false })} title={t("calls.recording.off")} />
          <Choice type="radio" name="recording" checked={recording.mode === "audio"} onChange={() => record({ mode: "audio" })} title={code("recordingMode", "audio")} />
          <Choice type="radio" name="recording" checked={recording.mode === "video"} onChange={() => record({ mode: "video" })} title={code("recordingMode", "video")} detail={t("calls.recording.video.detail")} />
        </fieldset>
        {recording.mode === "off" ? null : (
          <>
            <Choice type="checkbox" name="transcript" checked={recording.transcript} onChange={(transcript) => record({ transcript })} title={t("calls.transcript")} detail={t("calls.transcript.detail")} />
            <Choice type="checkbox" name="required" checked={recording.required} onChange={(required) => record({ required })} title={t("calls.required")} detail={t("calls.required.detail")} />
            {recording.mode === "video" ? <Choice type="checkbox" name="low" checked={recording.quality === "low"} onChange={(low) => record({ quality: low ? "low" : "standard" })} title={t("calls.low")} detail={t("calls.low.detail")} /> : null}
            <NumberField label={t("calls.days")} hint={t("calls.days.hint")} min={1} max={3650} value={recording.retention_days} onChange={(retention_days) => record({ retention_days })} />
          </>
        )}
      </section>
      {end}
    </form>
  );
}
