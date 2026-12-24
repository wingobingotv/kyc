"use client";
import { useEffect, type ReactNode } from "react";
import { useAction, useApi } from "@kyc/ui/api";
import { Button, Choice, DataTable, Field, Input, Notice, Select, Title } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import { FORM, Loaded, SettingsTabs, useSettings, type Option } from "./forms";
import { Code, Failure, Status, useLoad } from "./load";
import { useMe, usePageTitle } from "./Shell";

export interface Service {
  name: string;
  /** Null: not looked at yet. */
  configured: boolean | null;
  ok: boolean | null;
  code: string | null;
  checked_at: string | null;
  checking: boolean;
  offers: { models?: Option[]; voices?: (Option & { language?: string })[]; avatars?: Option[] };
}
interface Chosen { provider: string; model: string | null }
export interface ServiceSettings { language_model: Chosen[]; hearing: Chosen[]; speaking: Chosen[]; answer_tokens: number | null; checks: "own" | "person" }

export function Services(): ReactNode {
  const { t } = useI18n();
  const { may } = useMe();
  usePageTitle(t("services.title"));
  if (!may.settings) return <Notice tone="warn">{t("error.FORBIDDEN")}</Notice>;
  return (
    <>
      <Title>{t("services.title")}</Title>
      <SettingsTabs />
      <Page />
    </>
  );
}

function Page(): ReactNode {
  const { t, code, date } = useI18n();
  const api = useApi();
  const { data, failure, reload } = useLoad<Service[]>("/admin/providers");
  const { busy, failure: notAsked, run } = useAction();
  const waiting = data?.some((s) => s.checking || s.configured === null) ?? false;
  useEffect(() => {
    if (!waiting) return undefined;
    const again = setInterval(reload, 2000);
    return () => clearInterval(again);
  }, [reload, waiting]);
  if (!data) return failure ? <Failure failure={failure} retry={reload} /> : <p role="status" className="text-soft">{t("loading")}</p>;
  const state = (s: Service): ReactNode => {
    if (s.checking || s.configured === null) return <span role="status" className="text-soft">{t("services.checking")}</span>;
    if (!s.configured) return <span className="text-soft">{t("services.absent")}</span>;
    return s.ok ? <Status value="PASSED">{t("services.ok")}</Status> : <Status value="FAILED">{code("serviceError", s.code ?? "")}</Status>;
  };
  return (
    <>
      <section className={FORM}>
        <h2 className="text-lg font-bold">{t("services.state")}</h2>
        <p className="text-soft">{t("services.state.text")}</p>
        <Failure failure={failure ?? notAsked} />
        <DataTable
          caption={t("services.state")} rows={data} rowKey={(s) => s.name} empty="–"
          columns={[
            { key: "name", header: t("service"), cell: (s) => <><strong>{code("service", s.name)}</strong><br /><span className="text-soft">{t(`service.${s.name as "google"}.for`)}</span></> },
            { key: "state", header: t("status"), cell: state },
            { key: "at", header: t("services.checked"), nowrap: true, cell: (s) => (s.checked_at ? date(s.checked_at, true) : "–") },
            { key: "test", header: t("actions"), headerHidden: true, align: "end", nowrap: true, cell: (s) => <Button kind="plain" small busy={busy || s.checking} aria-label={`${t("services.test")}: ${code("service", s.name)}`} onClick={() => run(async () => { await api.post("/admin/providers/check", { name: s.name }); reload(); })}>{t("services.test")}</Button> },
          ]}
        />
      </section>
      <Loaded<ServiceSettings> path="/admin/settings/providers">{(saved) => <Form saved={saved} services={data} />}</Loaded>
    </>
  );
}

const GROUPS = [["language_model", ["google", "openai"]], ["hearing", ["azure", "elevenlabs"]], ["speaking", ["azure", "elevenlabs"]]] as const;
function Form({ saved, services }: { saved: ServiceSettings; services: Service[] }): ReactNode {
  const { t, code } = useI18n();
  const api = useApi();
  const { form, change, submit, failure, end } = useSettings(saved, (all) => api.post<ServiceSettings>("/admin/settings/providers", all));
  const absent = [...new Set([...form.language_model, ...form.hearing, ...form.speaking].map((c) => c.provider))].filter((p) => services.find((s) => s.name === p)?.configured === false);
  return (
    <form onSubmit={submit} className={FORM}>
      <h2 className="text-lg font-bold">{t("services.use")}</h2>
      <p className="text-soft">{t("services.use.text")}</p>
      {GROUPS.map(([group, [a, b]]) => {
        const chosen = form[group];
        const orders = ["", a, b, `${a},${b}`, `${b},${a}`];
        const name = (order: string): string => (order ? order.split(",").map((p) => code("service", p)).join(t("services.then")) : t("services.asServer"));
        return (
          <fieldset key={group} className="grid gap-3">
            <legend className="mb-1.5 font-semibold">{t(`services.${group}`)}</legend>
            <div className="grid gap-4 md:grid-cols-3 *:min-w-0">
              <Field label={t("services.order")}>{(p) => (
                <Select {...p} name={group} value={chosen.map((c) => c.provider).join(",")} onChange={(e) => change({ [group]: e.target.value.split(",").filter(Boolean).map((provider) => ({ provider, model: chosen.find((c) => c.provider === provider)?.model ?? null })) })}>
                  {orders.map((o) => <option key={o} value={o}>{name(o)}</option>)}
                </Select>
              )}</Field>
              {chosen.map((c) => {
                const models = services.find((s) => s.name === c.provider)?.offers.models ?? [];
                const list = `${group}-${c.provider}`;
                return (
                  <Field key={c.provider} label={t("services.model", { service: code("service", c.provider) })} hint={t("services.model.hint")}>{(p) => (
                    <>
                      <Input {...p} dir="ltr" list={list} maxLength={120} value={c.model ?? ""} onChange={(e) => change({ [group]: chosen.map((x) => (x.provider === c.provider ? { ...x, model: e.target.value.trim() || null } : x)) })} />
                      <datalist id={list}>{models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</datalist>
                    </>
                  )}</Field>
                );
              })}
            </div>
          </fieldset>
        );
      })}
      {absent.length ? <Notice tone="warn">{t("services.missing", { names: absent.map((p) => code("service", p)).join(t("comma")) })}</Notice> : null}
      <Field label={t("services.tokens")} hint={t("services.tokens.hint")}>{(p) => <Input {...p} type="number" min={100} max={4000} value={form.answer_tokens ?? ""} onChange={(e) => change({ answer_tokens: Number.isNaN(e.target.valueAsNumber) ? null : e.target.valueAsNumber })} className="max-w-40" />}</Field>
      <fieldset className="grid gap-2">
        <legend className="mb-1.5 font-semibold">{t("services.checks")}</legend>
        <Choice type="radio" name="checks" checked={form.checks === "own"} onChange={() => change({ checks: "own" })} title={t("services.checks.own")} detail={t("services.checks.own.detail")} />
        <Choice type="radio" name="checks" checked={form.checks === "person"} onChange={() => change({ checks: "person" })} title={t("services.checks.person")} detail={t("services.checks.person.detail")} />
      </fieldset>
      {failure?.details.some((d) => d.field === "elevenlabs_permission") ? <Notice tone="bad">{t("services.permission")}</Notice> : null}
      <p className="text-sm text-soft">{t("services.keys")} <Code>.env</Code></p>
      {end}
    </form>
  );
}
